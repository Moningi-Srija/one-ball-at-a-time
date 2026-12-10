(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./daily-growth-logic') : root.DailyGrowthLogic);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DailyGrowthUI = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Logic) {
  'use strict';

  const DEMO_KEY = 'one-ball-daily-growth-demo-v1';
  const DRAFT_KEY = 'one-ball-daily-growth-draft-v1';
  const fail = (status, message, payload = {}) => Object.assign(new Error(message), { status, payload });
  const checked = result => {
    if (!result.ok) throw fail(400, result.error);
    return result.value;
  };
  const singleLine = text => Array.from(String(text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' '))
    .slice(0, Logic.MAX_LENGTH).join('');

  function createDemoStore(storage, now = () => new Date()) {
    function read() {
      try {
        const raw = storage.getItem(DEMO_KEY);
        if (!raw) return [];
        return checked(Logic.validateEntries(JSON.parse(raw).entries));
      } catch (_) {
        throw new Error('Your demo reflections could not be read. Nothing has been overwritten.');
      }
    }
    async function request(url, { method = 'GET', body } = {}) {
      const entries = read();
      if (url === '/api/daily-growth' && method === 'GET') return { entries };
      const match = /^\/api\/daily-growth\/(\d{4}-\d{2}-\d{2})$/.exec(url);
      if (method !== 'PUT' || !match) throw fail(400, 'Unsupported reflection action.');
      const value = checked(Logic.validateSave(match[1], body, now()));
      const previous = entries.find(entry => entry.date === value.date);
      if (previous && previous.improved === value.improved && previous.nextStep === value.nextStep
        && previous.timeZone === value.timeZone) return { entry: { ...previous } };
      if ((previous && previous.revision !== value.revision) || (!previous && value.revision !== null)) {
        throw fail(409, 'This day changed elsewhere. Your draft is still here.', { error: 'daily_growth_conflict', entry: previous || null });
      }
      if (!previous && entries.length >= Logic.MAX_ENTRIES) throw fail(409, 'Your reflection history is full.', { error: 'daily_growth_limit' });
      const timestamp = now().toISOString();
      const entry = { ...value, revision: previous ? previous.revision + 1 : 0,
        createdAt: previous ? previous.createdAt : timestamp, updatedAt: timestamp };
      const next = entries.filter(item => item.date !== entry.date).concat(entry)
        .sort((a, b) => b.date.localeCompare(a.date));
      try { storage.setItem(DEMO_KEY, JSON.stringify({ entries: next })); }
      catch (_) { throw new Error('This browser could not save your demo reflection. Your draft is still here.'); }
      return { entry: { ...entry } };
    }
    return { request, reset: () => storage.removeItem(DEMO_KEY) };
  }

  function mount({ document, demo = false, request, toast = () => {}, onUnauthorized = () => {},
    now = () => new Date(), timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) {
    const root = document.getElementById('dailyGrowth');
    if (!root) return { open: async () => {}, close() {}, resetDemo: async () => {}, tick() {} };
    const win = document.defaultView;
    const demoStore = demo ? createDemoStore({
      getItem: key => win.localStorage.getItem(key),
      setItem: (key, value) => win.localStorage.setItem(key, value),
      removeItem: key => win.localStorage.removeItem(key),
    }, now) : null;
    const api = demo ? demoStore.request : request;
    let entries = [], drafts = new Map(), active = false, loaded = false, loading = false, busy = false;
    let generation = 0, selectedDate = '', lastToday = '', errorText = '', conflict = false;
    let dialog = null, historyLimit = 20, draftWarning = '', restored = false;
    const draftKey = `${DRAFT_KEY}-${demo ? 'demo' : 'private'}`;
    const today = () => Logic.localDateKey(now(), timeZone());
    const el = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const button = (text, action, cls = 'btn ghost small') => {
      const node = el('button', cls, text); node.type = 'button';
      node.addEventListener('click', action); return node;
    };
    const dateLabel = date => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })
      .format(new Date(`${date}T12:00:00Z`));
    const storedEntry = date => entries.find(entry => entry.date === date);
    const makeDraft = date => {
      const entry = storedEntry(date);
      return { improved: entry?.improved || '', nextStep: entry?.nextStep || '',
        revision: entry?.revision ?? null, timeZone: entry?.timeZone || timeZone(), dirty: false };
    };
    const draftFor = date => {
      if (!drafts.has(date)) drafts.set(date, makeDraft(date));
      return drafts.get(date);
    };
    function persistDrafts() {
      try {
        const unsaved = [...drafts].filter(([, draft]) => draft.dirty);
        if (unsaved.length) win.sessionStorage.setItem(draftKey, JSON.stringify({ selectedDate, drafts: unsaved }));
        else win.sessionStorage.removeItem(draftKey);
        draftWarning = '';
      } catch (_) {
        draftWarning = 'This browser cannot keep an unsaved draft through a reload. Keep this page open until you save.';
      }
    }
    function restoreDrafts() {
      if (restored) return;
      restored = true;
      try {
        const raw = win.sessionStorage.getItem(draftKey);
        if (!raw) return;
        const state = JSON.parse(raw);
        if (!Array.isArray(state.drafts) || state.drafts.length > Logic.MAX_ENTRIES) throw new Error('Invalid drafts.');
        const restoredDrafts = new Map();
        for (const item of state.drafts) {
          if (!Array.isArray(item) || item.length !== 2) throw new Error('Invalid draft.');
          const [day, draft] = item;
          if (!draft || typeof draft.improved !== 'string' || typeof draft.nextStep !== 'string'
            || singleLine(draft.improved) !== draft.improved || singleLine(draft.nextStep) !== draft.nextStep
            || restoredDrafts.has(day)) throw new Error('Invalid draft.');
          checked(Logic.validateSave(day, { improved: draft.improved.trim() ? draft.improved : 'Draft',
            nextStep: draft.nextStep, timeZone: draft.timeZone, revision: draft.revision }, now()));
          restoredDrafts.set(day, { improved: draft.improved, nextStep: draft.nextStep,
            timeZone: draft.timeZone, revision: draft.revision, dirty: true });
        }
        drafts = restoredDrafts;
        if (drafts.has(state.selectedDate)) selectedDate = state.selectedDate;
      } catch (_) {
        draftWarning = 'An unsaved draft could not be restored in this browser. Your saved reflections are unaffected.';
      }
    }

    root.classList.add('daily-growth-card');
    root.hidden = true;
    const title = el('h2', '', 'My 1%'); title.id = 'dailyGrowthTitle';
    root.setAttribute('aria-labelledby', title.id);
    const date = el('p', 'daily-growth-date');
    const copy = el('div'); copy.append(title, date);
    const past = button('Past days', showHistory, 'btn ghost small daily-growth-history-button');
    const header = el('div', 'daily-growth-header'); header.append(copy, past);
    const subtitle = el('p', 'daily-growth-subtitle', 'One line for what got a little better. One small step for tomorrow.');
    const yesterday = el('p', 'daily-growth-yesterday');
    const form = el('form', 'daily-growth-form');
    const fields = {};
    for (const [name, label, placeholder] of [
      ['improved', 'Today, I improved…', 'Something I learned, tried, or did a little better'],
      ['nextStep', 'Tomorrow, one small step… (optional)', 'One thing I want to try next'],
    ]) {
      const row = el('div', 'daily-growth-field');
      const labelNode = el('label', '', label); labelNode.htmlFor = `dailyGrowth-${name}`;
      const input = el('input'); input.type = 'text'; input.id = labelNode.htmlFor;
      input.name = name; input.maxLength = Logic.MAX_LENGTH * 2;
      input.placeholder = placeholder; input.autocomplete = 'off';
      input.required = name === 'improved';
      const counter = el('span', 'daily-growth-counter'); counter.id = `${input.id}-count`;
      input.setAttribute('aria-describedby', counter.id);
      fields[name] = { input, counter, label: labelNode };
      input.addEventListener('input', () => {
        input.value = singleLine(input.value);
        const draft = draftFor(selectedDate); draft[name] = input.value;
        draft.dirty = true;
        persistDrafts();
        if (!conflict) errorText = '';
        renderState();
      });
      input.addEventListener('paste', event => {
        const pasted = event.clipboardData?.getData('text/plain');
        if (pasted == null) return;
        event.preventDefault();
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const prefix = input.value.slice(0, start);
        const insertion = pasted.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
        input.value = singleLine(prefix + insertion + input.value.slice(end));
        const draft = draftFor(selectedDate); draft[name] = input.value; draft.dirty = true;
        persistDrafts();
        if (!conflict) errorText = '';
        renderState();
        const caret = Math.min(input.value.length, (prefix + insertion).length);
        if (input.setSelectionRange) input.setSelectionRange(caret, caret);
      });
      row.append(labelNode, input, counter); form.append(row);
    }
    const save = el('button', 'btn primary', 'Save today’s 1%'); save.type = 'submit';
    const back = button('Back to today', () => selectDay(today()));
    const actions = el('div', 'daily-growth-actions'); actions.append(save, back);
    form.append(actions);
    form.addEventListener('submit', event => { event.preventDefault(); return saveDraft(); });
    const status = el('p', 'daily-growth-status'); status.setAttribute('role', 'status');
    const recovery = el('div', 'daily-growth-recovery');
    root.append(header, subtitle, yesterday, form, status, recovery);

    function renderState() {
      if (!selectedDate) return;
      const draft = draftFor(selectedDate), current = selectedDate === today();
      date.textContent = `${current ? 'Today' : 'Editing'} · ${dateLabel(selectedDate)}`;
      fields.improved.label.textContent = current ? 'Today, I improved…' : 'That day, I improved…';
      fields.nextStep.label.textContent = current ? 'Tomorrow, one small step… (optional)' : 'The next day, one small step… (optional)';
      for (const [name, field] of Object.entries(fields)) {
        field.counter.textContent = `${Logic.textLength(draft[name])} / ${Logic.MAX_LENGTH}`;
        field.input.disabled = busy || loading;
      }
      save.textContent = busy ? 'Saving…' : draft.revision !== null ? 'Save changes' : current ? 'Save today’s 1%' : 'Save this day’s 1%';
      save.disabled = busy || loading || !loaded || conflict || !draft.improved.trim();
      back.hidden = current; back.disabled = busy || loading;
      past.disabled = busy || loading || !loaded;
      const previousDate = new Date(`${selectedDate}T12:00:00Z`);
      previousDate.setUTCDate(previousDate.getUTCDate() - 1);
      const previous = storedEntry(previousDate.toISOString().slice(0, 10));
      yesterday.hidden = !previous?.nextStep;
      yesterday.textContent = previous?.nextStep ? `${current ? 'Yesterday’s' : 'The previous day’s'} next step: ${previous.nextStep}` : '';
      const message = errorText || (loading ? 'Loading your reflections…' : draft.dirty ? 'Not saved yet.' : draft.revision !== null ? 'Saved. You can edit this line anytime.' : 'Small counts. No essay needed.');
      status.textContent = [message, draftWarning].filter(Boolean).join(' ');
      status.classList.toggle('is-error', Boolean(errorText || draftWarning));
      recovery.replaceChildren();
      if (conflict) recovery.append(button('Load saved version (replaces draft)', () => refresh(true)));
      else if (!loaded && errorText) recovery.append(button('Try loading again', () => refresh()));
    }
    function showDraft() {
      const draft = draftFor(selectedDate);
      for (const [name, field] of Object.entries(fields)) field.input.value = draft[name];
      renderState();
    }
    function selectDay(day) {
      if (busy || loading) return;
      selectedDate = day; errorText = ''; conflict = false;
      persistDrafts();
      closeHistory(); showDraft(); fields.improved.input.focus();
    }
    function unauthorized(error) {
      if (error.status !== 401) return false;
      close(); onUnauthorized(); return true;
    }
    async function refresh(replaceDraft = false) {
      if (!active || loading || busy) return;
      const epoch = generation, chosen = selectedDate;
      loading = true; renderState();
      try {
        const result = await api('/api/daily-growth');
        if (!active || epoch !== generation) return;
        entries = checked(Logic.validateEntries(result.entries));
        for (const [key, draft] of drafts) if (!draft.dirty) drafts.set(key, makeDraft(key));
        if (replaceDraft) drafts.set(chosen, makeDraft(chosen));
        if (replaceDraft) persistDrafts();
        loaded = true;
        if (replaceDraft || !conflict) { errorText = ''; conflict = false; }
      } catch (error) {
        if (!active || epoch !== generation || unauthorized(error)) return;
        errorText = error.message || 'Your reflections could not be loaded. Your draft is still here.';
      } finally {
        if (active && epoch === generation) { loading = false; showDraft(); renderHistory(); }
      }
    }
    async function saveDraft() {
      if (!active || !loaded || busy || loading || conflict) return;
      const chosen = selectedDate, draft = draftFor(chosen);
      const body = { improved: draft.improved, nextStep: draft.nextStep, timeZone: draft.timeZone, revision: draft.revision };
      const validation = Logic.validateSave(chosen, body, now());
      if (!validation.ok) { errorText = validation.error; renderState(); return; }
      const epoch = generation;
      busy = true; errorText = ''; renderState();
      try {
        const result = await api(`/api/daily-growth/${chosen}`, { method: 'PUT', body });
        if (!active || epoch !== generation) return;
        const entry = checked(Logic.validateEntries([result.entry]))[0];
        if (entry.date !== chosen) throw new Error('The saved day could not be verified. Your draft is still here.');
        entries = entries.filter(item => item.date !== chosen).concat(entry).sort((a, b) => b.date.localeCompare(a.date));
        drafts.set(chosen, makeDraft(chosen));
        persistDrafts();
        toast('Your 1% is saved. Small counts.');
      } catch (error) {
        if (!active || epoch !== generation || unauthorized(error)) return;
        conflict = error.status === 409 && (error.payload?.error === 'daily_growth_conflict'
          || Object.prototype.hasOwnProperty.call(error.payload || {}, 'entry'));
        errorText = conflict ? 'This day changed elsewhere. Your draft is still here. Load the saved version before editing again.'
          : `Save not confirmed. Your draft is still here. ${error.message || 'Please try again.'}`;
      } finally {
        if (active && epoch === generation) { busy = false; showDraft(); renderHistory(); }
      }
    }
    function closeHistory() {
      if (!dialog) return;
      if (dialog.open && dialog.close) dialog.close();
      dialog.remove(); dialog = null;
    }
    function showHistory() {
      if (!active || busy || loading || !loaded) return;
      closeHistory(); historyLimit = 20;
      dialog = el('dialog', 'daily-growth-dialog');
      dialog.setAttribute('aria-labelledby', 'dailyGrowthHistoryTitle');
      dialog.addEventListener('cancel', event => { event.preventDefault(); closeHistory(); past.focus(); });
      document.body.append(dialog); renderHistory();
      if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    }
    function renderHistory() {
      if (!dialog) return;
      const title = el('h2', '', 'My past 1%'); title.id = 'dailyGrowthHistoryTitle';
      const header = el('div', 'daily-growth-dialog-header');
      header.append(title, button('Close', () => { closeHistory(); past.focus(); }));
      const list = el('div', 'daily-growth-history');
      const sorted = entries.filter(entry => entry.date < today()).sort((a, b) => b.date.localeCompare(a.date));
      if (!sorted.length) list.append(el('p', '', 'Your past days will live here. One small line at a time.'));
      for (const entry of sorted.slice(0, historyLimit)) {
        const article = el('article', 'daily-growth-entry');
        const date = el('time', '', dateLabel(entry.date)); date.dateTime = entry.date;
        const edit = button('Edit', () => selectDay(entry.date));
        edit.setAttribute('aria-label', `Edit ${dateLabel(entry.date)}`);
        article.append(date, el('p', 'daily-growth-entry-improved', entry.improved));
        if (entry.nextStep) article.append(el('p', 'daily-growth-entry-next', `Next step: ${entry.nextStep}`));
        article.append(edit); list.append(article);
      }
      const footer = el('div', 'daily-growth-history-footer');
      if (sorted.length > historyLimit) footer.append(button('More days', () => { historyLimit += 20; renderHistory(); }));
      dialog.replaceChildren(header, list, footer);
    }
    async function open() {
      active = true; root.hidden = false;
      restoreDrafts();
      if (!selectedDate) { selectedDate = today(); lastToday = selectedDate; }
      if (!lastToday) lastToday = today();
      tick(); showDraft();
      await refresh();
    }
    function close() {
      active = false; generation++; loaded = false; loading = false; busy = false;
      entries = []; drafts.clear(); selectedDate = ''; lastToday = ''; errorText = ''; conflict = false;
      restored = false; draftWarning = '';
      try { win.sessionStorage.removeItem(draftKey); }
      catch (_) { toast('This browser could not clear its unsaved reflection draft. Close the browser tab to clear this session.'); }
      closeHistory(); root.hidden = true;
      for (const field of Object.values(fields)) { field.input.value = ''; field.counter.textContent = ''; }
      yesterday.textContent = ''; date.textContent = ''; status.textContent = ''; recovery.replaceChildren();
    }
    function tick() {
      if (!active) return;
      const current = today();
      if (lastToday !== current) {
        if (selectedDate === lastToday && !draftFor(selectedDate).dirty && !busy) selectedDate = current;
        lastToday = current; showDraft(); renderHistory();
      }
    }
    async function resetDemo() {
      if (!demoStore) return;
      try { demoStore.reset(); }
      catch (_) { errorText = 'This browser could not reset demo reflections. Nothing was discarded.'; renderState(); return; }
      const wasActive = active; close(); if (wasActive) await open();
    }
    return { open, close, resetDemo, tick };
  }
  return { mount, createDemoStore, singleLine, DEMO_KEY };
}));
