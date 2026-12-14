/**
 * Cell Count + Cell Seeding flows (shared hemocytometer component, D-13/D-14).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor, fixtureJson } from './harness.mjs';

before(boot);
after(teardown);

const typeInto = (page, values) => page.evaluate((vals) => {
  for (const [id, v] of Object.entries(vals)) {
    const el = document.getElementById(id);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}, values);

test('cell-count: live result, sci notation, viability tone and plan link', async () => {
  await withTool('cell-count', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => window.selectMode(3));
    await typeInto(page, { 'cc-name': 'HeLa P12', live1: '80', dead1: '20', df: '20', vol: '1.5' });
    const out = await page.evaluate(() => ({
      density: document.getElementById('res-density').textContent,
      via: document.getElementById('res-via').textContent,
      viaWarn: document.getElementById('cc-stat-via').classList.contains('is-warn'),
      href: document.getElementById('cc-plan-btn').getAttribute('href'),
      conc: window.__labtoolsTestHooks['cell-count'].serialize().samples[0],
    }));
    assert.equal(out.density, '4.00 × 10⁶');
    assert.equal(out.via, '80.0%');
    assert.ok(out.viaWarn);
    assert.match(out.href, /seeding-calc\/index\.html\?density=4000000&vol=1\.5&name=HeLa%20P12$/);
    assert.equal(out.conc.conc, 4000000);
    assert.equal(out.conc.name, 'HeLa P12');
    assert.deepEqual(errors, []);
  });
});

test('cell-count: serialize has null conc when there is no result (no raw-count fallback)', async () => {
  await withTool('cell-count', async (page) => {
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => { document.getElementById('live1').value = '-3'; window.calculate(); });
    const out = await callHook(page, 'cell-count', 'serialize');
    assert.equal(out.samples[0].conc, null);
  });
});

test('cell-count: add to log, autosave and restore', async () => {
  await withTool('cell-count', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await typeInto(page, { 'cc-name': 'A', live1: '100', df: '2' });
    await page.evaluate(() => document.getElementById('cc-add-log-btn').click());
    await typeInto(page, { live1: '120' });
    await waitFor(page, () => !!localStorage.getItem('labtools:cell-count:session:v1') &&
      JSON.parse(localStorage.getItem('labtools:cell-count:session:v1')).state.hemo.live1 === '120');
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['cell-count']));
    const st = await page.evaluate(() => ({
      live1: document.getElementById('live1').value,
      rows: document.querySelectorAll('#cc-log-body tbody tr').length,
      notice: !!document.querySelector('#cc-notices .lt-restore'),
    }));
    assert.equal(st.live1, '120');
    assert.equal(st.rows, 1);
    assert.ok(st.notice);
    assert.deepEqual(errors, []);
  });
});

test('seeding-calc: sample-list in cells/mL lands as cells/mL (×10⁶ bug)', async () => {
  await withTool('seeding-calc', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await callHook(page, 'seeding-calc', 'apply', fixtureJson('sample-list-cell.json'), 'sample-list');
    const st = await callHook(page, 'seeding-calc', 'state');
    assert.equal(st.density, 4250000);
    assert.equal(st.bypassOn, true);
    const unit = await page.evaluate(() => document.querySelector('#bypass-conc-pills [aria-checked="true"]').dataset.value);
    assert.equal(unit, 'M');
    assert.deepEqual(errors, []);
  });
});

test('seeding-calc: comma-formatted known concentration parses fully', async () => {
  await withTool('seeding-calc', async (page) => {
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => document.querySelector('#sc-stock-mode [data-value="known"]').click());
    await page.evaluate(() => document.querySelector('#bypass-conc-pills [data-value="cells"]').click());
    await typeInto(page, { 'bypass-conc': '1,500,000' });
    const st = await callHook(page, 'seeding-calc', 'state');
    assert.equal(st.density, 1500000);
    const out = await callHook(page, 'seeding-calc', 'serialize');
    assert.equal(out.stockConc, 1500000);
  });
});

test('seeding-calc: URL hand-off + seed-wells plan + payload validates', async () => {
  await withTool('seeding-calc', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.goto(page.url() + '?density=1000000&vol=5&name=HeLa', { waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['seeding-calc']));
    const st = await callHook(page, 'seeding-calc', 'state');
    assert.equal(st.density, 1000000);
    assert.ok(await page.evaluate(() => !!document.querySelector('#sc-notices .sc-handoff')));
    assert.ok(await page.evaluate(() => !document.getElementById('panel-plan').hidden));
    assert.ok(await page.evaluate(() => !location.search));
    await page.evaluate(() => document.querySelector('#sc-vessels [data-value="24"]').click());
    await typeInto(page, { 'sc-count': '24', 'sc-target': '50K' });
    const plan = await page.evaluate(() => ({
      text: document.getElementById('sc-callout').textContent,
      payload: window.__labtoolsTestHooks['seeding-calc'].serialize(),
    }));
    assert.match(plan.text, /Mix 1\.32 mL of cell suspension \+ 11\.9 mL of medium/);
    assert.match(plan.text, /500 µL into each of 24 wells/);
    assert.equal(plan.payload.v1, '1.32');
    assert.equal(plan.payload.v2, '13.2');
    assert.equal(plan.payload.step1TotalVolML, 5);
    const check = await page.evaluate((p) => window.validateWorkbenchType('seeding-plan', p), plan.payload);
    assert.ok(check.valid, check.errors.join('; '));
    assert.deepEqual(errors, []);
  });
});

test('seeding-calc: custom dilution is live', async () => {
  await withTool('seeding-calc', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await callHook(page, 'seeding-calc', 'apply', fixtureJson('sample-list-cell.json'), 'sample-list');
    await page.evaluate(() => document.getElementById('sc-next-btn').click());
    await page.evaluate(() => document.getElementById('tab-custom').click());
    await typeInto(page, { c2: '0.5', v2: '10' });
    const v1 = await page.evaluate(() => document.getElementById('v1').value);
    assert.equal(v1, '1.176');
    const out = await callHook(page, 'seeding-calc', 'serialize');
    assert.equal(out.c1, '4.25');
    assert.equal(out.planType, 'custom');
    assert.deepEqual(errors, []);
  });
});

test('cell-count + seeding-calc: zero live count gates hand-off and step 2', async () => {
  await withTool('cell-count', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await typeInto(page, { live1: '0', df: '20' });
    const out = await page.evaluate(() => ({
      density: document.getElementById('res-density').textContent,
      disabled: document.getElementById('cc-plan-btn').getAttribute('aria-disabled'),
      href: document.getElementById('cc-plan-btn').getAttribute('href'),
    }));
    assert.equal(out.density, '0');
    assert.equal(out.disabled, 'true');
    assert.equal(out.href, null);
    assert.deepEqual(errors, []);
  });

  await withTool('seeding-calc', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await typeInto(page, { live1: '0', df: '20' });
    const out = await page.evaluate(() => ({
      nextDisabled: document.getElementById('sc-next-btn').disabled,
      planDisabled: document.getElementById('tab-plan').getAttribute('aria-disabled'),
      stockDone: document.getElementById('tab-stock').classList.contains('is-done'),
      conc: window.__labtoolsTestHooks['seeding-calc'].serialize().stockConc,
    }));
    assert.equal(out.nextDisabled, true);
    assert.equal(out.planDisabled, 'true');
    assert.equal(out.stockDone, false);
    assert.equal(out.conc, null);
    assert.deepEqual(errors, []);
  });
});

test('seeding-calc: reload restores step 2 and URL hand-off suppresses restore notice', async () => {
  await withTool('seeding-calc', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => document.querySelector('#sc-stock-mode [data-value="known"]').click());
    await typeInto(page, { 'bypass-conc': '2.5' });
    await page.evaluate(() => document.getElementById('sc-next-btn').click());
    await waitFor(page, () => !document.getElementById('panel-plan').hidden);
    await typeInto(page, { 'sc-count': '12', 'sc-target': '50K' });
    await waitFor(page, () => {
      const raw = localStorage.getItem('labtools:seeding-calc:session:v1');
      return raw && JSON.parse(raw).state.step === 'plan' && JSON.parse(raw).state.plan.count === '12';
    });
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['seeding-calc']));
    await waitFor(page, () => !document.getElementById('panel-plan').hidden);
    const restored = await page.evaluate(() => ({
      count: document.getElementById('sc-count').value,
      target: document.getElementById('sc-target').value,
      restoreNotice: !!document.querySelector('#sc-notices .lt-restore'),
    }));
    assert.equal(restored.count, '12');
    assert.equal(restored.target, '50K');
    assert.equal(restored.restoreNotice, true);

    // URL hand-off with existing saved session suppresses stacked restore notice and persists step 2
    await page.goto(page.url() + '?density=1000000&vol=5&name=HeLa', { waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['seeding-calc']));
    await waitFor(page, () => !document.getElementById('panel-plan').hidden);
    const handoff = await page.evaluate(() => ({
      handoff: !!document.querySelector('#sc-notices .sc-handoff'),
      restore: !!document.querySelector('#sc-notices .lt-restore'),
    }));
    assert.equal(handoff.handoff, true);
    assert.equal(handoff.restore, false);
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['seeding-calc']));
    await waitFor(page, () => !document.getElementById('panel-plan').hidden);
    const afterReload = await callHook(page, 'seeding-calc', 'state');
    assert.equal(afterReload.density, 1000000);
    assert.deepEqual(errors, []);
  });
});
