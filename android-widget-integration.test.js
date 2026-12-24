const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const instant = new Date(2026, 11, 12, 12).getTime();
const plain = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);

// Exercise the real browser functions without mounting unrelated screens or making network calls.
function functionSource(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, `Missing browser function: ${name}`);
  if (match[0].endsWith('}')) return match[0];
  const end = app.indexOf('\n}', match.index);
  assert.ok(end > match.index, `Missing function end: ${name}`);
  return app.slice(match.index, end + 2);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function task(title = 'Work through one example', id = 'frog-task') {
  return { id, title, note: 'PRIVATE TASK NOTE', category: 'empire_building', points: 4, startedAt: instant - 60000 };
}

function frog(title = 'Work through one example', overrides = {}) {
  return { date: '2026-12-12', taskId: 'frog-task', completed: false, task: task(title), ...overrides };
}

function focusSession(label = 'Trace one example', overrides = {}) {
  return { id: 'focus-session', status: 'running', label, category: 'empire_building',
    note: 'PRIVATE FOCUS NOTE', startedAt: new Date(instant - 60000).toISOString(), endedAt: null, ...overrides };
}

function setup({ demo = false, ready = true, bridge = true, requestGet, requestPut, requestFocusGet, requestPost, refreshIntention = async () => {}, saveActiveTasks = false } = {}) {
  const messages = [], calls = [], errors = [], logins = [], warnings = [], toasts = [];
  const documentEvents = {}, windowEvents = {};
  const elements = {};
  const element = id => elements[id] ||= { value: '', textContent: '', disabled: false, hidden: false,
    classList: { contains: () => false, add() {}, remove() {} }, setAttribute() {}, focus() {} };
  let rendered = 0, demoSaves = 0;
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [instant])); }
      static now() { return instant; }
    },
    Intl,
    console: { warn: (...values) => warnings.push(values) },
    DEMO_MODE: demo,
    DEFAULT_TARGETS: { day: 25 },
    MAX_COUNTDOWNS: 100,
    active: [], log: [], countdowns: [], targets: { day: 25 }, slotSettings: {},
    frog: null, confirmedWidgetFrog: null, confirmedWidgetFocusSession: null,
    confirmedWidgetDailyIntention: undefined,
    confirmedWidgetTopFive: undefined,
    confirmedWidgetProgress: undefined, confirmedWidgetNotes: undefined, confirmedWidgetStudy: undefined, confirmedWidgetFocusToday: undefined,
    confirmedWidgetExpenses: undefined,
    widgetCollectionsRevision: 0,
    confirmAndroidWidgetFocusTotals() {}, refreshAndroidWidgetCollections: async () => {},
    activeSaveQueue: Promise.resolve(), activeSaveRevision: 0, activeSavesPending: 0,
    dailyGrowthUI: { refresh: () => refreshIntention(context) },
    habitsUI: { refresh: async () => {} }, habitPointsOn: () => 0,
    androidWidgetReady: ready, androidWidgetEpoch: 0, androidWidgetRefreshing: false,
    frogSaveQueue: Promise.resolve(), frogSaveRevision: 0, frogSavesPending: 0,
    activeFocusSession: null, focusSessions: [], focusSessionRevision: 0,
    focusActionPending: false, focusTimerActionPending: false, focusLoadError: '',
    focusDraft: { mode: 'stopwatch', label: '', note: '', category: '' },
    focusAutoFloat: false, focusPipPreviewSession: null,
    focusSound: { enabled: () => false },
    syncFocusSession: value => ({ ...value }),
    syncFocusSound() {}, renderFocusRoom() {}, renderFocusHistory() {}, renderFocusSoundControls() {},
    updateActiveFocusDisplay() {}, closeFocusPictureInPicture() {},
    showToast: message => toasts.push(message), uid: () => 'demo-focus-id',
    focusElapsedSeconds: () => 60, focusSecondsForSaving: (_, value) => value,
    window: {
      oneBallWidget: bridge ? { postMessage: raw => messages.push(JSON.parse(raw)) } : undefined,
      confirm: () => true,
      addEventListener: (name, callback) => { windowEvents[name] = callback; },
    },
    document: { hidden: false, getElementById: element, querySelectorAll: () => [],
      addEventListener: (name, callback) => { documentEvents[name] = callback; } },
    apiGet: async url => {
      calls.push({ method: 'GET', url });
      if (url.startsWith('/api/focus-sessions')) return requestFocusGet ? requestFocusGet(url) : { session: null, sessions: [] };
      return requestGet ? requestGet(url) : { frog: null, active: [], log: [], targets: { day: 25 }, countdowns: [] };
    },
    apiPut: async (url, body) => {
      calls.push({ method: 'PUT', url, body: plain(body) });
      return requestPut ? requestPut(url, body) : {};
    },
    apiPost: async (url, body) => {
      calls.push({ method: 'POST', url, body: body === undefined ? undefined : plain(body) });
      return requestPost ? requestPost(url, body) : { session: focusSession() };
    },
    persistDemoState: () => { demoSaves++; return true; },
    handleSaveError: error => {
      errors.push(error);
      if (error.status === 401) context.showLogin('Session expired');
    },
    showLogin: message => { logins.push(message); context.clearAndroidWidgetSnapshot(); },
    renderFrog: () => { rendered++; },
    renderBoard() {}, saveActive() {}, saveLog() {},
    BoardSlots: { protectedSlot: () => null },
  });
  const names = ['startOfDay', 'addDays', 'localDateKey', 'androidWidgetTaskTitle', 'androidFrogSnapshot', 'androidWorkingTaskSnapshot',
    'androidDailyIntentionSnapshot', 'confirmAndroidWidgetDailyIntention', 'androidTopFiveSnapshot', 'androidWidgetCollections',
    'buildAndroidWidgetSnapshot', 'publishAndroidWidgetSnapshot', 'clearAndroidWidgetSnapshot',
    'refreshAndroidWidgetSnapshot', 'saveFrog', 'setFrog', 'removeTask', 'finishTask',
    'confirmAndroidWidgetFocusSession', 'refreshActiveFocusSession', 'startFocusSession', 'runFocusAction'];
  if (saveActiveTasks) names.push('saveActive', 'startTask');
  vm.runInContext(names.map(functionSource).join('\n'), context);
  const hookStart = app.indexOf("document.addEventListener('visibilitychange'", app.indexOf('async function refreshAndroidWidgetSnapshot'));
  const hookEnd = app.indexOf('// Monday-start week.', hookStart);
  assert.ok(hookStart >= 0 && hookEnd > hookStart);
  vm.runInContext(app.slice(hookStart, hookEnd), context);
  return { context, messages, calls, errors, logins, warnings, toasts, element, documentEvents, windowEvents,
    rendered: () => rendered, demoSaves: () => demoSaves };
}

test('the widget snapshot keeps score/countdown behavior and exposes only selected task display fields', () => {
  const { context } = setup();
  const now = new Date(instant);
  const start = new Date(2026, 11, 12).getTime();
  const end = new Date(2026, 11, 13).getTime();
  const state = {
    frog: frog('<strong>Try a small example</strong>'),
    pin: 'PRIVATE PIN', sessionCookie: 'PRIVATE COOKIE',
    active: [{ ...task('PRIVATE OTHER TASK'), startedAt: null }, task('Solve one problem', 'working-task')],
    activeFocusSession: focusSession('Trace one example'),
    log: [
      { title: 'PRIVATE LOG TITLE', points: 0.25, completedAt: start },
      { title: 'PRIVATE LOG TITLE', points: 1.5, completedAt: instant },
      { points: 100, completedAt: end }, { points: 100, completedAt: start - 1 },
    ],
    targets: { day: 25 },
    countdowns: [{ id: 'trip', title: 'My trip', note: 'PRIVATE COUNTDOWN NOTE', emoji: '✈️',
      color: '#C0376A', style: 'court-grid', startAt: instant - 1000, targetAt: instant + 1000 }],
  };
  const snapshot = plain(context.buildAndroidWidgetSnapshot(now, state));
  assert.deepEqual(Object.keys(snapshot).sort(), ['countdowns', 'frog', 'generatedAt', 'timeZone', 'today', 'workingOn']);
  assert.equal(snapshot.generatedAt, instant);
  assert.deepEqual(snapshot.today, { dateKey: '2026-12-12', points: 1.75, target: 25, completedCount: 2, dayEndsAt: end });
  assert.deepEqual(snapshot.frog, { dateKey: '2026-12-12', title: '<strong>Try a small example</strong>', completed: false });
  assert.deepEqual(snapshot.workingOn, { title: 'Trace one example', startedAt: instant - 60000, paused: false });
  assert.deepEqual(snapshot.countdowns[0], { id: 'trip', title: 'My trip', emoji: '✈️', color: '#C0376A',
    style: 'court-grid', startAt: instant - 1000, targetAt: instant + 1000 });
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE/);
});

test('Top 5 projection is bounded, literal and limited to active titles/start markers', () => {
  const { context } = setup();
  const tasks = [null, task(''), { ...task('PRIVATE FINISHED'), completedAt: instant },
    { ...task('<b>First task</b>'), startedAt: null }, task('💗'.repeat(245)),
    ...Array.from({ length: 5 }, (_, i) => task(`Task ${i + 3}`))];
  const snapshot = plain(context.buildAndroidWidgetSnapshot(new Date(instant), {
    log: [], topFive: { syncedAt: instant - 1000, tasks, pin: 'PRIVATE PIN' },
  }));
  assert.equal(snapshot.topFive.tasks.length, 5);
  assert.deepEqual(snapshot.topFive.tasks[0], { title: '<b>First task</b>', started: false });
  assert.equal(snapshot.topFive.tasks[1].title, '💗'.repeat(240));
  assert.equal(snapshot.topFive.tasks[1].started, true);
  assert.equal(snapshot.topFive.tasks[4].title, 'Task 5');
  assert.equal(snapshot.topFive.syncedAt, instant - 1000);
  assert.doesNotMatch(JSON.stringify(snapshot.topFive), /PRIVATE|category|points|note|startedAt|id/);
  for (const startedAt of [null, '123', true, NaN, Infinity, -1, 0, instant + 1]) {
    assert.equal(context.androidTopFiveSnapshot({ syncedAt: instant, tasks: [{ ...task(), startedAt }] }).topFive.tasks[0].started, false);
  }
  for (const value of [undefined, null, {}, { tasks: [] }, { tasks: {}, syncedAt: instant },
    { tasks: [], syncedAt: instant + 1 }, { tasks: [], syncedAt: 0 }, { tasks: [], syncedAt: '123' }]) {
    assert.deepEqual(plain(context.androidTopFiveSnapshot(value)), {});
  }
  assert.deepEqual(plain(context.androidTopFiveSnapshot({ tasks: [], syncedAt: instant })), { topFive: { syncedAt: instant, tasks: [] } });
});

test('score widget includes confirmed habit bonuses without inventing completed tasks', () => {
  const { context } = setup();
  context.habitPointsOn = day => day === '2026-12-12' ? 2.25 : 0;
  const snapshot = plain(context.buildAndroidWidgetSnapshot(new Date(instant), {
    log: [{ title: 'Real task', completedAt: instant, points: 4 }], targets: { day: 25 },
  }));
  assert.equal(snapshot.today.points, 6.25);
  assert.equal(snapshot.today.completedCount, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /cp_sitting|protein|Real task/);
  context.habitPointsOn = () => 1;
  assert.equal(context.buildAndroidWidgetSnapshot(new Date(instant), { log: [], targets: { day: 25 } }).today.points, 1);
});

test('Top 5 publishes adds, edits, starts, finishes and removal only after successful active saves', async () => {
  const view = setup({ saveActiveTasks: true });
  const c = view.context;
  c.active = [{ ...task('First'), startedAt: null }, { ...task('Second', 'second'), startedAt: null }];
  const first = c.saveActive();
  assert.equal(view.messages.length, 0); await first;
  assert.deepEqual(view.messages.at(-1).topFive.tasks, [{ title: 'First', started: false }, { title: 'Second', started: false }]);
  c.active[0].title = 'Renamed'; await c.saveActive();
  assert.equal(view.messages.at(-1).topFive.tasks[0].title, 'Renamed');
  c.startTask('frog-task'); await c.activeSaveQueue;
  assert.equal(view.messages.at(-1).topFive.tasks[0].started, true);
  c.finishTask('frog-task'); await c.activeSaveQueue;
  assert.deepEqual(view.messages.at(-1).topFive.tasks, [{ title: 'Second', started: false }]);
  c.removeTask('second'); await c.activeSaveQueue;
  assert.deepEqual(view.messages.at(-1).topFive.tasks, []);
  assert.doesNotMatch(JSON.stringify(view.messages), /PRIVATE TASK NOTE/);
});

test('failed active saves cannot leak unsaved Top 5 edits into another widget publish', async () => {
  const view = setup({ saveActiveTasks: true, requestPut: async () => { throw new Error('Offline'); } });
  view.context.confirmedWidgetTopFive = { syncedAt: instant - 1000, tasks: [task('Saved title')] };
  view.context.active = [task('UNSAVED')];
  await view.context.saveActive();
  assert.equal(view.errors.length, 1); assert.equal(view.messages.length, 0);
  view.context.publishAndroidWidgetSnapshot();
  assert.equal(view.messages.at(-1).topFive.tasks[0].title, 'Saved title');
  assert.equal(view.messages.at(-1).topFive.syncedAt, instant - 1000);
});

test('active saves are serialized, snapshot mutable tasks, and publish only the newest confirmed list', async () => {
  const first = deferred(), second = deferred();
  let writes = 0;
  const view = setup({ saveActiveTasks: true, requestPut: () => ++writes === 1 ? first.promise : second.promise });
  view.context.active = [task('First version')];
  view.context.saveActive(); await flush();
  view.context.active[0].title = 'Latest version';
  const latest = view.context.saveActive(); await flush();
  assert.equal(writes, 1);
  assert.equal(view.calls[0].body[0].title, 'First version');
  first.resolve({}); await flush();
  assert.equal(writes, 2); assert.equal(view.messages.length, 0);
  assert.equal(view.calls[1].body[0].title, 'Latest version');
  second.resolve({}); await latest;
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0].topFive.tasks[0].title, 'Latest version');
  assert.equal(view.context.activeSavesPending, 0);
});

test('pending active saves block foreground reads and newer saves invalidate an older read', async () => {
  const put = deferred(), get = deferred();
  const view = setup({ saveActiveTasks: true, requestPut: () => put.promise, requestGet: () => get.promise });
  const refresh = view.context.refreshAndroidWidgetSnapshot();
  view.context.active = [task('New saved task')];
  const save = view.context.saveActive();
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.calls.filter(call => call.method === 'GET').length, 1);
  put.resolve({}); await save;
  get.resolve({ frog: null, active: [task('Old server task')] }); await refresh;
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages.at(-1).topFive.tasks[0].title, 'New saved task');

  const pending = deferred();
  const blocked = setup({ saveActiveTasks: true, requestPut: () => pending.promise });
  blocked.context.active = [task()]; const saving = blocked.context.saveActive();
  await blocked.context.refreshAndroidWidgetSnapshot();
  assert.equal(blocked.calls.filter(call => call.method === 'GET').length, 0);
  pending.resolve({}); await saving;
});

test('Top 5 foreground refresh uses server tasks without overwriting local edits and keeps tasks across midnight', async () => {
  const view = setup({ requestGet: async () => ({ frog: null, active: [task('From another device')] }) });
  view.context.active = [task('LOCAL DRAFT')];
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.messages.at(-1).topFive.tasks[0].title, 'From another device');
  assert.equal(view.context.active[0].title, 'LOCAL DRAFT');
  const tomorrow = view.context.buildAndroidWidgetSnapshot(new Date(2026, 11, 13, 1));
  assert.equal(tomorrow.topFive.tasks[0].title, 'From another device');
  assert.equal(tomorrow.topFive.syncedAt, instant);
});

test('logout clears Top 5 and late active saves cannot restore it or clear a new session', async () => {
  for (const fails of [false, true]) {
    const pending = deferred();
    const view = setup({ saveActiveTasks: true, requestPut: () => pending.promise });
    view.context.active = [task('Old session task')];
    const saving = view.context.saveActive(); await flush();
    view.context.clearAndroidWidgetSnapshot();
    assert.equal(view.context.confirmedWidgetTopFive, undefined);
    if (fails) {
      view.context.androidWidgetReady = true;
      view.context.confirmedWidgetTopFive = { tasks: [task('New session')], syncedAt: instant };
      pending.reject(Object.assign(new Error('Expired old session'), { status: 401 }));
    } else pending.resolve({});
    await saving;
    assert.deepEqual(view.messages, [{ type: 'clear' }]);
    assert.equal(view.logins.length, 0);
    if (fails) assert.equal(view.context.confirmedWidgetTopFive.tasks[0].title, 'New session');
  }
  const demo = setup({ demo: true, saveActiveTasks: true });
  demo.context.active = [task('Demo only')]; await demo.context.saveActive();
  assert.equal(demo.demoSaves(), 1); assert.equal(demo.calls.length, 0); assert.equal(demo.messages.length, 0);
});

test('1% projection includes only today’s saved text and never leaks history or old plans', () => {
  const { context } = setup();
  const value = { dateKey: '2026-12-12', text: '<b>Try one example</b>', improved: 'PRIVATE REFLECTION', entries: ['PRIVATE HISTORY'] };
  context.confirmAndroidWidgetDailyIntention(value);
  assert.deepEqual(plain(context.buildAndroidWidgetSnapshot().dailyIntention), { dateKey: value.dateKey, text: value.text });
  assert.doesNotMatch(JSON.stringify(context.buildAndroidWidgetSnapshot()), /PRIVATE/);
  for (const bad of [undefined, null, {}, { ...value, dateKey: '2026-12-11' }, { ...value, dateKey: '2026-12-13' },
    { ...value, text: 42 }, { ...value, text: 'a'.repeat(141) }, { ...value, text: '\uD800' }, { ...value, text: 'a\nb' }]) {
    assert.deepEqual(plain(context.androidDailyIntentionSnapshot(bad)), {});
  }
  for (const text of ['', '💗'.repeat(140)]) {
    assert.equal(context.androidDailyIntentionSnapshot({ ...value, text }).dailyIntention.text, text);
  }
  assert.equal(context.buildAndroidWidgetSnapshot(new Date(2026, 11, 13, 0, 1)).dailyIntention, undefined);
});

test('1% sync follows foreground refresh and clears on sign out without publishing to demo', async () => {
  const value = { dateKey: '2026-12-12', text: 'A refreshed small step' };
  const view = setup({ refreshIntention: async context => context.confirmAndroidWidgetDailyIntention(value) });
  await view.context.refreshAndroidWidgetSnapshot();
  assert.deepEqual(view.messages.at(-1).dailyIntention, value);
  view.context.confirmedWidgetExpenses = { syncedAt: instant, dateKey: '2026-12-12', all: { paise: 100, count: 1 } };
  view.context.clearAndroidWidgetSnapshot();
  assert.equal(view.context.confirmedWidgetDailyIntention, undefined);
  assert.equal(view.context.confirmedWidgetExpenses, undefined);
  view.context.confirmAndroidWidgetDailyIntention(value);
  assert.deepEqual(view.messages.at(-1), { type: 'clear' });
  const demo = setup({ demo: true }); demo.context.confirmAndroidWidgetDailyIntention(value);
  assert.equal(demo.messages.length, 0);
});

test('frog projection rejects old dates and malformed states and preserves bounded Unicode text literally', () => {
  const { context } = setup();
  for (const value of [null, {}, frog('Old', { date: '2026-12-11' }), frog('Future', { date: '2026-12-13' }),
    frog('Invalid', { completed: 'false' }), frog('Invalid', { task: { title: 42 } }), frog('\n\t\u0000')]) {
    assert.equal(context.androidFrogSnapshot(value), null);
  }
  const result = context.androidFrogSnapshot(frog(`  ${'💗'.repeat(245)}  `));
  assert.equal(Array.from(result.title).length, 240);
  assert.equal(result.title, '💗'.repeat(240));
  assert.equal(context.androidFrogSnapshot(frog('Work\nwith\ttiny\u0000steps')).title, 'Work with tiny steps');
  assert.equal(context.androidFrogSnapshot(frog('Done', { completed: true })).completed, true);
  assert.equal(context.buildAndroidWidgetSnapshot(new Date(2026, 11, 13, 0, 1), { frog: frog(), log: [] }).frog, null);
});

test('choose, edit, finish and clear a frog publish only after a confirmed save', async () => {
  const view = setup();
  const { context } = view;
  context.active = [task()];
  context.setFrog(context.active[0]);
  assert.equal(view.messages.length, 0);
  await context.frogSaveQueue;
  assert.equal(view.messages.at(-1).frog.title, 'Work through one example');
  context.frog.task.title = 'Explain the example';
  await context.saveFrog();
  assert.equal(view.messages.at(-1).frog.title, 'Explain the example');
  context.finishTask('frog-task');
  await context.frogSaveQueue;
  assert.equal(view.messages.at(-1).frog.completed, true);
  assert.equal(context.active.length, 0);
  assert.equal(context.log.length, 1);
  context.frog = null;
  await context.saveFrog();
  assert.equal(view.messages.at(-1).frog, null);
  assert.equal(view.calls.at(-1).body, null);
});

test('removing the selected active task clears the widget without publishing other tasks', async () => {
  const view = setup();
  view.context.active = [task(), { ...task('PRIVATE OTHER TASK', 'other'), startedAt: null }];
  view.context.setFrog(view.context.active[0]);
  await view.context.frogSaveQueue;
  view.context.removeTask('frog-task');
  await view.context.frogSaveQueue;
  assert.equal(view.messages.at(-1).frog, null);
  assert.equal(view.context.active.length, 1);
  assert.doesNotMatch(JSON.stringify(view.messages), /PRIVATE OTHER TASK|PRIVATE TASK NOTE/);
});

test('failed frog saves cannot leak the unsaved title through unrelated widget publishes', async () => {
  const view = setup({ requestPut: async () => { throw new Error('Offline'); } });
  view.context.confirmedWidgetFrog = frog('Saved title');
  view.context.frog = frog('UNSAVED TITLE');
  await view.context.saveFrog();
  assert.equal(view.messages.length, 0);
  assert.equal(view.errors.length, 1);
  view.context.publishAndroidWidgetSnapshot();
  assert.equal(view.messages.at(-1).frog.title, 'Saved title');
  assert.doesNotMatch(JSON.stringify(view.messages), /UNSAVED TITLE/);
  assert.equal(view.context.frogSavesPending, 0);
});

test('rapid saves preserve request order and snapshots while only the latest successful state is published', async () => {
  const first = deferred(), second = deferred();
  let requests = 0;
  const view = setup({ requestPut: () => (++requests === 1 ? first.promise : second.promise) });
  view.context.frog = frog('First');
  const firstSave = view.context.saveFrog();
  await flush();
  view.context.frog.task.title = 'Second';
  const secondSave = view.context.saveFrog();
  assert.equal(view.calls.length, 1);
  first.resolve({}); await firstSave; await flush();
  assert.equal(view.calls.length, 2);
  assert.equal(view.calls[0].body.task.title, 'First');
  assert.equal(view.calls[1].body.task.title, 'Second');
  assert.equal(view.messages.length, 0);
  second.resolve({}); await secondSave;
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0].frog.title, 'Second');
  assert.equal(view.context.frogSavesPending, 0);
});

test('foreground sync reads the server snapshot without replacing local task/editor arrays', async () => {
  const server = { frog: frog('Server frog'), active: [task('Server working task')], log: [{ points: 4, completedAt: instant }], targets: { day: 30 }, countdowns: [] };
  const view = setup({ requestGet: async () => server, requestFocusGet: async () => ({ session: focusSession('Server focus task') }) });
  const localActive = [task('Local in-progress task')];
  const localLog = [{ points: 1, completedAt: instant }];
  view.context.active = localActive; view.context.log = localLog;
  await view.context.refreshAndroidWidgetSnapshot();
  assert.deepEqual(view.calls, [{ method: 'GET', url: '/api/state' }, { method: 'GET', url: '/api/focus-sessions/active' }]);
  assert.equal(view.context.active, localActive);
  assert.equal(view.context.log, localLog);
  assert.equal(view.context.frog.task.title, 'Server frog');
  assert.equal(view.rendered(), 1);
  assert.equal(view.messages[0].frog.title, 'Server frog');
  assert.equal(view.messages[0].workingOn.title, 'Server focus task');
  assert.equal(view.messages[0].today.points, 4);
  assert.equal(view.messages[0].today.target, 30);
});

test('an in-flight refresh cannot replace a newer local frog save', async () => {
  const get = deferred();
  const view = setup({ requestGet: () => get.promise });
  const refresh = view.context.refreshAndroidWidgetSnapshot();
  view.context.setFrog(task('New choice'));
  await view.context.frogSaveQueue;
  get.resolve({ frog: frog('Old server choice') }); await refresh;
  assert.equal(view.context.frog.task.title, 'New choice');
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0].frog.title, 'New choice');
});

test('a pending save blocks foreground reads and concurrent refreshes are deduplicated', async () => {
  const put = deferred(), get = deferred();
  const view = setup({ requestGet: () => get.promise, requestPut: () => put.promise });
  view.context.frog = frog();
  const saving = view.context.saveFrog();
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.calls.filter(call => call.method === 'GET').length, 0);
  put.resolve({}); await saving;
  const refresh = view.context.refreshAndroidWidgetSnapshot();
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.calls.filter(call => call.method === 'GET').length, 1);
  get.resolve({ frog: null }); await refresh;
  assert.equal(view.messages.at(-1).frog, null);
});

test('logout clears the native snapshot and prevents late refresh/save responses from repopulating it', async () => {
  for (const operation of ['refresh', 'save']) {
    const pending = deferred();
    const view = setup({ requestGet: () => pending.promise, requestPut: () => pending.promise });
    view.context.frog = frog(); view.context.confirmedWidgetFrog = frog();
    view.context.confirmedWidgetFocusSession = focusSession();
    const work = operation === 'refresh' ? view.context.refreshAndroidWidgetSnapshot() : view.context.saveFrog();
    await flush();
    view.context.clearAndroidWidgetSnapshot();
    pending.resolve({ frog: frog('Late private title'), active: [task('Late working title')] }); await work;
    assert.deepEqual(view.messages, [{ type: 'clear' }]);
    assert.equal(view.context.confirmedWidgetFrog, null);
    assert.equal(view.context.confirmedWidgetFocusSession, undefined);
    assert.equal(view.context.androidWidgetReady, false);
    view.context.publishAndroidWidgetSnapshot();
    assert.equal(view.messages.length, 1);
  }
});

test('a stale save rejection after reauthentication does not clear the new widget session', async () => {
  const pending = deferred();
  const view = setup({ requestPut: () => pending.promise });
  view.context.frog = frog('Old session');
  const saving = view.context.saveFrog(); await flush();
  view.context.clearAndroidWidgetSnapshot();
  view.context.androidWidgetReady = true;
  view.context.confirmedWidgetFrog = frog('New session');
  pending.reject(Object.assign(new Error('Old session expired'), { status: 401 }));
  await saving;
  assert.equal(view.context.androidWidgetReady, true);
  assert.equal(view.context.confirmedWidgetFrog.task.title, 'New session');
  assert.equal(view.logins.length, 0);
});

test('expired sessions clear native data while network failures retain last synced content', async () => {
  for (const status of [401, 503]) {
    const view = setup({ requestGet: async () => { throw Object.assign(new Error('Unavailable'), { status }); } });
    view.context.confirmedWidgetFrog = frog('Saved');
    await view.context.refreshAndroidWidgetSnapshot();
    if (status === 401) {
      assert.deepEqual(view.messages, [{ type: 'clear' }]);
      assert.equal(view.logins.length, 1);
      assert.equal(view.context.confirmedWidgetFrog, null);
    } else {
      assert.equal(view.messages.length, 0);
      assert.equal(view.context.confirmedWidgetFrog.task.title, 'Saved');
      assert.equal(view.logins.length, 0);
    }
    assert.equal(view.context.androidWidgetRefreshing, false);
  }
});

test('public demo, signed-out pages, hidden pages and ordinary browsers never perform native foreground sync', async () => {
  for (const options of [{ demo: true }, { ready: false }, { bridge: false }, { hidden: true }]) {
    const view = setup(options);
    view.context.document.hidden = Boolean(options.hidden);
    await view.context.refreshAndroidWidgetSnapshot();
    assert.equal(view.calls.length, 0);
    if (!options.hidden) {
      view.context.publishAndroidWidgetSnapshot();
      assert.equal(view.messages.length, 0);
    }
    if (options.demo) {
      view.context.clearAndroidWidgetSnapshot();
      view.context.frog = frog(); view.context.saveFrog();
      assert.equal(view.messages.length, 0);
      assert.equal(view.calls.length, 0);
      assert.equal(view.demoSaves(), 1);
    }
  }
});

test('visibility, native resume and bfcache hooks refresh only when returning, and login clears the snapshot', async () => {
  const view = setup();
  view.context.document.hidden = true;
  view.documentEvents.visibilitychange(); await flush();
  assert.equal(view.calls.length, 0);
  view.context.document.hidden = false;
  view.documentEvents.visibilitychange(); await flush();
  assert.equal(view.calls.length, 2);
  view.windowEvents.pageshow({ persisted: false }); await flush();
  assert.equal(view.calls.length, 2);
  view.windowEvents.pageshow({ persisted: true }); await flush();
  assert.equal(view.calls.length, 4);
  await view.windowEvents['oneball:foreground']();
  assert.equal(view.calls.length, 6);
  assert.match(functionSource('showLogin'), /clearAndroidWidgetSnapshot\(\)/);
  assert.match(functionSource('startApp'), /androidWidgetReady = !DEMO_MODE/);
});

test('bridge failures never interrupt regular saves or session cleanup', async () => {
  const view = setup();
  view.context.window.oneBallWidget.postMessage = () => { throw new Error('Bridge unavailable'); };
  view.context.frog = frog();
  await view.context.saveFrog();
  assert.equal(view.errors.length, 0);
  assert.equal(view.context.confirmedWidgetFrog.task.title, 'Work through one example');
  view.context.confirmAndroidWidgetFocusSession(focusSession('Working title'));
  assert.equal(view.errors.length, 0);
  assert.equal(view.context.confirmedWidgetFocusSession.label, 'Working title');
  assert.doesNotThrow(() => view.context.clearAndroidWidgetSnapshot());
  assert.equal(view.context.androidWidgetReady, false);
});

test('working-on is the active Focus label, not a started Top 5 task, with an explicit paused state', () => {
  const { context } = setup();
  context.active = [task('PRIVATE TOP FIVE TITLE')];
  context.activeFocusSession = focusSession('UNSAVED FOCUS LABEL');
  context.confirmAndroidWidgetFocusSession(focusSession('Explain one small example'));
  const snapshot = plain(context.buildAndroidWidgetSnapshot());
  assert.deepEqual(snapshot.workingOn, { title: 'Explain one small example', startedAt: instant - 60000, paused: false });
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE|UNSAVED|focus-session|empire_building/);
  assert.deepEqual(plain(context.androidWorkingTaskSnapshot(focusSession('Paused example', { status: 'paused' }))), {
    title: 'Paused example', startedAt: instant - 60000, paused: true,
  });
  context.confirmedWidgetFocusSession = undefined;
  assert.equal(Object.hasOwn(context.buildAndroidWidgetSnapshot(), 'workingOn'), false);
  context.confirmAndroidWidgetFocusSession(null);
  assert.equal(context.buildAndroidWidgetSnapshot().workingOn, null);
});

test('Focus projection rejects ended or malformed sessions and safely preserves bounded literal text', () => {
  const { context } = setup();
  for (const session of [null, {}, [], focusSession('Ended', { status: 'finished' }),
    focusSession('Cancelled', { status: 'cancelled' }), focusSession('Invalid', { status: 'RUNNING' }),
    focusSession('Ended', { endedAt: new Date(instant).toISOString() })]) {
    assert.equal(context.androidWorkingTaskSnapshot(session), null);
  }
  for (const startedAt of [null, undefined, '', 'not a date', instant, true,
    new Date(instant + 1000).toISOString(), new Date(0).toISOString()]) {
    assert.equal(context.androidWorkingTaskSnapshot(focusSession('Invalid start', { startedAt })), null);
  }
  for (const label of [null, undefined, 42, '', '\n\t\u0000']) {
    assert.equal(context.androidWorkingTaskSnapshot(focusSession('', { label })).title, 'An honest focus session');
  }
  assert.equal(context.androidWorkingTaskSnapshot(focusSession(`  ${'💗'.repeat(245)}  `)).title, '💗'.repeat(240));
  assert.equal(context.androidWorkingTaskSnapshot(focusSession('One\nsmall\tstep\u0000now')).title, 'One small step now');
  assert.equal(context.androidWorkingTaskSnapshot(focusSession('<b>One example</b>')).title, '<b>One example</b>');
});

test('real Focus Start, Pause, Resume and Finish publish only confirmed API responses', async () => {
  let pending = deferred();
  const view = setup({ requestPost: () => pending.promise });
  view.element('focusStartLabel').value = 'Explain one example';
  view.element('focusStartCategory').value = 'empire_building';
  view.element('focusStartNote').value = 'PRIVATE DRAFT NOTE';
  const starting = view.context.startFocusSession({ preventDefault() {} });
  await flush();
  assert.equal(view.messages.length, 0);
  assert.equal(view.calls[0].url, '/api/focus-sessions/start');
  assert.equal(view.calls[0].body.label, 'Explain one example');
  pending.resolve({ session: focusSession('Explain one example') }); await starting;
  assert.deepEqual(view.messages.at(-1).workingOn, { title: 'Explain one example', startedAt: instant - 60000, paused: false });
  for (const [action, status] of [['pause', 'paused'], ['resume', 'running'], ['finish', 'finished']]) {
    pending = deferred();
    const count = view.messages.length;
    const acting = view.context.runFocusAction(action);
    await flush();
    assert.equal(view.messages.length, count);
    assert.equal(view.calls.at(-1).url, `/api/focus-sessions/focus-session/${action}`);
    pending.resolve({ session: focusSession('Explain one example', { status,
      endedAt: status === 'finished' ? new Date(instant).toISOString() : null }) });
    await acting;
    if (action === 'finish') assert.equal(view.messages.at(-1).workingOn, null);
    else assert.equal(view.messages.at(-1).workingOn.paused, action === 'pause');
  }
  assert.equal(view.context.activeFocusSession, null);
  assert.equal(view.context.focusSessions.length, 1);
  assert.doesNotMatch(JSON.stringify(view.messages), /PRIVATE|empire_building|focus-session/);
});

test('discarding a Focus session clears working-on only after the discard succeeds', async () => {
  const pending = deferred();
  const view = setup({ requestPost: () => pending.promise });
  view.context.activeFocusSession = focusSession();
  view.context.confirmedWidgetFocusSession = focusSession();
  const cancelling = view.context.runFocusAction('cancel');
  assert.equal(view.messages.length, 0);
  pending.resolve({ session: focusSession('Trace one example', { status: 'cancelled', endedAt: new Date(instant).toISOString() }) });
  await cancelling;
  assert.equal(view.messages.at(-1).workingOn, null);
  assert.equal(view.context.activeFocusSession, null);
});

test('failed Focus starts and actions cannot replace the last confirmed widget state', async () => {
  const start = setup({ requestPost: async () => { throw new Error('Offline'); } });
  start.element('focusStartLabel').value = 'UNSAVED PREVIEW';
  await start.context.startFocusSession({ preventDefault() {} });
  assert.equal(start.messages.length, 0);
  assert.equal(start.context.confirmedWidgetFocusSession, null);
  start.context.frog = frog();
  await start.context.saveFrog();
  assert.equal(start.messages.at(-1).workingOn, null);
  assert.doesNotMatch(JSON.stringify(start.messages), /UNSAVED PREVIEW/);
  for (const action of ['pause', 'finish', 'cancel']) {
    const view = setup({ requestPost: async () => { throw new Error('Offline'); } });
    view.context.activeFocusSession = focusSession('Confirmed focus');
    view.context.confirmedWidgetFocusSession = focusSession('Confirmed focus');
    await view.context.runFocusAction(action);
    assert.equal(view.messages.length, 0);
    view.context.publishAndroidWidgetSnapshot();
    assert.equal(view.messages.at(-1).workingOn.title, 'Confirmed focus');
    assert.equal(view.messages.at(-1).workingOn.paused, false);
    assert.equal(view.context.focusTimerActionPending, false);
  }
});

test('pending Focus actions block foreground reads, and a newer action invalidates an in-flight read', async () => {
  const pending = deferred();
  const view = setup({ requestPost: () => pending.promise });
  view.context.activeFocusSession = focusSession();
  view.context.confirmedWidgetFocusSession = focusSession();
  const pausing = view.context.runFocusAction('pause');
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.calls.filter(call => call.method === 'GET').length, 0);
  pending.resolve({ session: focusSession('Trace one example', { status: 'paused' }) }); await pausing;

  const read = deferred();
  const racing = setup({ requestFocusGet: () => read.promise,
    requestPost: async () => ({ session: focusSession('Newly started focus') }) });
  const refreshing = racing.context.refreshAndroidWidgetSnapshot(); await flush();
  racing.element('focusStartLabel').value = 'Newly started focus';
  await racing.context.startFocusSession({ preventDefault() {} });
  read.resolve({ session: focusSession('Old server focus') }); await refreshing;
  assert.equal(racing.context.activeFocusSession.label, 'Newly started focus');
  assert.equal(racing.context.confirmedWidgetFocusSession.label, 'Newly started focus');
  assert.equal(racing.messages.length, 1);
  assert.equal(racing.messages[0].workingOn.title, 'Newly started focus');
});

test('Focus refresh handles paused sessions, ending elsewhere, and failed reads without inventing current work', async () => {
  const view = setup({ requestFocusGet: async () => ({ session: focusSession('Paused elsewhere', { status: 'paused' }) }) });
  await view.context.refreshAndroidWidgetSnapshot();
  assert.equal(view.messages.at(-1).workingOn.paused, true);
  assert.equal(view.messages.at(-1).workingOn.title, 'Paused elsewhere');

  const ended = setup({ requestFocusGet: async url => url.endsWith('/active') ? { session: null } : {
    sessions: [focusSession('Finished elsewhere', { status: 'finished', endedAt: new Date(instant).toISOString() })],
  } });
  ended.context.activeFocusSession = focusSession();
  ended.context.confirmedWidgetFocusSession = focusSession();
  await ended.context.refreshAndroidWidgetSnapshot();
  assert.equal(ended.messages.at(-1).workingOn, null);
  assert.equal(ended.context.focusSessions[0].status, 'finished');
  assert.ok(ended.calls.some(call => call.url === '/api/focus-sessions'));

  for (const status of [401, 503]) {
    const failure = setup({ requestFocusGet: async () => { throw Object.assign(new Error('Unavailable'), { status }); } });
    failure.context.confirmedWidgetFocusSession = focusSession('Saved focus');
    await failure.context.refreshAndroidWidgetSnapshot();
    if (status === 401) {
      assert.deepEqual(failure.messages, [{ type: 'clear' }]);
      assert.equal(failure.context.confirmedWidgetFocusSession, undefined);
    } else {
      assert.equal(failure.messages.length, 0);
      assert.equal(failure.context.confirmedWidgetFocusSession.label, 'Saved focus');
    }
  }
});

test('late Focus Start, action and refresh responses cannot repopulate a signed-out widget', async () => {
  for (const operation of ['start', 'pause', 'refresh']) {
    const pending = deferred();
    const view = setup({ requestPost: () => pending.promise, requestFocusGet: () => pending.promise });
    view.context.activeFocusSession = operation === 'start' ? null : focusSession();
    view.context.confirmedWidgetFocusSession = view.context.activeFocusSession;
    const work = operation === 'start' ? view.context.startFocusSession({ preventDefault() {} })
      : operation === 'pause' ? view.context.runFocusAction('pause') : view.context.refreshAndroidWidgetSnapshot();
    await flush();
    view.context.clearAndroidWidgetSnapshot();
    pending.resolve({ session: focusSession('LATE PRIVATE LABEL', { status: operation === 'pause' ? 'paused' : 'running' }) });
    await work;
    assert.deepEqual(view.messages, [{ type: 'clear' }]);
    assert.equal(view.context.confirmedWidgetFocusSession, undefined);
    assert.equal(view.context.androidWidgetReady, false);
  }
});

test('old Focus authentication errors and conflict recovery cannot disrupt a new widget session', async () => {
  const pending = deferred();
  const view = setup({ requestPost: () => pending.promise });
  view.context.activeFocusSession = focusSession('Old focus');
  const pausing = view.context.runFocusAction('pause'); await flush();
  view.context.clearAndroidWidgetSnapshot();
  view.context.androidWidgetReady = true;
  view.context.confirmedWidgetFocusSession = focusSession('New session');
  pending.reject(Object.assign(new Error('Old login expired'), { status: 401 })); await pausing;
  assert.equal(view.context.confirmedWidgetFocusSession.label, 'New session');
  assert.equal(view.context.androidWidgetReady, true);
  assert.equal(view.logins.length, 0);

  const recovery = deferred();
  const conflict = setup({ requestPost: async () => { throw Object.assign(new Error('Already active'), { status: 409 }); },
    requestFocusGet: () => recovery.promise });
  const starting = conflict.context.startFocusSession({ preventDefault() {} }); await flush();
  conflict.context.clearAndroidWidgetSnapshot();
  recovery.resolve({ session: focusSession('Old recovered label') }); await starting;
  assert.deepEqual(conflict.messages, [{ type: 'clear' }]);
  assert.equal(conflict.toasts.length, 0);
});

test('Focus confirmation copies saved values and demo lifecycle never publishes to the native bridge', async () => {
  const view = setup();
  const saved = focusSession('Confirmed label');
  view.context.confirmAndroidWidgetFocusSession(saved);
  saved.label = 'UNSAVED MUTATION';
  view.context.publishAndroidWidgetSnapshot();
  assert.equal(view.messages.at(-1).workingOn.title, 'Confirmed label');
  const demo = setup({ demo: true });
  demo.element('focusStartLabel').value = 'Demo label';
  await demo.context.startFocusSession({ preventDefault() {} });
  await demo.context.runFocusAction('pause');
  await demo.context.runFocusAction('cancel');
  assert.equal(demo.messages.length, 0);
  assert.equal(demo.calls.length, 0);
  assert.equal(demo.demoSaves(), 3);
});
