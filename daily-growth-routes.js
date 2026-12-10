const { DailyGrowthError } = require('./daily-growth-store');

function registerDailyGrowthRoutes(app, requireAuth, store) {
  const handle = action => async (req, res) => {
    try {
      return res.json(await action(req));
    } catch (error) {
      if (error instanceof DailyGrowthError) {
        return res.status(error.status).json({ error: error.code, message: error.message, ...error.details });
      }
      console.error('Daily improvement request failed:', error);
      return res.status(500).json({ error: 'daily_growth_request_failed', message: 'Could not save or load your daily improvement. Please try again.' });
    }
  };
  app.get('/api/daily-growth', requireAuth, handle(async () => ({ entries: await store.listEntries() })));
  app.put('/api/daily-growth/:date', requireAuth, handle(async req => ({ entry: await store.saveEntry(req.params.date, req.body) })));
}

module.exports = { registerDailyGrowthRoutes };
