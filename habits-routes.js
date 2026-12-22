const { HabitsError } = require('./habits-store');

function registerHabitsRoutes(app, requireAuth, store) {
  const handle = action => async (req, res) => {
    try { return res.json(await action(req)); }
    catch (error) {
      if (error instanceof HabitsError) return res.status(error.status).json({ error: error.code, message: error.message, ...error.details });
      console.error('Habit check-in request failed:', error);
      return res.status(500).json({ error: 'habits_request_failed', message: 'Could not load or save your habits. Please try again.' });
    }
  };
  app.get('/api/habits', requireAuth, handle(async req => ({ marks: await store.listMarks(req.query.from, req.query.to) })));
  app.put('/api/habits/:date/:habitId', requireAuth, handle(async req => ({ mark: await store.saveMark(req.params.date, req.params.habitId, req.body) })));
}
module.exports = { registerHabitsRoutes };
