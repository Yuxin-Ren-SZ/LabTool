/**
 * Unit tests for assets/js/labtools-hemocytometer.js (pure section) and
 * tools/seeding-calc/seeding-core.js. Run: node --test tests/unit/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-calc.js', ['MODES']);
for (const f of ['assets/js/labtools-common.js', 'assets/js/labtools-hemocytometer.js', 'tools/seeding-calc/seeding-core.js']) {
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('globalThis.__sc = { SC_VESSELS, LABTOOLS_HEMO_LIMITS };', ctx);

test('labtoolsHemoCalc: matches calcCellDensity for every mode', () => {
  for (const m of ctx.MODES) {
    const r = ctx.labtoolsHemoCalc({ modeId: m.id, live1: '80', df: '20' });
    assert.equal(r.ok, true);
    assert.equal(r.density, ctx.calcCellDensity(80, m.multiplier, 20));
  }
  const r = ctx.labtoolsHemoCalc({ modeId: 3, live1: '80', dead1: '20', df: '20', vol: '1.5' });
  assert.equal(r.density, 4000000);
  assert.equal(r.totalCells, 6000000);
  assert.equal(r.viability, 80);
  assert.equal(r.viabilityTone, 'warn');
});

test('labtoolsHemoCalc: averages two chambers, tolerant number parsing', () => {
  const r = ctx.labtoolsHemoCalc({ modeId: 4, live1: '1,000', live2: '1000', df: '2' });
  assert.equal(r.live.avg, 1000);
  assert.equal(r.live.n, 2);
  assert.equal(r.density, 20000000);
});

test('labtoolsHemoCalc: field errors block, empty DF is an error', () => {
  assert.equal(ctx.labtoolsHemoCalc({ live1: '-5', df: '20' }).ok, false);
  assert.match(ctx.labtoolsHemoCalc({ live1: '-5', df: '20' }).errors.live1, /negative/);
  assert.equal(ctx.labtoolsHemoCalc({ live1: 'abc', df: '20' }).errors.live1, 'Enter a number.');
  assert.ok(ctx.labtoolsHemoCalc({ live1: '50', df: '' }).errors.df);
  assert.ok(ctx.labtoolsHemoCalc({ live1: '50', df: '0' }).errors.df);
  assert.equal(ctx.labtoolsHemoCalc({ live1: '', df: '20' }).ok, false);
});

test('labtoolsHemoCalc: count-all ignores dead counts', () => {
  const r = ctx.labtoolsHemoCalc({ modeId: 3, live1: '100', dead1: '50', df: '2', countAll: true });
  assert.ok(Number.isNaN(r.viability));
  assert.equal(r.dead.n, 0);
});

test('labtoolsHemoCalc: viability tones', () => {
  const tone = (l, d) => ctx.labtoolsHemoCalc({ live1: String(l), dead1: String(d), df: '2' }).viabilityTone;
  assert.equal(tone(95, 5), 'good');
  assert.equal(tone(80, 20), 'warn');
  assert.equal(tone(60, 40), 'bad');
});

test('labtoolsHemoCalc: sanity warnings', () => {
  const codes = (i) => ctx.labtoolsHemoCalc(i).warnings.map((w) => w.code);
  assert.ok(codes({ modeId: 3, live1: '20', df: '2' }).includes('low-count'));
  assert.ok(!codes({ modeId: 3, live1: '200', df: '2' }).includes('low-count'));
  assert.ok(codes({ modeId: 3, live1: '1000', df: '2' }).includes('dense'));     // 250 per large square
  assert.ok(codes({ modeId: 2, live1: '250', df: '2' }).includes('dense'));      // 50 per small square
  assert.ok(codes({ modeId: 3, live1: '200', live2: '100', df: '2' }).includes('disagree'));
  assert.ok(!codes({ modeId: 3, live1: '200', live2: '190', df: '2' }).includes('disagree'));
  assert.ok(codes({ modeId: 3, live1: '200', df: '0.5' }).includes('df-below-1'));
  const zero = ctx.labtoolsHemoCalc({ modeId: 3, live1: '0', df: '20' });
  assert.equal(zero.ok, true);
  assert.equal(zero.density, 0);
  assert.ok(zero.warnings.some((w) => w.code === 'zero-count'));
});

test('formatting helpers', () => {
  assert.equal(ctx.labtoolsFormatSci(2400000), '2.40 × 10⁶');
  assert.equal(ctx.labtoolsFormatSci(999600), '1.00 × 10⁶');
  assert.equal(ctx.labtoolsFormatSci(850), '850');
  assert.equal(ctx.labtoolsFormatSci(NaN), '—');
  assert.equal(ctx.labtoolsFormatCompact(2400000), '2.40 M');
  assert.equal(ctx.labtoolsFormatCompact(850000), '850 K');
  assert.equal(ctx.labtoolsFormatCompact(999999), '1.00 M');
  assert.equal(ctx.labtoolsParseCellConc('1.5M'), 1500000);
  assert.equal(ctx.labtoolsParseCellConc('250k'), 250000);
  assert.equal(ctx.labtoolsParseCellConc('2e6'), 2000000);
  assert.equal(ctx.labtoolsParseCellConc('1,500,000'), 1500000);
  assert.ok(Number.isNaN(ctx.labtoolsParseCellConc('')));
  assert.ok(Number.isNaN(ctx.labtoolsParseCellConc('abc')));
});

test('seeding: vessel presets are complete and typical', () => {
  const ids = ctx.__sc.SC_VESSELS.map((v) => v.id);
  for (const id of ['96', '48', '24', '12', '6', 'd35', 'd60', 'd100', 't25', 't75', 't175', 'custom']) assert.ok(ids.includes(id), id);
  for (const v of ctx.__sc.SC_VESSELS) if (v.id !== 'custom') assert.ok(v.areaCm2 > 0 && v.volML > 0, v.id);
});

test('scSeedPlan: cells/well with overage', () => {
  const p = ctx.scSeedPlan({ stockConc: 1e6, stockVolML: 5, count: 24, volPerWellML: 0.5, targetMode: 'well', target: 50000, overagePct: 10 });
  assert.equal(p.ok, true);
  assert.equal(p.cellsPerWell, 50000);
  assert.ok(Math.abs(p.totalVolML - 13.2) < 1e-9);
  assert.ok(Math.abs(p.suspVolML - 1.32) < 1e-9);
  assert.ok(Math.abs(p.mediumVolML - 11.88) < 1e-9);
  assert.equal(p.seedConc, 100000);
});

test('scSeedPlan: cells/mL and cells/cm² targets', () => {
  const a = ctx.scSeedPlan({ stockConc: 1e6, count: 10, volPerWellML: 2, targetMode: 'mL', target: 1e5, overagePct: 0 });
  assert.equal(a.cellsPerWell, 2e5);
  const b = ctx.scSeedPlan({ stockConc: 1e6, count: 10, areaCm2: 9.6, volPerWellML: 2, targetMode: 'cm2', target: 1e4, overagePct: 0 });
  assert.equal(b.cellsPerWell, 96000);
  assert.ok(ctx.scSeedPlan({ stockConc: 1e6, count: 10, volPerWellML: 2, targetMode: 'cm2', target: 1e4 }).errors.area);
});

test('scSeedPlan: danger states', () => {
  const dilute = ctx.scSeedPlan({ stockConc: 1e5, count: 4, volPerWellML: 1, targetMode: 'well', target: 5e5 });
  assert.equal(dilute.ok, false);
  assert.equal(dilute.problems[0].code, 'stock-too-dilute');
  const short = ctx.scSeedPlan({ stockConc: 1e6, stockVolML: 1, count: 96, volPerWellML: 0.1, targetMode: 'well', target: 2e4 });
  assert.ok(short.problems.some((x) => x.code === 'not-enough-cells'));
  assert.ok(ctx.scSeedPlan({ stockConc: NaN, count: 1, volPerWellML: 1, target: 1 }).errors.stock);
});

test('scSeedPlan: overage > 100% warns without blocking calculation', () => {
  const hi = ctx.scSeedPlan({ stockConc: 1e6, count: 10, volPerWellML: 0.5, targetMode: 'well', target: 50000, overagePct: 150 });
  assert.equal(hi.ok, true);
  assert.equal(hi.errors.overage, undefined);
  assert.ok(hi.warnings.some((w) => w.code === 'high-overage'));
  assert.ok(Math.abs(hi.nEff - 25) < 1e-9);
  assert.ok(Math.abs(hi.totalVolML - 12.5) < 1e-9);
  assert.ok(Math.abs(hi.suspVolML - 1.25) < 1e-9);
});

test('scSolveDilution: C1V1 = C2V2', () => {
  const v1 = ctx.scSolveDilution({ solve: 'v1', c1: 4e6, c2: 5e5, v2: 10 });
  assert.equal(v1.ok, true);
  assert.equal(v1.value, 1.25);
  assert.equal(v1.mediumML, 8.75);
  assert.equal(ctx.scSolveDilution({ solve: 'v2', c1: 4e6, c2: 5e5, v1: 1 }).value, 8);
  assert.equal(ctx.scSolveDilution({ solve: 'c2', c1: 4e6, v1: 1, v2: 8 }).value, 5e5);
  const bad = ctx.scSolveDilution({ solve: 'v1', c1: 1e5, c2: 5e5, v2: 10 });
  assert.equal(bad.ok, false);
  assert.ok(bad.problem);
  assert.ok(ctx.scSolveDilution({ solve: 'v1', c1: 1e6, v2: 10 }).errors.c2);
});

test('scFormatVolume', () => {
  assert.equal(ctx.scFormatVolume(0.37), '370 µL');
  assert.equal(ctx.scFormatVolume(6.3), '6.3 mL');
  assert.equal(ctx.scFormatVolume(2500), '2.5 L');
});
