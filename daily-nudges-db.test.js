const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const db = require('./db');
const { createCPProgressStore } = require('./cp-progress-store');

// Explicit, disposable Unix-socket cluster only. Never use DATABASE_URL.
const socket = process.env.CP_TEST_PG_SOCKET;
test('PostgreSQL: reminder reads ignore undone ideas and total only the requested expense day', { skip: !socket }, async t => {
  assert.match(socket, /^\/private\/tmp\/cp-sync-db\.[A-Za-z0-9]+$/);
  const pool = new Pool({ host: socket, port: 5432, database: 'postgres', user: process.env.USER });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Session-local tables shadow any existing fixtures; rollback leaves no rows.
    await client.query(`CREATE TEMP TABLE cp_progress_marks (kind text, day_key text, enabled boolean);
      CREATE TEMP TABLE expenses (amount_paise bigint, spent_on date, note text);
      INSERT INTO cp_progress_marks VALUES ('read','2026-12-22',true), ('read','2026-12-22',true),
        ('read','2026-12-23',false), ('saved','2026-12-23',true), ('read','2026-12-20',true);
      INSERT INTO expenses VALUES (25025,'2026-12-22','private note'), (25025,'2026-12-22','another note'),
        (99999,'2026-12-21','yesterday');`);
    const store = createCPProgressStore({ query: client.query.bind(client) });
    assert.deepEqual(await store.readingDates('2026-12-21', '2026-12-23'), ['2026-12-22']);
    t.mock.method(db.pool, 'query', client.query.bind(client));
    assert.equal(await db.expenseTotalPaiseOn('2026-12-22'), '50050');
    assert.equal(await db.expenseTotalPaiseOn('2026-12-23'), '0');
    await client.query("UPDATE cp_progress_marks SET enabled = false WHERE day_key = '2026-12-22'");
    assert.deepEqual(await store.readingDates('2026-12-21', '2026-12-23'), []);
  } finally {
    await client.query('ROLLBACK'); client.release(); await pool.end();
  }
});
