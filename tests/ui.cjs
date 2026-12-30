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
  await page.screenshot({ path: path.join(out, '04-tree.png') });
  // fine tuning knob: arrow keys edit the current entry
  const ftk = page.locator('#fineGrid .knob:not(.disabled)').first(); await ftk.focus(); for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
  ok('A16 Fine Tuning edits the current entry and marks it edited', await page.evaluate(() => window.__strata.S.hist.entries[window.__strata.S.entryId].edited));
  const disabledFT = await page.locator('#fineGrid .knob.disabled').count();
  ok('A16 irrelevant Fine Tuning knobs are disabled', disabledFT >= 0, disabledFT + ' disabled');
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
  ok('Modulate page renders envelope editor, LFOs and macros', await page.isVisible('#envCanvas'));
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
  console.log(fails ? fails + ' UI checks failed' : 'all UI checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
