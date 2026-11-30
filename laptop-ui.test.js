const test = require('node:test');
const assert = require('node:assert/strict');
const { createDemoStore, DEMO_KEY } = require('./laptop');
const Logic = require('./laptop-logic');

const NOW = new Date('2026-11-30T12:00:00.000Z');
const DATE = '2026-11-30';
const PREVIOUS_DATE = '2026-11-29';

function setup() {
  let sequence = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  let currentTime = NOW;
  const now = () => new Date(currentTime);
  const focusSessions = [];
  const store = createDemoStore(storage, now, () => focusSessions, uuid);
  const list = async () => (await store.request('/api/laptop-time')).entries;
  const payload = (overrides = {}) => ({ id: uuid(), date: DATE, minutes: 30, note: '', timeZone: 'Asia/Kolkata', ...overrides });
  const add = body => store.request('/api/laptop-time', { method: 'POST', body });
  const edit = (entry, overrides = {}) => store.request(`/api/laptop-time/${entry.id}`, {
    method: 'PATCH',
    body: { revision: entry.revision, date: entry.date, minutes: entry.minutes, note: entry.note, timeZone: entry.timeZone, ...overrides },
  });
  const remove = entry => store.request(`/api/laptop-time/${entry.id}`, { method: 'DELETE', body: { revision: entry.revision } });
  const importFocus = (focusSessionId, overrides = {}) => store.request('/api/laptop-time/from-focus', { method: 'POST', body: { focusSessionId, timeZone: 'Asia/Kolkata', ...overrides } });
  return { storage, store, list, payload, add, edit, remove, now, focusSessions, importFocus, setTime: value => { currentTime = value; } };
}

test('laptop demo starts empty and saves minute blocks under its own storage key', async () => {
  const { storage, list, add, payload, now } = setup();
  storage.setItem('one-ball-at-a-time-demo-v1', 'task-data');
  storage.setItem('one-ball-progress-demo-v1', 'progress-data');
  assert.deepEqual(await list(), []);
  assert.equal(storage.getItem(DEMO_KEY), null, 'a read does not seed invented laptop history');
  const body = payload({ minutes: 60, note: '  Interview preparation  ' });
  const { entry } = await add(body);
  assert.deepEqual(entry, { ...body, note: 'Interview preparation', revision: 0, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
  assert.equal(storage.getItem('one-ball-at-a-time-demo-v1'), 'task-data');
  assert.equal(storage.getItem('one-ball-progress-demo-v1'), 'progress-data');
  const reloaded = createDemoStore(storage, now);
  assert.deepEqual((await reloaded.request('/api/laptop-time')).entries, [entry]);
});

test('adding minutes accumulates same-day totals while keeping dated entries separate', async () => {
  const { list, add, payload } = setup();
  await add(payload({ minutes: 15 }));
  await add(payload({ minutes: 30 }));
  await add(payload({ minutes: 60, date: PREVIOUS_DATE }));
  const entries = await list();
  assert.equal(entries.length, 3);
  const summary = Logic.summarize(entries, { today: DATE, period: 'all' });
  assert.equal(summary.todayMinutes, 45);
  assert.equal(summary.totalMinutes, 105);
  assert.equal(summary.totalDays, 2);
});

test('retrying an identical create cannot add its minutes twice', async () => {
  const { list, add, payload } = setup();
  const body = payload({ minutes: 45 });
  const first = await add(body);
  assert.deepEqual(await add(body), first);
  assert.deepEqual(await list(), [first.entry]);
});

test('a create retry returns the latest edited entry rather than reverting its wording or duration', async () => {
  const { list, add, payload, edit, setTime } = setup();
  const body = payload();
  const first = (await add(body)).entry;
  setTime('2026-11-30T12:10:00.000Z');
  const updated = (await edit(first, { minutes: 50, note: 'Corrected the duration', date: PREVIOUS_DATE })).entry;
  assert.equal(updated.revision, 1);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(updated.updatedAt, '2026-11-30T12:10:00.000Z');
  assert.deepEqual((await add(body)).entry, updated);
  assert.deepEqual(await list(), [updated]);
});

test('reusing a create id with different data fails without changing history', async () => {
  const { list, add, payload } = setup();
  const body = payload();
  const first = (await add(body)).entry;
  for (const changes of [{ minutes: 45 }, { date: PREVIOUS_DATE }, { note: 'Different' }, { timeZone: 'UTC' }]) {
    await assert.rejects(add({ ...body, ...changes }), error => error.status === 409);
  }
  assert.deepEqual(await list(), [first]);
});

test('delete removes only the selected entry; retries cannot resurrect deleted time', async () => {
  const { list, add, payload, remove } = setup();
  const body = payload({ minutes: 45 });
  const first = (await add(body)).entry;
  const second = (await add(payload({ minutes: 60 }))).entry;
  assert.deepEqual(await remove(first), { ok: true });
  assert.deepEqual(await list(), [second]);
  await assert.rejects(remove(first), error => error.status === 404);
  await assert.rejects(add(body), error => error.status === 409);
  assert.deepEqual(await list(), [second]);
});

test('stale edits and deletes return the authoritative entry and do not overwrite it', async () => {
  const { list, add, payload, edit, remove } = setup();
  const first = (await add(payload())).entry;
  const updated = (await edit(first, { minutes: 75, note: 'Latest note' })).entry;
  const conflict = error => error.status === 409 && error.payload.entry.revision === 1 && error.payload.entry.minutes === 75;
  await assert.rejects(edit(first, { minutes: 10 }), conflict);
  await assert.rejects(remove(first), conflict);
  assert.deepEqual(await list(), [updated]);
});

test('daily totals can reach 24 hours but cannot exceed it or count an edit twice', async () => {
  const { list, add, payload, edit } = setup();
  const first = (await add(payload({ minutes: 1400 }))).entry;
  const second = (await add(payload({ minutes: 40 }))).entry;
  await assert.rejects(add(payload({ minutes: 1 })), /24 hours/);
  await assert.rejects(edit(second, { minutes: 41 }), /24 hours/);
  const unchanged = (await edit(first, { note: 'Same minutes, clarified note' })).entry;
  assert.equal(unchanged.minutes, 1400);
  assert.equal(unchanged.revision, 1);
  assert.equal(Logic.summarize(await list(), { today: DATE, period: 'all' }).todayMinutes, 1440);
});

test('moving dates checks the destination total and removes the old contribution', async () => {
  const { list, add, payload, edit } = setup();
  const first = (await add(payload({ minutes: 100, date: PREVIOUS_DATE }))).entry;
  await add(payload({ minutes: 1400 }));
  await assert.rejects(edit(first, { date: DATE }), /24 hours/);
  assert.equal((await list()).find(entry => entry.id === first.id).date, PREVIOUS_DATE);
  const moved = (await edit(first, { date: DATE, minutes: 40 })).entry;
  assert.equal(moved.date, DATE);
  const summary = Logic.summarize(await list(), { today: DATE, period: 'all' });
  assert.equal(summary.todayMinutes, 1440);
  assert.equal(summary.days.some(day => day.date === PREVIOUS_DATE && day.minutes > 0), false);
});

test('rejected input never modifies stored demo history', async () => {
  const { storage, add, payload, edit } = setup();
  const saved = (await add(payload())).entry;
  const before = storage.getItem(DEMO_KEY);
  for (const changes of [{ minutes: 0 }, { minutes: -10 }, { minutes: 0.5 }, { date: '2026-12-01' }, { note: 'x'.repeat(501) }]) {
    await assert.rejects(add(payload(changes)), error => error.status === 400);
    await assert.rejects(edit(saved, changes), error => error.status === 400);
    assert.equal(storage.getItem(DEMO_KEY), before);
  }
});

test('create failures preserve old storage and retry saves exactly once', async () => {
  const { storage, list, add, payload } = setup();
  const body = payload();
  const write = storage.setItem;
  storage.setItem = () => { throw new Error('Storage quota exceeded'); };
  await assert.rejects(add(body), /Storage quota exceeded/);
  assert.deepEqual(await list(), []);
  assert.equal(storage.getItem(DEMO_KEY), null);
  storage.setItem = write;
  await add(body);
  await add(body);
  assert.equal((await list()).length, 1);
});

test('an uncertain create response after persistence is safe to retry', async () => {
  const { storage, list, add, payload } = setup();
  const body = payload({ minutes: 45 });
  const write = storage.setItem;
  storage.setItem = (key, value) => { write(key, value); throw new Error('Response interrupted after saving'); };
  await assert.rejects(add(body), /interrupted/);
  storage.setItem = write;
  assert.equal((await add(body)).entry.minutes, 45);
  assert.equal((await list()).length, 1);
});

test('failed edits and deletes leave the persisted entry intact', async () => {
  const { storage, list, add, payload, edit, remove } = setup();
  const saved = (await add(payload())).entry;
  const before = storage.getItem(DEMO_KEY);
  const write = storage.setItem;
  storage.setItem = () => { throw new Error('Write denied'); };
  await assert.rejects(edit(saved, { minutes: 90 }), /Write denied/);
  await assert.rejects(remove(saved), /Write denied/);
  assert.equal(storage.getItem(DEMO_KEY), before);
  assert.deepEqual(await list(), [saved]);
  storage.setItem = write;
  assert.equal((await edit(saved, { minutes: 90 })).entry.minutes, 90);
});

test('unavailable or corrupt top-level storage fails visibly without erasing it', async () => {
  const { storage, store, list, add, payload } = setup();
  const read = storage.getItem;
  storage.getItem = () => { throw new Error('Storage access denied'); };
  await assert.rejects(list(), /Storage access denied/);
  storage.getItem = read;
  for (const raw of ['not JSON', 'null', '{}', '{"entries":{},"originals":{}}', '{"entries":[]}']) {
    storage.setItem(DEMO_KEY, raw);
    await assert.rejects(list());
    await assert.rejects(add(payload()));
    assert.equal(storage.getItem(DEMO_KEY), raw);
  }
  storage.setItem('unrelated', 'keep');
  store.reset();
  assert.equal(storage.getItem(DEMO_KEY), null);
  assert.equal(storage.getItem('unrelated'), 'keep');
});

test('malformed records and originals are rejected before reaching daily totals or UI sorting', async () => {
  const { storage, list, add, payload } = setup();
  const body = payload();
  const saved = (await add(body)).entry;
  const valid = JSON.parse(storage.getItem(DEMO_KEY));
  for (const state of [
    { entries: [null], originals: {} },
    { entries: [{}], originals: {} },
    { entries: [{ ...saved, minutes: '30' }], originals: valid.originals },
    { entries: [{ ...saved, createdAt: null }], originals: valid.originals },
    { entries: [{ ...saved, revision: -1 }], originals: valid.originals },
    { entries: [saved, saved], originals: valid.originals },
    { entries: [], originals: [] },
    { entries: [], originals: true },
    { entries: [saved], originals: {} },
  ]) {
    const raw = JSON.stringify(state);
    storage.setItem(DEMO_KEY, raw);
    await assert.rejects(list(), `Must reject ${raw}`);
    await assert.rejects(add(payload()), `Must not append to ${raw}`);
    assert.equal(storage.getItem(DEMO_KEY), raw);
  }
});

test('public entry copies cannot mutate later reads or stored creation receipts', async () => {
  const { list, add, payload } = setup();
  const body = payload();
  const { entry } = await add(body);
  entry.minutes = 1000;
  entry.note = 'not persisted';
  const records = await list();
  records[0].minutes = 1400;
  assert.equal((await list())[0].minutes, 30);
  assert.equal((await add(body)).entry.minutes, 30);
});

test('saved Focus time imports only on request, floors seconds, and preserves the Focus day and zone', async () => {
  const view = setup();
  view.focusSessions.push({ id: 'demo-focus-1', status: 'finished', elapsedSeconds: 1259, date: PREVIOUS_DATE, timeZone: 'UTC', label: '  CP practice  ' });
  assert.deepEqual(await view.list(), []);
  const { entry } = await view.importFocus('demo-focus-1');
  assert.equal(entry.minutes, 20);
  assert.equal(entry.date, PREVIOUS_DATE);
  assert.equal(entry.timeZone, 'UTC');
  assert.equal(entry.note, 'CP practice');
  assert.equal(entry.sourceFocusSessionId, 'demo-focus-1');
  const result = await view.store.request('/api/laptop-time');
  assert.deepEqual(result.importedFocusSessions, [{ focusSessionId: 'demo-focus-1', deleted: false }]);
});

test('Focus import is idempotent after both laptop and source-session edits', async () => {
  const view = setup();
  view.focusSessions.push({ id: 'demo-focus-1', status: 'finished', elapsedSeconds: 1800, date: DATE, timeZone: 'UTC', label: 'Original session' });
  const first = (await view.importFocus('demo-focus-1')).entry;
  const edited = (await view.edit(first, { minutes: 45, note: 'Corrected laptop block' })).entry;
  view.focusSessions[0].elapsedSeconds = 7200;
  view.focusSessions[0].label = 'Renamed session';
  assert.deepEqual((await view.importFocus('demo-focus-1')).entry, edited);
  view.focusSessions.length = 0;
  assert.deepEqual((await view.importFocus('demo-focus-1')).entry, edited);
  assert.equal((await view.list()).length, 1);
});

test('deleted imported Focus time cannot be recreated, even after reload', async () => {
  const view = setup();
  view.focusSessions.push({ id: 'demo-focus-1', status: 'finished', elapsedSeconds: 1800, date: DATE, timeZone: 'UTC' });
  const first = (await view.importFocus('demo-focus-1')).entry;
  await view.remove(first);
  const reloaded = createDemoStore(view.storage, view.now, () => view.focusSessions);
  await assert.rejects(reloaded.request('/api/laptop-time/from-focus', { method: 'POST', body: { focusSessionId: 'demo-focus-1', timeZone: 'UTC' } }), error => error.status === 409);
  const result = await reloaded.request('/api/laptop-time');
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.importedFocusSessions, [{ focusSessionId: 'demo-focus-1', deleted: true }]);
});

test('Focus imports reject fabricated durations, missing sessions, running sessions, and sub-minute sessions', async () => {
  const view = setup();
  view.focusSessions.push({ id: 'demo-running', status: 'running', elapsedSeconds: 1800, date: DATE, timeZone: 'UTC' },
    { id: 'demo-short', status: 'finished', elapsedSeconds: 59, date: DATE, timeZone: 'UTC' });
  await assert.rejects(view.importFocus('missing'), error => error.status === 404);
  await assert.rejects(view.importFocus('demo-running'), error => error.status === 400);
  await assert.rejects(view.importFocus('demo-short'), error => error.status === 400);
  await assert.rejects(view.importFocus('demo-short', { minutes: 120 }), error => error.status === 400);
  await assert.rejects(view.importFocus('demo-short', { timeZone: 'invalid/zone' }), error => error.status === 400);
  assert.deepEqual(await view.list(), []);
});

test('Focus imports enforce the daily cap and remain retry-safe after uncertain storage writes', async () => {
  const view = setup();
  view.focusSessions.push({ id: 'demo-focus-1', status: 'finished', elapsedSeconds: 1800, date: DATE, timeZone: 'UTC' });
  const base = (await view.add(view.payload({ minutes: 1420 }))).entry;
  await assert.rejects(view.importFocus('demo-focus-1'), /24 hours/);
  await view.edit(base, { minutes: 1400 });
  const write = view.storage.setItem;
  view.storage.setItem = (key, value) => { write(key, value); throw new Error('response lost'); };
  await assert.rejects(view.importFocus('demo-focus-1'), /response lost/);
  view.storage.setItem = write;
  const imported = (await view.importFocus('demo-focus-1')).entry;
  assert.equal(imported.minutes, 30);
  assert.equal((await view.list()).length, 2);
});
