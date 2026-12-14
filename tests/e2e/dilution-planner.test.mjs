/**
 * Dilution & Serial Dilution Planner (D-25, D-26): the Simple calculator
 * (blank-field preview, Calculate, log), multi-step, serial and custom modes,
 * MW conversion, low-volume preference, Workbench round-trip and hand-offs, CSV.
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

const field = (page, k) => page.evaluate((key) => {
  const el = document.getElementById('dp-s-' + key);
  return {
    value: el.value, placeholder: el.placeholder,
    preview: el.classList.contains('is-preview'), calculated: el.classList.contains('is-calculated'),
    tag: document.getElementById('dp-s-' + key + '-tag').hidden ? '' : document.getElementById('dp-s-' + key + '-tag').textContent,
  };
}, k);
const simpleUi = (page) => page.evaluate(() => ({
  status: document.getElementById('dp-s-status').textContent,
  calcDisabled: document.getElementById('dp-s-calc').disabled,
  heroMuted: document.getElementById('dp-hero').classList.contains('is-muted'),
  hero: document.getElementById('dp-hero-value').textContent,
  heroLabel: document.getElementById('dp-hero-label').textContent,
  callout: document.getElementById('dp-callout').textContent,
  calloutPreview: document.getElementById('dp-callout').classList.contains('dp-preview'),
}));

test('simple: the blank field is previewed in grey, Calculate confirms it and logs it (scenarios 1 and 3)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    const chrome = await page.evaluate(() => ({
      stockCard: document.getElementById('dp-stock-card').hidden,
      tubes: document.getElementById('dp-tubes-card').hidden,
      log: document.getElementById('dp-log-card').hidden,
      optAvail: !!document.querySelector('#dp-options-body [data-dp-field="avail"]'),
      copy: document.getElementById('dp-copy-btn').textContent,
      solveSeg: !!document.getElementById('dp-solve'),
    }));
    assert.deepEqual(chrome, { stockCard: true, tubes: true, log: false, optAvail: true, copy: 'Copy result', solveSeg: false });

    await click(page, '#dp-s-v2-unit [data-value="mL"]');
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '100', 'dp-s-v2': '1' });
    // 10 mM → 100 µM in 1 mL: V₁ = 10 µL, shown at once in grey
    let v1 = await field(page, 'v1');
    assert.deepEqual(v1, { value: '', placeholder: '10', preview: true, calculated: false, tag: 'preview' });
    let ui = await simpleUi(page);
    assert.equal(ui.calcDisabled, false);
    assert.equal(ui.heroMuted, true);
    assert.equal(ui.hero, '10.0 µL');
    assert.match(ui.heroLabel, /^Preview: V₁/);
    assert.ok(ui.calloutPreview);
    let st = await callHook(page, TOOL, 'state');
    assert.deepEqual([st.kind, st.solve, st.committed, st.ok], ['preview', 'v1', false, true]);

    // Scenario 3: before Calculate, the grey answer follows the inputs
    await typeInto(page, { 'dp-s-c2': '50' });
    assert.equal((await field(page, 'v1')).placeholder, '5');

    // Calculate: black, tagged, logged
    await click(page, '#dp-s-calc');
    v1 = await field(page, 'v1');
    assert.deepEqual(v1, { value: '5', placeholder: '', preview: false, calculated: true, tag: 'calculated' });
    ui = await simpleUi(page);
    assert.equal(ui.calcDisabled, true);
    assert.equal(ui.heroMuted, false);
    assert.match(ui.heroLabel, /^Calculated: V₁/);
    assert.equal(ui.calloutPreview, false);
    assert.match(ui.callout, /Add 995 µL diluent to 5\.00 µL stock → 1\.00 mL at 50\.0 µM/);
    st = await callHook(page, TOOL, 'state');
    assert.deepEqual([st.kind, st.committed, st.logCount], ['calculated', true, 1]);
    assert.ok(Math.abs(st.stockUL - 5) < 1e-9, String(st.stockUL));   // unrounded maths
    const entry = await page.evaluate(() => document.querySelector('#dp-log .dp-log-entry').textContent);
    assert.match(entry, /10\.0 mM × 5\.00 µL.*50\.0 µM × 1\.00 mL/);
    assert.match(entry, /V₁ calculated/);
    // The stock typed on Simple is the stock of the other tabs
    assert.equal(await page.evaluate(() => document.getElementById('dp-stock').value), '10');
    assert.deepEqual(errors, []);
  });
});

test('simple: edits after Calculate go back to grey; clearing another field solves for it (scenario 2, Q8)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-v1': '5', 'dp-s-c2': '50' });
    await click(page, '#dp-s-v2-unit [data-value="mL"]');
    // V₂ = 10 mM × 5 µL / 50 µM = 1000 µL = 1 mL
    assert.equal((await field(page, 'v2')).placeholder, '1');
    await page.focus('#dp-s-c2');
    await page.keyboard.press('Enter');                       // Enter = Calculate
    assert.equal((await field(page, 'v2')).value, '1');
    assert.equal((await callHook(page, TOOL, 'state')).committed, true);

    // Scenario 2: changing C₂ turns V₂ back into a live grey preview
    await typeInto(page, { 'dp-s-c2': '100' });
    let v2 = await field(page, 'v2');
    assert.deepEqual([v2.value, v2.placeholder, v2.preview], ['', '0.5', true]);
    assert.equal((await callHook(page, TOOL, 'state')).committed, false);
    await click(page, '#dp-s-calc');

    // Q8: erasing C₁ character by character solves for C₁; V₂ keeps its number
    await typeInto(page, { 'dp-s-c1': '1' });
    assert.equal((await field(page, 'v2')).preview, true);   // mid-erase: an edit
    await typeInto(page, { 'dp-s-c1': '' });
    v2 = await field(page, 'v2');
    assert.deepEqual([v2.value, v2.preview, v2.calculated], ['0.5', false, false]);
    const c1 = await field(page, 'c1');
    assert.deepEqual([c1.placeholder, c1.preview], ['10', true]);       // 100 µM × 500 µL / 5 µL = 10 mM
    // Retyping C₁ instead: V₂ goes back to a preview rather than tripping the four-value check
    await typeInto(page, { 'dp-s-c1': '20' });
    v2 = await field(page, 'v2');
    assert.deepEqual([v2.value, v2.placeholder, v2.preview], ['', '1', true]);
    // Typing into the calculated field makes it the user's own value
    await click(page, '#dp-s-calc');
    await typeInto(page, { 'dp-s-v2': '2' });
    v2 = await field(page, 'v2');
    assert.deepEqual([v2.value, v2.calculated], ['2', false]);
    assert.equal((await callHook(page, TOOL, 'state')).kind, 'mismatch');
    assert.deepEqual(errors, []);
  });
});

test('units: changing the unit of a typed value is an edit (1 µL → 1 mL), and the answer is recomputed', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    // 10 mM → 100 µM in 1 µL: V₁ = 0.01 µL
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '100', 'dp-s-v2': '1' });
    assert.equal((await field(page, 'v1')).placeholder, '0.01');
    await click(page, '#dp-s-calc');
    assert.equal((await field(page, 'v1')).calculated, true);
    // V₂ 1 µL → 1 mL: the number stays, V₁ goes back to a preview of 10 µL
    await click(page, '#dp-s-v2-unit [data-value="mL"]');
    let v2 = await field(page, 'v2');
    let v1 = await field(page, 'v1');
    assert.equal(v2.value, '1');
    assert.deepEqual([v1.value, v1.placeholder, v1.preview], ['', '10', true]);
    assert.equal((await callHook(page, TOOL, 'state')).committed, false);
    // On the solved field a unit change only changes how the answer reads
    await click(page, '#dp-s-calc');
    await click(page, '#dp-s-v1-unit [data-value="mL"]');
    v1 = await field(page, 'v1');
    assert.deepEqual([v1.value, v1.calculated], ['0.01', true]);
    // A concentration unit works the same way: 10 mM → 10 M, V₁ preview 0.01 µL
    await selectUnit(page, 'dp-s-c1-unit', 'M');
    assert.equal((await field(page, 'c1')).value, '10');
    v1 = await field(page, 'v1');
    assert.deepEqual([v1.placeholder, v1.preview], ['0.00001', true]);   // shown in mL, the unit just picked

    // The other tabs follow the same rule
    await click(page, '#tab-serial');
    await typeInto(page, { 'dp-stock': '10', 'dp-svol': '100', 'dp-sover': '0', 'dp-count': '2' });
    await click(page, '#dp-svol-pills [data-value="mL"]');
    assert.equal(await page.evaluate(() => document.getElementById('dp-svol').value), '100');
    const st = await callHook(page, TOOL, 'state');
    assert.equal(st.rows[1].finalUL, 100000);
    assert.deepEqual(errors, []);
  });
});

test('simple: four filled values — balanced is fine, otherwise a warning asks to clear one (scenario 4)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    // 10 mM × 5 µL = 50 µM × 1000 µL
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-v1': '5', 'dp-s-c2': '50', 'dp-s-v2': '1000' });
    let ui = await simpleUi(page);
    let st = await callHook(page, TOOL, 'state');
    assert.equal(st.kind, 'balanced');
    assert.match(ui.status, /All four values balance/);
    assert.equal(ui.calcDisabled, false);
    await click(page, '#dp-s-calc');
    st = await callHook(page, TOOL, 'state');
    assert.deepEqual([st.committed, st.logCount], [true, 1]);
    // 3 s.f. rounding still balances (0.1 % off)
    await typeInto(page, { 'dp-s-c1': '3', 'dp-s-v1': '333', 'dp-s-c2': '1', 'dp-s-v2': '1000' });
    await selectUnit(page, 'dp-s-c1-unit', 'uM');
    assert.equal((await callHook(page, TOOL, 'state')).kind, 'balanced');
    // Off by 1 %: warned, nothing to calculate
    await typeInto(page, { 'dp-s-v1': '340' });
    ui = await simpleUi(page);
    st = await callHook(page, TOOL, 'state');
    assert.equal(st.kind, 'mismatch');
    assert.equal(st.ok, false);
    assert.match(ui.status, /don’t balance \(C₁V₁ = 1,020 µM·µL, C₂V₂ = 1,000 µM·µL\)\. Clear the one you want calculated/);
    assert.ok(await page.evaluate(() => document.getElementById('dp-s-status').classList.contains('lt-alert-warn')));
    assert.equal(ui.calcDisabled, true);
    assert.equal(ui.heroMuted, true);
    // Clearing one resolves it
    await typeInto(page, { 'dp-s-v1': '' });
    assert.equal((await field(page, 'v1')).placeholder, '333.3');
    assert.deepEqual(errors, []);
  });
});

test('simple: molar ↔ mass needs a molecular weight; impossible dilutions are flagged', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await selectUnit(page, 'dp-s-c1-unit', 'M');
    await selectUnit(page, 'dp-s-c2-unit', 'mg/mL');
    await typeInto(page, { 'dp-s-c1': '1', 'dp-s-c2': '5.844', 'dp-s-v2': '1000' });
    let mw = await page.evaluate(() => ({
      hidden: document.getElementById('dp-s-mw-field').hidden,
      msg: document.getElementById('dp-s-mw-msg').textContent,
      ok: window.__labtoolsTestHooks['dilution-planner'].state().ok,
    }));
    assert.deepEqual([mw.hidden, mw.ok], [false, false]);
    assert.match(mw.msg, /molar and mass/);
    await typeInto(page, { 'dp-s-mw': '58.44' });
    assert.equal((await field(page, 'v1')).placeholder, '100');   // 0.1 M from 1 M in 1000 µL
    // Incompatible families
    await selectUnit(page, 'dp-s-c2-unit', 'x');
    assert.match(await page.evaluate(() => document.getElementById('dp-s-status').textContent), /can’t be converted/);
    // A target above the stock
    await selectUnit(page, 'dp-s-c2-unit', 'M');
    await typeInto(page, { 'dp-s-c2': '2' });
    const ui = await simpleUi(page);
    assert.match(ui.status, /more concentrated than the stock/);
    assert.equal(ui.calcDisabled, true);
    assert.deepEqual(errors, []);
  });
});

test('simple: log export, copy, persistence and clear; the round-trip keeps the calculated field', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '100', 'dp-s-v2': '500', 'dp-diluent': 'PBS' });
    await click(page, '#dp-s-calc');
    const copied = await page.evaluate(() => new Promise((resolve) => {
      const orig = window.labtoolsCopyText;
      window.labtoolsCopyText = (t) => { window.labtoolsCopyText = orig; resolve(t); return Promise.resolve(); };
      document.getElementById('dp-copy-btn').click();
    }));
    assert.equal(copied, 'C₁ 10.0 mM × V₁ 5.00 µL = C₂ 100 µM × V₂ 500 µL (V₁ calculated)\nAdd 495 µL PBS to 5.00 µL stock.');
    const csv = await page.evaluate(() => new Promise((resolve) => {
      const orig = window.labtoolsDownloadText;
      window.labtoolsDownloadText = (name, text) => { window.labtoolsDownloadText = orig; resolve({ name, text }); };
      document.getElementById('dp-csv-btn').click();
    }));
    assert.match(csv.name, /^dilution-log-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = csv.text.split('\r\n');
    assert.equal(lines[0], 'Time,C1,C1 unit,V1 (µL),C2,C2 unit,V2 (µL),Diluent (µL),Diluent,Calculated');
    assert.match(lines[1], /,10,mM,5,100,µM,500,495,PBS,V₁$/);

    const p1 = await callHook(page, TOOL, 'serialize');
    const check = await page.evaluate((p) => window.validateWorkbenchType('dilution-plan', p), p1);
    assert.ok(check.valid, check.errors.join('; '));
    assert.equal(p1.single.calc, 'v1');
    assert.ok(Math.abs(p1.results.stockUL - 5) < 1e-9, String(p1.results.stockUL));

    // The log and the session survive a reload; the calculated field stays calculated
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
    assert.equal((await callHook(page, TOOL, 'state')).logCount, 1);
    assert.equal((await field(page, 'v1')).calculated, true);

    await callHook(page, TOOL, 'reset');
    await callHook(page, TOOL, 'apply', p1, 'dilution-plan');
    assert.deepEqual(await callHook(page, TOOL, 'serialize'), p1);

    // A preview is not a result: nothing is saved as results
    await typeInto(page, { 'dp-s-c2': '50' });
    assert.equal((await callHook(page, TOOL, 'serialize')).results, null);

    // Clear asks first (the reset hook above emptied the log: add one entry)
    await click(page, '#dp-s-calc');
    assert.equal((await callHook(page, TOOL, 'state')).logCount, 1);
    await click(page, '#dp-log-clear');
    await waitFor(page, () => !!document.querySelector('dialog[open]'));
    await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find((b) => /^Clear$/.test(b.textContent.trim())).click());
    await waitFor(page, (t) => window.__labtoolsTestHooks[t].state().logCount === 0, TOOL);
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
    await selectUnit(page, 'dp-s-c2-unit', 'nM');
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '1', 'dp-s-v2': '100' });   // 0.01 µL of 10 mM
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
    assert.equal(after.stock, '10');       // session restored too (the typed C₁ is the stock)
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
      c1: document.getElementById('dp-s-c1').value,
      c1unit: document.getElementById('dp-s-c1-unit').value,
      c2unit: document.getElementById('dp-s-c2-unit').value,
      mtunit: document.getElementById('dp-mt-unit').value,
    }));
    assert.equal(st.stock, '1416');        // CSF_02, 4 s.f.
    assert.equal(st.unit, 'ng/uL');
    assert.deepEqual([st.c1, st.c1unit], ['1416', 'ng/uL']);   // Simple's C₁ too
    assert.equal(st.c2unit, 'ng/uL');      // untouched blank target follows the stock family
    assert.equal(st.mtunit, 'ng/uL');

    // conc-data with one row: no dialog; unknown unit leaves the unit blank
    await click(page, '#tab-serial');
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

test('multi-step: Simple prompts when the stock volume is too small, and carries C₁, C₂ and V₂ over', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await selectUnit(page, 'dp-s-c2-unit', 'nM');
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '5', 'dp-s-v2': '200' });   // 0.0001 µL of 10 mM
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
    assert.equal(await page.evaluate(() => document.getElementById('dp-stock-card').hidden), false);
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
    await typeInto(page, { 'dp-s-c1': '10', 'dp-s-c2': '1000', 'dp-s-v2': '1000', 'dp-avail': '50' });   // 1 mM from 10 mM: 100 µL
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
