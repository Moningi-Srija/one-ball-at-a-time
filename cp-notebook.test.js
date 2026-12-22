const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { topicLabel, filterNotes, chooseNext, chooseDiscovery, parsePreferences, safeSource, validatePayload } = require('./cp-notebook');

const note = (id = 'idea-1', changes = {}) => ({ id, title: 'A pattern worth keeping', takeaway: 'Check what the state means.', details: 'Define the boundary first.', tags: ['dynamic-programming', 'cpp'], code: null, language: null, sourceUrl: null, ...changes });
const payload = notes => ({ schemaVersion: 1, generatedAt: '2026-11-02T12:00:00.000Z', notes });

test('CP search combines topic and case-insensitive words across visible content', () => {
  const notes = [note(), note('graph', { title: 'Graph invariant', tags: ['graphs'], code: 'while (queue.size()) {}', language: 'cpp' })];
  assert.equal(topicLabel('cpp'), 'C++');
  assert.deepEqual(filterNotes(notes, 'STATE c++', 'dynamic-programming').map(n => n.id), ['idea-1']);
  assert.deepEqual(filterNotes(notes, 'queue', 'graphs').map(n => n.id), ['graph']);
  assert.deepEqual(filterNotes(notes, 'queue', 'trees'), []);
  assert.equal(filterNotes(notes, '   ').length, 2);
  assert.equal(filterNotes(notes, 'idea-1').length, 1);
});

test('featured rotation handles empty/single lists and avoids immediately repeating an ID', () => {
  assert.equal(chooseNext([], null), null);
  assert.equal(chooseNext([note()], 'idea-1').id, 'idea-1');
  assert.equal(chooseNext([note(), note('two')], 'idea-1', () => 0).id, 'two');
  const updated = note('idea-1', { takeaway: 'Changed wording' });
  assert.equal(chooseNext([updated, note('two')], 'idea-1', () => 0).id, 'two');
});

test('discovery visits every ID before recycling a mix and avoids a repeat at the cycle boundary', () => {
  const notes = [note('one'), note('two'), note('three')];
  const seen = new Set();
  const picks = [];
  for (let i = 0; i < 6; i++) picks.push(chooseDiscovery(notes, picks.at(-1), seen, () => 0).id);
  assert.equal(new Set(picks.slice(0, 3)).size, 3);
  assert.equal(new Set(picks.slice(3)).size, 3);
  assert.notEqual(picks[2], picks[3]);
  assert.equal(chooseDiscovery([], 'one', seen), null);
  assert.equal(chooseDiscovery([note('one')], 'one', seen).id, 'one');
});

test('preferences accept only valid unique IDs and tolerate corrupt or old storage', () => {
  for (const raw of [null, '', 'no json', '{}', '{"version":2,"saved":["one"]}']) {
    assert.deepEqual(parsePreferences(raw), { saved: [], motion: true });
  }
  assert.deepEqual(parsePreferences(JSON.stringify({ version: 1, saved: ['one', 'one', 'bad id', null, {}, '<img>'], motion: false, ignored: 'text' })), { saved: ['one'], motion: false });
});

test('browser accepts only the derived public schema, with stable unique IDs', () => {
  assert.equal(validatePayload(payload([note()])).notes[0].id, 'idea-1');
  for (const invalid of [
    payload([note(), note()]), payload([note('bad id')]),
    payload([note('one', { original: 'Private original' })]),
    payload([note('one', { tags: ['needs_review'] })]),
    payload([note('one', { archived: true })]),
    payload([note('one', { code: 'x', language: null })]),
    payload([note('one', { sourceUrl: 'javascript:alert(1)' })]),
    { ...payload([]), generatedAt: 'bad date' },
    { ...payload([]), provenance: 'internal' },
  ]) assert.throws(() => validatePayload(invalid));
});

test('review-tagged ideas remain visible and searchable with their caveats', () => {
  const review = note('review-idea', {
    tags: ['greedy', 'needs-review'],
    details: 'REVIEW NEEDED: This guarantee applies only to the even-pile variant.',
  });
  const notes = validatePayload(payload([note(), review])).notes;
  assert.equal(notes.length, 2);
  assert.deepEqual(filterNotes(notes, '', 'needs-review'), [review]);
  assert.deepEqual(filterNotes(notes, 'needs review'), [review]);
  assert.deepEqual(filterNotes(notes, 'even-pile'), [review]);
  assert.equal(topicLabel('needs-review'), 'Needs review');
  assert.throws(() => validatePayload(payload([note('unexplained-review', { tags: ['needs-review'] })])));
});

test('source links reject private hosts, URL credentials, non-HTTPS and lookalike domains', () => {
  for (const url of ['https://app.notion.com/p/private', 'https://leetcode.com.evil.test/', 'https://user:pass@leetcode.com/problems/test/', 'http://leetcode.com/', 'javascript:alert(1)', '//leetcode.com', 'https://localhost/', 'https://leetcode.com:8443/']) assert.equal(safeSource(url), null);
  assert.equal(safeSource('https://leetcode.com/problems/test/'), 'https://leetcode.com/problems/test/');
});

test('rendering uses text nodes, not executable HTML or markdown', () => {
  const source = fs.readFileSync(path.join(__dirname, 'cp-notebook.js'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  assert.match(source, /el\.textContent = text/);
  assert.match(source, /element\('code', '', note\.code\)/);
  const code = '<script>alert(1)</script>\n\tif (a < b) {\n  return 1;\n}\n';
  assert.equal(validatePayload(payload([note('code', { code, language: 'cpp' })])).notes[0].code, code);
});

test('discovery CSS is explicitly served, previewed, and cached with motion safeguards', () => {
  const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
  assert.match(read('index.html'), /href="\/cp-discovery\.css"/);
  assert.match(read('server.js'), /app\.get\('\/cp-discovery\.css'/);
  assert.match(read('scripts/preview-cp-notebook.js'), /\['\/cp-discovery\.css', 'cp-discovery\.css'\]/);
  assert.match(read('sw.js'), /'\/cp-discovery\.css'/);
  const css = read('cp-discovery.css');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /data-motion="off"/);
  assert.doesNotMatch(css, /\binfinite\b/, 'No continuous attention-grabbing animations');
});

test('CP tab stays deep-linkable while Home adds a separate rotating preview using the uncached feed', () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  assert.match(html, /data-tab="cp-notebook"/);
  assert.match(html, /id="tab-cp-notebook"/);
  assert.match(app, /btn\.dataset\.tab === 'cp-notebook'/);
  assert.match(sw, /url\.pathname === '\/cp-notes\.json'/);
  const board = html.split('id="tab-board"')[1].split('<!-- NOTES TO SELF -->')[0];
  assert.match(board, /id="boardCpNote"/);
  assert.match(board, /CP Notebook/);
  assert.match(board, /id="boardCpNext"/);
  assert.match(board, /id="boardCpRead"/);
  assert.doesNotMatch(board, /id="cpFeatured"|id="cpGrid"/, 'the full notebook remains in its own tab');
  assert.match(app, /CPNotebook\??\.showBoard\(refreshReminder\)/);
  assert.match(app, /CPNotebook\??\.readIdea\(/);
});
