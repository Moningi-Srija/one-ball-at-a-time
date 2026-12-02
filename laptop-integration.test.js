const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Logic = require('./laptop-logic');

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.disabled = false;
    this.open = false;
    this.classList = { toggle: (name, enabled) => {
      const names = new Set(this.className.split(' ').filter(Boolean));
      if (enabled) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    } };
  }
  append(...nodes) { nodes.forEach(node => { node.parent = this; this.children.push(node); }); }
  replaceChildren(...nodes) { this.children.forEach(node => { node.parent = null; }); this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); this.parent = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback) { (this.listeners[name] ||= []).push(callback); }
  async dispatch(name, extra = {}) {
    const event = { preventDefault() { this.defaultPrevented = true; }, ...extra };
    for (const callback of this.listeners[name] || []) await callback(event);
    return event;
  }
  async click() { if (!this.disabled) await this.dispatch('click'); }
  focus() { this.focused = true; }
  showModal() { this.open = true; }
  close() { this.open = false; this.closeQueued = true; }
  matches(selector) {
    if (selector.startsWith('.')) return this.className.split(' ').includes(selector.slice(1));
    if (selector.startsWith('[type=')) return this.type === selector.match(/"([^\"]+)"/)[1];
    return this.tagName.toLowerCase() === selector;
  }
  querySelectorAll(selector) {
    const selectors = selector.split(',');
    const descendants = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
    return selector === '*' ? descendants : descendants.filter(child => selectors.some(item => child.matches(item)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function setup({ request, demo = false, Chart, storage, getFocusSessions = () => [] } = {}) {
  let instant = '2026-11-30T12:00:00.000Z';
  let sequence = 0;
  const timers = [], clearedTimers = [], toasts = [], navigation = [], windowEvents = {}, documentEvents = {};
  const root = new Element('section');
  const pattern = new Element('section');
  const mini = new Element('strong');
  const body = new Element('body');
  body.append(root, pattern, mini);
  const values = new Map();
  const win = {
    Chart,
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}` },
    setInterval(callback) { timers.push(callback); return timers.length; },
    clearInterval(id) { clearedTimers.push(id); },
    addEventListener(name, callback) { windowEvents[name] = callback; },
    localStorage: storage || {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    confirm: () => true,
  };
  const document = {
    defaultView: win, body, hidden: false,
    getElementById: id => id === 'laptopGoal' ? root : id === 'laptopPattern' ? pattern : mini,
    createElement: tag => new Element(tag),
    addEventListener: (name, callback) => { documentEvents[name] = callback; },
  };
  const context = vm.createContext({
    LaptopLogic: Logic,
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [instant])); } },
    Intl,
  });
  vm.runInContext(fs.readFileSync(require.resolve('./laptop'), 'utf8'), context);
  let unauthorized = 0;
  const ui = context.LaptopUI.mount({ document, demo, request: request || (async () => ({ entries: [] })),
    toast: text => toasts.push(text), getFocusSessions, onNavigate: name => navigation.push(name), onUnauthorized: () => { unauthorized++; ui.close(); } });
  const button = label => body.querySelectorAll('button').find(node => node.textContent === label);
  const text = node => [node.textContent, ...node.children.map(text)].join(' ');
  return { ui, root, pattern, mini, body, button, text, toasts, navigation, timers, clearedTimers, windowEvents, documentEvents,
    advance: value => { instant = value; }, unauthorized: () => unauthorized };
}

function entry(id = '00000000-0000-4000-8000-000000000001', overrides = {}) {
  return { id, date: '2026-11-30', minutes: 60, note: '', timeZone: 'UTC', revision: 0,
    createdAt: '2026-11-30T12:00:00.000Z', updatedAt: '2026-11-30T12:00:00.000Z', ...overrides };
}

async function expandHistory(view) {
  await view.ui.showPattern();
}

test('quick additions update the accessible daily bar and header only after a confirmed save', async () => {
  const calls = [];
  const view = setup({ request: async (url, options) => {
    calls.push({ url, options });
    if (!options) return { entries: [] };
    return { entry: entry(options.body.id, options.body) };
  } });
  assert.equal(view.button('+30 min').disabled, true);
  await view.ui.open();
  await view.button('+30 min').click();
  assert.equal(view.mini.textContent, '30m / 12h');
  assert.equal(view.root.querySelector('.laptop-track').getAttribute('aria-valuenow'), '30');
  assert.match(view.root.querySelector('.laptop-track').getAttribute('aria-valuetext'), /30m logged today/);
  assert.equal(calls[1].url, '/api/laptop-time');
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.body.minutes, 30);
  assert.equal(view.toasts.length, 1);
});

test('an uncertain POST can be retried with the exact same UUID and payload without adding twice', async () => {
  const payloads = [];
  let first = true;
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    payloads.push(options.body);
    if (first) { first = false; throw new Error('response lost'); }
    return { entry: entry(options.body.id, options.body) };
  } });
  await view.ui.open();
  await view.button('+60 min').click();
  assert.equal(view.mini.textContent, '0m / 12h');
  assert.equal(view.button('+15 min').disabled, true);
  assert.match(view.root.querySelector('.laptop-error').textContent, /Save not confirmed/);
  await view.button('Retry save').click();
  assert.equal(payloads[0], payloads[1]);
  assert.equal(view.mini.textContent, '1h / 12h');
  assert.equal(view.button('+15 min').disabled, false);
  assert.equal(view.toasts.length, 1);
});

test('midnight resets today without deleting yesterday or its all-time record', async () => {
  const view = setup({ request: async () => ({ entries: [entry()] }) });
  await view.ui.open();
  assert.equal(view.mini.textContent, '1h / 12h');
  view.advance('2026-12-01T12:00:00.000Z');
  view.timers[0]();
  assert.equal(view.mini.textContent, '0m / 12h');
  await expandHistory(view);
  await view.button('All time').click();
  assert.match(view.text(view.pattern), /2026-11-30/);
  assert.match(view.text(view.pattern), /2026-12-01/);
  assert.match(view.text(view.pattern.querySelector('.laptop-stats')), /1h/);
});

test('demo actions never call private APIs and keep their own saved minutes', async () => {
  let privateCalls = 0;
  const view = setup({ demo: true, request: async () => { privateCalls++; throw new Error('private call'); } });
  await view.ui.open();
  await view.button('+15 min').click();
  assert.equal(view.mini.textContent, '15m / 12h');
  assert.equal(privateCalls, 0);
  await view.ui.open();
  assert.equal(view.mini.textContent, '15m / 12h');
});

test('unauthorized and stale requests cannot populate the page after it is closed', async () => {
  let resolve;
  const view = setup({ request: () => new Promise(done => { resolve = done; }) });
  const loading = view.ui.open();
  view.ui.close();
  resolve({ entries: [entry()] });
  await loading;
  assert.equal(view.mini.textContent, '— / 12h');
  const expired = setup({ request: async () => { throw Object.assign(new Error('expired'), { status: 401 }); } });
  await expired.ui.open();
  assert.equal(expired.unauthorized(), 1);
  assert.equal(expired.mini.textContent, '— / 12h');
});

test('queued old dialog close events never remove a newly opened editor', async () => {
  const view = setup();
  await view.ui.open();
  await view.button('＋ Log time').click();
  const original = view.body.querySelector('dialog');
  await original.querySelectorAll('button').find(node => node.textContent === 'Cancel').click();
  await view.button('＋ Log time').click();
  const latest = view.body.querySelector('dialog');
  assert.notEqual(original, latest);
  await original.dispatch('close');
  assert.equal(view.body.querySelector('dialog'), latest);
  assert.equal(latest.open, true);
});

test('literal user notes stay text, including markup-looking strings', async () => {
  const note = '<img src=x onerror=alert(1)>';
  const view = setup({ request: async () => ({ entries: [entry(undefined, { note })] }) });
  await view.ui.open();
  await expandHistory(view);
  assert.ok(view.text(view.pattern).includes(note));
  assert.equal(view.pattern.querySelectorAll('img').length, 0);
});

test('unavailable chart rendering falls back to daily totals and does not strand saves', async () => {
  const view = setup({ Chart: class { constructor() { throw new Error('chart unavailable'); } }, request: async (url, options) => {
    if (!options) return { entries: [] };
    return { entry: entry(options.body.id, options.body) };
  } });
  await view.ui.open();
  await expandHistory(view);
  assert.equal(view.pattern.querySelector('.laptop-daily-table').open, true);
  await view.button('+15 min').click();
  assert.equal(view.mini.textContent, '15m / 12h');
  assert.equal(view.button('+15 min').disabled, false);
});

test('chart cleanup errors do not block the next confirmed addition', async () => {
  const view = setup({ Chart: class { destroy() { throw new Error('cleanup unavailable'); } }, request: async (url, options) => {
    if (!options) return { entries: [] };
    return { entry: entry(options.body.id, options.body) };
  } });
  await view.ui.open();
  await expandHistory(view);
  await view.button('+15 min').click();
  assert.equal(view.mini.textContent, '15m / 12h');
  assert.equal(view.button('+15 min').disabled, false);
});

test('chart tick labels use readable hours and minutes rather than fractional hours', async () => {
  let configuration;
  const view = setup({ Chart: class {
    constructor(canvas, options) { configuration = options; }
    destroy() {}
  } });
  await view.ui.open();
  await expandHistory(view);
  const ticks = configuration.options.scales.y.ticks;
  assert.equal(ticks.stepSize, 120);
  assert.equal(ticks.callback(0), '0m');
  assert.equal(ticks.callback(100), '1h 40m');
  assert.equal(ticks.callback(120), '2h');
  assert.equal(ticks.callback(720), '12h');
});

test('back-forward cache restores reload data and keep the midnight refresh timer alive', async () => {
  let loads = 0;
  const view = setup({ request: async () => {
    loads++;
    return { entries: [entry(undefined, { date: loads === 1 ? '2026-11-30' : '2026-12-01' })] };
  } });
  await view.ui.open();
  assert.equal(view.mini.textContent, '1h / 12h');
  view.windowEvents.pagehide({ persisted: true });
  assert.deepEqual(view.clearedTimers, []);
  view.advance('2026-12-01T12:00:00.000Z');
  view.timers[0]();
  assert.equal(view.mini.textContent, '0m / 12h');
  view.windowEvents.pageshow({ persisted: true });
  await new Promise(setImmediate);
  assert.equal(loads, 2);
  assert.equal(view.mini.textContent, '1h / 12h');
  view.windowEvents.pageshow({ persisted: false });
  await new Promise(setImmediate);
  assert.equal(loads, 2);
  view.windowEvents.pagehide({ persisted: false });
  assert.deepEqual(view.clearedTimers, [1]);
});

test('back-forward cache refresh does not discard an uncertain save or reload after logout', async () => {
  let loads = 0;
  const view = setup({ request: async (url, options) => {
    if (!options) { loads++; return { entries: [] }; }
    throw new Error('response lost');
  } });
  await view.ui.open();
  await view.button('+30 min').click();
  view.windowEvents.pageshow({ persisted: true });
  await new Promise(setImmediate);
  assert.equal(loads, 1);
  assert.match(view.root.querySelector('.laptop-error').textContent, /Save not confirmed/);
  assert.ok(view.button('Retry save'));
  view.ui.close();
  view.windowEvents.pageshow({ persisted: true });
  await new Promise(setImmediate);
  assert.equal(loads, 1);
});

test('daily limit failures retain the useful server explanation after refreshing', async () => {
  let loads = 0;
  const view = setup({ request: async (url, options) => {
    if (!options) { loads++; return { entries: [entry(undefined, { minutes: 1440 })] }; }
    throw Object.assign(new Error('A day can contain at most 24 hours.'), { status: 409 });
  } });
  await view.ui.open();
  await view.button('+15 min').click();
  assert.equal(loads, 2);
  assert.match(view.root.querySelector('.laptop-error').textContent, /at most 24 hours/);
  assert.equal(view.mini.textContent, '24h / 12h');
  assert.equal(view.root.querySelector('.laptop-track').getAttribute('aria-valuenow'), '720');
  assert.equal(view.button('+15 min').disabled, false);
});

test('custom form retries freeze the original input until its save is confirmed', async () => {
  let first = true;
  const payloads = [];
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    payloads.push(options.body);
    if (first) { first = false; throw new Error('lost response'); }
    return { entry: entry(options.body.id, options.body) };
  } });
  await view.ui.open();
  await view.button('＋ Log time').click();
  const dialog = view.body.querySelector('dialog');
  const form = dialog.querySelector('form');
  const minutes = form.querySelectorAll('input').find(node => node.type === 'number');
  const date = form.querySelectorAll('input').find(node => node.type === 'date');
  minutes.value = '45';
  await form.dispatch('submit');
  await new Promise(setImmediate);
  assert.equal(minutes.disabled, true);
  assert.equal(view.button('Today').disabled, true);
  assert.equal(view.button('Yesterday').disabled, true);
  const originalDate = date.value;
  await view.button('Yesterday').dispatch('click');
  assert.equal(date.value, originalDate, 'date shortcuts cannot mutate an uncertain save even if invoked directly');
  assert.equal(form.querySelector('[type="submit"]').textContent, 'Retry save');
  await form.dispatch('submit');
  await new Promise(setImmediate);
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0], payloads[1]);
  assert.equal(view.mini.textContent, '45m / 12h');
  assert.equal(view.body.querySelector('dialog'), null);
});

test('Yesterday shortcut saves a past-day entry without adding those minutes to today', async () => {
  const calls = [];
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    calls.push({ url, ...options });
    return { entry: entry(options.body.id, options.body) };
  } });
  await view.ui.open();
  await view.button('＋ Log time').click();
  const form = view.body.querySelector('form');
  const date = form.querySelectorAll('input').find(node => node.type === 'date');
  await view.button('Yesterday').click();
  assert.equal(date.value, '2026-11-29');
  await view.button('Today').click();
  assert.equal(date.value, '2026-11-30');
  await view.button('Yesterday').click();
  form.querySelectorAll('input').find(node => node.type === 'number').value = '90';
  await form.dispatch('submit');
  await new Promise(setImmediate);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.date, '2026-11-29');
  assert.equal(calls[0].body.minutes, 90);
  assert.equal(view.mini.textContent, '0m / 12h');
  await view.ui.showPattern();
  assert.match(view.text(view.pattern), /2026-11-29/);
  assert.match(view.text(view.pattern), /1h 30m/);
});

test('quick day selection uses the local calendar across DST, month, and year boundaries', async () => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const view = setup();
    await view.ui.open();
    await view.button('＋ Log time').click();
    const date = view.body.querySelector('form').querySelectorAll('input').find(node => node.type === 'date');
    for (const [instant, expectedToday, expectedYesterday] of [
      ['2026-03-09T04:30:00.000Z', '2026-03-09', '2026-03-08'],
      ['2026-11-02T04:30:00.000Z', '2026-11-01', '2026-10-31'],
      ['2026-01-01T05:30:00.000Z', '2026-01-01', '2025-12-31'],
      ['2024-03-01T05:30:00.000Z', '2024-03-01', '2024-02-29'],
    ]) {
      view.advance(instant);
      await view.button('Yesterday').click();
      assert.equal(date.value, expectedYesterday);
      assert.equal(date.max, expectedToday);
      await view.button('Today').click();
      assert.equal(date.value, expectedToday);
    }
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test('editing a laptop entry can use Yesterday without changing its identity or revision', async () => {
  const original = entry();
  let saved;
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [original] };
    saved = { url, ...options };
    return { entry: { ...original, ...options.body, revision: 1 } };
  } });
  await view.ui.open();
  await view.ui.showPattern();
  await view.button('Edit').click();
  await view.button('Yesterday').click();
  await view.body.querySelector('form').dispatch('submit');
  await new Promise(setImmediate);
  assert.equal(saved.method, 'PATCH');
  assert.equal(saved.url, `/api/laptop-time/${original.id}`);
  assert.equal(saved.body.revision, 0);
  assert.equal(saved.body.date, '2026-11-29');
  assert.equal(view.mini.textContent, '0m / 12h');
});

test('Board keeps action controls while navigation opens a separate focused analysis view', async () => {
  const view = setup();
  await view.ui.open();
  assert.equal(view.root.querySelector('.laptop-history'), null);
  assert.match(view.text(view.root), /30-minute laptop block\. Log it when you finish/);
  await view.button('See my pattern →').click();
  assert.deepEqual(view.navigation, ['laptop']);
  await view.ui.showPattern();
  assert.equal(view.pattern.querySelector('h2').focused, true);
  assert.match(view.text(view.pattern), /Days you logged time/);
  assert.match(view.text(view.pattern), /A fresh week starts today/);
  await view.button('← Back to Board').click();
  assert.deepEqual(view.navigation, ['laptop', 'board']);
});

test('today comparison uses completed tracking days and never invents a new-user baseline', async () => {
  const view = setup({ request: async () => ({ entries: [
    entry(undefined, { date: '2026-11-27', minutes: 60 }),
    entry('00000000-0000-4000-8000-000000000002', { date: '2026-11-29', minutes: 60 }),
    entry('00000000-0000-4000-8000-000000000003', { minutes: 90 }),
  ] }) });
  await view.ui.open();
  assert.match(view.root.querySelector('.laptop-baseline').textContent, /50m more.*average of 40m/);
  const fresh = setup(); await fresh.ui.open();
  assert.match(fresh.root.querySelector('.laptop-baseline').textContent, /after 3 completed tracking days/);
});

test('Focus imports use only session identity and show counted/removed receipts without auto importing', async () => {
  const calls = [];
  const session = { id: '42', status: 'finished', elapsedSeconds: 1259 };
  let imported = false;
  const view = setup({ request: async (url, options) => {
    calls.push({ url, options });
    if (!options) return { entries: [], importedFocusSessions: [{ focusSessionId: '11', deleted: true }] };
    imported = true;
    return { entry: entry(undefined, { minutes: 20, sourceFocusSessionId: '42' }) };
  } });
  await view.ui.open();
  assert.equal(imported, false);
  assert.equal(view.ui.focusStatus('11').state, 'removed');
  assert.equal(view.ui.focusStatus('11').disabled, true);
  assert.equal(view.ui.focusStatus('42').state, 'available');
  const result = await view.ui.countFocusSession(session);
  assert.equal(result.ok, true);
  assert.equal(calls[1].url, '/api/laptop-time/from-focus');
  assert.deepEqual(Object.keys(calls[1].options.body).sort(), ['focusSessionId', 'timeZone']);
  assert.equal(view.ui.focusStatus('42').state, 'counted');
  assert.equal(view.mini.textContent, '20m / 12h');
  await view.ui.countFocusSession(session);
  assert.equal(calls.length, 2, 'counted sessions do not submit twice');
});

test('uncertain Focus import uses the shared retry flow and blocks other minute additions', async () => {
  const payloads = [];
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    payloads.push(options.body);
    if (payloads.length === 1) throw new Error('response lost');
    return { entry: entry(undefined, { minutes: 30, sourceFocusSessionId: '42' }) };
  } });
  await view.ui.open();
  const result = await view.ui.countFocusSession({ id: '42', status: 'finished', elapsedSeconds: 1800 });
  assert.equal(result.ok, false);
  assert.equal(result.pending, true);
  assert.equal(view.ui.focusStatus('42').state, 'pending');
  assert.equal(view.ui.focusStatus('43').disabled, true);
  assert.equal(view.button('+15 min').disabled, true);
  await view.button('Retry save').click();
  assert.equal(payloads[0], payloads[1]);
  assert.equal(view.ui.focusStatus('42').state, 'counted');
  assert.equal(view.mini.textContent, '30m / 12h');
});

test('demo Focus import uses saved demo sessions and never calls private APIs', async () => {
  let privateCalls = 0;
  const session = { id: 'demo-focus-1', status: 'finished', elapsedSeconds: 1859, date: '2026-11-30', timeZone: 'UTC', label: 'Demo block' };
  const view = setup({ demo: true, getFocusSessions: () => [session], request: async () => { privateCalls++; } });
  await view.ui.open();
  assert.equal(view.mini.textContent, '0m / 12h');
  await view.ui.countFocusSession(session);
  assert.equal(view.mini.textContent, '30m / 12h');
  assert.equal(view.ui.focusStatus(session.id).state, 'counted');
  assert.equal(privateCalls, 0);
});
