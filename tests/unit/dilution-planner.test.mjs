/**
 * Unit tests for tools/dilution-planner/dilution-core.js (D-25).
 * Expected numbers are worked by hand from C₁V₁ = C₂V₂; see each comment.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-hemocytometer.js');
vm.runInContext(readFileSync(join(ROOT, 'tools/dilution-planner/dilution-core.js'), 'utf8'), ctx,
  { filename: 'tools/dilution-planner/dilution-core.js' });
const {
  dpUnit, dpParseUnit, dpConvert, dpConvertFactor, dpConvertible, dpNeedsMw, dpMwToGPerMol, dpBestUnit,
  dpSolveSingle, dpSerialPlan, dpCustomPlan, dpPreDilution, dpTubeName,
  dpPipetteFor, dpStepError, dpPlanError, dpMultiStepPlan,
  dpFormatSig, dpFormatSci, dpFormatConc, dpFormatVolume,
} = ctx;
const plain = (v) => JSON.parse(JSON.stringify(v));
const close = (a, b, msg) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-9 + 1e-12, `${msg || ''} ${a} ≉ ${b}`);

// ── Units ────────────────────────────────────────────────────────────────────

test('unit conversion within every family', () => {
  close(dpConvert(1, 'M', 'mM').value, 1000);
  close(dpConvert(250, 'nM', 'uM').value, 0.25);
  close(dpConvert(1, 'pM', 'nM').value, 1e-3);
  close(dpConvert(1, 'mg/mL', 'ug/mL').value, 1000);
  close(dpConvert(1, 'ng/uL', 'ug/mL').value, 1);         // same quantity, two notations
  close(dpConvert(5, 'g/L', 'mg/mL').value, 5);
  close(dpConvert(1, 'pct_wv', 'mg/mL').value, 10);       // 1 % w/v = 10 g/L
  close(dpConvert(500, 'pg/mL', 'ng/mL').value, 0.5);
  close(dpConvert(70, 'pct_vv', 'pct_vv').value, 70);
  close(dpConvert(10, 'x', 'x').value, 10);
  close(dpConvert(2, 'U/uL', 'U/mL').value, 2000);
  close(dpConvert(2.5, 'Mcells/mL', 'cells/mL').value, 2.5e6);
  close(dpConvert(1, 'Bcells/mL', 'kcells/mL').value, 1e6);
  close(dpConvert(500, 'kcells/mL', 'Mcells/mL').value, 0.5);
});

test('molar ↔ mass/volume needs a molecular weight', () => {
  assert.equal(dpNeedsMw('mM', 'mg/mL'), true);
  assert.equal(dpNeedsMw('pct_wv', 'M'), true);
  assert.equal(dpNeedsMw('mM', 'uM'), false);
  const noMw = dpConvert(1, 'mM', 'mg/mL');
  assert.equal(noMw.ok, false);
  assert.equal(noMw.code, 'needs-mw');
  // NaCl 58.44 g/mol: 1 M = 58.44 g/L = 58.44 mg/mL
  close(dpConvert(1, 'M', 'mg/mL', { mw: 58.44 }).value, 58.44);
  // 150 mM NaCl = 8.766 g/L = 0.8766 % w/v
  close(dpConvert(150, 'mM', 'pct_wv', { mw: 58.44 }).value, 0.8766);
  // BSA 66.5 kDa: 1 mg/mL = 1 g/L / 66500 g/mol = 15.04 µM
  const mw = dpMwToGPerMol(66.5, 'kDa');
  assert.equal(mw, 66500);
  close(dpConvert(1, 'mg/mL', 'uM', { mw }).value, 1e6 / 66500);
  // round trip
  close(dpConvert(dpConvert(3.3, 'nM', 'ng/mL', { mw: 1234 }).value, 'ng/mL', 'nM', { mw: 1234 }).value, 3.3);
  assert.ok(Number.isNaN(dpMwToGPerMol(0, 'g/mol')));
  assert.ok(Number.isNaN(dpMwToGPerMol(NaN, 'kDa')));
});

test('incompatible families are refused', () => {
  for (const [a, b] of [['x', 'mM'], ['pct_vv', 'mg/mL'], ['cells/mL', 'uM'], ['U/mL', 'mg/mL'], ['pct_vv', 'pct_wv']]) {
    const r = dpConvertFactor(a, b, { mw: 100 });
    assert.equal(r.ok, false, `${a} → ${b}`);
    assert.equal(r.code, 'incompatible');
    assert.equal(dpConvertible(a, b), false);
  }
  assert.equal(dpConvertFactor('nope', 'mM').code, 'unknown-unit');
  assert.equal(dpConvertible('mM', 'mg/mL'), true);
});

test('dpParseUnit maps Workbench unit text, keeping M/m meaningful', () => {
  const cases = {
    'ng/µL': 'ng/uL', 'ng/μL': 'ng/uL', 'ng/ul': 'ng/uL', 'µg/mL': 'ug/mL', 'ug/ml': 'ug/mL',
    'mg/mL': 'mg/mL', 'MG/ML': 'mg/mL', 'cells/mL': 'cells/mL', 'cells/ml': 'cells/mL', 'M/mL': 'Mcells/mL',
    'K/mL': 'kcells/mL', 'M': 'M', 'mM': 'mM', 'uM': 'uM', 'µM': 'uM', 'nM': 'nM', '% w/v': 'pct_wv',
    '%v/v': 'pct_vv', '×': 'x', 'X': 'x', 'U/µL': 'U/uL', 'mol/L': 'M', 'mmol/L': 'mM', 'mg/L': 'ug/mL',
    ' g/L ': 'g/L', 'M cells/mL': 'Mcells/mL', 'k cells/mL': 'kcells/mL',
  };
  for (const [text, id] of Object.entries(cases)) assert.equal(dpParseUnit(text), id, text);
  for (const bad of ['', 'furlongs', '%', 'OD', null, 3]) assert.equal(dpParseUnit(bad), null, String(bad));
});

test('dpBestUnit picks a readable prefix but keeps chosen notations', () => {
  assert.equal(dpBestUnit(0.5, 'uM'), 'nM');
  assert.equal(dpBestUnit(2500, 'uM'), 'mM');
  assert.equal(dpBestUnit(2.4e6, 'cells/mL'), 'Mcells/mL');
  assert.equal(dpBestUnit(850, 'kcells/mL'), 'kcells/mL');
  assert.equal(dpBestUnit(999.96, 'nM'), 'uM');            // 3 s.f. rounding promotes
  assert.equal(dpBestUnit(0.001, 'pM'), 'pM');              // nothing smaller
  assert.equal(dpBestUnit(5, 'ng/uL'), 'ng/uL');           // chosen notation kept
  assert.equal(dpBestUnit(2, 'pct_wv'), 'pct_wv');
  assert.equal(dpBestUnit(10, 'x'), 'x');
  assert.equal(dpBestUnit(0, 'uM'), 'uM');
});

// ── Single dilution ─────────────────────────────────────────────────────────

test('single: solves each of the four variables', () => {
  const base = { c1: 10, c1Unit: 'mM', c2: 100, c2Unit: 'uM', v1UL: 10, v2UL: 1000 };
  const v1 = dpSolveSingle({ ...base, solve: 'v1', v1UL: NaN });
  assert.ok(v1.ok);
  close(v1.value, 10);                     // 100 µM × 1000 µL / 10 000 µM
  close(v1.diluentUL, 990);
  const v2 = dpSolveSingle({ ...base, solve: 'v2', v2UL: NaN });
  close(v2.value, 1000);
  const c2 = dpSolveSingle({ ...base, solve: 'c2', c2: NaN });
  close(c2.value, 100);                    // in µM
  const c1 = dpSolveSingle({ ...base, solve: 'c1', c1: NaN });
  close(c1.value, 10);                     // back in mM
  assert.ok(c1.ok);
});

test('single: field errors, unit errors and impossible requests', () => {
  const e = dpSolveSingle({ solve: 'v1', c1: NaN, c1Unit: 'mM', c2: -1, c2Unit: 'mM', v2UL: 0 });
  assert.equal(e.ok, false);
  assert.deepEqual(plain(Object.keys(e.errors).sort()), ['c1', 'c2', 'v2']);
  const mw = dpSolveSingle({ solve: 'v1', c1: 1, c1Unit: 'M', c2: 1, c2Unit: 'mg/mL', v2UL: 100 });
  assert.equal(mw.unitCode, 'needs-mw');
  assert.equal(mw.ok, false);
  const ok = dpSolveSingle({ solve: 'v1', c1: 1, c1Unit: 'M', c2: 5.844, c2Unit: 'mg/mL', v2UL: 1000, mw: 58.44 });
  close(ok.value, 100);                    // 0.1 M wanted from 1 M → 100 µL in 1 mL
  const conc = dpSolveSingle({ solve: 'v1', c1: 1, c1Unit: 'mM', c2: 2, c2Unit: 'mM', v2UL: 100 });
  assert.equal(conc.ok, false);
  assert.match(conc.problem, /can’t concentrate/);
  const vol = dpSolveSingle({ solve: 'c2', c1: 1, c1Unit: 'mM', c2Unit: 'mM', v1UL: 200, v2UL: 100 });
  assert.equal(vol.ok, false);
  assert.match(vol.problem, /larger than the final volume/);
  const exact = dpSolveSingle({ solve: 'v1', c1: 1, c1Unit: 'mM', c2: 1, c2Unit: 'mM', v2UL: 100 });
  assert.ok(exact.ok);                     // C₂ = C₁ is allowed (no dilution)
  close(exact.diluentUL, 0);
});

test('single: low-volume warning and pre-dilution hint', () => {
  // 10 mM → 1 µM in 100 µL needs 0.01 µL of stock
  const r = dpSolveSingle({ solve: 'v1', c1: 10, c1Unit: 'mM', c2: 1, c2Unit: 'uM', v2UL: 100, minUL: 0.1 });
  assert.ok(r.ok);
  close(r.value, 0.01);
  assert.equal(r.lowVolumes.length, 1);
  assert.equal(r.lowVolumes[0].what, 'stock');
  assert.equal(r.preDilution.fold, 10);
  close(r.preDilution.conc, 1000);         // µM (work unit)
  close(r.preDilution.volUL, 0.1);
  const off = dpSolveSingle({ solve: 'v1', c1: 10, c1Unit: 'mM', c2: 1, c2Unit: 'uM', v2UL: 100, minUL: 0 });
  assert.equal(off.lowVolumes.length, 0);
  assert.equal(off.preDilution, null);
  const fine = dpSolveSingle({ solve: 'v1', c1: 10, c1Unit: 'mM', c2: 1, c2Unit: 'uM', v2UL: 100000, minUL: 0.1 });
  assert.equal(fine.lowVolumes.length, 0);
});

test('dpPreDilution: smallest power of ten that still reaches the target', () => {
  assert.equal(dpPreDilution({ volUL: 0.05, minUL: 0.1, sourceConc: 1000, targetConc: 1 }).fold, 10);
  assert.equal(dpPreDilution({ volUL: 0.0004, minUL: 0.1, sourceConc: 1e6, targetConc: 1 }).fold, 1000);
  assert.equal(dpPreDilution({ volUL: 0.5, minUL: 0.1 }), null);           // already fine
  // Pre-diluting 1:10 would drop below the target → no hint
  assert.equal(dpPreDilution({ volUL: 0.05, minUL: 0.1, sourceConc: 5, targetConc: 1 }), null);
});

// ── Serial dilution ─────────────────────────────────────────────────────────

test('serial: 1:2 series, 5 tubes, 100 µL each, no overage, discard last', () => {
  const r = dpSerialPlan({
    stock: 1, stockUnit: 'mg/mL', unit: 'ug/mL', top: 500, fold: 2, count: 5,
    volumeUL: 100, overagePct: 0, discardLast: true, prefix: 'S', start: 1,
  });
  assert.ok(r.ok, JSON.stringify(r.errors));
  close(r.transferUL, 100);                // T = V / (F − 1)
  assert.deepEqual(plain(r.rows.map((x) => x.name)), ['S1', 'S2', 'S3', 'S4', 'S5']);
  assert.deepEqual(plain(r.rows.map((x) => x.conc)), [500, 250, 125, 62.5, 31.25]);
  // Top: total V + T = 200 µL at 500 µg/mL from 1000 µg/mL → 100 µL stock + 100 µL diluent
  close(r.rows[0].transferUL, 100);
  close(r.rows[0].diluentUL, 100);
  assert.equal(r.rows[0].source, null);
  for (let k = 1; k < 5; k++) {
    assert.equal(r.rows[k].source, 'S' + k);
    close(r.rows[k].transferUL, 100);
    close(r.rows[k].diluentUL, 100);
    close(r.rows[k].finalUL, 100);
  }
  close(r.rows[4].discardUL, 100);
  close(r.stockUL, 100);
  close(r.diluentUL, 500);
});

test('serial: overage, keep-last, 1:10 and top defaulting to stock ÷ fold', () => {
  const r = dpSerialPlan({
    stock: 10, stockUnit: 'mM', unit: 'uM', fold: 10, count: 3, volumeUL: 90, overagePct: 10,
    discardLast: false,
  });
  assert.ok(r.ok);
  assert.equal(r.topDefaulted, true);
  close(r.topConc, 1000);                  // 10 mM ÷ 10 = 1000 µM
  const V = 99;                            // 90 µL × 1.10
  close(r.transferUL, V / 9);
  close(r.rows[0].transferUL + r.rows[0].diluentUL, V + V / 9);
  close(r.rows[0].transferUL, (V + V / 9) / 10);
  close(r.rows[2].finalUL, V + V / 9);     // kept, not discarded
  assert.equal(r.rows[2].discardUL, 0);
  assert.deepEqual(plain(r.rows.map((x) => x.name)), ['1', '2', '3']);   // blank prefix
});

test('serial: top = stock uses the stock directly; single tube; errors', () => {
  const same = dpSerialPlan({ stock: 1, stockUnit: 'mM', unit: 'mM', top: 1, fold: 2, count: 3, volumeUL: 50 });
  assert.ok(same.ok);
  assert.equal(same.rows[0].diluentUL, 0);
  close(same.rows[0].transferUL, 100);
  const one = dpSerialPlan({ stock: 1, stockUnit: 'mM', unit: 'mM', top: 0.5, fold: 2, count: 1, volumeUL: 50 });
  assert.ok(one.ok);
  close(one.rows[0].transferUL, 25);
  close(one.rows[0].finalUL, 50);
  const bad = dpSerialPlan({ stock: NaN, stockUnit: 'mM', unit: 'mM', fold: 1, count: 2.5, volumeUL: -1 });
  assert.equal(bad.ok, false);
  assert.deepEqual(plain(Object.keys(bad.errors).sort()), ['count', 'fold', 'stock', 'volume']);
  const hi = dpSerialPlan({ stock: 1, stockUnit: 'mM', unit: 'mM', top: 2, fold: 2, count: 3, volumeUL: 50 });
  assert.match(hi.problem, /higher than the stock/);
  const mw = dpSerialPlan({ stock: 1, stockUnit: 'mM', unit: 'ug/mL', fold: 2, count: 3, volumeUL: 50 });
  assert.equal(mw.unitCode, 'needs-mw');
  assert.equal(mw.ok, false);
});

test('serial: low volumes are flagged per step with a stock pre-dilution hint', () => {
  // 100 mM stock → 10 nM top in 20 µL (+ T): tiny stock volume
  const r = dpSerialPlan({ stock: 100, stockUnit: 'mM', unit: 'nM', top: 10, fold: 3, count: 4, volumeUL: 20, minUL: 0.1 });
  assert.ok(r.ok);
  assert.ok(r.lowVolumes.some((s) => s.what === 'stock' && s.tube === '1'));
  assert.ok(r.preDilution);
  assert.ok(r.preDilution.volUL >= 0.1);
});

// ── Custom series ───────────────────────────────────────────────────────────

test('custom parallel: each tube straight from stock', () => {
  const r = dpCustomPlan({
    stock: 2, stockUnit: 'mg/mL', unit: 'ug/mL', method: 'parallel', volumeUL: 100, overagePct: 0,
    rows: [{ name: 'A', conc: 1000 }, { conc: 500 }, { conc: 25 }], prefix: 'Std', start: 1,
  });
  assert.ok(r.ok);
  assert.deepEqual(plain(r.rows.map((x) => x.name)), ['A', 'Std2', 'Std3']);
  close(r.rows[0].transferUL, 50);
  close(r.rows[1].transferUL, 25);
  close(r.rows[2].transferUL, 1.25);
  close(r.rows[2].diluentUL, 98.75);
  assert.ok(r.rows.every((x) => x.source === null));
  close(r.stockUL, 76.25);
});

test('custom serial: back-calculated from the last tube', () => {
  // 1000 → 500 → 100 µg/mL, 100 µL each, stock 2 mg/mL
  const r = dpCustomPlan({
    stock: 2, stockUnit: 'mg/mL', unit: 'ug/mL', method: 'serial', volumeUL: 100, overagePct: 0,
    rows: [{ conc: 1000 }, { conc: 500 }, { conc: 100 }], prefix: 'S', start: 1,
  });
  assert.ok(r.ok);
  // tube 3: total 100, takes 100×100/500 = 20 from S2
  close(r.rows[2].transferUL, 20);
  close(r.rows[2].diluentUL, 80);
  // tube 2: total 120, takes 120×500/1000 = 60 from S1
  close(r.rows[1].transferUL, 60);
  close(r.rows[1].diluentUL, 60);
  // tube 1: total 160, takes 160×1000/2000 = 80 stock
  close(r.rows[0].transferUL, 80);
  close(r.rows[0].diluentUL, 80);
  assert.equal(r.rows[1].source, 'S1');
  assert.ok(r.rows.every((x) => x.finalUL === 100));
});

test('custom: row errors for rising targets, blanks and above-stock', () => {
  const r = dpCustomPlan({
    stock: 1, stockUnit: 'mM', unit: 'uM', method: 'serial', volumeUL: 50,
    rows: [{ conc: 100 }, { conc: 200 }, { conc: NaN }],
  });
  assert.equal(r.ok, false);
  assert.match(r.rowErrors[1], /reorder the rows or switch to parallel/);
  assert.match(r.rowErrors[2], /Enter a target/);
  const p = dpCustomPlan({
    stock: 1, stockUnit: 'mM', unit: 'uM', method: 'parallel', volumeUL: 50,
    rows: [{ conc: 100 }, { conc: 200 }, { conc: 2000 }],
  });
  assert.equal(p.rowErrors[1], undefined);  // parallel allows any order
  assert.match(p.rowErrors[2], /Higher than the stock/);
  const empty = dpCustomPlan({ stock: 1, stockUnit: 'mM', unit: 'uM', volumeUL: 50, rows: [] });
  assert.ok(empty.errors.rows);
});

// ── Formatting ──────────────────────────────────────────────────────────────

test('formatting: sig figs, scientific, volumes and two-line concentrations', () => {
  assert.equal(dpFormatSig(2.4, 3), '2.40');
  assert.equal(dpFormatSig(500, 3), '500');
  assert.equal(dpFormatSig(0.05, 3), '0.0500');
  assert.equal(dpFormatSig(12345, 3), '12,300');
  assert.equal(dpFormatSig(NaN), '—');
  assert.equal(dpFormatSci(2.4e6, 3), '2.40 × 10⁶');
  assert.equal(dpFormatSci(1.2e-7, 3), '1.20 × 10⁻⁷');
  assert.equal(dpFormatSci(0.5, 3), '0.5');
  assert.equal(dpFormatVolume(12.5), '12.5 µL');
  assert.equal(dpFormatVolume(0.1), '0.100 µL');
  assert.equal(dpFormatVolume(1500), '1.50 mL');
  assert.equal(dpFormatVolume(999.99), '1.00 mL');
  assert.equal(dpFormatVolume(0), '0 µL');
  assert.equal(dpFormatVolume(NaN), '—');

  assert.deepEqual(plain(dpFormatConc(2.4e6, 'cells/mL')),
    { main: '2.40 M cells/mL', sub: '2.40 × 10⁶ cells/mL', bestUnit: 'Mcells/mL' });
  assert.deepEqual(plain(dpFormatConc(0.5, 'uM')), { main: '500 nM', sub: '0.5 µM', bestUnit: 'nM' });
  assert.deepEqual(plain(dpFormatConc(500, 'nM')), { main: '500 nM', sub: '', bestUnit: 'nM' });
  assert.equal(dpFormatConc(2, 'pct_wv').main, '2.00 % w/v');
  assert.equal(dpFormatConc(2, 'pct_wv').sub, '');
  assert.equal(dpFormatConc(NaN, 'uM').main, '—');
  assert.equal(dpTubeName('S', 1, 0), 'S1');
  assert.equal(dpTubeName('Std-', 0, 3), 'Std-3');
  assert.equal(dpUnit('Mcells/mL').label, 'M cells/mL');
});

// ── Pipette accuracy model (ISO 8655-2:2002 Table 1) ────────────────────────

test('dpPipetteFor: best pipette, ISO limits, split and out-of-range volumes', () => {
  const p10 = dpPipetteFor(10);
  assert.equal(p10.pipette.name, 'P10');
  close(p10.errUL, Math.hypot(0.12, 0.08));
  close(p10.rel, Math.hypot(0.12, 0.08) / 10);
  assert.equal(p10.fill, 1);
  // A 2.5 µL nominal volume uses the 5 µL row (§7.2): its limit (0.146 µL) is no
  // tighter than a P10's (0.144 µL), so the P2.5 only wins below 1 µL (10 % of P10).
  assert.equal(dpPipetteFor(2.5).pipette.name, 'P10');
  assert.equal(dpPipetteFor(0.5).pipette.name, 'P2.5');
  close(dpPipetteFor(0.5).errUL, Math.hypot(0.125, 0.075));
  assert.equal(dpPipetteFor(15).pipette.name, 'P20');          // P20 at 75 % beats P100 at 15 %
  assert.equal(dpPipetteFor(150).pipette.name, 'P200');
  const big = dpPipetteFor(1500);                               // 2 × 750 µL with P1000
  assert.equal(big.pipette.name, 'P1000');
  assert.equal(big.draws, 2);
  close(big.errUL, Math.hypot(16, 3 * Math.SQRT2));
  const tiny = dpPipetteFor(0.1);                               // below 10 % of P2.5
  assert.equal(tiny.inRange, false);
  assert.equal(dpPipetteFor(0), null);
});

test('dpStepError / dpPlanError combine draw and diluent errors', () => {
  // 10 µL (P10) + 90 µL (P100): (0.9 × 1.442 %)² + (0.854/100)²
  const e = dpStepError(10, 90);
  const expect = Math.hypot(0.9 * Math.hypot(0.12, 0.08) / 10, Math.hypot(0.8, 0.3) / 100);
  close(e, expect);
  assert.equal(dpStepError(50, 0), 0);                          // no diluent: concentration unchanged
  assert.ok(Number.isNaN(dpStepError(0, 10)));
  close(dpPlanError([{ transferUL: 10, diluentUL: 90 }, { transferUL: 10, diluentUL: 90 }]), expect * Math.SQRT2);
});

// ── Multi-step dilution ─────────────────────────────────────────────────────

const MS = { stock: 10, stockUnit: 'mM', target: 5, unit: 'nM', volumeUL: 200, overagePct: 10, fold: 10,
  floorUL: 1, minInterUL: 20, prefix: 'S', start: 1 };
const shape = (r) => plain(r.rows.map((x) => [x.name, +x.fold.toPrecision(6), +x.transferUL.toPrecision(6), +x.diluentUL.toPrecision(6)]));

test('multi-step regular: fewest 1:10 steps above the floor, smallest intermediates', () => {
  // D = 2×10⁶, V = 220 µL. One step needs 0.00011 µL; four 1:10 intermediates
  // leave 1:200 for the last step → 1.1 µL ≥ 1 µL. Intermediates: max(1.1 × 1.1, 10 × 1, 20) = 20 µL.
  const r = dpMultiStepPlan({ ...MS, strategy: 'regular' });
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.deepEqual(shape(r), [
    ['I1', 10, 2, 18], ['I2', 10, 2, 18], ['I3', 10, 2, 18], ['I4', 10, 2, 18], ['S1', 200, 1.1, 218.9],
  ]);
  assert.deepEqual(plain(r.rows.map((x) => x.source)), [null, 'I1', 'I2', 'I3', 'I4']);
  close(r.rows[1].conc, 100000);                                // 100 µM in nM
  assert.equal(r.rows[4].conc, 5);
  close(r.stockUL, 2);
  close(r.rows[3].finalUL, 20 - 1.1);                           // left over in I4
  close(r.wasteUL, 18 * 3 + 18.9);
  assert.ok(r.errorRel > 0.15 && r.errorRel < 0.25);            // 2 µL draws, 20 % of a P10
});

test('multi-step best accuracy: fewer, larger, full-pipette draws', () => {
  const reg = dpMultiStepPlan({ ...MS, strategy: 'regular' });
  const r = dpMultiStepPlan({ ...MS, strategy: 'best' });
  assert.ok(r.ok);
  assert.deepEqual(shape(r), [['I1', 100, 10, 990], ['I2', 100, 10, 990], ['I3', 50, 20, 980], ['S1', 4, 55, 165]]);
  assert.ok(r.errorRel < reg.errorRel / 4);
  assert.ok(Math.abs(r.errorRel - 0.0307) < 0.001, String(r.errorRel));
  close(r.stockUL, 10);
  // The final tube is exactly V × (1 + overage)
  close(r.rows.at(-1).transferUL + r.rows.at(-1).diluentUL, 220);
});

test('multi-step best accuracy respects the available stock, else picks the best anyway', () => {
  const D7 = { ...MS, target: 1, overagePct: 0, strategy: 'best' };   // 10 mM → 1 nM, D = 10⁷
  const free = dpMultiStepPlan(D7);
  assert.deepEqual(shape(free).map((x) => x[1]), [100, 100, 100, 10]);
  close(free.stockUL, 10);
  const capped = dpMultiStepPlan({ ...D7, availableUL: 3 });
  assert.ok(capped.stockUL <= 3 + 1e-9, String(capped.stockUL));
  assert.ok(capped.errorRel > free.errorRel);
  const none = dpMultiStepPlan({ ...D7, availableUL: 0.001 });
  assert.deepEqual(shape(none), shape(free));
});

test('multi-step: one step when enough, tiny final volumes, errors', () => {
  const one = dpMultiStepPlan({ ...MS, target: 2, unit: 'mM', strategy: 'regular' });   // 1:5
  assert.deepEqual(shape(one), [['S1', 5, 44, 176]]);
  const same = dpMultiStepPlan({ ...MS, target: 10, unit: 'mM' });
  assert.equal(same.rows.length, 1);
  assert.equal(same.rows[0].diluentUL, 0);
  // 5 µL final at 1:1000: the last step still dilutes (1:5, 1 µL), the last intermediate takes the remainder.
  const tiny = dpMultiStepPlan({ ...MS, target: 10, unit: 'uM', volumeUL: 5, overagePct: 0 });
  assert.deepEqual(shape(tiny), [['I1', 10, 2, 18], ['I2', 10, 2, 18], ['I3', 2, 10, 10], ['S1', 5, 1, 4]]);
  assert.match(dpMultiStepPlan({ ...MS, volumeUL: 0.5, overagePct: 0 }).problem, /smaller than your minimum/);
  assert.match(dpMultiStepPlan({ ...MS, target: 20, unit: 'mM' }).problem, /can’t concentrate/);
  const bad = dpMultiStepPlan({ ...MS, fold: 1, floorUL: 0, minInterUL: -1, target: NaN });
  assert.deepEqual(plain(Object.keys(bad.errors).sort()), ['floor', 'fold', 'minInter', 'target']);
  const mw = dpMultiStepPlan({ ...MS, unit: 'ng/mL' });
  assert.equal(mw.unitCode, 'needs-mw');
});
