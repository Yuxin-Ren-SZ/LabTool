/**
 * BCA Assay core (tools/bca-assay/bca-core.js) — golden-value tests.
 *
 * The expected numbers were produced by running the ORIGINAL v1 functions
 * (extracted verbatim from the pre-refactor tools/bca-assay/index.html) on the
 * same inputs, so these tests lock "maths moved, not changed". The only
 * intentional differences are tested explicitly at the end (quadratic root
 * branch, above-apex flag, replicates beyond three).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Load labtools-common.js + bca-core.js into one fresh VM context. */
function loadCore({ withCommon = true } = {}) {
  const ctx = vm.createContext({ console, Math, Number, String, parseFloat, isNaN, isFinite, Set, Map, Error, JSON, Array, Object });
  ctx.globalThis = ctx;
  if (withCommon) vm.runInContext(readFileSync(join(ROOT, 'assets/js/labtools-common.js'), 'utf8'), ctx);
  vm.runInContext(readFileSync(join(ROOT, 'tools/bca-assay/bca-core.js'), 'utf8'), ctx);
  return ctx.BcaCore;
}

const C = loadCore();
const fixture = (name) => readFileSync(join(ROOT, 'tests/fixtures', name), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

// bca-manual.json in the shape seedManual() builds (null → missing replicate).
const manual = JSON.parse(fixture('bca-manual.json'));
const STD = manual.stdRows.map((s) => ({ conc: s.conc, ods: [s.od1, s.od2, s.od3] }));
const SMP = manual.smpRows.map((s) => ({ name: s.name, ods: [s.od1, s.od2, s.od3], df: s.df }));

function assertSamples(actual, expected) {
  assert.equal(actual.length, expected.length, 'sample count');
  expected.forEach(([name, od, df, conc, flag, cv], i) => {
    const r = actual[i];
    assert.equal(r.name, name, `name[${i}]`);
    if (Number.isNaN(od)) assert.ok(Number.isNaN(r.od), `od[${i}] NaN`); else assert.equal(r.od, od, `od[${i}]`);
    assert.equal(r.df, df, `df[${i}]`);
    if (Number.isNaN(conc)) assert.ok(Number.isNaN(r.conc), `conc[${i}] NaN`); else assert.equal(r.conc, conc, `conc[${i}]`);
    assert.equal(r.flag, flag, `flag[${i}]`);
    assert.equal(r.cv, cv, `cv[${i}]`);
  });
}

// ── Golden: full analysis pipeline ───────────────────────────────────────────

test('linear fit on bca-manual.json matches v1 exactly (snapshot values)', () => {
  const r = C.analyze({ standards: STD, samples: SMP, fitModel: 'linear' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(plain(r.model), {
    type: 'linear', slope: 0.0008002602348460805, intercept: 0.05982217285517826,
    r2: 0.9999808787000286, maxX: 2000, minX: 0,
  });
  assert.equal(r.rms, 0.0023150056223298103);
  assert.equal(r.maxR, 0.005082407701258784);
  assert.deepEqual(r.allPts.map((p) => [p.x, p.y]), [
    [2000, 1.6625], [1500, 1.26], [1000, 0.855], [750, 0.6595], [500, 0.462],
    [250, 0.2625], [125, 0.1585], [25, 0.0785], [0, 0.0615],
  ]);
  assertSamples(r.sampleResults, [
    ['Unknown 1', 0.7815, 1, 901.8039329214289, '', 12.57681926870507],
    ['Unknown 2', 1.0085, 1, 1185.461660889957, '', 9.745943736730807],
    ['Unknown 3', 1.3165, 1, 1570.336463596154, '', 4.672866689193298],
    ['Unknown 4', 1.0625, 1, 1252.9397107150696, '', 41.195209181597455],
    ['Unknown 5', 0.44999999999999996, 1, 487.5636826061553, '', 39.59797974644666],
    ['Unknown 6', 0.755, 1, 868.6897047665127, '', 60.87674275115973],
  ]);
  assert.equal(r.unit, 'µg/mL');
});

test('quadratic fit on bca-manual.json matches v1', () => {
  const r = C.analyze({ standards: STD, samples: SMP, fitModel: 'quadratic' });
  assert.deepEqual(plain(r.model), {
    type: 'quadratic', a: 2.7075671698893336e-9, b: 0.0007951896472362117, c: 0.060837854252825986,
    r2: 0.9999845615014719, maxX: 2000, minX: 0,
  });
  assert.equal(r.rms, 0.002080155843373635);
  assertSamples(r.sampleResults, [
    ['Unknown 1', 0.7815, 1, 903.4975992726947, '', 12.57681926870507],
    ['Unknown 2', 1.0085, 1, 1186.946553384307, '', 9.745943736730807],
    ['Unknown 3', 1.3165, 1, 1570.6725417730079, '', 4.672866689193298],
    ['Unknown 4', 1.0625, 1, 1254.2950636111975, '', 41.195209181597455],
    ['Unknown 5', 0.44999999999999996, 1, 488.58258626528817, '', 39.59797974644666],
    ['Unknown 6', 0.755, 1, 870.3722895142171, '', 60.87674275115973],
  ]);
});

test('excluding one standard (by row, not by concentration string) matches v1', () => {
  const std = STD.map((r) => ({ ...r, excl: r.conc === 250 }));
  const r = C.analyze({ standards: std, samples: SMP, fitModel: 'linear' });
  assert.deepEqual(plain(r.model), {
    type: 'linear', slope: 0.0008006019450033533, intercept: 0.059243565560026856,
    r2: 0.999983208769672, maxX: 2000, minX: 0,
  });
  assert.equal(r.sampleResults[0].conc, 902.1417434065164);
  assert.equal(r.allPts.length, 9);
  assert.equal(r.pts.length, 8);
  // Two rows with the SAME concentration are excluded independently (v1 keyed by String(conc)).
  const dup = [...STD, { conc: 250, ods: [0.27, 0.26] }].map((row, i) => ({ ...row, excl: i === 9 }));
  const d = C.analyze({ standards: dup, samples: SMP, fitModel: 'linear' });
  assert.equal(d.pts.length, 9);
  assert.equal(d.allPts.filter((p) => p.excl).length, 1);
});

test('live-validation rows (incl. blank and unnamed rows) match v1', () => {
  const r = C.analyze({
    standards: [
      { conc: 2000, ods: [1.90, 1.92, 1.88] }, { conc: 1000, ods: [1.20, 1.22, 1.19] },
      { conc: 500, ods: [0.70, 0.71, 0.69] }, { conc: 0, ods: [0.08, 0.09, 0.08] },
    ],
    samples: [
      { name: 'Valid', ods: [0.85, 0.86, 0.84], df: 1 },
      { name: 'Blank', ods: ['', '', ''], df: 1 },
      { name: '', ods: ['', '', ''], df: 1 },           // unnamed + empty → dropped
      { name: '', ods: [0.5, NaN, NaN], df: 4 },        // unnamed with data → '—'
    ],
    fitModel: 'linear',
  });
  assert.equal(r.model.slope, 0.0008925714285714286);
  assert.equal(r.model.intercept, 0.19066666666666654);
  assert.equal(r.model.r2, 0.979945358751659);
  assertSamples(r.sampleResults, [
    ['Valid', 0.85, 1, 738.6897140418268, '', 1.176470588235295],
    ['Blank', NaN, 1, NaN, '', null],
    ['—', 0.5, 4, 1386.2569355527107, '', null],
  ]);
});

test('Basic µg/well preset normalises by well volume (0.2 mL) like v1', () => {
  const std = [['4', '1.212', '1.188'], ['2', '0.701', '0.689'], ['1', '0.398', '0.405'], ['0.5', '0.251', '0.244'], ['0', '0.101', '0.098']]
    .map(([conc, a, b]) => ({ conc, ods: [a, b, ''] }));
  const smp = [['L1', '0.55', '0.57'], ['L2', '1.50', '1.52'], ['L3', '0.05', '0.06']].map(([name, a, b]) => ({ name, ods: [a, b, ''], df: '10' }));
  const r = C.analyze({ standards: std, samples: smp, fitModel: 'linear', unit: 'µg/well', wellVolume: 0.2 });
  assert.deepEqual(plain(r.model), { type: 'linear', slope: 0.05499999999999998, intercept: 0.11620000000000016, r2: 0.9980003043158614, maxX: 20, minX: 0 });
  assertSamples(r.sampleResults, [
    ['L1', 0.56, 10, 80.6909090909091, '', 2.5253813613805147],
    ['L2', 1.51, 10, 253.4181818181819, 'extrap', 0.9365652730947657],
    ['L3', 0.055, 10, -11.12727272727276, 'below-det', 12.856486930664493],
  ]);
  const q = C.analyze({ standards: std, samples: smp, fitModel: 'quadratic', unit: 'µg/well', wellVolume: 0.2 });
  assert.equal(q.model.a, -0.0004295781637717003);
  assert.equal(q.sampleResults[0].conc, 76.71269823412196);
  assert.equal(q.sampleResults[1].conc, 270.87355256352174);
});

test('linear fit of a saturating curve matches v1 (flags extrap / below-det)', () => {
  const std = [['0', '0.10'], ['250', '0.60'], ['500', '1.00'], ['1000', '1.50'], ['2000', '1.80']].map(([conc, od]) => ({ conc, ods: [od] }));
  const smp = [['In range', '0.80', '1'], ['Above top std', '1.85', '1'], ['Above apex', '2.60', '1'], ['Below blank', '0.05', '2']]
    .map(([name, od, df]) => ({ name, ods: [od], df }));
  const r = C.analyze({ standards: std, samples: smp, fitModel: 'linear' });
  assert.deepEqual(plain(r.model), { type: 'linear', slope: 0.0008, intercept: 0.4, r2: 0.860215053763441, maxX: 2000, minX: 0 });
  assertSamples(r.sampleResults, [
    ['In range', 0.8, 1, 500, '', null],
    ['Above top std', 1.85, 1, 1812.5000000000002, 'extrap', null],
    ['Above apex', 2.6, 1, 2750, 'extrap', null],
    ['Below blank', 0.05, 2, -875, 'below-det', null],
  ]);
});

test('too few points / degenerate standards', () => {
  const two = [{ conc: 0, ods: [0.1] }, { conc: 100, ods: [0.2] }];
  assert.equal(C.analyze({ standards: two, samples: [], fitModel: 'quadratic' }).status, 'insufficient');
  assert.equal(C.analyze({ standards: two, samples: [], fitModel: 'linear' }).status, 'ok');
  assert.equal(C.analyze({ standards: [{ conc: 5, ods: [1] }, { conc: 5, ods: [2] }], samples: [] }).status, 'nofit');
  assert.equal(C.linearRegression([{ x: 5, y: 1 }, { x: 5, y: 2 }]), null);
  assert.deepEqual(plain(C.linearRegression([{ x: 0, y: 1 }, { x: 5, y: 1 }])), { type: 'linear', slope: 0, intercept: 1, r2: 1 });
  assert.equal(C.quadraticFit([{ x: 0, y: 1 }, { x: 5, y: 2 }]), null);
  assert.deepEqual(plain(C.solve3([[2, 1, 1], [1, 3, 2], [1, 0, 0]], [4, 5, 6])), [6, 15, -23]);
  assert.equal(C.solve3([[1, 2, 3], [2, 4, 6], [1, 1, 1]], [1, 2, 3]), null);
});

// ── Golden: replicate statistics ─────────────────────────────────────────────

test('avgOD / sdOD / cvPct / outlierIndex match v1 for ≤ 3 replicates', () => {
  const rows = [
    { od1: '0.5', od2: '0.52', od3: '0.49' },
    { od1: '0.5', od2: '0.9', od3: '0.51' },
    { od1: '1', od2: '', od3: '' },
    { od1: '0', od2: '0', od3: '' },
    { od1: '-0.1', od2: '0.1', od3: '' },
    { od1: '', od2: '', od3: '' },
    { od1: 0.851, od2: 0.712, od3: NaN },
  ];
  const got = rows.map((r) => ({ avg: C.avgOD(r), sd: C.sdOD(r), cv: C.cvPct(r), outlier: C.outlierIndex(r) }));
  const expected = [
    { avg: 0.5033333333333333, sd: 0.01527525231651948, cv: 3.0348183410303604, outlier: 1 },
    { avg: 0.6366666666666666, sd: 0.22810816147900834, cv: 35.828507038587695, outlier: 1 },
    { avg: 1, sd: null, cv: null, outlier: null },
    { avg: 0, sd: 0, cv: null, outlier: null },
    { avg: 0, sd: 0.14142135623730953, cv: null, outlier: null },
    { avg: NaN, sd: null, cv: null, outlier: null },
    { avg: 0.7815, sd: 0.09828784258493012, cv: 12.57681926870507, outlier: null },
  ];
  got.forEach((g, i) => {
    const e = expected[i];
    if (Number.isNaN(e.avg)) assert.ok(Number.isNaN(g.avg)); else assert.equal(g.avg, e.avg, `avg[${i}]`);
    assert.equal(g.sd, e.sd, `sd[${i}]`);
    assert.equal(g.cv, e.cv, `cv[${i}]`);
    assert.equal(g.outlier, e.outlier, `outlier[${i}]`);
  });
  // ods arrays and legacy od1..od3 fields are equivalent
  assert.equal(C.cvPct({ ods: ['0.5', '0.52', '0.49'] }), C.cvPct(rows[0]));
});

test('replicates beyond three are kept individually (CV + outlier for any n)', () => {
  const ods = [0.50, 0.52, 0.49, 0.51, 0.80];
  const row = { ods };
  const mean = ods.reduce((a, b) => a + b, 0) / ods.length;
  assert.equal(C.avgOD(row), mean);
  const sd = Math.sqrt(ods.reduce((s, v) => s + (v - mean) ** 2, 0) / (ods.length - 1));
  assert.equal(C.sdOD(row), sd);
  assert.equal(C.cvPct(row), (sd / mean) * 100);
  assert.equal(C.outlierIndex(row), 4);
  // gaps keep the original column index
  assert.equal(C.outlierIndex({ ods: ['', 0.5, 0.51, 0.9] }), 3);
  // through the pipeline: n and CV reported for a 6-well sample group
  const r = C.analyze({
    standards: [{ conc: 0, ods: [0.1, 0.1] }, { conc: 1000, ods: [1.1, 1.1] }],
    samples: [{ name: 'S', ods: [0.6, 0.61, 0.59, 0.6, 0.62, 0.58], df: 1 }],
  });
  assert.equal(r.sampleResults[0].n, 6);
  assert.ok(r.sampleResults[0].cv > 0);
});

// ── Golden: interpolation ────────────────────────────────────────────────────

test('interpolate / predictOD match v1 on the rising branch', () => {
  const lin = { type: 'linear', slope: 0.001, intercept: 0.05 };
  const q = { type: 'quadratic', a: -2e-7, b: 1.1e-3, c: 0.1, maxX: 2000 };
  assert.equal(C.interpolate(0.5, lin), 450);
  assert.ok(Number.isNaN(C.interpolate(0.5, { type: 'linear', slope: 0, intercept: 0.05 })));
  assert.equal(C.interpolate(0.02, lin), -30);
  assert.equal(C.interpolate(1.0, q), 1000);
  assert.equal(C.interpolate(1.6, q), 2499.999999999999);
  assert.ok(Number.isNaN(C.interpolate(1.7, q)));
  assert.ok(Number.isNaN(C.interpolate(1.62, { ...q, maxX: 1000 })));
  assert.equal(C.interpolate(0.5, { type: 'quadratic', a: 1e-13, b: 1e-3, c: 0.1, maxX: 2000 }), 400);
  assert.equal(C.interpolate(0.05, { type: 'quadratic', a: 2e-7, b: 5e-4, c: 0.1, maxX: 2000 }), -104.35607626104004);
  assert.equal(C.interpolate(0.3, { type: 'quadratic', a: 2e-7, b: 5e-4, c: 0.1, maxX: 2000 }), 350.78105935821225);
  assert.equal(C.predictOD(1000, lin), 1.05);
  assert.equal(C.predictOD(1000, q), 1.0000000000000002);
});

// ── Intentional fixes ────────────────────────────────────────────────────────

test('FIX: quadratic sample above the apex is flagged above-curve (v1: below-det "Low")', () => {
  const std = [['0', '0.10'], ['250', '0.60'], ['500', '1.00'], ['1000', '1.50'], ['2000', '1.80']].map(([conc, od]) => ({ conc, ods: [od] }));
  const smp = [['In range', '0.80', '1'], ['Above top std', '1.85', '1'], ['Above apex', '2.60', '1'], ['Below blank', '0.05', '2']]
    .map(([name, od, df]) => ({ name, ods: [od], df }));
  const r = C.analyze({ standards: std, samples: smp, fitModel: 'quadratic' });
  assert.equal(r.model.a, -5.717121588089328e-7);          // v1 coefficients unchanged
  assert.equal(r.model.b, 0.0019791563275434235);
  assert.equal(r.sampleResults[0].conc, 384.7985290878603); // v1 value unchanged
  assert.equal(r.sampleResults[1].flag, 'above-curve');
  assert.equal(r.sampleResults[2].flag, 'above-curve');
  assert.ok(Number.isNaN(r.sampleResults[2].conc));
  assert.ok(r.apexOD > 1.8 && r.apexOD < 1.85);
  // FIX: an OD below the blank takes the rising-branch root (negative → below-det);
  // v1 returned the far root beyond the apex (6996.7 µg/mL, flagged extrap).
  assert.equal(r.sampleResults[3].flag, 'below-det');
  assert.ok(r.sampleResults[3].conc < 0);
  assert.equal(C.isAboveCurve(2.6, r.model), true);
  assert.equal(C.isAboveCurve(0.8, r.model), false);
  assert.equal(C.isAboveCurve(5, { type: 'linear', slope: 1, intercept: 0 }), false);
  // concave-up curve below its vertex is still "below"
  assert.equal(C.sampleFlag(0.01, NaN, NaN, { type: 'quadratic', a: 2e-7, b: 5e-4, c: 0.1 }, 0.1, 1), 'below-det');
});

test('residual outliers: |r| > 2 × RMS', () => {
  const std = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900]
    .map((c) => ({ conc: c, ods: [0.1 + c * 0.001 + (c === 500 ? 0.15 : 0)] }));
  const r = C.analyze({ standards: std, samples: [] });
  const flagged = r.allPts.filter((p) => p.outlier).map((p) => p.native);
  assert.deepEqual(plain(flagged), [500]);
  assert.equal(C.isResidualOutlier(0.1, 0), false);
});

// ── Parsers (verbatim from v1) ───────────────────────────────────────────────

const RAW_MATRIX = [
  [1.66, 1.253, 0.864, 0.653, 0.465, 0.268, 0.151, 0.078, 0.069, 1.651, 1.252, 0.853],
  [0.218, 0.708, 0.922, 0.074, 0.658, 0.669, 0.384, 0.342, 0.62, 0.355, 0.322, 0.658],
  [0.191, 0.563, 0.765, 0.327, 0.609, 0.868, 0.286, 0.49, 0.563, 0.063, 0.579, 0.59],
  [0.183, 0.507, 0.843, 0.157, 0.587, 0.931, 0.403, 0.434, 0.841, 0.158, 0.584, 0.633],
  [0.441, 0.401, 0.668, 0.35, 0.537, 0.933, 0.421, 0.631, 0.91, 0.182, 0.34, 0.703],
  [0.228, 0.541, 0.715, 0.165, 0.589, 0.726, 0.413, 0.444, 0.711, 0.385, 0.507, 0.845],
  [0.13, 0.389, 0.821, 0.203, 0.645, 0.944, 0.458, 0.693, 0.772, 0.316, 0.419, 0.696],
  [0.18, 0.491, 0.912, 0.302, 0.353, 0.641, 0.414, 0.352, 0.601, 0.314, 0.506, 0.645],
];

function gridText(sep = '\t', eol = '\n') {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    const vals = [];
    for (let c = 0; c < 12; c++) vals.push((0.05 + r * 0.2 + c * 0.013).toFixed(3));
    rows.push(vals.join(sep));
  }
  return rows.join(eol);
}
const GRID_EXPECTED = Array.from({ length: 8 }, (_, r) => Array.from({ length: 12 }, (_, c) => parseFloat((0.05 + r * 0.2 + c * 0.013).toFixed(3))));

test('parsePlateRaw: SoftMax fixture → 8×12 matrix (v1 output)', () => {
  assert.deepEqual(plain(C.parsePlateRaw(fixture('bca-raw.txt'))), RAW_MATRIX);
  assert.deepEqual(plain(C.parsePlateText(fixture('bca-raw.txt'), 'raw')), RAW_MATRIX);
  assert.deepEqual(plain(C.parsePlateRaw(fixture('bca-raw.txt').replace(/\n/g, '\r\n'))), RAW_MATRIX);
});

test('parsePlateGrid: tab, CRLF+comma, extra columns/rows (v1 output)', () => {
  assert.deepEqual(plain(C.parsePlateGrid(gridText())), GRID_EXPECTED);
  assert.deepEqual(plain(C.parsePlateGrid(gridText(', ', '\r\n'))), GRID_EXPECTED);
  const extra = gridText().split('\n').map((l) => l + '\t9.999\t8.888').join('\n') + '\n1\t2\t3\t4\t5\t6\t7\t8\t9\t10\t11\t12';
  assert.deepEqual(plain(C.parsePlateGrid(extra)), GRID_EXPECTED);
  // raw mode falls back to the grid parser
  assert.deepEqual(plain(C.parsePlateText(gridText(), 'raw')), GRID_EXPECTED);
});

test('parser error messages are unchanged', () => {
  const err = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
  assert.equal(err(() => C.parsePlateRaw('hello\nworld')), 'Could not find "Temperature" header line. Is this a SoftMax Pro export?');
  assert.equal(err(() => C.parsePlateRaw('Plate:\tTemperature(¡C)\n\t25\t1\t2\n')), 'Expected 8 data rows, found 1.');
  assert.equal(err(() => C.parsePlateRaw(fixture('bca-raw.txt').replace('0.', 'x.'))), 'Row A, col 3: "x.864" is not a number.');
  assert.equal(err(() => C.parsePlateGrid('a\tb\nc')), 'No rows with 12+ numeric values found.');
  assert.equal(err(() => C.parsePlateGrid(gridText().split('\n').slice(0, 3).join('\n'))), 'Found 3 row(s) — need 8.');
  // a letter-labelled CSV is not a plain grid (v1 behaviour)
  const labelled = ',1,2,3,4,5,6,7,8,9,10,11,12\n' + gridText(',').split('\n').map((l, i) => 'ABCDEFGH'[i] + ',' + l).join('\r\n');
  assert.equal(err(() => C.parsePlateGrid(labelled)), 'Found 1 row(s) — need 8.');
  // raw mode re-throws the SoftMax error when both parsers fail
  assert.equal(err(() => C.parsePlateText('hello', 'raw')), 'Could not find "Temperature" header line. Is this a SoftMax Pro export?');
  assert.equal(err(() => C.parsePlateText('   ', 'grid')), 'No content to parse.');
});

// ── Plate grouping ───────────────────────────────────────────────────────────

test('groupPlate keeps every replicate well, sorts standards, samples by name+DF', () => {
  const assigns = {
    A1: { type: 'std', conc: 2000 }, A2: { type: 'std', conc: 2000 }, A3: { type: 'std', conc: 2000 }, A4: { type: 'std', conc: 2000 },
    B1: { type: 'std', conc: 0 }, B2: { type: 'std', conc: 0 },
    C1: { type: 'smp', name: 'L1', df: 2 }, C2: { type: 'smp', name: 'L1', df: 2 }, C3: { type: 'smp', name: 'L1', df: 2 },
    C4: { type: 'smp', name: 'L1', df: 2 }, C5: { type: 'smp', name: 'L1', df: 4 },
  };
  const g = C.groupPlate(RAW_MATRIX, assigns);
  assert.deepEqual(plain(g.standards), [
    { conc: 0, ods: [0.218, 0.708], wells: ['B1', 'B2'] },
    { conc: 2000, ods: [1.66, 1.253, 0.864, 0.653], wells: ['A1', 'A2', 'A3', 'A4'] },
  ]);
  assert.equal(g.samples.length, 2);
  assert.deepEqual(plain(g.samples[0]), { name: 'L1', df: 2, ods: [0.191, 0.563, 0.765, 0.327], wells: ['C1', 'C2', 'C3', 'C4'] });
  assert.equal(g.unassigned, 96 - 11);
  // feeding the groups to analyze() reports n = 4 and a real CV (v1 averaged them into one OD)
  const r = C.analyze({ standards: g.standards, samples: g.samples });
  assert.equal(r.sampleResults[0].n, 4);
  assert.ok(r.sampleResults[0].cv > 0);
  assert.deepEqual(plain(r.sampleResults[0].wells), ['C1', 'C2', 'C3', 'C4']);
});

// ── Presets ──────────────────────────────────────────────────────────────────

test('Pierce preset and plate template use the same 9-point kit series', () => {
  const tpl = C.PLATE_TEMPLATES.find((t) => t.id === 'pierce');
  assert.deepEqual(plain(C.PRESETS.pierce.concs), [2000, 1500, 1000, 750, 500, 250, 125, 25, 0]);
  assert.deepEqual(plain(tpl.concs), plain(C.PRESETS.pierce.concs));
  assert.equal(tpl.unit, C.PRESETS.pierce.unit);
  assert.deepEqual(plain(C.PRESETS.basic.concs), plain(C.PLATE_TEMPLATES.find((t) => t.id === 'basic').concs));
});

// ── Units, loading, exports, formatting ──────────────────────────────────────

test('display units and the loading plan honour the unit', () => {
  assert.equal(C.toDisplayConc(1500, 'µg/mL'), 1500);
  assert.equal(C.toDisplayConc(1500, 'mg/mL'), 1.5);
  assert.equal(C.toDisplayConc(1500, 'µg/µL'), 1.5);
  assert.ok(Number.isNaN(C.toDisplayConc(NaN, 'mg/mL')));
  assert.equal(C.displayUnit('bogus'), 'µg/mL');
  const plan = C.loadingPlan([
    { name: 'A', conc: 2000 }, { name: 'B', conc: 500 }, { name: 'C', conc: NaN }, { name: 'D', conc: -5 },
  ], 20, 15);
  assert.equal(plan.ok, true);
  assert.deepEqual(plain(plan.rows.map((r) => [r.name, r.sampleVol, r.diluentVol, r.status])), [
    ['A', 10, 5, 'ok'], ['B', 40, null, 'too-dilute'], ['C', null, null, 'no-conc'], ['D', null, null, 'no-conc'],
  ]);
  assert.equal(C.loadingPlan([{ name: 'A', conc: 1 }], 0, 15).ok, false);
});

test('CSV rows keep the v1 layout (comments, blank line, header) and append new columns', () => {
  const r = C.analyze({ standards: STD, samples: SMP, fitModel: 'linear' });
  const rows = C.csvRows(r, 'µg/mL');
  assert.deepEqual(plain(rows.slice(0, 6)), [
    ['# BCA Assay Results'], ['# Model', 'Linear'], ['# Slope', '8.002602e-4'],
    ['# Intercept', '0.059822'], ['# R2', '0.999981'], [],
  ]);
  assert.deepEqual(plain(rows[6]), ['Sample Name', 'Avg OD', 'Dilution Factor', 'Protein Conc (µg/mL)', 'CV %', 'Flag', 'Replicates', 'Wells']);
  assert.deepEqual(plain(rows[7]), ['Unknown 1', '0.7815', 1, '901.80', '12.6', '', 2, '']);
  assert.equal(C.csvRows(r, 'mg/mL')[7][3], '0.90');
  const q = C.analyze({ standards: STD, samples: SMP, fitModel: 'quadratic' });
  assert.deepEqual(plain(C.csvRows(q, 'µg/mL').slice(1, 5).map((x) => x[0])), ['# Model', '# a', '# b', '# c']);
  const t = C.tsv(r, 'µg/µL').split('\n');
  assert.equal(t[0].split('\t')[3], 'Protein Conc (µg/µL)');
  assert.equal(t.length, 7);
});

test('formatting helpers', () => {
  assert.equal(C.equationText({ type: 'linear', slope: 0.0008002602348460805, intercept: 0.05982217285517826 }, 1), 'OD = 8.003e−4·C + 0.05982');
  assert.equal(C.equationText({ type: 'linear', slope: 0.0008002602348460805, intercept: -0.0123 }, 1000), 'OD = 0.8003·C − 0.0123');
  assert.match(C.equationText({ type: 'quadratic', a: -5.7e-7, b: 0.00198, c: 0.123 }, 1), /^OD = −5\.700e−7·C² \+ 0\.00198·C \+ 0\.123$/);
  assert.equal(C.nextSampleName('Lysate 3'), 'Lysate 4');
  assert.equal(C.nextSampleName('S09'), 'S10');
  assert.equal(C.nextSampleName('S01'), 'S02');
  assert.equal(C.nextSampleName('Ctrl'), 'Ctrl 2');
  assert.equal(C.fmtConc(1234.567), '1234.6');
  assert.equal(C.fmtConc(1.2345), '1.23');
  assert.equal(C.fmtConc(0.12345), '0.123');
  assert.equal(C.fmtConc(NaN), '—');
  assert.deepEqual(plain(C.fitQuality(0.995, false)), { tone: 'good', message: 'Good fit' });
  assert.equal(C.fitQuality(0.9, true).tone, 'warn');
  assert.equal(C.fitQuality(0.9, false).tone, 'bad');
  assert.equal(C.cvTone(40, 15), 'bad');
  assert.equal(C.cvTone(20, 15), 'warn');
  assert.equal(C.cvTone(null, 15), '');
});

test('core loads without labtools-common (parseFloat fallback) and touches no DOM', () => {
  const bare = loadCore({ withCommon: false });
  assert.equal(bare.avgOD({ ods: ['0.5', '0.7'] }), 0.6);
  assert.equal(typeof bare.analyze, 'function');
});

test('flat quadratic (a ≈ 0, b = 0) returns NaN and never leaks Infinity into exports or loadingPlan', () => {
  assert.ok(Number.isNaN(C.interpolate(0.5, { type: 'quadratic', a: 0, b: 0, c: 0.1 })));
  assert.ok(Number.isNaN(C.interpolate(0.5, { type: 'quadratic', a: 1e-13, b: 1e-13, c: 0.1 })));
  assert.ok(Number.isNaN(C.interpolate(0.5, { type: 'quadratic', a: 0, b: NaN, c: 0.1 })));

  const r = C.analyze({
    standards: [{ conc: 0, ods: [0.5] }, { conc: 100, ods: [0.5] }, { conc: 200, ods: [0.5] }],
    samples: [{ name: 'S1', ods: [0.6], df: 1 }],
    fitModel: 'quadratic',
  });
  assert.equal(r.status, 'ok');
  assert.ok(Number.isNaN(r.sampleResults[0].conc));
  const tbl = C.resultTable(r, 'µg/mL');
  assert.equal(tbl.rows[0][3], '');
  assert.ok(!C.tsv(r, 'µg/mL').includes('Infinity'));
  assert.ok(!C.csvRows(r, 'µg/mL').flat().join(',').includes('Infinity'));

  const infTbl = C.resultTable({ sampleResults: [{ name: 'Inf', od: Infinity, df: 1, conc: Infinity, cv: Infinity, flag: '', n: 1 }] }, 'µg/mL');
  assert.deepEqual(plain(infTbl.rows[0]), ['Inf', '', 1, '', '', '', 1, '']);

  const plan = C.loadingPlan([{ name: 'S1', conc: Infinity }, { name: 'S2', conc: NaN }], 20, 15);
  assert.equal(plan.rows[0].status, 'no-conc');
  assert.equal(plan.rows[0].sampleVol, null);
  assert.ok(Number.isNaN(plan.rows[0].conc));
});

test('negative and zero dilution factors fall back to 1 in analyze()', () => {
  const r = C.analyze({
    standards: [{ conc: 0, ods: [0.1] }, { conc: 100, ods: [1.1] }],
    samples: [
      { name: 'Neg', ods: [0.6], df: '-2' },
      { name: 'Zero', ods: [0.6], df: '0' },
      { name: 'Valid', ods: [0.6], df: '2' },
    ],
  });
  assert.equal(r.sampleResults[0].df, 1);
  assert.ok(Math.abs(r.sampleResults[0].conc - 50) < 1e-9);
  assert.equal(r.sampleResults[1].df, 1);
  assert.ok(Math.abs(r.sampleResults[1].conc - 50) < 1e-9);
  assert.equal(r.sampleResults[2].df, 2);
  assert.ok(Math.abs(r.sampleResults[2].conc - 100) < 1e-9);
});

test('tsv() applies D-18 formula-injection guard to non-numeric cells starting with = + - @', () => {
  const r = C.analyze({
    standards: [{ conc: 0, ods: [0.1] }, { conc: 100, ods: [1.1] }],
    samples: [
      { name: '=SUM(A1:A2)', ods: [0.6], df: 1 },
      { name: '+cmd|calc', ods: [0.6], df: 1 },
      { name: '-1+1', ods: [0.6], df: 1 },
      { name: '@SUM(1,1)', ods: [0.6], df: 1 },
      { name: '-', ods: [0.6], df: 1 },
      { name: '-12.5', ods: [0.05], df: 1 },
    ],
  });
  const lines = C.tsv(r, 'µg/mL').split('\n').slice(1).map((l) => l.split('\t'));
  assert.equal(lines[0][0], "'=SUM(A1:A2)");
  assert.equal(lines[1][0], "'+cmd|calc");
  assert.equal(lines[2][0], "'-1+1");
  assert.equal(lines[3][0], "'@SUM(1,1)");
  assert.equal(lines[4][0], '-');
  assert.equal(lines[5][0], '-12.5');
  // Negative numeric concentration output is also left unprefixed
  assert.equal(lines[5][3], '-5.00');
});
