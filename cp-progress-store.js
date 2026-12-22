const Logic = require('./cp-sync-logic');
const Learning = require('./cp-learning');

class CPProgressError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const checked = (validate, value) => {
  try { return validate(value); }
  catch { throw new CPProgressError(400, 'invalid_cp_progress', 'Check the CP progress request and try again.'); }
};
async function initCPProgressSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS cp_progress_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0 AND revision < 9007199254740991)
    );
    INSERT INTO cp_progress_state (id) VALUES (1) ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS cp_progress_marks (
      kind TEXT NOT NULL CHECK (kind IN ('read', 'saved', 'understood')),
      idea_id TEXT NOT NULL CHECK (char_length(idea_id) BETWEEN 1 AND 200 AND idea_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'),
      day_key TEXT NOT NULL,
      enabled BOOLEAN NOT NULL,
      revision BIGINT NOT NULL CHECK (revision >= 0 AND revision < 9007199254740991),
      PRIMARY KEY (kind, idea_id, day_key),
      CHECK ((kind = 'read' AND day_key ~ '^\\d{4}-\\d{2}-\\d{2}$' AND day_key >= '2000-01-01') OR (kind <> 'read' AND day_key = ''))
    );
    CREATE TABLE IF NOT EXISTS cp_progress_imports (
      import_id TEXT PRIMARY KEY CHECK (char_length(import_id) <= 90),
      imported_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
  `);
}
const FIELDS = 'kind, idea_id AS id, day_key AS date, enabled, revision';
const mapMark = row => ({ kind: row.kind, id: row.id, date: row.date, enabled: row.enabled, revision: Number(row.revision) });
function createCPProgressStore(pool) {
  async function transaction(action) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One personal, PIN-protected notebook. Lock the metadata row for coherent
      // snapshots, bounded writes and a monotonic response version across devices.
      const result = await client.query('SELECT revision FROM cp_progress_state WHERE id = 1 FOR UPDATE');
      const revision = Number(result.rows[0]?.revision);
      if (!Number.isSafeInteger(revision)) throw new Error('CP progress schema unavailable');
      const response = await action(client, revision);
      await client.query('COMMIT');
      return response;
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
    finally { client.release(); }
  }
  async function read(client, revision) {
    const result = await client.query(`SELECT ${FIELDS} FROM cp_progress_marks ORDER BY kind, idea_id, day_key LIMIT $1`, [Logic.MAX_MARKS + 1]);
    return Logic.snapshot({ revision, marks: result.rows.map(mapMark) });
  }
  async function capacity(client, extra = 1) {
    const result = await client.query('SELECT COUNT(*) AS count FROM cp_progress_marks');
    if (Number(result.rows[0].count) + extra > Logic.MAX_MARKS) throw new CPProgressError(409, 'cp_progress_limit', 'Your CP history is full. Existing progress is safe.');
  }
  async function advance(client, revision) {
    if (revision >= Number.MAX_SAFE_INTEGER - 1) throw new Error('CP revision limit reached');
    await client.query('UPDATE cp_progress_state SET revision = $1 WHERE id = 1', [revision + 1]);
    return revision + 1;
  }
  return {
    get: () => transaction(read),
    async readingDates(from, to) {
      if (!Learning.validDay(from) || !Learning.validDay(to) || from > to)
        throw new CPProgressError(400, 'invalid_cp_dates', 'Choose a valid reading date range.');
      const result = await pool.query(`SELECT DISTINCT day_key AS date FROM cp_progress_marks
        WHERE kind = 'read' AND enabled = TRUE AND day_key >= $1 AND day_key <= $2 ORDER BY day_key`, [from, to]);
      return result.rows.map(row => row.date);
    },
    async set(payload) {
      const value = checked(Logic.mutation, payload);
      return transaction(async (client, revision) => {
        const found = await client.query(`SELECT ${FIELDS} FROM cp_progress_marks WHERE kind = $1 AND idea_id = $2 AND day_key = $3`, [value.kind, value.id, value.date]);
        const previous = found.rows[0] && mapMark(found.rows[0]);
        if (previous?.enabled === value.enabled) return { state: await read(client, revision), changed: false };
        if ((previous?.revision ?? null) !== value.revision) throw new CPProgressError(409, 'cp_progress_conflict', 'This idea changed on another device. Refresh and try your change again.');
        if (!previous) await capacity(client);
        const next = await advance(client, revision);
        // Keep disabled marks as tombstones: a later legacy import must not
        // resurrect an intentionally removed bookmark, read or understanding mark.
        await client.query(`INSERT INTO cp_progress_marks (kind, idea_id, day_key, enabled, revision)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT (kind, idea_id, day_key)
          DO UPDATE SET enabled = EXCLUDED.enabled, revision = EXCLUDED.revision`, [value.kind, value.id, value.date, value.enabled, next]);
        return { state: await read(client, next), changed: true };
      });
    },
    async migrate(payload) {
      const value = checked(Logic.migration, payload);
      return transaction(async (client, revision) => {
        const seen = await client.query('SELECT 1 FROM cp_progress_imports WHERE import_id = $1', [value.importId]);
        if (seen.rows.length) return read(client, revision);
        const existing = await read(client, revision), known = new Set(existing.marks.map(Logic.key));
        const additions = value.marks.filter(mark => !known.has(Logic.key(mark)));
        if (additions.length) {
          await capacity(client, additions.length);
          revision = await advance(client, revision);
          for (const mark of additions) await client.query(`INSERT INTO cp_progress_marks (kind, idea_id, day_key, enabled, revision)
            VALUES ($1, $2, $3, TRUE, $4) ON CONFLICT (kind, idea_id, day_key) DO NOTHING`, [mark.kind, mark.id, mark.date, revision]);
        }
        await client.query('INSERT INTO cp_progress_imports (import_id) VALUES ($1)', [value.importId]);
        return read(client, revision);
      });
    },
  };
}
module.exports = { createCPProgressStore, initCPProgressSchema, CPProgressError };
