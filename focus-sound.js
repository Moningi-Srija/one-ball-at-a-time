(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FocusSound = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create({ window: win = {}, storage, preferenceKey = 'one-ball-focus-sound-v1', onChange = () => {}, now = () => Date.now() } = {}) {
    const AudioContext = win.AudioContext || win.webkitAudioContext;
    try { storage ||= win.localStorage; } catch { /* Audio remains usable without storage. */ }
    let soundEnabled = true;
    try { soundEnabled = storage?.getItem(preferenceKey) !== 'false'; } catch { /* Default on. */ }
    let context = null;
    let latest = null;
    let scheduled = null;
    let generation = 0;
    let audioError = '';
    let preferenceSaved = true;
    let lastEvent = null;
    const jobs = new Set();
    const handled = new Set();

    function status() {
      const supported = typeof AudioContext === 'function';
      const ready = supported && context?.state === 'running' && !audioError;
      const message = !supported ? 'Countdown sound is unavailable in this browser.'
        : !soundEnabled ? 'Countdown sound is off.'
          : audioError || (!ready ? 'Tap Test sound or start a countdown to enable audio.'
            : lastEvent === 'countdown' ? 'Countdown chime played. Check your volume if you did not hear it.'
              : 'Sound ready — one chime when the countdown reaches zero.');
      return { supported, ready: Boolean(ready), message: preferenceSaved ? message : `${message} This preference could not be saved on this device.`, lastEvent };
    }

    function notify() {
      try { onChange(status()); } catch { /* A status display must not break the timer. */ }
    }

    function remember(key) {
      handled.add(key);
      if (handled.size > 128) handled.delete(handled.values().next().value);
    }

    function cancelJob(job) {
      if (!job || job.cancelled) return;
      job.cancelled = true;
      for (const { oscillator, gain } of job.nodes) {
        try { oscillator.stop(); } catch { /* The source may have already ended. */ }
        try { oscillator.disconnect(); } catch { /* Already disconnected. */ }
        try { gain.disconnect(); } catch { /* Already disconnected. */ }
      }
      jobs.delete(job);
    }

    function cancelAlarm() {
      if (!scheduled) return;
      // If playback already began, pausing/toggling must not re-arm this session.
      if (context?.state === 'running' && context.currentTime >= scheduled.startAt) remember(scheduled.key);
      cancelJob(scheduled);
      scheduled = null;
    }

    function cancelAll() {
      cancelAlarm();
      for (const job of jobs) cancelJob(job);
    }

    function playChime(startAt, key = null, deadline = null) {
      const job = { nodes: [], ended: 0, cancelled: false, startAt, key, deadline };
      jobs.add(job);
      try {
        // A gentle two-note chime, synthesized locally: no audio download or
        // extra permissions. Scheduling on the audio clock avoids relying on a
        // once-per-second callback firing promptly in a background tab.
        for (const [frequency, offset, duration] of [[659.25, 0, 0.42], [880, 0.26, 0.66]]) {
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          job.nodes.push({ oscillator, gain });
          const begin = startAt + offset;
          const end = begin + duration;
          oscillator.type = 'sine';
          oscillator.frequency.setValueAtTime(frequency, begin);
          gain.gain.setValueAtTime(0, begin);
          gain.gain.linearRampToValueAtTime(0.12, begin + 0.018);
          gain.gain.exponentialRampToValueAtTime(0.001, end - 0.025);
          gain.gain.linearRampToValueAtTime(0, end);
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.onended = () => {
            try { oscillator.disconnect(); gain.disconnect(); } catch { /* Cleanup only. */ }
            if (job.cancelled) return;
            if (key) remember(key);
            job.ended++;
            if (job.ended === job.nodes.length) {
              jobs.delete(job);
              if (scheduled === job) scheduled = null;
              lastEvent = key ? 'countdown' : 'test';
              notify();
            }
          };
          oscillator.start(begin);
          oscillator.stop(end);
        }
        return job;
      } catch (error) {
        cancelJob(job);
        throw error;
      }
    }

    function reconcile() {
      if (!latest || !soundEnabled || handled.has(latest.key)) {
        // Let the already-started notes finish after sync records completion.
        if (!(scheduled && handled.has(scheduled.key) && context?.state === 'running'
          && context.currentTime >= scheduled.startAt - 0.05)) cancelAlarm();
        return;
      }
      const remaining = (latest.deadline - now()) / 1000;
      if (remaining <= 0) {
        // A currently scheduled sound may be playing even while JS was delayed.
        // Never produce a late chime for a restored/already-expired countdown.
        if (scheduled?.key === latest.key && context?.state === 'running'
          && context.currentTime >= scheduled.startAt - 0.05) {
          remember(latest.key);
        } else if (scheduled?.key === latest.key && context?.state === 'running'
          && scheduled.startAt - context.currentTime <= 1.05
          && Math.abs(now() - scheduled.deadline) <= 1000) {
          // A fresh server snapshot can move zero slightly earlier through
          // whole-second rounding. This was already armed, so sound now rather
          // than dropping the alert. Long-delayed/expired restores stay silent.
          cancelAlarm();
          try {
            scheduled = playChime(context.currentTime + 0.025, latest.key, now());
          } catch {
            audioError = 'Could not prepare the chime. Try Test sound and check this site’s sound settings.';
            remember(latest.key);
            notify();
          }
        } else {
          cancelAlarm();
          remember(latest.key);
        }
        return;
      }
      if (!context || context.state !== 'running' || audioError) { cancelAlarm(); return; }
      // API refreshes round accumulated time to whole seconds. Do not restart
      // a valid schedule for sub-second rounding jitter.
      if (scheduled?.key === latest.key && Math.abs(scheduled.deadline - latest.deadline) <= 1000) return;
      cancelAlarm();
      if (handled.has(latest.key)) return;
      try {
        scheduled = playChime(context.currentTime + remaining, latest.key, latest.deadline);
        lastEvent = null;
        notify();
      } catch {
        audioError = 'Could not prepare the chime. Try Test sound and check this site’s sound settings.';
        notify();
      }
    }

    async function unlock() {
      if (typeof AudioContext !== 'function') { notify(); return false; }
      try {
        // Construct/resume synchronously in the caller's click handler, before
        // awaiting network requests that could lose browser user activation.
        if (!context || context.state === 'closed') {
          cancelAll();
          context = new AudioContext();
          const current = context;
          context.onstatechange = () => {
            if (context !== current) return;
            if (current.state !== 'running') cancelAlarm();
            else reconcile();
            notify();
          };
        }
        audioError = '';
        const current = context;
        if (current.state !== 'running') await current.resume();
        if (context !== current || current.state !== 'running') {
          audioError = 'Sound is blocked. Tap Test sound and check this site’s sound settings.';
          notify();
          return false;
        }
        reconcile();
        notify();
        return true;
      } catch {
        audioError = 'Sound is blocked. Tap Test sound and check this site’s sound settings.';
        cancelAlarm();
        notify();
        return false;
      }
    }

    function setEnabled(value) {
      soundEnabled = Boolean(value);
      generation++;
      lastEvent = null;
      try {
        preferenceSaved = typeof storage?.setItem === 'function';
        storage?.setItem(preferenceKey, String(soundEnabled));
      }
      catch { preferenceSaved = false; }
      if (!soundEnabled) cancelAll();
      notify();
      return soundEnabled ? unlock() : Promise.resolve(true);
    }

    async function test() {
      const token = generation;
      if (!await unlock() || token !== generation) return false;
      try {
        for (const job of jobs) if (!job.key) cancelJob(job);
        playChime(context.currentTime + 0.025);
        return true;
      } catch {
        audioError = 'Could not play the test chime. Check this site’s sound settings.';
        notify();
        return false;
      }
    }

    function sync(session, elapsedSeconds) {
      const planned = Number(session?.plannedSeconds);
      const elapsed = Number(elapsedSeconds);
      if (!session || session.status !== 'running' || session.mode !== 'countdown'
        || !session.id || !Number.isFinite(planned) || planned <= 0
        || !Number.isFinite(elapsed) || elapsed < 0) {
        latest = null;
        generation++;
        cancelAlarm();
        return;
      }
      const key = `${session.id}:${session.startedAt || ''}:${planned}`;
      latest = { key, deadline: now() + (planned - elapsed) * 1000 };
      reconcile();
    }

    function stop() {
      latest = null;
      generation++;
      cancelAll();
    }

    return { enabled: () => soundEnabled, status, setEnabled, unlock, test, sync, stop };
  }

  return { create };
}));
