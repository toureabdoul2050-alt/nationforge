// The nation simulation. One call to step() advances one year.
//
// Model in short:
//  - Settlements grow logistically toward a carrying capacity derived from
//    local fertility, water, coast, era technology and network connectivity.
//  - Immigration arrives through coastal cities and flows to where room is.
//  - New settlements are founded by existing ones at the best reachable site
//    within an era-dependent range, and linked back by a trail (A*).
//  - Territory is a weighted Voronoi over travel cost, so large cities claim
//    more land. Settlements group into colonies, territories and states.
//  - Infrastructure follows the eras: trails -> roads -> railroads -> highways.

import { Rng, seedFromString, MinHeap } from './rng.js';
import { generateWorld, BIOME, N8 } from './world.js';
import { findPath } from './pathfind.js';
import { NameGen } from './names.js';

export const START_YEAR = 1620;
export const END_YEAR = 2040;
export const FUTURE_YEAR = 2026;
export const CELL_KM = 15;
const MAX_SETTLEMENTS = 170;
const MIN_SPACING = 6;

export const ERA = {
  colonial:   { label: 'Colonial era',     growth: 0.032, immig: 600,    found: 0.5,  range: 16, capMult: 1,   perCap: 400 },
  expansion:  { label: 'Westward expansion', growth: 0.03, immig: 22000, found: 1.7,  range: 38, capMult: 4,   perCap: 1100 },
  industrial: { label: 'Industrial age',   growth: 0.022, immig: 420000, found: 1.1,  range: 55, capMult: 40,  perCap: 4000 },
  modern:     { label: 'Modern era',       growth: 0.009, immig: 330000, found: 0.12, range: 30, capMult: 260, perCap: 16000 },
  future:     { label: 'Age of automation', growth: 0.006, immig: 260000, found: 0.15, range: 30, capMult: 330, perCap: 60000 },
};

const STATE_THRESHOLD = { expansion: 50000, industrial: 400000, modern: 1500000 };
const ROAD = { TRAIL: 1, ROAD: 2, RAIL: 3, HIGHWAY: 4, MAGLEV: 5, AIR: 6 };
export const ROAD_TYPES = ROAD;

export class Simulation {
  constructor(seedStr, { W = 320, H = 200 } = {}) {
    this.seedStr = String(seedStr);
    const seed = seedFromString(this.seedStr);
    this.world = generateWorld(seed, W, H);
    this.rng = new Rng(Math.imul(seed, 2654435761) >>> 0);
    this.names = new NameGen(this.rng);

    const N = this.world.N;
    this.year = START_YEAR;
    this.settlements = [];
    this.roads = [];
    this.states = [];
    this.owner = new Int32Array(N).fill(-1);
    this.roadLevel = new Uint8Array(N);
    this.railCell = new Uint8Array(N);
    this.chronicle = [];
    this.history = [];
    this.nation = { name: null, independent: false, capital: -1, year: null, admitted: 0 };
    this.flags = { milestones: new Set(), cityMilestones: new Set() };
    this.tech = { ai: 0, robots: 0, autonomous: 0, seaLevel: 0 };
    this.worldVersion = 0;
    this.future = this.planFuture();
    this.territoryVersion = 0;
    this.networkVersion = 0;
    this.done = false;
    this.foundedThisYear = 0;

    this.foundColony();
    this.updateTerritory();
    this.record();
  }

  // ---------- helpers ----------
  get W() { return this.world.W; }
  xy(i) { return [i % this.world.W, (i / this.world.W) | 0]; }
  dist(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  totalPop() { let p = 0; for (const s of this.settlements) p += s.pop; return p; }
  era() {
    if (!this.nation.independent) return 'colonial';
    if (this.year < 1840) return 'expansion';
    if (this.year < 1950) return 'industrial';
    if (this.year < FUTURE_YEAR) return 'modern';
    return 'future';
  }
  log(kind, text, at = -1) {
    this.chronicle.push({ year: this.year, kind, text, at });
    if (at >= 0) this.settlements[at].events.push({ year: this.year, text });
  }
  stateOf(s) { return s.state >= 0 ? this.states[s.state] : null; }

  siteScore(i, era) {
    const w = this.world;
    if (w.isWater(i)) return -1;
    const b = w.biome[i];
    if (b === BIOME.SNOW || b === BIOME.MOUNTAIN) return -1;
    let s = w.fertAvg[i] + (w.riverNear[i] ? 0.35 : 0) + (w.coastal[i] ? 0.25 : 0);
    if (era === 'colonial' && w.coastal[i]) s += 0.3;
    if (w.cost[i] > 3) s -= 0.4;
    return s;
  }

  baseCapacity(i) {
    const w = this.world;
    return 2500 * w.fertWide[i] + (w.riverNear[i] ? 1500 : 0) + (w.coastal[i] ? 2500 : 0) + 300;
  }

  capacity(s) {
    const era = this.era();
    let m = 1 + 0.12 * Math.min(s.links.length, 6);
    if (s.rail) m += 0.5;
    if (s.highway) m += 0.35;
    if (s.id === this.nation.capital) m += 0.6;
    if (s.tags.has('port')) m += 0.45;
    if (s.tags.has('oil')) m += 0.5;
    if (s.tags.has('university')) m += 0.15;
    if (s.boomUntil && this.year < s.boomUntil) m += 2.5;
    if (s.pop > 20000) m += 0.35 * Math.log10(s.pop / 20000); // agglomeration
    if (s.tags.has('smart')) m += 0.3;
    if (s.tags.has('fusion')) m += 0.25;
    if (s.tags.has('spaceport')) m += 0.3;
    if (s.tags.has('arcology')) m += 0.5;
    if (s.air) m += 0.15;
    return s.base * this.capMult(era) * m;
  }

  // Technology multiplier on carrying capacity, ramped smoothly inside each era.
  capMult(era) {
    const y = this.year;
    const lerp = (a, b, y0, y1) => a + (b - a) * Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
    if (era === 'colonial') return 1;
    if (era === 'expansion') return lerp(2, 7, this.nation.year || 1776, 1840);
    if (era === 'industrial') return lerp(8, 120, 1840, 1950);
    if (era === 'modern') return lerp(120, 330, 1950, 2025);
    return lerp(330, 400, 2026, 2040);
  }

  nearestSettlementDist(x, y) {
    let best = Infinity;
    for (const s of this.settlements) {
      const d = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  roadCost = (i) => {
    const c = this.world.cost[i];
    if (!Number.isFinite(c)) return Infinity;
    return this.roadLevel[i] ? c * 0.35 : c;
  };

  railCost = (i) => {
    const w = this.world;
    if (w.isWater(i)) return Infinity;
    if (this.railCell[i]) return 0.3;
    const b = w.biome[i];
    let c = 1;
    if (b === BIOME.SNOW) c = 8; else if (b === BIOME.MOUNTAIN) c = 3.5; else if (b === BIOME.HILLS) c = 1.6;
    else if (b === BIOME.SWAMP) c = 2.5; else if (b === BIOME.FOREST) c = 1.2;
    if (w.river[i]) c += 4;
    return c;
  };

  highwayCost = (i) => {
    const w = this.world;
    if (w.isWater(i)) return Infinity;
    if (this.roadLevel[i] === ROAD.HIGHWAY) return 0.3;
    const b = w.biome[i];
    let c = 1;
    if (b === BIOME.SNOW) c = 6; else if (b === BIOME.MOUNTAIN) c = 2.5; else if (b === BIOME.HILLS) c = 1.4;
    else if (b === BIOME.SWAMP) c = 2;
    if (w.river[i]) c += 2.5;
    return c;
  };

  // ---------- founding ----------
  createSettlement(cell, pop, parent, ctx = {}) {
    const w = this.world;
    const [x, y] = this.xy(cell);
    const b = w.biome[cell];
    const name = this.names.city({
      coastal: w.coastal[cell], river: w.riverNear[cell],
      hills: b === BIOME.HILLS, frontier: this.era() === 'expansion',
      colonial: this.era() === 'colonial', mining: ctx.mining,
    });
    const s = {
      id: this.settlements.length, name, cell, x, y, pop,
      base: this.baseCapacity(cell), founded: this.year, parent: parent ? parent.id : -1,
      state: -1, links: [], rail: false, highway: false, tags: new Set(), events: [],
      coastal: !!w.coastal[cell], river: !!w.riverNear[cell], boomUntil: 0,
    };
    this.settlements.push(s);
    this.foundedThisYear++;
    return s;
  }

  addLink(a, b, type, path) {
    const road = { id: this.roads.length, a: a.id, b: b.id, type, path, built: this.year };
    this.roads.push(road);
    a.links.push({ to: b.id, type, road: road.id });
    b.links.push({ to: a.id, type, road: road.id });
    if (type === ROAD.AIR) { a.air = b.air = true; this.networkVersion++; return road; }
    for (const c of path) {
      if (type === ROAD.RAIL || type === ROAD.MAGLEV) this.railCell[c] = 1;
      else if (this.roadLevel[c] < type) this.roadLevel[c] = type;
    }
    if (type === ROAD.RAIL || type === ROAD.HIGHWAY) this.markCorridor(path, type);
    this.networkVersion++;
    return road;
  }

  markCorridor(path, type) {
    const key = type === ROAD.RAIL ? 'rail' : 'highway';
    for (const s of this.settlements) {
      if (s[key]) continue;
      for (let k = 0; k < path.length; k += 2) {
        const [px, py] = this.xy(path[k]);
        if (Math.abs(px - s.x) <= 2 && Math.abs(py - s.y) <= 2) { s[key] = true; break; }
      }
    }
  }

  foundColony() {
    const w = this.world;
    let best = -1, bestScore = -Infinity;
    for (let k = 0; k < 4000; k++) {
      const i = this.rng.int(0, w.N - 1);
      const x = i % w.W;
      if (!w.coastal[i] || x < w.W * 0.55) continue;
      const s = this.siteScore(i, 'colonial') + (w.riverNear[i] ? 0.4 : 0) + this.rng.float() * 0.05;
      if (s > bestScore) { bestScore = s; best = i; }
    }
    if (best < 0) {
      for (let i = 0; i < w.N; i++) if (w.coastal[i]) { best = i; break; }
    }
    const s = this.createSettlement(best, 120, null);
    s.tags.add('first');
    const st = this.createState(s, 'Colony');
    s.state = st.id;
    this.log('nation', `Settlers land on the eastern shore and found ${s.name}, the first colony of ${st.name}.`, s.id);
  }

  tryFound(era) {
    if (this.settlements.length >= MAX_SETTLEMENTS) return;
    const P = ERA[era];
    const w = this.world;
    const parent = this.rng.weighted(this.settlements, (s) => {
      if (s.pop < 250) return 0;
      let crowd = 0;
      for (const o of this.settlements) if (o !== s && Math.abs(o.x - s.x) < 14 && Math.abs(o.y - s.y) < 14) crowd++;
      return Math.sqrt(s.pop) / (1 + crowd * 0.6);
    });
    if (!parent) return;
    let best = -1, bestScore = 0.45;
    for (let k = 0; k < 50; k++) {
      const ang = this.rng.float() * Math.PI * 2;
      const rad = P.range * (0.3 + 0.7 * Math.sqrt(this.rng.float()));
      const x = Math.round(parent.x + Math.cos(ang) * rad);
      const y = Math.round(parent.y + Math.sin(ang) * rad);
      if (x < 1 || y < 1 || x >= w.W - 1 || y >= w.H - 1) continue;
      const i = y * w.W + x;
      const base = this.siteScore(i, era);
      if (base < 0) continue;
      if (this.nearestSettlementDist(x, y) < MIN_SPACING) continue;
      const score = base - (0.25 * rad) / P.range + this.rng.float() * 0.1;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return;
    const path = findPath(w, parent.cell, best, this.roadCost);
    if (!path || path.length > P.range * 3) return;
    const s = this.createSettlement(best, this.rng.int(60, 160), parent);
    this.addLink(parent, s, ROAD.TRAIL, path);
    if (era === 'colonial') this.log('founding', `${s.name} is founded by settlers from ${parent.name}.`, s.id);
  }

  // ---------- states ----------
  createState(capital, status) {
    const colonial = status === 'Colony';
    const hue = (this.states.length * 137.508 + 20) % 360;
    const st = {
      id: this.states.length, name: this.names.state(colonial), capital: capital.id,
      status, founded: this.year, admitted: null, order: null,
      color: `hsl(${hue.toFixed(0)}, 62%, 58%)`, hue,
    };
    this.states.push(st);
    return st;
  }

  statePopulation(st) {
    let p = 0;
    for (const s of this.settlements) if (s.state === st.id) p += s.pop;
    return p;
  }

  stateMembers(st) { return this.settlements.filter((s) => s.state === st.id); }

  organizeStates(era) {
    const colonial = era === 'colonial';
    // Attach new settlements to their parent's state while close enough.
    for (const s of this.settlements) {
      if (s.state >= 0 || s.parent < 0) continue;
      const p = this.settlements[s.parent];
      if (p.state < 0) continue;
      const st = this.states[p.state];
      const cap = this.settlements[st.capital];
      const limit = colonial ? 22 : 24;
      const members = this.stateMembers(st).length;
      if (this.dist(s, cap) <= limit && members < (colonial ? 11 : 10)) s.state = st.id;
    }
    // Group the remaining frontier settlements into new colonies/territories.
    const un = this.settlements.filter((s) => s.state < 0).sort((a, b) => b.pop - a.pop);
    if (!un.length) return;
    const seed = un[0];
    const radius = colonial ? 13 : 30;
    const members = un.filter((s) => this.dist(s, seed) <= radius)
      .sort((a, b) => this.dist(a, seed) - this.dist(b, seed)).slice(0, colonial ? 5 : 9);
    const ready = colonial ? (members.length >= 2 || this.year - seed.founded > 12) : (members.length >= 3 || this.year - seed.founded > 35);
    if (!ready) return;
    const st = this.createState(seed, colonial ? 'Colony' : 'Territory');
    for (const m of members) m.state = st.id;
    if (colonial) this.log('state', `The colony of ${st.name} is chartered around ${seed.name}.`, seed.id);
    else this.log('state', `The ${st.name} Territory is organized, with ${seed.name} as its seat.`, seed.id);
  }

  admitStates(era) {
    if (era === 'colonial') return;
    const thr = STATE_THRESHOLD[era];
    for (const st of this.states) {
      if (st.status !== 'Territory') continue;
      if (this.statePopulation(st) < thr) continue;
      st.status = 'State';
      st.admitted = this.year;
      st.order = ++this.nation.admitted;
      this.log('state', `${st.name} is admitted to the Union as state number ${st.order}.`, st.capital);
    }
  }

  declareIndependence() {
    const pop = this.totalPop();
    if (this.nation.independent) return;
    if (!((pop >= 300000 && this.year >= 1700) || this.year >= 1790)) return;
    this.nation.independent = true;
    this.nation.year = this.year;
    this.nation.name = this.names.nation();
    let cx = 0, cy = 0, tw = 0;
    for (const s of this.settlements) { cx += s.x * s.pop; cy += s.y * s.pop; tw += s.pop; }
    cx /= tw; cy /= tw;
    let best = null, bestScore = -1;
    for (const s of this.settlements) {
      const score = Math.sqrt(s.pop) / (1 + Math.hypot(s.x - cx, s.y - cy) / 8);
      if (score > bestScore) { bestScore = score; best = s; }
    }
    this.nation.capital = best.id;
    best.tags.add('capital');
    const colonies = this.states.filter((s) => s.status === 'Colony');
    for (const st of colonies) {
      st.status = 'State';
      st.admitted = this.year;
      st.order = ++this.nation.admitted;
    }
    this.log('nation', `${colonies.length} colonies declare independence and unite as the ${this.nation.name}. ${best.name} is chosen as the capital.`, best.id);
  }

  // ---------- growth ----------
  grow(era) {
    const P = ERA[era];
    const caps = this.settlements.map((s) => this.capacity(s));
    for (let k = 0; k < this.settlements.length; k++) {
      const s = this.settlements[k];
      const cap = caps[k];
      s.pop += P.growth * s.pop * (1 - s.pop / cap);
      if (s.pop < 20) s.pop = 20;
    }
    // Immigration flows toward cities with room, entering through ports.
    let wsum = 0;
    const weights = this.settlements.map((s, k) => {
      const room = Math.max(0, caps[k] - s.pop);
      const w = Math.pow(room, 0.8) * (s.coastal ? 2 : 1) * (s.rail ? 1.5 : 1);
      wsum += w;
      return w;
    });
    if (wsum > 0) {
      const inflow = P.immig * this.rng.range(0.7, 1.3);
      for (let k = 0; k < this.settlements.length; k++) {
        this.settlements[k].pop += (inflow * weights[k]) / wsum;
      }
    }
  }

  // ---------- infrastructure ----------
  upgradeRoads(era) {
    if (era === 'colonial') return;
    for (const r of this.roads) {
      if (r.type !== ROAD.TRAIL) continue;
      const a = this.settlements[r.a], b = this.settlements[r.b];
      if (Math.min(a.pop, b.pop) < 1500) continue;
      r.type = ROAD.ROAD;
      for (const c of r.path) if (this.roadLevel[c] < ROAD.ROAD) this.roadLevel[c] = ROAD.ROAD;
      for (const l of a.links) if (l.road === r.id) l.type = ROAD.ROAD;
      for (const l of b.links) if (l.road === r.id) l.type = ROAD.ROAD;
      this.networkVersion++;
    }
  }

  linked(a, b, type) { return a.links.some((l) => l.to === b.id && l.type === type); }

  topCities(n, min = 0) {
    return [...this.settlements].filter((s) => s.pop >= min).sort((a, b) => b.pop - a.pop).slice(0, n);
  }

  bestPair(cities, type, maxDist, minDist = 6) {
    let best = null, bestScore = 0;
    for (let i = 0; i < cities.length; i++) {
      for (let j = i + 1; j < cities.length; j++) {
        const a = cities[i], b = cities[j];
        const d = this.dist(a, b);
        if (d > maxDist || d < minDist || this.linked(a, b, type)) continue;
        const key = type === ROAD.RAIL ? 'rail' : 'highway';
        const bonus = !a[key] || !b[key] ? 1.6 : 1;
        const score = (Math.sqrt(a.pop * b.pop) * bonus) / Math.pow(d, 1.25);
        if (score > bestScore) { bestScore = score; best = [a, b]; }
      }
    }
    return best;
  }

  buildRailroads() {
    if (this.year < 1835) return;
    const rails = this.roads.filter((r) => r.type === ROAD.RAIL).length;
    if (!this.flags.firstRail) {
      const pair = this.bestPair(this.topCities(12, 3000), ROAD.RAIL, 60);
      if (!pair) return;
      const path = findPath(this.world, pair[0].cell, pair[1].cell, this.railCost, 0.3);
      if (!path) return;
      this.addLink(pair[0], pair[1], ROAD.RAIL, path);
      this.flags.firstRail = this.year;
      this.log('infra', `The first railroad opens between ${pair[0].name} and ${pair[1].name}.`, pair[0].id);
      return;
    }
    if (!this.flags.transcon && this.year >= 1858) {
      const big = this.topCities(40, 2000);
      const east = big.reduce((m, s) => (s.x > m.x ? s : m), big[0]);
      const west = big.reduce((m, s) => (s.x < m.x ? s : m), big[0]);
      if (east && west && west.x < this.world.W * 0.42 && east.x > this.world.W * 0.6) {
        const path = findPath(this.world, east.cell, west.cell, this.railCost, 0.3);
        if (path) {
          this.addLink(east, west, ROAD.RAIL, path);
          this.flags.transcon = this.year;
          const km = Math.round(path.length * CELL_KM);
          this.log('milestone', `The transcontinental railroad is completed: ${km.toLocaleString('en-US')} km of track now link ${east.name} to ${west.name}.`, west.id);
          return;
        }
      }
    }
    if (rails >= 75) return;
    const n = this.year < 1900 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const pair = this.bestPair(this.topCities(30, 2500), ROAD.RAIL, 90);
      if (!pair) return;
      const path = findPath(this.world, pair[0].cell, pair[1].cell, this.railCost, 0.3);
      if (path) this.addLink(pair[0], pair[1], ROAD.RAIL, path);
    }
  }

  buildHighways() {
    if (this.year < 1956) return;
    if (!this.flags.highwayAct) {
      this.flags.highwayAct = this.year;
      this.log('infra', 'Congress passes the National Highway Act. Construction of a coast-to-coast highway network begins.');
    }
    const count = this.roads.filter((r) => r.type === ROAD.HIGHWAY).length;
    if (count >= 50) return;
    for (let k = 0; k < 2; k++) {
      const pair = this.bestPair(this.topCities(26), ROAD.HIGHWAY, 110);
      if (!pair) return;
      const path = findPath(this.world, pair[0].cell, pair[1].cell, this.highwayCost, 0.3);
      if (path) this.addLink(pair[0], pair[1], ROAD.HIGHWAY, path);
    }
  }

  // ---------- events ----------
  events(era) {
    const r = this.rng;
    const S = this.settlements;
    const pickCity = (min, filter = () => true) => r.weighted(S.filter((s) => s.pop >= min && filter(s)), (s) => Math.sqrt(s.pop));

    if (era !== 'colonial' && r.chance(0.025)) {
      const c = pickCity(5000);
      if (c) {
        const loss = r.range(0.05, 0.13);
        c.pop *= 1 - loss;
        this.log('disaster', `An epidemic sweeps through ${c.name}; ${Math.round(loss * 100)}% of residents die or flee.`, c.id);
      }
    }
    if (r.chance(0.012)) {
      const c = pickCity(20000);
      if (c) { c.pop *= 0.96; c.tags.add('rebuilt'); this.log('disaster', `The Great Fire of ${c.name} destroys thousands of buildings. The city rebuilds in brick and stone.`, c.id); }
    }
    if (r.chance(0.018)) {
      const c = pickCity(3000, (s) => s.river);
      if (c) { c.pop *= r.range(0.95, 0.98); this.log('disaster', `The river floods ${c.name}, submerging its lower districts.`, c.id); }
    }
    if (!this.flags.gold && (era === 'expansion' || era === 'industrial') && this.year >= 1840 && this.year <= 1895 && r.chance(0.07)) {
      this.goldRush();
    }
    if (era === 'industrial' && (this.flags.oil || 0) < 3 && r.chance(0.03)) {
      const c = pickCity(800, (s) => !s.tags.has('oil') && [BIOME.STEPPE, BIOME.GRASS, BIOME.DESERT].includes(this.world.biome[s.cell]));
      if (c) { c.tags.add('oil'); this.flags.oil = (this.flags.oil || 0) + 1; this.log('economy', `Oil is struck near ${c.name}. Derricks rise across the plains.`, c.id); }
    }
    if ((era === 'industrial' || era === 'modern') && r.chance(0.12)) {
      const c = pickCity(60000, (s) => s.coastal && !s.tags.has('port'));
      if (c) { c.tags.add('port'); this.log('economy', `The deep-water Port of ${c.name} opens to ocean shipping.`, c.id); }
    }
    if (era !== 'colonial' && r.chance(0.07)) {
      const c = pickCity(100000, (s) => !s.tags.has('university'));
      if (c) { c.tags.add('university'); this.log('culture', `The University of ${c.name} is founded.`, c.id); }
    }
  }

  goldRush() {
    const w = this.world;
    let best = -1, bestOre = 0.55;
    for (let k = 0; k < 3000; k++) {
      const i = this.rng.int(0, w.N - 1);
      if (w.isWater(i) || w.cost[i] > 7 || w.ore[i] <= bestOre) continue;
      const [x, y] = this.xy(i);
      if (this.nearestSettlementDist(x, y) < 10) continue;
      best = i; bestOre = w.ore[i];
    }
    if (best < 0) return;
    const [x, y] = this.xy(best);
    let near = null, nd = Infinity;
    for (const s of this.settlements) { const d = Math.hypot(s.x - x, s.y - y); if (d < nd) { nd = d; near = s; } }
    const path = near && findPath(w, near.cell, best, this.roadCost);
    if (!path) return;
    const s = this.createSettlement(best, 2500, near, { mining: true });
    s.base = Math.max(s.base, 4000);
    s.boomUntil = this.year + 25;
    s.tags.add('gold');
    this.addLink(near, s, ROAD.TRAIL, path);
    this.flags.gold = this.year;
    this.log('milestone', `Gold is discovered in the mountains. Fortune seekers pour into the new camp of ${s.name}.`, s.id);
  }

  milestones() {
    const pop = this.totalPop();
    for (const m of [1e6, 1e7, 5e7, 1e8, 2e8]) {
      if (pop >= m && !this.flags.milestones.has(m)) {
        this.flags.milestones.add(m);
        this.log('milestone', `The national population passes ${formatPop(m)}.`);
      }
    }
    for (const m of [1e5, 1e6, 5e6]) {
      if (this.flags.cityMilestones.has(m)) continue;
      const c = this.settlements.find((s) => s.pop >= m);
      if (c) {
        this.flags.cityMilestones.add(m);
        this.log('milestone', `${c.name} becomes the first city to reach ${formatPop(m)} inhabitants.`, c.id);
      }
    }
    if (this.year % 10 === 0) {
      const states = this.states.filter((s) => s.status === 'State').length;
      this.log('census', `Census of ${this.year}: ${formatPop(pop)} people in ${this.settlements.length} settlements${this.nation.independent ? `, ${states} states` : ''}.`);
    }
  }

  // ---------- territory ----------
  updateTerritory() {
    const w = this.world;
    const N = w.N;
    const key = new Float32Array(N).fill(Infinity);
    const owner = this.owner;
    owner.fill(-1);
    const heap = new MinHeap();
    const budget = this.settlements.map((s) => 3 + 2.2 * Math.pow(Math.log10(s.pop + 1), 1.5));
    for (const s of this.settlements) {
      key[s.cell] = 0;
      owner[s.cell] = s.id;
      heap.push(s.cell, 0);
    }
    while (heap.size) {
      const k0 = heap.peekKey();
      const c = heap.pop();
      if (k0 > key[c]) continue;
      const o = owner[c];
      const bud = budget[o];
      const cx = c % w.W, cy = (c / w.W) | 0;
      for (let d = 0; d < 8; d++) {
        const x2 = cx + N8[d][0], y2 = cy + N8[d][1];
        if (x2 < 0 || y2 < 0 || x2 >= w.W || y2 >= w.H) continue;
        const nb = y2 * w.W + x2;
        const cost = w.cost[nb];
        if (!Number.isFinite(cost)) continue;
        const nk = key[c] + (Math.min(cost, 6) * (d < 4 ? 1 : 1.4142)) / bud;
        if (nk > 1 || nk >= key[nb]) continue;
        key[nb] = nk;
        owner[nb] = o;
        heap.push(nb, nk);
      }
    }
    this.territoryVersion++;
  }

  // ---------- main loop ----------
  step() {
    if (this.done) return;
    this.year++;
    this.foundedThisYear = 0;
    const era = this.era();
    const P = ERA[era];

    this.grow(era);
    const lambda = P.found * (era === 'colonial' ? 1 : Math.min(1.5, 0.4 + this.settlements.length / 40));
    let attempts = Math.floor(lambda) + (this.rng.chance(lambda % 1) ? 1 : 0);
    while (attempts-- > 0) this.tryFound(era);

    this.organizeStates(era);
    this.declareIndependence();
    this.admitStates(this.era());
    this.upgradeRoads(era);
    if (era === 'industrial' || era === 'modern') this.buildRailroads();
    if (era === 'modern' || era === 'future') this.buildHighways();
    if (era === 'future') this.advanceFuture();
    this.events(era);
    this.milestones();

    if (this.foundedThisYear > 0 || this.year % 3 === 0) this.updateTerritory();
    this.record();

    if (this.year >= END_YEAR) {
      this.done = true;
      const pop = this.totalPop();
      const top = this.topCities(1)[0];
      this.log('nation', `The ${this.nation.name} enters ${END_YEAR} with ${formatPop(pop)} people in ${this.states.length} states and territories. ${top.name} is its largest city.`, top.id);
    }
  }


  // ---------- the future (2026-2040) ----------
  // Extrapolated, not historical: each milestone is placed in a plausible
  // window and happens when the nation is ready for it.
  planFuture() {
    const r = this.rng;
    const at = (a, b) => r.int(a, b);
    return {
      autonomous: at(2026, 2028), maglev: at(2028, 2031), air: at(2029, 2031),
      fusion: at(2031, 2034), spaceport: at(2030, 2033), seaWall: at(2032, 2035),
      smart: at(2033, 2035), arcology: at(2035, 2037), lunar: at(2037, 2039),
      ubi: at(2034, 2038),
    };
  }

  advanceFuture() {
    const y = this.year, F = this.future, T = this.tech;
    const pop = this.totalPop();
    T.ai = 1 / (1 + Math.exp(-(y - 2031.5) / 2.2));
    T.robots = pop * 0.12 * Math.pow(T.ai, 1.4);
    T.autonomous = Math.min(0.92, Math.max(0, (y - F.autonomous) * 0.075));
    for (const m of [1e6, 1e7, 2.5e7]) {
      if (T.robots >= m && !this.flags.milestones.has('robots' + m)) {
        this.flags.milestones.add('robots' + m);
        this.log('future', m === 1e6
          ? 'One million general-purpose robots are now at work in factories, warehouses and hospitals.'
          : `The national robot workforce passes ${formatPop(m)}. Most freight is now handled without a human on board.`);
      }
    }
    if (T.ai >= 0.5 && !this.flags.ai50) {
      this.flags.ai50 = y;
      this.log('future', 'For the first time, a majority of working hours involve an AI system. A national AI charter sets rules for accountability and safety.');
    }
    const top = this.topCities(14);
    if (y === F.autonomous) {
      const [a, b] = top;
      this.log('future', `The first fully autonomous freight corridor opens between ${a.name} and ${b.name}. Trucks run day and night without drivers.`, a.id);
    }
    if (y >= F.maglev && (this.flags.maglev || 0) < 4) this.buildMaglev(top);
    if (y >= F.air) this.buildAirRoutes(this.topCities(22));
    if (y === F.fusion) {
      const c = top[this.rng.int(0, 4)];
      c.tags.add('fusion');
      this.log('future', `The first commercial fusion power plant comes online outside ${c.name}. Electricity prices begin to fall nationwide.`, c.id);
    }
    if (y === F.spaceport) {
      const coast = this.settlements.filter((s) => s.coastal && s.pop > 20000);
      const c = coast.reduce((m, s) => (s.y > m.y ? s : m), coast[0]);
      if (c) {
        c.tags.add('spaceport');
        this.log('future', `${c.name} Spaceport hosts its first commercial orbital launch. Reusable rockets now fly every week.`, c.id);
      }
    }
    if (y === F.seaWall) this.seaLevelRise();
    if (y === F.smart) {
      for (const c of top.slice(0, 6)) c.tags.add('smart');
      this.log('future', `${top.slice(0, 6).map((c) => c.name).join(', ')} switch to city-wide operating systems that run traffic, energy and water in real time.`, top[0].id);
    }
    if (y === F.ubi) {
      this.log('future', 'With productivity soaring and routine jobs automated, Congress passes the Automation Dividend, a basic income funded by robot output.');
    }
    if (y === F.arcology) {
      const c = top[0];
      c.tags.add('arcology');
      this.log('future', `Construction finishes on the ${c.name} Arcology, a 1.2 km vertical city housing 400,000 people.`, c.id);
    }
    if (y === F.lunar) {
      const sp = this.settlements.find((s) => s.tags.has('spaceport'));
      this.log('future', `A permanent crew of 40 settles at the nation's first lunar base, resupplied from ${sp ? sp.name : 'the national spaceport'}.`, sp ? sp.id : -1);
    }
  }

  buildMaglev(top) {
    const n0 = this.flags.maglev || 0;
    let pair;
    if (n0 === 1) {
      // second line: a transcontinental maglev from the largest eastern city to the far west
      const big = this.topCities(40, 50000);
      const east = top[0], west = big.reduce((m, s) => (s.x < m.x ? s : m), big[0]);
      if (west && east.x - west.x > 40) pair = [east, west];
    }
    pair = pair || this.bestPair(top.slice(0, 10), ROAD.MAGLEV, 160, 30);
    if (!pair) return;
    const cost = (i) => {
      const w = this.world;
      if (w.isWater(i)) return Infinity;
      const b = w.biome[i];
      return b === BIOME.SNOW ? 5 : b === BIOME.MOUNTAIN ? 2.2 : 1; // tunnels and viaducts
    };
    const path = findPath(this.world, pair[0].cell, pair[1].cell, cost, 0.5);
    if (!path) return;
    this.addLink(pair[0], pair[1], ROAD.MAGLEV, path);
    const n = (this.flags.maglev = (this.flags.maglev || 0) + 1);
    const km = Math.round(path.length * CELL_KM);
    const mins = Math.round((km / 1000) * 60);
    const hours = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} minutes`;
    this.log('future', n === 1
      ? `The ${pair[0].name}–${pair[1].name} maglev opens: ${km.toLocaleString('en-US')} km at 1,000 km/h, a trip of ${hours}.`
      : n === 2 ? `The transcontinental maglev opens: ${pair[0].name} to ${pair[1].name}, ${km.toLocaleString('en-US')} km coast to coast in ${hours}.`
      : `A new maglev line links ${pair[0].name} and ${pair[1].name}.`, pair[0].id);
  }

  buildAirRoutes(top) {
    const existing = this.roads.filter((r) => r.type === ROAD.AIR).length;
    if (existing >= 24) return;
    for (let k = 0; k < 3; k++) {
      let best = null, bs = 0;
      for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
        const a = top[i], b = top[j], d = this.dist(a, b);
        if (d > 140 || d < 10 || this.linked(a, b, ROAD.AIR)) continue;
        const sc = Math.sqrt(a.pop * b.pop) / Math.pow(d, 0.6);
        if (sc > bs) { bs = sc; best = [a, b]; }
      }
      if (!best) return;
      this.addLink(best[0], best[1], ROAD.AIR, [best[0].cell, best[1].cell]);
      if (!this.flags.airFirst) {
        this.flags.airFirst = this.year;
        this.log('future', `Electric air taxis begin commercial service between ${best[0].name} and ${best[1].name}. The flying car has finally arrived.`, best[0].id);
      }
    }
  }

  seaLevelRise() {
    const w = this.world;
    const protectedCells = new Set(this.settlements.map((s) => s.cell));
    let lost = 0;
    for (let i = 0; i < w.N; i++) {
      if (w.biome[i] !== BIOME.BEACH || w.elev[i] > 0.006 || protectedCells.has(i)) continue;
      w.biome[i] = BIOME.OCEAN;
      w.elev[i] = -0.01;
      w.cost[i] = Infinity;
      lost++;
    }
    this.tech.seaLevel = 0.6;
    this.worldVersion++;
    const ports = this.settlements.filter((s) => s.coastal).sort((a, b) => b.pop - a.pop).slice(0, 3);
    this.log('future', `Rising seas swallow ${(lost * CELL_KM * CELL_KM).toLocaleString('en-US')} km² of low coastline. Sea walls are raised around ${ports.map((p) => p.name).join(', ')}.`, ports[0] ? ports[0].id : -1);
  }

  runTo(year) { while (!this.done && this.year < year) this.step(); }

  record() {
    const pop = this.totalPop();
    const era = this.era();
    let perCap = ERA[era].perCap;
    if (era === 'industrial') perCap += (this.year - 1840) * 60;
    if (era === 'modern') perCap += (this.year - 1950) * 600;
    if (era === 'future') perCap += (this.year - 2026) * 2500 * (1 + this.tech.ai);
    this.history.push({
      year: this.year,
      pop,
      cities: this.settlements.length,
      states: this.states.filter((s) => s.status === 'State').length,
      gdp: pop * perCap,
      ai: this.tech.ai,
      robots: this.tech.robots,
    });
  }

  networkKm() {
    let road = 0, rail = 0, hw = 0, maglev = 0, air = 0;
    for (const r of this.roads) {
      const km = r.path.length * CELL_KM;
      if (r.type === ROAD.AIR) { const a = this.settlements[r.a], b = this.settlements[r.b]; air += this.dist(a, b) * CELL_KM; }
      else if (r.type === ROAD.MAGLEV) maglev += km;
      else if (r.type === ROAD.RAIL) rail += km; else if (r.type === ROAD.HIGHWAY) hw += km; else road += km;
    }
    return { road, rail, highway: hw, maglev, air };
  }

  summary() {
    return {
      seed: this.seedStr,
      year: this.year,
      nation: this.nation.name,
      population: Math.round(this.totalPop()),
      settlements: this.settlements.length,
      states: this.states.length,
      roads: this.roads.length,
      largest: this.topCities(5).map((s) => ({ name: s.name, pop: Math.round(s.pop) })),
    };
  }
}

export function formatPop(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' billion';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0+$/, '') + ' million';
  if (n >= 1e4) return Math.round(n / 1000).toLocaleString('en-US') + ',000';
  return Math.round(n).toLocaleString('en-US');
}

export function formatMoney(n) {
  if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  return '$' + Math.round(n).toLocaleString('en-US');
}
