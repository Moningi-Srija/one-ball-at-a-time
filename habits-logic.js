(function attach(root, factory) {
  const api = factory(typeof module !== 'undefined' && module.exports ? require('./goal-calendar-logic') : root.GoalCalendarLogic);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HabitsLogic = api;
})(typeof window !== 'undefined' ? window : null, function createHabitsLogic(Dates) {
  const HABITS = Object.freeze([
    Object.freeze({ id: 'protein', title: 'Protein intake', detail: 'A little care from the inside.', icon: '◒', color: 'peach', points: 0.25 }),
    Object.freeze({ id: 'bath', title: 'Take a bath', detail: 'Fresh start, fresh energy.', icon: '≈', color: 'lilac', points: 0.25 }),
    Object.freeze({ id: 'walk', title: 'Go for a walk', detail: 'Move a little. Step outside.', icon: '↗', color: 'mint', points: 1 }),
    Object.freeze({ id: 'laptop', title: 'Sit down at my laptop', detail: 'Showing up counts.', icon: '⌨', color: 'rose', points: 0.25 }),
    Object.freeze({ id: 'cp_sitting', title: 'CP sitting · 2 hours minimum', detail: '2+ hours of CP today. Breaks welcome.', icon: '⌘', color: 'lilac', points: 1 }),
    Object.freeze({ id: 'substack_post', title: 'Substack post', detail: 'Publish a post today.', icon: '✎', color: 'peach', points: 0.25 }),
  ]);
  const MAX_DAILY_POINTS = HABITS.reduce((sum, habit) => sum + habit.points, 0);
  const IDS = new Set(HABITS.map(habit => habit.id));
  const validDate = date => !!Dates.parseDateKey(date) && date >= '2000-01-01';
  const validRevision = revision => Number.isSafeInteger(revision) && revision >= 0 && revision < Number.MAX_SAFE_INTEGER;
  const invalid = error => ({ ok: false, error });

  function validateRange(from, to) {
    if (!validDate(from) || !validDate(to) || from > to || to > Dates.addDays(from, 30)) {
      return invalid('Choose a real date range of up to 31 days.');
    }
    return { ok: true, value: { from, to } };
  }

  function validateSave(date, habitId, payload, now = new Date()) {
    if (!validDate(date) || !IDS.has(habitId)) return invalid('Choose a valid habit and date.');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || Object.keys(payload).some(key => !['completed', 'revision', 'timeZone'].includes(key))) return invalid('Invalid habit check-in.');
    if (typeof payload.completed !== 'boolean') return invalid('A check-in must be checked or unchecked.');
    if (payload.revision !== null && !validRevision(payload.revision)) return invalid('Reload your habits before trying again.');
    if (typeof payload.timeZone !== 'string' || !payload.timeZone || payload.timeZone.length > 100) return invalid('Choose a valid time zone.');
    let today;
    try { today = Dates.dateKeyInTimeZone(now, payload.timeZone); }
    catch { return invalid('Choose a valid time zone.'); }
    if (date > today) return invalid('You can check in for today or a past day, not the future.');
    return { ok: true, value: { date, habitId, completed: payload.completed, revision: payload.revision, timeZone: payload.timeZone } };
  }

  function validateMarks(marks) {
    if (!Array.isArray(marks) || marks.length > 200000) return invalid('Could not read your habit history.');
    const seen = new Set();
    const result = [];
    for (const mark of marks) {
      if (!mark || !validDate(mark.date) || !IDS.has(mark.habitId) || typeof mark.completed !== 'boolean'
        || !validRevision(mark.revision)) return invalid('Could not read your habit history.');
      const key = `${mark.date}/${mark.habitId}`;
      if (seen.has(key)) return invalid('Duplicate habit check-in.');
      seen.add(key);
      result.push({ date: mark.date, habitId: mark.habitId, completed: mark.completed, revision: mark.revision });
    }
    return { ok: true, value: result };
  }

  function weekDates(date) {
    if (!validDate(date)) throw new TypeError('Choose a valid date.');
    const start = Dates.addDays(date, -((Dates.parseDateKey(date).getUTCDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => Dates.addDays(start, i));
  }
  function countForDay(marks, date) {
    return HABITS.filter(habit => marks.some(mark => mark.date === date && mark.habitId === habit.id && mark.completed)).length;
  }
  function rewardForDay(marks, date) {
    const done = new Set(marks.filter(mark => mark.date === date && mark.completed).map(mark => mark.habitId));
    return { date, completedHabits: HABITS.filter(habit => done.has(habit.id)).map(habit => habit.id) };
  }
  const rewardPoints = reward => HABITS.reduce((sum, habit) => sum + (reward?.completedHabits?.includes(habit.id) ? habit.points : 0), 0);
  function rewardDays(marks) {
    return [...new Set(marks.map(mark => mark.date))].sort().map(date => rewardForDay(marks, date)).filter(reward => rewardPoints(reward) > 0);
  }
  function validateRewards(rewards) {
    if (!Array.isArray(rewards) || rewards.length > 40000) return invalid('Could not read your habit bonuses.');
    const seen = new Set(), result = [];
    for (const reward of rewards) {
      if (!reward || !validDate(reward.date) || seen.has(reward.date)
        || !Array.isArray(reward.completedHabits) || reward.completedHabits.length > HABITS.length
        || reward.completedHabits.some(id => !IDS.has(id)) || new Set(reward.completedHabits).size !== reward.completedHabits.length) {
        return invalid('Could not read your habit bonuses.');
      }
      seen.add(reward.date);
      result.push({ date: reward.date, completedHabits: HABITS.filter(habit => reward.completedHabits.includes(habit.id)).map(habit => habit.id) });
    }
    return { ok: true, value: result };
  }
  // Read-only score entries, never stored in or edited through the task log.
  // Calendar-date rewards are projected to local noon, not a made-up finish time.
  function rewardEntries(rewards) {
    return rewards.flatMap(reward => {
      const [year, month, day] = reward.date.split('-').map(Number);
      const completedAt = new Date(year, month - 1, day, 12).getTime();
      return HABITS.filter(habit => reward.completedHabits.includes(habit.id)).map(habit => ({
        id: `habit-bonus:${reward.date}:${habit.id === 'cp_sitting' ? 'cp' : habit.id}`,
        title: habit.title, points: habit.points, category: habit.id === 'cp_sitting' ? 'empire_building' : 'habit_rewards',
        source: 'habit', date: reward.date, completedAt,
      }));
    });
  }
  return { HABITS, MAX_DAILY_POINTS, validDate, validateRange, validateSave, validateMarks, weekDates, countForDay,
    rewardForDay, rewardPoints, rewardDays, validateRewards, rewardEntries,
    addDays: Dates.addDays, dateKeyInTimeZone: Dates.dateKeyInTimeZone };
});
