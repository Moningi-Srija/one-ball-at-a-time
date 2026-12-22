const express = require('express');
const { CPProgressError } = require('./cp-progress-store');
function registerCPProgressRoutes(app, requireAuth, store) {
  const handle = action => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) {
      if (error instanceof CPProgressError) return res.status(error.status).json({ error: error.code, message: error.message });
      console.error('CP progress request failed:', error);
      res.status(500).json({ error: 'cp_progress_failed', message: 'Could not sync CP progress. Your existing progress is safe; please retry.' });
    }
  };
  app.get('/api/cp-progress', requireAuth, handle(async () => ({ state: await store.get() })));
  app.put('/api/cp-progress/mark', requireAuth, handle(req => store.set(req.body)));
  app.post('/api/cp-progress/import', requireAuth, express.json({ limit: '1mb' }), handle(async req => ({ state: await store.migrate(req.body) })));
}
module.exports = { registerCPProgressRoutes };
