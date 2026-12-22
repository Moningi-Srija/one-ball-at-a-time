const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const L = require('./day-plan-logic');
const { registerDayPlanRoutes } = require('./day-plan-routes');
const day = '2026-12-21';
const block = (extra = {}) => ({ id: 'b1', date: day, title: 'One CP problem', startMinute: 1140, durationMinutes: 40, sourceType: 'custom', sourceId: null, category: 'empire_building', completed: false, ...extra });
const plan = (extra = {}) => ({ ...L.defaults('Asia/Kolkata'), blocks: [block()], ...extra });
const at = (time, date = day) => Date.parse(`${date}T${time}:00+05:30`);

test('day plans validate flexible overlapping blocks and preserve literal Unicode titles', () => {
  const p = plan({ blocks: [block({ title: '<img onerror="alert(1)"> 💗' }), block({ id: 'b2', startMinute: 1145 })] });
  assert.deepEqual(L.validate(p), { ok: true, value: p });
});
test('malformed blocks, dates, zones, revisions and unbounded content fail validation', () => {
  for (const patch of [{ revision: -1 }, { revision: Number.MAX_SAFE_INTEGER }, { timeZone: '../Asia' }, { blocks: null }, { extra: true }]) assert.equal(L.validate(plan(patch)).ok, false);
  for (const patch of [{ date: '2026-02-30' }, { startMinute: -1 }, { startMinute: 1430, durationMinutes: 20 }, { durationMinutes: 4 }, { durationMinutes: 721 }, { completed: 'true' }, { title: '\nhello' }, { title: 'x'.repeat(161) }, { sourceType: 'goal', sourceId: null }, { sourceId: 'unexpected' }]) assert.equal(L.validate(plan({ blocks: [block(patch)] })).ok, false, JSON.stringify(patch));
  assert.equal(L.validate(plan({ blocks: [block(), block()] })).ok, false);
  assert.equal(L.validate(plan({ blocks: Array.from({ length: L.MAX_BLOCKS + 1 }, (_, i) => block({ id: String(i) })) })).ok, false);
});
test('time conversion handles half-hour zones, midnight and DST without silently moving missing hours', () => {
  assert.equal(L.epoch(day, 1140, 'Asia/Kolkata'), at('19:00'));
  assert.equal(L.epoch(day, 0, 'Asia/Kolkata'), at('00:00'));
  assert.equal(L.epoch('2026-03-08', 150, 'America/New_York'), null);
  assert.equal(L.epoch('2026-03-08', 210, 'America/New_York'), Date.parse('2026-03-08T07:30:00Z'));
  assert.ok(Number.isFinite(L.epoch('2026-11-01', 90, 'America/New_York')));
});
test('quiet hours support overnight, same-day and disabled intervals', () => {
  const r = plan().reminders;
  assert.equal(L.quiet(23 * 60, r), true); assert.equal(L.quiet(7 * 60, r), true); assert.equal(L.quiet(12 * 60, r), false);
  assert.equal(L.quiet(12 * 60, { quietStart: 12 * 60, quietEnd: 13 * 60 }), true);
  assert.equal(L.quiet(12 * 60, { quietStart: 0, quietEnd: 0 }), false);
});
test('moving or resizing only modifies the plan and changes reminder identity when time moves', () => {
  const state = { active: [], log: [], focusSessions: [{ elapsedSeconds: 1200 }] };
  const before = structuredClone(state), p = plan();
  const first = L.reminderSnapshot(p, state, at('18:00'));
  const moved = L.reminderSnapshot({ ...p, blocks: [block({ startMinute: 1200 })] }, state, at('18:00'));
  assert.equal(first.events[0].dueAt, at('18:55'));
  assert.equal(moved.events[0].dueAt, at('19:55'));
  assert.notEqual(first.events[0].id, moved.events[0].id);
  assert.deepEqual(state, before);
});
test('completed blocks, completed linked goals/tasks, and removed sources never notify', () => {
  for (const [b, state] of [[block({ completed: true }), {}], [block({ sourceType: 'task', sourceId: 't' }), { active: [], log: [{ id: 't' }] }],
    [block({ sourceType: 'task', sourceId: 'removed' }), {}], [block({ sourceType: 'goal', sourceId: 'g' }), { goalCalendar: { goals: [{ id: 'g', completed: true }] } }]]) {
    assert.equal(L.reminderSnapshot(plan({ blocks: [b] }), state, at('18:00')).events.length, 0);
  }
});
test('linked source wording stays current without exposing notes or provenance in reminders', () => {
  const p = plan({ blocks: [block({ sourceType: 'task', sourceId: 't' })] });
  const snapshot = L.reminderSnapshot(p, { active: [{ id: 't', title: 'New title', note: 'private-note' }] }, at('18:00'));
  assert.equal(snapshot.events[0].title, 'New title');
  assert.equal(JSON.stringify(snapshot).includes('private-note'), false);
});
test('quiet reminders are skipped, not stacked up for the morning', () => {
  assert.equal(L.reminderSnapshot(plan({ blocks: [block({ startMinute: 7 * 60 })] }), {}, at('06:00')).events.length, 0);
});
test('daily summary is opt-in and counts only the selected date’s unfinished blocks', () => {
  assert.equal(L.reminderSnapshot(plan(), {}, at('17:00')).events.filter(e => e.kind === 'summary').length, 0);
  const p = plan(); p.reminders.summary = true;
  p.blocks.push(block({ id: 'done', completed: true }), block({ id: 'future', date: '2026-12-23' }));
  const summaries = L.reminderSnapshot(p, {}, at('17:00')).events.filter(e => e.kind === 'summary');
  assert.equal(summaries.length, 1); assert.match(summaries[0].body, /^1 of today's/);
});
test('past and distant blocks do not schedule and active blocks have a short initial-alert window', () => {
  const snapshot = L.reminderSnapshot(plan(), {}, at('19:10'));
  assert.equal(snapshot.events[0].lateUntil, at('19:05'));
  assert.equal(snapshot.events[0].expiresAt, at('19:40'));
  assert.equal(L.reminderSnapshot(plan(), {}, at('20:00')).events.length, 0);
  assert.equal(L.reminderSnapshot(plan({ blocks: [block({ date: '2026-12-25' })] }), {}, at('18:00')).events.length, 0);
});
test('overlapping block groups receive separate columns, while adjacent blocks reuse space', () => {
  const layout = L.layout([block(), block({ id: 'overlap', startMinute: 1160 }), block({ id: 'later', startMinute: 1200 })]);
  assert.deepEqual(layout.map(b => [b.column, b.columns]), [[0, 2], [1, 2], [0, 1]]);
});

function routes(db) {
  const handlers = new Map(), auth = () => {};
  const app = Object.fromEntries(['get', 'put'].map(method => [method, (url, guard, ...rest) => { assert.equal(guard, auth); handlers.set(`${method} ${url}`, rest.at(-1)); }]));
  registerDayPlanRoutes(app, auth, db); return handlers;
}
const response = () => ({ statusCode: 200, body: null, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; } });
test('all day-plan routes are protected and validation runs before persistence', async () => {
  let writes = 0; const handlers = routes({ compareAndSetDayPlan: async () => { writes++; } });
  assert.equal(handlers.size, 3);
  const res = response(); await handlers.get('put /api/day-plan')({ body: {} }, res);
  assert.equal(res.statusCode, 400); assert.equal(writes, 0);
});
test('plan route confirms saves and returns the latest version on conflicts', async () => {
  for (const conflict of [false, true]) {
    const current = { ...plan(), revision: 5 };
    const h = routes({ compareAndSetDayPlan: async (revision, p) => { assert.equal(revision, 0); assert.deepEqual(p, plan()); return conflict ? { ok: false, current } : { ok: true, value: current }; } });
    const res = response(); await h.get('put /api/day-plan')({ body: plan() }, res);
    assert.equal(res.statusCode, conflict ? 409 : 200); assert.deepEqual(res.body.plan, current);
  }
});
test('initial plan reads are non-mutating and existing invalid state is not replaced', async () => {
  const h = routes({ getState: async () => ({}) }); const res = response(); await h.get('get /api/day-plan')({}, res); assert.deepEqual(res.body, { plan: null });
});
test('native reminder endpoint resolves current source state on every request', async () => {
  const today = new Date().toISOString().slice(0, 10), startMinute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + 10;
  const p = { ...L.defaults(), blocks: startMinute < 1400 ? [block({ date: today, startMinute, sourceType: 'task', sourceId: 't' })] : [] };
  let active = [{ id: 't', title: 'Current' }]; const h = routes({ getState: async () => ({ dayPlan: p, active }) });
  const a = response(); await h.get('get /api/day-plan/reminders')({}, a); active = [];
  const b = response(); await h.get('get /api/day-plan/reminders')({}, b);
  assert.equal(b.body.events.length, 0);
});
test('day-plan CAS uses the existing transaction and does not touch other app state', async t => {
  const db = require('./db'), original = db.pool.connect, calls = [];
  db.pool.connect = async () => ({ query: async (sql, values) => { calls.push([sql, values]); return { rows: /SELECT value/.test(sql) ? [{ value: plan() }] : [] }; }, release() {} });
  t.after(() => { db.pool.connect = original; });
  const saved = await db.compareAndSetDayPlan(0, plan()); assert.equal(saved.value.revision, 1);
  const update = calls.find(([sql]) => /UPDATE app_state/.test(sql)); assert.equal(update[1][1], 'dayPlan');
});
test('day-plan conflict is rejected without overwriting another device', async t => {
  const db = require('./db'), original = db.pool.connect, calls = [];
  db.pool.connect = async () => ({ query: async (sql, values) => { calls.push(sql); return { rows: /SELECT value/.test(sql) ? [{ value: plan({ revision: 2 }) }] : [] }; }, release() {} });
  t.after(() => { db.pool.connect = original; });
  assert.equal((await db.compareAndSetDayPlan(0, plan())).ok, false);
  assert.equal(calls.some(sql => /UPDATE app_state/.test(sql)), false);
});
test('the new UI renders text literally and stays isolated in the public demo', () => {
  const source = fs.readFileSync(require.resolve('./day-plan.js'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|eval\(/);
  assert.match(source, /one-ball-day-plan-demo-v1/);
  assert.match(source, /if \(!demo && typeof win.oneBallPlanner/);
  const index = fs.readFileSync('index.html', 'utf8');
  assert.ok(index.indexOf('/day-plan-logic.js') < index.indexOf('/day-plan.js'));
  assert.ok(index.indexOf('/day-plan.js') < index.indexOf('/app.js'));
});
test('Start Focus reuses the existing start flow and does not reassign the const draft', () => {
  const source = fs.readFileSync('app.js', 'utf8');
  const start = source.slice(source.indexOf('const dayPlanUI'), source.indexOf('function configureDemoUi'));
  assert.match(start, /Object.assign\(focusDraft/); assert.match(start, /requestSubmit\(\)/);
  assert.doesNotMatch(start, /apiPost|focusDraft =/);
});
