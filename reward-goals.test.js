const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Logic = require('./reward-goals-logic');
const Art = require('./reward-goals-art');
const { createDemoStore, DEMO_KEY } = require('./reward-goals');
const { registerRewardGoalsRoutes } = require('./reward-goals-routes');
const { initRewardGoalsSchema, RewardGoalError } = require('./reward-goals-store');
const ID = '113b1460-2214-4008-ae8a-905041ea9500';
const START = new Date('2026-12-20T12:00:00Z');
const NOW = new Date('2026-12-22T12:00:00Z');
const input = changes => ({ id: ID, title: 'Alarm clock', target: 200, shape: 'clock', color: 'rose', timeZone: 'UTC', ...changes });
const goal = changes => ({ ...input(), ...Logic.startDetails('UTC', [], START), revision: 0, claimedAt: null, claimedPoints: null, ...changes });
const task = (id, points, completedAt = NOW.getTime()) => ({ id, points, completedAt });
const mark = (habitId, date = '2026-12-20', completed = true) => ({ habitId, date, completed, revision: 0 });
const memory = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }; };
function legacyProgress(goal, tasks, marks, now) {
  const { earned, remaining, percent, ready, taskPoints, habitPoints } = Logic.presentFunded(goal, Logic.syncFunding(null, [goal], tasks, marks, now));
  return { earned, remaining, percent, ready, taskPoints, habitPoints };
}

test('validates targets, literal titles, fixed figures, time zones and exact action payloads', () => {
  assert.equal(Logic.validate(input({ title: '<script>alert(1)</script>', target: 0.25 })).ok, true);
  for (const value of [null, {}, input({ target: -1 }), input({ target: Infinity }), input({ target: '50' }),
    input({ target: 0.001 }), input({ target: 1000001 }), input({ title: ' ' }), input({ title: 'a'.repeat(121) }),
    input({ shape: '__proto__' }), input({ color: 'red;url(x)' }), input({ timeZone: 'badzone' }), input({ earned: 100 }), input({ id: 'x' })]) {
    assert.equal(Logic.validate(value).ok, false);
  }
  assert.equal(Logic.validate({ revision: 0 }, 'action').ok, true);
  assert.equal(Logic.validate({ revision: -1 }, 'action').ok, false);
  assert.equal(Logic.validate({ revision: 0, earned: 999 }, 'action').ok, false);
});

test('counts only new work; independent habits, decimals, deletions and duplicate tasks behave honestly', () => {
  const g = goal({ baselineHabits: ['protein'] });
  const tasks = [task('old', 50, START.getTime() - 1), task('new', 4), task('new', 4), task('fraction', 0.25), task('future', 9, NOW.getTime() + 1)];
  const marks = [mark('protein'), mark('walk'), mark('cp_sitting'), mark('bath', '2026-12-21'), mark('walk', '2026-12-19'), mark('walk', '2026-12-23')];
  assert.deepEqual(legacyProgress(g, tasks, marks, NOW), { earned: 6.5, remaining: 193.5, percent: 3.25, ready: false, taskPoints: 4.25, habitPoints: 2.25 });
  assert.equal(legacyProgress(g, tasks.filter(t => t.id !== 'new'), marks, NOW).earned, 2.5);
  assert.equal(legacyProgress(g, tasks, marks.filter(m => m.habitId !== 'walk'), NOW).earned, 5.5);
  assert.equal(legacyProgress(g, tasks, [...marks, ...marks], NOW).earned, 6.5);
  assert.equal(Logic.presentFunded({ ...g, creationPayload: input() }, Logic.syncFunding(null, [g], tasks, marks, NOW)).baselineHabits, undefined);
});

test('legacy preview projection remains readable for existing rewards', () => {
  const tasks = [task('work', 60)], clock = goal(), cake = goal({ target: 50 });
  assert.equal(legacyProgress(clock, tasks, [], NOW).earned, 60);
  assert.equal(legacyProgress(cake, tasks, [], NOW).percent, 100);
  const claimed = { ...cake, claimedAt: NOW.toISOString(), claimedPoints: 60 };
  assert.equal(legacyProgress(claimed, [], [], NOW).earned, 60, 'a claimed reward is a frozen receipt');
  assert.equal(legacyProgress(clock, tasks, [], NOW).earned, 60);
  assert.equal(legacyProgress({ ...claimed, claimedAt: null, claimedPoints: null }, [], [], NOW).earned, 0);
});

test('local-day baselines exclude existing habits and work across midnight', () => {
  const start = new Date('2026-12-20T20:00:00Z');
  const baseline = Logic.startDetails('Asia/Kolkata', [mark('walk', '2026-12-21')], start);
  assert.equal(baseline.startDate, '2026-12-21');
  const g = goal({ ...baseline, timeZone: 'Asia/Kolkata' });
  assert.equal(legacyProgress(g, [], [mark('walk', '2026-12-21'), mark('bath', '2026-12-21')], new Date(start.getTime() + 1000)).earned, 0.25);
  assert.equal(legacyProgress(g, [], [mark('walk', '2026-12-22')], NOW).earned, 1);
});

test('demo persists goals, safe create retries, revisions, claims and undo without touching other storage', async () => {
  const storage = memory(); storage.setItem('unrelated', 'keep');
  storage.setItem(DEMO_KEY, JSON.stringify({ goals: [], funding: Logic.emptyFunding() }));
  let instant = START, tasks = [], sequence = 1;
  const uuid = () => `113b1460-2214-4008-ae8a-${String(sequence++).padStart(12, '0')}`;
  const store = createDemoStore(storage, () => tasks, uuid, () => instant);
  const request = (url, method, body) => store.request('/api/reward-goals' + url, { method, body });
  const created = (await request('', 'POST', input({ target: 50 }))).goal;
  assert.equal(created.earned, 0);
  instant = NOW; tasks = [task('a', 50)];
  assert.equal((await request('', 'POST', input({ target: 50 }))).goal.createdAt, created.createdAt);
  await assert.rejects(request('', 'POST', input({ target: 99 })), error => error.status === 409);
  const claimed = (await request('/' + ID + '/claim', 'POST', { revision: 0 })).goal;
  assert.equal(claimed.earned, 50); assert.ok(claimed.claimedAt);
  await assert.rejects(request('/' + ID, 'PATCH', { revision: 0, title: 'Oops', target: 50, shape: 'cake', color: 'rose' }), error => error.status === 409);
  tasks = [];
  const reloaded = createDemoStore(storage, () => tasks, uuid, () => instant);
  assert.equal((await reloaded.request('/api/reward-goals')).goals.find(g => g.id === ID).earned, 50);
  const undone = (await request('/' + ID + '/unclaim', 'POST', { revision: claimed.revision })).goal;
  assert.equal(undone.earned, 0);
  await assert.rejects(request('/' + ID + '/claim', 'POST', { revision: undone.revision }), error => error.status === 409);
  await request('/' + ID, 'DELETE', { revision: undone.revision });
  assert.equal((await request('', 'GET')).goals.some(g => g.id === ID), false);
  assert.equal(storage.getItem('unrelated'), 'keep');
  const raw = storage.getItem(DEMO_KEY); storage.setItem = () => { throw new Error('quota'); };
  await assert.rejects(request('', 'POST', input()), /quota/); assert.equal(storage.getItem(DEMO_KEY), raw);
});

test('demo claim history survives undo, title edits, a second claim and card removal', async () => {
  const storage = memory(), tasks = [task('funded', 50)];
  const original = goal({ target: 50, title: 'First title', claimedAt: NOW.toISOString(), claimedPoints: 50, revision: 1 });
  storage.setItem(DEMO_KEY, JSON.stringify({ goals: [original] }));
  let instant = NOW;
  const createStore = () => createDemoStore(storage, () => tasks, () => ID, () => instant);
  const { request } = createStore();
  const base = '/api/reward-goals', cardPath = `${base}/${ID}`;
  const first = { title: 'First title', points: 50, claimedAt: NOW.toISOString(), undoneAt: null };
  // Legacy demo state already claimed the card, but never saved any history.
  assert.deepEqual((await request(base)).claims, [first]);
  assert.deepEqual((await request(base)).claims, [first], 'loading never adds the same legacy claim twice');
  instant = new Date(+NOW + 1000);
  const undone = (await request(`${cardPath}/unclaim`, { method: 'POST', body: { revision: 1 } })).goal;
  const firstUndone = { ...first, undoneAt: instant.toISOString() };
  const edited = (await request(cardPath, { method: 'PATCH', body: { revision: undone.revision, title: '<b>Second title</b>',
    target: 50, shape: 'clock', color: 'rose' } })).goal;
  instant = new Date(+NOW + 2000);
  const body = { revision: edited.revision };
  const saved = storage.getItem(DEMO_KEY), write = storage.setItem;
  storage.setItem = () => { throw new Error('quota'); };
  await assert.rejects(request(`${cardPath}/claim`, { method: 'POST', body }), /quota/);
  assert.equal(storage.getItem(DEMO_KEY), saved);
  storage.setItem = write;
  const claimed = (await request(`${cardPath}/claim`, { method: 'POST', body })).goal;
  await assert.rejects(request(`${cardPath}/claim`, { method: 'POST', body }), error => error.status === 409);
  await request(`${cardPath}/claim`, { method: 'POST', body: { revision: claimed.revision } });
  await request(cardPath, { method: 'DELETE', body: { revision: claimed.revision } });
  assert.deepEqual(await createStore().request(base), { goals: [], claims: [
    { title: '<b>Second title</b>', points: 50, claimedAt: instant.toISOString(), undoneAt: null }, firstUndone,
  ] });
  assert.deepEqual(tasks, [task('funded', 50)]);
});

test('removing a legacy claimed card before reading the demo list still keeps its claim', async () => {
  const storage = memory();
  const claimedAt = NOW.toISOString();
  storage.setItem(DEMO_KEY, JSON.stringify({ goals: [goal({ claimedAt, claimedPoints: 200, revision: 1 })] }));
  const { request } = createDemoStore(storage, () => [], () => ID, () => NOW);
  const base = '/api/reward-goals';
  await request(`${base}/${ID}`, { method: 'DELETE', body: { revision: 1 } });
  assert.deepEqual(await request(base), { goals: [], claims: [{ title: 'Alarm clock', points: 200, claimedAt, undoneAt: null }] });
});

test('schema preserves existing data and all eight endpoints authenticate before accessing reward data', async t => {
  const queries = []; await initRewardGoalsSchema({ query: async sql => queries.push(sql) });
  assert.match(queries.join(''), /CREATE TABLE IF NOT EXISTS reward_goals/);
  assert.doesNotMatch(queries.join(''), /DROP (TABLE|COLUMN)|TRUNCATE|DELETE /);
  assert.match(queries.join(''), /ADD COLUMN IF NOT EXISTS sort_order INTEGER/);
  assert.match(queries.join(''), /WHERE goal.id=positions.id AND goal.sort_order IS NULL/);
  assert.match(queries.join(''), /CREATE TABLE IF NOT EXISTS reward_funding/);
  assert.match(queries.join(''), /CREATE TABLE IF NOT EXISTS reward_claims/);
  const routes = [], auth = () => {};
  const app = Object.fromEntries(['get','post','patch','delete'].map(method => [method, (path, ...handlers) => routes.push({ path, handlers })]));
  const collection = { goals: [goal()], claims: [{ title: 'Clock', points: 50, claimedAt: NOW.toISOString(), undoneAt: null }] };
  const store = { list: async () => collection, create: async value => value, edit: async (_id, value) => value,
    claim: async (_id, value, undo) => ({ ...value, undo: !!undo }), remove: async () => ({ ok: true }), reorder: async () => [goal()],
    transfer: async () => ({ goals: [goal()] }) };
  registerRewardGoalsRoutes(app, auth, store); assert.equal(routes.length, 8);
  assert.ok(routes.findIndex(route => route.path === '/api/reward-goals/order') < routes.findIndex(route => route.path === '/api/reward-goals/:id'));
  const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  for (const route of routes) {
    assert.equal(route.handlers[0], auth);
    const res = response(); await route.handlers[1]({ params: { id: ID }, body: { revision: 0 } }, res); assert.equal(res.code, 200);
  }
  const listed = response(); await routes[0].handlers[1]({}, listed); assert.deepEqual(listed.body, collection);
  store.list = async () => { throw new RewardGoalError(409, 'Reload'); };
  const conflict = response(); await routes[0].handlers[1]({}, conflict); assert.equal(conflict.code, 409);
  t.mock.method(console, 'error', () => {});
  store.list = async () => { throw new Error('private database'); };
  const broken = response(); await routes[0].handlers[1]({}, broken); assert.equal(broken.code, 500); assert.doesNotMatch(JSON.stringify(broken.body), /private database/);
});

test('browser assets are explicitly served, lifecycle is wired, and task/focus/expense storage is untouched', () => {
  const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
  for (const file of ['reward-goals-logic.js', 'reward-goals-art.js', 'reward-goals.js', 'reward-goals.css']) {
    for (const owner of ['index.html', 'server.js', 'sw.js', 'scripts/preview-cp-notebook.js']) assert.ok(read(owner).includes(file), `${owner}: ${file}`);
  }
  assert.match(read('app.js'), /rewardGoalsUI\.open\(\)/);
  assert.match(read('app.js'), /rewardGoalsUI\.close\(\)/);
  assert.match(read('app.js'), /rewardGoalsUI\.resetDemo\(\)/);
  assert.doesNotMatch(read('reward-goals-store.js'), /UPDATE app_state|INSERT INTO habit_checkins|UPDATE habit_checkins|expenses|focus_sessions/);
  assert.doesNotMatch(read('reward-goals.js'), /innerHTML|insertAdjacentHTML/);
  assert.match(read('reward-goals.css'), /prefers-reduced-motion/);
  assert.match(read('server.js'), /app\.use\('\/assets', express\.static/);
  for (const name of ['lava-cake-v1.png', 'digital-clock-v1.png', 'pink-racerback-v1.png', 'pink-pearl-nails-v1.png']) {
    const file = `assets/rewards/${name}`;
    assert.equal(fs.readFileSync(path.join(__dirname, file)).subarray(1, 4).toString(), 'PNG');
    assert.ok(read('reward-goals-art.js').includes('/' + file));
    assert.ok(read('sw.js').includes('/' + file));
    assert.ok(read('scripts/preview-cp-notebook.js').includes(name));
  }
});

test('reference-inspired figures reveal the object height, keep stable shape IDs, and use local art only', () => {
  const doc = { createElementNS(_ns, tag) {
    return { tag, attrs: {}, children: [], style: { values: {}, setProperty(key, value) { this.values[key] = value; } },
      setAttribute(key, value) { this.attrs[key] = String(value); }, append(...children) { this.children.push(...children); } };
  } };
  const all = node => [node, ...node.children.flatMap(all)];
  const ids = new Set();
  for (const [shape, expectedY] of [['cake', 105.5], ['clock', 105.425], ['sports_bra', 105], ['nails', 105]]) {
    for (const percent of [0, -5, NaN, Infinity, 50, 100, 150]) {
      const tree = all(Art.figure(doc, shape, percent, '#d34b83'));
      const earned = tree.find(node => node.attrs.class === 'rg-image-earned');
      const isPositive = Number.isFinite(percent) && percent > 0;
      assert.equal(!!earned, isPositive);
      if (percent === 50) {
        const rect = tree.find(node => node.attrs.class === 'rg-image-level');
        assert.ok(Math.abs(parseFloat(rect.style.values['--fill-y']) - expectedY) < 0.001);
        assert.ok(earned.attrs['clip-path']);
      }
      if (percent >= 100 && Number.isFinite(percent)) assert.equal(earned.attrs['clip-path'], undefined, 'full artwork is revealed at the target');
      for (const node of tree) {
        if (node.attrs.href) assert.match(node.attrs.href, /^\/assets\/rewards\/(lava-cake|digital-clock|pink-racerback|pink-pearl-nails)-v1\.png$/);
        if (node.attrs.id) { assert.ok(!ids.has(node.attrs.id)); ids.add(node.attrs.id); }
      }
    }
  }
  for (const shape of ['gift', 'book', 'headphones', 'trip', '__proto__', 'https://untrusted/image.png']) {
    const tree = all(Art.figure(doc, shape, 50, '#d34b83'));
    assert.ok(tree.some(node => node.tag === 'path'));
    assert.ok(!tree.some(node => node.tag === 'image'), 'other presets and unknown IDs retain vector fallback');
  }
});

const rewardSet = (targets = [200, 50, 200]) => targets.map((target, index) => goal({
  id: `113b1460-2214-4008-ae8a-${String(index).padStart(12, '0')}`, target,
  shape: ['clock', 'cake', 'sports_bra'][index % 3],
}));
const balances = (goals, funding) => goals.map(g => Logic.presentFunded(g, funding).earned);

test('new points split equally, completed rewards step out, and excess flows to remaining goals', () => {
  const goals = rewardSet();
  let tasks = [task('start', 12)], state = Logic.syncFunding(Logic.emptyFunding(), goals, tasks, [], NOW);
  assert.deepEqual(balances(goals, state), [4, 4, 4]);
  tasks.push(task('work1', 100), task('work2', 38));
  state = Logic.syncFunding(state, goals, tasks, [], NOW);
  assert.deepEqual(balances(goals, state), [50, 50, 50]);
  tasks.push(task('work3', 60)); state = Logic.syncFunding(state, goals, tasks, [], NOW);
  assert.deepEqual(balances(goals, state), [80, 50, 80]);
  assert.deepEqual(Logic.syncFunding(state, goals, tasks, [], NOW), state, 'refresh never awards twice');
  const small = rewardSet([2, 10, 10]);
  assert.deepEqual(balances(small, Logic.syncFunding(Logic.emptyFunding(), small, [task('a', 12)], [], NOW)), [2, 5, 5]);
});

test('fractional remainders rotate without losing or inventing a hundredth', () => {
  const goals = rewardSet(), tasks = []; let state = Logic.emptyFunding();
  for (let i = 0; i < 30; i++) {
    tasks.push(task(String(i), 0.01)); state = Logic.syncFunding(state, goals, tasks, [], NOW);
    const values = balances(goals, state).map(value => Math.round(value * 100));
    assert.equal(values.reduce((a, b) => a + b, 0), i + 1);
    assert.ok(Math.max(...values) - Math.min(...values) <= 1);
  }
  assert.deepEqual(balances(goals, state), [0.1, 0.1, 0.1]);
});

test('adding, editing, claiming and removing goals cannot reallocate old points', () => {
  const goals = rewardSet([10, 10]);
  const tasks = [task('a', 12)];
  let state = Logic.syncFunding(Logic.emptyFunding(), goals, tasks, [], NOW);
  const added = { ...rewardSet()[2], createdAt: new Date(NOW.getTime() + 1).toISOString() };
  const later = new Date(NOW.getTime() + 1000);
  state = Logic.syncFunding(state, [...goals, added], tasks, [], later);
  assert.deepEqual(balances([...goals, added], state), [6, 6, 0]);
  goals[0].target = 6; goals[0].claimedAt = NOW.toISOString(); goals[0].claimedPoints = 6;
  tasks.push(task('b', 8, later.getTime())); state = Logic.syncFunding(state, [...goals, added], tasks, [], later);
  assert.deepEqual(balances([...goals, added], state), [6, 10, 4]);
  tasks.push(task('c', 6, later.getTime())); state = Logic.syncFunding(state, [added], tasks, [], later);
  assert.equal(balances([added], state)[0], 10, 'deleted rewards do not donate their old balance');
  assert.equal(state.balances[goals[1].id].task, 1000, 'allocation tombstones prevent reuse');
});

test('source corrections reverse saved split portions; receipts freeze and undo restores corrected balance', () => {
  const goals = rewardSet([2, 10, 10]);
  let state = Logic.syncFunding(Logic.emptyFunding(), goals, [task('a', 12)], [], NOW);
  goals[0].claimedAt = NOW.toISOString(); goals[0].claimedPoints = 2;
  state = Logic.syncFunding(state, goals, [task('a', 8)], [], NOW);
  assert.deepEqual(balances(goals, state), [2, 3, 3]);
  state = Logic.syncFunding(state, goals, [], [], NOW);
  assert.deepEqual(balances(goals, state), [2, 0, 0]);
  goals[0].claimedAt = null; goals[0].claimedPoints = null;
  assert.deepEqual(balances(goals, state), [0, 0, 0]);
  state = Logic.syncFunding(state, goals, [task('a', 12)], [], NOW);
  assert.deepEqual(balances(goals, state), [2, 5, 5]);
  state = Logic.syncFunding(state, goals, [task('a', 12, START.getTime() - 1)], [], NOW);
  assert.deepEqual(balances(goals, state), [0, 0, 0], 'moving a task before goal creation removes its allocation');
});

test('habit shares honor creation baselines and undo/retick without duplicate credit', () => {
  const goals = rewardSet().map(g => ({ ...g, baselineHabits: ['protein'] }));
  const marks = [mark('protein'), mark('walk'), mark('bath', '2026-12-21')];
  let state = Logic.syncFunding(Logic.emptyFunding(), goals, [], marks, NOW);
  assert.equal(Logic.round(balances(goals, state).reduce((a, b) => a + b, 0)), 1.25);
  state = Logic.syncFunding(state, goals, [], marks.filter(m => m.habitId !== 'walk'), NOW);
  assert.equal(Logic.round(balances(goals, state).reduce((a, b) => a + b, 0)), 0.25);
  state = Logic.syncFunding(state, goals, [], marks, NOW);
  assert.equal(Logic.round(balances(goals, state).reduce((a, b) => a + b, 0)), 1.25);
});

test('migration preserves earlier balances, splits only new points, and retains correction links', () => {
  const goals = rewardSet([200, 50]);
  let tasks = [task('old-preview', 22)];
  let state = Logic.syncFunding(null, goals, tasks, [], NOW);
  assert.deepEqual(balances(goals, state), [22, 22]);
  assert.equal(Logic.presentFunded(goals[0], state).carriedPoints, 22);
  tasks.push(task('new', 12)); state = Logic.syncFunding(state, goals, tasks, [], NOW);
  assert.deepEqual(balances(goals, state), [28, 28]);
  state = Logic.syncFunding(state, goals, tasks.filter(t => t.id !== 'old-preview'), [], NOW);
  assert.deepEqual(balances(goals, state), [6, 6]);
  assert.equal(Logic.presentFunded(goals[0], state).carriedPoints, 0);
});

test('no active capacity means no bank for future rewards; invalid funding is never reset', () => {
  const goals = rewardSet([1]);
  let state = Logic.syncFunding(Logic.emptyFunding(), goals, [task('a', 100)], [], NOW);
  assert.deepEqual(balances(goals, state), [1]);
  const added = rewardSet()[1]; state = Logic.syncFunding(state, [...goals, added], [task('a', 100)], [], NOW);
  assert.deepEqual(balances([...goals, added], state), [1, 0]);
  assert.throws(() => Logic.syncFunding({ version: 99 }, goals, [], [], NOW), /Nothing was overwritten/);
  assert.equal(Logic.suggestedShape('Pink racerback sports bra'), 'sports_bra');
  assert.equal(Logic.validate(input({ shape: 'sports_bra', target: 200 })).ok, true);
});

test('all point corrections settle before newly logged work fills reopened capacity', () => {
  const goals = rewardSet([12]);
  let state = Logic.syncFunding(Logic.emptyFunding(), goals, [task('a', 12)], [], NOW);
  state = Logic.syncFunding(state, goals, [task('a', 6), task('b', 6, NOW.getTime() - 1)], [], NOW);
  assert.deepEqual(balances(goals, state), [12]);
});

test('demo upgrades old local rewards in place and saves the split across reloads', async () => {
  const storage = memory(), goals = rewardSet([200, 50]);
  storage.setItem(DEMO_KEY, JSON.stringify({ goals }));
  let tasks = [task('old', 22)], instant = NOW;
  const store = createDemoStore(storage, () => tasks, () => ID, () => instant);
  const before = await store.request('/api/reward-goals');
  assert.deepEqual(before.goals.map(g => g.earned), [22, 22]);
  const bra = await store.request('/api/reward-goals', { method: 'POST', body: input({ title: 'Pink racerback sports bra', shape: 'sports_bra' }) });
  assert.equal(bra.goal.earned, 0);
  instant = new Date(NOW.getTime() + 1000); tasks.push(task('new', 12, instant.getTime()));
  const after = await store.request('/api/reward-goals');
  assert.deepEqual(after.goals.map(g => g.earned), [26, 26, 4]);
  const reloaded = createDemoStore(storage, () => tasks, () => ID, () => instant);
  assert.deepEqual((await reloaded.request('/api/reward-goals')).goals.map(g => g.earned), [26, 26, 4]);
});

test('manual ordering validates a complete, unique set of IDs and rejects stale lists', () => {
  const goals = rewardSet(), previousIds = goals.map(g => g.id), ids = [...previousIds].reverse();
  const valid = { ids, previousIds };
  assert.deepEqual(Logic.validateOrder(valid), { ok: true, value: valid });
  for (const payload of [null, [], {}, { ...valid, earned: 100 }, { ids: [ID, ID], previousIds: [ID, ID] },
    { ids: [ID], previousIds }, { ids: ['bad'], previousIds: ['bad'] }, { ids: Array(51).fill(ID), previousIds: [] }]) {
    assert.equal(Logic.validateOrder(payload).ok, false);
  }
  assert.deepEqual(Logic.reorder(goals, valid).value.map(g => g.id), ids);
  assert.deepEqual(goals.map(g => g.id), previousIds, 'does not mutate source objects');
  assert.equal(Logic.reorder([...goals].reverse(), valid).ok, true, 'identical retries are safe');
  assert.equal(Logic.reorder([goals[1], goals[0], goals[2]], valid).ok, false);
  assert.equal(Logic.reorder(goals.slice(1), valid).ok, false, 'deleted goals are not resurrected');
  assert.equal(Logic.reorder([...goals, goal()], valid).ok, false, 'new goals are not dropped');
});

test('demo order survives reload and edits, appends new rewards, and never changes points', async () => {
  const storage = memory(), goals = rewardSet(), tasks = [task('split', 12)];
  storage.setItem(DEMO_KEY, JSON.stringify({ goals, funding: Logic.emptyFunding() }));
  storage.setItem('unrelated', 'keep');
  const store = createDemoStore(storage, () => tasks, () => ID, () => NOW);
  const before = (await store.request('/api/reward-goals')).goals;
  const body = { previousIds: before.map(g => g.id), ids: [goals[2].id, goals[0].id, goals[1].id] };
  const reorder = () => store.request('/api/reward-goals/order', { method: 'PATCH', body });
  assert.deepEqual((await reorder()).goals.map(g => g.id), body.ids);
  assert.deepEqual((await reorder()).goals.map(g => g.id), body.ids);
  const after = (await store.request('/api/reward-goals')).goals;
  for (const item of after) assert.deepEqual(item, before.find(g => g.id === item.id));
  const reloaded = createDemoStore(storage, () => tasks, () => ID, () => NOW);
  assert.deepEqual((await reloaded.request('/api/reward-goals')).goals, after);
  await store.request('/api/reward-goals/' + goals[0].id, { method: 'PATCH', body: { revision: 0, title: 'Edited', target: 200, shape: 'clock', color: 'rose' } });
  assert.deepEqual((await store.request('/api/reward-goals')).goals.map(g => g.id), body.ids);
  await store.request('/api/reward-goals', { method: 'POST', body: input() });
  assert.deepEqual((await store.request('/api/reward-goals')).goals.map(g => g.id), [...body.ids, ID]);
  await assert.rejects(reorder(), error => error.status === 409);
  assert.equal(storage.getItem('unrelated'), 'keep');
  const raw = storage.getItem(DEMO_KEY), previousIds = [...body.ids, ID];
  storage.setItem = () => { throw new Error('quota'); };
  await assert.rejects(store.request('/api/reward-goals/order', { method: 'PATCH', body: { previousIds, ids: [...previousIds].reverse() } }), /quota/);
  assert.equal(storage.getItem(DEMO_KEY), raw);
});

test('display order does not influence future fractional point allocations', () => {
  const goals = rewardSet(), tasks = [task('first', 0.01)];
  const state = Logic.syncFunding(Logic.emptyFunding(), goals, tasks, [], NOW);
  tasks.push(task('next', 0.01));
  assert.deepEqual(Logic.syncFunding(state, goals, tasks, [], NOW), Logic.syncFunding(state, [...goals].reverse(), tasks, [], NOW));
});

test('100-point nails reward joins future quarter-point splits without moving existing balances', async () => {
  assert.equal(Logic.suggestedShape('Pink pearl nails'), 'nails');
  assert.equal(Logic.suggestedShape('A fresh manicure'), 'nails');
  const storage = memory(), tasks = [], goals = rewardSet();
  storage.setItem(DEMO_KEY, JSON.stringify({ goals, funding: Logic.emptyFunding() }));
  const store = createDemoStore(storage, () => tasks, () => ID, () => NOW);
  const nailInput = input({ title: 'Pink pearl nails', target: 100, shape: 'nails' });
  const created = (await store.request('/api/reward-goals', { method: 'POST', body: nailInput })).goal;
  assert.equal(created.target, 100); assert.equal(created.shape, 'nails'); assert.equal(created.earned, 0);
  tasks.push(task('quarter-1', 0.25));
  const first = (await store.request('/api/reward-goals')).goals;
  assert.deepEqual(first.map(g => g.earned), [0.07, 0.06, 0.06, 0.06]);
  for (let i = 2; i <= 4; i++) { tasks.push(task(`quarter-${i}`, 0.25)); await store.request('/api/reward-goals'); }
  const reloaded = createDemoStore(storage, () => tasks, () => ID, () => NOW);
  assert.deepEqual((await reloaded.request('/api/reward-goals')).goals.map(g => g.earned), [0.25, 0.25, 0.25, 0.25]);
  assert.deepEqual(tasks.map(t => t.points), [0.25, 0.25, 0.25, 0.25], 'daily task scores remain untouched');
});
