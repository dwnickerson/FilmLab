// Edits are kept in this browser only (IndexedDB), keyed by file name, size and date.
// The pictures themselves are never stored or sent anywhere.
const DB = 'filmlab', STORE = 'edits';
let dbp = null;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));

export const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;

async function tx(mode, fn) {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const t = d.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => res(r?.result);
      t.onerror = () => rej(t.error);
    });
  } catch { return undefined; }    // private mode etc.: edits just aren't remembered
}

export const loadEdit = (key) => tx('readonly', (s) => s.get(key));
export const saveEdit = (key, settings) => tx('readwrite', (s) => s.put(settings, key));
export const forgetAll = () => tx('readwrite', (s) => s.clear());
