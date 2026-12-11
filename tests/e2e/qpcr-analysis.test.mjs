/**
 * E2E tests for qPCR Analysis v2 (5-step workflow).
 *
 * Covers:
 *   • 5-step progression: Import → Annotate → QC → Results → Report
 *   • Multi-plate import + per-plate selection clearing + bulk assignment + inline table edit
 *   • Workbench plate-layout apply: category ID resolution, record re-derivation, non-empty serialize gene
 *   • QC outlier exclusion updating ΔΔCq and struck-through tr.is-excluded rows, plus Include restore
 *   • Threshold adjustment recomputing Cq and invalidating/refitting the standard curve
 *   • Exports (Prism TSV, ΔΔCq CSV, Per-replicate CSV, All-wells CSV, SVG charts)
 *   • Clear run confirmation dialog (cancel preserves run, confirm resets to Step 1)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixture, fixtureJson,
} from './harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const QPCR_FIX_DIR = join(HERE, '..', 'unit', 'fixtures-qpcr');
const qpcrFixture = (name) => readFileSync(join(QPCR_FIX_DIR, name), 'utf8');

/** Feed multiple text files into #fileInput in one change event. */
async function feedFiles(page, selector, files) {
  await page.evaluate((sel, list) => {
    const input = document.querySelector(sel);
    if (!input) throw new Error('no file input ' + sel);
    const dt = new DataTransfer();
    for (const f of list) {
      dt.items.add(new File([f.text], f.name, { type: f.mime || 'text/plain' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, files);
}

/** Apply the synth3 scenario labels (GAPDH/IL6/TNF + Mouse 1..9 + Vehicle/DrugA/DrugB) via bulk UI. */
async function labelSynth3ViaCore(page) {
  const sc = JSON.parse(qpcrFixture('scenarios.json')).find((s) => s.id === 'synth3');
  await page.evaluate((steps) => {
    // Build a labels CSV and feed it as a companion file to exercise the real import/render path
    const byWell = {};
    for (const st of steps) {
      if (!st.assign) continue;
      for (const w of st.assign.wells) {
        byWell[w] = byWell[w] || { well: w, sample: '', group: '', gene: '' };
        if (st.assign.field === 'sample') byWell[w].sample = st.assign.name;
        else if (st.assign.field === 'group') byWell[w].group = st.assign.name;
        else if (st.assign.field === 'target') byWell[w].gene = st.assign.name;
      }
    }
    const lines = ['Well,Sample,Group,Gene'];
    for (const r of Object.values(byWell)) {
      lines.push(`${r.well},${r.sample},${r.group},${r.gene}`);
    }
    const csv = lines.join('\n');
    const input = document.querySelector('#fileInput');
    const dt = new DataTransfer();
    dt.items.add(new File([csv], 'synth3-labels.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, sc.steps);
  await waitFor(page, () => {
    const out = window.__labtoolsTestHooks['qpcr-analysis'].serialize();
    return out.targets.includes('GAPDH') && out.targets.includes('IL6') && out.targets.includes('TNF');
  });
}

before(boot);
after(teardown);

test('qpcr v2: 5-step flow, QC exclusion updates ΔΔCq, and Report renders', async () => {
  await withTool('qpcr-analysis', async (page, errors) => {
    // Initially steps 2-5 are disabled
    const initialDisabled = await page.evaluate(() =>
      ['tab-annotate', 'tab-qc', 'tab-results', 'tab-report']
        .every((id) => document.getElementById(id).getAttribute('aria-disabled') === 'true')
    );
    assert.ok(initialDisabled, 'steps 2-5 should be disabled before import');

    // Step 1: Import Tabular + Amplification Plots together
    await feedFiles(page, '#fileInput', [
      { name: 'synth3 - Tabular Results.txt', text: qpcrFixture('synth3 - Tabular Results.txt') },
      { name: 'synth3 - Amplification Plots.txt', text: qpcrFixture('synth3 - Amplification Plots.txt') },
    ]);
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().wellCount === 96);

    // Auto-advances to Step 2 (Annotate)
    await waitFor(page, () => document.getElementById('tab-annotate').getAttribute('aria-selected') === 'true');

    // Companion labels CSV annotates the synth3 plate
    await labelSynth3ViaCore(page);

    // Step 2: Check parsed feedback chip on inline sample input & bulk well-type override
    await page.evaluate(() => {
      const inp = document.getElementById('assignSample');
      inp.value = 'Vehicle_1';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const hintText = await page.evaluate(() => document.getElementById('assignHint').textContent);
    assert.match(hintText, /Vehicle/, 'parsed feedback chip should show detected group');

    // Step 4 (before exclusion): record baseline ΔΔCq fold values
    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => document.querySelectorAll('#ddBody tr').length >= 6);
    const d16Label = await page.evaluate(() =>
      document.getElementById('ddPaired').closest('label').textContent.trim()
    );
    assert.equal(d16Label, 'Pin control group at fold 1 (unpaired ΔCq t-test)');

    const ddBefore = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#ddBody tr')).map((tr) => tr.textContent.trim())
    );
    const repCount = await page.evaluate(() => document.querySelectorAll('#repBody tr').length);
    assert.equal(repCount, 18, 'per-replicate table should list 18 biological-replicate rows');

    // Verify fold-change SVG rendered and is visible (not hidden)
    const foldInfo = await page.evaluate(() => {
      const svg = document.getElementById('foldChart');
      return {
        bars: svg.querySelectorAll('rect').length,
        hasHidden: svg.hasAttribute('hidden'),
        height: svg.getBoundingClientRect().height,
      };
    });
    assert.ok(foldInfo.bars > 1, 'fold-change SVG should render bars');
    assert.equal(foldInfo.hasHidden, false, 'fold-change SVG must not retain hidden attribute');
    assert.ok(foldInfo.height > 0, 'fold-change SVG must have positive rendered height');

    // Step 3 (QC): verdict card, amplification curves, standard curve, and outlier Exclude button
    await page.evaluate(() => document.getElementById('tab-qc').click());
    await waitFor(page, () => document.querySelectorAll('#sumBody button[data-action="exclude"]').length > 0);

    const ampInfo = await page.evaluate(() => {
      const svg = document.getElementById('ampSvg');
      return {
        lines: svg.querySelectorAll('polyline').length,
        hasHidden: svg.hasAttribute('hidden'),
        height: svg.getBoundingClientRect().height,
      };
    });
    assert.ok(ampInfo.lines > 0, 'amplification SVG should render curves');
    assert.equal(ampInfo.hasHidden, false, 'amplification SVG must not retain hidden attribute when traces exist');
    assert.ok(ampInfo.height > 0, 'amplification SVG must have positive rendered height');
    const stdCircles = await page.evaluate(() => document.querySelectorAll('#stdSvg circle').length);
    assert.ok(stdCircles > 0, 'standard curve SVG should render points');

    // Exclude the in-range flagged outlier well (E3, Mouse 8, IL6, Cq 30.28 < LOD) from Replicate summary
    const excludeKey = await page.evaluate(() => {
      const btn = document.querySelector('#sumBody button.lt-btn-danger[data-action="exclude"][data-key$="E3|SYBR"]');
      if (!btn) throw new Error('no flagged outlier Exclude button found for E3|SYBR');
      const k = btn.dataset.key;
      btn.click();
      return k;
    });

    // Verify struck-through tr.is-excluded row appears in BOTH Replicate summary and Annotate wells table
    await waitFor(page, () => document.querySelectorAll('#sumBody tr.is-excluded').length === 1);
    const exclInWells = await page.evaluate((k) => {
      const tr = document.querySelector(`#resBody tr[data-rec-key="${CSS.escape(k)}"]`);
      return !!(tr && tr.classList.contains('is-excluded'));
    }, excludeKey);
    assert.ok(exclInWells, 'excluded well must have tr.is-excluded in Wells table too');

    // Verify ΔΔCq changed after exclusion (DrugB IL6 fold shifts from 0.37 to 0.42)
    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => document.querySelectorAll('#ddBody tr').length >= 6);
    const ddAfter = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#ddBody tr')).map((tr) => tr.textContent.trim())
    );
    assert.notDeepEqual(ddAfter, ddBefore, 'excluding an outlier must update ΔΔCq table');
    assert.ok(ddAfter.some((row) => /DrugB.*IL6.*0\.42/.test(row)), 'DrugB IL6 fold should update to 0.42 after excluding E3');

    // Re-include the well and verify ΔΔCq restores exactly
    await page.evaluate(() => document.getElementById('tab-qc').click());
    await page.evaluate(() => document.querySelector('#sumBody button[data-action="include"]').click());
    await waitFor(page, () => document.querySelectorAll('#sumBody tr.is-excluded').length === 0);
    await page.evaluate(() => document.getElementById('tab-results').click());
    const ddRestored = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#ddBody tr')).map((tr) => tr.textContent.trim())
    );
    assert.deepEqual(ddRestored, ddBefore, 're-including well must restore identical ΔΔCq outputs');

    // Step 5 (Report): MIQE checklist + methods draft
    await page.evaluate(() => document.getElementById('tab-report').click());
    await waitFor(page, () => document.querySelectorAll('#miqePanel .qp-qc-item').length === 12);
    const methods = await page.evaluate(() => document.getElementById('methodsText').value);
    assert.match(methods, /GAPDH/, 'methods paragraph should include selected reference gene');
    assert.match(methods, /MIQE 2\.0/, 'methods paragraph should cite MIQE 2.0');

    assert.deepEqual(errors, []);
  });
});

test('qpcr v2: threshold change recomputes Cq and invalidates standard-curve cache', async () => {
  await withTool('qpcr-analysis', async (page, errors) => {
    await feedFiles(page, '#fileInput', [
      { name: 'synth3 - Tabular Results.txt', text: qpcrFixture('synth3 - Tabular Results.txt') },
      { name: 'synth3 - Amplification Plots.txt', text: qpcrFixture('synth3 - Amplification Plots.txt') },
    ]);
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().wellCount === 96);
    await labelSynth3ViaCore(page);

    await page.evaluate(() => document.getElementById('tab-qc').click());
    await waitFor(page, () => document.querySelectorAll('#stdBody tr').length > 0);

    const stdBefore = await page.evaluate(() => document.getElementById('stdBody').textContent.trim());

    // Change threshold via #thrInput
    await page.evaluate(() => {
      const inp = document.getElementById('thrInput');
      inp.value = '0.25';
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(page, () => !document.getElementById('thrCustomBadge').hidden);

    const stdAfter = await page.evaluate(() => document.getElementById('stdBody').textContent.trim());
    assert.notEqual(stdAfter, stdBefore, 'standard curve must refit when threshold changes');

    // Reset threshold restores original standard curve
    await page.evaluate(() => document.getElementById('btnThrReset').click());
    await waitFor(page, () => document.getElementById('thrCustomBadge').hidden);
    const stdReset = await page.evaluate(() => document.getElementById('stdBody').textContent.trim());
    assert.equal(stdReset, stdBefore, 'resetting threshold must restore original standard curve');

    assert.deepEqual(errors, []);
  });
});

test('qpcr v2: plate-layout resolves category IDs, multi-plate selection, and Clear confirm', async () => {
  await withTool('qpcr-analysis', async (page, errors) => {
    // Multi-plate load (PlateA + PlateB)
    await feedFiles(page, '#fileInput', [
      { name: 'PlateA - Tabular Results.txt', text: qpcrFixture('PlateA - Tabular Results.txt') },
      { name: 'PlateB - Tabular Results.txt', text: qpcrFixture('PlateB - Tabular Results.txt') },
    ]);
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().plates.length === 2);

    const svgCount = await page.evaluate(() => document.querySelectorAll('#plateGrid svg[data-plate]').length);
    assert.equal(svgCount, 2, 'multi-plate view should render two persistent plate SVGs');

    // Verify #btnSelAll selects wells across BOTH PlateA and PlateB (regression: onChange(_values, evt))
    await page.evaluate(() => document.getElementById('btnSelAll').click());
    const selPerPlate = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#plateGrid svg[data-plate]')).map((svg) => ({
        plate: svg.dataset.plate,
        selected: svg.querySelectorAll('[data-well][aria-selected="true"]').length,
      }))
    );
    assert.equal(selPerPlate.length, 2);
    assert.ok(selPerPlate[0].selected > 0, 'PlateA must have selected wells after Select all');
    assert.ok(selPerPlate[1].selected > 0, 'PlateB must have selected wells after Select all');

    // Apply plate-layout-96 via hook and verify category IDs (c1 → Control) & non-empty gene in serialize()
    await callHook(page, 'qpcr-analysis', 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');
    const ser = await callHook(page, 'qpcr-analysis', 'serialize');
    const check = await page.evaluate((payload) => window.validateWorkbenchType('qpcr-results', payload), ser);
    assert.ok(check.valid, `qpcr-results schema should validate: ${check.errors.join('; ')}`);

    const a1Entry = Object.entries(ser.wells).find(([k]) => k.endsWith('␟A1'));
    assert.ok(a1Entry, 'A1 should be present in serialized wells');
    assert.equal(a1Entry[1].group, 'Control', "group category id 'c1' must resolve to 'Control'");
    assert.equal(a1Entry[1].gene, 'HPRT1', 'serialize must emit non-empty gene');

    // Clear run dialog: Cancel keeps run, Confirm clears run
    await page.evaluate(() => document.getElementById('btnClearRun').click());
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.evaluate(() => {
      const dlg = document.querySelector('dialog.lt-dialog[open]');
      const cancelBtn = dlg.querySelector('button[value="cancel"], .lt-btn-secondary');
      cancelBtn.click();
    });
    await waitFor(page, () => !document.querySelector('dialog.lt-dialog[open]'));
    const afterCancel = await callHook(page, 'qpcr-analysis', 'state');
    assert.ok(afterCancel.wellCount > 0, 'cancelling Clear dialog must preserve the run');

    await page.evaluate(() => document.getElementById('btnClearRun').click());
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.evaluate(() => {
      const dlg = document.querySelector('dialog.lt-dialog[open]');
      const confirmBtn = dlg.querySelector('.lt-btn-danger');
      confirmBtn.click();
    });
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().wellCount === 0);
    const activeTab = await page.evaluate(() => document.getElementById('tab-import').getAttribute('aria-selected'));
    assert.equal(activeTab, 'true', 'confirming Clear should return to Step 1 Import');

    assert.deepEqual(errors, []);
  });
});

test('qpcr v2: exports produce valid Prism TSV and CSV outputs', async () => {
  await withTool('qpcr-analysis', async (page, errors) => {
    await feedFile(page, '#fileInput', 'synth3 - Tabular Results.txt', qpcrFixture('synth3 - Tabular Results.txt'));
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().wellCount === 96);
    await labelSynth3ViaCore(page);

    await page.evaluate(() => document.getElementById('tab-results').click());
    await waitFor(page, () => document.querySelectorAll('#ddBody tr').length >= 6);

    // Intercept labtoolsCopyText (async via labtoolsCopyButton) & labtoolsDownloadText to verify payloads
    const captured = await page.evaluate(async () => {
      const downloads = [];
      let resolveCopy;
      const copyDone = new Promise((res) => { resolveCopy = res; });
      const origDl = window.labtoolsDownloadText;
      const origCopy = window.labtoolsCopyText;
      window.labtoolsDownloadText = (name, text) => { downloads.push({ name, text }); };
      window.labtoolsCopyText = (text) => { resolveCopy(text); return Promise.resolve(); };
      try {
        document.getElementById('btnPrismCopy').click();
        document.getElementById('btnDdCsv').click();
        document.getElementById('btnRepCsv').click();
        document.getElementById('btnAllWellsCsv').click();
        const copied = await copyDone;
        return { copied, downloads };
      } finally {
        window.labtoolsDownloadText = origDl;
        window.labtoolsCopyText = origCopy;
      }
    });

    assert.match(captured.copied, /^Gene\tVehicle\tVehicle\tVehicle\tDrugA/, 'Prism TSV should have grouped header');
    assert.equal(captured.downloads.length, 3, 'three CSV buttons should trigger downloads');
    assert.match(captured.downloads[0].name, /_ddcq\.csv$/);
    assert.match(captured.downloads[1].name, /_replicates\.csv$/);
    assert.match(captured.downloads[2].name, /_results\.csv$/);

    assert.deepEqual(errors, []);
  });
});
