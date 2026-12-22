(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./cp-learning') : root.CPLearning);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CPSyncLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Learning) {
  'use strict';
  const MAX_MARKS = 100000, IMPORT_BATCH = 500;
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const keys = (value, fields) => object(value) && Object.keys(value).every(key => fields.includes(key));
  const validRevision = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
  const key = mark => `${mark.kind}:${mark.date}:${mark.id}`;
  function identity(mark) {
    if (!object(mark) || !['read', 'saved', 'understood'].includes(mark.kind)
      || !Learning.validId(mark.id) || mark.id.length > 200
      || (mark.kind === 'read' ? !Learning.validDay(mark.date) : mark.date !== '')) throw new Error('Invalid CP reading mark.');
    return { kind: mark.kind, id: mark.id, date: mark.date };
  }
  function mutation(value) {
    if (!keys(value, ['kind', 'id', 'date', 'enabled', 'revision']) || typeof value.enabled !== 'boolean'
      || !(value.revision === null || validRevision(value.revision))) throw new Error('Invalid CP reading change.');
    return { ...identity(value), enabled: value.enabled, revision: value.revision };
  }
  function migration(value) {
    if (!keys(value, ['importId', 'marks']) || typeof value.importId !== 'string'
      || !/^[a-zA-Z0-9_-]{16,80}:\d{1,6}$/.test(value.importId)
      || !Array.isArray(value.marks) || value.marks.length > IMPORT_BATCH) throw new Error('Invalid CP progress import.');
    const seen = new Set();
    const marks = value.marks.map(mark => {
      if (!keys(mark, ['kind', 'id', 'date'])) throw new Error('Invalid imported CP mark.');
      const result = identity(mark), id = key(result);
      if (seen.has(id)) throw new Error('Duplicate imported CP mark.');
      seen.add(id); return result;
    });
    return { importId: value.importId, marks };
  }
  function snapshot(value) {
    if (!keys(value, ['revision', 'marks']) || !validRevision(value.revision)
      || !Array.isArray(value.marks) || value.marks.length > MAX_MARKS) throw new Error('Could not read synced CP progress.');
    const seen = new Set();
    const marks = value.marks.map(mark => {
      const result = mutation(mark), id = key(result);
      if (result.revision === null || result.revision > value.revision || seen.has(id)) throw new Error('Invalid synced CP mark.');
      seen.add(id); return result;
    });
    return { revision: value.revision, marks };
  }
  function project(value) {
    const result = { reads: [], understood: [], saved: [] };
    for (const mark of value.marks) if (mark.enabled) {
      if (mark.kind === 'read') result.reads.push({ id: mark.id, date: mark.date });
      else result[mark.kind].push(mark.id);
    }
    return result;
  }
  return { MAX_MARKS, IMPORT_BATCH, key, identity, mutation, migration, snapshot, project };
});
