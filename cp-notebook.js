(function attachCPNotebook(root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./cp-learning') : root.CPLearning,
    node ? require('./cp-sync-logic') : root.CPSyncLogic, node ? require('./cp-progress-sync') : root.CPProgressSync);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CPNotebook = api.mount(root.document, root.fetch.bind(root));
})(typeof window !== 'undefined' ? window : null, function createCPNotebook(Learning, SyncLogic, Sync) {
  const PAGE_SIZE = 18;
  const LABELS = { 'dynamic-programming': 'Dynamic programming', cpp: 'C++', 'binary-search-trees': 'Binary search trees', 'disjoint-set-union': 'Disjoint set union' };
  const NOTE_FIELDS = ['id', 'title', 'takeaway', 'details', 'tags', 'code', 'language', 'sourceUrl'];
  const SOURCE_HOSTS = new Set(['leetcode.com', 'www.leetcode.com', 'codeforces.com', 'www.codeforces.com', 'atcoder.jp', 'www.atcoder.jp', 'takeuforward.org', 'www.takeuforward.org', 'youtube.com', 'www.youtube.com', 'youtu.be', 'algo.monster']);

  function topicLabel(tag) {
    return LABELS[tag] || tag.charAt(0).toUpperCase() + tag.slice(1).replace(/-/g, ' ');
  }

  function safeSource(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || !SOURCE_HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
      return url.href;
    } catch { return null; }
  }

  function validatePayload(payload) {
    if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.notes) || payload.notes.length > 10000
        || Object.keys(payload).some(key => !['schemaVersion', 'generatedAt', 'notes'].includes(key))
        || typeof payload.generatedAt !== 'string' || !Number.isFinite(Date.parse(payload.generatedAt))) {
      throw new Error('Invalid notebook export.');
    }
    const ids = new Set();
    for (const note of payload.notes) {
      if (!note || Object.keys(note).length !== NOTE_FIELDS.length || Object.keys(note).some(key => !NOTE_FIELDS.includes(key))
          || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(note.id) || ids.has(note.id)
          || !['id', 'title', 'takeaway', 'details'].every(key => typeof note[key] === 'string')
          || !note.title.trim() || !note.takeaway.trim()
          || !Array.isArray(note.tags) || note.tags.some(tag => typeof tag !== 'string' || !/^[a-z][a-z-]*$/.test(tag))
          || new Set(note.tags).size !== note.tags.length
          || (note.tags.includes('needs-review') && !/REVIEW NEEDED:/i.test(note.details))
          || !(note.code === null ? note.language === null : typeof note.code === 'string' && typeof note.language === 'string' && note.language.trim())
          || !(note.sourceUrl === null || safeSource(note.sourceUrl))) {
        throw new Error('Invalid notebook entry.');
      }
      ids.add(note.id);
    }
    return payload;
  }

  function filterNotes(notes, query = '', topic = 'all') {
    const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return notes.filter(note => {
      if (topic !== 'all' && !note.tags.includes(topic)) return false;
      const haystack = [note.id, note.title, note.takeaway, note.details, note.code || '', ...note.tags.map(topicLabel), ...note.tags].join(' ').toLocaleLowerCase();
      return words.every(word => haystack.includes(word));
    });
  }

  function chooseNext(notes, previousId, random = Math.random) {
    if (!notes.length) return null;
    const alternatives = notes.filter(note => note.id !== previousId);
    const pool = alternatives.length ? alternatives : notes;
    return pool[Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)))];
  }

  // IDs only: never duplicate notebook content in browser preferences.
  function parsePreferences(raw) {
    try {
      const value = JSON.parse(raw);
      if (!value || value.version !== 1) throw new Error('Unknown preferences');
      return {
        saved: Array.isArray(value.saved) ? [...new Set(value.saved.filter(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)))].slice(0, 10000) : [],
        motion: value.motion !== false,
      };
    } catch { return { saved: [], motion: true }; }
  }

  function chooseDiscovery(notes, previousId, seen, random = Math.random) {
    const unseen = notes.filter(note => !seen.has(note.id));
    if (!unseen.length) seen.clear();
    const note = chooseNext(unseen.length ? unseen : notes, previousId, random);
    if (note) seen.add(note.id);
    return note;
  }

  function countTopics(notes) {
    const counts = new Map();
    for (const note of notes) for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    return counts;
  }

  function mount(doc, fetchData, { now = () => new Date(), timeZone } = {}) {
    const byId = id => doc.getElementById(id);
    if (!byId('tab-cp-notebook')) return { open() {}, showBoard() {}, async readIdea() { return false; } };
    const search = byId('cpSearch');
    const topic = byId('cpTopic');
    const grid = byId('cpGrid');
    const panel = byId('tab-cp-notebook');
    const win = doc.defaultView;
    const namespace = (win?.location?.pathname || '').replace(/\/+$/, '') === '/demo' ? 'demo' : 'private';
    const cloud = namespace === 'private';
    let syncClient = null, syncStatus = { state: null, error: '', ready: false, busy: false, active: false };
    const storageKey = `one-ball-cp-discovery-v1:${namespace}`;
    const learningStore = Learning.createLocalStore({
      get length() { return win.localStorage.length; },
      key: index => win.localStorage.key(index),
      getItem: key => win.localStorage.getItem(key),
      setItem: (key, value) => win.localStorage.setItem(key, value),
      removeItem: key => win.localStorage.removeItem(key),
    }, namespace);
    const todayKey = () => Learning.dayKey(now(), timeZone);
    let learningState = { reads: [], understood: [] };
    let learningDay = todayKey();
    let learningError = '';
    let shelfExpanded = false;
    let storageAvailable = true;
    let preferences;
    try {
      preferences = parsePreferences(win.localStorage.getItem(storageKey));
      if (cloud) {
        const motion = win.localStorage.getItem(`${storageKey}-motion`);
        if (motion !== null) preferences.motion = motion !== 'off';
      }
    }
    catch { preferences = parsePreferences(null); storageAvailable = false; }
    const savedIds = new Set(cloud ? [] : preferences.saved);
    const seenIds = new Set();
    const reducedMotion = win?.matchMedia?.('(prefers-reduced-motion: reduce)');
    let motionEnabled = preferences.motion;
    let savedOnly = false;
    let notes = [];
    let visible = PAGE_SIZE;
    let loaded = false;
    let loadPromise = null;
    let loadAttempted = false;
    let featuredId = null;
    let featuredExpanded = false;
    let featuredRevealed = false;
    let boardRequested = false;
    let boardId = null;

    function element(tag, className, text) {
      const el = doc.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = text;
      return el;
    }

    function matching() {
      return filterNotes(savedOnly ? notes.filter(note => savedIds.has(note.id)) : notes, search.value, topic.value);
    }

    function persistPreferences() {
      try {
        if (cloud) win.localStorage.setItem(`${storageKey}-motion`, motionEnabled ? 'on' : 'off');
        else win.localStorage.setItem(storageKey, JSON.stringify({ version: 1, saved: [...savedIds], motion: motionEnabled }));
        storageAvailable = true;
      } catch { storageAvailable = false; }
    }

    function motionAllowed() { return motionEnabled && !reducedMotion?.matches; }

    function animate(el, frames, duration = 380) {
      if (!motionAllowed() || !el?.animate) return;
      el.getAnimations?.().forEach(animation => animation.cancel());
      el.animate(frames, { duration, easing: 'cubic-bezier(.22,.8,.25,1)' });
    }

    function updateMotion() {
      panel.dataset.motion = motionAllowed() ? 'on' : 'off';
      byId('cpMotion').textContent = reducedMotion?.matches ? 'Reduced motion' : motionEnabled ? 'Motion on ✧' : 'Motion off';
      byId('cpMotion').setAttribute('aria-pressed', String(motionAllowed()));
      byId('cpMotion').disabled = !!reducedMotion?.matches;
      byId('cpMotion').title = reducedMotion?.matches ? 'Following your device’s reduced-motion preference.' : 'Turn notebook animations on or off';
      if (!motionAllowed()) panel.getAnimations?.({ subtree: true }).forEach(animation => animation.cancel());
    }

    function updateSavedUI() {
      const count = notes.filter(note => savedIds.has(note.id)).length;
      byId('cpDiscoverAll').setAttribute('aria-pressed', String(!savedOnly));
      byId('cpDiscoverSaved').setAttribute('aria-pressed', String(savedOnly));
      byId('cpDiscoverSaved').textContent = `Saved · ${count}`;
      const saved = savedIds.has(featuredId);
      byId('cpSaveFeatured').setAttribute('aria-pressed', String(saved));
      byId('cpSaveFeatured').textContent = saved ? '♥ Saved' : '♡ Save idea';
      for (const button of grid.querySelectorAll('.cp-card-save')) {
        const isSaved = savedIds.has(button.dataset.noteId);
        button.setAttribute('aria-pressed', String(isSaved));
        button.textContent = isSaved ? '♥ Saved' : '♡ Save';
      }
      byId('cpSaveStatus').textContent = cloud ? 'Saved ideas sync with your private bookshelf.'
        : storageAvailable ? 'Saves stay in this browser · not synced.' : 'Storage unavailable — saves last for this visit only.';
    }

    async function toggleSave(id) {
      if (!notes.some(note => note.id === id)) return;
      const adding = !savedIds.has(id);
      if (cloud) {
        const result = await syncClient?.set({ kind: 'saved', id, date: '' }, adding);
        if (!result?.ok) return;
      } else {
        if (adding) savedIds.add(id); else savedIds.delete(id);
        persistPreferences();
      }
      if (savedOnly) {
        render();
        (featuredId ? byId('cpSaveFeatured') : byId('cpBackDiscover')).focus({ preventScroll: true });
      } else updateSavedUI();
      if (adding && id === featuredId) {
        animate(byId('cpSaveBurst'), [
          { opacity: 0, transform: 'translateY(8px) scale(.3) rotate(-35deg)' },
          { opacity: 1, transform: 'translateY(-9px) scale(1.25) rotate(15deg)', offset: .4 },
          { opacity: 0, transform: 'translateY(-24px) scale(.8) rotate(55deg)' },
        ], 650);
        animate(byId('cpSaveFeatured'), [{ transform: 'scale(1)' }, { transform: 'scale(1.09)' }, { transform: 'scale(1)' }], 350);
      }
    }

    function updateQuickTopics() {
      const pool = savedOnly ? notes.filter(note => savedIds.has(note.id)) : notes;
      const counts = countTopics(pool);
      const popular = [...counts].filter(([tag]) => tag !== 'needs-review').sort(([a, ac], [b, bc]) => bc - ac || a.localeCompare(b)).slice(0, 6).map(([tag]) => tag);
      if (topic.value !== 'all' && !popular.includes(topic.value)) popular.push(topic.value);
      const fragment = doc.createDocumentFragment();
      for (const tag of ['all', ...popular]) {
        const button = element('button', 'cp-topic-chip', tag === 'all' ? 'Surprise me' : topicLabel(tag));
        button.type = 'button';
        button.dataset.topic = tag;
        button.setAttribute('aria-pressed', String(topic.value === tag));
        button.append(element('span', '', String(tag === 'all' ? pool.length : counts.get(tag) || 0)));
        button.addEventListener('click', () => {
          topic.value = tag;
          filtersChanged();
          // Re-rendered chip takes focus without jumping the viewport.
          [...byId('cpQuickTopics').querySelectorAll('button')].find(el => el.dataset.topic === tag)?.focus({ preventScroll: true });
        });
        fragment.append(button);
      }
      byId('cpQuickTopics').replaceChildren(fragment);
    }

    function refreshLearning() {
      learningDay = todayKey();
      if (!cloud) {
        try { learningState = learningStore.read(); learningError = ''; }
        catch { learningError = 'Could not read your CP progress. Your existing history has not been overwritten. Check browser storage and try again.'; }
      }
      renderLearning();
    }

    function startSync({ request, onUnauthorized }) {
      if (!cloud) return Promise.resolve();
      if (!syncClient) syncClient = Sync.create({
        request, onUnauthorized,
        storage: { getItem: key => win.localStorage.getItem(key), setItem: (key, value) => win.localStorage.setItem(key, value) },
        uuid: () => win.crypto.randomUUID(),
        readLegacy: () => {
          const raw = win.localStorage.getItem(storageKey);
          let saved = [];
          if (raw !== null) {
            const value = JSON.parse(raw);
            if (value?.version !== 1 || !Array.isArray(value.saved) || value.saved.some(id => !Learning.validId(id)))
              throw new Error('Existing bookmarks could not be read.');
            saved = value.saved;
          }
          return { ...learningStore.read(), saved };
        },
        onChange: state => {
          syncStatus = state;
          const projection = state.state ? SyncLogic.project(state.state) : { reads: [], understood: [], saved: [] };
          const changedSaved = projection.saved.length !== savedIds.size || projection.saved.some(id => !savedIds.has(id));
          learningState = projection; learningError = state.error;
          savedIds.clear(); projection.saved.forEach(id => savedIds.add(id));
          if (loaded && savedOnly && changedSaved) render();
          else { updateSavedUI(); refreshLearning(); }
        },
      });
      return syncClient.start();
    }

    function updateLearningButtons(summary) {
      byId('cpMarkRead').dataset.noteId = featuredId || '';
      byId('cpMarkUnderstood').dataset.noteId = featuredId || '';
      byId('cpUndoRead').dataset.noteId = featuredId || '';
      for (const button of panel.querySelectorAll('.cp-mark-read')) {
        const read = summary.todayIds.has(button.dataset.noteId);
        button.textContent = read ? 'Read today ✓' : 'Read it · +1';
        button.setAttribute('aria-disabled', String(read));
        button.dataset.read = String(read);
      }
      for (const button of panel.querySelectorAll('.cp-mark-understood')) {
        const understood = summary.understoodIds.has(button.dataset.noteId);
        button.textContent = understood ? 'Got it ✓' : 'Got it';
        button.setAttribute('aria-pressed', String(understood));
      }
      for (const button of panel.querySelectorAll('.cp-undo-read')) button.hidden = !summary.todayIds.has(button.dataset.noteId);
      for (const cls of ['.cp-mark-read', '.cp-mark-understood', '.cp-undo-read', '.cp-card-save'])
        for (const button of panel.querySelectorAll(cls)) button.disabled = cloud && (!syncStatus.ready || syncStatus.busy);
      byId('cpSaveFeatured').disabled = cloud && (!syncStatus.ready || syncStatus.busy);
      byId('cpSync').hidden = !cloud;
      byId('cpSync').disabled = !syncStatus.active || syncStatus.busy;
      byId('cpSync').textContent = syncStatus.busy ? 'Syncing…' : syncStatus.error ? 'Retry sync' : 'Sync ↻';
    }

    function renderLearning() {
      const summary = Learning.summarize(learningState, learningDay, notes);
      const stat = (id, value, unit) => byId(id).replaceChildren(element('span', '', String(value)), element('small', '', ` ${unit}`));
      stat('cpTodayPoints', summary.todayPoints, 'pts');
      stat('cpTotalPoints', summary.totalPoints, 'pts');
      stat('cpUnderstoodCount', summary.understoodIds.size, summary.understoodIds.size === 1 ? 'idea' : 'ideas');
      stat('cpReadingStreak', summary.currentStreak, summary.currentStreak === 1 ? 'day' : 'days');
      byId('cpBestStreak').textContent = `Best: ${summary.bestStreak} ${summary.bestStreak === 1 ? 'day' : 'days'}`;
      byId('cpStreakNote').textContent = summary.todayPoints
        ? 'You made room for an idea today. That counts.'
        : summary.currentStreak ? 'A little reading today continues your streak. Your bookshelf always stays.'
        : 'Start with one idea. Your books and total never reset when you miss a day.';
      byId('cpLearningStorage').textContent = !cloud ? 'Demo · on this browser only'
        : syncStatus.error ? 'Sync needs attention · existing progress is safe'
        : syncStatus.busy ? 'Syncing your bookshelf…'
        : syncStatus.ready ? 'Synced across your devices' : 'Sign in to sync your bookshelf';
      byId('cpLearningError').hidden = !learningError;
      byId('cpLearningError').textContent = learningError;
      const week = doc.createDocumentFragment();
      for (const day of summary.week) {
        const date = new Date(`${day.date}T12:00:00Z`);
        const item = element('span', 'cp-reading-day');
        item.dataset.active = String(day.count > 0);
        item.dataset.today = String(day.date === learningDay);
        const label = `${day.date}: ${day.count} ${day.count === 1 ? 'idea' : 'ideas'} read`;
        item.setAttribute('aria-label', label); item.title = label;
        item.append(element('span', '', date.toLocaleDateString(undefined, { weekday: 'narrow', timeZone: 'UTC' })), element('i', '', day.count ? '✓' : '·'));
        week.append(item);
      }
      byId('cpReadingWeek').replaceChildren(week);
      const books = Learning.shelfTopics(notes, summary);
      const shown = shelfExpanded ? books : books.slice(0, 6);
      const rack = doc.createDocumentFragment();
      for (const book of shown) {
        const button = element('button', 'cp-topic-book');
        button.type = 'button';
        button.dataset.topic = book.tag;
        button.dataset.color = String([...book.tag].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 6);
        button.setAttribute('aria-pressed', String(topic.value === book.tag));
        button.setAttribute('aria-label', `${topicLabel(book.tag)}: ${book.read} of ${book.total} ideas read, ${book.understood} understood. Open this topic.`);
        button.setAttribute('style', `--cp-book-fill:${Math.round(book.read / book.total * 100)}%`);
        const cover = element('span', 'cp-book-cover');
        cover.append(element('span', 'cp-book-edition', 'THE CP COLLECTION'), element('strong', 'cp-book-name', topicLabel(book.tag)), element('span', 'cp-book-rule'), element('span', 'cp-book-count', `${book.read} / ${book.total} read`), element('span', 'cp-book-understood', `${book.understood} got it`));
        const leaf = element('span', 'cp-book-leaf', '+1');
        leaf.setAttribute('aria-hidden', 'true');
        button.append(cover, leaf);
        button.addEventListener('click', () => {
          search.value = ''; topic.value = book.tag; savedOnly = false;
          filtersChanged();
          byId('cpFeaturedTitle').focus({ preventScroll: true });
          byId('cpFeatured').scrollIntoView({ block: 'start', behavior: motionAllowed() ? 'smooth' : 'instant' });
        });
        rack.append(button);
      }
      byId('cpBooks').replaceChildren(rack);
      byId('cpShelfMore').hidden = books.length <= 6;
      byId('cpShelfMore').textContent = shelfExpanded ? 'Fewer books ↑' : `All ${books.length} topics ↓`;
      byId('cpShelfMore').setAttribute('aria-expanded', String(shelfExpanded));
      byId('cpShelfHint').textContent = notes.length ? 'Pick a book. Each idea you read fills another page.' : 'Your topic books will appear when the notebook loads.';
      updateLearningButtons(summary);
    }

    function learningFailure() {
      learningError = 'That change could not be saved. Your previous progress is unchanged. Check browser storage, then try again.';
      byId('cpLearningError').textContent = learningError;
      byId('cpLearningError').hidden = false;
      byId('cpLearningFeedback').textContent = learningError;
    }

    async function markRead(id, enabled, pop) {
      if (!notes.some(note => note.id === id)) return;
      let changed;
      if (cloud) {
        const result = await syncClient?.set({ kind: 'read', id, date: todayKey() }, enabled);
        if (!result?.ok) return;
        changed = result.changed;
      } else {
        try {
          learningStore.read(); // Never write over a history we cannot read.
          changed = learningStore.setRead(id, todayKey(), enabled);
        } catch { learningFailure(); return; }
      }
      refreshLearning();
      byId('cpLearningFeedback').textContent = enabled
        ? changed ? '+1 CP point. Another page on your bookshelf.' : 'Already counted today. Revisit tomorrow for another +1.'
        : changed ? 'Today’s read undone. You can mark it again when you’re ready.' : 'There is no read to undo for today.';
      if (enabled && changed) {
        animate(pop, [
          { opacity: 0, transform: 'translateY(6px) scale(.65)' },
          { opacity: 1, transform: 'translateY(-20px) scale(1.15)', offset: .4 },
          { opacity: 0, transform: 'translateY(-42px) scale(.9)' },
        ], 850);
        animate(byId('cpTodayPoints'), [{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], 420);
        const note = notes.find(item => item.id === id);
        const book = [...byId('cpBooks').querySelectorAll('.cp-topic-book')].find(item => note.tags.includes(item.dataset.topic));
        if (book) {
          animate(book.querySelector('.cp-book-leaf'), [
            { opacity: 0, transform: 'translate(18px, -34px) rotate(16deg)' },
            { opacity: 1, transform: 'translate(8px, -12px) rotate(5deg)', offset: .45 },
            { opacity: 0, transform: 'translate(0, 18px) rotate(0)' },
          ], 850);
          animate(book, [{ transform: 'translateY(0) rotateY(0)' }, { transform: 'translateY(-7px) rotateY(-8deg)' }, { transform: 'translateY(0) rotateY(0)' }], 650);
        }
      }
    }

    async function markUnderstood(id) {
      if (!notes.some(note => note.id === id)) return;
      let understood;
      if (cloud) {
        understood = !learningState.understood.includes(id);
        const result = await syncClient?.set({ kind: 'understood', id, date: '' }, understood);
        if (!result?.ok) return;
      } else {
        try {
          const current = learningStore.read();
          understood = !current.understood.includes(id);
          learningStore.setUnderstood(id, understood);
        } catch { learningFailure(); return; }
      }
      refreshLearning();
      byId('cpLearningFeedback').textContent = understood ? 'Marked “Got it”. Your own little check-in—not a test.' : 'Understanding mark removed. You can come back to this idea.';
    }

    function learningActions(note) {
      const actions = element('div', 'cp-learning-actions');
      const read = element('button', 'cp-mark-read', 'Read it · +1');
      const understood = element('button', 'cp-mark-understood', 'Got it');
      const undo = element('button', 'cp-undo-read', 'Undo today’s read');
      const pop = element('span', 'cp-point-pop', '+1');
      pop.setAttribute('aria-hidden', 'true');
      for (const button of [read, understood, undo]) { button.type = 'button'; button.dataset.noteId = note.id; }
      read.setAttribute('aria-label', `Mark read today: ${note.title}`);
      understood.setAttribute('aria-label', `Understand this idea: ${note.title}`);
      undo.setAttribute('aria-label', `Undo today’s read: ${note.title}`);
      read.addEventListener('click', () => markRead(note.id, true, pop));
      understood.addEventListener('click', () => markUnderstood(note.id));
      undo.addEventListener('click', () => markRead(note.id, false));
      actions.append(read, understood, undo, pop);
      return actions;
    }

    // Featured and collection cards share the same safe, complete reading view.
    function ideaContent(note) {
      const body = element('div', 'cp-reading-content');
      if (note.details) body.append(element('p', 'cp-detail-text', note.details));
      if (note.code) {
        body.append(element('p', 'cp-code-label', note.language === 'text' ? 'Worked example' : `${note.language} example`));
        const pre = element('pre', 'cp-code');
        pre.tabIndex = 0;
        pre.setAttribute('aria-label', `Code example for ${note.title}`);
        pre.append(element('code', '', note.code));
        body.append(pre);
      }
      const source = safeSource(note.sourceUrl);
      if (source) {
        const link = element('a', 'cp-source', 'Open learning source ↗');
        link.href = source;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.referrerPolicy = 'no-referrer';
        body.append(link);
      }
      return body;
    }

    function updateFeaturedDisclosure() {
      byId('cpFeaturedBody').hidden = !featuredExpanded;
      byId('cpReadFeatured').setAttribute('aria-expanded', String(featuredExpanded));
      byId('cpReadFeatured').textContent = featuredExpanded ? 'Close explanation ↑' : 'Go a little deeper ↓';
    }

    function updateReveal() {
      byId('cpFeatured').dataset.revealed = String(featuredRevealed);
      byId('cpInsight').hidden = !featuredRevealed;
      byId('cpReveal').setAttribute('aria-expanded', String(featuredRevealed));
      byId('cpReveal').textContent = featuredRevealed ? 'Hide the insight ↑' : 'Reveal the insight ↗';
      byId('cpDiscoveryKicker').textContent = featuredRevealed ? 'A DIFFERENT WAY TO SEE IT' : 'A LITTLE MENTAL DETOUR';
      byId('cpDiscoveryPrompt').textContent = featuredRevealed ? 'Let this one sink in. Where could you use it?' : 'What’s the key idea? Take a guess in your head.';
    }

    function showFeatured(rotate = false) {
      const pool = matching();
      const previous = pool.find(note => note.id === featuredId);
      const note = !rotate && previous ? previous : chooseDiscovery(pool, featuredId, seenIds);
      const changed = note?.id !== featuredId;
      const hasAvailableSavedIdeas = notes.some(item => savedIds.has(item.id));
      byId('cpFeatured').hidden = !note;
      byId('cpDeckEmpty').hidden = !!note || !loaded;
      byId('cpDeckEmptyTitle').textContent = savedOnly && !hasAvailableSavedIdeas ? 'Your pocket of good ideas.' : 'No ideas in this mix yet.';
      byId('cpDeckEmptyText').textContent = savedOnly && !hasAvailableSavedIdeas
        ? 'Save an idea that clicks. It’ll be waiting here.'
        : 'Try another topic, clear your search, or explore all ideas.';
      if (!note) {
        featuredId = null;
        featuredExpanded = false;
        featuredRevealed = false;
        delete byId('cpFeatured').dataset.noteId;
        for (const id of ['cpFeaturedTitle', 'cpFeaturedText', 'cpFeaturedMeta']) byId(id).textContent = '';
        byId('cpFeaturedReview').hidden = true;
        byId('cpReadFeatured').hidden = true;
        byId('cpTurnPage').disabled = true;
        byId('cpFeaturedBody').replaceChildren();
        updateFeaturedDisclosure();
        updateReveal();
        updateSavedUI();
        refreshLearning();
        return;
      }
      if (changed || rotate) { featuredExpanded = false; featuredRevealed = false; }
      featuredId = note.id;
      seenIds.add(note.id);
      byId('cpFeatured').dataset.noteId = note.id;
      byId('cpFeaturedTitle').textContent = note.title;
      byId('cpFeaturedText').textContent = note.takeaway;
      byId('cpFeaturedMeta').textContent = `${note.id} · ${note.tags.map(topicLabel).join(' / ') || 'Notebook idea'}`;
      byId('cpFeaturedTopic').textContent = topicLabel(note.tags.find(tag => tag !== 'needs-review') || 'discovery card');
      byId('cpDeckCaption').textContent = `${pool.length} ${savedOnly ? 'saved ' : ''}${pool.length === 1 ? 'idea' : 'ideas'} in this mix · explore at your pace`;
      byId('cpFeaturedReview').hidden = !note.tags.includes('needs-review');
      byId('cpTurnPage').disabled = pool.length < 2;
      const body = ideaContent(note);
      const hasExplanation = body.childElementCount > 0;
      byId('cpFeaturedBody').replaceChildren(body);
      byId('cpReadFeatured').hidden = !hasExplanation;
      if (!hasExplanation) featuredExpanded = false;
      updateFeaturedDisclosure();
      updateReveal();
      updateSavedUI();
      refreshLearning();
      if (changed || rotate) animate(byId('cpFeatured'), [
        { opacity: .3, transform: 'translateX(22px) rotate(1deg) scale(.985)' },
        { opacity: 1, transform: 'translateX(0) rotate(0) scale(1)' },
      ], 420);
    }

    function renderBoard(rotate = false) {
      const board = byId('boardCpNote');
      if (!board || !boardRequested) return;
      // The home reminder is independent of the notebook's search/topic filters.
      const current = notes.find(note => note.id === boardId);
      const note = !rotate && current ? current : chooseNext(notes, boardId);
      boardId = note?.id || null;
      board.hidden = !note;
      if (note) board.dataset.noteId = note.id;
      else delete board.dataset.noteId;
      byId('boardCpTitle').textContent = note?.title || '';
      byId('boardCpText').textContent = note?.takeaway || '';
      byId('boardCpMeta').textContent = note
        ? `${note.id} · ${note.tags.map(topicLabel).join(' / ') || 'Notebook idea'}` : '';
      byId('boardCpReview').hidden = !note?.tags.includes('needs-review');
      byId('boardCpNext').disabled = notes.length < 2;
      byId('boardCpRead').disabled = !note;
    }

    function showBoard(rotate = false) {
      if (!byId('boardCpNote')) return Promise.resolve();
      boardRequested = true;
      if (loaded) {
        renderBoard(rotate);
        return Promise.resolve();
      }
      // Board timers rerender frequently. Load once, sharing any existing request;
      // only an explicit visit retries an initial failure.
      if (loadPromise || !loadAttempted || rotate) return load();
      return Promise.resolve();
    }

    async function readIdea(id) {
      if (loadPromise || !loaded) await load();
      if (!notes.some(note => note.id === id)) return false;
      search.value = '';
      topic.value = 'all';
      savedOnly = false;
      visible = PAGE_SIZE;
      featuredId = id;
      featuredExpanded = true;
      featuredRevealed = true;
      render();
      const title = byId('cpFeaturedTitle');
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      byId('cpFeatured').scrollIntoView({ block: 'start' });
      return true;
    }

    function card(note) {
      const el = element('article', 'cp-card');
      el.id = `cp-idea-${note.id}`;
      el.dataset.noteId = note.id;
      // A stable paper colour, unaffected by filtering, import order or wording edits.
      const color = [...note.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3;
      el.dataset.paper = ['pink', 'butter', 'lilac'][color];
      const topline = element('div', 'cp-card-topline');
      const save = element('button', 'cp-card-save', '♡ Save');
      save.type = 'button';
      save.dataset.noteId = note.id;
      save.setAttribute('aria-label', `Save idea: ${note.title}`);
      save.addEventListener('click', () => toggleSave(note.id));
      topline.append(element('p', 'cp-card-number', `Idea ${note.id}`), save);
      el.append(topline);
      const title = element('h4', 'cp-card-title', note.title);
      title.id = `cp-title-${note.id}`;
      title.tabIndex = -1;
      el.setAttribute('aria-labelledby', title.id);
      el.append(title, element('p', 'cp-card-takeaway', note.takeaway));
      const tags = element('div', 'cp-tags');
      for (const tag of note.tags) tags.append(element('span', tag === 'needs-review' ? 'cp-tag cp-tag-review' : 'cp-tag', topicLabel(tag)));
      el.append(tags);
      if (note.tags.includes('needs-review')) {
        el.append(element('p', 'cp-review-notice', 'Read the caveats below before relying on this idea.'));
      }
      const source = safeSource(note.sourceUrl);
      if (note.details || note.code || source) {
        const disclosure = element('details', 'cp-card-details');
        const summary = element('summary');
        summary.setAttribute('aria-label', `Full explanation for ${note.title}`);
        summary.append(
          element('span', 'cp-read-open', note.tags.includes('needs-review') ? 'Read this idea + caveats' : note.code ? 'Read this idea + example' : 'Read this idea'),
          element('span', 'cp-read-close', 'Close explanation'),
        );
        disclosure.append(summary);
        disclosure.append(ideaContent(note));
        el.append(disclosure);
      }
      el.append(learningActions(note));
      return el;
    }

    function render() {
      const filtered = matching();
      const expanded = new Set([...grid.querySelectorAll('details[open]')].map(el => el.parentElement.dataset.noteId));
      const fragment = doc.createDocumentFragment();
      for (const note of filtered.slice(0, visible)) {
        const el = card(note);
        if (expanded.has(note.id) && el.querySelector('details')) el.querySelector('details').open = true;
        fragment.append(el);
      }
      grid.replaceChildren(fragment);
      byId('cpTotal').textContent = String(notes.length);
      byId('cpResults').textContent = `${filtered.length} ${filtered.length === 1 ? 'idea' : 'ideas'}${topic.value !== 'all' ? ` in ${topicLabel(topic.value)}` : ''} · showing ${Math.min(visible, filtered.length)}`;
      byId('cpCollectionTitle').textContent = savedOnly ? 'Saved ideas' : 'All ideas';
      byId('cpEmpty').hidden = filtered.length > 0 || !loaded;
      byId('cpEmptyText').textContent = savedOnly
        ? 'Save a discovery card to keep it here, or try a different topic or search.'
        : notes.length
        ? 'Try a different phrase or clear your filters to turn a new page.'
        : 'Your collection is empty. Import ideas from the master notebook, then refresh here.';
      byId('cpLoadMore').hidden = filtered.length <= visible;
      byId('cpLoadMore').textContent = `More ideas (${Math.min(PAGE_SIZE, Math.max(0, filtered.length - visible))}) ↓`;
      byId('cpClear').disabled = !search.value && topic.value === 'all';
      updateQuickTopics();
      showFeatured();
    }

    function updateTopics() {
      const selected = topic.value;
      const counts = countTopics(notes);
      const options = [element('option', '', `All topics (${counts.size})`)];
      options[0].value = 'all';
      for (const [tag, count] of [...counts].sort(([a], [b]) => topicLabel(a).localeCompare(topicLabel(b)))) {
        const option = element('option', '', `${topicLabel(tag)} (${count})`);
        option.value = tag;
        options.push(option);
      }
      topic.replaceChildren(...options);
      topic.value = counts.has(selected) ? selected : 'all';
    }

    function load() {
      if (loadPromise) return loadPromise;
      loadAttempted = true;
      loadPromise = loadCollection().finally(() => { loadPromise = null; });
      return loadPromise;
    }

    async function loadCollection() {
      byId('cpRefresh').disabled = true;
      byId('cpRefresh').textContent = 'Checking collection…';
      grid.setAttribute('aria-busy', 'true');
      byId('cpError').hidden = true;
      if (!loaded) byId('cpResults').textContent = 'Opening your notebook…';
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetchData('/cp-notes.json', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Notebook unavailable.');
        const payload = validatePayload(await response.json());
        notes = payload.notes;
        loaded = true;
        updateTopics();
        byId('cpImportStatus').textContent = `Imported ${new Date(payload.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · Read-only collection`;
        render();
        renderBoard();
      } catch {
        byId('cpError').textContent = loaded
          ? 'Could not refresh. You’re still seeing the last collection loaded in this tab. Try again when you’re connected.'
          : 'Could not load the notebook. Check your connection, or import the collection if this is a new setup, then try Refresh collection.';
        byId('cpError').hidden = false;
        if (!loaded) byId('cpResults').textContent = 'Notebook unavailable';
      } finally {
        clearTimeout(timeout);
        byId('cpRefresh').disabled = false;
        byId('cpRefresh').textContent = 'Refresh collection ↻';
        grid.setAttribute('aria-busy', 'false');
      }
    }

    function filtersChanged() { visible = PAGE_SIZE; seenIds.clear(); render(); }
    search.addEventListener('input', filtersChanged);
    topic.addEventListener('change', filtersChanged);
    byId('cpClear').addEventListener('click', () => {
      search.value = '';
      topic.value = 'all';
      filtersChanged();
      search.focus();
    });
    byId('cpLoadMore').addEventListener('click', () => {
      const nextId = matching()[visible]?.id;
      visible += PAGE_SIZE;
      render();
      if (nextId) byId(`cp-title-${nextId}`)?.focus();
    });
    byId('cpTurnPage').addEventListener('click', () => showFeatured(true));
    byId('cpReveal').addEventListener('click', () => {
      if (!featuredId) return;
      featuredRevealed = !featuredRevealed;
      updateReveal();
      if (featuredRevealed) animate(byId('cpInsight'), [
        { opacity: 0, transform: 'translateY(12px) scale(.99)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ], 360);
    });
    byId('cpReadFeatured').addEventListener('click', () => {
      if (!featuredId || byId('cpReadFeatured').hidden) return;
      featuredExpanded = !featuredExpanded;
      updateFeaturedDisclosure();
      if (featuredExpanded) animate(byId('cpFeaturedBody'), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], 280);
    });
    byId('cpSaveFeatured').addEventListener('click', () => toggleSave(featuredId));
    byId('cpMarkRead').addEventListener('click', () => featuredRevealed && markRead(featuredId, true, byId('cpPointPop')));
    byId('cpUndoRead').addEventListener('click', () => featuredRevealed && markRead(featuredId, false));
    byId('cpMarkUnderstood').addEventListener('click', () => featuredRevealed && markUnderstood(featuredId));
    byId('cpShelfMore').addEventListener('click', () => { shelfExpanded = !shelfExpanded; refreshLearning(); });
    byId('cpDiscoverAll').addEventListener('click', () => { savedOnly = false; filtersChanged(); });
    byId('cpDiscoverSaved').addEventListener('click', () => { savedOnly = true; filtersChanged(); });
    byId('cpBackDiscover').addEventListener('click', () => {
      savedOnly = false; search.value = ''; topic.value = 'all'; filtersChanged();
      byId('cpDiscoverAll').focus({ preventScroll: true });
    });
    byId('cpMotion').addEventListener('click', () => {
      motionEnabled = !motionEnabled;
      persistPreferences();
      updateMotion();
      updateSavedUI();
    });
    reducedMotion?.addEventListener?.('change', updateMotion);
    updateMotion();
    win?.addEventListener?.('storage', event => {
      if (event.key === null || event.key?.startsWith(learningStore.prefix)) refreshLearning();
    });
    const foreground = () => { refreshLearning(); if (cloud) return syncClient?.refresh(); };
    win?.addEventListener?.('focus', foreground);
    win?.addEventListener?.('online', foreground);
    doc.addEventListener?.('visibilitychange', () => { if (!doc.hidden) return foreground(); });
    win?.setInterval?.(() => {
      if (!doc.hidden && learningDay !== todayKey()) refreshLearning();
      if (!doc.hidden && panel.classList?.contains('active')) syncClient?.refresh();
    }, 30000);
    byId('cpSync').addEventListener('click', () => syncClient?.refresh());
    byId('cpRefresh').addEventListener('click', load);
    byId('boardCpNext')?.addEventListener('click', () => showBoard(true));
    return { open() { syncClient?.refresh(); return load(); }, showBoard, readIdea, startSync, close() { syncClient?.close(); } };
  }

  return { topicLabel, filterNotes, chooseNext, chooseDiscovery, parsePreferences, safeSource, validatePayload, mount };
});
