const test = require('node:test');
const assert = require('node:assert/strict');
const Logic = require('./daily-growth-logic');
const { createDailyGrowthStore, initDailyGrowthSchema, DailyGrowthError } = require('./daily-growth-store');

const DATE = '2020-01-03';
const STAMP = new Date('2020-01-03T10:00:00.000Z');
const input = overrides => ({ improved: 'Understood recursion.', nextStep: 'Try one question.', timeZone: 'Asia/Kolkata', revision: null, ...overrides });
const entry = overrides => ({ date: DATE, ...input(), revision: '0', createdAt: STAMP, updatedAt: STAMP, ...overrides });
function mockStore(implementation) {
  const calls = [];
  let releases = 0;
  const query = async (sql, values) => {
    calls.push({ sql, values });
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || /pg_advisory_xact_lock/.test(sql)) return { rows: [] };
    return implementation(sql, values);
  };
  const pool = { query, connect: async () => ({ query, release() { releases++; } }) };
  return { store: createDailyGrowthStore(pool), calls, releases: () => releases };
}
const hasStatus = status => error => error instanceof DailyGrowthError && error.status === status;

test('daily growth schema is additive with one entry per date and bounded fields', async () => {
  const queries = [];
  await initDailyGrowthSchema({ query: async sql => queries.push(sql) });
  const sql = queries.join('\n');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS daily_growth_entries/);
  assert.match(sql, /logged_on DATE PRIMARY KEY/);
  assert.match(sql, /logged_on >= DATE '2000-01-01'/);
  assert.match(sql, /char_length\(improved\) BETWEEN 1 AND 140/);
  assert.match(sql, /char_length\(next_step\) <= 140/);
  assert.match(sql, /revision BIGINT/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE|UPDATE|BEGIN|COMMIT)\b/);
});

test('listing is date-descending bounded and exposes only public typed fields', async () => {
  const { store } = mockStore(async (sql, values) => {
    assert.match(sql, /ORDER BY logged_on DESC LIMIT \$1/);
    assert.deepEqual(values, [Logic.MAX_ENTRIES]);
    return { rows: [entry({ privateField: 'secret' })] };
  });
  const [saved] = await store.listEntries();
  assert.equal(saved.revision, 0);
  assert.equal(saved.createdAt, STAMP.toISOString());
  assert.equal(saved.privateField, undefined);
});

test('creating a day locks writes before checking existence and cap, then uses parameters', async () => {
  const { store, calls, releases } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) { assert.deepEqual(values, [DATE]); return { rows: [] }; }
    if (/COUNT/.test(sql)) return { rows: [{ count: '3' }] };
    assert.match(sql, /INSERT INTO daily_growth_entries/);
    assert.deepEqual(values, [DATE, 'Understood recursion.', 'Try one question.', 'Asia/Kolkata']);
    return { rows: [entry()] };
  });
  assert.equal((await store.saveEntry(DATE, input())).revision, 0);
  assert.equal(calls[0].sql, 'BEGIN');
  assert.match(calls[1].sql, /pg_advisory_xact_lock/);
  assert.equal(calls.at(-1).sql, 'COMMIT');
  assert.equal(releases(), 1);
});

test('identical create and edit retries return current entry without writing or incrementing', async () => {
  for (const revision of [null, 0, 2]) {
    const { store, calls } = mockStore(async sql => {
      assert.match(sql, /FOR UPDATE/);
      return { rows: [entry({ revision: '3' })] };
    });
    const saved = await store.saveEntry(DATE, input({ revision }));
    assert.equal(saved.revision, 3);
    assert.equal(calls.some(call => /^\s*(INSERT|UPDATE|DELETE)\b/.test(call.sql)), false);
    assert.equal(calls.at(-1).sql, 'COMMIT');
  }
});

test('editing a matching revision updates fields atomically and increments once', async () => {
  const { store, calls } = mockStore(async (sql, values) => {
    if (/FOR UPDATE/.test(sql)) return { rows: [entry()] };
    assert.match(sql, /revision = revision \+ 1/);
    assert.match(sql, /WHERE logged_on = \$1 AND revision = \$5/);
    assert.deepEqual(values, [DATE, 'Solved it unaided.', '', 'UTC', 0]);
    return { rows: [entry({ improved: 'Solved it unaided.', nextStep: '', timeZone: 'UTC', revision: '1' })] };
  });
  const saved = await store.saveEntry(DATE, input({ improved: 'Solved it unaided.', nextStep: '', timeZone: 'UTC', revision: 0 }));
  assert.equal(saved.revision, 1);
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('stale or conflicting creates return authoritative entry and never overwrite it', async () => {
  for (const revision of [null, 0, 4]) {
    const { store, calls, releases } = mockStore(async () => ({ rows: [entry({ revision: '2' })] }));
    await assert.rejects(store.saveEntry(DATE, input({ improved: 'Changed.', revision })), error => hasStatus(409)(error) && error.details.entry.revision === 2);
    assert.equal(calls.some(call => /^\s*(INSERT|UPDATE|DELETE)\b/.test(call.sql)), false);
    assert.equal(calls.at(-1).sql, 'ROLLBACK');
    assert.equal(releases(), 1);
  }
});

test('an edit of a nonexistent date conflicts without accidentally creating it', async () => {
  const { store, calls } = mockStore(async () => ({ rows: [] }));
  await assert.rejects(store.saveEntry(DATE, input({ revision: 0 })), error => hasStatus(409)(error) && error.details.entry === null);
  assert.equal(calls.some(call => /INSERT/.test(call.sql)), false);
});

test('entry cap prevents new dates but not edits', async () => {
  const { store, calls } = mockStore(async sql => ({ rows: /COUNT/.test(sql) ? [{ count: String(Logic.MAX_ENTRIES) }] : [] }));
  await assert.rejects(store.saveEntry(DATE, input()), error => hasStatus(409)(error) && error.code === 'daily_growth_limit');
  assert.equal(calls.some(call => /INSERT/.test(call.sql)), false);
});

test('invalid input never acquires a connection or touches SQL', async () => {
  const { store, calls, releases } = mockStore(async () => { throw new Error('Should not query'); });
  for (const bad of [input({ improved: '' }), input({ extra: true }), input({ nextStep: 'a\nb' }), input({ revision: -1 })]) {
    await assert.rejects(store.saveEntry(DATE, bad), hasStatus(400));
  }
  assert.equal(calls.length, 0);
  assert.equal(releases(), 0);
});

test('SQL errors rollback and release even if rollback itself fails', async () => {
  let released = false;
  const failure = new Error('database unavailable');
  const calls = [];
  const store = createDailyGrowthStore({ connect: async () => ({
    query: async sql => { calls.push(sql); if (/FOR UPDATE|ROLLBACK/.test(sql)) throw failure; return { rows: [] }; },
    release() { released = true; },
  }) });
  await assert.rejects(store.saveEntry(DATE, input()), error => error === failure);
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert.equal(released, true);
});

test('competing date creations cannot create duplicates or overwrite the winner', async () => {
  let stored = null;
  let lockTail = Promise.resolve();
  const pool = { connect: async () => {
    let unlock;
    return {
      async query(sql, values) {
        if (/pg_advisory_xact_lock/.test(sql)) {
          const previous = lockTail;
          lockTail = new Promise(resolve => { unlock = resolve; });
          await previous;
        } else if (/FOR UPDATE/.test(sql)) return { rows: stored ? [stored] : [] };
        else if (/COUNT/.test(sql)) return { rows: [{ count: stored ? '1' : '0' }] };
        else if (/INSERT/.test(sql)) { stored = entry({ improved: values[1] }); return { rows: [stored] }; }
        else if (sql === 'COMMIT' || sql === 'ROLLBACK') unlock();
        return { rows: [] };
      }, release() {},
    };
  } };
  const store = createDailyGrowthStore(pool);
  const results = await Promise.allSettled([store.saveEntry(DATE, input({ improved: 'First.' })), store.saveEntry(DATE, input({ improved: 'Second.' }))]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal(stored.improved, 'First.');
});
