const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Notes = require('./notes-logic');
const app = fs.readFileSync(require.resolve('./app'), 'utf8');
const html = fs.readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const note = (id, extra = {}) => ({ id, text: `Lesson ${id}`, color: 'butter', pinned: false, createdAt: 123, ...extra });

function source(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function listener(id, event) {
  const start = app.indexOf(`document.getElementById('${id}').addEventListener('${event}'`);
  assert.ok(start >= 0, id);
  return app.slice(start, app.indexOf('\n});', start) + 4);
}
function setup(notes) {
  const elements = new Map(), listeners = new Map(), saves = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', dataset: {}, disabled: false, hidden: false,
      classList: { add() {}, remove() {} }, setAttribute() {}, focus() {},
      addEventListener(event, callback) { listeners.set(`${id}:${event}`, callback); },
    });
    return elements.get(id);
  };
  let nextId = 0;
  const context = vm.createContext({
    NotesToSelf: Notes, reminders: { revision: 3, notes }, reminderSaving: false,
    boardReminderId: notes[0]?.id || null, reminderFeaturedId: null,
    editingReminderId: null, reminderDraftColor: 'pink', reminderReturnFocus: null,
    document: { getElementById: element, querySelectorAll: () => [], activeElement: {} },
    uid: () => `new-${++nextId}`, showToast() {}, closeReminderModal() {},
    async commitReminders(next) {
      saves.push(plain(next));
      const valid = Notes.validateReminders({ revision: context.reminders.revision, notes: plain(next) });
      assert.equal(valid.ok, true, valid.error);
      context.reminders = { ...valid.value, revision: valid.value.revision + 1 };
      return true;
    },
  });
  for (const name of ['reminderLessonLabel', 'renderBoardReminder', 'syncReminderBusyState', 'openReminderModal']) {
    vm.runInContext(source(name), context);
  }
  for (const [id, event] of [['turnBoardNote', 'click'], ['reminderForm', 'submit']]) {
    vm.runInContext(listener(id, event), context);
  }
  return { context, element, saves, turn: () => listeners.get('turnBoardNote:click')(),
    submit: () => listeners.get('reminderForm:submit')({ preventDefault() {} }) };
}

test('page turning visits all notes including legacy pins and handles empty, missing and single notes', () => {
  assert.equal(Notes.nextNote([], 'gone'), null);
  assert.equal(Notes.nextNote(null, 'gone'), null);
  const only = note('one'); assert.equal(Notes.nextNote([only], only.id), only);
  const notes = Array.from({ length: 1001 }, (_, i) => note(`n${i}`, { pinned: i % 2 === 0 }));
  assert.equal(Notes.nextNote(notes, 'gone'), notes[0]);
  const seen = new Set(); let current = notes[300];
  for (let i = 0; i < notes.length; i++) { seen.add(current.id); current = Notes.nextNote(notes, current.id); }
  assert.equal(seen.size, notes.length); assert.equal(current.id, notes[300].id);
});

test('Board button changes the displayed note, wraps, stays stable on timer rerenders and never saves', () => {
  const notes = [note('a'), note('b', { pinned: true, text: '<b>Literal text</b>\nSecond line', color: 'lilac' }), note('c')];
  const original = structuredClone(notes), ui = setup(notes);
  ui.context.renderBoardReminder();
  assert.equal(ui.element('turnBoardNote').disabled, false);
  ui.turn();
  assert.equal(ui.element('boardReminderText').textContent, notes[1].text);
  assert.equal(ui.element('boardReminder').dataset.color, 'lilac');
  assert.equal(ui.element('boardReminderNumber').textContent, 'Life lesson No. 02');
  ui.context.renderBoardReminder(); assert.equal(ui.context.boardReminderId, 'b');
  ui.turn(); assert.equal(ui.context.boardReminderId, 'c');
  ui.turn(); assert.equal(ui.context.boardReminderId, 'a');
  assert.deepEqual(notes, original); assert.equal(ui.saves.length, 0);
  ui.context.reminderSaving = true; ui.context.syncReminderBusyState(); ui.turn();
  assert.equal(ui.element('turnBoardNote').disabled, true); assert.equal(ui.context.boardReminderId, 'a');
});

test('Board page turning is disabled for one note and the section hides for an empty journal', () => {
  for (const notes of [[], [note('one')]]) {
    const ui = setup(notes); ui.context.renderBoardReminder(); ui.turn();
    assert.equal(ui.element('turnBoardNote').disabled, true);
    assert.equal(ui.element('boardReminder').hidden, notes.length === 0);
    assert.equal(ui.context.boardReminderId, notes[0]?.id || null);
  }
});

test('automatic paper colour uses only the existing pastel palette', t => {
  t.mock.method(Math, 'random', () => 0);
  assert.equal(Notes.randomColor(), 'pink');
  Math.random.mock.mockImplementation(() => 0.4); assert.equal(Notes.randomColor(), 'butter');
  Math.random.mock.mockImplementation(() => 0.999); assert.equal(Notes.randomColor(), 'lilac');
});

test('new notes receive one automatic colour which stays stable when a save needs retrying', async () => {
  const ui = setup([note('existing')]); let choices = 0;
  ui.context.NotesToSelf = { ...Notes, randomColor() { choices++; return 'lilac'; } };
  ui.context.openReminderModal(); assert.equal(choices, 1);
  ui.element('reminderText').value = 'A new lesson\nIn my own words.';
  const save = ui.context.commitReminders;
  ui.context.commitReminders = async next => { assert.equal(next.at(-1).color, 'lilac'); return false; };
  await ui.submit(); assert.equal(choices, 1);
  ui.context.commitReminders = save; await ui.submit();
  assert.equal(ui.context.reminders.notes.at(-1).color, 'lilac');
  assert.equal(ui.context.reminders.notes.at(-1).text, 'A new lesson\nIn my own words.');
  assert.equal(choices, 1);
});

test('editing keeps a saved note’s colour, identity, creation time and other notes unchanged', async () => {
  const original = [note('a', { color: 'butter', pinned: true }), note('b', { color: 'lilac' })], ui = setup(original);
  ui.context.NotesToSelf = { ...Notes, randomColor() { throw new Error('Existing notes should not be recoloured'); } };
  ui.context.openReminderModal('a'); ui.element('reminderText').value = 'Updated thought'; await ui.submit();
  assert.deepEqual(plain(ui.context.reminders.notes), [{ ...original[0], text: 'Updated thought' }, original[1]]);
});

test('Board exposes an accessible page-turn button and the editor has no colour decision', () => {
  assert.match(html, /id="turnBoardNote" type="button">Turn the page/);
  assert.match(html, /id="boardReminderText" aria-live="polite"/);
  assert.doesNotMatch(html + app, /reminderColor|Pick your paper|reminder-color-options/);
});
