// The library comes back after a reload or a restart.
// - A folder opened with Chrome or Edge's folder picker (or dropped there) is remembered by its
//   handle: nothing is copied; the browser asks once more for permission to read it, unless
//   you chose "Allow on every visit".
// - Everything else (photos picked one by one, and every photo in Firefox and Safari) is copied
//   into this site's private storage in the browser (the Origin Private File System), as long as
//   there is room. It stays on this device; nothing is uploaded.
// The list itself lives in IndexedDB (store.js). Turned off in Settings, nothing is kept.
import { loadSession, saveSession } from './store.js';

const OPFS_DIR = 'library';
const hasOpfs = () => !!navigator.storage?.getDirectory && 'createWritable' in (globalThis.FileSystemFileHandle?.prototype || {});
const keyId = (key) => {      // a file name for the copy: hash of the edit key + the original extension
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  const ext = (key.split('|')[0].match(/\.[A-Za-z0-9]{1,5}$/) || [''])[0];
  return h.toString(16).padStart(8, '0') + '-' + key.length + ext;
};
const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });

export const sessionOn = () => localStorage.getItem('filmlab.keepPhotos') !== 'false';
export function setSessionOn(on) { try { localStorage.setItem('filmlab.keepPhotos', on ? 'true' : 'false'); } catch { /* private mode */ } }

// entries: [{ key, name, path, type, size, lastModified, src }] in library order;
// src: { kind: 'dir', root: i, rel } | { kind: 'opfs', id }; roots: folder handles
let state = { entries: [], roots: [], cur: null };
let pending = new Set();       // kept photos not back yet (their folder waits for permission)
const describe = (f) => ({ name: f.name, path: f.filmlabPath || '', type: f.type, size: f.size, lastModified: f.lastModified });

export async function remember(items, cur) {
  if (!sessionOn()) return;
  const old = new Map(state.entries.map((e) => [e.key, e]));
  const seen = new Set(), entries = [], roots = [];
  for (const it of items) {
    if (it.copyNo || seen.has(it.key)) continue;            // virtual copies come back with their original
    seen.add(it.key);
    const f = it.file, prev = old.get(it.key);
    let src = prev?.src ?? copied.get(it.key) ?? null;
    if (f.filmlabRoot) {
      let r = roots.indexOf(f.filmlabRoot);
      if (r < 0) { roots.push(f.filmlabRoot); r = roots.length - 1; }
      src = { kind: 'dir', root: r, rel: f.filmlabRel };
    } else if (src?.kind === 'dir') src = null;
    entries.push({ key: it.key, ...describe(f), src });
  }
  for (const e of state.entries) {      // still waiting: keep them for when the folder is allowed
    if (!pending.has(e.key) || seen.has(e.key)) continue;
    seen.add(e.key);
    if (e.src?.kind === 'dir') {
      const h = state.roots[e.src.root];
      let r = roots.indexOf(h);
      if (r < 0) { roots.push(h); r = roots.length - 1; }
      entries.push({ ...e, src: { ...e.src, root: r } });
    } else entries.push(e);
  }
  state = { entries, roots, cur: cur?.copyNo ? cur.baseKey : cur?.key ?? null };
  await saveSession(state);
  copyQueue();
  forgetCopies(new Set(entries.map((e) => e.key)));
}

// copy what isn't kept yet into the private storage, one file at a time in the background
let copying = false, onFull = null;
export const whenStorageFull = (fn) => { onFull = fn; };
async function copyQueue() {
  if (copying || !hasOpfs()) return;
  copying = true;
  try {
    const d = await dir();
    for (;;) {
      // state is replaced by each remember(): read it afresh every time round
      const e = state.entries.find((x) => !x.src && !failed.has(x.key));
      if (!e) break;
      if (copied.has(e.key)) { e.src = copied.get(e.key); await saveSession(state); continue; }
      const file = files.get(e.key);
      if (!file) { failed.add(e.key); continue; }
      const { quota = 0, usage = 0 } = (await navigator.storage.estimate?.()) || {};
      if (quota && quota - usage < file.size + 200e6) { failed.add(e.key); onFull?.(); continue; }
      try {
        const id = keyId(e.key);
        const w = await (await d.getFileHandle(id, { create: true })).createWritable();
        await w.write(file); await w.close();
        copied.set(e.key, { kind: 'opfs', id });
        for (const x of state.entries) if (x.key === e.key && !x.src) x.src = copied.get(e.key);
        await saveSession(state);
      } catch { failed.add(e.key); }
    }
  } finally { copying = false; }
}

// the File objects of the library, so copies can be made after the photos are open;
// the copies made (key -> src) and the files that could not be copied
const files = new Map(), copied = new Map(), failed = new Set();
export const track = (key, file) => files.set(key, file);

async function forgetCopies(keep) {
  if (!hasOpfs()) return;
  try {
    const d = await dir(), want = new Set([...keep].map(keyId));
    for await (const [name] of d.entries()) if (!want.has(name)) await d.removeEntry(name).catch(() => {});
  } catch { /* nothing kept */ }
}

export async function forgetAll() {
  state = { entries: [], roots: [], cur: null }; pending = new Set();
  copied.clear(); failed.clear();
  await saveSession(state);
  try { await (await navigator.storage.getDirectory()).removeEntry(OPFS_DIR, { recursive: true }); } catch { /* none */ }
}

export async function keptSize() {
  let n = 0, bytes = 0;
  try { for await (const [, h] of (await dir()).entries()) { if (h.kind === 'file') { n++; bytes += (await h.getFile()).size; } } } catch { /* none */ }
  return { n, bytes };
}

// What came back: files ready now, and folders that need a click to be allowed again.
// ask: true (from a click) asks the browser for permission where it is needed.
export async function recall({ ask = false } = {}) {
  const s = await loadSession();
  if (!s?.entries?.length || !sessionOn()) return null;
  state = { entries: s.entries, roots: s.roots || [], cur: s.cur };
  const out = [], waiting = new Set();
  const allowed = [];
  for (const [i, h] of state.roots.entries()) {
    let p = 'denied';
    try { p = await h.queryPermission({ mode: 'read' }); if (p === 'prompt' && ask) p = await h.requestPermission({ mode: 'read' }); } catch { /* gone */ }
    allowed[i] = p === 'granted';
    if (p === 'prompt') waiting.add(h.name);
  }
  let d = null;
  try { if (hasOpfs()) d = await dir(); } catch { /* none */ }
  for (const e of state.entries) {
    let f = null;
    try {
      if (e.src?.kind === 'dir' && allowed[e.src.root]) {
        let h = state.roots[e.src.root];
        const parts = e.src.rel.split('/');
        for (const p of parts.slice(0, -1)) h = await h.getDirectoryHandle(p);
        f = await (await h.getFileHandle(parts.at(-1))).getFile();
        f.filmlabRoot = state.roots[e.src.root]; f.filmlabRel = e.src.rel;
      } else if (e.src?.kind === 'opfs' && d) {
        const raw = await (await d.getFileHandle(e.src.id)).getFile();
        f = new File([raw], e.name, { type: e.type, lastModified: e.lastModified });   // its own name and date: the edits are keyed by them
      }
    } catch { f = null; }
    if (f) { if (e.path) f.filmlabPath = e.path; out.push(f); pending.delete(e.key); }
    else if (e.src?.kind === 'dir' && !allowed[e.src.root]) pending.add(e.key);    // its folder waits for a click
    else pending.delete(e.key);                                                    // gone: moved, deleted, or never copied
  }
  return { files: out, waiting: [...waiting], cur: state.cur, missing: pending.size };
}
