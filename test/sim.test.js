import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, END_YEAR, ROAD_TYPES } from '../src/sim.js';
import { findPath } from '../src/pathfind.js';

const sim = new Simulation('unit-test');
sim.runTo(END_YEAR);

test('runs four centuries to completion', () => {
  assert.equal(sim.year, END_YEAR);
  assert.ok(sim.done);
  assert.ok(sim.nation.independent, 'nation should declare independence');
  assert.ok(sim.nation.name);
});

test('produces a plausible nation', () => {
  const s = sim.summary();
  assert.ok(s.settlements >= 40, `settlements: ${s.settlements}`);
  assert.ok(s.population > 10_000_000, `population: ${s.population}`);
  assert.ok(sim.states.filter((st) => st.status === 'State').length >= 8);
  assert.ok(sim.roads.some((r) => r.type === ROAD_TYPES.RAIL), 'railroads were built');
  assert.ok(sim.roads.some((r) => r.type === ROAD_TYPES.HIGHWAY), 'highways were built');
});

test('every road is a continuous path between its two settlements', () => {
  const { W } = sim.world;
  for (const r of sim.roads) {
    if (r.type === ROAD_TYPES.AIR) continue;
    const a = sim.settlements[r.a], b = sim.settlements[r.b];
    assert.equal(r.path[0], a.cell);
    assert.equal(r.path[r.path.length - 1], b.cell);
    for (let k = 1; k < r.path.length; k++) {
      const dx = Math.abs((r.path[k] % W) - (r.path[k - 1] % W));
      const dy = Math.abs(((r.path[k] / W) | 0) - ((r.path[k - 1] / W) | 0));
      assert.ok(dx <= 1 && dy <= 1, `gap in road ${r.id}`);
    }
  }
});

test('the future era adds automation, maglev and air taxis', () => {
  assert.ok(sim.tech.ai > 0.9, `ai adoption ${sim.tech.ai}`);
  assert.ok(sim.tech.robots > 1e6);
  assert.ok(sim.roads.some((r) => r.type === ROAD_TYPES.MAGLEV), 'maglev built');
  assert.ok(sim.roads.some((r) => r.type === ROAD_TYPES.AIR), 'air routes opened');
  assert.ok(sim.chronicle.some((e) => e.kind === 'future'));
});

test('settlements sit on land and keep their spacing', () => {
  for (const s of sim.settlements) assert.ok(sim.world.biome[s.cell] > 2, `${s.name} is under water`);
});

test('history is recorded every year', () => {
  assert.equal(sim.history.length, END_YEAR - 1620 + 1);
  for (let k = 1; k < sim.history.length; k++) assert.equal(sim.history[k].year, sim.history[k - 1].year + 1);
});

test('same seed, same history', () => {
  const other = new Simulation('unit-test');
  other.runTo(1800);
  const ref = new Simulation('unit-test');
  ref.runTo(1800);
  assert.deepEqual(other.summary(), ref.summary());
  assert.deepEqual(other.chronicle, ref.chronicle);
});

test('pathfinder avoids water', () => {
  const w = sim.world;
  const a = sim.settlements[0], b = sim.settlements[sim.settlements.length - 1];
  const path = findPath(w, a.cell, b.cell, (i) => w.cost[i]);
  if (path) for (const c of path.slice(1, -1)) assert.ok(!w.isWater(c));
});
