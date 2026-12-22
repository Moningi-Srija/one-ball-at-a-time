const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Plan = require('./day-plan-logic');
const { addDailyNudges } = require('./daily-nudges');
const { registerDayPlanRoutes } = require('./day-plan-routes');
const { createCPProgressStore } = require('./cp-progress-store');
const at = time => Date.parse(`2026-12-22T${time}:00+05:30`);
function plan() { const p = Plan.defaults('Asia/Kolkata'); p.reminders.nudges.cpReading = true; p.reminders.nudges.pendingTasks = true; return p; }
function snapshot(p = plan(), state = {}, reads = [], now = at('17:00'), spentPaise = null) {
  return addDailyNudges(Plan.reminderSnapshot(p, state, now), p, state, { readingDates: reads, spentPaise }, now);
}
test('existing plans acquire disabled nudge defaults without altering blocks or their reminder settings', () => {
  const legacy = Plan.defaults(); delete legacy.reminders.nudges;
  const before = structuredClone(legacy);
  const result = Plan.validate(legacy);
  assert.equal(result.ok, true); assert.deepEqual(result.value.reminders.nudges, Plan.nudgeDefaults());
  assert.deepEqual(legacy, before);
  assert.equal(snapshot(Plan.defaults(), { active: [{ id: 't' }] }).events.length, 0);
});
test('nudge settings reject invalid booleans, times and unexpected data', () => {
  for (const patch of [{ cpReading: 1 }, { cpMinute: 1440 }, { tasksMinute: -1 }, { pendingTasks: 'yes' }, { unknown: true },
    { spending: 'yes' }, { spending: true, dailyLimitPaise: null }, { dailyLimitPaise: 0 }, { dailyLimitPaise: 1.5 }, { dailyLimitPaise: 1000000000000 },
    { waitingTasks: 1 }, { minTaskAgeDays: 0 }, { minTaskAgeDays: 3.5 }, { minTaskAgeDays: 366 }, { waitingMinute: 1440 }]) {
    const p = plan(); Object.assign(p.reminders.nudges, patch); assert.equal(Plan.validate(p).ok, false);
  }
  for (const invalid of [null, [], {}, 'on']) { const p = plan(); p.reminders.nudges = invalid; assert.equal(Plan.validate(p).ok, false); }
});
test('CP nudge follows the saved time zone and suppresses days already read', () => {
  const events = snapshot(plan(), {}, ['2026-12-21']).events;
  assert.equal(events[0].kind, 'cp-reading'); assert.equal(events[0].dueAt, at('20:00'));
  assert.match(events[0].body, /streak going/);
  const readToday = snapshot(plan(), {}, ['2026-12-22']).events;
  assert.equal(readToday.length, 1); assert.match(readToday[0].id, /2026-12-23$/);
  assert.equal(snapshot(plan(), {}, ['2026-12-22', '2026-12-23']).events.length, 0);
});
test('a missed CP day offers a fresh start without claiming an existing streak', () => {
  const event = snapshot().events[0];
  assert.match(event.body, /good start/); assert.doesNotMatch(event.body, /streak going|lost|failed|guilt/);
});
test('pending reminder counts unique unfinished Top 5 tasks, not calendar goals or history', () => {
  const state = { active: [{ id: 'a', note: 'secret' }, { id: 'a' }, { id: 'b', completed: true }, { id: 'c' }], log: [{ id: 'c' }], goalCalendar: { goals: [{ id: 'g' }] } };
  const events = snapshot(plan(), state).events.filter(e => e.kind === 'pending-tasks');
  assert.equal(events.length, 2); assert.match(events[0].body, /^1 Top 5 task is/);
  assert.doesNotMatch(JSON.stringify(events), /secret|goalCalendar|"id":"a"/);
  assert.equal(snapshot(plan(), { active: [], log: [] }).events.some(e => e.kind === 'pending-tasks'), false);
});
test('daily identities stay stable after changing time, preventing repeat nudges that day', () => {
  const p = plan(), before = snapshot(p).events[0]; p.reminders.nudges.cpMinute = 1230;
  const after = snapshot(p).events[0]; assert.equal(before.id, after.id); assert.notEqual(before.dueAt, after.dueAt);
});
test('quiet hours and expired windows skip reminders; late-night nudges never leak into tomorrow', () => {
  const p = plan(); p.reminders.nudges.cpMinute = 23 * 60;
  assert.equal(snapshot(p).events.length, 0);
  p.reminders.quietStart = p.reminders.quietEnd = 0; p.reminders.nudges.cpMinute = 1430;
  const late = snapshot(p).events[0]; assert.equal(late.expiresAt - late.dueAt, 10 * 60000);
  p.reminders.nudges.cpMinute = 18 * 60;
  assert.equal(snapshot(p, {}, [], at('19:00')).events.length, 1, 'only tomorrow remains');
});
test('nonexistent DST reminder times are skipped and generation never mutates user state', () => {
  const p = plan(); p.timeZone = 'America/New_York'; p.reminders.nudges.cpMinute = 150;
  p.reminders.quietStart = p.reminders.quietEnd = 0;
  const before = structuredClone(p), now = Date.parse('2026-03-08T05:00:00Z');
  const events = snapshot(p, {}, [], now).events; assert.equal(events.length, 1); assert.match(events[0].id, /2026-03-09$/);
  assert.deepEqual(p, before);
});
test('spending alert counts exactly at the chosen paise limit, never below it', () => {
  const p = plan(); Object.assign(p.reminders.nudges, { spending: true, dailyLimitPaise: 50050 });
  assert.equal(Plan.validate(p).ok, true);
  const events = amount => snapshot(p, {}, [], at('17:00'), amount).events.filter(e => e.kind === 'spending-limit');
  assert.equal(events('50049').length, 0);
  assert.match(events('50050')[0].body, /₹500.50 logged today · your limit is ₹500.50/);
  assert.equal(events('50050')[0].id, events('70000')[0].id);
  p.reminders.nudges.dailyLimitPaise = 100;
  assert.equal(events('50050')[0].id, events('70000')[0].id, 'limit changes do not create a second daily identity');
  p.reminders.nudges.spending = false;
  assert.equal(events('70000').length, 0);
});
test('the chosen default spending limit is ₹400 per day and remains editable and opt-in', () => {
  const p = Plan.defaults('Asia/Kolkata');
  assert.equal(p.reminders.nudges.dailyLimitPaise, 40000);
  assert.equal(p.reminders.nudges.spending, false);
  p.reminders.nudges.spending = true;
  assert.equal(snapshot(p, {}, [], at('17:00'), '39999').events.length, 0);
  assert.match(snapshot(p, {}, [], at('17:00'), '40000').events[0].body, /your limit is ₹400.00/);
  p.reminders.nudges.dailyLimitPaise = 60000;
  assert.equal(Plan.validate(p).value.reminders.nudges.dailyLimitPaise, 60000);
});
test('spending totals remain precise beyond JS safe integers and malformed totals fail closed', () => {
  const p = plan(); Object.assign(p.reminders.nudges, { spending: true, dailyLimitPaise: 1 });
  for (const total of [null, 200, '-1', '2.5', 'unknown']) assert.throws(() => snapshot(p, {}, [], at('17:00'), total), /Invalid spending total/);
  const event = snapshot(p, {}, [], at('17:00'), '9007199254740993').events.find(e => e.kind === 'spending-limit');
  assert.match(event.body, /₹9,00,71,99,25,47,409.93/);
});
test('money alerts respect quiet hours and only live within the current spending day', () => {
  const p = plan(); Object.assign(p.reminders.nudges, { spending: true, dailyLimitPaise: 1 });
  assert.equal(snapshot(p, {}, [], at('23:30'), '100').events.some(e => e.kind === 'spending-limit'), false);
  p.reminders.quietStart = p.reminders.quietEnd = 0;
  const event = snapshot(p, {}, [], at('23:30'), '100').events.find(e => e.kind === 'spending-limit');
  assert.equal(event.expiresAt - event.dueAt, 30 * 60000);
  assert.match(event.id, /2026-12-22$/);
});
function waitingPlan() {
  const p = Plan.defaults('Asia/Kolkata'); Object.assign(p.reminders.nudges, { waitingTasks: true, waitingMinute: 1020 }); return p;
}
const waitingTask = (extra = {}) => ({ id: 'os-notes', title: 'Finish OS notes', createdAt: at('17:00') - 3 * 86400000, ...extra });
test('waiting task uses full days since creation, including started/edited tasks, without changing records', () => {
  const p = waitingPlan(), task = waitingTask({ startedAt: at('16:00'), updatedAt: at('17:00'), note: 'PRIVATE NOTE' });
  const state = { active: [task] }, before = structuredClone(state);
  const events = snapshot(p, state).events;
  assert.equal(events.length, 2); assert.equal(events[0].taskId, task.id);
  assert.match(events[0].body, /“Finish OS notes” was added 3 days ago/);
  assert.match(events[1].body, /added 4 days ago/);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE NOTE|startedAt|updatedAt/);
  assert.deepEqual(state, before);
  const tooNew = waitingTask({ createdAt: task.createdAt + 1 });
  assert.equal(snapshot(p, { active: [tooNew] }).events.length, 1, 'one millisecond short of three full days must wait until tomorrow');
});
test('only the oldest eligible unfinished task is selected; replacing it cannot repeat today’s notification', () => {
  const p = waitingPlan(), younger = waitingTask(), oldest = waitingTask({ id: 'older', createdAt: younger.createdAt - 86400000 });
  const first = snapshot(p, { active: [younger, oldest, oldest] }).events[0];
  assert.equal(first.taskId, 'older'); assert.match(first.body, /4 days/);
  const second = snapshot(p, { active: [younger, { ...oldest, completed: true }] }).events[0];
  assert.equal(second.taskId, younger.id); assert.equal(second.id, first.id);
  const fromLog = snapshot(p, { active: [younger, oldest], log: [oldest] }).events[0];
  assert.equal(fromLog.taskId, younger.id);
  assert.equal(snapshot(p, { active: [oldest], log: [oldest] }).events.length, 0);
  assert.equal(snapshot(p, { active: [] }).events.length, 0);
});
test('waiting reminders skip unknown/future dates, honor opt-out and quiet/expiry windows', () => {
  const p = waitingPlan();
  for (const createdAt of [undefined, null, 0, -1, NaN, '2026-12-01T00:00:00Z', at('17:00') + 1000]) {
    assert.equal(snapshot(p, { active: [waitingTask({ createdAt })] }).events.length, 0);
  }
  p.reminders.nudges.waitingTasks = false;
  assert.equal(snapshot(p, { active: [waitingTask()] }).events.length, 0);
  p.reminders.nudges.waitingTasks = true; p.reminders.nudges.waitingMinute = 23 * 60;
  assert.equal(snapshot(p, { active: [waitingTask()] }).events.length, 0);
  p.reminders.nudges.waitingMinute = 1020;
  assert.equal(snapshot(p, { active: [waitingTask()] }, [], at('18:00')).events.length, 1, 'expired today alert must not catch up');
});
test('old nudge settings keep their choices and acquire disabled age-reminder defaults', () => {
  const p = plan(); delete p.reminders.nudges.waitingTasks; delete p.reminders.nudges.minTaskAgeDays; delete p.reminders.nudges.waitingMinute;
  const result = Plan.validate(p); assert.equal(result.ok, true);
  assert.equal(result.value.reminders.nudges.cpReading, true);
  assert.equal(result.value.reminders.nudges.waitingTasks, false); assert.equal(result.value.reminders.nudges.minTaskAgeDays, 3);
});
test('waiting title is bounded literal text and never sends private task notes', () => {
  const task = waitingTask({ title: '✨'.repeat(150) + '\n<script>test</script>', note: 'SECRET' });
  const e = snapshot(waitingPlan(), { active: [task] }).events[0];
  assert.ok(e.body.length <= 300); assert.doesNotMatch(e.body, /[\u0000-\u001f\u007f]|SECRET/);
});
function routes(db, cp) {
  const map = new Map(), auth = () => {};
  const app = Object.fromEntries(['get', 'put'].map(method => [method, (url, guard, ...handlers) => { assert.equal(guard, auth); map.set(`${method} ${url}`, handlers.at(-1)); }]));
  registerDayPlanRoutes(app, auth, db, cp); return map;
}
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(data) { this.body = data; } });
test('legacy APKs keep v1; only opted-in v2 requests query the CP store', async () => {
  let reads = 0; const calls = [];
  const handlers = routes({ getState: async () => ({ dayPlan: plan() }) }, { readingDates: async (from, to) => { reads++; calls.push([from, to]); return []; } });
  const handle = handlers.get('get /api/day-plan/reminders');
  for (const query of [undefined, {}, { v: '1' }]) { const res = response(); await handle({ query }, res); assert.equal(res.body.version, 1); }
  assert.equal(reads, 0);
  const res = response(); await handle({ query: { v: '2' } }, res); assert.equal(res.body.version, 2); assert.equal(reads, 1);
  assert.match(calls[0][0], /^\d{4}-\d{2}-\d{2}$/);
});
test('CP read failures cannot produce a false unread reminder', async t => {
  t.mock.method(console, 'error', () => {});
  const h = routes({ getState: async () => ({ dayPlan: plan() }) }, { readingDates: async () => { throw new Error('DB unavailable'); } });
  const res = response(); await h.get('get /api/day-plan/reminders')({ query: { v: '2' } }, res);
  assert.equal(res.statusCode, 500); assert.equal(res.body.events, undefined);
});
test('money lookup is opt-in, legacy-safe, and limited to today in the saved zone', async () => {
  const p = Plan.defaults('Asia/Kolkata'), calls = [];
  const handle = routes({ getState: async () => ({ dayPlan: p }), expenseTotalPaiseOn: async date => { calls.push(date); return '20000'; } }).get('get /api/day-plan/reminders');
  await handle({ query: { v: '2' } }, response()); assert.equal(calls.length, 0);
  Object.assign(p.reminders.nudges, { spending: true, dailyLimitPaise: 10000 });
  await handle({ query: {} }, response()); assert.equal(calls.length, 0);
  const res = response(); await handle({ query: { v: '2' } }, res);
  assert.equal(res.statusCode, 200); assert.equal(calls.length, 1);
  assert.equal(calls[0], require('./goal-calendar-logic').dateKeyInTimeZone(new Date(res.body.generatedAt), p.timeZone));
});
test('money lookup failures cannot generate an alert based on stale expense totals', async t => {
  t.mock.method(console, 'error', () => {});
  const p = Plan.defaults(); Object.assign(p.reminders.nudges, { spending: true, dailyLimitPaise: 1 });
  const handle = routes({ getState: async () => ({ dayPlan: p }), expenseTotalPaiseOn: async () => { throw new Error('offline'); } }).get('get /api/day-plan/reminders');
  const res = response(); await handle({ query: { v: '2' } }, res); assert.equal(res.statusCode, 500); assert.equal(res.body.events, undefined);
});
test('reading-date query selects only enabled reads with bounded parameterized dates', async () => {
  const calls = [];
  const store = createCPProgressStore({ query: async (...args) => { calls.push(args); return { rows: [{ date: '2026-12-22' }] }; } });
  assert.deepEqual(await store.readingDates('2026-12-21', '2026-12-23'), ['2026-12-22']);
  assert.match(calls[0][0], /kind = 'read' AND enabled = TRUE/); assert.deepEqual(calls[0][1], ['2026-12-21', '2026-12-23']);
  await assert.rejects(store.readingDates('bad', '2026-12-23')); assert.equal(calls.length, 1);
});
test('CP settings shortcut reuses the planner UI, native taps use fixed tabs and old clients keep their endpoint', () => {
  assert.match(fs.readFileSync('index.html', 'utf8'), /id="cpPhoneReminders"/);
  assert.match(fs.readFileSync('app.js', 'utf8'), /dayPlanUI\.showReminders\(\)/);
  assert.match(fs.readFileSync('day-plan.js', 'utf8'), /cpReading: cpReading.checked/);
  assert.match(fs.readFileSync('android/app/src/main/java/com/moningi/oneballatatime/planner/PlannerReminders.kt', 'utf8'), /reminders\?v=2/);
});
