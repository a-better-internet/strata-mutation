// One-off local search for the factory tag table (SPEC §8). Prints a JSON table to embed in strata.html.
// Usage: node tests/tagsearch.mjs [seed]
const GROUPS = {
  Timbre: ['Dark', 'Warm', 'Bright', 'Glassy', 'Metallic', 'Vocal', 'Hollow'],
  Motion: ['Static', 'Slow Drift', 'Pulsing', 'Swelling', 'Evolving', 'Chaotic'],
  Texture: ['Smooth', 'Grainy', 'Airy', 'Noisy', 'Crystalline', 'Detuned'],
  Character: ['Cinematic', 'Ambient', 'Eerie', 'Nostalgic', 'Lush', 'Industrial'],
};
const CONTRA = [['Dark', 'Bright'], ['Static', 'Slow Drift'], ['Static', 'Pulsing'], ['Static', 'Swelling'], ['Static', 'Evolving'], ['Static', 'Chaotic'], ['Smooth', 'Noisy'], ['Smooth', 'Grainy']];
const ARCH = [
  ['wavetable,granular', 'Glassy Crystalline Bright Evolving Ambient Airy Slow Drift Cinematic'],
  ['wavetable', 'Warm Dark Smooth Lush Static Slow Drift Detuned Nostalgic'],
  ['fm,sample', 'Metallic Glassy Airy Eerie Evolving Crystalline Ambient Bright'],
  ['wavetable,sample', 'Vocal Eerie Swelling Airy Cinematic Hollow Dark'],
  ['granular', 'Grainy Noisy Airy Chaotic Ambient Eerie Evolving Dark'],
  ['fm,wavetable', 'Metallic Industrial Pulsing Noisy Dark Chaotic Cinematic'],
  ['wavetable,fm', 'Warm Nostalgic Swelling Smooth Lush Slow Drift Detuned'],
  ['sample', 'Airy Noisy Hollow Ambient Slow Drift Vocal Smooth'],
  ['granular,fm', 'Crystalline Glassy Bright Chaotic Grainy Eerie Evolving'],
  ['wavetable', 'Hollow Warm Vocal Static Nostalgic Smooth Pulsing'],
  ['sample,wavetable', 'Warm Nostalgic Detuned Slow Drift Lush Grainy'],
  ['wavetable,fm', 'Pulsing Hollow Cinematic Bright Lush Vocal'],
  ['granular,sample', 'Noisy Airy Static Ambient Dark Grainy Eerie'],
  ['fm', 'Industrial Metallic Chaotic Pulsing Noisy Dark Hollow'],
  ['granular,wavetable,sample', 'Vocal Lush Cinematic Evolving Airy Swelling Grainy'],
  ['fm,granular', 'Dark Cinematic Swelling Evolving Eerie Detuned Warm'],
];
const prefOf = (s) => { const out = new Set(); for (const g of Object.values(GROUPS)) for (const t of g) if ((' ' + s + ' ').includes(' ' + t + ' ')) out.add(t); return out; };
const groupOf = {}; for (const [g, ts] of Object.entries(GROUPS)) for (const t of ts) groupOf[t] = g;
const ALL = Object.values(GROUPS).flat();
const contra = (a, b) => CONTRA.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
const SRC_NAME = { wavetable: 'Wavetable', fm: 'FM', granular: 'Granular', sample: 'Sample' };
const srcTags = (modes) => { const m = modes.split(','); const s = m.map((x) => SRC_NAME[x]); if (m.length > 1) s.push('Hybrid'); return s; };
let seed = Number(process.argv[2] || 7);
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const N = 64;
const presets = [];
for (let i = 0; i < N; i++) {
  const a = Math.floor(i / 4); const pref = [...prefOf(ARCH[a][1])];
  presets.push({ a, src: srcTags(ARCH[a][0]), pref: new Set(pref), tags: [] });
}
function valid(tags) {
  const c = {}; for (const t of tags) c[groupOf[t]] = (c[groupOf[t]] || 0) + 1;
  if (Object.keys(GROUPS).some((g) => !c[g] || c[g] > 2)) return false;
  for (let i = 0; i < tags.length; i++) for (let j = i + 1; j < tags.length; j++) if (contra(tags[i], tags[j])) return false;
  return new Set(tags).size === tags.length;
}
// requirements
const reqs = [];
for (let i = 0; i < ALL.length; i++) for (let j = i + 1; j < ALL.length; j++) {
  const a = ALL[i], b = ALL[j];
  if (contra(a, b)) continue;
  reqs.push([a, b, groupOf[a] === groupOf[b] ? 1 : 3]);
}
for (const s of ['Wavetable', 'FM', 'Granular', 'Sample', 'Hybrid']) for (const t of ALL) reqs.push([s, t, 2]);
function cost() {
  let c = 0;
  for (const [a, b, n] of reqs) { let k = 0; for (const p of presets) { const all = p.all; if (all.has(a) && all.has(b)) k++; } if (k < n) c += (n - k) * 10; }
  for (const p of presets) for (const t of p.tags) if (!p.pref.has(t)) c += 1;
  return c;
}
const refresh = (p) => { p.all = new Set([...p.tags, ...p.src]); };
// init: random valid from prefs where possible
for (const p of presets) {
  for (let tries = 0; ; tries++) {
    const pool = tries < 200 ? [...p.pref, ...ALL] : ALL;
    const t = []; const g = Object.keys(GROUPS); const order = g.sort(() => rnd() - 0.5); const two = new Set(order.slice(0, 2));
    for (const gn of Object.keys(GROUPS)) { const cand = pool.filter((x) => groupOf[x] === gn); const k = two.has(gn) ? 2 : 1; while (t.filter((x) => groupOf[x] === gn).length < k) { const x = cand[Math.floor(rnd() * cand.length)]; if (!t.includes(x)) t.push(x); } }
    if (valid(t)) { p.tags = t; break; }
  }
  refresh(p);
}
let cur = cost(); let T = 20;
for (let it = 0; it < Number(process.env.ITERS || 120000) && cur > 0; it++) {
  const p = presets[Math.floor(rnd() * N)]; const old = p.tags.slice();
  const i = Math.floor(rnd() * 6); const nt = ALL[Math.floor(rnd() * ALL.length)];
  if (rnd() < 0.5) { p.tags[i] = nt; } else { const j = Math.floor(rnd() * 6); [p.tags[i], p.tags[j]] = [p.tags[j], nt]; }
  if (!valid(p.tags)) { p.tags = old; continue; }
  refresh(p); const c = cost();
  if (c <= cur || rnd() < Math.exp((cur - c) / T)) cur = c; else { p.tags = old; refresh(p); }
  T = Math.max(0.05, T * 0.9999);
}
const short = reqs.filter(([a, b, n]) => presets.filter((p) => p.all.has(a) && p.all.has(b)).length < n);
const offPref = presets.reduce((s, p) => s + p.tags.filter((t) => !p.pref.has(t)).length, 0);
console.error('cost', cur, 'short', short.length, 'offPref', offPref);
console.log(JSON.stringify(presets.map((p) => p.tags)));
