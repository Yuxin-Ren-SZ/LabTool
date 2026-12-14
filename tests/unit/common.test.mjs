/**
 * Unit tests for assets/js/labtools-common.js — the shared browser utilities.
 * Run: node --test tests/unit/
 *
 * The file must load in node:vm WITHOUT a DOM, so most functions are exercised
 * in the standard helper sandbox; one test loads it into a bare context.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs, makeLocalStorage } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'assets/js/labtools-common.js';

const quietConsole = { log() {}, warn() {}, error() {}, info() {} };
const c = loadBrowserJs(FILE, [], { globals: { console: quietConsole } });
// Same file with a real TextDecoder (the default sandbox has none → manual decoders).
const cTD = loadBrowserJs(FILE, [], { globals: { TextDecoder, console: quietConsole } });

/** Cross-realm arrays: compare via JSON. */
const j = (v) => JSON.stringify(v);

// ── Loading ──────────────────────────────────────────────────────────────────

test('loads in a bare node:vm context with no window/document', () => {
  const code = readFileSync(join(ROOT, FILE), 'utf8');
  const sandbox = { console: quietConsole, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  assert.doesNotThrow(() => vm.runInContext(code, sandbox, { filename: FILE }));
  for (const name of [
    'labtoolsEscapeHtml', 'labtoolsCsvCell', 'labtoolsToCsv', 'labtoolsParseCsv', 'labtoolsDecodeText',
    'labtoolsParseNumber', 'labtoolsToNumber', 'labtoolsClamp', 'labtoolsSlugify', 'labtoolsDebounce',
    'labtoolsRelativeTime', 'labtoolsFormatTimestamp', 'labtoolsContrastText', 'labtoolsRequireGlobal',
    'labtoolsSaveFile', 'labtoolsAutosave', 'labtoolsFileSignature', 'labtoolsFileListAdd', 'labtoolsFileListRemove', 'labtoolsFileListMove',
    // existing five
    'labtoolsDownloadBlob', 'labtoolsDownloadText', 'labtoolsReadFileAsArrayBuffer', 'labtoolsCopyText',
    'labtoolsSafeJsonParse',
  ]) {
    assert.equal(typeof sandbox[name], 'function', name);
  }
  assert.equal(typeof sandbox.labtoolsStore, 'object');
  // storage is unavailable here → store degrades without throwing
  assert.equal(sandbox.labtoolsStore.get('x', 'fb'), 'fb');
  assert.equal(sandbox.labtoolsStore.set('x', 1), false);
});

test('existing labtoolsSafeJsonParse behaviour is unchanged', () => {
  assert.equal(c.labtoolsSafeJsonParse('', 'fb'), 'fb');
  assert.equal(c.labtoolsSafeJsonParse('{bad', 'fb'), 'fb');
  assert.equal(c.labtoolsSafeJsonParse('{"a":1}', null).a, 1);
});

// ── Escaping / slugs ─────────────────────────────────────────────────────────

test('labtoolsEscapeHtml escapes & < > " \' and handles null/undefined', () => {
  assert.equal(c.labtoolsEscapeHtml(`<a href="x">Tom & Jerry's</a>`),
    '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  assert.equal(c.labtoolsEscapeHtml(null), '');
  assert.equal(c.labtoolsEscapeHtml(undefined), '');
  assert.equal(c.labtoolsEscapeHtml(0), '0');
});

test('labtoolsSlugify', () => {
  assert.equal(c.labtoolsSlugify('My Plate 1'), 'my-plate-1');
  assert.equal(c.labtoolsSlugify('  Héllo — World!  '), 'hello-world');
  assert.equal(c.labtoolsSlugify('10 µL mix'), '10-ul-mix');
  assert.equal(c.labtoolsSlugify('---'), '');
  assert.equal(c.labtoolsSlugify(null), '');
});

// ── CSV ──────────────────────────────────────────────────────────────────────

test('labtoolsCsvCell: injection guard prefixes only non-numeric formula starts', () => {
  assert.equal(c.labtoolsCsvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(c.labtoolsCsvCell('@x'), "'@x");
  assert.equal(c.labtoolsCsvCell('+cmd'), "'+cmd");
  assert.equal(c.labtoolsCsvCell('-2+3'), "'-2+3");
  assert.equal(c.labtoolsCsvCell('\tfoo'), "'\tfoo");
  // numbers and numeric strings untouched (negative ΔCq must survive)
  assert.equal(c.labtoolsCsvCell('-1.23'), '-1.23');
  assert.equal(c.labtoolsCsvCell('+5'), '+5');
  assert.equal(c.labtoolsCsvCell('-2.5e-3'), '-2.5e-3');
  assert.equal(c.labtoolsCsvCell(-3), '-3');
  assert.equal(c.labtoolsCsvCell(1.5e-7), '1.5e-7');
  // a lone "-" / "+" placeholder is harmless and left alone
  assert.equal(c.labtoolsCsvCell('-'), '-');
  assert.equal(c.labtoolsCsvCell('+'), '+');
  assert.equal(c.labtoolsCsvCell('--'), "'--");
  // guard can be disabled
  assert.equal(c.labtoolsCsvCell('=SUM(A1)', { guard: false }), '=SUM(A1)');
});

test('labtoolsCsvCell: quoting and empty values', () => {
  assert.equal(c.labtoolsCsvCell('a,b'), '"a,b"');
  assert.equal(c.labtoolsCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(c.labtoolsCsvCell('two\nlines'), '"two\nlines"');
  assert.equal(c.labtoolsCsvCell(' padded '), '" padded "');
  assert.equal(c.labtoolsCsvCell('plain'), 'plain');
  assert.equal(c.labtoolsCsvCell(null), '');
  assert.equal(c.labtoolsCsvCell(undefined), '');
  assert.equal(c.labtoolsCsvCell(NaN), '');
  assert.equal(c.labtoolsCsvCell(Infinity), '');
  assert.equal(c.labtoolsCsvCell(true), 'true');
  // guard + quoting together: "=a,b" → '"'"=a,b"'
  assert.equal(c.labtoolsCsvCell('=a,b'), `"'=a,b"`);
});

test('labtoolsToCsv joins rows with CRLF by default, custom eol, no trailing break', () => {
  const rows = [['Sample', 'Cq'], ['A', -1.5], ['B, rep 2', null]];
  assert.equal(c.labtoolsToCsv(rows), 'Sample,Cq\r\nA,-1.5\r\n"B, rep 2",');
  assert.equal(c.labtoolsToCsv(rows, { eol: '\n' }), 'Sample,Cq\nA,-1.5\n"B, rep 2",');
  assert.equal(c.labtoolsToCsv('nope'), '');
});

test('CSV round-trip: multi-line quoted fields, escaped quotes, guard, blanks', () => {
  const rows = [
    ['name', 'note', 'value'],
    ['S1', 'line one\nline two', '-0.25'],
    ['S "two"', 'a,b;c\tTAB', '12'],
    ['', '  spaced  ', ''],
  ];
  const csv = c.labtoolsToCsv(rows, { guard: false });
  assert.equal(j(c.labtoolsParseCsv(csv)), j(rows));
  assert.equal(j(c.labtoolsParseCsv(c.labtoolsToCsv(rows, { eol: '\n', guard: false }))), j(rows));
});

test('labtoolsParseCsv: BOM, CR-only and LF line endings, trailing newline', () => {
  assert.equal(j(c.labtoolsParseCsv('﻿a,b\r\n1,2\r\n')), j([['a', 'b'], ['1', '2']]));
  assert.equal(j(c.labtoolsParseCsv('a,b\r1,2')), j([['a', 'b'], ['1', '2']]));
  assert.equal(j(c.labtoolsParseCsv('a,b\n1,2\n')), j([['a', 'b'], ['1', '2']]));
  assert.equal(j(c.labtoolsParseCsv('')), j([]));
  assert.equal(j(c.labtoolsParseCsv(null)), j([]));
  assert.equal(j(c.labtoolsParseCsv('"x"')), j([['x']]));
  assert.equal(j(c.labtoolsParseCsv('a,\n')), j([['a', '']]));
});

test('labtoolsParseCsv: blank lines kept as [""] unless skipEmptyLines', () => {
  const text = 'a,b\n\n1,2\n';
  assert.equal(j(c.labtoolsParseCsv(text)), j([['a', 'b'], [''], ['1', '2']]));
  assert.equal(j(c.labtoolsParseCsv(text, { skipEmptyLines: true })), j([['a', 'b'], ['1', '2']]));
});

test('labtoolsParseCsv: auto delimiter (tab / comma / semicolon) and explicit delimiter', () => {
  assert.equal(j(c.labtoolsParseCsv('Well\tCq\tTarget\nA1\t21.3\tGAPDH')),
    j([['Well', 'Cq', 'Target'], ['A1', '21.3', 'GAPDH']]));
  assert.equal(j(c.labtoolsParseCsv('a;b;c\r\n1,5;2,5;3')), j([['a', 'b', 'c'], ['1,5', '2,5', '3']]));
  // commas inside quotes on the first line don't count toward detection
  assert.equal(j(c.labtoolsParseCsv('"x,y,z";b;c\n1;2;3')), j([['x,y,z', 'b', 'c'], ['1', '2', '3']]));
  assert.equal(j(c.labtoolsParseCsv('a|b\n1|2', { delimiter: '|' })), j([['a', 'b'], ['1', '2']]));
});

test('labtoolsParseCsv: auto delimiter looks past preambles and blank first lines', () => {
  // SoftMax Pro export: first line "##BLOCKS= 1" has no delimiter at all.
  const raw = readFileSync(join(ROOT, 'tests/fixtures/bca-raw.txt'), 'utf8');
  const rows = c.labtoolsParseCsv(raw);
  assert.equal(j(rows[0]), j(['##BLOCKS= 1']));
  assert.equal(j(rows[1]), j(['Plate:', 'Read 1']));
  assert.equal(rows[6][0], 'A');
  assert.equal(rows[6].length, 23, 'plate row split on tabs');
  assert.equal(j(c.labtoolsParseCsv('\n\na\tb\tc')), j([[''], [''], ['a', 'b', 'c']]));
  assert.equal(j(c.labtoolsParseCsv('\n\na\tb\tc', { skipEmptyLines: true })), j([['a', 'b', 'c']]));
  // the consistent delimiter wins over one that appears on fewer lines
  assert.equal(j(c.labtoolsParseCsv('title, with comma\nx;y;z\n1;2;3\n4;5;6')[1]), j(['x', 'y', 'z']));
});

// ── Numbers ──────────────────────────────────────────────────────────────────

test('labtoolsParseNumber tolerates separators, exponents, unicode minus', () => {
  const cases = [
    ['1,500', 1500], [' 2.5e6 ', 2500000], ['12,000,000', 12000000], ['1 500', 1500],
    ['1,234.5', 1234.5], ['1.234,5', 1234.5], ['2,5', 2.5], ['0,500', 0.5], ['12,345', 12345],
    ['1.500', 1.5], ['1,234,567.89', 1234567.89], ['1.234.567,8', 1234567.8],
    ['-1.23', -1.23], ['−4', -4], ['+7', 7], ['.5', 0.5], ['5.', 5], ['3e-2', 0.03],
    [42, 42], [-0.5, -0.5],
  ];
  for (const [input, expected] of cases) {
    assert.equal(c.labtoolsParseNumber(input), expected, JSON.stringify(input));
  }
  for (const bad of ['', '   ', 'abc', '1,2,3', '1 2', '12abc', '1e999', '1,5.5', '1.2.3,4', '12,34.5',
    null, undefined, true, {}, NaN, Infinity]) {
    assert.ok(Number.isNaN(c.labtoolsParseNumber(bad)), `NaN for ${String(bad)}`);
  }
});

test('labtoolsToNumber falls back (default 0)', () => {
  assert.equal(c.labtoolsToNumber('1,500', 9), 1500);
  assert.equal(c.labtoolsToNumber('x', 9), 9);
  assert.equal(c.labtoolsToNumber('x'), 0);
  assert.ok(Number.isNaN(c.labtoolsToNumber('x', NaN)));
});

test('labtoolsClamp', () => {
  assert.equal(c.labtoolsClamp(5, 0, 3), 3);
  assert.equal(c.labtoolsClamp(-1, 0, 3), 0);
  assert.equal(c.labtoolsClamp(2, 0, 3), 2);
  assert.equal(c.labtoolsClamp(9, 3, 0), 3);          // swapped bounds
  assert.equal(c.labtoolsClamp(9), 9);                // unbounded
  assert.equal(c.labtoolsClamp(NaN, 1, 3), 1);        // NaN → min
  assert.ok(Number.isNaN(c.labtoolsClamp(NaN)));
  assert.equal(c.labtoolsClamp('7', 0, 5), 5);
});

// ── Text decoding ────────────────────────────────────────────────────────────

function utf16(text, littleEndian, bom) {
  const out = [];
  if (bom) out.push(...(littleEndian ? [0xff, 0xfe] : [0xfe, 0xff]));
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out.push(...(littleEndian ? [code & 0xff, code >> 8] : [code >> 8, code & 0xff]));
  }
  return new Uint8Array(out).buffer;
}
const SAMPLE = 'Sample ID\tng/µL\tA260/280\r\nRNA-1\t512.4\t2.01\r\n';

for (const [label, lib] of [['manual decoders', c], ['TextDecoder', cTD]]) {
  test(`labtoolsDecodeText (${label}): UTF-8 with and without BOM`, () => {
    const bytes = new TextEncoder().encode(SAMPLE);
    assert.equal(lib.labtoolsDecodeText(bytes.buffer), SAMPLE);
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]);
    assert.equal(lib.labtoolsDecodeText(withBom.buffer), SAMPLE);
    assert.equal(lib.labtoolsDecodeText(withBom), SAMPLE, 'accepts a Uint8Array view');
  });

  test(`labtoolsDecodeText (${label}): UTF-16 LE/BE with BOM and by null-byte sniff`, () => {
    assert.equal(lib.labtoolsDecodeText(utf16(SAMPLE, true, true)), SAMPLE);
    assert.equal(lib.labtoolsDecodeText(utf16(SAMPLE, true, false)), SAMPLE);
    assert.equal(lib.labtoolsDecodeText(utf16(SAMPLE, false, true)), SAMPLE);
    assert.equal(lib.labtoolsDecodeText(utf16(SAMPLE, false, false)), SAMPLE);
  });

  test(`labtoolsDecodeText (${label}): invalid UTF-8 falls back to Windows-1252`, () => {
    // "5µL €" in cp1252: µ = 0xB5, € = 0x80
    assert.equal(lib.labtoolsDecodeText(new Uint8Array([0x35, 0xb5, 0x4c, 0x20, 0x80]).buffer), '5µL €');
  });
}

test('labtoolsDecodeText: strings, empty and bad input', () => {
  assert.equal(c.labtoolsDecodeText('﻿abc'), 'abc');
  assert.equal(c.labtoolsDecodeText(new ArrayBuffer(0)), '');
  assert.equal(c.labtoolsDecodeText(null), '');
  assert.equal(c.labtoolsDecodeText(42), '');
});

// ── Colors ───────────────────────────────────────────────────────────────────

test('labtoolsContrastText handles #abc and #aabbcc identically', () => {
  assert.equal(c.labtoolsContrastText('#fff'), '#000000');
  assert.equal(c.labtoolsContrastText('#000'), '#ffffff');
  assert.equal(c.labtoolsContrastText('#ffffff'), '#000000');
  assert.equal(c.labtoolsContrastText('#000000'), '#ffffff');
  assert.equal(c.labtoolsContrastText('#ff0'), '#000000');   // yellow → dark text
  assert.equal(c.labtoolsContrastText('#00f'), '#ffffff');   // blue → light text
  assert.equal(c.labtoolsContrastText('#0072b2'), '#ffffff');
  assert.equal(c.labtoolsContrastText('f0e442'), '#000000'); // no '#'
  for (const [short, long] of [['#abc', '#aabbcc'], ['#123', '#112233'], ['#e60', '#ee6600'], ['#5af', '#55aaff']]) {
    assert.equal(c.labtoolsContrastText(short), c.labtoolsContrastText(long), `${short} vs ${long}`);
  }
  assert.equal(c.labtoolsContrastText('nope'), '#000000');
  assert.equal(c.labtoolsContrastText(null), '#000000');
});

// ── Time ─────────────────────────────────────────────────────────────────────

test('labtoolsFormatTimestamp and labtoolsRelativeTime', () => {
  const ts = new Date(2026, 11, 7, 14, 5).getTime();
  assert.equal(c.labtoolsFormatTimestamp(ts), '2026-12-07 14:05');
  assert.equal(c.labtoolsFormatTimestamp(new Date(ts)), '2026-12-07 14:05');
  assert.equal(c.labtoolsFormatTimestamp('garbage'), '');
  const now = Date.now();
  assert.equal(c.labtoolsRelativeTime(now), 'just now');
  assert.equal(c.labtoolsRelativeTime(now + 60000), 'just now');
  assert.equal(c.labtoolsRelativeTime(now - 5 * 60000), '5m ago');
  assert.equal(c.labtoolsRelativeTime(now - 3 * 3600000), '3h ago');
  assert.equal(c.labtoolsRelativeTime(now - 2 * 86400000), '2d ago');
  assert.match(c.labtoolsRelativeTime(now - 40 * 86400000), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(c.labtoolsRelativeTime(undefined), '');
});

// ── Functions ────────────────────────────────────────────────────────────────

test('labtoolsDebounce: trailing call with last args; flush and cancel', async () => {
  const calls = [];
  const d = c.labtoolsDebounce((x) => { calls.push(x); return x * 2; }, 15);
  d(1); d(2); d(3);
  assert.equal(calls.length, 0);
  assert.equal(d.pending(), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(j(calls), j([3]));
  d(4);
  assert.equal(d.flush(), 8);
  assert.equal(j(calls), j([3, 4]));
  assert.equal(d.flush(), undefined, 'nothing pending');
  d(5);
  d.cancel();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(j(calls), j([3, 4]));
});

test('labtoolsRequireGlobal reports missing globals', () => {
  const errors = [];
  const ctx = loadBrowserJs(FILE, [], {
    globals: { console: { ...quietConsole, error: (m) => errors.push(m) } },
    window: { PDFLib: {} },
  });
  assert.equal(ctx.labtoolsRequireGlobal('PDFLib'), true);
  assert.equal(ctx.labtoolsRequireGlobal('bwipjs', 'Barcode library failed to load'), false);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Barcode library/);
});

test('labtoolsSaveFile falls back to a download without the save picker', async () => {
  const downloads = [];
  const ctx = loadBrowserJs(FILE, [], { globals: { console: quietConsole } });
  ctx.labtoolsDownloadBlob = (name) => downloads.push(name); // override the DOM helper
  const r = await ctx.labtoolsSaveFile('plate.pdf', { type: 'application/pdf' });
  assert.equal(r, 'downloaded');
  assert.equal(j(downloads), j(['plate.pdf']));
});

// ── Storage ──────────────────────────────────────────────────────────────────

test('labtoolsStore: JSON get/set/remove/keys with a localStorage shim', () => {
  const ls = makeLocalStorage();
  const ctx = loadBrowserJs(FILE, [], { globals: { localStorage: ls, console: quietConsole } });
  const s = ctx.labtoolsStore;
  assert.equal(s.get('labtools:x:v1', 'fb'), 'fb');
  assert.equal(s.set('labtools:x:v1', { a: [1, 2] }), true);
  assert.equal(j(s.get('labtools:x:v1')), j({ a: [1, 2] }));
  s.set('labtools:y:v1', 3);
  s.set('other', 1);
  assert.equal(j(s.keys('labtools:').sort()), j(['labtools:x:v1', 'labtools:y:v1']));
  assert.equal(s.keys().length, 3);
  s.remove('labtools:x:v1');
  assert.equal(s.get('labtools:x:v1', null), null);
  ls.setItem('broken', '{not json');
  assert.equal(s.get('broken', 'fb'), 'fb');
  assert.equal(s.set('other', undefined), true);
  assert.equal(ls.getItem('other'), null, 'undefined removes the key');
});

test('labtoolsStore never throws when storage is full or missing', () => {
  const full = loadBrowserJs(FILE, [], { globals: { localStorage: makeLocalStorage({ throwOnSet: true }), console: quietConsole } });
  assert.equal(full.labtoolsStore.set('k', 1), false);
  const none = loadBrowserJs(FILE, [], { globals: { console: quietConsole } });
  assert.equal(none.labtoolsStore.get('k', 'fb'), 'fb');
  assert.equal(none.labtoolsStore.set('k', 1), false);
  assert.doesNotThrow(() => none.labtoolsStore.remove('k'));
  assert.equal(j(none.labtoolsStore.keys('x')), j([]));
});

// ── Clear all data ───────────────────────────────────────────────────────────

test('labtoolsIsOwnStorageKey: labtools prefixes and extra keys, never other sites', () => {
  for (const k of ['labtools:cell-count:session:v1', 'labtools-qpcr-v1', 'labtools.labelGenerator.template.v1',
    'labtools_x', 'bca-plate-state', 'bca-manual-state', 'rt-calc-state', '_wb_sync']) {
    assert.equal(c.labtoolsIsOwnStorageKey(k), true, k);
  }
  for (const k of ['labtools', 'labtoolsX', 'other-app:state', 'my-labtools:x', '', null, undefined, 3]) {
    assert.equal(c.labtoolsIsOwnStorageKey(k), false, String(k));
  }
});

test('labtoolsIsOwnStorageKey covers every storage-key constant in tools/ and assets/js/', () => {
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.js') && !p.includes('vendor')) files.push(p);
    }
  })(join(ROOT, 'tools'));
  for (const name of readdirSync(join(ROOT, 'assets/js'))) if (name.endsWith('.js')) files.push(join(ROOT, 'assets/js', name));
  const keys = new Set();
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/[A-Za-z_]*KEY[A-Za-z_]*\s*=\s*['"]([^'"]+)['"]/g)) keys.add(m[1]);
  }
  assert.ok(keys.size > 15, 'found the tools’ storage keys');
  const missed = [...keys].filter((k) => !c.labtoolsIsOwnStorageKey(k));
  assert.deepEqual(missed, [], 'add these to LABTOOLS_EXTRA_STORAGE_KEYS or rename them under labtools:');
});

/** Fake indexedDB whose deleteDatabase answers per name: 'success' | 'error' | 'blocked' | 'blocked-then-success'. */
function fakeIndexedDB(behaviour) {
  const calls = [];
  return {
    calls,
    deleteDatabase(name) {
      calls.push(name);
      const req = {};
      const how = behaviour[name] || 'success';
      setTimeout(() => {
        if (how === 'success') req.onsuccess && req.onsuccess();
        else if (how === 'error') req.onerror && req.onerror();
        else {
          req.onblocked && req.onblocked();
          if (how === 'blocked-then-success') setTimeout(() => req.onsuccess && req.onsuccess(), 5);
        }
      }, 0);
      return req;
    },
  };
}

test('labtoolsClearAllData: removes only LabTools keys from both storages and deletes its databases', async () => {
  const ls = makeLocalStorage();
  const ss = makeLocalStorage();
  for (const k of ['labtools:a:v1', 'labtools:recent-tools:v1', 'bca-plate-state', 'other-site:x']) ls.setItem(k, '1');
  for (const k of ['labtools:qpcr-analysis:pending-wb:v1', 'other-site:y']) ss.setItem(k, '1');
  const idb = fakeIndexedDB({ 'labtools-export-dir': 'blocked-then-success' });
  const ctx = loadBrowserJs(FILE, [], { globals: { localStorage: ls, sessionStorage: ss, indexedDB: idb, console: quietConsole } });

  assert.equal(ctx.labtoolsCountStoredKeys(), 4);
  const r = await ctx.labtoolsClearAllData();
  assert.equal(r.keys, 4);
  assert.deepEqual([...ls._map.keys()], ['other-site:x']);
  assert.deepEqual([...ss._map.keys()], ['other-site:y']);
  assert.equal(j(idb.calls), j(['labtools-workbench', 'labtools-export-dir']));
  assert.equal(j(r.databases), j([{ name: 'labtools-workbench', status: 'deleted' }, { name: 'labtools-export-dir', status: 'deleted' }]));
  assert.equal(ctx.labtoolsCountStoredKeys(), 0);
});

test('labtoolsClearAllData: reports blocked and failed databases, and works without storage or IndexedDB', async () => {
  const idb = fakeIndexedDB({ 'labtools-workbench': 'blocked', 'labtools-export-dir': 'error' });
  const ctx = loadBrowserJs(FILE, [], { globals: { indexedDB: idb, console: quietConsole } });
  const r = await ctx.labtoolsClearAllData({ blockedWaitMs: 10 });
  assert.equal(j(r), j({ keys: 0, databases: [{ name: 'labtools-workbench', status: 'blocked' }, { name: 'labtools-export-dir', status: 'failed' }] }));

  const bare = loadBrowserJs(FILE, [], { globals: { console: quietConsole } });
  const r2 = await bare.labtoolsClearAllData();
  assert.equal(j(r2.databases.map((d) => d.status)), j(['unsupported', 'unsupported']));
  assert.equal(bare.labtoolsCountStoredKeys(), 0);
});

test('labtoolsAutosave: envelope, restore, debounce, version mismatch, clear', async () => {
  const ls = makeLocalStorage();
  const ctx = loadBrowserJs(FILE, [], { globals: { localStorage: ls, console: quietConsole } });
  const KEY = 'labtools:unit:session:v1';
  let state = { count: 1 };
  let applied = null;
  const saver = ctx.labtoolsAutosave({
    key: KEY, getState: () => state, applyState: (s) => { applied = s; }, debounceMs: 10, version: 2,
  });

  assert.equal(j(saver.restore()), j({ restored: false, savedAt: null }), 'nothing saved yet');

  assert.equal(saver.saveNow(), true);
  const env = JSON.parse(ls.getItem(KEY));
  assert.equal(env.v, 2);
  assert.equal(typeof env.savedAt, 'number');
  assert.equal(j(env.state), j({ count: 1 }));

  const r = saver.restore();
  assert.equal(r.restored, true);
  assert.equal(r.savedAt, env.savedAt);
  assert.equal(j(applied), j({ count: 1 }));

  // debounced schedule writes the latest state once
  state = { count: 2 };
  saver.schedule();
  state = { count: 3 };
  saver.schedule();
  assert.equal(JSON.parse(ls.getItem(KEY)).state.count, 1, 'not written yet');
  await new Promise((res) => setTimeout(res, 40));
  assert.equal(JSON.parse(ls.getItem(KEY)).state.count, 3);

  // a different version is ignored (not applied)
  applied = null;
  const v1 = ctx.labtoolsAutosave({ key: KEY, getState: () => state, applyState: (s) => { applied = s; }, version: 1 });
  assert.equal(j(v1.restore()), j({ restored: false, savedAt: null }));
  assert.equal(applied, null);

  // null state removes the key; clear removes it too
  state = null;
  saver.saveNow();
  assert.equal(ls.getItem(KEY), null);
  state = { count: 4 };
  saver.saveNow();
  saver.clear();
  assert.equal(ls.getItem(KEY), null);
});

test('labtoolsAutosave: applyState errors are contained', () => {
  const ls = makeLocalStorage();
  ls.setItem('k', JSON.stringify({ v: 1, savedAt: 5, state: { x: 1 } }));
  const ctx = loadBrowserJs(FILE, [], { globals: { localStorage: ls, console: quietConsole } });
  const saver = ctx.labtoolsAutosave({ key: 'k', getState: () => ({}), applyState: () => { throw new Error('boom'); } });
  assert.equal(j(saver.restore()), j({ restored: false, savedAt: null }));
  const noKey = ctx.labtoolsAutosave({});
  assert.equal(noKey.saveNow(), false);
  assert.equal(noKey.restore().restored, false);
});

// ── File lists (D-24) ────────────────────────────────────────────────────────

test('labtoolsFileList*: append, duplicates by name + size, remove, move (pure, no mutation)', () => {
  const f = (name, size) => ({ name, size });
  const names = (list) => list.map((e) => e.name + (e.duplicate ? '*' : '')).join(',');
  assert.equal(c.labtoolsFileSignature(f('a.pdf', 3)), c.labtoolsFileSignature({ name: 'a.pdf', size: 3, type: 'x' }));
  assert.notEqual(c.labtoolsFileSignature(f('a.pdf', 3)), c.labtoolsFileSignature(f('a.pdf', 4)));

  const r1 = c.labtoolsFileListAdd([], [f('a.pdf', 1), f('b.pdf', 2)]);
  assert.equal(names(r1.list), 'a.pdf,b.pdf');
  assert.equal(r1.added.length, 2);
  assert.equal(r1.duplicates.length, 0);
  assert.notEqual(r1.list[0].id, r1.list[1].id, 'unique ids');

  // same name + size → duplicate (also within one batch); same name, other size → not
  const r2 = c.labtoolsFileListAdd(r1.list, [f('a.pdf', 1), f('b.pdf', 9), f('c.pdf', 5), f('c.pdf', 5)]);
  assert.equal(names(r2.list), 'a.pdf,b.pdf,a.pdf*,b.pdf,c.pdf,c.pdf*');
  assert.equal(j(r2.duplicates.map((e) => e.name)), j(['a.pdf', 'c.pdf']));
  assert.equal(names(r1.list), 'a.pdf,b.pdf', 'input list not mutated');
  assert.equal(c.labtoolsFileListAdd(r1.list, []).added.length, 0);

  // removing the first copy clears the flag on the second
  const removed = c.labtoolsFileListRemove(r2.list, r2.list[0].id);
  assert.equal(names(removed), 'b.pdf,a.pdf,b.pdf,c.pdf,c.pdf*');
  assert.equal(names(c.labtoolsFileListRemove(removed, 'nope')), names(removed));

  // moving recomputes which copy is the duplicate; index is clamped
  const moved = c.labtoolsFileListMove(removed, removed[4].id, 0);
  assert.equal(names(moved), 'c.pdf,b.pdf,a.pdf,b.pdf,c.pdf*');
  assert.equal(names(c.labtoolsFileListMove(moved, moved[0].id, 99)), 'b.pdf,a.pdf,b.pdf,c.pdf,c.pdf*');
  assert.equal(names(c.labtoolsFileListMove(moved, moved[2].id, -5)), 'a.pdf,c.pdf,b.pdf,b.pdf,c.pdf*');
  assert.equal(names(c.labtoolsFileListMove(moved, 'nope', 0)), names(moved));
  assert.equal(moved[1].file.size, 2, 'entries keep their File');
});
