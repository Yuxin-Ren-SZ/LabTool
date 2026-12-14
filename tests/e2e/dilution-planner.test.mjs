/**
 * Dilution & Serial Dilution Planner (D-25): the three modes, MW conversion,
 * low-volume preference, Workbench round-trip and hand-offs, CSV export.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor, fixtureJson } from './harness.mjs';

before(boot);
after(teardown);

const TOOL = 'dilution-planner';

const typeInto = (page, values) => page.evaluate((vals) => {
  for (const [id, v] of Object.entries(vals)) {
    const el = document.getElementById(id);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}, values);
const selectUnit = (page, id, value) => page.evaluate((i, v) => {
  const el = document.getElementById(i);
  el.value = v;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, id, value);
const click = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
// Pages share one origin, so earlier tests' autosave would be restored: reset
// through the hook (which also clears the session) before wiping storage.
const fresh = async (page) => {
  await callHook(page, TOOL, 'reset');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
};

test('single: solves V₁ live with the bench callout and table', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await click(page, '#dp-v2-pills [data-value="mL"]');
    await typeInto(page, { 'dp-stock': '10', 'dp-c2': '100', 'dp-v2': '1' });
    const out = await page.evaluate(() => ({
      v1: document.getElementById('dp-v1').value,
      hero: document.getElementById('dp-hero-value').textContent,
      callout: document.getElementById('dp-callout').textContent,
      rows: document.querySelectorAll('#dp-table tbody tr').length,
    }));
    // 10 mM → 100 µM in 1 mL: 10 µL stock + 990 µL diluent
    assert.equal(out.v1, '10');
    assert.equal(out.hero, '10.0 µL');
    assert.match(out.callout, /Add 990 µL diluent to 10\.0 µL stock → 1\.00 mL at 100 µM/);
    assert.equal(out.rows, 1);
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.ok, true);
    assert.equal(st.rows[0].name, 'S1');
    // Solve for C₂ instead: V₁ becomes editable and keeps 10
    await click(page, '#dp-solve [data-value="c2"]');
    await typeInto(page, { 'dp-v1': '50' });
    const c2 = await page.evaluate(() => document.getElementById('dp-c2').value);
    assert.equal(c2, '500');
    assert.deepEqual(errors, []);
  });
});

test('single: molar ↔ mass needs a molecular weight', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await typeInto(page, { 'dp-stock': '1', 'dp-c2': '5.844', 'dp-v2': '1000' });
    await selectUnit(page, 'dp-stock-unit', 'M');
    await selectUnit(page, 'dp-c2-unit', 'mg/mL');
    const before = await page.evaluate(() => ({
      mwHidden: document.getElementById('dp-mw-field').hidden,
      alert: document.getElementById('dp-alerts').textContent,
      ok: window.__labtoolsTestHooks['dilution-planner'].state().ok,
    }));
    assert.equal(before.mwHidden, false);
    assert.match(before.alert, /molecular weight/);
    assert.equal(before.ok, false);
    await typeInto(page, { 'dp-mw': '58.44' });
    const v1 = await page.evaluate(() => document.getElementById('dp-v1').value);
    assert.equal(v1, '100');                // 0.1 M from 1 M in 1000 µL
    // Incompatible families are refused
    await selectUnit(page, 'dp-c2-unit', 'x');
    const bad = await page.evaluate(() => document.querySelector('#dp-alerts .lt-alert-danger')?.textContent || '');
    assert.match(bad, /can’t be converted/);
    assert.deepEqual(errors, []);
  });
});

test('serial: 1:2 × 5 with discard, strip, CSV and copy', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await click(page, '#tab-serial');
    await selectUnit(page, 'dp-stock-unit', 'mg/mL');
    await selectUnit(page, 'dp-top-unit', 'ug/mL');
    await typeInto(page, { 'dp-stock': '1', 'dp-top': '500', 'dp-fold': '2', 'dp-count': '5', 'dp-svol': '100', 'dp-sover': '0', 'dp-diluent': 'PBS' });
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.ok, true);
    assert.deepEqual(st.rows.map((r) => r.name), ['S1', 'S2', 'S3', 'S4', 'S5']);
    assert.deepEqual(st.rows.map((r) => r.conc), [500, 250, 125, 62.5, 31.25]);
    assert.equal(st.stockUL, 100);
    const ui = await page.evaluate(() => ({
      hero: document.getElementById('dp-hero-value').textContent,
      callout: document.getElementById('dp-callout').textContent,
      tubes: document.querySelectorAll('#dp-strip svg .dp-tube-body').length,
      last: document.querySelector('#dp-table tbody tr:last-child').textContent,
    }));
    assert.equal(ui.hero, '100 µL');
    assert.match(ui.callout, /Put 100 µL PBS in each of S2–S5/);
    assert.match(ui.callout, /Discard 100 µL from S5/);
    assert.equal(ui.tubes, 6);              // stock + 5
    assert.match(ui.last, /after discarding 100 µL/);

    const csv = await page.evaluate(() => new Promise((resolve) => {
      const orig = window.labtoolsDownloadText;
      window.labtoolsDownloadText = (name, text) => { window.labtoolsDownloadText = orig; resolve({ name, text }); };
      document.getElementById('dp-csv-btn').click();
    }));
    assert.match(csv.name, /^dilution-serial-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = csv.text.split('\r\n');
    assert.equal(lines[0], 'Tube,Concentration,Unit,Source,Transfer (µL),Diluent (µL),Final volume (µL),Discard (µL)');
    assert.equal(lines[1], 'S1,500,µg/mL,Stock,100,100,100,0');
    assert.equal(lines[5], 'S5,31.25,µg/mL,S4,100,100,100,100');
    assert.deepEqual(errors, []);
  });
});

test('custom: serial back-calculation, row errors and parallel switch', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await click(page, '#tab-custom');
    await selectUnit(page, 'dp-stock-unit', 'mg/mL');
    await selectUnit(page, 'dp-cunit', 'ug/mL');
    await typeInto(page, { 'dp-stock': '2', 'dp-cvol': '100', 'dp-cover': '0' });
    const setRow = (i, v) => page.evaluate((idx, val) => {
      const el = document.querySelector(`#dp-rows tr[data-row="${idx}"] input[data-field="conc"]`);
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, i, v);
    await setRow(0, '1000');
    await setRow(1, '500');
    await setRow(2, '100');
    let st = await callHook(page, TOOL, 'state');
    assert.equal(st.ok, true);
    assert.deepEqual(st.rows.map((r) => Math.round(r.transferUL * 1e6) / 1e6), [80, 60, 20]);
    // A rising target is flagged on its row
    await setRow(2, '800');
    const err = await page.evaluate(() => document.querySelector('#dp-rows tr[data-row="2"] .dp-row-err').textContent);
    assert.match(err, /reorder the rows or switch to parallel/);
    // …and allowed in parallel
    await click(page, '#dp-method [data-value="parallel"]');
    st = await callHook(page, TOOL, 'state');
    assert.equal(st.ok, true);
    assert.equal(st.rows[2].transferUL, 40);
    // Add and remove tubes
    await click(page, '#dp-add-row');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#dp-rows tr').length), 4);
    await click(page, '#dp-rows tr[data-row="3"] [data-remove]');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#dp-rows tr').length), 3);
    assert.deepEqual(errors, []);
  });
});

test('low-volume threshold: warning, multi-step prompt, remembered across reloads', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    assert.equal(await page.evaluate(() => document.getElementById('dp-min').value), '0.1');
    await selectUnit(page, 'dp-c2-unit', 'nM');
    await typeInto(page, { 'dp-stock': '10', 'dp-c2': '1', 'dp-v2': '100' });   // 0.01 µL of 10 mM
    let alert = await page.evaluate(() => document.getElementById('dp-alerts').textContent);
    assert.match(alert, /One volume is below 0\.100 µL/);
    assert.match(alert, /Plan in multiple steps/);          // replaces the single-step pre-dilution hint
    assert.doesNotMatch(alert, /Pre-dilute/);
    await typeInto(page, { 'dp-min': '0' });
    alert = await page.evaluate(() => document.getElementById('dp-alerts').textContent);
    assert.doesNotMatch(alert, /below/);                   // the 1 µL multi-step prompt is a separate setting
    await typeInto(page, { 'dp-min': '0.5' });
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
    const after = await page.evaluate(() => ({
      min: document.getElementById('dp-min').value,
      stock: document.getElementById('dp-stock').value,
      notice: !!document.querySelector('#dp-notices .lt-restore'),
    }));
    assert.equal(after.min, '0.5');
    assert.equal(after.stock, '10');       // session restored too
    assert.ok(after.notice);
    assert.equal((await callHook(page, TOOL, 'state')).minUL, 0.5);
    assert.deepEqual(errors, []);
  });
});

test('workbench: dilution-plan round-trip is identical and validates', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await click(page, '#tab-serial');
    await typeInto(page, { 'dp-stock': '10', 'dp-fold': '3', 'dp-count': '4', 'dp-svol': '50', 'dp-diluent': 'Medium', 'dp-prefix': 'D', 'dp-start': '0' });
    await click(page, '#dp-discard');
    const p1 = await callHook(page, TOOL, 'serialize');
    const check = await page.evaluate((p) => window.validateWorkbenchType('dilution-plan', p), p1);
    assert.ok(check.valid, check.errors.join('; '));
    assert.equal(p1.mode, 'serial');
    assert.equal(p1.results.rows[0].name, 'D0');
    assert.equal(p1.serial.discardLast, false);

    await fresh(page);
    assert.equal((await callHook(page, TOOL, 'state')).mode, 'single');
    await callHook(page, TOOL, 'apply', p1, 'dilution-plan');
    const p2 = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(p2, p1);
    assert.equal(await page.evaluate(() => document.getElementById('tab-serial').getAttribute('aria-selected')), 'true');

    const samples = await callHook(page, TOOL, 'sampleList');
    const sc = await page.evaluate((p) => window.validateWorkbenchType('sample-list', p), samples);
    assert.ok(sc.valid, sc.errors.join('; '));
    assert.equal(samples.samples.length, 4);
    assert.equal(samples.samples[0].unit, 'µM');
    assert.deepEqual(errors, []);
  });
});

test('workbench: loading a multi-sample list asks which sample is the stock', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    const pending = callHook(page, TOOL, 'apply', fixtureJson('sample-list-rt.json'), 'sample-list');
    await waitFor(page, () => !!document.querySelector('dialog[open] [data-pick]'));
    await click(page, 'dialog[open] [data-pick="1"]');
    await pending;
    const st = await page.evaluate(() => ({
      stock: document.getElementById('dp-stock').value,
      unit: document.getElementById('dp-stock-unit').value,
      c2unit: document.getElementById('dp-c2-unit').value,
    }));
    assert.equal(st.stock, '1416');        // CSF_02, 4 s.f.
    assert.equal(st.unit, 'ng/uL');
    assert.equal(st.c2unit, 'ng/uL');      // untouched target follows the stock family

    // conc-data with one row: no dialog; unknown unit leaves the unit blank
    await callHook(page, TOOL, 'apply', { results: [{ sample: 'X', conc: 3, unit: 'OD' }] }, 'conc-data');
    const odd = await page.evaluate(() => ({
      stock: document.getElementById('dp-stock').value,
      unit: document.getElementById('dp-stock-unit').value,
      msg: document.getElementById('dp-stock-msg').textContent,
    }));
    assert.equal(odd.stock, '3');
    assert.equal(odd.unit, '');
    assert.match(odd.msg, /Choose the stock unit/);
    assert.deepEqual(errors, []);
  });
});

test('hand-off: the tube list loads into Label Generator as a sample-list', async () => {
  let samples;
  await withTool(TOOL, async (page) => {
    await fresh(page);
    await click(page, '#tab-serial');
    await typeInto(page, { 'dp-stock': '10', 'dp-count': '3', 'dp-svol': '100' });
    samples = await callHook(page, TOOL, 'sampleList');
  });
  await withTool('label-generator', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await callHook(page, 'label-generator', 'apply', samples, 'sample-list', { label: 'Dilution tubes' });
    const st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.rowCount, 3);
    assert.deepEqual(st.headers.slice(0, 3), ['Name', 'Concentration', 'Unit']);
    assert.deepEqual(errors, []);
  });
});

test('multi-step: Single prompts when the stock volume is too small, and carries C₂ and V₂ over', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await selectUnit(page, 'dp-c2-unit', 'nM');
    await typeInto(page, { 'dp-stock': '10', 'dp-c2': '5', 'dp-v2': '200' });   // 0.0001 µL of 10 mM
    assert.ok(await page.evaluate(() => !!document.querySelector('#dp-alerts [data-action="to-multistep"]')));
    await click(page, '#dp-alerts [data-action="to-multistep"]');
    const ui = await page.evaluate(() => ({
      tab: document.getElementById('tab-multistep').getAttribute('aria-selected'),
      mt: document.getElementById('dp-mt').value,
      unit: document.getElementById('dp-mt-unit').value,
      vol: document.getElementById('dp-mvol').value,
      callout: document.getElementById('dp-callout').textContent,
      choice: document.getElementById('dp-choice').textContent,
    }));
    assert.equal(ui.tab, 'true');
    assert.deepEqual([ui.mt, ui.unit, ui.vol], ['5', 'nM', '200']);
    assert.match(ui.callout, /Make I1: 2\.00 µL stock \+ 18\.0 µL diluent, mix\./);
    assert.match(ui.choice, /instead of ±19 %/);
    let st = await callHook(page, TOOL, 'state');
    assert.equal(st.mode, 'multistep');
    assert.equal(st.best, false);
    assert.deepEqual(st.rows.map((r) => r.name), ['I1', 'I2', 'I3', 'I4', 'S1']);
    assert.equal(st.stockUL, 2);

    // Best accuracy plan, and back
    await click(page, '#dp-choice [data-action="best-plan"]');
    st = await callHook(page, TOOL, 'state');
    assert.equal(st.best, true);
    assert.deepEqual(st.rows.map((r) => r.fold), [100, 100, 50, 4]);
    assert.equal(st.stockUL, 10);
    assert.ok(st.errorRel < 0.04);
    assert.match(await page.evaluate(() => document.getElementById('dp-choice').textContent), /Back to regular plan/);
    await click(page, '#dp-choice [data-action="regular-plan"]');
    assert.equal((await callHook(page, TOOL, 'state')).best, false);
    assert.deepEqual(errors, []);
  });
});

test('available stock: shortfall is an error in every mode; multi-step best plan stays within it', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await typeInto(page, { 'dp-stock': '10', 'dp-c2': '1000', 'dp-v2': '1000', 'dp-avail': '50' });   // 1 mM from 10 mM: 100 µL
    assert.match(await page.evaluate(() => document.querySelector('#dp-alerts .lt-alert-danger')?.textContent || ''),
      /Not enough stock.*needs 100 µL of stock; you have 50\.0 µL/);
    await typeInto(page, { 'dp-avail': '105' });
    assert.match(await page.evaluate(() => document.getElementById('dp-alerts').textContent), /uses 95 % of your 105 µL stock/);

    await click(page, '#tab-multistep');
    await selectUnit(page, 'dp-mt-unit', 'nM');
    await typeInto(page, { 'dp-mt': '1', 'dp-mvol': '200', 'dp-mover': '0', 'dp-avail': '3' });
    await click(page, '#dp-choice [data-action="best-plan"]');
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.best, true);
    assert.ok(st.stockUL <= 3, String(st.stockUL));
    assert.deepEqual(errors, []);
  });
});

test('multi-step: preferences persist, payload round-trips with the best plan', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await click(page, '#tab-multistep');
    await typeInto(page, { 'dp-stock': '10', 'dp-mt': '5', 'dp-mvol': '200', 'dp-floor': '2', 'dp-mininter': '50' });
    await click(page, '#dp-choice [data-action="best-plan"]');
    const p1 = await callHook(page, TOOL, 'serialize');
    const check = await page.evaluate((p) => window.validateWorkbenchType('dilution-plan', p), p1);
    assert.ok(check.valid, check.errors.join('; '));
    assert.equal(p1.mode, 'multistep');
    assert.equal(p1.multistep.best, true);
    assert.ok(p1.results.errorRel > 0);

    await page.reload({ waitUntil: 'load' });
    await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
    const prefs = await page.evaluate(() => [document.getElementById('dp-floor').value, document.getElementById('dp-mininter').value]);
    assert.deepEqual(prefs, ['2', '50']);
    await callHook(page, TOOL, 'reset');
    await callHook(page, TOOL, 'apply', p1, 'dilution-plan');
    assert.deepEqual(await callHook(page, TOOL, 'serialize'), p1);
    assert.deepEqual(errors, []);
  });
});
