const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { initCPProgressSchema, createCPProgressStore } = require('./cp-progress-store');
const Logic = require('./cp-sync-logic');
// Explicitly opt in using a disposable local Unix socket, never DATABASE_URL.
const socket = process.env.CP_TEST_PG_SOCKET;
test('PostgreSQL: migration union, atomic duplicate-proof reads, tombstones, conflicts and rollback', { skip: !socket }, async () => {
  assert.match(socket, /^\/private\/tmp\/cp-sync-db\.[A-Za-z0-9]+$/);
  const pool = new Pool({ host: socket, port: 5432, database: 'postgres', user: process.env.USER });
  try {
    const client = await pool.connect();
    try { await client.query('BEGIN'); await initCPProgressSchema(client); await client.query('COMMIT'); }
    finally { client.release(); }
    const store = createCPProgressStore(pool), id = `test-${Date.now()}`;
    const read = { kind: 'read', id, date: '2026-12-22' }, saved = { kind: 'saved', id, date: '' };
    await Promise.all([
      store.migrate({ importId: `${id}-laptop:0`, marks: [read, saved] }),
      store.migrate({ importId: `${id}-phone:0`, marks: [read, { kind: 'understood', id, date: '' }] }),
    ]);
    let state = await store.get();
    assert.equal(state.marks.filter(mark => mark.id === id).length, 3);
    const [first, second] = await Promise.all([store.set({ ...read, enabled: true, revision: null }), store.set({ ...read, enabled: true, revision: null })]);
    assert.equal(first.changed, false); assert.equal(second.changed, false);
    const oldSaved = state.marks.find(mark => mark.id === id && mark.kind === 'saved');
    await store.set({ ...oldSaved, enabled: false });
    await store.migrate({ importId: `${id}-old-browser:0`, marks: [saved] });
    assert.equal(Logic.project(await store.get()).saved.includes(id), false);
    await assert.rejects(store.set({ ...oldSaved, enabled: true }), error => error.status === 409);
    // An interrupted/lost migration acknowledgement must not replay it later.
    await store.migrate({ importId: `${id}-laptop:0`, marks: [read, saved] });
    assert.equal(Logic.project(await store.get()).saved.includes(id), false);
    const freshRead = { ...read, id: `${id}-new`, enabled: true, revision: null };
    const concurrent = await Promise.all([store.set(freshRead), store.set(freshRead)]);
    assert.equal(concurrent.filter(result => result.changed).length, 1);
    state = await store.get();
    assert.equal(state.marks.filter(mark => mark.id === freshRead.id).length, 1);
    const before = state.revision;
    // Fail only the INSERT after the store has advanced the metadata revision.
    const failing = createCPProgressStore({ connect: async () => {
      const connection = await pool.connect();
      return { release: () => connection.release(), query: (sql, values) => {
        if (sql.includes('INSERT INTO cp_progress_marks')) throw new Error('Injected failure');
        return connection.query(sql, values);
      } };
    } });
    await assert.rejects(failing.set({ ...freshRead, id: `${id}-rollback` }), /Injected failure/);
    assert.equal((await store.get()).revision, before);
    assert.equal((await store.get()).marks.some(mark => mark.id === `${id}-rollback`), false);
  } finally { await pool.end(); }
});
