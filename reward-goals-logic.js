(function attach(root, factory) {
  const api = factory(typeof module !== 'undefined' && module.exports ? require('./habits-logic') : root.HabitsLogic);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RewardGoalsLogic = api;
})(typeof window !== 'undefined' ? window : null, function (Habits) {
  const SHAPES = Object.freeze({ clock: 'Alarm clock', cake: 'Lava cake', sports_bra: 'Racerback sports bra', nails: 'Pink pearl nails', gift: 'Gift', book: 'Book', headphones: 'Headphones', trip: 'Little getaway' });
  const COLORS = Object.freeze({ rose: '#d34b83', lavender: '#9066ce', mint: '#389e89', apricot: '#e69451', sky: '#478fca' });
  const MAX_GOALS = 50;
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const revision = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
  const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
  const invalid = error => ({ ok: false, error });
  function validateTransfer(payload) {
    const fields = ['id', 'fromId', 'toId', 'amount', 'fromRevision', 'toRevision'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || Object.keys(payload).some(key => !fields.includes(key))) return invalid('Invalid transfer details.');
    if (!['id', 'fromId', 'toId'].every(key => uuid(payload[key]))) return invalid('Choose two rewards to transfer between.');
    const value = { ...payload, id: payload.id.toLowerCase(), fromId: payload.fromId.toLowerCase(), toId: payload.toId.toLowerCase() };
    if (value.fromId === value.toId) return invalid('Choose a different reward to receive these points.');
    if (!revision(value.fromRevision) || !revision(value.toRevision)) return invalid('Refresh your rewards before transferring.');
    if (!Number.isFinite(value.amount) || value.amount <= 0 || value.amount > 1000000 || round(value.amount) !== value.amount) return invalid('Enter a positive amount with up to two decimal places.');
    return { ok: true, value };
  }
  function validateOrder(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || Object.keys(payload).some(key => !['ids', 'previousIds'].includes(key))) return invalid('Invalid reward order.');
    const value = {};
    for (const key of ['ids', 'previousIds']) {
      const ids = payload[key];
      if (!Array.isArray(ids) || ids.length > MAX_GOALS || !ids.every(uuid)) return invalid('Invalid reward order.');
      value[key] = ids.map(id => id.toLowerCase());
      if (new Set(value[key]).size !== ids.length) return invalid('Each reward must appear once.');
    }
    if (value.ids.length !== value.previousIds.length || value.ids.some(id => !value.previousIds.includes(id))) return invalid('Include every reward in the order.');
    return { ok: true, value };
  }
  function reorder(goals, input) {
    const matches = ids => ids.length === goals.length && ids.every((id, index) => id === goals[index].id);
    // A lost-response retry is safe, but a stale device must not overwrite a newer order.
    if (!matches(input.previousIds) && !matches(input.ids)) return invalid('Your reward list changed elsewhere. Refresh before moving cards again.');
    const byId = new Map(goals.map(goal => [goal.id, goal]));
    return { ok: true, value: input.ids.map(id => byId.get(id)) };
  }
  function validate(payload, mode = 'create') {
    const fields = mode === 'create' ? ['id', 'title', 'target', 'shape', 'color', 'timeZone']
      : mode === 'edit' ? ['revision', 'title', 'target', 'shape', 'color'] : ['revision'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !fields.includes(key))) return invalid('Invalid reward details.');
    if (mode === 'create' && !uuid(payload.id)) return invalid('Invalid reward ID.');
    if (mode !== 'create' && !revision(payload.revision)) return invalid('Reload this reward before changing it.');
    if (mode === 'action') return { ok: true, value: { revision: payload.revision } };
    if (typeof payload.title !== 'string' || !payload.title.trim() || payload.title.trim().length > 120 || /[\u0000-\u001f\u007f]/.test(payload.title)) return invalid('Give your reward a name of up to 120 characters.');
    if (typeof payload.target !== 'number' || !Number.isFinite(payload.target) || payload.target <= 0 || payload.target > 1000000 || round(payload.target) !== payload.target) return invalid('Choose a points target from 0.01 to 1,000,000 (up to two decimal places).');
    if (!Object.hasOwn(SHAPES, payload.shape) || !Object.hasOwn(COLORS, payload.color)) return invalid('Choose a figure and colour from the list.');
    const value = { title: payload.title.trim(), target: payload.target, shape: payload.shape, color: payload.color };
    if (mode === 'create') {
      if (typeof payload.timeZone !== 'string' || payload.timeZone.length > 100) return invalid('Choose a valid time zone.');
      try { Habits.dateKeyInTimeZone(new Date(), payload.timeZone); } catch { return invalid('Choose a valid time zone.'); }
      Object.assign(value, { id: payload.id.toLowerCase(), timeZone: payload.timeZone });
    } else value.revision = payload.revision;
    return { ok: true, value };
  }
  function startDetails(timeZone, marks, now = new Date()) {
    const startDate = Habits.dateKeyInTimeZone(now, timeZone);
    return { createdAt: now.toISOString(), startDate,
      baselineHabits: Habits.rewardForDay(marks, startDate).completedHabits };
  }
  const cents = value => Math.round(value * 100);
  const total = balance => balance.task + balance.habit;
  function emptyFunding() { return { version: 2, cursor: 0, balances: {}, sources: {} }; }
  function balanceFor(state, id) { return state.balances[id] ||= { task: 0, habit: 0, carry: 0 }; }
  function credit(state, id, kind, amount, legacy = false) {
    const balance = balanceFor(state, id);
    balance[kind] += amount;
    if (legacy) balance.carry += amount;
    if (balance[kind] < 0 || balance.carry < 0) throw new Error('Reward allocation is inconsistent. Nothing was saved.');
  }
  function eligible(goal, source, now) {
    if (source.kind === 'task') return source.at >= new Date(goal.createdAt).getTime();
    return source.date >= goal.startDate && source.date <= Habits.dateKeyInTimeZone(now, goal.timeZone)
      && !(source.date === goal.startDate && goal.baselineHabits.includes(source.habitId));
  }
  function pointSources(tasks, marks, goals, now) {
    const found = new Map(), seen = new Set();
    for (const task of tasks) {
      if (!task || task.id == null || seen.has(String(task.id))) continue;
      seen.add(String(task.id));
      if (!Number.isFinite(task.completedAt) || task.completedAt > now.getTime()
        || !Number.isFinite(task.points) || task.points < 0 || task.points > 100) continue;
      const key = `task:${task.id}`;
      found.set(key, { key, kind: 'task', value: cents(task.points), at: task.completedAt, signature: String(task.completedAt) });
    }
    const today = goals.map(g => Habits.dateKeyInTimeZone(now, g.timeZone)).sort().at(-1) || Habits.dateKeyInTimeZone(now, 'UTC');
    const weights = Object.fromEntries(Habits.HABITS.map(habit => [habit.id, cents(habit.points)]));
    for (const mark of marks) {
      if (!mark.completed || mark.date > today || !Object.hasOwn(weights, mark.habitId)) continue;
      const key = `habit:${mark.date}:${mark.habitId}`;
      found.set(key, { key, kind: 'habit', value: weights[mark.habitId], date: mark.date, habitId: mark.habitId,
        at: Date.parse(`${mark.date}T12:00:00Z`), signature: mark.date });
    }
    return found;
  }
  // Integer hundredths avoid creating points through rounding. At most one extra
  // hundredth goes to a reward per split, with the recipient rotating next time.
  function allocate(state, candidates, source, amount) {
    const parts = [];
    let left = amount;
    while (left > 0) {
      const active = candidates.filter(g => !g.claimedAt && total(balanceFor(state, g.id)) < cents(g.target))
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (!active.length) { parts.push({ amount: left, allocations: {} }); break; }
      const room = Math.min(...active.map(g => cents(g.target) - total(balanceFor(state, g.id))));
      const each = Math.min(Math.floor(left / active.length), room), allocations = {};
      if (each > 0) {
        for (const goal of active) allocations[goal.id] = each;
      } else {
        const start = state.cursor % active.length;
        for (let i = 0; i < left; i++) allocations[active[(start + i) % active.length].id] = 1;
        state.cursor = (start + left) % active.length;
      }
      const used = Object.values(allocations).reduce((sum, value) => sum + value, 0);
      for (const [id, value] of Object.entries(allocations)) credit(state, id, source.kind, value);
      parts.push({ amount: used, allocations }); left -= used;
    }
    return parts;
  }
  // Undo the latest portions of this source, never fund a different goal with a
  // deleted/unticked point. Claimed receipts remain frozen until the claim is undone.
  function reduceSource(state, source, amount) {
    let left = amount;
    while (left > 0 && source.parts.length) {
      const part = source.parts.at(-1), removed = Math.min(left, part.amount), keep = part.amount - removed;
      let next;
      if (part.legacyBuckets) {
        // Each original legacy balance was a separate copy. Round each original
        // bucket once, not each new recipient, so transfers cannot create pennies.
        part.legacyBuckets = part.legacyBuckets.map(bucket => retainedShares(bucket, keep, part.amount,
          Math.round(Object.values(bucket).reduce((sum, value) => sum + value, 0) * keep / part.amount)));
        next = {};
        for (const bucket of part.legacyBuckets) for (const [id, value] of Object.entries(bucket)) next[id] = (next[id] || 0) + value;
      } else if (part.legacy) {
        next = Object.fromEntries(Object.entries(part.allocations).map(([id, value]) => [id, Math.round(value * keep / part.amount)]));
      } else {
        next = retainedShares(part.allocations, keep, part.amount, keep);
      }
      for (const id of Object.keys(part.allocations)) credit(state, id, source.kind, next[id] - part.allocations[id], part.legacy);
      if (keep) { part.amount = keep; part.allocations = next; } else source.parts.pop();
      left -= removed;
    }
    if (left) throw new Error('Reward source history is inconsistent. Nothing was saved.');
  }
  function retainedShares(allocations, keep, amount, target) {
    const ids = Object.keys(allocations), next = {};
    for (const id of ids) next[id] = Math.floor(allocations[id] * keep / amount);
    if (ids.length) {
      const extra = target - Object.values(next).reduce((sum, value) => sum + value, 0);
      ids.sort((a, b) => (allocations[b] * keep % amount) - (allocations[a] * keep % amount) || a.localeCompare(b));
      for (let i = 0; i < extra; i++) next[ids[i]]++;
    }
    return next;
  }
  function transferFunding(previous, goals, input, now = new Date()) {
    const conflict = error => ({ ok: false, status: 409, error });
    const existing = previous.transfers?.[input.id];
    if (existing) {
      if (!sameCreate(input, existing.input)) return conflict('This transfer ID was used for different details. Close and try again.');
      return { ok: true, value: { funding: previous, transfer: existing, replayed: true } };
    }
    const from = goals.find(g => g.id === input.fromId), to = goals.find(g => g.id === input.toId);
    if (!from || !to) return conflict('A reward was removed. Refresh before transferring.');
    if (from.revision !== input.fromRevision || to.revision !== input.toRevision) return conflict('A reward changed elsewhere. Close this window and refresh before transferring.');
    if (from.claimedAt || to.claimedAt) return conflict('Undo the claim before transferring points to or from a collected reward.');
    const state = JSON.parse(JSON.stringify(previous)), amount = cents(input.amount);
    if (amount > total(balanceFor(state, from.id))) return conflict('Not enough points in this reward. Refresh to see the latest balance.');
    if (amount > cents(to.target) - total(balanceFor(state, to.id))) return conflict('That would exceed the receiving reward’s target. Choose a smaller amount.');
    let left = amount;
    // Move ownership of source-backed portions, not an unbacked balance offset.
    // Future task/habit corrections then follow the points to their new reward.
    for (const source of Object.values(state.sources).reverse()) {
      for (const part of [...source.parts].reverse()) {
        const moved = Math.min(left, part.allocations[from.id] || 0);
        if (!moved) continue;
        if (part.legacy && !part.legacyBuckets) part.legacyBuckets = Object.entries(part.allocations).map(([id, value]) => ({ [id]: value }));
        if (part.legacyBuckets) {
          let remaining = moved;
          for (const bucket of part.legacyBuckets) {
            const share = Math.min(remaining, bucket[from.id] || 0);
            if (!share) continue;
            bucket[from.id] -= share; bucket[to.id] = (bucket[to.id] || 0) + share; remaining -= share;
          }
          if (remaining) throw new Error('Reward transfer history is inconsistent. Nothing was saved.');
        }
        part.allocations[from.id] -= moved; part.allocations[to.id] = (part.allocations[to.id] || 0) + moved;
        credit(state, from.id, source.kind, -moved, part.legacy);
        credit(state, to.id, source.kind, moved, part.legacy); left -= moved;
        if (!left) break;
      }
      if (!left) break;
    }
    if (left) throw new Error('Reward source history is incomplete. Nothing was transferred.');
    const transfer = { input: { ...input }, fromTitle: from.title, toTitle: to.title, createdAt: now.toISOString() };
    (state.transfers ||= {})[input.id] = transfer;
    return { ok: true, value: { funding: state, transfer, replayed: false } };
  }
  function syncFunding(previous, goals, tasks, marks, now = new Date()) {
    const sources = pointSources(tasks, marks, goals, now);
    if (!previous) {
      // Preserve the old preview's balances once. Only future points are split;
      // old source links are retained so corrections still work after migration.
      const state = emptyFunding();
      for (const source of sources.values()) {
        const allocations = {};
        for (const goal of goals.filter(g => eligible(g, source, now))) {
          allocations[goal.id] = source.value; credit(state, goal.id, source.kind, source.value, true);
        }
        state.sources[source.key] = { kind: source.kind, signature: source.signature, value: source.value,
          parts: source.value ? [{ amount: source.value, allocations, legacy: true }] : [] };
      }
      goals.forEach(g => balanceFor(state, g.id));
      return state;
    }
    if (previous.version !== 2 || !previous.balances || !previous.sources || !Number.isSafeInteger(previous.cursor)) throw new Error('Could not read reward allocations. Nothing was overwritten.');
    const state = JSON.parse(JSON.stringify(previous));
    goals.forEach(g => balanceFor(state, g.id));
    for (const [key, source] of Object.entries(state.sources)) {
      if (!sources.has(key) || sources.get(key).signature !== source.signature) {
        reduceSource(state, source, source.value); delete state.sources[key];
      }
    }
    const ordered = [...sources.values()].sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
    // Settle all corrections before distributing new work, even if a newly
    // logged task has an earlier completion time than the corrected source.
    for (const source of ordered) {
      const entry = state.sources[source.key];
      if (entry && source.value < entry.value) {
        reduceSource(state, entry, entry.value - source.value); entry.value = source.value;
      }
    }
    for (const source of ordered) {
      const entry = state.sources[source.key] ||= { kind: source.kind, signature: source.signature, value: 0, parts: [] };
      const delta = source.value - entry.value;
      if (delta > 0) entry.parts.push(...allocate(state, goals.filter(g => eligible(g, source, now)), source, delta));
      entry.value = source.value;
    }
    return state;
  }
  function presentFunded(goal, funding) {
    const { baselineHabits, creationPayload, ...publicGoal } = goal;
    const balance = funding.balances[goal.id] || { task: 0, habit: 0, carry: 0 };
    const earned = goal.claimedAt ? goal.claimedPoints : total(balance) / 100;
    return { ...publicGoal, earned, remaining: Math.max(0, round(goal.target - earned)), percent: Math.min(100, earned / goal.target * 100),
      ready: earned >= goal.target, taskPoints: balance.task / 100, habitPoints: balance.habit / 100, carriedPoints: balance.carry / 100 };
  }
  function sameCreate(left, right) { return Object.keys(left).every(key => left[key] === right?.[key]); }
  function suggestedShape(title) {
    const text = title.toLowerCase();
    if (/clock|alarm|watch/.test(text)) return 'clock';
    if (/cake|choco|dessert|lava/.test(text)) return 'cake';
    if (/racerback|sports?\s*bra/.test(text)) return 'sports_bra';
    if (/\bnails?\b|\bmanicure\b/.test(text)) return 'nails';
    if (/headphone|earphone|earbud/.test(text)) return 'headphones';
    if (/book|novel|kindle/.test(text)) return 'book';
    if (/trip|travel|holiday|getaway/.test(text)) return 'trip';
    return 'gift';
  }
  return { SHAPES, COLORS, MAX_GOALS, uuid, round, validate, validateOrder, validateTransfer, reorder, startDetails, sameCreate, suggestedShape,
    emptyFunding, syncFunding, presentFunded, transferFunding };
});
