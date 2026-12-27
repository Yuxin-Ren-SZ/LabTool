/**
 * Unit tests for assets/js/labtools-registry.js (tool registry) plus load
 * smoke tests for labtools-ui.js / labtools-workbench.js globals.
 * Run: node --test tests/unit/
 *
 * The registry must stay consistent with:
 *   • the tools/<id>/ folders (one entry per tool, ids = folder names)
 *   • labtools-types.js DATA_TYPES producers/consumers (produces/consumes)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REG = 'assets/js/labtools-registry.js';
const GLOBALS = ['LABTOOLS_CATEGORIES', 'LABTOOLS_REGISTRY', 'LABTOOLS_WORKFLOWS', 'LABTOOLS_ROADMAP'];

const reg = loadBrowserJs(REG, GLOBALS);
const types = loadBrowserJs('assets/js/labtools-types.js', ['DATA_TYPES']);
const { LABTOOLS_CATEGORIES: CATS, LABTOOLS_REGISTRY: TOOLS, LABTOOLS_WORKFLOWS: FLOWS, LABTOOLS_ROADMAP: ROADMAP } = reg;
const { DATA_TYPES } = types;

const j = (v) => JSON.stringify(v);
const sorted = (a) => [...a].sort();

const toolFolders = readdirSync(join(ROOT, 'tools'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('.') && existsSync(join(ROOT, 'tools', d.name, 'index.html')))
  .map((d) => d.name);

// ── Folder + data-contract consistency ───────────────────────────────────────

test('registry ids match the tools/* folders exactly', () => {
  const ids = TOOLS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.equal(j(sorted(ids)), j(sorted(toolFolders)));
  for (const t of TOOLS) assert.equal(t.path, `tools/${t.id}/`, `${t.id} path`);
});

test('produces/consumes mirror DATA_TYPES producers/consumers', () => {
  for (const t of TOOLS) {
    const expectProduces = Object.entries(DATA_TYPES)
      .filter(([type, def]) => type !== 'generic' && (def.producers || []).includes(t.id)).map(([type]) => type);
    const expectConsumes = Object.entries(DATA_TYPES)
      .filter(([type, def]) => type !== 'generic' && (def.consumers || []).includes(t.id)).map(([type]) => type);
    assert.equal(j(sorted(t.produces)), j(sorted(expectProduces)), `${t.id} produces`);
    assert.equal(j(sorted(t.consumes)), j(sorted(expectConsumes)), `${t.id} consumes`);
    for (const type of [...t.produces, ...t.consumes]) assert.ok(DATA_TYPES[type], `${t.id}: unknown type ${type}`);
  }
  // and every producer/consumer named in DATA_TYPES is a registered tool
  const ids = new Set(TOOLS.map((t) => t.id));
  for (const [type, def] of Object.entries(DATA_TYPES)) {
    for (const id of [...(def.producers || []), ...(def.consumers || [])]) {
      assert.ok(ids.has(id), `${type} names unknown tool ${id}`);
    }
  }
});

// ── Entry shape ──────────────────────────────────────────────────────────────

test('every entry is complete and well-formed', () => {
  const catIds = new Set(CATS.map((c) => c.id));
  for (const t of TOOLS) {
    assert.ok(t.name && typeof t.name === 'string', `${t.id} name`);
    assert.ok(t.icon && typeof t.icon === 'string', `${t.id} icon`);
    assert.ok(catIds.has(t.category), `${t.id} category ${t.category}`);
    assert.ok(t.summary && t.summary.length <= 110, `${t.id} summary ≤ 110 chars (${t.summary.length})`);
    assert.ok(Array.isArray(t.keywords) && t.keywords.length >= 3, `${t.id} keywords`);
    assert.ok(['live', 'beta', 'paused'].includes(t.status), `${t.id} status`);
    if (t.status !== 'live') assert.ok(t.statusNote, `${t.id} non-live needs statusNote`);
    if (t.shortName !== undefined) assert.ok(t.shortName.length < t.name.length, `${t.id} shortName shorter`);
  }
  // D-22: Drug Dosage is live (D-15's pause lifted); 'paused' stays supported.
  assert.equal(reg.labtoolsGetTool('drug-dosage').status, 'live');
  assert.equal(reg.labtoolsGetTool('drug-dosage').statusNote, undefined);
});

test('icons are unique across tools and roadmap; brand icon reserved', () => {
  const icons = [...TOOLS.map((t) => t.icon), ...ROADMAP.map((r) => r.icon)];
  assert.equal(new Set(icons).size, icons.length, `duplicate icon in ${icons.join(' ')}`);
  assert.ok(!icons.includes('🔬'), '🔬 is the LabTools brand');
  assert.equal(reg.labtoolsGetTool('thermal-to-laser').icon, '🖨️');
  assert.equal(reg.labtoolsGetTool('label-generator').icon, '🏷️');
});

test('categories: unique ids, each used, expected membership', () => {
  assert.equal(new Set(CATS.map((c) => c.id)).size, CATS.length);
  for (const c of CATS) {
    assert.ok(c.name && c.description, `${c.id} name/description`);
    assert.ok(TOOLS.some((t) => t.category === c.id), `${c.id} has tools`);
  }
  const members = (cat) => sorted(TOOLS.filter((t) => t.category === cat).map((t) => t.id));
  assert.equal(j(members('cell-culture')), j(sorted(['cell-count', 'seeding-calc', 'stain-timer'])));
  assert.equal(j(members('molecular')), j(sorted(['rt-calc', 'qpcr-plate-planner', 'qpcr-analysis'])));
  assert.equal(j(members('protein')), j(['bca-assay']));
  assert.equal(j(members('plates-labels')), j(sorted(['microplate-layout-planner', 'label-generator', 'thermal-to-laser'])));
  assert.equal(j(members('animal')), j(['drug-dosage']));
  assert.equal(j(members('solutions')), j(['buffer-recipes', 'dilution-planner']));
  assert.equal(j(members('equipment')), j(['centrifuge-calc']));
});

test('search keywords cover common aliases', () => {
  const kw = (id) => reg.labtoolsGetTool(id).keywords.join(' ');
  assert.match(kw('bca-assay'), /pierce/);
  assert.match(kw('bca-assay'), /standard curve/);
  assert.match(kw('qpcr-analysis'), /ddcq/);
  assert.match(kw('qpcr-analysis'), /ariamx/);
  assert.match(kw('rt-calc'), /lunascript/);
  assert.match(kw('rt-calc'), /nanodrop/);
  assert.match(kw('seeding-calc'), /c1v1/);
  assert.match(kw('dilution-planner'), /serial dilution/);
  assert.match(kw('dilution-planner'), /c1v1/);
  assert.match(kw('microplate-layout-planner'), /96-well/);
  assert.match(kw('centrifuge-calc'), /rcf/);
  assert.match(kw('centrifuge-calc'), /rpm/);
});

test('workflows reference real tools; roadmap entries complete', () => {
  assert.equal(new Set(FLOWS.map((f) => f.id)).size, FLOWS.length);
  for (const f of FLOWS) {
    assert.ok(f.name && f.steps.length >= 1, f.id);
    for (const id of f.steps) assert.ok(reg.labtoolsGetTool(id), `${f.id}: unknown step ${id}`);
  }
  const byId = Object.fromEntries(FLOWS.map((f) => [f.id, f.steps.join('>')]));
  assert.equal(byId['count-seed'], 'cell-count>seeding-calc');
  assert.equal(byId['rna-cdna-qpcr'], 'rt-calc>qpcr-analysis');
  assert.equal(byId['qpcr-plan-analyse'], 'qpcr-plate-planner>qpcr-analysis');
  assert.equal(byId['plate-analyse'], 'microplate-layout-planner>qpcr-analysis');
  // D-32: seven entries; breeding and cryo-only folded into others.
  assert.equal(ROADMAP.length, 7);
  assert.ok(!ROADMAP.some((r) => /buffer/i.test(r.name)), 'Buffer Recipes shipped (D-30)');
  assert.ok(!ROADMAP.some((r) => /centrifuge|rcf/i.test(r.name + r.summary)), 'Centrifuge Calculator shipped (D-28)');
  assert.ok(!ROADMAP.some((r) => /dilution/i.test(r.name)), 'Dilution Planner shipped (D-25)');
  assert.ok(!ROADMAP.some((r) => /breeding|weaning|cryo/i.test(r.name)), 'D-32: folded into timeline/inventory');
  for (const r of ROADMAP) assert.ok(r.name && r.icon && r.summary, r.name);
});

// ── Lookup + hrefs ───────────────────────────────────────────────────────────

test('labtoolsGetTool returns entries or null', () => {
  assert.equal(reg.labtoolsGetTool('cell-count').name, 'Cell Count');
  assert.equal(reg.labtoolsGetTool('nope'), null);
  assert.equal(reg.labtoolsGetTool(undefined), null);
});

function regWith({ src = null, bodyAttrs = {}, htmlAttrs = {} } = {}) {
  const el = (attrs) => ({ getAttribute: (k) => (k in attrs ? attrs[k] : null) });
  return loadBrowserJs(REG, [], {
    document: {
      currentScript: src === null ? undefined : { getAttribute: (k) => (k === 'src' ? src : null) },
      body: { ...el(bodyAttrs), appendChild() {}, firstChild: null },
      documentElement: el(htmlAttrs),
    },
  });
}

test('labtoolsToolHref: fromRoot, script-src prefix, data-tool, data-root', () => {
  assert.equal(reg.labtoolsToolHref('cell-count', true), 'tools/cell-count/index.html');
  assert.equal(reg.labtoolsToolHref('nope'), null);

  const hub = regWith({ src: 'assets/js/labtools-registry.js', bodyAttrs: { 'data-tool': 'hub' } });
  assert.equal(hub.labtoolsRootPrefix(), '');
  assert.equal(hub.labtoolsToolHref('qpcr-analysis'), 'tools/qpcr-analysis/index.html');

  const tool = regWith({ src: '../../assets/js/labtools-registry.js?v=2', bodyAttrs: { 'data-tool': 'bca-assay' } });
  assert.equal(tool.labtoolsRootPrefix(), '../../');
  assert.equal(tool.labtoolsToolHref('rt-calc'), '../../tools/rt-calc/index.html');

  const byTool = regWith({ bodyAttrs: { 'data-tool': 'rt-calc' } });
  assert.equal(byTool.labtoolsToolHref('cell-count'), '../../tools/cell-count/index.html');

  const explicit = regWith({ src: '../../assets/js/labtools-registry.js', htmlAttrs: { 'data-root': '../..' } });
  assert.equal(explicit.labtoolsToolHref('cell-count'), '../../tools/cell-count/index.html');
  const bodyRoot = regWith({ bodyAttrs: { 'data-root': '../', 'data-tool': 'x' } });
  assert.equal(bodyRoot.labtoolsRootPrefix(), '../');
  const dot = regWith({ bodyAttrs: { 'data-root': '.' } });
  assert.equal(dot.labtoolsRootPrefix(), '');
});

// ── Shared UI / workbench load smoke tests ───────────────────────────────────

test('labtools-ui.js loads without a live DOM and exposes its API', () => {
  const ui = loadBrowserJs('assets/js/labtools-ui.js');
  for (const fn of [
    'labtoolsToast', 'labtoolsSetStatus', 'labtoolsTabs', 'labtoolsSegmented', 'labtoolsDropzone', 'labtoolsFileList',
    'labtoolsNumberSteppers', 'labtoolsEnterAdvances', 'labtoolsCopyButton', 'labtoolsPromptDialog',
    'labtoolsConfirmDialog', 'labtoolsRestoreNotice', 'labtoolsInitPage', 'labtoolsRecentTools',
  ]) {
    assert.equal(typeof ui.window[fn], 'function', fn);
  }
  assert.equal(ui.window.LABTOOLS_RECENT_KEY, 'labtools:recent-tools:v1');
  // helpers that are not functions of the common file must not leak as globals
  assert.equal(ui.trapFocus, undefined);
  assert.equal(ui.ensureToastRegion, undefined);
});

test('labtools-workbench.js keeps internals private (no global leakage)', () => {
  const wb = loadBrowserJs('assets/js/labtools-workbench.js');
  for (const name of ['escapeHtml', 'relativeTime', 'uuid', 'typeMeta', 'openDB', 'renderDrawer', 'initDrawer']) {
    assert.equal(wb[name], undefined, `${name} must not be global (tools declare their own)`);
  }
  for (const name of ['workbench', 'showPicker', 'showToast', 'labtoolsRegisterTestHooks', 'labtoolsWireWorkbench']) {
    assert.ok(wb.window[name], name);
  }
});

// ── Design tokens: informational text meets WCAG AA ─────────────────────────

test('text tokens: --text-secondary / --text-muted ≥ 4.5:1 on --bg and --surface, hierarchy holds', () => {
  const css = readFileSync(join(ROOT, 'assets/css/labtools.css'), 'utf8');
  const token = (name) => {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
    assert.ok(m, `token --${name} defined as #rrggbb`);
    return m[1];
  };
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  for (const fg of ['text', 'text-secondary', 'text-muted']) {
    for (const bg of ['bg', 'surface', 'surface-subtle']) {
      const ratio = contrast(token(fg), token(bg));
      assert.ok(ratio >= 4.5, `--${fg} on --${bg}: ${ratio.toFixed(2)}:1 < 4.5`);
    }
  }
  assert.ok(lum(token('text')) < lum(token('text-secondary')), 'text darker than secondary');
  assert.ok(lum(token('text-secondary')) < lum(token('text-muted')), 'secondary darker than muted');
});
