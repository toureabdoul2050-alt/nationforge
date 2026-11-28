import { Simulation, START_YEAR, END_YEAR, ERA, formatPop, formatMoney } from './sim.js';
import { Renderer } from './render.js';
import { BIOME_INFO } from './world.js';

const $ = (id) => document.getElementById(id);
const canvas = $('map');
const renderer = new Renderer(canvas);

const SEED_WORDS = ['atlas', 'meridian', 'frontier', 'harbor', 'summit', 'prairie', 'liberty', 'cascade', 'granite', 'aurora', 'pioneer', 'delta', 'union', 'keystone', 'bayou', 'mesa'];

let sim = null;
let playing = false;
let speed = 6;
let acc = 0;
let last = performance.now();
let lastChronicle = -1;

function randomSeed() {
  const w = SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
  return `${w}-${Math.floor(Math.random() * 9000 + 1000)}`;
}

function busy(text) {
  $('overlayText').textContent = text;
  $('overlay').hidden = !text;
}

async function nextFrame() {
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

async function load(seed, year = START_YEAR) {
  setPlaying(false);
  busy('Generating continent…');
  await nextFrame();
  sim = new Simulation(seed);
  renderer.setSimulation(sim);
  renderer.selected = -1;
  $('seed').value = seed;
  history.replaceState(null, '', `#seed=${encodeURIComponent(seed)}${year > START_YEAR ? `&year=${year}` : ''}`);
  if (year > START_YEAR) await runTo(year, false);
  busy('');
  lastChronicle = -1;
  refresh(true);
}

async function runTo(year, keepPlaying = false) {
  while (!sim.done && sim.year < year) {
    const t0 = performance.now();
    while (!sim.done && sim.year < year && performance.now() - t0 < 40) sim.step();
    busy(`Simulating… ${sim.year}`);
    await nextFrame();
  }
  busy('');
  refresh(true);
  if (!keepPlaying) setPlaying(false);
}

function setPlaying(p) {
  playing = p && sim && !sim.done;
  $('play').textContent = playing ? 'Pause' : sim && sim.done ? 'Finished' : 'Play';
  $('play').disabled = !!(sim && sim.done);
}

// ---------- panel ----------
function refresh(full = false) {
  if (!sim) return;
  const h = sim.history[sim.history.length - 1];
  $('year').textContent = sim.year;
  $('era').textContent = ERA[sim.era()].label;
  $('nationName').textContent = sim.nation.name || 'The Colonies';
  $('sPop').textContent = formatPop(h.pop);
  $('sCities').textContent = sim.settlements.length;
  $('sStates').textContent = sim.nation.independent ? h.states : sim.states.length + ' colonies';
  $('sGdp').textContent = formatMoney(h.gdp);
  const km = sim.networkKm();
  $('sRoad').textContent = Math.round(km.road + km.highway).toLocaleString('en-US') + ' km';
  $('sRail').textContent = Math.round(km.rail + km.maglev).toLocaleString('en-US') + ' km';
  $('sAi').textContent = Math.round((h.ai || 0) * 100) + '%';
  $('sRobots').textContent = h.robots ? formatPop(h.robots) : '0';
  document.body.classList.toggle('era-future', sim.era() === 'future');
  $('timeline').value = sim.year;
  drawChart();
  renderChronicle(full);
  if (renderer.selected >= 0) renderInspector();
}

function renderChronicle(full) {
  const list = $('chronicle');
  if (full) { list.innerHTML = ''; lastChronicle = -1; }
  const items = sim.chronicle;
  const frag = document.createDocumentFragment();
  for (let k = lastChronicle + 1; k < items.length; k++) {
    const e = items[k];
    const li = document.createElement('li');
    li.className = e.kind + (e.at >= 0 ? ' link' : '');
    li.innerHTML = `<span class="y">${e.year}</span><span></span>`;
    li.lastChild.textContent = e.text;
    if (e.at >= 0) li.addEventListener('click', () => select(e.at));
    frag.prepend(li);
  }
  lastChronicle = items.length - 1;
  list.prepend(frag);
  while (list.children.length > 250) list.lastChild.remove();
}

function drawChart() {
  const c = $('chart');
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  const hist = sim.history;
  const maxPop = Math.max(...hist.map((h) => h.pop), 1);
  const x = (y) => ((y - START_YEAR) / (END_YEAR - START_YEAR)) * (W - 20) + 10;
  const y = (p) => H - 18 - (p / maxPop) * (H - 40);
  ctx.strokeStyle = '#1f2737';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#5b6578';
  ctx.font = '18px Inter, system-ui, sans-serif';
  for (const yr of [1700, 1800, 1900, 2000]) {
    ctx.beginPath(); ctx.moveTo(x(yr), 10); ctx.lineTo(x(yr), H - 18); ctx.stroke();
    ctx.fillText(yr, x(yr) + 4, H - 2);
  }
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(34,211,238,0.45)');
  grad.addColorStop(1, 'rgba(34,211,238,0)');
  ctx.beginPath();
  ctx.moveTo(x(hist[0].year), y(0));
  for (const h of hist) ctx.lineTo(x(h.year), y(h.pop));
  ctx.lineTo(x(hist[hist.length - 1].year), y(0));
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  hist.forEach((h, k) => (k ? ctx.lineTo(x(h.year), y(h.pop)) : ctx.moveTo(x(h.year), y(h.pop))));
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('Population · peak ' + formatPop(maxPop), 12, 26);
}

// ---------- inspector ----------
function select(id) {
  renderer.selected = id;
  renderInspector();
}

function renderInspector() {
  const el = $('inspector');
  const id = renderer.selected;
  if (id < 0 || !sim.settlements[id]) { el.hidden = true; return; }
  const s = sim.settlements[id];
  const st = sim.stateOf(s);
  const biome = BIOME_INFO[sim.world.biome[s.cell]].name;
  const rank = [...sim.settlements].sort((a, b) => b.pop - a.pop).indexOf(s) + 1;
  const tags = [];
  if (s.id === sim.nation.capital) tags.push('National capital');
  if (st && st.capital === s.id) tags.push(`${st.status} seat`);
  if (s.coastal) tags.push('Coastal');
  if (s.river) tags.push('River');
  if (s.rail) tags.push('Railroad');
  if (s.highway) tags.push('Highway');
  if (s.air) tags.push('Air taxi hub');
  for (const t of s.tags) if (!['capital', 'first'].includes(t)) tags.push(t[0].toUpperCase() + t.slice(1));
  el.hidden = false;
  el.innerHTML = `
    <button class="close" id="closeInsp">✕</button>
    <h3></h3>
    <div class="sub"></div>
    <div class="grid">
      <div><span>Population</span>${formatPop(s.pop)}</div>
      <div><span>Rank</span>#${rank} of ${sim.settlements.length}</div>
      <div><span>Founded</span>${s.founded}</div>
      <div><span>Terrain</span>${biome}</div>
      <div><span>Connections</span>${s.links.length}</div>
      <div><span>Capacity</span>${formatPop(sim.capacity(s))}</div>
    </div>
    <div class="tags">${tags.map((t) => `<span class="tag">${t}</span>`).join('')}</div>
    <ul></ul>`;
  el.querySelector('h3').textContent = s.name;
  el.querySelector('.sub').textContent = st ? `${st.status} of ${st.name}` : 'Unorganized frontier';
  const ul = el.querySelector('ul');
  const ev = s.events.slice(-8).reverse();
  if (!ev.length) ul.innerHTML = '<li>No recorded events yet.</li>';
  for (const e of ev) {
    const li = document.createElement('li');
    li.textContent = `${e.year}: ${e.text}`;
    ul.append(li);
  }
  $('closeInsp').onclick = () => { renderer.selected = -1; el.hidden = true; };
}

// ---------- map interaction ----------
function canvasPoint(ev) {
  const r = canvas.getBoundingClientRect();
  return [((ev.clientX - r.left) / r.width) * canvas.width, ((ev.clientY - r.top) / r.height) * canvas.height, ev.clientX - r.left, ev.clientY - r.top];
}

canvas.addEventListener('mousemove', (ev) => {
  if (!sim) return;
  const [px, py, cx, cy] = canvasPoint(ev);
  renderer.hover = renderer.pick(px, py);
  const w = sim.world;
  const gx = Math.floor(px / renderer.S), gy = Math.floor(py / renderer.S);
  if (gx < 0 || gy < 0 || gx >= w.W || gy >= w.H) return;
  const i = gy * w.W + gx;
  const tip = $('tooltip');
  let html;
  if (renderer.hover >= 0) {
    const s = sim.settlements[renderer.hover];
    const st = sim.stateOf(s);
    html = `<b>${s.name}</b><br>${formatPop(s.pop)} people<br><span class="dim">${st ? st.name : 'Frontier'} · founded ${s.founded}</span>`;
  } else {
    const o = sim.owner[i];
    const owner = o >= 0 ? sim.settlements[o] : null;
    const st = owner ? sim.stateOf(owner) : null;
    const elev = Math.round(Math.max(0, w.elev[i]) * 4200);
    html = `<b>${BIOME_INFO[w.biome[i]].name}</b>${w.isWater(i) ? '' : ` · ${elev.toLocaleString('en-US')} m`}<br><span class="dim">${owner ? `${st ? st.name : 'Frontier'} · near ${owner.name}` : 'Unclaimed land'}</span>`;
  }
  tip.innerHTML = html;
  tip.hidden = false;
  const fr = canvas.getBoundingClientRect();
  tip.style.left = Math.min(cx + 14, fr.width - 220) + 'px';
  tip.style.top = Math.min(cy + 14, fr.height - 70) + 'px';
  canvas.style.cursor = renderer.hover >= 0 ? 'pointer' : 'crosshair';
});
canvas.addEventListener('mouseleave', () => { $('tooltip').hidden = true; renderer.hover = -1; });
canvas.addEventListener('click', (ev) => {
  const [px, py] = canvasPoint(ev);
  const id = renderer.pick(px, py);
  renderer.selected = id;
  renderInspector();
});

// ---------- controls ----------
$('play').addEventListener('click', () => setPlaying(!playing));
$('speed').addEventListener('change', (e) => { speed = +e.target.value; });
$('toEnd').addEventListener('click', () => runTo(END_YEAR));
$('dice').addEventListener('click', () => load(randomSeed()));
$('seedForm').addEventListener('submit', (e) => { e.preventDefault(); load($('seed').value.trim() || randomSeed()); });
$('export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.download = `nationforge-${sim.seedStr}-${sim.year}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
});
document.querySelectorAll('[data-layer]').forEach((cb) => {
  cb.addEventListener('change', () => { renderer.layers[cb.dataset.layer] = cb.checked; });
});
const timeline = $('timeline');
timeline.disabled = false;
timeline.addEventListener('change', async () => {
  const target = +timeline.value;
  if (target > sim.year) await runTo(target);
  else await load(sim.seedStr, target); // deterministic replay from the seed
});
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
});

// ---------- loop ----------
function frame(t) {
  const dt = Math.min(0.25, (t - last) / 1000);
  last = t;
  if (playing && sim && !sim.done) {
    let stepped = 0;
    if (speed >= 999) {
      const t0 = performance.now();
      while (!sim.done && performance.now() - t0 < 14) { sim.step(); stepped++; }
    } else {
      acc += dt * speed;
      while (acc >= 1 && !sim.done && stepped < 40) { sim.step(); acc -= 1; stepped++; }
    }
    if (stepped) refresh();
    if (sim.done) setPlaying(false);
  }
  renderer.draw();
  requestAnimationFrame(frame);
}

// ---------- boot ----------
const params = new URLSearchParams(location.hash.slice(1));
const repo = document.querySelector('meta[name="repo"]');
if (repo) $('repoLink').href = repo.content;
load(params.get('seed') || randomSeed(), +(params.get('year') || START_YEAR)).then(() => {
  if (params.has('autoplay')) setPlaying(true);
});
requestAnimationFrame(frame);
window.nationforge = { get sim() { return sim; }, renderer, load, runTo };
