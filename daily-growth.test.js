const test = require('node:test');
const assert = require('node:assert/strict');
const { mount, createDemoStore, singleLine, DEMO_KEY } = require('./daily-growth');

function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.listeners = {}; this.attributes = {};
    this.value = ''; this.textContent = ''; this.className = ''; this.disabled = false; this.hidden = false;
    this.classList = {
      add: name => { this.className = `${this.className} ${name}`.trim(); },
      toggle: (name, enabled) => {
        const names = new Set(this.className.split(' ').filter(Boolean));
        if (enabled) names.add(name); else names.delete(name);
        this.className = [...names].join(' ');
      },
    };
  }
  set innerHTML(_) { throw new Error('User content must never be rendered as HTML.'); }
  append(...nodes) { nodes.forEach(node => { node.parent = this; this.children.push(node); }); }
  replaceChildren(...nodes) { this.children.forEach(node => { node.parent = null; }); this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); this.parent = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
  async dispatch(name, extra = {}) {
    const event = { preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (const callback of this.listeners[name] || []) await callback(event);
    return event;
  }
  async click() { if (!this.disabled) await this.dispatch('click'); }
  focus() { this.focused = true; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelectorAll(selector) {
    const nodes = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
    return selector === '*' ? nodes : nodes.filter(node => selector.startsWith('.')
      ? node.className.split(' ').includes(selector.slice(1)) : node.tagName.toLowerCase() === selector);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function setup({ demo = false, request, storage = memoryStorage(), session = memoryStorage() } = {}) {
  let instant = '2026-12-09T12:00:00.000Z', unauthorized = 0;
  const root = new Element('section'), body = new Element('body'); body.append(root);
  const document = {
    body, defaultView: { localStorage: storage, sessionStorage: session },
    getElementById: id => id === 'dailyGrowth' ? root : null,
    createElement: tag => new Element(tag),
  };
  const toasts = [];
  const ui = mount({ document, demo, request: request || (async () => ({ entries: [] })),
    toast: message => toasts.push(message), onUnauthorized: () => { unauthorized++; },
    now: () => new Date(instant), timeZone: () => 'UTC' });
  const button = label => body.querySelectorAll('button').find(node => node.textContent === label);
  const input = name => root.querySelectorAll('input').find(node => node.name === name);
  const type = async (name, value) => { const node = input(name); node.value = value; await node.dispatch('input'); };
  const submit = () => root.querySelector('form').dispatch('submit');
  const text = node => [node.textContent, ...node.children.map(text)].join(' ');
  return { root, body, ui, storage, session, button, input, type, submit, text, toasts,
    advance: next => { instant = next; }, unauthorized: () => unauthorized };
}

const entry = (date = '2026-12-09', extra = {}) => ({
  date, improved: 'I finally tried a small example.', nextStep: '', timeZone: 'UTC', revision: 0,
  createdAt: `${date}T12:00:00.000Z`, updatedAt: `${date}T12:00:00.000Z`, ...extra,
});
const payload = extra => ({ improved: 'I tried.', nextStep: '', timeZone: 'UTC', revision: null, ...extra });

test('one compact card saves and edits one reflection per day with an optional next step', async () => {
  const view = setup({ demo: true });
  assert.equal(view.root.hidden, true);
  await view.ui.open();
  assert.equal(view.root.hidden, false);
  assert.equal(view.button('Save today’s 1%').disabled, true);
  await view.type('improved', 'I solved one small part.');
  await view.type('nextStep', 'Try the next part.');
  await view.submit();
  assert.ok(view.button('Save changes'));
  assert.match(view.text(view.root), /Saved\. You can edit/);
  await view.type('improved', 'I understood that small part.');
  await view.submit();
  const saved = JSON.parse(view.storage.getItem(DEMO_KEY)).entries;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].improved, 'I understood that small part.');
  assert.equal(saved[0].revision, 1);
  assert.equal(view.session.values.size, 0);
});

test('Unicode counters and paste enforce a 140-codepoint single line', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  await view.type('improved', '💗'.repeat(150));
  assert.equal(Array.from(view.input('improved').value).length, 140);
  assert.equal(view.input('improved').maxLength, 280);
  assert.equal(view.root.querySelector('.daily-growth-counter').textContent, '140 / 140');
  await view.submit();
  assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].improved, '💗'.repeat(140));
  const next = view.input('nextStep'); next.selectionStart = 0; next.selectionEnd = 0;
  const event = await next.dispatch('paste', { clipboardData: { getData: () => 'First\nsecond\tthird\u2028fourth' } });
  assert.equal(event.defaultPrevented, true);
  assert.equal(next.value, 'First second third fourth');
  assert.equal(singleLine('a\r\nb'), 'a b');
});

test('Board revisits and data refresh never overwrite a dirty draft', async () => {
  const view = setup({ request: async () => ({ entries: [entry()] }) });
  await view.ui.open(); await view.type('improved', 'Still thinking this through.');
  await view.ui.open(); view.ui.tick();
  assert.equal(view.input('improved').value, 'Still thinking this through.');
  assert.match(view.text(view.root), /Not saved yet/);
});

test('unsaved private draft survives browser reload, not logout, and never enters demo', async () => {
  const session = memoryStorage();
  const first = setup({ session }); await first.ui.open();
  await first.type('improved', 'Private unsaved reflection');
  const reload = setup({ session }); await reload.ui.open();
  assert.equal(reload.input('improved').value, 'Private unsaved reflection');
  const demo = setup({ session, demo: true }); await demo.ui.open();
  assert.equal(demo.input('improved').value, '');
  reload.ui.close();
  const later = setup({ session }); await later.ui.open();
  assert.equal(later.input('improved').value, '');
  assert.equal(reload.root.hidden, true);
  assert.equal(reload.input('improved').value, '');
});

test('midnight preserves the old draft with its date until explicitly returning to today', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  await view.type('improved', 'Yesterday was a small start.');
  view.advance('2026-12-10T01:00:00Z'); view.ui.tick();
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Editing · Dec 9/);
  assert.equal(view.input('improved').value, 'Yesterday was a small start.');
  await view.submit();
  assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].date, '2026-12-09');
  await view.button('Back to today').click();
  assert.equal(view.input('improved').value, '');
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Today · Dec 10/);
});

test('yesterday’s next step is a small hint and history edits use the same card safely', async () => {
  const records = [entry('2026-12-08', { improved: '<img src=x onerror=alert(1)>', nextStep: 'Try one test.' })];
  const view = setup({ request: async (url, options) => options ? { entry: entry(url.split('/').pop(), options.body) } : { entries: records } });
  await view.ui.open();
  assert.equal(view.root.querySelector('.daily-growth-yesterday').textContent, 'Yesterday’s next step: Try one test.');
  await view.type('improved', 'Today draft');
  await view.button('Past days').click();
  assert.equal(view.body.querySelector('dialog').open, true);
  assert.match(view.text(view.body.querySelector('dialog')), /<img src=x onerror=alert\(1\)>/);
  assert.equal(view.body.querySelectorAll('img').length, 0);
  await view.button('Edit').click();
  assert.equal(view.body.querySelector('dialog'), null);
  assert.equal(view.input('improved').value, records[0].improved);
  await view.button('Back to today').click();
  assert.equal(view.input('improved').value, 'Today draft');
});

test('history is newest-first, twenty at a time, with dated edit buttons', async () => {
  const entries = Array.from({ length: 25 }, (_, index) => entry(`2026-11-${String(index + 1).padStart(2, '0')}`));
  const view = setup({ request: async () => ({ entries }) }); await view.ui.open();
  await view.button('Past days').click();
  assert.equal(view.body.querySelectorAll('.daily-growth-entry').length, 20);
  assert.equal(view.body.querySelector('time').dateTime, '2026-11-25');
  assert.equal(view.button('Edit').getAttribute('aria-label'), 'Edit Nov 25, 2026');
  await view.button('More days').click();
  assert.equal(view.body.querySelectorAll('.daily-growth-entry').length, 25);
  assert.equal(view.button('More days'), undefined);
  await view.button('Close').click(); assert.equal(view.body.querySelector('dialog'), null);
});

test('failed saves preserve text, and a retry does not duplicate a committed day', async () => {
  const store = createDemoStore(memoryStorage(), () => new Date('2026-12-09T12:00:00Z'));
  let loseResponse = true;
  const view = setup({ request: async (url, options) => {
    const result = await store.request(url, options);
    if (options && loseResponse) { loseResponse = false; throw new Error('Network disconnected.'); }
    return result;
  } });
  await view.ui.open(); await view.type('improved', 'I started.'); await view.submit();
  assert.equal(view.input('improved').value, 'I started.');
  assert.match(view.text(view.root), /Save not confirmed/);
  await view.submit();
  const result = await store.request('/api/daily-growth');
  assert.equal(result.entries.length, 1); assert.equal(result.entries[0].revision, 0);
});

test('conflicts preserve the draft until an explicit saved-version reload', async () => {
  let saved = entry();
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [saved] };
    saved = entry('2026-12-09', { improved: 'Changed in another tab', revision: 1 });
    throw Object.assign(new Error('Conflict'), { status: 409, payload: { entry: saved } });
  } });
  await view.ui.open(); await view.type('improved', 'My uncommitted draft'); await view.submit();
  assert.equal(view.input('improved').value, 'My uncommitted draft');
  assert.equal(view.button('Save changes').disabled, true);
  await view.ui.open();
  assert.equal(view.input('improved').value, 'My uncommitted draft');
  assert.equal(view.button('Save changes').disabled, true);
  await view.button('Load saved version (replaces draft)').click();
  assert.equal(view.input('improved').value, 'Changed in another tab');
  assert.equal(view.button('Save changes').disabled, false);
});

test('a full-history response preserves the actual explanation without pretending it is an edit conflict', async () => {
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    throw Object.assign(new Error('Your daily improvement history has reached its entry limit.'),
      { status: 409, payload: { error: 'daily_growth_limit' } });
  } });
  await view.ui.open(); await view.type('improved', 'Keep my line.'); await view.submit();
  assert.match(view.text(view.root), /history has reached its entry limit/);
  assert.equal(view.button('Load saved version (replaces draft)'), undefined);
  assert.equal(view.input('improved').value, 'Keep my line.');
});

test('a late initial fetch cannot restore entries after logout', async () => {
  let resolve;
  const view = setup({ request: () => new Promise(done => { resolve = done; }) });
  const loading = view.ui.open(); view.ui.close();
  resolve({ entries: [entry('2026-12-08', { nextStep: 'Private plan' })] }); await loading;
  assert.equal(view.root.hidden, true);
  assert.doesNotMatch(view.text(view.root), /Private plan/);
});

test('busy guard prevents duplicate saves and stale responses cannot restore private UI after logout', async () => {
  let finish, puts = 0;
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    puts++; return new Promise(resolve => { finish = resolve; });
  } });
  await view.ui.open(); await view.type('improved', 'A private reflection');
  const pending = view.submit(); await view.submit();
  assert.equal(puts, 1); assert.equal(view.input('improved').disabled, true);
  view.ui.close(); finish({ entry: entry() }); await pending;
  assert.equal(view.root.hidden, true); assert.equal(view.input('improved').value, '');
  assert.equal(view.toasts.length, 0);
});

test('401 clears private data, drafts and open history before notifying the app', async () => {
  let expired = false;
  const view = setup({ request: async () => {
    if (expired) throw Object.assign(new Error('Sign in'), { status: 401 });
    return { entries: [entry('2026-12-08')] };
  } });
  await view.ui.open(); await view.type('improved', 'Unsaved private line');
  await view.button('Past days').click(); expired = true; await view.ui.open();
  assert.equal(view.unauthorized(), 1); assert.equal(view.body.querySelector('dialog'), null);
  assert.equal(view.root.hidden, true); assert.equal(view.session.values.size, 0);
  assert.doesNotMatch(view.text(view.root), /Unsaved private line|small example/);
});

test('demo never calls private API and corrupt persisted data is not overwritten', async () => {
  const storage = memoryStorage(); storage.setItem(DEMO_KEY, '{invalid');
  let calls = 0;
  const view = setup({ demo: true, storage, request: async () => { calls++; } });
  await view.ui.open();
  assert.equal(calls, 0); assert.match(view.text(view.root), /could not be read/);
  await view.type('improved', 'Keep this draft.'); await view.submit();
  assert.equal(storage.getItem(DEMO_KEY), '{invalid');
  assert.equal(view.input('improved').value, 'Keep this draft.');
  await view.ui.resetDemo();
  assert.equal(storage.getItem(DEMO_KEY), null);
});

test('quota failures are visible and leave the draft intact', async () => {
  const storage = memoryStorage(); storage.setItem = () => { throw new Error('Quota'); };
  const view = setup({ demo: true, storage }); await view.ui.open();
  await view.type('improved', 'Do not lose this.'); await view.submit();
  assert.match(view.text(view.root), /browser could not save/);
  assert.equal(view.input('improved').value, 'Do not lose this.');
  assert.equal(view.toasts.length, 0);
});

test('session-draft failures are visible without preventing a normal server save', async () => {
  const session = memoryStorage(); session.setItem = () => { throw new Error('Disabled'); };
  const view = setup({ demo: true, session }); await view.ui.open();
  await view.type('improved', 'I can still save.');
  assert.match(view.text(view.root), /cannot keep an unsaved draft through a reload/);
  await view.submit();
  assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].improved, 'I can still save.');
});

test('demo validation enforces one day, matching revisions, single lines, and limits', async () => {
  const store = createDemoStore(memoryStorage(), () => new Date('2026-12-09T12:00:00Z'));
  const url = '/api/daily-growth/2026-12-09';
  const created = await store.request(url, { method: 'PUT', body: payload() });
  assert.equal(created.entry.revision, 0);
  const retry = await store.request(url, { method: 'PUT', body: payload() });
  assert.equal(retry.entry.revision, 0);
  await assert.rejects(store.request(url, { method: 'PUT', body: payload({ improved: 'Different' }) }), error => error.status === 409);
  await assert.rejects(store.request(url, { method: 'PUT', body: payload({ improved: 'One\ntwo', revision: 0 }) }), error => error.status === 400);
  await assert.rejects(store.request(url, { method: 'PUT', body: payload({ improved: 'x'.repeat(141), revision: 0 }) }), error => error.status === 400);
  const edited = await store.request(url, { method: 'PUT', body: payload({ improved: 'Changed', revision: 0 }) });
  assert.equal(edited.entry.revision, 1);
  assert.equal((await store.request('/api/daily-growth')).entries.length, 1);
});
