// Strata test suite: `node tests/run.mjs` (no dependencies). Extracts the pure core and DSP from strata.html.
// Covers the [auto] acceptance criteria in SPEC.md §9. Pass `--quick` to shorten the long DSP soak (A18).
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = fs.readFileSync(path.join(root, 'strata.html'), 'utf8');
const between = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b); if (i < 0 || j < 0) throw new Error('marker missing: ' + a); return html.slice(i, j + b.length); };
const ctx = vm.createContext({ console, Math, JSON, Date, Float32Array, Float64Array, Int32Array, Uint32Array, Array, Object, Set, Map, Promise, Error, Number, String, isFinite, parseInt });
vm.runInContext(between('/* == PURE CORE BEGIN == */', '/* == PURE CORE END == */'), ctx);
vm.runInContext(between('// == DSP BEGIN ==', '// == DSP END =='), ctx);
const C = ctx.STRATA_CORE, D = ctx.STRATA_DSP;
const QUICK = process.argv.includes('--quick');

let pass = 0, fail = 0; const failures = [];
function check(name, ok, detail) { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; failures.push(name); console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lib = C.buildFactory();
const allLocksOff = (p) => ({ locked: {}, layers: p.layers });
const rngT = C.mulberry32(424242); const rint = (n) => Math.floor(rngT() * n);
const others = (p) => C.filterLibrary(lib, [], p.id);
const contParams = C.SCHEMA.filter((e) => (e.kind === 'continuous' || e.kind === 'stepped') && e.mutable);
function dist(a, b, filter) { let s = 0, n = 0; for (const e of contParams) { if (filter && !filter(e)) continue; s += Math.abs(C.norm(e, a.params[e.id]) - C.norm(e, b.params[e.id])); n++; } return s / n; }
function l2ToCentroid(p, cen, filter) { let s = 0; for (const e of contParams) { if (filter && !filter(e)) continue; const d = C.norm(e, p.params[e.id]) - cen[e.id]; s += d * d; } return Math.sqrt(s); }

console.log('Schema: ' + C.SCHEMA.length + ' params, ' + C.MODULES.length + ' lock cells, ' + lib.length + ' factory presets');

// ---------- A1 ----------
{
  let ok = true, detail = '';
  for (let i = 0; i < 200 && ok; i++) {
    const parent = lib[i % 64]; const T = others(parent);
    const { child } = C.mutate(parent, T, 0, 0, allLocksOff(parent), (i * 7919) >>> 0);
    if (!eq(child.params, parent.params) || !eq(child.locks, parent.locks) || !eq(child.layers, parent.layers)) { ok = false; detail = parent.name + ' seed ' + i; }
  }
  check('A1 m=0, r=0: child identical to parent (200 seeds × 64 parents)', ok, detail);
}
// ---------- A2 ----------
{
  let ok = true, detail = '', runsWithTransplant = 0;
  for (let run = 0; run < 10; run++) {
    const parent = lib[rint(64)]; const T = others(parent); const seed = 1000 + run;
    const { child, report } = C.mutate(parent, T, 1, 0, allLocksOff(parent), seed);
    if (report.transplanted.length) runsWithTransplant++;
    const primary = T[report.primaryIndex]; const cen = C.centroid(T, primary); const tgt = C.effectiveTarget(primary, cen, C.DEFAULT_FOCUS);
    for (const c of report.transplanted) for (const e of C.SCHEMA) if (C.channelOf(e.module) === c && e.mutable && (e.layer === 'main' || parent.layers[e.layer])) if (!eq(child.params[e.id], primary.params[e.id])) { ok = false; detail = 'transplant mismatch ' + e.id; }
    for (const e of C.SCHEMA) {
      if (C.channelOf(e.module) || !e.mutable || (e.kind !== 'continuous' && e.kind !== 'stepped')) continue;
      if (e.layer !== 'main' && !parent.layers[e.layer]) continue;
      if (C.isModuleInactive(parent, e.module) || report.swapped.includes(e.module)) continue;
      const A = C.norm(e, parent.params[e.id]), v = C.norm(e, child.params[e.id]), t = tgt[e.id];
      const tol = 0.25 * Math.abs(A - t) + 1e-6 + (e.kind === 'stepped' ? (0.5 * (e.step || 1)) / (e.max - e.min) : 0);
      if (Math.abs(v - t) > tol) { ok = false; detail = e.id + ' |v-T*|=' + Math.abs(v - t).toFixed(4) + ' > ' + tol.toFixed(4); }
    }
  }
  check('A2 m=1, r=0: transplants equal primary; other params within jitter of T*', ok, detail);
  check('A2 ≥1 channel transplanted in ≥9/10 runs', runsWithTransplant >= 9, runsWithTransplant + '/10');
}
// ---------- A3 ----------
{
  let ok = true, detail = '';
  const lockedMods = ['chA.filter', 'chB.osc', 'fx.haze', 'chA.amp'];
  let p = C.deepClone(lib[0]); for (const m of lockedMods) p.locks[m] = true;
  const snap = (q) => JSON.stringify(lockedMods.map((m) => C.PARAMS_OF_MODULE[m].map((e) => q.params[e.id])));
  const before = snap(p);
  for (let i = 0; i < 50; i++) {
    const T = C.filterLibrary(lib, [], p.id); const locks = { locked: C.lockedSetOf(p), layers: { env: true, lfo: true, macro: true } };
    const { child } = C.mutate(p, T, 1, 1, locks, 5000 + i); p = C.safetyPass(child, locks.locked);
  }
  if (snap(p) !== before) { ok = false; detail = 'locked module changed'; }
  check('A3 locked modules byte-identical after 50 chained mutations at m=1, r=1 (incl. safety pass)', ok, detail);
}
// ---------- A4 / A6 / A10: history ----------
{
  const H = C.createHistory(); const base = C.deepClone(lib[0]); base.name = 'Glass Tide';
  const root = C.histAddRoot(H, base);
  const T = others(base);
  const mk = (parentId, seed) => { const par = H.entries[parentId]; const { child, report } = C.mutate(par.patch, T, 0.5, 0.3, allLocksOff(par.patch), seed); return C.histAddChild(H, parentId, child, { seed, m: 0.5, r: 0.3, targetIds: report.targetIds, primaryId: report.primaryId }); };
  const m1 = mk(root.id, 1); const m2 = mk(m1.id, 2);
  const sib = mk(root.id, 3);
  check('A10 naming: Glass Tide → M1 → M2; sibling of M1 gets next free number', m1.name === 'Glass Tide M1' && m2.name === 'Glass Tide M2' && sib.name === 'Glass Tide M3', [m1.name, m2.name, sib.name].join(', '));
  C.histRename(H, m2.id, 'Ice Shelf'); const m2c = mk(m2.id, 4);
  check('A10 renamed entry becomes a new base', m2c.name === 'Ice Shelf M1', m2c.name);
  // A4 retry
  const size = Object.keys(H.entries).length; const leaf = m2c; const oldSeed = leaf.seed; const oldName = leaf.name; const parentBefore = JSON.stringify(H.entries[leaf.parentId].patch);
  const { child } = C.mutate(H.entries[leaf.parentId].patch, T, 0.5, 0.3, allLocksOff(base), 999);
  C.histRetry(H, leaf.id, child, { seed: 999, m: 0.5, r: 0.3 });
  check('A4 retry: size unchanged, name reused, seed changed, parent unchanged', Object.keys(H.entries).length === size && leaf.name === oldName && leaf.seed !== oldSeed && JSON.stringify(H.entries[leaf.parentId].patch) === parentBefore);
  check('A4 retry disabled without a mutation / with children / when starred', !C.histCanRetry(H, root.id) && !C.histCanRetry(H, m1.id) && (() => { sib.starred = true; const r = !C.histCanRetry(H, sib.id); sib.starred = false; return r; })());
  // A6 branching
  const H2 = C.createHistory(); let cur = C.histAddRoot(H2, base); const ids = [cur.id];
  for (let i = 0; i < 6; i++) { const { child } = C.mutate(cur.patch, T, 0.4, 0.2, allLocksOff(base), 50 + i); cur = C.histAddChild(H2, cur.id, child, { seed: 50 + i }); ids.push(cur.id); }
  const e3 = H2.entries[ids[2]]; const { child: c8 } = C.mutate(e3.patch, T, 0.4, 0.2, allLocksOff(base), 77); const e8 = C.histAddChild(H2, e3.id, c8, { seed: 77 });
  const branches = Object.values(H2.entries).filter((e) => C.histChildren(H2, e.id).length > 1).length;
  check('A6 branching: entry 8 has parent 3; the tree has a branch point', Object.keys(H2.entries).length === 8 && e8.parentId === ids[2] && branches === 1);
  // clear keeps starred
  H2.entries[ids[4]].starred = true; C.histClear(H2, false);
  check('Clear history keeps starred entries unless included', Object.keys(H2.entries).length === 1 && H2.entries[ids[4]] && H2.entries[ids[4]].parentId === null);
}
// ---------- A5 ----------
{
  let ok = true;
  for (let i = 0; i < 100 && ok; i++) {
    const parent = lib[i % 64]; const tags = [['Dark'], ['Airy', 'Ambient'], [], ['Granular']][i % 4]; const T = C.filterLibrary(lib, tags, parent.id); if (!T.length) continue;
    const m = rngT(), r = rngT(), seed = (rngT() * 4294967296) >>> 0; const locks = { locked: { chB: false, 'chA.filter': i % 3 === 0 }, layers: parent.layers };
    const a = C.mutate(parent, T, m, r, locks, seed, { focus: 0.35 }).child; const b = C.mutate(parent, C.filterLibrary(lib, tags, parent.id), m, r, locks, seed, { focus: 0.35 }).child;
    if (!eq(a, b)) ok = false;
  }
  check('A5 reproducibility: same inputs → deep-equal child (100 entries)', ok);
  const T = C.filterLibrary(lib, ['Dark'], 'x'); const h1 = C.targetsHash(T); const T2 = C.deepClone(T); T2[0].params['chA.amp.level'] = 0.1;
  check('A5 targetsHash detects a changed library', h1 === C.targetsHash(C.filterLibrary(lib, ['Dark'], 'x')) && h1 !== C.targetsHash(T2));
}
// ---------- A8 ----------
{
  const parent = lib.find((p) => p.tags.includes('Bright'));
  const T = C.filterLibrary(lib, ['Dark', 'Airy'], parent.id);
  let closer = 0;
  for (let i = 0; i < 10; i++) {
    const { child, report } = C.mutate(parent, T, 0.6, 0.3, allLocksOff(parent), 31337 + i, { focus: 0.35 });
    const cen = C.centroid(T, T[report.primaryIndex]);
    // audible params (active module + active mode block) that the parent must move on: |parent − centroid| ≥ 0.15 (SPEC A8)
    const f = (e) => !parent.locks[e.module] && (e.layer === 'main' || parent.layers[e.layer]) && !C.isModuleInactive(child, e.module) && C.isParamActive(child, e) && Math.abs(C.norm(e, parent.params[e.id]) - cen[e.id]) >= 0.15;
    if (l2ToCentroid(child, cen, f) < l2ToCentroid(parent, cen, f)) closer++;
  }
  check('A8 direction proxy: ≥8/10 children closer to the Dark+Airy centroid than a Bright parent (T=' + T.length + ')', closer >= 8, closer + '/10');
}
// ---------- A9 ----------
{
  const T = C.filterLibrary(lib, ['Dark', 'Airy'], null);
  const allHave = T.every((p) => p.tags.includes('Dark') && p.tags.includes('Airy'));
  const excl = C.filterLibrary(lib, ['Dark', 'Airy'], T[0].id);
  const empty = C.filterLibrary(lib, ['Dark', 'Bright'], null);
  check('A9 tag filter is AND, excludes current, contradictory tags give empty T, no tags = whole library', allHave && excl.length === T.length - 1 && !excl.some((p) => p.id === T[0].id) && empty.length === 0 && C.filterLibrary(lib, [], null).length === 64);
  const user = C.normalizePatch(Object.assign(C.deepClone(lib[5]), { id: 'u1' }));
  check('A9 user presets are included in the target set', C.filterLibrary(lib.concat([user]), lib[5].designerTags.slice(0, 1), null).some((p) => p.id === 'u1'));
}
// ---------- A11 / A12 ----------
{
  const means = [0.2, 0.5, 0.8].map((m) => { let s = 0; for (let i = 0; i < 50; i++) { const p = lib[i % 64]; s += dist(p, C.mutate(p, others(p), m, 0, allLocksOff(p), 7000 + i).child); } return s / 50; });
  check('A11 higher m ⇒ larger mean distance (m=.2/.5/.8: ' + means.map((x) => x.toFixed(3)).join(' / ') + ')', means[0] < means[1] && means[1] < means[2]);
  let s = 0, nonId = 0, modeFlips = 0;
  for (let i = 0; i < 50; i++) { const p = lib[i % 64]; const c = C.mutate(p, others(p), 0, 1, allLocksOff(p), 9000 + i).child; s += dist(p, c); if (!eq(c.params, p.params)) nonId++; for (const ch of 'ABC') if (c.params['ch' + ch + '.osc.mode'] !== p.params['ch' + ch + '.osc.mode']) modeFlips++; }
  check('A11 m=0, r=1 gives small non-identical variations (mean dist ' + (s / 50).toFixed(3) + ' < 0.15, ' + nonId + '/50 changed, ' + modeFlips + ' osc-mode flips)', s / 50 < 0.15 && nonId === 50 && modeFlips === 0);
  let tp = 0, tot = 0;
  for (let i = 0; i < 500; i++) { const p = lib[i % 64]; const { report } = C.mutate(p, others(p), 0.8, 0, allLocksOff(p), 20000 + i); tp += report.transplanted.length; tot += 3; }
  const exp = C.smoothstep(0.6, 0.95, 0.8);
  check('A12 transplant rate at m=0.8 ≈ ' + exp.toFixed(3) + ' (got ' + (tp / tot).toFixed(3) + ')', Math.abs(tp / tot - exp) <= 0.07);
}
// ---------- A13 ----------
{
  let ok = true;
  for (let i = 0; i < 30; i++) {
    const p = C.deepClone(lib[i % 64]); p.params['macro1.t1'] = 'chA.filter.cutoff'; p.params['macro1.d1'] = 0.5;
    const layers = { env: i % 2 === 0, lfo: i % 3 === 0, macro: false };
    const { child } = C.mutate(p, others(p), 0.5 + (i % 5) * 0.1, 0.5, { locked: {}, layers }, 400 + i);
    for (const e of C.SCHEMA) if (e.layer !== 'main' && !layers[e.layer] && !eq(child.params[e.id], p.params[e.id])) { ok = false; }
    if (child.params['macro1.t1'] !== 'chA.filter.cutoff' || child.params['macro1.d1'] !== 0.5) ok = false;
  }
  check('A13 excluded layers are byte-identical; MACRO default off; macro routings preserved', ok && C.newPatch().layers.macro === false);
}
// ---------- A14 ----------
{
  let ok = true, detail = '';
  for (let i = 0; i < 40; i++) {
    const p = lib[i % 64]; const mods = C.MODULES.filter((m) => !C.isModuleInactive(p, m)); const mod = mods[i % mods.length];
    const { child } = C.mutate(p, others(p), 0.9, 0.6, { locked: C.onlyModuleUnlocked(mod), layers: { env: true, lfo: false, macro: false } }, 600 + i);
    for (const e of C.SCHEMA) if (e.module !== mod && !eq(child.params[e.id], p.params[e.id])) { ok = false; detail = mod + ' changed ' + e.id; }
  }
  check('A14 Mutate Module changes only that module', ok, detail);
}
// ---------- A15 ----------
{
  let ok = true, detail = '';
  for (let i = 0; i < 40; i++) {
    const p = C.deepClone(lib[i % 64]); p.params['chC.amp.on'] = false; p.params['fx.chorus.on'] = false;
    const { child } = C.mutate(p, others(p), 0.55, 0.8, allLocksOff(p), 800 + i); // m < 0.6: no transplant
    for (const e of C.SCHEMA) {
      const gray = C.isModuleInactive(p, e.module); if (!gray) continue;
      if (C.switchOf(e.module) === e.id) continue; // the on/type switch stays mutable (SPEC §4)
      if (C.BY_ID[e.id].blockOf && child.params[C.BY_ID[e.id].blockOf] !== p.params[C.BY_ID[e.id].blockOf]) continue; // switched on and block swapped
      if (!eq(child.params[e.id], p.params[e.id])) { ok = false; detail = e.id; }
    }
  }
  check('A15 gray modules are untouched by the per-param pass (except their on/type switch)', ok, detail);
  const p = C.deepClone(lib[3]); p.locks['chB.filter'] = true; const back = C.normalizePatch(JSON.parse(JSON.stringify(p)));
  check('A15 lock state saves with presets', back.locks['chB.filter'] === true);
  let switched = 0; for (let i = 0; i < 200; i++) { const q = C.deepClone(lib[i % 64]); q.params['fx.chorus.on'] = false; const T = C.filterLibrary(lib, ['Lush'], q.id); if (C.mutate(q, T, 0.55, 0, allLocksOff(q), 3000 + i).child.params['fx.chorus.on']) switched++; }
  check('A15 a mutation can switch an inactive FX on (' + switched + '/200 toward Lush)', switched > 0);
}
// ---------- macro curves ----------
{
  const p = C.deepClone(lib[0]); p.params['macro1.t1'] = 'chA.filter.cutoff'; p.params['macro1.d1'] = 0.1; p.params['macro1.value'] = 0.5;
  const e = C.BY_ID['chA.filter.cutoff']; const base = C.norm(e, p.params['chA.filter.cutoff']);
  const at = (c) => { p.params['macro1.c1'] = c; return C.norm(e, C.applyMacros(p)['chA.filter.cutoff']) - base; };
  const lin = at(0), fast = at(0.8), slow = at(-0.8);
  p.params['macro1.value'] = 1; const ends = [0.8, -0.8, 0].map((c) => at(c).toFixed(6));
  check('Macro curves: linear at 0, fast start > linear > slow start at 50%, same end point at 100%', base + 0.1 <= 1 && Math.abs(lin - 0.05) < 1e-6 && fast > lin && lin > slow && new Set(ends).size === 1, [lin, fast, slow].map((x) => x.toFixed(3)).join(' / '));
  const q = C.normalizePatch({ name: 'old', params: { 'macro1.t1': 'chA.filter.cutoff', 'macro1.d1': 0.5 } });
  check('Older patches without the new params normalize to curve 0 and no velocity/key routing', q.params['macro1.c1'] === 0 && q.params['vel.dest1'] === 'none' && q.params['key.amt2'] === 0);
}
// ---------- A19 / A21 ----------
{
  let ok = true, idem = true, detail = '';
  for (const p of lib) { const s1 = C.safetyPass(p, {}); if (!eq(s1.params, p.params)) { ok = false; detail = p.name; } if (!eq(C.safetyPass(s1, {}).params, s1.params)) idem = false; }
  check('A19 all 64 factory presets pass the safety pass unchanged', ok, detail);
  const bad = C.deepClone(lib[0]); bad.params['chA.filter.type'] = 'lp24'; bad.params['chA.filter.res'] = 0.95; bad.params['chA.filter.cutoff'] = 30; bad.params['fx.delay.feedback'] = 0.99; bad.params['chA.osc.fm.feedback'] = 0.99;
  bad.params['chA.env.amp'] = { pts: [[0, 0, 0], [1, 1, 0], [1, 0, 0], [1, 0, 0]], sus: 2, loop: 1, mode: 'fwd' };
  const s = C.safetyPass(bad, {}); const e = s.params['chA.env.amp']; const t = C.curveTimes(e);
  check('A19 safety enforces 60 Hz floor, feedback caps, sustain ≥ 0.2, loop ≥ 20 ms; idempotent', idem && s.params['chA.filter.cutoff'] >= 60 && s.params['fx.delay.feedback'] <= 0.7 && s.params['chA.osc.fm.feedback'] <= 0.85 && e.pts[e.sus][1] >= 0.2 && t[e.sus] - t[e.loop] >= 0.02 && eq(C.safetyPass(s, {}).params, s.params));
  const heavy = C.deepClone(lib[16]); for (const c of 'ABC') { heavy.params['ch' + c + '.amp.on'] = true; heavy.params['ch' + c + '.osc.mode'] = 'granular'; heavy.params['ch' + c + '.osc.gr.density'] = 80; heavy.params['ch' + c + '.osc.gr.size'] = 500; }
  heavy.locks['chB.osc'] = true; const hs = C.safetyPass(heavy, { 'chB.osc': true }, 300);
  check('A21 CPU guard brings the patch within budget, touching only unlocked modules / maxVoices, and logs a note', C.estimateCost(hs) <= 300 && hs.params['chB.osc.gr.density'] === 80 && hs.params['chA.osc.gr.density'] < 80 && hs.meta.notes.some((n) => /CPU guard/.test(n)));
}
// ---------- A20 ----------
{
  const p = lib[0]; const T = others(p); let calls = 0;
  const r1 = await C.safeMutate(p, T, 0.5, 0.3, allLocksOff(p), 42, {}, async () => { calls++; return 0; });
  calls = 0; let n = 0; const r2 = await C.safeMutate(p, T, 0.5, 0.3, allLocksOff(p), 42, {}, async () => { calls++; return ++n < 3 ? 0 : 0.05; });
  check('A20 silent child ⇒ up to 3 re-rolls; after 4 failures returns null (parent stays loaded)', r1 === null && r2 && r2.report.attempts === 3 && r2.child.meta.normGain > 0);
}
// ---------- A28 ----------
{
  let ok = true, detail = '';
  const groups = C.DESCRIPTIVE_GROUPS; const tagsOf = (g) => C.TAG_GROUPS[g];
  for (const p of lib) {
    if (p.designerTags.length !== 6) { ok = false; detail = p.name + ' has ' + p.designerTags.length; }
    for (const g of groups) if (p.designerTags.filter((t) => C.TAG_GROUP_OF[t] === g).length > 2) { ok = false; detail = p.name + ' >2 in ' + g; }
    for (const a of p.designerTags) for (const b of p.designerTags) if (C.isContradiction(a, b)) { ok = false; detail = p.name + ' contradiction'; }
    if (!eq(p.tags.filter((t) => C.TAG_GROUP_OF[t] === 'Source').sort(), C.deriveSourceTags(p).sort())) { ok = false; detail = p.name + ' source tags'; }
  }
  check('A28 64 presets, 6 designer tags each (≤2 per group, no contradictions), correct Source tags', ok && lib.length === 64, detail);
  const count = (a, b) => lib.filter((p) => p.tags.includes(a) && p.tags.includes(b)).length;
  let cross = 0, crossBad = [], src = [], same = [];
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) for (const a of tagsOf(groups[i])) for (const b of tagsOf(groups[j])) { cross++; if (count(a, b) < 3) crossBad.push(a + '+' + b); }
  for (const s of C.TAG_GROUPS.Source) for (const g of groups) for (const t of tagsOf(g)) if (count(s, t) < 2) src.push(s + '+' + t);
  for (const g of groups) { const ts = tagsOf(g); for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) if (!C.isContradiction(ts[i], ts[j]) && count(ts[i], ts[j]) < 1) same.push(ts[i] + '+' + ts[j]); }
  check('A28 all ' + cross + ' cross-group pairs return ≥3', cross === 234 && !crossBad.length, crossBad.slice(0, 5).join(', '));
  check('A28 every Source × descriptive pair returns ≥2', !src.length, src.slice(0, 5).join(', '));
  check('A28 every compatible same-group pair returns ≥1', !same.length, same.slice(0, 5).join(', '));
}
// ---------- A29 ----------
{
  const ok = lib.every((p) => eq(C.normalizePatch(JSON.parse(JSON.stringify(p))).params, p.params));
  const weird = C.normalizePatch({ name: 'X', params: { 'chA.filter.cutoff': 1e9, 'nope.param': 3, 'chA.osc.mode': 'banana' }, designerTags: ['Dark', 'NotATag'] });
  check('A29 JSON round-trip of presets; unknown/missing ids normalized', ok && weird.params['chA.filter.cutoff'] === 18000 && !('nope.param' in weird.params) && weird.params['chA.osc.mode'] === 'wavetable' && eq(weird.designerTags, ['Dark']));
  const H = C.createHistory(); const r = C.histAddRoot(H, lib[0]); const { child } = C.mutate(lib[0], others(lib[0]), 0.5, 0.2, allLocksOff(lib[0]), 5); const c = C.histAddChild(H, r.id, child, { seed: 5 });
  const lin = JSON.parse(JSON.stringify(C.histLineage(H, c.id)));
  check('A29 history lineage exports and restores', lin.length === 2 && C.histRestore(lin).entries[c.id].parentId === r.id);
}
// ---------- DSP: A26, A33, A18 ----------
const SR = 48000;
const eng = new D.StrataEngine(SR, 1, C.dspSpec());
check('IMPL covers every option the schema offers to the DSP (lfo shapes, windows, tables, samples, destinations)', D.checkSpec(C.dspSpec()).length === 0, D.checkSpec(C.dspSpec()).join(', '));
check('Engine refuses a schema option it does not implement', (() => { const sp = C.dspSpec(); sp.options['lfo1.shape'] = sp.options['lfo1.shape'].concat(['zigzag']); try { new D.StrataEngine(SR, 1, sp); return false; } catch (e) { return /lfo1.shape=zigzag/.test(e.message); } })());
{ let ok = true; for (let U = 1; U <= 7; U++) for (const q of [1, 0.8, 0.6, 0.45, 0.3, 0.25]) { const keep = D.unisonKeep(U, q); const kept = []; for (let u = 0; u < U; u++) if (D.UNISON_ORDER[U][u] < keep) kept.push(U === 1 ? 0 : (2 * u) / (U - 1) - 1); const sum = kept.reduce((a, b) => a + b, 0); if (Math.abs(sum) > 1e-9 || kept.length !== keep) ok = false; }
  check('Unison thinning keeps a symmetric set (detune and pan centre unchanged) for every unison count and quality', ok); }
check("Single source: engine refuses to start without the schema spec; Haze ratios parsed from option text", (() => { try { new D.StrataEngine(SR, 1); return false; } catch (e) { return true; } })() && eq(D.hazeRatios("+12/+24"), [2, 2, 4]) && Math.abs(D.hazeRatios("+7")[0] - 1.4983) < 1e-4);
function renderPatch(p, holdSec, tailSec) { eng.reset(7); eng.setPatch(C.applyMacros(p), p.meta, 'hard'); return eng.renderChord([48, 55, 64], holdSec, tailSec, { vel: 0.8 }); }
const rmsOf = (L, R, a, b) => { let s = 0; for (let i = a; i < b; i++) s += L[i] * L[i] + R[i] * R[i]; return Math.sqrt(s / (2 * Math.max(1, b - a))); };
const finite = (L, R) => { for (let i = 0; i < L.length; i++) if (!isFinite(L[i]) || !isFinite(R[i])) return false; return true; };
{
  let ok = true, detail = '';
  const base = C.deepClone(lib[0]);
  const variants = [];
  for (const mode of C.OSC_MODES) variants.push(['osc ' + mode, (p) => { p.params['chA.osc.mode'] = mode; p.params['chB.amp.on'] = false; }]);
  for (const t of C.MOD_TYPES.slice(1)) variants.push(['mod ' + t, (p) => { p.params['chA.mod1.type'] = t; p.params['chA.mod1.mix'] = 1; }]);
  for (const t of C.FILTER_TYPES) variants.push(['filter ' + t, (p) => { p.params['chA.filter.type'] = t; }]);
  for (const f of C.FX_MODULES) variants.push(['fx ' + f, (p) => { for (const g of C.FX_MODULES) p.params['fx.' + g + '.on'] = g === f; p.params['fx.' + f + '.mix'] = 0.8; }]);
  for (const s of ['Air', 'Glass', 'Vocal', 'Breath', 'Table']) variants.push(['grain ' + s, (p) => { p.params['chA.osc.mode'] = 'granular'; p.params['chA.osc.gr.source'] = s; }]);
  for (const s of C.SAMPLES) variants.push(['sample ' + s, (p) => { p.params['chA.osc.mode'] = 'sample'; p.params['chA.osc.smp.source'] = s; }]);
  for (const [name, fn] of variants) {
    const p = C.deepClone(base); fn(p); const s = C.safetyPass(p, {});
    const { L, R } = renderPatch(s, 1.5, 0.2); const r = rmsOf(L, R, Math.round(0.5 * SR), Math.round(1.5 * SR));
    if (!finite(L, R) || !(r > 1e-4)) { ok = false; detail = name + ' rms ' + r; }
  }
  // high notes on granular / sample sources (grain reads must stay inside the source buffer)
  for (const src of ['Air', 'Glass', 'Vocal', 'Breath', 'Table']) for (const note of [96, 108]) {
    const p = C.deepClone(base); p.params['chA.osc.mode'] = 'granular'; p.params['chA.osc.gr.source'] = src; p.params['chA.osc.gr.size'] = 500; p.params['chA.osc.gr.reverse'] = 1; p.params['chA.osc.gr.pitchSpray'] = 12;
    const s = C.safetyPass(p, {}); eng.reset(7); eng.setPatch(C.applyMacros(s), s.meta, 'hard'); eng.nanResets = 0; const { L, R } = eng.renderChord([note], 1, 0.1);
    if (!finite(L, R) || eng.nanResets) { ok = false; detail = 'granular ' + src + ' note ' + note + ' NaN'; }
  }
  check('A26 every osc mode, modifier, filter, FX and source renders non-silent finite audio (' + variants.length + ' variants)', ok, detail);
}
{
  const p = lib[9]; const r1 = renderPatch(p, 1, 0.5); const a = Float32Array.from(r1.L); eng.noteOn(60, 1); const junk = new Float32Array(4800); eng.process(junk, junk.slice(), 4800); const r2 = renderPatch(p, 1, 0.5);
  check('A30 offline render is deterministic across repeated renders', a.every((x, i) => x === r2.L[i]));
}
{
  // velocity and key position as modulation sources (routed like an LFO)
  const p = C.deepClone(lib[0]); for (const c of 'BC') p.params['ch' + c + '.amp.on'] = false; p.params['chA.amp.vel'] = 0;
  const lvl = (note, vel) => { eng.reset(7); eng.bypassFx = true; eng.setPatch(C.applyMacros(p), p.meta, 'hard'); eng.noteOn(note, vel); const B = 4800, L = new Float32Array(B), R = new Float32Array(B); let sq = 0; for (let t = 0; t < SR; t += B) { eng.process(L, R, B); if (t >= SR / 2) for (let i = 0; i < B; i++) sq += L[i] * L[i]; } eng.bypassFx = false; return Math.sqrt(sq / (SR / 2)); };
  const flat = [lvl(60, 0.2), lvl(60, 1)];
  p.params['vel.dest1'] = 'A.level'; p.params['vel.amt1'] = -0.9; const velRouted = [lvl(60, 0.2), lvl(60, 1)];
  p.params['vel.dest1'] = 'none'; p.params['key.dest1'] = 'A.level'; p.params['key.amt1'] = -0.9; const keyRouted = [lvl(48, 0.8), lvl(72, 0.8)];
  check('Velocity source: with amp velocity sensitivity 0, routing velocity → level −0.9 makes hard notes quieter (' + velRouted.map((x) => x.toFixed(3)).join(' vs ') + ')', Math.abs(flat[0] - flat[1]) / flat[0] < 0.05 && velRouted[1] < 0.5 * velRouted[0]);
  check('Key-position source: key → level −0.9 makes C5 quieter than C3 (' + keyRouted.map((x) => x.toFixed(3)).join(' vs ') + ')', keyRouted[1] < 0.5 * keyRouted[0]);
}

// ---------- v0.2: B1 sync granulator, B2 drawn LFO, B3 breed ----------
{
  const base = C.deepClone(lib[0]); for (const c of 'BC') base.params['ch' + c + '.amp.on'] = false; base.params['chA.mod2.type'] = 'off';
  const run = (fn, note) => { const p = C.deepClone(base); fn(p.params); const s = C.safetyPass(p, {}); eng.reset(7); eng.bypassFx = true; eng.setPatch(C.applyMacros(s), s.meta, 'hard'); eng.nanResets = 0; const o = eng.renderChord([note || 60], 0.8, 0.05); eng.bypassFx = false; return o; };
  const sync = (a, b, mix) => (P) => { P['chA.mod1.type'] = 'sync'; P['chA.mod1.a'] = a; P['chA.mod1.b'] = b; P['chA.mod1.mix'] = mix; };
  let ok = true, detail = '';
  for (const note of [24, 60, 108]) for (const a of [0, 0.5, 1]) for (const b of [0, 0.5, 1]) { const { L, R } = run(sync(a, b, 1), note); const r = rmsOf(L, R, Math.round(0.2 * SR), Math.round(0.8 * SR));
    if (!finite(L, R) || !(r > 1e-4) || eng.nanResets) { ok = false; detail = 'note ' + note + ' grain ' + a + ' shift ' + b + ' rms ' + r; } }
  const off = run((P) => { P['chA.mod1.type'] = 'off'; }), zero = run(sync(0.5, 0.75, 0));
  let md = 0; for (let i = 0; i < off.L.length; i++) md = Math.max(md, Math.abs(off.L[i] - zero.L[i]));
  const bright = (o) => { let d = 0, e = 0; for (let i = Math.round(0.2 * SR) + 1; i < Math.round(0.8 * SR); i++) { d += (o.L[i] - o.L[i - 1]) ** 2; e += o.L[i] ** 2; } return Math.sqrt(d / e); };
  // averaged, normalized magnitude spectrum; L1 distance between two renders (0 = same spectrum, 2 = disjoint)
  const fft = D.makeFFT(4096); const spec = (o) => { const acc = new Float64Array(2048); for (let st = Math.round(0.2 * SR); st + 4096 < Math.round(0.8 * SR); st += 2048) { const re = new Float64Array(4096), im = new Float64Array(4096); for (let i = 0; i < 4096; i++) re[i] = o.L[st + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 4096)); fft.fwd(re, im); for (let k = 0; k < 2048; k++) acc[k] += Math.hypot(re[k], im[k]); } const t = acc.reduce((a, b) => a + b, 0); return acc.map((x) => x / t); };
  const sdist = (a, b) => { const x = spec(a), y = spec(b); let d = 0; for (let k = 0; k < x.length; k++) d += Math.abs(x[k] - y[k]); return d; };
  const gd = sdist(run(sync(0, 0.75, 1)), run(sync(1, 0.75, 1))), dry = sdist(run(sync(0, 0.75, 0)), run(sync(1, 0.75, 0)));
  const s0 = bright(run(sync(0.5, 0, 1))), s1 = bright(run(sync(0.5, 1, 1)));
  check('B1 sync granulator: notes 24–108 × grain × shift render finite non-silent audio; mix 0 equals off (max diff ' + md.toExponential(1) + '); grain length changes the spectrum (distance ' + gd.toFixed(2) + ', dry ' + dry.toFixed(2) + '), shift raises brightness (' + s0.toFixed(3) + ' → ' + s1.toFixed(3) + ')',
    ok && md < 1e-6 && gd > 0.15 && dry < 1e-9 && s1 > s0 * 1.3, detail);
}
{
  const steps = Array.from({ length: C.LFO_STEPS }, (_, i) => ((i * 7) % 11) / 5 - 1);
  const st = { a: 0, b: 0 }; let e0 = 0, e1 = 0, jump = 0, sineErr = 0, prev = null;
  for (let i = 0; i < C.LFO_STEPS; i++) { e0 = Math.max(e0, Math.abs(D.lfoValue(6, (i + 0.37) / C.LFO_STEPS, st, { steps, glide: 0 }) - steps[i]));
    e1 = Math.max(e1, Math.abs(D.lfoValue(6, i / C.LFO_STEPS, st, { steps, glide: 1 }) - steps[i]), Math.abs(D.lfoValue(6, (i + 0.5) / C.LFO_STEPS, st, { steps, glide: 1 }) - (steps[i] + steps[(i + 1) % C.LFO_STEPS]) / 2)); }
  const def = C.BY_ID['lfo1.steps'].def;
  for (let k = 0; k <= 2000; k++) { const ph = k / 2001; const v = D.lfoValue(6, ph, st, { steps, glide: 1 }); if (prev != null) jump = Math.max(jump, Math.abs(v - prev)); prev = v; sineErr = Math.max(sineErr, Math.abs(D.lfoValue(6, ph, st, { steps: def, glide: 1 }) - Math.sin(2 * Math.PI * ph))); }
  check('B2 drawn LFO follows its steps: glide 0 holds each step (err ' + e0.toExponential(1) + '), glide 1 passes through them smoothly (err ' + e1.toExponential(1) + ', max jump ' + jump.toFixed(3) + '); default shape ≈ sine (err ' + sineErr.toFixed(3) + ')', e0 < 1e-9 && e1 < 1e-9 && jump < 0.05 && sineErr < 0.05);
  const par = C.deepClone(lib[0]), tgt = C.deepClone(lib[1]);
  for (const p of [par, tgt]) p.params['lfo1.shape'] = 'drawn'; tgt.params['lfo1.steps'] = steps.slice();
  const lay = { env: true, lfo: true, macro: false };
  const child = (m, r, locked, layers, seed) => C.mutate(par, [tgt], m, r, { locked: locked || {}, layers: layers || lay }, seed || 5).child.params['lfo1.steps'];
  const ident = eq(child(0, 0), par.params['lfo1.steps']);
  let within = true; for (const seed of [1, 2, 3, 4]) { const c = child(1, 0, null, null, seed); for (let i = 0; i < c.length; i++) if (Math.abs(c[i] - steps[i]) > 0.25 * Math.abs(par.params['lfo1.steps'][i] - steps[i]) + 1e-4) within = false; }
  const lockedSame = eq(child(1, 1, { lfo1: true }), par.params['lfo1.steps']) && eq(child(1, 1, {}, { env: true, lfo: false, macro: false }), par.params['lfo1.steps']);
  const noisy = child(0.5, 1, null, null, 9); const inRange = noisy.length === 32 && noisy.every((x) => x >= -1 && x <= 1) && !eq(noisy, child(0.5, 0, null, null, 9));
  const bad = C.normalizePatch({ params: { 'lfo1.steps': [1, 2, 3], 'lfo2.steps': Array(32).fill(5).map((x, i) => (i === 3 ? NaN : i === 4 ? -9 : x)) } });
  const safe = bad.params['lfo1.steps'].length === 32 && eq(bad.params['lfo1.steps'], C.BY_ID['lfo1.steps'].def) && bad.params['lfo2.steps'][0] === 1 && bad.params['lfo2.steps'][3] === 0 && bad.params['lfo2.steps'][4] === -1;
  const old = C.normalizePatch({ params: {} }); const rt = C.normalizePatch(JSON.parse(JSON.stringify(tgt)));
  check('B2 drawn LFO mutation: m=0,r=0 identical; m=1,r=0 within jitter of the target; lock or LFO layer off leaves it byte-identical; noise stays in −1…1; sanitize, JSON round-trip and old patches', ident && within && lockedSame && inRange && safe && eq(old.params['lfo1.steps'], C.BY_ID['lfo1.steps'].def) && eq(rt.params['lfo1.steps'], steps),
    [ident, within, lockedSame, inRange, safe].join(','));
  const drawnPresets = lib.filter((p) => Object.keys(p.params).some((k) => /^lfo\d\.shape$/.test(k) && p.params[k] === 'drawn')).length, syncPresets = lib.filter((p) => Object.keys(p.params).some((k) => /mod\d\.type$/.test(k) && p.params[k] === 'sync')).length;
  check('Factory showcases: ' + syncPresets + ' presets use the sync granulator, ' + drawnPresets + ' a drawn LFO', syncPresets >= 2 && drawnPresets >= 2);
}
{
  const h = C.createHistory(); const cur = C.histAddRoot(h, lib[3]); const partner = C.histAddRoot(h, lib[20]);
  const T = C.breedTargets(partner); const locks = { locked: { 'chA.filter': true }, layers: { env: true, lfo: true, macro: false } };
  const a = C.mutate(cur.patch, T, 1, 0, locks, 77).child, b = C.mutate(cur.patch, T, 1, 0, locks, 77).child;
  let within = true, lockOk = true, n = 0;
  for (const e of C.SCHEMA) {
    if (e.kind !== 'continuous' || e.layer !== 'main' || !e.mutable) continue;
    if (e.module === 'chA.filter') { if (a.params[e.id] !== cur.patch.params[e.id]) lockOk = false; continue; }
    if (C.isModuleInactive(cur.patch, e.module)) continue; n++;
    const d = Math.abs(C.norm(e, a.params[e.id]) - C.norm(e, partner.patch.params[e.id])), d0 = Math.abs(C.norm(e, cur.patch.params[e.id]) - C.norm(e, partner.patch.params[e.id]));
    if (d > 0.25 * d0 + 1e-4) within = false;
  }
  const prov = { kind: 'breed', partnerId: partner.id, seed: 77, m: 1, r: 0, targetIds: [partner.id], targetsHash: C.targetsHash(T) };
  const e = C.histAddChild(h, cur.id, a, prov); const rt = C.histRetry(h, e.id, b, Object.assign({}, prov, { seed: 78 }));
  check('B3 breed: deterministic, every unlocked continuous param (' + n + ') within jitter of the partner at m=1, locks respected, entry stores kind breed + partnerId and keeps it on Retry',
    eq(a, b) && within && lockOk && e.kind === 'breed' && e.partnerId === partner.id && e.parentId === cur.id && rt.partnerId === partner.id && rt.seed === 78, [eq(a, b), within, lockOk, e.kind, e.partnerId].join(','));
}
{
  // A22/A23 proxy: render each scenario with and without the event (same seed) and look at how fast the difference appears.
  // A click puts most of the change into the first 32 samples (ratio ≈ 1); a ramped change grows gradually.
  const B = 128;
  function runEv(p, secs, events) { eng.reset(7); eng.bypassFx = true; eng.setPatch(C.applyMacros(p), p.meta, 'hard'); const N = Math.round(secs * SR), out = new Float32Array(N), l = new Float32Array(B), r = new Float32Array(B);
    for (let t = 0; t < N; t += B) { for (const ev of events) if (ev.at >= t && ev.at < t + B) ev.fn(); eng.process(l, r, B); out.set(l.subarray(0, Math.min(B, N - t)), t); } eng.bypassFx = false; eng.quality = 1; return out; }
  function onset(p, base, ev) { const a = runEv(p, 1.2, base), b = runEv(p, 1.2, base.concat([ev])); let m1 = 0, m2 = 0; for (let i = ev.at; i < ev.at + 0.05 * SR; i++) { const d = Math.abs(b[i] - a[i]); if (i < ev.at + 32 && d > m1) m1 = d; if (d > m2) m2 = d; } return m2 > 1e-4 ? m1 / m2 : 1; } // an event that changes nothing fails (scores 1)
  const at = SR; const wt = C.deepClone(lib.find((p) => p.params['chA.osc.mode'] === 'wavetable'));
  for (const c of 'ABC') wt.params['ch' + c + '.filter.type'] = 'off'; // no filter to hide a step
  wt.params['chA.osc.wt.unison'] = 7; wt.params['chA.osc.wt.detune'] = 25;
  const one = [{ at: 0, fn: () => eng.noteOn(57, 0.8) }]; const w4 = C.deepClone(wt); w4.meta.maxVoices = 4;
  const res = {
    'unison thinning': onset(wt, one, { at, fn: () => { eng.quality = 0.3; } }),
    'voice steal': onset(w4, [48, 52, 55, 59].map((n, k) => ({ at: k * 2000, fn: () => eng.noteOn(n, 0.8) })), { at, fn: () => eng.noteOn(62, 0.8) }),
    'patch crossfade': onset(wt, [48, 55, 64].map((n) => ({ at: 0, fn: () => eng.noteOn(n, 0.8) })), { at, fn: () => eng.setPatch(C.applyMacros(lib[20]), lib[20].meta, 'xfade') }),
    'retrigger': onset(wt, one, { at, fn: () => eng.noteOn(57, 0.8) }),
    'note-off': onset(wt, one, { at, fn: () => eng.noteOff(57) }),
  };
  // a cut near a zero crossing is a small step, so try a few phases and take the clearest
  const hard = Math.max(...[0, 37, 91, 160].map((o) => onset(wt, one, { at: at + o * 128, fn: () => { for (const v of eng.voices) v.active = false; } })));
  check('A22/A23 proxy: no clicks on unison thinning, voice steal, crossfade, retrigger, note-off (' + Object.entries(res).map(([k, v]) => k + ' ' + v.toFixed(3)).join(', ') + '; all < 0.15)', Object.values(res).every((v) => v < 0.15));
  check('Click detector sanity: a hard voice cut is detected (' + hard.toFixed(2) + ' > 0.5)', hard > 0.5);
}
{
  // Smooth-carrier click test (reviewer's alternative): a pure sine (FM, index 0) through the FULL chain incl. FX, leveler and limiter.
  // Any step or kink anywhere in the render, at any time after an event, shows up in the second difference against the steady level.
  const sine = (fx) => { const p = C.newPatch('sine'); const P = p.params; P['chA.amp.on'] = true; P['chB.amp.on'] = false; P['chC.amp.on'] = false;
    Object.assign(P, { 'chA.osc.mode': 'fm', 'chA.osc.fm.ratio': 1, 'chA.osc.fm.index': 0, 'chA.osc.fm.feedback': 0, 'chA.osc.fm.beat': 0, 'chA.osc.fm.sub': 0, 'chA.filter.type': 'off', 'chA.mod1.type': 'off', 'chA.mod2.type': 'off', 'chA.amp.drift': 0, 'chA.env.modAmt': 0 });
    for (const f of C.FX_MODULES) P['fx.' + f + '.on'] = fx.includes(f); for (let k = 1; k <= C.LFOS; k++) { P['lfo' + k + '.amt1'] = 0; P['lfo' + k + '.amt2'] = 0; } return C.safetyPass(p, {}); };
  const runS = (p, secs, evs) => { eng.reset(7); eng.setPatch(p.params, p.meta, 'hard'); const N = Math.round(secs * SR), out = new Float32Array(N), B = 128, l = new Float32Array(B), r = new Float32Array(B);
    for (let t = 0; t < N; t += B) { for (const ev of evs) if (ev.at >= t && ev.at < t + B) ev.fn(); eng.process(l, r, B); out.set(l.subarray(0, Math.min(B, N - t)), t); } return out; };
  const d2 = (x, a, b) => { let m = 0; for (let i = Math.max(2, Math.round(a)); i < b; i++) { const d = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]); if (d > m) m = d; } return m; };
  const rows = []; let worst = 0, hardMin = Infinity;
  for (const fx of [[], ['drift', 'haze', 'chorus', 'delay', 'reverb']]) {
    const p = sine(fx); const other = sine(['haze', 'chorus', 'delay', 'reverb']); Object.assign(other.params, { 'fx.reverb.mix': 0.6, 'fx.haze.mix': 0.5, 'fx.delay.feedback': 0.5, 'fx.chorus.mix': 0.6 });
    const base = [45, 52, 57].map((n, k) => ({ at: k * 4800, fn: () => eng.noteOn(n, 0.8) }));
    const ref = d2(runS(p, 2.4, base), SR, 2.4 * SR);
    const q = C.deepClone(p); q.meta.maxVoices = 3; const at = (t, fn) => ({ at: Math.round(t * SR), fn });
    const evs = base.concat([at(0.8, () => eng.noteOn(57, 0.8)), at(1.0, () => eng.noteOff(45)), at(1.2, () => eng.setPatch(other.params, other.meta, 'update')), at(1.6, () => eng.setPatch(q.params, q.meta, 'xfade')), at(1.9, () => eng.noteOn(64, 0.8)), at(1.91, () => eng.noteOn(67, 0.8)), at(2.1, () => { eng.quality = 0.3; })]);
    const ratio = d2(runS(q, 2.4, evs), 0.2 * SR, 2.4 * SR) / ref; eng.quality = 1;
    const hard = d2(runS(p, 2.4, base.concat([at(1.2, () => { for (const v of eng.voices) v.active = false; })])), 0.2 * SR, 2.4 * SR) / ref;
    worst = Math.max(worst, ratio); hardMin = Math.min(hardMin, hard); rows.push((fx.length ? 'FX on' : 'FX off') + ' ' + ratio.toFixed(1) + '× (hard cut ' + hard.toFixed(0) + '×)');
  }
  check('Click test on a sine through the full chain: retrigger, note-off, FX switched on/off and remixed, crossfade, voice steal, quality drop stay < 4× steady, a hard cut > 10× (' + rows.join('; ') + ')', worst < 4 && hardMin > 10);
  // hard LFO steps on level (drawn with no glide, square, s&h) are slewed over 5 ms: no click
  { const lr = [];
    for (const [shape, extra] of [['drawn', { 'lfo1.glide': 0, 'lfo1.steps': Array.from({ length: C.LFO_STEPS }, (_, i) => (i % 8 < 4 ? 1 : -1)) }], ['square', {}], ['s&h', {}]]) {
      const p = sine([]); Object.assign(p.params, { 'lfo1.shape': shape, 'lfo1.rate': 3, 'lfo1.dest1': 'A.level', 'lfo1.amt1': 0.8 }, extra);
      const base = [{ at: 0, fn: () => eng.noteOn(57, 0.8) }]; const ref = d2(runS(sine([]), 2, base), SR, 2 * SR);
      const o = runS(p, 2, base); const w = []; for (let t = SR; t + 480 <= 2 * SR; t += 480) { let q = 0; for (let i = t; i < t + 480; i++) q += o[i] * o[i]; w.push(Math.sqrt(q / 480)); }
      lr.push([shape, d2(o, SR, 2 * SR) / ref, Math.max(...w) / Math.max(1e-9, Math.min(...w))]); }
    check('LFO steps on level stay click-free and do modulate (' + lr.map(([n, x, d]) => n + ' ' + x.toFixed(1) + '×, depth ' + d.toFixed(1)).join('; ') + '; < 4× steady, level swing > 2×)', lr.every(([, x, d]) => x < 4 && d > 2)); }
  // sync granulator: shrinking the grain mid-note (update path) and an LFO pitch jump do not click; the drawn steps reach the engine
  { const sp = (a) => { const p = sine([]); Object.assign(p.params, { 'chA.mod1.type': 'sync', 'chA.mod1.mix': 1, 'chA.mod1.a': a, 'chA.mod1.b': 0.75 }); return p; };
    const base = [{ at: 0, fn: () => eng.noteOn(57, 0.8) }]; const ref = d2(runS(sp(1), 2, base), SR, 2 * SR);
    const shr = sp(0.05); const at = (t, fn) => ({ at: Math.round(t * SR), fn });
    const cut = d2(runS(sp(1), 2, base.concat([at(1.2, () => eng.setPatch(shr.params, shr.meta, 'update'))])), SR, 2 * SR) / ref;
    const jp = sp(0.6); Object.assign(jp.params, { 'lfo1.shape': 'square', 'lfo1.rate': 2, 'lfo1.dest1': 'A.pitch', 'lfo1.amt1': 0.3 }); const jump = d2(runS(jp, 2, base), SR, 2 * SR) / d2(runS(sp(0.6), 2, base), SR, 2 * SR);
    check('Sync granulator: grain shrunk mid-note ' + cut.toFixed(1) + '×, square-LFO pitch jumps ' + jump.toFixed(1) + '× steady (< 4×)', cut < 4 && jump < 4); }
  { const lv = (v) => { const p = sine([]); Object.assign(p.params, { 'lfo1.shape': 'drawn', 'lfo1.steps': Array(C.LFO_STEPS).fill(v), 'lfo1.dest1': 'A.level', 'lfo1.amt1': 0.8 }); const o = runS(p, 1, [{ at: 0, fn: () => eng.noteOn(57, 0.8) }]); let q = 0; for (let i = SR / 2; i < SR; i++) q += o[i] * o[i]; return Math.sqrt(q / (SR / 2)); };
    const hi = lv(1), lo = lv(-1); check('B2 drawn steps reach the engine: all-up vs all-down steps on level (' + hi.toFixed(3) + ' vs ' + lo.toFixed(3) + ')', hi > 2 * lo); }
}
{
  let worst = 0; for (const p of lib) { const t0 = performance.now(); eng.measureRms(p.params, p.meta); worst = Math.max(worst, performance.now() - t0); }
  check('A33 loudness measurement < 250 ms per patch in Node (worst ' + worst.toFixed(0) + ' ms)', worst < 250);
}
{
  const N = QUICK ? 15 : 100; const t0 = performance.now();
  let levelWorst = 0, silent = 0, clipped = 0, heavyLimit = 0, stuck = 0, nan = 0, made = 0; const notes = [];
  let parent = C.deepClone(lib[0]);
  const allTags = Object.values(C.TAG_GROUPS).flat();
  for (let i = 0; i < N; i++) {
    let T = []; let tags = [];
    for (let k = 0; k < 10 && !T.length; k++) { tags = rngT() < 0.3 ? [] : rngT() < 0.6 ? [allTags[rint(allTags.length)]] : [allTags[rint(allTags.length)], allTags[rint(allTags.length)]]; T = C.filterLibrary(lib, tags, parent.id); }
    const m = rngT(), r = rngT();
    const res = await C.safeMutate(parent, T, m, r, { locked: C.lockedSetOf(parent), layers: parent.layers }, (rngT() * 4294967296) >>> 0, {}, async (p) => ({ rms: eng.measureRms(p.params, p.meta), peak: eng.measPeak }));
    if (!res) { silent++; notes.push('#' + i + ' all attempts silent'); continue; }
    made++;
    const child = res.child; const amp = C.CHANNELS.filter((c) => child.params['ch' + c + '.amp.on']).map((c) => child.params['ch' + c + '.env.amp']);
    const release = Math.max(...amp.map((e) => { let s = 0; for (let k = e.sus + 1; k < e.pts.length; k++) s += e.pts[k][0]; return s; }));
    eng.reset(7); eng.setPatch(C.applyMacros(child), child.meta, 'hard'); eng.nanResets = 0; eng.maxReduction = 0; eng.prePeak = 0; eng.maxLevel = 0;
    const hold = 2, B = 4800; const L = new Float32Array(B), R = new Float32Array(B);
    for (const nt of [48, 55, 64]) eng.noteOn(nt, 0.8);
    let susSq = 0, susN = 0;
    for (let t = 0; t < hold * SR; t += B) { eng.process(L, R, B); if (t >= (hold - 1) * SR) { for (let k = 0; k < B; k++) susSq += L[k] * L[k] + R[k] * R[k]; susN += 2 * B; } }
    const sus = Math.sqrt(susSq / susN);
    eng.allNotesOff();
    const limit = (release + 20) * SR; let ok = false;
    for (let t = 0; t < limit; t += B) { eng.process(L, R, B); const r2 = rmsOf(L, R, 0, B); if (t > release * SR && r2 < sus * 1e-3) { ok = true; break; } }
    if (!(sus > 1e-3)) { silent++; notes.push('#' + i + ' ' + child.name + ' sustain ' + (20 * Math.log10(sus)).toFixed(1) + ' dBFS'); }
    if (eng.prePeak > 1) { clipped++; notes.push('#' + i + ' pre-limiter peak +' + (20 * Math.log10(eng.prePeak)).toFixed(1) + ' dBFS'); }
    levelWorst = Math.max(levelWorst, eng.maxLevel);
    if (eng.maxReduction > 0.5) { heavyLimit++; notes.push('#' + i + ' limiter ' + (20 * Math.log10(1 - eng.maxReduction)).toFixed(1) + ' dB'); }
    if (!ok) { stuck++; notes.push('#' + i + ' stuck (release ' + release.toFixed(1) + ' s)'); }
    if (eng.nanResets) nan++;
    parent = child;
  }
  console.log('     soak: ' + made + ' children rendered in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s, worst bus-leveler reduction ' + (20 * Math.log10(1 - levelWorst)).toFixed(1) + ' dB' + (notes.length ? '\n     ' + notes.join('\n     ') : ''));
  check('A18 ' + N + ' chained mutations: none silent (' + silent + ')', silent === 0);
  check('A18 pre-limiter peak ≤ 0 dBFS in ≥99% (' + clipped + ' over) and limiter ≤ 6 dB in all (' + heavyLimit + ' over)', clipped <= Math.floor(N / 100) && heavyLimit === 0);
  check('A18 none stuck after note-off (' + stuck + ') and no NaN/Infinity (' + nan + ')', stuck === 0 && nan === 0);
}
console.log('\n' + pass + ' passed, ' + fail + ' failed' + (fail ? ': ' + failures.join('; ') : ''));
process.exit(fail ? 1 : 0);
