const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { initHabitsSchema, createHabitsStore } = require('./habits-store');

// Only opt in on the disposable local test cluster. Never use DATABASE_URL.
const socket = process.env.CP_TEST_PG_SOCKET;
test('PostgreSQL: habits persist across clients, preserve undo and serialize concurrent check-ins', { skip: !socket }, async () => {
  assert.match(socket, /^\/private\/tmp\/cp-sync-db\.[A-Za-z0-9]+$/);
  const schema = `habits_test_${process.pid}_${Date.now()}`;
  const config = { host: socket, port: 5432, database: 'postgres', user: process.env.USER };
  const admin = new Pool(config);
  const pool = new Pool({ ...config, options: `-c search_path=${schema}` });
  let created = false;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`); created = true;
    // Simulate the deployed four-habit schema and preserve an existing entry.
    await pool.query(`CREATE TABLE habit_checkins (
      logged_on date NOT NULL, habit_id text NOT NULL CHECK (habit_id IN ('protein', 'bath', 'walk', 'laptop')),
      completed boolean NOT NULL, revision bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (logged_on, habit_id));
      INSERT INTO habit_checkins (logged_on, habit_id, completed) VALUES ('2020-01-01', 'walk', true)`);
    await initHabitsSchema(pool); await initHabitsSchema(pool);
    const laptop = createHabitsStore(pool), phone = createHabitsStore(pool);
    assert.equal((await phone.listMarks('2020-01-01', '2020-01-01'))[0].completed, true);
    const date = '2020-01-08';
    const input = { completed: true, revision: null, timeZone: 'UTC' };
    const duplicates = await Promise.all([laptop.saveMark(date, 'laptop', input), phone.saveMark(date, 'laptop', input)]);
    assert.deepEqual(duplicates[0], duplicates[1]); assert.equal(duplicates[0].revision, 0);
    assert.equal((await phone.listMarks(date, date)).length, 1);
    await Promise.all([laptop.saveMark(date, 'protein', input), phone.saveMark(date, 'walk', input)]);
    assert.equal((await laptop.listMarks(date, date)).length, 3);
    const undo = await phone.saveMark(date, 'laptop', { ...input, completed: false, revision: 0 });
    assert.equal(undo.revision, 1); assert.equal(undo.completed, false);
    await assert.rejects(laptop.saveMark(date, 'laptop', { ...input, revision: 0 }), error => error.status === 409 && error.details.mark.completed === false);
    assert.deepEqual(await laptop.saveMark(date, 'laptop', { ...input, completed: false, revision: 0 }), undo);
    const racing = await Promise.allSettled([
      laptop.saveMark(date, 'bath', input), phone.saveMark(date, 'bath', { ...input, completed: false }),
    ]);
    assert.equal(racing.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(racing.find(result => result.status === 'rejected').reason.status, 409);
    await phone.saveMark('2020-01-07', 'laptop', input);
    assert.equal((await laptop.listMarks('2020-01-07', '2020-01-07'))[0].completed, true);
    assert.equal((await laptop.listMarks(date, date)).find(mark => mark.habitId === 'laptop').completed, false);
    const failing = createHabitsStore({ connect: async () => {
      const client = await pool.connect();
      return { release: () => client.release(), query: async (sql, values) => {
        const result = await client.query(sql, values);
        if (sql.startsWith('UPDATE habit_checkins')) throw new Error('Interrupted before commit');
        return result;
      } };
    } });
    await assert.rejects(failing.saveMark(date, 'laptop', { ...input, revision: 1 }), /Interrupted/);
    assert.deepEqual((await phone.listMarks(date, date)).find(mark => mark.habitId === 'laptop'), undo);
    assert.deepEqual(await phone.listRewards(), []);
    await phone.saveMark(date, 'cp_sitting', input);
    assert.deepEqual(await laptop.listRewards(), [{ date, basics: false, cp: true }]);
    const dayMarks = await laptop.listMarks(date, date);
    for (const habitId of ['protein', 'bath', 'walk', 'laptop']) {
      await laptop.saveMark(date, habitId, { ...input, revision: dayMarks.find(mark => mark.habitId === habitId).revision });
    }
    assert.deepEqual(await phone.listRewards(), [{ date, basics: true, cp: true }]);
    await phone.saveMark(date, 'cp_sitting', { ...input, completed: false, revision: 0 });
    assert.deepEqual(await laptop.listRewards(), [{ date, basics: true, cp: false }]);
    await phone.saveMark(date, 'cp_sitting', { ...input, revision: 1 });
    assert.deepEqual(await laptop.listRewards(), [{ date, basics: true, cp: true }]);
  } finally {
    await pool.end();
    // Exact schema created by this test in the explicit disposable cluster only.
    if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
