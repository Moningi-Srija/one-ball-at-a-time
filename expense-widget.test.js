const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Logic = require('./widget-collections');
const app = fs.readFileSync(require('node:path').join(__dirname, 'app.js'), 'utf8');
function source(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, name);
  return match[0].endsWith('}') ? match[0] : app.slice(match.index, app.indexOf('\n}', match.index) + 2);
}
const plain = value => JSON.parse(JSON.stringify(value));
function setup({ date = '2026-12-21T12:00:00', request = async () => ({ expense: { id: '2', date: '2026-12-21', amount: 0.2 } }) } = {}) {
  const messages = [], logins = [], calls = [];
  const context = vm.createContext({
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [date])); } static now() { return +new Date(date); } },
    DEMO_MODE: false, androidWidgetEpoch: 0, widgetCollectionsRevision: 0, expenseSavesPending: 0, expenseLoadError: '',
    expenses: [{ id: '1', date: '2026-12-21', amount: 0.1 }], confirmedWidgetExpenses: undefined,
    editingExpenseId: null, deletingExpenseIds: new Set(), saveExpenseButton: {}, expenseFormError: {},
    window: { WidgetCollections: Logic, confirm: () => true },
    localDateKey: value => { const d = value || new Date(date); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; },
    validateExpenseDraft: () => ({ value: { amount: 0.2, date: '2026-12-21', category: 'food', note: 'PRIVATE' } }),
    apiPost: async (...args) => { calls.push(args); return request(...args); },
    apiPut: async (...args) => { calls.push(args); return request(...args); },
    apiDelete: async (...args) => { calls.push(args); return request(...args); },
    publishAndroidWidgetSnapshot: () => messages.push(plain(context.confirmedWidgetExpenses)),
    showLogin: message => logins.push(message), showToast() {}, renderExpenses() {}, closeExpenseModal() {},
    expenseCategoryById: () => ({ label: 'Food' }), formatExpenseMoney: String,
    document: { querySelectorAll: () => [], getElementById: () => ({ focus() {} }) },
  });
  vm.runInContext(['startOfDay', 'addDays', 'mondayOf', 'getRange', 'expensePaise', 'androidExpenseTotals',
    'confirmAndroidWidgetExpenses', 'saveExpenseDraft', 'deleteExpense'].map(source).join('\n'), context);
  return { context, messages, logins, calls, save: () => context.saveExpenseDraft({ preventDefault() {} }) };
}

test('expense widgets use exact paise and the same day, Monday week, month and all-time ranges as analytics', () => {
  const { context } = setup();
  const records = [['2026-12-21', 0.1], ['2026-12-21', 0.2], ['2026-12-20', 3], ['2026-12-27', 4],
    ['2026-12-28', 5], ['2026-12-01', 6], ['2026-11-30', 7], ['2027-01-01', 8]]
    .map(([date, amount]) => ({ date, amount, category: 'PRIVATE CATEGORY', note: 'PRIVATE NOTE' }));
  const result = plain(context.androidExpenseTotals(records));
  assert.deepEqual(result.day, { paise: 30, count: 2 });
  assert.deepEqual(result.week, { paise: 430, count: 3 });
  assert.deepEqual(result.month, { paise: 1830, count: 6 });
  assert.deepEqual(result.all, { paise: 3330, count: 8 });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|category|note|amount/);
});

test('expense periods cross month and year boundaries using calendar dates', () => {
  const { context } = setup({ date: '2027-01-01T12:00:00' });
  const result = plain(context.androidExpenseTotals([
    { date: '2026-12-27', amount: 1 }, { date: '2026-12-28', amount: 2 },
    { date: '2027-01-01', amount: 3 }, { date: '2027-01-03', amount: 4 }, { date: '2027-01-04', amount: 5 },
  ]));
  assert.equal(result.day.paise, 300); assert.equal(result.week.paise, 900); assert.equal(result.month.paise, 1200);
});

test('unknown or invalid expense data never becomes a fake zero, while a confirmed empty list does', () => {
  const { context } = setup();
  for (const rows of [undefined, {}, [null], [{ amount: 1, date: '2026-02-30' }], [{ amount: '1', date: '2026-12-21' }],
    [{ amount: -1, date: '2026-12-21' }], [{ amount: Infinity, date: '2026-12-21' }]]) assert.equal(context.androidExpenseTotals(rows), undefined);
  assert.equal(context.androidExpenseTotals([]).all.paise, 0);
  context.expenseLoadError = 'Offline'; context.confirmAndroidWidgetExpenses();
  assert.equal(context.confirmedWidgetExpenses, undefined);
  context.expenseLoadError = ''; context.DEMO_MODE = true; context.confirmAndroidWidgetExpenses();
  assert.equal(context.confirmedWidgetExpenses, undefined);
});

test('saved creates and edits update expense widgets only after API confirmation', async () => {
  const view = setup(); await view.save();
  assert.equal(view.messages.length, 1); assert.equal(view.messages[0].all.paise, 30);
  assert.equal(view.context.expenseSavesPending, 0);
  const edit = setup({ request: async () => ({ expense: { id: '1', date: '2026-12-20', amount: 5 } }) });
  edit.context.editingExpenseId = '1'; await edit.save();
  assert.equal(edit.messages[0].day.paise, 0); assert.equal(edit.messages[0].all.paise, 500);
});

test('failed, duplicate and late signed-out saves cannot invent new widget spending', async () => {
  const failed = setup({ request: async () => { throw new Error('Offline'); } });
  await failed.save(); assert.equal(failed.messages.length, 0); assert.equal(failed.context.expenses.length, 1);
  let finish; const waiting = setup({ request: () => new Promise(resolve => { finish = resolve; }) });
  const work = waiting.save(); await waiting.save(); assert.equal(waiting.calls.length, 1);
  waiting.context.androidWidgetEpoch++; finish({ expense: { id: '2', date: '2026-12-21', amount: 10 } }); await work;
  assert.equal(waiting.messages.length, 0); assert.equal(waiting.context.expenses.length, 1);
  assert.equal(waiting.context.expenseSavesPending, 0);
});

test('confirmed deletes including already-deleted rows update totals, but failed or stale deletes do not', async () => {
  for (const status of [undefined, 404]) {
    const view = setup({ request: async () => { if (status) throw Object.assign(new Error('Gone'), { status }); return {}; } });
    await view.context.deleteExpense('1'); assert.equal(view.messages[0].all.paise, 0);
  }
  const failed = setup({ request: async () => { throw new Error('Offline'); } });
  await failed.context.deleteExpense('1'); assert.equal(failed.messages.length, 0); assert.equal(failed.context.expenses.length, 1);
  let finish; const late = setup({ request: () => new Promise(resolve => { finish = resolve; }) });
  const work = late.context.deleteExpense('1'); late.context.androidWidgetEpoch++; finish({}); await work;
  assert.equal(late.messages.length, 0); assert.equal(late.context.expenses.length, 1);
});
