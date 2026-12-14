/**
 * Unit tests for assets/js/labtools-chart.js — pure parts (palette, ticks,
 * scales, tick formatting). SVG/PNG export is covered by
 * tests/e2e/plate-binder.test.mjs (needs a real browser).
 * Run: node --test tests/unit/
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserJs } from './helpers.mjs';

const ctx = loadBrowserJs('assets/js/labtools-chart.js');
const plain = (v) => JSON.parse(JSON.stringify(v));
const eq = (actual, expected, msg) => assert.deepEqual(plain(actual), expected, msg);
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('globals: only the public API is exported', () => {
  const exported = Object.keys(ctx.window).filter((k) => k !== 'addEventListener' && k !== 'document').sort();
  eq(exported, ['LABTOOLS_PALETTE', 'labtoolsExportPng', 'labtoolsExportSvg', 'labtoolsFormatTick', 'labtoolsNiceTicks',
    'labtoolsScaleLinear', 'labtoolsScaleLog', 'labtoolsSvgToPng', 'labtoolsSvgToString']);
  for (const internal of ['clean', 'niceStep', 'serializeSvg', 'measureSvg', 'stepDecimals']) assert.equal(typeof ctx[internal], 'undefined', internal);
});

test('LABTOOLS_PALETTE: 10 distinct 6-digit hex colours, frozen', () => {
  const p = ctx.LABTOOLS_PALETTE;
  assert.equal(p.length, 10);
  for (const c of p) assert.match(c, /^#[0-9A-F]{6}$/);
  assert.equal(new Set(p.map((c) => c.toUpperCase())).size, 10);
  assert.ok(Object.isFrozen(p));
  // Okabe–Ito core colours present
  for (const c of ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9', '#F0E442', '#000000']) {
    assert.ok(p.includes(c), c);
  }
});

test('labtoolsNiceTicks: common ranges', () => {
  eq(ctx.labtoolsNiceTicks(0, 100), { ticks: [0, 20, 40, 60, 80, 100], step: 20, min: 0, max: 100 });
  eq(ctx.labtoolsNiceTicks(0, 1).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  eq(ctx.labtoolsNiceTicks(0.1, 0.7).ticks, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);   // no 0.30000000000000004
  const t = ctx.labtoolsNiceTicks(3, 97);
  assert.equal(t.min, 0);
  assert.equal(t.max, 100);
  assert.equal(t.step, 20);
});

test('labtoolsNiceTicks: niced domain always contains the input', () => {
  const cases = [[0.013, 2.71], [-3.7, 12.1], [12, 13.4], [-0.004, -0.0011], [1e3, 9.9e5], [2.5e-7, 2.6e-7], [-55, 55]];
  for (const [lo, hi] of cases) {
    const r = ctx.labtoolsNiceTicks(lo, hi);
    assert.ok(r.min <= lo && r.max >= hi, `${lo}..${hi} → ${r.min}..${r.max}`);
    assert.equal(r.ticks[0], r.min);
    assert.equal(r.ticks[r.ticks.length - 1], r.max);
    assert.ok(r.ticks.length >= 2 && r.ticks.length <= 15, `${r.ticks.length} ticks`);
    for (let i = 1; i < r.ticks.length; i++) close(r.ticks[i] - r.ticks[i - 1], r.step, r.step * 1e-6);
    const mant = r.step / Math.pow(10, Math.floor(Math.log10(r.step) + 1e-12));
    assert.ok([1, 2, 5, 10].some((m) => Math.abs(mant - m) < 1e-6), `step ${r.step} is 1/2/5×10^k`);
  }
});

test('labtoolsNiceTicks: negatives and zero crossing', () => {
  const r = ctx.labtoolsNiceTicks(-3.7, 12.1);
  eq(r.ticks, [-4, -2, 0, 2, 4, 6, 8, 10, 12, 14]);
  const n = ctx.labtoolsNiceTicks(-100, -20);
  eq(n.ticks, [-100, -80, -60, -40, -20]);
  assert.ok(!r.ticks.some((x) => Object.is(x, -0)));
});

test('labtoolsNiceTicks: min === max, swapped, non-finite', () => {
  const same = ctx.labtoolsNiceTicks(5, 5);
  assert.ok(same.min < 5 && same.max > 5);
  assert.ok(same.ticks.includes(5));
  const zero = ctx.labtoolsNiceTicks(0, 0);
  eq(zero.ticks, [-1, -0.5, 0, 0.5, 1]);
  eq(ctx.labtoolsNiceTicks(100, 0), plain(ctx.labtoolsNiceTicks(0, 100)));
  eq(ctx.labtoolsNiceTicks(NaN, NaN).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1]);
  const one = ctx.labtoolsNiceTicks(NaN, 10);
  assert.ok(one.min < 10 && one.max > 10);
  assert.ok(!ctx.labtoolsNiceTicks(Infinity, -Infinity).ticks.some(Number.isNaN));
});

test('labtoolsNiceTicks: tiny and huge ranges', () => {
  const tiny = ctx.labtoolsNiceTicks(1e-9, 3e-9);
  eq(tiny.ticks, [1e-9, 1.5e-9, 2e-9, 2.5e-9, 3e-9]);
  const huge = ctx.labtoolsNiceTicks(0, 3.2e12);
  assert.equal(huge.step, 5e11);
  eq(huge.ticks, [0, 5e11, 1e12, 1.5e12, 2e12, 2.5e12, 3e12, 3.5e12]);
  const narrow = ctx.labtoolsNiceTicks(1000000, 1000001);
  assert.ok(narrow.ticks.length >= 3);
  assert.ok(narrow.min <= 1000000 && narrow.max >= 1000001);
});

test('labtoolsNiceTicks: count hint', () => {
  assert.equal(ctx.labtoolsNiceTicks(0, 100, 10).step, 10);
  assert.equal(ctx.labtoolsNiceTicks(0, 100, 2).step, 50);
  assert.equal(ctx.labtoolsNiceTicks(0, 100, 0).step, 20);     // invalid → default 5
  assert.equal(ctx.labtoolsNiceTicks(0, 100, 'x').step, 20);
  assert.ok(ctx.labtoolsNiceTicks(0, 1, 1).ticks.length >= 2);
  // huge counts are clamped (≤ 50) so the ticks still reach max
  for (const c of [1e6, 500, 51]) {
    const r = ctx.labtoolsNiceTicks(0, 1, c);
    assert.equal(r.ticks.at(-1), r.max);
    assert.equal(r.max, 1);
    assert.ok(r.ticks.length <= 101, `${r.ticks.length} ticks`);
  }
  assert.equal(ctx.labtoolsNiceTicks(0, 100, 1e6).step, ctx.labtoolsNiceTicks(0, 100, 50).step);
});

test('labtoolsNiceTicks: extreme ranges stay finite', () => {
  for (const [lo, hi] of [[-1e308, 1e308], [-Number.MAX_VALUE, Number.MAX_VALUE], [0, Number.MAX_VALUE],
    [Number.MAX_VALUE, Number.MAX_VALUE], [5e-324, 1e-323], [0, 5e-324], [-1e-300, 1e-300]]) {
    const r = ctx.labtoolsNiceTicks(lo, hi);
    assert.ok(Number.isFinite(r.step) && r.step > 0, `step ${r.step} for ${lo}..${hi}`);
    assert.ok(Number.isFinite(r.min) && Number.isFinite(r.max), `${r.min}..${r.max}`);
    assert.ok(r.ticks.length >= 2 && r.ticks.every(Number.isFinite), `${lo}..${hi} → ${r.ticks}`);
    assert.ok(r.min <= lo && r.max >= hi);
  }
});

test('labtoolsScaleLinear: map, invert, reversed range, accessors, ticks', () => {
  const y = ctx.labtoolsScaleLinear([0, 10], [100, 0]);   // SVG y axis
  assert.equal(y(0), 100);
  assert.equal(y(10), 0);
  assert.equal(y(2.5), 75);
  assert.equal(y(12), -20);                                // no clamping
  assert.equal(y.invert(75), 2.5);
  assert.equal(y.invert(y(7.3)), 7.3);
  eq(y.domain(), [0, 10]);
  eq(y.range(), [100, 0]);
  eq(y.ticks(), [0, 2, 4, 6, 8, 10]);
  const x = ctx.labtoolsScaleLinear([-1, 1], [0, 200]);
  assert.equal(x(0), 100);
  close(x.invert(150), 0.5);
  eq(ctx.labtoolsScaleLinear([0.13, 0.87], [0, 1]).ticks(), [0.2, 0.4, 0.6, 0.8]);  // inside domain only
  // degenerate
  const d = ctx.labtoolsScaleLinear([5, 5], [0, 100]);
  assert.equal(d(5), 50);
  assert.equal(d(99), 50);
  const r = ctx.labtoolsScaleLinear([0, 1], [40, 40]);
  assert.equal(r.invert(40), 0);
});

test('labtoolsScaleLog: map, invert, invalid values, ticks', () => {
  const s = ctx.labtoolsScaleLog([1, 1e6], [0, 600]);
  close(s(1), 0);
  close(s(1000), 300);
  close(s(1e6), 600);
  assert.equal(s.invert(300), 1000);
  assert.equal(s.invert(s(42)), 42);
  assert.ok(Number.isNaN(s(0)));
  assert.ok(Number.isNaN(s(-5)));
  eq(s.domain(), [1, 1e6]);
  eq(s.range(), [0, 600]);
  eq(s.ticks(), [1, 10, 100, 1000, 10000, 100000, 1000000]);
  eq(ctx.labtoolsScaleLog([1, 50], [0, 1]).ticks(), [1, 2, 5, 10, 20, 50]);
  assert.ok(ctx.labtoolsScaleLog([1, 1e20], [0, 1]).ticks().length <= 10);
  const b2 = ctx.labtoolsScaleLog([1, 1024], [0, 10], 2);
  close(b2(32), 5);
  assert.equal(b2.invert(5), 32);
  const bad = ctx.labtoolsScaleLog([0, 100], [0, 1]);
  assert.ok(Number.isNaN(bad(10)));
  eq(bad.ticks(), []);
});

test('labtoolsFormatTick: decimals follow the step', () => {
  assert.equal(ctx.labtoolsFormatTick(0.30000000000000004, 0.1), '0.3');
  assert.equal(ctx.labtoolsFormatTick(1.25, 0.25), '1.25');
  assert.equal(ctx.labtoolsFormatTick(1, 0.5), '1.0');
  assert.equal(ctx.labtoolsFormatTick(0, 0.5), '0.0');
  assert.equal(ctx.labtoolsFormatTick(40, 20), '40');
  assert.equal(ctx.labtoolsFormatTick(-2, 2), '-2');
  assert.equal(ctx.labtoolsFormatTick(-0.0000001, 0.1), '0.0');   // no "-0.0"
  assert.equal(ctx.labtoolsFormatTick(1500, 500), '1500');
  assert.equal(ctx.labtoolsFormatTick(0.0012, 0.0002), '0.0012');
  // non-1/2/5 steps keep enough precision to tell ticks apart
  assert.equal(ctx.labtoolsFormatTick(2 / 3, 1 / 3), '0.667');
  assert.equal(ctx.labtoolsFormatTick(0.375, 0.125), '0.375');
  assert.equal(ctx.labtoolsFormatTick(3.75, 1.25), '3.75');
  assert.equal(ctx.labtoolsFormatTick(7.5e5, 2.5e5), '7.5e5');
  assert.equal(ctx.labtoolsFormatTick(1.25e-5, 1.25e-5), '1.25e-5');
});

test('labtoolsFormatTick: exponent for huge/tiny, no step, non-finite', () => {
  assert.equal(ctx.labtoolsFormatTick(1e6, 2e5), '1e6');
  assert.equal(ctx.labtoolsFormatTick(1.2e6, 2e5), '1.2e6');
  assert.equal(ctx.labtoolsFormatTick(2e5, 2e5), '2e5');           // notation follows the step…
  assert.equal(ctx.labtoolsFormatTick(0, 2e5), '0');
  assert.equal(ctx.labtoolsFormatTick(250000, 50000), '250000');   // …not the value
  assert.equal(ctx.labtoolsFormatTick(5e-5, 1e-5), '5e-5');
  assert.equal(ctx.labtoolsFormatTick(2.5e-5), '2.5e-5');
  assert.equal(ctx.labtoolsFormatTick(-3e-7), '-3e-7');
  assert.equal(ctx.labtoolsFormatTick(1e9), '1e9');
  assert.equal(ctx.labtoolsFormatTick(0, 1e-5), '0');
  assert.equal(ctx.labtoolsFormatTick(1 / 3), '0.333333');
  assert.equal(ctx.labtoolsFormatTick(999999.7), '1e6');     // rounds into exponent range
  assert.equal(ctx.labtoolsFormatTick(999999.4), '999999');
  assert.equal(ctx.labtoolsFormatTick(-1234567), '-1.23457e6');
  assert.equal(ctx.labtoolsFormatTick(12.5), '12.5');
  assert.equal(ctx.labtoolsFormatTick(0), '0');
  assert.equal(ctx.labtoolsFormatTick(NaN), '—');
  assert.equal(ctx.labtoolsFormatTick(Infinity, 1), '—');
  assert.equal(ctx.labtoolsFormatTick('2.5', 0.5), '2.5');
});

test('ticks + format compose without float noise', () => {
  for (const [lo, hi] of [[0, 0.7], [0.013, 2.71], [-1.2, 0.3], [0, 3e-3]]) {
    const r = ctx.labtoolsNiceTicks(lo, hi);
    for (const t of r.ticks) {
      const s = ctx.labtoolsFormatTick(t, r.step);
      assert.ok(s.length <= 8, `${t} → ${s}`);
      assert.ok(!/0{5,}[1-9]|9{4,}/.test(s), `${t} → ${s}`);
      close(Number(s), t, r.step * 1e-6);
    }
  }
});
