(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./goal-calendar-logic') : root.GoalCalendarLogic);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CPLearning = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Calendar) {
  'use strict';

  const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id);
  const validDay = day => typeof day === 'string' && day >= '2000-01-01' && !!Calendar.parseDateKey(day);
  const dayKey = (now = new Date(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone) => Calendar.dateKeyInTimeZone(now, zone);

  // One atomic key per idea/day: separate tabs cannot overwrite unrelated reads,
  // and repeated marks share the same key instead of minting more points.
  function createLocalStore(storage, namespace) {
    if (!['demo', 'private'].includes(namespace)) throw new TypeError('Invalid learning namespace.');
    const prefix = `one-ball-cp-learning-v1:${namespace}:`;
    function checkedId(id) { if (!validId(id)) throw new TypeError('Invalid idea ID.'); }
    function checkedDay(day) { if (!validDay(day)) throw new TypeError('Invalid reading date.'); }
    function read() {
      const reads = [], understood = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const fields = key.slice(prefix.length).split(':');
        const value = storage.getItem(key);
        // A key removed by another window during the scan is simply absent.
        if (value === null) continue;
        if (value !== '1') throw new Error('CP reading history is unreadable. Existing data was kept.');
        if (fields.length === 3 && fields[0] === 'read' && validDay(fields[1]) && validId(fields[2])) {
          reads.push({ date: fields[1], id: fields[2] });
        } else if (fields.length === 2 && fields[0] === 'understood' && validId(fields[1])) understood.push(fields[1]);
        else throw new Error('CP reading history is unreadable. Existing data was kept.');
      }
      return { reads, understood };
    }
    function mark(key, enabled) {
      const previous = storage.getItem(key);
      if (previous !== null && previous !== '1') throw new Error('This reading mark is unreadable. Existing data was kept.');
      const changed = (previous === '1') !== enabled;
      if (changed) {
        if (enabled) storage.setItem(key, '1'); else storage.removeItem(key);
      }
      return changed;
    }
    return {
      prefix, read,
      setRead(id, date, enabled = true) {
        checkedId(id); checkedDay(date);
        if (typeof enabled !== 'boolean') throw new TypeError('Use a boolean reading mark.');
        return mark(`${prefix}read:${date}:${id}`, enabled);
      },
      setUnderstood(id, enabled) {
        checkedId(id);
        if (typeof enabled !== 'boolean') throw new TypeError('Use a boolean understanding mark.');
        return mark(`${prefix}understood:${id}`, enabled);
      },
    };
  }

  function summarize(state, today, notes = []) {
    if (!validDay(today)) throw new TypeError('Invalid summary date.');
    const days = new Map();
    for (const read of state.reads) {
      if (!validDay(read.date) || !validId(read.id) || read.date > today) continue;
      if (!days.has(read.date)) days.set(read.date, new Set());
      days.get(read.date).add(read.id);
    }
    const dates = [...days.keys()].sort();
    let bestStreak = 0, run = 0, previous = null;
    for (const date of dates) {
      run = previous && Calendar.addDays(previous, 1) === date ? run + 1 : 1;
      bestStreak = Math.max(bestStreak, run);
      previous = date;
    }
    let currentStreak = 0;
    let cursor = days.has(today) ? today : Calendar.addDays(today, -1);
    while (days.has(cursor)) { currentStreak++; cursor = Calendar.addDays(cursor, -1); }
    const todayIds = days.get(today) || new Set();
    const readIds = new Set([...days.values()].flatMap(ids => [...ids]));
    const activeIds = new Set(notes.map(note => note.id));
    const understoodIds = new Set(state.understood.filter(id => activeIds.has(id)));
    return {
      todayIds, readIds, understoodIds,
      todayPoints: todayIds.size,
      totalPoints: [...days.values()].reduce((sum, ids) => sum + ids.size, 0),
      currentStreak, bestStreak,
      week: Array.from({ length: 7 }, (_, index) => {
        const date = Calendar.addDays(today, index - 6);
        return { date, count: days.get(date)?.size || 0 };
      }),
    };
  }

  function shelfTopics(notes, summary) {
    const topics = new Map();
    for (const note of notes) for (const tag of new Set(note.tags)) {
      if (tag === 'needs-review') continue;
      if (!topics.has(tag)) topics.set(tag, { tag, total: 0, read: 0, understood: 0 });
      const book = topics.get(tag);
      book.total++;
      if (summary.readIds.has(note.id)) book.read++;
      if (summary.understoodIds.has(note.id)) book.understood++;
    }
    return [...topics.values()].sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
  }

  return { createLocalStore, dayKey, summarize, shelfTopics, validId, validDay };
});
