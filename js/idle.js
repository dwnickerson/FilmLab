// AI models are let go after a minute unused, so their memory (tens to hundreds of MB, in the page or
// on the graphics card) comes back. Using one again loads it from the browser's cache: a second or two.
// A model in use (a long denoise, taps one after another) is never let go mid-way.
const IDLE = 60_000, uses = {}, timers = {};
export async function using(name, release, run) {
  clearTimeout(timers[name]);
  uses[name] = (uses[name] || 0) + 1;
  try { return await run(); } finally {
    if (--uses[name] === 0) timers[name] = setTimeout(() => { try { release(); } catch { /* gone already */ } }, IDLE);
  }
}
