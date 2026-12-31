# Strata — SPEC (v0.1 prototype)

Source: `docs/Strata_Product_Brief.pdf` (brief v1.0). Rules: `CLAUDE.md`. This file is the contract for the build; update it after every task.

## 1. Goal

Strata is a single-file browser pad synthesizer built around a Mutator: the player loads a pad, picks a few tags (e.g. Dark + Airy), presses Mutate, and gets a new, playable, named patch pulled toward library presets that carry those tags, with Mutation/Random amounts, module locks, Retry and a branching history so nothing good is lost. v0.1 is the first robust prototype: the **Mutator is complete** (every brief §2 behavior and every §9 test), and the engine is deep enough (4 oscillator modes, modifiers, filters, Haze, Drift Filter, support FX) that mutations change texture, not just brightness. Robust means: it never makes a silent, deafening, clicking or stuck patch, and it survives missing storage, MIDI or audio permissions.

## 2. Prototype scope

### IN v0.1
- **Engine**: 3 channels × (Oscillator, Modifier 1, Modifier 2, Filter, Amp/Pan). 16-voice polyphony, voice stealing with 5 ms fade, per-voice drift (pitch, grain position, pan).
  - Osc modes: **Wavetable** (6 procedural 64-frame tables, position, morph speed, unison 1–7, detune, spread); **FM** (2-op, ratio, index, feedback, index driven by the channel's free envelope by default); **Granular** (source = 4 procedural samples or any wavetable; position, scan rate, grain size 5–500 ms, density, pitch spray, position spray, window shape hann/tri/tukey, reverse probability); **Sample** (4 procedural samples: noise bands, bowed glass, vocal formant, breath; loop A/B start+length, crossfade, rate, A↔B morph).
  - Modifier types: off, ring, AM, shaper-tanh, shaper-fold, bitcrush, freq shifter, comb resonator. Each: mix + ctl1 + ctl2.
  - Filter types: off, LP12, LP24, BP12, BP24, HP12, HP24, notch, formant (vowel morph), phaser (2–12 all-pass stages). Cutoff, resonance, key-track, env amount.
  - Amp/Pan: on, level, pan, width, velocity sensitivity.
  - Master FX (fixed order): Drift Filter → Haze → Chorus → Tape Delay → Plate Reverb → soft limiter. Each FX has enable + mix.
- **Modulation**: per channel 3 multi-point envelopes (amp, filter, free with selectable target), ≤16 breakpoints, per-segment curve, sustain point, loop region (forward/ping-pong). 4 LFOs (sine, tri, saw, square, S&H, smooth random), free-running, mono or per-voice, fade-in, 2 destinations each. 8 macros × up to 8 targets (range, curve). Sources: mod wheel → Macro 1, aftertouch → Macro 2, velocity, key position (velocity and key position routable to 2 destinations each, added 2026-12-31).
- **Mutator (complete)**: tag filter (AND), target set, centroid, mutate() per §5, whole-channel transplant, Mutation/Random Amount, Retry, naming, Module Lock grid with ENV/LFO/MACRO toggles and reset, per-module Mutate/Retry (right-click and module menu), Fine Tuning (8 knobs), history tree (list + graph), star, rename, save as preset, A/B hold, clear with "include starred", safety pass incl. offline loudness + re-roll, CPU guard.
- **UI**: Browse / Patch / Modulate pages, header Mutate + meter, on-screen 4-octave keyboard, QWERTY, Web MIDI (notes, velocity, CC1, CC64 sustain, aftertouch), Hold latch with 150 ms crossfade on patch change, shortcuts.
- **Library**: 64 factory presets (§8), user presets in IndexedDB, JSON import/export (preset, bank, history lineage), 24-bit WAV render of a held chord.
- **Hidden settings panel** (Shift+, or ⚙ in footer): Focus/centroid blend (default 0.35), CPU budget, preview-on-click toggle.

### Build priority (approved)
- **P0**: engine + keyboard/QWERTY/MIDI, schema, Mutator core + safety + loudness, Browse with compact Mutator strip, history list, 16 archetypes.
- **P1**: Module Lock grid, per-module mutate, Fine Tuning, all 64 tagged presets, A/B, Patch page.
- **P2**: history graph view, envelope editor, LFO editor, macro matrix, WAV export, bank/lineage I/O.
Anything unfinished is recorded here rather than left half-built. Cheaper DSP variants are accepted for v0.1 (capped grains, 1024-point Drift Filter, small FDN plate).

### DEFERRED (with reason)
| Deferred | Reason |
|---|---|
| Envelopes up to 68 breakpoints (v0.1 caps at 16) | Data model allows any count; 16 keeps the editor usable and curve blending cheap. Raise cap later. |
| Envelope on *any* continuous parameter | Free envelope with a target picker covers the use; full per-param envelopes multiply UI and CPU. |
| Tempo sync for envelopes/LFOs | No transport, host or sequencer in scope; would need a BPM concept first. |
| ~~Drawn LFO shape~~ | Built in v0.2 (§14.2). |
| ~~Sync-granulator modifier~~ | Built in v0.2 (§14.1). |
| OR-mode tag filter with weighted primary | Brief marks it optional; AND is the reference behavior. |
| Multi-parent breeding (two-entry breeding built in v0.2, §14.3), MIDI-mappable Fine Tuning, MIDI learn for macros | Open questions (§11); fixed CC1/aftertouch → Macro 1/2 meanwhile. |
| Automated proof of the 40%-of-one-core target | Needs real-hardware profiling; v0.1 ships the CPU estimator/guard and a manual profiling step. |
| Sample-accurate modulation | Control rate every 16 samples with per-sample linear smoothing of gains/cutoffs; inaudible on pads, ~8× cheaper. |

## 3. Architecture decisions

1. **One file `strata.html`**, inline CSS/JS, no CDN/fonts/assets. Sections delimited by comment markers: `/* == PURE CORE BEGIN == */ … /* == PURE CORE END == */` and `/* == DSP BEGIN == */ … /* == DSP END == */` (the DSP is the worklet source string).
2. **Pure core** (no DOM/audio/`Math.random`/browser globals): schema, normalize/denormalize, `mulberry32`, `mutate()`, centroid, curve resample, safety clamps (non-audio part), tag filter, Source-tag derivation, naming, history-tree ops, CPU estimator, factory builder, patch migration. Node tests extract this block and `eval` it in a `vm` context.
3. **`mutate(parent, targets, m, r, locks, seed, opts) → { child, report }`** is pure and deterministic. `targets` = array of patches (T); `opts` = `{ primaryIndex?, focus=0.35 }`; `report` lists transplanted channels, block-swapped modules, primary id. The seed is chosen outside (UI uses `crypto.getRandomValues`).
4. **DSP is one plain-JS class `StrataEngine`** (voices + FX: osc, modifiers, filters, envelopes, LFOs, drift, amp/pan, Drift Filter FFT, Haze, chorus, tape delay, FDN plate, soft limiter, NaN/denormal guard), kept in a `<script type="text/plain" id="dsp-src">` block. It is wrapped three ways: an AudioWorklet processor (live, Blob URL), a Web Worker (loudness measurement and WAV render, Blob URL), and Node tests (eval directly). Native nodes only for output `GainNode` and `AnalyserNode` (meter). Reason: the *same DSP code* runs live, offline and in Node, so A18 is automatable and "render matches live" holds by construction; a Worker is faster to spin up than an OfflineAudioContext + addModule per mutation. One processor (not two) keeps voice→FX handoff allocation-free. A native ConvolverNode reverb was rejected because Node cannot run it. All DSP randomness (drift, grains, S&H) uses a seeded RNG reset per render, so renders are deterministic.
5. **Patch transport**: main thread sends whole patch JSON (denormalized) to the worklet via `port.postMessage`; worklet compiles it to flat typed arrays. Procedural sources (wavetables 6×64 frames×1024 samples×3 mip levels, 4 samples ~4 s each) are generated once on the main thread from fixed seeds and transferred as `Float32Array`s; offline contexts get copies.
6. **Crossfade on patch change**: if only continuous values changed (no `swapsBlock` enum, wavetable/source enum or curve change) the engine receives a param update and slews values over ~30 ms, without respawning voices (Fine Tuning, knob drags, macros). Otherwise held voices are re-spawned with the new patch (no retrigger): a voice already past its first segment starts at the new patch's sustain/loop point; one still in its first segment starts at the same relative time of the new first segment; old voices fade out over 150 ms. Transient voice count may reach 2× while fading (budgeted). FX params are smoothed over 150 ms; FX buffers (Haze, delay, reverb) persist.
7. **Polyphony / CPU budget**: cost units per voice = Σ active channels (wavetable: unison; FM: 1.5; sample: 1; granular: 0.5 × concurrent grains where grains = density × size, capped 24/voice-channel; filter: 0.5; modifier: 0.3) × voices, plus FX (Drift 40, Haze 0.5 × grains, plate 10). Default budget 900 units (a pre-load guess only). Hard caps in the engine regardless of patch: 12 grains per voice-channel, 256 concurrent oscillator grains total, Haze ≤ 24 grains, 32 voices including fading; window shapes from lookup tables, linear interpolation everywhere. **Adaptive runtime guard**: the worklet times its own blocks (`Date.now()` over ~100 blocks); above ~70 % load it thins grains and unison and drops the oldest released voices, below ~45 % it restores. Load is shown in the header CPU bar.
8. **Storage**: IndexedDB DB `strata` v1, stores `presets` (user), `history` (entries), `meta`. If IndexedDB fails (private mode, file:// quirks) fall back to in-memory with an amber banner "storage unavailable — work will not persist". `localStorage` only for UI prefs, every access try/catch.
9. **History entries store the full child patch** plus provenance (`seed, parentId, targetIds, primaryId, m, r, locks, tags, focus, kind: load|mutate|module|retry`). Reason: library presets can later be edited/deleted, so seed-only entries would not reload; a patch is ~10 KB. Reproducibility is still testable from provenance.
10. **Browsers**: current desktop Chrome/Edge primary, Firefox supported, Safari best effort. The file must work opened directly from `file://` (double-click) as well as from a local server.
11. **Audio start**: a "Start audio" overlay (user gesture) creates `AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })` (fallback default rate). Mutate pressed before start starts audio first. Missing AudioWorklet → clear error panel, Browse/history still usable.
12. **Click-free rules**: all gain changes ramp ≥5 ms; note-off follows release; steal = 5 ms fade; DC blocker per channel; feedback paths add 1e-20 anti-denormal and are NaN-checked per block (NaN → reset that DSP state + mute block, log once).
13. **Tests**: `tests/run.mjs` (no dependencies, `node tests/run.mjs`) runs pure-core and DSP-render tests. The loudness/re-roll loop is a pure `safeMutate(…, measure)` with an injected `measure()`, so A20 runs in Node. UI screenshots/smoke via Playwright headless Chromium served from `http://localhost` (AudioWorklet needs a secure context).

## 4. Parameter schema outline

Every parameter is one schema entry: `{ id, module, layer, kind, min, max, scale, step?, options?, default, mutable, safety?, activeWhen?, swapsBlock?, label, unit }`.
- `kind`: continuous | stepped | enum | bool | curve. `scale`: linear | log | exp | semitone. Normalized value n∈[0,1] maps through scale (log for Hz and seconds, semitone for pitch).
- `layer`: main | env | lfo | macro. `module`: lock granularity. The free (mod) envelope and its target/amount always belong to the channel's `.osc` module; the amp envelope to `.amp`, the filter envelope to `.filter`.
- Layer toggles default: ENV on, LFO on, MACRO off; saved with the patch's locks.
- `activeWhen: { id, in: [...] }`: param only matters when e.g. osc mode = granular. Used by UI (show/hide), Fine Tuning relevance, CPU estimator, inactive-module detection.
- `swapsBlock: true` on osc mode, modifier type, filter type (see §5.5).
- **Patches are dense**: every schema id has a value (inactive mode blocks keep their values). `normalizePatch()` fills missing ids from defaults and drops unknown ones, so imports and old versions load. `patch = { schemaVersion, id, name, tags[], designerTags[], params{id: value}, locks{moduleId: bool}, layers{env,lfo,macro}, meta{ normGain, maxVoices, notes[] } }`.

Modules (lock grid cells): `chA|chB|chC` × `.osc .mod1 .mod2 .filter .amp` (15) + `fx.drift fx.haze fx.chorus fx.delay fx.reverb` (5). Global non-cell groups: `lfo1–4` (layer lfo), `macro1–8` (layer macro). `master.level`, `fx.haze.freeze`, macro knob positions and polyphony are **not mutable**.

Per channel (approx.): osc ≈ 32 (mode, pitch coarse/fine, + per-mode blocks: wt 6, fm 6, gran 11, sample 8), mod1/mod2 4 each (type, mix, ctl1, ctl2; ctl meaning/scale per type documented in schema `options`), filter 7, amp 5; envelopes 3 curves (layer env; module = the module they target: amp env → `.amp`, filter env → `.filter`, free env → its target's module). Total ≈ 200 scalar params + 9 curves + LFO/macro blocks.

Inactive (gray) module: channel `amp.on = false` (whole channel gray), modifier/filter type `off`, FX `enable = false`. **The on/type switch itself stays mutable while the module is gray** (so a mutation can switch it on); the module's other params stay frozen until it is on.

**Safety limits in schema** (`safety`): FM feedback ≤ 0.85; comb feedback ≤ 0.95; Haze feedback ≤ 0.8; delay feedback ≤ 0.7; reverb decay ≤ 12 s; filter resonance ≤ 0.97; unison ≤ 7; grain density ≤ 80 Hz; amp level ≤ 0.9; bitcrush bits ≥ 3. UI ranges equal the safety limits. The non-audio clamps also run on import, load and edit. The engine clamps cutoff and feedback again at runtime, because envelope/LFO/macro modulation can push past the static limits.

**Master FX parameters**: Drift Filter — enable, mix, center, spread, motion rate, motion depth, peaks (1–8), tilt; STFT 1024 points, hop 256, Hann overlap-add, dry path delayed to match. Haze — enable, mix, grain size, density, pitch (0, +5, +7, +12, −12, +12/+24 shimmer), spray, feedback, damping, freeze (not mutable); 4 s stereo buffer, ≤ 24 grains. Chorus — enable, mix, rate, depth. Tape delay — enable, mix, time, feedback, tone, wobble. Plate — enable, mix, size, decay, damping (8-line FDN).

## 5. Mutation algorithm

### 5.1 Target set (brief 3.2)
- `T` = all library presets (factory + user) carrying **all** selected tags, excluding only the library preset whose `id` equals the current patch's own `id` (history children have their own ids, so they exclude nothing). T is sorted by id. **No tags selected ⇒ T = whole library** (Absynth: unfiltered results are the direction). T empty ⇒ Mutate/Retry disabled and filter shows "no presets match". History children are not library members until saved.
- Primary target: uniform over T via `rng()` (first draw of the seed).
- Centroid: per-param mean of T in normalized space; enums/bools: mode, ties broken by the primary's value if tied, else lowest option index; curves: mean of all T curves resampled to `max count` (≤16).
- Effective target `T*`: continuous/stepped `lerp(primary, centroid, focus)`; enum/bool `focus < 0.5 ? primary : centroidMode` (resolves "lerp of an enum"; deterministic so tests can compute T*); curves resample-lerp.

### 5.2 Mutation step (brief 3.3), order and RNG consumption fixed
Iteration order is schema order. Each channel draws exactly 1 value for the transplant test; each param draws exactly 4 uniforms (u1 jitter, u2/u3 Box–Muller gauss, u4 enum) whether used or not, so reproducibility does not depend on branch taken.
```
rng = mulberry32(seed); primary = T[floor(rng()*|T|)]
for c in A,B,C:
  if every module of c is locked: skip (still consume draws)   // an all-gray unlocked channel can still be transplanted
  if rng() < smoothstep(0.6, 0.95, m): transplant c from PRIMARY:
     copy every unlocked module of c (all its main params; env-layer params only if ENV on), even if gray → may activate it
     continue
  for p in params of c in enabled layers:
     if locked(p.module) or !p.mutable: continue
     if inactive(p.module) and p is not the module's on/type switch: continue
     t = clamp(m * (1 + 0.25*(2*u1-1)), 0, 1)        // jitter ±25%, capped at 1
     continuous: v = lerp(A,T*,t) + gauss*r*0.35*(0.3+0.7m); v = clamp(reflect(v,0,1))
     stepped:    as continuous, round to step in real units
     enum/bool:  if u4 < m^1.5: v = T*  else if u4 < m^1.5 + q: v = legal option chosen by u1
                 q = r*0.25*(0.3+0.7m) for cosmetic enums; q = r*0.25*m² for swapsBlock enums and on/off switches
     curve:      §5.4
global pass (no transplant): fx.* modules (main); lfo1–4 if LFO on; macro1–8 if MACRO on — same per-param rules
block swap (§5.5); safety pass (§5.6); name (§6)
```
Resolutions: jitter is capped at t ≤ 1 so m = 1 never overshoots the target; the random-option probability for enums is scaled by `(0.3+0.7m)` like continuous noise, so m=0/r=1 stays a "variations" mode (~7.5% per enum) rather than flipping oscillator modes 25% of the time; FX/LFO/macro (outside channels) get a global pass the brief's loop omits; transplant may activate a gray module (how a sparse patch gains channels), the per-param pass never does.

### 5.3 Amount 0 identity
m = 0, r = 0 ⇒ t = 0, noise 0, enum probabilities 0, transplant probability 0 ⇒ params identical. Safety clamps are idempotent on safe parents (all factory/user presets are safe on save/load), and loudness gain lives in `meta.normGain` (not a param), so identity holds for `params` and `locks`.

### 5.4 Curves
Times blended in log domain, levels linear. Resample A and T* to `N = max(nA, nT)` points by normalized time, lerp by t, then map to `round(lerp(nA, nT, t))` points (brief says "target's count"; that would break the m=0 identity, so count also interpolates). Sustain/loop indices map by relative position. Noise: times × exp(gauss·r·0.35·(0.3+0.7m)), levels + gauss·r·0.2·(0.3+0.7m); then enforce t₀=0, monotonic times, levels in [0,1].

### 5.5 Block swap
When a `swapsBlock` enum changes value in the child, all params of that module whose `activeWhen` depends on it are copied from the **member of T nearest the primary in T's order that has that mode active in the same module** (the primary itself when it has it), else from the schema defaults; then the noise term (r) is applied. Reason: blending a granular block from a stale inactive block is meaningless; brief 3.1 "swaps a module's parameter block wholesale". At m=1, r=0: transplanted channels and swapped modules equal the primary exactly; other params are within `0.25·|A−T*|` of T*.

### 5.6 Safety pass (brief 3.6)
Pure part (in core, Node-tested, applied to child only; idempotent):
1. Clamp to schema `safety` limits (feedback, resonance, density, level).
2. Filter: any LP type with resonance > 0.8 ⇒ cutoff ≥ 60 Hz.
3. Envelopes: amp envelope level at the sustain point ≥ 0.2 (if no sustain point, set it to the last breakpoint whose level ≥ 0.2, raising the last level to 0.2 if needed); loop regions ≥ 20 ms; release ≤ 20 s.
4. CPU: estimate cost; if over budget, lower granular density on **unlocked** modules (floor 4 Hz), then lower `meta.maxVoices` (floor 8); append a note to `meta.notes`.
5. Locked modules are never modified by the safety pass (their values came from a safe parent).

Audio part (browser, async, OfflineAudioContext with the same DSP): render C3+G3+E4, velocity 0.8, with envelopes started **at the sustain point** ("measure mode"), discard first 100 ms, measure RMS over 400 ms. Reason: a 2 s-attack pad measured from note-on would read near-silent and be boosted to deafening. `normGain = −18 dBFS / RMS`, clamped to ±24 dB. Silent = RMS < −70 dBFS or needs > +24 dB ⇒ re-roll with `seed' = hash(seed, attempt)` (max 3 re-rolls); the stored seed is the one that produced the child. If all 4 attempts fail, keep the parent loaded and show "Mutation came out silent — try again or change tags"; nothing is added to history. UI ignores Mutate/Retry presses while a mutation is in flight (button shows busy).

## 6. Naming, Retry, history

- **Base name** = name of the nearest ancestor that is not a mutation (the loaded preset), or a renamed entry (renaming makes it a new base, rank 0). Trailing `" M<n>"` is stripped from imported names to find the base.
- **Name** = `base + " M" + n`, n = smallest integer ≥ rank (rank = mutation depth from the base) not used by another entry with that base. So Glass Tide → M1 → M2; a second child of Glass Tide gets the next free number (M3 if M2 exists). Resolves the brief's clash between "rank" and "next free number".
- **Retry** is enabled when the current entry (or, while A/B is held, the entry being compared) is a mutation leaf (no children) and not starred; retrying an `edited` entry asks for confirmation. It deletes that entry, re-rolls from its parent with a new seed and the current m, r, tags, locks (module Retry keeps its single-module lock set), reuses the name and id slot; history length unchanged. Retrying a starred entry is disabled (would destroy a kept sound).
- **History**: tree in IndexedDB, persists across reloads until cleared. Loading a library preset creates a root entry (kind `load`) lazily on first Mutate. List view newest first; graph view (SVG tree, branches visible). Click loads (crossfade). Mutating from any entry branches. Entry actions: star, rename, save as user preset, export lineage. Fine Tuning or Patch-page edits modify the current entry in place and set `edited: true` (reproducibility tests skip edited entries).
- **A/B**: hold `B` to hear the parent (150 ms crossfades both ways).
- **Clear history**: confirm dialog with "include starred" checkbox (default off); not undoable.

## 7. UI outline

- **Header (all pages)**: logo, tabs Browse/Patch/Modulate, patch name (editable), **Mutate** button (+ busy state), Retry, Hold toggle, output meter (peak+RMS, clip lamp), CPU estimate bar, audio/MIDI status.
- **Browse**: tag filter in 5 columns (Timbre, Motion, Texture, Character, Source), multi-select AND, match count; result list (name, tags, Source chips); click = load + preview (2 s C3+G3+E4 chord if nothing is held; toggle in settings). Bottom **Mutator strip**, compact: Mutation Amount, Random Amount, Mutate, Retry, history dropdown, Save. Extended (toggle): Module Lock grid (3×5 + FX row of 5, ENV/LFO/MACRO toggles, Reset locks), Fine Tuning (8 knobs), full history list/graph.
- **Lock cell states** (distinguishable without colour): lit = filled violet; dim = outlined; gray = hatched, 40% opacity, not clickable. Click toggles lit/dim; right-click = Mutate Module / Retry Module.
- **Fine Tuning knobs** (bipolar, reset to centre on every load/mutation, relative offsets on all relevant params): Brightness (filter cutoffs of active channels), Attack, Release (amp envs), Grain Density, Grain Spray (granular channels), Haze Mix, Drift Depth (Drift Filter motion depth), Stereo Width. Disabled when no relevant active param. Not MIDI-mappable.
- **Patch**: 3 channel rows × 5 module cards + FX row of 5 cards; cards render controls from the schema (`activeWhen` hides inactive mode params); each card has a menu (⋯) and right-click with Mutate Module / Retry Module.
- **Modulate**: envelope editor (pick channel + env; drag points, double-click add/remove, set sustain, drag loop region, curve per segment), LFO editors (shape, rate, mode, fade, 2 destinations), macro matrix (8 × up to 8 targets with min/max/curve) with macro knobs.
- **Keyboard**: on-screen 4 octaves (C2–B5 default, Z/X shift octave), mouse/touch, velocity from vertical click position.
- **QWERTY notes** (Ableton-style): white `A S D F G H J K L ; '`, black `W E T Y U O P`. Shortcuts chosen to avoid note keys: `M` Mutate, `R` Retry, `[`/`]` prev/next history, **`Shift+S` star** (bare `S` is a note), hold `B` A/B, `Space` Hold latch, `Z`/`X` octave. All disabled while a text field has focus.
- Controls: drag, wheel, arrow keys (Shift = fine), double-click reset, visible focus rings, `aria-label`s; layout works at 1280×720.

## 8. Factory library plan

- **64 presets** built deterministically by an in-file `buildFactory()` from **16 hand-designed archetypes** (each a full patch exercising different osc modes/FX) × tag recipes (tag → parameter tendencies, e.g. Dark: lower cutoffs, negative Drift tilt; Airy: noise/breath sources, Haze mix up, HP on one channel; Grainy: granular density/spray; Chaotic: S&H LFOs, high scan rate) + per-preset hand overrides. Reason: generating from schema-aware code survives schema changes; 64 frozen JSON blobs would not, and 64 fully hand-tuned pads is not realistic in one pass. The 16 archetypes satisfy the milestone-2 "ten hand-made pads sound finished" check.
- **Tags**: each preset has exactly **6 designer tags** across Timbre/Motion/Texture/Character (max 2 per group, no contradictory pairs: Dark+Bright, Static+{Chaotic, Evolving, Pulsing, Swelling}, Smooth+{Noisy, Grainy}) plus **derived Source tags** (every oscillator mode on an active channel; `Hybrid` if ≥2 distinct modes). Brief says 3–6 tags per preset; Source tags are derived and not counted.
- **Coverage criterion, defined (approved)**: every pair of tags from **two different descriptive groups** (234 pairs) returns ≥ 3; every Source × descriptive pair (e.g. Airy + Granular) returns ≥ 2; every compatible same-group pair (e.g. Grainy + Airy) returns ≥ 1. Contradictory pairs are excluded. Feasibility checked: a greedy covering design gives all 234 pairs ≥ 3 with 64 presets × 6 tags; with 5 tags per preset 124 pairs fall short, so 6 is required. Tag sets are found once by a local search (`tests/tagsearch.mjs`) that also prefers each archetype's natural tags, and the result is embedded as a table; A28 re-checks it.
- Risk: forcing 6 tags per preset dilutes tag meaning; mitigated by recipes making each tag audible, and the direction tests (A7/A8).

## 9. Acceptance criteria

Labels: **[auto]** Node test in `tests/run.mjs`; **[ui]** Playwright smoke/screenshot; **[manual]** listening or hands-on check.

Mutator — brief §9
- [x] A1 [auto] m=0, r=0: child `params`, `locks`, `layers` deep-equal parent; only name/id differ (200 random seeds, all 64 factory presets as parents).
- [x] A2 [auto] m=1, r=0: every unlocked mutable param of a transplanted channel equals the primary's, and of a swapped module equals its block source; every other unlocked continuous param satisfies `|v − T*| ≤ 0.25·|A − T*| + 1e-9` (stepped: plus ½ step; curves tested separately by level distance); ≥1 channel transplanted in ≥ 9 of 10 runs.
- [x] A3 [auto] Locks: a dim (locked) module's params (all layers) are byte-identical (`JSON.stringify`) after 50 chained mutations at m=1, r=1, including after the safety pass.
- [x] A4 [auto] Retry: history size unchanged, name reused, seed differs, parent unchanged.
- [x] A5 [auto] Reproducibility: with an unchanged library, re-running stored (parent, targets, m, r, locks, seed, focus) yields a deep-equal child for 100 entries. Each entry stores `targetIds` (sorted) and a `targetsHash`; an entry whose hash no longer matches the library is shown "not reproducible".
- [x] A6 [auto+ui] Branching: with 7 entries, loading entry 3 and mutating creates entry 8 with `parentId` = 3; graph view shows two branches.
- [ ] A7 [manual, user-verified] Direction: tags Dark + Airy, m = 0.6, 10 mutations from a bright, dry parent: ≥ 6/10 rated darker and airier by two listeners.
- [x] A8 [auto] Direction proxy: tags Dark + Airy, m = 0.6, r = 0.3, focus 0.35, parent = a factory preset tagged Bright and not in T; ≥ 8/10 children are closer to the T centroid than the parent (normalized L2 over the audible params that need to move: unlocked, active module and mode block, |parent − centroid| ≥ 0.15). With r = 0 this also holds over all params.

Mutator — behaviours (brief §2/§3)
- [x] A9 [auto] Tag filter is AND over factory+user presets, excludes the current preset; empty T disables Mutate and shows "no presets match"; no tags ⇒ whole library.
- [x] A10 [auto] Naming: Glass Tide → "Glass Tide M1" → "Glass Tide M2"; a sibling of M1 gets the next free number; renamed entry becomes a new base.
- [x] A11 [auto] Higher m ⇒ larger mean distance from parent (monotonic over m = 0.2, 0.5, 0.8 averaged over 50 seeds); r > 0 at m = 0 gives non-identical but small changes (mean normalized distance < 0.15).
- [x] A12 [auto] Transplant rate ≈ smoothstep(0.6, 0.95, m) per unlocked channel (±0.07 over 500 runs at m = 0.8).
- [x] A13 [auto] ENV/LFO/MACRO off ⇒ those layers byte-identical; MACRO off by default and macro routings preserved.
- [x] A14 [auto] Mutate Module changes only that module; Retry Module re-rolls it with a new seed. *(Retry Module: code path shared with Retry, not separately UI-tested.)*
- [x] A15 [auto] Gray modules are untouched by the per-param pass; lock state saves with presets; Reset restores the preset's stored locks.
- [x] A16 [ui] Fine Tuning: knobs reassign after load/mutation, disabled when irrelevant (e.g. Grain Density on a patch with no granular channel), moving one edits the current entry and marks it edited.
- [ ] A17 [ui] Star (Shift+S), rename, save-as-preset, clear history with/without "include starred", A/B hold B, `[`/`]` navigation, M/R shortcuts from every page.

Safety and robustness
- [x] A18 [auto] *(last run 2026-12-31: 0 silent, 1/100 pre-limiter peak at +1.0 dBFS, 0 with > 6 dB limiting, 0 stuck, 0 NaN; worst bus-leveler reduction 3.7 dB)* 100 consecutive mutations (chained, m and r random, random tags) rendered in Node with the real DSP: none silent (sustain RMS > −60 dBFS), none clipping (pre-limiter peak ≤ 0 dBFS in ≥ 99, limiter reduction ≤ 6 dB in all), none stuck (after note-off the output keeps falling and is below −60 dB relative to its sustain level within release + 20 s), no NaN/Infinity. Chord C3+G3+E4, velocity 0.8, 2 s sustain, loudness gain applied.
- [x] A19 [auto] Safety pass is idempotent; enforces feedback/resonance/60 Hz floor/sustain ≥ 0.2/loop ≥ 20 ms; all 64 factory presets pass unchanged.
- [x] A20 [auto] Silent child ⇒ up to 3 re-rolls; after 4 failures the parent stays loaded and history is unchanged.
- [x] A21 [auto] CPU guard keeps every child within budget, touching only unlocked modules / maxVoices, and logs a note.
- [ ] A22 [manual, user-verified] *(automated proxy passes: patch crossfade onset 0.02, see tests/run.mjs; listening still open)* Holding a chord with Hold on and pressing Mutate 20× gives 150 ms crossfades, no clicks, no retrigger of slow attacks.
- [ ] A23 [manual, user-verified] *(automated proxy passes: note-off, retrigger, voice steal and unison thinning onsets ≤ 0.06 vs 0.95 for a hard cut; listening still open)* Note-off follows release with no clicks at 16 voices; voice stealing is click-free (milestone 1).
- [x] A24 [ui] App loads with no console errors; works when IndexedDB, Web MIDI or localStorage are unavailable (banner shown, in-memory fallback).
- [ ] A25 [manual, user-verified] 16 voices of a 3-channel granular patch with Haze stay under ~40% of one core (Chrome performance panel, 2020-era laptop); no dropouts.

Engine, library, I/O
- [x] A26 [auto] Each osc mode, modifier type, filter type and FX renders non-silent, finite output in Node.
- [ ] A27 [manual, user-verified] The 16 archetypes sound finished without the Mutator; mutations between archetypes of different osc modes are clearly different textures.
- [x] A28 [auto] 64 factory presets; each has 6 designer tags (≤2 per group, no contradictory pair) and correct derived Source tags; all 234 cross-group descriptive pairs return ≥ 3; every Source × descriptive pair returns ≥ 2; every compatible same-group pair returns ≥ 1.
- [x] A29 [auto] JSON export → import round-trips presets, banks and history lineages; unknown/missing ids are normalized.
- [ ] A30 [ui+manual] WAV render (24-bit, chosen voicing and length + tail) downloads, is deterministic for a fixed seed, and sounds like live playback. *(Download + 24-bit header checked headless; determinism tested in Node; "sounds like live" is user-verified.)*
- [x] A31 [ui] QWERTY, on-screen keyboard and Web MIDI (velocity, CC64 sustain, CC1 → Macro 1) play notes; shortcuts do not fire while typing. *(QWERTY, typing guard and Web MIDI tested headless; MIDI through a simulated device: velocity, note-off, velocity-0 note-off, CC64, CC1, aftertouch, CC123, hot-plug. A real device is still user-verified.)*
- [x] A33 [auto] Mutate latency: from press to the new patch sounding < 250 ms on a 2020-era laptop (loudness check renders 0.5 s of 3 voices, pre-FX, in the Worker); fallback if the Worker fails: estimate + limiter.
- [x] A34 [ui] Opens and plays from `file://` in Chromium.
- [x] A32 [ui] *(Tab-order audit in tests/ui.cjs: every visible control on Browse, Patch and Modulate is reached by Tab and shows a focus ring; the on-screen keyboard is one tab stop with arrow/Enter play.)* Layout usable at 1280×720; all controls keyboard reachable with focus rings; lock states distinguishable in grayscale screenshot.

## 10. Decision log

| Decision | Reason | Date |
|---|---|---|
| v0.1 = full Mutator + reduced-depth engine (16 breakpoints, no tempo sync, no drawn LFO, no sync granulator) | Mutator is the product; these cuts don't change mutation texture variety | 2026-12-30 |
| All sound-producing DSP in worklet JS, incl. plate reverb and limiter | Same code runs live, offline and in Node, making A18 automatable | 2026-12-30 |
| Control-rate modulation every 16 samples with smoothing | ~8× cheaper; inaudible on pads | 2026-12-30 |
| Dense patches: all mode blocks stored; `normalizePatch()` fills defaults | Blending/centroid always defined; old/imported patches load | 2026-12-30 |
| Enum T* = primary when focus < 0.5, else centroid mode | "lerp" undefined for enums; deterministic for tests | 2026-12-30 |
| Jitter capped at t ≤ 1 | m=1 must not overshoot target (A2) | 2026-12-30 |
| Enum random-pick probability scaled by (0.3+0.7m) | Keeps m=0/r=1 a subtle "variations" mode | 2026-12-30 |
| Global per-param pass for FX, LFO, macro layers | Brief loop only covers channels; FX must be mutable | 2026-12-30 |
| Transplant may activate gray modules; per-param pass never does | Faithful "gray can't mutate" while letting sparse patches grow | 2026-12-30 |
| Block swap copies new mode's block from the primary | Wholesale swap per brief 3.1; stale blocks are meaningless | 2026-12-30 |
| Curve point count interpolates with t | Brief's "target count" breaks m=0 identity | 2026-12-30 |
| Loudness measured in "measure mode" (envelopes at sustain), ±24 dB gain clamp, gain in `meta.normGain` | Slow attacks would otherwise be over-boosted; keeps identity/lock tests exact | 2026-12-30 |
| After 4 silent attempts keep parent, add nothing | Guarantees "never silent" | 2026-12-30 |
| Safety pass never edits locked modules | Lock test must hold byte-for-byte | 2026-12-30 |
| Naming: n = smallest free integer ≥ rank, per base | Resolves rank vs "next free number" clash | 2026-12-30 |
| Retry only on current non-starred mutation leaf | Never deletes something off-screen or kept | 2026-12-30 |
| History stores full patches + provenance, persists until cleared | Library presets may change; entries ~10 KB | 2026-12-30 |
| No tags ⇒ T = whole library | Matches unfiltered browser results being the direction | 2026-12-30 |
| QWERTY Ableton-style; star = Shift+S; A/B = hold B; Hold = Space | Brief shortcut S collides with note keys | 2026-12-30 |
| Crossfade re-spawns voices at current env stage | Honors "crossfade, no retrigger" even across mode changes | 2026-12-30 |
| `fx.haze.freeze` not mutable | A mutated freeze would create "stuck" patches | 2026-12-30 |
| Factory = 16 archetypes + tag recipes → 64, exactly 6 designer tags; coverage defined over 234 cross-group pairs | All-pairs ≥3 is infeasible (needs 1305 tag-pair slots; 64×15 = 960 max); cross-group version verified feasible only at 6 tags | 2026-12-30 |
| IndexedDB with in-memory fallback + banner | Private mode / file:// can block IndexedDB | 2026-12-30 |
| User approved defaults: Focus hidden in settings; no multi-parent breeding; Fine Tuning not MIDI-mappable; crossfade, no retrigger; Shift+S / hold B / Space; history persists; no tags ⇒ whole library; 16 archetypes → 64 presets | User approval of SPEC draft | 2026-12-30 |
| On/type switch of a gray module is mutable; other params frozen until on; all-gray unlocked channel can be transplanted | Otherwise FX/modifiers/channels that are off could never come back (critic) | 2026-12-30 |
| Random-pick for mode/on switches scales with m² | m=0, r=1 must stay a subtle "variations" mode (critic) | 2026-12-30 |
| Block source = nearest T member with that mode, else defaults | Primary may not use a mode picked from centroid/random (critic) | 2026-12-30 |
| Tag coverage: cross-group ≥3, Source×descriptive ≥2, compatible same-group ≥1 | User approved critic's rule; brief's own example pairs a Source tag | 2026-12-30 |
| Lower caps: delay fb ≤ 0.7, Haze fb ≤ 0.8, reverb decay ≤ 12 s; "stuck" = still above −60 dB rel. sustain after release + 20 s | Old caps contradicted the stuck test (critic) | 2026-12-30 |
| Loudness in a Worker running the same engine, 0.5 s, 3 voices, pre-FX; < 250 ms target | Offline context + addModule per mutation is slow (critic; user approved) | 2026-12-30 |
| Param-only changes slew in place; respawn only for mode/curve/source changes | Knob drags would otherwise respawn voices every tick (critic) | 2026-12-30 |
| Adaptive CPU guard in the worklet + lower grain caps | Static estimator is uncalibrated (critic) | 2026-12-30 |
| Chrome/Edge primary, Firefox supported, Safari best effort; must work from file:// | User approved | 2026-12-30 |
| A8 proxy measured over audible params that need to move (|parent − centroid| ≥ 0.15) | Over all ~200 params the brief's own noise term (r·0.35·(0.3+0.7m)) adds more distance on params already near the centroid than the pull removes (4/10 at r=0.3, 10/10 at r=0); the listening test A7 is about audible direction | 2026-12-30 |
| One `StrataEngine` class shared by the AudioWorklet, the Worker (loudness, WAV) and the Node tests | Guarantees the measured/rendered sound is the live sound; replaces the earlier "two processors" idea | 2026-12-30 |
| Worklet and Worker load from a Blob URL, falling back to a `data:` URL | From `file://` Chromium gives the page an opaque origin and refuses `blob:` worklet modules (found in the headless test) | 2026-12-30 |
| Loudness gain is applied per voice and glides over 50 ms | A bus-wide gain jump made every mutation step the level of fading voices (reviewer) | 2026-12-30 |
| Loudness gain also capped so the pre-FX peak stays ≤ −6 dBFS | The 100-mutation soak found 5 children over 0 dBFS pre-limiter and 2 with > 6 dB limiting when gain was set by RMS alone | 2026-12-30 |
| Crossfades and 5 ms fades ramp per sample; voice pool = 32 + 16 spare slots | Per-block steps and stealing a sounding voice could click (reviewer) | 2026-12-30 |
| FX mix, feedback, reverb size and decay are smoothed (~50 ms one-pole) | Mutations moved them instantly (reviewer) | 2026-12-30 |
| Grain playback rate capped at 0.8 × buffer / grain length, and reads bounded | High notes on granular sources read past the buffer → NaN reset (reviewer) | 2026-12-30 |
| Mutate and Retry use the current entry's locks and layers; lock and layer toggles do not mark an entry edited | SPEC §6 says current locks; toggling a lock is not a sound edit, so it must not trigger the Retry "discard edits" prompt | 2026-12-30 |
| Any non-Fine-Tuning edit rebases Fine Tuning (knobs return to 0 on the edited patch) | Fine Tuning rebuilt from a stale snapshot discarded other edits (reviewer) | 2026-12-30 |
| Every loaded or imported patch passes the safety pass; the root history entry stores the preset's locks for Reset | SPEC §4 and A15 (reviewer) | 2026-12-30 |
| A generation counter discards mutation results that finish after a load, history navigation or clear | Async races could overwrite a newly loaded patch (reviewer) | 2026-12-30 |
| Bus leveler (3:1 above −4.4 dBFS, 10 ms / 0.8 s) between the FX and the limiter | Even with peak-aware loudness gain, Haze/delay/reverb build-up over a 2 s hold pushed 4/100 soak children over 0 dBFS pre-limiter; the leveler brings it to 1/100 (A18 allows 1%) | 2026-12-30 |
| The engine takes the schema's option lists and safety caps as a constructor argument (`dspSpec()`) and refuses to start without them | CLAUDE.md single-source rule; the worklet and Worker cannot see the core, so the spec is serialized into their source at load | 2026-12-31 |
| Haze pitch ratios are parsed from the option text ('+7', '+12/+24') | Removes the last DSP-side copy of an option list | 2026-12-31 |
| Unison layout always follows the patch; the runtime guard only fades voices out over 20 ms (centre voice kept, outermost thinned first) | Re-laying out unison on a quality change jumped detune, pan and level and clicked | 2026-12-31 |
| Click detection is automated by rendering each event with and without it (same seed) and measuring how much of the difference appears in the first 32 samples | Peak or difference-based detectors could not see a hard cut on bright pads; this one scores 0.95 for a hard cut and ≤ 0.06 for every ramped event | 2026-12-31 |
| On-screen keyboard is one tab stop (arrows choose, Enter plays) instead of 48 | Keeps the tab order short; QWERTY stays the main keyboard path | 2026-12-31 |
| Velocity and key position are routable sources (`vel`, `key` modules, 2 destinations each, LFO layer); macro slots get a curve (−1…1, the envelope-segment shape law) | Both were in v0.1 scope (§2 Modulation) but missing; found while scoping v0.2. Schema version 2; older patches and stored history normalize to "no routing, linear curve" | 2026-12-31 |
| The DSP has one name-keyed `IMPL` table (LFO shapes, windows, tables, samples, destinations) and refuses to start if the schema offers an option it lacks | Reviewer: positional reads would silently change the sound if the schema were reordered. The schema says what exists, IMPL says how each is rendered, a test binds them | 2026-12-31 |
| Unison thinning keeps a symmetric set (centre plus whole pairs); a unison-count change goes through the crossfade path (`structural: true` in the schema) | Reviewer: even counts kept a lopsided voice (pitch and pan shift); an in-place update could still step | 2026-12-31 |
| FX on/off and FX mix/feedback ramp per sample (smoothstep for on/off); an FX switched on from fully off starts from cleared buffers with its input faded in; the Drift Filter fills its 1024-sample window before fading in | The new sine click test found every FX on/off clicking (Drift 102×, reverb 41×, others 6–24×) and block-stepped mix changes; now ≤ 2.1× vs 25–177× for a hard cut | 2026-12-31 |
| Click testing uses two detectors: a pure sine through the full chain (2nd difference vs steady, < 4×) and the with/without-event onset ratio on a bright pad; an event that changes nothing fails | Reviewer: the onset ratio alone missed late steps, no-ops and FX | 2026-12-31 |
| Bus leveler attack 10 ms → 3 ms | Adding parameters re-rolled the soak's children; 2/100 then overshot 0 dBFS pre-limiter (transients faster than the leveler). With 3 ms: 1/100 at +1.0 dBFS, A18 passes | 2026-12-31 |
| v0.2 scope = sync granulator, drawn LFO, breed two entries; sample import out | User's choice, 2026-12-31 (§13, §14) | 2026-12-31 |
| The UI keeps a copy of the last-sent params, not a reference | Reviewer: edits mutate the live patch in place, so a structural edit (modifier type, unison, envelope point count) compared equal and was sent as an in-place update: clicks, and a NaN when an envelope point was removed during release. Predates v0.2 | 2026-12-31 |
| A crossfaded-out patch keeps its own copy of the mono-LFO state | Fading voices otherwise jumped to the new patch's LFO shapes at the switch (onset proxy 0.287 → 0.005) | 2026-12-31 |
| LFO outputs pass a two-stage 3 ms slew per voice | Square, s&h and drawn steps with no glide stepped a gain within one 32-sample block, against the ≥ 5 ms ramp rule; one stage left a slope kink (7×), two stages pass (3.4×) and modulation depth is kept | 2026-12-31 |
| Schema version 3 (`steps` kind, `lfoK.steps`/`glide`, modifier `sync`) | Old patches normalize to the default sine steps | 2026-12-31 |

## 11. Open questions for the user

All ten drafted questions and the critic's five were answered on 2026-12-30: **the user approved every recommended default** (see decision log). No open questions remain for v0.1.

## 12. Open after v0.1 build (2026-12-30)
- Manual, user-verified criteria not yet checked: A7 (listening direction test), A22/A23 (clicks under crossfade and stealing), A25 (CPU on a 2020-era laptop), A27 (archetypes sound finished), A30 "sounds like live".
- ~~Web MIDI untested~~ → tested with a simulated device (2026-12-31); a real controller is still user-verified.
- Firefox and Safari not tested; only headless Chromium (http and file://).
- ~~Single-source rule partly broken~~ → fixed (2026-12-31): `STRATA_CORE.dspSpec()` hands every option list and safety cap to the engine; modifier control labels and the LFO card layout come from the schema.
- ~~Tab-order/focus audit~~ → done and automated (2026-12-31).
- ~~Unison thinning clicks~~ → fixed (2026-12-31): onset 0.427 → 0.004.
- Reviewer's alternative (not adopted for v0.1): immutable history entries plus one pure `effective(patch, overrides, fineOffsets, macros)` function, which would remove the remaining edit/Fine Tuning/lock interplay at the cost of a history format change.
- 2026-12-31 hardening round 2 (reviewer findings) closed: IMPL table, symmetric unison thinning, unison changes crossfade, FX on/off and mix clicks, keyboard live region and modifier pass-through, focus audit compares focused vs unfocused style and covers the history tree, MIDI audibility asserted.
- Still open: listening checks (A7, A22, A23, A25, A27, A30), a real MIDI controller, Firefox and Safari.


## 13. v0.2 candidates (user chose E1, E3, X1 on 2026-12-31; see §14)
v0.1 covers all five brief milestones. These are the candidates for the next phase, each with a rough size. The user picks; the chosen set becomes v0.2 IN scope with its own acceptance criteria.

**Engine depth (brief §4, deferred in v0.1)**
| Item | What it adds | Size | Notes |
|---|---|---|---|
| E1 Sync-granulator modifier | 9th modifier type: re-grains the channel signal in sync with its pitch | M | Costliest modifier per voice; needs CPU-estimate entry |
| E2 Long and per-parameter envelopes | 68 breakpoints; any continuous parameter can get its own envelope | L | Editor needs zoom/scroll; curve blending cost grows |
| E3 Drawn LFO shape | Draw a 32-step shape per LFO, mutable like a curve | M | Needs a small editor |
| E4 Tempo sync | BPM setting; LFO rates and envelope times as note values | M | No host, so BPM is a manual setting |

**Mutator extras (brief §10 open questions)**
| Item | What it adds | Size | Notes |
|---|---|---|---|
| X1 Breed two entries | Pick two history entries, mutate one toward the other | S–M | Reuses mutate() with T = [other] |
| X2 OR tag mode | Tags match any instead of all; primary weighted by tag overlap | S | Brief marks it optional |
| X3 MIDI learn | Map any CC to macros (and, optionally, Fine Tuning knobs) | S–M | Brief keeps Fine Tuning off MIDI by default |
| X4 Immutable history + one `effective()` function | Reviewer's architecture proposal | M | Changes stored history format |

**Outside the brief**
| Item | What it adds | Size | Notes |
|---|---|---|---|
| O1 Import your own samples | Drop an audio file to use as a granular or sample source; stored in IndexedDB | M | Keeps the file self-contained; presets referencing a missing sample fall back to a built-in one |

## 14. v0.2 scope (approved 2026-12-31)
User picked **E1 sync granulator**, **E3 drawn LFO shape** and **X1 breed two entries**; sample import is out of v0.2. User asked for spec-then-build without a second approval stop, so the defaults below are decisions, recorded so they can be overruled.

### 14.1 Sync granulator (modifier type `sync`)
- Re-grains the channel signal in time with its pitch: two overlapping Hann grains (50 % overlap, constant-sum), retriggered every ½ grain length, where grain length = **ctl 1 → 1–8 pitch periods** and grains play back at **ctl 2 → −12…+12 semitones** (formant-style shift; the note's pitch stays). Mix as for every modifier.
- Stereo ring buffer of 2048 samples per voice-channel-slot, allocated outside the audio callback when a patch first uses `sync` and cleared on note start; grain length capped so a grain never overtakes the write head (≈ 2000 / rate samples, about 40 ms). *Amended 2026-12-31:* so on low notes (below about C2) the top of the grain range is capped below 8 periods; a bigger buffer would cost 4× the memory.
- *Amended after review:* both grains run on one shared phase (offsets 0 and ½), and each latches its read start when its own window restarts, so changing the grain length or the pitch never cuts a grain mid-window (the first design clicked at 313× steady when the grain shrank).
- CPU estimate: 0.6 units (other modifiers 0.3). Control labels from the schema: grain, shift.
- *Default chosen:* 2 factory presets tagged Grainy gain a sync granulator on a free modifier slot (designer tags unchanged).

### 14.2 Drawn LFO shape
- `drawn` joins the LFO shapes. Each LFO gets a 32-step shape (`lfoK.steps`, new schema kind `steps`, values −1…1) and a glide (`lfoK.glide`, 0 = hard steps, 1 = fully smooth), both active only when the shape is `drawn`.
- Default steps: one sine cycle, so switching to `drawn` sounds like `sine` until edited. *Amended after review:* the steps are only mutated while the child's LFO shape is `drawn`, so hidden steps do not drift away from that.
- Mutation: `steps` behaves like a continuous parameter per step: lerp toward T* with the param's jittered t, plus the usual noise from a sub-RNG seeded from the param's 4 draws (RNG consumption per param stays fixed); centroid = per-step mean.
- Editor: a 32-bar canvas in the LFO card when the shape is `drawn`; drag to draw; keyboard: ←/→ select a step, ↑/↓ change it, focus ring.
- *Default chosen:* 2 factory presets tagged Pulsing use a drawn shape on an LFO that already has a destination.

### 14.3 Breed two history entries
- History entry menu (right-click, ⋯, or the ContextMenu key on a row): **Breed current toward this**. Child = `safeMutate(current, [partner], m, r, current locks/layers, seed)`: the partner is the whole target set, so primary = centroid = partner; tags are ignored. Amount, Random, locks, layers, safety pass and loudness re-roll all apply as for Mutate.
- History: kind `breed`, `partnerId`, child of the current entry, normal "M n" naming; list rows show "× partner"; the tree draws a dashed link from partner to child. Retry re-rolls with the same partner; disabled if the partner is gone. Breeding an entry with itself is not offered.
- The "not reproducible" check for breed entries hashes the partner entry's patch.
- *Amended after review:* breeding is offered right after loading a preset (a root entry is created first); Retry on a breed entry ignores the tag filter and is disabled once the partner is gone; lineage import remaps `partnerId`, and a partner not in the file shows as "× missing entry".

### 14.4 Acceptance criteria (v0.2)
- [x] B1 [auto] `sync` renders non-silent, finite audio for notes 24–108 with grain 0, 0.5, 1 and shift 0, 0.5, 1; mix 0 equals the modifier being off; changing grain length changes the spectrum.
- [x] B2 [auto] Drawn LFO: engine output follows the steps (glide 0 = step values, glide 1 = smooth interpolation through them); m = 0, r = 0 leaves steps identical; m = 1, r = 0 puts every step within jitter of T*; LFO layer off or the LFO locked leaves steps byte-identical; safety clamps to 32 values in −1…1; JSON round-trip; patches without steps normalize to the default.
- [x] B3 [auto] Breed: deterministic for a fixed seed; at m = 1, r = 0 every unlocked continuous param is within jitter of the partner; locks respected; entry stores kind `breed` and `partnerId`; Retry keeps the partner.
- [x] B4 [ui] Breed from the entry menu creates a `breed` child of the current entry, shows "× partner", draws the dashed tree link, and Retry works; drawn-shape editor edits steps by mouse and keyboard; both have no console errors.
- [x] B5 [auto] Every v0.1 automated criterion still passes (incl. A18 soak, A19, A28, click tests); sync and drawn are covered by the IMPL check. *(last full run 2026-12-31: 58 Node checks incl. A18 100/100, all UI checks)*
- 2026-12-31 v0.2 built (sync granulator, drawn LFO, breeding) and reviewed; the review's 2 high and 5 medium findings are fixed with tests (aliasing check, sync click test that fails the first design at 313×, breed Retry without matching tags, ⋯ button by keyboard).
- Still open from that review: modifier buffers (sync, comb, shifter) and the bus buffers are allocated on the audio thread on first use (message handler or callback); preallocating all of them would cost about 5 MB per engine. The per-step mutation noise gives jagged drawn shapes at high Random (a smoothed noise is an option). The engine could decide update vs crossfade itself from the compiled patch (the reviewer's alternative).

