const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const app = read('app.js');

function functionSource(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, `Missing function ${name}`);
  const end = app.indexOf('\n}', match.index);
  return app.slice(match.index, end + 2);
}

test('My 1% is a single Home card, not another tab, and its dependencies load before the app', () => {
  const html = read('index.html');
  assert.equal((html.match(/id="dailyGrowth"/g) || []).length, 1);
  assert.doesNotMatch(html, /data-tab="daily-growth"/);
  const logic = html.indexOf('src="/daily-growth-logic.js"');
  const ui = html.indexOf('src="/daily-growth.js"');
  assert.ok(logic >= 0 && logic < ui && ui < html.indexOf('src="/app.js"'));
});

test('Home places My 1% immediately after laptop time and Eat the Frog below the five task cards', () => {
  const html = read('index.html');
  const boardStart = html.indexOf('id="tab-board"');
  const nextTab = html.indexOf('id="tab-progress"');
  assert.ok(boardStart >= 0 && nextTab > boardStart);
  const board = html.slice(boardStart, nextTab);
  assert.match(board, /id="laptopGoal"><\/section>\s*<section id="dailyGrowth"/);
  const order = ['dailyGrowth', 'boardReminder', 'boardCpNote', 'todayProgress', 'board', 'frogTitle', 'frogContent'];
  let previous = -1;
  for (const id of order) {
    const position = board.indexOf(`id="${id}"`);
    assert.ok(position > previous, `${id} must follow the preceding Home section`);
    previous = position;
  }
  assert.equal((html.match(/id="frogContent"/g) || []).length, 1, 'moving the frog section must not duplicate its controls');
});

test('production, isolated preview, and offline shell expose only the browser modules', () => {
  const server = read('server.js');
  const preview = read('scripts/preview-cp-notebook.js');
  const worker = read('sw.js');
  for (const source of [server, preview, worker]) {
    assert.match(source, /['"]\/?daily-growth-logic\.js['"]/);
    assert.match(source, /['"]\/?daily-growth\.js['"]/);
    assert.doesNotMatch(source, /['"]\/?daily-growth-(?:store|routes)(?:\.test)?\.js['"]/);
  }
  assert.match(server, /registerDailyGrowthRoutes\(app, requireAuth, createDailyGrowthStore\(db\.pool\)\)/);
  assert.match(server, /app\.use\('\/api',[\s\S]*?res\.set\('Cache-Control', 'no-store'\)/);
  assert.doesNotMatch(preview, /require\(['"](?:dotenv|\.\.?\/db|pg)['"]\)/);
});

test('the service worker never intercepts private daily improvement reads or saves', () => {
  const handlers = new Map();
  const context = vm.createContext({
    URL,
    self: { location: { origin: 'https://example.test' }, addEventListener: (name, callback) => handlers.set(name, callback) },
    fetch() { assert.fail('Private history must not be fetched or cached by the worker.'); },
  });
  vm.runInContext(read('sw.js'), context);
  for (const [method, pathname] of [['GET', '/api/daily-growth'], ['PUT', '/api/daily-growth/2026-12-09']]) {
    handlers.get('fetch')({
      request: { method, url: `https://example.test${pathname}`, mode: 'cors' },
      respondWith() { assert.fail('Private history must bypass the worker.'); },
    });
  }
});

test('boot checks the private session before starting the app, while the public demo stays isolated', async () => {
  for (const scenario of [{ demo: false, authed: false }, { demo: false, authed: true }, { demo: true, authed: false }]) {
    const calls = [];
    const context = vm.createContext({
      DEMO_MODE: scenario.demo,
      fetch: async url => { calls.push(url); return { json: async () => ({ authed: scenario.authed }) }; },
      startApp: async () => calls.push('start'),
      configureDemoUi: () => calls.push('demo'),
      showLogin: () => calls.push('login'),
    });
    vm.runInContext(functionSource('boot'), context);
    await context.boot();
    assert.deepEqual(calls, scenario.demo ? ['demo', 'start'] : ['/api/session', scenario.authed ? 'start' : 'login']);
  }
  const start = functionSource('startApp');
  assert.ok(start.indexOf('await loadState()') < start.indexOf('dailyGrowthUI.open()'));
  assert.ok(start.indexOf('hideLogin()') < start.indexOf('dailyGrowthUI.open()'));
  assert.match(app, /if \(btn\.dataset\.tab === 'board'\) \{[^\n]*dailyGrowthUI\.open\(\)/);
  assert.doesNotMatch(functionSource('renderBoard'), /dailyGrowthUI\.(?:open|mount|tick)/,
    'frequent task-board renders must not recreate the daily draft');
});

test('logout closes private check-ins and the shared day clock forwards a midnight check', () => {
  const calls = [];
  const node = { style: {}, classList: { add() {}, remove() {} }, focus() {}, parentElement: { setAttribute() {} } };
  const context = vm.createContext({
    focusSoundAllowed: true, focusSound: { stop() {} },
    clearAndroidWidgetSnapshot() {},
    progressUI: { close() {} }, rewardGoalsUI: { close() {} }, laptopUI: { close() {} }, dayPlanUI: { close() {} },
    dailyGrowthUI: { close: () => calls.push('close'), tick: () => calls.push('tick') },
    habitsUI: { close() {}, tick() {} },
    sessionNotice: node, loginScreen: node, appRoot: node, pinInput: node,
    setTimeout: callback => callback(),
    document: { getElementById: () => node },
    timeLeftToday: () => '2h left today', reminderDayKey: '',
  });
  vm.runInContext([functionSource('showLogin'), functionSource('renderDayClock')].join('\n'), context);
  context.showLogin('Session expired');
  context.renderDayClock();
  assert.deepEqual(calls, ['close', 'tick']);
  assert.equal(node.style.display, 'none');
});

test('resetting the public demo also clears its independent daily check-in store', () => {
  const start = app.indexOf("resetDemoButton.addEventListener('click',");
  const end = app.indexOf('\n});', start);
  assert.ok(start >= 0 && end > start);
  for (const demo of [true, false]) {
    const calls = [];
    let click;
    const context = vm.createContext({
      DEMO_MODE: demo, DEMO_STORAGE_KEY: 'other-demo-data',
      resetDemoButton: { addEventListener: (_name, listener) => { click = listener; } },
      localStorage: { removeItem() {} }, progressUI: { resetDemo() {} }, rewardGoalsUI: { resetDemo() {} }, laptopUI: { resetDemo() {} },
      dailyGrowthUI: { resetDemo: () => calls.push('reset-growth') }, dayPlanUI: { resetDemo() {} },
      habitsUI: { resetDemo() {} },
      window: { confirm: () => true, location: { reload: () => calls.push('reload') } },
    });
    vm.runInContext(app.slice(start, end + 4), context);
    click();
    assert.deepEqual(calls, demo ? ['reset-growth', 'reload'] : []);
  }
});

test('daily improvement schema startup uses the existing transaction and schema lock', async t => {
  const db = require('./db');
  const original = db.pool.connect;
  const calls = [];
  let released = false;
  db.pool.connect = async () => ({
    query: async sql => {
      calls.push(sql);
      return { rows: [], rowCount: /SELECT 1 FROM schema_migrations/.test(sql) ? 1 : 0 };
    },
    release() { released = true; },
  });
  t.after(() => { db.pool.connect = original; });
  await db.init();
  const schema = calls.findIndex(sql => /CREATE TABLE IF NOT EXISTS daily_growth_entries/.test(sql));
  const lock = calls.findIndex(sql => /pg_advisory_xact_lock/.test(sql));
  assert.equal(calls[0], 'BEGIN');
  assert.ok(lock > 0 && schema > lock && schema < calls.lastIndexOf('COMMIT'));
  assert.equal(calls.at(-1), 'COMMIT');
  assert.equal(released, true);
});
