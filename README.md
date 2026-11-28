<h1 align="center">Nationforge</h1>

<p align="center">
  <b>Generate a continent. Watch a nation build itself on it, from the first colony in 1620 to an automated, spacefaring federation in 2040.</b>
</p>

<p align="center">
  <a href="https://toureabdoul2050-alt.github.io/nationforge/"><img src="https://img.shields.io/badge/Live_demo-open_in_browser-22d3ee?style=for-the-badge" alt="Live demo"></a>
  <a href="https://github.com/toureabdoul2050-alt/nationforge/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/toureabdoul2050-alt/nationforge/ci.yml?branch=main&style=for-the-badge&label=tests" alt="Tests"></a>
  <img src="https://img.shields.io/badge/dependencies-0-111827?style=for-the-badge" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/license-MIT-111827?style=for-the-badge" alt="MIT license">
</p>

<p align="center">
  <img src="docs/timelapse.gif" alt="Four centuries of a simulated nation" width="100%">
</p>

Nationforge is a procedural world generator and a historical simulation that runs entirely in the browser. Every seed produces a new continent with mountain ranges, rain shadows, river systems and lakes, and then plays out 420 years of history on it: colonies on the coast, a declaration of independence, a westward frontier, territories admitted as states, a gold rush, a transcontinental railroad and a national highway network. Past 2025 the simulation keeps going into an extrapolated future: autonomous freight, maglev lines, electric air taxis, a robot workforce, fusion power, a spaceport, rising seas and a lunar base. Everything is written into a chronicle.

Nothing is scripted. Cities appear where the land, the water and the existing network make them viable, and history is a consequence of geography.

<p align="center">
  <img src="docs/app.png" alt="Nationforge interface" width="100%">
</p>

## Features

- **Continent generation.** Simplex noise with domain warping, two ridged mountain belts, latitude and altitude temperature, a rain shadow behind the western range, and 13 biomes.
- **Real hydrology.** A priority-flood pass computes drainage for every cell, fills depressions into lakes, and accumulates flow so rivers merge, widen and always reach the sea.
- **Settlement model.** Logistic growth toward a carrying capacity built from local fertility, fresh water, coast access, technology era, network connectivity and agglomeration. Immigration arrives through the ports and flows to where there is room.
- **Frontier expansion.** Established towns send settlers to the best reachable site within an era-dependent range. Each new town is linked back by a trail found with A* over terrain cost.
- **Political geography.** Territory is a weighted Voronoi diagram over travel cost, so large cities claim more land and mountains form natural borders. Settlements group into colonies, then territories, then states once their population crosses a threshold.
- **Five eras of infrastructure.** Trails upgrade to roads, railroads link the largest city pairs (including a transcontinental line), a highway program connects the metropolitan areas, and the future era adds maglev lines and animated air-taxi corridors.
- **The Age of Automation (2026 to 2040).** An extrapolation of current trends: AI adoption follows a logistic curve, a robot workforce grows with it, freight goes driverless, the first maglev and the first air taxis open, fusion power comes online, a spaceport launches weekly, sea-level rise floods low coastline behind new sea walls, smart cities switch to real-time operating systems, an arcology rises, and a lunar base is founded. Each milestone has its own window and happens differently for every seed.
- **Events and a chronicle.** Epidemics, great fires, floods, a gold rush, oil strikes, new universities and deep-water ports, census results and population milestones, all written into a readable timeline.
- **Deterministic.** The same seed always produces the same world and the same history. The timeline slider rewinds by replaying from the seed, and any world can be shared by URL.
- **Interactive map.** Hover for terrain and ownership, click a city for its population, rank, capacity, connections and personal history, toggle layers, export the map as PNG.
- **Zero dependencies.** Plain ES modules and the Canvas 2D API. No build step, no framework, no server.

## Quick start

```bash
git clone https://github.com/toureabdoul2050-alt/nationforge.git
cd nationforge
python3 -m http.server 8080     # or: npx serve .
```

Open `http://localhost:8080`. A seed can be passed in the URL:

```
http://localhost:8080/#seed=meridian-1776&year=1900
```

ES modules do not load from `file://`, so the page needs any static server.

### Terminal mode

The simulation core has no browser dependency and runs in Node.js:

```bash
node cli.js atlas               # key events from 1620 to 2040
node cli.js atlas --until 1850  # stop early
node cli.js atlas --all         # every chronicle entry
```

```
NATIONFORGE  ·  seed "atlas"  ·  2040

  ...
  1956  Congress passes the National Highway Act. Construction of a coast-to-coast highway network begins.
  2028  The first fully autonomous freight corridor opens between Stan Bay and Penonford.
  2029  The transcontinental maglev opens: Stan Bay to Madbridge, 1,665 km coast to coast in 1 h 40 min.
  2030  Electric air taxis begin commercial service between Sheringfield and Fairenbridge.
  2033  The first commercial fusion power plant comes online outside Holbridge.
  2034  Rising seas swallow 87,300 km² of low coastline. Sea walls are raised around Stan Bay.
  2038  A permanent crew of 40 settles at the nation's first lunar base.
  ...
```

## How it works

<p align="center">
  <img src="docs/map-1776.png" alt="The colonies in 1776" width="49%">
  <img src="docs/map-2040.png" alt="The same continent in 2040" width="49%">
</p>

### 1. Terrain and climate (`src/world.js`)

| Step | Technique |
|---|---|
| Landmass | Superellipse mask, warped by fractal noise, blended with 6-octave fBm |
| Mountains | Two ridged-noise belts at randomized longitudes, a high western range and an older eastern one |
| Moisture | fBm field, maritime coasts, a humid east and a rain shadow east of the western range |
| Temperature | Latitude gradient minus altitude lapse, with noise |
| Drainage | Priority flood (Barnes et al.) gives every land cell a downstream neighbour and fills pits into lakes |
| Rivers | Flow accumulation in reverse topological order, thresholded relative to land area |
| Biomes | Elevation, temperature and moisture rules into 13 classes |
| Resources | Fertility, ore and travel cost per cell, plus box-filtered averages for site quality |

### 2. Simulation (`src/sim.js`)

Each call to `step()` advances one year:

1. **Growth.** `pop += r · pop · (1 − pop / capacity)`, where capacity combines site quality with an era multiplier that ramps smoothly through time, and bonuses for road links, rail and highway access, ports, oil, universities, capital status and city size.
2. **Immigration.** A yearly inflow, sized by era, is distributed in proportion to remaining capacity, weighted toward coastal and rail-connected cities.
3. **Founding.** A parent is picked in proportion to √population, damped by how crowded its surroundings are, so the frontier moves outward. Fifty candidate sites are scored and the best one is settled if a land route exists.
4. **Organization.** New settlements join their parent's colony or territory while within range. Unclaimed clusters become new territories, admitted as states above a population threshold.
5. **Infrastructure.** Trails become roads, then railroads and highways connect the city pairs with the highest gravity score `√(Pa · Pb) / d^1.25`, each routed with A* over its own cost surface.
6. **The future.** From 2026, a logistic AI-adoption curve drives the robot workforce, productivity and new infrastructure. Milestones (maglev, air taxis, fusion, spaceport, sea walls, smart cities, arcology, lunar base) are scheduled in plausible windows drawn from the seed and fire when the nation has the cities to support them.
7. **Events.** Disasters, discoveries and milestones are drawn from the seeded generator and written to the chronicle.
8. **Territory.** A multi-source Dijkstra expands from every settlement with a budget proportional to the logarithm of its population.

### 3. Rendering (`src/render.js`)

Relief and rivers are baked once per world. Territory and the transport network are re-baked only when the simulation increments its version counters. A frame is a few `drawImage` calls plus cities and labels, with collision-aware label placement.

## Project layout

```
index.html          app shell
style.css           interface styles
src/
  rng.js            seeded PRNG, simplex noise, binary heap
  world.js          continent, climate, hydrology, biomes
  pathfind.js       A* on an 8-connected grid
  names.js          geography-aware place names
  sim.js            the simulation
  render.js         canvas renderer
  app.js            UI, controls, playback, inspector
cli.js              terminal runner
test/               node:test suites
```

## Tests

```bash
node --test
```

The suite checks that terrain contains land and sea, that every land cell drains without cycles, that rivers stay on land, that generation and history are deterministic for a seed, that every road is a continuous path between its two settlements, and that a full run produces an independent nation with states, railroads and highways. CI runs it on Node 18, 20 and 22.

## Performance

A full 420-year run on a 320 × 200 grid (64,000 cells, up to 170 settlements and around 300 routed connections) takes a few seconds in Node.js. In the browser the simulation steps inside the animation loop under a per-frame time budget, so the interface stays responsive at any speed.

## Roadmap

- Elections and party maps by state
- Trade flows drawn along the network
- Larger worlds with a Web Worker simulation thread
- Climate events that shift farmland over time

## License

MIT
