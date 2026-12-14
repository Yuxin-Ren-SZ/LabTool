/**
 * Unit tests for tools/qpcr-plate-planner/qpp-core.js (`qppCore`) and the
 * `?wbLoad` deep link / `saveItem` additions to labtoolsWireWorkbench.
 *
 * The parity tests reproduce tests/fixtures/qpcr-layout-neuronal-8plate.csv
 * (written by dev's scripts/gen-qpcr-layout.mjs) well-for-well: once through
 * the ported packPlates with the generator's exact configuration, and once
 * through the tool's whole pipeline (plan(params)) from UI-shaped params.
 *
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
const ctx = loadBrowserJs('assets/js/labtools-chart.js');
vm.runInContext(readFileSync(join(ROOT, 'tools/qpcr-plate-planner/qpp-core.js'), 'utf8'), ctx,
  { filename: 'qpp-core.js' });
const C = ctx.window.qppCore;
const types = loadBrowserJs('assets/js/labtools-types.js', ['DATA_TYPES']);

// vm values carry the sandbox's prototypes; normalise before deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── gen-qpcr-layout.mjs configuration, mirrored ──────────────────────────────
const SAMPLES = [
  'Ctrl',
  'T1_TP1', 'T1_TP2', 'T1_TP3',
  'T2_TP1', 'T2_TP2', 'T2_TP3',
  'T3_TP1', 'T3_TP2', 'T3_TP3',
  'T4_TP1', 'T4_TP2', 'T4_TP3',
];
const REF = (name) => ({ name, role: 'reference' });
const TGT = (name) => ({ name, role: 'target' });
const PLATES = [
  { name: 'Plate 1', bands: [REF('HPRT1'), TGT('MAP2'),    TGT('GFAP')] },
  { name: 'Plate 2', bands: [REF('HPRT1'), TGT('SLC17A7'), TGT('SLC32A1')] },
  { name: 'Plate 3', bands: [REF('HPRT1'), TGT('PAX6'),    TGT('SOX2')] },
  { name: 'Plate 4', bands: [REF('HPRT1'), TGT('OLIG2'),   TGT('STX1A')] },
  { name: 'Plate 5', bands: [REF('HPRT1'), TGT('KCNMA1'),  TGT('KCNN2')] },
  { name: 'Plate 6', bands: [REF('HPRT1'), TGT('HCN1'),    TGT('PVALB')] },
  { name: 'Plate 7', bands: [REF('HPRT1'), TGT('SST'),     null] },
  { name: 'Ref',     bands: [REF('HPRT1'), REF('ACTB'),    REF('GAPDH')] },
];
const GENE_COLOR = {
  HPRT1: '#1f5fbf', ACTB: '#2f8f8f', GAPDH: '#4a4ab0',
  MAP2: '#c0392b', GFAP: '#e67e22', SLC17A7: '#16a085', SLC32A1: '#27ae60',
  PAX6: '#8e44ad', SOX2: '#9b59b6', OLIG2: '#d35400', STX1A: '#c0399b',
  KCNMA1: '#2c7fb8', KCNN2: '#41b6c4', HCN1: '#7fcdbb', PVALB: '#b8860b',
  SST: '#a0522d', NTC: '#9aa0a6',
};

function parseCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// Reference CSV → { plateName: { wellId: {gene,sample,content,color} } } (non-empty only)
function loadReferenceCsv() {
  const text = readFileSync(join(ROOT, 'tests/fixtures/qpcr-layout-neuronal-8plate.csv'), 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
  const h = parseCsvLine(lines[0]);
  const col = (n) => h.indexOf(n);
  const iPlate = col('plate'), iWell = col('well'), iGene = col('gene'),
    iSample = col('sample'), iContent = col('content'), iColor = col('gene_color');
  const byPlate = {};
  for (let i = 1; i < lines.length; i++) {
    const c = parseCsvLine(lines[i]);
    const plate = c[iPlate], well = c[iWell];
    const gene = c[iGene], sample = c[iSample], content = c[iContent], color = c[iColor];
    (byPlate[plate] = byPlate[plate] || {});
    if (!gene && !sample && !content) continue;   // empty well — no assignment
    byPlate[plate][well] = { gene, sample, content, color };
  }
  return byPlate;
}
const REFCSV = loadReferenceCsv();

function assertPlateMatches(plate, expected, label) {
  assert.ok(expected, 'CSV has plate ' + label);
  assert.deepEqual(plain(Object.keys(plate.assignments)).sort(), Object.keys(expected).sort(), 'assigned wells match for ' + label);
  Object.keys(expected).forEach((well) => {
    assert.deepEqual(plain(plate.assignments[well]), expected[well], label + ' ' + well);
  });
}

// ── Ported functions ─────────────────────────────────────────────────────────

test('core: exactly one global (qppCore), frozen', () => {
  assert.ok(C && Object.isFrozen(C));
  for (const fn of ['buildSamples', 'packPlates', 'toPlateLayout', 'planBands', 'plan', 'normalizeParams', 'pruneSkip']) {
    assert.equal(typeof C[fn], 'function', fn);
  }
});

test('parity: packPlates reproduces gen-qpcr-layout.mjs CSV well-for-well', () => {
  const packed = C.packPlates({
    plates: PLATES,
    samples: SAMPLES,
    replicates: 2,
    plateType: '96',
    ntc: true,
    referenceGenes: ['HPRT1'],
    colorForGene: (name) => GENE_COLOR[name],
  });
  assert.equal(packed.plates.length, PLATES.length);
  packed.plates.forEach((plate) => assertPlateMatches(plate, REFCSV[plate.name], plate.name));
  // 13 samples × 2 reps × 3 bands + 3 NTC pairs on full plates
  assert.equal(Object.keys(packed.plates[0].assignments).length, 13 * 2 * 3 + 3 * 2);
  assert.equal(Object.keys(packed.plates[6].assignments).length, 13 * 2 * 2 + 2 * 2);
});

test('parity: the tool pipeline (plan) reproduces all 8 fixture plates from UI params', () => {
  // The generator hand-placed a spare band on Plate 7 and put the extra
  // references on a separate "Ref" plate. planBands fills bands in list order,
  // so the same plates come from two plans: the 14-gene target panel
  // (Plates 1–7) and the reference panel (the "Ref" plate).
  const sampleFactor = [{ name: 'Sample', values: SAMPLES.join(', ') }];
  const opts = { replicates: 2, bandsPerPlate: 3, ntc: true, plateType: '96' };
  const colorForGene = (name) => GENE_COLOR[name];
  const targets = C.plan({
    ...opts,
    factors: sampleFactor,
    genes: [REF('HPRT1')].concat(['MAP2', 'GFAP', 'SLC17A7', 'SLC32A1', 'PAX6', 'SOX2', 'OLIG2', 'STX1A',
      'KCNMA1', 'KCNN2', 'HCN1', 'PVALB', 'SST'].map(TGT)),
  }, { colorForGene });
  assert.equal(targets.ok, true, JSON.stringify(targets.error));
  assert.equal(targets.anchor, 'HPRT1');
  assert.equal(targets.packed.plates.length, 7);
  targets.packed.plates.forEach((plate) => assertPlateMatches(plate, REFCSV[plate.name], plate.name));

  const refs = C.plan({ ...opts, factors: sampleFactor, genes: [REF('HPRT1'), REF('ACTB'), REF('GAPDH')] }, { colorForGene });
  assert.equal(refs.packed.plates.length, 1);
  assertPlateMatches(refs.packed.plates[0], REFCSV.Ref, 'Ref');

  const used = targets.stats.wellsUsed + refs.stats.wellsUsed;
  assert.equal(used, Object.values(REFCSV).reduce((n, p) => n + Object.keys(p).length, 0));
  for (const r of [targets, refs]) {
    const check = types.validateWorkbenchType('plate-layout', r.layout);
    assert.equal(check.valid, true, check.errors.join('; '));
  }
});

test('buildSamples: cartesian product over multiple factors, skip exceptions', () => {
  const s = C.buildSamples([
    { name: 'Treatment', values: ['Ctrl', 'T1'] },
    { name: 'Timepoint', values: ['TP1', 'TP2', 'TP3'] },
  ]);
  assert.deepEqual(plain(s.map((x) => x.id)), ['Ctrl_TP1', 'Ctrl_TP2', 'Ctrl_TP3', 'T1_TP1', 'T1_TP2', 'T1_TP3']);
  assert.deepEqual(plain(s[3].parts), { Treatment: 'T1', Timepoint: 'TP1' });
  const one = C.buildSamples([{ name: 'Sample', values: ['A', 'B', 'C'] }], { skip: ['B'] });
  assert.deepEqual(plain(one.map((x) => x.id)), ['A', 'C']);
  assert.deepEqual(plain(C.buildSamples([])), []);
});

test('packPlates: enforces the reference anchor and band capacity', () => {
  assert.throws(() => C.packPlates({
    plates: [{ name: 'Bad', bands: [TGT('MAP2'), TGT('GFAP'), null] }],
    samples: ['S1'], referenceGenes: ['HPRT1'],
  }), /missing required reference gene "HPRT1"/);
  assert.throws(() => C.packPlates({
    plates: [{ name: 'P', bands: [REF('HPRT1'), null, null] }],
    samples: Array.from({ length: 15 }, (_, i) => 'S' + i), referenceGenes: ['HPRT1'],
  }), /exceed band capacity/);
});

test('toPlateLayout: gene is a coloured category, sample/content literal', () => {
  const layout = C.toPlateLayout(C.packPlates({
    plates: [{ name: 'P1', bands: [REF('HPRT1'), TGT('MAP2'), null] }],
    samples: ['Ctrl', 'T1'], referenceGenes: ['HPRT1'], colorForGene: (n) => GENE_COLOR[n],
  }));
  assert.deepEqual(plain(layout.fields.map((f) => f.id)), ['sample', 'gene', 'content']);
  assert.equal(layout.fields.find((f) => f.id === 'gene').kind, 'category');
  const hprt = layout.categoriesByField.gene.find((c) => c.name === 'HPRT1');
  assert.equal(hprt.color, GENE_COLOR.HPRT1);
  const a1 = layout.plates[0].assignments.A1;
  assert.deepEqual(plain(a1), { sample: 'Ctrl', gene: hprt.id, content: 'reference' });
  const ntc = layout.plates[0].assignments.H1;
  assert.equal(ntc.content, 'NTC');
  assert.equal(ntc.sample, undefined);
});

// ── Planning ─────────────────────────────────────────────────────────────────

test('planBands: anchor on band 0 of every plate, others in order, spare bands null', () => {
  const genes = [REF('HPRT1'), REF('GAPDH'), TGT('MAP2'), TGT('GFAP')];
  const plates = plain(C.planBands(genes, 3));
  assert.deepEqual(plates.map((p) => p.bands.map((b) => b && b.name)), [['HPRT1', 'GAPDH', 'MAP2'], ['HPRT1', 'GFAP', null]]);
  assert.deepEqual(plain(C.planBands(genes, 4)).map((p) => p.bands.map((b) => b && b.name)), [['HPRT1', 'GAPDH', 'MAP2', 'GFAP']]);
  assert.throws(() => C.planBands([TGT('MAP2')], 3), /reference/);
  assert.throws(() => C.planBands(genes, 1), /only the anchor/);
  assert.deepEqual(plain(C.planBands([REF('HPRT1')], 1)).map((p) => p.bands.length), [1]);
});

test('plan: default params give 3 samples × 4 genes on 2 plates with the anchor everywhere', () => {
  const r = C.plan(C.defaultParams());
  assert.equal(r.ok, true);
  assert.deepEqual(plain({ s: r.stats.samples, g: r.stats.genes, p: r.stats.plates, w: r.stats.wellsUsed, f: r.stats.wellsFree }),
    { s: 3, g: 4, p: 2, w: 40, f: 152 });
  const anchorId = r.layout.categoriesByField.gene.find((c) => c.name === 'HPRT1').id;
  r.layout.plates.forEach((p) => assert.ok(Object.values(p.assignments).some((a) => a.gene === anchorId), p.name));
  // Colours come from the --viz palette (LABTOOLS_PALETTE) in gene-list order.
  assert.equal(r.colors.HPRT1, ctx.LABTOOLS_PALETTE[0]);
  assert.equal(r.colors.GFAP, ctx.LABTOOLS_PALETTE[3]);
  // The anchor keeps its colour to itself; others cycle through the other nine.
  const many = Array.from({ length: 12 }, (_, i) => ({ name: 'G' + i, role: i === 2 ? 'reference' : 'target' }));
  const col = C.geneColors(many, ctx.LABTOOLS_PALETTE);
  assert.equal(col.G2, ctx.LABTOOLS_PALETTE[0]);
  assert.ok(Object.keys(col).filter((g) => g !== 'G2').every((g) => col[g] !== col.G2));
  assert.equal(col.G0, col.G10, 'cycle of 9');
  assert.deepEqual(plain(C.plateBands(r.packed.plates[1], 2, 3)), ['HPRT1', 'GFAP', null]);
  assert.match(C.suggestLabel(r, '2026-12-11'), /^qPCR Plan \(3s × 4g, 2 plates\) 2026-12-11$/);
  assert.deepEqual(plain(C.metadata(r)), { plateCount: 2, plateFormat: '96', wellCount: 40 });
});

test('plan: options change the geometry (replicates, NTC, bands)', () => {
  const base = C.defaultParams();
  const r1 = C.plan({ ...base, replicates: 1, bandsPerPlate: 6 });
  assert.equal(r1.ok, true);
  assert.equal(r1.stats.plates, 1);
  assert.equal(r1.packed.plates[0].assignments.A2.sample, 'S2');   // pair 1 starts one column in
  const r2 = C.plan({ ...base, ntc: false });
  assert.ok(!Object.values(r2.packed.plates[0].assignments).some((a) => a.content === 'NTC'));
  assert.equal(r2.stats.capacity, 16);
  assert.equal(C.plan(base).stats.capacity, 14);
});

test('plan: blocking problems come back as user-facing errors, never throws', () => {
  const base = C.defaultParams();
  const code = (p) => C.plan(p).error && C.plan(p).error.code;
  assert.equal(code({ ...base, genes: [] }), 'no-genes');
  assert.equal(code({ ...base, genes: [TGT('MAP2'), TGT('GFAP')] }), 'no-reference');
  assert.equal(code({ ...base, genes: [REF('HPRT1'), TGT('HPRT1')] }), 'duplicate-gene');
  assert.equal(code({ ...base, genes: [REF('HPRT1'), TGT('NTC')] }), 'reserved-gene');
  assert.equal(code({ ...base, factors: [{ name: 'S', values: ' , ' }] }), 'no-samples');
  assert.equal(code({ ...base, skip: { S1: true, S2: true, S3: true } }), 'all-skipped');
  const many = Array.from({ length: 15 }, (_, i) => 'S' + i).join(',');
  const cap = C.plan({ ...base, factors: [{ name: 'S', values: many }] });
  assert.equal(cap.error.code, 'capacity');
  assert.match(cap.error.message, /15 samples don’t fit.*14 samples.*turn off the NTC row/);
  assert.equal(C.plan({ ...base, factors: [{ name: 'S', values: many }], ntc: false }).ok, true);
  const cols = C.plan({ ...base, replicates: 3, bandsPerPlate: 3 });
  assert.equal(cols.error.code, 'columns');
  assert.match(cols.error.message, /need 18 columns.*at most 2 bands per plate/);
  // 4 replicates leave room for one band only: the advice is fewer replicates,
  // not a band count that would bounce between two errors.
  const rep4 = C.plan({ ...base, replicates: 4, bandsPerPlate: 3 });
  assert.equal(rep4.error.code, 'columns');
  assert.match(rep4.error.message, /need 24 columns.*use 3 or fewer replicates/);
  const rep4b1 = C.plan({ ...base, replicates: 4, bandsPerPlate: 1 });
  assert.equal(rep4b1.error.code, 'one-band');
  assert.match(rep4b1.error.message, /Use 3 or fewer replicates/);
  assert.match(C.plan({ ...base, bandsPerPlate: 1 }).error.message, /Use 2 to 3 bands/);
  assert.equal(code({ ...base, bandsPerPlate: 1 }), 'one-band');
  assert.equal(C.plan({ ...base, bandsPerPlate: 1, genes: [REF('HPRT1')] }).ok, true);
  for (const bad of [null, undefined, 'x', { factors: 'x', genes: 3 }]) assert.doesNotThrow(() => C.plan(bad));
});

test('normalizeParams: clamps options, accepts dev valuesRaw, keeps row ids', () => {
  const n = C.normalizeParams({
    factors: [{ name: 'T', valuesRaw: 'a, b', rowId: 'r1' }, null],
    genes: [{ name: 'X', role: 'weird' }],
    skip: ['a'], replicates: 9, bandsPerPlate: '0', ntc: 'yes', plateType: '384',
  });
  assert.deepEqual(plain(n), {
    factors: [{ name: 'T', values: 'a, b', rowId: 'r1' }],
    genes: [{ name: 'X', role: 'target' }],
    skip: { a: true }, replicates: 4, bandsPerPlate: 1, ntc: true, plateType: '96',
  });
});

test('parseValues / pruneSkip / anchorIndex / isDefault / factorFromSampleList', () => {
  assert.deepEqual(plain(C.parseValues(' A, B\nA ,, C ')), { values: ['A', 'B', 'C'], duplicates: ['A'] });
  const p = { ...C.defaultParams(), skip: { S2: true, OLD: true } };
  assert.deepEqual(plain(C.pruneSkip(p)), { S2: true }, 'stale skips are dropped');
  assert.equal(C.anchorIndex({ genes: [TGT('A'), { name: ' ', role: 'reference' }, REF('B')] }), 2);
  assert.equal(C.isDefault(C.defaultParams()), true);
  assert.equal(C.isDefault({ ...C.defaultParams(), ntc: false }), false);
  assert.deepEqual(plain(C.factorFromSampleList({ samples: [{ name: 'RNA 1' }, { name: '' }, { name: 'a,b' }] })),
    { name: 'Sample', values: 'RNA 1, a b' });
  assert.equal(C.factorFromSampleList({ samples: [] }), null);
});

test('prototype-named samples, combos and genes behave like any other name', () => {
  const base = C.defaultParams();
  const g = C.plan({ ...base, genes: [REF('HPRT1'), TGT('constructor'), TGT('toString')] });
  assert.equal(g.ok, true, JSON.stringify(g.error));
  assert.ok(g.colors.constructor && g.colors.toString && g.colors.constructor !== g.colors.toString);
  const sNames = C.plan({ ...base, factors: [{ name: 'Sample', values: 'S1, toString, constructor, __proto__, hasOwnProperty' }] });
  assert.deepEqual([sNames.ok, sNames.stats.combos, sNames.stats.samples], [true, 5, 5]);
  const skipped = C.plan({ ...base, factors: [{ name: 'Sample', values: 'S1, toString' }], skip: { toString: true } });
  assert.equal(skipped.stats.samples, 1);
  assert.equal(skipped.samples[0].id, 'S1');
  const n = C.normalizeParams({ skip: JSON.parse('{"__proto__": true, "constructor": true}') });
  assert.equal(C.isSkipped(n.skip, '__proto__'), true);
  assert.equal(C.isSkipped(n.skip, 'constructor'), true);
  assert.equal(C.isSkipped(n.skip, 'toString'), false);
  assert.equal(C.isSkipped({}, 'toString'), false, 'inherited keys never count');
  const pruned = C.pruneSkip({ ...base, factors: [{ name: 'S', values: 'constructor, A' }], skip: { constructor: true, valueOf: true } });
  assert.deepEqual(Object.keys(pruned), ['constructor']);
});

test('combination ids that collide across factors are an error; chips show values with a middle dot', () => {
  const base = C.defaultParams();
  const r = C.plan({ ...base, factors: [{ name: 'T', values: 'A, A_B' }, { name: 'TP', values: 'B_C, C' }] });
  assert.equal(r.error.code, 'combo-collision');
  assert.match(r.error.message, /“A_B_C” comes from two combinations \(A · B_C and A_B · C\)/);
  const ok = C.plan({ ...base, factors: [{ name: 'Treatment', values: 'Ctrl, LPS' }, { name: 'Time', values: '6h, 24h' }] });
  assert.deepEqual(plain(ok.allSamples.map((x) => [x.id, x.display])),
    [['Ctrl_6h', 'Ctrl · 6h'], ['Ctrl_24h', 'Ctrl · 24h'], ['LPS_6h', 'LPS · 6h'], ['LPS_24h', 'LPS · 24h']]);
  // Two factors with the same (or blank) name no longer overwrite each other.
  const same = C.plan({ ...base, factors: [{ name: '', values: 'A, B' }, { name: '', values: 'x' }] });
  assert.deepEqual(plain(same.allSamples.map((x) => x.id)), ['A_x', 'B_x']);
});

test('rowIssues: repeated factor values and duplicate / reserved gene rows', () => {
  const issues = C.rowIssues({
    factors: [{ name: 'S', values: 'S1, S2, S1, S2, S3' }, { name: 'T', values: 'a, b' }],
    genes: [REF('HPRT1'), TGT('MAP2'), TGT('HPRT1'), TGT(' '), TGT('NTC'), TGT('MAP2')],
  });
  assert.deepEqual(plain(issues), {
    factors: [{ index: 0, duplicates: ['S1', 'S2'] }],
    genes: [{ index: 2, duplicateOf: 0 }, { index: 4, reserved: true }, { index: 5, duplicateOf: 1 }],
  });
});

// ── labtoolsWireWorkbench: ?wbLoad deep link + saveItem ──────────────────────

function wbContext(search, items = {}) {
  const toasts = [];
  const replaced = [];
  const ready = [];
  const applied = [];
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  const c = loadBrowserJs('assets/js/labtools-workbench.js', [], {
    globals: { console: quiet },
    document: { addEventListener: (ev, fn) => { if (ev === 'DOMContentLoaded') ready.push(fn); } },
    window: {
      location: { search, pathname: '/tools/x/index.html', hash: '#h' },
      history: { state: null, replaceState: (s, t, url) => replaced.push(url) },
    },
  });
  ready.length = 0;   // drop the drawer's own listener; keep only the wiring's
  const win = c.window;
  win.DATA_TYPES = types.DATA_TYPES;
  win.validateWorkbenchType = types.validateWorkbenchType;
  win.labtoolsToast = (message, opts) => { toasts.push({ message, tone: opts && opts.tone }); return { dismiss() {} }; };
  win.__labtoolsToolTypes = { 'qpcr-plate-planner': { produces: ['plate-layout'], consumes: ['sample-list'] } };
  win.workbench.getItem = (id) => Promise.resolve(items[id] || null);
  const settle = () => new Promise((r) => setTimeout(r, 10));
  return { win, toasts, replaced, ready, applied, settle };
}

test('wbLoad: loads a consumable item through apply, toasts, strips the param', async () => {
  const item = { id: 'abc', type: 'sample-list', label: 'RNA set', data: { samples: [{ name: 'A' }] } };
  const t = wbContext('?x=1&wbLoad=abc&y=2', { abc: item });
  t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', apply: (data, type, it) => { t.applied.push([data, type, it.label]); } });
  t.ready.forEach((fn) => fn());
  await t.settle();
  assert.deepEqual(t.replaced, ['/tools/x/index.html?x=1&y=2#h']);
  assert.equal(t.applied.length, 1);
  assert.deepEqual(plain(t.applied[0]), [{ samples: [{ name: 'A' }] }, 'sample-list', 'RNA set']);
  assert.deepEqual(t.toasts, [{ message: 'Loaded “RNA set”', tone: 'success' }]);
});

test('wbLoad: unknown id or wrong type → warning toast, apply not called', async () => {
  const t = wbContext('?wbLoad=missing');
  t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', apply: () => t.applied.push(1) });
  t.ready.forEach((fn) => fn());
  await t.settle();
  assert.equal(t.applied.length, 0);
  assert.equal(t.toasts[0].tone, 'warn');
  assert.match(t.toasts[0].message, /wasn’t found/);
  assert.deepEqual(t.replaced, ['/tools/x/index.html#h']);

  const layout = { id: 'L', type: 'plate-layout', label: 'Plan', data: { plates: [] } };
  const w = wbContext('?wbLoad=L', { L: layout });
  w.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', apply: () => w.applied.push(1) });
  w.ready.forEach((fn) => fn());
  await w.settle();
  assert.equal(w.applied.length, 0);
  assert.deepEqual(w.toasts, [{ message: '“Plan” is a Microplate Layout, which this tool can’t load', tone: 'warn' }]);
});

test('wbLoad: consumed once per page; apply returning false skips the "Loaded" toast', async () => {
  const item = { id: 'abc', type: 'sample-list', label: 'RNA set', data: { samples: [] } };
  const t = wbContext('?wbLoad=abc', { abc: item });
  t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', apply: () => { t.applied.push('first'); return false; } });
  t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', apply: () => { t.applied.push('second'); } });
  t.ready.forEach((fn) => fn());
  await t.settle();
  assert.deepEqual(t.applied, ['first']);
  assert.deepEqual(t.toasts, []);
  assert.equal(t.replaced.length, 1);
});

test('saveItem: hand-off title/button text and a free name instead of a replace prompt', async () => {
  const t = wbContext('');
  const asked = [];
  const confirms = [];
  t.win.labtoolsPromptDialog = (opts) => { asked.push(opts); return Promise.resolve(opts.value); };
  t.win.labtoolsConfirmDialog = (opts) => { confirms.push(opts); return Promise.resolve(true); };
  t.win.workbench.getByType = () => Promise.resolve([{ id: '1', label: 'Plan' }, { id: '2', label: 'Plan (2)' }]);
  t.win.workbench.put = () => Promise.resolve('new-id');
  t.win.workbench.remove = () => Promise.resolve();
  const layout = { plates: [{ name: 'P', plateType: '96', assignments: {} }] };
  const api = t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', serialize: () => layout, suggestLabel: () => 'Plan' });
  const item = await api.saveItem({ title: 'Save, then open in Layout Planner', confirmText: 'Save and open', uniqueName: true });
  assert.deepEqual(plain(item), { id: 'new-id', label: 'Plan (3)', type: 'plate-layout' });
  assert.deepEqual([asked[0].title, asked[0].confirmText, asked[0].value], ['Save, then open in Layout Planner', 'Save and open', 'Plan (3)']);
  assert.equal(confirms.length, 0, 'no stacked replace dialog');
  // Plain save keeps the old behaviour: same suggestion, replace confirm.
  assert.equal(await api.save(), true);
  assert.deepEqual([asked[1].title, asked[1].value, confirms.length], ['Save to Workbench', 'Plan', 1]);
});

test('wbLoad: no param → nothing happens; saveItem resolves null when there is nothing to save', async () => {
  const t = wbContext('?other=1');
  const api = t.win.labtoolsWireWorkbench({ tool: 'qpcr-plate-planner', serialize: () => null, apply: () => t.applied.push(1) });
  t.ready.forEach((fn) => fn());
  await t.settle();
  assert.deepEqual([t.applied.length, t.replaced.length], [0, 0]);
  assert.equal(typeof api.saveItem, 'function');
  assert.equal(typeof api.loadById, 'function');
  assert.equal(await api.saveItem(), null);
  assert.equal(await api.save(), false);
});
