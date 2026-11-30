const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createLaptopStore, initLaptopSchema, LaptopError } = require('./laptop-store');
const Logic = require('./laptop-logic');

const ID = '349a5215-6a82-4658-a5f1-37bb3f973da1';
const OTHER_ID = '05c6985a-e379-4f3c-8e54-d103d8343e41';
const DATE = '2020-01-03';
const STAMP = new Date('2020-01-03T10:00:00.000Z');
function input(overrides = {}) { return { id: ID, date: DATE, minutes: 30, note: '', timeZone: 'Asia/Kolkata', ...overrides }; }
function update(overrides = {}) { const { id, ...fields } = input(); return { ...fields, revision: 0, ...overrides }; }
function entry(overrides = {}) { return { ...input(), minutes: '30', revision: '0', createdAt: STAMP, updatedAt: STAMP, ...overrides }; }
function mockStore(implementation) {
  const calls = [];
  let releases = 0;
  const query = async (sql, values) => {
    calls.push({ sql, values });
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || /pg_advisory_xact_lock/.test(sql)) return { rows: [] };
    return implementation(sql, values);
  };
  const pool = { query, connect: async () => ({ query, release() { releases++; } }) };
  return { store: createLaptopStore(pool), calls, releases: () => releases };
}
function hasStatus(status, code) { return error => error instanceof LaptopError && error.status === status && (!code || error.code === code); }

test('laptop schema is additive, bounded and initialized inside the existing schema transaction', async () => {
  const queries = [];
  await initLaptopSchema({ query: async sql => { queries.push(sql); } });
  const sql = queries.join('\n');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS laptop_entries/);
  assert.match(sql, /minutes BETWEEN 1 AND 1440/);
  assert.match(sql, /logged_on >= DATE '2000-01-01'/);
  assert.match(sql, /creation_payload JSONB NOT NULL/);
  assert.match(sql, /deleted_at TIMESTAMPTZ/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS source_focus_session_id BIGINT/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS laptop_entries_focus_source_idx/);
  assert.match(sql, /ON laptop_entries \(source_focus_session_id\) WHERE source_focus_session_id IS NOT NULL/);
  assert.doesNotMatch(sql, /REFERENCES focus_sessions/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE|UPDATE|BEGIN|COMMIT)\b/);
  const db = fs.readFileSync(require.resolve('./db'), 'utf8');
  assert.match(db, /await initLaptopSchema\(client\);\s*await client\.query\('COMMIT'\)/);
  const server = fs.readFileSync(require.resolve('./server'), 'utf8');
  assert.match(server, /registerLaptopRoutes\(app, requireAuth, createLaptopStore\(db\.pool\)\)/);
  assert.match(server, /'laptop-logic\.js', 'laptop\.js'/);
});

test('listing returns all dated logs with numeric fields and no internal creation payload', async () => {
  const { store } = mockStore(async sql => {
    assert.match(sql, /ORDER BY logged_on DESC, created_at DESC, id DESC/);
    assert.match(sql, /WHERE deleted_at IS NULL/);
    return { rows: [entry({ creationPayload: { private: true } })] };
  });
  const [saved] = await store.listEntries();
  assert.equal(saved.minutes, 30);
  assert.equal(saved.revision, 0);
  assert.equal(saved.creationPayload, undefined);
});

test('creation serializes all writes and checks cap plus daily total before inserting', async () => {
  const { store, calls, releases } = mockStore(async (sql, values) => {
    if (/creation_payload AS/.test(sql)) return { rows: [] };
    if (/COUNT\(\*\)/.test(sql)) return { rows: [{ count: '10' }] };
    if (/SUM\(minutes\)/.test(sql)) {
      assert.match(sql, /deleted_at IS NULL/);
      assert.deepEqual(values, [DATE, null]);
      return { rows: [{ total: '690' }] };
    }
    assert.match(sql, /INSERT INTO laptop_entries/);
    assert.deepEqual(values, [ID, DATE, 30, '', 'Asia/Kolkata', JSON.stringify(Logic.validateCreate(input()).value), null]);
    return { rows: [entry()] };
  });
  assert.equal((await store.createEntry(input())).minutes, 30);
  assert.match(calls[1].sql, /pg_advisory_xact_lock\(hashtext\('laptop-time-write'\)\)/);
  assert.equal(calls.at(-1).sql, 'COMMIT');
  assert.equal(releases(), 1);
});

test('create retries keep one entry and return its latest edited version', async () => {
  const { store, calls } = mockStore(async sql => {
    assert.match(sql, /creation_payload AS/);
    return { rows: [entry({ minutes: '45', revision: '2', creationPayload: Logic.validateCreate(input()).value })] };
  });
  const saved = await store.createEntry(input());
  assert.equal(saved.minutes, 45);
  assert.equal(saved.revision, 2);
  assert.equal(calls.some(call => /INSERT|UPDATE|DELETE/.test(call.sql)), false);
});

test('create detects reused ids and enforces the entry cap', async () => {
  const duplicate = mockStore(async () => ({ rows: [entry({ creationPayload: input({ minutes: 60 }) })] }));
  await assert.rejects(duplicate.store.createEntry(input()), error => hasStatus(409, 'laptop_entry_id_reused')(error) && error.details.entry.minutes === 30);
  const capped = mockStore(async sql => {
    if (/COUNT/.test(sql)) assert.match(sql, /WHERE deleted_at IS NULL/);
    return { rows: /COUNT/.test(sql) ? [{ count: String(Logic.MAX_ENTRIES) }] : [] };
  });
  await assert.rejects(capped.store.createEntry(input()), hasStatus(409, 'laptop_entry_limit'));
  assert.equal(capped.calls.some(call => /INSERT/.test(call.sql)), false);
});

test('a day can reach exactly 24 hours but cannot exceed it', async () => {
  for (const [total, accepted] of [[1410, true], [1411, false]]) {
    const { store, calls } = mockStore(async sql => {
      if (/creation_payload AS/.test(sql)) return { rows: [] };
      if (/COUNT/.test(sql)) return { rows: [{ count: '0' }] };
      if (/SUM/.test(sql)) return { rows: [{ total: String(total) }] };
      return { rows: [entry()] };
    });
    if (accepted) assert.equal((await store.createEntry(input())).minutes, 30);
    else {
      await assert.rejects(store.createEntry(input()), error => hasStatus(409, 'laptop_daily_limit')(error) && error.details.totalMinutes === total);
      assert.equal(calls.some(call => /INSERT/.test(call.sql)), false);
      assert.equal(calls.at(-1).sql, 'ROLLBACK');
    }
  }
});

test('deleted create UUIDs stay retired so delayed retries cannot resurrect them', async () => {
  const { store, calls } = mockStore(async sql => {
    assert.match(sql, /deleted_at AS "deletedAt"/);
    return { rows: [entry({ creationPayload: input(), deletedAt: STAMP })] };
  });
  await assert.rejects(store.createEntry(input()), hasStatus(409, 'laptop_entry_deleted'));
  assert.equal(calls.some(call => /^\s*(INSERT|UPDATE)\b/.test(call.sql)), false);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});

test('updates can correct minutes, notes and dates without double-counting the old entry', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) return { rows: [entry()] };
    if (/SUM/.test(sql)) {
      assert.deepEqual(values, ['2020-01-04', ID]);
      return { rows: [{ total: '60' }] };
    }
    assert.match(sql, /UPDATE laptop_entries/);
    assert.match(sql, /revision = revision \+ 1/);
    assert.deepEqual(values, [ID, '2020-01-04', 45, 'Corrected time', 'Asia/Kolkata']);
    return { rows: [entry({ date: '2020-01-04', minutes: '45', note: 'Corrected time', revision: '1' })] };
  });
  const saved = await store.updateEntry(ID, update({ date: '2020-01-04', minutes: 45, note: 'Corrected time' }));
  assert.equal(saved.minutes, 45);
  assert.equal(saved.revision, 1);
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('stale updates and deletes return authoritative entries and write nothing', async () => {
  for (const operation of ['update', 'delete']) {
    const { store, calls, releases } = mockStore(async sql => {
      assert.match(sql, /FOR UPDATE/);
      return { rows: [entry({ revision: '2' })] };
    });
    const action = operation === 'update' ? store.updateEntry(ID, update()) : store.deleteEntry(ID, { revision: 0 });
    await assert.rejects(action, error => hasStatus(409, 'laptop_entry_conflict')(error) && error.details.entry.revision === 2);
    assert.equal(calls.some(call => /^\s*(UPDATE|DELETE)\b/.test(call.sql)), false);
    assert.equal(calls.at(-1).sql, 'ROLLBACK');
    assert.equal(releases(), 1);
  }
});

test('moving an entry into a full date fails before updating', async () => {
  const { store, calls } = mockStore(async sql => ({ rows: /FOR UPDATE/.test(sql) ? [entry()] : [{ total: '1440' }] }));
  await assert.rejects(store.updateEntry(ID, update({ date: '2020-01-04' })), hasStatus(409, 'laptop_daily_limit'));
  assert.equal(calls.some(call => /^UPDATE/.test(call.sql)), false);
});

test('delete retires only the selected laptop record without exposing it again', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) return { rows: [entry()] };
    assert.match(sql, /UPDATE laptop_entries SET deleted_at = clock_timestamp\(\)/);
    assert.match(sql, /revision = revision \+ 1/);
    assert.match(sql, /WHERE id = \$1/);
    assert.deepEqual(values, [ID]);
    return { rows: [] };
  });
  assert.deepEqual(await store.deleteEntry(ID, { revision: 0 }), { ok: true });
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('missing laptop records return 404 for edits and deletion', async () => {
  const { store } = mockStore(async sql => {
    assert.match(sql, /id = \$1 AND deleted_at IS NULL FOR UPDATE/);
    return { rows: [] };
  });
  await assert.rejects(store.updateEntry(ID, update()), hasStatus(404, 'laptop_entry_not_found'));
  await assert.rejects(store.deleteEntry(ID, { revision: 0 }), hasStatus(404, 'laptop_entry_not_found'));
});

test('failed writes roll back and release their connection', async () => {
  const { store, calls, releases } = mockStore(async sql => {
    if (/FOR UPDATE/.test(sql)) return { rows: [entry()] };
    if (/SUM/.test(sql)) return { rows: [{ total: '0' }] };
    throw new Error('simulated failure');
  });
  await assert.rejects(store.updateEntry(ID, update()), /simulated failure/);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
  assert.equal(releases(), 1);
});

test('invalid payloads fail before opening a connection or querying the database', async () => {
  const { store, calls } = mockStore(async () => { throw new Error('must not query'); });
  for (const action of [
    () => store.createEntry(input({ minutes: 0 })),
    () => store.createEntry(input({ date: '2999-01-01' })),
    () => store.updateEntry('invalid', update()),
    () => store.updateEntry(ID, update({ revision: -1 })),
    () => store.deleteEntry(ID, { revision: '0' }),
  ]) await assert.rejects(action(), hasStatus(400));
  assert.deepEqual(calls, []);
});

test('concurrent creates serialize their total checks instead of exceeding a day', async () => {
  const rows = [];
  let tail = Promise.resolve();
  let releases = 0;
  const pool = {
    async connect() {
      let unlock;
      return {
        async query(sql, values) {
          if (sql === 'BEGIN') return { rows: [] };
          if (/pg_advisory_xact_lock/.test(sql)) {
            const previous = tail;
            tail = new Promise(resolve => { unlock = resolve; });
            await previous;
            return { rows: [] };
          }
          if (sql === 'COMMIT' || sql === 'ROLLBACK') { unlock(); return { rows: [] }; }
          if (/creation_payload AS/.test(sql)) return { rows: rows.filter(row => row.id === values[0]) };
          if (/COUNT/.test(sql)) return { rows: [{ count: String(rows.length) }] };
          if (/SUM/.test(sql)) return { rows: [{ total: String(rows.reduce((total, row) => total + Number(row.minutes), 0)) }] };
          assert.match(sql, /INSERT INTO laptop_entries/);
          const saved = entry({ id: values[0], minutes: String(values[2]), creationPayload: JSON.parse(values[5]) });
          rows.push(saved);
          return { rows: [saved] };
        },
        release() { releases++; },
      };
    },
  };
  const store = createLaptopStore(pool);
  const outcomes = await Promise.allSettled([store.createEntry(input({ minutes: 900 })), store.createEntry(input({ id: OTHER_ID, minutes: 900 }))]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = outcomes.find(result => result.status === 'rejected').reason;
  assert.equal(rejected.code, 'laptop_daily_limit');
  assert.equal(rows.length, 1);
  assert.equal(releases, 2);
});

const focusImport = overrides => ({ focusSessionId: '17', timeZone: 'America/New_York', ...overrides });
const finishedFocus = overrides => ({ status: 'finished', label: 'CP block', elapsedSeconds: '1259', date: DATE, timeZone: 'Asia/Kolkata', ...overrides });

test('Focus import derives a snapshot from the saved session, retaining its day and zone', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    if (/FROM laptop_entries WHERE source_focus_session_id/.test(sql)) { assert.deepEqual(values, ['17']); return { rows: [] }; }
    if (/FROM focus_sessions/.test(sql)) { assert.match(sql, /FOR SHARE/); return { rows: [finishedFocus()] }; }
    if (/COUNT/.test(sql)) return { rows: [{ count: '0' }] };
    if (/SUM/.test(sql)) { assert.deepEqual(values, [DATE, null]); return { rows: [{ total: '0' }] }; }
    assert.match(sql, /INSERT INTO laptop_entries/);
    assert.match(values[0], /^[\da-f-]{36}$/);
    assert.deepEqual(values.slice(1, 5), [DATE, 20, 'Focus: CP block', 'Asia/Kolkata']);
    assert.equal(values[6], '17');
    assert.equal(JSON.parse(values[5]).minutes, 20);
    return { rows: [entry({ id: values[0], minutes: '20', sourceFocusSessionId: '17' })] };
  });
  const saved = await store.importFocusSession(focusImport());
  assert.equal(saved.minutes, 20);
  assert.equal(saved.sourceFocusSessionId, '17');
  assert.equal(calls.at(-1).sql, 'COMMIT');
  assert.equal(calls.some(call => /^\s*(UPDATE|DELETE)\s+focus_sessions/.test(call.sql)), false);
});

test('Focus import falls back to the request zone only for a legacy missing saved zone', async () => {
  const { store } = mockStore(async (sql, values) => {
    if (/FROM laptop_entries WHERE source_focus_session_id/.test(sql)) return { rows: [] };
    if (/FROM focus_sessions/.test(sql)) return { rows: [finishedFocus({ timeZone: null, label: null })] };
    if (/COUNT/.test(sql)) return { rows: [{ count: '0' }] };
    if (/SUM/.test(sql)) return { rows: [{ total: '0' }] };
    assert.equal(values[4], 'America/New_York');
    assert.equal(values[3], 'Focus: Focus session');
    return { rows: [entry({ sourceFocusSessionId: '17' })] };
  });
  await store.importFocusSession(focusImport());
});

test('retrying a counted Focus session returns the current laptop entry without rereading Focus', async () => {
  const { store, calls } = mockStore(async sql => {
    assert.match(sql, /FROM laptop_entries WHERE source_focus_session_id/);
    return { rows: [entry({ minutes: '45', revision: '2', sourceFocusSessionId: '17' })] };
  });
  const saved = await store.importFocusSession(focusImport());
  assert.equal(saved.minutes, 45);
  assert.equal(saved.revision, 2);
  assert.equal(calls.some(call => /FROM focus_sessions|INSERT|UPDATE|DELETE/.test(call.sql)), false);
});

test('deleted Focus imports remain retired and receipts retain only identity and removed status', async () => {
  const removed = mockStore(async () => ({ rows: [entry({ sourceFocusSessionId: '17', deletedAt: STAMP })] }));
  await assert.rejects(removed.store.importFocusSession(focusImport()), hasStatus(409, 'laptop_focus_already_removed'));
  assert.equal(removed.calls.some(call => /FROM focus_sessions|INSERT/.test(call.sql)), false);
  const receipts = [{ focusSessionId: '17', deleted: true }];
  const listing = mockStore(async sql => {
    assert.match(sql, /\(deleted_at IS NOT NULL\) AS deleted/);
    assert.match(sql, /WHERE source_focus_session_id IS NOT NULL ORDER BY source_focus_session_id/);
    assert.doesNotMatch(sql, /note|creation_payload|WHERE deleted_at IS NULL/);
    return { rows: receipts };
  });
  assert.deepEqual(await listing.store.listFocusImports(), receipts);
});

test('only finished saved Focus sessions with at least one full minute can be counted', async () => {
  for (const [session, status, code] of [
    [null, 404, 'laptop_focus_not_found'],
    [finishedFocus({ status: 'running' }), 409, 'laptop_focus_not_finished'],
    [finishedFocus({ status: 'paused' }), 409, 'laptop_focus_not_finished'],
    [finishedFocus({ status: 'cancelled' }), 409, 'laptop_focus_not_finished'],
    [finishedFocus({ elapsedSeconds: '59' }), 400, 'laptop_focus_duration'],
    [finishedFocus({ elapsedSeconds: '9007199254740992' }), 400, 'laptop_focus_duration'],
    [finishedFocus({ elapsedSeconds: '86460' }), 400, 'laptop_focus_duration'],
  ]) {
    const { store, calls } = mockStore(async sql => ({ rows: /FROM focus_sessions/.test(sql) && session ? [session] : [] }));
    await assert.rejects(store.importFocusSession(focusImport()), hasStatus(status, code));
    assert.equal(calls.some(call => /INSERT/.test(call.sql)), false);
  }
});

test('Focus imports share daily/cap constraints and never accept client-supplied time', async () => {
  for (const [count, total, code] of [[10000, 0, 'laptop_entry_limit'], [0, 1440, 'laptop_daily_limit']]) {
    const { store, calls } = mockStore(async sql => {
      if (/FROM laptop_entries WHERE source_focus_session_id/.test(sql)) return { rows: [] };
      if (/FROM focus_sessions/.test(sql)) return { rows: [finishedFocus()] };
      if (/COUNT/.test(sql)) return { rows: [{ count: String(count) }] };
      return { rows: [{ total: String(total) }] };
    });
    await assert.rejects(store.importFocusSession(focusImport()), hasStatus(409, code));
    assert.equal(calls.some(call => /INSERT/.test(call.sql)), false);
  }
  const invalid = mockStore(async () => { throw new Error('must not query'); });
  for (const payload of [null, [], focusImport({ minutes: 600 }), focusImport({ date: DATE }), focusImport({ focusSessionId: '0' }), focusImport({ focusSessionId: '9223372036854775808' }), focusImport({ focusSessionId: 9007199254740992 }), focusImport({ timeZone: 'Not/AZone' })]) {
    await assert.rejects(invalid.store.importFocusSession(payload), hasStatus(400));
  }
  assert.deepEqual(invalid.calls, []);
});

test('concurrent requests for one Focus session create exactly one laptop entry', async () => {
  const rows = [];
  let tail = Promise.resolve();
  let sourceReads = 0;
  const store = createLaptopStore({
    async connect() {
      let unlock;
      return {
        async query(sql, values) {
          if (sql === 'BEGIN') return { rows: [] };
          if (/pg_advisory_xact_lock/.test(sql)) {
            const previous = tail;
            tail = new Promise(resolve => { unlock = resolve; });
            await previous;
            return { rows: [] };
          }
          if (sql === 'COMMIT' || sql === 'ROLLBACK') { unlock(); return { rows: [] }; }
          if (/FROM laptop_entries WHERE source_focus_session_id/.test(sql)) return { rows: rows.filter(row => row.sourceFocusSessionId === values[0]) };
          if (/FROM focus_sessions/.test(sql)) { sourceReads++; return { rows: [finishedFocus()] }; }
          if (/COUNT/.test(sql)) return { rows: [{ count: String(rows.length) }] };
          if (/SUM/.test(sql)) return { rows: [{ total: '0' }] };
          assert.match(sql, /INSERT INTO laptop_entries/);
          const saved = entry({ id: values[0], minutes: values[2], sourceFocusSessionId: values[6] });
          rows.push(saved);
          return { rows: [saved] };
        },
        release() {},
      };
    },
  });
  const [first, second] = await Promise.all([store.importFocusSession(focusImport()), store.importFocusSession(focusImport())]);
  assert.equal(first.id, second.id);
  assert.equal(rows.length, 1);
  assert.equal(sourceReads, 1);
});
