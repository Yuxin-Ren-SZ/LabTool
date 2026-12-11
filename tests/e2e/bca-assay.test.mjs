/**
 * BCA Assay (v2) — user flows: SoftMax file import, plate selection & template
 * stepper, >3 replicate wells, plate-layout Workbench apply regression,
 * linear/quadratic fit + above-apex flag, unit toggle + loading calculator +
 * printable sheet, CSV export, standard exclusion by row, inline rename,
 * autosave restore + Start over.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixture, fixtureJson,
} from './harness.mjs';

before(boot);
after(teardown);

const TOOL = 'bca-assay';
const PLATE_KEY = 'bca-plate-state';
const MANUAL_KEY = 'bca-manual-state';

async function clearSession(page) {
  await page.evaluate((pk, mk) => {
    localStorage.removeItem(pk);
    localStorage.removeItem(mk);
  }, PLATE_KEY, MANUAL_KEY);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction((t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), {}, TOOL);
}

test('bca-assay: file import → plate layout (4 replicates kept) → results & SVG curve', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);

    await feedFile(page, '#file-picker', 'bca-raw.txt', fixture('bca-raw.txt'));
    await waitFor(page, () => {
      const s = window.__labtoolsTestHooks['bca-assay'].state();
      return s.plateMatrix === '8x12' && !document.getElementById('panel-layout').hidden;
    });

    // Switch template to Pierce (9-point µg/mL)
    await page.evaluate(() => {
      document.querySelector('#bca-tpl [data-value="pierce"]').click();
    });
    assert.equal(await page.$$eval('#tpl-list .bca-tpl-item', (els) => els.length), 9);

    // Assign first 4 standards (2000, 1500, 1000, 750) on row A via click + stepper
    const stdWells = ['A1', 'A2', 'A3', 'A4'];
    for (const w of stdWells) {
      await page.click(`#plate-grid [data-well="${w}"]`);
      await page.evaluate(() => document.getElementById('tpl-plate-nav-btn').click());
    }

    // Assign 4 replicate wells (B1..B4) to a sample using Shift-click rectangle
    await page.click('#plate-grid [data-well="B1"]');
    await page.keyboard.down('Shift');
    await page.click('#plate-grid [data-well="B4"]');
    await page.keyboard.up('Shift');

    await page.evaluate(() => {
      const nm = document.getElementById('assign-smp-name');
      const df = document.getElementById('assign-smp-df');
      nm.value = 'Lysate 1';
      nm.dispatchEvent(new Event('input', { bubbles: true }));
      df.value = '2';
      df.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('bca-assign-smp').click();
    });

    // Name auto-advances after assigning
    assert.equal(await page.$eval('#assign-smp-name', (i) => i.value), 'Lysate 2');
    assert.equal(await page.$eval('#sum-std-groups', (e) => e.textContent), '4');
    assert.equal(await page.$eval('#sum-smp-wells', (e) => e.textContent), '4 wells');

    // Open Results step
    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => !document.getElementById('results-content').hidden);

    // All 4 replicates preserved (n = 4, real CV, not averaged away)
    const rowInfo = await page.$eval('#results-tbody tr:first-child', (tr) => {
      const tds = Array.from(tr.querySelectorAll('td'));
      return {
        name: tds[0].querySelector('input').value,
        n: tds[5].textContent.trim(),
        cv: tds[3].textContent.trim(),
        df: tds[6].textContent.trim(),
      };
    });
    assert.equal(rowInfo.name, 'Lysate 1');
    assert.equal(rowInfo.n, '4');
    assert.match(rowInfo.cv, /%/);
    assert.equal(rowInfo.df, '2');

    // SVG standard curve includes equation and R²
    const svgText = await page.$eval('#bca-chart', (s) => s.textContent);
    assert.match(svgText, /OD = /);
    assert.match(svgText, /R² = /);
    assert.equal(await page.$$eval('#bca-qc .lt-stat', (els) => els.length), 5);
    assert.ok(!/NaN|undefined/.test(await page.$eval('main', (m) => m.innerText)));
    assert.deepEqual(errors, []);
  });
});

test('bca-assay: apply plate-layout from Workbench succeeds without throwing (regression)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);

    // Apply BEFORE loading a plate must not throw
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');
    assert.deepEqual(errors, []);

    // Now parse a plate and verify the applied wells appear on the grid
    await page.evaluate((text) => {
      window.switchMode('raw');
      document.getElementById('plate-textarea').value = text;
      window.parsePlate();
    }, fixture('bca-raw.txt'));

    await waitFor(page, () => window.__labtoolsTestHooks['bca-assay'].state().plateMatrix === '8x12');
    await page.evaluate(() => document.getElementById('tab-layout').click());
    await waitFor(page, () => !document.getElementById('plate-grid-section').hidden);

    const smpWells = await page.$$eval('#plate-grid .bca-well.is-smp', (els) => els.length);
    assert.equal(smpWells, 63);
    assert.equal(await page.$eval('#sum-smp-wells', (e) => e.textContent), '63 wells');

    // Re-applying with a plate already loaded also works cleanly
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');
    assert.equal(await page.$$eval('#plate-grid .bca-well.is-smp', (els) => els.length), 63);
    assert.deepEqual(errors, []);
  });
});

test('bca-assay: unit toggle, loading calculator, print sheet, CSV export & quadratic toggle', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await callHook(page, TOOL, 'seedManual', fixtureJson('bca-manual.json'));
    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => !document.getElementById('results-content').hidden);

    // Switch display unit to mg/mL
    await page.evaluate(() => {
      document.querySelector('#concUnitSeg [data-value="mg/mL"]').click();
    });
    assert.equal(await page.$eval('#res-conc-header', (e) => e.textContent), 'Conc (mg/mL)');
    const concCell = await page.$eval('#results-tbody tr:first-child td:nth-child(2)', (e) => e.textContent.trim());
    assert.equal(concCell, '0.902'); // 901.80 µg/mL → 0.902 mg/mL

    // Loading calculator honours display unit in header & computes exact µL volumes
    await page.evaluate(() => {
      const m = document.getElementById('loadTargetMass');
      const v = document.getElementById('loadTargetVol');
      m.value = '20';
      m.dispatchEvent(new Event('input', { bubbles: true }));
      v.value = '30';
      v.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const loadInfo = await page.$eval('#loading-results table', (tbl) => ({
      concHdr: tbl.querySelector('thead th:nth-child(2)').textContent.trim(),
      concVal: tbl.querySelector('tbody tr:first-child td:nth-child(2)').textContent.trim(),
      smpVol: tbl.querySelector('tbody tr:first-child td:nth-child(3)').textContent.trim(),
      dilVol: tbl.querySelector('tbody tr:first-child td:nth-child(4)').textContent.trim(),
    }));
    assert.equal(loadInfo.concHdr, 'Conc (mg/mL)');
    assert.equal(loadInfo.concVal, '0.902');
    assert.equal(loadInfo.smpVol, '22.18'); // 20 / 901.8039 * 1000
    assert.equal(loadInfo.dilVol, '7.82');

    // Too-dilute loading status keeps µL lowercase outside .lt-badge (not uppercased to ML)
    const diluteInfo = await page.$eval('#loading-results tbody tr:nth-child(5) td:last-child', (td) => ({
      badge: td.querySelector('.lt-badge') ? td.querySelector('.lt-badge').textContent.trim() : '',
      help: td.querySelector('.lt-help') ? td.querySelector('.lt-help').textContent.trim() : '',
      rendered: td.innerText.trim(),
    }));
    assert.equal(diluteInfo.badge, 'Too dilute');
    assert.match(diluteInfo.help, /^needs \d+\.\d+ µL$/);
    assert.match(diluteInfo.rendered, /needs \d+\.\d+ µL/);
    assert.ok(!/\bML\b/.test(diluteInfo.rendered));

    // Printable loading sheet is populated
    const sheetText = await page.$eval('#bca-print-sheet', (s) => s.textContent);
    assert.match(sheetText, /BCA Assay — Gel Loading Sheet/);
    assert.match(sheetText, /Unknown 1/);
    assert.match(sheetText, /22\.18/);

    // CSV export preserves v1 comment block + column order and appends Replicates/Wells
    const csvCapture = await page.evaluate(() => {
      let got = null;
      window.labtoolsDownloadText = (name, content, mime) => { got = { name, content, mime }; };
      document.getElementById('bca-export-csv').click();
      return got;
    });
    assert.equal(csvCapture.name, 'bca-assay-results.csv');
    const lines = csvCapture.content.split('\n');
    assert.equal(lines[0], '# BCA Assay Results');
    assert.equal(lines[1], '# Model,Linear');
    assert.equal(lines[5], '');
    assert.equal(lines[6], 'Sample Name,Avg OD,Dilution Factor,Protein Conc (mg/mL),CV %,Flag,Replicates,Wells');
    assert.ok(lines[7].startsWith('Unknown 1,0.7815,1,0.90,'));

    // Toggle to quadratic fit
    await page.evaluate(() => {
      document.querySelector('#bca-fit [data-value="quadratic"]').click();
    });
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.lastResult.model.type, 'quadratic');
    assert.match(await page.$eval('#bca-chart', (s) => s.textContent), /C²/);
    assert.deepEqual(errors, []);
  });
});

test('bca-assay: quadratic above-apex flag, row-keyed standard exclusion & inline rename', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);

    await callHook(page, TOOL, 'seedManual', {
      stdRows: [
        { conc: 0, od1: 0.10 },
        { conc: 250, od1: 0.60 },
        { conc: 250, od1: 0.61 }, // duplicate concentration row
        { conc: 500, od1: 1.00 },
        { conc: 1000, od1: 1.50 },
        { conc: 2000, od1: 1.80 },
      ],
      smpRows: [
        { name: 'InRange', od1: 0.80, df: 1 },
        { name: 'AboveApex', od1: 2.60, df: 1 },
      ],
      fitModel: 'quadratic',
    });

    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => !document.getElementById('results-content').hidden);

    // Above-apex sample is flagged "Above curve" (not "Low" / "Below detection")
    const out = await callHook(page, TOOL, 'serialize');
    assert.equal(out.results[1].flag, 'above-curve');
    assert.equal(out.results[1].conc, null);
    const flagBadge = await page.$eval('#results-tbody tr:nth-child(2) .lt-badge', (b) => b.textContent.trim());
    assert.equal(flagBadge, 'Above curve');

    // Exclude ONLY the second 250 standard row (row-keyed, not by conc string)
    await page.evaluate(() => {
      const cbs = document.querySelectorAll('#std-points-tbody input[type="checkbox"]');
      cbs[2].click();
    });
    const checkedStates = await page.$$eval('#std-points-tbody input[type="checkbox"]', (cbs) => cbs.map((c) => c.checked));
    assert.deepEqual(checkedStates, [true, true, false, true, true, true]);

    // Inline sample rename keeps focus and updates serialized output
    const nameSel = '#results-tbody tr:first-child input[data-res-idx="0"]';
    await page.click(nameSel, { clickCount: 3 });
    await page.keyboard.type('RenamedLysate');
    const focused = await page.evaluate((sel) => document.activeElement === document.querySelector(sel), nameSel);
    assert.equal(focused, true);
    const afterRename = await callHook(page, TOOL, 'serialize');
    assert.equal(afterRename.results[0].sample, 'RenamedLysate');
    assert.deepEqual(errors, []);
  });
});

test('bca-assay: autosave restores manual session with notice; Start over confirms & clears', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);
    await callHook(page, TOOL, 'seedManual', fixtureJson('bca-manual.json'));
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), MANUAL_KEY);

    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction((t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), {}, TOOL);

    const restored = await callHook(page, TOOL, 'state');
    assert.equal(restored.mode, 'manual');
    assert.equal(restored.stdRows, 9);
    assert.equal(restored.smpRows, 6);
    assert.ok(restored.lastResult && restored.lastResult.samples === 6);
    assert.ok(await page.$('.lt-restore'), 'restore notice shown');

    // Start over confirms via dialog and clears state + storage
    await page.evaluate(() => document.getElementById('bca-reset-btn').click());
    await page.waitForSelector('dialog.lt-dialog[open]');
    await page.evaluate(() => document.querySelector('dialog.lt-dialog[open] button[type="submit"]').click());
    await waitFor(page, () => window.__labtoolsTestHooks['bca-assay'].state().mode === 'raw');

    const cleared = await callHook(page, TOOL, 'state');
    assert.equal(cleared.mode, 'raw');
    assert.equal(cleared.stdRows, 9);
    assert.equal(cleared.smpRows, 3);
    assert.equal(cleared.plateMatrix, null);
    assert.equal(cleared.lastResult, null);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), MANUAL_KEY), null);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), PLATE_KEY), null);
    assert.deepEqual(errors, []);
  });
});

test('bca-assay: manual Basic (µg/well) preserves native unit after editing a standard concentration', async () => {
  await withTool(TOOL, async (page, errors) => {
    await clearSession(page);

    await page.evaluate(() => {
      document.querySelector('#bca-mode [data-value="manual"]').click();
      document.querySelector('#bca-preset [data-value="basic"]').click();
    });

    assert.equal(await page.$eval('#bca-wellvol-field', (f) => f.hidden), false);
    assert.match(await page.$eval('#std-thead', (t) => t.textContent), /Conc \(µg\/well\)/);

    // Enter ODs for the 5 Basic standards (4, 2, 1, 0.5, 0 µg/well) and 1 sample
    await page.evaluate(() => {
      const stdOds = ['1.20', '0.70', '0.40', '0.25', '0.10'];
      const stdRows = document.querySelectorAll('#std-tbody tr');
      stdOds.forEach((od, i) => {
        const inp = stdRows[i].querySelector('input[data-rep="0"]');
        inp.value = od;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const smpOd = document.querySelector('#smp-tbody tr:first-child input[data-rep="0"]');
      smpOd.value = '0.55';
      smpOd.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Edit first standard concentration from 4 to 5 µg/well (switches preset to Custom)
    await page.evaluate(() => {
      const concInp = document.querySelector('#std-tbody tr:first-child input[data-field="conc"]');
      concInp.value = '5';
      concInp.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Preset is now custom, yet µg/well unit and well-volume field are preserved
    assert.equal(await page.$eval('#bca-preset [aria-checked="true"]', (b) => b.getAttribute('data-value')), 'custom');
    assert.equal(await page.$eval('#bca-wellvol-field', (f) => f.hidden), false);
    assert.match(await page.$eval('#std-thead', (t) => t.textContent), /Conc \(µg\/well\)/);

    // 5 µg/well at 200 µL (0.2 mL) = 25 µg/mL, so sample OD 0.55 must be ~10 µg/mL (not ~2 µg/mL)
    const out = await callHook(page, TOOL, 'serialize');
    assert.ok(out.results[0].conc > 8 && out.results[0].conc < 12, `expected µg/well-scaled conc (~10 µg/mL), got ${out.results[0].conc}`);

    // Reload and verify µg/well unit is restored even with Custom preset
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), MANUAL_KEY);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction((t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), {}, TOOL);
    assert.equal(await page.$eval('#bca-wellvol-field', (f) => f.hidden), false);
    assert.match(await page.$eval('#std-thead', (t) => t.textContent), /Conc \(µg\/well\)/);
    assert.deepEqual(errors, []);
  });
});
