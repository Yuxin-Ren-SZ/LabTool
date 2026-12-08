#!/usr/bin/env node
/**
 * Dev tooling — capture screenshots of LabTools pages in headless Chromium.
 * Used for UI review (human or agent). Never imported by shipped code.
 *
 * Usage:
 *   node scripts/screenshot.mjs <path> <out.png> [options]
 *
 *   <path>            page path relative to repo root, e.g. tools/cell-count/index.html
 *                     (may include ?query)
 *   <out.png>         output file
 *
 * Options:
 *   --width <px>      viewport width (default 1280)
 *   --height <px>     viewport height (default 900)
 *   --full            capture the full scrollable page
 *   --setup <file>    JS file whose contents run in the page after load (may be async;
 *                     use it to seed state via test hooks, click tabs, etc.)
 *   --eval "<js>"     inline JS to run after load (after --setup)
 *   --wait <ms>       extra settle time after setup (default 300)
 *   --selector <css>  screenshot only this element
 *   --clear-storage   clear localStorage/IndexedDB workbench before load
 *   --print           emulate print media
 *
 * Console errors and page errors are printed to stderr; exit code 2 if any occurred.
 *
 * If the bundled Chromium fails to launch, set PUPPETEER_EXECUTABLE_PATH, e.g.
 *   PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
 */
import puppeteer from 'puppeteer';
import { readFileSync } from 'node:fs';
import { startServer } from '../tests/e2e/server.mjs';

function parseArgs(argv) {
  const out = { _: [], width: 1280, height: 900, wait: 300 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--full') out.full = true;
    else if (a === '--clear-storage') out.clearStorage = true;
    else if (a === '--print') out.print = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const [pagePath, outFile] = args._;
if (!pagePath || !outFile) {
  console.error('usage: node scripts/screenshot.mjs <path> <out.png> [--width N] [--full] [--setup file.js] [--eval js] [--selector css]');
  process.exit(1);
}

const server = await startServer();
const browser = await puppeteer.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
let hadErrors = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: Number(args.width), height: Number(args.height), deviceScaleFactor: 1 });
  page.on('pageerror', (e) => { hadErrors = true; console.error('pageerror:', e.message); });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource/i.test(t)) return;
    hadErrors = true;
    console.error('console.error:', t);
  });

  const url = `${server.baseURL}/${pagePath.replace(/^\//, '')}`;
  if (args.clearStorage) {
    await page.goto(`${server.baseURL}/index.html`, { waitUntil: 'load' });
    await page.evaluate(async () => {
      try { localStorage.clear(); } catch {}
      try { if (window.workbench) await window.workbench.clear(); } catch {}
    });
  }
  if (args.print) await page.emulateMediaType('print');
  await page.goto(url, { waitUntil: 'load' });

  if (args.setup) {
    const code = readFileSync(args.setup, 'utf8');
    await page.evaluate(`(async () => { ${code}\n })()`);
  }
  if (args.eval) {
    await page.evaluate(`(async () => { ${args.eval}\n })()`);
  }
  await new Promise((r) => setTimeout(r, Number(args.wait)));

  if (args.selector) {
    const el = await page.$(args.selector);
    if (!el) throw new Error('selector not found: ' + args.selector);
    await el.screenshot({ path: outFile });
  } else {
    await page.screenshot({ path: outFile, fullPage: !!args.full });
  }
  console.log('saved', outFile);
} finally {
  await browser.close();
  await server.close();
}
process.exit(hadErrors ? 2 : 0);
