// Edits are kept in this browser only (IndexedDB), keyed by file name, size and date.
// The pictures themselves are never stored or sent anywhere.
const DB = 'filmlab', STORE = 'edits', LUTS = 'luts', SESSION = 'session', CACHE = 'cache';
let dbp = null;
const db = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open(DB, 4);
  r.onupgradeneeded = () => {
    for (const name of [STORE, LUTS, SESSION, CACHE]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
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
// one photo's edit, rating, keywords and snapshots, and its cached history and depth map
export async function forgetPhoto(key) {
  await tx('readwrite', (s) => { for (const k of [key, 'rating|' + key, 'tags|' + key, 'snaps|' + key, 'shot|' + key]) s.delete(k); });
  await tx('readwrite', (s) => { for (const k of ['hist|' + key, 'depth|' + key]) s.delete(k); }, CACHE);
}

// your own LUTs: { key, name, table } (the baked 33^3 table, ~100 KB each)
export const loadLuts = async () => (await tx('readonly', (s) => s.getAll(), LUTS)) || [];
export const saveLut = (lut) => tx('readwrite', (s) => s.put(lut, lut.key), LUTS);
export const deleteLut = (key) => tx('readwrite', (s) => s.delete(key), LUTS);

// the library to bring back after a reload (session.js): file names, folder handles, copies' ids
export const loadSession = () => tx('readonly', (s) => s.get('library'), SESSION);
export const saveSession = (v) => tx('readwrite', (s) => s.put(v, 'library'), SESSION);

// the folder exports are saved into (a FileSystemDirectoryHandle, Chrome/Edge), kept with the session, not in backups
export const loadExportDir = () => tx('readonly', (s) => s.get('exportdir'), SESSION);
export const saveExportDir = (h) => tx('readwrite', (s) => s.put(h, 'exportdir'), SESSION);

// ratings and reject flags: { rating 0-5, rejected }, next to the edits
export const loadRating = async (key) => (await tx('readonly', (s) => s.get('rating|' + key))) || { rating: 0, rejected: false };
export const saveRating = (key, r) => tx('readwrite', (s) => s.put(r, 'rating|' + key));

// camera details typed in by hand (a film camera, a scan): { camera, lens, focal, aperture, shutter, iso,
// film, time }, per file (a virtual copy shares its original's); null: none, the file's own are used
export const loadShot = async (key) => (await tx('readonly', (s) => s.get('shot|' + key))) || null;
export const saveShot = (key, v) => tx('readwrite', (s) => (v ? s.put(v, 'shot|' + key) : s.delete('shot|' + key)));

// keywords and caption: { keywords: [..], caption } (null: none of our own yet, the file's are shown)
export const loadTags = (key) => tx('readonly', (s) => s.get('tags|' + key));
export const saveTags = (key, t) => tx('readwrite', (s) => s.put(t, 'tags|' + key));

// Things worth keeping but cheap to lose (not in backups): depth maps for Lens blur, each photo's
// history. Up to KEEP_CACHE of each kind; the ones used longest ago go first.
const KEEP_CACHE = { depth: 30, hist: 200 };
export const loadCached = (kind, key) => tx('readonly', (s) => s.get(`${kind}|${key}`), CACHE);
export async function saveCached(kind, key, value) {
  await tx('readwrite', (s) => s.put({ t: Date.now(), value }, `${kind}|${key}`), CACHE);
  const order = JSON.parse(localStorage.getItem('filmlab.cache.' + kind) || '[]').filter((k) => k !== key);
  order.push(key);
  const gone = order.splice(0, Math.max(0, order.length - KEEP_CACHE[kind]));
  try { localStorage.setItem('filmlab.cache.' + kind, JSON.stringify(order)); } catch { /* full */ }
  if (gone.length) await tx('readwrite', (s) => { for (const k of gone) s.delete(`${kind}|${k}`); }, CACHE);
}
export const clearCache = () => tx('readwrite', (s) => s.clear(), CACHE);

// Backup: everything this browser remembers (edits, ratings, your LUTs) as plain JSON.
// Typed arrays (the LUT tables) are written as base64.
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pack = (v) => (v instanceof Uint8Array ? { $u8: b64(v) } : v);
const unpack = (v) => (v && typeof v === 'object' && typeof v.$u8 === 'string' ? unb64(v.$u8) : v);

async function entries(store) {
  const d = await db();
  return new Promise((res, rej) => {
    const out = [];
    const r = d.transaction(store).objectStore(store).openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return res(out); out.push([c.key, c.value]); c.continue(); };
    r.onerror = () => rej(r.error);
  });
}

export async function dumpAll() {
  const edits = await entries(STORE);
  const luts = (await entries(LUTS)).map(([k, v]) => [k, { ...v, table: pack(v.table) }]);
  return { edits, luts };
}

// Adds the backup to what is here; an entry with the same key is replaced.
export async function restoreAll({ edits = [], luts = [] }) {
  const d = await db();
  await new Promise((res, rej) => {
    const t = d.transaction([STORE, LUTS], 'readwrite');
    for (const [k, v] of edits) if (typeof k === 'string') t.objectStore(STORE).put(v, k);
    for (const [k, v] of luts) if (typeof k === 'string' && v?.table) t.objectStore(LUTS).put({ ...v, table: unpack(v.table) }, k);
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
  return { edits: edits.length, luts: luts.length };
}
