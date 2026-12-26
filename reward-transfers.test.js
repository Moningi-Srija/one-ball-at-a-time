const test = require('node:test');
const assert = require('node:assert/strict');
const Logic = require('./reward-goals-logic');
const { createDemoStore, DEMO_KEY } = require('./reward-goals');
const START = new Date('2026-12-20T12:00:00Z'), NOW = new Date('2026-12-22T12:00:00Z');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const goals = () => [200, 100, 50].map((target, index) => ({ id: id(index + 1), title: ['Clock', 'Nails', 'Cake'][index],
  shape: ['clock', 'nails', 'cake'][index], color: 'rose', target, timeZone: 'UTC', ...Logic.startDetails('UTC', [], START),
  revision: 0, claimedAt: null, claimedPoints: null }));
const task = (points, key = 'work') => ({ id: key, points, completedAt: NOW.getTime() });
const payload = (items, overrides = {}) => ({ id: id(100), fromId: items[0].id, toId: items[1].id, amount: 10,
  fromRevision: items[0].revision, toRevision: items[1].revision, ...overrides });
const balances = (items, funding) => items.map(g => Logic.presentFunded(g, funding).earned);
function move(funding, items, input) {
  const checked = Logic.validateTransfer(input); assert.equal(checked.ok, true, checked.error);
  const result = Logic.transferFunding(funding, items, checked.value, NOW); assert.equal(result.ok, true, result.error);
  return result.value.funding;
}

test('transfer payload requires distinct rewards, revisions, a stable ID and positive hundredths', () => {
  const input = payload(goals());
  for (const amount of [0.01, 0.25, 10, 1000000]) assert.equal(Logic.validateTransfer({ ...input, amount }).ok, true);
  for (const bad of [null, [], {}, { ...input, extra: true }, { ...input, id: 'bad' }, { ...input, fromId: input.toId },
    { ...input, fromRevision: -1 }, { ...input, toRevision: undefined }, ...[0, -1, NaN, Infinity, '10', 0.001, 1000001].map(amount => ({ ...input, amount }))]) {
    assert.equal(Logic.validateTransfer(bad).ok, false);
  }
});

test('moving points conserves totals, survives reconciliation and retains the original source', () => {
  const items = goals(), tasks = [task(60)];
  const before = Logic.syncFunding(Logic.emptyFunding(), items, tasks, [], NOW), original = JSON.stringify(before);
  const moved = move(before, items, payload(items));
  assert.equal(JSON.stringify(before), original, 'input ledger is not mutated');
  assert.deepEqual(balances(items, moved), [10, 30, 20]);
  assert.deepEqual(balances(items, Logic.syncFunding(moved, items, tasks, [], NOW)), [10, 30, 20]);
  assert.deepEqual(balances(items, Logic.syncFunding(moved, items, [], [], NOW)), [0, 0, 0], 'deleting a task corrects its moved points too');
  assert.equal(tasks[0].points, 60, 'daily score is not changed');
});

test('same transfer retry cannot spend twice, even after revisions, deletion or source correction', () => {
  const items = goals(), input = payload(items);
  const before = Logic.syncFunding(Logic.emptyFunding(), items, [task(60)], [], NOW);
  const moved = move(before, items, input); items[0].revision++; items[1].revision++;
  const retry = Logic.transferFunding(moved, items, input, NOW);
  assert.equal(retry.value.replayed, true); assert.deepEqual(retry.value.funding, moved);
  assert.equal(Logic.transferFunding(moved, items, { ...input, amount: 11 }, NOW).ok, false);
  const corrected = Logic.syncFunding(moved, items.slice(1), [], [], NOW);
  assert.equal(Logic.transferFunding(corrected, items.slice(1), input, NOW).value.replayed, true);
  assert.deepEqual(balances(items, corrected), [0, 0, 0]);
});

test('stale, overdrawn, over-target, collected and removed reward transfers are rejected atomically', () => {
  const items = goals(), before = Logic.syncFunding(Logic.emptyFunding(), items, [task(60)], [], NOW);
  const original = JSON.stringify(before), input = payload(items);
  for (const [list, body] of [
    [items, { ...input, amount: 21 }], [items, { ...input, fromRevision: 1 }], [items, { ...input, toRevision: 1 }],
    [items.map(g => g.id === input.toId ? { ...g, target: 25 } : g), input],
    [items.map(g => g.id === input.fromId ? { ...g, claimedAt: NOW.toISOString(), claimedPoints: 20 } : g), input],
    [items.map(g => g.id === input.toId ? { ...g, claimedAt: NOW.toISOString(), claimedPoints: 20 } : g), input],
    [items.slice(1), input],
  ]) {
    const result = Logic.transferFunding(before, list, body, NOW);
    assert.equal(result.ok, false); assert.equal(result.status, 409); assert.equal(JSON.stringify(before), original);
  }
});

test('chains of transfers preserve task/habit breakdowns and follow later corrections', () => {
  const items = goals(), tasks = [task(12)], marks = [{ date: '2026-12-22', habitId: 'walk', completed: true, revision: 0 }];
  let state = Logic.syncFunding(Logic.emptyFunding(), items, tasks, marks, NOW);
  state = move(state, items, payload(items, { amount: 4.25 }));
  state = move(state, items, payload(items, { id: id(101), fromId: items[1].id, toId: items[2].id, amount: 6 }));
  assert.equal(Logic.round(balances(items, state).reduce((a, b) => a + b)), 13);
  state = Logic.syncFunding(state, items, tasks, [], NOW);
  assert.equal(Logic.round(balances(items, state).reduce((a, b) => a + b)), 12);
  assert.ok(items.every(g => Logic.presentFunded(g, state).habitPoints === 0));
  state = Logic.syncFunding(state, items, [], [], NOW);
  assert.deepEqual(balances(items, state), [0, 0, 0]);
});

test('legacy carry-over transfers cannot manufacture fractions when an original task shrinks', () => {
  const items = goals();
  let state = Logic.syncFunding(null, items.slice(0, 2), [task(10)], [], NOW);
  state = Logic.syncFunding(state, items, [task(10)], [], NOW);
  state = move(state, items, payload(items, { toId: items[2].id, amount: 0.01 }));
  assert.deepEqual(balances(items, state), [9.99, 10, 0.01]);
  const halved = Logic.syncFunding(state, items, [task(5)], [], NOW);
  assert.equal(Logic.round(balances(items, halved).reduce((a, b) => a + b)), 10, 'round the original legacy bucket, not each transfer recipient');
  state = move(state, items, payload(items, { id: id(102), fromId: items[1].id, toId: items[2].id, amount: 3.25 }));
  state = move(state, items, payload(items, { id: id(103), fromId: items[2].id, toId: items[0].id, amount: 1.01 }));
  state = Logic.syncFunding(state, items, [task(3.33)], [], NOW);
  assert.equal(Logic.round(balances(items, state).reduce((a, b) => a + b)), 6.66);
  for (const goal of items) assert.equal(Logic.presentFunded(goal, state).carriedPoints, Logic.presentFunded(goal, state).earned);
  state = Logic.syncFunding(state, items, [], [], NOW);
  assert.deepEqual(balances(items, state), [0, 0, 0]);
});

test('quarter-point transfer and repeated partial corrections conserve every hundredth', () => {
  const items = goals();
  let state = Logic.syncFunding(Logic.emptyFunding(), items, [task(0.75)], [], NOW);
  state = move(state, items, payload(items, { amount: 0.25 }));
  assert.deepEqual(balances(items, state), [0, 0.5, 0.25]);
  for (const value of [0.5, 0.25, 0.1, 0.01, 0]) {
    state = Logic.syncFunding(state, items, [task(value)], [], NOW);
    assert.equal(Logic.round(balances(items, state).reduce((a, b) => a + b)), value);
    assert.ok(balances(items, state).every(value => value >= 0));
  }
});

test('filling a reward by transfer stops its share; moving from a full unclaimed reward reopens it', () => {
  const items = goals(); items[1].target = 30;
  let state = Logic.syncFunding(Logic.emptyFunding(), items, [task(60)], [], NOW);
  state = move(state, items, payload(items));
  assert.equal(Logic.presentFunded(items[1], state).ready, true);
  state = Logic.syncFunding(state, items, [task(60), task(2, 'new')], [], NOW);
  assert.deepEqual(balances(items, state), [11, 30, 21]);
  state = move(state, items, payload(items, { id: id(104), fromId: items[1].id, toId: items[0].id, amount: 1 }));
  state = Logic.syncFunding(state, items, [task(60), task(2, 'new'), task(3, 'next')], [], NOW);
  assert.deepEqual(balances(items, state), [13, 30, 22]);
});

test('claimed receipts stay frozen after correction and undo reveals the corrected moved balance', () => {
  const items = goals(); items[1].target = 30;
  let state = Logic.syncFunding(Logic.emptyFunding(), items, [task(60)], [], NOW);
  state = move(state, items, payload(items));
  items[1].claimedAt = NOW.toISOString(); items[1].claimedPoints = 30;
  state = Logic.syncFunding(state, items, [], [], NOW);
  assert.deepEqual(balances(items, state), [0, 30, 0]);
  items[1].claimedAt = null; items[1].claimedPoints = null;
  assert.deepEqual(balances(items, state), [0, 0, 0]);
});

test('demo transfer persists atomically, rejects stale tabs and leaves daily score storage untouched', async () => {
  const values = new Map(), items = goals(), tasks = [task(60)];
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  storage.setItem(DEMO_KEY, JSON.stringify({ goals: items, funding: Logic.emptyFunding() }));
  storage.setItem('one-ball-at-a-time-demo-v1', JSON.stringify({ log: tasks }));
  const daily = storage.getItem('one-ball-at-a-time-demo-v1'), store = createDemoStore(storage, () => tasks, () => id(999), () => NOW);
  const body = payload(items, { amount: 0.25 });
  const request = input => store.request('/api/reward-goals/transfers', { method: 'POST', body: input });
  const [first, duplicate] = await Promise.all([request(body), request(body)]);
  assert.deepEqual(first, duplicate); assert.deepEqual(first.goals.map(g => g.earned), [19.75, 20.25, 20]);
  assert.deepEqual(first.goals.map(g => g.revision), [1, 1, 0]);
  await assert.rejects(request({ ...body, id: id(101) }), error => error.status === 409);
  const reloaded = createDemoStore(storage, () => tasks, () => id(999), () => NOW);
  assert.deepEqual((await reloaded.request('/api/reward-goals')).goals, first.goals);
  const before = storage.getItem(DEMO_KEY), write = storage.setItem;
  storage.setItem = () => { throw new Error('quota'); };
  const next = { ...body, id: id(102), fromRevision: 1, toRevision: 1 };
  await assert.rejects(request(next), /quota/); assert.equal(storage.getItem(DEMO_KEY), before);
  storage.setItem = write; await request(next);
  assert.equal(storage.getItem('one-ball-at-a-time-demo-v1'), daily);
  assert.equal(tasks[0].points, 60);
});
