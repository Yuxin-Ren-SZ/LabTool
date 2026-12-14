/**
 * E2E flows for Label Generator and Thermal → Laser Labels (D-12 / §6.5).
 * Covers CSV import, Workbench sample-list & plate-layout load, optional
 * barcodes (none, DataMatrix, QR, Code 128), placement & used-cell memory,
 * legacy template & user-preset migration, valid %PDF- output, alignment
 * test page PDF, and thermal→laser PDF reflow.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, teardown, withTool, callHook, waitFor, feedFile, fixtureJson,
} from './harness.mjs';

before(boot);
after(teardown);

/** Inspect a PDF Uint8Array inside the page using PDFLib and return plain metadata. */
function inspectPdfInPage(page, evalBody) {
  return page.evaluate(async (body) => {
    const fn = new Function('return (async () => { ' + body + ' })();');
    const bytes = await fn();
    if (!bytes) return null;
    const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
    const doc = await window.PDFLib.PDFDocument.load(bytes);
    const pages = doc.getPages().map((p) => p.getSize());
    return { header, byteLength: bytes.length, pageCount: pages.length, pages };
  }, evalBody);
}

// ── Label Generator ──────────────────────────────────────────────────────────

test('label-generator: CSV import, copies, laser sheet & thermal 1-page-per-label PDF', async () => {
  await withTool('label-generator', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['label-generator']));

    const csv = 'Sample ID,Name,Copies\nS-001,Wild Type,2\nS-002,Mutant A,1\nS-003,Mutant B,1\n';
    await feedFile(page, '#csv-file-input', 'samples.csv', csv, 'text/csv');
    await waitFor(page, () => window.__labtoolsTestHooks['label-generator'].state().rowCount === 3);

    // Fixed copies = 2 → 6 labels
    await page.evaluate(() => {
      const el = document.getElementById('copies');
      el.value = '2';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    let st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.expandedCount, 6);
    assert.equal(st.sheetCount, 1);
    assert.equal(st.canGenerate, true);

    // Generate laser-sheet PDF (1 page, 8.5×11 in = 612×792 pt)
    const laserPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(laserPdf, 'expected laser PDF bytes');
    assert.equal(laserPdf.header, '%PDF-');
    assert.equal(laserPdf.pageCount, 1);
    assert.ok(Math.abs(laserPdf.pages[0].width - 612) < 1);
    assert.ok(Math.abs(laserPdf.pages[0].height - 792) < 1);

    // Switch to thermal mode → 1 page per label (6 pages at 1.28×0.5 in)
    await page.evaluate(() => {
      document.querySelector('#mode-seg [data-value="thermal"]').click();
    });
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.outputMode, 'thermal');
    assert.equal(st.sheetCount, 6);

    const thermalPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(thermalPdf, 'expected thermal PDF bytes');
    assert.equal(thermalPdf.header, '%PDF-');
    assert.equal(thermalPdf.pageCount, 6);
    assert.ok(Math.abs(thermalPdf.pages[0].width - 1.28 * 72) < 1);
    assert.ok(Math.abs(thermalPdf.pages[0].height - 0.5 * 72) < 1);

    assert.deepEqual(errors, []);
  });
});

test('label-generator: Workbench load of sample-list and plate-layout', async () => {
  await withTool('label-generator', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());

    // Load sample-list
    const samples = fixtureJson('sample-list-rt.json');
    await callHook(page, 'label-generator', 'apply', samples, 'sample-list', { label: 'RT Samples' });
    let st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.rowCount, samples.samples.length);
    assert.equal(st.headers[0], 'Name');
    assert.equal(st.canGenerate, true);

    // Load plate-layout
    const plate = fixtureJson('plate-layout-96.json');
    const expectedWells = plate.plates.reduce((n, p) => n + Object.keys(p.assignments || {}).length, 0);
    await callHook(page, 'label-generator', 'apply', plate, 'plate-layout', { label: '96-well Plate' });
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.rowCount, expectedWells);
    assert.deepEqual(st.headers.slice(0, 2), ['Plate', 'Well']);

    const pdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(pdf && pdf.header === '%PDF-');
    assert.deepEqual(errors, []);
  });
});

test('label-generator: optional barcode (text-only, QR code, Code 128 + ASCII validation)', async () => {
  await withTool('label-generator', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['label-generator']));

    await feedFile(page, '#csv-file-input', 'bc.csv', 'ID,Note\nABC-123,5 µM\nDEF-456,10 µM\n', 'text/csv');
    await waitFor(page, () => window.__labtoolsTestHooks['label-generator'].state().rowCount === 2);

    // 1. Remove the default barcode field → text-only labels must still generate!
    await page.evaluate(() => {
      const rm = document.querySelector('#field-list [data-remove-field]');
      if (rm) rm.click();
    });
    let st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.fields.some((f) => f.type === 'barcode'), false);
    assert.equal(st.canGenerate, true);
    const textOnlyPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(textOnlyPdf && textOnlyPdf.header === '%PDF-');

    // 2. Add a barcode field and switch to QR code → generates valid PDF
    await page.evaluate(() => {
      document.getElementById('add-barcode-btn').click();
      const sel = document.getElementById('field-symbology-select');
      sel.value = 'qrcode';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.fields[st.fields.length - 1].symbology, 'qrcode');
    const qrPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(qrPdf && qrPdf.header === '%PDF-');

    // 3. Switch to Code 128 on ASCII column 0 → valid PDF
    await page.evaluate(() => {
      const sel = document.getElementById('field-symbology-select');
      sel.value = 'code128';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const c128Pdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].generatePdfBytes();');
    assert.ok(c128Pdf && c128Pdf.header === '%PDF-');

    // 4. Point Code 128 at column 1 ("5 µM", non-ASCII) → blocks export
    await page.evaluate(() => {
      const col = document.getElementById('field-source-select');
      col.value = '1';
      col.dispatchEvent(new Event('change', { bubbles: true }));
    });
    st = await callHook(page, 'label-generator', 'state');
    assert.ok(st.barcodeIssueCount > 0);
    assert.equal(st.canGenerate, false);

    assert.deepEqual(errors, []);
  });
});

test('label-generator: placement, used-cell memory, legacy v1 template migration & alignment PDF', async () => {
  await withTool('label-generator', async (page, errors) => {
    // Seed legacy v1 template + remembered used cells before reload
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('labtools.labelGenerator.template.v1', JSON.stringify({
        version: 1,
        grid: { cols: 8, rows: 3 },
        fields: [
          { type: 'datamatrix', label: 'Legacy DM', sourceColumn: 0, colStart: 1, rowStart: 1, colEnd: 3, rowEnd: 4 },
          { type: 'csvText', label: 'Legacy Sample', sourceColumn: 0, colStart: 3, rowStart: 1, colEnd: 9, rowEnd: 3 },
        ],
      }));
      localStorage.setItem('labtools:label-sheets:used-cells:v1', JSON.stringify({
        'labtools-9125-0170': { used: [0, 1, 2], savedAt: Date.now() },
      }));
    });
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['label-generator']));

    let st = await callHook(page, 'label-generator', 'state');
    // Migrated v1 template should be in named template library and active
    assert.ok(st.templates.some((t) => t.id === 'legacy-v1'), 'legacy v1 template migrated');
    assert.equal(st.fields[0].type, 'barcode');
    assert.equal(st.fields[0].symbology, 'datamatrix');
    assert.equal(st.fields[0].label, 'Legacy DM');
    // Remembered used cells [0, 1, 2] should be pre-marked
    assert.deepEqual(st.used, [0, 1, 2]);

    // Load 4 labels → flow into cells 3, 4, 5, 6 (1-based 4–7)
    await feedFile(page, '#csv-file-input', 'four.csv', 'ID\nA1\nA2\nA3\nA4\n', 'text/csv');
    await waitFor(page, () => window.__labtoolsTestHooks['label-generator'].state().rowCount === 4);
    st = await callHook(page, 'label-generator', 'state');
    assert.deepEqual(st.labelCells, [3, 4, 5, 6]);
    assert.equal(st.placementSummary, '4 labels → sheet 1 cells 4–7');

    // Clear used cells, set Start at cell = 5, tap cell index 5 to skip it
    await page.evaluate(() => {
      document.getElementById('clear-used-btn').click();
      const sc = document.getElementById('start-cell');
      sc.value = '5';
      sc.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Default tap mode: a click sets the start cell; Shift-click marks used.
    assert.equal(await page.evaluate(() => document.querySelector('#tap-mode [aria-checked="true"]').dataset.value), 'start');
    await page.evaluate(() => document.querySelector('#sheet-preview [data-cell="2"]').click());
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.startAt, 2);
    await page.evaluate(() => {
      const sc = document.getElementById('start-cell');
      sc.value = '5';
      sc.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#sheet-preview [data-cell="5"]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.startAt, 4);
    assert.deepEqual(st.used, [5]);
    assert.deepEqual(st.labelCells, [4, 6, 7, 8]);
    // "Click sets: Used cell" (for touch) makes a plain click toggle; it is remembered.
    await page.evaluate(() => document.querySelector('#tap-mode [data-value="used"]').click());
    assert.match(await page.evaluate(() => document.getElementById('tap-help').textContent), /^Click a cell to mark it used/);
    await page.evaluate(() => document.querySelector('#sheet-preview [data-cell="6"]').click());
    st = await callHook(page, 'label-generator', 'state');
    assert.deepEqual(st.used, [5, 6]);
    assert.equal(await page.evaluate(() => localStorage.getItem('labtools:label-sheets:tap-mode:v1')), '"used"');
    await page.evaluate(() => document.querySelector('#sheet-preview [data-cell="6"]').click());
    await page.evaluate(() => document.querySelector('#tap-mode [data-value="start"]').click());

    // Alignment test page PDF
    const alignPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["label-generator"].alignmentPdf();');
    assert.ok(alignPdf && alignPdf.header === '%PDF-' && alignPdf.pageCount === 1);

    assert.deepEqual(errors, []);
  });
});

// ── Thermal → Laser Labels ───────────────────────────────────────────────────

test('thermal-to-laser: PDF reflow, auto-match preset, placement, alignment PDF & legacy preset migration', async () => {
  await withTool('thermal-to-laser', async (page, errors) => {
    // Seed a legacy user preset to verify D-12 migration
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('labtools:thermal-to-laser:user-presets:v1', JSON.stringify([{
        id: 'user-legacy-sheet', name: 'Legacy Custom Sheet',
        pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, sideMargin: 0.5,
        horizontalPitch: 2.5, verticalPitch: 1, labelWidth: 2, labelHeight: 0.8,
        columns: 3, rows: 10,
      }]));
    });
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['thermal-to-laser']));

    // Verify legacy preset was migrated to new key and appears in picker
    const migrated = await page.evaluate(() => ({
      newKey: !!localStorage.getItem('labtools:label-presets:user:v1'),
      inPicker: !!document.querySelector('#preset-picker [data-value="user-legacy-sheet"]'),
    }));
    assert.equal(migrated.newKey, true);
    assert.equal(migrated.inPicker, true);

    // Synthesize a 3-page thermal PDF matching CryoClear 1.28 × 0.5 in and load via hook
    const loaded = await page.evaluate(async () => {
      const doc = await window.PDFLib.PDFDocument.create();
      const font = await doc.embedFont(window.PDFLib.StandardFonts.Helvetica);
      for (let i = 1; i <= 3; i++) {
        const p = doc.addPage([1.28 * 72, 0.5 * 72]);
        p.drawText('Label ' + i, { x: 6, y: 14, size: 10, font });
      }
      const bytes = await doc.save();
      return window.__labtoolsTestHooks['thermal-to-laser'].loadPdfBytes([bytes], ['thermal-3.pdf']);
    });
    assert.equal(loaded, true);

    let st = await callHook(page, 'thermal-to-laser', 'state');
    assert.equal(st.sourcePageCount, 3);
    assert.equal(st.groups.length, 1);
    assert.equal(st.groups[0].presetId, 'labtools-9125-0170');
    assert.equal(st.groups[0].valid, true);

    // Adjust placement (startAt 4, skip cell 5 → cells 4, 6, 7)
    const cells = await callHook(page, 'thermal-to-laser', 'setPlacement', { startAt: 4, used: [5] }, 0);
    assert.deepEqual(cells, [4, 6, 7]);

    // Generate output laser sheet PDF
    const reflowPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["thermal-to-laser"].generatePdf();');
    assert.ok(reflowPdf, 'expected reflow PDF bytes');
    assert.equal(reflowPdf.header, '%PDF-');
    assert.equal(reflowPdf.pageCount, 1);
    assert.ok(Math.abs(reflowPdf.pages[0].width - 612) < 1);
    assert.ok(Math.abs(reflowPdf.pages[0].height - 792) < 1);

    // Alignment test page PDF
    const alignPdf = await inspectPdfInPage(page, 'return window.__labtoolsTestHooks["thermal-to-laser"].alignmentPdf();');
    assert.ok(alignPdf && alignPdf.header === '%PDF-' && alignPdf.pageCount === 1);

    assert.deepEqual(errors, []);
  });
});

test('thermal-to-laser: one-page workspace, appending file list, kept placement, fresh preview (D-24)', async () => {
  await withTool('thermal-to-laser', async (page, errors) => {
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => !!(window.__labtoolsTestHooks && window.__labtoolsTestHooks['thermal-to-laser']));

    // No steps, no "Choose from Downloads"; a single large drop target until files arrive.
    const empty = await page.evaluate(() => ({
      steps: !!document.querySelector('.lt-steps'),
      downloads: !!document.getElementById('browse-downloads-btn'),
      start: !document.getElementById('t2l-start').hidden,
      workspace: !document.getElementById('t2l-workspace').hidden,
      select: document.querySelector('#source-dropzone [data-lt-dropzone-select]').textContent,
      download: document.getElementById('download-pdf-btn').disabled,
    }));
    assert.deepEqual(empty, { steps: false, downloads: false, start: true, workspace: false, select: 'Select PDFs…', download: true });

    const makePdf = (w, h, n, tag) => page.evaluate(async (w, h, n, tag) => {
      const doc = await window.PDFLib.PDFDocument.create();
      const font = await doc.embedFont(window.PDFLib.StandardFonts.Helvetica);
      for (let i = 1; i <= n; i++) doc.addPage([w * 72, h * 72]).drawText(tag + i, { x: 4, y: 8, size: 8, font });
      return Array.from(await doc.save());
    }, w, h, n, tag);
    const small = await makePdf(1.28, 0.5, 3, 'S');
    const tall = await makePdf(1.28, 0.75, 2, 'T');
    const load = (bytes, name) => page.evaluate((b, n) => window.__labtoolsTestHooks['thermal-to-laser'].loadPdfBytes([b], [n]), bytes, name);

    assert.equal(await load(small, 'small.pdf'), true);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('t2l-start').hidden, document.getElementById('t2l-workspace').hidden,
      document.getElementById('download-pdf-btn').disabled, document.getElementById('preset-summary-badge').textContent]),
    [true, false, false, 'Auto-detected']);

    // Mark placement on the small group, then append a second size and a duplicate:
    // the small group keeps its start cell and used cells.
    await callHook(page, 'thermal-to-laser', 'setPlacement', { startAt: 2, used: [3] }, 0);
    assert.equal(await load(tall, 'tall.pdf'), true);
    assert.equal(await load(small, 'small.pdf'), true);
    let st = await callHook(page, 'thermal-to-laser', 'state');
    assert.deepEqual(st.files.map((f) => f.name + (f.duplicate ? '*' : '') + ':' + f.pages), ['small.pdf:3', 'tall.pdf:2', 'small.pdf*:3']);
    assert.equal(st.sourcePageCount, 8);
    assert.equal(st.groups.length, 2);
    const smallGroup = st.groups.find((g) => Math.abs(g.heightPts - 36) < 1);
    assert.equal(smallGroup.labels, 6);
    assert.equal(smallGroup.startAt, 2);
    assert.deepEqual(smallGroup.used, [3]);
    assert.deepEqual(smallGroup.labelCells, [2, 4, 5, 6, 7, 8]);
    await waitFor(page, () => [...document.querySelectorAll('.lt-toast')].some((t) => /Added “small\.pdf” again/.test(t.textContent)));
    assert.equal(await page.evaluate(() => document.querySelectorAll('#source-files .lt-filelist-item.is-duplicate').length), 1);
    assert.equal(await page.evaluate(() => !document.getElementById('placement-groups').hidden), true, 'size switcher with 2 sizes');

    // Remove the duplicate (row 3) and reorder: tall first.
    await callHook(page, 'thermal-to-laser', 'removeFile', 2);
    await callHook(page, 'thermal-to-laser', 'moveFile', 1, 0);
    st = await callHook(page, 'thermal-to-laser', 'state');
    assert.deepEqual(st.files.map((f) => f.name), ['tall.pdf', 'small.pdf']);
    assert.equal(st.sourcePageCount, 5);
    assert.deepEqual(st.groups.find((g) => Math.abs(g.heightPts - 36) < 1).labelCells, [2, 4, 5]);

    // A non-PDF is listed with an error and left out of the labels.
    await page.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
      document.querySelector('#source-files .lt-dropzone').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await waitFor(page, () => window.__labtoolsTestHooks['thermal-to-laser'].state().files.length === 3 &&
      !!document.querySelector('#source-files .lt-filelist-item.is-error'));
    st = await callHook(page, 'thermal-to-laser', 'state');
    assert.equal(st.files[2].error, 'Not a PDF file');
    assert.equal(st.sourcePageCount, 5);
    await callHook(page, 'thermal-to-laser', 'removeFile', 2);

    // The tall group has no unique preset match → export is blocked until a sheet is chosen.
    const tallIndex = st.groups.findIndex((g) => Math.abs(g.heightPts - 54) < 1);
    if (!st.groups[tallIndex].valid) {
      assert.equal(await page.evaluate(() => document.getElementById('preview-pdf-btn').disabled), true);
      await callHook(page, 'thermal-to-laser', 'selectPreset', 'labtools-9125-0170', tallIndex);
    }

    // Preview builds from the current settings and opens the dialog; a change after closing is reflected next time.
    await page.click('#preview-pdf-btn');
    await waitFor(page, () => document.getElementById('pdf-dialog').open && /^blob:/.test(document.getElementById('pdf-preview').src));
    const firstSrc = await page.evaluate(() => document.getElementById('pdf-preview').src);
    await page.click('#pdf-dialog-close');
    await callHook(page, 'thermal-to-laser', 'setPlacement', { startAt: 40, used: [] }, st.groups.findIndex((g) => Math.abs(g.heightPts - 36) < 1));
    await page.click('#preview-pdf-btn');
    await waitFor(page, (prev) => document.getElementById('pdf-dialog').open && document.getElementById('pdf-preview').src !== prev, firstSrc);
    assert.match(await page.evaluate(() => document.getElementById('pdf-dialog-sub').textContent), /^2 pages \(Group 1 /);
    st = await callHook(page, 'thermal-to-laser', 'state');
    assert.deepEqual(st.groups.find((g) => Math.abs(g.heightPts - 36) < 1).labelCells, [40, 41, 42]);
    await page.click('#pdf-dialog-close');

    // Click sets the start cell, Shift-click toggles "used"; re-renders (cell
    // clicks, group switches) keep the fitted sheet size (owner feedback).
    await page.setViewport({ width: 1440, height: 900 });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    const smallIdx = st.groups.findIndex((g) => Math.abs(g.heightPts - 36) < 1);
    await page.evaluate((i) => document.querySelector(`#placement-groups [data-value="${i}"]`).click(), smallIdx);
    await callHook(page, 'thermal-to-laser', 'setPlacement', { startAt: 0, used: [] }, smallIdx);
    await waitFor(page, () => !!document.querySelector('#sheet-pages .lt-sheet-page'));
    await new Promise((r) => setTimeout(r, 200)); // resize debounce
    const pageW = () => page.evaluate(() => document.querySelector('#sheet-pages .lt-sheet-page').getBoundingClientRect().width);
    const w0 = await pageW();
    await page.click('#sheet-pages [data-cell="6"]');
    st = await callHook(page, 'thermal-to-laser', 'state');
    assert.equal(st.groups[smallIdx].startAt, 6, 'click sets the start cell');
    await page.keyboard.down('Shift');
    await page.click('#sheet-pages [data-cell="8"]');
    await page.keyboard.up('Shift');
    st = await callHook(page, 'thermal-to-laser', 'state');
    assert.deepEqual(st.groups[smallIdx].used, [8], 'Shift-click marks used');
    assert.deepEqual(st.groups[smallIdx].labelCells, [6, 7, 9]);
    await page.click('#tap-mode [data-value="used"]');
    await page.click('#sheet-pages [data-cell="8"]');
    assert.deepEqual((await callHook(page, 'thermal-to-laser', 'state')).groups[smallIdx].used, [], '"Used cell" mode: click toggles');
    await page.click('#tap-mode [data-value="start"]');
    await page.keyboard.down('Shift');
    await page.click('#sheet-pages [data-cell="8"]');
    await page.keyboard.up('Shift');
    for (let i = 0; i < 3; i++) {
      await page.evaluate((i) => document.querySelector(`#placement-groups [data-value="${i}"]`).click(), 1 - smallIdx);
      await page.evaluate((i) => document.querySelector(`#placement-groups [data-value="${i}"]`).click(), smallIdx);
      await page.click('#sheet-pages [data-cell="2"]');
    }
    assert.ok(Math.abs((await pageW()) - w0) < 1, `sheet width stays ${w0}px after re-renders`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'fits 1440×900 without scrolling');

    // The sheet dialog holds the picker; Start over returns to the empty state.
    await page.click('#change-sheet-btn');
    await waitFor(page, () => document.getElementById('sheet-dialog').open && !!document.querySelector('#preset-picker [data-value]'));
    await page.click('#sheet-dialog-done');
    await page.click('#reset-btn');
    await waitFor(page, () => !!document.querySelector('dialog.lt-dialog[open]'));
    await page.evaluate(() => [...document.querySelectorAll('dialog.lt-dialog[open] button')].find((b) => b.textContent === 'Start over').click());
    await waitFor(page, () => !document.getElementById('t2l-start').hidden && window.__labtoolsTestHooks['thermal-to-laser'].state().files.length === 0);

    assert.deepEqual(errors, []);
  });
});
