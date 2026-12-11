/**
 * RT Calculator (v2) — user flows: import, in-place editing, null
 * concentrations, Workbench matching, master mix, export, autosave, reset.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixture,
} from './harness.mjs';

before(boot);
after(teardown);

const TOOL = 'rt-calc';
const KEY = 'labtools:rt-calc:session:v1';

async function clearSession(page) {
  await page.evaluate((k) => { localStorage.removeItem(k); }, KEY);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction((t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), {}, TOOL);
}

async function loadFixture(page) {
  await feedFile(page, '#fileInput', 'nanodrop.csv', fixture('nanodrop.csv'), 'text/csv');
  await waitFor(page, () => window.__labtoolsTestHooks['rt-calc'].state().sampleCount > 0);
}

test('rt-calc: file import auto-parses; #btnParse stays enabled and is idempotent', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await loadFixture(page);
    const before = await callHook(page, TOOL, 'state');
    assert.equal(await page.$eval('#btnParse', (b) => b.disabled), false);
    await page.evaluate(() => document.getElementById('btnParse').click());
    const afterParse = await callHook(page, TOOL, 'state');
    assert.deepEqual(afterParse, before);
    assert.equal(await page.$$eval('#sampleBody tr', (r) => r.length), 6);
    assert.match(await page.$eval('#rtDropzone', (d) => d.textContent), /nanodrop\.csv · 6 samples/);
    // default overage +10 % and a master mix for 6 tubes
    assert.equal(await page.$eval('#rtOverageValue', (i) => i.value), '10');
    assert.match(await page.$eval('#rtMixCallout', (c) => c.textContent), /6 tubes \(\+10 %\)/);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: parse errors are shown inline (no alert)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    let dialogs = 0;
    page.on('dialog', (d) => { dialogs++; d.dismiss(); });
    await feedFile(page, '#fileInput', 'bad.csv', 'Sample Name\tA260/A280\nA\t2.0\n', 'text/csv');
    await waitFor(page, () => !document.getElementById('rtImportError').hidden);
    assert.match(await page.$eval('#rtImportError', (e) => e.textContent), /Missing concentration column/);
    assert.equal(dialogs, 0);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: editing a concentration updates in place and keeps focus/caret', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await loadFixture(page);
    const input = '#sampleBody tr:nth-child(2) [data-field="conc"]';
    await page.click(input, { clickCount: 3 });
    await page.keyboard.type('50');
    const res = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const tr = el.closest('tr');
      return {
        focused: document.activeElement === el,
        caret: el.selectionStart,
        rna: tr.querySelector('[data-cell="rna"]').textContent,
        status: tr.querySelector('[data-cell="status"]').textContent,
      };
    }, input);
    assert.equal(res.focused, true);
    assert.equal(res.caret, 2);
    assert.equal(res.rna, '16.0');          // 50 ng/µL → 1× capped by reaction volume
    assert.match(res.status, /Capped/);
    const out = await callHook(page, TOOL, 'serialize');
    assert.equal(out.samples[1].conc, 50);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: sample-list with null conc renders — and never crashes', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await callHook(page, TOOL, 'apply', { samples: [
      { name: 'A', conc: null, unit: 'ng/µL', a260_280: null, a260_230: null },
      { name: 'B', conc: 400, unit: 'ng/µL', a260_280: 2.0, a260_230: 2.1 },
    ] }, 'sample-list');
    const cells = await page.$eval('#sampleBody tr:first-child', (tr) =>
      ['rna', 'water', 'used', 'cdna'].map((c) => tr.querySelector(`[data-cell="${c}"]`).textContent));
    assert.deepEqual(cells, ['—', '—', '—', '—']);
    const text = await page.$eval('main', (m) => m.innerText);
    assert.ok(!/NaN|undefined/.test(text), 'no NaN/undefined on screen');
    const out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(out.samples[0], { name: 'A', conc: null, unit: 'ng/µL', a260_280: null, a260_230: null });
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: conc-data matches by name first, then index', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await callHook(page, TOOL, 'apply', { samples: [
      { name: 'S1', conc: 10 }, { name: 'S2', conc: 10 }, { name: 'S3', conc: 10 },
    ] }, 'sample-list');
    await callHook(page, TOOL, 'apply', { results: [
      { sample: 's2', conc: 222, unit: 'µg/mL' },   // name match (case-insensitive)
      { sample: 'zz', conc: 111, unit: 'µg/mL' },   // index 1 → S2 already matched, unused
      { sample: 'yy', conc: 333, unit: 'µg/mL' },   // index fallback → S3
    ], unit: 'µg/mL' }, 'conc-data');
    const out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(out.samples.map((s) => s.conc), [10, 222, 333]);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: CSV export keeps the v1 header and file name', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await loadFixture(page);
    const got = await page.evaluate(() => {
      let captured = null;
      window.labtoolsDownloadText = (name, content, mime) => { captured = { name, content, mime }; };
      document.getElementById('btnDownloadCSV').click();
      return captured;
    });
    assert.equal(got.name, 'rt-calc-results.csv');
    const lines = got.content.split('\n');
    assert.ok(lines[0].startsWith('Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status'));
    assert.equal(lines.length, 7);
    assert.ok(!/^data:/.test(got.content));
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: autosave restores samples + settings with a notice; Reset confirms and clears', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await loadFixture(page);
    await page.$eval('#cfgTargetRNA', (i) => { i.value = '500'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#sampleBody tr:first-child [data-field="include"]', (c) => c.click());
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), KEY);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction((t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), {}, TOOL);
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.sampleCount, 6);
    assert.equal(await page.$eval('#cfgTargetRNA', (i) => i.value), '500');
    assert.equal(await page.$eval('#sampleBody tr:first-child [data-field="include"]', (c) => c.checked), false);
    assert.ok(await page.$('.lt-restore'), 'restore notice shown');

    await page.evaluate(() => document.getElementById('btnReset').click());
    await page.waitForSelector('dialog.lt-dialog[open]');
    await page.evaluate(() => document.querySelector('dialog.lt-dialog[open] button[type="submit"]').click());
    await waitFor(page, () => window.__labtoolsTestHooks['rt-calc'].state().sampleCount === 0);
    assert.equal(await page.$eval('#cfgTargetRNA', (i) => i.value), '1000');
    assert.equal(await page.$('.lt-restore'), null, 'restore notice dismissed on reset');
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), KEY), null);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: export/print buttons disable when empty or invalid settings', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    const emptyDisabled = await page.evaluate(() => ({
      print: document.getElementById('btnPrint').disabled,
      copy: document.getElementById('btnCopyCSV').disabled,
      download: document.getElementById('btnDownloadCSV').disabled,
    }));
    assert.deepEqual(emptyDisabled, { print: true, copy: true, download: true });

    await loadFixture(page);
    const loadedDisabled = await page.evaluate(() => ({
      print: document.getElementById('btnPrint').disabled,
      copy: document.getElementById('btnCopyCSV').disabled,
      download: document.getElementById('btnDownloadCSV').disabled,
    }));
    assert.deepEqual(loadedDisabled, { print: false, copy: false, download: false });

    await page.$eval('#cfgBaseVol', (i) => { i.value = '2'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    const invalidDisabled = await page.evaluate(() => ({
      print: document.getElementById('btnPrint').disabled,
      copy: document.getElementById('btnCopyCSV').disabled,
      download: document.getElementById('btnDownloadCSV').disabled,
    }));
    assert.deepEqual(invalidDisabled, { print: true, copy: true, download: true });
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: sample-list converts mg/mL and ng/mL while keeping ng/µL, µg/mL, cells/mL', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await callHook(page, TOOL, 'apply', { samples: [
      { name: 'A', conc: 0.25, unit: 'mg/mL' },
      { name: 'B', conc: 50000, unit: 'ng/mL' },
      { name: 'C', conc: 200, unit: 'ng/µL' },
      { name: 'D', conc: 150, unit: 'µg/mL' },
      { name: 'E', conc: 1000, unit: 'cells/mL' },
    ] }, 'sample-list');
    const out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(out.samples.map((s) => s.conc), [250, 50, 200, 150, 1000]);
    assert.deepEqual(errors, []);
  });
});

test('rt-calc: undo restores raw invalid concentration; clearing #manConc clears error', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await loadFixture(page);
    const input = '#sampleBody tr:first-child [data-field="conc"]';
    await page.click(input, { clickCount: 3 });
    await page.keyboard.type('abc');
    await page.click('#sampleBody tr:first-child [data-action="delete"]');
    await page.waitForSelector('.lt-toast button');
    await page.click('.lt-toast button');
    const restored = await page.$eval(input, (el) => ({
      value: el.value,
      invalid: el.getAttribute('aria-invalid'),
    }));
    assert.deepEqual(restored, { value: 'abc', invalid: 'true' });

    await page.type('#manName', 'Test');
    await page.type('#manConc', 'xyz');
    await page.click('#btnAddManual');
    assert.equal(await page.$eval('#manConc', (el) => el.getAttribute('aria-invalid')), 'true');
    await page.$eval('#manConc', (el) => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await page.$eval('#manConc', (el) => el.getAttribute('aria-invalid')), null);
    assert.equal(await page.$eval('#manConc-msg', (el) => el.textContent), '');
    assert.deepEqual(errors, []);
  });
});
