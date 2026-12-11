/**
 * e2e tests for Microplate Layout Planner (tools/microplate-layout-planner).
 * Covers the v2 UI, keyboard selection, undo/redo, live rename without focus
 * loss, replicate & series fills, copy/paste, multi-plate tabs, CSV import,
 * autosave/restore, Workbench drawer resize fit, and print bench sheet.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixtureJson, normalize,
} from './harness.mjs';

const TOOL = 'microplate-layout-planner';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const STORAGE_KEY = 'labtools:microplate-layout-planner:session:v1';

before(boot);
after(teardown);

async function resetPlanner(page) {
  await page.evaluate((k) => { localStorage.removeItem(k); }, STORAGE_KEY);
  await page.reload({ waitUntil: 'load' });
  await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
}

test('planner: apply syncs plate-type dropdown, corner chips, tabs, and grid', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    const payload = {
      plates: [
        {
          name: 'Screen 384',
          plateType: '384',
          cutCorners: ['bottom-right'],
          assignments: { A1: { group: 'c1', sample: 'Ctrl_1' }, P24: { group: 'c2', sample: 'Hit_1' } },
        },
        {
          name: 'Follow-up 24',
          plateType: '24',
          cutCorners: ['top-left', 'top-right'],
          assignments: { D6: { group: 'c2' } },
        },
      ],
      fields: [
        { id: 'group', key: 'group', name: 'Group', kind: 'category' },
        { id: 'sample', key: 'sample', name: 'Sample ID', kind: 'text' },
        { id: 'gene', key: 'gene', name: 'Gene', kind: 'text' },
      ],
      categoriesByField: {
        group: [
          { id: 'c1', name: 'Control', color: '#0072B2' },
          { id: 'c2', name: 'Hit', color: '#D55E00' },
        ],
      },
    };
    await callHook(page, TOOL, 'apply', payload, 'plate-layout');

    const ui = await page.evaluate(() => ({
      plateType: document.getElementById('plate-type').value,
      plateName: document.getElementById('plate-name').value,
      wellCount: document.querySelectorAll('#plate-grid [data-well]').length,
      tabs: [...document.querySelectorAll('#plate-tabs [role="tab"] .mp-tab-name')].map((el) => el.textContent),
      corners: [...document.querySelectorAll('#corner-toggles label')].map((l) => ({
        id: l.querySelector('input').dataset.corner,
        checked: l.querySelector('input').checked,
        text: l.querySelector('span').textContent,
      })),
    }));

    assert.equal(ui.plateType, '384');
    assert.equal(ui.plateName, 'Screen 384');
    assert.equal(ui.wellCount, 384);
    assert.deepEqual(ui.tabs, ['Screen 384', 'Follow-up 24']);
    assert.deepEqual(
      ui.corners.filter((c) => c.checked).map((c) => c.id),
      ['bottom-right']
    );
    assert.deepEqual(
      ui.corners.map((c) => c.text),
      ['A1 corner', 'A24 corner', 'P1 corner', 'P24 corner']
    );

    const out = await callHook(page, TOOL, 'serialize');
    assert.equal(normalize(out), normalize(payload));
    assert.deepEqual(errors, []);
  });
});

test('planner: single-tab-stop keyboard selection, Enter assigns, Ctrl+Z / Shift+Z undo & redo', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    const tabStops = await page.evaluate(() => ({
      gridTabIndex: document.getElementById('plate-grid').getAttribute('tabindex'),
      wellTabStops: [...document.querySelectorAll('#plate-grid [data-well]')].filter((w) => w.tabIndex >= 0).length,
    }));
    assert.equal(tabStops.gridTabIndex, '0');
    assert.equal(tabStops.wellTabStops, 0, 'individual wells must not be tab stops');

    await page.focus('#plate-grid');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.down('Shift');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.up('Shift');

    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().selected.length === 4);
    await page.keyboard.press('Enter');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 4);

    // Undo
    await page.keyboard.down(MOD);
    await page.keyboard.press('z');
    await page.keyboard.up(MOD);
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 0);
    assert.equal((await callHook(page, TOOL, 'state')).canRedo, true);

    // Redo
    await page.keyboard.down(MOD);
    await page.keyboard.down('Shift');
    await page.keyboard.press('z');
    await page.keyboard.up('Shift');
    await page.keyboard.up(MOD);
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 4);
    assert.deepEqual(errors, []);
  });
});

test('planner: live inline rename of field and category preserves focus and caret', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);

    // Rename Group field in place (open Fields tab first)
    await page.click('#tab-fields');
    await page.evaluate(() => {
      const input = document.querySelector('#field-list .mp-field-name');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    await page.keyboard.type(' Name');

    const fieldCheck = await page.evaluate(() => {
      const input = document.querySelector('#field-list .mp-field-name');
      const activeOpt = document.querySelector('#active-field option[value="group"]');
      return {
        stillFocused: document.activeElement === input,
        value: input.value,
        optionLabel: activeOpt ? activeOpt.textContent : '',
      };
    });
    assert.equal(fieldCheck.stillFocused, true, 'field rename must not lose focus');
    assert.equal(fieldCheck.value, 'Group Name');
    assert.equal(fieldCheck.optionLabel, 'Group Name');

    // Rename Control category in place (switch back to Paint tab)
    await page.click('#tab-paint');
    await page.evaluate(() => {
      const input = document.querySelector('#value-list .mp-value-name');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    await page.keyboard.type(' 1');

    const catCheck = await page.evaluate(() => {
      const input = document.querySelector('#value-list .mp-value-name');
      const legendName = document.querySelector('#legend-list .mp-legend-name');
      return {
        stillFocused: document.activeElement === input,
        value: input.value,
        legend: legendName ? legendName.textContent : '',
      };
    });
    assert.equal(catCheck.stillFocused, true, 'category rename must not lose focus');
    assert.equal(catCheck.value, 'Control 1');
    assert.equal(catCheck.legend, 'Control 1');
    assert.deepEqual(errors, []);
  });
});

test('planner: replicate fill (×3 across), dilution series fill, copy/paste, and Delete', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);

    // Assign sample S1 to A1
    await page.click('#plate-grid [data-well="A1"]');
    await page.select('#active-field', 'sample');
    await page.type('#text-value', 'S1');
    await page.evaluate(() => document.getElementById('assign-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 1);

    // Replicate ×3 across (open Fill tab)
    await page.click('#tab-fill');
    await page.evaluate(() => document.getElementById('replicate-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 3);
    let out = await callHook(page, TOOL, 'serialize');
    assert.equal(out.plates[0].assignments.A1.sample, 'S1');
    assert.equal(out.plates[0].assignments.A2.sample, 'S1');
    assert.equal(out.plates[0].assignments.A3.sample, 'S1');

    // Copy A1..A3 (already selected after replicate) and paste at C1
    await page.click('#tab-paint');
    await page.evaluate(() => document.getElementById('copy-btn').click());
    await page.click('#plate-grid [data-well="C1"]');
    await page.evaluate(() => document.getElementById('paste-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 6);

    // Delete clears pasted wells C1..C3
    await page.focus('#plate-grid');
    await page.keyboard.press('Delete');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 3);

    // Dilution series on B1..B4
    await page.click('#plate-grid [data-well="B1"]');
    await page.keyboard.down('Shift');
    await page.click('#plate-grid [data-well="B4"]');
    await page.keyboard.up('Shift');
    await page.click('#tab-fill');
    await page.evaluate(() => {
      document.querySelector('#series-mode [data-value="dilution"]').click();
      const set = (id, v) => {
        const el = document.getElementById(id);
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('series-prefix', '');
      set('series-start', '100');
      set('series-factor', '2');
      set('series-suffix', ' µM');
      document.getElementById('series-btn').click();
    });
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 7);
    out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(
      ['B1', 'B2', 'B3', 'B4'].map((w) => out.plates[0].assignments[w].sample),
      ['100 µM', '50 µM', '25 µM', '12.5 µM']
    );
    assert.deepEqual(errors, []);
  });
});

test('planner: multi-plate tabs (add, duplicate, inline rename, overview, confirm delete)', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await page.evaluate(() => document.getElementById('add-plate-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().plateCount === 2);

    await page.evaluate(() => document.getElementById('duplicate-plate-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().plateCount === 3);

    // Inline rename via double-click on active tab
    await page.evaluate(() => {
      const active = document.querySelector('#plate-tabs [role="tab"][aria-selected="true"]');
      active.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    await waitFor(page, () => !!document.querySelector('#plate-tabs .mp-tab-input'));
    await page.keyboard.type('Assay B');
    await page.keyboard.press('Enter');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().activePlate === 'Assay B');

    // Overview toggle also disables well-mutation buttons
    await page.click('#plate-grid [data-well="A1"]');
    await page.evaluate(() => document.getElementById('view-all-btn').click());
    const cards = await page.evaluate(() => ({
      hiddenStage: document.getElementById('plate-stage').hidden,
      count: document.querySelectorAll('#overview-stage .mp-overview-plate').length,
      clearDisabled: document.getElementById('clear-btn').disabled,
      copyDisabled: document.getElementById('copy-btn').disabled,
      pasteDisabled: document.getElementById('paste-btn').disabled,
    }));
    assert.equal(cards.hiddenStage, true);
    assert.equal(cards.count, 3);
    assert.equal(cards.clearDisabled, true);
    assert.equal(cards.copyDisabled, true);
    assert.equal(cards.pasteDisabled, true);
    await page.evaluate(() => document.getElementById('view-all-btn').click());

    // Delete plate with modal confirm dialog
    await page.evaluate(() => document.getElementById('delete-plate-btn').click());
    await waitFor(page, () => !!document.querySelector('dialog[open]'));
    await page.evaluate(() => {
      const dlg = document.querySelector('dialog[open]');
      dlg.querySelector('button[type="submit"]').click();
    });
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().plateCount === 2);
    assert.deepEqual(errors, []);
  });
});

test('planner: CSV import preserves cut corners and parses multi-line quoted fields', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await page.evaluate(() => {
      const cb = document.querySelector('#corner-toggles input[data-corner="bottom-right"]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const csv = [
      'plate_type,row,column,well,group,sample,gene,group_color',
      '96,A,1,A1,Control,"Line 1\nLine 2",HPRT1,#0072B2',
      '96,A,2,A2,Treatment,\'-ctrl,MAP2,#E69F00',
    ].join('\n');
    await feedFile(page, '#import-csv-input', 'layout.csv', csv, 'text/csv');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 2);

    const out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(out.plates[0].cutCorners, ['top-left', 'bottom-right']);
    assert.equal(out.plates[0].assignments.A1.sample, 'Line 1\nLine 2');
    assert.equal(out.plates[0].assignments.A2.sample, '-ctrl');
    assert.equal(await page.evaluate(() => document.getElementById('import-error').hidden), true);
    assert.deepEqual(errors, []);
  });
});

test('planner: autosave restores layout on reload with Start fresh notice', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');
    // Flush debounced autosave via pagehide
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), STORAGE_KEY);

    await page.reload({ waitUntil: 'load' });
    await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);

    const restored = await page.evaluate(() => ({
      hasNotice: !!document.querySelector('#mp-app > .lt-restore'),
      assigned: window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount,
    }));
    assert.equal(restored.hasNotice, true);
    assert.ok(restored.assigned > 0);

    // Click Start fresh
    await page.evaluate(() => document.querySelector('#mp-app > .lt-restore button').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 0);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY), null);
    assert.deepEqual(errors, []);
  });
});

test('planner: docked Workbench drawer at 1280px fits without horizontal overflow + zoom works', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await page.setViewport({ width: 1280, height: 900 });
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');

    // Open the right Workbench drawer
    await page.evaluate(() => {
      const btn = document.querySelector('[data-lt-appbar-actions] button[aria-controls="wb-drawer"]');
      if (btn) btn.click();
    });
    await waitFor(page, () => document.body.classList.contains('wb-drawer-open'));
    await waitFor(page, () => document.documentElement.scrollWidth <= window.innerWidth + 1);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `expected no horizontal overflow with drawer open, got ${overflow}px`);

    // Zoom in and reset to Fit
    await page.evaluate(() => document.getElementById('zoom-in-btn').click());
    assert.ok((await callHook(page, TOOL, 'state')).zoom > 1);
    await page.evaluate(() => document.getElementById('zoom-fit-btn').click());
    assert.equal((await callHook(page, TOOL, 'state')).zoom, 1);
    assert.deepEqual(errors, []);
  });
});

test('planner: print bench sheet renders one plate per page with full names and well table', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-8plate.json'), 'plate-layout');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));

    const sheet = await page.evaluate(() => {
      const articles = [...document.querySelectorAll('#print-sheet .mp-print-plate')];
      const first = articles[0];
      return {
        plateCount: articles.length,
        legendText: first ? [...first.querySelectorAll('.mp-print-legend li')].map((li) => li.textContent) : [],
        rowCount: first ? first.querySelectorAll('.mp-print-table tbody tr').length : 0,
        hasSvg: !!(first && first.querySelector('svg.mp-print-map')),
      };
    });

    assert.equal(sheet.plateCount, 8);
    assert.equal(sheet.hasSvg, true);
    assert.ok(sheet.rowCount > 0, 'well table must contain assigned rows');
    assert.ok(sheet.legendText.some((t) => /Ctrl/i.test(t)), '8-plate legend must include Ctrl');
    assert.ok(sheet.legendText.some((t) => /T1_TP1/.test(t)), '8-plate legend must show full category name');

    // Also verify multi-word full category names and initials prefix on 96-well fixture
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-96.json'), 'plate-layout');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    const legend96 = await page.evaluate(() =>
      [...document.querySelectorAll('#print-sheet .mp-print-legend li')].map((li) => li.textContent)
    );
    assert.ok(legend96.some((t) => /TA · Treatment A/.test(t)), '96-well legend must show initials and full multi-word category names');
    assert.deepEqual(errors, []);
  });
});

test('planner: legacy 8-plate fixture shows well colors and non-zero legend counts; Start over dismisses restore notice', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await callHook(page, TOOL, 'apply', fixtureJson('plate-layout-8plate.json'), 'plate-layout');

    const check8 = await page.evaluate(() => {
      const a1 = document.querySelector('#plate-grid [data-well="A1"]');
      const counts = [...document.querySelectorAll('#legend-list .mp-legend-count')].map((el) => el.textContent);
      return {
        a1Colored: !!(a1 && a1.classList.contains('is-colored')),
        a1Fill: a1 ? a1.style.getPropertyValue('--mp-fill').trim() : '',
        counts,
        hintHidden: document.getElementById('legend-hint').hidden,
      };
    });
    assert.equal(check8.a1Colored, true, '8-plate A1 should be colored');
    assert.equal(check8.a1Fill, '#5c8dff');
    assert.equal(check8.hintHidden, false, 'multi-plate legend hint should be visible');
    assert.ok(check8.counts.some((c) => /^([1-9]\d*)\s*\/\s*([1-9]\d*)$/.test(c)), `expected non-zero legend counts, got ${check8.counts}`);

    // Flush autosave and reload to verify restore notice dismissal on Start over
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), STORAGE_KEY);
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!document.querySelector('#mp-app > .lt-restore'));

    await page.evaluate(() => document.getElementById('reset-btn').click());
    await waitFor(page, () => !!document.querySelector('dialog[open]'));
    await page.evaluate(() => document.querySelector('dialog[open] button[type="submit"]').click());
    await waitFor(page, () => !document.querySelector('#mp-app > .lt-restore'));
    assert.deepEqual(errors, []);
  });
});
