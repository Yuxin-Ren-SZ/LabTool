/**
 * Unit tests for tools/centrifuge-calc/centrifuge-core.js (D-28).
 * Run: node --test tests/unit/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserJs } from './helpers.mjs';

const c = loadBrowserJs('tools/centrifuge-calc/centrifuge-core.js');
const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= Math.abs(b) * rel, `${a} ≈ ${b}`);
const plain = (v) => JSON.parse(JSON.stringify(v));

test('RPM → RCF matches the textbook 1.118e-5 · r(cm) · RPM²', () => {
  for (const [rpm, cm] of [[1000, 10], [4000, 16.8], [13000, 8.4]]) {
    near(c.cfSolve({ value: rpm, unit: 'rpm', radiusMm: cm * 10 }).at.rcf, 1.118e-5 * cm * rpm * rpm, 5e-4);
  }
});

test('RCF → RPM: 300 × g at 168 mm is 1,264 RPM', () => {
  const r = c.cfSolve({ value: 300, unit: 'rcf', radiusMm: 168, step: 1 });
  assert.equal(r.at.rpm, 1264);
  assert.equal(r.solvedFor, 'speed');
  near(r.exact.rpm, 1263.7, 1e-4);
});

test('hand-worked units: 60 RPM is 1 rev/s, 2π rad/s, and 4π² m/s² at 1 m', () => {
  const { at } = c.cfSolve({ value: 60, unit: 'rpm', radiusMm: 1000 });
  near(at.hz, 1);
  near(at.rads, 2 * Math.PI);
  near(at.ms2, 4 * Math.PI ** 2);
  near(at.rcf, 4 * Math.PI ** 2 / 9.80665);
});

test('every unit round-trips through the others', () => {
  const all = c.cfFromOmega(500, 95);
  for (const u of Object.keys(c.CF_UNITS)) near(c.cfToOmega(all[u], u, 95), 500);
});

test('radius units', () => {
  near(c.cfRadiusMm(16.8, 'cm'), 168);
  near(c.cfRadiusMm(2, 'in'), 50.8);
  for (const [v, u] of [[0, 'mm'], [-1, 'mm'], [NaN, 'mm'], [5, 'm'], [5, 'toString']]) assert.ok(Number.isNaN(c.cfRadiusMm(v, u)));
});

test('missing or bad input: speed units work without a radius, forces ask for one', () => {
  const s = c.cfSolve({ value: 3000, unit: 'rpm', radiusMm: NaN });
  assert.equal(s.ok, true);
  near(s.at.hz, 50);
  assert.ok(Number.isNaN(s.at.rcf));
  assert.deepEqual(plain(c.cfSolve({ value: 300, unit: 'rcf', radiusMm: NaN })), { ok: false, need: 'radius' });
  for (const value of [NaN, 0, -5, Infinity]) assert.equal(c.cfSolve({ value, unit: 'rpm', radiusMm: 100 }).need, 'value');
});

test('rounding to the speed step: values describe the rounded speed', () => {
  const r = c.cfSolve({ value: 300, unit: 'rcf', radiusMm: 168, step: 100 });
  assert.equal(r.at.rpm, 1300);
  near(r.at.rcf, 317.5, 1e-3);
  near(r.deviation, r.at.rcf / 300 - 1);
  assert.equal(c.cfRoundRpm(20, 100), 100, 'never rounds to 0');
  assert.equal(c.cfSolve({ value: 1234, unit: 'rpm', radiusMm: 168, step: 100 }).at.rpm.toFixed(6), '1234.000000', 'speed input is not rounded');
});

test('maximum speed: exact limit allowed, rounding never crosses it, above it flagged', () => {
  assert.equal(c.cfRoundRpm(3960, 100, 3980), 3900);
  for (const [value, unit] of [[4000, 'rpm'], [4000 / 60, 'hz'], [4000 * 2 * Math.PI / 60, 'rads']]) {
    assert.equal(c.cfSolve({ value, unit, radiusMm: 168, maxRpm: 4000 }).overMax, false, unit);
  }
  const over = c.cfSolve({ value: 5000, unit: 'rcf', radiusMm: 168, step: 10, maxRpm: 4000 });
  assert.equal(over.overMax, true);
  near(over.maxRcf, 3005.8, 1e-3);
});

test('cfFormat', () => {
  assert.deepEqual([12345.6, 45.67, 3.456, 0.01234, 100, 0, NaN, Infinity].map((n) => c.cfFormat(n)),
    ['12,346', '45.7', '3.46', '0.012', '100', '0', '—', '—']);
});

test('saved rotors: clean-up drops bad entries and keeps rotors saved without a centrifuge', () => {
  assert.deepEqual(plain(c.cfCleanRotors('junk')), []);
  const list = c.cfCleanRotors([null, { name: 'Old', radius: '10', unit: 'cm', maxRpm: '4000' }, { name: 'old', radius: '9', unit: 'cm' },
    { name: 'B', radius: 9, unit: 'cm' }, { name: 'C', radius: '9', unit: 'm' }, { name: 'D', radius: '9', unit: 'cm', fits: [] },
    { name: 'E', radius: '9', unit: 'cm', fits: [{ centrifuge: 'X' }, { centrifuge: 'x' }, { centrifuge: ' ' }] }]);
  assert.deepEqual(plain(list), [
    { name: 'Old', radius: '10', unit: 'cm', fits: [{ centrifuge: 'Unknown centrifuge', maxRpm: '4000' }] },
    { name: 'E', radius: '9', unit: 'cm', fits: [{ centrifuge: 'X', maxRpm: '' }] }]);
});

test('saved rotors: many-to-many pairs, own maximum per centrifuge, one radius per rotor', () => {
  const pair = (rotor, centrifuge, radius, maxRpm) => ({ rotor, centrifuge, radius, unit: 'mm', maxRpm });
  let list = c.cfSavePair([], pair('R1', 'Big', '168', '4000'));
  list = c.cfSavePair(list, pair('r1', 'Small', '170', '3000'));
  list = c.cfSavePair(list, pair('R2', 'big', '90', ''));
  assert.deepEqual(plain(c.cfCentrifuges(list)), ['Big', 'Small']);
  assert.deepEqual(plain(c.cfFindRotor(list, 'R1')), { name: 'R1', radius: '170', unit: 'mm',
    fits: [{ centrifuge: 'Big', maxRpm: '4000' }, { centrifuge: 'Small', maxRpm: '3000' }] });
  assert.equal(c.cfFindFit(list, 'R2', 'BIG').centrifuge, 'Big');
  assert.equal(c.cfFindFit(list, 'R2', 'Small'), null);
  list = c.cfDeletePair(list, 'R1', 'big');
  assert.deepEqual(plain(c.cfFindRotor(list, 'R1').fits), [{ centrifuge: 'Small', maxRpm: '3000' }]);
  list = c.cfDeletePair(list, 'R1', 'Small');
  assert.equal(c.cfFindRotor(list, 'R1'), null, 'no centrifuge left');
  assert.equal(list.length, 1);
});
