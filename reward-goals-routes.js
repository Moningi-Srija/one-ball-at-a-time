const { RewardGoalError } = require('./reward-goals-store');
function registerRewardGoalsRoutes(app, requireAuth, store) {
  const handle = action => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) {
      if (error instanceof RewardGoalError) return res.status(error.status).json({ error: 'reward_goal_error', message: error.message });
      console.error('Reward goal request failed:', error);
      res.status(500).json({ error: 'reward_goal_failed', message: 'Could not load or save rewards. Please try again.' });
    }
  };
  app.get('/api/reward-goals', requireAuth, handle(async () => ({ goals: await store.list() })));
  app.post('/api/reward-goals', requireAuth, handle(async req => ({ goal: await store.create(req.body) })));
  app.post('/api/reward-goals/transfers', requireAuth, handle(req => store.transfer(req.body)));
  app.patch('/api/reward-goals/order', requireAuth, handle(async req => ({ goals: await store.reorder(req.body) })));
  app.patch('/api/reward-goals/:id', requireAuth, handle(async req => ({ goal: await store.edit(req.params.id, req.body) })));
  app.post('/api/reward-goals/:id/claim', requireAuth, handle(async req => ({ goal: await store.claim(req.params.id, req.body) })));
  app.post('/api/reward-goals/:id/unclaim', requireAuth, handle(async req => ({ goal: await store.claim(req.params.id, req.body, true) })));
  app.delete('/api/reward-goals/:id', requireAuth, handle(req => store.remove(req.params.id, req.body)));
}
module.exports = { registerRewardGoalsRoutes };
