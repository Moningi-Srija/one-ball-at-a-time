const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { mount } = require('./cp-notebook');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const notebookMarkup = html.slice(html.indexOf('<section id="tab-cp-notebook"'), html.indexOf('<!-- GOAL CALENDAR -->'));
const boardMarkup = html.slice(html.indexOf('<section id="tab-board"'), html.indexOf('<!-- NOTES TO SELF -->'));
const note = (id = 'idea-1', changes = {}) => ({
  id, title: `Pattern ${id}`, takeaway: 'Check what the state means.',
  details: `The complete explanation for ${id}.`, tags: ['dynamic-programming', 'cpp'],
  code: null, language: null, sourceUrl: null, ...changes,
});
const payload = notes => ({ schemaVersion: 1, generatedAt: '2026-11-02T12:00:00.000Z', notes });

// Only the DOM operations used by mount are modeled; no browser dependency is needed.
class Element {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.id = '';
    this.className = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this._text = '';
  }

  get childElementCount() { return this.children.length; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) {
    this.replaceChildren();
    this._text = String(value);
  }

  append(...children) {
    for (const child of children) {
      if (child.tagName === '#FRAGMENT') {
        this.append(...[...child.children]);
        continue;
      }
      if (child.parentElement) {
        child.parentElement.children = child.parentElement.children.filter(item => item !== child);
      }
      child.parentElement = this;
      this.children.push(child);
    }
  }

  replaceChildren(...children) {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this._text = '';
    this.append(...children);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'id') this.id = String(value);
    if (name === 'class') this.className = String(value);
    if (name === 'hidden') this.hidden = true;
    if (name === 'open') this.open = true;
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }

  querySelectorAll(selector) {
    const matches = el => {
      if (selector === '*') return true;
      if (selector.startsWith('.')) return el.className.split(/\s+/).includes(selector.slice(1));
      if (selector.startsWith('#')) return el.id === selector.slice(1);
      if (selector === 'details[open]') return el.tagName === 'DETAILS' && el.open;
      return el.tagName === selector.toUpperCase();
    };
    return this.children.flatMap(child => [
      ...(matches(child) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }
  async fire(type) {
    for (const handler of this.listeners.get(type) || []) await handler({ target: this });
  }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() { this.ownerDocument.scrolls.push(this.id); }
  animate(frames, options) {
    const animation = { element: this, frames, options, cancelled: false, cancel() { this.cancelled = true; } };
    this.ownerDocument.animations.push(animation);
    return animation;
  }
  getAnimations(options = {}) {
    return this.ownerDocument.animations.filter(animation => !animation.cancelled && (options.subtree || animation.element === this));
  }
}

function documentFixture() {
  const doc = {
    listeners: new Map(),
    addEventListener: Element.prototype.addEventListener,
    fire: Element.prototype.fire,
    activeElement: null,
    scrolls: [],
    animations: [],
    createElement(tag) { return new Element(tag, doc); },
    createDocumentFragment() { return new Element('#fragment', doc); },
    getElementById(id) { return doc.root.querySelector(`#${id}`); },
  };
  doc.root = doc.createElement('main');
  // Obtain the real IDs and initial accessibility/visibility attributes from the page.
  for (const [, tag, attributes] of `${notebookMarkup}${boardMarkup}`.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="[^"]+"[^>]*)>/g)) {
    const el = doc.createElement(tag);
    for (const [, key, value] of attributes.matchAll(/([\w-]+)="([^"]*)"/g)) el.setAttribute(key, value);
    if (/\bhidden(?:\s|$)/.test(attributes)) el.hidden = true;
    doc.root.append(el);
  }
  const featured = doc.getElementById('cpFeatured');
  const panel = doc.getElementById('tab-cp-notebook');
  for (const child of [...doc.root.children]) if (child.id.startsWith('cp')) panel.append(child);
  for (const id of ['cpFeaturedTitle', 'cpFeaturedMeta', 'cpFeaturedReview', 'cpTurnPage', 'cpReveal', 'cpInsight', 'cpSaveFeatured', 'cpSaveBurst']) {
    const el = doc.getElementById(id);
    if (el) featured.append(el);
  }
  for (const id of ['cpFeaturedText', 'cpReadFeatured', 'cpFeaturedBody', 'cpFeaturedLearning']) {
    doc.getElementById('cpInsight').append(doc.getElementById(id));
  }
  for (const id of ['cpMarkRead', 'cpMarkUnderstood', 'cpUndoRead', 'cpPointPop']) doc.getElementById('cpFeaturedLearning').append(doc.getElementById(id));
  const board = doc.getElementById('boardCpNote');
  if (board) {
    for (const id of ['boardCpTitle', 'boardCpText', 'boardCpMeta', 'boardCpReview', 'boardCpNext', 'boardCpRead']) {
      const el = doc.getElementById(id);
      if (el) board.append(el);
    }
  }
  doc.getElementById('cpTopic').value = 'all';
  return doc;
}

async function setup(notes, { autoOpen = true, beforeResponse, storage = new Map(), storageError = false, pathname = '/demo', reducedMotion = false, now = () => new Date('2026-12-22T12:00:00Z'), timeZone = 'UTC' } = {}) {
  const doc = documentFixture();
  const media = { matches: reducedMotion, listeners: [], addEventListener(type, handler) { this.listeners.push(handler); } };
  doc.defaultView = {
    crypto: require('node:crypto'),
    listeners: new Map(),
    addEventListener: Element.prototype.addEventListener,
    fire: Element.prototype.fire,
    location: { pathname },
    matchMedia: () => media,
    localStorage: {
      get length() { if (storageError) throw new Error('Storage denied'); return storage.size; },
      key(index) { return [...storage.keys()][index] ?? null; },
      getItem(key) { if (storageError) throw new Error('Storage denied'); return storage.get(key) || null; },
      setItem(key, value) { if (storageError) throw new Error('Storage denied'); storage.set(key, value); },
      removeItem(key) { if (storageError) throw new Error('Storage denied'); storage.delete(key); },
    },
  };
  let nextPayload = payload(notes);
  let nextError = null;
  const requests = [];
  const api = mount(doc, async (url, options) => {
    requests.push({ url, options });
    if (beforeResponse) await beforeResponse();
    if (nextError) throw nextError;
    return { ok: true, json: async () => nextPayload };
  }, { now, timeZone });
  if (autoOpen) await api.open();
  return {
    doc, api, requests, storage, media, get: id => doc.getElementById(id),
    updateNotes(updated) { nextPayload = payload(updated); },
    failRefresh() { nextError = new Error('Offline'); },
    recoverRefresh() { nextError = null; },
  };
}

test('featured disclosure has a stable inline body and accessible button relationship', () => {
  const button = notebookMarkup.match(/<button\b[^>]*id="cpReadFeatured"[^>]*>/)?.[0];
  assert.ok(button);
  assert.match(button, /aria-controls="cpFeaturedBody"/);
  assert.match(button, /aria-expanded="false"/);
  const featuredMarkup = notebookMarkup.slice(notebookMarkup.indexOf('id="cpFeatured"'), notebookMarkup.indexOf('</section>', notebookMarkup.indexOf('id="cpFeatured"')));
  assert.match(featuredMarkup, /id="cpFeaturedBody"[^>]*\bhidden/);
});

test('revealing then reading expands inline without opening or jumping to the library', async () => {
  const { doc, get } = await setup([note()]);
  const body = get('cpFeaturedBody');
  const read = get('cpReadFeatured');
  const libraryCard = get('cp-idea-idea-1');
  const libraryDetails = libraryCard.querySelector('details');
  assert.equal(body.hidden, true);
  assert.equal(read.hidden, false);
  assert.equal(read.getAttribute('aria-expanded'), 'false');
  assert.equal(get('cpInsight').hidden, true);
  await get('cpReveal').fire('click');
  assert.equal(get('cpInsight').hidden, false);
  assert.equal(get('cpReveal').getAttribute('aria-expanded'), 'true');
  assert.equal(get('cpFeaturedText').textContent, note().takeaway);
  assert.equal(read.textContent, 'Go a little deeper ↓');
  read.focus();

  await read.fire('click');
  assert.equal(body.hidden, false);
  assert.equal(read.getAttribute('aria-expanded'), 'true');
  assert.equal(read.textContent, 'Close explanation ↑');
  assert.ok(get('cpFeatured').querySelector('#cpFeaturedBody'));
  assert.ok(body.textContent.includes(note().details));
  assert.equal(get('cp-idea-idea-1'), libraryCard, 'Opening the featured idea must not rebuild the library');
  assert.equal(libraryDetails.open, false);
  assert.equal(doc.activeElement, read);
  assert.deepEqual(doc.scrolls, []);

  await read.fire('click');
  assert.equal(body.hidden, true);
  assert.equal(read.getAttribute('aria-expanded'), 'false');
  assert.equal(read.textContent, 'Go a little deeper ↓');
  assert.equal(doc.activeElement, read);
});

test('another discovery resets the reveal and replaces its complete explanation without leaking the previous answer', async () => {
  const notes = [
    note('alpha', { details: 'Alpha explanation', code: 'return alpha;', language: 'cpp' }),
    note('beta', { details: 'Beta explanation', code: 'return beta;', language: 'cpp' }),
  ];
  const { get } = await setup(notes);
  const previousId = get('cpFeatured').dataset.noteId;
  const previous = notes.find(item => item.id === previousId);
  const next = notes.find(item => item.id !== previousId);
  await get('cpReveal').fire('click');
  await get('cpReadFeatured').fire('click');
  await get('cpTurnPage').fire('click');

  assert.equal(get('cpFeatured').dataset.noteId, next.id);
  assert.equal(get('cpFeaturedTitle').textContent, next.title);
  assert.equal(get('cpInsight').hidden, true);
  assert.equal(get('cpReveal').getAttribute('aria-expanded'), 'false');
  assert.equal(get('cpFeaturedBody').hidden, true);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'false');
  await get('cpReveal').fire('click');
  await get('cpReadFeatured').fire('click');
  assert.ok(get('cpFeaturedBody').textContent.includes(next.details));
  assert.ok(!get('cpFeaturedBody').textContent.includes(previous.details));
  assert.equal(get('cpFeaturedBody').querySelector('code').textContent, next.code);
});

test('search, topic changes, and refresh preserve a matching featured idea and its open disclosure', async () => {
  const notes = [note('alpha'), note('beta')];
  const { get, updateNotes, requests } = await setup(notes);
  const id = get('cpFeatured').dataset.noteId;
  await get('cpReadFeatured').fire('click');
  get('cpSearch').value = id;
  await get('cpSearch').fire('input');
  get('cpTopic').value = 'cpp';
  await get('cpTopic').fire('change');
  assert.equal(get('cpFeatured').dataset.noteId, id);
  assert.equal(get('cpFeaturedBody').hidden, false);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'true');

  const details = get(`cp-idea-${id}`).querySelector('details');
  details.open = true;
  updateNotes(notes.map(item => item.id === id ? { ...item, details: 'Updated explanation from a refreshed collection.' } : item));
  await get('cpRefresh').fire('click');
  assert.equal(get('cpFeatured').dataset.noteId, id);
  assert.equal(get('cpFeaturedBody').hidden, false);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'true');
  assert.ok(get('cpFeaturedBody').textContent.includes('Updated explanation from a refreshed collection.'));
  assert.equal(get(`cp-idea-${id}`).querySelector('details').open, true);
  assert.equal(get('cpTopic').value, 'cpp');
  assert.equal(requests.length, 2);
  assert.ok(requests.every(request => request.url === '/cp-notes.json' && request.options.cache === 'no-store'));
});

test('no search results clear the featured explanation, and clearing filters restores a collapsed idea', async () => {
  const { get } = await setup([note()]);
  await get('cpReadFeatured').fire('click');
  get('cpSearch').value = 'a phrase with no notebook match';
  await get('cpSearch').fire('input');
  assert.equal(get('cpEmpty').hidden, false);
  assert.equal(get('cpFeatured').hidden, true);
  assert.equal(get('cpFeaturedBody').hidden, true);
  assert.equal(get('cpFeaturedBody').textContent, '');
  assert.equal(get('cpFeaturedTitle').textContent, '');
  assert.equal(get('cpFeaturedText').textContent, '');
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'false');

  await get('cpClear').fire('click');
  assert.equal(get('cpEmpty').hidden, true);
  assert.equal(get('cpFeatured').hidden, false);
  assert.equal(get('cpFeatured').dataset.noteId, 'idea-1');
  assert.equal(get('cpFeaturedBody').hidden, true);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'false');
});

test('summary-only ideas expose no empty disclosure and reset a previously open explanation on refresh', async () => {
  const { get, updateNotes } = await setup([note()]);
  await get('cpReadFeatured').fire('click');
  updateNotes([note('idea-1', { details: '' })]);
  await get('cpRefresh').fire('click');
  assert.equal(get('cpFeatured').hidden, false);
  assert.equal(get('cpReadFeatured').hidden, true);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'false');
  assert.equal(get('cpFeaturedBody').hidden, true);
  assert.equal(get('cpFeaturedBody').textContent, '');
  assert.equal(get('cp-idea-idea-1').querySelector('details'), null);
});

test('featured and library render full details, literal code whitespace, and safe external source attributes', async () => {
  const code = '<script>alert("not HTML")</script>\n\tif (a < b && c > d) {\n  return 1;\n}\n';
  const details = 'A complete explanation.\n\nKeep <b>this</b> literal, including the second paragraph.';
  const sourceUrl = 'https://leetcode.com/problems/two-sum/';
  const { get } = await setup([note('literal', { code, details, language: 'cpp', sourceUrl })]);
  await get('cpReadFeatured').fire('click');

  for (const container of [get('cpFeaturedBody'), get('cp-idea-literal').querySelector('details')]) {
    assert.equal(container.querySelector('.cp-detail-text').textContent, details);
    assert.equal(container.querySelector('code').textContent, code);
    assert.equal(container.querySelector('code').children.length, 0);
    assert.equal(container.querySelector('script'), null);
    assert.equal(container.querySelector('b'), null);
    assert.equal(container.querySelector('pre').tabIndex, 0);
    assert.equal(container.querySelector('pre').getAttribute('aria-label'), 'Code example for Pattern literal');
    const source = container.querySelector('a');
    assert.equal(source.href, sourceUrl);
    assert.equal(source.target, '_blank');
    assert.equal(source.rel, 'noopener noreferrer');
    assert.equal(source.referrerPolicy, 'no-referrer');
  }
});

test('library IDs, title relationships, and open details survive pagination and filter rerenders', async () => {
  const notes = Array.from({ length: 20 }, (_, index) => note(`idea-${index + 1}`));
  const { get, doc } = await setup(notes);
  assert.equal(get('cpGrid').children.length, 18);
  const original = get('cp-idea-idea-1');
  const paper = original.dataset.paper;
  original.querySelector('details').open = true;
  await get('cpLoadMore').fire('click');
  assert.equal(get('cpGrid').children.length, 20);
  assert.equal(get('cp-idea-idea-1').querySelector('details').open, true);
  assert.equal(doc.activeElement.id, 'cp-title-idea-19');

  get('cpSearch').value = 'Pattern';
  await get('cpSearch').fire('input');
  const updated = get('cp-idea-idea-1');
  assert.notEqual(updated, original);
  assert.equal(updated.id, original.id);
  assert.equal(updated.dataset.paper, paper);
  assert.equal(updated.querySelector('details').open, true);
  assert.equal(updated.getAttribute('aria-labelledby'), 'cp-title-idea-1');
  assert.equal(updated.querySelector('h4').id, 'cp-title-idea-1');
  const ids = doc.root.querySelectorAll('*').map(el => el.id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
});

test('a failed refresh retains the currently open featured explanation', async () => {
  const { get, failRefresh } = await setup([note()]);
  await get('cpReadFeatured').fire('click');
  const before = get('cpFeaturedBody').textContent;
  failRefresh();
  await get('cpRefresh').fire('click');
  assert.equal(get('cpError').hidden, false);
  assert.equal(get('cpFeaturedBody').hidden, false);
  assert.equal(get('cpFeaturedBody').textContent, before);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'true');
});

test('Home rotation keeps its idea during routine renders and ignores notebook filters', async () => {
  const { api, get, requests } = await setup([note('alpha'), note('beta')]);
  await api.showBoard();
  const first = get('boardCpNote').dataset.noteId;
  assert.equal(get('boardCpNote').hidden, false);
  assert.equal(get('boardCpNext').disabled, false);
  get('cpSearch').value = 'no matching ideas';
  await get('cpSearch').fire('input');
  get('cpTopic').value = 'graphs';
  await get('cpTopic').fire('change');
  assert.equal(get('cpFeatured').hidden, true);
  for (let i = 0; i < 5; i++) await api.showBoard();
  assert.equal(get('boardCpNote').dataset.noteId, first);
  assert.equal(requests.length, 1, 'routine Board timer renders must not refetch the collection');

  await api.showBoard(true);
  const second = get('boardCpNote').dataset.noteId;
  assert.notEqual(second, first, 'a new Home visit avoids the immediately previous idea');
  await get('boardCpNext').fire('click');
  assert.equal(get('boardCpNote').dataset.noteId, first, 'Next idea rotates through the full collection');
  assert.equal(get('cpSearch').value, 'no matching ideas', 'rotation must not change notebook filters');
  assert.equal(get('cpTopic').value, 'graphs');
});

test('Home hides an empty collection and disables rotation for a single idea', async () => {
  const empty = await setup([]);
  await empty.api.showBoard();
  assert.equal(empty.get('boardCpNote').hidden, true);
  const single = await setup([note()]);
  await single.api.showBoard();
  assert.equal(single.get('boardCpNote').hidden, false);
  assert.equal(single.get('boardCpNext').disabled, true);
  await single.api.showBoard(true);
  assert.equal(single.get('boardCpNote').dataset.noteId, 'idea-1');
});

test('Home displays literal imported text and retains the technical-review warning', async () => {
  const review = note('review', {
    title: '<img src=x onerror=alert(1)>',
    takeaway: 'Keep a < b literal.\nDo not turn this into <script>code</script>.',
    tags: ['cpp', 'needs-review'],
    details: 'REVIEW NEEDED: Verify the boundary before relying on this idea.',
  });
  const { api, get, updateNotes } = await setup([review]);
  await api.showBoard();
  assert.equal(get('boardCpTitle').textContent, review.title);
  assert.equal(get('boardCpText').textContent, review.takeaway);
  assert.equal(get('boardCpTitle').children.length, 0);
  assert.equal(get('boardCpText').children.length, 0);
  assert.equal(get('boardCpNote').querySelector('script'), null);
  assert.equal(get('boardCpReview').hidden, false);
  assert.match(get('boardCpMeta').textContent, /C\+\+/);
  updateNotes([note('review')]);
  await get('cpRefresh').fire('click');
  assert.equal(get('boardCpReview').hidden, true);
});

test('refresh updates the same Home idea by ID and replaces removed ideas without stale text', async () => {
  const { api, get, updateNotes } = await setup([note('alpha'), note('beta')]);
  await api.showBoard();
  const id = get('boardCpNote').dataset.noteId;
  const otherId = id === 'alpha' ? 'beta' : 'alpha';
  updateNotes([note(id, { title: 'New wording, same idea', takeaway: 'An updated reminder.' }), note(otherId)]);
  await get('cpRefresh').fire('click');
  assert.equal(get('boardCpNote').dataset.noteId, id);
  assert.equal(get('boardCpTitle').textContent, 'New wording, same idea');
  assert.equal(get('boardCpText').textContent, 'An updated reminder.');
  updateNotes([note(otherId)]);
  await get('cpRefresh').fire('click');
  assert.equal(get('boardCpNote').dataset.noteId, otherId);
  assert.equal(get('boardCpText').textContent, note(otherId).takeaway);
  assert.equal(get('boardCpNext').disabled, true);
  updateNotes([]);
  await get('cpRefresh').fire('click');
  assert.equal(get('boardCpNote').hidden, true);
  assert.equal(get('boardCpText').textContent, '');
});

test('Home and notebook opening share one in-flight collection request', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { api, requests, get } = await setup([note('alpha'), note('beta')], { autoOpen: false, beforeResponse: () => gate });
  const home = api.showBoard(true);
  const notebook = api.open();
  const rerender = api.showBoard();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  release();
  await Promise.all([home, notebook, rerender]);
  assert.equal(get('boardCpNote').hidden, false);
  assert.equal(get('cpFeatured').hidden, false);
  assert.equal(requests.length, 1);
});

test('failed Home loads do not retry on routine renders but an explicit visit can retry', async () => {
  const { api, get, requests, failRefresh, recoverRefresh } = await setup([note()], { autoOpen: false });
  failRefresh();
  await api.showBoard();
  assert.equal(get('boardCpNote').hidden, true);
  for (let i = 0; i < 5; i++) await api.showBoard();
  assert.equal(requests.length, 1);
  await api.showBoard(true);
  assert.equal(requests.length, 2);
  recoverRefresh();
  await api.showBoard(true);
  assert.equal(requests.length, 3);
  assert.equal(get('boardCpNote').hidden, false);
});

test('Read this idea selects its exact stable ID beyond the first page and clears conflicting filters', async () => {
  const notes = Array.from({ length: 20 }, (_, index) => note(`idea-${index + 1}`));
  const wanted = note('idea-20', { details: 'The full twentieth explanation.', code: 'if (a < b) {\n  return a;\n}', language: 'cpp' });
  notes[19] = wanted;
  const { api, get, doc } = await setup(notes);
  get('cpSearch').value = 'idea-1';
  await get('cpSearch').fire('input');
  get('cpTopic').value = 'graphs';
  await get('cpTopic').fire('change');
  assert.equal(await api.readIdea(wanted.id), true);
  assert.equal(get('cpSearch').value, '');
  assert.equal(get('cpTopic').value, 'all');
  assert.equal(get('cpFeatured').dataset.noteId, wanted.id);
  assert.equal(get('cpInsight').hidden, false);
  assert.equal(get('cpFeaturedBody').hidden, false);
  assert.equal(get('cpReadFeatured').getAttribute('aria-expanded'), 'true');
  assert.ok(get('cpFeaturedBody').textContent.includes(wanted.details));
  assert.equal(get('cpFeaturedBody').querySelector('code').textContent, wanted.code);
  assert.equal(doc.activeElement.id, 'cpFeaturedTitle');
  assert.ok(doc.scrolls.includes('cpFeatured'));
  const before = get('cpFeatured').dataset.noteId;
  assert.equal(await api.readIdea('removed-idea'), false);
  assert.equal(get('cpFeatured').dataset.noteId, before, 'a missing ID must not open an unrelated replacement');
});

test('saved cards persist by stable ID, reflect new wording, and never copy content into storage', async () => {
  const { get, storage } = await setup([note('alpha')]);
  await get('cpSaveFeatured').fire('click');
  assert.equal(get('cpSaveFeatured').getAttribute('aria-pressed'), 'true');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 1');
  assert.equal(get('cp-idea-alpha').querySelector('.cp-card-save').getAttribute('aria-pressed'), 'true');
  const raw = storage.get('one-ball-cp-discovery-v1:demo');
  assert.deepEqual(JSON.parse(raw), { version: 1, saved: ['alpha'], motion: true });
  const fresh = await setup([note('alpha', { title: 'New wording for the same idea' }), note('beta')], { storage });
  await fresh.get('cpDiscoverSaved').fire('click');
  assert.equal(fresh.get('cpFeatured').dataset.noteId, 'alpha');
  assert.equal(fresh.get('cpFeaturedTitle').textContent, 'New wording for the same idea');
  assert.equal(fresh.get('cpGrid').children.length, 1);
  assert.equal(fresh.get('cpSaveStatus').textContent, 'Saves stay in this browser · not synced.');
});

test('removing the last saved card shows a recoverable empty state and leaves focus on an available action', async () => {
  const { get, doc } = await setup([note('alpha')]);
  await get('cpSaveFeatured').fire('click');
  await get('cpDiscoverSaved').fire('click');
  await get('cpSaveFeatured').fire('click');
  assert.equal(get('cpFeatured').hidden, true);
  assert.equal(get('cpDeckEmpty').hidden, false);
  assert.equal(get('cpGrid').children.length, 0);
  assert.equal(doc.activeElement.id, 'cpBackDiscover');
  await get('cpBackDiscover').fire('click');
  assert.equal(get('cpFeatured').hidden, false);
  assert.equal(get('cpDeckEmpty').hidden, true);
  assert.equal(get('cpDiscoverAll').getAttribute('aria-pressed'), 'true');
});

test('library saves update the featured button without rebuilding open reading content', async () => {
  const { get } = await setup([note('alpha')]);
  const card = get('cp-idea-alpha');
  card.querySelector('details').open = true;
  await card.querySelector('.cp-card-save').fire('click');
  assert.equal(get('cpSaveFeatured').getAttribute('aria-pressed'), 'true');
  assert.equal(get('cp-idea-alpha'), card);
  assert.equal(card.querySelector('details').open, true);
  await card.querySelector('.cp-card-save').fire('click');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 0');
});

test('saved filters combine with query and topic, while removed IDs expose no stale text', async () => {
  const storage = new Map([['one-ball-cp-discovery-v1:demo', JSON.stringify({ version: 1, saved: ['alpha', 'beta', 'old'] })]]);
  const { get, updateNotes } = await setup([note('alpha'), note('beta', { tags: ['graphs'] })], { storage });
  await get('cpDiscoverSaved').fire('click');
  get('cpTopic').value = 'graphs';
  await get('cpTopic').fire('change');
  assert.equal(get('cpFeatured').dataset.noteId, 'beta');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 2');
  get('cpSearch').value = 'alpha';
  await get('cpSearch').fire('input');
  assert.equal(get('cpFeatured').hidden, true);
  await get('cpClear').fire('click');
  assert.equal(get('cpGrid').children.length, 2);
  updateNotes([note('beta', { tags: ['graphs'] })]);
  await get('cpRefresh').fire('click');
  assert.equal(get('cpFeatured').dataset.noteId, 'beta');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 1');
  assert.equal(get('cpGrid').children.length, 1);
  assert.equal(get('cp-idea-alpha'), null);
});

test('quick-topic chips reuse the existing filter and keep keyboard focus on the selected chip', async () => {
  const { get, doc } = await setup([note('alpha'), note('beta', { tags: ['graphs'] })]);
  const chip = get('cpQuickTopics').querySelectorAll('button').find(button => button.dataset.topic === 'graphs');
  await chip.fire('click');
  assert.equal(get('cpTopic').value, 'graphs');
  assert.equal(get('cpFeatured').dataset.noteId, 'beta');
  assert.equal(get('cpGrid').children.length, 1);
  assert.equal(doc.activeElement.dataset.topic, 'graphs');
  assert.equal(doc.activeElement.getAttribute('aria-pressed'), 'true');
});

test('blocked storage is nonfatal and does not claim that saves will persist', async () => {
  const { get } = await setup([note('alpha')], { storageError: true });
  await get('cpSaveFeatured').fire('click');
  await get('cpDiscoverSaved').fire('click');
  assert.equal(get('cpFeatured').dataset.noteId, 'alpha');
  assert.match(get('cpSaveStatus').textContent, /this visit only/);
});

test('demo preferences are isolated from private-app preferences', async () => {
  const { get, storage } = await setup([note('alpha')]);
  await get('cpSaveFeatured').fire('click');
  const privateApp = await setup([note('alpha')], { storage, pathname: '/' });
  assert.equal(privateApp.get('cpDiscoverSaved').textContent, 'Saved · 0');
  const demoAgain = await setup([note('alpha')], { storage, pathname: '/demo/' });
  assert.equal(demoAgain.get('cpDiscoverSaved').textContent, 'Saved · 1');
});

test('motion toggle persists, cancels current animations and prevents new ones', async () => {
  const { get, doc, storage } = await setup([note('alpha'), note('beta')]);
  assert.ok(doc.animations.length);
  await get('cpMotion').fire('click');
  assert.equal(get('tab-cp-notebook').dataset.motion, 'off');
  assert.equal(get('cpMotion').getAttribute('aria-pressed'), 'false');
  assert.ok(doc.animations.every(animation => animation.cancelled));
  const count = doc.animations.length;
  await get('cpReveal').fire('click');
  await get('cpTurnPage').fire('click');
  await get('cpSaveFeatured').fire('click');
  assert.equal(doc.animations.length, count);
  const fresh = await setup([note('alpha')], { storage });
  assert.equal(fresh.get('tab-cp-notebook').dataset.motion, 'off');
  assert.equal(fresh.doc.animations.length, 0);
});

test('device reduced motion wins, including changes while the page is open', async () => {
  const { get, doc, media } = await setup([note('alpha')], { reducedMotion: true });
  assert.equal(get('cpMotion').disabled, true);
  assert.equal(get('cpMotion').textContent, 'Reduced motion');
  await get('cpReveal').fire('click');
  assert.equal(doc.animations.length, 0);
  media.matches = false;
  media.listeners.forEach(handler => handler());
  assert.equal(get('cpMotion').disabled, false);
  await get('cpReveal').fire('click');
  await get('cpReveal').fire('click');
  assert.ok(doc.animations.length > 0);
  media.matches = true;
  media.listeners.forEach(handler => handler());
  assert.ok(doc.animations.every(animation => animation.cancelled));
});

test('summary-only ideas still have an insight to reveal without an empty explanation button', async () => {
  const { get } = await setup([note('alpha', { details: '' })]);
  await get('cpReveal').fire('click');
  assert.equal(get('cpInsight').hidden, false);
  assert.equal(get('cpFeaturedText').textContent, note().takeaway);
  assert.equal(get('cpReadFeatured').hidden, true);
});

test('Read this idea waits for an ongoing refresh and rejects an idea removed by that refresh', async () => {
  let release;
  let gate = Promise.resolve();
  const { api, get, requests, updateNotes } = await setup([note('old')], { beforeResponse: () => gate });
  await api.showBoard();
  gate = new Promise(resolve => { release = resolve; });
  updateNotes([note('new')]);
  const refresh = api.open();
  const reading = api.readIdea('old');
  let resolved = false;
  reading.then(() => { resolved = true; });
  await Promise.resolve();
  assert.equal(resolved, false);
  assert.equal(requests.length, 2, 'reading must reuse the current request');
  release();
  await refresh;
  assert.equal(await reading, false);
  assert.equal(get('boardCpNote').dataset.noteId, 'new');
  assert.equal(get('cpFeaturedBody').hidden, true);
});

test('only explicit reading marks earn points, once per idea per day, across both readers', async () => {
  const { get, storage, doc } = await setup([note('alpha')]);
  await get('cpMarkRead').fire('click');
  assert.equal(get('cpTodayPoints').textContent, '0 pts', 'hidden featured action cannot award points');
  await get('cpReveal').fire('click');
  await get('cpReadFeatured').fire('click');
  assert.equal(get('cpTodayPoints').textContent, '0 pts');
  const read = get('cpMarkRead');
  read.focus();
  await read.fire('click');
  assert.equal(get('cpTodayPoints').textContent, '1 pts');
  assert.equal(get('cpReadingStreak').textContent, '1 day');
  assert.equal(read.textContent, 'Read today ✓');
  assert.equal(doc.activeElement, read, 'updating stats keeps keyboard focus');
  const libraryRead = get('cp-idea-alpha').querySelector('.cp-mark-read');
  assert.equal(libraryRead.textContent, 'Read today ✓');
  await libraryRead.fire('click');
  assert.equal(get('cpTotalPoints').textContent, '1 pts');
  assert.match(get('cpLearningFeedback').textContent, /Already counted/);
  const reload = await setup([note('alpha', { title: 'Changed words, same idea' })], { storage });
  assert.equal(reload.get('cpTodayPoints').textContent, '1 pts');
  await get('cpUndoRead').fire('click');
  assert.equal(get('cpTodayPoints').textContent, '0 pts');
  assert.equal(get('cpUndoRead').hidden, true);
  await libraryRead.fire('click');
  assert.equal(get('cpTodayPoints').textContent, '1 pts');
});

test('understanding marks are reversible, independent of points, and survive reload', async () => {
  const { get, storage } = await setup([note('alpha')]);
  await get('cpReveal').fire('click');
  await get('cpMarkUnderstood').fire('click');
  assert.equal(get('cpUnderstoodCount').textContent, '1 idea');
  assert.equal(get('cpTodayPoints').textContent, '0 pts');
  assert.equal(get('cpMarkUnderstood').getAttribute('aria-pressed'), 'true');
  const reload = await setup([note('alpha')], { storage });
  assert.equal(reload.get('cpUnderstoodCount').textContent, '1 idea');
  await get('cp-idea-alpha').querySelector('.cp-mark-understood').fire('click');
  assert.equal(get('cpUnderstoodCount').textContent, '0 ideas');
  assert.equal(get('cpMarkUnderstood').getAttribute('aria-pressed'), 'false');
});

test('topic books filter discoveries, reset other filters, and can expand the whole shelf', async () => {
  const notes = ['trees', 'cpp', 'recursion', 'counting', 'arrays', 'strings', 'graphs', 'sorting']
    .map((tag, index) => note(`idea-${index}`, { tags: [tag] }));
  const { get, doc } = await setup(notes);
  assert.equal(get('cpBooks').children.length, 6);
  await get('cpShelfMore').fire('click');
  assert.equal(get('cpBooks').children.length, 8);
  assert.equal(get('cpShelfMore').getAttribute('aria-expanded'), 'true');
  get('cpSearch').value = 'no results';
  await get('cpSearch').fire('input');
  await get('cpDiscoverSaved').fire('click');
  const book = get('cpBooks').children[7];
  const topic = book.dataset.topic;
  await book.fire('click');
  assert.equal(get('cpSearch').value, '');
  assert.equal(get('cpTopic').value, topic);
  assert.equal(get('cpDiscoverAll').getAttribute('aria-pressed'), 'true');
  assert.equal(get('cpFeatured').dataset.noteId, notes.find(item => item.tags.includes(topic)).id);
  assert.equal(doc.activeElement, get('cpFeaturedTitle'));
  assert.equal(get('cpTodayPoints').textContent, '0 pts');
});

test('midnight refresh updates today and rereading extends a streak without duplicating shelf progress', async () => {
  let current = new Date('2026-12-22T23:59:59Z');
  const { get, doc } = await setup([note('alpha')], { now: () => current });
  await get('cpReveal').fire('click');
  await get('cpMarkRead').fire('click');
  current = new Date('2026-12-23T00:00:01Z');
  await doc.defaultView.fire('focus');
  assert.equal(get('cpTodayPoints').textContent, '0 pts');
  assert.equal(get('cpMarkRead').textContent, 'Read it · +1');
  assert.equal(get('cpReadingStreak').textContent, '1 day');
  await get('cpMarkRead').fire('click');
  assert.equal(get('cpTotalPoints').textContent, '2 pts');
  assert.equal(get('cpReadingStreak').textContent, '2 days');
  assert.match(get('cpBooks').children[0].textContent, /1 \/ 1 read/);
});

test('other-tab marks refresh on storage events, while demo and private progress stay separate', async () => {
  const { get, storage, doc } = await setup([note('alpha')]);
  const key = 'one-ball-cp-learning-v1:demo:read:2026-12-22:alpha';
  storage.set(key, '1');
  for (const handler of doc.defaultView.listeners.get('storage')) handler({ key });
  assert.equal(get('cpTodayPoints').textContent, '1 pts');
  const privateApp = await setup([note('alpha')], { storage, pathname: '/' });
  assert.equal(privateApp.get('cpTotalPoints').textContent, '0 pts');
});

test('denied, corrupt and quota-limited storage never report an earned point', async () => {
  for (const mode of ['denied', 'corrupt', 'quota']) {
    const storage = new Map();
    if (mode === 'corrupt') storage.set('one-ball-cp-learning-v1:demo:bad', 'broken');
    const { get, doc } = await setup([note('alpha')], { storage, storageError: mode === 'denied' });
    if (mode === 'quota') doc.defaultView.localStorage.setItem = () => { throw new Error('Quota'); };
    await get('cpReveal').fire('click');
    await get('cpMarkRead').fire('click');
    assert.equal(get('cpTotalPoints').textContent, '0 pts', mode);
    assert.equal(get('cpLearningError').hidden, false);
    assert.match(get('cpLearningFeedback').textContent, /could not be saved/);
  }
});

test('point and page animations respect reduced motion while still awarding the point', async () => {
  const { get, doc } = await setup([note('alpha')], { reducedMotion: true });
  await get('cpReveal').fire('click');
  await get('cpMarkRead').fire('click');
  assert.equal(get('cpTodayPoints').textContent, '1 pts');
  assert.equal(doc.animations.length, 0);
});

test('private bookshelf imports existing browser progress and saves new marks through the authenticated sync flow', async () => {
  const { server } = require('./test-helpers/cp-progress');
  const backend = server();
  const storage = new Map([
    ['one-ball-cp-learning-v1:private:read:2026-12-21:alpha', '1'],
    ['one-ball-cp-learning-v1:private:understood:alpha', '1'],
    ['one-ball-cp-discovery-v1:private', JSON.stringify({ version: 1, saved: ['alpha'], motion: true })],
  ]);
  const { api, get } = await setup([note('alpha')], { pathname: '/', storage });
  assert.equal(backend.calls.length, 0, 'loading public cards does not touch private progress');
  assert.equal(get('cpSaveFeatured').disabled, true);
  await api.startSync({ request: backend.request });
  assert.equal(get('cpTotalPoints').textContent, '1 pts');
  assert.equal(get('cpUnderstoodCount').textContent, '1 idea');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 1');
  assert.equal(get('cpLearningStorage').textContent, 'Synced across your devices');
  assert.equal(get('cpSync').hidden, false);
  await get('cpReveal').fire('click'); await get('cpMarkRead').fire('click');
  assert.equal(get('cpTotalPoints').textContent, '2 pts');
  assert.equal(get('cpReadingStreak').textContent, '2 days');
  await get('cpSaveFeatured').fire('click');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 0');
  assert.equal(storage.get('one-ball-cp-learning-v1:private:read:2026-12-21:alpha'), '1', 'old progress remains as a backup');
  assert.deepEqual(JSON.parse(storage.get('one-ball-cp-discovery-v1:private')).saved, ['alpha'], 'legacy bookmarks are not overwritten');
  api.close();
  assert.equal(get('cpTotalPoints').textContent, '0 pts');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 0');
  await api.startSync({ request: backend.request });
  assert.equal(get('cpTotalPoints').textContent, '2 pts');
  assert.equal(get('cpDiscoverSaved').textContent, 'Saved · 0', 'removed bookmarks are not imported again');
});

test('private devices refresh points and marks on return without counting duplicate reads', async () => {
  const { server } = require('./test-helpers/cp-progress'); const backend = server();
  const laptop = await setup([note('alpha')], { pathname: '/' });
  const phone = await setup([note('alpha')], { pathname: '/' });
  await laptop.api.startSync({ request: backend.request }); await phone.api.startSync({ request: backend.request });
  await laptop.get('cpReveal').fire('click'); await laptop.get('cpMarkRead').fire('click');
  await laptop.get('cpMarkUnderstood').fire('click'); await laptop.get('cpSaveFeatured').fire('click');
  await phone.doc.defaultView.fire('focus');
  assert.equal(phone.get('cpTodayPoints').textContent, '1 pts');
  assert.equal(phone.get('cpUnderstoodCount').textContent, '1 idea');
  assert.equal(phone.get('cpDiscoverSaved').textContent, 'Saved · 1');
  await phone.get('cpReveal').fire('click'); await phone.get('cpMarkRead').fire('click');
  assert.equal(phone.get('cpTodayPoints').textContent, '1 pts');
  await phone.get('cpUndoRead').fire('click'); await laptop.doc.defaultView.fire('focus');
  assert.equal(laptop.get('cpTodayPoints').textContent, '0 pts');
});

test('public demo never imports or requests private CP progress', async () => {
  const { api, get, doc } = await setup([note('alpha')]);
  await api.startSync({ request: () => assert.fail('Demo must not call the private API') });
  await get('cpReveal').fire('click'); await get('cpMarkRead').fire('click');
  await get('cpSaveFeatured').fire('click'); await doc.defaultView.fire('focus');
  assert.equal(get('cpTodayPoints').textContent, '1 pts');
  assert.equal(get('cpSync').hidden, true);
  assert.match(get('cpLearningStorage').textContent, /Demo/);
});

test('motion preferences cannot overwrite unreadable private legacy bookmarks before import', async () => {
  const { server } = require('./test-helpers/cp-progress'); const backend = server();
  const storage = new Map([['one-ball-cp-discovery-v1:private', '{damaged']]);
  const { api, get } = await setup([note('alpha')], { storage, pathname: '/' });
  await get('cpMotion').fire('click');
  await api.startSync({ request: backend.request });
  assert.equal(storage.get('one-ball-cp-discovery-v1:private'), '{damaged');
  assert.equal(backend.calls.length, 0);
  assert.equal(get('cpMarkRead').disabled, true);
  assert.equal(get('cpSync').textContent, 'Retry sync');
  assert.match(get('cpLearningError').textContent, /Nothing was removed/);
});
