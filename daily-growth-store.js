const Logic = require('./daily-growth-logic');

class DailyGrowthError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'DailyGrowthError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const ENTRY_FIELDS = `logged_on::text AS date, improved, next_step AS "nextStep", time_zone AS "timeZone",
  revision, created_at AS "createdAt", updated_at AS "updatedAt"`;

async function initDailyGrowthSchema(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS daily_growth_entries (
    logged_on DATE PRIMARY KEY CHECK (logged_on >= DATE '2000-01-01'),
    improved TEXT NOT NULL CHECK (char_length(improved) BETWEEN 1 AND 140 AND improved !~ '[[:cntrl:]]'),
    next_step TEXT NOT NULL DEFAULT '' CHECK (char_length(next_step) <= 140 AND next_step !~ '[[:cntrl:]]'),
    time_zone TEXT NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 100),
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  )`);
}

function mapEntry(row) {
  if (!row) return null;
  const timestamp = value => value instanceof Date ? value.toISOString() : value;
  return { date: row.date, improved: row.improved, nextStep: row.nextStep, timeZone: row.timeZone,
    revision: Number(row.revision), createdAt: timestamp(row.createdAt), updatedAt: timestamp(row.updatedAt) };
}

function conflict(entry) {
  return new DailyGrowthError(409, 'daily_growth_conflict', 'This day changed elsewhere. Review the latest entry before saving again.', { entry });
}

function createDailyGrowthStore(pool) {
  async function listEntries() {
    const result = await pool.query(`SELECT ${ENTRY_FIELDS} FROM daily_growth_entries ORDER BY logged_on DESC LIMIT $1`, [Logic.MAX_ENTRIES]);
    return result.rows.map(mapEntry);
  }

  async function saveEntry(date, payload) {
    const checked = Logic.validateSave(date, payload);
    if (!checked.ok) throw new DailyGrowthError(400, 'invalid_daily_growth_entry', checked.error, { field: checked.field });
    const value = checked.value;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serializing this small personal journal also makes its total-entry limit race-safe.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('daily-growth-write'))`);
      const found = await client.query(`SELECT ${ENTRY_FIELDS} FROM daily_growth_entries WHERE logged_on = $1 FOR UPDATE`, [date]);
      const existing = mapEntry(found.rows[0]);
      let saved;
      if (existing) {
        // A retry after a lost response must not increment the revision twice.
        if (existing.improved === value.improved && existing.nextStep === value.nextStep && existing.timeZone === value.timeZone) {
          saved = existing;
        } else {
          if (value.revision === null || value.revision !== existing.revision) throw conflict(existing);
          const updated = await client.query(`UPDATE daily_growth_entries
            SET improved = $2, next_step = $3, time_zone = $4, revision = revision + 1, updated_at = clock_timestamp()
            WHERE logged_on = $1 AND revision = $5 RETURNING ${ENTRY_FIELDS}`,
          [date, value.improved, value.nextStep, value.timeZone, value.revision]);
          if (!updated.rows[0]) throw conflict(existing);
          saved = mapEntry(updated.rows[0]);
        }
      } else {
        if (value.revision !== null) throw conflict(null);
        const count = await client.query('SELECT COUNT(*) AS count FROM daily_growth_entries');
        if (Number(count.rows[0].count) >= Logic.MAX_ENTRIES) {
          throw new DailyGrowthError(409, 'daily_growth_limit', 'Your daily improvement history has reached its entry limit.');
        }
        const inserted = await client.query(`INSERT INTO daily_growth_entries (logged_on, improved, next_step, time_zone)
          VALUES ($1, $2, $3, $4) RETURNING ${ENTRY_FIELDS}`, [date, value.improved, value.nextStep, value.timeZone]);
        saved = mapEntry(inserted.rows[0]);
      }
      await client.query('COMMIT');
      return saved;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  return { listEntries, saveEntry };
}

module.exports = { initDailyGrowthSchema, createDailyGrowthStore, DailyGrowthError };
