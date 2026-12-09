// Edits are kept in this browser only (IndexedDB), keyed by file name, size and date.
// The pictures themselves are never stored or sent anywhere.
const DB = 'filmlab', STORE = 'edits', LUTS = 'luts';
let dbp = null;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 2);
  r.onupgradeneeded = () => {
    for (const name of [STORE, LUTS]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));

export const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;

async function tx(mode, fn, store = STORE) {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => res(r?.result);
      t.onerror = () => rej(t.error);
    });
  } catch { return undefined; }    // private mode etc.: edits just aren't remembered
}

export const loadEdit = (key) => tx('readonly', (s) => s.get(key));
export const saveEdit = (key, settings) => tx('readwrite', (s) => s.put(settings, key));
export const forgetAll = () => tx('readwrite', (s) => s.clear());

// your own LUTs: { key, name, table } (the baked 33^3 table, ~100 KB each)
export const loadLuts = async () => (await tx('readonly', (s) => s.getAll(), LUTS)) || [];
export const saveLut = (lut) => tx('readwrite', (s) => s.put(lut, lut.key), LUTS);
export const deleteLut = (key) => tx('readwrite', (s) => s.delete(key), LUTS);

// ratings and reject flags: { rating 0-5, rejected }, next to the edits
export const loadRating = async (key) => (await tx('readonly', (s) => s.get('rating|' + key))) || { rating: 0, rejected: false };
export const saveRating = (key, r) => tx('readwrite', (s) => s.put(r, 'rating|' + key));
