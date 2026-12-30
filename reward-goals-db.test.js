const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { initRewardGoalsSchema, createRewardGoalsStore } = require('./reward-goals-store');
const { initHabitsSchema } = require('./habits-store');
const socket = process.env.CP_TEST_PG_SOCKET;
test('PostgreSQL splits shared points once across devices, preserves balances and claims safely', { skip: !socket }, async () => {
  assert.match(socket, /^\/private\/tmp\/cp-sync-db\.[A-Za-z0-9]+$/);
  const schema = `rewards_test_${process.pid}_${Date.now()}`;
  const config = { host: socket, port: 5432, database: 'postgres', user: process.env.USER };
  const admin = new Pool(config), pool = new Pool({ ...config, options: `-c search_path=${schema}` });
  let created = false, instant = new Date('2026-12-20T12:00:00Z');
  const id = '113b1460-2214-4008-ae8a-905041ea9500', other = '113b1460-2214-4008-ae8a-905041ea9501';
  const payload = { id, title: 'Clock', target: 50, shape: 'clock', color: 'rose', timeZone: 'UTC' };
  try {
    await admin.query(`CREATE SCHEMA ${schema}`); created = true;
    await pool.query('CREATE TABLE app_state (key TEXT PRIMARY KEY, value JSONB)');
    await pool.query("INSERT INTO app_state VALUES ('log', $1::jsonb)", [JSON.stringify([{ id: 'old', points: 100, completedAt: instant.getTime() - 1 }])]);
    await initHabitsSchema(pool); await initRewardGoalsSchema(pool); await initRewardGoalsSchema(pool);
    await pool.query("INSERT INTO habit_checkins (logged_on,habit_id,completed) VALUES ('2026-12-20','walk',true)");
    const laptop = createRewardGoalsStore(pool, () => instant), phone = createRewardGoalsStore(pool, () => instant);
    const twins = await Promise.all([laptop.create(payload), phone.create(payload)]);
    assert.equal(twins[0].id, twins[1].id); assert.equal(twins[0].earned, 0); assert.equal(twins[0].baselineHabits, undefined);
    assert.equal((await phone.list()).goals.length, 1);
    await phone.create({ ...payload, id: other, target: 200 });
    assert.deepEqual((await phone.list()).goals.map(g => g.id), [id, other]);
    // Model the pre-ordering schema only in this disposable test schema.
    await pool.query('ALTER TABLE reward_goals DROP COLUMN sort_order');
    await initRewardGoalsSchema(pool);
    assert.deepEqual((await phone.list()).goals.map(g => g.id), [id, other], 'migration preserves the old timestamp/ID order');
    await laptop.reorder({ previousIds: [id, other], ids: [other, id] });
    await initRewardGoalsSchema(pool);
    assert.deepEqual((await phone.list()).goals.map(g => g.id), [other, id], 'saved order survives schema initialization and device changes');
    await assert.rejects(laptop.create({ ...payload, title: 'Different' }), error => error.status === 409);
    await assert.rejects(laptop.claim(id, { revision: 0 }), error => error.status === 409);
    instant = new Date('2026-12-21T12:00:00Z');
    await pool.query("UPDATE app_state SET value=$1::jsonb WHERE key='log'", [JSON.stringify([{ id: 'new', points: 49, completedAt: instant.getTime() }])]);
    await pool.query("INSERT INTO habit_checkins (logged_on,habit_id,completed) VALUES ('2026-12-21','walk',true),('2026-12-21','protein',true)");
    const { goals: scores } = await phone.list(); assert.equal(scores.reduce((sum, g) => sum + g.earned, 0), 50.25);
    assert.deepEqual(scores.map(g => g.earned).sort(), [25.12, 25.13]);
    await pool.query("UPDATE app_state SET value=$1::jsonb WHERE key='log'", [JSON.stringify([
      { id: 'new', points: 49, completedAt: instant.getTime() },
      { id: 'more', points: 49.75, completedAt: instant.getTime() },
    ])]);
    const parallel = await Promise.all([laptop.list(), phone.list(), laptop.list()]);
    assert.ok(parallel.every(({ goals }) => goals.every(g => g.earned === 50)), 'concurrent refreshes must not double allocate');
    const edited = await laptop.edit(id, { revision: 0, title: 'Better clock', target: 50, shape: 'clock', color: 'mint' });
    assert.equal(edited.createdAt, twins[0].createdAt); assert.equal(edited.earned, 50);
    assert.deepEqual((await phone.list()).goals.map(g => g.id), [other, id], 'editing does not move a card');
    await assert.rejects(phone.edit(id, { revision: 0, title: 'Stale', target: 50, shape: 'clock', color: 'mint' }), error => error.status === 409);
    const claims = await Promise.allSettled([laptop.claim(id, { revision: 1 }), phone.claim(id, { revision: 1 })]);
    assert.equal(claims.filter(r => r.status === 'fulfilled').length, 1);
    const claimed = claims.find(r => r.status === 'fulfilled').value; assert.ok(claimed.claimedAt);
    const receipt = { title: 'Better clock', points: 50, claimedAt: instant.toISOString(), undoneAt: null };
    await laptop.claim(id, { revision: claimed.revision });
    assert.deepEqual((await phone.list()).claims, [receipt], 'only one receipt after concurrent and repeated taps');
    await pool.query("UPDATE app_state SET value='[]'::jsonb WHERE key='log'");
    const { goals: corrected } = await phone.list();
    assert.equal(corrected.find(g => g.id === id).earned, 50); assert.equal(corrected.find(g => g.id === other).earned, 0.62);
    const undone = await phone.claim(id, { revision: claimed.revision }, true); assert.equal(undone.earned, 0.63);
    await phone.remove(id, { revision: undone.revision });
    assert.equal((await laptop.list()).goals.length, 1);
    const undoneReceipt = { ...receipt, undoneAt: instant.toISOString() };
    assert.deepEqual((await laptop.list()).claims, [undoneReceipt]);
    const braId = '113b1460-2214-4008-ae8a-905041ea9502';
    const bra = await laptop.create({ ...payload, id: braId, title: 'Pink racerback sports bra', shape: 'sports_bra', target: 200 });
    assert.equal(bra.earned, 0);
    instant = new Date(instant.getTime() + 1000);
    await pool.query("UPDATE app_state SET value=$1::jsonb WHERE key='log'", [JSON.stringify([{ id: 'fresh', points: 12, completedAt: instant.getTime() }])]);
    const { goals: next } = await phone.list();
    assert.deepEqual(next.map(g => g.id), [other, braId], 'new rewards append without disturbing saved order');
    await assert.rejects(laptop.reorder({ previousIds: [other, id], ids: [id, other] }), error => error.status === 409);
    const reordered = await laptop.reorder({ previousIds: [other, braId], ids: [braId, other] });
    assert.deepEqual(reordered, [next[1], next[0]], 'reordering changes no balances or task revisions');
    assert.deepEqual((await phone.list()).goals.map(g => g.id), [braId, other]);
    assert.equal(next.find(g => g.id === braId).earned, 6);
    assert.equal(next.find(g => g.id === other).earned, 6.62);
    const nailsId = '113b1460-2214-4008-ae8a-905041ea9503';
    const nails = await laptop.create({ ...payload, id: nailsId, title: 'Pink pearl nails', shape: 'nails', target: 100 });
    assert.equal(nails.earned, 0); assert.equal(nails.target, 100); assert.equal(nails.shape, 'nails');
    await initRewardGoalsSchema(pool);
    const { goals: withNails } = await phone.list();
    assert.deepEqual(withNails.map(g => g.id), [braId, other, nailsId]);
    assert.equal(withNails.find(g => g.id === other).earned, 6.62);
    assert.equal(withNails.find(g => g.id === nailsId).shape, 'nails');
    const dailyBefore = (await pool.query("SELECT value FROM app_state WHERE key='log'")).rows[0].value;
    const transfer = { id: '113b1460-2214-4008-ae8a-905041ea9510', fromId: other, toId: nailsId, amount: 0.25,
      fromRevision: withNails.find(g => g.id === other).revision, toRevision: nails.revision };
    const duplicates = await Promise.all([laptop.transfer(transfer), phone.transfer(transfer)]);
    assert.deepEqual(duplicates[0], duplicates[1], 'same transfer from two devices is applied once');
    const moved = duplicates[0].goals;
    assert.equal(moved.find(g => g.id === other).earned, 6.37);
    assert.equal(moved.find(g => g.id === nailsId).earned, 0.25);
    assert.equal(moved.find(g => g.id === other).revision, transfer.fromRevision + 1);
    assert.equal(moved.find(g => g.id === nailsId).revision, transfer.toRevision + 1);
    const race = await Promise.allSettled([
      laptop.transfer({ ...transfer, id: '113b1460-2214-4008-ae8a-905041ea9511', amount: 2,
        fromRevision: transfer.fromRevision + 1, toRevision: transfer.toRevision + 1 }),
      phone.transfer({ ...transfer, id: '113b1460-2214-4008-ae8a-905041ea9512', amount: 0.5, toId: braId,
        fromRevision: transfer.fromRevision + 1, toRevision: moved.find(g => g.id === braId).revision }),
    ]);
    assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(race.find(result => result.status === 'rejected').reason.status, 409);
    const { goals: afterRace } = await phone.list();
    assert.equal(Math.round(afterRace.reduce((sum, goal) => sum + goal.earned, 0) * 100), 1262);
    assert.deepEqual((await pool.query("SELECT value FROM app_state WHERE key='log'")).rows[0].value, dailyBefore, 'transfers never update daily scores');
    const ledger = (await pool.query('SELECT state FROM reward_funding')).rows[0].state;
    assert.equal(Object.keys(ledger.transfers).length, 2);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM reward_funding')).rows[0].n, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM habit_checkins')).rows[0].n, 3);

    // Model a claim saved by the previous version (live card only).
    await pool.query('UPDATE reward_goals SET claimed_at=$2,claimed_points=200,revision=revision+1 WHERE id=$1', [other, instant.toISOString()]);
    await initRewardGoalsSchema(pool); await initRewardGoalsSchema(pool);
    const legacy = { title: 'Clock', points: 200, claimedAt: instant.toISOString(), undoneAt: null };
    const backfilled = await phone.list();
    assert.deepEqual(backfilled.claims, [legacy, undoneReceipt]);
    await phone.remove(other, { revision: backfilled.goals.find(g => g.id === other).revision });
    assert.deepEqual((await laptop.list()).claims, [legacy, undoneReceipt], 'removing a claimed card retains the original receipt');

    // A failed receipt write must roll back the card update as well.
    const ready = await laptop.edit(braId, { revision: afterRace.find(g => g.id === braId).revision,
      title: 'Receipt rollback test', target: 1, shape: 'sports_bra', color: 'rose' });
    await pool.query("ALTER TABLE reward_claims ADD CHECK (title <> 'Receipt rollback test')");
    await assert.rejects(laptop.claim(braId, { revision: ready.revision }), { code: '23514' });
    const afterFailure = await phone.list();
    assert.deepEqual(afterFailure.goals.find(g => g.id === braId), ready);
    assert.deepEqual(afterFailure.claims, [legacy, undoneReceipt]);
    assert.deepEqual((await pool.query("SELECT value FROM app_state WHERE key='log'")).rows[0].value, dailyBefore);
  } finally {
    await pool.end(); if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();
  }
});
