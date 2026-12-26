(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WidgetCollections = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const text = (value, max, multiline = false) => typeof value === 'string'
    ? Array.from(value.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g : /[\u0000-\u001f\u007f-\u009f]/g, ' ')
      .replace(/[\ud800-\udfff]/gu, ' ').trim()).slice(0, max).join('') : '';
  const stamp = (now, items) => ({ syncedAt: now.getTime(), items });
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function progress(trackers, now = new Date()) {
    if (!Array.isArray(trackers) || trackers.length > 100) return undefined;
    const seen = new Set(), items = [];
    for (const tracker of trackers) {
      if (!tracker || !uuid.test(tracker.id || '') || seen.has(tracker.id)) return undefined;
      const title = text(tracker.title, 120), unit = text(tracker.unit, 40);
      if (!title || ![tracker.current, tracker.target].every(value => typeof value === 'number'
        && Number.isFinite(value) && value >= 0 && value <= 1e9 && Number(value.toFixed(2)) === value)
        || tracker.target <= 0) return undefined;
      seen.add(tracker.id);
      items.push({ id: tracker.id, title, unit, current: tracker.current, target: tracker.target,
        style: tracker.style === 'ring' ? 'ring' : 'bar' });
    }
    return stamp(now, items);
  }
  function notes(reminders, now = new Date()) {
    if (!Array.isArray(reminders?.notes)) return undefined;
    const seen = new Set(), items = [];
    for (const note of reminders.notes) {
      const id = text(note?.id, 100), value = text(note?.text, 1000, true);
      if (!id || !value || seen.has(id)) return undefined;
      seen.add(id); items.push({ id, text: value });
    }
    // Existing APKs accept at most 30 offline notes per snapshot. Rotate that
    // small cache through the whole journal on daily app syncs, not just its
    // first 30 notes. This is a widget transport limit, never a journal limit.
    const cacheSize = 30;
    if (items.length <= cacheSize) return stamp(now, items);
    const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const start = ((day * cacheSize % items.length) + items.length) % items.length;
    return stamp(now, Array.from({ length: cacheSize }, (_, offset) => items[(start + offset) % items.length]));
  }
  function study(calendar, dateKey, now = new Date()) {
    if (!Array.isArray(calendar?.goals)) return undefined;
    const goals = calendar.goals.filter(goal => goal.date === dateKey);
    if (goals.some(goal => !text(goal.title, 160) || typeof goal.completed !== 'boolean')) return undefined;
    return { syncedAt: now.getTime(), dateKey, total: goals.length,
      completed: goals.filter(goal => goal.completed).length,
      items: [...goals].sort((a, b) => Number(a.completed) - Number(b.completed)).slice(0, 5)
        .map(goal => ({ title: text(goal.title, 160), completed: goal.completed })) };
  }
  function focus(sessions, dateKey, secondsForSaving, sessionDateKey, now = new Date()) {
    if (!Array.isArray(sessions)) return undefined;
    let seconds = 0, count = 0;
    for (const session of sessions) {
      if (session?.status !== 'finished' || sessionDateKey(session) !== dateKey) continue;
      const value = secondsForSaving(session, session.elapsedSeconds);
      if (!Number.isFinite(value) || value < 0) return undefined;
      seconds += value; count++;
    }
    if (!Number.isSafeInteger(seconds)) return undefined;
    return { syncedAt: now.getTime(), dateKey, seconds, count };
  }
  function expenses(records, dateKey, ranges, toPaise, now = new Date()) {
    if (!Array.isArray(records)) return undefined;
    const totals = Object.fromEntries(['day', 'week', 'month', 'all'].map(period => [period, { paise: 0, count: 0 }]));
    for (const record of records) {
      if (!record || typeof record.amount !== 'number' || !Number.isFinite(record.amount) || record.amount <= 0
        || !/^\d{4}-\d{2}-\d{2}$/.test(record.date)
        || !Number.isFinite(Date.parse(`${record.date}T00:00:00Z`))
        || new Date(`${record.date}T00:00:00Z`).toISOString().slice(0, 10) !== record.date) return undefined;
      const paise = toPaise(record);
      if (!Number.isSafeInteger(paise) || paise <= 0) return undefined;
      for (const period of Object.keys(totals)) {
        if (period !== 'all' && !(record.date >= ranges[period][0] && record.date < ranges[period][1])) continue;
        totals[period].paise += paise; totals[period].count++;
        if (!Number.isSafeInteger(totals[period].paise)) return undefined;
      }
    }
    return { syncedAt: now.getTime(), dateKey, ...totals };
  }
  return { progress, notes, study, focus, expenses };
}));
