const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Logic = require('./habits-logic');
const { createDemoStore, DEMO_KEY, mount } = require('./habits');
const { createHabitsStore, initHabitsSchema, HabitsError } = require('./habits-store');
const { registerHabitsRoutes } = require('./habits-routes');

const DATE = '2020-01-08';
const NOW = new Date(`${DATE}T12:00:00Z`);
const payload = changes => ({ completed: true, timeZone: 'UTC', revision: null, ...changes });
const mark = changes => ({ date: DATE, habitId: 'laptop', completed: true, revision: 0, ...changes });
const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test('existing habit IDs are preserved and Substack has its own check-in', () => {
  assert.deepEqual(Logic.HABITS.map(h => h.id), ['protein', 'bath', 'walk', 'laptop', 'cp_sitting', 'substack_post']);
  assert.equal(Logic.HABITS[3].detail, 'Showing up counts.');
  assert.equal(Logic.countForDay([mark(), mark({ habitId: 'walk' }), mark({ habitId: 'bath', completed: false }), mark({ date: '2020-01-07' })], DATE), 2);
});

test('date ranges and weeks handle year boundaries and reject invalid/big ranges', () => {
  assert.deepEqual(Logic.weekDates('2020-01-01'), ['2019-12-30', '2019-12-31', '2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05']);
  assert.equal(Logic.validateRange('2020-01-01', '2020-01-31').ok, true);
  for (const range of [['2020-02-30', '2020-03-01'], ['2020-01-02', '2020-01-01'], ['2020-01-01', '2020-02-01'], [[], DATE], ['1999-12-31', DATE]]) {
    assert.equal(Logic.validateRange(...range).ok, false);
  }
});

test('save validation permits past corrections, respects local day and rejects malformed values', () => {
  assert.equal(Logic.validateSave('2020-01-07', 'walk', payload(), NOW).ok, true);
  const boundary = new Date('2020-01-08T20:00:00Z');
  assert.equal(Logic.validateSave('2020-01-09', 'protein', payload({ timeZone: 'Asia/Kolkata' }), boundary).ok, true);
  assert.equal(Logic.validateSave('2020-01-09', 'protein', payload(), boundary).ok, false);
  for (const bad of [null, [], {}, payload({ completed: 1 }), payload({ revision: -1 }), payload({ revision: 0.25 }),
    payload({ revision: Number.MAX_SAFE_INTEGER }), payload({ timeZone: 'invented' }), payload({ extra: true })]) {
    assert.equal(Logic.validateSave(DATE, 'walk', bad, NOW).ok, false);
  }
  assert.equal(Logic.validateSave(DATE, 'unknown', payload(), NOW).ok, false);
  assert.equal(Logic.validateSave('2020-02-30', 'walk', payload(), NOW).ok, false);
});

test('loaded records are validated and expose only required fields', () => {
  assert.deepEqual(Logic.validateMarks([mark({ internal: 'private' })]).value, [mark()]);
  for (const records of [null, {}, [mark(), mark()], [mark({ revision: '0' })], [mark({ habitId: 'unknown' })], [mark({ completed: 'yes' })]]) {
    assert.equal(Logic.validateMarks(records).ok, false);
  }
});

test('demo saves, undo tombstones, reload, old dates and conflicting writes stay isolated', async () => {
  const storage = memory(); const store = createDemoStore(storage, () => NOW);
  const url = `/api/habits/${DATE}/laptop`;
  const first = await store.request(url, { method: 'PUT', body: payload() });
  assert.deepEqual(first.mark, mark());
  assert.deepEqual(await store.request(url, { method: 'PUT', body: payload() }), first);
  const undone = await store.request(url, { method: 'PUT', body: payload({ completed: false, revision: 0 }) });
  assert.deepEqual(undone.mark, mark({ completed: false, revision: 1 }));
  await assert.rejects(store.request(url, { method: 'PUT', body: payload({ revision: 0 }) }), err => err.status === 409 && err.payload.mark.revision === 1);
  await store.request('/api/habits/2020-01-07/walk', { method: 'PUT', body: payload() });
  const reloaded = createDemoStore(storage, () => NOW);
  assert.equal((await reloaded.request('/api/habits?from=2020-01-06&to=2020-01-12')).marks.length, 2);
  assert.equal((await reloaded.request('/api/habits?from=2020-01-08&to=2020-01-08')).marks.length, 1);
  reloaded.reset(); assert.equal(storage.getItem(DEMO_KEY), null);
});

test('corrupted demo data is not overwritten; storage failures do not report a saved mark', async () => {
  const storage = memory(); storage.setItem(DEMO_KEY, 'broken data');
  const store = createDemoStore(storage, () => NOW);
  await assert.rejects(store.request(`/api/habits/${DATE}/bath`, { method: 'PUT', body: payload() }), /Nothing has been overwritten/);
  assert.equal(storage.getItem(DEMO_KEY), 'broken data');
  const unavailable = createDemoStore({ getItem: () => null, setItem() { throw new Error('quota'); } }, () => NOW);
  await assert.rejects(unavailable.request(`/api/habits/${DATE}/walk`, { method: 'PUT', body: payload() }), /quota/);
});

function mockStore(implementation) {
  const calls = []; let released = 0;
  const query = async (sql, values) => {
    calls.push({ sql, values });
    if (/^(BEGIN|COMMIT|ROLLBACK)$|pg_advisory_xact_lock/.test(sql)) return { rows: [] };
    return implementation(sql, values);
  };
  return { store: createHabitsStore({ query, connect: async () => ({ query, release() { released++; } }) }), calls, released: () => released };
}

test('schema is additive and uniquely keys each habit/day with bounded stable IDs', async () => {
  let schema = '';
  await initHabitsSchema({ query: async sql => { schema += sql; } });
  assert.match(schema, /CREATE TABLE IF NOT EXISTS habit_checkins/);
  assert.match(schema, /PRIMARY KEY \(logged_on, habit_id\)/);
  assert.match(schema, /'protein', 'bath', 'walk', 'laptop'/);
  assert.match(schema, /DROP CONSTRAINT IF EXISTS habit_checkins_habit_id_check/);
  const checks = [...schema.matchAll(/habit_id IN \(([^)]+)\)/g)];
  assert.equal(checks.length, 2);
  for (const [, ids] of checks) assert.deepEqual(ids.split(', ').map(id => id.slice(1, -1)), Logic.HABITS.map(habit => habit.id));
  assert.doesNotMatch(schema, /\b(DROP TABLE|DELETE|TRUNCATE|UPDATE)\b/);
});

test('store listing is bounded and parameterized; invalid ranges never query', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    assert.match(sql, /BETWEEN \$1 AND \$2/); assert.deepEqual(values, [DATE, DATE]);
    return { rows: [mark({ revision: '3', privateField: 'secret' })] };
  });
  assert.deepEqual(await store.listMarks(DATE, DATE), [mark({ revision: 3 })]);
  await assert.rejects(store.listMarks('not a date', DATE), err => err.status === 400);
  assert.equal(calls.length, 1);
});

test('store returns each completed habit, including partial days, without calculating weights in SQL', async () => {
  const { store } = mockStore(async sql => {
    assert.match(sql, /WHERE completed GROUP BY logged_on/);
    assert.doesNotMatch(sql, /HAVING|COUNT\(|1\.25|2\.25/);
    return { rows: [{ date: DATE, completedHabits: ['walk', 'protein'], internal: 'private' }] };
  });
  assert.deepEqual(await store.listRewards(), [{ date: DATE, completedHabits: ['protein', 'walk'] }]);
});

test('new store marks are locked then inserted and released', async () => {
  const { store, calls, released } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) return { rows: [] };
    assert.match(sql, /INSERT INTO habit_checkins/); assert.deepEqual(values, [DATE, 'laptop', true]);
    return { rows: [mark({ revision: '0' })] };
  });
  assert.deepEqual(await store.saveMark(DATE, 'laptop', payload()), mark());
  assert.equal(calls[0].sql, 'BEGIN');
  assert.deepEqual(calls[1].values, [`habit:${DATE}:laptop`]);
  assert.equal(calls.at(-1).sql, 'COMMIT'); assert.equal(released(), 1);
});

test('undo increments revision and keeps a false row; identical retries do not mutate', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) return { rows: [mark()] };
    assert.match(sql, /UPDATE habit_checkins/); assert.match(sql, /revision = revision \+ 1/);
    assert.deepEqual(values, [DATE, 'laptop', false]); return { rows: [mark({ completed: false, revision: '1' })] };
  });
  assert.deepEqual(await store.saveMark(DATE, 'laptop', payload({ completed: false, revision: 0 })), mark({ completed: false, revision: 1 }));
  assert.equal(calls.some(call => /DELETE/.test(call.sql)), false);
  const retry = mockStore(async () => ({ rows: [mark({ revision: '2' })] }));
  assert.equal((await retry.store.saveMark(DATE, 'laptop', payload())).revision, 2);
  assert.equal(retry.calls.some(call => /^(UPDATE|INSERT)/.test(call.sql)), false);
});

test('stale revisions and nonexistent edits conflict without overwriting; failures roll back', async () => {
  for (const existing of [mark({ completed: false, revision: 2 }), null]) {
    const { store, calls, released } = mockStore(async () => ({ rows: existing ? [existing] : [] }));
    await assert.rejects(store.saveMark(DATE, 'laptop', payload({ revision: 0 })), err => err instanceof HabitsError && err.status === 409
      && (existing ? err.details.mark.revision === 2 : err.details.mark === null));
    assert.equal(calls.at(-1).sql, 'ROLLBACK'); assert.equal(released(), 1);
    assert.equal(calls.some(call => /^(UPDATE|INSERT)/.test(call.sql)), false);
  }
  const failed = mockStore(async () => { throw new Error('offline'); });
  await assert.rejects(failed.store.saveMark(DATE, 'laptop', payload()), /offline/);
  assert.equal(failed.calls.at(-1).sql, 'ROLLBACK'); assert.equal(failed.released(), 1);
  const invalid = mockStore(async () => { throw new Error('must not query'); });
  await assert.rejects(invalid.store.saveMark(DATE, 'injected-id', payload()), err => err.status === 400);
  assert.equal(invalid.calls.length, 0);
});

test('both routes are authenticated, forward exact IDs and return safe errors', async t => {
  t.mock.method(console, 'error', () => {});
  const routes = []; const auth = () => {};
  const app = Object.fromEntries(['get', 'put'].map(method => [method, (path, ...handlers) => routes.push({ method, path, handlers })]));
  let failure;
  registerHabitsRoutes(app, auth, { listRewards: async () => [], listMarks: async (from, to) => { assert.equal(from, DATE); assert.equal(to, DATE); return [mark()]; },
    saveMark: async (date, id, body) => { if (failure) throw failure; assert.equal(date, DATE); assert.equal(id, 'laptop'); assert.equal(body.completed, true); return mark(); } });
  assert.deepEqual(routes.map(r => r.path), ['/api/habits', '/api/habits/:date/:habitId']);
  for (const r of routes) assert.equal(r.handlers[0], auth);
  const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } });
  const request = { query: { from: DATE, to: DATE }, params: { date: DATE, habitId: 'laptop' }, body: payload() };
  const get = response(); await routes[0].handlers.at(-1)(request, get); assert.deepEqual(get.body, { marks: [mark()], rewards: [] });
  const saved = response(); await routes[1].handlers.at(-1)(request, saved); assert.deepEqual(saved.body, { mark: mark(), dayMarks: [mark()] });
  for (const error of [new HabitsError(409, 'habit_conflict', 'Changed.', { mark: mark() }), new Error('private database connection')]) {
    failure = error; const res = response(); await routes[1].handlers.at(-1)(request, res);
    assert.equal(res.code, error.status || 500); assert.doesNotMatch(JSON.stringify(res.body), /private database/);
  }
});

// A minimal DOM surface keeps the UI tests dependency-free like the journal tests.
class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attributes = {}; this.listeners = {}; this.className = ''; this.textContent = '';
    this.classList = { add: name => { this.className += ` ${name}`; }, toggle: (name, value) => {
      const classes = new Set(this.className.split(' ').filter(Boolean));
      if (value) classes.add(name); else classes.delete(name); this.className = [...classes].join(' ');
    } };
  }
  set innerHTML(_) { throw new Error('Do not render data as HTML'); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  async click() { if (!this.disabled) return this.listeners.click?.(); }
  all() { return this.children.flatMap(child => [child, ...child.all()]); }
}
function setup({ request, storage = memory(), demo = false } = {}) {
  let instant = NOW; let unauthorized = 0;
  const rewardUpdates = [];
  const root = new Element('section'); const events = {};
  const document = { getElementById: () => root, createElement: tag => new Element(tag),
    addEventListener: (name, cb) => { events[name] = cb; },
    defaultView: { localStorage: storage, addEventListener: (name, cb) => { events[name] = cb; } } };
  const ui = mount({ document, demo, request: request || (async () => ({ marks: [], rewards: [] })),
    onRewardsChange: rewards => rewardUpdates.push(rewards),
    now: () => instant, timeZone: () => 'UTC', onUnauthorized: () => { unauthorized++; ui.close(); } });
  return { ui, root, storage, events, rewardUpdates, advance: value => { instant = new Date(value); }, unauthorized: () => unauthorized,
    habit: id => root.all().find(node => node.attributes['aria-label'] === Logic.HABITS.find(habit => habit.id === id).title),
    input: () => root.all().find(node => node.tag === 'input'),
    node: cls => root.all().find(node => node.className.split(' ').includes(cls)) };
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('UI ticks/undoes, reloads, checks yesterday independently, and naturally starts a new day', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  await view.habit('laptop').click();
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'true');
  assert.equal(view.habit('walk').attributes['aria-pressed'], 'false');
  const input = view.input(); input.value = '2020-01-07'; await input.listeners.change();
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'false');
  await view.habit('walk').click();
  const another = setup({ demo: true, storage: view.storage }); await another.ui.open();
  assert.equal(another.habit('laptop').attributes['aria-pressed'], 'true');
  await another.habit('laptop').click(); assert.equal(another.habit('laptop').attributes['aria-pressed'], 'false');
  await view.ui.refresh(); assert.equal(view.habit('walk').attributes['aria-pressed'], 'true');
  another.advance('2020-01-09T01:00:00Z'); await another.ui.tick();
  assert.equal(another.input().value, '2020-01-09');
  for (const habit of Logic.HABITS) assert.equal(another.habit(habit.id).attributes['aria-pressed'], 'false');
});

test('UI disables during a save and does not optimistically claim an unsaved check-in', async () => {
  const pending = deferred(); let writes = 0;
  const view = setup({ request: async (_, options) => options?.method === 'PUT' ? (writes++, pending.promise) : { marks: [], rewards: [] } });
  await view.ui.open(); const saving = view.habit('laptop').click();
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'false'); assert.equal(view.habit('walk').disabled, true);
  await view.habit('laptop').click(); assert.equal(writes, 1);
  pending.resolve({ mark: mark(), dayMarks: [mark()] }); await saving;
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'true'); assert.equal(view.habit('walk').disabled, false);
});

test('logout ignores late reads and writes; session expiry clears check-ins', async () => {
  const read = deferred(); const view = setup({ request: () => read.promise });
  const loading = view.ui.open(); view.ui.close(); read.resolve({ marks: [mark()], rewards: [] }); await loading;
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'false'); assert.equal(view.habit('laptop').disabled, true);
  const write = deferred(); const other = setup({ request: (_, opts) => opts ? write.promise : Promise.resolve({ marks: [], rewards: [] }) });
  await other.ui.open(); const saving = other.habit('laptop').click(); other.ui.close(); write.resolve({ mark: mark(), dayMarks: [mark()] }); await saving;
  assert.equal(other.habit('laptop').attributes['aria-pressed'], 'false');
  const expired = setup({ request: async () => { throw Object.assign(new Error('expired'), { status: 401 }); } });
  await expired.ui.open(); assert.equal(expired.unauthorized(), 1); assert.equal(expired.habit('laptop').disabled, true);
});

test('failed reads show unknown history, not fake zeros; conflicts show the latest mark without resubmitting', async () => {
  const broken = setup({ request: async () => { throw new Error('offline'); } }); await broken.ui.open();
  assert.equal(broken.habit('walk').disabled, true); assert.equal(broken.node('habits-summary').children[0].textContent, '— / 6');
  const view = setup({ request: async (_, options) => {
    if (!options) return { marks: [mark()], rewards: [] };
    throw Object.assign(new Error('Changed elsewhere'), { status: 409, payload: { mark: mark({ revision: 2 }) } });
  } });
  await view.ui.open(); await view.habit('laptop').click();
  assert.equal(view.habit('laptop').attributes['aria-pressed'], 'true'); assert.equal(view.node('habits-status').textContent, '');
});

test('out-of-order week loads cannot replace the selected week', async () => {
  const first = deferred(), next = deferred(); let reads = 0;
  const view = setup({ request: () => ++reads === 1 ? first.promise : next.promise });
  const loading = view.ui.open(); view.input().value = '2019-12-31'; const change = view.input().listeners.change();
  next.resolve({ marks: [mark({ date: '2019-12-31' })], rewards: [] }); await change;
  first.resolve({ marks: [mark({ habitId: 'walk' })], rewards: [] }); await loading;
  assert.equal(view.input().value, '2019-12-31'); assert.equal(view.habit('laptop').attributes['aria-pressed'], 'true');
  assert.equal(view.habit('walk').attributes['aria-pressed'], 'false');
});

test('app integration loads dependencies, wires lifecycle and serves only browser modules', () => {
  const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
  const html = read('index.html'), app = read('app.js'), server = read('server.js'), db = read('db.js');
  assert.match(html, /id="dailyGrowth"[^>]*><\/section>\s*<section id="dailyHabits"/);
  const order = ['goal-calendar-logic.js', 'habits-logic.js', 'habits.js', 'app.js'].map(file => html.indexOf(`src="/${file}"`));
  assert.ok(order.every((position, index) => position >= 0 && (!index || position > order[index - 1])));
  assert.match(app, /const habitsUI = window\.HabitsUI\.mount\(/);
  for (const method of ['open', 'close', 'tick', 'resetDemo']) assert.match(app, new RegExp(`habitsUI\\.${method}\\(\\)`));
  assert.match(server, /registerHabitsRoutes\(app, requireAuth, createHabitsStore\(db\.pool\)\)/);
  assert.ok(db.indexOf('await initHabitsSchema(client)') > db.indexOf("await client.query('BEGIN')"));
  assert.ok(db.indexOf('await initHabitsSchema(client)') < db.indexOf("await client.query('COMMIT')"));
  for (const source of [server, read('scripts/preview-cp-notebook.js'), read('sw.js')]) {
    for (const file of ['habits.js', 'habits-logic.js']) assert.ok(source.includes(`'${file}'`) || source.includes(`'/${file}'`));
    assert.doesNotMatch(source, /['"]\/?habits-(?:routes|store)\.js['"]/);
  }
  const handlers = new Map();
  const context = vm.createContext({ URL, self: { location: { origin: 'https://example.test' }, addEventListener: (name, cb) => handlers.set(name, cb) },
    fetch() { assert.fail('Private habit data must not be cached'); } });
  vm.runInContext(read('sw.js'), context);
  for (const [method, endpoint] of [['GET', '/api/habits?from=2020-01-01&to=2020-01-07'], ['PUT', '/api/habits/2020-01-01/walk']]) {
    handlers.get('fetch')({ request: { method, url: `https://example.test${endpoint}`, mode: 'cors' },
      respondWith() { assert.fail('Private habit data must bypass the shell cache'); } });
  }
});

test('walk and CP independently earn 1; each other habit earns 0.25 across all combinations', () => {
  const weights = { protein: 0.25, bath: 0.25, walk: 1, laptop: 0.25, cp_sitting: 1, substack_post: 0.25 };
  assert.equal(Logic.MAX_DAILY_POINTS, 3);
  for (let bits = 0; bits < 2 ** Object.keys(weights).length; bits++) {
    const marks = Object.keys(weights).map((habitId, i) => mark({ habitId, completed: !!(bits & (1 << i)) }));
    const expected = marks.reduce((sum, entry) => sum + (entry.completed ? weights[entry.habitId] : 0), 0);
    const reward = Logic.rewardForDay(marks, DATE);
    assert.equal(Logic.rewardPoints(reward), expected);
    assert.equal(Logic.rewardEntries([reward]).reduce((sum, entry) => sum + entry.points, 0), expected);
    assert.equal(Logic.rewardPoints(Logic.rewardForDay([...marks, ...marks], DATE)), expected, 'duplicate inputs must not double-count');
    assert.equal(Logic.rewardPoints(Logic.rewardForDay(marks, '2020-01-07')), 0);
  }
  assert.equal(Logic.rewardPoints(undefined), 0);
});

test('reward validation rejects ambiguous legacy, duplicate or unknown habit lists and strips metadata', () => {
  const valid = { date: DATE, completedHabits: ['walk'] };
  assert.deepEqual(Logic.validateRewards([{ ...valid, points: 999, internal: 'private' }]).value, [valid]);
  for (const rewards of [null, [valid, valid], [{ date: DATE, basics: true, cp: true }],
    [{ ...valid, completedHabits: ['walk', 'walk'] }], [{ ...valid, completedHabits: ['unknown'] }],
    [{ ...valid, completedHabits: 'walk' }], [{ ...valid, date: 'not-a-date' }]]) {
    assert.equal(Logic.validateRewards(rewards).ok, false);
  }
});

test('UI awards only confirmed bonuses, preserves backdated rewards and does not double-award', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  const earned = date => Logic.rewardPoints(view.rewardUpdates.at(-1)?.find(reward => reward.date === date));
  assert.equal(view.node('habits-cards').children[0], view.habit('cp_sitting'));
  assert.equal(view.node('habit-priority').textContent, 'Main focus');
  assert.equal(view.habit('substack_post').className.includes('habit-cp'), false);
  await view.habit('walk').click(); assert.equal(earned(DATE), 1);
  await view.habit('cp_sitting').click(); assert.equal(earned(DATE), 2);
  for (const id of ['protein', 'bath', 'laptop']) await view.habit(id).click();
  assert.equal(earned(DATE), 2.75); assert.match(view.node('habits-rewards').textContent, /2\.75 \/ 3/);
  await view.habit('bath').click(); assert.equal(earned(DATE), 2.5);
  await view.habit('bath').click(); assert.equal(earned(DATE), 2.75);
  await view.habit('walk').click(); assert.equal(earned(DATE), 1.75);
  await view.habit('walk').click(); assert.equal(earned(DATE), 2.75);
  await view.habit('substack_post').click(); assert.equal(earned(DATE), 3);
  await view.habit('substack_post').click(); assert.equal(earned(DATE), 2.75);
  await view.habit('substack_post').click(); assert.equal(earned(DATE), 3);
  for (const habit of Logic.HABITS) assert.ok(view.habit(habit.id).all().some(node => node.className === 'habit-points' && node.textContent.startsWith(`+${habit.points} `)));
  await view.ui.showDay('2020-01-07');
  await view.habit('protein').click(); assert.equal(earned('2020-01-07'), 0.25);
  await view.habit('bath').click(); assert.equal(earned('2020-01-07'), 0.5);
  await view.habit('laptop').click(); assert.equal(earned('2020-01-07'), 0.75);
  assert.equal(earned(DATE), 3);
  const reloaded = setup({ demo: true, storage: view.storage }); await reloaded.ui.open();
  assert.deepEqual(reloaded.rewardUpdates.at(-1).sort((a, b) => a.date.localeCompare(b.date)), view.rewardUpdates.at(-1).sort((a, b) => a.date.localeCompare(b.date)));
  await view.ui.showDay('2019-12-20');
  assert.equal(earned(DATE), 3, 'viewing a different week must not discard other bonus dates');
  view.ui.close(); assert.deepEqual(view.rewardUpdates.at(-1), []);
});

test('malformed or failed saves never publish an earned bonus', async () => {
  const view = setup({ request: async (_, opts) => {
    if (!opts) return { marks: [], rewards: [] };
    return { mark: mark(), dayMarks: [{ date: 'not-a-date' }] };
  } });
  await view.ui.open(); await view.habit('laptop').click();
  assert.deepEqual(view.rewardUpdates, [[]]);
  assert.equal(view.habit('laptop').disabled, true);
});

test('habit bonuses reach totals, date charts and category breakdowns without changing task counts', () => {
  const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const source = name => {
    const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
    assert.ok(match, name);
    return match[0].endsWith('}') ? match[0] : app.slice(match.index, app.indexOf('\n}', match.index) + 2);
  };
  const instant = new Date(2020, 0, 8, 12).getTime();
  const tasks = [{ id: 'real-task', category: 'glow_up', title: 'Real task', completedAt: instant - 3600000, points: 4 }];
  const categories = [{ id: 'glow_up' }, { id: 'empire_building' }, { id: 'habit_rewards' }];
  const context = vm.createContext({
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [instant])); } static now() { return instant; } },
    window: { HabitsLogic: Logic }, log: tasks, habitRewards: [{ date: DATE, completedHabits: Logic.HABITS.map(habit => habit.id) }, { date: '2020-01-07', completedHabits: ['cp_sitting'] }],
    targets: { day: 25 }, CATEGORIES: categories, POINT_CATEGORIES: categories, analytics: { period: 'all' },
  });
  for (const name of ['pointEntries', 'habitPointsOn', 'startOfDay', 'addDays', 'localDateKey', 'mondayOf', 'getRange', 'pointsInRange',
    'categoryPointsInRange', 'analyticsLogEntries', 'categoryAnalyticsData', 'categoryPointsAllTime', 'pointsByDOW', 'trendSeries',
    'analyticsDailyTrendSeries', 'allTimeCategoryDailySeries', 'computeStreaks', 'dailyAccountabilityData']) vm.runInContext(source(name), context);
  assert.equal(context.pointsInRange('day'), 7);
  assert.equal(context.pointsInRange('week'), 8);
  assert.equal(context.habitPointsOn(DATE), 3);
  assert.equal(context.categoryAnalyticsData().taskCounts.empire_building, 0);
  assert.equal(context.categoryAnalyticsData().taskCounts.glow_up, 1);
  assert.equal(context.categoryPointsAllTime().habit_rewards, 2);
  assert.equal(context.categoryPointsAllTime().empire_building, 2);
  assert.deepEqual(Array.from(context.analyticsDailyTrendSeries().data), [1, 7]);
  assert.deepEqual(Array.from(context.allTimeCategoryDailySeries('habit_rewards').data), [0, 2]);
  assert.equal(context.dailyAccountabilityData().days.at(-1).taskCount, 1);
  assert.equal(context.dailyAccountabilityData().days[0].taskCount, 0);
  assert.equal(context.computeStreaks().current, 2);
  assert.equal(context.pointsByDOW().reduce((a, b) => a + b, 0), 8);
  assert.equal(tasks.length, 1); assert.equal(tasks[0].source, undefined);
  assert.equal(context.pointEntries().filter(entry => entry.source === 'habit').length, 7);
  const substack = context.pointEntries().find(entry => entry.id === `habit-bonus:${DATE}:substack_post`);
  assert.equal(substack.points, 0.25);
  assert.equal(substack.category, 'habit_rewards');
  const ids = context.pointEntries().map(entry => entry.id);
  assert.deepEqual(context.pointEntries().map(entry => entry.id), ids, 'stable bonus IDs on rerenders');
});
