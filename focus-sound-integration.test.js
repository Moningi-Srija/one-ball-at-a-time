const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const app = read('app.js');
const html = read('index.html');
const now = Date.parse('2026-12-02T10:00:00.250Z');

function functionSource(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^\\n]*`, 'm'));
  assert.ok(match, `Missing function ${name}`);
  const end = app.indexOf('\n}', match.index);
  return app.slice(match.index, end + 2);
}

function element() {
  const classes = new Set();
  return {
    value: '', textContent: '', checked: false, disabled: false, hidden: false,
    listeners: {}, attributes: {}, style: { setProperty() {} },
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name),
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(name, listener) { this.listeners[name] = listener; },
    focus() {},
  };
}

function session(overrides = {}) {
  return { id: '73', mode: 'countdown', plannedSeconds: 1500, elapsedSeconds: 30,
    status: 'running', _syncedAt: now - 1250, ...overrides };
}

function setup({ demo = false, enabled = true, supported = true, save } = {}) {
  const nodes = new Map();
  const events = new Map();
  const calls = [];
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
    querySelectorAll: () => [],
  };
  let soundEnabled = enabled;
  let soundOptions;
  const sound = {
    enabled: () => soundEnabled,
    status: () => ({ supported, ready: false, message: supported ? 'Test the sound to enable audio.' : 'Sound unavailable.' }),
    sync: (value, elapsed) => calls.push({ type: 'sync', session: value, elapsed }),
    stop: () => calls.push({ type: 'stop' }),
    unlock: () => { calls.push({ type: 'unlock' }); return Promise.resolve(true); },
    test: () => { calls.push({ type: 'test' }); return Promise.resolve(true); },
    setEnabled(value) { soundEnabled = value; calls.push({ type: 'enabled', value }); soundOptions.onChange(); },
  };
  const context = vm.createContext({
    document, Intl, DEMO_MODE: demo,
    window: {
      FocusSound: { create(options) { soundOptions = options; options.onChange(); return sound; } },
      addEventListener: (name, handler) => events.set(name, handler),
    },
    localStorage: { getItem: () => null, setItem() {} },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    focusActionPending: false, focusTimerActionPending: false, activeFocusSession: session(), focusSessions: [],
    focusLoadError: null, focusAutoFloat: true, focusPipPreviewSession: null,
    focusDraft: { mode: 'countdown', plannedMinutes: 25, durationSource: 'preset', label: '', category: '', note: '' },
    FOCUS_MIN_COUNTDOWN_MINUTES: 1, FOCUS_MAX_COUNTDOWN_MINUTES: 720,
    localDateKey: () => '2026-12-02',
    supportsFocusPip: () => true,
    openFocusPictureInPicture: () => { calls.push({ type: 'pip' }); return Promise.resolve(true); },
    closeFocusPictureInPicture() {},
    renderFocusRoom() {}, renderFocusHistory() {}, renderFocusSneak() {}, closeFocusEditModal() {},
    focusSessionDateKey: () => '2026-12-02', editingFocusId: null,
    updateFocusMiniTimer() {}, updateFocusPictureInPicture() {},
    updateFocusFloatingControls() {}, updateFocusDocumentTitle() {},
    activeFocusDisplay: () => ({ label: 'Time remaining', value: '24:29', caption: '', progress: 0.02, elapsed: 31, reached: false }),
    showToast: value => calls.push({ type: 'toast', value }),
    progressUI: { close() {} }, rewardGoalsUI: { close() {} }, laptopUI: { close() {} }, dailyGrowthUI: { close() {} }, habitsUI: { close() {} }, dayPlanUI: { close() {} },
    clearAndroidWidgetSnapshot() {},
    androidWidgetEpoch: 0, focusSessionRevision: 0,
    confirmAndroidWidgetFocusSession() {},
    sessionNotice: element(), loginScreen: element(), appRoot: element(), pinInput: element(),
    setTimeout: callback => callback(),
    apiPost: async (url, body) => {
      calls.push({ type: 'request', url, body });
      return save ? save(url, body) : { session: session() };
    },
  });
  const start = app.indexOf('const FOCUS_SOUND_PREF_KEY =');
  const end = app.indexOf('let focusTrendChart', start);
  assert.ok(start > 0 && end > start);
  vm.runInContext(app.slice(start, end), context);
  const functions = ['syncFocusSession', 'focusElapsedSeconds', 'focusSecondsForSaving',
    'parseFocusCountdownMinutes', 'startFocusSession', 'runFocusAction', 'updateActiveFocusDisplay',
    'showLogin', 'hideLogin', 'saveFocusEdit'];
  vm.runInContext(functions.map(functionSource).join('\n'), context);
  return { context, document, events, calls, sound, soundOptions,
    allow: () => vm.runInContext('focusSoundAllowed = true', context) };
}

test('sound controls initialize safely and isolate demo and private browser preferences', () => {
  const privateView = setup();
  const demoView = setup({ demo: true });
  assert.equal(privateView.soundOptions.preferenceKey, 'one-ball-focus-sound-v1');
  assert.equal(demoView.soundOptions.preferenceKey, 'one-ball-demo-focus-sound-v1');
  assert.equal(privateView.document.getElementById('focusSoundToggle').checked, true);
  assert.match(privateView.document.getElementById('focusSoundStatus').textContent, /Test the sound/);
  assert.match(privateView.document.getElementById('focusSoundControls').title, /Test the sound/);
  assert.equal(privateView.calls.length, 0, 'creating controls must not unlock or play audio');
});

test('unsupported browsers disable sound controls without affecting the timer', () => {
  const view = setup({ supported: false });
  assert.equal(view.document.getElementById('focusSoundToggle').disabled, true);
  assert.equal(view.document.getElementById('focusSoundTest').disabled, true);
  assert.equal(view.calls.length, 0);
});

test('sound synchronization uses fractional elapsed time and is silent when logged out or saving', () => {
  const view = setup();
  view.context.syncFocusSound();
  assert.equal(view.calls.at(-1).session, null);
  view.allow();
  view.context.syncFocusSound();
  assert.equal(view.calls.at(-1).elapsed, 31.25);
  view.context.focusTimerActionPending = true;
  view.context.syncFocusSound();
  assert.equal(view.calls.at(-1).session, null);
  view.context.focusTimerActionPending = false;
  view.context.activeFocusSession.status = 'paused';
  view.context.syncFocusSound();
  assert.equal(view.calls.at(-1).elapsed, 30);
});

test('countdown Start unlocks audio in the gesture before PiP or the network request', async () => {
  let resolveSave;
  const view = setup({ save: () => new Promise(resolve => { resolveSave = resolve; }) });
  view.context.activeFocusSession = null;
  view.allow();
  const starting = view.context.startFocusSession({ preventDefault() {} });
  assert.deepEqual(view.calls.slice(0, 3).map(call => call.type), ['unlock', 'pip', 'request']);
  await Promise.resolve();
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session, null);
  resolveSave({ session: session({ elapsedSeconds: 0 }) });
  await starting;
  assert.equal(view.context.focusActionPending, false);
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session.id, '73');
});

test('stopwatch starts and muted countdown starts do not unlock audio', async () => {
  for (const options of [{ mode: 'stopwatch', enabled: true }, { mode: 'countdown', enabled: false }]) {
    const view = setup({ enabled: options.enabled });
    view.allow();
    view.context.focusDraft.mode = options.mode;
    await view.context.startFocusSession({ preventDefault() {} });
    assert.equal(view.calls.some(call => call.type === 'unlock'), false);
  }
});

test('pause, finish, and discard cancel scheduled sound before awaiting a server response', async () => {
  for (const action of ['pause', 'finish', 'cancel']) {
    let resolveSave;
    const view = setup({ save: () => new Promise(resolve => { resolveSave = resolve; }) });
    view.allow();
    const updating = view.context.runFocusAction(action);
    assert.equal(view.calls[0].type, 'sync');
    assert.equal(view.calls[0].session, null);
    assert.equal(view.calls[1].type, 'request');
    resolveSave({ session: session({ status: action === 'pause' ? 'paused' : action === 'finish' ? 'finished' : 'cancelled' }) });
    await updating;
    const last = view.calls.filter(call => call.type === 'sync').at(-1);
    assert.equal(last.session?.status || null, action === 'pause' ? 'paused' : null);
  }
});

test('timer actions do not re-enable the embedded Test sound button in unsupported browsers', async () => {
  const view = setup({ supported: false });
  view.allow();
  const button = view.document.getElementById('focusSoundTest');
  view.document.querySelectorAll = selector => selector.includes('#focusRoom button') ? [button] : [];
  await view.context.runFocusAction('pause');
  assert.equal(button.disabled, true);
});

test('Resume unlocks audio before the request and a failed pause re-syncs the running session', async () => {
  const resume = setup();
  resume.allow();
  resume.context.activeFocusSession.status = 'paused';
  await resume.context.runFocusAction('resume');
  assert.deepEqual(resume.calls.slice(0, 3).map(call => call.type), ['unlock', 'sync', 'request']);
  const failure = setup({ save: async () => { throw new Error('offline'); } });
  failure.allow();
  await failure.context.runFocusAction('pause');
  assert.equal(failure.context.activeFocusSession.status, 'running');
  assert.equal(failure.calls.filter(call => call.type === 'sync').at(-1).session.status, 'running');
});

test('saving a finished session’s metadata does not cancel a different running countdown alarm', async () => {
  const view = setup();
  view.allow();
  const finished = session({ id: 'finished-12', status: 'finished' });
  view.context.focusSessions = [finished];
  view.context.editingFocusId = finished.id;
  view.document.getElementById('focusEditLabel').value = 'Corrected session label';
  let resolveSave;
  view.context.apiPut = () => new Promise(resolve => { resolveSave = resolve; });
  const saving = view.context.saveFocusEdit({ preventDefault() {} });
  assert.equal(view.context.focusActionPending, true, 'metadata save still prevents duplicate form submissions');
  assert.equal(view.context.focusTimerActionPending, false);
  view.context.updateActiveFocusDisplay();
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session.id, '73');
  resolveSave({ session: { ...finished, label: 'Corrected session label' } });
  await saving;
  assert.equal(view.context.focusActionPending, false);
  assert.equal(view.calls.some(call => call.type === 'stop' || (call.type === 'sync' && !call.session)), false);
});

test('logout stops audio and later display ticks cannot rearm a retained private session', () => {
  const view = setup();
  view.allow();
  view.context.showLogin('Session expired');
  assert.equal(view.calls[0].type, 'stop');
  view.context.updateActiveFocusDisplay();
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session, null);
  view.context.hideLogin();
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session.id, '73');
});

test('an unauthorized timer action stops audio and stays silent after pending state clears', async () => {
  const view = setup({ save: async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); } });
  view.allow();
  await view.context.runFocusAction('pause');
  assert.equal(view.context.focusActionPending, false);
  assert.equal(view.calls.some(call => call.type === 'stop'), true);
  assert.equal(view.context.activeFocusSession.status, 'running', 'the stale session may remain for reconnection');
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session, null);
  view.context.updateActiveFocusDisplay();
  assert.equal(view.calls.filter(call => call.type === 'sync').at(-1).session, null);
});

test('toggle, test, storage sync, and page lifecycle controls call the audio controller', async () => {
  const view = setup();
  view.allow();
  view.document.getElementById('focusSoundToggle').listeners.change({ target: { checked: false } });
  assert.equal(view.sound.enabled(), false);
  await view.document.getElementById('focusSoundTest').listeners.click();
  assert.equal(view.sound.enabled(), false, 'Test sound must not turn the preference on');
  assert.equal(view.calls.some(call => call.type === 'test'), true);
  view.events.get('storage')({ key: 'unrelated', newValue: 'true' });
  assert.equal(view.sound.enabled(), false);
  view.events.get('storage')({ key: view.soundOptions.preferenceKey, newValue: 'true' });
  assert.equal(view.sound.enabled(), true);
  view.events.get('pagehide')();
  assert.equal(view.calls.at(-1).type, 'stop');
  view.events.get('pageshow')();
  assert.equal(view.calls.at(-1).type, 'sync');
});

test('a failed test sound shows a visible toast as well as the compact control status', async () => {
  const view = setup();
  view.sound.test = async () => false;
  await view.document.getElementById('focusSoundTest').listeners.click();
  assert.equal(view.calls.find(call => call.type === 'toast').value, view.sound.status().message);
});

test('compact sound controls stay directly below either clock and survive room re-renders', () => {
  const render = functionSource('renderFocusRoom');
  const detach = render.indexOf('soundControls.remove()');
  const clear = render.indexOf("room.innerHTML = ''");
  assert.ok(detach > 0 && detach < clear, 'preserve the existing node and its listeners before clearing the room');
  assert.equal((render.match(/wrapper\.querySelector\('\.focus-timer-ring'\)\.after\(soundControls\)/g) || []).length, 2,
    'idle and active timer paths both place the same control directly after their clock');
  assert.equal((html.match(/id="focusSoundControls"/g) || []).length, 1);
  const controls = html.slice(html.indexOf('<div class="focus-sound-controls"'), html.indexOf('<div id="focusRoom"'));
  assert.doesNotMatch(controls, /<(?:p|small)\b/, 'sound settings must not add a separate visible explanation section');
  assert.match(controls, /id="focusSoundToggle"[^>]*aria-label="Sound at 0:00"/);
  assert.match(controls, /id="focusSoundTest"[^>]*aria-label="Test sound"/);
  assert.match(controls, /id="focusSoundStatus"[^>]*class="focus-sound-status"/);
  const statusStyle = read('style.css').match(/\.focus-sound-status\s*\{([^}]+)\}/)[1];
  assert.match(statusStyle, /clip-path:\s*inset\(50%\)/);
  assert.doesNotMatch(statusStyle, /display:\s*none|visibility:\s*hidden/, 'status stays available to screen readers');
});

test('sound asset and accessible controls are wired into production, preview, and offline shell', () => {
  assert.match(html, /id="focusSoundToggle"[^>]*role="switch"/);
  assert.match(html, /id="focusSoundStatus" role="status"/);
  assert.ok(html.indexOf('src="/focus-sound.js"') < html.indexOf('src="/app.js"'));
  for (const file of ['server.js', 'sw.js', 'scripts/preview-cp-notebook.js']) assert.match(read(file), /focus-sound\.js/, file);
});
