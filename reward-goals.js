(function attach(root, factory) {
  const common = typeof module !== 'undefined' && module.exports;
  const api = factory(common ? require('./reward-goals-logic') : root.RewardGoalsLogic,
    common ? require('./habits-logic') : root.HabitsLogic, common ? require('./reward-goals-art') : root.RewardGoalsArt);
  if (common) module.exports = api;
  if (root) root.RewardGoalsUI = api;
})(typeof window !== 'undefined' ? window : null, function (Logic, Habits, Art) {
  const DEMO_KEY = 'one-ball-reward-goals-demo-v1';
  const fail = (status, message) => Object.assign(new Error(message), { status });
  const checked = result => { if (!result.ok) throw fail(400, result.error); return result.value; };
  const number = value => Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const claimReceipt = goal => ({ rewardId: goal.id, claimRevision: goal.revision, title: goal.title,
    claimedAt: goal.claimedAt, points: goal.claimedPoints, undoneAt: null });
  const publicClaim = ({ title, claimedAt, points, undoneAt }) => ({ title, claimedAt, points, undoneAt });
  function createDemoStore(storage, getTasks, uuid, now = () => new Date()) {
    const marks = () => {
      const raw = storage.getItem('one-ball-habits-demo-v1');
      return raw ? checked(Habits.validateMarks(JSON.parse(raw).marks)) : [];
    };
    function read() {
      const raw = storage.getItem(DEMO_KEY);
      if (raw) {
        const state = JSON.parse(raw);
        if (!Array.isArray(state.goals)) throw new Error('Could not read demo rewards. Nothing was overwritten.');
        if (state.claims === undefined) state.claims = state.goals.filter(goal => goal.claimedAt).map(claimReceipt);
        if (!Array.isArray(state.claims)) throw new Error('Could not read demo reward history. Nothing was overwritten.');
        return state;
      }
      const instant = now(), weekAgo = new Date(instant.getTime() - 7 * 86400000);
      const goals = [
        { title: 'A really good alarm clock', target: 200, shape: 'clock', color: 'rose' },
        { title: 'Chocolate lava cake', target: 50, shape: 'cake', color: 'apricot' },
        { title: 'Pink racerback sports bra', target: 200, shape: 'sports_bra', color: 'rose' },
        { title: 'Pink pearl nails', target: 100, shape: 'nails', color: 'rose' },
      ].map(item => ({ ...item, id: uuid(), timeZone: 'UTC', ...Logic.startDetails('UTC', [], weekAgo), revision: 0, claimedAt: null, claimedPoints: null }));
      const state = { goals, funding: Logic.emptyFunding(), claims: [] }; storage.setItem(DEMO_KEY, JSON.stringify(state)); return state;
    }
    return {
      async request(path, { method = 'GET', body } = {}) {
        const state = read(), tasks = getTasks(), checkins = marks(), instant = now();
        state.funding = Logic.syncFunding(state.funding, state.goals, tasks, checkins, instant);
        const project = goal => Logic.presentFunded(goal, state.funding);
        if (path === '/api/reward-goals/transfers' && method === 'POST') {
          const input = checked(Logic.validateTransfer(body));
          const result = Logic.transferFunding(state.funding, state.goals, input, instant);
          if (!result.ok) throw fail(result.status, result.error);
          state.funding = result.value.funding;
          if (!result.value.replayed) for (const goal of state.goals) {
            if (goal.id === input.fromId || goal.id === input.toId) goal.revision++;
          }
          storage.setItem(DEMO_KEY, JSON.stringify(state));
          return { goals: state.goals.map(project), transfer: result.value.transfer };
        }
        if (path === '/api/reward-goals/order' && method === 'PATCH') {
          const ordered = Logic.reorder(state.goals, checked(Logic.validateOrder(body)));
          if (!ordered.ok) throw fail(409, ordered.error);
          state.goals = ordered.value;
          storage.setItem(DEMO_KEY, JSON.stringify(state)); return { goals: state.goals.map(project) };
        }
        const match = /^\/api\/reward-goals(?:\/([^/]+)(?:\/(claim|unclaim))?)?$/.exec(path);
        if (!match) throw fail(404, 'Unknown reward request.');
        const [, id, action] = match;
        if (!id && method === 'GET') {
          storage.setItem(DEMO_KEY, JSON.stringify(state));
          const claims = [...state.claims].sort((a, b) => b.claimedAt.localeCompare(a.claimedAt)
            || b.claimRevision - a.claimRevision || a.rewardId.localeCompare(b.rewardId));
          return { goals: state.goals.map(project), claims: claims.map(publicClaim) };
        }
        let goal = state.goals.find(item => item.id === id), response;
        if (!id && method === 'POST') {
          const input = checked(Logic.validate(body));
          const existing = state.goals.find(item => item.id === input.id);
          if (existing) {
            if (!Logic.sameCreate(input, existing.creationPayload)) throw fail(409, 'This reward ID was used for different details.');
            storage.setItem(DEMO_KEY, JSON.stringify(state)); return { goal: project(existing) };
          }
          if (state.goals.length >= Logic.MAX_GOALS) throw fail(409, 'You have reached the reward limit.');
          goal = { ...input, ...Logic.startDetails(input.timeZone, checkins, instant), creationPayload: input, revision: 0, claimedAt: null, claimedPoints: null };
          state.goals.push(goal); response = { goal: project(goal) };
        } else {
          if (!goal) throw fail(404, 'This reward was removed.');
          const input = checked(Logic.validate(body, method === 'PATCH' ? 'edit' : 'action'));
          if (goal.revision !== input.revision) throw fail(409, 'This reward changed elsewhere. Reload and try again.');
          if (method === 'PATCH' && !action) {
            if (goal.claimedAt) throw fail(409, 'Undo the claim before editing this reward.');
            Object.assign(goal, input, { revision: goal.revision + 1 }); response = { goal: project(goal) };
          } else if (method === 'POST' && action) {
            const current = project(goal), undo = action === 'unclaim';
            if (!undo && !current.ready) throw fail(409, 'Keep going—this reward has not reached its target yet.');
            if (!!goal.claimedAt !== !undo) {
              const timestamp = instant.toISOString();
              if (undo) {
                const receipt = state.claims.find(item => item.rewardId === goal.id && item.claimRevision === goal.revision
                  && item.claimedAt === goal.claimedAt && !item.undoneAt);
                if (!receipt) throw new Error('The reward claim receipt is missing. Nothing was changed.');
                receipt.undoneAt = timestamp;
              }
              Object.assign(goal, { claimedAt: undo ? null : timestamp, claimedPoints: undo ? null : current.earned, revision: goal.revision + 1 });
              if (!undo) state.claims.push(claimReceipt(goal));
            }
            response = { goal: project(goal) };
          } else if (method === 'DELETE' && !action) { state.goals = state.goals.filter(item => item.id !== id); response = { ok: true }; }
          else throw fail(400, 'Unknown reward action.');
        }
        storage.setItem(DEMO_KEY, JSON.stringify(state)); return response;
      },
      reset() { storage.removeItem(DEMO_KEY); },
    };
  }
  function mount({ document: doc, demo, request, getDemoTasks, toast = () => {}, onUnauthorized = () => {} }) {
    const win = doc.defaultView, panel = doc.getElementById('tab-rewards');
    const uuid = () => win.crypto.randomUUID();
    const demoStore = demo ? createDemoStore({ getItem: key => win.localStorage.getItem(key),
      setItem: (key, value) => win.localStorage.setItem(key, value), removeItem: key => win.localStorage.removeItem(key) }, getDemoTasks, uuid) : null;
    const send = demoStore ? demoStore.request : request;
    let goals = [], active = false, loading = false, busy = false, dragging = false, cancelDrag = null, generation = 0, error = '', dialog = null, returnFocus = null;
    let claims = null;
    const el = (tag, cls, text) => { const node = doc.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
    const button = (label, action, cls = 'btn ghost small') => { const node = el('button', cls, label); node.type = 'button'; node.addEventListener('click', action); return node; };
    function closeDialog() { dialog?.remove(); dialog = null; returnFocus?.focus(); returnFocus = null; }
    function dialogForm(title, description) {
      returnFocus = doc.activeElement;
      dialog = el('dialog', 'rg-dialog'); dialog.setAttribute('aria-labelledby', 'rewardEditorTitle');
      const form = el('form'), heading = el('h2', '', title); heading.id = 'rewardEditorTitle';
      form.append(heading, el('p', 'rg-intro', description));
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!busy) closeDialog(); });
      return form;
    }
    function addField(form, label, input) {
      const wrap = el('label', 'rg-field', label); wrap.append(input); form.append(wrap); return input;
    }
    async function saveDialog(form, formError, action, message) {
      const token = ++generation, controls = [...form.elements].map(control => [control, control.disabled]);
      busy = true; formError.textContent = ''; controls.forEach(([control]) => { control.disabled = true; });
      try {
        const result = await action();
        if (!active || token !== generation) return;
        applyCollection(result); closeDialog(); toast(message);
      } catch (err) {
        if (active && token === generation) {
          formError.textContent = err.message;
          if (err.status === 401) onUnauthorized();
          if (err.status === 409) {
            try {
              const result = await send('/api/reward-goals');
              if (active && token === generation) applyCollection(result);
            } catch { /* Keep the last known data; the error stays visible. */ }
          }
        }
      } finally {
        if (active && token === generation) { busy = false; controls.forEach(([control, disabled]) => { control.disabled = disabled; }); render(); }
      }
    }
    const focusGrip = id => panel.querySelector(`[data-reward-id="${id}"] .rg-grip`)?.focus({ preventScroll: true });
    async function saveOrder(ids, focusId) {
      if (busy || loading || dragging || ids.every((id, index) => id === goals[index]?.id)) return;
      const previous = goals, previousIds = previous.map(goal => goal.id), token = ++generation;
      goals = Logic.reorder(previous, { ids, previousIds }).value;
      busy = true; error = ''; render();
      try {
        const result = await send('/api/reward-goals/order', { method: 'PATCH', body: { ids, previousIds } });
        if (!active || token !== generation) return;
        applyCollection(result); toast('Reward order saved.');
      } catch (err) {
        if (!active || token !== generation) return;
        goals = previous; error = err.message;
        if (err.status === 401) onUnauthorized();
        if (err.status === 409) {
          try {
            const result = await send('/api/reward-goals');
            if (active && token === generation) applyCollection(result);
          } catch { /* Keep the last known order and show the original error. */ }
        }
      } finally {
        if (active && token === generation) { busy = false; render(); focusGrip(focusId); }
      }
    }
    function reorderControls(node, goal) {
      const siblings = goals.filter(item => !!item.claimedAt === !!goal.claimedAt);
      if (siblings.length < 2) return;
      const grip = button('⠿', () => {
        if (!suppressClick) { moves.hidden = !moves.hidden; grip.setAttribute('aria-expanded', String(!moves.hidden)); }
      }, 'rg-grip');
      grip.setAttribute('aria-label', `Reorder ${goal.title}`);
      grip.setAttribute('aria-describedby', 'rewardOrderHint');
      grip.setAttribute('aria-expanded', 'false');
      grip.title = 'Drag to reorder, or click for move buttons'; grip.disabled = busy || loading;
      const moves = el('div', 'rg-move-buttons'); moves.hidden = true;
      moves.id = `reward-moves-${goal.id}`; grip.setAttribute('aria-controls', moves.id);
      const move = delta => {
        const index = siblings.findIndex(item => item.id === goal.id), other = siblings[index + delta];
        if (!other) return;
        const ids = goals.map(item => item.id), from = ids.indexOf(goal.id), to = ids.indexOf(other.id);
        [ids[from], ids[to]] = [ids[to], ids[from]];
        return saveOrder(ids, goal.id);
      };
      const up = button('↑', () => move(-1), 'rg-move'), down = button('↓', () => move(1), 'rg-move');
      up.setAttribute('aria-label', 'Move reward up'); down.setAttribute('aria-label', 'Move reward down');
      up.disabled = busy || loading || siblings[0].id === goal.id;
      down.disabled = busy || loading || siblings.at(-1).id === goal.id;
      moves.append(up, down); node.append(grip, moves);
      grip.addEventListener('keydown', event => {
        if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); move(event.key === 'ArrowUp' ? -1 : 1); }
      });
      let gesture = null, frame = null, suppressClick = false;
      const peers = () => [...node.parentElement.children].filter(item => item.classList.contains('rg-card') && item !== node);
      function frameMove() {
        if (!gesture?.placeholder) return;
        const y = gesture.y;
        const edge = Math.min(80, win.innerHeight / 5);
        const scroll = y < edge ? -Math.min(18, (edge - y) / 3) : y > win.innerHeight - edge ? Math.min(18, (y - win.innerHeight + edge) / 3) : 0;
        if (scroll) win.scrollBy(0, scroll);
        node.style.setProperty('--drag-top', `${y - gesture.offset}px`);
        const before = peers().find(item => { const rect = item.getBoundingClientRect(); return y < rect.top + rect.height / 2; });
        node.parentElement.insertBefore(gesture.placeholder, before || null);
        frame = win.requestAnimationFrame(frameMove);
      }
      function finish(save) {
        if (!gesture) return;
        const ended = gesture; gesture = null; dragging = false; cancelDrag = null;
        win.cancelAnimationFrame(frame);
        if (grip.hasPointerCapture(ended.pointerId)) grip.releasePointerCapture(ended.pointerId);
        if (!ended.placeholder) return;
        const ordered = [...node.parentElement.children].filter(item => item !== node)
          .map(item => item === ended.placeholder ? goal.id : item.dataset.rewardId).filter(Boolean);
        node.parentElement.insertBefore(node, ended.placeholder); ended.placeholder.remove();
        node.classList.remove('is-dragging'); suppressClick = true;
        if (save) {
          let index = 0;
          const ids = goals.map(item => !!item.claimedAt === !!goal.claimedAt ? ordered[index++] : item.id);
          if (ids.some((id, i) => id !== goals[i].id)) { saveOrder(ids, goal.id); return; }
        }
        if (active) { render(); focusGrip(goal.id); }
      }
      grip.addEventListener('pointerdown', event => {
        if (busy || loading || dragging || event.button !== 0 || event.isPrimary === false) return;
        suppressClick = false; dragging = true;
        const rect = node.getBoundingClientRect();
        gesture = { pointerId: event.pointerId, startY: event.clientY, y: event.clientY, offset: event.clientY - rect.top, rect };
        grip.setPointerCapture(event.pointerId); cancelDrag = () => finish(false);
      });
      grip.addEventListener('pointermove', event => {
        if (!gesture || event.pointerId !== gesture.pointerId) return;
        gesture.y = event.clientY;
        if (!gesture.placeholder && Math.abs(event.clientY - gesture.startY) >= 6) {
          const slot = el('div', 'rg-drop-slot'); slot.style.height = `${gesture.rect.height}px`; slot.setAttribute('aria-hidden', 'true');
          node.parentElement.insertBefore(slot, node); gesture.placeholder = slot;
          node.style.setProperty('--drag-width', `${gesture.rect.width}px`);
          node.style.setProperty('--drag-left', `${gesture.rect.left}px`);
          node.classList.add('is-dragging'); frameMove();
        }
      });
      grip.addEventListener('pointerup', () => finish(true));
      grip.addEventListener('pointercancel', () => finish(false));
      grip.addEventListener('lostpointercapture', () => finish(false));
      grip.addEventListener('keydown', event => { if (event.key === 'Escape' && gesture) { event.preventDefault(); finish(false); } });
    }
    function card(goal) {
      const node = el('article', `rg-card${goal.ready ? ' is-ready' : ''}${goal.claimedAt ? ' is-claimed' : ''}`);
      node.dataset.rewardId = goal.id;
      node.style.setProperty('--reward-color', Logic.COLORS[goal.color]);
      const visual = el('div', 'rg-art'); visual.append(Art.figure(doc, goal.shape, goal.percent, Logic.COLORS[goal.color]));
      visual.append(el('span', 'rg-percent', `${Math.floor(goal.percent)}%`));
      const body = el('div', 'rg-card-body');
      body.append(el('p', 'rg-eyebrow', goal.claimedAt ? 'COLLECTED · A PROMISE KEPT' : goal.ready ? 'IT’S YOUR MOMENT' : 'A LITTLE CLOSER, EVERY DAY'));
      body.append(el('h3', '', goal.title));
      const count = el('p', 'rg-points'); count.append(el('strong', '', number(goal.earned)), el('span', '', ` / ${number(goal.target)} points`));
      body.append(count, el('p', 'rg-next', goal.claimedAt ? 'Enjoy it. You made this happen.' : goal.ready ? 'Your reward is ready. Celebrate a little.' : `${number(goal.remaining)} more points to your ${Logic.SHAPES[goal.shape].toLowerCase()}.`));
      if (!goal.claimedAt) {
        const sharing = goals.filter(item => !item.claimedAt && !item.ready).length;
        body.append(el('p', 'rg-share', goal.ready ? 'Fully funded · no longer taking a share' : sharing === 1 ? 'All new points go here' : `1 / ${sharing} share of new points`));
      }
      const meter = el('div', 'rg-milestones'); meter.setAttribute('role', 'progressbar');
      meter.setAttribute('aria-label', `${goal.title} progress`); meter.setAttribute('aria-valuemin', '0'); meter.setAttribute('aria-valuemax', String(goal.target));
      meter.setAttribute('aria-valuenow', String(Math.min(goal.target, goal.earned))); meter.setAttribute('aria-valuetext', `${number(goal.earned)} of ${number(goal.target)} points`);
      for (const checkpoint of [25, 50, 75, 100]) meter.append(el('span', goal.percent >= checkpoint ? 'is-filled' : '', `${checkpoint}%`));
      const started = new Date(goal.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      body.append(meter, el('p', 'rg-meta', goal.claimedAt ? `Claimed ${new Date(goal.claimedAt).toLocaleDateString()}` : `${number(goal.taskPoints)} task pts + ${number(goal.habitPoints)} habit pts · since ${started}`));
      if (!goal.claimedAt && goal.carriedPoints > 0) body.append(el('p', 'rg-meta', `Includes ${number(goal.carriedPoints)} points carried over from the earlier preview. New points are split.`));
      const actions = el('div', 'rg-actions');
      if (goal.ready && !goal.claimedAt) actions.append(button('Claim reward ✨', () => mutate(goal, 'claim'), 'btn primary'));
      if (goal.claimedAt) actions.append(button('Undo claim', () => mutate(goal, 'unclaim')));
      else actions.append(button('Edit reward', () => edit(goal)));
      if (!goal.claimedAt && goal.earned > 0 && goals.some(item => item.id !== goal.id && !item.claimedAt && !item.ready)) {
        actions.append(button('Transfer points', () => transfer(goal)));
      }
      actions.append(button('Remove', () => {
        const explanation = goal.claimedAt ? 'Your claim stays in Reward history.' : "Its allocated points won't transfer to other rewards.";
        if (win.confirm(`Remove “${goal.title}”? ${explanation} Your task and habit scores stay untouched.`)) mutate(goal, 'delete');
      }, 'btn ghost small rg-remove'));
      for (const control of actions.children) control.disabled = busy || loading;
      body.append(actions); node.append(visual, body); reorderControls(node, goal); return node;
    }
    function renderHistory(open) {
      const history = el('details', 'rg-history'); history.open = open;
      history.append(el('summary', '', `Reward history · ${claims.length} ${claims.length === 1 ? 'claim' : 'claims'}`));
      if (!claims.length) {
        history.append(el('p', 'rg-intro', 'Your first claim will be saved here.')); return history;
      }
      history.append(el('p', 'rg-intro', 'Your claims stay here even if you remove the reward card.'));
      const list = el('ul', 'rg-history-list');
      for (const claim of claims) {
        const item = el('li', 'rg-history-entry');
        const date = el('time', '', new Date(claim.claimedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
        date.dateTime = claim.claimedAt;
        const meta = el('div', 'rg-history-meta');
        meta.append(date, el('span', '', `${number(claim.points)} pts`));
        item.append(el('strong', '', claim.title), meta, el('span', 'rg-history-status', claim.undoneAt ? 'Undone' : 'Claimed'));
        list.append(item);
      }
      history.append(list); return history;
    }
    function render() {
      const historyOpen = panel.querySelector('.rg-history')?.open || false;
      panel.replaceChildren(); panel.classList.add('rg-panel');
      const hero = el('div', 'rg-hero'), intro = el('div');
      intro.append(el('p', 'rg-eyebrow', 'REWARDS · MAKE THE EFFORT TANGIBLE'), el('h2', '', 'Good work. Good things.'),
        el('p', 'rg-intro', 'A clock you love. A warm lava cake. A new favourite for your workouts.'));
      const add = button('＋ New reward', () => edit(), 'btn primary'); add.disabled = busy || loading;
      hero.append(intro, add); panel.append(hero);
      const sharing = goals.filter(goal => !goal.claimedAt && !goal.ready).length;
      panel.append(el('p', 'rg-rules', `New task + habit points are split equally between rewards still filling. Fully funded rewards step out of the split.${sharing > 1 ? ` ${sharing} filling now · ${sharing * 4} new points = 4 each (until one fills).` : ''} Your daily score stays unchanged.`));
      const status = el('p', 'rg-status', error || (loading ? 'Refreshing your rewards…' : busy ? 'Saving…' : 'Your rewards, your order. Pull ⠿ to move a card, or tap it for arrows.'));
      status.id = 'rewardOrderHint'; status.setAttribute('role', 'status'); panel.append(status);
      if (error) panel.append(button('Retry loading', () => load()));
      if (claims) panel.append(renderHistory(historyOpen));
      const current = goals.filter(goal => !goal.claimedAt), collected = goals.filter(goal => goal.claimedAt);
      if (!current.length && !loading && !error) {
        const empty = el('div', 'rg-empty'); empty.append(el('h3', '', 'What would you love to look forward to?'), el('p', '', 'Pick a treat, set a points target, then let your everyday work fill it.'));
        const picks = el('div', 'rg-actions');
        picks.append(button('Alarm clock · 200 pts', () => edit(null, { title: 'A really good alarm clock', target: 200, shape: 'clock', color: 'rose' })),
          button('Lava cake · 50 pts', () => edit(null, { title: 'Chocolate lava cake', target: 50, shape: 'cake', color: 'apricot' })),
          button('Pink sports bra · 200 pts', () => edit(null, { title: 'Pink racerback sports bra', target: 200, shape: 'sports_bra', color: 'rose' })),
          button('Pink pearl nails · 100 pts', () => edit(null, { title: 'Pink pearl nails', target: 100, shape: 'nails', color: 'rose' })));
        empty.append(picks); panel.append(empty);
      }
      const list = el('div', 'rg-list'); current.forEach(goal => list.append(card(goal))); panel.append(list);
      if (collected.length) {
        const shelf = el('details', 'rg-collected'); shelf.open = true; shelf.append(el('summary', '', `Little victories · ${collected.length} collected`));
        const collection = el('div', 'rg-list'); collected.forEach(goal => collection.append(card(goal))); shelf.append(collection); panel.append(shelf);
      }
    }
    function validateGoals(items) {
      if (!Array.isArray(items) || items.length > Logic.MAX_GOALS) throw new Error('Could not read your rewards.');
      const ids = new Set();
      return items.map(goal => {
        checked(Logic.validate({ id: goal.id, title: goal.title, target: goal.target, shape: goal.shape, color: goal.color, timeZone: goal.timeZone }));
        if (ids.has(goal.id) || !Number.isFinite(goal.earned) || goal.earned < 0 || !Number.isFinite(goal.percent) || goal.percent < 0 || goal.percent > 100
          || !Number.isSafeInteger(goal.revision) || !Number.isFinite(new Date(goal.createdAt).getTime())) throw new Error('Could not read your reward progress.');
        ids.add(goal.id); return goal;
      });
    }
    function applyCollection(result) {
      const nextGoals = validateGoals(result.goals);
      if (result.claims !== undefined) {
        const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
        if (!Array.isArray(result.claims) || !result.claims.every(item => item && typeof item.title === 'string'
          && Number.isFinite(item.points) && item.points > 0 && validDate(item.claimedAt)
          && (item.undoneAt === null || validDate(item.undoneAt)))) throw new Error('Could not read your reward history.');
        claims = result.claims;
      }
      goals = nextGoals;
    }
    async function load() {
      if (!active || busy || dragging) return;
      const token = ++generation; loading = true; error = ''; render();
      try { const result = await send('/api/reward-goals'); if (active && token === generation) applyCollection(result); }
      catch (err) { if (active && token === generation) { error = err.message; if (err.status === 401) onUnauthorized(); } }
      finally { if (active && token === generation) { loading = false; render(); } }
    }
    async function mutate(goal, action) {
      if (busy || loading || dragging) return;
      const token = ++generation; busy = true; error = ''; render();
      try {
        await send(`/api/reward-goals/${goal.id}${action === 'delete' ? '' : '/' + action}`, { method: action === 'delete' ? 'DELETE' : 'POST', body: { revision: goal.revision } });
        const result = await send('/api/reward-goals');
        if (!active || token !== generation) return;
        applyCollection(result);
        toast(action === 'claim' ? 'Claim saved in Reward history ✨' : action === 'delete' ? 'Reward removed. Your points are untouched.' : 'Claim marked undone in Reward history.');
      } catch (err) { if (active && token === generation) { error = err.message; if (err.status === 401) onUnauthorized(); } }
      finally { if (active && token === generation) { busy = false; render(); } }
    }
    function edit(goal = null, preset = {}) {
      if (busy || loading || dragging || dialog) return;
      const form = dialogForm(goal ? 'Edit your reward' : 'A little something for you',
        goal ? 'Your start date and allocated points stay the same.' : 'Starts at zero and receives an equal share of new points. Existing rewards keep what they have earned.');
      const values = goal || { title: '', target: 50, shape: 'gift', color: 'rose', ...preset }, fields = {};
      const field = (name, label, input) => { fields[name] = addField(form, label, input); return input; };
      const title = field('title', 'My reward', el('input')); title.type = 'text'; title.maxLength = 120; title.required = true; title.value = values.title; title.placeholder = 'e.g. A really good alarm clock';
      const target = field('target', 'Points to work towards', el('input')); target.type = 'number'; target.min = '0.01'; target.max = '1000000'; target.step = '0.01'; target.required = true; target.value = String(values.target);
      for (const [name, label, options] of [['shape', 'Fill-up figure', Logic.SHAPES], ['color', 'Colour', Logic.COLORS]]) {
        const select = field(name, label, el('select'));
        for (const [value, text] of Object.entries(options)) { const option = el('option', '', name === 'color' ? value[0].toUpperCase() + value.slice(1) : text); option.value = value; select.append(option); }
        select.value = values[name];
      }
      let pickedShape = !!goal || !!preset.shape;
      fields.shape.addEventListener('change', () => { pickedShape = true; preview(); });
      title.addEventListener('input', () => { if (!pickedShape) fields.shape.value = Logic.suggestedShape(title.value); preview(); });
      fields.color.addEventListener('change', preview);
      const sample = el('div', 'rg-editor-preview');
      function preview() { sample.replaceChildren(Art.figure(doc, fields.shape.value, 55, Logic.COLORS[fields.color.value]), el('p', '', 'How your figure looks halfway there')); }
      preview(); form.append(sample);
      const formError = el('p', 'rg-error'); formError.setAttribute('role', 'alert'); form.append(formError);
      const actions = el('div', 'rg-actions'), cancel = button('Cancel', closeDialog), save = el('button', 'btn primary', goal ? 'Save changes' : 'Start this reward'); save.type = 'submit';
      actions.append(cancel, save); form.append(actions); dialog.append(form); doc.body.append(dialog);
      dialog.showModal(); title.focus();
      const createId = uuid();
      form.addEventListener('submit', async event => {
        event.preventDefault(); if (busy) return;
        const payload = { title: title.value, target: Number(target.value), shape: fields.shape.value, color: fields.color.value,
          ...(goal ? { revision: goal.revision } : { id: createId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) };
        const valid = Logic.validate(payload, goal ? 'edit' : 'create');
        if (!valid.ok) { formError.textContent = valid.error; return; }
        await saveDialog(form, formError, async () => {
          await send(`/api/reward-goals${goal ? '/' + goal.id : ''}`, { method: goal ? 'PATCH' : 'POST', body: valid.value });
          return send('/api/reward-goals');
        }, goal ? 'Reward updated.' : 'Your reward starts here. One little step at a time.');
      });
    }
    function transfer(initial) {
      if (busy || loading || dragging || dialog) return;
      const snapshot = goals, transferId = uuid();
      const form = dialogForm('A little shift in priorities', 'Move points you already earned from one reward to another. Your daily score stays exactly the same.');
      const from = addField(form, 'From reward', el('select'));
      const to = addField(form, 'To reward', el('select'));
      const amount = addField(form, 'Points to transfer', el('input'));
      amount.type = 'number'; amount.min = '0.01'; amount.step = '0.01'; amount.required = true; amount.placeholder = 'e.g. 10 or 0.25';
      for (const goal of snapshot.filter(item => !item.claimedAt && item.earned > 0)) {
        const option = el('option', '', `${goal.title} · ${number(goal.earned)} pts`); option.value = goal.id; from.append(option);
      }
      from.value = initial.id;
      const limit = el('p', 'rg-meta'), preview = el('div', 'rg-transfer-preview'); preview.setAttribute('aria-live', 'polite');
      form.append(limit, preview, el('p', 'rg-meta', 'Collected rewards are locked. If an original task or habit is undone later, its points are corrected wherever they moved.'));
      const formError = el('p', 'rg-error'); formError.setAttribute('role', 'alert'); form.append(formError);
      const actions = el('div', 'rg-actions'), cancel = button('Cancel', closeDialog), save = el('button', 'btn primary', 'Transfer points'); save.type = 'submit';
      actions.append(cancel, save); form.append(actions);
      const selected = () => ({ source: snapshot.find(g => g.id === from.value), destination: snapshot.find(g => g.id === to.value) });
      function updatePreview() {
        const { source, destination } = selected(), value = Number(amount.value);
        const max = destination ? Math.min(source.earned, destination.remaining, 1000000) : 0;
        amount.max = String(max); limit.textContent = destination ? `You can move up to ${number(max)} points.` : 'No other reward has room yet.';
        const valid = destination && Number.isFinite(value) && value > 0 && value <= max && Logic.round(value) === value;
        save.disabled = !valid; preview.replaceChildren();
        if (valid) {
          for (const [goal, after] of [[source, Logic.round(source.earned - value)], [destination, Logic.round(destination.earned + value)]]) {
            const item = el('div'); item.append(el('span', '', goal.title), el('strong', '', `${number(goal.earned)} → ${number(after)} pts`)); preview.append(item);
          }
        }
      }
      function destinations() {
        const previous = to.value; to.replaceChildren();
        for (const goal of snapshot.filter(item => item.id !== from.value && !item.claimedAt && !item.ready)) {
          const option = el('option', '', `${goal.title} · ${number(goal.remaining)} pts to go`); option.value = goal.id; to.append(option);
        }
        if ([...to.options].some(option => option.value === previous)) to.value = previous;
        updatePreview();
      }
      from.addEventListener('change', destinations); to.addEventListener('change', updatePreview); amount.addEventListener('input', updatePreview);
      destinations(); dialog.append(form); doc.body.append(dialog); dialog.showModal(); to.focus();
      form.addEventListener('submit', async event => {
        event.preventDefault(); if (busy) return;
        const { source, destination } = selected(); if (!destination) return;
        const valid = Logic.validateTransfer({ id: transferId, fromId: source.id, toId: destination.id,
          amount: Number(amount.value), fromRevision: source.revision, toRevision: destination.revision });
        if (!valid.ok) { formError.textContent = valid.error; return; }
        await saveDialog(form, formError, () => send('/api/reward-goals/transfers', { method: 'POST', body: valid.value }),
          `Moved ${number(valid.value.amount)} points. Your daily score is unchanged.`);
      });
    }
    const refresh = () => { if (active && !doc.hidden && panel.classList.contains('active') && !dialog && !busy && !dragging) return load(); };
    doc.addEventListener('visibilitychange', refresh); win.addEventListener('focus', refresh);
    win.addEventListener('storage', event => { if (demo && [DEMO_KEY, 'one-ball-habits-demo-v1'].includes(event.key)) refresh(); });
    win.setInterval(refresh, 60000);
    render();
    return { open() { active = true; return load(); }, refresh,
      close() { active = false; generation++; cancelDrag?.(); busy = false; loading = false; goals = []; claims = null; error = ''; closeDialog(); render(); },
      resetDemo() { demoStore?.reset(); } };
  }
  return { DEMO_KEY, createDemoStore, mount };
});
