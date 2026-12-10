(function attachDailyGrowthLogic(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.DailyGrowthLogic = api;
})(typeof window !== 'undefined' ? window : null, function createDailyGrowthLogic() {
  'use strict';

  const MAX_LENGTH = 140;
  const MAX_ENTRIES = 10000;
  const SAVE_FIELDS = ['improved', 'nextStep', 'timeZone', 'revision'];
  const ENTRY_FIELDS = ['date', ...SAVE_FIELDS, 'createdAt', 'updatedAt'];
  const invalid = (field, error) => ({ ok: false, field, error });
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const textLength = text => Array.from(text).length;

  function isCalendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value >= '2000-01-01';
  }

  function localDateKey(now, zone) {
    const instant = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(instant.getTime())) throw new RangeError('Use a valid instant.');
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(instant);
    const part = type => parts.find(item => item.type === type).value;
    return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  }

  function validateTimeZone(value) {
    if (typeof value !== 'string') return invalid('timeZone', 'Choose a valid time zone.');
    const zone = value.trim();
    if (!zone || zone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone)) return invalid('timeZone', 'Choose a valid time zone.');
    try { localDateKey(new Date(0), zone); } catch { return invalid('timeZone', 'Choose a valid time zone.'); }
    return { ok: true, value: zone };
  }

  function validateLine(value, field, required) {
    if (typeof value !== 'string') return invalid(field, 'Use a single line of text.');
    // Check before trimming: pasting a paragraph must not silently turn into a valid line.
    if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value) || /[\ud800-\udfff]/u.test(value)) {
      return invalid(field, 'Keep this to one line, without line breaks or control characters.');
    }
    const line = value.trim();
    if (required && !line) return invalid(field, 'Write one small thing you improved today.');
    if (textLength(line) > MAX_LENGTH) return invalid(field, `Keep this to ${MAX_LENGTH} characters or fewer.`);
    return { ok: true, value: line };
  }

  function validateSave(date, payload, now = new Date()) {
    if (!isObject(payload)) return invalid('entry', 'Use a valid daily improvement entry.');
    if (Object.keys(payload).some(key => !SAVE_FIELDS.includes(key))) return invalid('entry', 'This entry contains unknown fields.');
    if (!isCalendarDate(date)) return invalid('date', 'Choose a valid date on or after 1 January 2000.');
    const zone = validateTimeZone(payload.timeZone);
    if (!zone.ok) return zone;
    let today;
    try { today = localDateKey(now, zone.value); } catch { return invalid('date', 'Could not determine today’s date.'); }
    if (date > today) return invalid('date', 'You can reflect on today or an earlier day, not a future day.');
    const improved = validateLine(payload.improved, 'improved', true);
    if (!improved.ok) return improved;
    const nextStep = validateLine(payload.nextStep === undefined ? '' : payload.nextStep, 'nextStep', false);
    if (!nextStep.ok) return nextStep;
    const revision = payload.revision;
    if (revision !== null && (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER)) {
      return invalid('revision', 'Reload this entry before saving it again.');
    }
    return { ok: true, value: { date, improved: improved.value, nextStep: nextStep.value, timeZone: zone.value, revision } };
  }

  function validateEntries(entries) {
    if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return invalid('entries', 'Could not read your daily improvement history.');
    const seen = new Set();
    const value = [];
    for (const entry of entries) {
      if (!isObject(entry) || Object.keys(entry).some(key => !ENTRY_FIELDS.includes(key)) || !isCalendarDate(entry.date) || seen.has(entry.date)) {
        return invalid('entries', 'Could not read a daily improvement entry.');
      }
      const improved = validateLine(entry.improved, 'improved', true);
      const nextStep = validateLine(entry.nextStep, 'nextStep', false);
      const zone = validateTimeZone(entry.timeZone);
      if (!improved.ok || !nextStep.ok || !zone.ok || !Number.isSafeInteger(entry.revision) || entry.revision < 0) {
        return invalid('entries', 'Could not read a daily improvement entry.');
      }
      for (const field of ['createdAt', 'updatedAt']) {
        if (typeof entry[field] !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(entry[field]) || !Number.isFinite(Date.parse(entry[field]))) {
          return invalid('entries', 'Could not read a daily improvement timestamp.');
        }
      }
      if (Date.parse(entry.updatedAt) < Date.parse(entry.createdAt)) return invalid('entries', 'Could not read a daily improvement timestamp.');
      seen.add(entry.date);
      value.push({ date: entry.date, improved: improved.value, nextStep: nextStep.value, timeZone: zone.value,
        revision: entry.revision, createdAt: entry.createdAt, updatedAt: entry.updatedAt });
    }
    value.sort((a, b) => b.date.localeCompare(a.date));
    return { ok: true, value };
  }

  return { MAX_LENGTH, MAX_ENTRIES, localDateKey, textLength, validateSave, validateEntries };
});
