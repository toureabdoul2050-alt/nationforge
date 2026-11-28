// A* over the 8-connected grid. Cost functions return Infinity for
// impassable cells; diagonal steps cost sqrt(2) times the cell cost.

import { MinHeap, } from './rng.js';
import { N8 } from './world.js';

let cacheN = 0;
let G, CAME, CLOSED;

function buffers(N) {
  if (N !== cacheN) {
    G = new Float32Array(N);
    CAME = new Int32Array(N);
    CLOSED = new Uint8Array(N);
    cacheN = N;
  }
  G.fill(Infinity);
  CAME.fill(-1);
  CLOSED.fill(0);
}

export function findPath(world, from, to, costFn, minStep = 0.3) {
  const { W, N } = world;
  if (from === to) return [from];
  buffers(N);
  const tx = to % W, ty = (to / W) | 0;
  const h = (i) => {
    const dx = Math.abs((i % W) - tx), dy = Math.abs(((i / W) | 0) - ty);
    return (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)) * minStep;
  };
  const heap = new MinHeap();
  G[from] = 0;
  heap.push(from, h(from));
  const H = world.H;
  let found = false;
  while (heap.size) {
    const c = heap.pop();
    if (c === to) { found = true; break; }
    if (CLOSED[c]) continue;
    CLOSED[c] = 1;
    const cx = c % W, cy = (c / W) | 0;
    for (let k = 0; k < 8; k++) {
      const x2 = cx + N8[k][0], y2 = cy + N8[k][1];
      if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) continue;
      const nb = y2 * W + x2;
      if (CLOSED[nb]) continue;
      const step = nb === to ? Math.min(costFn(nb), 50) : costFn(nb);
      if (!Number.isFinite(step)) continue;
      const ng = G[c] + step * (k < 4 ? 1 : 1.4142);
      if (ng < G[nb]) {
        G[nb] = ng;
        CAME[nb] = c;
        heap.push(nb, ng + h(nb));
      }
    }
  }
  if (!found) return null;
  const path = [];
  for (let c = to; c !== -1; c = CAME[c]) path.push(c);
  path.reverse();
  return path;
}
