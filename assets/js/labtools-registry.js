/**
 * LabTools — Tool Registry (labtools-registry.js)
 * ================================================
 * The single list of tools, categories, workflows and roadmap ideas.
 * The hub (index.html) renders entirely from this file, and labtools-ui.js
 * builds the app-bar "Tools" menu from it. A unit test
 * (tests/unit/ui-registry.test.mjs) keeps it consistent with the tools/
 * folders and with the producers/consumers in labtools-types.js.
 *
 * Plain script with globals; no DOM access except reading the current
 * <script> element at load time (feature-checked, so it loads in node:vm).
 *
 * Exposes:
 *   LABTOOLS_CATEGORIES  [{ id, name, description }]
 *   LABTOOLS_REGISTRY    [{ id, name, shortName?, icon, category, path, summary,
 *                           keywords, status, statusNote?, produces, consumes }]
 *   LABTOOLS_WORKFLOWS   [{ id, name, steps: [toolId…], note }]
 *   LABTOOLS_ROADMAP     [{ name, icon, summary }]  — briefs in docs/design/TOOL-IDEAS.md
 *   labtoolsGetTool(id)              → entry | null
 *   labtoolsToolHref(id, fromRoot)   → relative URL to the tool's index.html
 *   labtoolsRootPrefix()             → relative path from this page to the repo root
 *
 * How labtoolsToolHref resolves paths
 * -----------------------------------
 * Every href is `<root prefix> + entry.path + 'index.html'` (index.html is
 * explicit so links work from file://). The root prefix is resolved in this
 * order:
 *   1. a `data-root` attribute on <body> or <html> (e.g. data-root="../../"),
 *      for pages that live somewhere unusual;
 *   2. the src of the <script> tag that loaded this file: everything before
 *      "assets/js/labtools-registry.js" ('' on the hub, '../../' in tools/<id>/);
 *   3. body[data-tool]: 'hub' (or missing) → '', any tool id → '../../';
 *   4. '' as a last resort.
 * With fromRoot = true the prefix is omitted ('tools/<id>/index.html').
 *
 * Keep `produces`/`consumes` identical to the producers/consumers lists in
 * labtools-types.js (DATA_TYPES); the unit test enforces it.
 */

'use strict';

/**
 * The src attribute of the script tag that loaded this file (captured once at
 * load time, when document.currentScript is still set).
 * @type {string}
 * @private
 */
var _labtoolsRegistrySrc = (function () {
  try {
    if (typeof document !== 'undefined' && document && document.currentScript) {
      return document.currentScript.getAttribute('src') || '';
    }
  } catch (_) { /* non-browser shim */ }
  return '';
})();

/** @type {Array<{id: string, name: string, description: string}>} */
var LABTOOLS_CATEGORIES = [
  { id: 'cell-culture',  name: 'Cell culture',      description: 'Count, seed and stain at the hood.' },
  { id: 'molecular',     name: 'Molecular biology', description: 'From RNA to cDNA to qPCR results.' },
  { id: 'protein',       name: 'Protein',           description: 'Quantify protein and plan gel loading.' },
  { id: 'plates-labels', name: 'Plates & labels',   description: 'Plan plate layouts and print labels.' },
  { id: 'animal',        name: 'Animal work',       description: 'In vivo dosing.' },
  { id: 'solutions',     name: 'Solutions & reagents', description: 'Make stocks, dilutions and buffers.' },
  { id: 'equipment',     name: 'Lab equipment',     description: 'Convert instrument settings.' },
];

/**
 * @typedef {Object} LabtoolsToolEntry
 * @property {string} id         folder name under tools/
 * @property {string} name
 * @property {string} [shortName] optional compact name for chips (defaults to name)
 * @property {string} icon       emoji, unique across the registry; text fallback for the drawn
 *                               SVG in labtools-icons.js (roadmap items only have the emoji)
 * @property {string} category   LABTOOLS_CATEGORIES id
 * @property {string} path       relative to the repo root, e.g. 'tools/cell-count/'
 * @property {string} summary    one sentence, ≤ 110 characters
 * @property {string[]} keywords search aliases
 * @property {'live'|'beta'|'paused'} status
 * @property {string} [statusNote] shown when status is not 'live'
 * @property {string[]} produces workbench types this tool saves
 * @property {string[]} consumes workbench types this tool loads
 */

/** @type {LabtoolsToolEntry[]} */
var LABTOOLS_REGISTRY = [
  {
    id: 'cell-count',
    name: 'Cell Count',
    icon: '🧮',
    category: 'cell-culture',
    path: 'tools/cell-count/',
    summary: 'Hemocytometer counts with Trypan Blue viability, live-cell concentration and total cells.',
    keywords: ['hemocytometer', 'haemocytometer', 'neubauer', 'trypan blue', 'viability', 'cells/ml',
               'concentration', 'density', 'counting chamber', 'passage'],
    status: 'live',
    produces: ['sample-list'],
    consumes: [],
  },
  {
    id: 'seeding-calc',
    name: 'Cell Seeding',
    icon: '⚗️',
    category: 'cell-culture',
    path: 'tools/seeding-calc/',
    summary: 'Turn a cell count into a seeding plan: cells per well, suspension and medium volumes.',
    keywords: ['seeding', 'dilution', 'c1v1', 'c1v1=c2v2', 'plate', 'density', 'wells', 'flask',
               'cells per well', 'split', 'passage'],
    status: 'live',
    produces: ['seeding-plan'],
    consumes: ['conc-data', 'sample-list'],
  },
  {
    id: 'stain-timer',
    name: 'Stain Timer',
    icon: '⏱️',
    category: 'cell-culture',
    path: 'tools/stain-timer/',
    summary: 'Step-by-step staining protocol timer with countdown, alarms and a printable run log.',
    keywords: ['timer', 'staining', 'immunofluorescence', 'ihc', 'icc', 'protocol', 'countdown',
               'alarm', 'incubation', 'wash'],
    status: 'live',
    produces: ['protocol'],
    consumes: ['protocol'],
  },
  {
    id: 'rt-calc',
    name: 'RT Calculator',
    icon: '🧬',
    category: 'molecular',
    path: 'tools/rt-calc/',
    summary: 'Reverse-transcription setup from NanoDrop data: RNA and water per sample plus master mix.',
    keywords: ['reverse transcription', 'rt', 'cdna', 'lunascript', 'nanodrop', 'rna', 'master mix',
               'a260', 'a260/280', 'neb'],
    status: 'live',
    produces: ['sample-list'],
    consumes: ['conc-data', 'sample-list'],
  },
  {
    id: 'qpcr-analysis',
    name: 'qPCR Analysis',
    icon: '📈',
    category: 'molecular',
    path: 'tools/qpcr-analysis/',
    summary: 'Analyse Agilent AriaMx/Mx runs: QC, amplification curves, ΔΔCq fold change and statistics.',
    keywords: ['qpcr', 'rt-qpcr', 'ddcq', 'ddct', 'delta delta', 'ariamx', 'stratagene', 'cq', 'ct',
               'gene expression', 'fold change', 'melt', 'miqe', 'standard curve', 'efficiency'],
    status: 'live',
    produces: ['qpcr-results'],
    consumes: ['plate-layout', 'sample-list'],
  },
  {
    id: 'qpcr-plate-planner',
    name: 'qPCR Plate Planner',
    icon: '🧩',
    category: 'molecular',
    path: 'tools/qpcr-plate-planner/',
    summary: 'Pack sample × gene combinations into reference-anchored qPCR plates with replicates and NTC wells.',
    keywords: ['qpcr plate', 'plate plan', 'primer', 'reference gene', 'housekeeping', 'anchor', 'ntc',
               'no template control', 'replicates', 'duplicates', 'gene panel', 'timepoint'],
    status: 'live',
    produces: ['plate-layout'],
    consumes: ['sample-list'],
  },
  {
    id: 'bca-assay',
    name: 'BCA Assay',
    icon: '🧪',
    category: 'protein',
    path: 'tools/bca-assay/',
    summary: 'Fit a BCA standard curve, interpolate protein concentrations and plan equal gel loading.',
    keywords: ['bca', 'protein', 'pierce', 'standard curve', 'bsa', 'absorbance', 'od562',
               'plate reader', 'softmax', 'lysate', 'western blot', 'loading'],
    status: 'live',
    produces: ['conc-data'],
    consumes: ['plate-layout'],
  },
  {
    id: 'microplate-layout-planner',
    name: 'Microplate Layout Planner',
    shortName: 'Plate Planner',
    icon: '🧫',
    category: 'plates-labels',
    path: 'tools/microplate-layout-planner/',
    summary: 'Design 6- to 1536-well plate maps with groups and custom fields; export CSV or print.',
    keywords: ['plate map', 'plate layout', '96-well', '384-well', '1536', 'microplate', 'layout',
               'well', 'groups', 'replicates', 'template'],
    status: 'live',
    produces: ['plate-layout'],
    consumes: ['plate-layout'],
  },
  {
    id: 'label-generator',
    name: 'Label Generator',
    icon: '🏷️',
    category: 'plates-labels',
    path: 'tools/label-generator/',
    summary: 'Design printable sample labels from CSV with optional barcodes, for thermal or laser sheets.',
    keywords: ['labels', 'barcode', 'datamatrix', 'qr', 'code 128', 'tubes', 'cryo', 'avery',
               'sticker', 'pdf', 'print'],
    status: 'live',
    produces: [],
    consumes: ['plate-layout', 'sample-list'],
  },
  {
    id: 'thermal-to-laser',
    name: 'Thermal → Laser Labels',
    icon: '🖨️',
    category: 'plates-labels',
    path: 'tools/thermal-to-laser/',
    summary: 'Re-flow one-label-per-page thermal PDFs onto laser label sheets with cell-by-cell placement.',
    keywords: ['thermal', 'laser', 'label sheet', 'pdf', 'avery', 'convert', 'reflow', 'printer',
               'mailing labels'],
    status: 'live',
    produces: [],
    consumes: [],
  },
  {
    id: 'drug-dosage',
    name: 'Drug Dosage',
    icon: '💊',
    category: 'animal',
    path: 'tools/drug-dosage/',
    summary: 'Per-animal dose hints from weight, age or area, with locked protocols and an audited dosing log.',
    keywords: ['dose', 'dosage', 'mg/kg', 'body weight', 'mouse', 'rat', 'injection', 'anesthesia',
               'analgesia', 'in vivo', 'eye drops', 'topical', 'protocol', 'iacuc'],
    status: 'live',
    produces: ['dose-protocol'],
    consumes: ['dose-protocol'],
  },
  {
    id: 'dilution-planner',
    name: 'Dilution & Serial Dilution Planner',
    shortName: 'Dilution Planner',
    icon: '💧',
    category: 'solutions',
    path: 'tools/dilution-planner/',
    summary: 'C₁V₁ = C₂V₂ solver, multi-step, serial and custom dilutions, with unit and molar ↔ mass conversion.',
    keywords: ['dilution', 'serial dilution', 'c1v1', 'c1v1=c2v2', 'stock', 'working solution', 'molarity',
               'molecular weight', 'standard curve', 'fold', 'titration', 'diluent', 'mg/ml', 'µm'],
    status: 'live',
    produces: ['dilution-plan', 'sample-list'],
    consumes: ['dilution-plan', 'conc-data', 'sample-list'],
  },
  {
    id: 'buffer-recipes',
    name: 'Buffer Recipes',
    icon: '⚖️',
    category: 'solutions',
    path: 'tools/buffer-recipes/',
    summary: 'Search common buffers and media, pick the hydrates and stocks you have, and get amounts to weigh.',
    keywords: ['buffer', 'recipe', 'pbs', 'tbs', 'ripa', 'tae', 'tbe', 'laemmli', 'running buffer', 'lb medium',
               'stock solution', 'hydrate', 'molarity', 'molecular weight', 'weigh', 'ph'],
    status: 'live',
    produces: [],
    consumes: [],
  },
  {
    id: 'centrifuge-calc',
    name: 'Centrifuge Calculator',
    shortName: 'Centrifuge',
    icon: '🌀',
    category: 'equipment',
    path: 'tools/centrifuge-calc/',
    summary: 'Convert between × g (RCF), RPM, rev/s, rad/s and m/s² for your rotor, with saved rotors.',
    keywords: ['centrifuge', 'centrifugation', 'rcf', 'rpm', 'g-force', 'xg', 'x g', '×g', 'relative centrifugal force',
               'rotor', 'radius', 'spin', 'pellet', 'speed'],
    status: 'live',
    produces: [],
    consumes: [],
  },
];

/** @type {Array<{id: string, name: string, steps: string[], note: string}>} */
var LABTOOLS_WORKFLOWS = [
  { id: 'count-seed',    name: 'Count → Seed',          steps: ['cell-count', 'seeding-calc'],
    note: 'Count cells, then plan how much suspension to seed.' },
  { id: 'rna-cdna-qpcr', name: 'RNA → cDNA → qPCR',     steps: ['rt-calc', 'qpcr-analysis'],
    note: 'Set up reverse transcription, then analyse the qPCR run.' },
  { id: 'qpcr-plan-analyse', name: 'Gene × sample plates → qPCR', steps: ['qpcr-plate-planner', 'qpcr-analysis'],
    note: 'Pack every sample × gene combination into anchored plates, then label the run in qPCR Analysis.' },
  { id: 'plate-analyse', name: 'Custom plate map → qPCR', steps: ['microplate-layout-planner', 'qpcr-analysis'],
    note: 'Draw your own plate map, then load the layout into the qPCR analysis.' },
  { id: 'plate-bca',     name: 'Plan plate → BCA',      steps: ['microplate-layout-planner', 'bca-assay'],
    note: 'Lay out standards and samples, then load the layout into the BCA analysis.' },
  { id: 'plate-labels',  name: 'Plan plate → labels',   steps: ['microplate-layout-planner', 'label-generator'],
    note: 'Lay out the plate, then print matching labels.' },
];

/** @type {Array<{name: string, icon: string, summary: string}>} */
var LABTOOLS_ROADMAP = [
  { name: 'Bench Maths', icon: '🔢',
    summary: 'One-line bench conversions in tabs: molarity, % w/v, A260 → ng/µL and ng/µL ↔ nM.' },
  { name: 'Reaction Mix Calculator', icon: '🌡️',
    summary: 'Any reagent recipe scaled to n reactions with overage and dead volume, for PCR, qPCR, RT and digests.' },
  { name: 'Doubling Time & Split Scheduler', icon: '⏳',
    summary: 'Population doubling time from two counts, and the next split day from current confluence.' },
  { name: 'Standard Curve & Dose–Response', icon: '📉',
    summary: 'Fit ELISA and other standard curves, or 4PL dose–response with IC50, EC50 and Hill slope.' },
  { name: 'Experiment Timeline', icon: '📅',
    summary: 'Multi-day protocols as real dates with weekend warnings and calendar export; breeding dates included.' },
  { name: 'Body Weight & Endpoints', icon: '🐁',
    summary: 'Per-animal weight log with growth curve and percent change against your own endpoint thresholds.' },
  { name: 'Lab Inventory', icon: '🧊',
    summary: 'Browser-local register of vials, plasmids, primers and antibodies with location, lot and expiry.' },
];

/**
 * Look up a registry entry by id.
 *
 * @param {string} id
 * @returns {LabtoolsToolEntry|null}
 */
function labtoolsGetTool(id) {
  for (let i = 0; i < LABTOOLS_REGISTRY.length; i++) {
    if (LABTOOLS_REGISTRY[i].id === id) return LABTOOLS_REGISTRY[i];
  }
  return null;
}

/**
 * Relative path from the current page to the repository root ('' on the hub,
 * '../../' inside tools/<id>/). See the file header for the resolution order.
 *
 * @returns {string} '' or a path ending in '/'
 */
function labtoolsRootPrefix() {
  const withSlash = function (p) {
    const s = String(p).trim();
    if (!s || s === '.' || s === './') return '';
    return s.charAt(s.length - 1) === '/' ? s : s + '/';
  };
  let body = null;
  let html = null;
  try {
    if (typeof document !== 'undefined' && document) {
      body = document.body || null;
      html = document.documentElement || null;
    }
  } catch (_) { /* non-browser shim */ }

  const attrOf = function (el) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute('data-root') : null;
  };
  const explicit = attrOf(body) !== null ? attrOf(body) : attrOf(html);
  if (explicit !== null && explicit !== undefined) return withSlash(explicit);

  const m = /^(.*?)assets\/js\/labtools-registry\.js(?:[?#].*)?$/.exec(_labtoolsRegistrySrc);
  if (m) return m[1];

  const tool = body && typeof body.getAttribute === 'function' ? body.getAttribute('data-tool') : null;
  if (tool && tool !== 'hub') return '../../';
  return '';
}

/**
 * Relative URL from the current page to a tool's index.html.
 *
 * @param {string} id registry id
 * @param {boolean} [fromRoot=false] true → path relative to the repo root
 * @returns {string|null} null for an unknown id
 * @example labtoolsToolHref('cell-count')        // '../../tools/cell-count/index.html' (from a tool page)
 * @example labtoolsToolHref('cell-count', true)  // 'tools/cell-count/index.html'
 */
function labtoolsToolHref(id, fromRoot) {
  const tool = labtoolsGetTool(id);
  if (!tool) return null;
  const path = tool.path + 'index.html';
  return fromRoot ? path : labtoolsRootPrefix() + path;
}
