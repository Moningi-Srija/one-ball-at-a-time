const Logic = require('./laptop-logic');
const { randomUUID } = require('node:crypto');
const { validateFocusId, validateFocusUpdate } = require('./focus-validation');

const ENTRY_FIELDS = `id, logged_on::text AS date, minutes, note, time_zone AS "timeZone",
  revision, created_at AS "createdAt", updated_at AS "updatedAt",
  source_focus_session_id::text AS "sourceFocusSessionId"`;

class LaptopError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'LaptopError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Additive setup inside db.init's existing transaction and schema advisory lock.
async function initLaptopSchema(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS laptop_entries (
      id UUID PRIMARY KEY,
      logged_on DATE NOT NULL CHECK (logged_on >= DATE '2000-01-01'),
      minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
      note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
      time_zone TEXT NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 100),
      revision BIGINT NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
      creation_payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      deleted_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS laptop_entries_date_idx
      ON laptop_entries (logged_on DESC, created_at DESC, id DESC);
    ALTER TABLE laptop_entries
      ADD COLUMN IF NOT EXISTS source_focus_session_id BIGINT CHECK (source_focus_session_id > 0);
    CREATE UNIQUE INDEX IF NOT EXISTS laptop_entries_focus_source_idx
      ON laptop_entries (source_focus_session_id) WHERE source_focus_session_id IS NOT NULL;
  `);
}

function checked(result) {
  if (!result.ok) throw new LaptopError(400, 'invalid_laptop_entry', result.error, { field: result.field });
  return result.value;
}

function mapEntry(row) {
  const { creationPayload, deletedAt, sourceFocusSessionId, ...entry } = row;
  return { ...entry, minutes: Number(row.minutes), revision: Number(row.revision),
    ...(sourceFocusSessionId ? { sourceFocusSessionId: String(sourceFocusSessionId) } : {}) };
}

function validateFocusImport(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.keys(payload).some(key => !['focusSessionId', 'timeZone'].includes(key))) {
    throw new LaptopError(400, 'invalid_laptop_focus_import', 'Use a saved Focus session ID and time zone.');
  }
  if (typeof payload.focusSessionId !== 'string' && !Number.isSafeInteger(payload.focusSessionId)) {
    throw new LaptopError(400, 'invalid_laptop_focus_import', 'Use a valid saved Focus session ID.');
  }
  return {
    focusSessionId: checked(validateFocusId(payload.focusSessionId)),
    timeZone: checked(validateFocusUpdate({ timeZone: payload.timeZone })).timeZone,
  };
}

function conflict(entry, code = 'laptop_entry_conflict', message = 'This entry changed elsewhere. Reload it and try again.') {
  return new LaptopError(409, code, message, { entry });
}

function createLaptopStore(pool) {
  async function writeTransaction(action) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One shared write lock makes per-day totals and the entry cap safe even
      // when different entries are created or moved across dates concurrently.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('laptop-time-write'))`);
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* Preserve the original failure. */ }
      throw error;
    } finally {
      client.release();
    }
  }

  async function lockEntry(client, id) {
    const result = await client.query(`SELECT ${ENTRY_FIELDS} FROM laptop_entries WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!result.rows.length) throw new LaptopError(404, 'laptop_entry_not_found', 'This laptop entry no longer exists.');
    return mapEntry(result.rows[0]);
  }

  function checkRevision(entry, revision) {
    if (entry.revision !== revision) throw conflict(entry);
  }

  async function checkDayTotal(client, date, minutes, excludeId = null) {
    const result = await client.query(`SELECT COALESCE(SUM(minutes), 0) AS total
      FROM laptop_entries WHERE deleted_at IS NULL AND logged_on = $1::date AND ($2::uuid IS NULL OR id <> $2::uuid)`, [date, excludeId]);
    const totalMinutes = Number(result.rows[0].total);
    if (totalMinutes + minutes > Logic.MAX_DAILY_MINUTES) {
      throw new LaptopError(409, 'laptop_daily_limit', 'A day can contain at most 24 hours. Check the minutes already logged for this date.', { date, totalMinutes });
    }
  }

  async function listEntries() {
    const result = await pool.query(`SELECT ${ENTRY_FIELDS} FROM laptop_entries WHERE deleted_at IS NULL ORDER BY logged_on DESC, created_at DESC, id DESC`);
    return result.rows.map(mapEntry);
  }

  async function listFocusImports() {
    const result = await pool.query(`SELECT source_focus_session_id::text AS "focusSessionId",
      (deleted_at IS NOT NULL) AS deleted FROM laptop_entries
      WHERE source_focus_session_id IS NOT NULL ORDER BY source_focus_session_id`);
    return result.rows;
  }

  async function insertEntry(client, input, sourceFocusSessionId = null) {
    const count = await client.query('SELECT COUNT(*) AS count FROM laptop_entries WHERE deleted_at IS NULL');
    if (Number(count.rows[0].count) >= Logic.MAX_ENTRIES) {
      throw new LaptopError(409, 'laptop_entry_limit', `Keep up to ${Logic.MAX_ENTRIES.toLocaleString('en-US')} laptop entries.`);
    }
    await checkDayTotal(client, input.date, input.minutes);
    const result = await client.query(`INSERT INTO laptop_entries
      (id, logged_on, minutes, note, time_zone, creation_payload, source_focus_session_id)
      VALUES ($1, $2::date, $3, $4, $5, $6::jsonb, $7::bigint) RETURNING ${ENTRY_FIELDS}`,
    [input.id, input.date, input.minutes, input.note, input.timeZone, JSON.stringify(input), sourceFocusSessionId]);
    return mapEntry(result.rows[0]);
  }

  async function createEntry(payload) {
    const input = checked(Logic.validateCreate(payload));
    return writeTransaction(async client => {
      const existing = await client.query(`SELECT ${ENTRY_FIELDS}, creation_payload AS "creationPayload", deleted_at AS "deletedAt"
        FROM laptop_entries WHERE id = $1`, [input.id]);
      if (existing.rows.length) {
        const row = existing.rows[0];
        if (row.deletedAt) {
          throw new LaptopError(409, 'laptop_entry_deleted', 'This entry was deleted. It will not be restored by retrying; add a new entry if you want to log more time.');
        }
        if (!row.creationPayload || !Object.keys(input).every(key => input[key] === row.creationPayload[key])) {
          throw conflict(mapEntry(row), 'laptop_entry_id_reused', 'This entry id was already used for different details.');
        }
        // Retry after a lost response remains safe even if this entry was edited.
        return mapEntry(row);
      }
      return insertEntry(client, input);
    });
  }

  async function importFocusSession(payload) {
    const request = validateFocusImport(payload);
    return writeTransaction(async client => {
      // Source identity is retained even after either record is edited/deleted.
      // Check it before reading Focus so a lost-response retry stays safe if the
      // original Focus session was subsequently removed.
      const imported = await client.query(`SELECT ${ENTRY_FIELDS}, deleted_at AS "deletedAt"
        FROM laptop_entries WHERE source_focus_session_id = $1::bigint`, [request.focusSessionId]);
      if (imported.rows.length) {
        if (imported.rows[0].deletedAt) {
          throw new LaptopError(409, 'laptop_focus_already_removed', 'This Focus session was already counted, then removed from your laptop log. It will not be counted again.');
        }
        return mapEntry(imported.rows[0]);
      }
      const result = await client.query(`SELECT status, label, elapsed_seconds AS "elapsedSeconds",
        session_date::text AS date, time_zone AS "timeZone"
        FROM focus_sessions WHERE id = $1::bigint FOR SHARE`, [request.focusSessionId]);
      const session = result.rows[0];
      if (!session) throw new LaptopError(404, 'laptop_focus_not_found', 'This saved Focus session no longer exists.');
      if (session.status !== 'finished') throw new LaptopError(409, 'laptop_focus_not_finished', 'Finish and save the Focus session before counting it toward laptop time.');
      const seconds = Number(session.elapsedSeconds);
      const minutes = Math.floor(seconds / 60);
      if (!Number.isSafeInteger(seconds) || minutes < 1 || minutes > Logic.MAX_DAILY_MINUTES) {
        throw new LaptopError(400, 'laptop_focus_duration', 'Count a saved Focus session with at least one full minute and no more than 24 hours.');
      }
      const input = checked(Logic.validateCreate({
        id: randomUUID(), date: session.date, minutes,
        note: `Focus: ${session.label || 'Focus session'}`.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' '),
        timeZone: session.timeZone || request.timeZone,
      }));
      return insertEntry(client, input, request.focusSessionId);
    });
  }

  async function updateEntry(entryId, payload) {
    const id = checked(Logic.validateId(entryId));
    const input = checked(Logic.validateUpdate(payload));
    return writeTransaction(async client => {
      const current = await lockEntry(client, id);
      checkRevision(current, input.revision);
      await checkDayTotal(client, input.date, input.minutes, id);
      const result = await client.query(`UPDATE laptop_entries
        SET logged_on = $2::date, minutes = $3, note = $4, time_zone = $5,
          revision = revision + 1, updated_at = clock_timestamp()
        WHERE id = $1 RETURNING ${ENTRY_FIELDS}`,
      [id, input.date, input.minutes, input.note, input.timeZone]);
      return mapEntry(result.rows[0]);
    });
  }

  async function deleteEntry(entryId, payload) {
    const id = checked(Logic.validateId(entryId));
    const input = checked(Logic.validateDelete(payload));
    return writeTransaction(async client => {
      const current = await lockEntry(client, id);
      checkRevision(current, input.revision);
      // Retain the UUID/creation payload as a tombstone so a delayed create retry
      // cannot resurrect a deleted entry. Deleted rows never enter totals or logs.
      await client.query(`UPDATE laptop_entries SET deleted_at = clock_timestamp(),
        revision = revision + 1, updated_at = clock_timestamp() WHERE id = $1`, [id]);
      return { ok: true };
    });
  }

  return { listEntries, listFocusImports, createEntry, importFocusSession, updateEntry, deleteEntry };
}

module.exports = { LaptopError, initLaptopSchema, createLaptopStore };
