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
    await page.evaluate(() => {
      const cell = document.querySelector('#sheet-preview [data-cell="5"]');
      if (cell) cell.click();
    });
    st = await callHook(page, 'label-generator', 'state');
    assert.equal(st.startAt, 4);
    assert.deepEqual(st.used, [5]);
    assert.deepEqual(st.labelCells, [4, 6, 7, 8]);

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
