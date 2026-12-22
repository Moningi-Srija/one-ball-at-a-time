// Opt-in smoke check for an EMPTY disposable PostgreSQL cluster, never the app's .env.
// Usage: node scripts/check-day-plan-postgres.js /private/tmp/oneball-day-plan-qa.XXXXXX
const assert = require('node:assert/strict');
const socket = process.argv[2];
if (!/^\/private\/tmp\/oneball-day-plan-qa\.[A-Za-z0-9]+$/.test(socket || '')) {
  throw new Error('Use a disposable oneball-day-plan-qa socket directory, not your regular database.');
}
process.env.DATABASE_URL = `postgresql:///postgres?host=${encodeURIComponent(socket)}&port=55437`;
process.env.NODE_ENV = 'test';
const db = require('../db');
const L = require('../day-plan-logic');

(async () => {
  try {
    const existing = await db.pool.query("SELECT to_regclass('public.app_state') AS relation");
    assert.equal(existing.rows[0].relation, null, 'This check only runs against an empty test cluster.');
    await db.init();
    const initial = await db.getState();
    assert.equal(initial.dayPlan, null);
    const p = L.defaults('Asia/Kolkata');
    p.blocks = [{ id: 'qa-block', date: '2026-12-22', startMinute: 1140, durationMinutes: 40,
      title: 'QA block — one sitting', sourceType: 'custom', sourceId: null, category: null, completed: false }];
    assert.equal(L.validate(p).ok, true);
    const first = await db.compareAndSetDayPlan(0, p);
    assert.equal(first.value.revision, 1);
    const candidates = [1180, 1200].map(startMinute => ({ ...first.value, blocks: [{ ...p.blocks[0], startMinute }] }));
    const results = await Promise.all(candidates.map(candidate => db.compareAndSetDayPlan(1, candidate)));
    assert.equal(results.filter(r => r.ok).length, 1, 'Only one concurrent device should win.');
    assert.equal(results.filter(r => !r.ok).length, 1);
    const state = await db.getState();
    assert.equal(state.dayPlan.revision, 2);
    assert.deepEqual(state.active, initial.active); assert.deepEqual(state.log, initial.log);
    assert.deepEqual(state.goalCalendar, initial.goalCalendar);
    assert.deepEqual(await db.listFocusSessions(), []);
    const snapshot = L.reminderSnapshot(state.dayPlan, state, Date.parse('2026-12-22T12:30:00Z'));
    assert.equal(snapshot.events.length, 1);
    assert.equal(snapshot.events[0].dueAt, L.epoch('2026-12-22', state.dayPlan.blocks[0].startMinute - 5, 'Asia/Kolkata'));
    console.log('PASS: PostgreSQL initialization, persisted round-trip, concurrent revision conflict, reminder projection, and unrelated-data preservation.');
  } finally { await db.pool.end(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
