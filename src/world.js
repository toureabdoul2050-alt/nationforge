// Continent generation: elevation, climate, drainage, rivers, lakes, biomes
// and the derived resource fields the simulation reads (fertility, ore,
// travel cost).

import { Rng, Simplex, MinHeap } from './rng.js';

export const BIOME = {
  DEEP: 0, OCEAN: 1, LAKE: 2, BEACH: 3, GRASS: 4, STEPPE: 5, FOREST: 6,
  SWAMP: 7, DESERT: 8, TUNDRA: 9, HILLS: 10, MOUNTAIN: 11, SNOW: 12,
};

export const BIOME_INFO = [
  { name: 'Deep ocean', fert: 0, cost: Infinity },
  { name: 'Ocean', fert: 0, cost: Infinity },
  { name: 'Lake', fert: 0, cost: Infinity },
  { name: 'Coast', fert: 0.45, cost: 1.2 },
  { name: 'Grassland', fert: 1.0, cost: 1.0 },
  { name: 'Steppe', fert: 0.5, cost: 1.1 },
  { name: 'Forest', fert: 0.72, cost: 1.8 },
  { name: 'Wetland', fert: 0.35, cost: 3.5 },
  { name: 'Desert', fert: 0.08, cost: 1.7 },
  { name: 'Tundra', fert: 0.12, cost: 2.2 },
  { name: 'Hills', fert: 0.4, cost: 2.6 },
  { name: 'Mountains', fert: 0.05, cost: 6 },
  { name: 'Glacier', fert: 0, cost: 12 },
];

export const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function generateWorld(seed, W = 320, H = 200) {
  const rng = new Rng((seed ^ 0x9e3779b9) >>> 0);
  const nBase = new Simplex(rng);
  const nWarp = new Simplex(rng);
  const nRidge = new Simplex(rng);
  const nClim = new Simplex(rng);
  const N = W * H;

  const elev = new Float32Array(N);
  const moist = new Float32Array(N);
  const temp = new Float32Array(N);

  const ox = rng.range(0, 500);
  const oy = rng.range(0, 500);
  const westRidge = rng.range(0.2, 0.31);
  const eastRidge = rng.range(0.7, 0.8);

  // 1. Elevation and climate
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const u = x / H, v = y / H;
      const nx = (x / W) * 2 - 1, ny = (y / H) * 2 - 1;
      const xr = x / W;

      const warp = nWarp.fbm(u * 2.2 + ox, v * 2.2 + oy, 4) * 0.3;
      const d = Math.pow(Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(ny) / 0.9, 2.6), 1 / 2.6) + warp;
      const mask = 1 - smoothstep(0.6, 1.02, d);
      const base = nBase.fbm(u * 2.6 + ox, v * 2.6 + oy, 6);

      let e = mask * 0.42 + base * 0.32 - 0.2;
      const wb = Math.exp(-(((xr - westRidge - nWarp.noise(v * 1.8, 3.1) * 0.05) / 0.075) ** 2));
      const eb = Math.exp(-(((xr - eastRidge - nWarp.noise(v * 1.8, 9.7) * 0.04) / 0.05) ** 2));
      const r = nRidge.ridged(u * 4.5 + ox, v * 4.5 + oy, 5);
      e += mask * (wb * (r * 0.9 - 0.08) + eb * (r * 0.38 - 0.06));
      elev[i] = e;

      let m = 0.55 + nClim.fbm(u * 2 + ox + 40, v * 2 + oy + 40, 4) * 0.7;
      m -= 0.5 * Math.exp(-(((xr - westRidge - 0.15) / 0.11) ** 2)); // rain shadow
      m += (0.18 * Math.max(0, xr - 0.55)) / 0.45; // humid east
      m += 0.15 * (1 - mask); // maritime coasts
      moist[i] = clamp01(m);

      const t = 0.12 + 0.8 * (y / H) + nClim.fbm(u * 1.4 + ox + 90, v * 1.4, 3) * 0.12 - Math.max(0, e) * 0.7;
      temp[i] = clamp01(t);
    }
  }

  // 2. Drainage with priority flood: every land cell gets a downstream cell
  // and depressions are filled (they become lakes).
  const filled = Float32Array.from(elev);
  const down = new Int32Array(N).fill(-1);
  const seen = new Uint8Array(N);
  const order = [];
  const heap = new MinHeap();
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i / W) | 0;
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    if (elev[i] <= 0) {
      seen[i] = 1;
      if (touchesLand(i, x, y)) heap.push(i, elev[i]);
    } else if (edge) {
      seen[i] = 1;
      order.push(i);
      heap.push(i, elev[i]);
    }
  }
  function touchesLand(i, x, y) {
    for (const [dx, dy] of N8) {
      const x2 = x + dx, y2 = y + dy;
      if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) continue;
      if (elev[y2 * W + x2] > 0) return true;
    }
    return false;
  }
  while (heap.size) {
    const c = heap.pop();
    const cx = c % W, cy = (c / W) | 0;
    for (const [dx, dy] of N8) {
      const x2 = cx + dx, y2 = cy + dy;
      if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) continue;
      const nb = y2 * W + x2;
      if (seen[nb]) continue;
      seen[nb] = 1;
      filled[nb] = Math.max(elev[nb], filled[c] + 1e-5);
      down[nb] = c;
      order.push(nb);
      heap.push(nb, filled[nb]);
    }
  }

  const flow = new Float32Array(N);
  for (const c of order) flow[c] = 0.15 + moist[c];
  for (let k = order.length - 1; k >= 0; k--) {
    const c = order[k];
    const d = down[c];
    if (d >= 0 && elev[d] > 0) flow[d] += flow[c];
  }

  // 3. Biomes
  const biome = new Uint8Array(N);
  let landCount = 0;
  for (let i = 0; i < N; i++) {
    const e = elev[i];
    if (e <= 0) { biome[i] = e < -0.1 ? BIOME.DEEP : BIOME.OCEAN; continue; }
    if (filled[i] - e > 0.035) { biome[i] = BIOME.LAKE; continue; }
    landCount++;
    const t = temp[i], m = moist[i];
    let b;
    if (e > 0.7 || (e > 0.5 && t < 0.1)) b = BIOME.SNOW;
    else if (e > 0.5) b = BIOME.MOUNTAIN;
    else if (e > 0.37) b = BIOME.HILLS;
    else if (t < 0.2) b = BIOME.TUNDRA;
    else if (m < 0.24) b = t > 0.5 ? BIOME.DESERT : BIOME.STEPPE;
    else if (m < 0.36) b = BIOME.STEPPE;
    else if (m < 0.6) b = BIOME.GRASS;
    else if (m > 0.86 && e < 0.1) b = BIOME.SWAMP;
    else b = BIOME.FOREST;
    biome[i] = b;
  }

  const isWater = (i) => biome[i] <= BIOME.LAKE;
  const isSea = (i) => biome[i] <= BIOME.OCEAN;

  const coastal = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (isWater(i)) continue;
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of N8) {
      const x2 = x + dx, y2 = y + dy;
      if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) continue;
      if (isSea(y2 * W + x2)) { coastal[i] = 1; break; }
    }
    if (coastal[i] && elev[i] < 0.03 && biome[i] !== BIOME.SNOW) biome[i] = BIOME.BEACH;
  }

  // 4. Rivers
  const riverThr = Math.max(45, landCount * 0.0022);
  const river = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!isWater(i) && flow[i] >= riverThr) river[i] = 1;
  }
  const riverNear = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (isWater(i)) continue;
    const x = i % W, y = (i / W) | 0;
    if (river[i]) { riverNear[i] = 1; continue; }
    for (const [dx, dy] of N8) {
      const x2 = x + dx, y2 = y + dy;
      if (x2 < 0 || y2 < 0 || x2 >= W || y2 >= H) continue;
      const j = y2 * W + x2;
      if (river[j] || biome[j] === BIOME.LAKE) { riverNear[i] = 1; break; }
    }
  }

  // 5. Resources and travel cost
  const fert = new Float32Array(N);
  const ore = new Float32Array(N);
  const cost = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const b = biome[i];
    const info = BIOME_INFO[b];
    if (isWater(i)) { cost[i] = Infinity; continue; }
    let f = info.fert + (riverNear[i] ? 0.35 : 0);
    if (temp[i] < 0.25) f *= 0.6;
    fert[i] = f;
    const x = i % W, y = (i / W) | 0;
    const rough = b === BIOME.HILLS || b === BIOME.MOUNTAIN ? 1 : 0.15;
    ore[i] = rough * nRidge.ridged((x / H) * 9 + 200, (y / H) * 9 + 200, 3);
    cost[i] = info.cost + (river[i] ? 2 : 0);
  }

  const fertAvg = boxMean(fert, W, H, 3);
  const fertWide = boxMean(fert, W, H, 6);

  return {
    W, H, N, elev, moist, temp, biome, flow, down, river, riverNear, coastal,
    fert, ore, cost, fertAvg, fertWide, landCount, riverThr,
    isWater, isSea,
  };
}

function boxMean(src, W, H, r) {
  const S = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += src[y * W + x];
      S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
      const sum = S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
      out[y * W + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}
