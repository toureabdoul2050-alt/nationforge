import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, BIOME } from '../src/world.js';
import { seedFromString } from '../src/rng.js';

const world = generateWorld(seedFromString('test-world'), 160, 100);

test('generates both land and sea', () => {
  let land = 0, sea = 0;
  for (let i = 0; i < world.N; i++) (world.isWater(i) ? sea++ : land++);
  assert.ok(land > world.N * 0.2, `too little land: ${land}`);
  assert.ok(sea > world.N * 0.2, `too little sea: ${sea}`);
});

test('every land cell drains to the sea or the map edge', () => {
  const { W, H, down, elev } = world;
  for (let i = 0; i < world.N; i += 7) {
    if (elev[i] <= 0) continue;
    let c = i, steps = 0;
    while (c >= 0 && elev[c] > 0 && steps < world.N) {
      const x = c % W, y = (c / W) | 0;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) break;
      c = down[c];
      steps++;
    }
    assert.ok(steps < world.N, `cycle in drainage from cell ${i}`);
  }
});

test('rivers only flow on land and lakes are not land', () => {
  for (let i = 0; i < world.N; i++) {
    if (world.river[i]) assert.ok(!world.isWater(i));
    if (world.biome[i] === BIOME.LAKE) assert.ok(!Number.isFinite(world.cost[i]));
  }
});

test('generation is deterministic', () => {
  const again = generateWorld(seedFromString('test-world'), 160, 100);
  assert.deepEqual(Array.from(again.biome), Array.from(world.biome));
});
