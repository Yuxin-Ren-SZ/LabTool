/**
 * e2e for the shared shell: labtoolsWireWorkbench save/load flows, the
 * Workbench drawer and picker, prompt/confirm dialogs, and the labtools-ui.js
 * components — driven through tests/e2e/pages/kitchen-sink.html (window.KS).
 *
 * The fixture is not a tool page, so this spec boots its own server + browser
 * (same pattern as harness.mjs) and fails any test that logs a page error.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';
import { startServer } from './server.mjs';

const KITCHEN = '/tests/e2e/pages/kitchen-sink.html';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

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

/** Open `path` with an empty Workbench + localStorage, run fn, fail on page errors. */
async function withPage(path, fn, { width = 1100, height = 900 } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push('console.error: ' + m.text());
  });
  try {
    await page.goto(server.baseURL + '/index.html', { waitUntil: 'load' });
    await page.evaluate(async () => { localStorage.clear(); await window.workbench.clear(); });
    if (path) await page.goto(server.baseURL + path, { waitUntil: 'load' });
    await fn(page);
    assert.deepEqual(errors, [], 'no page errors');
  } finally {
    await page.close();
  }
}

const until = (page, fn, arg, timeout = 5000) => page.waitForFunction(fn, { timeout, polling: 25 }, arg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const openDialogTitle = (page) => page.evaluate(() => {
  const d = [...document.querySelectorAll('dialog[open]')].pop();
  const h = d && d.querySelector('h2');
  return h ? h.textContent : null;
});
const lastToast = (page) => page.evaluate(() => {
  const t = [...document.querySelectorAll('.lt-toast:not(.is-leaving)')].pop();
  return t ? { text: t.querySelector('.lt-toast-msg').textContent, tone: t.dataset.tone } : null;
});
const items = (page) => page.evaluate(async () => (await window.workbench.getAll())
  .map((i) => ({ id: i.id, ts: i.timestamp, type: i.type, label: i.label, data: i.data })));

// ── labtoolsWireWorkbench ────────────────────────────────────────────────────

test('wire: save → prefilled prompt → Enter saves, success toast, focus returns', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.focus('#wb-save-btn');
    await page.keyboard.press('Enter');
    await until(page, () => document.querySelector('dialog[open] input'));
    assert.equal(await openDialogTitle(page), 'Save to Workbench');
    assert.equal(await page.evaluate(() => document.activeElement.value), 'Count 2026-12-07');
    await page.keyboard.press('Enter');
    await until(page, () => !document.querySelector('dialog[open]') && document.querySelector('.lt-toast'));
    await until(page, async () => !!(await window.workbench.findByName('Count 2026-12-07')));
    assert.deepEqual(await lastToast(page), { text: 'Saved “Count 2026-12-07” to Workbench', tone: 'success' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'wb-save-btn');
  });
});

test('wire: same name + same type asks to replace; Replace keeps one item with new data', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => window.workbench.put('sample-list', 'Count 2026-12-07',
      { samples: [{ name: 'Old', conc: 1 }] }, null, 'kitchen-sink'));
    await page.evaluate(() => { window.KS.wired.save(); });
    await until(page, () => document.querySelector('dialog[open] input'));
    await page.keyboard.press('Enter');
    await until(page, () => document.querySelector('dialog[open] .lt-btn-danger'));
    assert.equal(await openDialogTitle(page), 'Replace existing item?');
    await page.evaluate(() => document.querySelector('dialog[open] .lt-btn-danger').click());
    await until(page, async () => (await window.workbench.getAll()).some((i) => i.data.samples[0].name === 'Count A'));
    const all = await items(page);
    assert.equal(all.length, 1);
    assert.equal(all[0].data.samples[0].name, 'Count A');
  });
});

test('wire: cancelling the replace returns to the prefilled name dialog', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => window.workbench.put('sample-list', 'Count 2026-12-07',
      { samples: [{ name: 'Old', conc: 1 }] }, null, 'kitchen-sink'));
    const result = page.evaluate(() => window.KS.wired.save());
    await until(page, () => document.querySelector('dialog[open] input'));
    await page.keyboard.press('Enter');
    await until(page, () => document.querySelector('dialog[open] .lt-btn-danger'));
    const cancelLabel = await page.evaluate(() => document.querySelector('dialog[open] .lt-btn-secondary').textContent);
    await page.evaluate(() => document.querySelector('dialog[open] .lt-btn-secondary').click());
    await until(page, () => { const i = document.querySelector('dialog[open] input'); return i && document.activeElement === i; });
    assert.equal(await page.evaluate(() => document.querySelector('dialog[open] input').value), 'Count 2026-12-07');
    assert.equal(cancelLabel, 'Change name');
    await page.keyboard.down(MOD); await page.keyboard.press('a'); await page.keyboard.up(MOD);
    await page.keyboard.type('Count B');
    await page.keyboard.press('Enter');
    assert.equal(await result, true);
    assert.deepEqual((await items(page)).map((i) => i.label).sort(), ['Count 2026-12-07', 'Count B']);
  });
});

test('wire: same name with a different type is not a duplicate', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => window.workbench.put('plate-layout', 'Count 2026-12-07',
      { plates: [{ name: 'P1', plateType: '96', assignments: {} }] }, null, 'microplate-layout-planner'));
    const result = page.evaluate(() => window.KS.wired.save());
    await until(page, () => document.querySelector('dialog[open] input'));
    await page.keyboard.press('Enter');
    assert.equal(await result, true, 'saved without a replace prompt');
    assert.deepEqual((await items(page)).map((i) => i.type).sort(), ['plate-layout', 'sample-list']);
  });
});

test('wire: double-click on Save/Load does not dismiss the dialog it opens (C1)', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.click('#wb-save-btn', { count: 2 });
    await sleep(350);
    assert.equal(await openDialogTitle(page), 'Save to Workbench', 'prompt still open');
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('dialog[open]'));

    await page.evaluate(() => window.workbench.put('sample-list', 'X', { samples: [{ name: 'A', conc: 1 }] }, null, 'kitchen-sink'));
    await page.click('#wb-load-btn', { count: 2 });
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    await sleep(350);
    assert.ok(await page.evaluate(() => !!document.querySelector('dialog.wb-picker[open]')), 'picker still open');
    // a deliberate backdrop click later (past the 400 ms guard) does close the picker
    await sleep(200);
    await page.mouse.click(5, 5);
    await until(page, () => !document.querySelector('dialog.wb-picker'));
  });
});

test('wire: Enter submits the prompt even with a document-wide labtoolsEnterAdvances (C2)', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => { window.labtoolsEnterAdvances(); });
    const result = page.evaluate(() => window.KS.wired.save());
    await until(page, () => document.querySelector('dialog[open] input'));
    await page.keyboard.press('Enter');
    assert.equal(await result, true);
    assert.equal((await items(page)).length, 1);
  });
});

test('wire: load → picker → replace confirm (hasData) → apply; apply errors toast', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => window.workbench.put('sample-list', 'Batch 7',
      { samples: [{ name: 'S1', conc: 5 }] }, null, 'rt-calc'));
    let result = page.evaluate(() => window.KS.wired.load());
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    assert.equal(await openDialogTitle(page), 'Load Sample List');
    await page.keyboard.press('Enter'); // first item has focus
    await until(page, () => document.querySelector('dialog[open]:not(.wb-picker) .lt-btn-primary'));
    assert.equal(await openDialogTitle(page), 'Replace current data?');
    await page.keyboard.press('Enter');
    assert.equal(await result, true);
    const applied = await page.evaluate(() => window.KS.applied);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].type, 'sample-list');
    assert.equal(applied[0].label, 'Batch 7');
    assert.equal(applied[0].data.samples[0].name, 'S1');
    assert.deepEqual(await lastToast(page), { text: 'Loaded “Batch 7”', tone: 'success' });

    await page.evaluate(() => { window.KS.applyThrows = true; window.KS.hasData = false; });
    result = page.evaluate(() => window.KS.wired.load());
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    await page.keyboard.press('Enter');
    assert.equal(await result, false);
    assert.deepEqual(await lastToast(page), { text: 'Couldn’t load “Batch 7”: bad payload', tone: 'danger' });
  });
});

test('wire: nothing to load / nothing to save / schema-invalid payload', async () => {
  await withPage(KITCHEN, async (page) => {
    assert.equal(await page.evaluate(() => window.KS.wired.load()), false);
    assert.deepEqual(await lastToast(page), { text: 'No Sample List items in the Workbench yet', tone: 'info' });
    await page.evaluate(() => { window.KS.payload = null; });
    assert.equal(await page.evaluate(() => window.KS.wired.save()), false);
    assert.equal((await lastToast(page)).text, 'Nothing to save yet');
    await page.evaluate(() => { window.KS.payload = { samples: [{ conc: 1 }] }; });
    assert.equal(await page.evaluate(() => window.KS.wired.save()), false);
    assert.deepEqual(await lastToast(page), { text: 'Can’t save: data.samples[0].name: required', tone: 'danger' });
    assert.equal(await page.evaluate(() => document.querySelectorAll('dialog[open]').length), 0);
  });
});

// ── Drawer ───────────────────────────────────────────────────────────────────

async function seedTwo(page) {
  await page.evaluate(async () => {
    await window.workbench.put('sample-list', 'RNA batch 12', { samples: [{ name: 'A', conc: 1 }] }, null, 'rt-calc');
    await window.workbench.put('conc-data', 'BCA run', { results: [{ sample: 'S1', conc: 1.2 }] }, null, 'bca-assay');
  });
  await until(page, () => document.querySelector('.wb-toggle-count').textContent === '2');
}

test('drawer: app-bar toggle, Escape closes and returns focus, inert when closed', async () => {
  await withPage(KITCHEN, async (page) => {
    await seedTwo(page);
    const st = await page.evaluate(() => {
      const t = document.querySelector('[data-wb-toggle]');
      const d = document.getElementById('wb-drawer');
      return { inAppbar: !!t.closest('[data-lt-appbar-actions]'), controls: t.getAttribute('aria-controls'),
        expanded: t.getAttribute('aria-expanded'), inert: d.hasAttribute('inert'), tag: d.tagName,
        label: t.getAttribute('aria-label'), wrapper: !!document.querySelector('.wb-body-wrapper') };
    });
    assert.deepEqual(st, { inAppbar: true, controls: 'wb-drawer', expanded: 'false', inert: true, tag: 'ASIDE',
      label: 'Workbench, 2 items', wrapper: false });
    await page.focus('[data-wb-toggle]');
    await page.keyboard.press('Enter');
    await until(page, () => document.activeElement.classList.contains('wb-drawer-title'));
    assert.equal(await page.evaluate(() => document.getElementById('wb-drawer').hasAttribute('inert')), false);
    await page.keyboard.press('Escape');
    await until(page, () => document.activeElement.hasAttribute('data-wb-toggle'));
    assert.deepEqual(await page.evaluate(() => [
      document.querySelector('[data-wb-toggle]').getAttribute('aria-expanded'),
      document.getElementById('wb-drawer').hasAttribute('inert')]), ['false', true]);
  });
});

test('drawer: docks at ≥1280px (body padding), overlays below', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.click('[data-wb-toggle]');
    await until(page, () => getComputedStyle(document.body).paddingRight === '340px');
  }, { width: 1400 });
  await withPage(KITCHEN, async (page) => {
    await page.click('[data-wb-toggle]');
    await until(page, () => document.body.classList.contains('wb-drawer-open'));
    await sleep(300);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).paddingRight), '0px');
  }, { width: 1000 });
});

test('drawer: rename via button; Escape inside rename keeps the drawer open', async () => {
  await withPage(KITCHEN, async (page) => {
    await seedTwo(page);
    await page.click('[data-wb-toggle]');
    await until(page, () => document.querySelector('.wb-card [data-act="rename"]'));
    await page.evaluate(() => document.querySelector('.wb-card [data-act="rename"]').click());
    await until(page, () => document.activeElement.classList.contains('wb-rename-input'));
    await page.keyboard.down(MOD); await page.keyboard.press('a'); await page.keyboard.up(MOD);
    await page.keyboard.type('Renamed item');
    await page.keyboard.press('Enter');
    await until(page, async () => !!(await window.workbench.findByName('Renamed item')));
    await page.evaluate(() => document.querySelector('.wb-card [data-act="rename"]').click());
    await until(page, () => document.activeElement.classList.contains('wb-rename-input'));
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('.wb-rename-input'));
    assert.ok(await page.evaluate(() => document.getElementById('wb-drawer').classList.contains('open')));
  });
});

test('drawer: delete → inline Undo row (focused) → Undo restores; Ctrl/Cmd+Z restores; toast offers Undo', async () => {
  await withPage(KITCHEN, async (page) => {
    await seedTwo(page);
    const before = (await items(page)).map((i) => i.id + '|' + i.ts).sort();
    await page.click('[data-wb-toggle]');
    await until(page, () => document.querySelector('.wb-card [data-act="delete"]'));
    const label = await page.evaluate(() => document.querySelector('.wb-card .wb-card-label').textContent);
    await page.evaluate(() => document.querySelector('.wb-card [data-act="delete"]').click());
    await until(page, () => document.activeElement.classList.contains('wb-undo-btn'));
    assert.equal((await items(page)).length, 1, 'removed immediately');
    assert.equal(await page.evaluate(() => document.querySelector('.wb-card--deleted').textContent.trim().startsWith('Deleted')), true);
    const toastNow = await lastToast(page);
    assert.equal(toastNow.text, `Deleted “${label}”`);
    assert.ok(await page.evaluate(() => !!document.querySelector('.lt-toast .lt-toast-action')));
    await page.keyboard.press('Enter'); // activates the focused inline Undo
    await until(page, async () => (await window.workbench.getAll()).length === 2);
    assert.deepEqual((await items(page)).map((i) => i.id + '|' + i.ts).sort(), before, 'same id + timestamp');
    await until(page, () => document.activeElement.classList.contains('wb-card'));

    // Ctrl/Cmd+Z inside the drawer
    await page.evaluate(() => document.querySelector('.wb-card [data-act="delete"]').click());
    await until(page, () => document.activeElement.classList.contains('wb-undo-btn'));
    await page.keyboard.down(MOD); await page.keyboard.press('z'); await page.keyboard.up(MOD);
    await until(page, async () => (await window.workbench.getAll()).length === 2);
    // The drawer re-renders after its own getAll(), so poll for the row to go.
    await until(page, () => document.querySelectorAll('.wb-card--deleted').length === 0);
  });
});

test('drawer: empty state disables Export and Clear all; onChange fires in the same tab', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.click('[data-wb-toggle]');
    await until(page, () => document.querySelector('.wb-empty'));
    assert.deepEqual(await page.evaluate(() => [document.getElementById('wb-export').disabled,
      document.getElementById('wb-clear-all').disabled, document.getElementById('wb-import').disabled]), [true, true, false]);
    await page.evaluate(async () => {
      window.KS.changes.length = 0;
      const id = await window.workbench.put('sample-list', 'N1', { samples: [{ name: 'A' }] }, null, 'kitchen-sink');
      await window.workbench.updateLabel(id, 'N2');
      await window.workbench.remove(id);
      await window.workbench.clear();
    });
    const changes = await page.evaluate(() => window.KS.changes);
    assert.equal(changes[0], 'put:N1');
    assert.equal(changes[1], 'update:N2');
    assert.match(changes[2], /^remove:/);
    assert.equal(changes[3], 'clear:');
    assert.equal(changes.length, 4);
    await until(page, () => !document.querySelector('.wb-toggle-count') || document.querySelector('.wb-toggle-count').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('wb-export').disabled), true);
  });
});

// ── Picker ───────────────────────────────────────────────────────────────────

test('picker: labelled modal, arrows, filter when > 6 items, Escape resolves null, one type hides badges', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => {
      const list = Array.from({ length: 8 }, (_, i) => ({ id: 'id' + i, type: 'sample-list', label: 'Sample set ' + i,
        tool: 'rt-calc', timestamp: Date.now() - i * 1000 }));
      list[5].label = 'Special batch';
      window.__picked = 'pending';
      window.__pick = window.showPicker(list, (it) => { window.__picked = it.id; }, ['sample-list']);
    });
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    const st = await page.evaluate(() => {
      const d = document.querySelector('dialog.wb-picker');
      return { modal: d.matches(':modal'), title: document.getElementById(d.getAttribute('aria-labelledby')).textContent,
        filterFocused: document.activeElement.matches('.wb-picker-filter input'),
        badges: d.querySelectorAll('.wb-picker-item-type').length, items: d.querySelectorAll('button.wb-picker-item').length };
    });
    assert.deepEqual(st, { modal: true, title: 'Load Sample List', filterFocused: true, badges: 0, items: 8 });
    await page.keyboard.type('special');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.wb-picker-item:not([hidden])').length), 1);
    await page.keyboard.press('Backspace', { delay: 0 });
    for (let i = 0; i < 6; i++) await page.keyboard.press('Backspace');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'id0');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'id1');
    // Tab stays inside the dialog
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('dialog.wb-picker')));
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__pick), null, 'resolves null');
    assert.equal(await page.evaluate(() => window.__picked), 'pending');
    assert.equal(await page.evaluate(() => document.querySelectorAll('dialog').length), 0, 'dialog removed');

    // two types → badges shown; Enter on the focused item selects it
    await page.evaluate(() => {
      window.__pick = window.showPicker([
        { id: 'a', type: 'sample-list', label: 'A', tool: 'rt-calc', timestamp: 2 },
        { id: 'b', type: 'conc-data', label: 'B', tool: 'bca-assay', timestamp: 1 }], (it) => { window.__picked = it.id; });
    });
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    assert.equal(await page.evaluate(() => document.querySelectorAll('.wb-picker-item-type').length), 2);
    assert.equal(await openDialogTitle(page), 'Load Sample List or Concentration Data');
    await page.keyboard.press('Enter');
    await until(page, () => window.__picked === 'a');
  });
});

// ── Dialogs ──────────────────────────────────────────────────────────────────

test('dialogs: prompt validation + trim, confirm focus/Escape, backdrop ignored, focus trap + restore', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.focus('#btn-confirm');
    await page.evaluate(() => { window.__p = 'pending'; window.labtoolsPromptDialog({ title: 'Name it', label: 'Name' }).then((v) => { window.__p = v; }); });
    await until(page, () => document.querySelector('dialog[open] input'));
    await page.keyboard.press('Enter');
    await until(page, () => document.querySelector('dialog[open] .lt-field.is-invalid'));
    assert.equal(await page.evaluate(() => window.__p), 'pending', 'empty value rejected inline');
    await page.mouse.click(5, 5); // backdrop
    await sleep(100);
    assert.ok(await page.evaluate(() => !!document.querySelector('dialog[open]')), 'backdrop click does not close');
    await page.keyboard.type('  Plate A  ');
    await page.keyboard.press('Enter');
    await until(page, () => window.__p !== 'pending');
    assert.equal(await page.evaluate(() => window.__p), 'Plate A');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-confirm', 'focus restored');

    await page.evaluate(() => { window.__c = 'pending'; window.labtoolsConfirmDialog({ title: 'Delete?', message: 'Gone.', danger: true }).then((v) => { window.__c = v; }); });
    await until(page, () => document.querySelector('dialog[open] .lt-btn-danger'));
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel', 'danger confirm focuses Cancel');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('dialog')), 'focus trapped');
    await page.keyboard.press('Escape');
    await until(page, () => window.__c !== 'pending');
    assert.equal(await page.evaluate(() => window.__c), false);
    assert.equal(await page.evaluate(() => document.querySelectorAll('dialog').length), 0);
  });
});

// ── Components ───────────────────────────────────────────────────────────────

test('components: tabs (focus vs select, disabled, done), segmented radiogroup', async () => {
  await withPage(KITCHEN, async (page) => {
    const init = await page.evaluate(() => ({
      cur: window.KS.flow.current(),
      hidden: ['data', 'layout', 'results', 'export'].map((id) => document.getElementById('panel-' + id).hidden),
      done: document.getElementById('tab-data').classList.contains('is-done'),
      disabled: document.getElementById('tab-export').getAttribute('aria-disabled'),
    }));
    assert.deepEqual(init, { cur: 'data', hidden: [false, true, true, true], done: true, disabled: 'true' });
    await page.focus('#tab-data');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-layout');
    assert.equal(await page.evaluate(() => window.KS.flow.current()), 'data', 'arrow keys only move focus');
    await page.keyboard.press('Enter');
    await until(page, () => window.KS.flow.current() === 'layout');
    assert.deepEqual(await page.evaluate(() => [window.KS.flowLog.slice(-1)[0],
      document.getElementById('panel-layout').hidden, document.getElementById('tab-layout').getAttribute('aria-selected')]),
    ['data>layout', false, 'true']);
    assert.equal(await page.evaluate(() => window.KS.flow.select('export')), false, 'disabled tab cannot be selected');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-export');

    const seg = await page.evaluate(() => ({ v: window.KS.seg.get(), role: document.getElementById('seg').getAttribute('role'),
      checked: [...document.querySelectorAll('#seg [role="radio"]')].map((b) => b.getAttribute('aria-checked')).join() }));
    assert.deepEqual(seg, { v: 'dup', role: 'radiogroup', checked: 'false,true,false,false' });
    await page.focus('#seg [data-value="dup"]');
    await page.keyboard.press('ArrowRight');
    assert.deepEqual(await page.evaluate(() => [window.KS.seg.get(), document.querySelector('#seg .active').dataset.value,
      document.activeElement.dataset.value, window.KS.segLog.join()]), ['tri', 'tri', 'tri', 'tri']);
    await page.keyboard.press('ArrowRight'); // skips the aria-disabled option, wraps to the first
    assert.equal(await page.evaluate(() => window.KS.seg.get()), 'single');
    // segmented does not stretch inside a stack/field (U5)
    assert.ok(await page.evaluate(() => document.getElementById('seg').getBoundingClientRect().width <
      document.getElementById('seg').parentElement.getBoundingClientRect().width * 0.9));
  });
});

test('components: dropzone (Select button opens picker, change + drop → onFiles, replace confirm), steppers, restore, status', async () => {
  await withPage(KITCHEN, async (page) => {
    await page.evaluate(() => document.getElementById('dz').scrollIntoView({ block: 'center' }));
    // D-24: a visible "Select file…" button is the keyboard control; the zone is not a nested button.
    assert.deepEqual(await page.evaluate(() => {
      const z = document.getElementById('dz');
      const b = z.querySelector('[data-lt-dropzone-select]');
      return [b && b.textContent, z.getAttribute('role'), z.getAttribute('tabindex')];
    }), ['Select file…', null, null]);
    await page.focus('#dz [data-lt-dropzone-select]');
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-lt-dropzone-select')), true);
    // Count picker opens rather than waiting for Chrome's native file chooser:
    // CI's headless Chrome intermittently never reports it (waitForFileChooser timed out on dev pushes).
    await page.evaluate(() => { window.__picks = 0; document.getElementById('fileInput').click = () => { window.__picks++; }; });
    await page.keyboard.press('Enter');
    await until(page, () => window.__picks === 1);
    await page.evaluate(() => { delete document.getElementById('fileInput').click; });
    await page.evaluate(() => {
      const input = document.getElementById('fileInput');
      const dt = new DataTransfer(); dt.items.add(new File(['x'], 'run.txt')); input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const dt2 = new DataTransfer(); dt2.items.add(new File(['y'], 'drop.csv'));
      const z = document.getElementById('dz');
      z.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt2, bubbles: true, cancelable: true }));
      window.__over = z.classList.contains('is-dragover');
      z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt2, bubbles: true, cancelable: true }));
    });
    // A file is loaded, so the drop asks before replacing it.
    await until(page, () => document.querySelector('dialog.lt-dialog[open]'));
    assert.match(await page.evaluate(() => document.querySelector('dialog.lt-dialog[open]').textContent), /Replace the loaded file\?.*drop\.csv/);
    assert.equal(await page.evaluate(() => window.KS.files.join('|')), 'run.txt', 'nothing delivered before confirming');
    await page.evaluate(() => [...document.querySelectorAll('dialog.lt-dialog[open] button')].find((b) => b.textContent === 'Replace').click());
    await until(page, () => window.KS.files.length === 2);
    assert.deepEqual(await page.evaluate(() => [window.KS.files.join('|'), window.__over,
      document.getElementById('dz').classList.contains('is-dragover'), document.getElementById('dz').classList.contains('is-loaded')]),
    ['run.txt|drop.csv', true, false, true]);
    // Cancelling keeps the loaded file; dropping several files on a single-file zone is refused.
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(['z'], 'other.csv'));
      document.getElementById('dz').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await until(page, () => document.querySelector('dialog.lt-dialog[open]'));
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('dialog.lt-dialog[open]'));
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(['a'], 'a.csv')); dt.items.add(new File(['b'], 'b.csv'));
      document.getElementById('dz').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await until(page, () => [...document.querySelectorAll('.lt-toast')].some((t) => /one file at a time/.test(t.textContent)));
    assert.equal(await page.evaluate(() => window.KS.files.join('|')), 'run.txt|drop.csv');

    await page.evaluate(() => { window.__inputs = 0; document.getElementById('reps').addEventListener('input', () => { window.__inputs++; }); });
    await page.click('#reps + [data-step="1"]');
    await page.click('#reps + [data-step="1"]');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('reps').value, window.__inputs]), ['5', 2]);
    await page.evaluate(() => { document.getElementById('reps').value = '1'; });
    await page.click('[aria-label="Decrease"]');
    assert.equal(await page.evaluate(() => document.getElementById('reps').value), '1', 'clamped to min');

    const restore = await page.evaluate(() => ({ first: document.getElementById('restore-host').firstElementChild.className,
      text: document.querySelector('.lt-restore').textContent }));
    assert.equal(restore.first, 'lt-restore');
    assert.match(restore.text, /Saved 5m ago/);
    await page.evaluate(() => [...document.querySelectorAll('.lt-restore button')].find((b) => b.textContent === 'Start fresh').click());
    assert.deepEqual(await page.evaluate(() => [window.KS.fresh, !!document.querySelector('.lt-restore')]), [1, false]);

    assert.deepEqual(await page.evaluate(() => { const s = document.getElementById('st2'); return [s.textContent, s.dataset.tone, s.hidden]; }),
      ['Parsed 96 wells', 'success', false]);
    await page.evaluate(() => window.labtoolsSetStatus('#st2', ''));
    assert.equal(await page.evaluate(() => document.getElementById('st2').hidden), true);
  });
});

test('components: file list appends, flags duplicates, removes and reorders (D-24)', async () => {
  await withPage(KITCHEN, async (page) => {
    const names = () => page.evaluate(() => window.KS.fl.files().map((e) => e.name + (e.duplicate ? '*' : '')).join(','));
    await page.evaluate(() => {
      const input = document.querySelector('#fl input[type="file"]');
      const dt = new DataTransfer(); dt.items.add(new File(['1'], 'a.pdf')); dt.items.add(new File(['22'], 'b.pdf')); input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const dt2 = new DataTransfer(); dt2.items.add(new File(['333'], 'c.pdf')); dt2.items.add(new File(['1'], 'a.pdf'));
      document.querySelector('#fl .lt-dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: dt2, bubbles: true, cancelable: true }));
    });
    assert.equal(await names(), 'a.pdf,b.pdf,c.pdf,a.pdf*', 'drops append; the second a.pdf is flagged');
    assert.equal(await page.evaluate(() => document.querySelector('#fl [data-lt-dropzone-select]').textContent), 'Select files…');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#fl .lt-filelist-item.is-duplicate .lt-badge').length), 1);
    await until(page, () => [...document.querySelectorAll('.lt-toast')].some((t) => /Added “a\.pdf” again/.test(t.textContent)));
    assert.equal(await page.evaluate(() => document.querySelector('#fl .lt-filelist-meta').textContent), '1 B');

    // ↑ on row 3 → c moves above b; focus stays on c's ↑ button
    await page.evaluate(() => document.querySelectorAll('#fl .lt-filelist-item')[2].querySelector('[data-act="up"]').click());
    assert.equal(await names(), 'a.pdf,c.pdf,b.pdf,a.pdf*');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Move c.pdf up');
    // ✕ on the first a.pdf → the remaining copy is no longer a duplicate
    await page.evaluate(() => document.querySelector('#fl .lt-filelist-item [data-act="remove"]').click());
    assert.equal(await names(), 'c.pdf,b.pdf,a.pdf');

    // Drag b (row 2) onto the top half of row 1 → b, c, a
    await page.evaluate(() => {
      const rows = document.querySelectorAll('#fl .lt-filelist-item');
      const dt = new DataTransfer();
      rows[1].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const r = rows[0].getBoundingClientRect();
      const at = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 2 };
      rows[0].dispatchEvent(new DragEvent('dragover', at));
      rows[0].dispatchEvent(new DragEvent('drop', at));
      rows[1].dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    });
    assert.equal(await names(), 'b.pdf,c.pdf,a.pdf');
    assert.equal(await page.evaluate(() => window.KS.flLog.length), 5, 'onChange after each add, move, remove and drag');
  });
});

test('components: sticky table header works inside .lt-table-wrap--scroll', async () => {
  await withPage(KITCHEN, async (page) => {
    const offset = await page.evaluate(() => {
      const wrap = document.getElementById('tbl-wrap');
      const tbody = wrap.querySelector('tbody');
      for (let i = 0; i < 40; i++) tbody.insertAdjacentHTML('beforeend', `<tr><td>C${i}</td><td>x</td><td class="num">1</td><td class="num">0</td><td></td></tr>`);
      wrap.style.maxHeight = '200px';
      wrap.scrollTop = 300;
      return document.querySelector('#tbl thead th').getBoundingClientRect().top - wrap.getBoundingClientRect().top;
    });
    assert.ok(Math.abs(offset) <= 2, `header stays at the top of the scroll area (offset ${offset})`);
  });
});

// ── Pages without labtools-ui.js (unmigrated tools) ──────────────────────────

test('legacy page: floating toggle, picker via showPicker, built-in toast fallback', async () => {
  await withPage(null, async (page) => {
    await page.goto(server.baseURL + '/__legacy-shell', { waitUntil: 'load' }); // same-origin blank document
    await page.setContent(`<!DOCTYPE html><html><head>
      <link rel="stylesheet" href="${server.baseURL}/assets/css/labtools.css">
      <script src="${server.baseURL}/assets/js/labtools-types.js"></script>
      <script src="${server.baseURL}/assets/js/labtools-workbench.js"></script></head>
      <body><nav class="lt-nav"><a class="lt-nav-brand" href="#">LabTools</a></nav>
      <div class="lt-page-body"><div class="card"><button id="legacy-load">Load</button></div></div></body></html>`, { waitUntil: 'load' });
    await until(page, () => document.querySelector('[data-wb-toggle]'));
    assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-wb-toggle]').classList.contains('wb-toggle--float'),
      typeof window.labtoolsToast]), [true, 'undefined']);
    await page.evaluate(() => {
      window.__picked = null;
      window.showPicker([{ id: 'z', type: 'conc-data', label: 'Z', tool: 'bca-assay', timestamp: 1 }], (it) => { window.__picked = it.id; });
    });
    await until(page, () => document.querySelector('dialog.wb-picker[open]'));
    await page.keyboard.press('Enter');
    await until(page, () => window.__picked === 'z');
    await page.evaluate(() => window.showToast('✓ Saved "x"'));
    assert.equal(await page.evaluate(() => document.querySelector('.wb-toast--visible').textContent), '✓ Saved "x"');
    // drawer delete still offers an inline Undo without labtools-ui.js
    await page.evaluate(() => window.workbench.put('generic', 'G1', { a: 1 }, null, 'x'));
    await page.click('[data-wb-toggle]');
    await until(page, () => document.querySelector('.wb-card [data-act="delete"]'));
    await page.evaluate(() => document.querySelector('.wb-card [data-act="delete"]').click());
    await until(page, () => document.activeElement.classList.contains('wb-undo-btn'));
    await page.keyboard.press('Enter');
    await until(page, async () => (await window.workbench.getAll()).length === 1);
  });
});
