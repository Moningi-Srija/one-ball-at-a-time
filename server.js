const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const db = require('./db');
const { createProgressStore } = require('./progress-store');
const { registerProgressRoutes } = require('./progress-routes');
const { createRewardGoalsStore } = require('./reward-goals-store');
const { registerRewardGoalsRoutes } = require('./reward-goals-routes');
const { createLaptopStore } = require('./laptop-store');
const { registerLaptopRoutes } = require('./laptop-routes');
const { createDailyGrowthStore } = require('./daily-growth-store');
const { registerDailyGrowthRoutes } = require('./daily-growth-routes');
const { createHabitsStore } = require('./habits-store');
const { registerHabitsRoutes } = require('./habits-routes');
const { createCPProgressStore } = require('./cp-progress-store');
const { registerCPProgressRoutes } = require('./cp-progress-routes');
const { registerDayPlanRoutes } = require('./day-plan-routes');
const { createFixedWindowLimiter, timingSafeStringEqual } = require('./security');
const { validateCountdowns } = require('./countdown-validation');
const { validateExpense, validateExpenseFilters, validateExpenseId } = require('./expense-validation');
const { validateGoalCalendar } = require('./goal-calendar-logic');
const { validateReminders } = require('./notes-logic');
const { validateWinterArcSettings } = require('./winter-arc-logic');
const { validateSettings: validateSlotSettings } = require('./board-slots');
const {
  validateEmptyAction,
  validateFocusFilters,
  validateFocusFinish,
  validateFocusId,
  validateFocusStart,
  validateFocusUpdate,
} = require('./focus-validation');

const app = express();
const PORT = process.env.PORT || 8791;
const ACCESS_PIN = process.env.ACCESS_PIN || '';
const isProduction = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || (isProduction
  ? crypto.randomBytes(32).toString('hex')
  : 'one-ball-at-a-time-dev-secret');
const trustProxy = process.env.TRUST_PROXY === '1' || (isProduction && process.env.RENDER === 'true') ? 1 : false;
const loginLimiter = createFixedWindowLimiter({ maxAttempts: 5, windowMs: 15 * 60 * 1000 });

if (isProduction && !process.env.SESSION_SECRET) {
  console.warn('WARNING: SESSION_SECRET is not configured. Sessions will be signed with a temporary secret and reset on restart.');
}
if (isProduction && !ACCESS_PIN) {
  console.warn('WARNING: ACCESS_PIN is not configured. Private login will remain unavailable.');
}

app.disable('x-powered-by');
app.enable('strict routing');
const standardJsonParser = express.json({ limit: '100kb' });
app.use((req, res, next) => {
  // Collection routes install their larger parsers only after access is checked.
  if (['/api/goal-calendar', '/api/day-plan', '/api/cp-progress/import', '/api/reminders'].includes(req.path)) return next();
  return standardJsonParser(req, res, next);
});
app.set('trust proxy', trustProxy);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'"
    ].join('; ')
  });
  next();
});
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(session({
  store: new pgSession({ pool: db.pool, tableName: 'user_sessions', createTableIfMissing: true }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 * 90, // 90 days
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  },
}));

function requireAuth(req, res, next) {
  if (req.session && req.session.authed) return next();
  res.status(401).json({ error: 'unauthorized' });
}

app.post('/api/login', (req, res) => {
  const { pin } = req.body || {};
  const loginKey = req.ip || req.socket.remoteAddress || 'unknown';
  const blockedFor = loginLimiter.retryAfter(loginKey);
  if (blockedFor) {
    res.set('Retry-After', String(blockedFor));
    return res.status(429).json({ error: 'too_many_attempts', retryAfter: blockedFor });
  }
  if (!ACCESS_PIN) {
    return res.status(500).json({ error: 'server has no ACCESS_PIN configured' });
  }
  if (typeof pin !== 'string' || pin.length > 40 || !timingSafeStringEqual(pin, ACCESS_PIN)) {
    const retryAfter = loginLimiter.recordFailure(loginKey);
    if (retryAfter) {
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'too_many_attempts', retryAfter });
    }
    return res.status(401).json({ error: 'wrong pin' });
  }
  loginLimiter.reset(loginKey);
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'failed to create session' });
    req.session.authed = true;
    req.session.save(saveErr => {
      if (saveErr) return res.status(500).json({ error: 'failed to save session' });
      res.json({ ok: true });
    });
  });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/session', (req, res) => {
  res.json({ authed: !!(req.session && req.session.authed) });
});

app.get('/api/state', requireAuth, async (req, res) => {
  try {
    const state = await db.getState();
    res.json(state);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to load state' });
  }
});

app.put('/api/active', requireAuth, async (req, res) => {
  try {
    await db.setState('active', req.body);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to save active' });
  }
});

app.put('/api/log', requireAuth, async (req, res) => {
  try {
    await db.setState('log', req.body);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to save log' });
  }
});

app.put('/api/targets', requireAuth, async (req, res) => {
  try {
    await db.setState('targets', req.body);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to save targets' });
  }
});

app.put('/api/winter-arc', requireAuth, async (req, res) => {
  const result = validateWinterArcSettings(req.body);
  if (!result.ok) {
    return res.status(400).json({
      error: 'invalid_winter_arc_settings',
      field: result.field,
      message: result.error,
    });
  }
  try {
    await db.setState('winterArc', result.value);
    return res.json({ settings: result.value });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'failed_to_save_winter_arc' });
  }
});

app.put('/api/slot-settings', requireAuth, async (req, res) => {
  const result = validateSlotSettings(req.body);
  if (!result.ok) {
    return res.status(400).json({
      error: 'invalid_slot_settings',
      field: result.field,
      message: result.error,
    });
  }
  try {
    const saved = await db.compareAndSetSlotSettings(result.value.revision, result.value);
    if (!saved.ok) {
      return res.status(409).json({
        error: 'slot_settings_conflict',
        message: 'Your slot settings changed in another tab or device. The latest version has been loaded; try again.',
        slotSettings: saved.current,
      });
    }
    return res.json({ slotSettings: saved.value });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'failed_to_save_slot_settings' });
  }
});

// Notes have no fixed count cap. Keep a bounded request size for this full-list
// save, without raising the limit for unrelated APIs or unauthenticated requests.
app.put('/api/reminders', requireAuth, express.json({ limit: '5mb' }), async (req, res) => {
  const result = validateReminders(req.body);
  if (!result.ok) {
    return res.status(400).json({
      error: 'invalid_reminders',
      field: result.field,
      message: result.error,
    });
  }
  try {
    const saved = await db.compareAndSetReminders(result.value.revision, result.value);
    if (!saved.ok) {
      return res.status(409).json({
        error: 'reminders_conflict',
        message: 'Your notes changed in another tab or device. The latest version has been loaded; try your change again.',
        reminders: saved.current,
      });
    }
    return res.json({ reminders: saved.value });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'failed_to_save_reminders' });
  }
}, (error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'reminders_payload_too_large',
      message: 'This journal is too large to save in one request. Your saved notes are unchanged; keep your draft and ask for help expanding storage.' });
  }
  return next(error);
});

app.put(
  '/api/goal-calendar',
  requireAuth,
  // A fully populated 1,000-goal calendar can be larger than the app's normal API payloads.
  express.json({ limit: '1mb' }),
  async (req, res) => {
    const result = validateGoalCalendar(req.body);
    if (!result.ok) {
      return res.status(400).json({
        error: 'invalid_goal_calendar',
        field: result.field,
        message: result.error,
      });
    }
    try {
      const saved = await db.compareAndSetGoalCalendar(result.value.revision, result.value);
      if (!saved.ok) {
        return res.status(409).json({
          error: 'goal_calendar_conflict',
          message: 'This goal calendar changed in another tab or device. Reload the latest version and try again.',
          goalCalendar: saved.current,
        });
      }
      return res.json({ goalCalendar: saved.value });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: 'failed_to_save_goal_calendar' });
    }
  }
);

app.put('/api/frog', requireAuth, async (req, res) => {
  try {
    await db.setState('frog', req.body);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to save frog' });
  }
});

app.put('/api/countdowns', requireAuth, async (req, res) => {
  const result = validateCountdowns(req.body);
  if (!result.ok) {
    return res.status(400).json({ error: 'invalid_countdowns', message: result.error });
  }

  try {
    await db.setState('countdowns', result.value);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'failed to save countdowns' });
  }
});

function sendExpenseValidationError(res, result, code = 'invalid_expense') {
  return res.status(400).json({
    error: code,
    field: result.field,
    message: result.error,
  });
}

app.get('/api/expenses', requireAuth, async (req, res) => {
  const result = validateExpenseFilters(req.query);
  if (!result.ok) return sendExpenseValidationError(res, result, 'invalid_expense_filters');

  try {
    const expenses = await db.listExpenses(result.value);
    res.json({ expenses });
  } catch (error) {
    console.error('Failed to load expenses:', error);
    res.status(500).json({ error: 'failed_to_load_expenses' });
  }
});

app.post('/api/expenses', requireAuth, async (req, res) => {
  const result = validateExpense(req.body);
  if (!result.ok) return sendExpenseValidationError(res, result);

  try {
    const expense = await db.createExpense(result.value);
    res.status(201).json({ expense });
  } catch (error) {
    console.error('Failed to create expense:', error);
    res.status(500).json({ error: 'failed_to_create_expense' });
  }
});

app.put('/api/expenses/:id', requireAuth, async (req, res) => {
  const id = validateExpenseId(req.params.id);
  if (!id.ok) return sendExpenseValidationError(res, id, 'invalid_expense_id');
  const result = validateExpense(req.body);
  if (!result.ok) return sendExpenseValidationError(res, result);

  try {
    const expense = await db.updateExpense(id.value, result.value);
    if (!expense) return res.status(404).json({ error: 'expense_not_found' });
    res.json({ expense });
  } catch (error) {
    console.error('Failed to update expense:', error);
    res.status(500).json({ error: 'failed_to_update_expense' });
  }
});

app.delete('/api/expenses/:id', requireAuth, async (req, res) => {
  const id = validateExpenseId(req.params.id);
  if (!id.ok) return sendExpenseValidationError(res, id, 'invalid_expense_id');

  try {
    const deleted = await db.deleteExpense(id.value);
    if (!deleted) return res.status(404).json({ error: 'expense_not_found' });
    res.json({ ok: true });
  } catch (error) {
    console.error('Failed to delete expense:', error);
    res.status(500).json({ error: 'failed_to_delete_expense' });
  }
});

function sendFocusValidationError(res, result, code = 'invalid_focus_session') {
  return res.status(400).json({
    error: code,
    field: result.field,
    message: result.error,
  });
}

function sendFocusDatabaseError(res, error, fallbackCode) {
  if (error instanceof db.FocusSessionError) {
    if (error.code === 'session_not_found') {
      return res.status(404).json({ error: 'focus_session_not_found' });
    }
    return res.status(409).json({ error: error.code, message: error.message });
  }
  console.error(`Focus session error (${fallbackCode}):`, error);
  return res.status(500).json({ error: fallbackCode });
}

app.get('/api/focus-sessions', requireAuth, async (req, res) => {
  const result = validateFocusFilters(req.query);
  if (!result.ok) return sendFocusValidationError(res, result, 'invalid_focus_session_filters');

  try {
    const sessions = await db.listFocusSessions(result.value);
    return res.json({ sessions });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_load_focus_sessions');
  }
});

app.get('/api/focus-sessions/active', requireAuth, async (req, res) => {
  try {
    const activeSession = await db.getActiveFocusSession();
    return res.json({ session: activeSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_load_active_focus_session');
  }
});

app.post('/api/focus-sessions/start', requireAuth, async (req, res) => {
  const result = validateFocusStart(req.body);
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.createFocusSession(result.value);
    return res.status(201).json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_start_focus_session');
  }
});

app.put('/api/focus-sessions/:id', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');
  const result = validateFocusUpdate(req.body);
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.updateFocusSession(id.value, result.value);
    return res.json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_update_focus_session');
  }
});

app.post('/api/focus-sessions/:id/pause', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');
  const result = validateEmptyAction(req.body, 'pause');
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.transitionFocusSession(id.value, 'pause');
    return res.json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_pause_focus_session');
  }
});

app.post('/api/focus-sessions/:id/resume', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');
  const result = validateEmptyAction(req.body, 'resume');
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.transitionFocusSession(id.value, 'resume');
    return res.json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_resume_focus_session');
  }
});

app.post('/api/focus-sessions/:id/finish', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');
  const result = validateFocusFinish(req.body);
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.transitionFocusSession(id.value, 'finish', result.value);
    return res.json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_finish_focus_session');
  }
});

app.post('/api/focus-sessions/:id/cancel', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');
  const result = validateEmptyAction(req.body, 'cancel');
  if (!result.ok) return sendFocusValidationError(res, result);

  try {
    const focusSession = await db.transitionFocusSession(id.value, 'cancel');
    return res.json({ session: focusSession });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_cancel_focus_session');
  }
});

app.delete('/api/focus-sessions/:id', requireAuth, async (req, res) => {
  const id = validateFocusId(req.params.id);
  if (!id.ok) return sendFocusValidationError(res, id, 'invalid_focus_session_id');

  try {
    await db.deleteFocusSession(id.value);
    return res.json({ ok: true });
  } catch (error) {
    return sendFocusDatabaseError(res, error, 'failed_to_delete_focus_session');
  }
});

registerProgressRoutes(app, requireAuth, createProgressStore(db.pool));
registerRewardGoalsRoutes(app, requireAuth, createRewardGoalsStore(db.pool));
registerLaptopRoutes(app, requireAuth, createLaptopStore(db.pool));
registerDailyGrowthRoutes(app, requireAuth, createDailyGrowthStore(db.pool));
registerHabitsRoutes(app, requireAuth, createHabitsStore(db.pool));
const cpProgressStore = createCPProgressStore(db.pool);
registerCPProgressRoutes(app, requireAuth, cpProgressStore);
registerDayPlanRoutes(app, requireAuth, db, cpProgressStore);

const sendIndex = (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'index.html'));
};

app.get(['/', '/index.html', '/demo'], sendIndex);
app.get('/demo/', (req, res) => res.redirect(308, '/demo'));
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/studio-theme.css', (req, res) => res.sendFile(path.join(__dirname, 'studio-theme.css')));
app.get('/reward-goals.css', (req, res) => res.sendFile(path.join(__dirname, 'reward-goals.css')));
app.get('/cp-discovery.css', (req, res) => res.sendFile(path.join(__dirname, 'cp-discovery.css')));
app.get('/studio-charts.js', (req, res) => res.sendFile(path.join(__dirname, 'studio-charts.js')));
app.get('/app.js', (req, res) => res.sendFile(path.join(__dirname, 'app.js')));
app.get('/winter-arc-logic.js', (req, res) => res.sendFile(path.join(__dirname, 'winter-arc-logic.js')));
app.get('/goal-calendar-logic.js', (req, res) => res.sendFile(path.join(__dirname, 'goal-calendar-logic.js')));
app.get('/notes-logic.js', (req, res) => res.sendFile(path.join(__dirname, 'notes-logic.js')));
app.get('/board-slots.js', (req, res) => res.sendFile(path.join(__dirname, 'board-slots.js')));
app.get('/cp-notebook.js', (req, res) => res.sendFile(path.join(__dirname, 'cp-notebook.js')));
app.get('/cp-learning.js', (req, res) => res.sendFile(path.join(__dirname, 'cp-learning.js')));
app.get('/cp-sync-logic.js', (req, res) => res.sendFile(path.join(__dirname, 'cp-sync-logic.js')));
app.get('/cp-progress-sync.js', (req, res) => res.sendFile(path.join(__dirname, 'cp-progress-sync.js')));
for (const file of ['day-plan-logic.js', 'day-plan.js', 'progress-logic.js', 'progress-rewards.js', 'progress-floating.js', 'progress.js', 'laptop-logic.js', 'laptop.js', 'focus-sound.js', 'daily-growth-logic.js', 'daily-growth.js', 'habits-logic.js', 'habits.js', 'widget-collections.js', 'reward-goals-logic.js', 'reward-goals-art.js', 'reward-goals.js']) {
  app.get(`/${file}`, (req, res) => res.sendFile(path.join(__dirname, file)));
}
// Only the validated, privacy-filtered export is served. Never expose the master file.
app.get('/cp-notes.json', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'data', 'cp-notes.public.json'));
});
app.get('/manifest.webmanifest', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'manifest.webmanifest'));
});
app.get('/demo-manifest.webmanifest', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'demo-manifest.webmanifest'));
});
app.get('/offline.html', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'offline.html'));
});
app.get('/sw.js', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'sw.js'));
});
app.use('/assets', express.static(path.join(__dirname, 'assets'), { dotfiles: 'deny', index: false }));

db.init()
  .then(() => {
    app.listen(PORT, () => console.log(`One Ball at a Time listening on ${PORT}`));
  })
  .catch(err => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
