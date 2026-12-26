const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const express = require('express');
const Notes = require('./notes-logic');
const db = require('./db');
const app = fs.readFileSync(require.resolve('./app'), 'utf8');
const server = fs.readFileSync(require.resolve('./server'), 'utf8');
const auth = server.slice(server.indexOf('function requireAuth('), server.indexOf("app.post('/api/login'"));
const route = server.slice(server.indexOf("app.put('/api/reminders'"), server.indexOf("\napp.put(\n  '/api/goal-calendar'"));
const journal = count => ({ revision: 5, notes: Array.from({ length: count }, (_, i) => ({
  id: `lesson-${i}`, text: '好'.repeat(1000), color: 'pink', pinned: false, createdAt: 123,
})) });
const plain = value => JSON.parse(JSON.stringify(value));
function source(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function response() {
  return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = plain(body); return this; } };
}
function handlers(save) {
  let callbacks;
  vm.runInNewContext(auth + route, {
    app: { put(path, ...args) { assert.equal(path, '/api/reminders'); callbacks = args; } },
    express, validateReminders: Notes.validateReminders,
    db: { compareAndSetReminders: save }, console: { error() {} },
  });
  assert.equal(callbacks.length, 4);
  return callbacks;
}
async function parse(parser, body) {
  const bytes = Buffer.from(JSON.stringify(body)), req = Readable.from([bytes]);
  req.headers = { 'content-type': 'application/json', 'content-length': String(bytes.length) };
  const error = await new Promise(resolve => parser(req, {}, resolve));
  return { req, error };
}

test('Add stays enabled beyond 30 notes, with only an in-flight save disabling it', () => {
  for (const count of [30, 31, 1000]) {
    const elements = new Map();
    const context = vm.createContext({
      reminders: journal(count), reminderSaving: false, editingReminderId: null,
      document: { querySelectorAll: () => [], getElementById: id => {
        if (!elements.has(id)) elements.set(id, { setAttribute() {} });
        return elements.get(id);
      } },
    });
    vm.runInContext(source('syncReminderBusyState'), context);
    context.syncReminderBusyState();
    assert.equal(elements.get('addReminder').disabled, false);
    context.reminderSaving = true; context.syncReminderBusyState();
    assert.equal(elements.get('addReminder').disabled, true);
    assert.doesNotMatch(source('openReminderModal'), /notes\.length|30 lessons/);
  }
});

test('demo save and reload preserve a large journal instead of resetting it to starter notes', async () => {
  const original = journal(1000), elements = new Map(); let saved;
  const context = vm.createContext({
    reminders: original, NotesToSelf: Notes, reminderSaving: false, androidWidgetEpoch: 0,
    widgetCollectionsRevision: 0, DEMO_MODE: true, reminderFeaturedId: null,
    document: { getElementById: id => {
      if (!elements.has(id)) elements.set(id, { textContent: '' });
      return elements.get(id);
    } },
    syncReminderBusyState() {}, renderReminders() {}, showToast() {},
    persistDemoState() { saved = JSON.stringify(context.reminders); return true; },
  });
  vm.runInContext('async ' + source('commitReminders'), context);
  const notes = [...original.notes, { ...original.notes[0], id: 'lesson-1000' }];
  assert.equal(await context.commitReminders(notes, 'Saved'), true);
  const reloaded = Notes.validateReminders(JSON.parse(saved));
  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.value.notes.length, 1001);
  assert.deepEqual(reloaded.value.notes.slice(0, 1000), original.notes);
  assert.equal(reloaded.value.revision, 6);
  context.persistDemoState = () => false;
  assert.equal(await context.commitReminders([], 'Not saved'), false);
  assert.equal(context.reminders.notes.length, 1001, 'failed writes retain the existing journal');
});

test('large notes parser is route-specific and still behind authentication', () => {
  let gate, standardCalls = 0;
  const start = server.indexOf('const standardJsonParser =');
  vm.runInNewContext(server.slice(start, server.indexOf("app.set('trust proxy'", start)), {
    express: { json(options) { assert.equal(options.limit, '100kb'); return () => { standardCalls++; }; } },
    app: { use(handler) { gate = handler; } },
  });
  let skipped = false;
  gate({ path: '/api/reminders' }, {}, () => { skipped = true; });
  assert.equal(skipped, true); assert.equal(standardCalls, 0);
  gate({ path: '/api/log' }, {}, () => {}); assert.equal(standardCalls, 1);
  const [authorize] = handlers(() => { throw new Error('must not save'); });
  const res = response(); let continued = false;
  authorize({ session: {} }, res, () => { continued = true; });
  assert.equal(res.code, 401); assert.equal(continued, false);
});

test('authenticated save accepts 1000 full Unicode notes beyond the old request limit', async () => {
  const body = journal(1000), [, parser, save] = handlers(async (revision, value) => {
    assert.equal(revision, 5); assert.deepEqual(value, body);
    return { ok: true, value: { ...value, revision: 6 } };
  });
  assert.ok(Buffer.byteLength(JSON.stringify(body)) > 100 * 1024);
  const { req, error } = await parse(parser, body);
  assert.equal(error, undefined);
  const res = response(); await save(req, res);
  assert.equal(res.code, 200); assert.equal(res.body.reminders.notes.length, 1000);
});

test('normal request-size protection reports a clear error without saving or losing the draft', async () => {
  const [, parser, , report] = handlers(() => { throw new Error('must not save'); });
  const { error } = await parse(parser, journal(2000));
  assert.equal(error.type, 'entity.too.large');
  const res = response(); report(error, {}, res, () => { throw new Error('unexpected next'); });
  assert.equal(res.code, 413); assert.match(res.body.message, /saved notes are unchanged/);
});

test('large saved journal uses the same atomic database write with every existing note preserved', async t => {
  const originalConnect = db.pool.connect, current = journal(1000), writes = [];
  db.pool.connect = async () => ({
    async query(sql, values) {
      if (/SELECT value/.test(sql)) return { rows: [{ value: current }] };
      if (/UPDATE app_state/.test(sql)) writes.push(values);
      return { rows: [] };
    }, release() {},
  });
  t.after(() => { db.pool.connect = originalConnect; });
  const next = { ...current, notes: [...current.notes, { ...current.notes[0], id: 'new-note' }] };
  const result = await db.compareAndSetReminders(current.revision, next);
  assert.equal(result.ok, true); assert.equal(result.value.notes.length, 1001);
  assert.equal(writes.length, 1); assert.equal(writes[0][1], 'reminders');
  assert.deepEqual(JSON.parse(writes[0][0]).notes.slice(0, 1000), current.notes);
});
