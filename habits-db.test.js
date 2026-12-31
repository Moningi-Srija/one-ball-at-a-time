const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const Logic = require('./habits-logic');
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
    // Simulate the previous schema and preserve existing entries, including CP.
    await pool.query(`CREATE TABLE habit_checkins (
      logged_on date NOT NULL, habit_id text NOT NULL CHECK (habit_id IN ('protein', 'bath', 'walk', 'laptop', 'cp_sitting')),
      completed boolean NOT NULL, revision bigint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (logged_on, habit_id));
      INSERT INTO habit_checkins (logged_on, habit_id, completed) VALUES ('2020-01-01', 'walk', true), ('2020-01-02', 'cp_sitting', true)`);
    await initHabitsSchema(pool); await initHabitsSchema(pool);
    const laptop = createHabitsStore(pool), phone = createHabitsStore(pool);
    assert.equal((await phone.listMarks('2020-01-01', '2020-01-01'))[0].completed, true);
    assert.deepEqual((await phone.listRewards()).find(day => day.date === '2020-01-02'), { date: '2020-01-02', completedHabits: ['cp_sitting'] });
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
    const historyBeforeCP = await phone.listMarks('2020-01-01', date);
    assert.deepEqual(await phone.listRewards(), Logic.rewardDays(historyBeforeCP));
    assert.equal(Logic.rewardPoints((await phone.listRewards()).find(reward => reward.date === '2020-01-01')), 1, 'existing walk check-in earns its own point');
    assert.equal(Logic.rewardPoints((await phone.listRewards()).find(reward => reward.date === '2020-01-07')), 0.25, 'laptop check-in earns points alone');
    await phone.saveMark(date, 'cp_sitting', input);
    assert.deepEqual(await laptop.listRewards(), Logic.rewardDays([...historyBeforeCP, { date, habitId: 'cp_sitting', completed: true }]));
    const dayMarks = await laptop.listMarks(date, date);
    for (const habitId of ['protein', 'bath', 'walk', 'laptop']) {
      await laptop.saveMark(date, habitId, { ...input, revision: dayMarks.find(mark => mark.habitId === habitId).revision });
    }
    const dayReward = async () => (await phone.listRewards()).find(reward => reward.date === date);
    assert.deepEqual(await dayReward(), { date, completedHabits: ['protein', 'bath', 'walk', 'laptop', 'cp_sitting'] });
    assert.equal(Logic.rewardPoints(await dayReward()), 2.75);
    await phone.saveMark(date, 'cp_sitting', { ...input, completed: false, revision: 0 });
    assert.deepEqual(await dayReward(), { date, completedHabits: ['protein', 'bath', 'walk', 'laptop'] });
    assert.equal(Logic.rewardPoints(await dayReward()), 1.75);
    await phone.saveMark(date, 'cp_sitting', { ...input, revision: 1 });
    assert.equal(Logic.rewardPoints(await dayReward()), 2.75);
    await phone.saveMark(date, 'walk', { ...input, completed: false, revision: 0 });
    assert.equal(Logic.rewardPoints(await dayReward()), 1.75, 'undoing walk leaves all other bonuses intact');
    await phone.saveMark(date, 'walk', { ...input, revision: 1 });
    await phone.saveMark(date, 'walk', { ...input, revision: 1 });
    assert.equal(Logic.rewardPoints(await dayReward()), 2.75, 'retick and duplicate retry do not double-award');
    const substack = await laptop.saveMark(date, 'substack_post', input);
    assert.equal(substack.revision, 0);
    assert.deepEqual(await phone.saveMark(date, 'substack_post', input), substack);
    assert.equal(Logic.rewardPoints(await dayReward()), 3);
    await phone.saveMark(date, 'substack_post', { ...input, completed: false, revision: substack.revision });
    assert.equal(Logic.rewardPoints(await dayReward()), 2.75, 'undoing Substack removes only its quarter point');
    await laptop.saveMark(date, 'substack_post', { ...input, revision: 1 });
    await initHabitsSchema(pool);
    assert.equal(Logic.rewardPoints(await dayReward()), 3, 'Substack survives another startup');
    for (const [i, habitId] of ['protein', 'bath', 'laptop', 'walk', 'cp_sitting'].entries()) {
      const singleDay = `2019-12-0${i + 1}`;
      await laptop.saveMark(singleDay, habitId, input);
      const single = (await phone.listRewards()).find(reward => reward.date === singleDay);
      assert.deepEqual(single, { date: singleDay, completedHabits: [habitId] });
      assert.equal(Logic.rewardPoints(single), i < 3 ? 0.25 : 1);
    }
  } finally {
    await pool.end();
    // Exact schema created by this test in the explicit disposable cluster only.
    if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
