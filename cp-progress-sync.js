(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./cp-sync-logic') : root.CPSyncLogic);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CPProgressSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Logic) {
  'use strict';
  const MIGRATION_KEY = 'one-ball-cp-cloud-migration-v1:private';
  function migrationPacket(storage, readLegacy, uuid) {
    const raw = storage.getItem(MIGRATION_KEY);
    if (raw) {
      const packet = JSON.parse(raw);
      if (packet?.version !== 1 || typeof packet.done !== 'boolean' || !Array.isArray(packet.marks)
        || packet.marks.length > Logic.MAX_MARKS) throw new Error('Your CP migration backup could not be read. Nothing was overwritten.');
      // Validate every batch, including the ID on an empty packet.
      for (let offset = 0; offset < Math.max(1, packet.marks.length); offset += Logic.IMPORT_BATCH)
        Logic.migration({ importId: `${packet.id}:${offset / Logic.IMPORT_BATCH}`, marks: packet.marks.slice(offset, offset + Logic.IMPORT_BATCH) });
      return packet;
    }
    const legacy = readLegacy(), marks = [];
    for (const read of legacy.reads) marks.push({ kind: 'read', id: read.id, date: read.date });
    for (const kind of ['understood', 'saved']) for (const id of legacy[kind]) marks.push({ kind, id, date: '' });
    const unique = [...new Map(marks.map(mark => [Logic.key(mark), Logic.identity(mark)])).values()];
    if (unique.length > Logic.MAX_MARKS) throw new Error('Your CP history is too large to import automatically. Existing progress is safe.');
    const packet = { version: 1, id: uuid(), done: false, marks: unique };
    Logic.migration({ importId: `${packet.id}:0`, marks: unique.slice(0, Logic.IMPORT_BATCH) });
    // Freeze the backup and retry identity before touching the server. Never
    // delete the original local keys, including after a successful merge.
    storage.setItem(MIGRATION_KEY, JSON.stringify(packet));
    return packet;
  }
  function create({ request, storage, readLegacy, uuid, onChange = () => {}, onUnauthorized = () => {} }) {
    let active = false, epoch = 0, pending = null, state = null, error = '', ready = false;
    const view = () => ({ state, error, ready, busy: !!pending, active });
    const notify = () => onChange(view());
    function accept(value) {
      const next = Logic.snapshot(value);
      if (!state || next.revision >= state.revision) state = next;
    }
    function close() { active = false; epoch++; pending = null; state = null; error = ''; ready = false; notify(); }
    function run(action) {
      if (!active) return Promise.resolve(false);
      if (pending) return pending;
      const token = epoch;
      let succeeded = false;
      // Defer so pending exists before callbacks observe busy state.
      const operation = Promise.resolve().then(async () => {
        try {
          await action(() => active && token === epoch);
          if (active && token === epoch) { error = ''; succeeded = true; }
        } catch (failure) {
          if (!active || token !== epoch) return;
          if (failure.status === 401) { close(); onUnauthorized(); return; }
          error = failure.code === 'cp_backup_failed' ? 'Could not safely read or back up this browser’s existing progress. Nothing was removed. Check browser storage, then Retry sync.'
            : failure.status === 409 ? failure.message : 'Sync not confirmed. Your previous progress and browser backup are safe. Check your connection and retry.';
          if (failure.status === 409) {
            try { const result = await request('/api/cp-progress'); if (active && token === epoch) accept(result.state); }
            catch (retryError) { if (active && token === epoch && retryError.status === 401) { close(); onUnauthorized(); } }
          }
        } finally {
          if (active && token === epoch) { pending = null; notify(); }
        }
        return succeeded;
      });
      pending = operation; notify(); return operation;
    }
    function refresh() {
      return run(async current => {
        if (!ready) {
          let packet;
          try { packet = migrationPacket(storage, readLegacy, uuid); }
          catch { throw Object.assign(new Error('Browser backup unavailable'), { code: 'cp_backup_failed' }); }
          if (!packet.done) {
            for (let offset = 0; offset < Math.max(1, packet.marks.length); offset += Logic.IMPORT_BATCH) {
              const result = await request('/api/cp-progress/import', { method: 'POST', body: {
                importId: `${packet.id}:${offset / Logic.IMPORT_BATCH}`, marks: packet.marks.slice(offset, offset + Logic.IMPORT_BATCH),
              } });
              if (!current()) return;
              accept(result.state);
            }
            packet.done = true;
            try { storage.setItem(MIGRATION_KEY, JSON.stringify(packet)); }
            catch { throw Object.assign(new Error('Browser backup unavailable'), { code: 'cp_backup_failed' }); }
          }
        }
        const result = await request('/api/cp-progress');
        if (!current()) return;
        accept(result.state); ready = true;
      });
    }
    async function set(mark, enabled) {
      if (!active || !ready || pending) return { ok: false, changed: false };
      const previous = state.marks.find(item => Logic.key(item) === Logic.key(mark));
      const body = Logic.mutation({ ...mark, enabled, revision: previous?.revision ?? null });
      let changed = false;
      const ok = await run(async current => {
        const result = await request('/api/cp-progress/mark', { method: 'PUT', body });
        if (!current()) return;
        const confirmed = Logic.snapshot(result.state).marks.find(item => Logic.key(item) === Logic.key(body));
        if (confirmed?.enabled !== enabled || typeof result.changed !== 'boolean') throw new Error('CP change not confirmed');
        accept(result.state); changed = result.changed === true;
      });
      return { ok: ok === true, changed };
    }
    return { start() { if (!active) { active = true; epoch++; } return refresh(); }, refresh, set, close, view };
  }
  return { create, migrationPacket, MIGRATION_KEY };
});
