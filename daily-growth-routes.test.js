const test = require('node:test');
const assert = require('node:assert/strict');
const { registerDailyGrowthRoutes } = require('./daily-growth-routes');
const { DailyGrowthError } = require('./daily-growth-store');

function setup(store) {
  const routes = [];
  const requireAuth = (req, res, next) => next();
  const app = Object.fromEntries(['get', 'put'].map(method => [method, (path, ...handlers) => routes.push({ method, path, handlers })]));
  registerDailyGrowthRoutes(app, requireAuth, store);
  return { routes, requireAuth, route: method => routes.find(route => route.method === method).handlers.at(-1) };
}
function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('both daily growth endpoints require authentication before accessing data', () => {
  const { routes, requireAuth } = setup({});
  assert.deepEqual(routes.map(route => `${route.method} ${route.path}`), ['get /api/daily-growth', 'put /api/daily-growth/:date']);
  for (const route of routes) assert.equal(route.handlers[0], requireAuth);
});

test('GET returns history and PUT forwards date and unchanged body', async () => {
  const entry = { date: '2026-01-01', improved: 'One step.' };
  const body = { improved: 'One step.', nextStep: '', timeZone: 'UTC', revision: null };
  const { route } = setup({ listEntries: async () => [entry], saveEntry: async (date, payload) => {
    assert.equal(date, entry.date); assert.equal(payload, body); return entry;
  } });
  const listed = response();
  await route('get')({}, listed);
  assert.deepEqual(listed.body, { entries: [entry] });
  const saved = response();
  await route('put')({ params: { date: entry.date }, body }, saved);
  assert.deepEqual(saved.body, { entry });
});

test('validation and conflict errors retain friendly fields and current entry', async () => {
  for (const error of [new DailyGrowthError(400, 'invalid_daily_growth_entry', 'Too long.', { field: 'improved' }),
    new DailyGrowthError(409, 'daily_growth_conflict', 'Changed elsewhere.', { entry: { date: '2026-01-01', revision: 1 } })]) {
    const { route } = setup({ saveEntry: async () => { throw error; } });
    const res = response();
    await route('put')({ params: { date: '2026-01-01' }, body: {} }, res);
    assert.equal(res.statusCode, error.status);
    assert.deepEqual(res.body, { error: error.code, message: error.message, ...error.details });
  }
});

test('unexpected failures return generic messages without exposing database details', async t => {
  t.mock.method(console, 'error', () => {});
  const fail = async () => { throw new Error('secret database credentials'); };
  const { route } = setup({ listEntries: fail, saveEntry: fail });
  for (const method of ['get', 'put']) {
    const res = response();
    await route(method)({ params: { date: '2026-01-01' }, body: {} }, res);
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, 'daily_growth_request_failed');
    assert.doesNotMatch(JSON.stringify(res.body), /secret|credentials/);
  }
});
