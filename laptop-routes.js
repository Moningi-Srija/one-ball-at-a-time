const { LaptopError } = require('./laptop-store');

function registerLaptopRoutes(app, requireAuth, store) {
  const handle = action => async (req, res) => {
    try {
      return res.json(await action(req));
    } catch (error) {
      if (error instanceof LaptopError) {
        return res.status(error.status).json({ error: error.code, message: error.message, ...error.details });
      }
      console.error('Laptop time request failed:', error);
      return res.status(500).json({ error: 'laptop_request_failed', message: 'Could not save or load laptop time. Please try again.' });
    }
  };

  app.get('/api/laptop-time', requireAuth, handle(async () => {
    const [entries, importedFocusSessions] = await Promise.all([store.listEntries(), store.listFocusImports()]);
    return { entries, importedFocusSessions };
  }));
  app.post('/api/laptop-time', requireAuth, handle(async req => ({ entry: await store.createEntry(req.body) })));
  app.post('/api/laptop-time/from-focus', requireAuth, handle(async req => ({ entry: await store.importFocusSession(req.body) })));
  app.patch('/api/laptop-time/:id', requireAuth, handle(async req => ({ entry: await store.updateEntry(req.params.id, req.body) })));
  app.delete('/api/laptop-time/:id', requireAuth, handle(req => store.deleteEntry(req.params.id, req.body)));
}

module.exports = { registerLaptopRoutes };
