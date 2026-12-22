const Logic = require('./day-plan-logic');
const express = require('express');
const Calendar = require('./goal-calendar-logic');
const { addDailyNudges } = require('./daily-nudges');

function registerDayPlanRoutes(app, requireAuth, db, cpProgress) {
  const handle = fn => async (req, res) => {
    try { await fn(req, res); } catch (error) {
      console.error('Day plan request failed:', error);
      res.status(500).json({ error: 'day_plan_failed', message: 'Could not load or save your day plan. Please try again.' });
    }
  };
  const planFrom = state => state.dayPlan == null ? null : Logic.validate(state.dayPlan);
  app.get('/api/day-plan', requireAuth, handle(async (req, res) => {
    const state = await db.getState();
    const checked = planFrom(state);
    if (checked && !checked.ok) throw new Error('Invalid stored day plan');
    res.json({ plan: checked?.value || null });
  }));
  app.put('/api/day-plan', requireAuth, express.json({ limit: '1mb' }), handle(async (req, res) => {
    const checked = Logic.validate(req.body);
    if (!checked.ok) return res.status(400).json({ error: 'invalid_day_plan', message: checked.error });
    const saved = await db.compareAndSetDayPlan(checked.value.revision, checked.value);
    if (!saved.ok) return res.status(409).json({ error: 'day_plan_conflict', message: 'Your plan changed on another device. The latest version is loaded; please make your change again.', plan: saved.current });
    res.json({ plan: saved.value });
  }));
  app.get('/api/day-plan/reminders', requireAuth, handle(async (req, res) => {
    const state = await db.getState();
    const checked = planFrom(state);
    if (checked && !checked.ok) throw new Error('Invalid stored day plan');
    const plan = checked?.value || Logic.defaults(), now = Date.now();
    const snapshot = Logic.reminderSnapshot(plan, state, now);
    // Older APKs only understand block/summary events. They must keep working
    // even after the owner enables additional nudges on a newer phone.
    if (req.query?.v !== '2') return res.json(snapshot);
    const today = Calendar.dateKeyInTimeZone(new Date(now), plan.timeZone);
    const [readingDates, spentPaise] = await Promise.all([
      plan.reminders.nudges.cpReading
        ? cpProgress.readingDates(Calendar.addDays(today, -1), Calendar.addDays(today, 1)) : [],
      plan.reminders.nudges.spending ? db.expenseTotalPaiseOn(today) : null,
    ]);
    res.json(addDailyNudges(snapshot, plan, state, { readingDates, spentPaise }, now));
  }));
}
module.exports = { registerDayPlanRoutes };
