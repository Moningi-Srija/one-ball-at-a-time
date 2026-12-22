(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./goal-calendar-logic') : root.GoalCalendarLogic);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DayPlanLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Calendar) {
  'use strict';
  const MAX_BLOCKS = 250;
  const cleanText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const validZone = zone => { try { return typeof zone === 'string' && zone.length <= 100 && !!new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { return false; } };
  const validDate = date => typeof date === 'string' && date >= '2000-01-01' && date <= '2100-12-31' && !!Calendar.parseDateKey(date);
  const nudgeDefaults = () => ({ cpReading: false, cpMinute: 1200, pendingTasks: false, tasksMinute: 1080,
    waitingTasks: false, minTaskAgeDays: 3, waitingMinute: 600, spending: false, dailyLimitPaise: 40000 });
  const defaults = (timeZone = 'UTC') => ({ revision: 0, timeZone, blocks: [], reminders: {
    upcoming: true, leadMinutes: 5, summary: false, summaryMinute: 1080, quietStart: 1320, quietEnd: 480,
    nudges: nudgeDefaults(),
  } });
  const invalid = error => ({ ok: false, error });
  const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));

  // Convert a wall-clock slot in its saved IANA zone. Reject nonexistent DST times
  // rather than silently moving a user's appointment to a different hour.
  function epoch(date, minute, zone) {
    if (!validDate(date) || !integer(minute, 0, 1439) || !validZone(zone)) return null;
    const target = Date.parse(`${date}T00:00:00Z`) + minute * 60000;
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    let result = target;
    for (let i = 0; i < 5; i++) {
      const p = Object.fromEntries(formatter.formatToParts(new Date(result)).map(part => [part.type, part.value]));
      const observed = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
      const delta = target - observed;
      if (!delta) return result;
      result += delta;
    }
    return null;
  }

  function validate(payload) {
    if (!exactKeys(payload, ['revision', 'timeZone', 'blocks', 'reminders'])) return invalid('Invalid day plan.');
    if (!Number.isSafeInteger(payload.revision) || payload.revision < 0 || payload.revision >= Number.MAX_SAFE_INTEGER) return invalid('Invalid plan revision.');
    if (!validZone(payload.timeZone)) return invalid('Choose a valid time zone.');
    if (!Array.isArray(payload.blocks) || payload.blocks.length > MAX_BLOCKS) return invalid(`Keep up to ${MAX_BLOCKS} time blocks. Remove old blocks to make room; Focus history is kept separately.`);
    const ids = new Set();
    const blocks = [];
    for (const b of payload.blocks) {
      if (!exactKeys(b, ['id', 'date', 'startMinute', 'durationMinutes', 'title', 'sourceType', 'sourceId', 'category', 'completed', 'checklist', 'focusSessionId'])
        || !cleanText(b.id, 100) || ids.has(b.id)) return invalid('Each block needs a unique ID.');
      ids.add(b.id);
      if (!validDate(b.date) || !integer(b.startMinute, 0, 1439) || !integer(b.durationMinutes, 5, 720)
        || b.startMinute + b.durationMinutes > 1440) return invalid('Choose a 5–720 minute block that ends within this day.');
      if (epoch(b.date, b.startMinute, payload.timeZone) === null) return invalid('That clock time does not exist in this time zone. Please choose another time.');
      if (!cleanText(b.title, 160) || typeof b.completed !== 'boolean') return invalid('Add a title of up to 160 characters.');
      if (!['custom', 'task', 'goal'].includes(b.sourceType)
        || (b.sourceType === 'custom' ? b.sourceId !== null : !cleanText(b.sourceId, 100))
        || (b.category !== null && !cleanText(b.category, 60))) return invalid('Invalid linked task.');
      const normalized = { ...b, title: b.title.trim() };
      if (b.checklist !== undefined) {
        if (!Array.isArray(b.checklist) || b.checklist.length > 3) return invalid('A shared block can hold up to 3 tasks.');
        const itemIds = new Set();
        for (const item of b.checklist) {
          if (!exactKeys(item, ['id', 'title', 'completed']) || !cleanText(item.id, 100) || itemIds.has(item.id)
            || !cleanText(item.title, 160) || typeof item.completed !== 'boolean') return invalid('Each checklist task needs a unique ID and a title of up to 160 characters.');
          itemIds.add(item.id);
        }
        normalized.checklist = b.checklist.map(item => ({ ...item, title: item.title.trim() }));
      }
      if (b.focusSessionId !== undefined && b.focusSessionId !== null && !cleanText(b.focusSessionId, 100)) return invalid('Invalid Focus session link.');
      blocks.push(normalized);
    }
    const r = payload.reminders;
    if (!exactKeys(r, ['upcoming', 'leadMinutes', 'summary', 'summaryMinute', 'quietStart', 'quietEnd', 'nudges'])
      || typeof r.upcoming !== 'boolean' || typeof r.summary !== 'boolean' || ![0, 5, 10, 15].includes(r.leadMinutes)
      || ![r.summaryMinute, r.quietStart, r.quietEnd].every(n => integer(n, 0, 1439))) return invalid('Check your reminder settings.');
    const rawNudges = r.nudges === undefined ? nudgeDefaults() : r.nudges;
    if (!exactKeys(rawNudges, Object.keys(nudgeDefaults()))) return invalid('Check your daily nudge choices.');
    const nudges = { waitingTasks: false, minTaskAgeDays: 3, waitingMinute: 600, spending: false, dailyLimitPaise: nudgeDefaults().dailyLimitPaise, ...rawNudges };
    if (typeof nudges.cpReading !== 'boolean' || typeof nudges.pendingTasks !== 'boolean'
      || ![nudges.cpMinute, nudges.tasksMinute].every(n => integer(n, 0, 1439))
      || typeof nudges.waitingTasks !== 'boolean' || !integer(nudges.minTaskAgeDays, 1, 365) || !integer(nudges.waitingMinute, 0, 1439)
      || typeof nudges.spending !== 'boolean'
      || !(nudges.dailyLimitPaise === null ? !nudges.spending : integer(nudges.dailyLimitPaise, 1, 999999999999)))
      return invalid('Check your daily nudge choices.');
    return { ok: true, value: { revision: payload.revision, timeZone: payload.timeZone, blocks, reminders: { ...r, nudges: { ...nudges } } } };
  }

  function resolve(block, state) {
    const checklistDone = block.checklist?.length > 0 && block.checklist.every(item => item.completed);
    if (block.sourceType === 'custom') return { ...block, completed: block.completed || checklistDone, unavailable: false };
    const current = block.sourceType === 'task' ? (state.active || []).find(t => t.id === block.sourceId)
      : (state.goalCalendar?.goals || []).find(g => g.id === block.sourceId);
    const finished = block.sourceType === 'task' ? (state.log || []).find(t => t.id === block.sourceId) : null;
    const source = current || finished;
    return { ...block, title: source?.title || block.title, category: source?.category || block.category,
      completed: block.completed || checklistDone || !!finished || !!current?.completed,
      unavailable: !source };
  }
  function quiet(minute, r) {
    if (r.quietStart === r.quietEnd) return false;
    return r.quietStart < r.quietEnd ? minute >= r.quietStart && minute < r.quietEnd : minute >= r.quietStart || minute < r.quietEnd;
  }
  function minuteInZone(at, zone) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map(v => [v.type, v.value]));
    return Number(p.hour) * 60 + Number(p.minute);
  }
  const time = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

  function reminderSnapshot(plan, state, now = Date.now()) {
    const today = Calendar.dateKeyInTimeZone(new Date(now), plan.timeZone);
    const events = [];
    if (plan.reminders.upcoming) for (const raw of plan.blocks) {
      const b = resolve(raw, state);
      if (b.completed || b.unavailable) continue;
      const startsAt = epoch(b.date, b.startMinute, plan.timeZone);
      if (startsAt === null) continue;
      const dueAt = startsAt - plan.reminders.leadMinutes * 60000;
      const expiresAt = startsAt + b.durationMinutes * 60000;
      if (expiresAt <= now || dueAt > now + 2 * 86400000 || quiet(minuteInZone(dueAt, plan.timeZone), plan.reminders)) continue;
      events.push({ id: `block:${b.id}:${startsAt}:${plan.reminders.leadMinutes}`, kind: 'block', blockId: b.id,
        dueAt, expiresAt, lateUntil: startsAt + Math.min(5, b.durationMinutes) * 60000, startsAt, endsAt: expiresAt,
        title: b.title, body: `${time(b.startMinute)} · ${b.durationMinutes} minutes. ${b.checklist?.length ? `${b.checklist.length} tasks, one shared block.` : 'One task, one sitting.'}` });
    }
    if (plan.reminders.summary && !quiet(plan.reminders.summaryMinute, plan.reminders)) {
      for (let offset = 0; offset < 2; offset++) {
        const date = Calendar.addDays(today, offset);
        const dueAt = epoch(date, plan.reminders.summaryMinute, plan.timeZone);
        if (dueAt === null || dueAt + 60 * 60000 <= now) continue;
        // Count today's unfinished blocks, not every item in the user's life.
        const pending = plan.blocks.filter(b => b.date === date).map(b => resolve(b, state)).filter(b => !b.completed && !b.unavailable).length;
        if (!pending) continue;
        events.push({ id: `summary:${date}:${dueAt}`, kind: 'summary', blockId: null, dueAt, expiresAt: dueAt + 60 * 60000, lateUntil: dueAt + 60 * 60000,
          startsAt: dueAt, endsAt: dueAt + 60 * 60000, title: 'A little check-in',
          body: `${pending} of today's time blocks ${pending === 1 ? 'is' : 'are'} still open. Want to pick one or reshape your day?` });
      }
    }
    return { version: 1, generatedAt: now, timeZone: plan.timeZone, quietStart: plan.reminders.quietStart, quietEnd: plan.reminders.quietEnd,
      events: events.sort((a, b) => a.dueAt - b.dueAt) };
  }
  function layout(blocks) {
    const sorted = [...blocks].sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
    const groups = []; let group = [], end = -1;
    for (const block of sorted) {
      if (block.startMinute >= end && group.length) { groups.push(group); group = []; }
      group.push(block); end = Math.max(group.length === 1 ? -1 : end, block.startMinute + block.durationMinutes);
    }
    if (group.length) groups.push(group);
    return groups.flatMap(items => {
      const columns = [];
      const placed = items.map(b => {
        let column = columns.findIndex(endAt => endAt <= b.startMinute);
        if (column < 0) column = columns.length;
        columns[column] = b.startMinute + b.durationMinutes;
        return { ...b, column };
      });
      return placed.map(b => ({ ...b, columns: columns.length }));
    });
  }
  // This is a view of the schedule, not proof that a Focus session is running.
  function dayOverview(blocks, date, zone, now = Date.now()) {
    const today = Calendar.dateKeyInTimeZone(new Date(now), zone);
    const period = date === today ? 'today' : date < today ? 'past' : 'future';
    const pending = blocks.filter(b => b.date === date && !b.completed && !b.unavailable)
      .map(b => ({ block: b, start: epoch(b.date, b.startMinute, zone) }))
      .filter(item => item.start !== null).sort((a, b) => a.start - b.start || a.block.id.localeCompare(b.block.id));
    const current = period === 'today' ? pending.filter(item => item.start <= now && now < item.start + item.block.durationMinutes * 60000) : [];
    const next = period === 'past' ? null : pending.find(item => period === 'future' || item.start > now);
    return { period, current: current[0]?.block || null, next: next?.block || null,
      overlapping: Math.max(0, current.length - 1),
      earlier: period === 'today' ? pending.filter(item => item.start + item.block.durationMinutes * 60000 <= now).length : 0 };
  }
  return { MAX_BLOCKS, defaults, nudgeDefaults, validate, epoch, resolve, quiet, minuteInZone, time, reminderSnapshot, layout, dayOverview, validDate };
});
