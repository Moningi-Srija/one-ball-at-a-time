const test = require('node:test');
const assert = require('node:assert/strict');
const FocusSound = require('./focus-sound');

function setup(options = {}) {
  let wall = 1_000_000;
  let context;
  let resumeResolve;
  const changes = [];
  const preferences = new Map(options.preference === undefined ? [] : [['test-pref', options.preference]]);
  const storage = options.storage || {
    getItem: key => preferences.get(key) ?? null,
    setItem: (key, value) => preferences.set(key, value),
  };
  class AudioContext {
    constructor() {
      if (options.constructorThrows) throw new Error('Audio unavailable');
      context = this;
      this.currentTime = 20;
      this.state = options.initialState || 'suspended';
      this.destination = {};
      this.oscillators = [];
      this.gains = [];
      this.resumeCalls = 0;
    }
    resume() {
      this.resumeCalls++;
      if (options.resumeRejects) return Promise.reject(new Error('Gesture required'));
      if (options.resumeBlocked) return Promise.resolve();
      const complete = () => { this.state = 'running'; this.onstatechange?.(); };
      if (options.deferredResume) return new Promise(resolve => { resumeResolve = () => { complete(); resolve(); }; });
      complete();
      return Promise.resolve();
    }
    createOscillator() {
      if (options.oscillatorThrows) throw new Error('No oscillator');
      const node = {
        frequency: { setValueAtTime(value, at) { node.frequencyValue = value; node.frequencyAt = at; } },
        connect(destination) { node.destination = destination; },
        disconnect() { node.disconnected = true; },
        start(at) { node.startedAt = at; },
        stop(at = context.currentTime) { node.stoppedAt = at; node.stopCalls = (node.stopCalls || 0) + 1; },
      };
      this.oscillators.push(node);
      return node;
    }
    createGain() {
      const node = {
        events: [],
        gain: {
          setValueAtTime(value, at) { node.events.push(['set', value, at]); },
          linearRampToValueAtTime(value, at) { node.events.push(['linear', value, at]); },
          exponentialRampToValueAtTime(value, at) { node.events.push(['exponential', value, at]); },
        },
        connect(destination) { node.destination = destination; },
        disconnect() { node.disconnected = true; },
      };
      this.gains.push(node);
      return node;
    }
  }
  const win = options.unsupported ? {} : options.webkit ? { webkitAudioContext: AudioContext } : { AudioContext };
  const sound = FocusSound.create({ window: win, storage, preferenceKey: 'test-pref', now: () => wall, onChange: value => changes.push(value) });
  return {
    sound, preferences, changes, context: () => context,
    advance(seconds, audio = true) { wall += seconds * 1000; if (audio && context) context.currentTime += seconds; },
    resolveResume() { resumeResolve(); },
    endDue() {
      for (const node of context?.oscillators || []) {
        if (!node.ended && context.currentTime >= node.stoppedAt) {
          node.ended = true;
          node.onended?.();
        }
      }
    },
    state(value) { context.state = value; context.onstatechange?.(); },
  };
}

function session(overrides = {}) {
  return { id: '42', mode: 'countdown', status: 'running', plannedSeconds: 60, startedAt: '2026-12-02T10:00:00.000Z', ...overrides };
}

test('sound defaults on, remembers its preference, and only unlocks on a gesture call', async () => {
  const view = setup();
  assert.equal(view.sound.enabled(), true);
  assert.equal(view.sound.status().ready, false);
  assert.match(view.sound.status().message, /Test sound/);
  view.sound.sync(session(), 0);
  assert.equal(view.context(), undefined);
  assert.equal(await view.sound.unlock(), true);
  assert.equal(view.sound.status().ready, true);
  assert.equal(view.context().oscillators.length, 2);
  await view.sound.setEnabled(false);
  assert.equal(view.preferences.get('test-pref'), 'false');
  assert.equal(view.sound.enabled(), false);
  const restored = setup({ preference: 'false' });
  assert.equal(restored.sound.enabled(), false);
});

test('the future chime is scheduled on the audio clock with a moderate two-note envelope', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 10.25);
  const [first, second] = view.context().oscillators;
  assert.equal(first.startedAt, 69.75);
  assert.equal(second.startedAt, 70.01);
  assert.equal(first.frequencyValue, 659.25);
  assert.equal(second.frequencyValue, 880);
  assert.ok(second.stoppedAt - first.startedAt < 1);
  assert.ok(view.context().gains.every(gain => gain.events.every(([, value]) => value >= 0 && value <= 0.12)));
  // No timer callback is needed to synthesize the scheduled sound.
  view.advance(51);
  view.endDue();
  assert.equal(view.sound.status().lastEvent, 'countdown');
});

test('regular ticks and sub-second API rounding do not move or duplicate the alarm', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 0.25);
  const deadline = view.context().oscillators[0].startedAt;
  for (let second = 1; second <= 10; second++) {
    view.advance(1);
    view.sound.sync(session(), second + 0.25);
  }
  view.sound.sync(session(), 10); // A server refresh can round down.
  assert.equal(view.context().oscillators.length, 2);
  assert.equal(view.context().oscillators[0].startedAt, deadline);
});

test('a changed future deadline cancels the old source and schedules the correct time', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 0);
  const old = view.context().oscillators.slice();
  view.advance(10);
  view.sound.sync(session(), 20);
  assert.ok(old.every(node => node.disconnected));
  assert.equal(view.context().oscillators.length, 4);
  assert.equal(view.context().oscillators[2].startedAt, 70);
});

test('a rounded refresh reaching zero slightly early still rings an already-armed countdown once', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 59);
  view.advance(0.6);
  view.sound.sync(session(), 60);
  assert.equal(view.context().oscillators.length, 4);
  assert.equal(view.context().oscillators[2].startedAt, view.context().currentTime + 0.025);
  view.sound.sync(session(), 60);
  view.sound.sync(session(), 60);
  assert.equal(view.context().oscillators[2].disconnected, undefined);
  view.advance(1);
  view.endDue();
  view.sound.sync(session(), 61);
  assert.equal(view.context().oscillators.length, 4);
  assert.equal(view.sound.status().lastEvent, 'countdown');
});

test('pausing cancels the pending alarm and resuming schedules only the remaining time', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 0);
  view.advance(20);
  view.sound.sync(session({ status: 'paused' }), 20);
  assert.ok(view.context().oscillators.every(node => node.disconnected));
  view.advance(100);
  view.sound.sync(session(), 20);
  assert.equal(view.context().oscillators.length, 4);
  assert.equal(view.context().oscillators[2].startedAt, 180);
});

test('turning sound off cancels queued and playing audio immediately', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 59);
  view.advance(1.1);
  await view.sound.setEnabled(false);
  assert.ok(view.context().oscillators.every(node => node.disconnected && node.stopCalls === 2));
  view.sound.sync(session(), 61);
  await view.sound.setEnabled(true);
  assert.equal(view.context().oscillators.length, 2);
});

test('zero is handled once and repeated renders, pause/resume and re-enabling never replay it', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 59);
  view.advance(1);
  view.sound.sync(session(), 60);
  view.advance(1);
  view.endDue();
  view.sound.sync(session(), 61);
  view.sound.sync(session({ status: 'paused' }), 61);
  view.sound.sync(session(), 61);
  await view.sound.setEnabled(false);
  await view.sound.setEnabled(true);
  assert.equal(view.context().oscillators.length, 2);
});

test('a restored expired countdown stays silent even after sound is enabled', async () => {
  const view = setup({ preference: 'false' });
  view.sound.sync(session(), 60);
  await view.sound.setEnabled(true);
  view.sound.sync(session(), 70);
  assert.equal(view.context().oscillators.length, 0);
  // A new countdown is independent of the already-expired one.
  view.sound.sync(session({ id: '43' }), 0);
  assert.equal(view.context().oscillators.length, 2);
});

test('an expired countdown observed before first audio unlock is never played late', async () => {
  const view = setup();
  view.sound.sync(session(), 59);
  view.advance(5);
  await view.sound.unlock();
  assert.equal(view.context().oscillators.length, 0);
});

test('stopwatch, paused, cancelled, finished, malformed and absent sessions never schedule sound', async () => {
  const view = setup();
  await view.sound.unlock();
  for (const value of [session({ mode: 'stopwatch' }), session({ status: 'paused' }), session({ status: 'cancelled' }), session({ status: 'finished' }), session({ plannedSeconds: 0 }), session({ id: '' }), null]) {
    view.sound.sync(value, 0);
  }
  view.sound.sync(session(), NaN);
  view.sound.sync(session(), -1);
  assert.equal(view.context().oscillators.length, 0);
});

test('a suspended audio context cancels its schedule and never makes an expired catch-up sound', async () => {
  const view = setup();
  await view.sound.unlock();
  view.sound.sync(session(), 30);
  view.state('suspended');
  assert.ok(view.context().oscillators.every(node => node.disconnected));
  view.advance(40, false);
  await view.sound.unlock();
  assert.equal(view.context().oscillators.length, 2);
});

test('stop and sync(null) prevent a pending unlock from re-arming an old session', async () => {
  for (const action of ['stop', 'sync']) {
    const view = setup({ deferredResume: true });
    view.sound.sync(session(), 0);
    const unlocking = view.sound.unlock();
    if (action === 'stop') view.sound.stop(); else view.sound.sync(null);
    view.resolveResume();
    await unlocking;
    assert.equal(view.context().oscillators.length, 0);
  }
});

test('test previews work while sound is off, do not change the preference, and do not stack', async () => {
  const view = setup({ preference: 'false' });
  assert.equal(await view.sound.test(), true);
  const first = view.context().oscillators.slice();
  assert.equal(await view.sound.test(), true);
  assert.ok(first.every(node => node.disconnected));
  assert.equal(view.sound.enabled(), false);
  assert.equal(view.preferences.get('test-pref'), 'false');
  view.advance(1);
  view.endDue();
  assert.equal(view.sound.status().lastEvent, 'test');
});

test('turning off or stopping during a pending Test request prevents the preview', async () => {
  for (const action of ['off', 'stop']) {
    const view = setup({ deferredResume: true });
    const preview = view.sound.test();
    if (action === 'off') await view.sound.setEnabled(false); else view.sound.stop();
    view.resolveResume();
    assert.equal(await preview, false);
    assert.equal(view.context().oscillators.length, 0);
  }
});

test('unsupported, blocked and failing Web Audio APIs fail safely', async () => {
  for (const options of [{ unsupported: true }, { constructorThrows: true }, { resumeRejects: true }, { resumeBlocked: true }, { oscillatorThrows: true }]) {
    const view = setup(options);
    assert.equal(await view.sound.test(), false);
    assert.equal(view.sound.status().ready, false);
    view.sound.sync(session(), 0);
    assert.doesNotThrow(() => view.sound.stop());
  }
});

test('storage failure does not prevent sound or changing the in-memory preference', async () => {
  const storage = { getItem() { throw new Error('Denied'); }, setItem() { throw new Error('Denied'); } };
  const view = setup({ storage });
  assert.equal(view.sound.enabled(), true);
  await view.sound.setEnabled(false);
  assert.equal(view.sound.enabled(), false);
  assert.match(view.sound.status().message, /could not be saved/);
  await view.sound.setEnabled(true);
  view.sound.sync(session(), 0);
  assert.equal(view.context().oscillators.length, 2);
});

test('WebKit-prefixed contexts work and a throwing status listener cannot break audio', async () => {
  const view = setup({ webkit: true });
  assert.equal(await view.sound.unlock(), true);
  const sound = FocusSound.create({ window: { AudioContext: view.context().constructor }, onChange() { throw new Error('UI error'); } });
  assert.equal(await sound.test(), true);
});
