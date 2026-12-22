(function (root) {
  'use strict';
  const L = root.DayPlanLogic, C = root.GoalCalendarLogic;
  const DEMO_KEY = 'one-ball-day-plan-demo-v1';
  function mount({ document: doc, demo, request, toast, getState, startFocus, onUnauthorized }) {
    const host = doc.getElementById('dayPlan');
    const month = doc.getElementById('goalMonthView');
    const win = doc.defaultView;
    let plan = null, date = '', view = 'month', busy = false, generation = 0, error = '', opened = false, dialog = null;
    let remindersDirty = false, reminderDetailsOpen = false, pendingDayLink = null;
    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const today = () => C.dateKeyInTimeZone(new Date(), plan?.timeZone || zone());
    const el = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    function button(text, fn, cls = 'btn ghost') { const b = el('button', cls, text); b.type = 'button'; b.disabled = busy; b.addEventListener('click', fn); return b; }
    function field(parent, label, type, value, attrs = {}) {
      const wrap = el('label', 'dp-field', label), input = el('input');
      input.type = type; input.value = value;
      Object.entries(attrs).forEach(([k, v]) => input.setAttribute(k, String(v)));
      wrap.append(input); parent.append(wrap); return input;
    }
    function native(action) {
      try {
        if (!demo && typeof win.oneBallPlanner?.postMessage === 'function') win.oneBallPlanner.postMessage(JSON.stringify({ action }));
      } catch { /* Native availability must never turn a confirmed web save into a failure. */ }
    }
    function seed() {
      const p = L.defaults(zone()), day = C.dateKeyInTimeZone(new Date(), p.timeZone);
      p.blocks = [['One CP problem, start to finish', 19 * 60, 40, 'empire_building'], ['A walk and some fresh air', 19 * 60 + 40, 20, 'glow_up']]
        .map(([title, startMinute, durationMinutes, category]) => ({ id: win.crypto.randomUUID(), date: day, title, startMinute, durationMinutes, category, sourceType: 'custom', sourceId: null, completed: false }));
      return p;
    }
    async function load() {
      if (busy || dialog?.open || remindersDirty) return;
      const ticket = ++generation; busy = true; error = ''; render();
      try {
        let value;
        if (demo) { const raw = win.localStorage.getItem(DEMO_KEY); value = raw ? JSON.parse(raw) : seed(); }
        else value = (await request('/api/day-plan')).plan || L.defaults(zone());
        const checked = L.validate(value);
        if (!checked.ok) throw new Error('The saved plan could not be read. Nothing has been replaced.');
        if (ticket !== generation) return;
        plan = checked.value; date ||= today();
        if (pendingDayLink) {
          const link = pendingDayLink; pendingDayLink = null;
          date = plan.blocks.find(b => b.id === link.blockId)?.date || (L.validDate(link.day) ? link.day : today());
        }
      } catch (e) {
        if (ticket !== generation) return;
        if (e.status === 401) { onUnauthorized(); return; }
        error = e.message;
      } finally { if (ticket === generation) { busy = false; render(); } }
    }
    async function save(next) {
      if (busy || !plan) return false;
      const checked = L.validate(next);
      if (!checked.ok) { toast(checked.error); return false; }
      const ticket = ++generation; busy = true; error = ''; render();
      if (dialog?.open) dialog.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        let saved;
        if (demo) {
          const raw = win.localStorage.getItem(DEMO_KEY);
          if (raw && JSON.parse(raw).revision !== plan.revision) throw Object.assign(new Error('Your demo changed in another tab. Try again using the latest plan.'), { status: 409, payload: { plan: JSON.parse(raw) } });
          saved = { ...checked.value, revision: plan.revision + 1 };
          win.localStorage.setItem(DEMO_KEY, JSON.stringify(saved));
        } else saved = (await request('/api/day-plan', { method: 'PUT', body: checked.value })).plan;
        const result = L.validate(saved);
        if (!result.ok) throw new Error('The server did not confirm this plan. Please reload before retrying.');
        if (ticket !== generation) return false;
        plan = result.value; remindersDirty = false; native('sync'); return true;
      } catch (e) {
        if (ticket !== generation) return false;
        if (e.status === 401) { onUnauthorized(); return false; }
        if (e.status === 409 && L.validate(e.payload?.plan).ok) {
          plan = e.payload.plan; remindersDirty = false; dialog?.close();
        }
        error = e.message; toast(error); return false;
      } finally {
        if (ticket === generation) {
          busy = false; render();
          if (dialog?.open) dialog.querySelectorAll('button').forEach(b => { b.disabled = false; });
        }
      }
    }
    function setView(next) {
      view = next;
      month.hidden = next !== 'month'; host.hidden = next !== 'day';
      doc.querySelectorAll('[data-goal-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.goalView === next)));
      if (next === 'day') { opened = true; if (!plan) void load(); else render(); }
    }
    doc.querySelectorAll('[data-goal-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.goalView)));

    function render() {
      host.replaceChildren();
      if (error) { const alert = el('p', 'dp-error', error); alert.setAttribute('role', 'alert'); host.append(alert, button('Reload latest plan', load)); }
      if (!plan) { host.append(el('p', 'dp-help', busy ? 'Opening your day…' : 'Your day plan will appear here.')); return; }
      const state = getState(), blocks = plan.blocks.filter(b => b.date === date).map(b => L.resolve(b, state));
      const hero = el('div', 'dp-hero');
      const copy = el('div'); copy.append(el('p', 'dp-kicker', 'PENCIL IT IN · MOVE IT ANYTIME'), el('h3', '', 'Make room for what matters.'), el('p', 'dp-help', 'One task, one sitting. Your plan can change with your day.'));
      hero.append(copy, button('+ Time block', () => edit(), 'btn primary')); host.append(hero);
      const toolbar = el('div', 'dp-toolbar');
      const previous = button('←', () => { date = C.addDays(date, -1); render(); }); previous.setAttribute('aria-label', 'Previous day');
      const next = button('→', () => { date = C.addDays(date, 1); render(); }); next.setAttribute('aria-label', 'Next day');
      const dateInput = field(toolbar, 'Your day', 'date', date, { min: '2000-01-01', max: '2100-12-31' });
      dateInput.addEventListener('change', () => { if (L.validDate(dateInput.value)) { date = dateInput.value; render(); } });
      toolbar.prepend(previous); toolbar.append(next, button('Today', () => { date = today(); render(); }));
      host.append(toolbar);
      const done = blocks.filter(b => b.completed).length, mins = blocks.reduce((sum, b) => sum + b.durationMinutes, 0);
      host.append(el('p', 'dp-summary', `${blocks.length} blocks · ${mins} minutes planned · ${done} checked off · ${plan.timeZone}`));
      host.append(el('p', 'dp-help', 'Drag a block to move it (5-minute steps), or tap Edit to change its time, date or length. Overlaps are allowed.'));
      const scroll = el('div', 'dp-timeline-scroll'); scroll.setAttribute('aria-label', 'Day timeline');
      const timeline = el('div', 'dp-timeline');
      for (let hour = 0; hour < 24; hour++) {
        const row = el('div', 'dp-hour'); row.style.top = `${hour * 120}px`;
        row.append(el('span', '', `${String(hour).padStart(2, '0')}:00`)); timeline.append(row);
      }
      for (const b of L.layout(blocks)) {
        const card = el('div', `dp-block${b.completed ? ' is-done' : ''}${b.durationMinutes < 25 ? ' is-short' : ''}`);
        card.style.top = `${b.startMinute * 2}px`; card.style.height = `${b.durationMinutes * 2 - 2}px`;
        card.style.left = `calc(58px + (100% - 66px) * ${b.column / b.columns})`;
        card.style.width = `calc((100% - 66px) / ${b.columns} - 5px)`;
        const handle = button(`${L.time(b.startMinute)} · ${b.title}`, () => edit(b.id), 'dp-block-handle');
        handle.setAttribute('aria-label', `Edit ${b.title}, ${L.time(b.startMinute)} for ${b.durationMinutes} minutes`);
        handle.title = 'Drag to move · click to edit';
        card.append(handle);
        if (b.durationMinutes >= 25) card.append(el('span', 'dp-block-time', `${L.time(b.startMinute)}–${L.time(b.startMinute + b.durationMinutes)}${b.completed ? ' · Done' : ''}`));
        drag(handle, card, b); timeline.append(card);
      }
      if (date === today()) {
        const now = el('div', 'dp-now'); now.style.top = `${L.minuteInZone(Date.now(), plan.timeZone) * 2}px`; now.append(el('span', '', 'NOW')); timeline.append(now);
      }
      scroll.append(timeline); host.append(scroll);
      const first = blocks.length ? Math.min(...blocks.map(b => b.startMinute)) : 8 * 60;
      scroll.scrollTop = Math.max(0, first * 2 - 45);
      const agenda = el('div', 'dp-agenda'); agenda.append(el('h4', '', 'Your blocks, at a glance'));
      if (!blocks.length) agenda.append(el('p', 'dp-help', 'A little room to begin. Add a Top 5 task, a study goal, or a simple block of your own.'));
      for (const b of [...blocks].sort((a, b) => a.startMinute - b.startMinute)) {
        const item = el('article', `dp-agenda-card${b.completed ? ' is-done' : ''}`), content = el('div');
        content.append(el('p', 'dp-kicker', `${L.time(b.startMinute)} — ${L.time(b.startMinute + b.durationMinutes)} · ${b.durationMinutes} MIN`), el('h4', '', b.title));
        if (b.unavailable) content.append(el('p', 'dp-help', 'The linked task was removed. Edit to choose another; reminders are paused.'));
        else if (b.completed) content.append(el('p', 'dp-help', 'Checked off ✓'));
        const actions = el('div', 'dp-actions');
        actions.append(button('Edit', () => edit(b.id)));
        if (!b.completed && !b.unavailable) actions.append(button('Start Focus', () => startFocus(b), 'btn primary'));
        // Linked task completion is owned by its original flow, never silently changed here.
        const raw = plan.blocks.find(item => item.id === b.id);
        const sourceDone = L.resolve({ ...raw, completed: false }, state).completed;
        if (!sourceDone) actions.append(button(raw.completed ? 'Reopen block' : 'Block done', async () => { if (await save({ ...plan, blocks: plan.blocks.map(v => v.id === b.id ? { ...v, completed: !v.completed } : v) })) toast(raw.completed ? 'Block reopened.' : 'Block checked off. Your task log is unchanged.'); }));
        item.append(content, actions); agenda.append(item);
      }
      host.append(agenda); renderReminders();
    }
    function drag(handle, card, block) {
      let gesture = null, suppressClick = false;
      handle.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; } }, true);
      handle.addEventListener('pointerdown', e => {
        if (busy || e.button !== 0) return;
        gesture = { y: e.clientY, start: block.startMinute, moved: false, scroll: card.parentElement.parentElement.scrollTop };
        handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener('pointermove', e => {
        if (!gesture) return;
        const delta = e.clientY - gesture.y + card.parentElement.parentElement.scrollTop - gesture.scroll;
        if (Math.abs(delta) < 8 && !gesture.moved) return;
        gesture.moved = true;
        gesture.start = Math.max(0, Math.min(1440 - block.durationMinutes, Math.round((block.startMinute + delta / 2) / 5) * 5));
        card.style.top = `${gesture.start * 2}px`; card.classList.add('is-dragging');
        handle.textContent = `${L.time(gesture.start)} · ${block.title}`;
      });
      handle.addEventListener('pointerup', async () => {
        if (!gesture) return;
        const moved = gesture; gesture = null; card.classList.remove('is-dragging');
        if (!moved.moved) return;
        suppressClick = true;
        if (await save({ ...plan, blocks: plan.blocks.map(b => b.id === block.id ? { ...b, startMinute: moved.start } : b) })) toast(`Moved to ${L.time(moved.start)}. Your Focus history is unchanged.`);
      });
      handle.addEventListener('pointercancel', () => { gesture = null; render(); });
    }
    function makeDialog(title) {
      dialog?.remove(); dialog = el('dialog', 'dp-dialog');
      const heading = el('h3', '', title); heading.id = 'dpDialogTitle'; dialog.setAttribute('aria-labelledby', heading.id); dialog.append(heading);
      dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
      doc.body.append(dialog); return dialog;
    }
    function edit(id) {
      if (!plan || busy) return;
      const existing = plan.blocks.find(b => b.id === id);
      const modal = makeDialog(existing ? 'Reshape this block' : 'A little room for one thing');
      modal.append(el('p', 'dp-help', 'Choose something you can finish in one sitting.'));
      const form = el('form', 'dp-form');
      const sourceWrap = el('label', 'dp-field', 'Use an existing task or goal'), source = el('select');
      source.append(new Option('My own time block', 'custom'));
      const sources = new Map();
      const state = getState();
      for (const [type, items] of [['task', state.active || []], ['goal', (state.goalCalendar?.goals || []).filter(g => g.date === (existing?.date || date) && !g.completed)]]) {
        for (const item of items) { const key = `${type}:${item.id}`; sources.set(key, { ...item, type }); source.append(new Option(`${type === 'task' ? 'Top 5' : 'Study goal'} · ${item.title}`, key)); }
      }
      if (existing && existing.sourceType !== 'custom' && !sources.has(`${existing.sourceType}:${existing.sourceId}`)) {
        const key = `${existing.sourceType}:${existing.sourceId}`;
        sources.set(key, { id: existing.sourceId, title: existing.title, category: existing.category, type: existing.sourceType }); source.append(new Option(`Linked · ${existing.title}`, key));
      }
      source.value = existing?.sourceType && existing.sourceType !== 'custom' ? `${existing.sourceType}:${existing.sourceId}` : 'custom';
      sourceWrap.append(source); form.append(sourceWrap);
      const title = field(form, 'What will you do?', 'text', existing?.title || '', { required: true, maxlength: 160 });
      const row = el('div', 'dp-form-row'); form.append(row);
      const day = field(row, 'Date', 'date', existing?.date || date, { required: true, min: '2000-01-01', max: '2100-12-31' });
      const start = field(row, 'Start time', 'time', L.time(existing?.startMinute ?? 19 * 60), { required: true });
      const duration = field(form, 'Length in minutes', 'number', existing?.durationMinutes || 30, { required: true, min: 5, max: 720, step: 1 });
      const updateSource = () => { const selected = sources.get(source.value); title.readOnly = !!selected; if (selected) title.value = selected.title; };
      source.addEventListener('change', updateSource); updateSource();
      const hint = el('p', 'dp-error'); hint.setAttribute('role', 'alert'); form.append(hint);
      const actions = el('div', 'dp-actions');
      if (existing) actions.append(button('Remove block', async () => {
        if (!win.confirm('Remove this time block? The original task and Focus history will stay.')) return;
        if (await save({ ...plan, blocks: plan.blocks.filter(b => b.id !== id) })) { modal.close(); toast('Time block removed; task and history kept.'); }
      }));
      actions.append(button('Cancel', () => modal.close()));
      const submit = el('button', 'btn primary', 'Save block'); submit.type = 'submit'; actions.append(submit); form.append(actions);
      form.addEventListener('submit', async e => {
        e.preventDefault(); if (busy) return;
        const [h, m] = start.value.split(':').map(Number), selected = sources.get(source.value);
        const b = { id: id || win.crypto.randomUUID(), date: day.value, startMinute: h * 60 + m, durationMinutes: Number(duration.value), title: title.value.trim(),
          sourceType: selected?.type || 'custom', sourceId: selected?.id || null, category: selected?.category || null, completed: existing?.completed || false };
        const candidate = { ...plan, blocks: existing ? plan.blocks.map(v => v.id === id ? b : v) : [...plan.blocks, b] };
        const checked = L.validate(candidate); if (!checked.ok) { hint.textContent = checked.error; return; }
        if (await save(candidate)) { date = b.date; modal.close(); render(); toast('Block saved. Move it whenever your day changes.'); }
        else hint.textContent = error;
      });
      modal.append(form); modal.showModal(); title.focus();
    }
    function renderReminders() {
      const details = el('details', 'dp-reminders'); details.open = reminderDetailsOpen;
      details.addEventListener('toggle', () => { reminderDetailsOpen = details.open; });
      details.append(el('summary', '', 'Phone reminders · gentle nudges, your rules'));
      const form = el('form', 'dp-form');
      form.addEventListener('input', () => { remindersDirty = true; });
      form.addEventListener('change', () => { remindersDirty = true; });
      const check = (text, value) => { const label = el('label', 'dp-check'), input = el('input'); input.type = 'checkbox'; input.checked = value; label.append(input, doc.createTextNode(text)); form.append(label); return input; };
      const upcoming = check('Remind me before a block', plan.reminders.upcoming);
      const leadLabel = el('label', 'dp-field', 'Heads-up time'), lead = el('select');
      [0, 5, 10, 15].forEach(n => lead.append(new Option(n ? `${n} minutes before` : 'At the start', String(n)))); lead.value = String(plan.reminders.leadMinutes); leadLabel.append(lead); form.append(leadLabel);
      const summary = check('One daily check-in for unfinished blocks (optional)', plan.reminders.summary);
      const at = field(form, 'Daily check-in time', 'time', L.time(plan.reminders.summaryMinute), { required: true });
      const row = el('div', 'dp-form-row'); form.append(row);
      const quietStart = field(row, 'Quiet hours from', 'time', L.time(plan.reminders.quietStart), { required: true });
      const quietEnd = field(row, 'Until', 'time', L.time(plan.reminders.quietEnd), { required: true });
      form.append(el('p', 'dp-help', 'Times use your plan’s time zone. Matching quiet-hour times turn quiet hours off. No reminders for completed or removed tasks.'));
      const submit = el('button', 'btn primary', 'Save reminder choices'); submit.type = 'submit'; submit.disabled = busy; form.append(submit);
      form.addEventListener('submit', async e => {
        e.preventDefault(); const minute = input => { const [h, m] = input.value.split(':').map(Number); return h * 60 + m; };
        if (await save({ ...plan, reminders: { upcoming: upcoming.checked, leadMinutes: Number(lead.value), summary: summary.checked, summaryMinute: minute(at), quietStart: minute(quietStart), quietEnd: minute(quietEnd) } })) toast('Reminder choices saved.');
      });
      details.append(form);
      if (!demo && typeof win.oneBallPlanner?.postMessage === 'function') {
        const controls = el('div', 'dp-actions'); controls.append(button('Enable on this phone', () => native('enable')), button('Turn off on this phone', () => native('disable')), button('Reminder status', () => native('status')), button('Allow precise timing', () => native('exact'))); details.append(controls);
      }
      details.append(el('p', 'dp-help', demo ? 'Preview only—this demo does not send phone notifications.' : 'Phone reminders need the updated Android app and your permission. Laptop edits sync in the background; Android can delay sync. Open the phone app after last-minute changes. Before sending, reminders check the server; offline reminders are skipped rather than using an old plan.'));
      host.append(details);
    }
    win.addEventListener('oneball:foreground', () => { native('sync'); if (opened && view === 'day') void load(); });
    win.addEventListener('focus', () => { if (opened && view === 'day' && !doc.hidden) void load(); });
    return {
      open: () => { if (view === 'day') { opened = true; void load(); } },
      showDay: (day, blockId) => {
        pendingDayLink = { day, blockId };
        if (plan) { date = plan.blocks.find(b => b.id === blockId)?.date || (L.validDate(day) ? day : today()); pendingDayLink = null; }
        setView('day');
      },
      close: () => { generation++; busy = false; plan = null; opened = false; remindersDirty = false; pendingDayLink = null; dialog?.close(); host.replaceChildren(); native('clear'); },
      resetDemo: () => { if (demo) win.localStorage.removeItem(DEMO_KEY); },
    };
  }
  root.DayPlanUI = { mount };
})(typeof window !== 'undefined' ? window : globalThis);
