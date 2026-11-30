(function attachLaptopLogic(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LaptopLogic = api;
})(typeof window !== 'undefined' ? window : null, function createLaptopLogic() {
  'use strict';

  const GOAL_MINUTES = 720;
  const MAX_DAILY_MINUTES = 1440;
  const MAX_ENTRIES = 10000;
  const MAX_NOTE_LENGTH = 500;
  const MIN_DATE = '2000-01-01';
  const DAY_MS = 86400000;
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UNSAFE_NOTE_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

  function invalid(field, error) { return { ok: false, field, error }; }

  function validateObject(payload, keys) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return invalid('payload', 'Laptop time data must be an object.');
    }
    const unknown = Object.keys(payload).find(key => !keys.includes(key));
    return unknown ? invalid(unknown, `Unknown laptop time field: ${unknown}.`) : null;
  }

  function validateId(id) {
    return typeof id === 'string' && UUID_PATTERN.test(id)
      ? { ok: true, value: id.toLowerCase() }
      : invalid('id', 'Use a valid UUID for the laptop time entry.');
  }

  function validateRevision(revision) {
    return Number.isSafeInteger(revision) && revision >= 0 && revision < Number.MAX_SAFE_INTEGER
      ? { ok: true, value: revision }
      : invalid('revision', 'Use a nonnegative safe revision number that can be advanced.');
  }

  function isCalendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }

  function localDateKey(now, timeZone) {
    const instant = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(instant.getTime())) throw new RangeError('Use a valid instant.');
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(instant);
    const part = type => parts.find(item => item.type === type).value;
    return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  }

  function validateTimeZone(value) {
    if (typeof value !== 'string') return invalid('timeZone', 'Choose a valid IANA time zone.');
    const timeZone = value.trim();
    if (!timeZone || timeZone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+\/-]*$/.test(timeZone)) {
      return invalid('timeZone', 'Choose a valid IANA time zone.');
    }
    try {
      localDateKey(new Date(0), timeZone);
    } catch {
      return invalid('timeZone', 'Choose a valid IANA time zone.');
    }
    return { ok: true, value: timeZone };
  }

  function validateFields(payload, now) {
    const zone = validateTimeZone(payload.timeZone);
    if (!zone.ok) return zone;
    if (!isCalendarDate(payload.date) || payload.date < MIN_DATE) {
      return invalid('date', `Choose a real date on or after ${MIN_DATE}.`);
    }
    let today;
    try { today = localDateKey(now, zone.value); }
    catch { return invalid('date', 'The current date could not be determined.'); }
    if (payload.date > today) return invalid('date', 'Log time for today or an earlier day, not a future day.');
    if (!Number.isInteger(payload.minutes) || payload.minutes < 1 || payload.minutes > MAX_DAILY_MINUTES) {
      return invalid('minutes', `Enter a whole number of minutes from 1 to ${MAX_DAILY_MINUTES}.`);
    }
    const note = payload.note === undefined ? '' : payload.note;
    if (typeof note !== 'string' || note.trim().length > MAX_NOTE_LENGTH || UNSAFE_NOTE_CHARACTERS.test(note)) {
      return invalid('note', `Notes must be text of at most ${MAX_NOTE_LENGTH} characters without unsafe control characters.`);
    }
    return { ok: true, value: {
      date: payload.date, minutes: payload.minutes, note: note.trim(), timeZone: zone.value,
    } };
  }

  function validateCreate(payload, now = new Date()) {
    const shape = validateObject(payload, ['id', 'date', 'minutes', 'note', 'timeZone']);
    if (shape) return shape;
    const id = validateId(payload.id);
    if (!id.ok) return id;
    const fields = validateFields(payload, now);
    return fields.ok ? { ok: true, value: { id: id.value, ...fields.value } } : fields;
  }

  function validateUpdate(payload, now = new Date()) {
    const shape = validateObject(payload, ['revision', 'date', 'minutes', 'note', 'timeZone']);
    if (shape) return shape;
    const revision = validateRevision(payload.revision);
    if (!revision.ok) return revision;
    const fields = validateFields(payload, now);
    return fields.ok ? { ok: true, value: { revision: revision.value, ...fields.value } } : fields;
  }

  function validateDelete(payload) {
    const shape = validateObject(payload, ['revision']);
    if (shape) return shape;
    const revision = validateRevision(payload.revision);
    return revision.ok ? { ok: true, value: { revision: revision.value } } : revision;
  }

  function formatMinutes(value) {
    const minutes = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return hours ? `${hours}h${remaining ? ` ${remaining}m` : ''}` : `${remaining}m`;
  }

  function shiftDate(date, days) {
    return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
  }

  function dailyTotals(entries, today) {
    const totals = new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || !isCalendarDate(entry.date) || entry.date < MIN_DATE || entry.date > today
        || !Number.isInteger(entry.minutes) || entry.minutes < 1 || entry.minutes > MAX_DAILY_MINUTES) continue;
      totals.set(entry.date, (totals.get(entry.date) || 0) + entry.minutes);
    }
    return totals;
  }

  function summarizeRange(totals, firstDate, lastDate) {
    const days = [];
    let totalMinutes = 0;
    let goalDays = 0;
    let activeDays = 0;
    const lastDay = Date.parse(`${lastDate}T00:00:00.000Z`);
    for (let instant = Date.parse(`${firstDate}T00:00:00.000Z`); instant <= lastDay; instant += DAY_MS) {
      const date = new Date(instant).toISOString().slice(0, 10);
      const minutes = totals.get(date) || 0;
      days.push({ date, minutes });
      totalMinutes += minutes;
      if (minutes >= GOAL_MINUTES) goalDays++;
      if (minutes > 0) activeDays++;
    }
    return {
      days, totalMinutes, averageMinutes: days.length ? totalMinutes / days.length : 0,
      goalDays, activeDays, totalDays: days.length, firstDate, lastDate,
    };
  }

  function summarize(entries, { today, period = 'week' } = {}) {
    if (!isCalendarDate(today) || today < MIN_DATE) throw new TypeError('Use a valid today date on or after 2000-01-01.');
    if (!['week', 'month', 'all'].includes(period)) throw new TypeError('Choose week, month, or all.');
    const totals = dailyTotals(entries, today);
    const firstLoggedDate = [...totals.keys()].sort()[0];
    let firstDate = period === 'all' ? (firstLoggedDate || today) : shiftDate(today, period === 'week' ? -6 : -29);
    if (firstLoggedDate && firstLoggedDate > firstDate) firstDate = firstLoggedDate;
    return { ...summarizeRange(totals, firstDate, today), todayMinutes: totals.get(today) || 0 };
  }

  // Baselines use completed calendar days only. Unlogged days count as zero only
  // after tracking began; today's in-progress total never lowers its own baseline.
  function analyzePatterns(entries, { today } = {}) {
    if (!isCalendarDate(today) || today < MIN_DATE) throw new TypeError('Use a valid today date on or after 2000-01-01.');
    const totals = dailyTotals(entries, today);
    const trackingStart = [...totals.keys()].sort()[0] || null;
    const todayMinutes = totals.get(today) || 0;
    const yesterday = shiftDate(today, -1);
    const recentWindowStart = shiftDate(today, -7);
    const recentStart = trackingStart && trackingStart < today
      ? (trackingStart > recentWindowStart ? trackingStart : recentWindowStart) : null;
    const recentSummary = recentStart ? summarizeRange(totals, recentStart, yesterday) : null;
    const recentAvailable = (recentSummary?.totalDays || 0) >= 3;
    const recent = {
      available: recentAvailable, dayCount: recentSummary?.totalDays || 0,
      firstDate: recentStart, lastDate: recentStart ? yesterday : null,
      averageMinutes: recentAvailable ? recentSummary.averageMinutes : null,
      todayDifferenceMinutes: recentAvailable ? todayMinutes - recentSummary.averageMinutes : null,
    };

    // Compare the same completed weekdays, not a partial week against seven days.
    // Monday has no completed current-week days, so there is no fair comparison yet.
    const completedDays = (new Date(`${today}T00:00:00.000Z`).getUTCDay() + 6) % 7;
    const currentStart = shiftDate(today, -completedDays);
    const previousStart = shiftDate(currentStart, -7);
    const weeklyAvailable = completedDays > 0 && trackingStart !== null && trackingStart <= previousStart;
    const compact = summary => ({
      totalMinutes: summary.totalMinutes, averageMinutes: summary.averageMinutes,
      activeDays: summary.activeDays, goalDays: summary.goalDays,
    });
    const current = weeklyAvailable ? compact(summarizeRange(totals, currentStart, yesterday)) : null;
    const previousEnd = completedDays ? shiftDate(yesterday, -7) : null;
    const previous = weeklyAvailable ? compact(summarizeRange(totals, previousStart, previousEnd)) : null;
    const weekly = {
      available: weeklyAvailable,
      reason: weeklyAvailable ? null : completedDays === 0 ? 'no-completed-days' : 'not-enough-history',
      completedDays, currentStart, currentEnd: completedDays ? yesterday : null,
      previousStart, previousEnd, current, previous,
      deltaAverageMinutes: weeklyAvailable ? current.averageMinutes - previous.averageMinutes : null,
      deltaTotalMinutes: weeklyAvailable ? current.totalMinutes - previous.totalMinutes : null,
    };
    return { todayMinutes, trackingStart, recent, weekly };
  }

  return {
    GOAL_MINUTES, MAX_DAILY_MINUTES, MAX_ENTRIES, MAX_NOTE_LENGTH,
    validateCreate, validateUpdate, validateId, validateDelete,
    localDateKey, formatMinutes, summarize, analyzePatterns,
  };
});
