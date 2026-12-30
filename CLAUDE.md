# Strata — agent instructions

Strata is a browser-based, mutation-driven pad synthesizer. Source brief: `docs/Strata_Product_Brief.pdf`.

## Before and after every task
- **Read `SPEC.md` before starting work.** It holds goals, decisions (with reasons) and acceptance criteria.
- **Update `SPEC.md` after work**: record new decisions and their reasons, tick or amend acceptance criteria, and move resolved open questions into the decision log.

## Workflow
- One builder at a time while the app is a single file. No parallel editing agents on `strata.html`.
- After a build step, run the `reviewer` subagent (`.claude/agents/reviewer.md`) against SPEC.md, fix what it finds, then report what changed and what is still open.
- Show before/after screenshots (headless Chromium via Playwright) for UI changes.

## Code rules
- Deliverable is **one self-contained HTML file**: `strata.html`. Inline JS and CSS. No build step, no CDN, no external fonts or assets.
- AudioWorklet code lives in a string inside the file and loads from a Blob URL.
- The Mutator is a **pure function** `mutate(parent, targets, m, r, locks, seed) → child`: no DOM, no audio, no `Math.random`. All randomness goes through a seeded `mulberry32`.
- Patches are plain JSON. A single parameter schema describes every parameter (id, module, layer, kind, min, max, scale, mutable, safety). Mutator, UI and engine all read the schema; never hard-code a parameter in two places.
- Pure logic (schema, mutate, tag filter, naming, history tree, safety clamps) must be runnable under Node for tests: keep it in a clearly delimited section with no browser globals, and keep `tests/` scripts that extract and exercise it.
- `localStorage` access wrapped in try/catch. User presets and history in IndexedDB.
- No clicks: every gain change ramps (setTargetAtTime / linear ramps ≥ 5 ms); note-off follows the release envelope.
- Guard every audio path against NaN/Infinity and denormals; a soft limiter sits on the output.
- Plain modern JS (ES2020+), `const`/`let`, small named functions, no frameworks.

## Visual rules
- Strata's own visual identity. Never use Native Instruments names, logos, layouts or styling in the UI; "Absynth", "Aetherizer", "Cloud Filter" appear only in docs as references.
- Dark instrument UI: near-black background (`#0f0e13`), panels `#18161f`, borders `#2a2733`, text `#e8e6ef`, muted text `#8d8999`.
- One accent: violet `#7c5cff` (hover `#9479ff`); a secondary teal `#3fc6b0` for "active/lit" states; warning amber `#f0b44c`.
- Module Lock states must be distinguishable without colour alone: lit = filled accent, dim = outlined, gray = hatched/low opacity.
- System font stack; monospace only for numeric readouts. 4/8 px spacing grid, 6 px radius.
- Controls are keyboard-reachable with visible focus rings; knobs support drag, wheel, arrow keys and double-click to reset.
- Layout must work from 1280×720 upward; nothing essential hidden behind hover.
