const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Logic = require('./daily-growth-logic');

const NOW = new Date('2026-12-09T20:00:00Z');
const DATE = '2026-12-10';
const input = overrides => ({ improved: 'I understood one recursion pattern.', nextStep: 'Try it without notes.', timeZone: 'Asia/Kolkata', revision: null, ...overrides });
const entry = overrides => ({ date: DATE, ...input(), revision: 0, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), ...overrides });

test('daily growth logic supports browser and Node without dependencies', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('./daily-growth-logic'), 'utf8'), context);
  assert.equal(context.window.DailyGrowthLogic.MAX_LENGTH, 140);
  assert.equal(Logic.MAX_ENTRIES, 10000);
});

test('daily growth trims lines, defaults tomorrow and requires explicit create revision', () => {
  const saved = Logic.validateSave(DATE, input({ improved: '  One small step  ', nextStep: undefined }), NOW);
  assert.deepEqual(saved, { ok: true, value: { date: DATE, improved: 'One small step', nextStep: '', timeZone: 'Asia/Kolkata', revision: null } });
  for (const revision of [undefined, -1, 0.5, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(Logic.validateSave(DATE, input({ revision }), NOW).field, 'revision');
  }
  assert.equal(Logic.validateSave(DATE, input({ revision: 3 }), NOW).ok, true);
});

test('single lines allow at most 140 Unicode code points including emoji', () => {
  assert.equal(Logic.textLength('🎀a'), 2);
  for (const field of ['improved', 'nextStep']) {
    assert.equal(Logic.validateSave(DATE, input({ [field]: '🎀'.repeat(140) }), NOW).ok, true);
    assert.equal(Logic.validateSave(DATE, input({ [field]: '🎀'.repeat(141) }), NOW).field, field);
    for (const bad of ['line\nbreak', '\rword', 'a\tb', 'a\u0000b', 'a\u007fb', 'a\u0085b', 'a\u2028b', 'a\u2029b', 'bad\ud800', 'bad\udfff', 1, null]) {
      assert.equal(Logic.validateSave(DATE, input({ [field]: bad }), NOW).field, field);
    }
  }
  assert.equal(Logic.validateSave(DATE, input({ improved: '  ' }), NOW).field, 'improved');
  assert.equal(Logic.validateSave(DATE, input({ nextStep: '' }), NOW).ok, true);
  assert.equal(Logic.validateSave(DATE, input({ improved: '<script>alert(1)</script>' }), NOW).ok, true);
});

test('save rejects invalid structures and unknown fields', () => {
  for (const bad of [null, [], 1, 'hello', input({ date: DATE }), input({ admin: true })]) {
    assert.equal(Logic.validateSave(DATE, bad, NOW).ok, false);
  }
});

test('dates are real calendar dates from 2000 through today in the submitted time zone', () => {
  assert.equal(Logic.localDateKey(NOW, 'Asia/Kolkata'), '2026-12-10');
  assert.equal(Logic.localDateKey(NOW, 'America/Los_Angeles'), '2026-12-09');
  assert.equal(Logic.validateSave(DATE, input(), NOW).ok, true);
  assert.equal(Logic.validateSave(DATE, input({ timeZone: 'America/Los_Angeles' }), NOW).field, 'date');
  for (const bad of ['1999-12-31', '2026-02-29', '2026-13-01', '2026-01-32', '2026-12-11', '2026-1-01', null]) {
    assert.equal(Logic.validateSave(bad, input(), NOW).field, 'date');
  }
  for (const good of ['2000-01-01', '2024-02-29']) assert.equal(Logic.validateSave(good, input(), NOW).ok, true);
  for (const bad of ['', 'Not/AZone', '+05:30', null, 'UTC\nBAD']) {
    assert.equal(Logic.validateSave(DATE, input({ timeZone: bad }), NOW).field, 'timeZone');
  }
  assert.equal(Logic.validateSave(DATE, input(), new Date('bad')).ok, false);
});

test('history validates bounded unique complete entries and sorts newest first', () => {
  assert.deepEqual(Logic.validateEntries([]), { ok: true, value: [] });
  const result = Logic.validateEntries([entry({ date: '2026-12-09' }), entry()]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.map(item => item.date), [DATE, '2026-12-09']);
  for (const bad of [null, {}, [entry(), entry()], [entry({ revision: null })], [entry({ revision: '1' })],
    [entry({ improved: '' })], [entry({ nextStep: null })], [entry({ createdAt: 'not a timestamp' })],
    [entry({ updatedAt: '2020-01-01T00:00:00Z' })], [entry({ internal: 'private' })], Array(Logic.MAX_ENTRIES + 1).fill(entry())]) {
    assert.equal(Logic.validateEntries(bad).ok, false);
  }
});
