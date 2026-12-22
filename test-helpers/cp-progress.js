const Logic = require('../cp-sync-logic');
function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
// Transport fixture only. Real PostgreSQL behavior is checked separately.
function server() {
  let revision = 0;
  const marks = new Map(), imports = new Set(), calls = [];
  const state = () => ({ revision, marks: [...marks.values()].map(mark => ({ ...mark })) });
  async function request(url, options = {}) {
    calls.push({ url, ...options });
    if (url === '/api/cp-progress') return { state: state() };
    if (url === '/api/cp-progress/import') {
      const value = Logic.migration(options.body);
      if (!imports.has(value.importId)) {
        const additions = value.marks.filter(mark => !marks.has(Logic.key(mark)));
        if (additions.length) revision++;
        for (const mark of additions) marks.set(Logic.key(mark), { ...mark, enabled: true, revision });
        imports.add(value.importId);
      }
      return { state: state() };
    }
    if (url !== '/api/cp-progress/mark') throw new Error('Unexpected route');
    const value = Logic.mutation(options.body), previous = marks.get(Logic.key(value));
    if (previous?.enabled === value.enabled) return { state: state(), changed: false };
    if ((previous?.revision ?? null) !== value.revision) throw Object.assign(new Error('Changed elsewhere. Please retry.'), { status: 409 });
    marks.set(Logic.key(value), { ...value, revision: ++revision });
    return { state: state(), changed: true };
  }
  return { request, state, calls };
}
module.exports = { memoryStorage, server };
