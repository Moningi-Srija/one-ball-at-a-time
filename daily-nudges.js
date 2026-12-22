const Plan = require('./day-plan-logic');
const Calendar = require('./goal-calendar-logic');

// Pure projection. Routes prepare current DB data; the Android client validates
// it again before delivery. No PIN, task notes or study content enters this payload.
function addDailyNudges(snapshot, plan, state, { readingDates = [], spentPaise = null } = {}, now = Date.now()) {
  const events = [...snapshot.events], n = plan.reminders.nudges;
  const today = Calendar.dateKeyInTimeZone(new Date(now), plan.timeZone);
  const read = new Set(readingDates);
  const finished = new Set((state.log || []).map(task => task.id));
  const pendingTasks = [...new Map((state.active || []).filter(task => task && !task.completed && !finished.has(task.id))
    .map(task => [task.id, task])).values()];
  const pending = pendingTasks.length;
  function daily(kind, date, minute, title, body, taskId) {
    if (Plan.quiet(minute, plan.reminders)) return;
    const dueAt = Plan.epoch(date, minute, plan.timeZone);
    const dayEnd = Plan.epoch(Calendar.addDays(date, 1), 0, plan.timeZone);
    if (dueAt === null || dayEnd === null) return;
    const expiresAt = Math.min(dueAt + 60 * 60000, dayEnd);
    if (expiresAt <= now) return;
    // Time edits must not send the same daily nudge twice on one device.
    events.push({ id: `${kind}:${plan.timeZone}:${date}`, kind, blockId: null, ...(taskId ? { taskId } : {}),
      dueAt, expiresAt, lateUntil: expiresAt, startsAt: dueAt, endsAt: expiresAt, title, body });
  }
  for (let offset = 0; offset < 2; offset++) {
    const date = Calendar.addDays(today, offset);
    if (n.cpReading && !read.has(date)) daily('cp-reading', date, n.cpMinute, 'One idea is enough ✨',
      read.has(Calendar.addDays(date, -1))
        ? 'One idea today keeps your reading streak going. Open your CP bookshelf, read a little, and mark it read.'
        : 'A little click for your CP brain. Read one idea and mark it read—one page is a good start.');
    if (n.pendingTasks && pending) daily('pending-tasks', date, n.tasksMinute, 'A small next step?',
      `${pending} Top 5 ${pending === 1 ? 'task is' : 'tasks are'} still open. Pick one small step, or adjust the plan to fit your day.`);
    if (n.waitingTasks) {
      const dueAt = Plan.epoch(date, n.waitingMinute, plan.timeZone);
      if (dueAt === null) continue;
      // Match the board's existing age badges: full 24-hour days from createdAt,
      // never from startedAt or last edit. Missing dates must not become epoch 0.
      const at = Math.max(now, dueAt);
      const waiting = pendingTasks.filter(task => typeof task.id === 'string' && task.id.length > 0 && task.id.length <= 100
        && !/[\u0000-\u001f\u007f]/.test(task.id) && typeof task.title === 'string' && task.title.trim()
        && Number.isSafeInteger(task.createdAt) && task.createdAt > 0 && task.createdAt <= now
        && Math.floor((at - task.createdAt) / 86400000) >= n.minTaskAgeDays)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
      if (waiting) {
        const days = Math.floor((at - waiting.createdAt) / 86400000);
        const clean = waiting.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
        const chars = Array.from(clean), title = chars.slice(0, 80).join('') + (chars.length > 80 ? '…' : '');
        daily('waiting-task', date, n.waitingMinute, 'This one is still waiting for you',
          `“${title}” was added ${days} ${days === 1 ? 'day' : 'days'} ago. Still on your Top 5—take one small step today.`, waiting.id);
      }
    }
  }
  if (n.spending) {
    // Fail closed on missing/invalid totals; never infer spending from a cache.
    if (typeof spentPaise !== 'string' || !/^\d+$/.test(spentPaise)) throw new Error('Invalid spending total');
    const total = BigInt(spentPaise), limit = BigInt(n.dailyLimitPaise);
    const dayEnd = Plan.epoch(Calendar.addDays(today, 1), 0, plan.timeZone);
    if (total >= limit && dayEnd !== null && !Plan.quiet(Plan.minuteInZone(now, plan.timeZone), plan.reminders)) {
      const money = paise => `₹${(paise / 100n).toLocaleString('en-IN')}.${String(paise % 100n).padStart(2, '0')}`;
      const expiresAt = Math.min(now + 60 * 60000, dayEnd);
      // A stable ID deduplicates changes to the total or limit within this day.
      // Background sync discovers the threshold; it is not a bank push alert.
      events.push({ id: `spending-limit:${plan.timeZone}:${today}`, kind: 'spending-limit', blockId: null,
        dueAt: now, expiresAt, lateUntil: expiresAt, startsAt: now, endsAt: expiresAt,
        title: 'A little money check-in',
        body: `${money(total)} logged today · your limit is ${money(limit)}. Take a moment before the next spend.` });
    }
  }
  return { ...snapshot, version: 2, events: events.sort((a, b) => a.dueAt - b.dueAt) };
}
module.exports = { addDailyNudges };
