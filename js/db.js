/* Recipe storage: IndexedDB in the browser (holds photos comfortably). */
(function () {
  'use strict';

  const DB_NAME = 'recipe-box';
  const STORE = 'recipes';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      const req = fn(store);
      if (req) req.onsuccess = () => { result = req.result; };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  const RecipeDB = {
    newId,
    all() { return tx('readonly', s => s.getAll()).then(list => list || []); },
    get(id) { return tx('readonly', s => s.get(id)); },
    put(recipe) {
      const now = new Date().toISOString();
      const r = Object.assign({}, recipe);
      if (!r.id) r.id = newId();
      if (!r.createdAt) r.createdAt = now;
      r.updatedAt = now;
      return tx('readwrite', s => s.put(r)).then(() => r);
    },
    putMany(recipes) {
      return tx('readwrite', s => { recipes.forEach(r => s.put(r)); });
    },
    remove(id) { return tx('readwrite', s => s.delete(id)); }
  };

  // Ask the browser not to evict our data when space runs low.
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  window.RecipeDB = RecipeDB;
})();
