/**
 * Unit tests for tools/microplate-layout-planner/planner-core.js — the pure
 * planner logic (Workbench contract, CSV, fills, undo history, trims).
 * The page itself is covered by tests/e2e/planner.test.mjs.
 * Run: node --test tests/unit/
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-common.js');
for (const f of ['assets/js/labtools-plate.js', 'assets/js/labtools-chart.js', 'tools/microplate-layout-planner/planner-core.js']) {
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const C = ctx.window.mpCore;
const plain = (v) => JSON.parse(JSON.stringify(v));
const eq = (a, b, msg) => (msg === undefined ? assert.deepEqual(plain(a), plain(b)) : assert.deepEqual(plain(a), plain(b), msg));
const fixture = (name) => JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', name), 'utf8'));
const toCsv = (state) => ctx.labtoolsToCsv(C.csvRows(state), { eol: '\n' });

test('core: exactly one global (mpCore), frozen', () => {
  assert.ok(C, 'mpCore exported');
  assert.ok(Object.isFrozen(C));
  for (const internal of ['serializeState', 'trimPlate_', 'palette', 'unguard']) {
    assert.equal(typeof ctx.window[internal], 'undefined', internal);
  }
});

test('fromPayload → serialize is an identity for both fixtures', () => {
  for (const name of ['plate-layout-96.json', 'plate-layout-8plate.json']) {
    const data = fixture(name);
    eq(C.serialize(C.fromPayload(data)), data, name);
  }
});

test('serialize: default state carries the contract field/category ids', () => {
  const out = C.serialize(C.defaultState());
  eq(out.fields.map((f) => [f.id, f.key, f.kind]), [['group', 'group', 'category'], ['sample', 'sample', 'text'], ['gene', 'gene', 'text']]);
  eq(out.categoriesByField.group.map((c) => c.id), ['c1', 'c2']);
  eq(out.plates, [{ name: 'Plate 1', plateType: '96', cutCorners: ['top-left'], assignments: {} }]);
});

test('fromPayload: pointers point at valid fields; missing pieces get safe defaults', () => {
  const s = C.fromPayload(fixture('plate-layout-96.json'));
  assert.equal(s.colorFieldId, 'group');
  assert.equal(s.labelFieldId, 'group');
  assert.equal(s.activeFieldId, 'group');
  assert.equal(s.activeCatByField.group, 'c1');
  assert.equal(s.activePlateId, s.plates[0].id);
  // No fields → defaults, but the plates are kept (old apply reseeded and lost them).
  const s2 = C.fromPayload({ plates: [{ name: 'X', plateType: '384', cutCorners: ['top-right', 'bogus'], assignments: { P24: { group: 'c1' }, Q1: { group: 'c1' } } }] });
  assert.equal(s2.plates[0].name, 'X');
  assert.equal(s2.plates[0].plateType, '384');
  eq(s2.plates[0].cutCorners, ['top-right']);
  eq(Object.keys(s2.plates[0].assignments), ['P24'], 'out-of-plate well Q1 trimmed');
  assert.equal(s2.fields.length, 3);
  // Empty payload → one default plate.
  assert.equal(C.fromPayload({}).plates.length, 1);
});

test('session round-trip keeps the active plate and pointers', () => {
  const s = C.fromPayload(fixture('plate-layout-8plate.json'));
  s.activePlateId = s.plates[3].id;
  s.labelFieldId = 'sample';
  const back = C.fromSession(plain(C.toSession(s)));
  assert.equal(back.plates.findIndex((p) => p.id === back.activePlateId), 3);
  assert.equal(back.labelFieldId, 'sample');
  eq(C.serialize(back), C.serialize(s));
  assert.equal(C.fromSession(null), null);
});

test('csvRows: header and file names are unchanged', () => {
  const s = C.defaultState();
  eq(C.csvRows(s)[0], ['plate_type', 'row', 'column', 'well', 'group', 'sample', 'gene', 'group_color']);
  assert.equal(C.csvRows(s).length, 97);
  assert.equal(C.exportFileName(s, 'csv'), 'microplate-layout-planner-96-well.csv');
  C.addPlate(s, '384');
  eq(C.csvRows(s)[0], ['plate_type', 'plate', 'row', 'column', 'well', 'group', 'sample', 'gene', 'group_color']);
  assert.equal(C.csvRows(s).length, 1 + 96 + 384);
  assert.equal(C.exportFileName(s, 'png'), 'microplate-layout-planner-2-plates.png');
});

test('CSV export → import round-trips the layout (multi-plate)', () => {
  const s = C.fromPayload(fixture('plate-layout-8plate.json'));
  const r = C.importCsv(toCsv(s), s);
  assert.ok(r.ok, String(r.error));
  assert.equal(r.plates, 8);
  const a = C.serialize(s);
  const b = C.serialize(r.state);
  eq(b.plates.map((p) => [p.name, p.plateType, Object.keys(p.assignments).length]), a.plates.map((p) => [p.name, p.plateType, Object.keys(p.assignments).length]));
  // Category ids may be renumbered on import, but names/colors per well round-trip.
  const named = (st, payload) => payload.plates.map((p) => Object.fromEntries(Object.entries(p.assignments).map(([w, rec]) => [w, {
    group: C.displayValue(st, 'group', rec.group), sample: rec.sample || '', gene: rec.gene || '', // CSV can't tell '' from missing
  }])));
  eq(named(r.state, b), named(s, a));
});

test('CSV import: multi-line quoted fields, formula guard stripped, corners kept', () => {
  const s = C.defaultState();
  s.plates[0].cutCorners = ['bottom-right'];
  C.assign(s, 'p1', ['A1'], 'sample', 'Line 1\nLine 2, "quoted"');
  C.assign(s, 'p1', ['A2'], 'sample', '-ctrl');
  C.assign(s, 'p1', ['A2'], 'group', 'c2');
  const csv = toCsv(s);
  assert.match(csv, /"Line 1\nLine 2, ""quoted"""/);
  assert.match(csv, /'-ctrl/, 'export guards text that starts with -');
  const r = C.importCsv(csv, s);
  assert.ok(r.ok, String(r.error));
  const p = r.state.plates[0];
  assert.equal(p.assignments.A1.sample, 'Line 1\nLine 2, "quoted"');
  assert.equal(p.assignments.A2.sample, '-ctrl', 'guard undone on import');
  eq(p.cutCorners, ['bottom-right'], 'import keeps the corner marks');
  assert.equal(C.displayValue(r.state, 'group', p.assignments.A2.group), 'Treatment');
  assert.equal(r.state.categoriesByField.group[0].color, s.categoriesByField.group[1].color);
});

test('CSV import: legacy single-plate export, errors', () => {
  const legacy = 'row,column,well,group,group_abbreviation,sample\r\nA,1,A1,Ctrl,CT,S1\r\nA,2,A2,Drug,DR,S2\r\n';
  const r = C.importCsv(legacy, null);
  assert.ok(r.ok);
  eq(r.state.fields.map((f) => [f.key, f.kind, f.name]), [['group', 'category', 'Group'], ['sample', 'text', 'Sample ID']]);
  eq(r.state.categoriesByField.group.map((c) => [c.id, c.name]), [['c1', 'Ctrl'], ['c2', 'Drug']]);
  eq(r.state.plates[0].cutCorners, ['top-left']);
  assert.equal(C.importCsv('well\nA1', null).ok, false);
  assert.match(C.importCsv('a,b\n1,2', null).error, /well/);
  assert.match(C.importCsv('', null).error, /no data/);
  assert.match(C.importCsv('well,group\nfoo,x', null).error, /No wells/);
});

test('assign / clear / copy / paste', () => {
  const s = C.defaultState();
  assert.equal(C.assign(s, 'p1', ['A1', 'a2', 'B1', 'Z99'], 'group', 'c1'), 3);
  assert.equal(C.assign(s, 'p1', ['A1'], 'group', 'c1'), 0, 'no-op when unchanged');
  C.assign(s, 'p1', ['A1'], 'sample', 'S1');
  assert.equal(C.clearWells(s, 'p1', ['A1'], 'sample'), 1);
  eq(s.plates[0].assignments.A1, { group: 'c1' });
  const clip = C.copyWells(s, 'p1', ['A1', 'A2', 'B1']);
  eq(clip.cells.map((c) => [c.dr, c.dc]), [[0, 0], [0, 1], [1, 0]]);
  const res = C.pasteWells(s, 'p1', clip, 'H12');
  eq(res.pasted, ['H12']);
  assert.equal(res.skipped, 2);
  assert.equal(C.clearWells(s, 'p1', ['A1', 'A2', 'B1', 'H12']), 4);
  eq(s.plates[0].assignments, {});
});

test('pasteWells drops deleted fields and deleted category IDs', () => {
  const s = C.defaultState();
  const f = C.addField(s, 'Dose', 'text');
  C.assign(s, 'p1', ['A1'], 'group', 'c2');
  C.assign(s, 'p1', ['A1'], 'sample', 'S1');
  C.assign(s, 'p1', ['A1'], f.id, '10');
  C.assign(s, 'p1', ['A2'], 'group', 'c2');
  C.assign(s, 'p1', ['B2'], 'sample', 'Existing');
  const clip = C.copyWells(s, 'p1', ['A1', 'A2']);
  C.deleteCategory(s, 'group', 'c2');
  C.deleteField(s, f.id);
  const res = C.pasteWells(s, 'p1', clip, 'B1');
  eq(res.pasted, ['B1', 'B2']);
  eq(s.plates[0].assignments.B1, { sample: 'S1' });
  assert.equal(s.plates[0].assignments.B2, undefined, 'empty pasted record deletes target well');
});

test('replicate: ×3 across expands each column; ×2 down expands rows; edge skips', () => {
  const s = C.defaultState();
  C.assign(s, 'p1', ['A1'], 'sample', 'S1');
  C.assign(s, 'p1', ['A2'], 'sample', 'S2');
  const r = C.replicate(s, 'p1', ['A1', 'A2'], { factor: 3, direction: 'across' });
  eq(r.targets, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']);
  eq(['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((w) => s.plates[0].assignments[w].sample), ['S1', 'S1', 'S1', 'S2', 'S2', 'S2']);
  const d = C.replicate(s, 'p1', ['A1', 'A4'], { factor: 2, direction: 'down' });
  eq(d.targets, ['A1', 'A4', 'B1', 'B4']);
  assert.equal(s.plates[0].assignments.B4.sample, 'S2');
  const edge = C.replicate(s, 'p1', ['H12'], { factor: 4, direction: 'down' });
  assert.equal(edge.skipped, 3);
});

test('replicatePlan: dry run counts overwrites outside the selection and changes nothing', () => {
  const s = C.defaultState();
  C.assign(s, 'p1', ['A1'], 'sample', 'S1');
  C.assign(s, 'p1', ['A2'], 'sample', 'S2');
  C.assign(s, 'p1', ['A5'], 'sample', 'X');
  const before = C.snapshot(s);
  const plan = C.replicatePlan(s, 'p1', ['A1', 'A2'], { factor: 3, direction: 'across' });
  eq(plan.targets, ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']);
  assert.equal(plan.overwrites, 1, 'A5 holds data outside the selection; A2 is a source, not an overwrite');
  assert.equal(plan.skipped, 0);
  assert.equal(C.snapshot(s), before, 'plan does not mutate');
  eq(C.replicatePlan(s, 'p1', ['A11'], { factor: 4 }).skipped, 2);
  eq(C.replicatePlan(s, 'p1', [], { factor: 3 }).targets, []);
  assert.equal(C.replicate(s, 'p1', ['A1', 'A2'], { factor: 3 }).overwrites, 1);
});

test('seriesValues + seriesFill (numbered, dilution, category, direction)', () => {
  eq(C.seriesValues({ prefix: 'S', start: 1, step: 1 }, 3), ['S1', 'S2', 'S3']);
  eq(C.seriesValues({ start: 0.1, step: 0.2 }, 3), ['0.1', '0.3', '0.5']);
  eq(C.seriesValues({ start: 1000, step: 0.5 }, 4), ['1000', '1000.5', '1001', '1001.5']);
  eq(C.seriesValues({ mode: 'dilution', start: 100, factor: 2, suffix: ' µM' }, 4), ['100 µM', '50 µM', '25 µM', '12.5 µM']);
  eq(C.seriesValues({ prefix: 'S', start: 1, repeat: 3 }, 7), ['S1', 'S1', 'S1', 'S2', 'S2', 'S2', 'S3']);
  const s = C.defaultState();
  const wells = ['A1', 'A2', 'B1', 'B2'];
  const down = C.seriesFill(s, 'p1', wells, { fieldId: 'sample', prefix: 'S', start: 1, step: 1, direction: 'down' });
  eq(down.wells, ['A1', 'B1', 'A2', 'B2']);
  assert.equal(s.plates[0].assignments.B1.sample, 'S2');
  const cat = C.seriesFill(s, 'p1', ['A1', 'A2'], { fieldId: 'group', prefix: 'Dose ', start: 1, step: 1, direction: 'across' });
  assert.equal(cat.created, 2);
  eq(s.categoriesByField.group.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);
  assert.equal(C.displayValue(s, 'group', s.plates[0].assignments.A2.group), 'Dose 2');
  const again = C.seriesFill(s, 'p1', ['C1'], { fieldId: 'group', prefix: 'Dose ', start: 2 });
  assert.equal(again.created, 0, 'existing category reused by name');
});

test('plate type change trims out-of-plate wells (countOutside predicts it)', () => {
  const s = C.defaultState();
  C.assign(s, 'p1', ['A1', 'D6', 'E1', 'H12'], 'group', 'c1');
  assert.equal(C.countOutside(s.plates[0], '24'), 2);
  assert.equal(C.setPlateType(s, 'p1', '24'), 2);
  eq(Object.keys(s.plates[0].assignments).sort(), ['A1', 'D6']);
  assert.equal(C.setPlateType(s, 'p1', 'nope'), 0);
  assert.equal(s.plates[0].plateType, '24');
});

test('plates: add / duplicate / rename / remove / corners', () => {
  const s = C.defaultState();
  C.assign(s, 'p1', ['A1'], 'group', 'c2');
  const dup = C.duplicatePlate(s, 'p1');
  assert.equal(dup.name, 'Plate 1 copy');
  assert.equal(s.activePlateId, dup.id);
  eq(dup.assignments, { A1: { group: 'c2' } });
  dup.assignments.A1.group = 'c1';
  assert.equal(s.plates[0].assignments.A1.group, 'c2', 'deep copy');
  assert.equal(C.duplicatePlate(s, 'p1').name, 'Plate 1 copy 2');
  const added = C.addPlate(s);
  assert.equal(added.name, 'Plate 4');
  assert.ok(C.renamePlate(s, added.id, '  Ref  '));
  assert.equal(added.name, 'Ref');
  assert.equal(C.renamePlate(s, added.id, '   '), false);
  assert.ok(C.setCorner(s, 'p1', 'bottom-right', true));
  assert.ok(C.setCorner(s, 'p1', 'top-right', true));
  eq(s.plates[0].cutCorners, ['top-left', 'top-right', 'bottom-right'], 'canonical corner order');
  assert.ok(C.setCorner(s, 'p1', 'top-left', false));
  assert.ok(C.removePlate(s, added.id));
  while (s.plates.length > 1) C.removePlate(s, s.plates[1].id);
  assert.equal(C.removePlate(s, s.plates[0].id), false, 'last plate stays');
  assert.equal(C.cornerWell('96', 'bottom-right'), 'H12');
  assert.equal(C.cornerWell('1536', 'top-right'), 'A48');
  assert.equal(C.cornerWell('384', 'bottom-left'), 'P1');
});

test('fields + categories: add, usage counts, delete clears wells, last category field protected', () => {
  const s = C.defaultState();
  const f = C.addField(s, 'Dose (µM)', 'category');
  eq([f.id, f.key, f.kind], ['f1', 'dose_m', 'category']);
  assert.equal(C.uniqueFieldKey(s.fields, 'group'), 'group_2');
  assert.equal(C.uniqueFieldKey(s.fields, 'cell color'), 'cell_color_f');
  const cat = C.addCategory(s, f.id, '10');
  assert.equal(cat.id, 'c3', 'category ids continue c1…');
  C.assign(s, 'p1', ['A1', 'A2'], f.id, cat.id);
  C.assign(s, 'p1', ['A1'], 'group', 'c1');
  assert.equal(C.categoryUsage(s, f.id, cat.id), 2);
  assert.equal(C.deleteCategory(s, f.id, cat.id), 2);
  eq(s.plates[0].assignments, { A1: { group: 'c1' } });
  assert.equal(C.deleteField(s, f.id), 0);
  assert.equal(C.deleteField(s, 'group'), -1, 'last category field cannot be deleted');
  assert.ok(C.renameField(s, 'sample', 'Sample'));
  assert.ok(C.renameCategory(s, 'group', 'c1', 'Vehicle'));
  assert.ok(C.setCategoryColor(s, 'group', 'c1', '#abc'));
  assert.equal(C.setCategoryColor(s, 'group', 'c1', 'red'), false);
  assert.equal(C.deleteField(s, 'sample'), 0);
  eq(s.fields.map((x) => x.id), ['group', 'gene']);
});

test('legend counts per plate and in total', () => {
  const s = C.fromPayload(fixture('plate-layout-96.json'));
  C.duplicatePlate(s, s.plates[0].id);
  const rows = C.legend(s, 'group', s.plates[0]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].total, rows[0].count * 2);
  assert.equal(rows[0].index, 1);
  assert.ok(rows[0].total >= rows[0].count);
  assert.equal(rows.reduce((n, r) => n + r.total, 0), C.totalAssigned(s));
});

test('legacy name-keyed category values (plate-layout-8plate.json): colors, legend, CSV, delete', () => {
  const data = fixture('plate-layout-8plate.json');
  const s = C.fromPayload(data);
  eq(C.serialize(s), data, 'identity preserved');
  assert.equal(C.resolveCat(s, 'group', 'c1').name, 'Ctrl');
  assert.equal(C.resolveCat(s, 'group', 'Ctrl').id, 'c1');
  assert.equal(C.resolveCat(s, 'group', 'NTC'), null);
  assert.equal(C.colorForWell(s, s.plates[0], 'A1'), '#5c8dff');
  const rows = C.legend(s, 'group', s.plates[0]);
  assert.ok(rows.length >= 13);
  assert.ok(rows[0].count > 0, 'Ctrl count on plate 1 > 0');
  assert.ok(rows[0].total > rows[0].count, 'Ctrl total across 8 plates > plate 1 count');
  const csv = C.csvRows(s);
  const a1Row = csv.find((r) => r[0] === '96' && r[1] === 'Plate 1' && r[4] === 'A1');
  assert.equal(a1Row[a1Row.length - 1], '#5c8dff');
  const ctrlTotal = rows[0].total;
  assert.equal(C.categoryUsage(s, 'group', 'c1'), ctrlTotal);
  assert.equal(C.deleteCategory(s, 'group', 'c1'), ctrlTotal);
  assert.equal(s.plates[0].assignments.A1.group, undefined);
});

test('wellTable lists assigned wells row-major with display names', () => {
  const s = C.defaultState();
  C.assign(s, 'p1', ['B1', 'A2'], 'group', 'c2');
  C.assign(s, 'p1', ['A2'], 'sample', 'S9');
  const t = C.wellTable(s, s.plates[0]);
  eq(t.columns, ['Group', 'Sample ID', 'Gene']);
  eq(t.rows, [{ well: 'A2', cells: ['Treatment', 'S9', ''] }, { well: 'B1', cells: ['Treatment', '', ''] }]);
});

test('history: undo/redo, redo cleared on push, ~50-step limit', () => {
  const h = C.createHistory(3);
  assert.equal(h.canUndo, false);
  h.push('s0', 'a'); h.push('s1', 'b');
  const u = h.undo('s2');
  assert.equal(u.snapshot, 's1');
  assert.equal(h.redoLabel, 'b');
  assert.equal(h.redo('s1').snapshot, 's2');
  h.undo('s2');
  h.push('s1x', 'c');
  assert.equal(h.canRedo, false, 'new change clears redo');
  h.push('s3', 'd'); h.push('s4', 'e');
  assert.equal(h.size, 3, 'limit enforced');
  assert.equal(C.HISTORY_LIMIT, 50);
  // snapshot/restore round-trips the whole state
  const s = C.fromPayload(fixture('plate-layout-96.json'));
  eq(C.serialize(C.restoreSnapshot(C.snapshot(s))), C.serialize(s));
});

test('geometry: frame polygon, label modes, initials', () => {
  eq(C.framePoints(100, 50, 10, ['top-left']), [[10, 0], [100, 0], [100, 50], [0, 50], [0, 10]]);
  eq(C.framePoints(100, 50, 10, []), [[0, 0], [100, 0], [100, 50], [0, 50]]);
  assert.equal(C.labelMode(45), 'rich');
  assert.equal(C.labelMode(30), 'compact');
  assert.equal(C.labelMode(10), 'color');
  assert.equal(C.groupInitials('Treatment A'), 'TA');
  assert.equal(C.groupInitials('Control'), 'CO');
  assert.ok(C.cutSizePx(500, 330, 4) > 0);
});

test('shared contrast helper handles 3-digit hex (old planner bug)', () => {
  // The planner now uses labtoolsContrastText; #ff0 is light → black text, #00f dark → white.
  assert.equal(ctx.labtoolsContrastText('#ff0'), '#000000');
  assert.equal(ctx.labtoolsContrastText('#00f'), '#ffffff');
});
