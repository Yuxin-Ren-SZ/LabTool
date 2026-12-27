/**
 * e2e tests for Microplate Layout Planner (tools/microplate-layout-planner).
 * Covers the v2 UI (Paint only, D-31), keyboard selection, undo/redo, live
 * rename without focus loss, paint mode, copy/paste, multi-plate tabs, CSV
 * import, autosave/restore with extra fields, Workbench drawer resize fit,
 * print bench sheet, and the "?" help dialog (D-29).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixtureJson, normalize,
} from './harness.mjs';

const TOOL = 'microplate-layout-planner';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const STORAGE_KEY = 'labtools:microplate-layout-planner:session:v1';
const HELP_KEY = 'labtools:microplate-layout-planner:help-seen:v1';

/** Resolve after `n` animation frames in the page (frame-based polling, not a timed sleep). */
const FRAMES = (n) => new Promise((resolve) => {
  let left = n;
  (function tick() { if (--left <= 0) resolve(); else requestAnimationFrame(tick); })();
});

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

test('planner: live inline rename of a category value preserves focus and caret', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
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

test('planner: assign a text value, copy/paste a block, and Delete', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);

    // Assign sample S1 to A1..A3
    await page.click('#plate-grid [data-well="A1"]');
    await page.keyboard.down('Shift');
    await page.click('#plate-grid [data-well="A3"]');
    await page.keyboard.up('Shift');
    await page.select('#active-field', 'sample');
    await page.type('#text-value', 'S1');
    await page.evaluate(() => document.getElementById('assign-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 3);
    const out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(['A1', 'A2', 'A3'].map((w) => out.plates[0].assignments[w].sample), ['S1', 'S1', 'S1']);

    // Copy A1..A3 and paste at C1
    await page.evaluate(() => document.getElementById('copy-btn').click());
    await page.click('#plate-grid [data-well="C1"]');
    await page.evaluate(() => document.getElementById('paste-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 6);

    // Delete clears pasted wells C1..C3
    await page.focus('#plate-grid');
    await page.keyboard.press('Delete');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 3);
    assert.deepEqual(errors, []);
  });
});

test('planner: Paint only — no Fill or Fields UI; paint mode, new values and imported fields still work', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    const ui = await page.evaluate(() => {
      const ids = ['inspector-tabs', 'tab-paint', 'tab-fill', 'tab-fields', 'panel-fill', 'panel-fields',
        'replicate-btn', 'series-btn', 'field-list', 'add-field-btn', 'new-field-name'];
      const rail = document.querySelector('.mp-rail');
      return {
        present: ids.filter((id) => document.getElementById(id)),
        tablists: rail.querySelectorAll('[role="tablist"]').length,
        heading: document.getElementById('paint-title').textContent,
        railText: rail.textContent,
      };
    });
    assert.deepEqual(ui.present, [], 'Fill / Fields controls must be gone');
    assert.equal(ui.tablists, 0, 'the inspector has no tabs');
    assert.equal(ui.heading, 'Paint wells');
    assert.doesNotMatch(ui.railText, /\bFill\b|\bFields\b|Replicat|Series/);

    // The heading keeps the selected-wells count.
    await page.click('#plate-grid [data-well="B2"]');
    await page.keyboard.down('Shift');
    await page.click('#plate-grid [data-well="B4"]');
    await page.keyboard.up('Shift');
    await waitFor(page, () => document.getElementById('selected-count').textContent === '3');

    // Paint mode: add a new category value from the Paint panel and brush wells with it.
    await page.type('#new-cat-name', 'Vehicle');
    await page.evaluate(() => document.getElementById('add-cat-btn').click());
    await waitFor(page, () => [...document.querySelectorAll('#value-list .mp-value-name')].some((i) => i.value === 'Vehicle'));
    await page.evaluate(() => document.querySelector('#mode-seg [data-value="paint"]').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().mode === 'paint');
    await page.click('#plate-grid [data-well="D1"]');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 1);
    let out = await callHook(page, TOOL, 'serialize');
    const vehicle = out.categoriesByField.group.find((c) => c.name === 'Vehicle');
    assert.ok(vehicle, 'new value saved');
    assert.equal(out.plates[0].assignments.D1.group, vehicle.id);

    // Erase mode clears it again.
    await page.evaluate(() => document.querySelector('#mode-seg [data-value="erase"]').click());
    await page.click('#plate-grid [data-well="D1"]');
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 0);

    // A field that arrives by import can be painted, and survives an autosave round-trip.
    await page.evaluate(() => document.querySelector('#mode-seg [data-value="select"]').click());
    const payload = {
      plates: [{ name: 'Dose plate', plateType: '96', cutCorners: ['top-left'], assignments: { A1: { group: 'c1', dose: 'd1' } } }],
      fields: [
        { id: 'group', key: 'group', name: 'Group', kind: 'category' },
        { id: 'sample', key: 'sample', name: 'Sample ID', kind: 'text' },
        { id: 'gene', key: 'gene', name: 'Gene', kind: 'text' },
        { id: 'dose', key: 'dose', name: 'Dose', kind: 'category' },
        { id: 'note', key: 'note', name: 'Note', kind: 'text' },
      ],
      categoriesByField: {
        group: [{ id: 'c1', name: 'Control', color: '#0072B2' }],
        dose: [{ id: 'd1', name: '1 µM', color: '#009E73' }, { id: 'd2', name: '10 µM', color: '#CC79A7' }],
      },
    };
    await callHook(page, TOOL, 'apply', payload, 'plate-layout');
    const opts = await page.evaluate(() => [...document.querySelectorAll('#active-field option')].map((o) => o.textContent));
    assert.deepEqual(opts, ['Group', 'Sample ID', 'Gene', 'Dose', 'Note']);
    await page.select('#active-field', 'dose');
    await page.evaluate(() => document.querySelector('#value-list .mp-value[data-cat="d2"]').click());
    await page.click('#plate-grid [data-well="A2"]');
    await page.evaluate(() => document.getElementById('assign-btn').click());
    await waitFor(page, () => window.__labtoolsTestHooks['microplate-layout-planner'].state().assignedCount === 2);
    await page.select('#active-field', 'note');
    await page.type('#text-value', 'edge');
    await page.evaluate(() => document.getElementById('assign-btn').click());
    await waitFor(page, () => {
      const a = window.__labtoolsTestHooks['microplate-layout-planner'].serialize().plates[0].assignments.A2;
      return a && a.note === 'edge';
    });
    out = await callHook(page, TOOL, 'serialize');
    assert.deepEqual(out.plates[0].assignments.A2, { dose: 'd2', note: 'edge' });

    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await waitFor(page, (k) => !!localStorage.getItem(k), STORAGE_KEY);
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, (t) => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks[t]), TOOL);
    const restored = await callHook(page, TOOL, 'serialize');
    assert.equal(normalize(restored), normalize(out), 'autosaved session with extra fields restores unchanged');
    const notice = await page.evaluate(() => document.querySelector('#mp-app > .lt-restore').textContent);
    assert.doesNotMatch(notice, /\bFill\b|\bFields?\b/);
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

test('planner: help "?" sits after Workbench, shows a dot until opened, plays each Paint step once and holds it', async () => {
  await withTool(TOOL, async (page, errors) => {
    await page.evaluate((k) => localStorage.removeItem(k), HELP_KEY);
    await resetPlanner(page);
    const bar = await page.evaluate(() => {
      const x = (sel) => { const el = document.querySelector('.lt-appbar-actions ' + sel); return el ? el.getBoundingClientRect().left : null; };
      return { tools: x('.lt-appbar-menu'), wb: x('.wb-toggle--appbar'), help: x('[data-lt-help]'), dot: !document.querySelector('[data-lt-help] .lt-help-dot').hidden };
    });
    assert.ok(bar.tools < bar.wb && bar.wb < bar.help, 'order is Tools · Workbench · ? (' + JSON.stringify(bar) + ')');
    assert.equal(bar.dot, true, 'first-time dot');
    assert.equal(await page.evaluate(() => !!document.querySelector('dialog.lt-help-dialog')), false, 'never opens by itself');

    // A double-click on "?" opens help and keeps it open: the second click
    // lands on the new dialog's backdrop and must not close it.
    await page.click('[data-lt-help]', { count: 2 });
    await waitFor(page, () => !!document.querySelector('dialog.lt-help-dialog[open]'));
    await page.evaluate(`(${FRAMES})(3)`);
    assert.equal(await page.evaluate(() => !!document.querySelector('dialog.lt-help-dialog[open]')), true, 'double-click keeps help open');
    // A single click on the backdrop closes it; then open it again.
    await page.mouse.click(4, 300);
    await waitFor(page, () => !document.querySelector('dialog.lt-help-dialog'));
    await page.evaluate(() => document.querySelector('[data-lt-help]').click());
    await waitFor(page, () => !!document.querySelector('dialog.lt-help-dialog[open]'));
    const first = await page.evaluate(() => ({
      title: document.querySelector('.lt-help-dialog .lt-dialog-title').textContent,
      chipsHidden: document.querySelector('.lt-help-topics').hidden,
      chipsShown: getComputedStyle(document.querySelector('.lt-help-topics')).display !== 'none',
      chips: [...document.querySelectorAll('.lt-help-chip')].map((c) => c.textContent),
      count: document.querySelector('.lt-help-count').textContent,
      text: document.querySelector('.lt-help-text').textContent,
      src: document.querySelector('.lt-help-video').getAttribute('data-clip'),
      loop: document.querySelector('.lt-help-video').loop,
    }));
    assert.equal(first.title, 'How to use the Layout Planner');
    assert.equal(first.chipsHidden, true, 'one topic: no topic chips');
    assert.equal(first.chipsShown, false);
    assert.deepEqual(first.chips, ['Paint']);
    assert.equal(first.count, 'Step 1 of 4', 'one topic: no topic name in the counter');
    assert.doesNotMatch(first.text, /\bFill\b|\bFields\b/);
    assert.equal(first.src, 'help/paint.mp4');
    assert.equal(first.loop, false);

    // The clip and poster the help points to exist.
    const missing = await page.evaluate(async () => {
      const bad = [];
      for (const u of ['help/paint.mp4', 'help/paint.jpg']) { const r = await fetch(u); if (!r.ok) bad.push(u); }
      return bad;
    });
    assert.deepEqual(missing, []);

    // Step 1 (0–3 s) plays once and holds its last frame: it never jumps back to 0.
    await waitFor(page, () => {
      const v = document.querySelector('.lt-help-video');
      return v.paused && v.currentTime > 2 && !document.querySelector('.lt-help-play').hidden;
    }, undefined, 8000);
    const held1 = await page.$eval('.lt-help-video', (v) => v.currentTime);
    assert.ok(held1 >= 2.6 && held1 < 3.05, 'step 1 stops at its end, got ' + held1);

    // Next carries on from there into step 2 (3–6 s).
    await page.evaluate(() => document.querySelector('.lt-help-nav .lt-btn-primary').click());
    await waitFor(page, () => /Step 2 of 4/.test(document.querySelector('.lt-help-count').textContent));
    await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return !v.paused && v.currentTime >= 2.9 && v.currentTime < 6.05; }, undefined, 2500);
    // Next again: step 3 (6–10 s) plays its own segment from this test server, which
    // (like python -m http.server) has no range requests, so the dialog plays a blob.
    await page.evaluate(() => document.querySelector('.lt-help-nav .lt-btn-primary').click());
    await waitFor(page, () => /Step 3 of 4/.test(document.querySelector('.lt-help-count').textContent));
    await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return v.readyState >= 2 && v.currentTime >= 5.9 && v.currentTime < 10.1; }, undefined, 2500);
    await waitFor(page, () => {
      const v = document.querySelector('.lt-help-video');
      return v.paused && !document.querySelector('.lt-help-play').hidden;
    }, undefined, 8000);
    const held = await page.evaluate(() => ({
      t: document.querySelector('.lt-help-video').currentTime,
      label: document.querySelector('.lt-help-play').textContent,
    }));
    assert.ok(held.t >= 9.6 && held.t < 10.05, 'step 3 stops at its end, got ' + held.t);
    assert.equal(held.label, '↻ Replay this step');
    // Held: over 30 animation frames (~0.5 s) the video stays paused on the same frame.
    const still = await page.evaluate(`(async () => {
      await (${FRAMES})(30);
      const v = document.querySelector('.lt-help-video');
      return { paused: v.paused, t: v.currentTime };
    })()`);
    assert.ok(still.paused && Math.abs(still.t - held.t) < 0.01, 'stays on the last frame, got ' + JSON.stringify(still));

    // Replay plays the step again from its start.
    await page.evaluate(() => document.querySelector('.lt-help-play').click());
    await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return !v.paused && v.currentTime < 9; }, undefined, 2500);
    assert.equal(await page.$eval('.lt-help-play', (b) => b.hidden), true);
    // Play / Replay sits in the caption row, outside the clip.
    assert.equal(await page.$eval('.lt-help-play', (b) => !!b.closest('.lt-help-caption') && !b.closest('.lt-help-stage')), true);

    // Last step: the primary button is Done.
    await page.evaluate(() => document.querySelector('.lt-help-nav .lt-btn-primary').click());
    await waitFor(page, () => /Step 4 of 4/.test(document.querySelector('.lt-help-count').textContent));
    assert.equal(await page.$eval('.lt-help-nav .lt-btn-primary', (b) => b.textContent), 'Done');

    await page.keyboard.press('Escape');
    await waitFor(page, () => !document.querySelector('dialog.lt-help-dialog'));
    assert.equal(await page.evaluate(() => document.querySelector('[data-lt-help] .lt-help-dot').hidden), true);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), HELP_KEY), 'true');
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!document.querySelector('[data-lt-help]'));
    assert.equal(await page.evaluate(() => document.querySelector('[data-lt-help] .lt-help-dot').hidden), true, 'seen is remembered');
    assert.deepEqual(errors, []);
  });
});

test('planner: help with reduced motion shows each step\'s end frame; closing mid-load leaves no blob', async () => {
  await withTool(TOOL, async (page, errors) => {
    await resetPlanner(page);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    try {
      await page.evaluate(() => document.querySelector('[data-lt-help]').click());
      await waitFor(page, () => !!document.querySelector('dialog.lt-help-dialog[open]'));
      // Step 1 (0–3 s) shows its result, not the first frame.
      await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return v.readyState >= 2 && v.currentTime > 2.5 && !v.seeking; }, undefined, 4000);
      const s1 = await page.evaluate(() => {
        const v = document.querySelector('.lt-help-video');
        const b = document.querySelector('.lt-help-play');
        return { t: v.currentTime, paused: v.paused, label: b.textContent, hidden: b.hidden };
      });
      assert.ok(s1.paused && s1.t >= 2.9 && s1.t < 3.01, 'step 1 end frame, got ' + JSON.stringify(s1));
      assert.equal(s1.hidden, false);
      assert.equal(s1.label, '▶ Play this step');
      // Next: step 2 (3–6 s) shows its end too.
      await page.evaluate(() => document.querySelector('.lt-help-nav .lt-btn-primary').click());
      await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return v.currentTime >= 5.9 && v.currentTime < 6.01 && !v.seeking; }, undefined, 4000);
      assert.equal(await page.$eval('.lt-help-video', (v) => v.paused), true);
      // Last step (10 s → end) shows the clip's last frame.
      await page.evaluate(() => { const n = document.querySelector('.lt-help-nav .lt-btn-primary'); n.click(); n.click(); });
      await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return v.currentTime > v.duration - 0.2 && !v.seeking; }, undefined, 4000);
      // Play plays the step from its start.
      await page.evaluate(() => document.querySelector('.lt-help-play').click());
      await waitFor(page, () => { const v = document.querySelector('.lt-help-video'); return !v.paused && v.currentTime >= 10 && v.currentTime < 12; }, undefined, 4000);
      await page.keyboard.press('Escape');
      await waitFor(page, () => !document.querySelector('dialog.lt-help-dialog'));
    } finally {
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    }

    // Close while the blob fallback fetch is in flight: no blob URL is made,
    // and the detached video has no source and is paused.
    const leak = await page.evaluate(async () => {
      let created = 0;
      const realCreate = URL.createObjectURL;
      const realFetch = window.fetch;
      const realBlob = Response.prototype.blob;
      const fetches = [];
      const blobs = [];
      URL.createObjectURL = function (b) { created += 1; return realCreate.call(URL, b); };
      // Close the dialog the moment the fallback fetch starts, so it is in flight.
      window.fetch = function (...args) {
        const p = realFetch.apply(this, args);
        fetches.push(p);
        const open = document.querySelector('dialog.lt-help-dialog[open]');
        if (open) open.close();
        return p;
      };
      Response.prototype.blob = function () { const p = realBlob.call(this); blobs.push(p); return p; };
      try {
        document.querySelector('[data-lt-help]').click();
        const dlg = document.querySelector('dialog.lt-help-dialog');
        const video = dlg.querySelector('.lt-help-video');
        await new Promise((resolve) => {
          (function poll() { if (fetches.length) resolve(); else requestAnimationFrame(poll); })();
        });
        // Let the dialog's own fetch → blob → then chain finish.
        await Promise.allSettled(fetches);
        await new Promise((resolve) => {
          (function poll() { if (blobs.length) resolve(); else setTimeout(poll, 10); })();
        });
        await Promise.allSettled(blobs);
        // The 'close' event (which removes the dialog) fires a task later.
        await new Promise((resolve) => {
          (function poll() { if (!dlg.parentNode) resolve(); else setTimeout(poll, 10); })();
        });
        return { created, src: video.getAttribute('src'), paused: video.paused, open: !!document.querySelector('dialog.lt-help-dialog') };
      } finally {
        URL.createObjectURL = realCreate;
        window.fetch = realFetch;
        Response.prototype.blob = realBlob;
      }
    });
    assert.deepEqual(leak, { created: 0, src: null, paused: true, open: false });
    assert.deepEqual(errors, []);
  });
});
