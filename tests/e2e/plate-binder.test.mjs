/**
 * e2e for the shared plate selection binder (assets/js/labtools-plate.js) and
 * the SVG/PNG exporters (assets/js/labtools-chart.js), driven through the
 * standalone fixture page tests/e2e/pages/plate-binder.html.
 *
 * The fixture is not a tool page (no workbench test hooks), so this spec boots
 * its own server + browser with the same pattern as harness.mjs and uses a
 * small `withFixture` variant of withTool. Touch is driven with raw CDP
 * Input.dispatchTouchEvent so real browser gestures (scroll, cancel) happen.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { startServer } from './server.mjs';

const FIXTURE = '/tests/e2e/pages/plate-binder.html';
// Real users press Cmd on macOS and Ctrl elsewhere; the binder accepts both.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

let server = null;
let browser = null;

before(async () => {
  server = await startServer();
  browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
});

after(async () => {
  if (browser) await browser.close();
  if (server) await server.close();
});

/** Open the fixture, run fn(page, ctx), fail on any page/console error. */
async function withFixture(fn, { touch = false } = {}) {
  const page = await browser.newPage();
  const errors = [];
  const warnings = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'warn') warnings.push(m.text());
    if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console.error: ' + m.text());
  });
  try {
    await page.setViewport({ width: 1000, height: 900, hasTouch: touch });
    await page.goto(server.baseURL + FIXTURE, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__pb, { timeout: 10000 });
    const cdp = touch ? await page.createCDPSession() : null;
    await fn(page, { warnings, cdp });
    assert.deepEqual(errors, [], 'page logged errors');
  } finally {
    await page.close();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const values = (page, plate = 'dom') => page.evaluate((p) => window.__pb.values(p), plate);
const info = (page, plate = 'dom') => page.evaluate((p) => window.__pb.info(p), plate);
const wellXY = (page, plate, id) => page.evaluate((p, w) => window.__pb.wellCenter(p, w), plate, id);
const headerXY = (page, plate, kind, i) => page.evaluate((p, k, n) => window.__pb.headerCenter(p, k, n), plate, kind, i);
const log = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__pb.state)));
const clearLog = (page) => page.evaluate(() => window.__pb.clearLog());
const live = (page) => page.evaluate(() => window.__pb.live());

async function withKeys(page, keys, fn) {
  for (const k of keys) await page.keyboard.down(k);
  try { await fn(); } finally { for (const k of keys.slice().reverse()) await page.keyboard.up(k); }
}
async function clickAt(page, x, y, keys = []) {
  await withKeys(page, keys, () => page.mouse.click(x, y));
}
async function clickWell(page, plate, id, keys = []) {
  const { x, y } = await wellXY(page, plate, id);
  await clickAt(page, x, y, keys);
}
async function clickHeader(page, plate, kind, index, keys = []) {
  const { x, y } = await headerXY(page, plate, kind, index);
  await clickAt(page, x, y, keys);
}
async function dragPoints(page, pts, keys = [], { steps = 8, beforeUp } = {}) {
  await withKeys(page, keys, async () => {
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps });
    if (beforeUp) await beforeUp();
    await page.mouse.up();
  });
}
async function dragPath(page, plate, ids, keys = [], o = {}) {
  const pts = [];
  for (const id of ids) pts.push(await wellXY(page, plate, id));
  await dragPoints(page, pts, keys, o);
}
async function press(page, key, keys = []) {
  await withKeys(page, keys, () => page.keyboard.press(key));
}
function touchFn(cdp) {
  return (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 1 }],
  });
}
async function touchPath(touch, from, to, steps = 8) {
  for (let s = 1; s <= steps; s++) await touch('touchMove', from.x + ((to.x - from.x) * s) / steps, from.y + ((to.y - from.y) * s) / steps);
}
const rect = (a, b) => {
  const pa = /^([A-Z])(\d+)$/.exec(a);
  const pb = /^([A-Z])(\d+)$/.exec(b);
  const out = [];
  const r0 = Math.min(pa[1].charCodeAt(0), pb[1].charCodeAt(0));
  const r1 = Math.max(pa[1].charCodeAt(0), pb[1].charCodeAt(0));
  const c0 = Math.min(+pa[2], +pb[2]);
  const c1 = Math.max(+pa[2], +pb[2]);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(String.fromCharCode(r) + c);
  return out;
};
const rows = (...letters) => letters.flatMap((l) => rect(l + '1', l + '12'));

// ── mouse ────────────────────────────────────────────────────────────────────

test('mouse: click, shift-click, ctrl/cmd-click toggles on release, ctrl+shift adds; exact event counts', async () => {
  await withFixture(async (page) => {
    const i0 = await info(page);
    assert.equal(i0.tabindex, '0', 'binder makes the container focusable');
    assert.equal(i0.touchAction, 'pan-x pan-y pinch-zoom', 'longpress default keeps native scroll/pinch');
    assert.equal(i0.userSelect, 'none');

    await clickWell(page, 'dom', 'B2');
    assert.deepEqual(await values(page), ['B2']);
    let i = await info(page);
    assert.equal(i.anchor, 'B2');
    assert.ok(i.activeIsContainer, 'pointer focuses the container (single tab stop)');
    assert.equal(i.modality, 'pointer');
    let l = await log(page);
    assert.deepEqual(l.focusEvents, ['B2'], 'a press does not first park the cursor on A1');
    assert.deepEqual(l.events.dom, [{ n: 1, source: 'click', additive: false, dragging: false }]);
    assert.deepEqual(l.gestureEnds.dom, [{ n: 1, source: 'click', additive: false }]);

    await clickWell(page, 'dom', 'D4', ['Shift']);
    assert.deepEqual(await values(page), rect('B2', 'D4'));
    assert.equal((await info(page)).anchor, 'B2', 'shift-click keeps the anchor');

    await clickWell(page, 'dom', 'C3', [MOD]);
    assert.deepEqual(await values(page), rect('B2', 'D4').filter((w) => w !== 'C3'));
    assert.deepEqual(await live(page), ['C3 not selected']);
    await clickWell(page, 'dom', 'H12', [MOD]);
    assert.equal((await values(page)).length, 9);

    await clickWell(page, 'dom', 'G11', ['Shift']);               // from the ctrl-click anchor H12
    assert.deepEqual(await values(page), rect('G11', 'H12'));
    await clickWell(page, 'dom', 'A1', [MOD]);
    await clickWell(page, 'dom', 'B2', [MOD, 'Shift']);
    assert.deepEqual(await values(page), [...rect('A1', 'B2'), ...rect('G11', 'H12')]);
    await clickWell(page, 'dom', 'B1', ['Alt']);                  // alt-click deselects one
    assert.deepEqual(await values(page), ['A1', 'A2', 'B2', ...rect('G11', 'H12')]);

    l = await log(page);
    assert.equal(l.events.dom.length, 8, 'exactly one onChange per click gesture');
    assert.equal(l.gestureEnds.dom.length, 8, 'exactly one onGestureEnd per click gesture');
    assert.deepEqual(l.events.dom.map((e) => e.source), ['click', 'rect', 'toggle', 'toggle', 'rect', 'toggle', 'rect', 'toggle']);
    assert.deepEqual(l.events.dom.map((e) => e.additive), [false, false, true, true, false, true, true, true]);

    await sleep(500);                                             // avoid the double-press window
    await clickWell(page, 'dom', 'C5');
    await sleep(500);
    await clickWell(page, 'dom', 'C5');                           // no-op: no events
    l = await log(page);
    assert.equal(l.events.dom.length, 9);
    assert.equal(l.gestureEnds.dom.length, 9);
  });
});

test('mouse: drag threshold — a 2.75 px slip is a click, 5 px is a drag', async () => {
  await withFixture(async (page) => {
    const b2 = await wellXY(page, 'dom', 'B2');
    const b3 = await wellXY(page, 'dom', 'B3');   // 2 px grid gap between them
    const y = b2.y;
    await dragPoints(page, [{ x: b2.right - 0.5, y }, { x: b3.left + 0.25, y }], [], { steps: 1 });
    assert.deepEqual(await values(page), ['B2'], 'slip across the well edge does not select 2 wells');
    assert.ok(!(await log(page)).events.dom.some((e) => e.dragging));
    await sleep(500);
    await dragPoints(page, [{ x: b2.right - 0.5, y }, { x: b3.left + 2.5, y }], [], { steps: 1 });
    assert.deepEqual(await values(page), ['B2', 'B3']);
  });
});

test('mouse: drag replaces, ctrl/cmd-drag adds (even from a selected well), alt-drag subtracts; data-drag; one gesture end', async () => {
  await withFixture(async (page) => {
    await dragPath(page, 'dom', ['E5', 'G7']);
    assert.deepEqual(await values(page), rect('E5', 'G7'));
    assert.deepEqual(await live(page), ['9 wells selected, E5–G7']);
    await dragPath(page, 'dom', ['C3', 'A1']);                    // reverse drag replaces
    assert.deepEqual(await values(page), rect('A1', 'C3'));
    await dragPath(page, 'dom', ['B2', 'F8', 'C4']);              // grow then shrink
    assert.deepEqual(await values(page), rect('B2', 'C4'));

    await clearLog(page);
    let dragAttr = null;
    await dragPath(page, 'dom', ['C4', 'E6'], [MOD], { beforeUp: async () => { dragAttr = (await info(page)).drag; } });
    assert.equal(dragAttr, 'add');
    assert.deepEqual(await values(page), [...new Set([...rect('B2', 'C4'), ...rect('C4', 'E6')])].sort(byWell));
    let l = await log(page);
    assert.equal(l.gestureEnds.dom.length, 1, 'one onGestureEnd per drag');
    assert.deepEqual(l.gestureEnds.dom[0], { n: 14, source: 'drag', additive: true });
    assert.ok(l.events.dom.length >= 1 && l.events.dom.every((e) => e.source === 'drag' && e.dragging && e.additive));
    assert.equal((await info(page)).drag, null, 'data-drag removed after the drag');

    // contextmenu (macOS ctrl-click, touch long-press) is suppressed only while a press is active
    const ctxMenu = () => page.evaluate(() => {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.querySelector('#dom-plate [data-well="H1"]').dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    const h1 = await wellXY(page, 'dom', 'H1');
    await page.mouse.move(h1.x, h1.y);
    await withKeys(page, [MOD], async () => {
      await page.mouse.down();
      assert.equal(await ctxMenu(), true, 'suppressed during a ctrl/cmd press');
      await page.mouse.up();
    });
    assert.equal(await ctxMenu(), false, 'native context menu otherwise');
    await clickWell(page, 'dom', 'H1', [MOD]);                    // undo the toggle from the press above

    await clearLog(page);
    await dragPath(page, 'dom', ['B2', 'D3'], ['Alt'], { beforeUp: async () => { dragAttr = (await info(page)).drag; } });
    assert.equal(dragAttr, 'subtract');
    assert.deepEqual(await values(page), ['B4', 'C4', 'C5', 'C6', 'D4', 'D5', 'D6', 'E4', 'E5', 'E6']);
    l = await log(page);
    assert.equal(l.gestureEnds.dom.length, 1);
    assert.equal(l.gestureEnds.dom[0].additive, true);
  });
});

function byWell(a, b) {
  return a.charCodeAt(0) - b.charCodeAt(0) || Number(a.slice(1)) - Number(b.slice(1));
}

test('mouse: dragging past the wells snaps to the nearest row/column', async () => {
  await withFixture(async (page) => {
    const a1 = await wellXY(page, 'dom', 'A1');
    const box = await page.evaluate(() => window.__pb.rect('dom'));
    await dragPoints(page, [a1, { x: box.right + 150, y: a1.y }]);
    assert.deepEqual(await values(page), rect('A1', 'A12'), 'past the right edge reaches column 12');
    await dragPoints(page, [a1, { x: a1.x, y: box.bottom + 60 }]);
    assert.deepEqual(await values(page), rect('A1', 'H1'), 'below the plate reaches row H');
    await dragPoints(page, [a1, { x: box.right + 300, y: box.bottom + 100 }], [], { steps: 1 });
    assert.deepEqual(await values(page), rect('A1', 'H12'), 'one fast move past the corner');
    const c3 = await wellXY(page, 'dom', 'C3');
    await dragPoints(page, [c3, { x: box.left - 40, y: c3.y }]);  // over the row headers and beyond
    assert.deepEqual(await values(page), rect('C1', 'C3'));
  });
});

test('mouse: auto-scrolls the nearest scrollable ancestor while dragging near its edge', async () => {
  await withFixture(async (page) => {
    const a1 = await wellXY(page, 'big', 'A1');
    const box = await page.evaluate(() => document.getElementById('scroll-box').getBoundingClientRect().toJSON());
    await page.mouse.move(a1.x, a1.y);
    await page.mouse.down();
    await page.mouse.move(box.right - 6, a1.y, { steps: 6 });
    await page.waitForFunction(() => window.__pb.values('big').includes('A22'), { timeout: 5000 });
    await page.mouse.up();
    const v = await values(page, 'big');
    assert.ok(await page.evaluate(() => document.getElementById('scroll-box').scrollLeft > 200), 'the box scrolled');
    assert.ok(v.length >= 22, `selection extended into scrolled-in columns (${v.at(-1)})`);
    assert.ok(v.every((w) => w.startsWith('A')));
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'the page itself did not scroll');
  });
});

test('headers: select, ctrl/cmd toggle, alt remove, shift range, drag across headers, keyboard activation', async () => {
  await withFixture(async (page) => {
    await clickHeader(page, 'dom', 'row', 2);
    assert.deepEqual(await values(page), rows('C'));
    assert.deepEqual((await log(page)).focusEvents, ['C1'], 'first header click does not park focus on A1');
    assert.ok((await info(page)).activeIsContainer);

    await clickHeader(page, 'dom', 'row', 4, [MOD]);
    assert.deepEqual(await values(page), rows('C', 'E'));
    await clickHeader(page, 'dom', 'row', 4, [MOD]);              // fully selected → removed
    assert.deepEqual(await values(page), rows('C'));
    assert.equal((await info(page)).anchor, 'E1', 'ctrl/cmd header click moves the anchor to that row');
    await clickHeader(page, 'dom', 'row', 2);
    await clickHeader(page, 'dom', 'row', 5, ['Shift']);          // rows C…F
    assert.deepEqual(await values(page), rows('C', 'D', 'E', 'F'));
    await clickHeader(page, 'dom', 'row', 3, ['Alt']);            // remove row D
    assert.deepEqual(await values(page), rows('C', 'E', 'F'));

    await clickHeader(page, 'dom', 'col', 2);
    assert.deepEqual(await values(page), rect('A3', 'H3'));
    await clickHeader(page, 'dom', 'col', 4, ['Shift']);          // cols 3…5
    assert.deepEqual(await values(page), rect('A3', 'H5'));

    // drag across row headers B → E
    const hb = await headerXY(page, 'dom', 'row', 1);
    const he = await headerXY(page, 'dom', 'row', 4);
    await clearLog(page);
    await dragPoints(page, [hb, he]);
    assert.deepEqual(await values(page), rows('B', 'C', 'D', 'E'));
    const l = await log(page);
    assert.equal(l.gestureEnds.dom.length, 1);
    assert.equal(l.gestureEnds.dom[0].source, 'header');
    // ctrl/cmd-drag across column headers adds columns 11–12
    await dragPoints(page, [await headerXY(page, 'dom', 'col', 10), await headerXY(page, 'dom', 'col', 11)], [MOD]);
    assert.equal((await values(page)).length, 48 + 16 - 8);

    // header <button>s are keyboard-activatable (Enter → click with detail 0)
    await page.evaluate(() => document.querySelector('#dom-plate [data-row-header="7"] button').focus());
    await page.keyboard.press('Enter');
    assert.deepEqual(await values(page), rows('H'));
  });
});

// ── keyboard ─────────────────────────────────────────────────────────────────

test('keyboard: arrows, shift-extend, clamping, Ctrl/Cmd+A, Escape, Space, Enter; marker + activedescendant', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'dom', 'A1');
    await press(page, 'ArrowUp');
    await press(page, 'ArrowLeft');
    assert.deepEqual(await values(page), ['A1'], 'clamped at the edges');
    await press(page, 'ArrowRight');
    await press(page, 'ArrowDown');
    assert.deepEqual(await values(page), ['B2']);
    let i = await info(page);
    assert.equal(i.modality, 'keyboard');
    assert.deepEqual(i.marked, ['B2'], 'data-focus follows the cursor across innerHTML re-renders');
    assert.equal(i.activedescendant, 'B2');

    await press(page, 'ArrowRight', ['Shift']);
    await press(page, 'ArrowRight', ['Shift']);
    await press(page, 'ArrowDown', ['Shift']);
    assert.deepEqual(await values(page), rect('B2', 'C4'));
    i = await info(page);
    assert.equal(i.anchor, 'B2');
    assert.equal(i.focus, 'C4');
    assert.deepEqual(await live(page), ['6 wells selected, B2–C4']);

    await press(page, 'a', ['Control']);
    assert.equal((await values(page)).length, 96);
    await press(page, 'Escape');
    assert.deepEqual(await values(page), []);
    assert.deepEqual(await live(page), ['No wells selected']);
    assert.equal((await info(page)).focus, 'C4', 'Escape keeps the cursor');
    await press(page, ' ');
    assert.deepEqual(await values(page), ['C4']);
    assert.deepEqual(await live(page), ['C4 selected']);
    await press(page, ' ');
    assert.deepEqual(await values(page), []);
    await press(page, 'Enter');
    assert.deepEqual((await log(page)).activated, ['C4']);
    await press(page, 'a', ['Meta']);
    assert.equal((await values(page)).length, 96, 'Cmd+A works too');
  });
});

test('keyboard: Shift+Space row, Ctrl/Cmd+Space column, Ctrl/Cmd+arrows move the cursor only, scattered selection', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'dom', 'C4');
    await press(page, ' ', ['Shift']);
    assert.deepEqual(await values(page), rows('C'));
    assert.equal((await info(page)).focus, 'C4', 'cursor stays');
    await press(page, ' ', ['Control']);
    assert.deepEqual(await values(page), rect('A4', 'H4'));

    await clickWell(page, 'dom', 'B2');
    await clearLog(page);
    await press(page, 'ArrowRight', ['Control']);
    await press(page, 'ArrowRight', ['Control']);
    await press(page, 'ArrowDown', ['Control']);
    let i = await info(page);
    assert.equal(i.focus, 'C4');
    assert.deepEqual(i.values, ['B2'], 'selection untouched by Ctrl+arrows');
    assert.deepEqual(i.marked, ['C4']);
    assert.equal((await log(page)).gestureEnds.dom.length, 0, 'cursor-only moves are not gestures');
    await press(page, ' ');
    await press(page, 'ArrowDown', [MOD]);
    await press(page, 'ArrowDown', [MOD]);
    await press(page, ' ');
    assert.deepEqual(await values(page), ['B2', 'C4', 'E4']);
    assert.equal((await log(page)).gestureEnds.dom.length, 2);
  });
});

test('keyboard: Home/End, Ctrl/Cmd+Home/End, PageUp/PageDown, Alt combos are ignored', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'dom', 'C5');
    await press(page, 'End');
    assert.deepEqual(await values(page), ['C12']);
    await press(page, 'Home', ['Shift']);
    assert.deepEqual(await values(page), rect('C1', 'C12'));
    await press(page, 'End', ['Control']);
    assert.deepEqual(await values(page), ['H12']);
    await press(page, 'Home', ['Control']);
    assert.deepEqual(await values(page), ['A1']);
    await clickWell(page, 'dom', 'B2');
    await press(page, 'PageDown');
    assert.deepEqual(await values(page), ['H2'], 'one page (the whole visible plate) down');
    await press(page, 'PageUp', ['Shift']);
    assert.deepEqual(await values(page), rect('A2', 'H2'));

    await page.evaluate(() => {
      window.__altPrevented = [];
      document.addEventListener('keydown', (e) => {
        if (e.altKey && !['Alt', 'Control', 'Meta', 'Shift'].includes(e.key)) window.__altPrevented.push(e.defaultPrevented);
      });
    });
    await press(page, 'ArrowLeft', ['Alt']);
    await press(page, 'a', ['Alt', 'Control']);
    assert.deepEqual(await page.evaluate(() => window.__altPrevented), [false, false], 'Alt combos reach the page untouched');
    assert.deepEqual(await values(page), rect('A2', 'H2'));
  });
});

test('keyboard: Tab lands on a cursor without selecting; focusWell(); double-click activates', async () => {
  await withFixture(async (page) => {
    await page.focus('#before-dom');
    await page.keyboard.press('Tab');
    let i = await info(page);
    assert.ok(i.activeIsContainer, 'the plate is ONE tab stop');
    assert.equal(i.focus, 'A1');
    assert.deepEqual(i.values, []);
    assert.deepEqual(i.marked, ['A1']);
    assert.equal(i.modality, 'keyboard');
    assert.equal((await log(page)).focusEvents.at(-1), 'A1');

    await page.evaluate(() => window.__pb.plates.dom.binder.focusWell('F9'));
    i = await info(page);
    assert.equal(i.focus, 'F9');
    assert.deepEqual(i.values, []);
    await press(page, 'ArrowRight', ['Shift']);
    assert.deepEqual(await values(page), ['F9', 'F10']);

    const { x, y } = await wellXY(page, 'dom', 'D5');
    await page.mouse.click(x, y, { clickCount: 1 });
    await page.mouse.click(x, y, { clickCount: 2 });
    assert.deepEqual((await log(page)).activated, ['D5']);
    assert.deepEqual(await values(page), ['D5']);
  });
});

// ── touch ────────────────────────────────────────────────────────────────────

test('touch (longpress default): tap selects, slip is still a tap, hold-then-drag selects without scrolling, swipe scrolls', async () => {
  await withFixture(async (page, { cdp }) => {
    const touch = touchFn(cdp);
    const b2 = await wellXY(page, 'dom', 'B2');
    await touch('touchStart', b2.x, b2.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), ['B2'], 'tap selects');

    // a 6 px finger slip across the well edge is still a tap on the first well
    const c2 = await wellXY(page, 'dom', 'C2');
    await sleep(500);
    await touch('touchStart', c2.right - 2, c2.y);
    await touch('touchMove', c2.right + 4, c2.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), ['C2']);

    await clearLog(page);
    const e5 = await wellXY(page, 'dom', 'E5');
    const g7 = await wellXY(page, 'dom', 'G7');
    await touch('touchStart', e5.x, e5.y);
    await sleep(400);                                             // > 280 ms hold arms the drag
    await touchPath(touch, e5, g7, 8);
    await touch('touchEnd');
    assert.deepEqual(await values(page), rect('E5', 'G7'));
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'armed drag does not scroll');
    const l = await log(page);
    assert.equal(l.gestureEnds.dom.length, 1);
    assert.equal(l.gestureEnds.dom[0].source, 'drag');

    const h = await headerXY(page, 'dom', 'col', 0);
    await touch('touchStart', h.x, h.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), rect('A1', 'H1'), 'header tap');

    // a quick swipe starting on a well scrolls the page and selects nothing
    await touch('touchStart', e5.x, e5.y);
    await touchPath(touch, e5, { x: e5.x, y: e5.y - 300 }, 10);
    await touch('touchEnd');
    await page.waitForFunction(() => window.scrollY > 50, { timeout: 3000 });
    assert.deepEqual(await values(page), rect('A1', 'H1'), 'selection unchanged by the swipe');
  }, { touch: true });
});

test('touch: pointercancel restores the selection from before the gesture', async () => {
  await withFixture(async (page, { cdp }) => {
    const touch = touchFn(cdp);
    await clickWell(page, 'dom', 'B2');
    await clearLog(page);
    const e5 = await wellXY(page, 'dom', 'E5');
    const f6 = await wellXY(page, 'dom', 'F6');
    await touch('touchStart', e5.x, e5.y);
    await sleep(400);
    await touchPath(touch, e5, f6, 4);
    await page.waitForFunction(() => window.__pb.values('dom').length === 4);
    await touch('touchCancel');
    await page.waitForFunction(() => window.__pb.values('dom').length === 1);
    assert.deepEqual(await values(page), ['B2']);
    assert.equal((await info(page)).anchor, 'B2');
    assert.equal((await log(page)).gestureEnds.dom.length, 0, 'a cancelled gesture does not end');
  }, { touch: true });
});

test('touch: touchDrag "immediate" drags at once (8 px threshold); touchTapMode "toggle" via setOptions', async () => {
  await withFixture(async (page, { cdp }) => {
    const touch = touchFn(cdp);
    await page.evaluate(() => window.__pb.rebind('svg', { touchDrag: 'immediate' }));
    assert.equal((await info(page, 'svg')).touchAction, 'none');
    const a1 = await wellXY(page, 'svg', 'A1');
    const c3 = await wellXY(page, 'svg', 'C3');
    await touch('touchStart', a1.x, a1.y);
    await touchPath(touch, a1, c3, 8);
    await touch('touchEnd');
    assert.deepEqual(await values(page, 'svg'), rect('A1', 'C3'));
    const d4 = await wellXY(page, 'svg', 'D4');
    await touch('touchStart', d4.x + 9, d4.y);
    await touch('touchMove', d4.x + 15, d4.y);                    // 6 px < 8 px threshold
    await touch('touchEnd');
    assert.deepEqual(await values(page, 'svg'), ['D4']);

    await page.evaluate(() => window.__pb.setOptions('dom', { touchTapMode: 'toggle' }));
    for (const id of ['A1', 'A2', 'B3']) {
      const p = await wellXY(page, 'dom', id);
      await touch('touchStart', p.x, p.y);
      await touch('touchEnd');
    }
    assert.deepEqual(await values(page), ['A1', 'A2', 'B3']);
    const p = await wellXY(page, 'dom', 'A1');
    await touch('touchStart', p.x, p.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), ['A2', 'B3'], 'second tap toggles off');
    const h = await headerXY(page, 'dom', 'row', 7);
    await touch('touchStart', h.x, h.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), ['A2', 'B3', ...rows('H')], 'header tap toggles the row in');
    await page.evaluate(() => window.__pb.setOptions('dom', { touchTapMode: 'replace' }));
    await touch('touchStart', p.x, p.y);
    await touch('touchEnd');
    assert.deepEqual(await values(page), ['A1']);
  }, { touch: true });
});

test('page scrolling outside (and wheel over) the plate is untouched', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'dom', 'C3');
    const r = await page.evaluate(() => {
      const outside = document.getElementById('outside');
      const ev = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, isPrimary: true });
      outside.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented, bodyTouch: getComputedStyle(document.body).touchAction };
    });
    assert.equal(r.prevented, false);
    assert.equal(r.bodyTouch, 'auto');
    const { x, y } = await wellXY(page, 'dom', 'D6');
    await page.mouse.move(x, y);
    await page.mouse.wheel({ deltaY: 400 });
    await page.waitForFunction(() => window.scrollY > 0, { timeout: 3000 });
    assert.deepEqual(await values(page), ['C3']);
  });
});

// ── ARIA ─────────────────────────────────────────────────────────────────────

function axFind(node, pred, out = []) {
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) axFind(ch, pred, out);
  return out;
}

test('ARIA: grid > row > columnheader/rowheader/gridcell with names; binder maintains aria-selected and labels', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'dom', 'B2');
    await clickWell(page, 'svg', 'C3');
    await clickWell(page, 'svg', 'C4', ['Shift']);
    for (const plate of ['dom', 'svg']) {
      const snap = await page.accessibility.snapshot({ root: await page.$(`#${plate}-plate`), interestingOnly: false });
      assert.equal(snap.role, 'grid');
      const rowNodes = (snap.children || []).filter((n) => n.role === 'row');
      assert.equal(rowNodes.length, 9, `${plate}: header row + 8 rows`);
      const ch = axFind(rowNodes[0], (n) => n.role === 'columnheader');
      assert.deepEqual(ch.map((n) => n.name), Array.from({ length: 12 }, (_, k) => String(k + 1)));
      const r2 = rowNodes[2];
      assert.deepEqual(axFind(r2, (n) => n.role === 'rowheader').map((n) => n.name), ['B']);
      const cells = axFind(r2, (n) => n.role === 'gridcell');
      assert.deepEqual(cells.map((n) => n.name), rect('B1', 'B12'));
      const allCells = rowNodes.flatMap((rn) => axFind(rn, (n) => n.role === 'gridcell'));
      assert.equal(allCells.length, 96);
      const selected = allCells.filter((n) => n.selected).map((n) => n.name);
      assert.deepEqual(selected, plate === 'dom' ? ['B2'] : ['C3', 'C4'], `${plate}: aria-selected maintained by the binder`);
    }
    // SVG wells had no name: the binder labels them; wellLabel overrides at runtime
    assert.equal(await page.$eval('#svg-plate [data-well="A1"]', (el) => el.getAttribute('aria-label')), 'A1');
    assert.equal(await page.$eval('#dom-plate [data-well="A1"]', (el) => el.getAttribute('aria-label')), null, 'text wells keep their own name');
    await page.evaluate(() => window.__pb.setOptions('svg', { wellLabel: (id) => id + ', Cq 24.1' }));
    assert.equal(await page.$eval('#svg-plate [data-well="B7"]', (el) => el.getAttribute('aria-label')), 'B7, Cq 24.1');
    assert.equal(await page.$eval('#svg-plate [data-well="C3"]', (el) => el.getAttribute('aria-selected')), 'true');
    // header <button>s inside the plate are not tab stops; container is
    assert.equal(await page.$eval('#dom-plate [data-col-header="0"] button', (b) => b.tabIndex), -1);
  });
});

test('guard rails: focusable wells get tabindex=-1; replacing a bound container warns once', async () => {
  await withFixture(async (page, { warnings }) => {
    const r = await page.evaluate(() => {
      const host = document.createElement('div');
      host.innerHTML = '<div id="tmp-plate"><button data-well="A1">A1</button><button data-well="A2" tabindex="3">A2</button></div>';
      document.body.appendChild(host);
      const el = document.getElementById('tmp-plate');
      const sel = labtoolsWellSelection({ format: '96' });
      const binder = labtoolsBindPlateSelection(el, { selection: sel, announce: false });
      const tabs = Array.from(el.querySelectorAll('button')).map((b) => b.getAttribute('tabindex'));
      host.innerHTML = '<div id="tmp-plate"></div>';             // tool replaced the bound element
      sel.set(['A1']);
      sel.set(['A2']);
      binder.destroy();
      return { tabs };
    });
    assert.deepEqual(r.tabs, ['-1', '-1']);
    await sleep(50);
    const w = warnings.filter((t) => /removed from the document while bound/.test(t));
    assert.equal(w.length, 1, 'warned exactly once');
  });
});

// ── SVG plate, paint mode, destroy ───────────────────────────────────────────

test('SVG plate: click, shift-click, drag, headers, keyboard', async () => {
  await withFixture(async (page) => {
    await clickWell(page, 'svg', 'B2');
    await clickWell(page, 'svg', 'C4', ['Shift']);
    assert.deepEqual(await values(page, 'svg'), rect('B2', 'C4'));
    await clickWell(page, 'svg', 'B3', [MOD]);
    assert.deepEqual(await values(page, 'svg'), rect('B2', 'C4').filter((w) => w !== 'B3'));
    await dragPath(page, 'svg', ['H12', 'F10']);
    assert.deepEqual(await values(page, 'svg'), rect('F10', 'H12'));
    await clickHeader(page, 'svg', 'row', 0);
    assert.deepEqual(await values(page, 'svg'), rect('A1', 'A12'));
    await clickHeader(page, 'svg', 'col', 11, [MOD]);
    await clickHeader(page, 'svg', 'col', 9, ['Shift']);           // anchor col 12 → cols 10…12
    assert.deepEqual(await values(page, 'svg'), rect('A10', 'H12'));
    await clickWell(page, 'svg', 'D4');
    assert.ok((await info(page, 'svg')).activeIsContainer, 'the <svg> itself takes focus');
    await press(page, 'ArrowRight');
    await press(page, 'ArrowDown', ['Shift']);
    assert.deepEqual(await values(page, 'svg'), ['D5', 'E5']);
    const i = await info(page, 'svg');
    assert.deepEqual(i.marked, ['E5']);
    assert.equal(i.activedescendant, 'E5', 'binder assigned an id to the SVG well');
    assert.deepEqual(await values(page, 'dom'), [], 'the DOM plate was never touched');
  });
});

test('paint drag mode; destroy() removes listeners and restores container + wells', async () => {
  await withFixture(async (page) => {
    await page.evaluate(() => window.__pb.rebind('svg', { dragMode: 'paint' }));
    await dragPath(page, 'svg', ['A1', 'A3', 'C3']);               // L-shaped stroke (rect would be 9)
    assert.deepEqual(await values(page, 'svg'), ['A1', 'A2', 'A3', 'B3', 'C3']);
    await dragPath(page, 'svg', ['E1', 'E4'], [MOD]);
    assert.deepEqual(await values(page, 'svg'), ['A1', 'A2', 'A3', 'B3', 'C3', 'E1', 'E2', 'E3', 'E4']);
    await dragPath(page, 'svg', ['G1', 'G8'], [], { steps: 1 });  // one big move still fills the gap
    assert.deepEqual(await values(page, 'svg'), rect('G1', 'G8'));

    assert.equal((await live(page)).length, 1, 'the SVG binder created its live region');
    await page.evaluate(() => window.__pb.destroy('svg'));
    const i = await info(page, 'svg');
    assert.equal(i.tabindex, null);
    assert.equal(i.touchAction, '');
    assert.equal(i.userSelect, '');
    assert.equal(i.modality, null);
    assert.deepEqual(i.marked, []);
    assert.equal(i.activedescendant, null);
    assert.equal(await page.$eval('#svg-plate [data-well="A1"]', (el) => el.getAttribute('aria-label')), null, 'binder labels removed');
    assert.equal((await live(page)).length, 0, 'live region removed');
    await clickWell(page, 'svg', 'D4');
    await dragPath(page, 'svg', ['B1', 'C2']);
    assert.deepEqual(await values(page, 'svg'), rect('G1', 'G8'), 'no listeners after destroy()');
  });
});

// ── chart export ─────────────────────────────────────────────────────────────

test('chart: labtoolsSvgToString inlines variables, stylesheet rules (incl. class over attribute), fixes namespaces', async () => {
  await withFixture(async (page) => {
    const r = await page.evaluate(() => {
      const svg = document.getElementById('chart');
      const s = labtoolsSvgToString(svg);
      const doc = new DOMParser().parseFromString(s, 'image/svg+xml');
      const root = doc.documentElement;
      const byId = (id) => doc.getElementById(id);
      // detached SVG built with setAttribute('xmlns' / 'xlink:href'): no duplicate xmlns, no unbound prefix
      const holder = document.createElement('div');
      const NS = 'http://www.w3.org/2000/svg';
      const det = document.createElementNS(NS, 'svg');
      det.setAttribute('xmlns', NS);
      det.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
      det.setAttribute('viewBox', '0 0 10 10');
      const defs = document.createElementNS(NS, 'defs');
      const sym = document.createElementNS(NS, 'rect');
      sym.setAttribute('id', 'sym'); sym.setAttribute('width', '10'); sym.setAttribute('height', '10'); sym.setAttribute('fill', 'var(--viz-test)');
      defs.appendChild(sym);
      const use = document.createElementNS(NS, 'use');
      use.setAttribute('xlink:href', '#sym');
      det.append(defs, use);
      holder.appendChild(det);
      const ds = labtoolsSvgToString(det);
      const dd = new DOMParser().parseFromString(ds, 'image/svg+xml');
      const hidden = new DOMParser().parseFromString(labtoolsSvgToString(document.getElementById('hidden-chart')), 'image/svg+xml');
      return {
        hasVar: s.includes('var('),
        parseError: !!doc.querySelector('parsererror'),
        xmlnsCount: (s.match(/\sxmlns="/g) || []).length,
        width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox'),
        rootStyle: root.getAttribute('style') || '',
        r1: byId('r1').getAttribute('fill'), r1Style: byId('r1').style.fill,
        r2: byId('r2').getAttribute('fill'),
        r3Style: byId('r3').style.fill,
        labelFill: byId('label').style.fill,
        axisStroke: byId('axis').style.stroke,
        skipGone: !byId('skip'),
        liveUntouched: svg.querySelector('#r1').getAttribute('fill') === 'var(--viz-test)' && !!svg.querySelector('#skip'),
        det: {
          parseError: !!dd.querySelector('parsererror'),
          xmlnsCount: (ds.match(/\sxmlns="/g) || []).length,
          href: dd.querySelector('use').getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
          fill: dd.getElementById('sym').getAttribute('fill'),
          back: det.parentNode === holder && !det.isConnected,
        },
        hiddenVisibility: hidden.documentElement.style.visibility,
        withBg: (() => {
          const b = new DOMParser().parseFromString(labtoolsSvgToString(svg, { background: '#ffffff' }), 'image/svg+xml');
          const first = b.documentElement.firstElementChild;
          return first.tagName + ':' + first.getAttribute('fill') + ':' + first.getAttribute('width');
        })(),
        notSvg: labtoolsSvgToString(null),
      };
    });
    assert.equal(r.hasVar, false, 'no var() left');
    assert.equal(r.parseError, false, 'well-formed XML');
    assert.equal(r.xmlnsCount, 1);
    assert.equal(r.width, '200');
    assert.equal(r.height, '100');
    assert.equal(r.viewBox, '0 0 200 100');
    assert.match(r.rootStyle, /font-family:\s*Arial/, 'root font-family resolved from var(--font-test)');
    assert.match(r.rootStyle, /visibility:\s*visible/);
    assert.equal(r.r1, 'rgb(255, 0, 0)');
    assert.equal(r.r1Style, '', 'attribute already correct → not duplicated into style');
    assert.equal(r.r2, 'rgb(0, 255, 0)', 'scoped custom property resolved on the live element');
    assert.equal(r.r3Style, 'rgb(1, 2, 3)', 'class rule that beats the fill attribute is inlined');
    assert.equal(r.labelFill, 'rgb(18, 52, 86)');
    assert.equal(r.axisStroke, 'rgb(0, 0, 255)', 'class-styled stroke inlined');
    assert.ok(r.skipGone);
    assert.ok(r.liveUntouched, 'live SVG is not modified');
    assert.deepEqual(r.det, { parseError: false, xmlnsCount: 1, href: '#sym', fill: 'rgb(255, 0, 0)', back: true });
    assert.equal(r.hiddenVisibility, 'visible', 'SVG inside a visibility:hidden host exports visible');
    assert.equal(r.withBg, 'rect:#ffffff:200');
    assert.equal(r.notSvg, '');
  });
});

test('chart: labtoolsSvgToPng — pixels, scale, area clamp, blob: URL for large SVGs, hidden host; exports use common helpers', async () => {
  await withFixture(async (page) => {
    const r = await page.evaluate(async () => {
      const decode = async (blob) => {
        const bmp = await createImageBitmap(blob);
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = c.getContext('2d');
        ctx.drawImage(bmp, 0, 0);
        return { w: bmp.width, h: bmp.height, px: (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data) };
      };
      const svg = document.getElementById('chart');
      const blob = await labtoolsSvgToPng(svg, { scale: 2 });
      const img = await decode(blob);
      const sig = Array.from(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));

      const clamped = await decode(await labtoolsSvgToPng(svg, { scale: 4, maxArea: 20000 }));
      const NS = 'http://www.w3.org/2000/svg';
      const huge = document.createElementNS(NS, 'svg');
      huge.setAttribute('viewBox', '0 0 4000 4000');
      huge.innerHTML = '<rect width="4000" height="4000" fill="#0000ff"/>';
      const hugeImg = await decode(await labtoolsSvgToPng(huge, { scale: 2 }));

      const made = [];
      const orig = URL.createObjectURL;
      URL.createObjectURL = (b) => { made.push(b.type); return orig.call(URL, b); };
      await labtoolsSvgToPng(svg);
      const smallUsedBlob = made.length;
      const big = document.createElementNS(NS, 'svg');
      big.setAttribute('viewBox', '0 0 10 10');
      big.innerHTML = '<desc>' + 'x'.repeat(1100000) + '</desc><rect width="10" height="10" fill="#00ff00"/>';
      const bigImg = await decode(await labtoolsSvgToPng(big, { scale: 1 }));
      URL.createObjectURL = orig;

      const hiddenImg = await decode(await labtoolsSvgToPng(document.getElementById('hidden-chart'), { scale: 1 }));

      const got = {};
      window.labtoolsDownloadText = (name, text, mime) => { got.svg = { name, head: text.slice(0, 38), mime }; };
      window.labtoolsDownloadBlob = (name, b) => { got.png = { name, type: b.type, size: b.size }; };
      const text = labtoolsExportSvg(svg, 'fig.svg');
      const pngBlob = await labtoolsExportPng(svg, 'fig.png', { scale: 1 });
      let rejected = false;
      try { await labtoolsSvgToPng(null); } catch (_) { rejected = true; }
      return {
        type: blob.type, size: blob.size, w: img.w, h: img.h, sig,
        red: img.px(100, 60), green: img.px(300, 60), override: img.px(20, 135), skipArea: img.px(300, 180), bg: img.px(140, 140),
        clamped: [clamped.w, clamped.h], huge: [hugeImg.w, hugeImg.h, hugeImg.px(4000, 4000)],
        smallUsedBlob, bigBlobTypes: made, bigPx: bigImg.px(5, 5),
        hidden: [hiddenImg.w, hiddenImg.px(10, 5)],
        got, textStart: text.slice(0, 5), pngW: (await createImageBitmap(pngBlob)).width, rejected,
      };
    });
    assert.equal(r.type, 'image/png');
    assert.ok(r.size > 200);
    assert.deepEqual(r.sig, [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(r.w, 400);
    assert.equal(r.h, 200);
    assert.deepEqual(r.red, [255, 0, 0, 255], 'var(--viz-test) rendered red');
    assert.deepEqual(r.green, [0, 255, 0, 255], 'scoped override rendered green');
    assert.deepEqual(r.override, [1, 2, 3, 255], 'class rule over attribute rendered');
    assert.deepEqual(r.skipArea, [255, 255, 255, 255], 'skipped element not drawn');
    assert.deepEqual(r.bg, [255, 255, 255, 255], 'white background by default');
    assert.deepEqual(r.clamped, [200, 100], 'maxArea clamps the scale');
    assert.deepEqual(r.huge.slice(0, 2), [4096, 4096], 'default area limit 16,777,216 px');
    assert.deepEqual(r.huge[2], [0, 0, 255, 255]);
    assert.equal(r.smallUsedBlob, 0, 'small SVGs use a data: URL');
    assert.deepEqual(r.bigBlobTypes, ['image/svg+xml;charset=utf-8'], 'large SVGs use a blob: URL');
    assert.deepEqual(r.bigPx, [0, 255, 0, 255]);
    assert.equal(r.hidden[0], 20);
    assert.deepEqual(r.hidden[1], [255, 0, 0, 255], 'hidden-host SVG renders, not blank');
    assert.equal(r.got.svg.name, 'fig.svg');
    assert.equal(r.got.svg.head, '<?xml version="1.0" encoding="UTF-8"?>');
    assert.match(r.got.svg.mime, /^image\/svg\+xml/);
    assert.equal(r.textStart, '<?xml');
    assert.equal(r.got.png.name, 'fig.png');
    assert.equal(r.got.png.type, 'image/png');
    assert.equal(r.pngW, 200);
    assert.ok(r.rejected, 'non-SVG input rejects');
  });
});
