const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require.resolve('./app'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function source(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  const line = app.slice(start, app.indexOf('\n', start));
  return line.endsWith('}') ? line : app.slice(start, app.indexOf('\n}', start) + 2);
}

function setup(now = '2027-01-01T12:00:00') {
  const nodes = new Map();
  const document = {
    createElement() {
      return { children: [], dataset: {}, style: { setProperty(key, value) { this[key] = value; } }, attrs: {},
        replaceChildren(...children) { this.children = children; }, append(...children) { this.children.push(...children); },
        setAttribute(key, value) { this.attrs[key] = value; }, contains(child) { return this.children.includes(child); },
        addEventListener(event, callback) { this[event] = callback; }, focus() { document.activeElement = this; } };
    },
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, this.createElement()); return nodes.get(id); },
  };
  const context = vm.createContext({ document, expenseView: { period: 'week', offset: 0, category: 'all', weeklyCategory: 'all' }, expenseLoadError: '', expenses: [],
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } },
    formatExpenseMoney: amount => `₹${(amount / 100).toFixed(2)}`,
    renderExpenses: () => context.renderExpenseWeeklySpending(),
  });
  const categories = app.slice(app.indexOf('const EXPENSE_CATEGORIES ='), app.indexOf('const FOCUS_LEVELS ='));
  const chartConstants = app.slice(app.indexOf('const EXPENSE_WEEKS_PER_CHART ='), app.indexOf('function expenseWeeklySpending('));
  vm.runInContext([categories, chartConstants, ...[
    'startOfDay', 'addDays', 'localDateKey', 'mondayOf', 'getRange', 'calendarDayCount', 'expensePaise',
    'expenseWeeklySpending', 'expenseWeekAxisStep', 'renderExpenseWeeklySpending',
  ].map(source)].join('\n'), context);
  return { context, document };
}
const records = (...items) => items.map(([date, amount, category = 'food']) => ({ date, amount, category }));

test('weekly totals use local Monday boundaries, exact paise, empty weeks and the same weekdays for partial comparison', () => {
  const { context } = setup(); // Friday, crossing the calendar year.
  const ledger = records(['2026-12-27', 800], ['2026-12-25', 120.50], ['2026-12-21', 10], ['2026-12-28', 0.1],
    ['2027-01-01', 0.2], ['2027-01-02', 90], ['2027-01-04', 1000], ['2026-12-07', 20]);
  const original = plain(ledger);
  const current = context.expenseWeeklySpending(ledger, 0);
  assert.equal(current.selectedPaise, 30);
  assert.equal(current.previousPaise, 13050, 'exclude the weekend from the partial comparison');
  assert.deepEqual(plain(current.weeks.map(({ from, paise }) => [from, paise])), [
    ['2026-12-28', 30], ['2026-12-21', 93050], ['2026-12-14', 0], ['2026-12-07', 2000],
    ['2026-11-30', 0], ['2026-11-23', 0], ['2026-11-16', 0], ['2026-11-09', 0],
  ]);
  const past = context.expenseWeeklySpending(ledger, -1);
  assert.deepEqual(plain(past.weeks), plain(current.weeks), 'selecting a bar does not shift the window');
  assert.equal(past.selectedPaise, 93050);
  assert.equal(past.previousPaise, 0);
  assert.deepEqual(ledger, original);
});

test('older weeks match existing date navigation and compare against the week before the visible window', () => {
  const { context } = setup('2027-03-14T23:30:00'); // Sunday, also a DST boundary in US zones.
  const [start, end] = context.getRange('week', -15);
  const [previous] = context.getRange('week', -16);
  const key = instant => context.localDateKey(new Date(instant));
  const result = context.expenseWeeklySpending(records([key(start), 150], [key(end - 1), 20], [key(end), 9], [key(previous), 200]), -15);
  assert.deepEqual(plain(result.weeks.map(week => week.offset)), [-8, -9, -10, -11, -12, -13, -14, -15]);
  assert.equal(result.selectedPaise, 17000);
  assert.equal(result.previousPaise, 20000);
});

test('weekly groups preserve category totals and single-category comparisons use the same weekdays', () => {
  const { context } = setup();
  const ledger = records(['2026-12-23', 10], ['2026-12-27', 100], ['2026-12-24', 30, 'transport'],
    ['2026-12-28', 20], ['2027-01-01', 30, 'transport'], ['2027-01-01', 50, 'home_rent'], ['2027-01-02', 100]);
  const all = context.expenseWeeklySpending(ledger, 0);
  assert.deepEqual(plain(all.weeks[0].byCategory), { food: 2000, transport: 3000, home_rent: 5000 });
  assert.equal(all.selectedPaise, 10000);
  assert.equal(all.previousPaise, 4000);
  const food = context.expenseWeeklySpending(ledger, 0, 'food');
  assert.deepEqual(plain(food.weeks[0].byCategory), { food: 2000 });
  assert.equal(food.selectedPaise, 2000);
  assert.equal(food.previousPaise, 1000, 'only Food, excluding the weekend');
  assert.equal(food.weeks[1].paise, 11000, 'the older bar still shows the full week');
});

test('weekly group controls render chronologically, select the expense week and preserve focus', () => {
  const { context, document } = setup();
  context.expenses = records(['2027-01-01', 50], ['2026-12-24', 100]);
  context.renderExpenseWeeklySpending();
  const card = document.getElementById('expenseWeeklySpending'), bars = document.getElementById('expenseWeeklyBars');
  const comparison = document.getElementById('expenseWeeklyComparison');
  assert.equal(card.hidden, false);
  assert.equal(bars.children.length, 8);
  assert.match(comparison.textContent, /₹50\.00 less than the same days last week/);
  const [current, previous, empty] = [...bars.children].reverse();
  assert.equal(current.attrs['aria-pressed'], 'true');
  assert.equal(bars.children.at(-1).dataset.expenseWeekOffset, '0');
  assert.equal(current.children[0].children[0].style.height, '50%');
  assert.equal(empty.children[0].children[0].style.height, '0%');
  previous.focus(); previous.click();
  assert.equal(context.expenseView.offset, -1);
  assert.equal(document.activeElement, bars.children.at(-2));
  assert.equal(bars.children.at(-2).attrs['aria-pressed'], 'true');
  assert.match(comparison.textContent, /₹100\.00 more than the previous week/);
  for (const state of [{ period: 'day', offset: 0 }, { period: 'week', offset: 1 }]) {
    Object.assign(context.expenseView, state); context.renderExpenseWeeklySpending();
    assert.equal(card.hidden, true); assert.equal(bars.children.length, 0);
  }
  Object.assign(context.expenseView, { period: 'week', offset: 0 }); context.expenseLoadError = 'Offline';
  context.renderExpenseWeeklySpending();
  assert.equal(card.hidden, true); assert.equal(comparison.textContent, '');
});

test('weekly totals and categories share a scale; filtering hides the duplicate total', () => {
  const { context, document } = setup();
  context.expenses = records(['2027-01-01', 25], ['2027-01-01', 75, 'clothes'], ['2026-12-25', 40]);
  context.renderExpenseWeeklySpending();
  const bars = document.getElementById('expenseWeeklyBars'), legend = document.getElementById('expenseWeeklyLegend');
  const comparison = document.getElementById('expenseWeeklyComparison');
  const axis = document.getElementById('expenseWeeklyAxis');
  const columns = (index = -1) => bars.children.at(index).children[0].children;
  assert.deepEqual(plain(columns().map(column => [column.dataset.category, column.style.height])), [['total', '100%'], ['food', '25%'], ['clothes', '75%']]);
  assert.deepEqual(plain(columns(-2).map(column => [column.dataset.category, column.style.height])), [['total', '40%'], ['food', '40%'], ['clothes', '0%']]);
  assert.equal(columns()[0].title, 'Weekly total: ₹100.00');
  assert.match(bars.children.at(-1).attrs['aria-label'], /Food: ₹25\.00, Clothes: ₹75\.00/);
  assert.deepEqual(plain(legend.children.map(item => item.children[1])), ['Weekly total', 'Food', 'Clothes']);
  assert.deepEqual(plain(axis.children.map(tick => tick.textContent)), ['₹100', '₹75', '₹50', '₹25', '₹0']);
  context.expenseView.weeklyCategory = 'food'; context.renderExpenseWeeklySpending();
  assert.deepEqual(plain(columns().map(column => [column.dataset.category, column.style.height])), [['food', '62.5%']]);
  assert.match(comparison.textContent, /Food: ₹25\.00 logged · ₹15\.00 less than the same days last week/);
  assert.equal(context.expenseView.category, 'all');
  assert.equal(context.expenseView.offset, 0);
  context.expenseView.weeklyCategory = 'trips'; context.renderExpenseWeeklySpending();
  assert.equal(columns()[0].style.height, '0%');
  assert.match(comparison.textContent, /Trips: ₹0\.00 logged/);
});
