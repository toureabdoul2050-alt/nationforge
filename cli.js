#!/usr/bin/env node
// Run a simulation in the terminal and print its chronicle.
//   node cli.js [seed] [--until 1900] [--all]
import { Simulation, END_YEAR, formatPop } from './src/sim.js';

const args = process.argv.slice(2);
const seed = args.find((a) => !a.startsWith('--')) || 'atlas';
const untilIdx = args.indexOf('--until');
const until = untilIdx >= 0 ? +args[untilIdx + 1] : END_YEAR;
const all = args.includes('--all');

const t0 = Date.now();
const sim = new Simulation(seed);
sim.runTo(until);

const keep = all ? () => true : (e) => ['nation', 'milestone', 'infra', 'state', 'future'].includes(e.kind);
console.log(`\nNATIONFORGE  ·  seed "${seed}"  ·  ${sim.year}\n`);
for (const e of sim.chronicle.filter(keep)) console.log(`  ${e.year}  ${e.text}`);
const s = sim.summary();
console.log(`\n  ${s.nation ?? 'The Colonies'}: ${formatPop(s.population)} people, ${s.settlements} settlements, ${sim.states.length} states and territories.`);
console.log('  Largest cities: ' + s.largest.map((c) => `${c.name} (${formatPop(c.pop)})`).join(', '));
console.log(`  Simulated ${sim.year - 1620} years in ${Date.now() - t0} ms.\n`);
