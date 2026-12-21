const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

// Run the app's actual integration functions, without unrelated startup or a DB.
function functionSource(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, `Missing browser function: ${name}`);
  if (match[0].endsWith('}')) return match[0];
  const end = app.indexOf('\n}', match.index);
  assert.ok(end > match.index, `Missing function end: ${name}`);
  return app.slice(match.index, end + 2);
}

function element(tag = 'div') {
  const classes = new Set();
  return {
    tag, children: [], dataset: {}, attributes: {}, value: '', textContent: '', checked: false,
    disabled: false, hidden: false,
    classList: {
      add(value) { classes.add(value); },
      remove(value) { classes.delete(value); },
      contains(value) { return classes.has(value); },
      toggle(value, force) { if (force ?? !classes.has(value)) classes.add(value); else classes.delete(value); },
    },
    get innerHTML() { return this.markup || ''; },
    set innerHTML(value) { this.markup = value; this.children = []; },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); return child; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { this[type] = handler; },
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
  };
}

function session(overrides = {}) {
  return {
    id: '41', date: '2026-11-30', label: 'Coding block', note: '', category: 'empire_building',
    mode: 'stopwatch', status: 'finished', elapsedSeconds: 1200,
    startedAt: '2026-11-30T10:00:00.000Z', endedAt: '2026-11-30T10:20:00.000Z',
    ...overrides,
  };
}

function setup({ saved = session(), save, importSession, statuses = {} } = {}) {
  const nodes = new Map();
  const calls = [];
  const document = {
    activeElement: null,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, Object.assign(element(), { id }));
      return nodes.get(id);
    },
    querySelectorAll() { return []; },
    createElement: element,
  };
  const context = vm.createContext({
    document, URL, HTMLElement: class {}, setTimeout: callback => callback(),
    DEMO_MODE: false, activeFocusSession: session({ status: 'running' }), focusSessions: [],
    focusActionPending: false, focusPipPreviewSession: null, focusReturnElement: null,
    androidWidgetEpoch: 0, focusSessionRevision: 0,
    confirmAndroidWidgetFocusSession() {},
    focusView: { category: 'all' }, FOCUS_LEVELS: {},
    CATEGORIES: [{ id: 'empire_building', icon: '👑', label: 'Future Builder' }],
    apiPost: async (url, body) => {
      calls.push({ type: 'save', url, body });
      const result = save ? await save(url, body) : { session: saved };
      calls.push({ type: 'confirmed' });
      return result;
    },
    laptopUI: {
      focusStatus: id => statuses[id] || { state: 'available', disabled: false },
      countFocusSession: async value => {
        calls.push({ type: 'import', session: value });
        return importSession ? importSession(value, context) : { ok: true };
      },
      showPattern: () => calls.push({ type: 'pattern' }),
    },
    syncFocusSession: value => ({ ...value }),
    focusElapsedSeconds: value => value.elapsedSeconds,
    focusSessionsInPeriod: () => context.focusSessions,
    renderFocusRoom() {}, renderFocusHistory() {}, renderFocusSneak() {},
    focusSound: { enabled: () => false, unlock: async () => true }, syncFocusSound() {}, renderFocusSoundControls() {},
    closeFocusPictureInPicture() {}, updateActiveFocusDisplay() {}, updateFocusMiniTimer() {},
    showToast: text => calls.push({ type: 'toast', text }),
    showLogin: text => calls.push({ type: 'login', text }),
  });
  const names = [
    'focusSecondsForSaving', 'formatFocusHuman', 'runFocusAction', 'openFocusFinishModal',
    'closeFocusFinishModal', 'finishFocusSession', 'countFocusTowardLaptop',
    'focusClockTime', 'focusCategoryMeta', 'focusSessionDateKey', 'dateKeyToLocalDate',
    'renderFocusLog', 'setLaptopViewQuery', 'navigateLaptopView',
  ];
  vm.runInContext(names.map(functionSource).join('\n'), context);
  document.getElementById('focusLaptopNotice').hidden = true;
  document.getElementById('focusFinishBackdrop').classList.add('open');
  return { context, nodes, document, calls };
}

function descendants(node) {
  return [node, ...node.children.flatMap(descendants)];
}

function finish(context) { return context.finishFocusSession({ preventDefault() {} }); }

test('Focus finish saves normally without importing when the laptop checkbox is unchecked', async () => {
  const { context, calls, nodes } = setup();
  await finish(context);
  assert.equal(calls.filter(call => call.type === 'save').length, 1);
  assert.equal(calls.filter(call => call.type === 'import').length, 0);
  assert.equal(context.focusSessions.length, 1);
  assert.equal(context.activeFocusSession, null);
  assert.equal(nodes.get('focusLaptopNotice').hidden, true);
});

test('opted-in Focus minutes are imported only after the Focus save is confirmed', async () => {
  let confirmSave;
  const saved = session();
  const { context, calls, document } = setup({
    saved,
    save: () => new Promise(resolve => { confirmSave = () => resolve({ session: saved }); }),
    importSession: (value, appContext) => {
      assert.equal(value, saved);
      assert.equal(appContext.activeFocusSession, null);
      assert.equal(appContext.focusSessions[0].id, saved.id);
      return { ok: true };
    },
  });
  document.getElementById('focusFinishLaptop').checked = true;
  document.getElementById('focusFinishNote').value = '  Finished a small step  ';
  const saving = finish(context);
  assert.equal(context.focusActionPending, true);
  assert.equal(calls.some(call => call.type === 'import'), false);
  // The user's submitted choice is captured before the asynchronous Focus save.
  document.getElementById('focusFinishLaptop').checked = false;
  confirmSave();
  await saving;
  assert.deepEqual(calls.filter(call => ['save', 'confirmed', 'import'].includes(call.type)).map(call => call.type), ['save', 'confirmed', 'import']);
  assert.equal(calls.find(call => call.type === 'save').body.note, 'Finished a small step');
  assert.match(document.getElementById('focusLaptopMessage').textContent, /Counted toward your laptop goal/);
});

test('a failed Focus save never imports laptop time or clears the active session', async () => {
  const { context, calls, document } = setup({ save: async () => { throw new Error('Connection lost'); } });
  const active = context.activeFocusSession;
  document.getElementById('focusFinishLaptop').checked = true;
  await finish(context);
  assert.equal(calls.some(call => call.type === 'import'), false);
  assert.equal(context.activeFocusSession, active);
  assert.equal(context.focusSessions.length, 0);
  assert.equal(document.getElementById('focusFinishBackdrop').classList.contains('open'), true);
  assert.match(document.getElementById('focusFinishError').textContent, /still safe and active/);
  assert.equal(document.getElementById('confirmFocusFinish').disabled, false);
});

test('an unconfirmed laptop import never rolls back the already saved Focus session', async () => {
  const { context, document } = setup({ importSession: async () => ({ ok: false, pending: true, error: 'Save not confirmed.' }) });
  document.getElementById('focusFinishLaptop').checked = true;
  await finish(context);
  assert.equal(context.focusSessions.length, 1);
  assert.equal(context.focusSessions[0].status, 'finished');
  assert.equal(context.activeFocusSession, null);
  assert.equal(document.getElementById('focusFinishBackdrop').classList.contains('open'), false);
  assert.equal(document.getElementById('focusLaptopNotice').hidden, false);
  assert.match(document.getElementById('focusLaptopMessage').textContent, /Focus session is safe.*Open the laptop tracker to retry safely/);
});

test('unexpected laptop errors leave Focus saved and show an actionable safe-check notice', async () => {
  const { context, document } = setup({ importSession: async () => { throw new Error('Storage unavailable'); } });
  document.getElementById('focusFinishLaptop').checked = true;
  await finish(context);
  assert.equal(context.focusSessions.length, 1);
  assert.equal(context.activeFocusSession, null);
  assert.match(document.getElementById('focusLaptopMessage').textContent, /Focus session is safe.*check its minutes before trying again/);
});

test('finish modal resets the opt-in every time and disables it below a completed whole minute', () => {
  const { context, document } = setup();
  const choice = document.getElementById('focusFinishLaptop');
  choice.checked = true;
  context.openFocusFinishModal();
  assert.equal(choice.checked, false);
  assert.equal(choice.disabled, false);
  context.activeFocusSession = session({ mode: 'countdown', plannedSeconds: 59, elapsedSeconds: 120 });
  choice.checked = true;
  context.openFocusFinishModal();
  assert.equal(choice.checked, false);
  assert.equal(choice.disabled, true);
  context.activeFocusSession = session({ elapsedSeconds: 60 });
  context.openFocusFinishModal();
  assert.equal(choice.disabled, false);
});

test('Focus log labels counted, removed, pending, and sub-minute sessions without another import button', () => {
  const statuses = {
    counted: { state: 'counted', disabled: true },
    removed: { state: 'removed', disabled: true },
    pending: { state: 'pending', disabled: true },
  };
  const { context, document } = setup({ statuses });
  context.renderFocusLog([
    ...Object.keys(statuses).map(id => session({ id, label: id })),
    session({ id: 'short', label: 'short', elapsedSeconds: 59 }),
    session({ id: 'capped-short', label: 'capped-short', mode: 'countdown', plannedSeconds: 30, elapsedSeconds: 120 }),
    session({ id: 'ready', label: 'ready', elapsedSeconds: 60 }),
  ]);
  const buttons = descendants(document.getElementById('focusLog')).filter(node => node.className === 'btn ghost small focus-laptop-action');
  assert.equal(buttons.length, 6);
  assert.deepEqual(buttons.map(node => [node.textContent, node.disabled]), [
    ['✓ In laptop log', true], ['Removed from laptop log', true], ['Save pending — check tracker', true],
    ['Less than 1 minute', true], ['Less than 1 minute', true], ['Count toward laptop time', false],
  ]);
  assert.match(buttons[5].attributes['aria-label'], /ready/);
});

test('Focus log import action forwards the selected saved session and refreshes only an active Focus view', async () => {
  const { context, document, calls } = setup();
  const saved = session({ id: 'ready' });
  context.focusSessions = [saved];
  context.renderFocusLog([saved]);
  const button = descendants(document.getElementById('focusLog')).find(node => node.className === 'btn ghost small focus-laptop-action');
  let rerenders = 0;
  context.renderFocusLog = entries => { rerenders++; assert.equal(entries[0], saved); };
  document.getElementById('tab-focus').classList.add('active');
  await button.click();
  assert.equal(calls.find(call => call.type === 'import').session, saved);
  assert.equal(rerenders, 1);
  document.getElementById('tab-focus').classList.remove('active');
  await context.countFocusTowardLaptop(saved);
  assert.equal(rerenders, 1);
});

test('laptop pattern navigation uses its own panel without adding another permanent top tab', () => {
  const { context, document, calls } = setup();
  const board = document.getElementById('tab-board');
  const focus = document.getElementById('tab-focus');
  const pattern = document.getElementById('tab-laptop');
  focus.classList.add('active');
  const boardButton = Object.assign(element('button'), { dataset: { tab: 'board' } });
  const focusButton = Object.assign(element('button'), { dataset: { tab: 'focus' } });
  document.querySelectorAll = selector => selector === '.tab-panel' ? [board, focus, pattern] : [boardButton, focusButton];
  let changedUrl;
  context.window = { location: { href: 'http://127.0.0.1:8796/demo?tab=focus' }, history: { replaceState: (_state, _unused, url) => { changedUrl = url; } } };
  context.navigateLaptopView('laptop');
  assert.equal(pattern.classList.contains('active'), true);
  assert.equal(focus.classList.contains('active'), false);
  assert.equal(boardButton.classList.contains('active'), true);
  assert.equal(changedUrl.searchParams.get('tab'), 'laptop');
  assert.equal(calls.some(call => call.type === 'pattern'), true);
  assert.equal(document.getElementById('laptopPattern').scrolled, true);
  assert.match(html, /id="tab-laptop"[^>]*>[\s\S]*?id="laptopPattern"/);
  assert.doesNotMatch(html, /class="tab-btn[^\"]*"[^>]*data-tab="laptop"/);
});

test('Focus opt-in is unchecked in markup and the import notice links to laptop recovery', () => {
  const input = html.match(/<input\b[^>]*id="focusFinishLaptop"[^>]*>/)?.[0];
  assert.ok(input);
  assert.match(input, /type="checkbox"/);
  assert.doesNotMatch(input, /\bchecked\b/);
  assert.match(html, /Completed whole minutes are copied once; nothing is added automatically/);
  assert.match(html, /id="openLaptopFromFocus"/);
  assert.match(app, /getElementById\('openLaptopFromFocus'\)\.addEventListener\('click', \(\) => navigateLaptopView\('laptop'\)\)/);
});
