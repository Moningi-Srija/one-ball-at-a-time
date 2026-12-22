(function (root) {
  'use strict';
  const L = root.DayPlanLogic, C = root.GoalCalendarLogic;
  const DEMO_KEY = 'one-ball-day-plan-demo-v1';
  function mount({ document: doc, demo, request, toast, getState, startFocus, onUnauthorized, categoryMeta = () => ({ label: 'Personal block' }) }) {
    const host = doc.getElementById('dayPlan');
    const month = doc.getElementById('goalMonthView');
    const win = doc.defaultView;
    let plan = null, date = '', view = 'month', busy = false, generation = 0, error = '', opened = false, dialog = null;
    let remindersDirty = false, reminderDetailsOpen = false, pendingDayLink = null, revealReminders = false;
    let agendaOpen = false, timelineDate = '', dragging = false;
    let scheduleView = win.matchMedia('(max-width: 640px)').matches ? 'day' : 'week';
    const scrollPositions = new Map();
    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const today = () => C.dateKeyInTimeZone(new Date(), plan?.timeZone || zone());
    const formatDate = (day, options) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(C.parseDateKey(day));
    const durationLabel = minutes => `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60 ? `${minutes % 60}m` : minutes ? '' : '0m'}`.trim();
    function tone(b) {
      if (b.category === 'glow_up') return 'sage';
      if (b.category === 'empire_building') return 'lilac';
      const key = b.category || b.id;
      return ['rose', 'peach', 'lilac', 'sage'][Array.from(key).reduce((n, c) => n + c.codePointAt(0), 0) % 4];
    }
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
      p.blocks[0].title = 'A little progress on my future';
      p.blocks[0].durationMinutes = 50;
      p.blocks[0].checklist = ['Review OS notes', 'Fix one résumé bullet', 'Solve one CP problem'].map(title => ({ id: win.crypto.randomUUID(), title, completed: false }));
      p.blocks[1].startMinute = 20 * 60;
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
      } finally { if (ticket === generation) { busy = false; render(); refreshChecklists(); } }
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
          refreshChecklists();
        }
      }
    }
    function setView(next) {
      view = next;
      host.closest('.goal-calendar-panel')?.classList.toggle('is-day-view', next === 'day');
      month.hidden = next !== 'month'; host.hidden = next !== 'day';
      doc.querySelectorAll('[data-goal-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.goalView === next)));
      if (next === 'day') { opened = true; if (!plan) void load(); else render(); }
    }
    doc.querySelectorAll('[data-goal-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.goalView)));

    function render() {
      const previousScroll = host.querySelector('.dp-timeline-scroll');
      if (previousScroll && timelineDate) scrollPositions.set(timelineDate, previousScroll.scrollTop);
      host.replaceChildren();
      if (error) { const alert = el('p', 'dp-error', error); alert.setAttribute('role', 'alert'); host.append(alert, button('Reload latest plan', load)); }
      if (!plan) { host.append(el('p', 'dp-help', busy ? 'Opening your day…' : 'Your day plan will appear here.')); return; }
      const state = getState(), blocks = plan.blocks.filter(b => b.date === date).map(b => L.resolve(b, state));
      const hero = el('div', 'dp-hero');
      const copy = el('div'); copy.append(el('p', 'dp-kicker', 'THE DAILY EDITION'), el('h2', '', 'Your day, in motion.'), el('p', 'dp-help', 'A little structure. Room for life.'));
      const heroActions = el('div', 'dp-hero-actions');
      heroActions.append(el('span', 'dp-pencil-note', 'Plans are written in pencil.'), button('+ Time block', () => edit(), 'btn primary'));
      hero.append(copy, heroActions); host.append(hero);
      const toolbar = el('div', 'dp-toolbar');
      const step = scheduleView === 'week' ? 7 : 1;
      const previous = button('←', () => { date = C.addDays(date, -step); render(); }); previous.setAttribute('aria-label', `Previous ${scheduleView}`);
      const next = button('→', () => { date = C.addDays(date, step); render(); }); next.setAttribute('aria-label', `Next ${scheduleView}`);
      previous.disabled ||= !L.validDate(C.addDays(date, -step)); next.disabled ||= !L.validDate(C.addDays(date, step));
      toolbar.append(el('h3', 'dp-month-label', formatDate(date, { month: 'long', year: 'numeric' })));
      const dateInput = field(toolbar, 'Jump to date', 'date', date, { min: '2000-01-01', max: '2100-12-31' });
      dateInput.addEventListener('change', () => { if (L.validDate(dateInput.value)) { date = dateInput.value; render(); } });
      const nav = el('div', 'dp-date-nav'); nav.append(previous, button('Today', () => { date = today(); render(); }), next); toolbar.append(nav);
      host.append(toolbar);
      const week = el('div', 'dp-week'); week.setAttribute('role', 'group'); week.setAttribute('aria-label', 'Choose a day');
      const weekStart = C.addDays(date, -((C.parseDateKey(date).getUTCDay() + 6) % 7));
      for (let i = 0; i < 7; i++) {
        const day = C.addDays(weekStart, i), dayBlocks = plan.blocks.filter(b => b.date === day);
        const dayButton = button('', () => { date = day; render(); }, `dp-week-day${day === today() ? ' is-today' : ''}`);
        dayButton.disabled = busy || !L.validDate(day);
        dayButton.setAttribute('aria-pressed', String(day === date));
        dayButton.setAttribute('aria-label', `${formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}, ${dayBlocks.length} blocks`);
        dayButton.append(el('span', 'dp-week-name', formatDate(day, { weekday: 'short' })), el('strong', '', String(C.parseDateKey(day).getUTCDate())));
        const dots = el('span', 'dp-week-dots'); dots.setAttribute('aria-hidden', 'true');
        dayBlocks.slice(0, 3).forEach(b => { const dot = el('i'); dot.dataset.tone = tone(b); dots.append(dot); });
        dayButton.append(dots); week.append(dayButton);
      }
      host.append(week);
      host.append(el('div', 'dp-spotlights')); renderSpotlights();
      const done = blocks.filter(b => b.completed).length, mins = blocks.reduce((sum, b) => sum + b.durationMinutes, 0);
      const paper = el('section', 'dp-paper'); paper.setAttribute('aria-label', 'Your schedule');
      const paperHead = el('div', 'dp-paper-head'), paperCopy = el('div');
      paperCopy.append(el('h3', '', scheduleView === 'week' ? 'A week of possibilities' : 'The shape of your day'), el('p', 'dp-help', `${formatDate(date, { weekday: 'short' })} · ${blocks.length} blocks · ${durationLabel(mins)} planned`));
      const layoutSwitch = el('div', 'dp-layout-switch'); layoutSwitch.setAttribute('aria-label', 'Timeline view');
      for (const mode of ['day', 'week']) {
        const toggle = button(mode === 'day' ? 'Day' : 'Week', () => { scheduleView = mode; render(); }, '');
        toggle.setAttribute('aria-pressed', String(scheduleView === mode)); layoutSwitch.append(toggle);
      }
      const progress = el('div', 'dp-day-progress'); progress.append(el('span', '', `${done} / ${blocks.length} done`));
      const meter = el('progress'); meter.max = Math.max(1, blocks.length); meter.value = done; meter.setAttribute('aria-label', 'Time blocks checked off'); progress.append(meter);
      paperHead.append(paperCopy, layoutSwitch, progress); paper.append(paperHead);
      const timelineTools = el('div', 'dp-timeline-tools'); timelineTools.append(el('span', '', 'Drag to move · pull the bottom edge to resize · tap to open'));
      if (date === today()) timelineTools.append(button('Jump to now', () => { const scroller = host.querySelector('.dp-timeline-scroll'); if (scroller) scroller.scrollTop = Math.max(0, L.minuteInZone(Date.now(), plan.timeZone) * 2 - 100); }, 'dp-text-button'));
      paper.append(timelineTools);
      const scroll = el('div', 'dp-timeline-scroll'); scroll.setAttribute('aria-label', 'Day timeline');
      const timeline = el('div', `dp-timeline${scheduleView === 'week' ? ' is-week' : ''}`);
      const visibleDays = scheduleView === 'week' ? Array.from({ length: 7 }, (_, i) => C.addDays(weekStart, i)) : [date];
      if (scheduleView === 'week') {
        const calendarHead = el('div', 'dp-calendar-head'); calendarHead.append(el('span'));
        const columns = el('div', 'dp-week-columns');
        visibleDays.forEach((day, i) => {
          const dayLabel = button('', () => { date = day; render(); }, day === today() ? 'is-today' : '');
          dayLabel.setAttribute('aria-label', formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' }));
          dayLabel.append(doc.createTextNode(formatDate(day, { weekday: 'short' })), el('strong', '', String(C.parseDateKey(day).getUTCDate())));
          calendarHead.append(dayLabel);
          columns.append(el('div', `dp-day-column${day === today() ? ' is-today' : ''}${i > 4 ? ' is-weekend' : ''}`));
        });
        scroll.append(calendarHead); timeline.append(columns);
      }
      for (let hour = 0; hour < 24; hour++) {
        const row = el('div', 'dp-hour'); row.style.top = `${hour * 120}px`;
        row.append(el('span', '', `${String(hour).padStart(2, '0')}:00`)); timeline.append(row);
      }
      for (const day of visibleDays) for (const b of L.layout(plan.blocks.filter(item => item.date === day).map(item => L.resolve(item, state)))) {
        const dayIndex = visibleDays.indexOf(day), totalDays = visibleDays.length;
        const card = el('div', `dp-block${b.completed ? ' is-done' : ''}${b.durationMinutes < 25 ? ' is-short' : ''}`);
        card.dataset.tone = tone(b);
        card.style.top = `${b.startMinute * 2}px`; card.style.height = `${b.durationMinutes * 2 - 2}px`;
        card.style.left = `calc(58px + (100% - 66px) * ${(dayIndex + b.column / b.columns) / totalDays})`;
        card.style.width = `calc((100% - 66px) / ${totalDays * b.columns} - 5px)`;
        const handle = button(`${b.completed ? '✓ ' : ''}${b.title}`, () => showBlock(b.id), 'dp-block-handle');
        handle.setAttribute('aria-label', `Open ${b.title}, ${L.time(b.startMinute)} for ${b.durationMinutes} minutes`);
        handle.title = 'Drag to move · click to open';
        card.append(handle);
        if (b.durationMinutes >= 25) card.append(el('span', 'dp-block-time', `${L.time(b.startMinute)}–${L.time(b.startMinute + b.durationMinutes)} · ${durationLabel(b.durationMinutes)}${b.completed ? ' · Done' : ''}`));
        if (b.durationMinutes >= 45) card.append(el('span', 'dp-block-tag', b.category ? categoryMeta(b.category).label : b.sourceType === 'goal' ? 'Study goal' : 'Personal block'));
        if (b.checklist?.length && b.durationMinutes >= 40) card.append(el('span', 'dp-block-tasks', `${b.checklist.filter(item => item.completed).length} of ${b.checklist.length} done`));
        const resize = button('', () => {}, 'dp-block-resize'); resize.setAttribute('aria-label', `Resize ${b.title}; use Edit block for keyboard control`); resize.tabIndex = -1;
        if (b.durationMinutes >= 15) { card.append(resize); drag(resize, card, b, visibleDays, true); }
        drag(handle, card, b, visibleDays); timeline.append(card);
      }
      const now = el('div', 'dp-now'); now.append(el('span', '', 'NOW')); timeline.append(now);
      scroll.append(timeline); paper.append(scroll);
      paper.append(el('p', 'dp-paper-foot', `Up to 3 small tasks. One shared block. Move things as life moves. · ${plan.timeZone}`)); host.append(paper);
      const first = blocks.length ? Math.min(...blocks.map(b => b.startMinute)) : 8 * 60;
      timelineDate = date; scroll.scrollTop = scrollPositions.get(date) ?? Math.max(0, first * 2 - 60);
      updateNowLine();
      const agenda = el('details', 'dp-agenda'); agenda.open = agendaOpen;
      agenda.addEventListener('toggle', () => { agendaOpen = agenda.open; });
      const agendaSummary = el('summary'); agendaSummary.append(el('span', '', 'All your blocks'), doc.createTextNode(' '), el('span', 'dp-list-count', `${blocks.length} planned`)); agenda.append(agendaSummary);
      if (!blocks.length) agenda.append(el('p', 'dp-help', 'A little room to begin. Add a Top 5 task, a study goal, or a simple block of your own.'));
      for (const b of [...blocks].sort((a, b) => a.startMinute - b.startMinute)) {
        const item = el('article', `dp-agenda-card${b.completed ? ' is-done' : ''}`), content = el('div');
        item.dataset.tone = tone(b);
        content.append(el('p', 'dp-kicker', `${L.time(b.startMinute)} — ${L.time(b.startMinute + b.durationMinutes)} · ${b.durationMinutes} MIN`), el('h4', '', b.title));
        if (b.unavailable) content.append(el('p', 'dp-help', 'The linked task was removed. Edit to choose another; reminders are paused.'));
        else if (b.completed) content.append(el('p', 'dp-help', 'Checked off ✓'));
        const actions = el('div', 'dp-actions');
        actions.append(button('Edit', () => edit(b.id)));
        if (b.checklist?.length) actions.append(button('Open checklist', () => showBlock(b.id)));
        if (!b.completed && !b.unavailable) actions.append(button('Start Focus', () => beginFocus(b), 'btn primary'));
        // Linked task completion is owned by its original flow, never silently changed here.
        const raw = plan.blocks.find(item => item.id === b.id);
        const sourceDone = L.resolve({ ...raw, completed: false }, state).completed;
        if (!sourceDone && !b.checklist?.length) actions.append(button(raw.completed ? 'Reopen block' : 'Block done', async () => { if (await save({ ...plan, blocks: plan.blocks.map(v => v.id === b.id ? { ...v, completed: !v.completed } : v) })) toast(raw.completed ? 'Block reopened.' : 'Block checked off. Your task log is unchanged.'); }));
        item.append(content, actions); agenda.append(item);
      }
      host.append(agenda); renderReminders();
    }
    function renderSpotlights() {
      const spotlights = host.querySelector('.dp-spotlights');
      if (!spotlights || spotlights.contains(doc.activeElement)) return;
      const blocks = plan.blocks.filter(b => b.date === date).map(b => L.resolve(b, getState()));
      const overview = L.dayOverview(blocks, date, plan.timeZone);
      spotlights.replaceChildren();
      const nowCard = el('article', 'dp-spotlight dp-spotlight-now');
      nowCard.append(el('p', 'dp-kicker', overview.period === 'today' ? '● NOW ON YOUR PLAN' : overview.period === 'future' ? 'A FRESH PAGE' : 'A LOOK BACK'));
      if (overview.current) {
        nowCard.dataset.tone = tone(overview.current);
        nowCard.append(el('h3', '', overview.current.title), el('p', 'dp-help', `${L.time(overview.current.startMinute)}–${L.time(overview.current.startMinute + overview.current.durationMinutes)} · Scheduled, not a running timer${overview.overlapping ? ` · +${overview.overlapping} overlapping` : ''}`));
        nowCard.append(button('Open block ↗', () => showBlock(overview.current.id), 'btn primary'));
      } else {
        nowCard.append(el('h3', '', overview.period === 'future' ? 'Make room for a good day.' : overview.period === 'past' ? 'Keep the little wins.' : 'A little breathing room.'),
          el('p', 'dp-help', overview.period === 'future' ? 'Pick a few things that matter. Leave room between them.' : overview.period === 'past' ? 'Your blocks stay here. Check off what you finished or reshape what’s next.' : overview.earlier ? `${overview.earlier} earlier ${overview.earlier === 1 ? 'block is' : 'blocks are'} still open. You can give them a new time.` : 'Nothing scheduled right now. A pause belongs in your day, too.'));
        nowCard.append(el('span', 'dp-handwritten', 'one thing at a time ♡'));
      }
      const nextCard = el('article', 'dp-spotlight dp-spotlight-next');
      nextCard.append(el('p', 'dp-kicker', overview.period === 'future' ? '↗ FIRST UP' : '↗ UP NEXT'));
      if (overview.next) {
        nextCard.dataset.tone = tone(overview.next);
        nextCard.append(el('h3', '', overview.next.title), el('p', 'dp-help', `${L.time(overview.next.startMinute)} · ${durationLabel(overview.next.durationMinutes)} · ${overview.next.category ? categoryMeta(overview.next.category).label : 'One small promise'}`));
        nextCard.append(button('View block ↗', () => showBlock(overview.next.id), 'dp-text-button'));
      } else {
        nextCard.append(el('h3', '', overview.period === 'past' ? 'No rush to rewrite it.' : 'Some room for possibility.'), el('p', 'dp-help', overview.period === 'past' ? 'Use the date strip to plan your next day.' : 'Add a block when you know what deserves your time.'));
        if (overview.period !== 'past') nextCard.append(button('+ Add a little plan', () => edit(), 'dp-text-button'));
      }
      spotlights.append(nowCard, nextCard);
    }
    function updateNowLine() {
      const now = host.querySelector('.dp-now');
      if (now && plan) {
        const weekStart = C.addDays(date, -((C.parseDateKey(date).getUTCDay() + 6) % 7));
        now.hidden = scheduleView === 'week' ? today() < weekStart || today() > C.addDays(weekStart, 6) : date !== today();
        now.style.top = `${L.minuteInZone(Date.now(), plan.timeZone) * 2}px`;
      }
    }
    win.setInterval(() => {
      if (opened && view === 'day' && host.closest('.tab-panel')?.classList.contains('active') && !doc.hidden && !busy && !dragging && !dialog?.open) { renderSpotlights(); updateNowLine(); }
    }, 30000);
    function drag(handle, card, block, days, resizing = false) {
      let gesture = null, suppressClick = false;
      handle.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; } }, true);
      handle.addEventListener('pointerdown', e => {
        if (busy || e.button !== 0) return;
        dragging = true;
        const scroller = card.parentElement.parentElement;
        gesture = { x: e.clientX, y: e.clientY, start: block.startMinute, duration: block.durationMinutes, date: block.date, moved: false, scroll: scroller.scrollTop, scrollX: scroller.scrollLeft };
        handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener('pointermove', e => {
        if (!gesture) return;
        const scroller = card.parentElement.parentElement;
        const delta = e.clientY - gesture.y + scroller.scrollTop - gesture.scroll;
        const dx = e.clientX - gesture.x + scroller.scrollLeft - gesture.scrollX;
        if (Math.abs(delta) < 8 && (resizing || Math.abs(dx) < 8) && !gesture.moved) return;
        gesture.moved = true;
        if (resizing) {
          gesture.duration = Math.max(5, Math.min(720, 1440 - block.startMinute, Math.round((block.durationMinutes + delta / 2) / 5) * 5));
          card.style.height = `${gesture.duration * 2 - 2}px`;
          card.querySelector('.dp-block-handle').textContent = `${gesture.duration} min · ${block.title}`;
        } else {
          gesture.start = Math.max(0, Math.min(1440 - block.durationMinutes, Math.round((block.startMinute + delta / 2) / 5) * 5));
          const width = (card.parentElement.clientWidth - 66) / days.length;
          const column = Math.max(0, Math.min(days.length - 1, days.indexOf(block.date) + Math.round(dx / width)));
          gesture.date = days[column];
          card.style.left = `calc(58px + (100% - 66px) * ${(column + block.column / block.columns) / days.length})`;
          card.style.top = `${gesture.start * 2}px`;
          handle.textContent = `${L.time(gesture.start)} · ${block.title}`;
        }
        card.classList.add('is-dragging');
      });
      handle.addEventListener('pointerup', async () => {
        dragging = false;
        if (!gesture) return;
        const moved = gesture; gesture = null; card.classList.remove('is-dragging');
        if (!moved.moved) return;
        suppressClick = true;
        if (await save({ ...plan, blocks: plan.blocks.map(b => b.id === block.id ? { ...b, date: moved.date, startMinute: moved.start, durationMinutes: moved.duration } : b) })) toast(resizing ? `Block is now ${moved.duration} minutes. Focus history is unchanged.` : `Moved to ${formatDate(moved.date, { weekday: 'short' })} ${L.time(moved.start)}. Focus history is unchanged.`);
        else render();
      });
      handle.addEventListener('pointercancel', () => { dragging = false; gesture = null; render(); });
    }
    function makeDialog(title) {
      dialog?.remove(); dialog = el('dialog', 'dp-dialog');
      const heading = el('h3', '', title); heading.id = 'dpDialogTitle'; dialog.setAttribute('aria-labelledby', heading.id); dialog.append(heading);
      dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
      doc.body.append(dialog); return dialog;
    }
    function renderChecklist(container, block) {
      container.replaceChildren();
      if (!block?.checklist?.length) return;
      const completed = block.checklist.filter(item => item.completed).length;
      const heading = el('div', 'dp-checklist-heading');
      heading.setAttribute('aria-live', 'polite');
      heading.append(el('span', '', 'ONE BLOCK · WORK IN ANY ORDER'), el('strong', '', `${completed} of ${block.checklist.length} done`));
      container.append(heading);
      for (const item of block.checklist) {
        const label = el('label', 'dp-checklist-row'), checkbox = el('input');
        checkbox.type = 'checkbox'; checkbox.checked = item.completed; checkbox.disabled = busy; checkbox.dataset.checklistItem = item.id;
        checkbox.addEventListener('change', async () => {
          const restoreFocus = doc.activeElement === checkbox;
          const checked = checkbox.checked;
          container.querySelectorAll('input').forEach(input => { input.disabled = true; });
          await save({ ...plan, blocks: plan.blocks.map(b => b.id === block.id ? { ...b, completed: false,
            checklist: b.checklist.map(row => row.id === item.id ? { ...row, completed: checked } : row) } : b) });
          refreshChecklists();
          if (restoreFocus && container.isConnected) Array.from(container.querySelectorAll('input')).find(input => input.dataset.checklistItem === item.id)?.focus();
        });
        label.append(checkbox, el('span', '', item.title)); container.append(label);
      }
      const meter = el('progress', 'dp-checklist-progress'); meter.max = block.checklist.length; meter.value = completed;
      meter.setAttribute('aria-label', `${completed} of ${block.checklist.length} tasks complete`); container.append(meter);
      container.append(el('p', 'dp-help', 'One shared timer. Checkmarks stay in this plan; your points and task log are unchanged.'));
    }
    function refreshChecklists() {
      doc.querySelectorAll('[data-planner-checklist], [data-planner-session]').forEach(container => {
        const block = plan?.blocks.find(b => container.dataset.plannerChecklist ? b.id === container.dataset.plannerChecklist : b.focusSessionId === container.dataset.plannerSession);
        renderChecklist(container, block);
      });
      doc.querySelectorAll('[data-start-block]').forEach(start => {
        const raw = plan?.blocks.find(b => b.id === start.dataset.startBlock);
        const resolved = raw && L.resolve(raw, getState());
        start.disabled = busy || !resolved || resolved.completed || resolved.unavailable;
      });
    }
    function renderSessionChecklist(container, sessionId) {
      container.dataset.plannerSession = sessionId;
      if (!plan && !busy) void load();
      renderChecklist(container, plan?.blocks.find(b => b.focusSessionId === sessionId));
    }
    let startingFocus = false;
    async function beginFocus(block) {
      if (busy || startingFocus) return;
      const current = plan.blocks.find(b => b.id === block.id);
      const resolved = current && L.resolve(current, getState());
      if (!resolved || resolved.completed || resolved.unavailable) { toast('This block is already done or its linked task is unavailable.'); return; }
      startingFocus = true;
      dialog?.close();
      try {
        const session = await startFocus(resolved);
        if (!session?.id) return;
        if (!await save({ ...plan, blocks: plan.blocks.map(b => b.id === block.id ? { ...b, focusSessionId: session.id } : b) })) {
          toast('Focus is running, but the checklist link could not be saved. Your checklist is still in the planner.');
        }
      } finally { startingFocus = false; }
    }
    function showBlock(id) {
      if (!plan || busy) return;
      const raw = plan.blocks.find(b => b.id === id);
      if (!raw) return;
      const block = L.resolve(raw, getState());
      const modal = makeDialog(block.title);
      modal.append(el('p', 'dp-block-detail-meta', `${formatDate(block.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${L.time(block.startMinute)}–${L.time(block.startMinute + block.durationMinutes)} · ${block.durationMinutes} min`));
      if (block.checklist?.length) {
        const checklist = el('div', 'dp-shared-checklist'); checklist.dataset.plannerChecklist = id;
        renderChecklist(checklist, block); modal.append(checklist);
      } else modal.append(el('p', 'dp-help', 'One small task, one sitting. You can add up to 3 checklist tasks in Edit block.'));
      const actions = el('div', 'dp-actions');
      actions.append(button('Close', () => modal.close()), button('Edit block', () => edit(id)));
      const start = button('Start shared Focus', () => beginFocus(block), 'btn primary');
      start.dataset.startBlock = id; start.disabled = block.completed || block.unavailable; actions.append(start);
      modal.append(actions); modal.showModal();
    }
    function edit(id) {
      if (!plan || busy) return;
      const existing = plan.blocks.find(b => b.id === id);
      const modal = makeDialog(existing ? 'Reshape this block' : 'Make a little room');
      modal.append(el('p', 'dp-help', 'One sitting, up to 3 small tasks. No switching timers—work through them in any order.'));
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
      const checklistEditor = el('fieldset', 'dp-checklist-editor');
      checklistEditor.append(el('legend', '', 'Tasks inside this block · optional'));
      const rows = el('div'); checklistEditor.append(rows);
      const draftItems = (existing?.checklist || []).map(item => ({ ...item }));
      const addItem = button('+ Add a task', () => {
        if (draftItems.length >= 3) return;
        draftItems.push({ id: win.crypto.randomUUID(), title: '', completed: false });
        renderItems(); rows.lastElementChild.querySelector('input').focus();
      });
      function renderItems() {
        rows.replaceChildren();
        draftItems.forEach((item, index) => {
          const row = el('div', 'dp-checklist-edit-row');
          const input = field(row, `Task ${index + 1}`, 'text', item.title, { required: true, maxlength: 160, placeholder: 'Small enough to finish in this block' });
          input.addEventListener('input', () => { item.title = input.value; });
          const remove = button('×', () => { draftItems.splice(index, 1); renderItems(); });
          remove.setAttribute('aria-label', `Remove task ${index + 1}`); row.append(remove); rows.append(row);
        });
        addItem.disabled = draftItems.length >= 3; addItem.hidden = draftItems.length >= 3;
      }
      renderItems(); checklistEditor.append(addItem, el('p', 'dp-help', 'These are checklist items, not extra Top 5 slots. Each should fit in one sitting.')); form.append(checklistEditor);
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
          sourceType: selected?.type || 'custom', sourceId: selected?.id || null,
          category: selected?.category || (!selected && existing?.sourceType === 'custom' ? existing.category : null), completed: draftItems.length ? false : existing?.completed || false,
          checklist: draftItems.map(item => ({ ...item, title: item.title.trim() })),
          ...(existing?.focusSessionId ? { focusSessionId: existing.focusSessionId } : {}) };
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
      form.append(el('h3', '', 'Little nudges, not more pressure'));
      form.append(el('p', 'dp-help', 'Each daily nudge is optional and sends at most once a day on this phone. Read an idea or finish your tasks and that nudge is skipped.'));
      const n = plan.reminders.nudges;
      const cpReading = check('One CP idea a day · keep my bookshelf growing', n.cpReading);
      const cpAt = field(form, 'CP reading reminder time', 'time', L.time(n.cpMinute), { required: true });
      const pendingTasks = check('A daily check-in for unfinished Top 5 tasks', n.pendingTasks);
      const tasksAt = field(form, 'Top 5 reminder time', 'time', L.time(n.tasksMinute), { required: true });
      const waitingTasks = check('Nudge me about a task that’s been waiting', n.waitingTasks);
      const waitingRow = el('div', 'dp-form-row'); form.append(waitingRow);
      const ageDays = field(waitingRow, 'Remind after (days)', 'number', String(n.minTaskAgeDays), { min: 1, max: 365, step: 1, required: true });
      const waitingAt = field(waitingRow, 'Older-task reminder time', 'time', L.time(n.waitingMinute), { required: true });
      form.append(el('p', 'dp-help', 'One older task a day, oldest first. Age starts when you added it, even if you edited or started it later. “Take it up” opens that card; it does not start a timer.'));
      const spending = check('A heads-up when today’s logged spending reaches my limit', n.spending);
      const limit = field(form, 'Daily spending limit (₹)', 'number', String((n.dailyLimitPaise ?? L.nudgeDefaults().dailyLimitPaise) / 100),
        { min: '0.01', max: '9999999999.99', step: '0.01', placeholder: 'Choose your own limit', inputmode: 'decimal' });
      limit.required = spending.checked;
      spending.addEventListener('change', () => { limit.required = spending.checked; });
      form.append(el('p', 'dp-help', 'All expense categories count, using the date you logged—not bank transactions. One spending alert per day on this phone, checked on sync. Android can delay it.'));
      const row = el('div', 'dp-form-row'); form.append(row);
      const quietStart = field(row, 'Quiet hours from', 'time', L.time(plan.reminders.quietStart), { required: true });
      const quietEnd = field(row, 'Until', 'time', L.time(plan.reminders.quietEnd), { required: true });
      form.append(el('p', 'dp-help', 'Times use your plan’s time zone. Matching quiet-hour times turn quiet hours off. No reminders for completed or removed tasks.'));
      const submit = el('button', 'btn primary', 'Save reminder choices'); submit.type = 'submit'; submit.disabled = busy; form.append(submit);
      form.addEventListener('submit', async e => {
        e.preventDefault(); const minute = input => { const [h, m] = input.value.split(':').map(Number); return h * 60 + m; };
        const rawLimit = limit.value.trim();
        if (rawLimit && !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(rawLimit)) { toast('Use a positive ₹ limit with at most two decimal places.'); return; }
        if (await save({ ...plan, reminders: { upcoming: upcoming.checked, leadMinutes: Number(lead.value), summary: summary.checked, summaryMinute: minute(at), quietStart: minute(quietStart), quietEnd: minute(quietEnd),
          nudges: { ...n, cpReading: cpReading.checked, cpMinute: minute(cpAt), pendingTasks: pendingTasks.checked, tasksMinute: minute(tasksAt),
            waitingTasks: waitingTasks.checked, minTaskAgeDays: Number(ageDays.value), waitingMinute: minute(waitingAt),
            spending: spending.checked, dailyLimitPaise: rawLimit ? Math.round(Number(rawLimit) * 100) : null } } })) toast('Reminder choices saved.');
      });
      details.append(form);
      if (!demo && typeof win.oneBallPlanner?.postMessage === 'function') {
        const controls = el('div', 'dp-actions'); controls.append(button('Enable on this phone', () => native('enable')), button('Turn off on this phone', () => native('disable')), button('Reminder status', () => native('status')), button('Allow precise timing', () => native('exact'))); details.append(controls);
      }
      details.append(el('p', 'dp-help', demo ? 'Preview only—this demo does not send phone notifications.' : 'CP, Top 5 and spending nudges need Android app v1.10 or newer. Choose your nudges, save, then Enable on this phone and allow notifications. Laptop edits sync in the background; Android can delay delivery. Open the phone app after last-minute changes. Reminders recheck saved progress before sending; offline alerts are skipped.'));
      host.append(details);
      if (revealReminders) { revealReminders = false; win.requestAnimationFrame(() => details.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
    }
    const needsRefresh = () => (opened && view === 'day') || !!doc.querySelector('#tab-focus.active [data-planner-session]');
    win.addEventListener('oneball:foreground', () => { native('sync'); if (needsRefresh()) void load(); });
    win.addEventListener('focus', () => { if (needsRefresh() && !doc.hidden) void load(); });
    return {
      renderSessionChecklist,
      open: () => { if (view === 'day') { opened = true; void load(); } },
      showDay: (day, blockId) => {
        pendingDayLink = { day, blockId };
        if (plan) { date = plan.blocks.find(b => b.id === blockId)?.date || (L.validDate(day) ? day : today()); pendingDayLink = null; }
        setView('day');
      },
      showReminders: () => { reminderDetailsOpen = true; revealReminders = true; setView('day'); },
      syncReminders: () => native('sync'),
      close: () => { generation++; busy = false; plan = null; opened = false; remindersDirty = false; pendingDayLink = null; dialog?.close(); host.replaceChildren(); native('clear'); },
      resetDemo: () => { if (demo) win.localStorage.removeItem(DEMO_KEY); },
    };
  }
  root.DayPlanUI = { mount };
})(typeof window !== 'undefined' ? window : globalThis);
