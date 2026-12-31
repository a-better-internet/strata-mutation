// UI smoke test with the pre-installed Playwright + Chromium: node tests/ui.cjs [outDir]
// Opens strata.html from file://, starts audio, plays, mutates, exercises history/locks/pages, and takes screenshots.
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2] || path.join(__dirname, '..', 'screenshots');
const url = 'file://' + path.join(__dirname, '..', 'strata.html');
(async () => {
  const fs = require('fs'); fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  let fails = 0; const ok = (name, cond, extra) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (extra ? ' — ' + extra : '')); if (!cond) fails++; };
  await page.goto(url); await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, '01-start.png') });
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__strata && window.__strata.Audio.ready && window.__strata.Audio.wReady, null, { timeout: 15000 });
  ok('A34 audio + worker start from file://', true);
  // play a chord with QWERTY + hold
  await page.keyboard.press('Space');
  for (const k of ['a', 'g', 'k']) await page.keyboard.down(k);
  await page.waitForTimeout(800); for (const k of ['a', 'g', 'k']) await page.keyboard.up(k);
  await page.waitForTimeout(600);
  const st = await page.evaluate(() => window.__strata.Audio.stats);
  ok('A31 QWERTY notes sound (held by Hold latch)', st.voices >= 3 && st.rms > 0.001, 'voices ' + st.voices + ' rms ' + (st.rms || 0).toFixed(4));
  await page.screenshot({ path: path.join(out, '02-browse.png') });
  // tags + mutate
  await page.click('.chip:has-text("Dark")'); await page.click('.chip:has-text("Airy")');
  const t0 = Date.now(); await page.keyboard.press('m');
  await page.waitForFunction(() => Object.keys(window.__strata.S.hist.entries).length === 2 && !window.__strata.S.busy, null, { timeout: 5000 });
  const lat = Date.now() - t0;
  const name1 = await page.evaluate(() => window.__strata.S.current.name);
  ok('Mutate (M) creates "<name> M1"', / M1$/.test(name1), name1 + ', ' + lat + ' ms');
  ok('A33 mutate latency in browser < 250 ms', lat < 250, lat + ' ms');
  for (let i = 0; i < 4; i++) { await page.keyboard.press('m'); await page.waitForFunction((n) => Object.keys(window.__strata.S.hist.entries).length === n && !window.__strata.S.busy, i + 3, { timeout: 5000 }); }
  const before = await page.evaluate(() => ({ n: Object.keys(window.__strata.S.hist.entries).length, name: window.__strata.S.current.name, seed: window.__strata.S.hist.entries[window.__strata.S.entryId].seed }));
  await page.keyboard.press('r'); await page.waitForTimeout(300); await page.waitForFunction(() => !window.__strata.S.busy);
  const after = await page.evaluate(() => ({ n: Object.keys(window.__strata.S.hist.entries).length, name: window.__strata.S.current.name, seed: window.__strata.S.hist.entries[window.__strata.S.entryId].seed }));
  ok('A4 Retry (R) keeps history size and name, changes seed', before.n === after.n && before.name === after.name && before.seed !== after.seed, JSON.stringify(after));
  // extended view
  await page.click('#extBtn'); await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, '03-extended.png') });
  // lock a module by clicking a lit cell
  const cellCount = await page.locator('.cell.lit').count();
  await page.locator('.cell.lit').first().click();
  ok('Lock grid: clicking a lit cell locks it', (await page.locator('.cell.lit').count()) === cellCount - 1);
  // star with Shift+S
  await page.keyboard.press('Shift+S'); await page.waitForTimeout(100);
  ok('A17 Shift+S stars the current entry', await page.evaluate(() => window.__strata.S.hist.entries[window.__strata.S.entryId].starred));
  // history navigation and branching
  await page.keyboard.press('['); await page.keyboard.press('['); await page.waitForTimeout(100);
  const branchFrom = await page.evaluate(() => window.__strata.S.entryId);
  await page.keyboard.press('m'); await page.waitForFunction(() => !window.__strata.S.busy && Object.keys(window.__strata.S.hist.entries).length === 7);
  const parentOfNew = await page.evaluate(() => window.__strata.S.hist.entries[window.__strata.S.entryId].parentId);
  ok('A6 [ navigates history; mutating an older entry branches', parentOfNew === branchFrom);
  await page.click('#histViewBtn'); await page.waitForTimeout(150);
  ok('A6 tree view shows a branch', (await page.locator('svg.tree .node').count()) === 7);
  // B4 breed: entry menu on another entry → a breed child of the current entry, dashed link, Retry keeps the partner
  { const before = await page.evaluate(() => ({ cur: window.__strata.S.entryId, n: Object.keys(window.__strata.S.hist.entries).length }));
    const partner = await page.evaluate(() => Object.values(window.__strata.S.hist.entries).find((e) => e.parentId === null).id);
    const node = page.locator('svg.tree .node[data-id="' + partner + '"]'); await node.click({ button: 'right' });
    await page.click('#ctxMenu button:has-text("Breed current toward this")');
    await page.waitForFunction((n) => !window.__strata.S.busy && Object.keys(window.__strata.S.hist.entries).length === n + 1, before.n);
    const e = await page.evaluate(() => { const e = window.__strata.S.hist.entries[window.__strata.S.entryId]; return { kind: e.kind, partnerId: e.partnerId, parentId: e.parentId, seed: e.seed }; });
    const dashed = await page.locator('svg.tree line.breed').count();
    await page.keyboard.press('r'); await page.waitForFunction((s) => !window.__strata.S.busy && window.__strata.S.hist.entries[window.__strata.S.entryId].seed !== s, e.seed);
    const e2 = await page.evaluate(() => { const e = window.__strata.S.hist.entries[window.__strata.S.entryId]; return { kind: e.kind, partnerId: e.partnerId }; });
    // Retry on a bred entry ignores the tag filter (tags that match nothing)
    const sd = await page.evaluate(() => { const S = window.__strata.S; S.savedTags = S.tags; S.tags = new Set(['Dark', 'Bright']); return S.hist.entries[S.entryId].seed; });
    await page.keyboard.press('r'); const retriedNoTags = await page.waitForFunction((s) => !window.__strata.S.busy && window.__strata.S.hist.entries[window.__strata.S.entryId].seed !== s, sd, { timeout: 5000 }).then(() => true, () => false);
    await page.evaluate(() => { const S = window.__strata.S; S.tags = S.savedTags; });
    await page.click('#histViewBtn'); await page.waitForTimeout(150); const meta = await page.locator('.hrow.current .meta').textContent();
    // the row's ⋯ button opens the menu from the keyboard (Enter must not fall through to "load")
    await page.locator('.hrow .more').nth(2).focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(100);
    const menuOpen = await page.isVisible('#ctxMenu'); await page.keyboard.press('Escape'); await page.evaluate(() => { document.querySelector('#ctxMenu').style.display = 'none'; });
    ok('B4 Retry on a bred entry works when no preset matches the tags; Enter on a row ⋯ button opens the menu', retriedNoTags && menuOpen, JSON.stringify({ retriedNoTags, menuOpen }));
    await page.screenshot({ path: path.join(out, '04b-breed-list.png') }); await page.click('#histViewBtn'); await page.waitForTimeout(150);
    ok('B4 Breed from the entry menu: breed child of the current entry, dashed tree link, "× partner" in the list, Retry keeps the partner (' + meta.trim() + ')',
      e.kind === 'breed' && e.partnerId === partner && e.parentId === before.cur && dashed === 1 && e2.kind === 'breed' && e2.partnerId === partner && meta.includes('×'), JSON.stringify([e, e2, dashed])); }
  await page.screenshot({ path: path.join(out, '04-tree.png') });
  // fine tuning knob: arrow keys edit the current entry
  const ftk = page.locator('#fineGrid .knob:not(.disabled)').first(); await ftk.focus(); for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
  ok('A16 Fine Tuning edits the current entry and marks it edited', await page.evaluate(() => window.__strata.S.hist.entries[window.__strata.S.entryId].edited));
  // which knobs have no target on this patch (computed by the core) must be exactly the disabled ones
  const ft = await page.evaluate(() => { const { C, S } = window.__strata; const want = C.FINE_TUNING.filter((f) => f.targets(S.current).length === 0).map((f) => f.label).sort();
    const got = [...document.querySelectorAll('#fineGrid .knob.disabled')].map((k) => k.getAttribute('aria-label')).sort(); return { want, got }; });
  ok('A16 Fine Tuning knobs are disabled exactly when they have nothing to act on (' + (ft.want.join(', ') || 'none on this patch') + ')', JSON.stringify(ft.want) === JSON.stringify(ft.got), 'disabled ' + ft.got.join(', '));
  // A/B
  await page.keyboard.down('b'); await page.waitForTimeout(100); const abOn = await page.isVisible('#abBadge'); await page.keyboard.up('b'); await page.waitForTimeout(100);
  ok('A17 hold B for A/B against the parent', abOn && !(await page.isVisible('#abBadge')));
  // right-click module mutate
  await page.locator('.cell.lit').nth(1).click({ button: 'right' }); await page.waitForTimeout(100);
  await page.click('#ctxMenu button:has-text("Mutate Module")'); await page.waitForFunction(() => !window.__strata.S.busy && window.__strata.S.hist.entries[window.__strata.S.entryId].kind === 'module', null, { timeout: 5000 });
  ok('A14 right-click → Mutate Module creates a module mutation', true);
  // pages
  await page.click('nav.tabs button[data-page=patch]'); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, '05-patch.png') });
  ok('Patch page renders 20 module cards', (await page.locator('#page-patch .card').count()) === 20);
  await page.click('nav.tabs button[data-page=modulate]'); await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, '06-modulate.png') });
  ok('Modulate page renders envelope editor, LFOs, velocity/key sources and macro curves', await page.isVisible('#envCanvas') && (await page.locator('#page-modulate :text("Key position")').count()) === 1 && (await page.locator('#page-modulate input.curve').count()) >= 8);
  // edits mutate S.current in place: the last-sent copy must not be the same object, or structural edits never crossfade
  ok('Last-sent patch is a copy, not the live params (structural edits crossfade)', await page.evaluate(() => window.__strata.S.lastSent !== window.__strata.S.current.params));
  // B4 drawn LFO shape editor: pick "drawn" on LFO 1, then edit by keyboard and by dragging
  { await page.locator('#page-modulate .lfo-grid select[aria-label=shape]').first().selectOption('sine'); await page.waitForTimeout(200);
    const n0 = await page.locator('#page-modulate canvas.steps').count();
    await page.locator('#page-modulate .lfo-grid select[aria-label=shape]').first().selectOption('drawn'); await page.waitForTimeout(200);
    const cv = page.locator('#page-modulate canvas.steps[aria-label^="LFO 1 "]'); const shown = (await page.locator('#page-modulate canvas.steps').count()) - n0;
    const s0 = await page.evaluate(() => window.__strata.S.current.params['lfo1.steps'].slice());
    await cv.first().focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowUp');
    const s1 = await page.evaluate(() => window.__strata.S.current.params['lfo1.steps'].slice());
    const bb = await cv.first().boundingBox(); await page.mouse.move(bb.x + bb.width * 0.52, bb.y + bb.height * 0.9); await page.mouse.down(); await page.mouse.move(bb.x + bb.width * 0.8, bb.y + bb.height * 0.9, { steps: 8 }); await page.mouse.up();
    const s2 = await page.evaluate(() => window.__strata.S.current.params['lfo1.steps'].slice());
    const dragged = s2.slice(17, 25).every((v) => v < -0.6); const focusRing = await cv.first().evaluate((el) => getComputedStyle(el).outlineStyle);
    await page.screenshot({ path: path.join(out, '06b-drawn-lfo.png') });
    ok('B4 drawn LFO editor: shown for the drawn shape only (' + shown + '), Shift+↑ raises step 3 (' + s0[2].toFixed(2) + ' → ' + s1[2].toFixed(2) + '), dragging draws steps 18–25 low, focus ring',
      shown === 1 && Math.abs(s1[2] - Math.min(1, s0[2] + 0.25)) < 1e-6 && s1.filter((v, i) => v !== s0[i]).length === 1 && dragged && focusRing !== 'none', JSON.stringify(s2.slice(14, 27))); }
  await page.click('nav.tabs button[data-page=browse]');
  // shortcuts don't fire while typing
  const n0 = await page.evaluate(() => Object.keys(window.__strata.S.hist.entries).length);
  await page.click('#patchName'); await page.keyboard.type('mmm'); await page.waitForTimeout(200);
  ok('A31 shortcuts do not fire while typing', (await page.evaluate(() => Object.keys(window.__strata.S.hist.entries).length)) === n0);
  await page.keyboard.press('Escape'); await page.click('#results .row >> nth=3'); await page.waitForTimeout(300);
  // 20 mutations with held chord: watch for clipping / NaN
  for (let i = 0; i < 20; i++) { await page.keyboard.press('m'); await page.waitForFunction(() => !window.__strata.S.busy, null, { timeout: 5000 }); await page.waitForTimeout(60); }
  await page.waitForTimeout(500);
  const st2 = await page.evaluate(() => window.__strata.Audio.stats);
  ok('20 mutations while holding a chord: still sounding, no NaN resets', st2.rms > 0.0005 && !st2.nan, 'rms ' + st2.rms.toFixed(4) + ' load ' + (st2.load * 100).toFixed(0) + '% voices ' + st2.voices);
  await page.screenshot({ path: path.join(out, '07-after-20.png') });
  // on-screen keyboard is one tab stop: arrows move the cursor, Enter plays while held
  await page.keyboard.press('Space'); // Hold off
  await page.focus('#keyboard'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp');
  await page.keyboard.down('Enter'); await page.waitForTimeout(150);
  const kd = await page.evaluate(() => [...document.querySelectorAll('#keyboard .down')].map((k) => +k.dataset.n));
  await page.keyboard.up('Enter'); await page.waitForTimeout(100);
  const ku = await page.evaluate(() => document.querySelectorAll('#keyboard .down').length);
  ok('A32 on-screen keyboard: arrows choose a key (C#5), Enter plays while held', kd.includes(73) && ku === 0, 'down ' + kd + ', after ' + ku);
  await page.focus('#keyboard'); await page.keyboard.down('Enter'); await page.waitForTimeout(100); await page.keyboard.press('Tab'); await page.waitForTimeout(100); await page.keyboard.up('Enter');
  ok('A32 on-screen keyboard: moving focus away releases the note', (await page.evaluate(() => document.querySelectorAll('#keyboard .down').length)) === 0);
  ok('A32 on-screen keyboard announces the chosen key', (await page.textContent('#kbLive')) === 'C#5');
  // focus audit: every visible control on each page is reached by Tab and shows a focus ring
  for (const pg of ['browse', 'patch', 'modulate', 'browse-tree']) {
    await page.click('nav.tabs button[data-page=' + pg.replace('-tree', '') + ']'); await page.waitForTimeout(250);
    if (pg === 'browse-tree' && (await page.textContent('#histViewBtn')) === 'Tree view') { await page.click('#histViewBtn'); await page.waitForTimeout(150); }
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    const unreachable = await page.evaluate(() => [...document.querySelectorAll('.cell, .hrow, .row, .chip, svg.tree .node, [onclick]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.tabIndex < 0 && !el.closest('button') && !el.disabled && !el.classList.contains('gray') && !el.closest('[tabindex="0"]'); }).map((el) => String(el.className.baseVal || el.className)));
    ok('A32 ' + pg + ': every clickable item is also keyboard-reachable', unreachable.length === 0, unreachable.slice(0, 5).join(', '));
    const want = await page.evaluate(() => [...document.querySelectorAll('button, select, input, textarea, [tabindex], canvas')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.disabled && el.tabIndex >= 0 && !el.closest('dialog:not([open])') && getComputedStyle(el).visibility !== 'hidden'; }).length);
    const seen = new Set(); let noRing = 0;
    for (let i = 0; i < 1000; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate((i) => { const el = document.activeElement; if (!el || el === document.body) return null; if (!el.dataset.fa) el.dataset.fa = String(i);
        const on = getComputedStyle(el); const ringOn = { o: on.outlineStyle !== 'none' && parseFloat(on.outlineWidth) > 0 ? on.outlineStyle + on.outlineWidth + on.outlineColor : '', b: on.boxShadow };
        el.blur(); const off = getComputedStyle(el); const ringOff = { o: off.outlineStyle !== 'none' && parseFloat(off.outlineWidth) > 0 ? off.outlineStyle + off.outlineWidth + off.outlineColor : '', b: off.boxShadow }; el.focus({ focusVisible: true });
        return { id: el.dataset.fa, ring: (ringOn.o && ringOn.o !== ringOff.o) || ringOn.b !== ringOff.b }; }, i);
      if (!f) continue; if (seen.has(f.id)) break; seen.add(f.id); if (!f.ring) noRing++;
    }
    ok('A32 ' + pg + ' page: all ' + want + ' controls reached by Tab, all with a focus ring', seen.size === want && noRing === 0, seen.size + ' reached, ' + noRing + ' without ring');
    await page.evaluate(() => document.querySelectorAll('[data-fa]').forEach((el) => delete el.dataset.fa));
  }
  await page.click('nav.tabs button[data-page=browse]');
  // grayscale check screenshot of the lock grid
  await page.evaluate(() => { document.body.style.filter = 'grayscale(1)'; });
  await page.locator('#lockGrid').screenshot({ path: path.join(out, '08-lockgrid-gray.png') });
  await page.evaluate(() => { document.body.style.filter = ''; });
  ok('A24 no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  // second run: storage and MIDI unavailable
  const b2 = await chromium.launch(); const p2 = await b2.newPage({ viewport: { width: 1280, height: 720 } });
  const err2 = []; p2.on('pageerror', (e) => err2.push(e.message));
  await p2.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); delete Navigator.prototype.requestMIDIAccess; Storage.prototype.getItem = () => { throw new Error('blocked'); }; Storage.prototype.setItem = () => { throw new Error('blocked'); }; });
  await p2.goto(url); await p2.waitForTimeout(400); await p2.click('#startBtn');
  await p2.waitForFunction(() => window.__strata && window.__strata.Audio.ready, null, { timeout: 15000 });
  await p2.keyboard.press('m'); await p2.waitForFunction(() => Object.keys(window.__strata.S.hist.entries).length === 2, null, { timeout: 5000 });
  ok('A24 works without IndexedDB / MIDI / localStorage (banner shown, in-memory history)', err2.length === 0 && (await p2.isVisible('.banner')), err2.join(' | '));
  await p2.screenshot({ path: path.join(out, '09-no-storage.png') });
  await b2.close();
  // third run: a simulated Web MIDI device (headless Chromium has none)
  const b3 = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }); const p3 = await b3.newPage({ viewport: { width: 1280, height: 720 } });
  const err3 = []; p3.on('pageerror', (e) => err3.push(e.message));
  await p3.addInitScript(() => {
    const mkInput = (id) => ({ id, name: 'Fake ' + id, type: 'input', state: 'connected', onmidimessage: null });
    const inputs = new Map([['in1', mkInput('in1')]]); const acc = { inputs, outputs: new Map(), onstatechange: null, sysexEnabled: false };
    navigator.requestMIDIAccess = () => Promise.resolve(acc);
    window.__midi = { send: (bytes, id) => { const i = inputs.get(id || 'in1'); if (i && i.onmidimessage) i.onmidimessage({ data: new Uint8Array(bytes) }); }, plug: (id) => { inputs.set(id, mkInput(id)); if (acc.onstatechange) acc.onstatechange({ port: inputs.get(id) }); } };
  });
  await p3.goto(url); await p3.waitForTimeout(400); await p3.click('#startBtn');
  await p3.waitForFunction(() => window.__strata && window.__strata.Audio.ready && window.__strata.S.midiInputs === 1, null, { timeout: 15000 });
  await p3.evaluate(() => { const A = window.__strata.Audio; window.__posts = []; const o = A.post.bind(A); A.post = (m) => { if (m.type !== 'patch') window.__posts.push(m); o(m); }; });
  const midi = (bytes, id) => p3.evaluate(([b, i]) => window.__midi.send(b, i), [bytes, id]);
  await midi([0x90, 60, 100]); await midi([0x90, 64, 30]); await p3.waitForTimeout(300);
  const st3 = await p3.evaluate(() => ({ posts: window.__posts, down: [...document.querySelectorAll('#keyboard .down')].map((k) => +k.dataset.n), rms: window.__strata.Audio.stats.rms }));
  const ons = st3.posts.filter((m) => m.type === 'on');
  ok('A31 MIDI notes are audible (rms ' + (st3.rms || 0).toFixed(4) + ')', st3.rms > 0.001);
  ok('A31 MIDI note-on plays with velocity (100 → ' + (ons[0] && ons[0].vel.toFixed(3)) + ', 30 → ' + (ons[1] && ons[1].vel.toFixed(3)) + ') and lights the keys', ons.length === 2 && Math.abs(ons[0].vel - 100 / 127) < 1e-6 && Math.abs(ons[1].vel - 30 / 127) < 1e-6 && st3.down.includes(60) && st3.down.includes(64));
  await midi([0x80, 60, 0]); await midi([0x90, 64, 0]); await p3.waitForTimeout(100);
  const offs = await p3.evaluate(() => ({ offs: window.__posts.filter((m) => m.type === 'off').map((m) => m.note), down: document.querySelectorAll('#keyboard .down').length }));
  ok('A31 MIDI note-off and note-on with velocity 0 release the notes', offs.offs.includes(60) && offs.offs.includes(64) && offs.down === 0);
  await midi([0xb0, 64, 127]); await midi([0xb0, 64, 0]);
  const sus = await p3.evaluate(() => window.__posts.filter((m) => m.type === 'sustain').map((m) => m.on));
  ok('A31 CC64 sustain pedal down/up', JSON.stringify(sus) === '[true,false]');
  await midi([0xb0, 1, 64]); await midi([0xd0, 127]); await p3.waitForTimeout(100);
  const mac = await p3.evaluate(() => [window.__strata.S.current.params['macro1.value'], window.__strata.S.current.params['macro2.value']]);
  ok('A31 CC1 → Macro 1 (' + mac[0].toFixed(3) + '), aftertouch → Macro 2 (' + mac[1].toFixed(3) + ')', Math.abs(mac[0] - 64 / 127) < 1e-6 && Math.abs(mac[1] - 1) < 1e-6);
  await p3.evaluate(() => window.__midi.plug('in2')); await p3.waitForTimeout(100);
  await midi([0x90, 67, 90], 'in2'); await p3.waitForTimeout(100);
  const hot = await p3.evaluate(() => ({ n: window.__strata.S.midiInputs, on: window.__posts.some((m) => m.type === 'on' && m.note === 67) }));
  ok('A31 a MIDI device plugged in later is picked up', hot.n === 2 && hot.on);
  await midi([0xb0, 123, 0]); ok('MIDI all-notes-off (CC123)', await p3.evaluate(() => window.__posts.some((m) => m.type === 'allOff')));
  ok('MIDI run: no page errors', err3.length === 0, err3.join(' | '));
  await b3.close();
  console.log(fails ? fails + ' UI checks failed' : 'all UI checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
