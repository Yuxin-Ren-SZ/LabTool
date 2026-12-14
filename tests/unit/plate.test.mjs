/**
 * Unit tests for assets/js/labtools-plate.js — pure geometry, well ids and the
 * selection model. The DOM binder is covered by tests/e2e/plate-binder.test.mjs.
 * Run: node --test tests/unit/
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserJs } from './helpers.mjs';

const ctx = loadBrowserJs('assets/js/labtools-plate.js');
// VM-realm arrays/objects fail cross-realm deepStrictEqual — compare as JSON.
const plain = (v) => JSON.parse(JSON.stringify(v));
const eq = (actual, expected, msg) => assert.deepEqual(plain(actual), expected, msg);

test('globals: only the public labtools*/LABTOOLS_* API is exported', () => {
  const exported = Object.keys(ctx.window).filter((k) => k !== 'addEventListener' && k !== 'document').sort();
  eq(exported, ['LABTOOLS_PLATE_FORMATS', 'labtoolsBindPlateSelection', 'labtoolsNormalizeWellId', 'labtoolsParseWellId',
    'labtoolsPlateFormat', 'labtoolsRowLabel', 'labtoolsSortWellIds', 'labtoolsWellId', 'labtoolsWellSelection',
    'labtoolsWellsInRect']);
  for (const internal of ['toPos', 'resolveFormat', 'isIndex', 'describeSelection', 'SVG_NS']) {
    assert.equal(typeof ctx[internal], 'undefined', internal);
  }
});

const FORMATS = { 6: [2, 3], 12: [3, 4], 24: [4, 6], 48: [6, 8], 96: [8, 12], 384: [16, 24], 1536: [32, 48] };

test('LABTOOLS_PLATE_FORMATS: all standard formats, frozen', () => {
  eq(Object.keys(ctx.LABTOOLS_PLATE_FORMATS), Object.keys(FORMATS));
  for (const [k, [rows, cols]] of Object.entries(FORMATS)) {
    eq(ctx.LABTOOLS_PLATE_FORMATS[k], { rows, cols });
    assert.equal(rows * cols, Number(k));
  }
  assert.ok(Object.isFrozen(ctx.LABTOOLS_PLATE_FORMATS));
  assert.ok(Object.isFrozen(ctx.LABTOOLS_PLATE_FORMATS['96']));
});

test('labtoolsPlateFormat: string/number keys, labels, custom geometry, invalid', () => {
  const f = ctx.labtoolsPlateFormat('96');
  assert.equal(f.type, '96');
  assert.equal(f.rows, 8);
  assert.equal(f.cols, 12);
  assert.equal(f.wellCount, 96);
  eq(f.rowLabels, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.equal(f.colLabels[0], '1');
  assert.equal(f.colLabels[11], '12');
  assert.equal(ctx.labtoolsPlateFormat(384).type, '384');
  const big = ctx.labtoolsPlateFormat('1536');
  assert.equal(big.rowLabels.length, 32);
  assert.equal(big.rowLabels[31], 'AF');
  assert.equal(big.colLabels[47], '48');
  // custom geometry
  assert.equal(ctx.labtoolsPlateFormat({ rows: 8, cols: 12 }).type, '96');
  const custom = ctx.labtoolsPlateFormat({ rows: 10, cols: 12 });
  assert.equal(custom.type, '10x12');
  assert.equal(custom.wellCount, 120);
  // invalid
  assert.equal(ctx.labtoolsPlateFormat('95'), null);
  assert.equal(ctx.labtoolsPlateFormat(null), null);
  assert.equal(ctx.labtoolsPlateFormat({ rows: 0, cols: 4 }), null);
  assert.equal(ctx.labtoolsPlateFormat('toString'), null);
  // fresh objects — callers may mutate
  ctx.labtoolsPlateFormat('96').rowLabels.push('Z');
  assert.equal(ctx.labtoolsPlateFormat('96').rowLabels.length, 8);
});

test('labtoolsRowLabel: A…Z, AA…AF, invalid → ""', () => {
  assert.equal(ctx.labtoolsRowLabel(0), 'A');
  assert.equal(ctx.labtoolsRowLabel(7), 'H');
  assert.equal(ctx.labtoolsRowLabel(25), 'Z');
  assert.equal(ctx.labtoolsRowLabel(26), 'AA');
  assert.equal(ctx.labtoolsRowLabel(27), 'AB');
  assert.equal(ctx.labtoolsRowLabel(31), 'AF');
  assert.equal(ctx.labtoolsRowLabel(51), 'AZ');
  assert.equal(ctx.labtoolsRowLabel(52), 'BA');
  assert.equal(ctx.labtoolsRowLabel(-1), '');
  assert.equal(ctx.labtoolsRowLabel(1.5), '');
  assert.equal(ctx.labtoolsRowLabel('3'), '');
});

test('labtoolsWellId / labtoolsParseWellId: round-trip every well of every format', () => {
  for (const [k, [rows, cols]] of Object.entries(FORMATS)) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const id = ctx.labtoolsWellId(r, c);
        const p = ctx.labtoolsParseWellId(id, k);
        assert.ok(p, `${id} on ${k}`);
        assert.equal(p.row, r);
        assert.equal(p.col, c);
        assert.equal(ctx.labtoolsNormalizeWellId(id.toLowerCase(), k), id);
      }
    }
  }
  assert.equal(ctx.labtoolsWellId(1, 11), 'B12');
  assert.equal(ctx.labtoolsWellId(31, 47), 'AF48');
  assert.equal(ctx.labtoolsWellId(-1, 0), '');
  assert.equal(ctx.labtoolsWellId(0, 2.5), '');
});

test('labtoolsParseWellId: case, padding, whitespace, junk', () => {
  eq(ctx.labtoolsParseWellId('B12'), { row: 1, col: 11 });
  eq(ctx.labtoolsParseWellId('b12'), { row: 1, col: 11 });
  eq(ctx.labtoolsParseWellId('B012'), { row: 1, col: 11 });
  eq(ctx.labtoolsParseWellId('  b0012 '), { row: 1, col: 11 });
  eq(ctx.labtoolsParseWellId('af48'), { row: 31, col: 47 });
  eq(ctx.labtoolsParseWellId('A01'), { row: 0, col: 0 });
  for (const bad of ['', 'B', '12', 'B0', 'B00', 'B-1', 'B1.5', '1B', 'B 12', null, undefined, 12, {}]) {
    assert.equal(ctx.labtoolsParseWellId(bad), null, String(bad));
  }
  assert.equal(ctx.labtoolsNormalizeWellId('b012'), 'B12');
  assert.equal(ctx.labtoolsNormalizeWellId('nope'), null);
});

test('labtoolsParseWellId: optional format bounds check', () => {
  // 96: rows A–H, cols 1–12
  eq(ctx.labtoolsParseWellId('H12', '96'), { row: 7, col: 11 });
  assert.equal(ctx.labtoolsParseWellId('I1', '96'), null);
  assert.equal(ctx.labtoolsParseWellId('A13', '96'), null);
  assert.equal(ctx.labtoolsParseWellId('A13', 96), null);
  eq(ctx.labtoolsParseWellId('P24', '384'), { row: 15, col: 23 });
  assert.equal(ctx.labtoolsParseWellId('Q1', '384'), null);
  eq(ctx.labtoolsParseWellId('AF48', '1536'), { row: 31, col: 47 });
  assert.equal(ctx.labtoolsParseWellId('AG1', '1536'), null);
  assert.equal(ctx.labtoolsParseWellId('A49', '1536'), null);
  eq(ctx.labtoolsParseWellId('B3', 6), { row: 1, col: 2 });   // 6-well: A–B × 1–3
  assert.equal(ctx.labtoolsParseWellId('C1', '6'), null);
  assert.equal(ctx.labtoolsParseWellId('A4', '6'), null);
  // object formats (custom + already-resolved)
  eq(ctx.labtoolsParseWellId('J12', { rows: 10, cols: 12 }), { row: 9, col: 11 });
  assert.equal(ctx.labtoolsParseWellId('K1', { rows: 10, cols: 12 }), null);
  assert.ok(ctx.labtoolsParseWellId('H12', ctx.labtoolsPlateFormat('96')));
  // unresolvable format rejects
  assert.equal(ctx.labtoolsParseWellId('A1', '97'), null);
  // normalize honours bounds too
  assert.equal(ctx.labtoolsNormalizeWellId('a013', '96'), null);
  assert.equal(ctx.labtoolsNormalizeWellId('a012', '96'), 'A12');
});

test('labtoolsWellsInRect: both directions, ids or positions, row-major', () => {
  const expected = ['B2', 'B3', 'B4', 'C2', 'C3', 'C4'];
  eq(ctx.labtoolsWellsInRect('B2', 'C4'), expected);
  eq(ctx.labtoolsWellsInRect('C4', 'B2'), expected);
  eq(ctx.labtoolsWellsInRect('C2', 'B4'), expected);
  eq(ctx.labtoolsWellsInRect({ row: 1, col: 1 }, { row: 2, col: 3 }), expected);
  eq(ctx.labtoolsWellsInRect('b02', { row: 2, col: 3 }), expected);
  eq(ctx.labtoolsWellsInRect('A1', 'A1'), ['A1']);
  eq(ctx.labtoolsWellsInRect('A1', 'H12').length, 96);
  eq(ctx.labtoolsWellsInRect('A1', 'zz'), []);
  eq(ctx.labtoolsWellsInRect(null, 'A1'), []);
});

test('labtoolsSortWellIds: row and column order, invalid ids last, originals kept', () => {
  const ids = ['B1', 'A2', 'A10', 'b2', 'A1', 'junk', 'B10'];
  eq(ctx.labtoolsSortWellIds(ids), ['A1', 'A2', 'A10', 'B1', 'b2', 'B10', 'junk']);
  eq(ctx.labtoolsSortWellIds(ids, 'row'), ['A1', 'A2', 'A10', 'B1', 'b2', 'B10', 'junk']);
  eq(ctx.labtoolsSortWellIds(ids, 'col'), ['A1', 'B1', 'A2', 'b2', 'A10', 'B10', 'junk']);
  eq(ctx.labtoolsSortWellIds(['AA1', 'Z1', 'B1']), ['B1', 'Z1', 'AA1']);
  eq(ctx.labtoolsSortWellIds(new Set(['C3', 'A1'])), ['A1', 'C3']);
  eq(ctx.labtoolsSortWellIds(null), []);
  // input not mutated
  const input = ['B1', 'A1'];
  ctx.labtoolsSortWellIds(input);
  eq(input, ['B1', 'A1']);
});

// ── selection model ──────────────────────────────────────────────────────────

function makeSel(extra = {}) {
  const calls = [];
  const sel = ctx.labtoolsWellSelection({ format: '96', onChange: (v) => calls.push(plain(v)), ...extra });
  return { sel, calls };
}

test('selection: defaults, has() normalizes, values() sorted copy', () => {
  const { sel, calls } = makeSel();
  assert.equal(sel.size, 0);
  assert.equal(sel.anchor, null);
  assert.equal(sel.focus, null);
  assert.equal(sel.format.type, '96');
  sel.set(['C3', 'a1', 'B12', 'A1', 'Z99', 'A13']);   // dupes / out-of-range dropped
  eq(sel.values(), ['A1', 'B12', 'C3']);
  eq(sel.values('col'), ['A1', 'C3', 'B12']);
  assert.ok(sel.has('b012'));
  assert.ok(!sel.has('B11'));
  assert.equal(sel.size, 3);
  sel.values().push('H1');                           // copy, not internal state
  assert.equal(sel.size, 3);
  assert.equal(calls.length, 1);
  eq(calls[0], ['A1', 'B12', 'C3']);
  // default format is 96
  assert.equal(ctx.labtoolsWellSelection().format.type, '96');
});

test('selection: onChange fires once per changing mutation, never for no-ops', () => {
  const { sel, calls } = makeSel();
  sel.add('A1');
  sel.add('A1');               // no-op
  sel.remove('B1');            // no-op
  sel.set(['A1']);             // same set → no-op
  assert.equal(calls.length, 1);
  sel.add(['A2', 'A3']);
  assert.equal(calls.length, 2);
  eq(calls[1], ['A1', 'A2', 'A3']);
  sel.remove(['a2']);
  eq(calls[2], ['A1', 'A3']);
  sel.clear();
  eq(calls[3], []);
  sel.clear();                 // already empty
  assert.equal(calls.length, 4);
  sel.selectAll();
  assert.equal(calls[4].length, 96);
  assert.equal(calls.length, 5);
});

test('selection: select() and toggle() set anchor + focus', () => {
  const { sel } = makeSel();
  sel.select('c3');
  eq(sel.values(), ['C3']);
  assert.equal(sel.anchor, 'C3');
  assert.equal(sel.focus, 'C3');
  sel.toggle('D4');
  eq(sel.values(), ['C3', 'D4']);
  assert.equal(sel.anchor, 'D4');
  assert.equal(sel.focus, 'D4');
  sel.toggle('C3');
  eq(sel.values(), ['D4']);
  assert.equal(sel.anchor, 'C3');
  sel.toggle('nope');          // ignored
  assert.equal(sel.anchor, 'C3');
});

test('selection: set() keeps anchor/focus unless given', () => {
  const { sel } = makeSel();
  sel.select('B2');
  sel.set(['A1', 'A2']);
  assert.equal(sel.anchor, 'B2');
  assert.equal(sel.focus, 'B2');
  sel.set(['A1'], { anchor: 'a1', focus: 'h12' });
  assert.equal(sel.anchor, 'A1');
  assert.equal(sel.focus, 'H12');
  sel.set([], { anchor: null, focus: null });
  assert.equal(sel.anchor, null);
  assert.equal(sel.focus, null);
  sel.set('C5');               // single string accepted
  eq(sel.values(), ['C5']);
  sel.set(['C5'], { anchor: 'B2', focus: 'B2' });
  sel.set(['C6'], { anchor: 'zz', focus: 'Q99' });   // invalid ids are ignored, not cleared
  assert.equal(sel.anchor, 'B2');
  assert.equal(sel.focus, 'B2');
});

test('selection: selectRect replace vs additive, anchor = a, focus = b', () => {
  const { sel, calls } = makeSel();
  sel.selectRect('B2', 'C3');
  eq(sel.values(), ['B2', 'B3', 'C2', 'C3']);
  assert.equal(sel.anchor, 'B2');
  assert.equal(sel.focus, 'C3');
  sel.selectRect('E5', 'D4', true);
  eq(sel.values(), ['B2', 'B3', 'C2', 'C3', 'D4', 'D5', 'E4', 'E5']);
  assert.equal(sel.anchor, 'E5');
  assert.equal(sel.focus, 'D4');
  sel.selectRect({ row: 0, col: 0 }, { row: 0, col: 1 });
  eq(sel.values(), ['A1', 'A2']);
  assert.equal(calls.length, 3);
  sel.selectRect('A1', 'I1');  // out of plate → ignored
  eq(sel.values(), ['A1', 'A2']);
  assert.equal(calls.length, 3);
});

test('selection: selectRow / selectCol replace or add; toggleRow / toggleCol', () => {
  const { sel } = makeSel();
  sel.selectRow(2);
  assert.equal(sel.size, 12);
  assert.ok(sel.has('C1') && sel.has('C12'));
  assert.equal(sel.anchor, 'C1');
  assert.equal(sel.focus, 'C1');
  sel.selectRow(4, true);
  assert.equal(sel.size, 24);
  assert.ok(sel.has('C5') && sel.has('E5'));
  sel.selectCol(0);
  assert.equal(sel.size, 8);
  eq(sel.values(), ['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'H1']);
  assert.equal(sel.anchor, 'A1');
  sel.selectCol(11, true);
  assert.equal(sel.size, 16);
  assert.equal(sel.anchor, 'A12');
  sel.selectRow(8);            // out of range → ignored
  sel.selectCol(-1);
  assert.equal(sel.size, 16);
  // toggles
  sel.clear();
  sel.add(['B1', 'B2']);
  sel.toggleRow(1);            // partially selected → add rest
  assert.equal(sel.size, 12);
  sel.toggleRow(1);            // fully selected → remove
  assert.equal(sel.size, 0);
  sel.toggleCol(3);
  assert.equal(sel.size, 8);
  sel.selectRow(0, true);      // A4 already in
  assert.equal(sel.size, 19);
  sel.toggleCol(3);            // remove column 4 only
  assert.equal(sel.size, 11);
  assert.ok(!sel.has('A4'));
});

test('selection: moveFocus — initial landing, single-select, clamping', () => {
  const { sel, calls } = makeSel();
  assert.equal(sel.moveFocus(0, 1), 'A1');          // no focus yet → lands on A1
  eq(sel.values(), ['A1']);
  assert.equal(sel.moveFocus(0, 1), 'A2');
  assert.equal(sel.moveFocus(1, 0), 'B2');
  eq(sel.values(), ['B2']);
  assert.equal(sel.anchor, 'B2');
  sel.select('A1');
  const n = calls.length;
  assert.equal(sel.moveFocus(-1, 0), 'A1');         // clamped at the top edge
  assert.equal(sel.moveFocus(0, -1), 'A1');         // clamped at the left edge
  assert.equal(calls.length, n);                    // no change → silent
  assert.equal(sel.moveFocus(0, Infinity), 'A12');  // jump to edge
  assert.equal(sel.moveFocus(100, 0), 'H12');
  assert.equal(sel.moveFocus(1, 1), 'H12');
  // collapse a multi-selection at the edge
  sel.selectAll();
  sel.setFocus('A1');
  sel.moveFocus(-1, 0);
  eq(sel.values(), ['A1']);
  // landing prefers the anchor, then the first selected well
  const s2 = ctx.labtoolsWellSelection({ format: '96' });
  s2.set(['D4', 'C7']);
  assert.equal(s2.moveFocus(1, 0), 'C7');
});

test('selection: moveFocus extend keeps the anchor and selects the rectangle', () => {
  const { sel } = makeSel();
  sel.select('B2');
  sel.moveFocus(0, 1, true);
  eq(sel.values(), ['B2', 'B3']);
  sel.moveFocus(0, 1, true);
  sel.moveFocus(1, 0, true);
  eq(sel.values(), ['B2', 'B3', 'B4', 'C2', 'C3', 'C4']);
  assert.equal(sel.anchor, 'B2');
  assert.equal(sel.focus, 'C4');
  sel.moveFocus(0, -3, true);                       // cross back over the anchor
  eq(sel.values(), ['B1', 'B2', 'C1', 'C2']);
  assert.equal(sel.focus, 'C1');
  sel.moveFocus(0, 1, false);                       // plain move collapses
  eq(sel.values(), ['C2']);
  assert.equal(sel.anchor, 'C2');
});

test('selection: moveCursor moves focus + anchor without touching the selection', () => {
  const { sel, calls } = makeSel();
  assert.equal(sel.moveCursor(0, 1), 'A1');          // first press lands on A1
  eq(sel.values(), []);
  sel.select('B2');
  const n = calls.length;
  assert.equal(sel.moveCursor(0, 2), 'B4');
  assert.equal(sel.moveCursor(1, 0), 'C4');
  assert.equal(sel.anchor, 'C4');
  eq(sel.values(), ['B2']);
  assert.equal(calls.length, n);
  sel.toggle(sel.focus);                             // build a scattered selection
  eq(sel.values(), ['B2', 'C4']);
  assert.equal(sel.moveCursor(-10, -10), 'A1');      // clamped
  eq(sel.values(), ['B2', 'C4']);
});

test('selection: events carry gesture context via withContext (default source "api")', () => {
  const seen = [];
  const sel = ctx.labtoolsWellSelection({ onChange: (v, e) => seen.push(plain({ v, source: e.source, additive: e.additive, dragging: e.dragging })) });
  const subs = [];
  sel.subscribe((e) => subs.push(e.source + (e.selectionChanged ? '' : ':focus')));
  sel.select('A1');
  sel.withContext({ source: 'drag', additive: true, dragging: true }, () => sel.add(['A2']));
  const ret = sel.withContext({ source: 'keyboard' }, () => { sel.moveCursor(1, 0); return 42; });
  assert.equal(ret, 42);
  sel.withContext({ source: 'header' }, () => {
    sel.withContext({ source: 'toggle', additive: true }, () => sel.toggle('H12'));   // nested
    sel.selectRow(3);
  });
  sel.clear();                                       // back to default context
  eq(seen, [
    { v: ['A1'], source: 'api', additive: false, dragging: false },
    { v: ['A1', 'A2'], source: 'drag', additive: true, dragging: true },
    { v: ['A1', 'A2', 'H12'], source: 'toggle', additive: true, dragging: false },
    { v: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12'], source: 'header', additive: false, dragging: false },
    { v: [], source: 'api', additive: false, dragging: false },
  ]);
  eq(subs, ['api', 'drag', 'keyboard:focus', 'toggle', 'header', 'api']);
  assert.throws(() => sel.withContext({ source: 'x' }, () => { throw new Error('boom'); }), /boom/);
  sel.select('B1');                                  // context stack unwound after the throw
  assert.equal(seen.at(-1).source, 'api');
});

test('selection: re-entrant onChange — subscribers never see a stale outer event', () => {
  const events = [];
  let sel;
  sel = ctx.labtoolsWellSelection({
    onChange: (values) => {
      // a tool "normalizes" the selection from inside onChange (e.g. drops A1)
      if (values.includes('A1')) sel.remove('A1');
    },
  });
  sel.subscribe((e) => events.push(plain(e.values)));
  sel.set(['A1', 'B2']);
  eq(sel.values(), ['B2']);
  eq(events, [['B2']], 'only the inner, newest event is dispatched');
  sel.add('C3');
  eq(events, [['B2'], ['B2', 'C3']]);
});

test('selection: setFocus moves the cursor without changing the selection', () => {
  const { sel, calls } = makeSel();
  const events = [];
  const off = sel.subscribe((e) => events.push(plain(e)));
  sel.select('A1');
  assert.equal(calls.length, 1);
  sel.setFocus('C3');
  assert.equal(calls.length, 1);                    // onChange only for set changes
  assert.equal(sel.focus, 'C3');
  assert.equal(sel.anchor, 'C3');
  sel.setFocus('D4', { keepAnchor: true });
  assert.equal(sel.anchor, 'C3');
  assert.equal(sel.focus, 'D4');
  sel.setFocus('bogus');                            // ignored
  assert.equal(sel.focus, 'D4');
  eq(sel.values(), ['A1']);
  assert.equal(events.length, 3);
  assert.equal(events[0].selectionChanged, true);
  assert.equal(events[1].selectionChanged, false);
  assert.equal(events[1].focusChanged, true);
  assert.equal(events[2].focus, 'D4');
  off();
  sel.setFocus('E5');
  assert.equal(events.length, 3);
});

test('selection: isSelectable filters every path; focus may still move', () => {
  const present = new Set(['A1', 'A2', 'B1', 'C3']);
  const { sel } = makeSel({ isSelectable: (id) => present.has(id) });
  sel.selectAll();
  eq(sel.values(), ['A1', 'A2', 'B1', 'C3']);
  sel.selectRow(0);
  eq(sel.values(), ['A1', 'A2']);
  sel.selectRect('A1', 'C3');
  eq(sel.values(), ['A1', 'A2', 'B1', 'C3']);
  sel.select('H12');
  eq(sel.values(), []);
  assert.equal(sel.focus, 'H12');
  sel.toggle('D4');
  eq(sel.values(), []);
  assert.ok(!sel.isSelectable('D4'));
  assert.ok(sel.isSelectable('a1'));
  // toggleRow on a row whose selectable wells are all selected removes them
  sel.set(['A1', 'A2']);
  sel.toggleRow(0);
  eq(sel.values(), []);
});

test('selection: setFormat trims out-of-range ids, anchor and focus', () => {
  const { sel, calls } = makeSel();
  sel.set(['A1', 'B2', 'H12']);
  sel.setFocus('H12');
  sel.setFormat('24');                              // 4 × 6
  eq(sel.values(), ['A1', 'B2']);
  assert.equal(sel.focus, null);
  assert.equal(sel.format.type, '24');
  assert.equal(calls.length, 2);
  sel.setFormat('bogus');                           // ignored
  assert.equal(sel.format.type, '24');
  sel.setFormat('384');                             // nothing dropped → silent
  assert.equal(calls.length, 2);
  sel.selectAll();
  assert.equal(sel.size, 384);
});

test('selection: 1536 format with double-letter rows', () => {
  const sel = ctx.labtoolsWellSelection({ format: 1536 });
  sel.selectRow(31);
  assert.equal(sel.size, 48);
  assert.ok(sel.has('AF48'));
  sel.select('Z1');
  sel.moveFocus(1, 0);
  assert.equal(sel.focus, 'AA1');
  sel.moveFocus(5, 0, true);
  eq(sel.values(), ['AA1', 'AB1', 'AC1', 'AD1', 'AE1', 'AF1']);
});
