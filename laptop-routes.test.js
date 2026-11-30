const test = require('node:test');
const assert = require('node:assert/strict');
const { registerLaptopRoutes } = require('./laptop-routes');
const { LaptopError } = require('./laptop-store');

function routes(store) {
  const registered = [];
  const app = {};
  for (const method of ['get', 'post', 'patch', 'delete']) {
    app[method] = (path, ...handlers) => registered.push({ method, path, handlers });
  }
  const requireAuth = (_req, _res, next) => next();
  registerLaptopRoutes(app, requireAuth, { listFocusImports: async () => [], ...store });
  return { registered, requireAuth };
}

function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('every laptop endpoint requires authentication before handling data', () => {
  const { registered, requireAuth } = routes({});
  assert.deepEqual(registered.map(route => `${route.method} ${route.path}`), [
    'get /api/laptop-time', 'post /api/laptop-time', 'post /api/laptop-time/from-focus', 'patch /api/laptop-time/:id', 'delete /api/laptop-time/:id',
  ]);
  for (const route of registered) {
    assert.equal(route.handlers.length, 2);
    assert.equal(route.handlers[0], requireAuth);
  }
});

test('laptop routes preserve request data and return the defined API envelopes', async () => {
  const calls = [];
  const entry = { id: 'example', minutes: 30 };
  const { registered } = routes({
    listEntries: async () => [entry],
    createEntry: async body => { calls.push(['create', body]); return entry; },
    importFocusSession: async body => { calls.push(['import', body]); return entry; },
    updateEntry: async (id, body) => { calls.push(['update', id, body]); return entry; },
    deleteEntry: async (id, body) => { calls.push(['delete', id, body]); return { ok: true }; },
  });
  for (const [index, expected] of [{ entries: [entry], importedFocusSessions: [] }, { entry }, { entry }, { entry }, { ok: true }].entries()) {
    const res = response();
    await registered[index].handlers[1]({ params: { id: 'example' }, body: { revision: 1 } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, expected);
  }
  assert.deepEqual(calls, [['create', { revision: 1 }], ['import', { revision: 1 }], ['update', 'example', { revision: 1 }], ['delete', 'example', { revision: 1 }]]);
});

test('history includes only minimal Focus import receipts alongside active entries', async () => {
  const receipts = [{ focusSessionId: '10', deleted: false }, { focusSessionId: '11', deleted: true }];
  const { registered } = routes({ listEntries: async () => [], listFocusImports: async () => receipts });
  const res = response();
  await registered[0].handlers[1]({}, res);
  assert.deepEqual(res.body, { entries: [], importedFocusSessions: receipts });
});

test('laptop validation, missing-entry and conflict errors retain distinct statuses', async () => {
  for (const status of [400, 404, 409]) {
    const entry = { id: 'example', revision: 3 };
    const { registered } = routes({ listEntries: async () => { throw new LaptopError(status, 'example', 'Useful message', { entry }); } });
    const res = response();
    await registered[0].handlers[1]({}, res);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { error: 'example', message: 'Useful message', entry });
  }
});

test('unexpected laptop failures return safe errors without database detail', async t => {
  t.mock.method(console, 'error', () => {});
  const { registered } = routes({ listEntries: async () => { throw new Error('private database connection detail'); } });
  const res = response();
  await registered[0].handlers[1]({}, res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'laptop_request_failed');
  assert.doesNotMatch(JSON.stringify(res.body), /private database/);
});
