(function attach(root, factory) {
  const api = factory(typeof module !== 'undefined' && module.exports ? require('./habits-logic') : root.HabitsLogic);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.HabitsUI = api;
})(typeof window !== 'undefined' ? window : null, function createHabitsUI(Logic) {
  const DEMO_KEY = 'one-ball-habits-demo-v1';
  const fail = (status, message, payload = {}) => Object.assign(new Error(message), { status, payload });
  const checked = result => {
    if (!result.ok) throw fail(400, result.error);
    return result.value;
  };

  function createDemoStore(storage, now = () => new Date()) {
    function read() {
      try {
        const raw = storage.getItem(DEMO_KEY);
        return raw ? checked(Logic.validateMarks(JSON.parse(raw).marks)) : [];
      } catch {
        throw new Error('Your demo habits could not be read. Nothing has been overwritten.');
      }
    }
    return {
      async request(path, { method = 'GET', body } = {}) {
        const marks = read();
        const url = new URL(path, 'https://demo.invalid');
        if (method === 'GET' && url.pathname === '/api/habits') {
          const { from, to } = checked(Logic.validateRange(url.searchParams.get('from'), url.searchParams.get('to')));
          return { marks: marks.filter(mark => mark.date >= from && mark.date <= to) };
        }
        const match = /^\/api\/habits\/(\d{4}-\d{2}-\d{2})\/([a-z]+)$/.exec(url.pathname);
        if (method !== 'PUT' || !match) throw fail(400, 'Unsupported habit action.');
        const value = checked(Logic.validateSave(match[1], match[2], body, now()));
        const existing = marks.find(mark => mark.date === value.date && mark.habitId === value.habitId);
        if (existing?.completed === value.completed) return { mark: existing };
        if ((existing?.revision ?? null) !== value.revision) {
          throw fail(409, 'This check-in changed elsewhere. The latest version is shown; tap again to change it.', { mark: existing || null });
        }
        const mark = { date: value.date, habitId: value.habitId, completed: value.completed, revision: existing ? existing.revision + 1 : 0 };
        const next = marks.filter(item => item.date !== mark.date || item.habitId !== mark.habitId).concat(mark);
        storage.setItem(DEMO_KEY, JSON.stringify({ marks: next }));
        return { mark };
      },
      reset() { storage.removeItem(DEMO_KEY); },
    };
  }

  function mount({ document, demo = false, request, toast = () => {}, onUnauthorized = () => {},
    now = () => new Date(), timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }) {
    const root = document.getElementById('dailyHabits');
    if (!root) return { open() {}, refresh() {}, close() {}, tick() {}, resetDemo() {} };
    const win = document.defaultView;
    // Read storage only inside a request, so unavailable browser storage cannot break app boot.
    const demoStore = demo ? createDemoStore({
      getItem: key => win.localStorage.getItem(key), setItem: (key, value) => win.localStorage.setItem(key, value),
      removeItem: key => win.localStorage.removeItem(key),
    }, now) : null;
    const api = demoStore ? demoStore.request : request;
    const today = () => Logic.dateKeyInTimeZone(now(), timeZone());
    let selectedDate = today(), lastToday = selectedDate;
    let marks = [], active = false, loaded = false, loading = false, busy = false, generation = 0, error = '';
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const button = (className, text, action) => {
      const node = el('button', className, text);
      node.type = 'button'; node.addEventListener('click', action); return node;
    };
    const dateLabel = (date, options) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...options }).format(new Date(`${date}T12:00:00Z`));
    const mergeMark = mark => {
      marks = marks.filter(item => item.date !== mark.date || item.habitId !== mark.habitId).concat(mark);
    };

    const header = el('div', 'habits-header');
    const heading = el('div');
    heading.append(el('p', 'habits-eyebrow', 'DAILY HABITS · THE LITTLE THINGS'));
    const title = el('h2', '', 'A little care. A little momentum.');
    title.id = 'habitsTitle';
    heading.append(title, el('p', 'habits-subtitle', 'Four small check-ins. No points to earn, just showing up for yourself.'));
    const navigation = el('div', 'habits-navigation');
    const todayButton = button('btn ghost small', 'Today', () => selectDay(today()));
    const inputLabel = el('label', 'habits-date-label', 'Check-in date');
    const dateInput = el('input');
    dateInput.type = 'date'; dateInput.min = '2000-01-01';
    dateInput.addEventListener('change', () => {
      if (Logic.validDate(dateInput.value) && dateInput.value <= today()) return selectDay(dateInput.value);
      else { dateInput.value = selectedDate; toast('Choose today or a past day.'); }
    });
    inputLabel.append(dateInput);
    navigation.append(todayButton, inputLabel); header.append(heading, navigation);
    const status = el('p', 'habits-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const retry = button('btn ghost small', 'Retry loading habits', () => load());
    const cards = el('div', 'habits-cards');
    const cardNodes = Logic.HABITS.map(habit => {
      const node = button(`habit-card habit-${habit.color}`, undefined, () => toggle(habit.id));
      const icon = el('span', 'habit-icon', habit.icon); icon.setAttribute('aria-hidden', 'true');
      const copy = el('span', 'habit-copy');
      copy.append(el('strong', '', habit.title), el('span', '', habit.detail));
      const tick = el('span', 'habit-check'); tick.setAttribute('aria-hidden', 'true');
      node.setAttribute('aria-label', habit.title);
      node.append(icon, copy, tick); cards.append(node);
      return { habit, node, tick };
    });
    const footer = el('div', 'habits-footer');
    const summary = el('div', 'habits-summary');
    const count = el('strong'); const encouragement = el('span');
    summary.append(count, encouragement);
    const history = el('div', 'habits-history'); history.setAttribute('aria-label', 'Daily habit history');
    const historyLabel = el('span', 'habits-week-label');
    const days = el('div', 'habits-days'); history.append(historyLabel, days);
    footer.append(summary, history);
    root.classList.add('daily-habits'); root.setAttribute('aria-labelledby', 'habitsTitle');
    root.append(header, status, retry, cards, footer);

    function render() {
      const current = today();
      const disabled = !active || !loaded || loading || busy;
      root.setAttribute('aria-busy', String(loading || busy));
      dateInput.value = selectedDate; dateInput.max = current; dateInput.disabled = busy;
      todayButton.disabled = busy || selectedDate === current;
      status.textContent = error || (loading ? 'Loading your check-ins…' : busy ? 'Saving…' : '');
      status.hidden = !status.textContent; status.classList.toggle('is-error', !!error);
      retry.hidden = !error; retry.disabled = loading || busy;
      for (const { habit, node, tick } of cardNodes) {
        const completed = loaded && marks.some(mark => mark.date === selectedDate && mark.habitId === habit.id && mark.completed);
        node.disabled = disabled;
        node.setAttribute('aria-pressed', String(completed));
        node.classList.toggle('is-done', completed); tick.textContent = completed ? '✓' : '+';
      }
      const total = Logic.countForDay(marks, selectedDate);
      count.textContent = loaded ? `${total} / 4` : '— / 4';
      encouragement.textContent = !loaded ? 'Your check-ins will appear here.' : total === 4 ? 'A little care, all four ways. ♡'
        : total ? 'Every little check-in counts.' : 'One small start is enough.';
      const week = Logic.weekDates(selectedDate);
      historyLabel.textContent = `${dateLabel(week[0], { day: 'numeric', month: 'short' })} – ${dateLabel(week[6], { day: 'numeric', month: 'short' })} · tap a day`;
      days.replaceChildren();
      for (const day of week) {
        const totalForDay = Logic.countForDay(marks, day);
        const future = day > current;
        const dayButton = button('habit-day', undefined, () => selectDay(day));
        dayButton.disabled = busy || future || !Logic.validDate(day);
        dayButton.setAttribute('aria-pressed', String(day === selectedDate));
        dayButton.setAttribute('aria-label', `${dateLabel(day, { weekday: 'long', month: 'short', day: 'numeric' })}: ${future ? 'upcoming' : !loaded ? 'not loaded' : `${totalForDay} of 4 habits`}`);
        dayButton.classList.toggle('is-complete', loaded && totalForDay === 4);
        dayButton.classList.toggle('is-today', day === current);
        dayButton.append(el('span', '', dateLabel(day, { weekday: 'short' })), el('strong', '', future || !loaded ? '·' : `${totalForDay}/4`));
        days.append(dayButton);
      }
    }

    function selectDay(date) {
      if (busy || date === selectedDate) return;
      const sameWeek = Logic.weekDates(date)[0] === Logic.weekDates(selectedDate)[0];
      selectedDate = date;
      if (sameWeek && loaded && !loading) render();
      else { loaded = false; return load(); }
    }
    async function load() {
      if (!active || busy) return;
      const token = ++generation;
      const week = Logic.weekDates(selectedDate);
      loading = true; error = ''; render();
      try {
        const from = week[0] < '2000-01-01' ? '2000-01-01' : week[0];
        const result = await api(`/api/habits?from=${from}&to=${week[6]}`);
        if (!active || token !== generation) return;
        marks = checked(Logic.validateMarks(result.marks)); loaded = true;
      } catch (err) {
        if (!active || token !== generation) return;
        loaded = false; error = err.message || 'Could not load your habits.';
        if (err.status === 401) { onUnauthorized(); return; }
      } finally {
        if (active && token === generation) { loading = false; render(); }
      }
    }
    async function toggle(habitId) {
      if (!active || !loaded || loading || busy) return;
      const date = selectedDate;
      const existing = marks.find(mark => mark.date === date && mark.habitId === habitId);
      const token = ++generation;
      busy = true; error = ''; render();
      try {
        const result = await api(`/api/habits/${date}/${habitId}`, { method: 'PUT', body: {
          completed: !existing?.completed, revision: existing?.revision ?? null, timeZone: timeZone(),
        } });
        if (!active || token !== generation) return;
        const [mark] = checked(Logic.validateMarks([result.mark]));
        if (mark.date !== date || mark.habitId !== habitId) throw new Error('Unexpected check-in response. Please reload your habits.');
        mergeMark(mark);
        toast(mark.completed ? 'Check-in saved. A little momentum ♡' : 'Check-in undone.');
      } catch (err) {
        if (!active || token !== generation) return;
        error = err.message || 'Could not save. Please try again.';
        if (err.status === 401) { onUnauthorized(); return; }
        // Never silently overwrite another device's correction or retry a write.
        if (err.status === 409 && err.payload?.mark) {
          const valid = Logic.validateMarks([err.payload.mark]);
          if (valid.ok && valid.value[0].date === date && valid.value[0].habitId === habitId) mergeMark(valid.value[0]);
          else loaded = false;
        } else loaded = false;
      } finally {
        if (active && token === generation) { busy = false; render(); tick(); }
      }
    }
    function tick() {
      if (!active || busy) return;
      const current = today();
      if (current === lastToday) return;
      if (selectedDate === lastToday) selectedDate = current;
      lastToday = current; loaded = false; return load();
    }
    function refresh() { if (active && !busy && !loading) return load(); }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); refresh(); } });
    win.addEventListener('focus', refresh);
    win.addEventListener('storage', event => { if (demo && event.key === DEMO_KEY) refresh(); });
    render();
    return {
      open() { active = true; return tick() || refresh(); }, refresh, tick,
      close() { active = false; generation++; busy = false; loading = false; loaded = false; marks = []; error = ''; render(); },
      resetDemo() { demoStore?.reset(); },
    };
  }
  return { mount, createDemoStore, DEMO_KEY };
});
