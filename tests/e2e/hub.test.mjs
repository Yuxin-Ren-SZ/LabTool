/**
 * e2e for the registry-driven hub (index.html): search ("/" focus, aliases,
 * Enter opens the top match, Escape clears, empty state), recent tools,
 * responsive workflows placement, cards and layout at 360 px.
 * Navigation to tool pages is intercepted, so tool pages under active
 * development never load here.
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

async function withHub(fn, { width = 1280, height = 900, recent = null } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  const errors = [];
  const navigations = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console.error: ' + m.text());
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.isNavigationRequest() && req.url().includes('/tools/')) {
      navigations.push(req.url().replace(server.baseURL, ''));
      req.abort();
    } else {
      req.continue();
    }
  });
  try {
    await page.goto(server.baseURL + '/index.html', { waitUntil: 'load' });
    await page.evaluate((r) => {
      localStorage.clear();
      if (r) localStorage.setItem('labtools:recent-tools:v1', JSON.stringify(r));
    }, recent);
    await page.reload({ waitUntil: 'load' });
    await fn(page, navigations);
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await page.close();
  }
}

const until = (page, fn, arg) => page.waitForFunction(fn, { timeout: 5000, polling: 25 }, arg);
const typeQuery = (page, q) => page.evaluate((v) => {
  const s = document.getElementById('toolSearch');
  s.value = v;
  s.dispatchEvent(new Event('input'));
}, q);

test('hub: renders every registry tool with correct hrefs and status badges', async () => {
  await withHub(async (page) => {
    const cards = await page.evaluate(() => [...document.querySelectorAll('.hub-card')].map((a) => ({
      id: a.dataset.id, href: a.getAttribute('href'), badge: a.querySelector('.lt-badge')?.textContent || null,
    })));
    const ids = await page.evaluate(() => window.LABTOOLS_REGISTRY.map((t) => t.id));
    assert.deepEqual(cards.map((c) => c.id).sort(), ids.sort());
    for (const c of cards) assert.equal(c.href, `tools/${c.id}/index.html`);
    // D-22: every tool is live, so no card carries a status badge (the paused path stays supported).
    assert.deepEqual(cards.filter((c) => c.badge).map((c) => [c.id, c.badge]), []);
    assert.equal(await page.evaluate(() => document.body.dataset.tool), 'hub');
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:recent-tools:v1')), null, 'hub not recorded');
    assert.ok(await page.evaluate(() => /Made by Yuxin with Claude and GitHub Copilot/.test(document.querySelector('.lt-footer').textContent)));
  });
});

test('hub: "/" focuses search, alias matches, Enter opens the top match', async () => {
  await withHub(async (page, navigations) => {
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('/');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'toolSearch');
    assert.equal(await page.evaluate(() => document.getElementById('toolSearch').value), '', '"/" not typed');
    await page.keyboard.type('ddct');
    assert.equal(await page.evaluate(() => document.querySelector('.hub-card.is-top')?.dataset.id), 'qpcr-analysis');
    assert.match(await page.evaluate(() => document.getElementById('hubSearchStatus').textContent), /Press Enter to open qPCR Analysis/);
    for (const [q, id] of [['nanodrop', 'rt-calc'], ['pierce', 'bca-assay'], ['96-well', 'microplate-layout-planner'], ['c1v1', 'seeding-calc']]) {
      await typeQuery(page, q);
      assert.equal(await page.evaluate(() => document.querySelector('.hub-card.is-top')?.dataset.id), id, q);
    }
    await page.focus('#toolSearch');
    await page.keyboard.press('Enter');
    await until(page, () => true);
    assert.deepEqual(navigations, ['/tools/seeding-calc/index.html']);
  });
});

test('hub: searching hides recent/workflows/roadmap; Escape clears; empty state is safe', async () => {
  await withHub(async (page) => {
    await typeQuery(page, 'plate');
    assert.deepEqual(await page.evaluate(() => ['hubFlows', 'hubRoadmapSection', 'hubDataSection'].map((id) => document.getElementById(id).hidden)), [true, true, true]);
    assert.match(await page.evaluate(() => document.getElementById('hubToolsTitle').textContent), /matching tool/);
    await page.focus('#toolSearch');
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('toolSearch').value,
      document.getElementById('hubFlows').hidden, document.querySelectorAll('.hub-card:not([hidden])').length]), ['', false, 12]);

    await typeQuery(page, '<img src=x onerror=alert(1)>');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('hubEmpty').hidden,
      document.querySelectorAll('#hubEmpty img').length, document.getElementById('hubEmptyQuery').textContent]),
    [false, 0, '<img src=x onerror=alert(1)>']);
    await page.click('#hubEmptyClear');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('hubEmpty').hidden,
      document.activeElement.id]), [true, 'toolSearch']);
  });
});

test('hub: recent tools from localStorage (unknown ids dropped); Clear hides the row', async () => {
  await withHub(async (page) => {
    const chips = await page.evaluate(() => [...document.querySelectorAll('#hubRecentList .hub-chip')]
      .map((a) => [a.textContent.trim(), a.getAttribute('href'), !!a.querySelector('.hub-chip-icon svg.lt-tool-icon')]));
    assert.deepEqual(chips, [['qPCR Analysis', 'tools/qpcr-analysis/index.html', true], ['Cell Count', 'tools/cell-count/index.html', true]]);
    assert.equal(await page.evaluate(() => document.getElementById('hubRecent').hidden), false);
    await page.click('#hubRecentClear');
    assert.equal(await page.evaluate(() => document.getElementById('hubRecent').hidden), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:recent-tools:v1')), null);
  }, { recent: ['qpcr-analysis', 'not-a-tool', 'cell-count'] });
  await withHub(async (page) => {
    assert.equal(await page.evaluate(() => document.getElementById('hubRecent').hidden), true, 'hidden when empty');
  });
});

test('hub: workflows are an open grid above All tools ≥ 600px, a collapsed disclosure after it below', async () => {
  await withHub(async (page) => {
    const wide = await page.evaluate(() => {
      const flows = document.getElementById('hubFlows');
      return { before: flows.nextElementSibling.id, open: document.getElementById('hubFlowsDetails').open,
        display: getComputedStyle(document.getElementById('hubFlowList')).display,
        count: document.querySelectorAll('.hub-flow').length,
        names: [...document.querySelectorAll('.hub-flow-name')].map((n) => n.textContent) };
    });
    assert.deepEqual({ ...wide, names: undefined }, { before: 'hubResults', open: true, display: 'grid', count: 6, names: undefined });
    assert.ok(wide.names.includes('Plan plate → BCA'));
    assert.ok(wide.names.includes('Gene × sample plates → qPCR'));
    assert.ok(wide.names.includes('Custom plate map → qPCR'));
    assert.ok(!wide.names.includes('Protein quant'));
  });
  await withHub(async (page) => {
    const narrow = await page.evaluate(() => ({
      prev: document.getElementById('hubFlows').previousElementSibling.id,
      open: document.getElementById('hubFlowsDetails').open,
      summary: document.querySelector('.hub-flows-summary').textContent.replace(/\s+/g, ' ').trim(),
      scrollW: document.documentElement.scrollWidth,
    }));
    assert.deepEqual(narrow, { prev: 'hubResults', open: false, summary: 'Workflows 6', scrollW: 360 });
    await page.click('.hub-flows-summary');
    assert.equal(await page.evaluate(() => document.getElementById('hubFlowsDetails').open), true);
  }, { width: 360, height: 800 });
});

test('hub: app-bar Workbench button opens the drawer', async () => {
  await withHub(async (page) => {
    assert.equal(await page.evaluate(() => !!document.querySelector('.lt-appbar-menu')), false, 'no tools menu on the hub');
    await page.click('[data-wb-toggle]');
    await until(page, () => document.getElementById('wb-drawer').classList.contains('open'));
    await page.keyboard.press('Escape');
    await until(page, () => document.activeElement.hasAttribute('data-wb-toggle'));
  });
});

test('hub: app-bar GitHub link opens the repository in a new tab', async () => {
  await withHub(async (page) => {
    const link = await page.evaluate(() => {
      const a = document.querySelector('[data-lt-appbar-actions] #hubGithub');
      return a && { href: a.href, target: a.target, rel: a.rel, text: a.textContent.trim(),
        before: a.nextElementSibling && a.nextElementSibling.hasAttribute('data-wb-toggle') };
    });
    assert.deepEqual(link, { href: 'https://github.com/Yuxin-Ren-SZ/LabTool', target: '_blank', rel: 'noopener', text: 'GitHub', before: true });
  });
});

test('hub: Clear all data needs the typed phrase, then removes only LabTools data and reloads', async () => {
  await withHub(async (page) => {
    await page.evaluate(async () => {
      localStorage.setItem('labtools:cell-count:session:v1', '{}');
      localStorage.setItem('labtools:recent-tools:v1', '["cell-count"]');
      localStorage.setItem('bca-plate-state', '{}');
      localStorage.setItem('other-site:keep', '1');
      sessionStorage.setItem('labtools:qpcr-analysis:pending-wb:v1', '{}');
      await window.workbench.put('sample-list', 'Samples A', { samples: [{ name: 'S1' }] });
    });
    assert.equal(await page.evaluate(() => window.workbench.getAll().then((a) => a.length)), 1);

    // Cancel leaves everything in place.
    await page.click('#hubClearAll');
    await until(page, () => document.querySelector('dialog[open] [data-lt-confirm-phrase]'));
    const dlg = await page.evaluate(() => ({
      title: document.querySelector('dialog[open] .lt-dialog-title').textContent,
      msg: document.querySelector('dialog[open] .lt-dialog-message').textContent,
      focus: document.activeElement.hasAttribute('data-lt-confirm-phrase'),
      disabled: document.querySelector('dialog[open] .lt-btn-danger').disabled,
    }));
    assert.equal(dlg.title, 'Clear all LabTools data?');
    assert.match(dlg.msg, /Found 4 saved settings and sessions and 1 Workbench item\./);
    assert.deepEqual([dlg.focus, dlg.disabled], [true, true]);
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('dialog'));
    assert.equal(await page.evaluate(() => localStorage.getItem('bca-plate-state')), '{}');

    // A wrong phrase keeps the button disabled and Enter does nothing.
    await page.click('#hubClearAll');
    await until(page, () => document.querySelector('dialog[open] [data-lt-confirm-phrase]'));
    await page.keyboard.type('Clear All Data');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => [!!document.querySelector('dialog[open]'),
      document.querySelector('dialog[open] .lt-btn-danger').disabled]), [true, true]);

    await page.evaluate(() => {
      const i = document.querySelector('dialog[open] [data-lt-confirm-phrase]');
      i.value = '';
      i.dispatchEvent(new Event('input'));
    });
    await page.keyboard.type('clear all data');
    assert.equal(await page.evaluate(() => document.querySelector('dialog[open] .lt-btn-danger').disabled), false);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      page.click('dialog[open] .lt-btn-danger'),
    ]);

    await until(page, () => /All LabTools data cleared/.test(document.body.textContent));
    const after = await page.evaluate(async () => ({
      local: Object.keys(localStorage).sort(),
      session: Object.keys(sessionStorage).sort(),
      items: (await window.workbench.getAll()).length,
    }));
    assert.deepEqual(after, { local: ['other-site:keep'], session: [], items: 0 });
  });
});
