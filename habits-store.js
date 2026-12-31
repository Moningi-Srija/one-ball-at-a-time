const Logic = require('./habits-logic');

class HabitsError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const FIELDS = 'logged_on::text AS date, habit_id AS "habitId", completed, revision';
// Keep the database allowlist aligned with the built-in habit definitions, not request data.
const HABIT_IDS_SQL = Logic.HABITS.map(({ id }) => `'${id.replace(/'/g, "''")}'`).join(', ');
const mapMark = row => row ? { date: row.date, habitId: row.habitId, completed: row.completed, revision: Number(row.revision) } : null;
const conflict = mark => new HabitsError(409, 'habit_conflict', 'This check-in changed on another device. The latest version is shown; tap again if you still want to change it.', { mark });

async function initHabitsSchema(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS habit_checkins (
    logged_on DATE NOT NULL CHECK (logged_on >= DATE '2000-01-01'),
    habit_id TEXT NOT NULL CHECK (habit_id IN (${HABIT_IDS_SQL})),
    completed BOOLEAN NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740990),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (logged_on, habit_id)
  )`);
  // Expand the existing constraint without changing any saved check-ins.
  await client.query(`ALTER TABLE habit_checkins DROP CONSTRAINT IF EXISTS habit_checkins_habit_id_check;
    ALTER TABLE habit_checkins ADD CONSTRAINT habit_checkins_habit_id_check
      CHECK (habit_id IN (${HABIT_IDS_SQL}))`);
}

function createHabitsStore(pool) {
  return {
    async listRewards() {
      const result = await pool.query(`SELECT logged_on::text AS date,
        ARRAY_AGG(habit_id ORDER BY habit_id) AS "completedHabits"
        FROM habit_checkins WHERE completed GROUP BY logged_on
        ORDER BY logged_on`);
      // Keep scoring in the shared logic; the database only reports saved check-ins.
      const checked = Logic.validateRewards(result.rows);
      if (!checked.ok) throw new Error(checked.error);
      return checked.value;
    },
    async listMarks(from, to) {
      const checked = Logic.validateRange(from, to);
      if (!checked.ok) throw new HabitsError(400, 'invalid_habit_range', checked.error);
      const result = await pool.query(`SELECT ${FIELDS} FROM habit_checkins WHERE logged_on BETWEEN $1 AND $2 ORDER BY logged_on, habit_id`, [from, to]);
      return result.rows.map(mapMark);
    },
    async saveMark(date, habitId, payload) {
      const checked = Logic.validateSave(date, habitId, payload);
      if (!checked.ok) throw new HabitsError(400, 'invalid_habit_checkin', checked.error);
      const value = checked.value;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // The existing journal uses the same transaction-lock pattern. Lock only
        // this check-in: different habits/days can be saved independently.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`habit:${date}:${habitId}`]);
        const found = await client.query(`SELECT ${FIELDS} FROM habit_checkins WHERE logged_on = $1 AND habit_id = $2 FOR UPDATE`, [date, habitId]);
        const existing = mapMark(found.rows[0]);
        let saved = existing;
        if (existing?.completed !== value.completed) {
          if ((existing?.revision ?? null) !== value.revision) throw conflict(existing);
          const result = existing
            ? await client.query(`UPDATE habit_checkins SET completed = $3, revision = revision + 1, updated_at = clock_timestamp()
                WHERE logged_on = $1 AND habit_id = $2 RETURNING ${FIELDS}`, [date, habitId, value.completed])
            : await client.query(`INSERT INTO habit_checkins (logged_on, habit_id, completed) VALUES ($1, $2, $3) RETURNING ${FIELDS}`, [date, habitId, value.completed]);
          saved = mapMark(result.rows[0]);
        }
        // False rows are kept as tombstones so an older phone cannot resurrect a tick.
        await client.query('COMMIT');
        return saved;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch {}
        throw error;
      } finally { client.release(); }
    },
  };
}
module.exports = { initHabitsSchema, createHabitsStore, HabitsError };
