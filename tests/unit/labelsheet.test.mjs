/**
 * Unit tests for shared label-sheet modules (labtools-label-presets.js,
 * labtools-labelsheet.js) and Label Generator core (label-generator-core.js).
 * Run: node --test tests/unit/labelsheet.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs, makeLocalStorage } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Load common + presets + labelsheet together in one VM with an optional localStorage shim. */
function loadLabelSheetEnv({ localStorage } = {}) {
  const storage = localStorage || makeLocalStorage();
  const ctx = loadBrowserJs('assets/js/labtools-common.js', [], {
    globals: { localStorage: storage },
    window: { localStorage: storage },
  });
  for (const rel of ['assets/js/labtools-label-presets.js', 'assets/js/labtools-labelsheet.js']) {
    const code = readFileSync(join(ROOT, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  return { ctx, storage };
}

const { ctx: ls } = loadLabelSheetEnv();
const lg = loadBrowserJs('tools/label-generator/label-generator-core.js');

// ── Shipped preset catalog ───────────────────────────────────────────────────

test('LABTOOLS_LABEL_PRESETS: every shipped preset is valid with unique ids', () => {
  const presets = ls.LABTOOLS_LABEL_PRESETS.presets;
  assert.ok(Array.isArray(presets) && presets.length >= 15, 'expected shipped laser + thermal presets');
  const ids = new Set();
  let laserCount = 0;
  let thermalCount = 0;
  for (const raw of presets) {
    assert.ok(!ids.has(raw.id), `duplicate preset id ${raw.id}`);
    ids.add(raw.id);
    const p = ls.labtoolsSanitizeLabelPreset(raw, { origin: 'builtin' });
    const check = ls.labtoolsValidateLabelPreset(p);
    assert.ok(check.valid, `${raw.id} invalid: ${check.errors.join('; ')}`);
    if (p.mode === 'thermal') thermalCount += 1;
    else laserCount += 1;
  }
  assert.equal(laserCount, 11);
  assert.equal(thermalCount, 4);
});

// ── Sanitize & validate presets ──────────────────────────────────────────────

test('labtoolsSanitizeLabelPreset accepts legacy aliases and thermal defaults', () => {
  const legacy = ls.labtoolsSanitizeLabelPreset({
    id: 'p1', name: 'Legacy',
    pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, sideMargin: 0.25,
    horizPitch: 2, vertPitch: 1, labelWidth: 1.5, labelHeight: 0.75,
    across: 4, down: 10,
  }, { origin: 'user' });
  assert.equal(legacy.leftMargin, 0.25);
  assert.equal(legacy.horizontalPitch, 2);
  assert.equal(legacy.verticalPitch, 1);
  assert.equal(legacy.columns, 4);
  assert.equal(legacy.rows, 10);
  assert.ok(ls.labtoolsValidateLabelPreset(legacy).valid);

  const thermal = ls.labtoolsSanitizeLabelPreset({
    name: 'Small tube', mode: 'thermal', labelWidth: 1, labelHeight: 0.5,
  }, { origin: 'editor', mode: 'thermal' });
  assert.equal(thermal.pageWidth, 1);
  assert.equal(thermal.pageHeight, 0.5);
  assert.equal(thermal.horizontalPitch, 1);
  assert.equal(thermal.verticalPitch, 0.5);
  assert.equal(thermal.topMargin, 0);
  assert.equal(thermal.leftMargin, 0);
  assert.equal(thermal.columns, 1);
  assert.equal(thermal.rows, 1);
  assert.ok(ls.labtoolsValidateLabelPreset(thermal).valid);
});

test('labtoolsValidateLabelPreset catches overflow, bad pitch, and missing name', () => {
  const overflow = ls.labtoolsSanitizeLabelPreset({
    name: 'Too wide', pageWidth: 8.5, pageHeight: 11,
    topMargin: 0.5, leftMargin: 1, horizontalPitch: 2, verticalPitch: 1,
    labelWidth: 1.8, labelHeight: 0.8, columns: 5, rows: 10,
  });
  const r1 = ls.labtoolsValidateLabelPreset(overflow);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => /page width/i.test(e)));

  const badPitch = ls.labtoolsSanitizeLabelPreset({
    name: 'Bad pitch', pageWidth: 8.5, pageHeight: 11,
    topMargin: 0.5, leftMargin: 0.5, horizontalPitch: 1, verticalPitch: 1,
    labelWidth: 1.5, labelHeight: 0.5, columns: 2, rows: 2,
  });
  const r2 = ls.labtoolsValidateLabelPreset(badPitch);
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => /pitch/i.test(e)));

  const unnamed = ls.labtoolsSanitizeLabelPreset({
    name: '', pageWidth: 8.5, pageHeight: 11,
    topMargin: 0.5, leftMargin: 0.5, horizontalPitch: 2, verticalPitch: 1,
    labelWidth: 1.5, labelHeight: 0.5, columns: 2, rows: 2,
  }, { origin: 'editor' });
  assert.equal(ls.labtoolsValidateLabelPreset(unnamed, { requireName: true }).valid, false);
  assert.equal(ls.labtoolsValidateLabelPreset(unnamed, { requireName: false }).valid, true);
});

test('strict _ltlsNum and _ltlsInt reject trailing garbage and fractional integers', () => {
  assert.equal(ls._ltlsNum('1.28'), 1.28);
  assert.equal(ls._ltlsNum('1,28'), 1.28);
  assert.ok(Number.isNaN(ls._ltlsNum('1.5xyz')));
  assert.equal(ls._ltlsInt('5'), 5);
  assert.ok(Number.isNaN(ls._ltlsInt('4.9')));
  assert.ok(Number.isNaN(ls._ltlsInt(4.9)));
  assert.ok(Number.isNaN(ls._ltlsInt('4xyz')));

  const bad = ls.labtoolsSanitizeLabelPreset({
    name: 'Bad numbers', pageWidth: 8.5, pageHeight: 11,
    topMargin: 0.5, leftMargin: 0.5, horizontalPitch: 2, verticalPitch: 1,
    labelWidth: '1.5xyz', labelHeight: 0.5, columns: '4.9', rows: 2,
  });
  assert.ok(Number.isNaN(bad.labelWidth));
  assert.ok(Number.isNaN(bad.columns));
  assert.equal(ls.labtoolsValidateLabelPreset(bad).valid, false);
});

// ── Geometry, PDF coordinate flip & letterboxing ─────────────────────────────

test('labtoolsSheetRectToPdf flips top-left inches to bottom-left PDF points', () => {
  const pdf = ls.labtoolsSheetRectToPdf({ xIn: 0.77, yIn: 0.24, widthIn: 1.28, heightIn: 0.5 }, 11);
  assert.ok(Math.abs(pdf.x - 0.77 * 72) < 1e-6);
  assert.ok(Math.abs(pdf.y - (11 - 0.24 - 0.5) * 72) < 1e-6);
  assert.ok(Math.abs(pdf.width - 1.28 * 72) < 1e-6);
  assert.ok(Math.abs(pdf.height - 0.5 * 72) < 1e-6);
});

test('labtoolsBuildSheetGeometry builds row-major cells with consistent PDF rects', () => {
  const cryo = ls.LABTOOLS_LABEL_PRESETS.presets.find((p) => p.id === 'labtools-9125-0170');
  const g = ls.labtoolsBuildSheetGeometry(cryo);
  assert.equal(g.cellsPerSheet, 85);
  assert.equal(g.cells.length, 85);
  assert.equal(g.pageWidthPt, 8.5 * 72);
  assert.equal(g.pageHeightPt, 11 * 72);
  // Row 0 col 0
  assert.equal(g.cells[0].xIn, 0.77);
  assert.equal(g.cells[0].yIn, 0.24);
  // Row 1 col 2 -> index 7
  const c7 = g.cells[7];
  assert.equal(c7.row, 1);
  assert.equal(c7.column, 2);
  assert.ok(Math.abs(c7.xIn - (0.77 + 2 * 1.4)) < 1e-9);
  assert.ok(Math.abs(c7.yIn - (0.24 + 1 * 0.63)) < 1e-9);
  assert.ok(Math.abs(c7.pdf.y - (11 - c7.yIn - 0.5) * 72) < 1e-6);
});

test('labtoolsFitWithinBox & labtoolsLetterbox preserve aspect ratio and centre', () => {
  const box = { x: 10, y: 20, width: 100, height: 50 };
  // Wide source (200×50) fits width=100, height=25, centered vertically (+12.5)
  const fit = ls.labtoolsLetterbox(200, 50, box);
  assert.equal(fit.width, 100);
  assert.equal(fit.height, 25);
  assert.equal(fit.x, 10);
  assert.equal(fit.y, 32.5);
});

// ── Search, match, JSON & snippet ────────────────────────────────────────────

test('labtoolsMatchLabelPresets and labtoolsFilterLabelPresets', () => {
  const laser = ls.LABTOOLS_LABEL_PRESETS.presets.filter((p) => p.mode === 'laser-sheet');
  const matched = ls.labtoolsMatchLabelPresets(laser, 1.28 * 72, 0.5 * 72, 0.05);
  assert.deepEqual([...matched], ['labtools-9125-0170']);

  assert.equal(ls.labtoolsFilterLabelPresets(laser, '9125-0170').length, 1);
  assert.equal(ls.labtoolsFilterLabelPresets(laser, '1.28x0.5').length, 1);
  assert.equal(ls.labtoolsFilterLabelPresets(laser, '5x17').length, 1);
  assert.equal(ls.labtoolsFilterLabelPresets(laser, 'cryobaby 0.75').length, 2);
  assert.equal(ls.labtoolsFilterLabelPresets(laser, 'nonexistent-sku').length, 0);
});

test('preset JSON export/import round-trip and snippet generation', () => {
  const sample = ls.LABTOOLS_LABEL_PRESETS.presets[0];
  const json = ls.labtoolsLabelPresetsToJson([sample]);
  const parsed = ls.labtoolsParseLabelPresetsJson(json);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.presets.length, 1);
  assert.equal(parsed.presets[0].sku, '9125-0170');

  const badJson = ls.labtoolsParseLabelPresetsJson('{not valid');
  assert.equal(badJson.presets.length, 0);
  assert.ok(badJson.errors.length > 0);

  const snippet = ls.labtoolsLabelPresetSnippet(sample);
  assert.match(snippet, /id:\s*"labtools-9125-0170"/);
  assert.match(snippet, /leftMargin:\s*0\.77,/);
});

test('labtoolsPdfSafeText maps typographic symbols and strips unencodable chars', () => {
  assert.equal(ls.labtoolsPdfSafeText('1.28″ × 0.5′ → 5 µL ≤ 10 − 2'), '1.28" × 0.5\' -> 5 µL <= 10 - 2');
  assert.equal(ls.labtoolsPdfSafeText('Sample 🧪 OK'), 'Sample ? OK');
});

// ── Placement plan, summary & used-cells memory ──────────────────────────────

test('labtoolsPlacementPlan, summary, toggle, and usedCellsAfterPrint', () => {
  const plan = ls.labtoolsPlacementPlan({ cellsPerSheet: 20, labelCount: 12, startAt: 4, used: [] });
  assert.equal(plan.sheetCount, 1);
  assert.equal(plan.labelCells.length, 12);
  assert.equal(plan.labelCells[0], 4);
  assert.equal(plan.labelCells[11], 15);
  assert.equal(plan.cells[0], 'past');
  assert.equal(plan.cells[4], 'use');
  assert.equal(plan.cells[16], 'available');
  assert.equal(ls.labtoolsPlacementSummary(plan), '12 labels → sheet 1 cells 5–16');

  // After printing, cells 0..15 are occupied on sheet 1
  const after = ls.labtoolsUsedCellsAfterPrint(plan);
  assert.equal(after.length, 16);
  assert.equal(after[0], 0);
  assert.equal(after[15], 15);

  // Full sheet returns [] (next print starts fresh)
  const full = ls.labtoolsPlacementPlan({ cellsPerSheet: 4, labelCount: 4, startAt: 0, used: [] });
  assert.deepEqual([...ls.labtoolsUsedCellsAfterPrint(full)], []);

  // Multi-sheet with skipped cell
  const multi = ls.labtoolsPlacementPlan({ cellsPerSheet: 4, labelCount: 5, startAt: 1, used: [2] });
  assert.equal(multi.sheetCount, 2);
  assert.deepEqual([...multi.labelCells], [1, 3, 4, 5, 6]);
  assert.equal(ls.labtoolsPlacementSummary(multi), '5 labels → sheet 1 cells 2–4 · sheet 2 cells 1–3');
  assert.deepEqual([...ls.labtoolsUsedCellsAfterPrint(multi)], [0, 1, 2]);

  // Toggle used cell
  const toggled = ls.labtoolsToggleUsedCell([2, 5], 3);
  assert.deepEqual([...toggled], [2, 3, 5]);
  assert.deepEqual([...ls.labtoolsToggleUsedCell(toggled, 3)], [2, 5]);
});

// ── Storage migration & sheet memory ─────────────────────────────────────────

test('user presets migrate from legacy thermal-to-laser key and upsert/clear cleanly', () => {
  const storage = makeLocalStorage();
  storage.setItem('labtools:thermal-to-laser:user-presets:v1', JSON.stringify([{
    id: 'user-old-1', name: 'Old Sheet', pageWidth: 8.5, pageHeight: 11,
    topMargin: 0.5, sideMargin: 0.5, horizontalPitch: 2, verticalPitch: 1,
    labelWidth: 1.5, labelHeight: 0.75, columns: 3, rows: 8,
  }]));
  const { ctx } = loadLabelSheetEnv({ localStorage: storage });
  const loaded = ctx.labtoolsLoadUserLabelPresets();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].leftMargin, 0.5);
  assert.equal(loaded[0].mode, 'laser-sheet');
  assert.ok(storage.getItem('labtools:label-presets:user:v1'), 'migrated to new key');

  const added = ctx.labtoolsUpsertUserLabelPreset({
    name: 'Custom Thermal', mode: 'thermal', labelWidth: 1.5, labelHeight: 0.5,
  });
  assert.match(added.id, /^user-custom-thermal-/);
  assert.equal(ctx.labtoolsLabelPresetCatalog({ mode: 'thermal' }).user.length, 1);

  // Mode-scoped clear: clearing laser-sheet preserves thermal presets and removes legacy key
  ctx.labtoolsClearUserLabelPresets({ mode: 'laser-sheet' });
  assert.equal(ctx.labtoolsLabelPresetCatalog({ mode: 'laser-sheet' }).user.length, 0);
  assert.equal(ctx.labtoolsLabelPresetCatalog({ mode: 'thermal' }).user.length, 1);
  assert.equal(storage.getItem('labtools:thermal-to-laser:user-presets:v1'), null);

  // Re-add a laser-sheet preset, then clear only thermal
  ctx.labtoolsUpsertUserLabelPreset({
    name: 'Laser Again', mode: 'laser-sheet',
    pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, leftMargin: 0.5,
    horizontalPitch: 2, verticalPitch: 1, labelWidth: 1.5, labelHeight: 0.75, columns: 3, rows: 8,
  });
  ctx.labtoolsClearUserLabelPresets({ mode: 'thermal' });
  assert.equal(ctx.labtoolsLabelPresetCatalog({ mode: 'thermal' }).user.length, 0);
  assert.equal(ctx.labtoolsLabelPresetCatalog({ mode: 'laser-sheet' }).user.length, 1);

  ctx.labtoolsClearUserLabelPresets();
  assert.equal(ctx.labtoolsLoadUserLabelPresets().length, 0);
});

test('labtoolsSheetMemory stores and clears used cells per preset key', () => {
  const { ctx } = loadLabelSheetEnv();
  assert.equal(ctx.labtoolsSheetMemory.remember(), true);
  ctx.labtoolsSheetMemory.setRemember(false);
  assert.equal(ctx.labtoolsSheetMemory.remember(), false);
  ctx.labtoolsSheetMemory.set('labtools-9125-0170', [3, 0, 1, 1]);
  assert.deepEqual([...ctx.labtoolsSheetMemory.get('labtools-9125-0170').used], [0, 1, 3]);
  ctx.labtoolsSheetMemory.clear('labtools-9125-0170');
  assert.equal(ctx.labtoolsSheetMemory.get('labtools-9125-0170'), null);
});

test('sheet cell clicks: tap mode reversed by Shift; start on sheet 1; past cells; toggle; tap mode stored', () => {
  const { ctx } = loadLabelSheetEnv();
  assert.equal(ctx.labtoolsSheetCellAction('start', false), 'start');
  assert.equal(ctx.labtoolsSheetCellAction('start', true), 'used');
  assert.equal(ctx.labtoolsSheetCellAction('used', false), 'used');
  assert.equal(ctx.labtoolsSheetCellAction('used', true), 'start');
  assert.equal(ctx.labtoolsSheetCellAction('bogus', false), 'start');

  const plan = ctx.labtoolsPlacementPlan({ cellsPerSheet: 10, labelCount: 4, startAt: 2, used: [4] });
  const placement = { startAt: 2, used: [4] };
  const start = ctx.labtoolsApplySheetCellClick(placement, plan, 6, 'start');
  assert.deepEqual({ startAt: start.startAt, used: [...start.used] }, { startAt: 6, used: [4] });
  assert.match(ctx.labtoolsApplySheetCellClick(placement, plan, 12, 'start').error, /sheet 1 \(cells 1–10\)/);
  assert.match(ctx.labtoolsApplySheetCellClick(placement, plan, 1, 'used').error, /before the start cell/);
  const on = ctx.labtoolsApplySheetCellClick(placement, plan, 7, 'used');
  assert.deepEqual({ startAt: on.startAt, used: [...on.used] }, { startAt: 2, used: [4, 7] });
  assert.deepEqual([...ctx.labtoolsApplySheetCellClick(placement, plan, 4, 'used').used], []);
  assert.deepEqual(placement, { startAt: 2, used: [4] }, 'input not mutated');

  assert.equal(ctx.labtoolsSheetTapMode.get(), 'start');
  ctx.labtoolsSheetTapMode.set('used');
  assert.equal(ctx.labtoolsSheetTapMode.get(), 'used');
  ctx.labtoolsSheetTapMode.set('nonsense');
  assert.equal(ctx.labtoolsSheetTapMode.get(), 'start');
  assert.match(ctx.labtoolsSheetTapHelp('start'), /^Click a cell to start there/);
  assert.match(ctx.labtoolsSheetTapHelp('used'), /^Click a cell to mark it used/);
});

// ── label-generator-core.js ──────────────────────────────────────────────────

test('lgParseCsv handles BOM, quotes, escaped quotes, delimiters and header modes', () => {
  const csv = '\uFEFFSample ID,Name,Notes\r\nS1,"Wild, Type","Contains ""quote""\nand newline"\r\nS2,Mutant,OK';
  const parsed = lg.lgParseCsv(csv);
  assert.equal(parsed.delimiter, ',');
  assert.equal(parsed.header, true);
  assert.deepEqual([...parsed.headers], ['Sample ID', 'Name', 'Notes']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0][1], 'Wild, Type');
  assert.equal(parsed.rows[0][2], 'Contains "quote"\nand newline');

  const tsv = 'A\tB\n10\t20\n30\t40';
  const parsedTsv = lg.lgParseCsv(tsv);
  assert.equal(parsedTsv.delimiter, '\t');
  assert.equal(parsedTsv.rows.length, 2);

  // Numeric-only first row auto-detects as no header
  const noHead = lg.lgParseCsv('100,200\n300,400');
  assert.equal(noHead.header, false);
  assert.deepEqual([...noHead.headers], ['Col 1', 'Col 2']);
  assert.equal(noHead.rows.length, 2);

  // Explicit header=false keeps first row as data
  const forcedNoHead = lg.lgParseCsv('ID,Name\nS1,A', { header: false });
  assert.equal(forcedNoHead.header, false);
  assert.equal(forcedNoHead.rows.length, 2);

  // Unquoted inch marks (") inside cells do not enter quoted mode
  const inchCsv = 'Sample,Sheet,Notes\nS1,CryoClear 1.28x0.5",OK\nS2,CryoBaby 2.625x1.0",Fine';
  const inchStandalone = lg.lgParseCsv(inchCsv);
  assert.equal(inchStandalone.rows.length, 2);
  assert.equal(inchStandalone.rows[0][1], 'CryoClear 1.28x0.5"');
  assert.equal(inchStandalone.rows[1][1], 'CryoBaby 2.625x1.0"');

  // Same check when labtoolsParseCsv from labtools-common.js is in scope
  const ctxWithCommon = loadBrowserJs('assets/js/labtools-common.js');
  vm.runInContext(readFileSync(join(ROOT, 'tools/label-generator/label-generator-core.js'), 'utf8'), ctxWithCommon);
  const inchShared = ctxWithCommon.lgParseCsv(inchCsv);
  assert.equal(inchShared.rows.length, 2);
  assert.equal(inchShared.rows[0][1], 'CryoClear 1.28x0.5"');
  assert.equal(inchShared.rows[1][1], 'CryoBaby 2.625x1.0"');
});

test('lgGridForLabel, lgRemapFields, and lgOverlapIds', () => {
  assert.deepEqual({ ...lg.lgGridForLabel(1.5, 0.25) }, { cols: 12, rows: 3 });
  assert.deepEqual({ ...lg.lgGridForLabel(1.28, 0.5) }, { cols: 8, rows: 3 });
  assert.deepEqual({ ...lg.lgGridForLabel(1.5, 0.75) }, { cols: 6, rows: 4 });
  assert.deepEqual({ ...lg.lgGridForLabel(1.0, 0.75) }, { cols: 5, rows: 4 });
  assert.deepEqual({ ...lg.lgGridForLabel(0.5, 1.0) }, { cols: 4, rows: 5 });

  const fields = [
    { id: 'a', colStart: 1, rowStart: 1, colEnd: 5, rowEnd: 4 },
    { id: 'b', colStart: 5, rowStart: 1, colEnd: 9, rowEnd: 4 },
  ];
  assert.deepEqual([...lg.lgOverlapIds(fields)], [], 'touching edges do not overlap');
  lg.lgRemapFields(fields, { cols: 8, rows: 3 }, { cols: 4, rows: 4 });
  assert.equal(fields[0].colStart, 1);
  assert.equal(fields[0].colEnd, 3);
  assert.equal(fields[1].colStart, 3);
  assert.equal(fields[1].colEnd, 5);

  const overlapping = [
    { id: 'x', colStart: 1, rowStart: 1, colEnd: 4, rowEnd: 3 },
    { id: 'y', colStart: 3, rowStart: 2, colEnd: 6, rowEnd: 4 },
  ];
  assert.deepEqual([...lg.lgOverlapIds(overlapping)].sort(), ['x', 'y']);
});

test('lgSanitizeTemplate migrates v1 datamatrix fields to v2 barcode fields', () => {
  const v1 = JSON.stringify({
    version: 1,
    grid: { cols: 8, rows: 3 },
    fields: [
      { type: 'datamatrix', label: 'DM', sourceColumn: 0, colStart: 1, rowStart: 1, colEnd: 4, rowEnd: 4 },
      { type: 'csvText', label: 'ID', sourceColumn: 1, colStart: 4, rowStart: 1, colEnd: 9, rowEnd: 2 },
    ],
  });
  const clean = lg.lgSanitizeTemplate(v1);
  assert.ok(clean);
  assert.equal(clean.version, 2);
  assert.equal(clean.fields.length, 2);
  assert.equal(clean.fields[0].type, 'barcode');
  assert.equal(clean.fields[0].symbology, 'datamatrix');
  assert.equal(lg.lgSanitizeTemplate('not-json'), null);
  assert.equal(lg.lgSanitizeTemplate({ version: 99, fields: [] }), null);
});

test('lgExpandCopies repeats rows by fixed count or CSV column', () => {
  const rows = [['S1', '2'], ['S2', '0'], ['S3', 'bad']];
  const fixed = lg.lgExpandCopies(rows, 3, '');
  assert.equal(fixed.rows.length, 9);
  assert.deepEqual([...fixed.sourceIndex], [0, 0, 0, 1, 1, 1, 2, 2, 2]);

  const byCol = lg.lgExpandCopies(rows, 1, 1);
  // S1 -> 2, S2 -> 0 (skipped), S3 -> fallback 1
  assert.equal(byCol.rows.length, 3);
  assert.deepEqual(Array.from(byCol.rows, (r) => r[0]), ['S1', 'S1', 'S3']);
});

test('lgRowsFromSampleList and lgRowsFromPlateLayout convert Workbench payloads', () => {
  const sl = lg.lgRowsFromSampleList({
    samples: [
      { name: 'RNA-1', conc: 120.5, unit: 'ng/µL', a260_280: 2.01, a260_230: 2.15 },
      { name: 'RNA-2', conc: null, unit: 'ng/µL' },
    ],
  });
  assert.deepEqual([...sl.headers], ['Name', 'Concentration', 'Unit', 'A260/280', 'A260/230']);
  assert.equal(sl.rows.length, 2);
  assert.equal(sl.rows[0][0], 'RNA-1');
  assert.equal(sl.rows[1][1], '');

  const pl = lg.lgRowsFromPlateLayout({
    plates: [{
      name: 'Plate 1', plateType: '96',
      assignments: {
        B2: { group: 'g2', sample: 'S2' },
        A10: { group: 'g1', sample: 'S10' },
        A2: { group: 'g1', sample: 'S1' },
      },
    }],
    fields: [{ key: 'group', name: 'Group' }, { key: 'sample', name: 'Sample' }],
    categoriesByField: { group: [{ id: 'g1', name: 'Control' }, { id: 'g2', name: 'Treated' }] },
  });
  assert.deepEqual([...pl.headers], ['Plate', 'Well', 'Group', 'Sample']);
  // Sorted by well order: A2, A10, B2
  assert.deepEqual(Array.from(pl.rows, (r) => r[1]), ['A2', 'A10', 'B2']);
  assert.equal(pl.rows[0][2], 'Control');
  assert.equal(pl.rows[2][2], 'Treated');
});

test('lgBarcodeIssues flags blank values, long strings, and non-ASCII Code 128', () => {
  const fields = [
    { type: 'barcode', symbology: 'code128', label: 'Code 128', sourceColumn: 0 },
    { type: 'barcode', symbology: 'qrcode', label: 'QR', sourceColumn: 1 },
  ];
  const rows = [
    ['', 'OK'],
    ['5 µM', 'x'.repeat(130)],
  ];
  const issues = lg.lgBarcodeIssues(fields, rows);
  assert.equal(issues.length, 3);
  assert.ok(issues.some((i) => i.severity === 'danger' && /blank/i.test(i.message)));
  assert.ok(issues.some((i) => i.severity === 'danger' && /ASCII/i.test(i.message)));
  assert.ok(issues.some((i) => i.severity === 'warn' && /long/i.test(i.message)));
  assert.match(lg.lgIssueSummary(issues), /Row 1/);
});
