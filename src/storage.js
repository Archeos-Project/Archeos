/* Archeos: storage of projects.
 * On the disk in the application; in its local database in a browser. Same interface on both sides. */
(function (root) {
  'use strict';

  function base(name, stores) {
    let opened;
    const open = () =>
      opened ||
      (opened = new Promise((ok, no) => {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => stores.forEach(s => r.result.createObjectStore(s));
        r.onsuccess = () => ok(r.result);
        r.onerror = () => {
          opened = null;
          no(r.error);
        };
      }));
    return async (store, mode, fn) => {
      const db = await open();
      return new Promise((ok, no) => {
        const tx = db.transaction(store, mode),
          r = fn(tx.objectStore(store));
        tx.oncomplete = () => ok(r && r.result);
        tx.onerror = tx.onabort = () => no(tx.error);
      });
    };
  }

  function browserStore() {
    // These names were chosen before the code was in English. Changing them would lose the projects already saved
    const db = base('archeos-projets', ['state', 'history', 'file']),
      old = base('archeos', ['kv']),
      kept = base('archeos-prereglages', ['preset']);
    const newId = () =>
      Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
    const api = {
      async list() {
        const [ids, states] = await Promise.all([
          db('state', 'readonly', s => s.getAllKeys()),
          db('state', 'readonly', s => s.getAll())
        ]);
        return states
          .map((t, i) => {
            const s = JSON.parse(t);
            return {
              id: ids[i],
              name: s.name,
              file: s.file,
              size: s.size,
              modified: s.modified,
              rules: s.project.layers.reduce((n, l) => n + l.rules.length, 0)
            };
          })
          .sort((a, b) => b.modified - a.modified);
      },
      async create(state, bytes) {
        const id = newId();
        await db('file', 'readwrite', s => s.put(bytes, id));
        await db('state', 'readwrite', s => s.put(state, id));
        return id;
      },
      async load(id) {
        const [state, history, bytes] = await Promise.all(
          ['state', 'history', 'file'].map(n => db(n, 'readonly', s => s.get(id)))
        );
        if (!state || !bytes) throw new Error('This project cannot be read.');
        return { state: JSON.parse(state), history: history ? JSON.parse(history) : null, bytes };
      },
      save: (id, what, text) => db(what, 'readwrite', s => s.put(text, id)),
      saveSync(id, what, text) {
        api.save(id, what, text).catch(() => {});
      },
      async remove(id) {
        for (const n of ['state', 'history', 'file']) await db(n, 'readwrite', s => s.delete(id));
      },
      async presets() {
        const [ids, texts] = await Promise.all([
          kept('preset', 'readonly', s => s.getAllKeys()),
          kept('preset', 'readonly', s => s.getAll())
        ]);
        return texts.map((text, i) => ({ id: ids[i], text }));
      },
      async savePreset(id, text) {
        id = id || newId();
        await kept('preset', 'readwrite', s => s.put(text, id));
        return id;
      },
      removePreset: id => kept('preset', 'readwrite', s => s.delete(id)),
      async exportFile(name, text) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([].concat(text), { type: 'text/plain' }));
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        return name;
      },
      // The work done with the first version, which only knew a single project
      async legacy() {
        const [project, file] = await Promise.all(['project', 'file'].map(k => old('kv', 'readonly', s => s.get(k))));
        return file ? { project: project ? JSON.parse(project) : null, file } : null;
      }
    };
    return api;
  }

  root.Store = root.desktop
    ? {
        ...root.desktop,
        onDisk: true,
        exportFile: (name, text) => root.desktop.exportFile(name, [].concat(text).join('')),
        legacy: async () => null
      }
    : { ...browserStore(), onDisk: false };
})(window);
