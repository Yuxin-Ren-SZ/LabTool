/**
 * Unit tests for assets/js/labtools-rows.js (pure helpers & VM load).
 * Run: node --test tests/unit/rows.test.mjs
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
vm.runInContext(
  readFileSync(join(ROOT, 'assets/js/labtools-rows.js'), 'utf8'),
  ctx,
  { filename: 'assets/js/labtools-rows.js' },
);

const {
  labtoolsRowsMove,
  labtoolsRowsDropIndex,
  labtoolsRowsParseValue,
  labtoolsRowsFormatValue,
  labtoolsEditableRows,
} = ctx;

test('labtools-rows.js loads cleanly in node:vm without a DOM', () => {
  assert.equal(typeof labtoolsRowsMove, 'function');
  assert.equal(typeof labtoolsRowsDropIndex, 'function');
  assert.equal(typeof labtoolsRowsParseValue, 'function');
  assert.equal(typeof labtoolsRowsFormatValue, 'function');
  assert.equal(typeof labtoolsEditableRows, 'function');
});

const clone = (v) => JSON.parse(JSON.stringify(v));

test('labtoolsRowsMove: reorders without mutating input and clamps bounds', () => {
  const src = ['a', 'b', 'c', 'd'];
  assert.deepEqual(clone(labtoolsRowsMove(src, 0, 2)), ['b', 'c', 'a', 'd']);
  assert.deepEqual(clone(labtoolsRowsMove(src, 3, 0)), ['d', 'a', 'b', 'c']);
  assert.deepEqual(clone(labtoolsRowsMove(src, 1, 1)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(src, ['a', 'b', 'c', 'd'], 'input array must not be mutated');

  // Out-of-range indexes clamp
  assert.deepEqual(clone(labtoolsRowsMove(['x', 'y', 'z'], -5, 99)), ['y', 'z', 'x']);
  assert.deepEqual(clone(labtoolsRowsMove(['x', 'y', 'z'], 99, -2)), ['z', 'x', 'y']);
  assert.deepEqual(clone(labtoolsRowsMove([], 0, 1)), []);
  assert.deepEqual(clone(labtoolsRowsMove(null, 0, 1)), []);
});

test('labtoolsRowsDropIndex: computes target index from row midpoints', () => {
  const mids = [50, 100, 150, 200];
  // Dragging row 0 (mid 50) down past row 1 (100) and row 2 (150), stopping at 175 -> index 2
  assert.equal(labtoolsRowsDropIndex(mids, 0, 175), 2);
  // Dragging row 0 past all rows (250) -> last index 3
  assert.equal(labtoolsRowsDropIndex(mids, 0, 250), 3);
  // Dragging row 3 (200) up above all rows (10) -> index 0
  assert.equal(labtoolsRowsDropIndex(mids, 3, 10), 0);
  // Dragging row 2 (150) slightly up to 120 -> stays at 2 (50 and 100 are < 120)
  assert.equal(labtoolsRowsDropIndex(mids, 2, 120), 2);
  // Dragging row 2 up past 100 to 80 -> index 1
  assert.equal(labtoolsRowsDropIndex(mids, 2, 80), 1);
  // Empty / invalid input
  assert.equal(labtoolsRowsDropIndex([], 0, 50), 0);
  assert.equal(labtoolsRowsDropIndex(null, 0, 50), 0);
});

test('labtoolsRowsParseValue: parses checkbox, number, stepper, text', () => {
  // Checkbox
  assert.equal(labtoolsRowsParseValue('checkbox', true), true);
  assert.equal(labtoolsRowsParseValue('checkbox', 'true'), true);
  assert.equal(labtoolsRowsParseValue('checkbox', 'on'), true);
  assert.equal(labtoolsRowsParseValue('checkbox', false), false);
  assert.equal(labtoolsRowsParseValue('checkbox', ''), false);

  // Number & stepper (uses labtoolsParseNumber when loaded)
  assert.equal(labtoolsRowsParseValue('number', '1,500'), 1500);
  assert.equal(labtoolsRowsParseValue('number', ' 2.5 '), 2.5);
  assert.equal(labtoolsRowsParseValue('stepper', '30'), 30);
  assert.equal(labtoolsRowsParseValue('number', ''), '');
  assert.equal(labtoolsRowsParseValue('number', '   '), '');
  assert.equal(labtoolsRowsParseValue('number', null), '');
  assert.equal(labtoolsRowsParseValue('number', 42), 42);
  assert.equal(labtoolsRowsParseValue('number', NaN), '');
  // Unparseable text stays raw string so validation can flag it
  assert.equal(labtoolsRowsParseValue('number', 'abc'), 'abc');

  // Text / select
  assert.equal(labtoolsRowsParseValue('text', 'PBS'), 'PBS');
  assert.equal(labtoolsRowsParseValue('text', null), '');
  assert.equal(labtoolsRowsParseValue('select', 'mg'), 'mg');
});

test('labtoolsRowsFormatValue: formats values back to control representations', () => {
  assert.equal(labtoolsRowsFormatValue('checkbox', true), true);
  assert.equal(labtoolsRowsFormatValue('checkbox', 1), true);
  assert.equal(labtoolsRowsFormatValue('checkbox', '1'), true);
  assert.equal(labtoolsRowsFormatValue('checkbox', false), false);

  assert.equal(labtoolsRowsFormatValue('number', 0), '0');
  assert.equal(labtoolsRowsFormatValue('number', 12.5), '12.5');
  assert.equal(labtoolsRowsFormatValue('number', NaN), '');
  assert.equal(labtoolsRowsFormatValue('number', null), '');
  assert.equal(labtoolsRowsFormatValue('number', undefined), '');
  assert.equal(labtoolsRowsFormatValue('text', '70% EtOH'), '70% EtOH');
});
