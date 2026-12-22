const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { registerCPProgressRoutes } = require('./cp-progress-routes');
const { CPProgressError, initCPProgressSchema, createCPProgressStore } = require('./cp-progress-store');
function setup(store) {
  const routes = [], auth = () => {};
  const app = Object.fromEntries(['get', 'put', 'post'].map(method => [method, (path, ...handlers) => routes.push({ method, path, handlers })]));
  registerCPProgressRoutes(app, auth, store);
  return { routes, auth, handler: method => routes.find(item => item.method === method).handlers.at(-1) };
}
const response = () => ({ statusCode: 200, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } });
test('all CP progress routes require auth before body parsing or database access', async () => {
  const { routes, auth } = setup({});
  assert.deepEqual(routes.map(item => `${item.method} ${item.path}`), ['get /api/cp-progress', 'put /api/cp-progress/mark', 'post /api/cp-progress/import']);
  for (const route of routes) assert.equal(route.handlers[0], auth);
  assert.equal(routes[2].handlers.length, 3, 'larger import parser follows auth');
});
test('routes forward validated-store requests and return the complete authoritative state', async () => {
  const state = { revision: 0, marks: [] }, body = { input: 'unchanged' };
  const { handler } = setup({ get: async () => state, set: async value => { assert.equal(value, body); return { state, changed: true }; }, migrate: async value => { assert.equal(value, body); return state; } });
  for (const method of ['get', 'put', 'post']) {
    const res = response(); await handler(method)({ body }, res);
    assert.deepEqual(res.body, method === 'put' ? { state, changed: true } : { state });
  }
});
test('invalid requests and conflicts are friendly and unexpected DB errors expose no private details', async t => {
  t.mock.method(console, 'error', () => {});
  for (const error of [new CPProgressError(400, 'invalid_cp_progress', 'Invalid mark'), new CPProgressError(409, 'cp_progress_conflict', 'Changed elsewhere'), new Error('private DB connection string')]) {
    const fail = async () => { throw error; };
    const { handler } = setup({ get: fail, set: fail, migrate: fail });
    for (const method of ['get', 'put', 'post']) {
      const res = response(); await handler(method)({ body: {} }, res);
      assert.equal(res.statusCode, error.status || 500);
      assert.doesNotMatch(JSON.stringify(res.body), /connection string/);
    }
  }
});
test('schema is additive and retains disabled markers and stable unique import receipts', async () => {
  let sql; await initCPProgressSchema({ query: async value => { sql = value; } });
  assert.match(sql, /PRIMARY KEY \(kind, idea_id, day_key\)/);
  assert.match(sql, /enabled BOOLEAN NOT NULL/);
  assert.match(sql, /import_id TEXT PRIMARY KEY/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE|ALTER)\b/);
});
test('invalid requests are rejected before a database connection is acquired', async () => {
  const store = createCPProgressStore({ connect: () => assert.fail('No DB access for invalid input') });
  await assert.rejects(store.set({}), error => error.status === 400);
  await assert.rejects(store.migrate({}), error => error.status === 400);
});
test('app auth lifecycle starts sync only after sign-in and clears it on logout', () => {
  const source = fs.readFileSync('app.js', 'utf8');
  const start = source.slice(source.indexOf('async function startApp()'), source.indexOf('async function boot()'));
  assert.ok(start.indexOf('hideLogin()') < start.indexOf('CPNotebook?.startSync'));
  assert.ok(start.indexOf('await loadState()') < start.indexOf('CPNotebook?.startSync'));
  assert.match(source.slice(source.indexOf('function showLogin('), source.indexOf('function hideLogin(')), /CPNotebook\?\.close\(\)/);
});
test('browser assets load in dependency order; server store and routes are not public assets', () => {
  const read = file => fs.readFileSync(file, 'utf8');
  const html = read('index.html');
  const order = ['goal-calendar-logic', 'cp-learning', 'cp-sync-logic', 'cp-progress-sync', 'cp-notebook', 'app'];
  let last = -1;
  for (const name of order) { const offset = html.indexOf(`src="/${name}.js"`); assert.ok(offset > last); last = offset; }
  for (const source of [read('server.js'), read('sw.js'), read('scripts/preview-cp-notebook.js')]) {
    for (const file of ['cp-sync-logic.js', 'cp-progress-sync.js']) assert.ok(source.includes(`'${file}'`) || source.includes(`'/${file}'`));
    assert.doesNotMatch(source, /['"]\/cp-progress-(?:routes|store)\.js['"]/);
  }
  assert.match(read('server.js'), /const cpProgressStore = createCPProgressStore\(db.pool\)/);
  assert.match(read('server.js'), /registerCPProgressRoutes\(app, requireAuth, cpProgressStore\)/);
});
test('CP database schema joins the existing schema-lock transaction', async t => {
  const db = require('./db'); const calls = [];
  t.mock.method(db.pool, 'connect', async () => ({ query: async sql => { calls.push(sql); return { rows: [], rowCount: 1 }; }, release() {} }));
  await db.init();
  assert.equal(calls[0], 'BEGIN'); assert.equal(calls.at(-1), 'COMMIT');
  assert.ok(calls.findIndex(sql => /one-ball-at-a-time-schema/.test(sql)) < calls.findIndex(sql => /CREATE TABLE IF NOT EXISTS cp_progress_state/.test(sql)));
});
test('service worker never caches CP progress, migration or mutations', () => {
  const handlers = new Map();
  vm.runInNewContext(fs.readFileSync('sw.js', 'utf8'), { URL, self: { location: { origin: 'https://example.test' }, addEventListener: (type, fn) => handlers.set(type, fn) } });
  for (const [method, path] of [['GET', ''], ['POST', '/import'], ['PUT', '/mark']]) handlers.get('fetch')({ request: { method, url: `https://example.test/api/cp-progress${path}` }, respondWith() { assert.fail('Private API must bypass cache'); } });
});
