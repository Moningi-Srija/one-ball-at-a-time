const test = require('node:test');
const assert = require('node:assert/strict');
const Logic = require('./cp-sync-logic');
const { create, migrationPacket, MIGRATION_KEY } = require('./cp-progress-sync');
const { memoryStorage, server } = require('./test-helpers/cp-progress');
const noLegacy = () => ({ reads: [], understood: [], saved: [] });
const mark = (kind = 'read', id = 'idea-1', date = '2026-12-22') => ({ kind, id, date: kind === 'read' ? date : '' });
let browserNumber = 0;
function browser(backend, options = {}) {
  const storage = options.storage || memoryStorage(), views = [];
  const client = create({ request: backend.request, storage, uuid: () => `test-browser-id-${++browserNumber}`,
    readLegacy: noLegacy, onChange: value => views.push(value), ...options });
  return { client, storage, views };
}

test('protocol rejects malformed marks, revisions, imports, duplicate snapshots and internal fields', () => {
  const good = { ...mark(), enabled: true, revision: null };
  for (const change of [{ id: '../private' }, { date: '2026-02-30' }, { enabled: 1 }, { revision: -1 }, { kind: 'other' }, { extra: 'secret' }, { id: 'a'.repeat(201) }])
    assert.throws(() => Logic.mutation({ ...good, ...change }));
  assert.throws(() => Logic.mutation({ ...good, kind: 'saved' }));
  assert.throws(() => Logic.migration({ importId: 'short:0', marks: [] }));
  assert.throws(() => Logic.migration({ importId: 'test-browser-id-1:0', marks: [mark(), mark()] }));
  assert.throws(() => Logic.snapshot({ revision: 1, marks: [{ ...good, revision: 2 }] }));
  assert.throws(() => Logic.snapshot({ revision: 1, marks: [{ ...good, revision: 1 }, { ...good, revision: 1 }] }));
  assert.throws(() => Logic.snapshot({ revision: 1, marks: [{ ...good, revision: 1, privateData: 'no' }] }));
});

test('two browsers merge legacy points, bookmarks and understanding by stable ID without duplicates', async () => {
  const backend = server();
  const first = browser(backend, { readLegacy: () => ({ reads: [{ id: 'idea-1', date: '2026-12-21' }], understood: ['idea-1'], saved: ['idea-1'] }) });
  const phone = browser(backend, { readLegacy: () => ({ reads: [{ id: 'idea-1', date: '2026-12-21' }, { id: 'idea-2', date: '2026-12-22' }], understood: ['idea-2'], saved: ['idea-2'] }) });
  await Promise.all([first.client.start(), phone.client.start()]);
  await first.client.refresh(); await phone.client.refresh();
  assert.deepEqual(first.client.view().state, phone.client.view().state);
  const result = Logic.project(first.client.view().state);
  assert.equal(result.reads.length, 2);
  assert.deepEqual(result.saved.sort(), ['idea-1', 'idea-2']);
  assert.deepEqual(result.understood.sort(), ['idea-1', 'idea-2']);
  assert.equal(JSON.parse(first.storage.getItem(MIGRATION_KEY)).done, true);
  assert.equal(JSON.parse(first.storage.getItem(MIGRATION_KEY)).marks.length, 3, 'migration backup remains available');
});

test('reads on laptop and phone count only once and changes do not overwrite unrelated ideas', async () => {
  const backend = server(), laptop = browser(backend).client, phone = browser(backend).client;
  await laptop.start(); await phone.start();
  const results = await Promise.all([laptop.set(mark(), true), phone.set(mark(), true)]);
  assert.equal(results.filter(result => result.changed).length, 1);
  await Promise.all([laptop.set(mark('saved', 'idea-1'), true), phone.set(mark('understood', 'idea-2'), true)]);
  await laptop.refresh(); await phone.refresh();
  assert.deepEqual(laptop.view().state, phone.view().state);
  assert.equal(Logic.project(laptop.view().state).reads.length, 1);
  assert.deepEqual(Logic.project(laptop.view().state).saved, ['idea-1']);
  assert.deepEqual(Logic.project(laptop.view().state).understood, ['idea-2']);
});

test('tombstones prevent an old phone import from resurrecting an undone mark', async () => {
  const backend = server(), laptop = browser(backend).client;
  await laptop.start(); await laptop.set(mark(), true); await laptop.set(mark(), false);
  const phone = browser(backend, { readLegacy: () => ({ ...noLegacy(), reads: [{ id: 'idea-1', date: '2026-12-22' }] }) });
  await phone.client.start();
  assert.equal(Logic.project(phone.client.view().state).reads.length, 0);
  assert.equal(phone.client.view().state.marks[0].enabled, false);
});

test('stale conflicting toggles refresh authoritative data instead of overwriting it', async () => {
  const backend = server(), laptop = browser(backend).client, phone = browser(backend).client;
  await laptop.start(); await phone.start();
  await laptop.set(mark('saved'), true); await laptop.set(mark('saved'), false);
  const stale = await phone.set(mark('saved'), true);
  assert.equal(stale.ok, false);
  assert.match(phone.view().error, /Changed elsewhere/);
  assert.deepEqual(Logic.project(phone.view().state).saved, []);
  assert.equal((await phone.set(mark('saved'), true)).ok, true);
});

test('lost migration response retries the same batch and never re-adds later removed progress', async () => {
  const backend = server(), storage = memoryStorage();
  let lose = true;
  const request = async (...args) => {
    const response = await backend.request(...args);
    if (lose && args[0].endsWith('/import')) { lose = false; throw new Error('Lost response'); }
    return response;
  };
  const initial = browser(backend, { storage, request, readLegacy: () => ({ ...noLegacy(), saved: ['idea-1'] }) });
  assert.equal(await initial.client.start(), false);
  const saved = backend.state().marks[0];
  await backend.request('/api/cp-progress/mark', { method: 'PUT', body: { ...saved, enabled: false } });
  await initial.client.refresh();
  assert.deepEqual(Logic.project(initial.client.view().state).saved, []);
  assert.equal(backend.calls.filter(call => call.url.endsWith('/import'))[0].body.importId,
    backend.calls.filter(call => call.url.endsWith('/import'))[1].body.importId);
  const reload = browser(backend, { storage, readLegacy: () => { throw new Error('Must not reimport'); } });
  await reload.client.start();
  assert.deepEqual(Logic.project(reload.client.view().state).saved, []);
});

test('legacy imports are bounded batches and keep retired IDs without note text', async () => {
  const backend = server();
  const legacy = { ...noLegacy(), saved: Array.from({ length: 1001 }, (_, index) => `idea-${index}`) };
  const view = browser(backend, { readLegacy: () => legacy }); await view.client.start();
  assert.deepEqual(backend.calls.filter(call => call.url.endsWith('/import')).map(call => call.body.marks.length), [500, 500, 1]);
  assert.equal(Logic.project(view.client.view().state).saved.length, 1001);
  assert.deepEqual(Object.keys(JSON.parse(view.storage.getItem(MIGRATION_KEY)).marks[0]).sort(), ['date', 'id', 'kind']);
});

test('corrupt or quota-limited backups stop migration without removing local progress', async () => {
  for (const kind of ['bad JSON', 'blocked read', 'quota', 'bad legacy']) {
    const backend = server(), storage = memoryStorage();
    storage.values.set('legacy', 'keep me');
    let readLegacy = noLegacy;
    if (kind === 'bad JSON') storage.setItem(MIGRATION_KEY, '{bad');
    if (kind === 'blocked read') storage.getItem = () => { throw new Error('denied'); };
    if (kind === 'quota') storage.setItem = () => { throw new Error('quota'); };
    if (kind === 'bad legacy') readLegacy = () => { throw new Error('corrupt'); };
    const { client } = browser(backend, { storage, readLegacy });
    assert.equal(await client.start(), false);
    assert.equal(client.view().ready, false);
    assert.match(client.view().error, /browser storage/);
    assert.equal(backend.calls.length, 0);
    assert.equal(storage.values.get('legacy'), 'keep me');
  }
});

test('failed acknowledgement storage keeps a retryable backup and duplicate-proof server import', async () => {
  const backend = server(), storage = memoryStorage(), write = storage.setItem;
  storage.setItem = (key, value) => { if (JSON.parse(value).done) throw new Error('quota'); write(key, value); };
  const { client } = browser(backend, { storage, readLegacy: () => ({ ...noLegacy(), saved: ['idea-1'] }) });
  assert.equal(await client.start(), false);
  assert.equal(JSON.parse(storage.getItem(MIGRATION_KEY)).done, false);
  storage.setItem = write;
  await client.refresh();
  assert.equal(backend.state().marks.length, 1);
  assert.equal(JSON.parse(storage.getItem(MIGRATION_KEY)).done, true);
});

test('offline changes never claim success; a lost successful save can be retried idempotently', async () => {
  const backend = server(); let failure = '';
  const request = async (...args) => {
    if (failure === 'before') throw new Error('Offline');
    const response = await backend.request(...args);
    if (failure === 'after') throw new Error('Lost response');
    return response;
  };
  const { client } = browser(backend, { request }); await client.start();
  failure = 'before'; assert.equal((await client.set(mark(), true)).ok, false);
  assert.equal(client.view().state.marks.length, 0);
  failure = 'after'; assert.equal((await client.set(mark(), true)).ok, false);
  assert.equal(client.view().state.marks.length, 0);
  failure = ''; const retried = await client.set(mark(), true);
  assert.equal(retried.ok, true); assert.equal(retried.changed, false);
  assert.equal(Logic.project(client.view().state).reads.length, 1);
});

test('refresh and writes are serialized; late responses after logout cannot restore private progress', async () => {
  const backend = server(); let release, pause = false;
  const request = async (...args) => {
    const result = await backend.request(...args);
    if (pause) await new Promise(resolve => { release = resolve; });
    return result;
  };
  const { client } = browser(backend, { request }); await client.start();
  pause = true;
  const changing = client.set(mark(), true); await new Promise(resolve => setImmediate(resolve));
  const count = backend.calls.length;
  const refreshing = client.refresh();
  assert.equal((await client.set(mark('saved'), true)).ok, false);
  assert.equal(backend.calls.length, count);
  client.close(); release(); await changing; await refreshing;
  assert.equal(client.view().state, null); assert.equal(client.view().active, false);
});

test('401 clears private state and notifies auth without deleting migration backup', async () => {
  const backend = server(); let expired = false, logins = 0;
  const { client, storage } = browser(backend, { request: (...args) => {
    if (expired) throw Object.assign(new Error('unauthorized'), { status: 401 });
    return backend.request(...args);
  }, onUnauthorized: () => logins++ });
  await client.start(); expired = true; await client.refresh();
  assert.equal(client.view().state, null); assert.equal(logins, 1);
  assert.ok(storage.getItem(MIGRATION_KEY));
});

test('malformed server snapshots or unconfirmed writes are never counted', async () => {
  const backend = server(); let bad = false;
  const { client } = browser(backend, { request: (...args) => bad
    ? { state: { revision: 0, marks: [] }, changed: true } : backend.request(...args) });
  await client.start(); bad = true;
  assert.equal((await client.set(mark(), true)).ok, false);
  assert.equal(client.view().state.marks.length, 0);
});
