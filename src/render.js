// Canvas renderer. Static layers (relief, rivers) are baked once per world;
// territory and network layers are re-baked only when the simulation reports
// a change, so each frame is a handful of drawImage calls plus the cities.

import { BIOME } from './world.js';
import { ROAD_TYPES as ROAD } from './sim.js';

const BIOME_RGB = {
  [BIOME.LAKE]: [52, 108, 150],
  [BIOME.BEACH]: [214, 198, 150],
  [BIOME.GRASS]: [142, 168, 92],
  [BIOME.STEPPE]: [182, 174, 118],
  [BIOME.FOREST]: [78, 116, 66],
  [BIOME.SWAMP]: [88, 108, 76],
  [BIOME.DESERT]: [214, 186, 132],
  [BIOME.TUNDRA]: [160, 170, 158],
  [BIOME.HILLS]: [136, 132, 96],
  [BIOME.MOUNTAIN]: [124, 114, 104],
  [BIOME.SNOW]: [236, 240, 242],
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.layers = { territory: true, roads: true, rivers: true, labels: true };
    this.selected = -1;
    this.hover = -1;
    this.S = 4;
  }

  setSimulation(sim) {
    this.sim = sim;
    const { W, H } = sim.world;
    this.canvas.width = W * this.S;
    this.canvas.height = H * this.S;
    this.terrain = this.bakeTerrain();
    this.rivers = this.bakeRivers();
    this.territory = document.createElement('canvas');
    this.network = document.createElement('canvas');
    this.tv = -1;
    this.nv = -1;
    this.wv = sim.worldVersion;
  }

  offscreen(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  bakeTerrain() {
    const w = this.sim.world;
    const { W, H, elev, biome } = w;
    const small = this.offscreen(W, H);
    const sctx = small.getContext('2d');
    const img = sctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const b = biome[i];
        let r, g, bl;
        if (b === BIOME.DEEP || b === BIOME.OCEAN) {
          const t = Math.min(1, Math.max(0, (elev[i] + 0.35) / 0.35));
          r = 8 + 22 * t; g = 22 + 52 * t; bl = 44 + 76 * t;
        } else {
          [r, g, bl] = BIOME_RGB[b];
          const xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1);
          const yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1);
          const dz = (elev[y * W + xl] - elev[y * W + xr]) + (elev[yu * W + x] - elev[yd * W + x]);
          const shade = Math.min(1.35, Math.max(0.62, 1 + dz * 5));
          const lift = 1 + Math.max(0, elev[i]) * 0.25;
          r *= shade * lift; g *= shade * lift; bl *= shade * lift;
        }
        const o = i * 4;
        d[o] = r; d[o + 1] = g; d[o + 2] = bl; d[o + 3] = 255;
      }
    }
    sctx.putImageData(img, 0, 0);
    const big = this.offscreen(W * this.S, H * this.S);
    const bctx = big.getContext('2d');
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, big.width, big.height);
    // subtle vignette
    const g = bctx.createRadialGradient(big.width / 2, big.height / 2, big.height * 0.3, big.width / 2, big.height / 2, big.width * 0.7);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.35)');
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, big.width, big.height);
    return big;
  }

  bakeRivers() {
    const w = this.sim.world;
    const { W, H, river, down, flow, riverThr } = w;
    const c = this.offscreen(W * this.S, H * this.S);
    const ctx = c.getContext('2d');
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(70,140,190,0.9)';
    const S = this.S;
    for (let i = 0; i < W * H; i++) {
      if (!river[i]) continue;
      const d = down[i];
      if (d < 0) continue;
      const x = (i % W + 0.5) * S, y = (((i / W) | 0) + 0.5) * S;
      const x2 = (d % W + 0.5) * S, y2 = (((d / W) | 0) + 0.5) * S;
      ctx.lineWidth = Math.min(3.2, 0.6 + Math.log2(flow[i] / riverThr) * 0.55);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    return c;
  }

  bakeTerritory() {
    const sim = this.sim;
    const { W, H } = sim.world;
    const small = this.offscreen(W, H);
    const sctx = small.getContext('2d');
    const img = sctx.createImageData(W, H);
    const d = img.data;
    const stateOf = new Int32Array(W * H).fill(-2);
    const colors = sim.states.map((st) => hslToRgb(st.hue, 0.62, 0.55));
    for (let i = 0; i < W * H; i++) {
      const o = sim.owner[i];
      if (o < 0) continue;
      const st = sim.settlements[o].state;
      stateOf[i] = st;
      const k = i * 4;
      if (st >= 0) {
        const [r, g, b] = colors[st];
        const terr = sim.states[st].status === 'Territory';
        d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = terr ? 46 : 78;
      } else {
        d[k] = 230; d[k + 1] = 230; d[k + 2] = 230; d[k + 3] = 40;
      }
    }
    sctx.putImageData(img, 0, 0);
    const c = this.territory;
    c.width = W * this.S; c.height = H * this.S;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, c.width, c.height);

    // Borders between different states, and the national frontier.
    const S = this.S;
    const inner = new Path2D(), outer = new Path2D();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const a = stateOf[i];
        if (x < W - 1) {
          const b = stateOf[i + 1];
          if (a !== b) {
            const p = a === -2 || b === -2 ? outer : inner;
            p.moveTo((x + 1) * S, y * S); p.lineTo((x + 1) * S, (y + 1) * S);
          }
        }
        if (y < H - 1) {
          const b = stateOf[i + W];
          if (a !== b) {
            const p = a === -2 || b === -2 ? outer : inner;
            p.moveTo(x * S, (y + 1) * S); p.lineTo((x + 1) * S, (y + 1) * S);
          }
        }
      }
    }
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.stroke(inner);
    ctx.setLineDash([]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255,240,210,0.85)';
    ctx.stroke(outer);
    this.tv = sim.territoryVersion;
  }

  bakeNetwork() {
    const sim = this.sim;
    const { W, H } = sim.world;
    const c = this.network;
    c.width = W * this.S; c.height = H * this.S;
    const ctx = c.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const S = this.S;
    const line = (path) => {
      ctx.beginPath();
      for (let k = 0; k < path.length; k++) {
        const i = path[k];
        const x = (i % W + 0.5) * S, y = (((i / W) | 0) + 0.5) * S;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    const by = (t) => sim.roads.filter((r) => r.type === t);
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = 'rgba(60,44,30,0.55)';
    ctx.lineWidth = 0.9;
    by(ROAD.TRAIL).forEach((r) => line(r.path));
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(70,52,36,0.85)';
    ctx.lineWidth = 1.3;
    by(ROAD.ROAD).forEach((r) => line(r.path));
    const rails = by(ROAD.RAIL);
    ctx.strokeStyle = 'rgba(25,25,28,0.95)';
    ctx.lineWidth = 2.6;
    rails.forEach((r) => line(r.path));
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(235,235,235,0.9)';
    ctx.lineWidth = 1;
    rails.forEach((r) => line(r.path));
    ctx.setLineDash([]);
    const hw = by(ROAD.HIGHWAY);
    ctx.strokeStyle = 'rgba(40,20,0,0.75)';
    ctx.lineWidth = 4;
    hw.forEach((r) => line(r.path));
    ctx.strokeStyle = '#f5a524';
    ctx.lineWidth = 2.2;
    hw.forEach((r) => line(r.path));
    const mag = by(ROAD.MAGLEV);
    ctx.strokeStyle = 'rgba(34,211,238,0.28)';
    ctx.lineWidth = 8;
    mag.forEach((r) => line(r.path));
    ctx.strokeStyle = '#a5f3fc';
    ctx.lineWidth = 2.2;
    mag.forEach((r) => line(r.path));
    this.nv = sim.networkVersion;
  }

  // Air-taxi corridors are drawn every frame with moving dashes.
  drawAirRoutes() {
    const sim = this.sim, ctx = this.ctx, S = this.S;
    const air = sim.roads.filter((r) => r.type === ROAD.AIR);
    if (!air.length) return;
    const t = performance.now() / 60;
    ctx.save();
    ctx.lineCap = 'round';
    for (const r of air) {
      const a = sim.settlements[r.a], b = sim.settlements[r.b];
      const x1 = (a.x + 0.5) * S, y1 = (a.y + 0.5) * S, x2 = (b.x + 0.5) * S, y2 = (b.y + 0.5) * S;
      const mx = (x1 + x2) / 2 - (y2 - y1) * 0.22, my = (y1 + y2) / 2 + (x2 - x1) * 0.22;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.setLineDash([]); ctx.strokeStyle = 'rgba(232,121,249,0.18)'; ctx.lineWidth = 6; ctx.stroke();
      ctx.setLineDash([4, 7]); ctx.lineDashOffset = -t; ctx.strokeStyle = '#f0abfc'; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ctx.restore();
  }

  draw() {
    const sim = this.sim;
    const ctx = this.ctx;
    if (!sim) return;
    if (this.wv !== sim.worldVersion) { this.terrain = this.bakeTerrain(); this.wv = sim.worldVersion; this.tv = -1; }
    if (this.tv !== sim.territoryVersion) this.bakeTerritory();
    if (this.nv !== sim.networkVersion) this.bakeNetwork();
    ctx.drawImage(this.terrain, 0, 0);
    if (this.layers.rivers) ctx.drawImage(this.rivers, 0, 0);
    if (this.layers.territory) ctx.drawImage(this.territory, 0, 0);
    if (this.layers.roads) ctx.drawImage(this.network, 0, 0);
    if (this.layers.roads) this.drawAirRoutes();
    if (this.layers.territory && this.layers.labels) this.drawStateLabels();
    this.drawCities();
  }

  cityRadius(s) {
    return 1.3 + Math.pow(Math.max(0, Math.log10(s.pop) - 2), 1.6) * 0.6;
  }

  drawCities() {
    const sim = this.sim, ctx = this.ctx, S = this.S;
    const list = [...sim.settlements].sort((a, b) => a.pop - b.pop);
    if (sim.era() === 'future') {
      // city lights
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const s of list) {
        const x = (s.x + 0.5) * S, y = (s.y + 0.5) * S;
        const rad = 4 + Math.sqrt(s.pop) / 110;
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        g.addColorStop(0, 'rgba(255,214,140,0.28)');
        g.addColorStop(1, 'rgba(255,214,140,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      ctx.restore();
    }
    for (const s of list) {
      const x = (s.x + 0.5) * S, y = (s.y + 0.5) * S;
      const r = this.cityRadius(s);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = s.pop > 1e6 ? '#ffe9b0' : s.pop > 5e4 ? '#ffffff' : '#c9d1dc';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(15,15,20,0.9)';
      ctx.stroke();
      if (s.id === sim.nation.capital) {
        star(ctx, x, y, r + 4, '#e5484d');
      }
      if (s.tags.has('smart')) {
        const pulse = 3 + 2 * Math.sin(performance.now() / 400 + s.id);
        ctx.beginPath(); ctx.arc(x, y, r + 3 + pulse, 0, Math.PI * 2);
        ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(34,211,238,0.7)'; ctx.stroke();
      }
      if (s.tags.has('spaceport')) {
        ctx.beginPath(); ctx.moveTo(x, y - r - 12); ctx.lineTo(x - 5, y - r - 3); ctx.lineTo(x + 5, y - r - 3); ctx.closePath();
        ctx.fillStyle = '#f5a524'; ctx.fill();
      }
      if (s.tags.has('arcology')) {
        ctx.fillStyle = '#e0f2fe'; ctx.fillRect(x - 2, y - r - 18, 4, 14);
      }
      if (s.id === this.selected || s.id === this.hover) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = s.id === this.selected ? '#22d3ee' : 'rgba(255,255,255,0.8)';
        ctx.stroke();
      }
    }
    if (!this.layers.labels) return;
    const ranked = [...sim.settlements].sort((a, b) => b.pop - a.pop);
    const shown = ranked.slice(0, 16);
    if (this.selected >= 0 && !shown.includes(sim.settlements[this.selected])) shown.push(sim.settlements[this.selected]);
    ctx.textBaseline = 'middle';
    const placed = [];
    for (const s of shown) {
      const size = Math.round(10 + Math.max(0, Math.log10(s.pop) - 3) * 2.2);
      ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(s.name).width;
      const cx = (s.x + 0.5) * S, cy = (s.y + 0.5) * S, off = this.cityRadius(s) + 4;
      // try right, left, above, below; skip the label if every slot collides
      const slots = [[cx + off, cy], [cx - off - tw, cy], [cx - tw / 2, cy - off - size / 2], [cx - tw / 2, cy + off + size / 2]];
      let x = null, y = null;
      for (const [sx, sy] of slots) {
        const box = [sx - 2, sy - size / 2 - 2, sx + tw + 2, sy + size / 2 + 2];
        if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        placed.push(box); x = sx; y = sy; break;
      }
      if (x === null && s.id !== this.selected) continue;
      if (x === null) { x = cx + off; y = cy; }
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10,12,18,0.85)';
      ctx.strokeText(s.name, x, y);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(s.name, x, y);
    }
  }

  drawStateLabels() {
    const sim = this.sim, ctx = this.ctx, S = this.S;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const placed = [];
    for (const st of sim.states) {
      const members = sim.settlements.filter((s) => s.state === st.id);
      if (!members.length) continue;
      let x = 0, y = 0, w = 0;
      for (const m of members) { const k = Math.sqrt(m.pop); x += m.x * k; y += m.y * k; w += k; }
      x = (x / w) * S; y = (y / w) * S + 14;
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.letterSpacing = '2px';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      const label = st.name.toUpperCase();
      const tw = ctx.measureText(label).width + label.length * 2;
      const box = [x - tw / 2, y - 8, x + tw / 2, y + 8];
      if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      ctx.fillText(label, x, y);
    }
    ctx.letterSpacing = '0px';
    ctx.textAlign = 'left';
  }

  pick(px, py) {
    const sim = this.sim, S = this.S;
    let best = -1, bd = 12 * 12;
    for (const s of sim.settlements) {
      const dx = (s.x + 0.5) * S - px, dy = (s.y + 0.5) * S - py;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = s.id; }
    }
    return best;
  }
}

function star(ctx, x, y, r, color) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    const rr = k % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function hslToRgb(h, s, l) {
  h /= 360;
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}
