// Lens blur off the page's thread (lensblur.js): a big picture takes seconds
import { lensBlur } from './lensblur.js';
onmessage = ({ data: { id, half, W, H, depth, lb } }) => {
  const out = lensBlur(half, W, H, depth, lb);
  postMessage({ id, out }, [out.buffer]);
};
