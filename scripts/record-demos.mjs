#!/usr/bin/env node
/**
 * Dev tooling — record the Microplate Layout Planner's help clips (D-28 trial).
 * Never imported by shipped code. Needs puppeteer (devDependency) and ffmpeg
 * with libx264 on the PATH; it is run by hand, not in CI.
 *
 * Usage:
 *   npm run demos:record                 # all topics
 *   node scripts/record-demos.mjs replicate series   # some topics
 *   node scripts/record-demos.mjs --keep-frames      # keep the PNG frames (in the OS temp dir)
 *
 * Each topic drives the real page with real mouse and keyboard input, draws a
 * pointer on top, captures fixed-rate frames (so the clip doesn't depend on how
 * fast this machine is) and encodes tools/microplate-layout-planner/help/<topic>.mp4
 * plus a <topic>.jpg poster (the last frame).
 *
 * A topic's steps start at fixed times. tool.js HELP_TOPICS uses the same
 * times to jump between steps, and this script stops if the two disagree.
 * After a UI change, re-record and check the clips (tests/review.html).
 */
import puppeteer from 'puppeteer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tests/e2e/server.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL_DIR = join(ROOT, 'tools', 'microplate-layout-planner');
const OUT_DIR = join(TOOL_DIR, 'help');
const TOOL = 'microplate-layout-planner';
const FPS = 12;
const VIEW = { width: 1000, height: 676 };
/** Crop below the app bar: 1000 × 624 (about 16:10; H.264 needs even sizes). */
const CLIP = { x: 0, y: 52, width: 1000, height: 624 };
const SIZE_BUDGET = 200 * 1024;

const args = process.argv.slice(2);
const keepFrames = args.includes('--keep-frames');
const only = args.filter((a) => !a.startsWith('--'));

// ── Seed layouts (plate-layout payloads, applied through the test hook) ────

const BASE_FIELDS = [
  { id: 'group', key: 'group', name: 'Group', kind: 'category' },
  { id: 'sample', key: 'sample', name: 'Sample ID', kind: 'text' },
  { id: 'gene', key: 'gene', name: 'Gene', kind: 'text' },
];
const BASE_CATS = {
  group: [
    { id: 'c1', name: 'Control', color: '#0072B2' },
    { id: 'c2', name: 'Treatment', color: '#E69F00' },
  ],
};
const plate = (assignments) => [{ name: 'Plate 1', plateType: '96', cutCorners: ['top-left'], assignments }];

const SEEDS = {
  paint: { plates: plate({}), fields: BASE_FIELDS, categoriesByField: BASE_CATS },
  replicate: {
    plates: plate({
      A1: { group: 'c1', sample: 'S1' },
      A2: { group: 'c1', sample: 'S2' },
      A3: { group: 'c2', sample: 'S3' },
    }),
    fields: BASE_FIELDS,
    categoriesByField: BASE_CATS,
    ui: { labelFieldId: 'sample' },
  },
  series: {
    plates: plate({}),
    fields: BASE_FIELDS.concat([{ id: 'conc', key: 'conc', name: 'Concentration', kind: 'number', unit: 'uM', scale: 'auto' }]),
    categoriesByField: BASE_CATS,
    ui: { colorFieldId: 'conc', labelFieldId: 'conc' },
  },
  fields: {
    plates: plate({
      A1: { group: 'c1', conc: 100, moi: 'c3' }, A2: { group: 'c1', conc: 10, moi: 'c4' },
      B1: { group: 'c2', conc: 100, moi: 'c3' }, B2: { group: 'c2', conc: 10, moi: 'c4' },
    }),
    fields: BASE_FIELDS.concat([
      { id: 'conc', key: 'conc', name: 'Concentration', kind: 'number', unit: 'uM', scale: 'auto' },
      { id: 'moi', key: 'moi', name: 'Virus MOI', kind: 'category' },
    ]),
    categoriesByField: Object.assign({}, BASE_CATS, {
      moi: [{ id: 'c3', name: 'MOI 1', color: '#009E73' }, { id: 'c4', name: 'MOI 5', color: '#CC79A7' }],
    }),
  },
};

// ── Recorder: fixed-rate frames + a drawn pointer ──────────────────────────

const POINTER_JS = `(() => {
  if (document.getElementById('demo-pointer')) return;
  const css = document.createElement('style');
  css.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' +
    '#demo-pointer{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:22px;height:22px;transform:translate(-3px,-2px)}' +
    '#demo-ring{position:fixed;z-index:2147483646;pointer-events:none;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;' +
    'border:3px solid #3366cc;background:rgba(51,102,204,.18);display:none}';
  document.head.appendChild(css);
  const p = document.createElement('div');
  p.id = 'demo-pointer';
  p.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2l14 9.5-6.2 1.1 3.6 6.8-2.6 1.3-3.6-6.8L3.5 18z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const r = document.createElement('div');
  r.id = 'demo-ring';
  document.body.appendChild(r);
  document.body.appendChild(p);
  window.__demoPointer = (x, y, ring) => {
    p.style.left = x + 'px'; p.style.top = y + 'px';
    r.style.left = x + 'px'; r.style.top = y + 'px';
    r.style.display = ring ? 'block' : 'none';
  };
})()`;

function createRecorder(page, frameDir) {
  let frame = 0;
  let pos = { x: 500, y: 400 };
  let ring = 0;
  const rec = {
    get time() { return frame / FPS; },
    async snap() {
      // The clip is in document coordinates: follow the page scroll so the
      // crop stays the viewport area below the sticky app bar.
      const scroll = await page.evaluate((x, y, r) => { window.__demoPointer(x, y, r); return { x: window.scrollX, y: window.scrollY }; }, pos.x, pos.y, ring > 0);
      if (ring > 0) ring -= 1;
      const clip = { ...CLIP, x: CLIP.x + scroll.x, y: CLIP.y + scroll.y };
      await page.screenshot({ path: join(frameDir, 'f' + String(frame).padStart(5, '0') + '.png'), clip, captureBeyondViewport: false });
      frame += 1;
    },
    async hold(seconds) { const n = Math.round(seconds * FPS); for (let i = 0; i < n; i++) await rec.snap(); },
    /** Capture frames until `t` seconds (a step boundary). Fails if we are already past it. */
    async until(t, label) {
      const target = Math.round(t * FPS);
      if (frame > target) throw new Error(label + ': ran to ' + rec.time.toFixed(2) + 's, past the step start ' + t + 's. Lengthen the step.');
      while (frame < target) await rec.snap();
    },
    async center(selector) {
      const box = await page.$eval(selector, (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      return box;
    },
    /** Glide the pointer (and the real mouse) to a point over `seconds`. */
    async glide(to, seconds = 0.5, opts = {}) {
      const n = Math.max(1, Math.round(seconds * FPS));
      const from = { ...pos };
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        pos = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
        await page.mouse.move(pos.x, pos.y, opts.steps ? { steps: opts.steps } : undefined);
        await rec.snap();
      }
    },
    async moveTo(selector, seconds) { await rec.glide(await rec.center(selector), seconds); },
    /**
     * Smoothly scroll the inspector rail (sticky, with its own scroll) so
     * `selector`'s top sits `offset` px below the rail's top; null = back to the top.
     */
    async scrollRail(selector, seconds = 0.6, offset = 8) {
      const { from, to } = await page.evaluate((sel, off) => {
        const rail = document.querySelector('.mp-rail');
        const target = sel ? document.querySelector(sel) : null;
        const top = target ? rail.scrollTop + target.getBoundingClientRect().top - rail.getBoundingClientRect().top - off : 0;
        return { from: rail.scrollTop, to: Math.max(0, Math.min(top, rail.scrollHeight - rail.clientHeight)) };
      }, selector, offset);
      const n = Math.max(1, Math.round(seconds * FPS));
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        await page.evaluate((y) => { document.querySelector('.mp-rail').scrollTop = y; }, from + (to - from) * e);
        await rec.snap();
      }
    },
    async click(selector, seconds = 0.5, opts = {}) {
      if (selector) await rec.moveTo(selector, seconds);
      if (opts.shift) await page.keyboard.down('Shift');
      await page.mouse.down();
      await page.mouse.up();
      if (opts.shift) await page.keyboard.up('Shift');
      ring = 3;
      await rec.hold(0.35);
    },
    async drag(fromSel, toSel, seconds = 0.8) {
      await rec.moveTo(fromSel, 0.5);
      await page.mouse.down();
      ring = 2;
      await rec.glide(await rec.center(toSel), seconds, { steps: 3 });
      await page.mouse.up();
      await rec.hold(0.3);
    },
    async type(selector, text) {
      await rec.click(selector, 0.4);
      await page.evaluate((s) => { const el = document.querySelector(s); el.select(); }, selector);
      for (const ch of text) { await page.keyboard.type(ch); await rec.snap(); }
    },
    async select(selector, value) {
      await rec.click(selector, 0.4);
      await page.select(selector, value);
      await rec.hold(0.3);
    },
    get frames() { return frame; },
  };
  return rec;
}

const well = (id) => '#plate-grid [data-well="' + id + '"]';

// ── Demos: steps start at the times tool.js HELP_TOPICS uses ───────────────

const DEMOS = {
  paint: {
    end: 15.5,
    steps: [
      { at: 0, run: async (r) => { await r.hold(0.4); await r.click(well('A1')); await r.click(well('C3'), 0.6, { shift: true }); } },
      { at: 3, run: async (r) => { await r.moveTo('#active-field', 0.5); await r.hold(0.5); await r.click('.mp-value[data-cat="c2"] .lt-count'); } },
      { at: 6, run: async (r) => {
        await r.click('#assign-btn');
        await r.click('#mode-seg [data-value="paint"]');
        await r.drag(well('E1'), well('E6'), 0.9);
      } },
      { at: 10, run: async (r) => {
        await r.click('#mode-seg [data-value="select"]', 0.4);
        await r.drag(well('A1'), well('C3'), 0.6);
        await r.click('#copy-btn', 0.5);
        await r.click(well('A7'), 0.6);
        await r.click('#paste-btn', 0.5);
      } },
    ],
  },
  replicate: {
    end: 11.5,
    steps: [
      { at: 0, run: async (r) => { await r.hold(0.3); await r.moveTo(well('A1'), 0.6); await r.moveTo(well('A3'), 0.7); } },
      { at: 3, run: async (r) => { await r.drag(well('A1'), well('A3'), 0.6); await r.click('#tab-fill', 0.6); } },
      { at: 5.5, run: async (r) => { await r.click('#rep-factor [data-value="3"]', 0.5); await r.click('#rep-dir [data-value="across"]', 0.5); await r.moveTo('#replicate-btn', 0.5); } },
      { at: 8, run: async (r) => { await r.click('#replicate-btn', 0.3); await r.moveTo(well('A6'), 0.6); } },
    ],
  },
  series: {
    end: 13,
    steps: [
      { at: 0, run: async (r) => { await r.hold(0.3); await r.drag(well('A1'), well('A8'), 0.9); } },
      { at: 2.5, run: async (r) => {
        await r.click('#tab-fill', 0.4);
        await r.scrollRail('#series-title', 0.6);
        await r.select('#series-field', 'conc');
        await r.click('#series-mode [data-value="dilution"]', 0.4);
        await r.type('#series-start', '100');
      } },
      { at: 7, run: async (r) => { await r.moveTo('#series-preview', 0.6); } },
      { at: 9.5, run: async (r) => { await r.click('#series-btn', 0.5); await r.moveTo(well('A5'), 0.7); } },
    ],
  },
  fields: {
    end: 13,
    steps: [
      { at: 0, run: async (r) => { await r.click('#tab-fields', 0.6); await r.moveTo('#field-list .mp-field:nth-child(1) .mp-field-name', 0.6); } },
      { at: 3, run: async (r) => {
        await r.moveTo('#field-list .mp-field:nth-child(1) .mp-field-kind', 0.5);
        await r.moveTo('#field-list .mp-field:nth-child(2) .mp-field-kind', 0.5);
        await r.moveTo('#field-list .mp-field:nth-child(4) .mp-field-kind', 0.5);
      } },
      { at: 6, run: async (r) => {
        await r.click('#add-field-btn', 0.6);
        await r.moveTo('#picker-builtin .mp-picker-row:nth-child(2) .mp-picker-item', 0.5);
        await r.click('#picker-builtin .mp-picker-row:nth-child(1) .mp-picker-item', 0.5);
      } },
      { at: 9.5, run: async (r) => { await r.click('#field-list .mp-field:nth-child(5) .mp-field-save', 0.7); } },
    ],
  },
};

/** Step start times per topic from tool.js HELP_TOPICS (the two must agree). */
function toolStepTimes() {
  const src = readFileSync(join(TOOL_DIR, 'tool.js'), 'utf8');
  const block = src.slice(src.indexOf('const HELP_TOPICS'), src.indexOf('function openHelp'));
  const out = {};
  const re = /id: '([a-z]+)'[\s\S]*?steps: \[([\s\S]*?)\n {6}\]/g;
  let m;
  while ((m = re.exec(block))) out[m[1]] = [...m[2].matchAll(/start: ([\d.]+)/g)].map((x) => Number(x[1]));
  return out;
}

async function recordTopic(browser, baseURL, topic) {
  const demo = DEMOS[topic];
  const want = toolStepTimes()[topic];
  const have = demo.steps.map((s) => s.at);
  if (!want || want.join() !== have.join()) {
    throw new Error(topic + ': step times in tool.js HELP_TOPICS (' + want + ') and this script (' + have + ') differ.');
  }
  const page = await browser.newPage();
  await page.setViewport({ ...VIEW, deviceScaleFactor: 1 });
  await page.goto(baseURL + '/tools/' + TOOL + '/index.html', { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  // Help counts as seen, so the app bar shows no "new" dot in any frame.
  await page.evaluate((k) => localStorage.setItem(k, 'true'), 'labtools:' + TOOL + ':help-seen:v1');
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction((t) => window.__labtoolsTestHooks && window.__labtoolsTestHooks[t], {}, TOOL);
  const seed = SEEDS[topic];
  await page.evaluate((t, data) => {
    const { ui, ...payload } = data;
    window.__labtoolsTestHooks[t].apply(payload);
    if (ui && ui.colorFieldId) { const s = document.getElementById('color-by'); s.value = ui.colorFieldId; s.dispatchEvent(new Event('change')); }
    if (ui && ui.labelFieldId) { const s = document.getElementById('label-by'); s.value = ui.labelFieldId; s.dispatchEvent(new Event('change')); }
    document.querySelectorAll('.lt-toast').forEach((el) => el.remove());
  }, TOOL, seed);
  // Start with the canvas and inspector at the top of the clip.
  await page.evaluate(() => {
    const top = document.getElementById('canvas-card').getBoundingClientRect().top + window.scrollY - 60;
    window.scrollTo(0, top);
  });
  await page.evaluate(POINTER_JS);

  const frameDir = mkdtempSync(join(tmpdir(), 'labtools-demo-' + topic + '-'));
  const rec = createRecorder(page, frameDir);
  for (const step of demo.steps) {
    await rec.until(step.at, topic + ' step at ' + step.at + 's');
    await step.run(rec);
  }
  await rec.until(demo.end, topic + ' end');
  await page.close();

  const mp4 = join(OUT_DIR, topic + '.mp4');
  const poster = join(OUT_DIR, topic + '.jpg');
  const keys = demo.steps.map((s) => s.at).join(',');
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frameDir, 'f%05d.png'),
    '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '33', '-tune', 'stillimage', '-pix_fmt', 'yuv420p',
    '-force_key_frames', keys, '-movflags', '+faststart', '-an', mp4,
  ]);
  const last = join(frameDir, 'f' + String(rec.frames - 1).padStart(5, '0') + '.png');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', last, '-vf', 'scale=800:-1', '-q:v', '5', poster]);
  if (keepFrames) console.log('  frames kept in ' + frameDir);
  else rmSync(frameDir, { recursive: true, force: true });
  const size = statSync(mp4).size;
  console.log(topic.padEnd(10) + (size / 1024).toFixed(0).padStart(5) + ' KB  ' + rec.time.toFixed(1) + ' s  poster ' +
    (statSync(poster).size / 1024).toFixed(0) + ' KB' + (size > SIZE_BUDGET ? '  OVER BUDGET (' + SIZE_BUDGET / 1024 + ' KB)' : ''));
  return size;
}

try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); } catch {
  console.error('record-demos: ffmpeg not found on the PATH (needs libx264).');
  process.exit(1);
}
const topics = only.length ? only : Object.keys(DEMOS);
const unknown = topics.filter((t) => !DEMOS[t]);
if (unknown.length) { console.error('record-demos: unknown topic(s) ' + unknown.join(', ')); process.exit(1); }

const server = await startServer();
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] });
let total = 0;
try {
  for (const t of topics) total += await recordTopic(browser, server.baseURL, t);
  console.log('total     ' + (total / 1024).toFixed(0).padStart(5) + ' KB');
} finally {
  await browser.close();
  await server.close();
}
