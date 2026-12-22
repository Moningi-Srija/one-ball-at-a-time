const test = require('node:test');
const assert = require('node:assert/strict');
const { createLocalStore, dayKey, summarize, shelfTopics } = require('./cp-learning');
const fs = require('node:fs');
const path = require('node:path');

function memoryStorage() {
  const data = new Map();
  return {
    data,
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
}
const empty = () => ({ reads: [], understood: [] });
const state = (...dates) => ({ reads: dates.map(date => ({ date, id: 'idea-1' })), understood: [] });

test('read marks are unique per stable ID and calendar day, reversible, and isolated by namespace', () => {
  const storage = memoryStorage();
  const first = createLocalStore(storage, 'demo');
  const second = createLocalStore(storage, 'demo');
  const privateStore = createLocalStore(storage, 'private');
  assert.equal(first.setRead('idea-1', '2026-12-22'), true);
  assert.equal(second.setRead('idea-1', '2026-12-22'), false);
  second.setRead('idea-2', '2026-12-22');
  first.setRead('idea-1', '2026-12-23');
  assert.equal(first.read().reads.length, 3, 'separate clients do not overwrite other ideas');
  assert.deepEqual(privateStore.read(), empty());
  assert.equal(second.setRead('idea-1', '2026-12-22', false), true);
  assert.equal(second.setRead('idea-1', '2026-12-22', false), false);
  assert.equal(first.read().reads.length, 2);
  assert.equal(first.setUnderstood('idea-1', true), true);
  assert.equal(second.setUnderstood('idea-1', true), false);
  assert.deepEqual(first.read().understood, ['idea-1']);
  second.setUnderstood('idea-1', false);
  assert.deepEqual(first.read().understood, []);
});

test('invalid inputs and corrupted history fail without overwriting marks', () => {
  const storage = memoryStorage();
  const store = createLocalStore(storage, 'demo');
  assert.throws(() => createLocalStore(storage, 'anything'));
  for (const id of ['', 'a:b', '<script>', null]) assert.throws(() => store.setRead(id, '2026-12-22'));
  for (const date of ['2026-02-30', '22-12-2026', '1999-12-31']) assert.throws(() => store.setRead('idea-1', date));
  assert.throws(() => store.setRead('idea-1', '2026-12-22', 'yes'));
  assert.throws(() => store.setUnderstood('idea-1', 'yes'));
  const key = `${store.prefix}read:2026-12-22:idea-1`;
  storage.data.set(key, 'broken');
  assert.throws(() => store.read(), /unreadable/);
  assert.throws(() => store.setRead('idea-1', '2026-12-22'), /unreadable/);
  assert.equal(storage.data.get(key), 'broken');
  storage.data.delete(key);
  storage.data.set(`${store.prefix}unknown`, '1');
  assert.throws(() => store.read(), /unreadable/);
});

test('failed writes propagate and unrelated storage does not affect history', () => {
  const storage = memoryStorage();
  storage.data.set('unrelated-app', 'not JSON');
  const store = createLocalStore(storage, 'demo');
  assert.deepEqual(store.read(), empty());
  storage.setItem = () => { throw new Error('Quota exceeded'); };
  assert.throws(() => store.setRead('idea-1', '2026-12-22'), /Quota/);
  assert.deepEqual(store.read(), empty());
});

test('current streak allows today to be unfinished but breaks after a missed calendar day', () => {
  const history = state('2026-12-19', '2026-12-20', '2026-12-21');
  assert.equal(summarize(history, '2026-12-22').currentStreak, 3);
  assert.equal(summarize(history, '2026-12-23').currentStreak, 0);
  history.reads.push({ date: '2026-12-23', id: 'idea-1' });
  const result = summarize(history, '2026-12-23');
  assert.equal(result.currentStreak, 1);
  assert.equal(result.bestStreak, 3);
  assert.equal(result.totalPoints, 4, 'a missed day never erases earned points');
  assert.equal(result.week.length, 7);
  assert.deepEqual(result.week.at(-2), { date: '2026-12-22', count: 0 });
});

test('streaks cross year and leap-day boundaries and ignore duplicates and future reads', () => {
  assert.equal(summarize(state('2026-12-31', '2027-01-01'), '2027-01-01').currentStreak, 2);
  assert.equal(summarize(state('2028-02-28', '2028-02-29', '2028-03-01'), '2028-03-01').currentStreak, 3);
  const result = summarize(state('2026-12-22', '2026-12-22', '2026-12-23', 'bad'), '2026-12-22');
  assert.equal(result.totalPoints, 1);
  assert.equal(result.todayPoints, 1);
  assert.equal(result.bestStreak, 1);
  assert.equal(summarize(empty(), '2026-12-22').currentStreak, 0);
});

test('points use the device calendar day including timezone and DST boundaries', () => {
  assert.equal(dayKey(new Date('2026-12-22T18:29:59Z'), 'Asia/Kolkata'), '2026-12-22');
  assert.equal(dayKey(new Date('2026-12-22T18:30:00Z'), 'Asia/Kolkata'), '2026-12-23');
  assert.equal(dayKey(new Date('2026-03-08T07:30:00Z'), 'America/New_York'), '2026-03-08');
  assert.equal(summarize(state('2026-03-07', '2026-03-08', '2026-03-09'), '2026-03-09').currentStreak, 3);
});

test('topic books share ideas without multiplying points; retired content never appears on the shelf', () => {
  const notes = [
    { id: 'stable-1', title: 'New wording', tags: ['trees', 'cpp', 'cpp', 'needs-review'] },
    { id: 'stable-2', tags: ['trees'] },
  ];
  const result = summarize({
    reads: [{ date: '2026-12-22', id: 'stable-1' }, { date: '2026-12-21', id: 'retired' }],
    understood: ['stable-1', 'retired'],
  }, '2026-12-22', notes);
  assert.equal(result.totalPoints, 2, 'retired IDs keep historical points without retaining content');
  assert.deepEqual([...result.understoodIds], ['stable-1']);
  assert.deepEqual(shelfTopics(notes, result), [
    { tag: 'trees', total: 2, read: 1, understood: 1 },
    { tag: 'cpp', total: 1, read: 1, understood: 1 },
  ]);
});

test('learning helper follows the calendar dependency and is explicitly served and cached', () => {
  const file = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
  const html = file('index.html');
  const calendar = html.indexOf('<script src="/goal-calendar-logic.js">');
  const learning = html.indexOf('<script src="/cp-learning.js">');
  const notebook = html.indexOf('<script src="/cp-notebook.js">');
  assert.ok(calendar >= 0 && calendar < learning && learning < notebook);
  assert.match(file('server.js'), /app\.get\('\/cp-learning\.js'/);
  assert.ok(file('scripts/preview-cp-notebook.js').includes("['/cp-learning.js', 'cp-learning.js']"));
  assert.ok(file('sw.js').includes("'/cp-learning.js'"));
});
