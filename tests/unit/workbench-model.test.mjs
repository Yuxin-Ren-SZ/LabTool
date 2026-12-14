/**
 * Unit tests for the workbench data model — pure logic only.
 * IndexedDB / BroadcastChannel are NOT exercised here (browser harness does that).
 * Run: node --test tests/unit/
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBrowserJs } from './helpers.mjs';

// Load labtools-types.js first, then workbench.js, in one shared context so
// workbench can read DATA_TYPES (strict validation + derived display meta).
const ctx = loadBrowserJs('assets/js/labtools-types.js', ['DATA_TYPES']);
const workbenchCtx = loadBrowserJs('assets/js/labtools-workbench.js');
// share the registry into the workbench context
workbenchCtx.window.DATA_TYPES = ctx.DATA_TYPES;
workbenchCtx.window.validateWorkbenchType = ctx.validateWorkbenchType;
const wb = workbenchCtx;

test('DATA_TYPES covers every workbench data type used by tools', () => {
  const usedTypes = [
    'plate-layout', 'sample-list', 'conc-data',
    'qpcr-results', 'seeding-plan', 'protocol', 'generic',
  ];
  usedTypes.forEach((t) => {
    assert.ok(ctx.DATA_TYPES[t], `DATA_TYPES entry for ${t}`);
    assert.ok(ctx.DATA_TYPES[t].icon, `icon for ${t}`);
    assert.ok(ctx.DATA_TYPES[t].name, `name for ${t}`);
    assert.ok(ctx.DATA_TYPES[t].color, `color for ${t}`);
    assert.ok(ctx.DATA_TYPES[t].schema, `schema for ${t}`);
  });
});

test('validateWorkbenchType is exposed and strict', () => {
  assert.equal(typeof ctx.validateWorkbenchType, 'function');
  const ok = ctx.validateWorkbenchType('protocol', {
    steps: [{ solution: 'A', durationMin: 1, durationSec: 0, slot: '1' }],
  });
  assert.equal(ok.valid, true);
  const bad = ctx.validateWorkbenchType('protocol', { steps: [{ solution: 'A' }] });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length > 0);
});

test('workbench.put rejects invalid payloads in strict mode', async () => {
  const invalid = await wb.workbench.put('protocol', 'Bad', { steps: [{ solution: 'A' }] })
    .then(() => null, (e) => e);
  // NOTE: cross-realm Error — check message, not `instanceof` (VM realm differs)
  assert.ok(invalid && typeof invalid.message === 'string');
  assert.match(invalid.message, /schema violation/);

  // valid payload still works (IndexedDB stub rejects, but validation passes first)
  const valid = await wb.workbench.put('protocol', 'Good', {
    steps: [{ solution: 'A', durationMin: 1, durationSec: 0, slot: '1' }],
  }).then((id) => id, (e) => e);
  // without a real IndexedDB the dbExec promise rejects — that's fine,
  // the point is validation did not reject first.
  assert.ok(valid == null || /indexedDB|undefined/i.test(valid.message || ''));
});

test('labtoolsRegisterTestHooks is exposed and registers under __labtoolsTestHooks', () => {
  assert.equal(typeof wb.labtoolsRegisterTestHooks, 'function');
  const hooks = { serialize: () => ({}), apply: () => {} };
  wb.labtoolsRegisterTestHooks('unit-test-tool', hooks);
  // registration mutates window.__labtoolsTestHooks (the sandbox copy is a
  // load-time snapshot, so assert on the window shim the function writes to)
  assert.equal(wb.window.__labtoolsTestHooks['unit-test-tool'], hooks);
});

test('workbench API surface is present (methods exist on the object)', () => {
  const methods = [
    'put', 'getAll', 'getByType', 'getItem', 'findByName',
    'remove', 'clear', 'updateLabel', 'exportJSON', 'importJSON', 'onChange',
  ];
  methods.forEach((m) => {
    assert.equal(typeof wb.workbench[m], 'function', `workbench.${m} is a function`);
  });
});

test('exportJSON envelope shape (validated via a stub getAll)', async () => {
  // Monkey-patch getAll to return sample items, then check envelope.
  const original = wb.workbench.getAll;
  wb.workbench.getAll = () => Promise.resolve([
    { id: 'a', type: 'conc-data', label: 'X', tool: 'bca-assay', timestamp: 1, data: { results: [] } },
  ]);
  try {
    const json = await wb.workbench.exportJSON();
    const parsed = JSON.parse(json);
    assert.equal(parsed.version, 1);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].label, 'X');
    assert.ok(typeof parsed.exportedAt === 'string');
  } finally {
    wb.workbench.getAll = original;
  }
});

test('importJSON rejects malformed input', async () => {
  await assert.rejects(() => wb.workbench.importJSON('{not json'));
  await assert.rejects(() => wb.workbench.importJSON('{"foo": 1}'));
  await assert.rejects(() => wb.workbench.importJSON('{"items": "nope"}'));
});

// ── labtoolsWireWorkbench (v2 standard Save/Load wiring) ────────────────────
// Driven in the vm with a labtoolsToast spy, so no DOM/IndexedDB is needed for
// the paths that stop before any dialog or storage access.

function wiredContext() {
  const toasts = [];
  const quiet = { log() {}, warn() {}, error() {}, info() {} };
  const c = loadBrowserJs('assets/js/labtools-workbench.js', [], { globals: { console: quiet } });
  // The workbench reads these from `window` at call time, so wire them onto
  // the shim the script actually writes to.
  const win = c.window;
  win.DATA_TYPES = ctx.DATA_TYPES;
  win.validateWorkbenchType = ctx.validateWorkbenchType;
  win.labtoolsToast = (message, opts) => { toasts.push({ message, tone: opts && opts.tone }); return { dismiss() {} }; };
  win.labtoolsRegisterToolTypes = (tool, produces, consumes) => {
    win.__labtoolsToolTypes = win.__labtoolsToolTypes || {};
    win.__labtoolsToolTypes[tool] = { produces: produces || [], consumes: consumes || [] };
  };
  return { c, win, toasts };
}

test('labtoolsWireWorkbench is exposed and returns { save, load }', () => {
  const { win } = wiredContext();
  assert.equal(typeof win.labtoolsWireWorkbench, 'function');
  const api = win.labtoolsWireWorkbench({ tool: 'x' });
  assert.equal(typeof api.save, 'function');
  assert.equal(typeof api.load, 'function');
});

test('wire: null serialize → "Nothing to save yet" (no dialog, no storage)', async () => {
  const { win, toasts } = wiredContext();
  const api = win.labtoolsWireWorkbench({ tool: 'x', produces: ['sample-list'], serialize: () => null });
  assert.equal(await api.save(), false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].message, 'Nothing to save yet');
  assert.equal(toasts[0].tone, 'info');
});

test('wire: schema-invalid payload is blocked with the first schema error', async () => {
  const { win, toasts } = wiredContext();
  const api = win.labtoolsWireWorkbench({ tool: 'x', produces: ['sample-list'], serialize: () => ({ samples: [{ conc: 1 }] }) });
  assert.equal(await api.save(), false);
  assert.equal(toasts[0].tone, 'danger');
  assert.match(toasts[0].message, /^Can’t save: data\.samples\[0\]\.name: required$/);
});

test('wire: produces/consumes default to the tool declaration (read lazily)', async () => {
  const { win, toasts } = wiredContext();
  // wired BEFORE the tool declares its types (declaration order must not matter)
  const api = win.labtoolsWireWorkbench({ tool: 'lazy-tool', serialize: () => ({ samples: [{ conc: 1 }] }) });
  assert.equal(win.__labtoolsToolTypes, undefined, 'no implicit registration when types are omitted');
  win.labtoolsRegisterToolTypes('lazy-tool', ['sample-list'], []);
  await api.save();
  assert.match(toasts[0].message, /Can’t save/, 'save type came from the declaration');
  await api.load();
  assert.equal(toasts[1].message, 'This tool can’t load Workbench items');
});

test('wire: explicit produces/consumes register only when no declaration exists', () => {
  const { win } = wiredContext();
  win.labtoolsRegisterToolTypes('declared', ['plate-layout'], ['plate-layout']);
  win.labtoolsWireWorkbench({ tool: 'declared', produces: ['conc-data'], consumes: [] });
  assert.equal(win.__labtoolsToolTypes.declared.produces[0], 'plate-layout', 'existing declaration kept');
  win.labtoolsWireWorkbench({ tool: 'fresh', produces: ['conc-data'] });
  assert.equal(win.__labtoolsToolTypes.fresh.produces[0], 'conc-data');
  assert.equal(win.__labtoolsToolTypes.fresh.consumes.length, 0);
});

test('showToast delegates to labtoolsToast with an inferred tone', () => {
  const { win, toasts } = wiredContext();
  win.showToast('✓ Saved "x"');
  win.showToast('✗ Invalid data');
  win.showToast('No matching data in Workbench');
  assert.equal(toasts.map((t) => t.tone).join(), 'success,danger,info');
});
