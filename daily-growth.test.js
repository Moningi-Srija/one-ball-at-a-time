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
    this.style = {}; this.clientWidth = 300; this.clientHeight = 70; this.offsetHeight = 73; this.scrollHeight = 70;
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

function setup({ demo = false, request, storage = memoryStorage(), session = memoryStorage(), ResizeObserver, fonts, timeZone = 'UTC' } = {}) {
  let instant = '2026-12-09T12:00:00.000Z', unauthorized = 0;
  const root = new Element('section'), body = new Element('body'); body.append(root);
  const windowEvents = new Map();
  const document = {
    body, fonts, defaultView: { localStorage: storage, sessionStorage: session, ResizeObserver,
      addEventListener: (name, callback) => windowEvents.set(name, callback),
      removeEventListener: (name, callback) => { if (windowEvents.get(name) === callback) windowEvents.delete(name); } },
    getElementById: id => id === 'dailyGrowth' ? root : null,
    createElement: tag => new Element(tag),
  };
  const toasts = [], intentions = [];
  const ui = mount({ document, demo, request: request || (async () => ({ entries: [] })),
    toast: message => toasts.push(message), onUnauthorized: () => { unauthorized++; },
    onChange: value => intentions.push(value),
    now: () => new Date(instant), timeZone: () => timeZone });
  const visible = node => !node.hidden && (!node.parent || visible(node.parent));
  const button = label => {
    const dialog = body.querySelector('dialog');
    const scope = dialog?.open ? dialog : body;
    return scope.querySelectorAll('button').find(node => node.textContent === label && visible(node));
  };
  const input = name => root.querySelectorAll('textarea').find(node => node.name === name);
  const type = async (name, value) => {
    if (root.querySelector('form').hidden) await button('Edit').click();
    if (name === 'nextStep' && root.querySelector('.daily-growth-field-tomorrow').hidden) {
      await root.querySelector('.daily-growth-tomorrow-toggle').click();
    }
    const node = input(name); node.value = value; await node.dispatch('input');
  };
  const submit = () => root.querySelector('form').dispatch('submit');
  const text = node => [node.textContent, ...node.children.map(text)].join(' ');
  return { root, body, ui, storage, session, button, input, type, submit, text, toasts, intentions, windowEvents, visible,
    advance: next => { instant = next; }, unauthorized: () => unauthorized };
}

const entry = (date = '2026-12-09', extra = {}) => ({
  date, improved: 'I finally tried a small example.', nextStep: '', timeZone: 'UTC', revision: 0,
  createdAt: `${date}T12:00:00.000Z`, updatedAt: `${date}T12:00:00.000Z`, ...extra,
});
const payload = extra => ({ improved: 'I tried.', nextStep: '', timeZone: 'UTC', revision: null, ...extra });

test('Yesterday creates a skipped entry, keeps today’s draft, and updates today’s confirmed intention', async () => {
  const view = setup({ demo: true });
  await view.ui.open();
  await view.type('improved', 'Today’s unfinished thought');
  await view.button('Yesterday').click();
  assert.equal(view.input('improved').value, '');
  assert.equal(view.button('Yesterday').getAttribute('aria-pressed'), 'true');
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Yesterday · Dec 8, 2026/);
  assert.equal(view.root.querySelector('.daily-growth-prompt').textContent, 'What got a little better yesterday?');
  assert.equal(view.button('Save yesterday’s 1%').disabled, true);
  await view.type('improved', 'I understood one small idea yesterday.');
  await view.type('nextStep', 'Try using it today.');
  assert.equal(view.root.querySelector('.daily-growth-field-tomorrow').querySelector('label').textContent, 'Today, one small step… (optional)');
  await view.submit();
  const saved = JSON.parse(view.storage.getItem(DEMO_KEY)).entries;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].date, '2026-12-08');
  assert.equal(saved[0].improved, 'I understood one small idea yesterday.');
  assert.equal(view.root.querySelector('.daily-growth-reader-kicker').textContent, 'YESTERDAY’S 1%');
  assert.deepEqual(view.intentions.at(-1), { dateKey: '2026-12-09', text: 'Try using it today.' });
  await view.button('Back to today').click();
  assert.equal(view.input('improved').value, 'Today’s unfinished thought');
  assert.equal(view.button('Yesterday').getAttribute('aria-pressed'), 'false');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'Try using it today.');
  await view.button('Past days').click();
  assert.match(view.text(view.body.querySelector('dialog')), /Dec 8, 2026.*I understood one small idea yesterday/);
});

test('Yesterday edits the same saved entry without creating a duplicate or affecting today', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  await view.type('improved', 'Today is separate.'); await view.submit();
  await view.button('Yesterday').click();
  await view.type('improved', 'Forgot to log this.'); await view.submit();
  await view.button('Back to today').click();
  await view.button('Yesterday').click();
  assert.equal(view.input('improved').value, 'Forgot to log this.');
  assert.ok(view.button('Save changes'));
  await view.type('improved', 'A clearer yesterday reflection.'); await view.submit();
  const records = JSON.parse(view.storage.getItem(DEMO_KEY)).entries;
  assert.equal(records.length, 2);
  assert.equal(records.find(item => item.date === '2026-12-08').revision, 1);
  assert.equal(records.find(item => item.date === '2026-12-09').improved, 'Today is separate.');
  const reload = setup({ demo: true, storage: view.storage }); await reload.ui.open();
  await reload.button('Yesterday').click();
  assert.equal(reload.input('improved').value, 'A clearer yesterday reflection.');
});

test('switching between today and yesterday keeps both unsaved drafts through a reload', async () => {
  const view = setup(); await view.ui.open();
  await view.type('improved', 'Today draft');
  await view.button('Yesterday').click(); await view.type('improved', 'Yesterday draft');
  const reload = setup({ session: view.session }); await reload.ui.open();
  assert.equal(reload.input('improved').value, 'Yesterday draft');
  await reload.button('Back to today').click();
  assert.equal(reload.input('improved').value, 'Today draft');
  await reload.button('Yesterday').click();
  assert.equal(reload.input('improved').value, 'Yesterday draft');
});

test('Yesterday uses local calendar arithmetic across years, leap days and daylight-saving changes', async () => {
  for (const [instant, timeZone, previousDay] of [
    ['2026-12-31T20:00:00Z', 'Asia/Kolkata', '2026-12-31'],
    ['2028-03-01T12:00:00Z', 'UTC', '2028-02-29'],
    ['2026-03-09T04:30:00Z', 'America/New_York', '2026-03-08'],
  ]) {
    const view = setup({ demo: true, timeZone }); view.advance(instant); await view.ui.open();
    await view.button('Yesterday').click(); await view.type('improved', 'A small improvement.'); await view.submit();
    assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].date, previousDay);
  }
});

test('a yesterday save uses the existing dated API and keeps its draft when the request fails', async () => {
  const calls = [];
  let rejectSave;
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries: [] };
    calls.push({ url, options });
    return new Promise((_resolve, reject) => { rejectSave = reject; });
  } });
  await view.ui.open(); await view.button('Yesterday').click();
  await view.type('improved', 'Keep this yesterday draft.');
  const saving = view.submit();
  assert.equal(view.button('Yesterday').disabled, true);
  assert.equal(view.button('Back to today').disabled, true);
  assert.equal(calls[0].url, '/api/daily-growth/2026-12-08');
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(calls[0].options.body.revision, null);
  rejectSave(new Error('Offline')); await saving;
  assert.equal(view.input('improved').value, 'Keep this yesterday draft.');
  assert.match(view.text(view.root), /Save not confirmed/);
  assert.equal(view.toasts.length, 0);
});

test('widget callback exposes only yesterday’s confirmed plan for today, including when browsing history', async () => {
  let entries = [entry('2026-12-08', { nextStep: 'Try one example.' }), entry('2026-12-09', { nextStep: 'For tomorrow only.' })];
  const view = setup({ request: async (url, options) => {
    if (!options) return { entries };
    const saved = entry(url.split('/').at(-1), { ...options.body, revision: 1 });
    entries = entries.filter(item => item.date !== saved.date).concat(saved);
    return { entry: saved };
  } });
  assert.deepEqual(view.intentions, []);
  await view.ui.open();
  assert.deepEqual(view.intentions, [{ dateKey: '2026-12-09', text: 'Try one example.' }]);
  await view.button('Past days').click();
  await view.button('Edit').click();
  await view.type('nextStep', 'One smaller example.');
  assert.equal(view.intentions.length, 1);
  await view.submit();
  assert.deepEqual(view.intentions.at(-1), { dateKey: '2026-12-09', text: 'One smaller example.' });
  assert.doesNotMatch(JSON.stringify(view.intentions), /improved|revision|For tomorrow only/);
});

test('widget callback never publishes unsaved plans or failed saves and rolls over only confirmed entries', async () => {
  const view = setup({ request: async (url, options) => {
    if (options) throw new Error('Offline');
    return { entries: [entry('2026-12-08', { nextStep: 'Today plan' }), entry('2026-12-09', { nextStep: 'Saved tomorrow plan' })] };
  } });
  await view.ui.open();
  await view.type('nextStep', 'UNSAVED'); await view.submit();
  assert.deepEqual(view.intentions, [{ dateKey: '2026-12-09', text: 'Today plan' }]);
  view.advance('2026-12-10T00:00:00.000Z'); view.ui.tick();
  assert.deepEqual(view.intentions.at(-1), { dateKey: '2026-12-10', text: 'Saved tomorrow plan' });
  view.advance('2026-12-11T00:00:00.000Z'); view.ui.tick();
  assert.deepEqual(view.intentions.at(-1), { dateKey: '2026-12-11', text: '' });
  assert.doesNotMatch(JSON.stringify(view.intentions), /UNSAVED/);
});

test('widget callback ignores failed loads and late responses after logout', async () => {
  const failed = setup({ request: async () => { throw new Error('Offline'); } });
  await failed.ui.open(); assert.deepEqual(failed.intentions, []);
  let finish;
  const view = setup({ request: () => new Promise(resolve => { finish = resolve; }) });
  const pending = view.ui.open(); view.ui.close();
  finish({ entries: [entry('2026-12-08', { nextStep: 'PRIVATE late response' })] });
  await pending; assert.deepEqual(view.intentions, []);
});

test('foreground reflection refresh updates the saved intention without replacing a dirty editor', async () => {
  let plan = 'Old plan';
  const view = setup({ request: async () => ({ entries: [entry('2026-12-08', { nextStep: plan })] }) });
  await view.ui.open(); await view.type('improved', 'My unfinished reflection');
  plan = 'Changed on another device'; await view.ui.refresh();
  assert.equal(view.input('improved').value, 'My unfinished reflection');
  assert.deepEqual(view.intentions.at(-1), { dateKey: '2026-12-09', text: plan });
});

test('journal editor keeps accessible labels while badge stickers stay decorative', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  assert.equal(view.root.getAttribute('aria-labelledby'), 'dailyGrowthTitle');
  assert.equal(view.root.querySelector('h2').textContent, 'My 1%');
  for (const selector of ['.daily-growth-emblem', '.daily-growth-stamp']) {
    const decoration = view.root.querySelector(selector);
    assert.equal(decoration.getAttribute('aria-hidden'), 'true');
    assert.equal(decoration.querySelector('button'), null);
  }
  assert.equal(view.root.querySelector('.daily-growth-emblem-value').textContent, '1%');
  assert.equal(view.root.querySelector('.daily-growth-field-kicker'), null);
  assert.equal(view.root.querySelector('.daily-growth-prompt').textContent, 'What got a little better today?');
  assert.deepEqual(view.root.querySelector('.daily-growth-day-tools').querySelectorAll('button'), [view.button('Yesterday'), view.button('Past days')]);
  for (const [name, modifier, required] of [
    ['improved', 'today', true], ['nextStep', 'tomorrow', false],
  ]) {
    const panel = view.root.querySelector(`.daily-growth-field-${modifier}`);
    assert.equal(panel.querySelector('label').htmlFor, view.input(name).id);
    assert.equal(view.input(name).required, required);
    assert.equal(view.input(name).getAttribute('aria-describedby'), `dailyGrowth-${name}-count`);
  }
  assert.equal(view.root.querySelector('.daily-growth-reader').hidden, true);
});

test('a confirmed save becomes a full-text reading view, and explicit Edit opens the same saved entry', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  const text = 'I broke a difficult task into one smaller action, tried it, and understood what to do next instead of waiting for a perfect plan.';
  await view.type('improved', text);
  await view.submit();
  assert.equal(view.root.querySelector('.daily-growth-reflection').textContent, text);
  assert.equal(view.root.querySelector('form').hidden, true);
  assert.equal(view.root.querySelector('.daily-growth-reader').hidden, false);
  assert.equal(view.visible(view.root.querySelector('.daily-growth-counter')), false);
  assert.equal(view.button('Edit').getAttribute('aria-label'), 'Edit this reflection');
  assert.equal(view.button('Edit').focused, true);
  await view.button('Edit').click();
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.input('improved').value, text);
  assert.equal(view.input('improved').focused, true);
  await view.type('nextStep', 'Try the next example.');
  await view.submit();
  assert.equal(view.root.querySelector('.daily-growth-next-value').textContent, 'Try the next example.');
  assert.equal(view.root.querySelector('.daily-growth-next').hidden, false);
  assert.equal(view.root.querySelector('form').hidden, true);
  view.ui.close();
  assert.equal(view.root.querySelector('.daily-growth-reflection').textContent, '');
  assert.equal(view.root.querySelector('.daily-growth-next-value').textContent, '');
});

test('history Edit opens the past-day editor and its confirmed save has an accurately dated reading view', async () => {
  const view = setup({ request: async (url, options) => options
    ? { entry: entry(url.split('/').pop(), { ...options.body, revision: 1 }) }
    : { entries: [entry('2026-12-08')] } });
  await view.ui.open(); await view.button('Past days').click(); await view.button('Edit').click();
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.root.querySelector('.daily-growth-prompt').textContent, 'What got a little better yesterday?');
  assert.equal(view.button('Save changes').disabled, false);
  await view.submit();
  assert.equal(view.root.querySelector('.daily-growth-reader-kicker').textContent, 'YESTERDAY’S 1%');
  assert.equal(view.root.querySelector('form').hidden, true);
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Yesterday · Dec 8/);
  await view.button('Back to today').click();
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.input('improved').value, '');
});

test('loading while editing and failed saves keep the editor visible instead of showing an old saved reflection', async () => {
  let resolveRequest, defer = false;
  const view = setup({ request: async (url, options) => {
    if (!defer) return { entries: [entry()] };
    return new Promise((resolve, reject) => { resolveRequest = options ? reject : resolve; });
  } });
  await view.ui.open(); await view.button('Edit').click();
  defer = true; const loading = view.ui.open();
  assert.equal(view.root.querySelector('form').hidden, false);
  resolveRequest({ entries: [entry()] }); await loading;
  assert.equal(view.root.querySelector('form').hidden, false);
  await view.type('improved', 'Keep this new draft visible.');
  const saving = view.submit();
  assert.equal(view.root.querySelector('form').hidden, false);
  resolveRequest(new Error('Network unavailable')); await saving;
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.root.querySelector('.daily-growth-reader').hidden, true);
  assert.equal(view.input('improved').value, 'Keep this new draft visible.');
  assert.match(view.text(view.root), /Save not confirmed/);
});

test('optional next-step disclosure is accessible, preserves collapsed text, and reopens on Edit', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  const toggle = view.root.querySelector('.daily-growth-tomorrow-toggle');
  const panel = view.root.querySelector('.daily-growth-field-tomorrow');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-controls'), panel.id); assert.equal(panel.hidden, true);
  await toggle.click(); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(view.input('nextStep').focused, true);
  await view.type('improved', 'I started.'); await view.type('nextStep', 'Try again tomorrow.');
  await toggle.click(); assert.equal(panel.hidden, true);
  assert.equal(view.input('nextStep').value, 'Try again tomorrow.');
  await view.submit(); await view.button('Edit').click();
  assert.equal(panel.hidden, false); assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(view.input('nextStep').value, 'Try again tomorrow.');
});

test('saved browser reload opens the reader but an unsaved edited draft reloads into the editor', async () => {
  const storage = memoryStorage(), session = memoryStorage();
  const first = setup({ demo: true, storage, session }); await first.ui.open();
  await first.type('improved', '<strong>Literal reflection</strong>'); await first.submit();
  const savedReload = setup({ demo: true, storage, session }); await savedReload.ui.open();
  assert.equal(savedReload.root.querySelector('form').hidden, true);
  assert.equal(savedReload.root.querySelector('.daily-growth-reflection').textContent, '<strong>Literal reflection</strong>');
  assert.equal(savedReload.root.querySelector('.daily-growth-reflection').children.length, 0);
  await savedReload.button('Edit').click(); await savedReload.type('improved', 'New unsaved reflection');
  const draftReload = setup({ demo: true, storage, session }); await draftReload.ui.open();
  assert.equal(draftReload.root.querySelector('form').hidden, false);
  assert.equal(draftReload.input('improved').value, 'New unsaved reflection');
  assert.equal(draftReload.root.querySelector('.daily-growth-reader').hidden, true);
});

test('a late-loading font refits wrapped text without needing a width change', async () => {
  let finishFonts;
  const ready = new Promise(resolve => { finishFonts = resolve; });
  const view = setup({ demo: true, fonts: { ready } });
  await view.ui.open();
  const field = view.input('improved');
  field.clientWidth = 300;
  field.clientHeight = 72;
  field.offsetHeight = 75;
  field.scrollHeight = 120;
  finishFonts();
  await ready;
  assert.equal(field.style.height, '123px');
});

test('one compact card saves and edits one reflection per day with an optional next step', async () => {
  const view = setup({ demo: true });
  assert.equal(view.root.hidden, true);
  await view.ui.open();
  assert.equal(view.root.hidden, false);
  assert.equal(view.button('Save today’s 1%').disabled, true);
  await view.type('improved', 'I solved one small part.');
  await view.type('nextStep', 'Try the next part.');
  await view.submit();
  assert.ok(view.button('Edit'));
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

test('reflection fields wrap visually and grow without becoming paragraph fields', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  assert.equal(view.root.querySelectorAll('input').length, 0);
  assert.equal(view.root.querySelectorAll('textarea').length, 2);
  const field = view.input('improved');
  assert.equal(field.wrap, 'soft'); assert.equal(field.rows, 1);
  assert.match(field.className, /daily-growth-input/);
  field.scrollHeight = 126;
  await view.type('improved', 'I broke a difficult task into one smaller action, tried it, and understood what to do next instead of waiting for a perfect plan.');
  assert.equal(field.style.height, '129px');
  await view.submit();
  const saved = JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0];
  assert.equal(saved.improved, field.value);
  assert.doesNotMatch(saved.improved, /[\r\n]/);
  field.scrollHeight = 70; await view.type('improved', 'One small step.');
  assert.equal(field.style.height, '73px');
});

test('Enter inserts a space and input fallback removes paragraph breaks before persisting', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  const field = view.input('improved'); await view.type('improved', 'Firstsecond');
  field.setSelectionRange(5, 5);
  const enter = await field.dispatch('beforeinput', { inputType: 'insertLineBreak' });
  assert.equal(enter.defaultPrevented, true); assert.equal(field.value, 'First second');
  assert.equal(field.selectionStart, 6);
  field.setSelectionRange(0, 5);
  const paragraph = await field.dispatch('beforeinput', { inputType: 'insertParagraph' });
  assert.equal(paragraph.defaultPrevented, true); assert.doesNotMatch(field.value, /[\r\n]/);
  await view.type('improved', 'First\n\nsecond\r\nthird\u2029last');
  assert.equal(field.value, 'First second third last');
  await view.submit();
  assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].improved, 'First second third last');
});

test('hidden saved fields refit on Board reopen and viewport resize without changing their text', async () => {
  const text = 'A long saved reflection stays readable after opening this tab on a narrow phone screen.';
  const view = setup({ request: async () => ({ entries: [entry('2026-12-09', { improved: text })] }) });
  const field = view.input('improved'); field.clientWidth = 0; field.scrollHeight = 0;
  await view.ui.open();
  assert.equal(field.value, text); assert.equal(field.style.height, undefined);
  await view.button('Edit').click();
  field.clientWidth = 300; field.scrollHeight = 98;
  await view.ui.open(); assert.equal(field.style.height, '101px');
  field.clientWidth = 180; field.scrollHeight = 154;
  view.windowEvents.get('resize')();
  assert.equal(field.style.height, '157px'); assert.equal(field.value, text);
  view.ui.close(); assert.equal(view.windowEvents.has('resize'), false);
});

test('ResizeObserver refits width changes but ignores its own height changes and disconnects on close', async () => {
  const observers = [];
  class ResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  }
  const view = setup({ demo: true, ResizeObserver }); await view.ui.open();
  assert.equal(observers.length, 1); assert.equal(observers[0].targets.length, 2);
  const field = view.input('improved'), observer = observers[0];
  field.scrollHeight = 130;
  observer.callback([{ target: field, contentRect: { width: 250, height: 70 } }]);
  assert.equal(field.style.height, '133px');
  field.style.height = 'unchanged';
  observer.callback([{ target: field, contentRect: { width: 250, height: 130 } }]);
  assert.equal(field.style.height, 'unchanged');
  field.scrollHeight = 190;
  observer.callback([{ target: field, contentRect: { width: 150, height: 130 } }]);
  assert.equal(field.style.height, '193px');
  await view.ui.open(); assert.equal(observers.length, 1);
  view.ui.close(); assert.equal(observer.disconnected, true);
  await view.ui.open(); assert.equal(observers.length, 2);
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
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Yesterday · Dec 9/);
  assert.equal(view.input('improved').value, 'Yesterday was a small start.');
  await view.submit();
  assert.equal(JSON.parse(view.storage.getItem(DEMO_KEY)).entries[0].date, '2026-12-09');
  await view.button('Back to today').click();
  assert.equal(view.input('improved').value, '');
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Today · Dec 10/);
});

test('yesterday’s next step becomes today’s intention and history edits use the same card safely', async () => {
  const records = [entry('2026-12-08', { improved: '<img src=x onerror=alert(1)>', nextStep: 'Try one test.' }),
    entry('2026-12-07', { nextStep: 'Practise the small example.' })];
  const view = setup({ request: async (url, options) => options ? { entry: entry(url.split('/').pop(), options.body) } : { entries: records } });
  await view.ui.open();
  assert.equal(view.root.querySelector('.daily-growth-intention-label').textContent, 'Today’s intention');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'Try one test.');
  assert.equal(view.root.querySelector('.daily-growth-intention-source').textContent, 'You set this yesterday.');
  await view.type('improved', 'Today draft');
  await view.button('Past days').click();
  assert.equal(view.body.querySelector('dialog').open, true);
  assert.match(view.text(view.body.querySelector('dialog')), /<img src=x onerror=alert\(1\)>/);
  assert.equal(view.body.querySelectorAll('img').length, 0);
  await view.button('Edit').click();
  assert.equal(view.body.querySelector('dialog'), null);
  assert.equal(view.input('improved').value, records[0].improved);
  assert.equal(view.root.querySelector('.daily-growth-intention-label').textContent, 'The intention for this day');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'Practise the small example.');
  assert.match(view.root.querySelector('.daily-growth-intention-source').textContent, /Dec 7, 2026/);
  await view.button('Back to today').click();
  assert.equal(view.input('improved').value, 'Today draft');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'Try one test.');
});

test('today’s intention stays visible in reading and editing views and is safely cleared on close', async () => {
  const intention = '<img src=x onerror=alert(1)> Work through one example.';
  const view = setup({ request: async () => ({ entries: [entry(), entry('2026-12-08', { nextStep: intention })] }) });
  await view.ui.open();
  const panel = view.root.querySelector('.daily-growth-yesterday');
  const value = view.root.querySelector('.daily-growth-intention-value');
  assert.equal(view.root.querySelector('form').hidden, true);
  assert.equal(view.root.querySelector('.daily-growth-reader-kicker').textContent, 'TODAY’S 1%');
  assert.equal(view.visible(panel), true);
  assert.equal(value.textContent, intention);
  assert.equal(value.children.length, 0);
  assert.equal(view.root.querySelectorAll('img').length, 0);
  await view.button('Edit').click();
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.visible(panel), true);
  assert.equal(value.textContent, intention);
  view.ui.close();
  for (const cls of ['label', 'value', 'source']) {
    assert.equal(view.root.querySelector(`.daily-growth-intention-${cls}`).textContent, '');
  }
  assert.doesNotMatch(view.text(view.root), /Work through one example/);
});

test('a saved tomorrow step becomes today’s intention at midnight, stays after saving, and never leaks into another day', async () => {
  const view = setup({ demo: true }); await view.ui.open();
  await view.type('improved', 'I tried one example.');
  await view.type('nextStep', 'Solve a new example independently.');
  await view.submit();
  assert.equal(view.root.querySelector('.daily-growth-next-label').textContent, 'Tomorrow’s next step');
  view.advance('2026-12-10T00:01:00Z'); view.ui.tick();
  const panel = view.root.querySelector('.daily-growth-yesterday');
  assert.equal(view.visible(panel), true);
  assert.equal(view.root.querySelector('.daily-growth-intention-label').textContent, 'Today’s intention');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'Solve a new example independently.');
  assert.equal(view.input('improved').value, '');
  await view.type('improved', 'I solved the new example.'); await view.submit();
  assert.equal(view.root.querySelector('form').hidden, true);
  assert.equal(view.visible(panel), true);
  view.advance('2026-12-11T00:01:00Z'); view.ui.tick();
  assert.equal(view.visible(panel), false);
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, '');
});

test('an absent or empty immediately previous day never borrows an older next step', async () => {
  for (const previous of [[], [entry('2026-12-08')]]) {
    const view = setup({ request: async () => ({ entries: [entry('2026-12-07', { nextStep: 'An old plan' }), ...previous] }) });
    await view.ui.open();
    assert.equal(view.root.querySelector('.daily-growth-yesterday').hidden, true);
    assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, '');
  }
});

test('midnight keeps an unsaved plan with its original day and only saved next steps become today’s intention', async () => {
  const records = [entry('2026-12-09', { nextStep: 'The confirmed plan for tomorrow.' }),
    entry('2026-12-08', { nextStep: 'The intention for December 9.' })];
  const view = setup({ request: async () => ({ entries: records }) }); await view.ui.open();
  await view.type('nextStep', 'An unsaved different plan.');
  view.advance('2026-12-10T00:01:00Z'); view.ui.tick();
  assert.match(view.root.querySelector('.daily-growth-date').textContent, /Yesterday · Dec 9/);
  assert.equal(view.input('nextStep').value, 'An unsaved different plan.');
  assert.equal(view.root.querySelector('.daily-growth-intention-label').textContent, 'The intention for this day');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'The intention for December 9.');
  await view.button('Back to today').click();
  assert.equal(view.root.querySelector('.daily-growth-intention-label').textContent, 'Today’s intention');
  assert.equal(view.root.querySelector('.daily-growth-intention-value').textContent, 'The confirmed plan for tomorrow.');
  assert.equal(view.input('nextStep').value, '');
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
  assert.equal(view.root.querySelector('form').hidden, false);
  assert.equal(view.root.querySelector('.daily-growth-reader').hidden, true);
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
