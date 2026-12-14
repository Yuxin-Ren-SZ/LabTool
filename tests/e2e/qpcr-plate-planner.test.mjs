/**
 * e2e for the qPCR Plate Planner (brief §6.10, D-21) and the `?wbLoad` deep
 * link it uses to hand layouts to the Layout Planner and qPCR Analysis.
 *
 *   • default plan: schema-valid plate-layout, anchor on every plate
 *   • combinations: click / keyboard toggles, select all / none, stale skips
 *   • keyboard-only editing keeps focus; anchor cannot be removed
 *   • blocking errors as a callout; Save explains instead of saving
 *   • autosave + restore notice; Start over
 *   • Save → Open in Layout Planner; Send to qPCR (pending → applied on import)
 *   • deep link: sample-list seeds the factors; unknown id / wrong type warn
 *   • 390 px and 1280 px without horizontal page scroll
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, teardown, withTool, callHook, waitFor, feedFile, fixture, fixtureJson } from './harness.mjs';

const TOOL = 'qpcr-plate-planner';
const fixture96 = () => fixtureJson('plate-layout-96.json');

before(boot);
after(teardown);

/** Clear this origin's storage + Workbench, then reload the planner fresh. */
async function fresh(page) {
  await page.evaluate(async () => {
    localStorage.clear();
    await window.workbench.clear();
  });
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
}

const state = (page) => callHook(page, TOOL, 'state');
const toastText = (page) => page.evaluate(() => [...document.querySelectorAll('.lt-toast')].map((t) => t.textContent).join(' | '));

async function setValue(page, selector, value) {
  await page.evaluate((sel, v) => {
    const el = document.querySelector(sel);
    el.focus();
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, selector, value);
}

/** Fill and submit the open labtoolsPromptDialog. */
async function submitPrompt(page, name) {
  await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open] input'));
  await page.evaluate((n) => {
    const d = document.querySelector('dialog.lt-dialog[open]');
    const input = d.querySelector('input');
    input.value = n;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    d.querySelector('button[type="submit"]').click();
  }, name);
}

async function waitHooks(page, tool) {
  await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), tool);
}

test('planner: default plan is a schema-valid plate-layout with the anchor on every plate', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    const layout = await callHook(page, TOOL, 'serialize');
    const check = await page.evaluate((l) => validateWorkbenchType('plate-layout', l), layout);
    assert.equal(check.valid, true, JSON.stringify(check.errors));
    assert.deepEqual(layout.fields.map((f) => [f.id, f.kind]), [['sample', 'text'], ['gene', 'category'], ['content', 'text']]);
    const anchorId = layout.categoriesByField.gene.find((c) => c.name === 'HPRT1').id;
    layout.plates.forEach((p) => assert.ok(Object.values(p.assignments).some((a) => a.gene === anchorId), p.name));

    const st = await state(page);
    assert.deepEqual({ s: st.samples, g: st.genes, p: st.plates, w: st.wells, a: st.anchor, e: st.error },
      { s: 3, g: 4, p: 2, w: 40, a: 'HPRT1', e: null });

    // Preview: stat grid, two plate tabs, wells coloured with NTC marked, legend.
    const ui = await page.evaluate(() => ({
      plates: document.getElementById('qpp-n-plates').textContent,
      tabs: [...document.querySelectorAll('#qpp-plates [role="tab"]')].map((t) => t.getAttribute('aria-label')),
      visibleTables: [...document.querySelectorAll('#qpp-plates .qpp-plate')].filter((t) => t.offsetParent).length,
      ntc: document.querySelectorAll('#qpp-plate-panel-0 .qpp-well.is-ntc').length,
      coloured: document.querySelectorAll('#qpp-plate-panel-0 .qpp-dot[style]').length,
      anchorBand: document.querySelector('#qpp-plate-panel-0 .qpp-band.is-anchor')?.textContent,
      bandStarts: document.querySelectorAll('#qpp-plate-panel-0 tbody tr:first-child .is-band-start').length,
      keyVisible: !!document.getElementById('qpp-sample-key').offsetParent,
      key: [...document.querySelectorAll('#qpp-sample-key li')].map((li) => li.textContent),
      ntcRole: document.getElementById('qpp-ntc').getAttribute('role'),
      legend: [...document.querySelectorAll('.qpp-legend-name')].map((n) => n.textContent),
      anchorBadge: [...document.querySelectorAll('#qpp-genes .qpp-anchor-badge')].map((b) => !b.hidden),
      errorHidden: document.getElementById('qpp-error').hidden,
    }));
    assert.deepEqual(ui, {
      plates: '2', tabs: ['Plate 1', 'Plate 2'], visibleTables: 1, ntc: 6, coloured: 18,
      anchorBand: '⚓HPRT1 (anchor)', bandStarts: 2, keyVisible: true, key: ['S1', 'S2', 'S3'], ntcRole: null,
      legend: ['HPRT1', 'GAPDH', 'MAP2', 'GFAP', 'NTC'], anchorBadge: [true, false, false, false], errorHidden: true,
    });
    // Wells stay round at every width (600–959 px used to stretch them).
    for (const width of [700, 1280]) {
      await page.setViewport({ width, height: 900 });
      const box = await page.$eval('#qpp-plate-panel-0 .qpp-dot', (d) => { const r = d.getBoundingClientRect(); return [r.width, r.height]; });
      assert.ok(Math.abs(box[0] - box[1]) < 1, `${width}px: well ${box}`);
    }
    await page.click('#tab-qpp-plate-1');
    assert.equal(await page.evaluate(() => document.getElementById('qpp-plate-panel-1').hidden), false);
    assert.deepEqual(errors, []);
  });
});

test('planner: combinations toggle by click and keyboard; select all / none; stale skips are dropped', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await setValue(page, '#qpp-factors tr:first-child [data-field="values"]', 'Ctrl, T1');
    await page.click('#qpp-add-factor');
    await page.keyboard.type('TP1, TP2');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().combos === 4);
    assert.equal(await page.$eval('#qpp-combo-count', (e) => e.textContent), '4 of 4 included');
    assert.deepEqual(await page.$$eval('#qpp-combos .qpp-combo-label', (els) => els.map((e) => e.textContent)),
      ['Ctrl · TP1', 'Ctrl · TP2', 'T1 · TP1', 'T1 · TP2']);

    // A repeated value is placed once and the row says so.
    await setValue(page, '#qpp-factors tr:first-child [data-field="values"]', 'Ctrl, T1, Ctrl');
    await waitFor(page, () => /“Ctrl” listed more than once; placed once/.test(document.querySelector('#qpp-factors tr:first-child td[data-col="values"] .lt-rows-msg').textContent));
    assert.equal((await state(page)).combos, 4);
    await setValue(page, '#qpp-factors tr:first-child [data-field="values"]', 'Ctrl, T1');
    await waitFor(page, () => !document.querySelector('#qpp-factors tr:first-child td[data-col="values"] .lt-rows-msg').textContent);

    await page.click('#qpp-combos [data-combo="Ctrl_TP2"]');
    assert.equal(await page.$eval('[data-combo="Ctrl_TP2"]', (b) => b.getAttribute('aria-pressed')), 'false');
    assert.equal((await state(page)).samples, 3);

    // Keyboard: focus stays on the toggle after it re-renders.
    await page.focus('[data-combo="T1_TP1"]');
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-combo')), 'T1_TP1');
    assert.equal((await state(page)).included, 2);

    await page.click('#qpp-combos-none');
    let st = await state(page);
    assert.equal(st.error, 'all-skipped');
    assert.equal(await callHook(page, TOOL, 'serialize'), null);
    assert.match(await page.$eval('#qpp-error', (e) => e.textContent), /Every combination is skipped/);
    await page.click('#qpp-combos-all');
    assert.equal((await state(page)).included, 4);

    // A skip whose value is renamed away does not come back with the value.
    await page.click('[data-combo="Ctrl_TP2"]');
    await setValue(page, '#qpp-factors tr:nth-child(2) [data-field="values"]', 'TP1');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().combos === 2);
    await setValue(page, '#qpp-factors tr:nth-child(2) [data-field="values"]', 'TP1, TP2');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().combos === 4);
    st = await state(page);
    assert.equal(st.included, 4, 'stale skip was pruned');
    assert.deepEqual(errors, []);
  });
});

test('planner: keyboard-only gene editing keeps focus; the anchor cannot be removed', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await page.focus('#qpp-add-gene');
    await page.keyboard.press('Enter');
    await page.keyboard.type('SST');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().genes === 5);
    assert.equal(await page.evaluate(() => document.activeElement.value), 'SST', 'focus and caret survive the live recompute');
    assert.equal((await state(page)).plates, 2);

    // Tab to the role radios (Target is checked) and pick Reference with the arrows.
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.value), 'target');
    await page.keyboard.press('ArrowLeft');
    let p = await callHook(page, TOOL, 'readParams');
    assert.deepEqual(p.genes.map((g) => g.role), ['reference', 'reference', 'target', 'target', 'reference']);

    // Anchor row: delete disabled. Switch it to target → GAPDH becomes the anchor.
    const rm = (i) => page.$eval(`#qpp-genes tr:nth-child(${i}) [data-rows-action="remove"]`, (b) => b.disabled);
    assert.equal(await rm(1), true);
    assert.equal(await rm(2), false);
    await page.click('#qpp-genes tr:nth-child(1) input[value="target"]');
    assert.equal((await state(page)).anchor, 'GAPDH');
    assert.equal(await rm(1), false);
    assert.equal(await rm(2), true);

    // No reference at all → error callout; Save explains instead of opening a dialog.
    await page.click('#qpp-genes tr:nth-child(2) input[value="target"]');
    await page.click('#qpp-genes tr:nth-child(5) input[value="target"]');
    assert.equal((await state(page)).error, 'no-reference');
    assert.equal(await page.$eval('#qpp-error', (e) => e.hidden), false);
    await page.evaluate(() => document.getElementById('wb-save-btn').click());
    await waitFor(page, () => /Mark at least one gene as reference/.test(document.querySelector('.lt-toast')?.textContent || ''));
    assert.equal(await page.evaluate(() => !!document.querySelector('dialog[open]')), false);

    // A duplicate gene flags its own row, not only the callout.
    await page.click('#qpp-genes tr:nth-child(1) input[value="reference"]');
    await setValue(page, '#qpp-genes tr:nth-child(5) [data-field="name"]', 'MAP2');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().error === 'duplicate-gene');
    assert.deepEqual(await page.$eval('#qpp-genes tr:nth-child(5)', (tr) => [
      tr.querySelector('[data-field="name"]').getAttribute('aria-invalid'), tr.querySelector('td[data-col="name"] .lt-rows-msg').textContent]),
    ['true', 'Same name as Gene 3']);
    await setValue(page, '#qpp-genes tr:nth-child(5) [data-field="name"]', 'SST');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().error === null);

    // Raising replicates lowers the bands that no longer fit, and says so.
    await setValue(page, '#qpp-replicates', '3');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].readParams().replicates === 3);
    assert.equal(await page.$eval('#qpp-bands', (i) => i.value), '2');
    assert.match(await toastText(page), /Gene bands per plate lowered to 2 so 3 replicates fit/);
    // 4 replicates: one band fits, and the advice is fewer replicates (no ping-pong).
    await setValue(page, '#qpp-replicates', '4');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().error === 'one-band');
    assert.match(await page.$eval('#qpp-error', (e) => e.textContent), /Use 3 or fewer replicates/);
    // Out of range: visible message + aria-invalid, the text is not reverted.
    await setValue(page, '#qpp-replicates', '7');
    await page.$eval('#qpp-replicates', (i) => i.blur());
    assert.deepEqual(await page.$eval('#qpp-replicates', (i) => [i.value, i.getAttribute('aria-invalid'),
      document.getElementById('qpp-replicates-msg').textContent]),
    ['7', 'true', 'Enter a whole number from 1 to 4 (planning with 4 until then).']);
    await setValue(page, '#qpp-replicates', '1');
    await setValue(page, '#qpp-bands', '6');
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().plates === 1);
    p = await callHook(page, TOOL, 'readParams');
    assert.deepEqual([p.replicates, p.bandsPerPlate], [1, 6]);
    assert.deepEqual(errors, []);
  });
});

test('planner: autosave restores with a notice; Start over confirms and resets', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:qpcr-plate-planner:session:v1')), null, 'untouched page saves nothing');
    await page.click('#qpp-ntc');
    await page.click('[data-combo="S2"]');
    await waitFor(page, () => !!localStorage.getItem('labtools:qpcr-plate-planner:session:v1'));
    await page.reload({ waitUntil: 'load' });
    await waitHooks(page, TOOL);
    assert.equal(await page.evaluate(() => !!document.querySelector('#qpp-notices .lt-restore')), true);
    let p = await callHook(page, TOOL, 'readParams');
    assert.deepEqual([p.ntc, Object.keys(p.skip)], [false, ['S2']]);
    assert.equal(await page.$eval('#qpp-ntc', (c) => c.checked), false);

    await page.click('#qpp-reset');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.evaluate(() => document.querySelector('dialog.lt-dialog[open] button[type="submit"]').click());
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].readParams().ntc === true);
    p = await callHook(page, TOOL, 'readParams');
    assert.deepEqual(Object.keys(p.skip), []);
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:qpcr-plate-planner:session:v1')), null);
    assert.deepEqual(errors, []);
  });
});

test('planner: Save → Open in Layout Planner loads the layout there via ?wbLoad', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    const expected = await callHook(page, TOOL, 'serialize');
    // The Layout Planner has an autosaved session of its own (restore notice).
    const base = page.url().split('/tools/')[0];
    await page.goto(base + '/tools/microplate-layout-planner/index.html', { waitUntil: 'load' });
    await waitHooks(page, 'microplate-layout-planner');
    await callHook(page, 'microplate-layout-planner', 'apply', fixture96(), 'plate-layout');
    await waitFor(page, () => !!localStorage.getItem('labtools:microplate-layout-planner:session:v1'));
    await page.goto(base + '/tools/qpcr-plate-planner/index.html', { waitUntil: 'load' });
    await waitHooks(page, TOOL);

    await page.evaluate(() => document.getElementById('qpp-to-planner').click());
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open] input'));
    assert.deepEqual(await page.$eval('dialog.lt-dialog[open]', (d) => [d.querySelector('.lt-dialog-title').textContent,
      d.querySelector('button[type="submit"]').textContent]), ['Save, then open in Layout Planner', 'Save and open']);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      submitPrompt(page, 'Neuro plan'),
    ]);
    // Arriving over a restored session: confirm the replacement once.
    await waitFor(page, () => /Replace current data/.test(document.querySelector('dialog.lt-dialog[open]')?.textContent || ''));
    await page.evaluate(() => document.querySelector('dialog.lt-dialog[open] button[type="submit"]').click());
    assert.match(page.url(), /microplate-layout-planner\/index\.html$/, 'navigated; ?wbLoad already consumed and stripped');
    await waitHooks(page, 'microplate-layout-planner');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().plateCount === 2);
    assert.doesNotMatch(page.url(), /wbLoad/, 'param stripped');
    const out = await callHook(page, 'microplate-layout-planner', 'serialize');
    assert.deepEqual(out.plates.map((p) => [p.name, Object.keys(p.assignments).length]), expected.plates.map((p) => [p.name, Object.keys(p.assignments).length]));
    assert.deepEqual(out.categoriesByField.gene.map((c) => c.name), expected.categoriesByField.gene.map((c) => c.name));
    await waitFor(page, () => /Loaded “Neuro plan”/.test(document.body.textContent));
    assert.equal(await page.evaluate(() => !!document.querySelector('.lt-restore')), false, 'restore notice dismissed after the deep link');

    // The saved item is in the Workbench as a plate-layout from this tool.
    const items = await page.evaluate(() => window.workbench.getByType('plate-layout'));
    assert.deepEqual(items.map((i) => [i.label, i.tool]), [['Neuro plan', 'qpcr-plate-planner']]);
    assert.deepEqual(errors, []);
  });
});

/** Per-well { sample, gene } of the qPCR run, keyed by bare well id. */
async function runWells(page) {
  const out = await callHook(page, 'qpcr-analysis', 'serialize');
  const wells = {};
  for (const [k, v] of Object.entries(out.wells)) wells[k.split('␟').pop()] = v;
  return wells;
}

async function submitMatch(page, choices) {
  await waitFor(page, () => !!document.querySelector('dialog.qp-match-dialog[open]'));
  return page.evaluate((c) => {
    const d = document.querySelector('dialog.qp-match-dialog[open]');
    const selects = [...d.querySelectorAll('select')];
    const info = { title: d.querySelector('.lt-dialog-title').textContent, defaults: selects.map((sel) => sel.value),
      options: selects[0] ? [...selects[0].options].map((o) => o.textContent) : [] };
    (c || []).forEach((v, i) => { selects[i].value = String(v); });
    d.querySelector('button[type="submit"]').click();
    return info;
  }, choices);
}

test('planner: Send to qPCR keeps the layout pending (across a reload), then matches plates and labels the run', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await page.evaluate(() => sessionStorage.clear());
    await page.evaluate(() => document.getElementById('qpp-to-qpcr').click());
    await waitFor(page, () => /Save, then open in qPCR Analysis/.test(document.querySelector('dialog.lt-dialog[open]')?.textContent || ''));
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      submitPrompt(page, 'qPCR plan'),
    ]);
    await waitHooks(page, 'qpcr-analysis');
    await waitFor(page, () => !!document.getElementById('qpPendingWb'));
    assert.match(await page.$eval('#qpPendingWb', (e) => e.textContent), /Layout waiting for a run.*“qPCR plan”/s);
    assert.doesNotMatch(page.url(), /wbLoad/);

    // A reload keeps it pending (sessionStorage + re-fetch by id).
    await page.reload({ waitUntil: 'load' });
    await waitHooks(page, 'qpcr-analysis');
    await waitFor(page, () => !!document.getElementById('qpPendingWb'));
    assert.equal((await callHook(page, 'qpcr-analysis', 'state')).namedWells, 0);

    // Import: the 2-plate layout doesn't match the run's plate → match step.
    await feedFile(page, '#fileInput', 'aria-mx-tabular.txt', fixture('aria-mx-tabular.txt'));
    const info = await submitMatch(page);
    assert.deepEqual(info, { title: 'Match plates', defaults: ['0'], options: ['— none —', 'Plate 1 (24 wells)', 'Plate 2 (16 wells)'] });
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-analysis'].state().namedWells > 0);
    assert.equal(await page.evaluate(() => !!document.getElementById('qpPendingWb')), false, 'callout cleared');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('labtools:qpcr-analysis:pending-wb:v1')), null);
    await waitFor(page, () => /Applied “qPCR plan” to \d+ wells/.test(document.body.textContent));
    // Plate 1: band 1 HPRT1 (A1–A4), band 2 GAPDH (A5–A8), band 3 MAP2 (A9–A12).
    let w = await runWells(page);
    assert.deepEqual([w.A1, w.A5, w.A9].map((x) => x && [x.sample, x.gene]), [['S1', 'HPRT1'], ['S1', 'GAPDH'], ['S1', 'MAP2']]);

    // Normal Load button, same item: choose Plate 2 this time (GFAP in band 2).
    await page.evaluate(() => document.getElementById('wb-load-btn').click());
    await waitFor(page, () => !!document.querySelector('dialog.wb-picker[open] .wb-picker-item'));
    await page.evaluate(() => document.querySelector('dialog.wb-picker[open] .wb-picker-item').click());
    await waitFor(page, () => /Replace current data/.test(document.querySelector('dialog.lt-dialog[open]')?.textContent || ''));
    await page.evaluate(() => document.querySelector('dialog.lt-dialog[open] button[type="submit"]').click());
    await submitMatch(page, [1]);
    await waitFor(page, () => /Loaded “qPCR plan” · \d+ wells labelled/.test(document.body.textContent));
    w = await runWells(page);
    assert.deepEqual([w.A1, w.A5].map((x) => x && [x.sample, x.gene]), [['S1', 'HPRT1'], ['S1', 'GFAP']]);

    // A pending id whose item was deleted is dropped with a warning.
    page.on('dialog', (d) => d.accept());   // qPCR Analysis warns before leaving with unsaved labels
    await page.evaluate(() => sessionStorage.setItem('labtools:qpcr-analysis:pending-wb:v1', JSON.stringify({ id: 'gone', label: 'Old plan' })));
    await page.reload({ waitUntil: 'load' });
    await waitHooks(page, 'qpcr-analysis');
    await waitFor(page, () => /“Old plan”\) is no longer in the Workbench/.test(document.body.textContent));
    assert.equal(await page.evaluate(() => sessionStorage.getItem('labtools:qpcr-analysis:pending-wb:v1')), null);
    assert.deepEqual(errors, []);
  });
});

test('planner: deep links — sample-list seeds the factors; unknown id and wrong type warn', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    const ids = await page.evaluate(async () => ({
      samples: await window.workbench.put('sample-list', 'RNA batch', { samples: [{ name: 'WT-1' }, { name: 'KO-1' }, { name: 'KO-2' }] }),
      layout: await window.workbench.put('plate-layout', 'Some plate', { plates: [{ name: 'P', plateType: '96', assignments: {} }] }),
    }));
    const base = page.url().split('?')[0];

    await page.goto(base + '?wbLoad=' + ids.samples, { waitUntil: 'load' });
    await waitHooks(page, TOOL);
    await waitFor(page, () => window.__labtoolsTestHooks['qpcr-plate-planner'].state().samples === 3 &&
      window.__labtoolsTestHooks['qpcr-plate-planner'].readParams().factors[0].values === 'WT-1, KO-1, KO-2');
    assert.equal(page.url(), base);
    assert.match(await toastText(page), /Loaded “RNA batch”/);

    await page.goto(base + '?wbLoad=' + ids.layout, { waitUntil: 'load' });
    await waitHooks(page, TOOL);
    await waitFor(page, () => /can’t load/.test(document.body.textContent));
    assert.match(await toastText(page), /“Some plate” is a Microplate Layout, which this tool can’t load/);

    await page.goto(base + '?wbLoad=nope', { waitUntil: 'load' });
    await waitHooks(page, TOOL);
    await waitFor(page, () => /wasn’t found/.test(document.body.textContent));

    // The sample-list apply hook behaves like the Workbench load.
    await callHook(page, TOOL, 'apply', { samples: [{ name: 'A' }, { name: 'B' }] }, 'sample-list');
    assert.equal((await state(page)).samples, 2);
    assert.deepEqual(errors, []);
  });
});

test('planner: no horizontal scroll at 390 px or 1280 px with an 8-plate plan', async () => {
  await withTool(TOOL, async (page, errors) => {
    await fresh(page);
    await callHook(page, TOOL, 'applyParams', {
      factors: [{ name: 'Treatment', values: 'Ctrl, T1, T2, T3, T4' }, { name: 'Timepoint', values: 'TP1, TP2, TP3' }],
      skip: { Ctrl_TP2: true, Ctrl_TP3: true },
      genes: ['HPRT1', 'MAP2', 'GFAP', 'SLC17A7', 'SLC32A1', 'PAX6', 'SOX2', 'OLIG2', 'STX1A', 'KCNMA1', 'KCNN2',
        'HCN1', 'PVALB', 'SST', 'ACTB', 'GAPDH'].map((name, i) => ({ name, role: i === 0 || i > 13 ? 'reference' : 'target' })),
    });
    const st = await state(page);
    assert.deepEqual([st.samples, st.genes, st.plates], [13, 16, 8]);
    for (const width of [390, 700, 1280]) {
      await page.setViewport({ width, height: 900 });
      const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      assert.ok(w[0] <= w[1], `${width}px: scrollWidth ${w[0]} > ${w[1]}`);
    }
    // Phone dock summarises the plan and jumps to it.
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitFor(page, () => getComputedStyle(document.getElementById('qpp-dock')).visibility === 'visible');
    assert.equal(await page.$eval('#qpp-dock-value', (e) => e.textContent), '8 plates · 644 wells');
    await page.$eval('#qpp-dock', (b) => b.click());
    await waitFor(page, () => document.activeElement.id === 'qpp-result-title');
    assert.deepEqual(errors, []);
  });
});
