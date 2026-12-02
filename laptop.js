(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./laptop-logic') : root.LaptopLogic);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LaptopUI = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Logic) {
  'use strict';
  const DEMO_KEY = 'one-ball-laptop-demo-v1';
  const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, payload: extra });
  function checked(result) {
    if (!result.ok) throw fail(400, result.error);
    return result.value;
  }

  function validateEntries(entries, now) {
    if (!Array.isArray(entries) || entries.length > Logic.MAX_ENTRIES) throw new Error('Laptop history could not be read.');
    const ids = new Set(), totals = new Map();
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid laptop entry.');
      checked(Logic.validateCreate({ id: entry.id, date: entry.date, minutes: entry.minutes, note: entry.note, timeZone: entry.timeZone }, now));
      checked(Logic.validateDelete({ revision: entry.revision }));
      if (entry.sourceFocusSessionId != null && (typeof entry.sourceFocusSessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(entry.sourceFocusSessionId))) throw new Error('Invalid Focus session identity.');
      if (ids.has(entry.id) || typeof entry.createdAt !== 'string' || typeof entry.updatedAt !== 'string'
        || !Number.isFinite(Date.parse(entry.createdAt)) || !Number.isFinite(Date.parse(entry.updatedAt))) throw new Error('Invalid laptop entry.');
      ids.add(entry.id);
      totals.set(entry.date, (totals.get(entry.date) || 0) + entry.minutes);
      if (totals.get(entry.date) > Logic.MAX_DAILY_MINUTES) throw new Error('Invalid daily laptop total.');
    }
    return entries;
  }

  function createDemoStore(storage, now = () => new Date(), getFocusSessions = () => [], makeId = () => crypto.randomUUID()) {
    function read() {
      const raw = storage.getItem(DEMO_KEY);
      if (!raw) return { entries: [], originals: {}, focusImports: {} };
      const state = JSON.parse(raw);
      if (!state || !state.originals || typeof state.originals !== 'object' || Array.isArray(state.originals)) throw new Error('Laptop demo data could not be read.');
      validateEntries(state.entries, now());
      for (const [id, original] of Object.entries(state.originals)) {
        const value = checked(Logic.validateCreate(original, now()));
        if (value.id !== id) throw new Error('Invalid laptop entry identity.');
      }
      if (state.entries.some(entry => !Object.hasOwn(state.originals, entry.id))) throw new Error('Missing laptop entry identity.');
      state.focusImports ??= {};
      if (!state.focusImports || typeof state.focusImports !== 'object' || Array.isArray(state.focusImports)) throw new Error('Invalid Focus import receipts.');
      for (const [source, id] of Object.entries(state.focusImports)) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(source) || !Object.hasOwn(state.originals, id)) throw new Error('Invalid Focus import receipt.');
        const entry = state.entries.find(item => item.id === id);
        if (entry && entry.sourceFocusSessionId !== source) throw new Error('Invalid Focus import identity.');
      }
      if (state.entries.some(entry => entry.sourceFocusSessionId && state.focusImports[entry.sourceFocusSessionId] !== entry.id)) throw new Error('Missing Focus import receipt.');
      return state;
    }
    function write(state) { storage.setItem(DEMO_KEY, JSON.stringify(state)); }
    function publicEntry(entry) { return { ...entry }; }
    async function request(url, { method = 'GET', body } = {}) {
      const state = read();
      if (url === '/api/laptop-time' && method === 'GET') return {
        entries: state.entries.map(publicEntry),
        importedFocusSessions: Object.entries(state.focusImports).map(([focusSessionId, id]) => ({ focusSessionId, deleted: !state.entries.some(entry => entry.id === id) })),
      };
      if (url === '/api/laptop-time/from-focus' && method === 'POST') {
        if (!body || typeof body.focusSessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(body.focusSessionId) || Object.keys(body).some(key => !['focusSessionId', 'timeZone'].includes(key))) throw fail(400, 'Choose a saved Focus session.');
        // Validate the caller's time zone, but preserve the session's recorded day.
        checked(Logic.validateCreate({ id: '00000000-0000-4000-8000-000000000000', date: '2000-01-01', minutes: 1, timeZone: body.timeZone }, now()));
        const existingId = Object.hasOwn(state.focusImports, body.focusSessionId) ? state.focusImports[body.focusSessionId] : null;
        if (existingId) {
          const existing = state.entries.find(entry => entry.id === existingId);
          if (!existing) throw fail(409, 'This Focus session was removed from your laptop log. Add a manual entry if you want to count it again.');
          return { entry: publicEntry(existing) };
        }
        const session = getFocusSessions().find(item => String(item.id) === body.focusSessionId);
        if (!session) throw fail(404, 'This Focus session no longer exists.');
        if (session.status !== 'finished') throw fail(400, 'Finish and save the Focus session first.');
        const minutes = Math.floor(Number(session.elapsedSeconds) / 60);
        if (!Number.isFinite(minutes) || minutes < 1) throw fail(400, 'A Focus session needs at least one complete minute to count toward laptop time.');
        const timeZone = session.timeZone || body.timeZone;
        const date = session.date || Logic.localDateKey(session.endedAt || session.startedAt, timeZone);
        const value = checked(Logic.validateCreate({ id: makeId(), date, minutes, note: session.label?.trim() || 'Focus session', timeZone }, now()));
        if (state.entries.length >= Logic.MAX_ENTRIES) throw fail(409, 'Your laptop log is full.');
        ensureDailyTotal(state.entries, value);
        const timestamp = now().toISOString();
        const entry = { ...value, sourceFocusSessionId: body.focusSessionId, revision: 0, createdAt: timestamp, updatedAt: timestamp };
        state.entries.push(entry); state.originals[value.id] = value; state.focusImports[body.focusSessionId] = value.id;
        write(state);
        return { entry: publicEntry(entry) };
      }
      if (url === '/api/laptop-time' && method === 'POST') {
        const value = checked(Logic.validateCreate(body, now()));
        const existing = state.entries.find(entry => entry.id === value.id);
        if (state.originals[value.id]) {
          if (JSON.stringify(state.originals[value.id]) !== JSON.stringify(value) || !existing) throw fail(409, 'This entry has already changed. Reload your history.');
          return { entry: publicEntry(existing) };
        }
        if (state.entries.length >= Logic.MAX_ENTRIES) throw fail(409, 'Your laptop log is full.');
        ensureDailyTotal(state.entries, value);
        const timestamp = now().toISOString();
        const entry = { ...value, revision: 0, createdAt: timestamp, updatedAt: timestamp };
        state.entries.push(entry);
        state.originals[value.id] = value;
        write(state);
        return { entry: publicEntry(entry) };
      }
      const id = checked(Logic.validateId(url.split('/').pop()));
      const value = checked(method === 'DELETE' ? Logic.validateDelete(body) : Logic.validateUpdate(body, now()));
      const entry = state.entries.find(item => item.id === id);
      if (!entry) throw fail(404, 'Entry not found.');
      if (entry.revision !== value.revision) throw fail(409, 'This entry changed elsewhere. Reload and try again.', { entry });
      if (method === 'DELETE') {
        state.entries = state.entries.filter(item => item.id !== id);
        write(state);
        return { ok: true };
      }
      if (method !== 'PATCH') throw fail(400, 'Unsupported laptop log action.');
      ensureDailyTotal(state.entries, value, id);
      Object.assign(entry, value, { revision: value.revision + 1, updatedAt: now().toISOString() });
      write(state);
      return { entry: publicEntry(entry) };
    }
    return { request, reset: () => storage.removeItem(DEMO_KEY) };
  }

  function ensureDailyTotal(entries, value, excludingId) {
    const total = entries.filter(entry => entry.date === value.date && entry.id !== excludingId)
      .reduce((sum, entry) => sum + entry.minutes, value.minutes);
    if (total > Logic.MAX_DAILY_MINUTES) throw fail(400, 'A day cannot contain more than 24 hours. Check for duplicate time.');
  }

  function mount({ document, demo, request, toast = () => {}, onUnauthorized = () => {}, onNavigate = () => {}, onChange = () => {}, getFocusSessions = () => [] }) {
    const win = document.defaultView;
    const root = document.getElementById('laptopGoal');
    const mini = document.getElementById('dailyLaptopSummary');
    const patternRoot = document.getElementById('laptopPattern');
    const demoStore = demo ? createDemoStore({
      getItem: key => win.localStorage.getItem(key),
      setItem: (key, value) => win.localStorage.setItem(key, value),
      removeItem: key => win.localStorage.removeItem(key),
    }, () => new Date(), getFocusSessions, () => win.crypto.randomUUID()) : null;
    const api = demo ? demoStore.request : request;
    let entries = [], loaded = false, loading = false, busy = false, active = false;
    let period = 'week', filterDate = '', limit = 50, pending = null, generation = 0;
    let chart = null, dialog = null, errorText = '', lastDay = '';
    let patternOpen = false;
    let focusImports = new Map();
    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const today = () => Logic.localDateKey(new Date(), zone());
    const uuid = () => win.crypto.randomUUID();
    const el = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const button = (text, action, cls = 'btn ghost small') => {
      const node = el('button', cls, text);
      node.type = 'button';
      node.addEventListener('click', action);
      return node;
    };

    // The header is permanent. Only the log/chart region is rebuilt after changes.
    const kicker = el('p', 'laptop-kicker', 'THE DAILY COMMITMENT');
    const title = el('h2', '', 'My 12-hour laptop goal');
    title.id = 'laptopGoalTitle';
    root.setAttribute('aria-labelledby', title.id);
    const subtitle = el('p', 'laptop-subtitle', 'One block at a time. Make the minutes visible.');
    const score = el('div', 'laptop-score');
    const amount = el('strong', '', '—');
    score.append(amount, el('span', '', ' / 12 hours'));
    const head = el('div', 'laptop-heading');
    const copy = el('div');
    copy.append(kicker, title, subtitle);
    head.append(copy, score);
    const track = el('div', 'laptop-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', 'Today’s logged laptop time');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(Logic.GOAL_MINUTES));
    const fill = el('span', 'laptop-fill');
    track.append(fill);
    const ticks = el('div', 'laptop-ticks');
    ticks.setAttribute('aria-hidden', 'true');
    ['0h', '3h', '6h', '9h', '12h'].forEach(text => ticks.append(el('span', '', text)));
    const progressCopy = el('p', 'laptop-progress-copy');
    const actions = el('div', 'laptop-actions');
    const writers = [];
    for (const minutes of [15, 30, 60]) {
      const node = button(`+${minutes} min`, () => perform({
        url: '/api/laptop-time', method: 'POST', body: { id: uuid(), date: today(), minutes, note: '', timeZone: zone() },
      }));
      writers.push(node); actions.append(node);
    }
    const add = button('＋ Log time', () => editEntry(), 'btn primary');
    writers.push(add); actions.append(add);
    const nextStep = el('p', 'laptop-next-step');
    const baseline = el('p', 'laptop-baseline');
    const methodNote = el('p', 'laptop-method', 'Log time you actually spent. Saved Focus sessions count only when you choose to add them.');
    const status = el('p', 'laptop-error');
    status.setAttribute('role', 'status');
    const recovery = el('div', 'laptop-recovery');
    const patternLink = button('See my pattern →', () => onNavigate('laptop'), 'btn ghost laptop-pattern-link');
    root.append(head, track, ticks, progressCopy, nextStep, baseline, actions, methodNote, status, recovery, patternLink);
    const patternHeader = el('div', 'laptop-pattern-header');
    const patternHeading = el('h2', '', 'My laptop-time pattern');
    patternHeading.id = 'laptopPatternTitle'; patternHeading.setAttribute('tabindex', '-1');
    patternRoot.setAttribute('aria-labelledby', patternHeading.id);
    const patternCopy = el('div');
    patternCopy.append(el('p', 'laptop-kicker', 'NOTICE THE PATTERN · CHOOSE THE NEXT BLOCK'), patternHeading,
      el('p', 'laptop-subtitle', 'See what is changing. Then return to the next piece of work.'));
    patternHeader.append(button('← Back to Board', () => onNavigate('board')), patternCopy);
    const patternStatus = el('p', 'laptop-error'); patternStatus.setAttribute('role', 'status');
    const patternRecovery = el('div', 'laptop-recovery');
    const history = el('div', 'laptop-history');
    patternRoot.append(patternHeader, patternStatus, patternRecovery, history);

    function render() {
      const summary = Logic.summarize(entries, { today: today(), period });
      const minutes = summary.todayMinutes;
      amount.textContent = loaded ? Logic.formatMinutes(minutes) : '—';
      mini.textContent = loaded ? `${Logic.formatMinutes(minutes)} / 12h` : '— / 12h';
      fill.style.width = `${loaded ? Math.min(100, minutes / Logic.GOAL_MINUTES * 100) : 0}%`;
      root.classList.toggle('laptop-goal-reached', loaded && minutes >= Logic.GOAL_MINUTES);
      if (loaded) {
        track.setAttribute('aria-valuenow', String(Math.min(Logic.GOAL_MINUTES, minutes)));
        track.setAttribute('aria-valuetext', `${Logic.formatMinutes(minutes)} logged today; goal 12 hours`);
      } else {
        track.removeAttribute('aria-valuenow');
        track.setAttribute('aria-valuetext', 'Laptop time has not loaded');
      }
      progressCopy.textContent = !loaded ? (loading ? 'Loading your laptop log…' : 'Your laptop log is unavailable. Retry below.')
        : minutes >= Logic.GOAL_MINUTES ? '12 hours reached. Your effort is on the record. ✓'
          : `${Logic.formatMinutes(Logic.GOAL_MINUTES - minutes)} to your goal today · ${Math.round(minutes / Logic.GOAL_MINUTES * 100)}% logged`;
      nextStep.textContent = !loaded ? '' : minutes >= Logic.GOAL_MINUTES
        ? 'You reached your goal today. Take a moment to notice the work you did.'
        : `Your next step: one ${Math.min(30, Logic.GOAL_MINUTES - minutes)}-minute laptop block. Log it when you finish.`;
      const patterns = Logic.analyzePatterns(entries, { today: today() });
      const recent = patterns.recent;
      baseline.textContent = !loaded ? '' : !recent.available
        ? 'Your personal baseline will appear after 3 completed tracking days.'
        : recent.todayDifferenceMinutes > 0
          ? `Today, you have logged ${Logic.formatMinutes(recent.todayDifferenceMinutes)} more than your recent daily average of ${Logic.formatMinutes(recent.averageMinutes)}.`
          : recent.todayDifferenceMinutes === 0
            ? `You have matched your recent daily average of ${Logic.formatMinutes(recent.averageMinutes)}. Today is still unfolding.`
            : `Your recent daily average is ${Logic.formatMinutes(recent.averageMinutes)}. Today is still unfolding — one block at a time.`;
      writers.forEach(node => { node.disabled = !loaded || loading || busy || !!pending; });
      for (const [message, controls] of [[status, recovery], [patternStatus, patternRecovery]]) {
        message.textContent = errorText;
        controls.replaceChildren();
        if (pending) controls.append(button(busy ? 'Saving…' : 'Retry save', () => perform(pending)));
        else if (errorText || !loaded) controls.append(button('Reload laptop log', () => load()));
        controls.querySelectorAll('button').forEach(node => { node.disabled = busy || loading; });
      }
      if (patternOpen && loaded) renderHistory();
      lastDay = today();
    }

    async function load() {
      if (!active || loading || busy) return;
      const token = generation;
      loading = true; render();
      try {
        const result = await api('/api/laptop-time');
        if (token !== generation) return;
        entries = validateEntries(result.entries, new Date());
        focusImports = new Map(entries.filter(entry => entry.sourceFocusSessionId).map(entry => [String(entry.sourceFocusSessionId), 'counted']));
        for (const receipt of result.importedFocusSessions || []) focusImports.set(String(receipt.focusSessionId), receipt.deleted ? 'removed' : 'counted');
        loaded = true; errorText = '';
      } catch (error) {
        if (token !== generation) return;
        errorText = 'Could not load your laptop log. Your saved entries are safe; please retry.';
        if (error.status === 401) onUnauthorized();
      } finally {
        if (token === generation) { loading = false; render(); onChange(); }
      }
    }

    async function perform(job) {
      if (busy || loading || !loaded) return;
      if (pending && pending !== job) return;
      pending = job; busy = true; errorText = ''; render();
      onChange();
      if (dialog) dialog.querySelectorAll('button,input,textarea').forEach(node => { node.disabled = true; });
      const token = generation;
      try {
        const result = await api(job.url, { method: job.method, body: job.body });
        if (token !== generation) return;
        if (job.method === 'DELETE') {
          const removed = entries.find(entry => entry.id === job.id);
          if (removed?.sourceFocusSessionId) focusImports.set(String(removed.sourceFocusSessionId), 'removed');
          entries = entries.filter(entry => entry.id !== job.id);
        }
        else {
          if (!result.entry) throw new Error('The saved entry was not returned. Retry safely.');
          entries = [...entries.filter(entry => entry.id !== result.entry.id), result.entry];
          if (result.entry.sourceFocusSessionId) focusImports.set(String(result.entry.sourceFocusSessionId), 'counted');
        }
        pending = null;
        closeDialog();
        toast(job.method === 'DELETE' ? 'Laptop entry deleted' : job.url.endsWith('/from-focus') ? 'Focus session counted toward laptop time' : 'Laptop time saved');
        return { ok: true, entry: result.entry };
      } catch (error) {
        if (token !== generation) return;
        const uncertain = !error.status || error.status >= 500;
        if (!uncertain) pending = null;
        errorText = uncertain ? 'Save not confirmed. Use Retry save; the same entry will not be added twice.'
          : error.message || 'Could not save this entry.';
        if (dialog) dialog.querySelector('.laptop-form-error').textContent = errorText;
        if (error.status === 401) onUnauthorized();
        if (error.status === 409 || error.status === 404) {
          closeDialog(); busy = false; await load();
          errorText = `${error.message || 'Your log changed elsewhere.'} Check the refreshed log before trying again.`;
        }
        return { ok: false, pending: uncertain, error: errorText };
      } finally {
        if (token === generation) {
          busy = false;
          if (dialog) {
            dialog.querySelectorAll('button,input,textarea').forEach(node => { node.disabled = false; });
            if (pending) dialog.querySelectorAll('input,textarea,.laptop-date-shortcut').forEach(node => { node.disabled = true; });
            dialog.querySelector('[type="submit"]').textContent = pending ? 'Retry save' : 'Save minutes';
          }
          render();
          onChange();
        }
      }
    }

    function closeDialog() {
      if (!dialog) return;
      const node = dialog;
      dialog = null;
      node.close(); node.remove();
    }

    function editEntry(entry) {
      if (busy || pending || !loaded) return;
      closeDialog();
      dialog = el('dialog', 'progress-dialog laptop-dialog');
      const heading = el('h2', '', entry ? 'Edit laptop time' : 'Log laptop time');
      heading.id = 'laptopEntryHeading';
      dialog.setAttribute('aria-labelledby', heading.id);
      const form = el('form', 'laptop-form');
      const field = (label, tag, type, value) => {
        const wrapper = el('label', '', label);
        const input = el(tag);
        if (type) input.type = type;
        input.value = value;
        wrapper.append(input); form.append(wrapper);
        return input;
      };
      const date = field('Day', 'input', 'date', entry?.date || today());
      date.required = true; date.min = '2000-01-01'; date.max = today();
      const dateShortcuts = el('div', 'laptop-actions laptop-date-shortcuts');
      dateShortcuts.setAttribute('role', 'group');
      dateShortcuts.setAttribute('aria-label', 'Quick day selection');
      for (const [label, offset] of [['Today', 0], ['Yesterday', -1]]) {
        dateShortcuts.append(button(label, () => {
          if (busy || pending) return;
          // Calendar arithmetic preserves yesterday across daylight-saving changes.
          const day = new Date();
          day.setDate(day.getDate() + offset);
          date.max = today();
          date.value = Logic.localDateKey(day, zone());
        }, 'btn ghost small laptop-date-shortcut'));
      }
      form.append(dateShortcuts);
      const minutes = field('Minutes spent', 'input', 'number', entry?.minutes || '');
      minutes.required = true; minutes.min = '1'; minutes.max = '1440'; minutes.step = '1';
      const note = field('What did you work on? (optional)', 'textarea', null, entry?.note || '');
      note.maxLength = 500; note.rows = 3;
      const formError = el('p', 'laptop-form-error'); formError.setAttribute('role', 'alert');
      const row = el('div', 'laptop-actions');
      const cancel = button('Cancel', () => { if (!busy) closeDialog(); });
      const save = el('button', 'btn primary', 'Save minutes'); save.type = 'submit';
      row.append(cancel, save); form.append(formError, row);
      const newId = entry ? null : uuid();
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (pending) { perform(pending); return; }
        const body = { date: date.value, minutes: Number(minutes.value), note: note.value, timeZone: zone(),
          ...(entry ? { revision: entry.revision } : { id: newId }) };
        const validation = entry ? Logic.validateUpdate(body) : Logic.validateCreate(body);
        if (!validation.ok) { formError.textContent = validation.error; return; }
        perform({ url: `/api/laptop-time${entry ? `/${entry.id}` : ''}`, method: entry ? 'PATCH' : 'POST', body: validation.value });
      });
      dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
      const currentDialog = dialog;
      dialog.addEventListener('close', () => {
        if (dialog === currentDialog) dialog = null;
        currentDialog.remove();
      });
      dialog.append(heading, el('p', 'laptop-method', 'Use the day the time was spent. Avoid logging the same block twice.'), form);
      document.body.append(dialog); dialog.showModal(); minutes.focus();
    }

    function destroyChart() {
      try { chart?.destroy(); } catch { /* Charts must never prevent time from being saved. */ }
      chart = null;
    }

    function renderHistory() {
      destroyChart();
      history.replaceChildren();
      const patterns = Logic.analyzePatterns(entries, { today: today() });
      const weekly = patterns.weekly;
      const comparison = el('section', 'laptop-week-comparison');
      comparison.append(el('p', 'laptop-kicker', 'THIS WEEK VS LAST WEEK'), el('h3', '', 'Is my daily average growing?'));
      if (weekly.available) {
        const difference = Math.round(weekly.deltaAverageMinutes);
        comparison.append(el('p', 'laptop-week-result', difference > 0
          ? `${Logic.formatMinutes(difference)} more per day than the same weekdays last week.`
          : difference < 0
            ? `${Logic.formatMinutes(-difference)} less per day than the same weekdays last week. Your next block is a chance to change the pattern.`
            : 'Your daily average matches the same weekdays last week.'));
        const weekStats = el('div', 'laptop-week-stats');
        for (const [label, aggregate, from, to] of [
          ['This week', weekly.current, weekly.currentStart, weekly.currentEnd],
          ['Last week · same weekdays', weekly.previous, weekly.previousStart, weekly.previousEnd],
        ]) {
          const card = el('div');
          card.append(el('span', '', label), el('strong', '', `${Logic.formatMinutes(aggregate.averageMinutes)} / day`),
            el('p', 'laptop-method', `${from} — ${to} · ${aggregate.activeDays} days logged`));
          weekStats.append(card);
        }
        comparison.append(weekStats, el('p', 'laptop-method', 'Only completed days are compared. Today is excluded, and both sides use the same weekdays.'));
      } else {
        comparison.append(el('p', '', weekly.reason === 'no-completed-days'
          ? 'A fresh week starts today. Your week-to-week comparison begins after the first completed day.'
          : 'Keep building your history. This comparison appears once both weeks have the same weekdays tracked.'),
          el('p', 'laptop-method', 'We do not count dates before you started tracking as missed days.'));
      }
      history.append(comparison);
      const controls = el('div', 'laptop-history-controls');
      const periods = el('div', 'laptop-actions');
      periods.setAttribute('role', 'group'); periods.setAttribute('aria-label', 'Laptop analysis period');
      for (const [key, label] of [['week','Last 7 days'],['month','Last 30 days'],['all','All time']]) {
        const node = button(label, () => { period = key; limit = 50; renderHistory(); });
        node.setAttribute('aria-pressed', String(period === key)); periods.append(node);
      }
      const refresh = button('Refresh', () => load()); refresh.disabled = busy || loading || !!pending;
      controls.append(periods, refresh);
      const summary = Logic.summarize(entries, { today: today(), period });
      const stats = el('div', 'laptop-stats');
      for (const [label, value] of [['Logged', Logic.formatMinutes(summary.totalMinutes)], ['Daily average', Logic.formatMinutes(Math.round(summary.averageMinutes))], ['Days you logged time', `${summary.activeDays} / ${summary.totalDays}`], ['12-hour days', `${summary.goalDays} / ${summary.totalDays}`]]) {
        const stat = el('div'); stat.append(el('span', '', label), el('strong', '', value)); stats.append(stat);
      }
      history.append(controls, stats, el('p', 'laptop-method', `${summary.firstDate} — ${summary.lastDate} · zero-minute days stay visible from your first entry.`));
      const chartBox = el('div', 'laptop-chart');
      const canvas = el('canvas'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Daily laptop minutes compared with the 12-hour goal');
      chartBox.append(canvas); history.append(chartBox);
      const tableDetails = el('details', 'laptop-daily-table');
      tableDetails.append(el('summary', '', 'See daily totals as a table'));
      const table = el('table');
      const header = el('tr'); ['Day','Logged','Goal'].forEach(text => header.append(el('th', '', text)));
      const thead = el('thead'); thead.append(header); table.append(thead);
      const tbody = el('tbody');
      summary.days.slice().reverse().forEach(day => {
        const row = el('tr'); row.append(el('td', '', day.date), el('td', '', Logic.formatMinutes(day.minutes)), el('td', '', day.minutes >= Logic.GOAL_MINUTES ? 'Reached ✓' : `${Math.round(day.minutes / Logic.GOAL_MINUTES * 100)}%`)); tbody.append(row);
      });
      table.append(tbody); tableDetails.append(table); history.append(tableDetails);
      if (win.Chart) {
        try {
        chart = new win.Chart(canvas, {
          type: 'bar', data: { labels: summary.days.map(day => day.date), datasets: [
            { label: 'Logged time', data: summary.days.map(day => day.minutes), backgroundColor: summary.days.map(day => day.minutes >= Logic.GOAL_MINUTES ? '#5f9872' : '#c0376a'), borderRadius: 5 },
            { type: 'line', label: '12-hour goal', data: summary.days.map(() => Logic.GOAL_MINUTES), borderColor: '#8c52d9', borderDash: [6,5], borderWidth: 2, pointRadius: 0 },
          ] }, options: { responsive: true, maintainAspectRatio: false, animation: false,
            scales: { x: { ticks: { maxTicksLimit: 12 } }, y: { beginAtZero: true, suggestedMax: Logic.GOAL_MINUTES, ticks: { stepSize: 120, callback: value => Logic.formatMinutes(value) } } },
            plugins: { tooltip: { callbacks: { label: item => `${item.dataset.label}: ${Logic.formatMinutes(item.parsed.y)}` } } },
          },
        });
        } catch {
          destroyChart(); chartBox.remove(); tableDetails.open = true;
        }
      } else { chartBox.remove(); tableDetails.open = true; }
      const logHead = el('div', 'laptop-history-controls');
      logHead.append(el('h3', '', 'Laptop log'), button('＋ Log time', () => editEntry(), 'btn primary small'));
      const dateLabel = el('label', '', 'Filter by day ');
      const dateInput = el('input'); dateInput.type = 'date'; dateInput.value = filterDate; dateInput.max = today();
      dateInput.addEventListener('change', () => { filterDate = dateInput.value; limit = 50; renderHistory(); });
      dateLabel.append(dateInput); logHead.append(dateLabel);
      if (filterDate) logHead.append(button('Clear day filter', () => { filterDate = ''; renderHistory(); }));
      history.append(logHead);
      const visible = entries.filter(entry => entry.date >= summary.firstDate && entry.date <= summary.lastDate && (!filterDate || entry.date === filterDate))
        .sort((a,b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
      if (!visible.length) history.append(el('p', 'laptop-method', 'No entries in this range. Every new block starts here.'));
      visible.slice(0, limit).forEach(entry => {
        const row = el('article', 'laptop-entry');
        const info = el('div'); info.append(el('strong', '', Logic.formatMinutes(entry.minutes)), el('span', 'laptop-entry-date', entry.date));
        if (entry.sourceFocusSessionId) info.append(el('span', 'laptop-source', 'From Focus · copied once'));
        if (entry.note) info.append(el('p', '', entry.note));
        const actions = el('div', 'laptop-actions');
        actions.append(button('Edit', () => editEntry(entry)), button('Delete', () => {
          if (win.confirm(`Delete this ${Logic.formatMinutes(entry.minutes)} entry from ${entry.date}? Its time will be removed from your totals.`)) {
            perform({ url: `/api/laptop-time/${entry.id}`, method: 'DELETE', body: { revision: entry.revision }, id: entry.id });
          }
        }, 'btn danger-ghost small'));
        actions.querySelectorAll('button').forEach(node => { node.disabled = busy || loading || !!pending; });
        row.append(info, actions); history.append(row);
      });
      if (visible.length > limit) history.append(button(`Show more (${visible.length - limit} remaining)`, () => { limit += 50; renderHistory(); }));
    }

    const timer = win.setInterval(() => { if (active && loaded && today() !== lastDay) render(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (active && !document.hidden && !pending) load(); });
    win.addEventListener('storage', event => { if (demo && active && event.key === DEMO_KEY && !pending) load(); });
    win.addEventListener('pagehide', event => { if (!event.persisted) win.clearInterval(timer); destroyChart(); closeDialog(); });
    win.addEventListener('pageshow', event => { if (event.persisted && active && !pending) load(); });
    render();
    function focusStatus(id) {
      const key = String(id);
      const state = pending?.url.endsWith('/from-focus') && String(pending.body.focusSessionId) === key
        ? 'pending' : focusImports.get(key) || 'available';
      return { state, disabled: state !== 'available' || !loaded || loading || busy || !!pending };
    }
    async function countFocusSession(session) {
      if (!active) active = true;
      if (!loaded) await load();
      const status = focusStatus(session?.id);
      if (status.state === 'counted') return { ok: true, alreadyCounted: true };
      if (status.state === 'removed') return { ok: false, error: 'This session was removed from your laptop log. Add a manual entry if you want to count it again.' };
      if (status.disabled) return { ok: false, pending: !!pending, error: pending ? 'Resolve the pending laptop save before adding another entry. Open your laptop tracker to retry.' : 'Laptop time is still loading. Try again in a moment.' };
      if (session?.status !== 'finished' || !Number.isFinite(Number(session.elapsedSeconds)) || Number(session.elapsedSeconds) < 60) {
        return { ok: false, error: 'Finish and save at least one complete minute of Focus time first.' };
      }
      return perform({ url: '/api/laptop-time/from-focus', method: 'POST', body: { focusSessionId: String(session.id), timeZone: zone() } });
    }
    return {
      open() { active = true; return load(); },
      async showPattern() { patternOpen = true; active = true; render(); patternHeading.focus(); if (!loaded) await load(); },
      hidePattern() { patternOpen = false; destroyChart(); },
      countFocusSession,
      focusStatus,
      close() { active = false; generation++; busy = false; loading = false; pending = null; loaded = false; entries = []; focusImports.clear(); destroyChart(); closeDialog(); history.replaceChildren(); render(); },
      resetDemo() { demoStore?.reset(); },
    };
  }
  return { mount, createDemoStore, DEMO_KEY };
}));
