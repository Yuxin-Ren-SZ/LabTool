/**
 * e2e for the drawn tool icons (assets/js/labtools-icons.js): the hub cards,
 * the app-bar Tools menu and every tool's page title render the inline SVG,
 * not the registry emoji, without page errors.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { startServer } from './server.mjs';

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

async function withPage(path, fn) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console.error: ' + m.text());
  });
  try {
    await page.goto(server.baseURL + path, { waitUntil: 'load' });
    await fn(page);
    assert.deepEqual(errors, [], `no page errors on ${path}`);
  } finally {
    await page.close();
  }
}

test('hub: every tool card shows its drawn icon at 24 px in the 40 px tile', async () => {
  await withPage('/index.html', async (page) => {
    const cards = await page.evaluate(() => [...document.querySelectorAll('.hub-card')].map((c) => {
      const svg = c.querySelector('.hub-card-icon svg.lt-tool-icon');
      const r = svg && svg.getBoundingClientRect();
      return { id: c.dataset.id, svg: !!svg, w: r && Math.round(r.width), text: c.querySelector('.hub-card-icon').textContent };
    }));
    const ids = await page.evaluate(() => LABTOOLS_REGISTRY.map((t) => t.id));
    assert.equal(cards.length, ids.length);
    for (const c of cards) {
      assert.ok(c.svg, `${c.id} card has an svg`);
      assert.equal(c.w, 24, `${c.id} icon width`);
      assert.equal(c.text, '', `${c.id} shows no emoji`);
    }
  });
});

test('tool pages: the title icon and every Tools-menu entry are drawn icons', async () => {
  const ids = await (async () => {
    let out = [];
    await withPage('/index.html', async (page) => { out = await page.evaluate(() => LABTOOLS_REGISTRY.map((t) => t.id)); });
    return out;
  })();
  for (const id of ids) {
    await withPage(`/tools/${id}/index.html`, async (page) => {
      const got = await page.evaluate(() => {
        const title = document.querySelector('.lt-page-title .lt-page-icon svg.lt-tool-icon');
        const items = [...document.querySelectorAll('.lt-appbar-menu-item')];
        return {
          title: !!title,
          titleW: title ? Math.round(title.getBoundingClientRect().width) : 0,
          menu: items.length,
          menuSvg: items.filter((a) => a.querySelector('.lt-appbar-menu-icon svg.lt-tool-icon')).length,
          current: (document.querySelector('.lt-appbar-menu-item[aria-current="page"] .lt-appbar-menu-icon svg') || {}).outerHTML || '',
        };
      });
      assert.ok(got.title, `${id}: page title icon`);
      assert.equal(got.titleW, 24, `${id}: title icon size`);
      assert.ok(got.menu === ids.length && got.menuSvg === ids.length, `${id}: menu icons ${got.menuSvg}/${got.menu}`);
      assert.match(got.current, /width="20"/, `${id}: current menu icon is 20 px`);
    });
  }
});
