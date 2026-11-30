const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Logic = require('./laptop-logic');

const now = new Date('2026-11-30T12:00:00.000Z');
const id = '12345678-90ab-4cde-8f12-34567890abcd';
function create(overrides = {}) {
  return { id, date: '2026-11-30', minutes: 30, timeZone: 'Asia/Kolkata', note: '', ...overrides };
}
function update(overrides = {}) {
  const { id: ignored, ...entry } = create();
  return { revision: 0, ...entry, ...overrides };
}
function entry(date, minutes) { return { date, minutes }; }

test('exposes the same fixed-goal API in a browser without CommonJS', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('./laptop-logic'), 'utf8'), context);
  assert.equal(context.window.LaptopLogic.GOAL_MINUTES, 720);
  assert.equal(context.window.LaptopLogic.MAX_DAILY_MINUTES, 1440);
  assert.equal(context.window.LaptopLogic.MAX_ENTRIES, 10000);
  assert.equal(context.window.LaptopLogic.formatMinutes(125), '2h 5m');
});

test('validates creates, normalizes UUID and note/zone whitespace, defaults an omitted note', () => {
  assert.deepEqual(Logic.validateCreate(create(), now), { ok: true, value: create() });
  assert.deepEqual(Logic.validateCreate(create({ id: id.toUpperCase(), note: '  Read docs\nthen practised.  ', timeZone: ' Asia/Kolkata ' }), now), {
    ok: true, value: create({ note: 'Read docs\nthen practised.' }),
  });
  const { note: ignored, ...withoutNote } = create();
  assert.deepEqual(Logic.validateCreate(withoutNote, now), { ok: true, value: create() });
});

test('requires strict objects, valid UUIDs, revisions, and known fields', () => {
  for (const payload of [null, [], '', {}, create({ id: 'entry-1' }), create({ id: 2 }), create({ extra: true }), create({ revision: 0 })]) {
    assert.equal(Logic.validateCreate(payload, now).ok, false);
  }
  assert.deepEqual(Logic.validateId(id.toUpperCase()), { ok: true, value: id });
  assert.deepEqual(Logic.validateUpdate(update(), now), { ok: true, value: update() });
  for (const payload of [null, [], {}, update({ id }), update({ revision: -1 }), update({ revision: 1.5 }), update({ revision: '0' }), update({ revision: Number.MAX_SAFE_INTEGER })]) {
    assert.equal(Logic.validateUpdate(payload, now).ok, false);
  }
  assert.equal(Logic.validateUpdate(update({ revision: Number.MAX_SAFE_INTEGER - 1 }), now).ok, true);
});

test('delete accepts only a safe revision and never entry fields', () => {
  assert.deepEqual(Logic.validateDelete({ revision: 3 }), { ok: true, value: { revision: 3 } });
  for (const payload of [undefined, [], {}, { revision: -1 }, { revision: Number.MAX_SAFE_INTEGER }, { revision: 0, id }]) {
    assert.equal(Logic.validateDelete(payload).ok, false);
  }
});

test('accepts 1–1440 whole minutes but not numbers disguised as strings or nonfinite values', () => {
  for (const minutes of [1, 15, 720, 1440]) assert.equal(Logic.validateCreate(create({ minutes }), now).ok, true);
  for (const minutes of [undefined, null, '30', 0, -1, 1.5, NaN, Infinity, 1441]) {
    assert.equal(Logic.validateCreate(create({ minutes }), now).ok, false, String(minutes));
    assert.equal(Logic.validateUpdate(update({ minutes }), now).ok, false, String(minutes));
  }
});

test('requires real calendar dates from 2000 onwards and allows leap days', () => {
  for (const date of ['2000-01-01', '2000-02-29', '2024-02-29', '2026-11-30']) {
    assert.equal(Logic.validateCreate(create({ date }), now).ok, true, date);
  }
  for (const date of [undefined, '1999-12-31', '2026-02-29', '2026-04-31', '2026-13-01', '2026-11-00', '2026-1-01', '2026-12-01']) {
    assert.equal(Logic.validateCreate(create({ date }), now).ok, false, String(date));
  }
});

test('uses the submitted IANA time zone for the future-day boundary', () => {
  const nearMidnight = new Date('2026-11-30T20:00:00Z');
  assert.equal(Logic.localDateKey(nearMidnight, 'Asia/Kolkata'), '2026-12-01');
  assert.equal(Logic.localDateKey(nearMidnight, 'America/Los_Angeles'), '2026-11-30');
  assert.equal(Logic.validateCreate(create({ date: '2026-12-01' }), nearMidnight).ok, true);
  assert.equal(Logic.validateCreate(create({ date: '2026-12-01', timeZone: 'America/Los_Angeles' }), nearMidnight).ok, false);
  assert.equal(Logic.localDateKey('2026-01-01T00:00:00Z', 'America/Los_Angeles'), '2025-12-31');
  assert.equal(Logic.localDateKey(0, 'UTC'), '1970-01-01');
});

test('rejects missing or invalid time zones and invalid current instants', () => {
  for (const timeZone of [undefined, null, '', ' ', '+05:30', 'Mars/Olympus', 'UTC\u0000', 1, 'A'.repeat(101)]) {
    assert.equal(Logic.validateCreate(create({ timeZone }), now).ok, false, String(timeZone));
  }
  assert.equal(Logic.validateCreate(create({ timeZone: 'UTC' }), now).ok, true);
  assert.equal(Logic.validateCreate(create(), new Date('invalid')).ok, false);
  assert.throws(() => Logic.localDateKey(new Date('invalid'), 'UTC'), RangeError);
});

test('preserves literal text and code, with multiline notes but no unsafe control characters', () => {
  const note = '<script>alert(1)</script>\n\tfor (int i = 0; i < 3; ++i) {}';
  assert.equal(Logic.validateCreate(create({ note }), now).value.note, note);
  assert.equal(Logic.validateCreate(create({ note: 'x'.repeat(500) }), now).ok, true);
  for (const note of [null, 2, 'x'.repeat(501), 'a\u0000b', 'a\u0007b', 'a\u007fb']) {
    assert.equal(Logic.validateCreate(create({ note }), now).ok, false);
  }
});

test('formats minutes and handles invalid inputs without NaN output', () => {
  for (const [value, expected] of [[0,'0m'], [15,'15m'], [60,'1h'], [75,'1h 15m'], [720,'12h'], [1440,'24h'], [2.7,'3m'], [-1,'0m'], [NaN,'0m'], [Infinity,'0m']]) {
    assert.equal(Logic.formatMinutes(value), expected);
  }
});

test('summaries aggregate same-day entries and keep zero days after tracking begins', () => {
  const entries = [entry('2026-11-27', 300), entry('2026-11-27', 420), entry('2026-11-29', 60), entry('2026-11-30', 750)];
  const before = JSON.stringify(entries);
  const summary = Logic.summarize(entries, { today: '2026-11-30', period: 'week' });
  assert.deepEqual(summary, {
    days: [entry('2026-11-27',720), entry('2026-11-28',0), entry('2026-11-29',60), entry('2026-11-30',750)],
    totalMinutes: 1530, averageMinutes: 382.5, goalDays: 2, activeDays: 3, totalDays: 4,
    todayMinutes: 750, firstDate: '2026-11-27', lastDate: '2026-11-30',
  });
  assert.equal(JSON.stringify(entries), before);
});

test('rolling week and month exclude older totals but preserve internal zero days', () => {
  const entries = [entry('2026-10-01', 1440), entry('2026-11-01', 720), entry('2026-11-24', 300), entry('2026-11-30', 60)];
  const week = Logic.summarize(entries, { today: '2026-11-30', period: 'week' });
  assert.equal(week.firstDate, '2026-11-24');
  assert.equal(week.totalDays, 7);
  assert.equal(week.totalMinutes, 360);
  assert.equal(week.goalDays, 0);
  const month = Logic.summarize(entries, { today: '2026-11-30', period: 'month' });
  assert.equal(month.firstDate, '2026-11-01');
  assert.equal(month.totalDays, 30);
  assert.equal(month.totalMinutes, 1080);
  assert.equal(month.goalDays, 1);
  const all = Logic.summarize(entries, { today: '2026-11-30', period: 'all' });
  assert.equal(all.firstDate, '2026-10-01');
  assert.equal(all.totalDays, 61);
  assert.equal(all.totalMinutes, 2520);
  assert.equal(all.goalDays, 2);
});

test('empty summaries show zeroes for the selected period and do not invent prior history for all time', () => {
  for (const [period, count] of [['week',7], ['month',30], ['all',1]]) {
    const summary = Logic.summarize([], { today: '2026-11-30', period });
    assert.equal(summary.days.length, count);
    assert.equal(summary.totalDays, count);
    assert.equal(summary.days.every(day => day.minutes === 0), true);
    assert.equal(summary.averageMinutes, 0);
    assert.equal(summary.todayMinutes, 0);
    assert.equal(summary.goalDays, 0);
  }
});

test('summaries ignore malformed, fractional, negative, out-of-range and future entries', () => {
  const summary = Logic.summarize([
    null, {}, entry('2026-02-30', 60), entry('1999-12-31', 60), entry('2026-12-01', 720),
    entry('2026-11-27', -20), entry('2026-11-27', 1.5), entry('2026-11-27', Infinity),
    entry('2026-11-27', '720'), entry('2026-11-27', 1441), entry('2026-11-30', 60),
  ], { today: '2026-11-30', period: 'all' });
  assert.deepEqual(summary.days, [entry('2026-11-30',60)]);
  assert.equal(summary.totalMinutes, 60);
  assert.equal(Logic.summarize(null, { today: '2026-11-30' }).totalMinutes, 0);
});

test('calendar series crosses leap days, year ends and daylight-saving changes without skipping days', () => {
  const leap = Logic.summarize([entry('2024-02-28', 60)], { today: '2024-03-01', period: 'all' });
  assert.deepEqual(leap.days.map(day => day.date), ['2024-02-28','2024-02-29','2024-03-01']);
  const year = Logic.summarize([entry('2025-12-31', 60)], { today: '2026-01-02', period: 'all' });
  assert.deepEqual(year.days.map(day => day.date), ['2025-12-31','2026-01-01','2026-01-02']);
  const dst = Logic.summarize([entry('2026-03-07', 60)], { today: '2026-03-09', period: 'all' });
  assert.deepEqual(dst.days.map(day => day.date), ['2026-03-07','2026-03-08','2026-03-09']);
});

test('summaries fail explicitly for invalid date/period settings', () => {
  for (const today of [undefined, '2026-02-30', '1999-12-31']) {
    assert.throws(() => Logic.summarize([], { today }), TypeError);
  }
  assert.throws(() => Logic.summarize([], { today: '2026-11-30', period: 'year' }), TypeError);
});

test('recent baseline waits for three completed tracked days and excludes today', () => {
  const entries = [entry('2026-11-27', 120), entry('2026-11-28', 60), entry('2026-11-30', 720)];
  assert.equal(Logic.analyzePatterns(entries, { today: '2026-11-29' }).recent.available, false);
  assert.deepEqual(Logic.analyzePatterns(entries, { today: '2026-11-30' }).recent, {
    available: true, dayCount: 3, firstDate: '2026-11-27', lastDate: '2026-11-29',
    averageMinutes: 60, todayDifferenceMinutes: 660,
  });
});

test('recent baseline includes zero days but no days before tracking began', () => {
  const result = Logic.analyzePatterns([entry('2026-11-26', 240)], { today: '2026-11-30' });
  assert.equal(result.trackingStart, '2026-11-26');
  assert.equal(result.recent.dayCount, 4);
  assert.equal(result.recent.averageMinutes, 60);
  assert.equal(result.recent.todayDifferenceMinutes, -60);
});

test('recent baseline uses at most seven completed days, not every historical entry', () => {
  const result = Logic.analyzePatterns([
    entry('2026-11-01', 1440), entry('2026-11-22', 720),
    entry('2026-11-23', 210), entry('2026-11-29', 210), entry('2026-11-30', 60),
  ], { today: '2026-11-30' });
  assert.deepEqual(result.recent, {
    available: true, dayCount: 7, firstDate: '2026-11-23', lastDate: '2026-11-29',
    averageMinutes: 60, todayDifferenceMinutes: 0,
  });
});

test('new and empty histories do not produce a made-up recent average', () => {
  for (const entries of [[], [entry('2026-11-30', 90)], [entry('2026-12-01', 90)]]) {
    const result = Logic.analyzePatterns(entries, { today: '2026-11-30' });
    assert.deepEqual(result.recent, {
      available: false, dayCount: 0, firstDate: null, lastDate: null,
      averageMinutes: null, todayDifferenceMinutes: null,
    });
  }
});

test('weekly patterns compare the same Monday-through-yesterday weekdays, excluding today', () => {
  const entries = [
    entry('2026-11-23', 60), entry('2026-11-24', 120), entry('2026-11-26', 720),
    entry('2026-11-30', 180), entry('2026-12-01', 720), entry('2026-12-03', 1440),
  ];
  const before = JSON.stringify(entries);
  assert.deepEqual(Logic.analyzePatterns(entries, { today: '2026-12-03' }).weekly, {
    available: true, reason: null, completedDays: 3,
    currentStart: '2026-11-30', currentEnd: '2026-12-02',
    previousStart: '2026-11-23', previousEnd: '2026-11-25',
    current: { totalMinutes: 900, averageMinutes: 300, activeDays: 2, goalDays: 1 },
    previous: { totalMinutes: 180, averageMinutes: 60, activeDays: 2, goalDays: 0 },
    deltaAverageMinutes: 240, deltaTotalMinutes: 720,
  });
  assert.equal(JSON.stringify(entries), before);
});

test('Monday does not compare zero current-week days against last week', () => {
  const result = Logic.analyzePatterns([entry('2026-11-23', 720), entry('2026-11-30', 720)], { today: '2026-11-30' });
  assert.equal(result.weekly.available, false);
  assert.equal(result.weekly.reason, 'no-completed-days');
  assert.equal(result.weekly.completedDays, 0);
  assert.equal(result.weekly.currentEnd, null);
  assert.equal(result.weekly.previousEnd, null);
  assert.equal(result.weekly.current, null);
  assert.equal(result.weekly.previous, null);
  assert.equal(result.weekly.deltaAverageMinutes, null);
});

test('weekly comparison waits until tracking covers the previous Monday', () => {
  const result = Logic.analyzePatterns([entry('2026-11-24', 720)], { today: '2026-12-03' });
  assert.equal(result.weekly.available, false);
  assert.equal(result.weekly.reason, 'not-enough-history');
  assert.equal(result.weekly.completedDays, 3);
  assert.equal(result.weekly.previousStart, '2026-11-23');
  assert.equal(result.weekly.current, null);
  assert.equal(result.weekly.deltaTotalMinutes, null);
});

test('weekly comparison handles a zero previous baseline without dividing by zero', () => {
  const result = Logic.analyzePatterns([
    entry('2026-11-01', 30), entry('2026-11-30', 60),
  ], { today: '2026-12-01' });
  assert.equal(result.weekly.available, true);
  assert.equal(result.weekly.completedDays, 1);
  assert.equal(result.weekly.previous.averageMinutes, 0);
  assert.equal(result.weekly.current.averageMinutes, 60);
  assert.equal(result.weekly.deltaAverageMinutes, 60);
});

test('weekly comparison crosses year boundaries using calendar weekdays', () => {
  const result = Logic.analyzePatterns([
    entry('2025-12-22', 120), entry('2025-12-29', 60), entry('2026-01-01', 30),
  ], { today: '2026-01-04' });
  assert.equal(result.weekly.completedDays, 6);
  assert.equal(result.weekly.currentStart, '2025-12-29');
  assert.equal(result.weekly.currentEnd, '2026-01-03');
  assert.equal(result.weekly.previousStart, '2025-12-22');
  assert.equal(result.weekly.previousEnd, '2025-12-27');
  assert.equal(result.weekly.deltaTotalMinutes, -30);
  assert.equal(result.weekly.current.averageMinutes, 15);
});

test('pattern analysis shares summary validation and ignores malformed or future entries', () => {
  const result = Logic.analyzePatterns([
    null, entry('1999-12-31', 30), entry('2026-02-30', 30), entry('2026-11-27', -60),
    entry('2026-11-27', 1.5), entry('2026-11-27', 90), entry('2026-12-01', 1440),
  ], { today: '2026-11-30' });
  assert.equal(result.trackingStart, '2026-11-27');
  assert.equal(result.recent.averageMinutes, 30);
  assert.equal(result.todayMinutes, 0);
  for (const today of [undefined, '2026-02-30', '1999-12-31']) {
    assert.throws(() => Logic.analyzePatterns([], { today }), TypeError);
  }
});
