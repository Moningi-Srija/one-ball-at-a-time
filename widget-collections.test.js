const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Logic = require('./widget-collections');
const app = fs.readFileSync(require('node:path').join(__dirname, 'app.js'), 'utf8');
const now = new Date(2026, 11, 21, 12), day = '2026-12-21';
const tracker = (extra = {}) => ({ id: '00000000-0000-4000-8000-000000000001', title: '111 questions', unit: 'questions',
  current: 58, target: 111, style: 'ring', note: 'PRIVATE tracker note', revision: 3, ...extra });
const plain = value => JSON.parse(JSON.stringify(value));
function source(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, name);
  return match[0].endsWith('}') ? match[0] : app.slice(match.index, app.indexOf('\n}', match.index) + 2);
}
const capContext = vm.createContext({});
vm.runInContext(source('focusSecondsForSaving'), capContext);
const cap = capContext.focusSecondsForSaving;

test('progress projection preserves decimals and over-target counts but exposes no notes/history', () => {
  const result = Logic.progress([tracker({ current: 111.25 })], now);
  assert.deepEqual(result.items[0], { id: tracker().id, title: '111 questions', unit: 'questions', current: 111.25, target: 111, style: 'ring' });
  assert.equal(result.syncedAt, +now);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|revision/);
  assert.equal(Logic.progress([tracker({ style: 'dots' })], now).items[0].style, 'bar');
  for (const value of [null, {}, [tracker({ target: 0 })], [tracker({ current: NaN })], [tracker({ current: '58' })],
    [tracker({ current: 1.001 })], [tracker({ id: 'bad' })], [tracker(), tracker()]]) assert.equal(Logic.progress(value), undefined);
});

test('Phil notes keep literal multiline text and IDs, drop metadata and handle empty collections', () => {
  const result = Logic.notes({ notes: [{ id: 'a', text: '<b>Start</b>\nOne small step 💗', color: 'pink', pinned: true, createdAt: 123 }] }, now);
  assert.deepEqual(result.items, [{ id: 'a', text: '<b>Start</b>\nOne small step 💗' }]);
  assert.deepEqual(Logic.notes({ notes: [] }, now).items, []);
  assert.equal(Logic.notes({ notes: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] }), undefined);
  assert.equal(Logic.notes({ notes: Array(31).fill({ id: 'a', text: 'x' }) }), undefined);
  assert.equal(Logic.notes({ notes: [{ id: 'a', text: 'x\uD800y' }] }).items[0].text, 'x y');
});

test('large journals rotate a bounded cache compatible with existing phone widgets', () => {
  for (const count of [31, 75, 1000]) {
    const notes = Array.from({ length: count }, (_, i) => ({ id: `note-${i}`, text: `Lesson ${i}`, pinned: false }));
    const original = structuredClone(notes), seen = new Set();
    for (let offset = 0; offset < Math.ceil(count / 30); offset++) {
      const date = new Date(2026, 11, 21 + offset, 12), value = Logic.notes({ notes }, date);
      assert.equal(value.items.length, 30);
      assert.equal(new Set(value.items.map(note => note.id)).size, 30);
      assert.deepEqual(value, Logic.notes({ notes }, date));
      for (const item of value.items) seen.add(item.id);
      assert.doesNotMatch(JSON.stringify(value), /pinned/);
    }
    assert.equal(seen.size, count, 'later notes must not be permanently excluded from the widget');
    assert.deepEqual(notes, original);
  }
});

test('study projection shows only today, unfinished first, with accurate counts and a five-row limit', () => {
  const goals = Array.from({ length: 8 }, (_, i) => ({ title: `Goal ${i}`, date: day, completed: i < 2, id: 'PRIVATE' }));
  goals.push({ title: 'PRIVATE tomorrow', date: '2026-12-22', completed: false });
  const result = Logic.study({ goals }, day, now);
  assert.equal(result.total, 8); assert.equal(result.completed, 2); assert.equal(result.items.length, 5);
  assert.equal(result.items[0].title, 'Goal 2'); assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.deepEqual(Logic.study({ goals: [] }, day, now).items, []);
});

test('Focus total counts only finished sessions for the logged date and reuses countdown capping', () => {
  const session = (extra = {}) => ({ date: day, status: 'finished', elapsedSeconds: 32 * 60, mode: 'countdown', plannedSeconds: 20 * 60,
    label: 'PRIVATE title', note: 'PRIVATE note', ...extra });
  const result = Logic.focus([session(), session({ mode: 'stopwatch', elapsedSeconds: 90 }), session({ status: 'running' }),
    session({ status: 'paused' }), session({ status: 'cancelled' }), session({ date: '2026-12-20' })], day, cap, item => item.date, now);
  assert.deepEqual(result, { syncedAt: +now, dateKey: day, seconds: 1290, count: 2 });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.equal(Logic.focus([], day, cap, item => item.date, now).count, 0);
});

test('deep links open the chosen tracker, note, waiting task, calendar and Focus totals', () => {
  function open(search) {
    const actions = [];
    const context = vm.createContext({
      URLSearchParams, window: { location: { search } },
      focusView: { period: 'week', offset: -2, category: 'old' }, selectedGoalDate: '2026-12-20',
      expenseView: { period: 'day', offset: -2, category: 'food' },
      document: {
        querySelector: selector => ({ click: () => actions.push({ selector, focus: { ...context.focusView }, expense: { ...context.expenseView } }) }),
        querySelectorAll: () => ['first', 'chosen'].map(id => ({ dataset: { reminderId: id, taskId: id }, scrollIntoView: () => actions.push(id), focus: () => actions.push(`focus:${id}`) })),
      },
      progressUI: { openTracker: id => actions.push(id) },
      requestAnimationFrame: callback => callback(), goalTodayKey: () => day,
      renderGoalCalendar: () => actions.push(context.selectedGoalDate),
      showToast: message => actions.push(message),
    });
    vm.runInContext(source('applyDeepLinkFromQuery'), context);
    context.applyDeepLinkFromQuery();
    return actions;
  }
  assert.equal(open(`?tab=progress&tracker=${tracker().id}`)[1], tracker().id);
  assert.equal(open('?tab=notes&note=chosen')[1], 'chosen');
  assert.deepEqual(open('?tab=board&task=chosen').slice(1), ['chosen', 'focus:chosen']);
  assert.match(open('?tab=board&task=removed')[1], /no longer on your Top 5/);
  assert.match(app, /card\.dataset\.taskId = task\.id/);
  assert.equal(open('?tab=goal-calendar&day=today')[1], day);
  assert.deepEqual(open('?tab=focus&period=day')[0].focus, { period: 'day', offset: 0, category: 'all' });
  for (const period of ['day', 'week', 'month', 'all']) {
    assert.deepEqual(open(`?tab=expenses&period=${period}`)[0].expense, { period, offset: 0, category: 'all' });
  }
  assert.deepEqual(open('?tab=unrelated'), []);
});

function setup({ get = async url => url === '/api/progress' ? { trackers: [tracker()] } : url === '/api/expenses' ? { expenses: [] } : { sessions: [] } } = {}) {
  const messages = [], logins = [];
  const context = vm.createContext({
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return +now; } },
    DEMO_MODE: false, androidWidgetReady: true, androidWidgetEpoch: 0, widgetCollectionsRevision: 0, focusSessionRevision: 0,
    reminderSaving: false, goalCalendarSavesPending: 0, focusTimerActionPending: false, deletingFocusSessionIds: new Set(),
    focusLoadError: '', focusSessions: [],
    expenseLoadError: '', expenses: [], expenseSavesPending: 0, deletingExpenseIds: new Set(),
    confirmedWidgetProgress: undefined, confirmedWidgetNotes: undefined, confirmedWidgetStudy: undefined, confirmedWidgetFocusToday: undefined,
    confirmedWidgetExpenses: undefined,
    window: { WidgetCollections: Logic },
    localDateKey: value => (value || now).getFullYear() + '-' + String((value || now).getMonth() + 1).padStart(2, '0') + '-' + String((value || now).getDate()).padStart(2, '0'),
    NotesToSelf: require('./notes-logic'), GoalCalendar: require('./goal-calendar-logic'),
    focusSecondsForSaving: cap, focusSessionDateKey: item => item.date,
    apiGet: get, publishAndroidWidgetSnapshot: () => messages.push(plain(context.androidWidgetCollections())),
    showLogin: message => { logins.push(message); context.androidWidgetReady = false; },
  });
  vm.runInContext(['startOfDay', 'addDays', 'mondayOf', 'getRange', 'expensePaise', 'androidExpenseTotals', 'confirmAndroidWidgetExpenses',
    'androidWidgetCollections', 'confirmAndroidWidgetProgress', 'confirmAndroidWidgetFocusTotals', 'refreshAndroidWidgetCollections'].map(source).join('\n'), context);
  return { context, messages, logins };
}
const state = () => ({ reminders: require('./notes-logic').defaultReminders(+now), goalCalendar: {
  revision: 0, startDate: day, endDate: day, goals: [{ id: 'g', date: day, title: 'One goal', completed: false, createdAt: +now, completedAt: null }],
} });

test('foreground collection refresh publishes separate sanitized datasets without modifying page editors', async () => {
  const view = setup(); await view.context.refreshAndroidWidgetCollections(state());
  const result = plain(view.context.androidWidgetCollections());
  assert.equal(result.progress.items[0].current, 58);
  assert.equal(result.studyPlan.items[0].title, 'One goal');
  assert.equal(result.philNotes.items.length, 4); assert.equal(result.focusToday.count, 0);
  assert.equal(result.expenses.day.paise, 0); assert.equal(result.expenses.all.count, 0);
  const tomorrow = plain(view.context.androidWidgetCollections(new Date(2026, 11, 22, 1)));
  assert.equal(tomorrow.studyPlan, undefined); assert.equal(tomorrow.focusToday, undefined);
  assert.ok(tomorrow.progress); assert.ok(tomorrow.philNotes);
});

test('late collection reads cannot overwrite newer confirmed saves or a signed-out session', async () => {
  for (const invalidate of [c => c.widgetCollectionsRevision++, c => c.androidWidgetEpoch++, c => c.focusSessionRevision++,
    c => c.reminderSaving = true, c => c.goalCalendarSavesPending = 1, c => c.deletingFocusSessionIds.add('a'),
    c => c.expenseSavesPending = 1, c => c.deletingExpenseIds.add('a')]) {
    let finish; const pending = new Promise(resolve => { finish = resolve; });
    const view = setup({ get: async () => pending });
    const work = view.context.refreshAndroidWidgetCollections(state()); invalidate(view.context);
    finish({ trackers: [tracker()], sessions: [] }); await work;
    assert.deepEqual(plain(view.context.androidWidgetCollections()), {});
  }
});

test('collection network failures retain confirmed data; authentication failure requests sign-in', async () => {
  const view = setup({ get: async () => { throw new Error('Offline'); } });
  view.context.confirmAndroidWidgetProgress([tracker()]);
  await view.context.refreshAndroidWidgetCollections({});
  assert.equal(view.context.confirmedWidgetProgress.items[0].current, 58);
  view.context.expenses = [{ date: day, amount: 12.35 }]; view.context.confirmAndroidWidgetExpenses();
  await view.context.refreshAndroidWidgetCollections({});
  assert.equal(view.context.confirmedWidgetExpenses.day.paise, 1235);
  const expired = setup({ get: async () => { throw Object.assign(new Error('Expired'), { status: 401 }); } });
  await expired.context.refreshAndroidWidgetCollections(state());
  assert.equal(expired.logins.length, 1); assert.deepEqual(plain(expired.context.androidWidgetCollections()), {});
});

test('foreground spending refresh updates the saved ledger for the next mutation without exposing records', async () => {
  const records = [{ id: '1', date: day, amount: 12.35, note: 'PRIVATE' }];
  const view = setup({ get: async url => url === '/api/expenses' ? { expenses: records } : {} });
  await view.context.refreshAndroidWidgetCollections({});
  assert.deepEqual(plain(view.context.expenses), records);
  assert.equal(view.context.confirmedWidgetExpenses.day.paise, 1235);
  assert.doesNotMatch(JSON.stringify(view.context.androidWidgetCollections()), /PRIVATE/);
  view.context.expenses.push({ id: '2', date: day, amount: 0.65 });
  view.context.confirmAndroidWidgetExpenses();
  assert.equal(view.context.confirmedWidgetExpenses.day.paise, 1300);
});

test('demo and stale-session confirmations do not publish private widget collections', () => {
  const view = setup(); view.context.DEMO_MODE = true;
  view.context.confirmAndroidWidgetProgress([tracker()]); view.context.confirmAndroidWidgetFocusTotals();
  assert.equal(view.messages.length, 0); assert.equal(view.context.confirmedWidgetFocusToday, undefined);
  view.context.DEMO_MODE = false; view.context.confirmAndroidWidgetFocusTotals(-1);
  assert.equal(view.context.confirmedWidgetFocusToday, undefined);
});

test('a state response begun before a confirmed note or goal save cannot replace that newer data', async () => {
  const view = setup();
  const oldRevision = view.context.widgetCollectionsRevision;
  view.context.widgetCollectionsRevision++;
  view.context.confirmedWidgetNotes = { syncedAt: +now, items: [{ id: 'new', text: 'Newer saved note' }] };
  await view.context.refreshAndroidWidgetCollections(state(), 0, oldRevision);
  assert.equal(view.context.confirmedWidgetNotes.items[0].text, 'Newer saved note');
  assert.equal(view.context.confirmedWidgetStudy, undefined);
  // A read-only active Focus refresh must not invalidate the state fetch's token.
  const currentRevision = view.context.widgetCollectionsRevision;
  view.context.confirmAndroidWidgetFocusTotals();
  assert.equal(view.context.widgetCollectionsRevision, currentRevision);
});

test('widget collection browser helper has an explicit route and loads before the app, including offline shell', () => {
  const read = file => fs.readFileSync(require('node:path').join(__dirname, file), 'utf8');
  assert.match(read('server.js'), /'widget-collections.js'/);
  assert.match(read('scripts/preview-cp-notebook.js'), /'widget-collections.js'/);
  const html = read('index.html'); assert.ok(html.indexOf('/widget-collections.js') < html.indexOf('src="/app.js"'));
  assert.match(read('sw.js'), /'\/widget-collections.js'/);
});
