/**
 * Unit tests for assets/js/labtools-icons.js (drawn tool icons).
 * Run: node --test tests/unit/
 *
 * Keeps the inline icon bodies in step with:
 *   • the registry (one drawn icon per tool, no extras)
 *   • the canonical files in docs/design/icons/tools/<id>.svg
 *   • the style rules in docs/design/icons/ICON-GUIDE.md (grid, weights, palette)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ICON_DIR = join(ROOT, 'docs', 'design', 'icons', 'tools');

const { LABTOOLS_REGISTRY: TOOLS } = loadBrowserJs('assets/js/labtools-registry.js', ['LABTOOLS_REGISTRY']);
const icons = loadBrowserJs('assets/js/labtools-icons.js',
  ['LABTOOLS_TOOL_ICONS', 'labtoolsToolIconSvg', 'labtoolsHasToolIcon']);
const { LABTOOLS_TOOL_ICONS: ICONS, labtoolsToolIconSvg: svg, labtoolsHasToolIcon: has } = icons;

/** Body of a canonical .svg file: its element lines, comment dropped, joined. */
function fileBody(id) {
  return readFileSync(join(ICON_DIR, `${id}.svg`), 'utf8')
    .split('\n').filter((l) => /^\s+<(?!!--)/.test(l)).map((l) => l.trim()).join('');
}

const ALLOWED_COLOURS = new Set([
  '#37352f', '#d6d4cf', '#ffffff', 'none',
  '#009e73', '#c7ebdf', '#0072b2', '#cce3f0', '#cc79a7', '#f3dbe8',
  '#e69f00', '#fae5b8', '#d55e00', '#f6d5bf', '#56b4e9', '#daeefa',
  '#882255', '#e5ceda',
  '#d6ecc6', '#c9b9dc', '#9a7cc4', '#6b46a8', // BCA reagent ramp (colour as content)
]);
const SMALL_WIDTHS = new Set(['1', '0.87', '0.8', '0.67', '0.6']);

test('every registry tool has exactly one drawn icon, and no icon lacks a tool', () => {
  const ids = TOOLS.map((t) => t.id).sort();
  assert.equal(JSON.stringify(Object.keys(ICONS).sort()), JSON.stringify(ids));
  for (const id of ids) assert.ok(has(id), id);
  assert.equal(has('nope'), false);
});

test('inline bodies match docs/design/icons/tools/*.svg', () => {
  const files = readdirSync(ICON_DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
  assert.equal(JSON.stringify(files), JSON.stringify(Object.keys(ICONS).sort()), 'one canonical file per icon');
  for (const id of Object.keys(ICONS)) assert.equal(ICONS[id], fileBody(id), `${id} drifted from its .svg`);
});

test('bodies follow the style rules: palette, stroke roles, no forbidden markup', () => {
  for (const [id, body] of Object.entries(ICONS)) {
    for (const [, c] of body.matchAll(/(?:fill|stroke)="([^"]+)"/g)) assert.ok(ALLOWED_COLOURS.has(c), `${id}: colour ${c}`);
    for (const [, w] of body.matchAll(/stroke-width="([^"]+)"/g)) assert.ok(SMALL_WIDTHS.has(w), `${id}: stroke ${w}`);
    assert.doesNotMatch(body, /<(text|style|defs|use|image|linearGradient|radialGradient|filter)\b|\sid=|\sclass=|opacity/, id);
    assert.ok(body.length < 2500, `${id} is ${body.length} chars`);
  }
});

test('labtoolsToolIconSvg: small and large weights, sizes, a11y', () => {
  const s = svg('cell-count');
  assert.match(s, /^<svg class="lt-tool-icon" /);
  assert.match(s, /width="24" height="24"/);
  assert.match(s, /viewBox="0 0 24 24"/);
  assert.match(s, / stroke-width="1" /);
  assert.match(s, /aria-hidden="true"/);
  assert.ok(s.endsWith(ICONS['cell-count'] + '</svg>'));

  const lg = svg('cell-count', { size: 96 });
  assert.match(lg, / stroke-width="0.75" /, 'size ≥ 40 defaults to the large weight');
  assert.match(lg, /stroke-width="0.5"/, '0.67 × 0.75 → 0.5');
  assert.match(lg, /stroke-width="0.6"/, '0.8 × 0.75 → 0.6');
  assert.doesNotMatch(lg, /stroke-width="0.67"/);

  assert.match(svg('cell-count', { size: 96, weight: 'small' }), / stroke-width="1" /);
  assert.match(svg('cell-count', { size: 20, weight: 'large' }), / stroke-width="0.75" /);

  const labelled = svg('bca-assay', { label: 'BCA "Assay" & co', className: 'x y' });
  assert.match(labelled, /role="img" aria-label="BCA &quot;Assay&quot; &amp; co"/);
  assert.match(labelled, /class="lt-tool-icon x y"/);
  assert.doesNotMatch(labelled, /aria-hidden/);

  assert.equal(svg('nope'), '');
  assert.ok(existsSync(join(ROOT, 'docs', 'design', 'icons', 'ICON-GUIDE.md')));
});

test('every tool page loads labtools-icons.js after the registry and marks its title icon', () => {
  for (const t of TOOLS) {
    const html = readFileSync(join(ROOT, 'tools', t.id, 'index.html'), 'utf8');
    const reg = html.indexOf('assets/js/labtools-registry.js');
    const ico = html.indexOf('assets/js/labtools-icons.js');
    const ui = html.indexOf('assets/js/labtools-ui.js');
    assert.ok(reg > -1 && ico > reg && (ui === -1 || ico < ui), `${t.id}: script order`);
    assert.match(html, new RegExp(`class="lt-page-icon" data-tool-icon="${t.id}"`), `${t.id}: title icon`);
  }
  const hub = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.ok(hub.indexOf('labtools-icons.js') > hub.indexOf('labtools-registry.js'), 'hub script order');
});
