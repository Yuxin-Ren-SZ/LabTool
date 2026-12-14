/**
 * LabTools — Label-sheet presets, geometry, placement and preview (labtools-labelsheet.js)
 * ========================================================================================
 * Shared by Label Generator and Thermal → Laser (D-12). Plain script with
 * globals (labtools* / LABTOOLS_*), no modules, no build.
 *
 * PURE SECTION (no DOM; loads in node:vm for unit tests)
 *   Units: geometry is in INCHES with a TOP-LEFT origin; PDF output uses
 *   72 pt per inch with a BOTTOM-LEFT origin (labtoolsSheetRectToPdf flips).
 *
 *   labtoolsSanitizeLabelPreset(raw, { origin, index, mode }) → preset | null
 *       canonical fields (leftMargin; accepts legacy sideMargin / across /
 *       down / horizPitch / vertPitch). Missing numbers become NaN, except
 *       thermal presets, whose page/pitch default to the label size.
 *   labtoolsValidateLabelPreset(preset, { requireName = true }) → { valid, errors, preset }
 *   labtoolsBuildSheetGeometry(preset) → { cells[], pageWidthPt, pageHeightPt, grid*Pct, … }
 *       every cell carries inches, % of page (preview) and a PDF rect (points).
 *   labtoolsSheetRectToPdf(rectIn, pageHeightIn) → { x, y, width, height } (pt)
 *   labtoolsFitWithinBox(sw, sh, tw, th) → { width, height }      (uniform scale)
 *   labtoolsLetterbox(sw, sh, box) → { x, y, width, height }       (fit + centre)
 *   labtoolsMatchLabelPresets(presets, widthPt, heightPt, tolIn = 0.05) → ids
 *   labtoolsFilterLabelPresets(presets, query) → presets  (name / vendor / SKU / size / grid)
 *   labtoolsNormalizeLabelPreset(preset) → plain object (canonical order, blanks dropped)
 *   labtoolsLabelPresetSnippet(preset) → JS object literal for labtools-label-presets.js
 *   labtoolsLabelPresetsToJson(presets) / labtoolsParseLabelPresetsJson(text)
 *   labtoolsLabelPresetKey(preset) → id, or a geometry signature for unsaved custom sheets
 *   labtoolsPdfSafeText(text) → text encodable by the standard PDF fonts (WinAnsi)
 *
 *   Placement plan (one model for both tools):
 *   labtoolsPlacementPlan({ cellsPerSheet, labelCount, startAt = 0, used = [] })
 *       → { cells: ('past'|'skip'|'use'|'available')[], labelCells: number[],
 *           sheetCount, totalCells, startAt, used, … }
 *       Cells before `startAt` are 'past' (already used); global cell indices in
 *       `used` are 'skip' (marked used / damaged); labels flow into the remaining
 *       cells in order ('use'); the rest are 'available'. Sheets are added as
 *       needed and trailing empty sheets are trimmed (at least one sheet).
 *   labtoolsPlacementSheetRanges(plan) / labtoolsPlacementSummary(plan)
 *       "12 labels → sheet 1 cells 5–16"
 *   labtoolsToggleUsedCell(used, index) → new sorted array
 *   labtoolsUsedCellsAfterPrint(plan) → local indices still occupied on the last
 *       printed sheet ([] when that sheet is full) — what "remember used cells" stores.
 *   labtoolsSheetCellAction(mode, shiftKey) → 'start'|'used'   tap mode, reversed by Shift
 *   labtoolsApplySheetCellClick({ startAt, used }, plan, index, action)
 *       → { startAt, used } | { error }   what a cell click does to a placement
 *   labtoolsSheetTapHelp(mode) → help sentence for the current tap mode
 *
 * DOM / BROWSER SECTION (functions only touch the DOM when called)
 *   labtoolsLoadUserLabelPresets() / labtoolsSaveUserLabelPresets(list) /
 *   labtoolsClearUserLabelPresets({ mode }) / labtoolsUpsertUserLabelPreset(preset)
 *       storage `labtools:label-presets:user:v1`; migrates once from
 *       `labtools:thermal-to-laser:user-presets:v1` (still read while the new key is missing).
 *   labtoolsLabelPresetCatalog({ mode }) → { builtin, user, all }
 *   labtoolsSheetMemory  .remember() / .setRemember(bool) / .get(key) / .set(key, used) / .clear(key)
 *       "remember used cells after printing", per preset, in localStorage.
 *   labtoolsSheetTapMode  .get() / .set('start'|'used')   what a plain click on a cell does
 *       (default 'start'; `labtools:label-sheets:tap-mode:v1`, shared by the label tools).
 *   labtoolsSheetTapModeControl(segmentedEl, { onChange }) → labtoolsSegmented API
 *   labtoolsRenderSheetPreview(container, opts)  sheet pages with .lt-sheet-* cells,
 *       delegated click + arrow-key navigation, legend.
 *   labtoolsPresetPicker(container, { onSelect }) → { render({ presets, selectedId, matchIds }), get() }
 *   labtoolsAlignmentTestPdf(preset, { title }) → Promise<Uint8Array>  (needs window.PDFLib)
 *
 * Load after labtools-common.js and labtools-label-presets.js.
 */
'use strict';

// ═══════════════════════════════════════════════════════════════════════════
//  PURE SECTION
// ═══════════════════════════════════════════════════════════════════════════

var LABTOOLS_PT_PER_IN = 72;
var LABTOOLS_LABEL_USER_PRESETS_KEY = 'labtools:label-presets:user:v1';
var LABTOOLS_LABEL_LEGACY_USER_PRESETS_KEY = 'labtools:thermal-to-laser:user-presets:v1';
var LABTOOLS_LABEL_USED_CELLS_KEY = 'labtools:label-sheets:used-cells:v1';
var LABTOOLS_LABEL_REMEMBER_KEY = 'labtools:label-sheets:remember-used:v1';
var LABTOOLS_LABEL_TAP_MODE_KEY = 'labtools:label-sheets:tap-mode:v1';
var LABTOOLS_LABEL_PRESET_FIELDS = [
  'id', 'name', 'mode', 'vendor', 'sku',
  'pageWidth', 'pageHeight', 'topMargin', 'leftMargin',
  'horizontalPitch', 'verticalPitch', 'labelWidth', 'labelHeight',
  'columns', 'rows', 'notes',
];
var LABTOOLS_LABEL_GEOMETRY_FIELDS = [
  'pageWidth', 'pageHeight', 'topMargin', 'leftMargin',
  'horizontalPitch', 'verticalPitch', 'labelWidth', 'labelHeight', 'columns', 'rows',
];

/** @param {number} inches @returns {number} points */
function labtoolsLabelInToPt(inches) { return inches * LABTOOLS_PT_PER_IN; }
/** @param {number} points @returns {number} inches */
function labtoolsLabelPtToIn(points) { return points / LABTOOLS_PT_PER_IN; }

function _ltlsNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (v === null || v === undefined) return NaN;
  if (typeof labtoolsParseNumber === 'function') return labtoolsParseNumber(String(v));
  var s = String(v).trim().replace(',', '.');
  if (!s || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
  var n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
function _ltlsInt(v) {
  var n = _ltlsNum(v);
  return Number.isInteger(n) ? n : NaN;
}
function _ltlsPick(obj, keys) {
  for (var i = 0; i < keys.length; i++) {
    if (obj[keys[i]] !== undefined && obj[keys[i]] !== null && obj[keys[i]] !== '') return obj[keys[i]];
  }
  return undefined;
}

/**
 * Sanitize a preset from any source (catalog, storage, editor, import).
 * Canonical names win; legacy aliases are accepted: sideMargin → leftMargin,
 * across/down → columns/rows, horizPitch/vertPitch → pitches.
 *
 * @param {object} raw
 * @param {{origin?: string, index?: number, mode?: string}} [opts]
 *   origin 'editor' keeps an empty id/name; other origins synthesize them.
 * @returns {object|null}
 */
function labtoolsSanitizeLabelPreset(raw, opts) {
  if (!raw || typeof raw !== 'object') return null;
  var o = opts || {};
  var origin = o.origin || 'builtin';
  var index = o.index || 0;
  var mode = raw.mode === 'thermal' || raw.mode === 'laser-sheet' ? raw.mode : (o.mode === 'thermal' ? 'thermal' : 'laser-sheet');
  var p = {
    id: raw.id !== undefined && raw.id !== null && raw.id !== '' ? String(raw.id) : (origin === 'editor' ? '' : origin + '-preset-' + (index + 1)),
    name: raw.name !== undefined && raw.name !== null ? String(raw.name) : (origin === 'editor' ? '' : 'Preset ' + (index + 1)),
    mode: mode,
    vendor: raw.vendor !== undefined && raw.vendor !== null ? String(raw.vendor) : '',
    sku: raw.sku !== undefined && raw.sku !== null ? String(raw.sku) : '',
    pageWidth: _ltlsNum(raw.pageWidth),
    pageHeight: _ltlsNum(raw.pageHeight),
    topMargin: _ltlsNum(raw.topMargin),
    leftMargin: _ltlsNum(_ltlsPick(raw, ['leftMargin', 'sideMargin'])),
    horizontalPitch: _ltlsNum(_ltlsPick(raw, ['horizontalPitch', 'horizPitch'])),
    verticalPitch: _ltlsNum(_ltlsPick(raw, ['verticalPitch', 'vertPitch'])),
    labelWidth: _ltlsNum(raw.labelWidth),
    labelHeight: _ltlsNum(raw.labelHeight),
    columns: _ltlsInt(_ltlsPick(raw, ['columns', 'across'])),
    rows: _ltlsInt(_ltlsPick(raw, ['rows', 'down'])),
    notes: raw.notes !== undefined && raw.notes !== null ? String(raw.notes) : '',
    _origin: origin,
  };
  if (mode === 'thermal') {
    // One label per page: page and pitch default to the label size.
    if (!Number.isFinite(p.pageWidth)) p.pageWidth = p.labelWidth;
    if (!Number.isFinite(p.pageHeight)) p.pageHeight = p.labelHeight;
    if (!Number.isFinite(p.horizontalPitch)) p.horizontalPitch = p.labelWidth;
    if (!Number.isFinite(p.verticalPitch)) p.verticalPitch = p.labelHeight;
    if (!Number.isFinite(p.topMargin)) p.topMargin = 0;
    if (!Number.isFinite(p.leftMargin)) p.leftMargin = 0;
    if (!Number.isFinite(p.columns)) p.columns = 1;
    if (!Number.isFinite(p.rows)) p.rows = 1;
  }
  return p;
}

/**
 * Sanitize a list, dropping invalid entries and duplicate ids (first wins).
 * @param {object[]} list
 * @param {string} origin
 * @param {{requireValid?: boolean}} [opts] drop presets that fail validation
 * @returns {object[]}
 */
function labtoolsSanitizeLabelPresetList(list, origin, opts) {
  var seen = {};
  var out = [];
  (Array.isArray(list) ? list : []).forEach(function (raw, i) {
    var p = labtoolsSanitizeLabelPreset(raw, { origin: origin, index: i });
    if (!p || seen[p.id]) return;
    if (opts && opts.requireValid && !labtoolsValidateLabelPreset(p, { requireName: false }).valid) return;
    seen[p.id] = true;
    out.push(p);
  });
  return out;
}

/**
 * Validate preset geometry (messages are shown to users).
 * @param {object} preset sanitized preset
 * @param {{requireName?: boolean}} [opts]
 * @returns {{valid: boolean, errors: string[], preset: object}}
 */
function labtoolsValidateLabelPreset(preset, opts) {
  var errors = [];
  var requireName = !opts || opts.requireName !== false;
  var p = preset || {};
  if (requireName && !String(p.name || '').trim()) errors.push('Preset name is required.');
  if (!(p.pageWidth > 0) || !(p.pageHeight > 0)) errors.push('Page width and page height must be positive numbers.');
  if (!(p.labelWidth > 0) || !(p.labelHeight > 0)) errors.push('Label width and label height must be positive numbers.');
  if (!(p.horizontalPitch >= p.labelWidth) || !(p.verticalPitch >= p.labelHeight)) {
    errors.push('Pitch values must be greater than or equal to the label dimensions.');
  }
  if (!(p.columns > 0) || !(p.rows > 0)) errors.push('Columns and rows must be positive integers.');
  if (!(p.topMargin >= 0) || !(p.leftMargin >= 0)) errors.push('Margins must be zero or greater.');
  var gridWidth = p.labelWidth + (p.columns - 1) * p.horizontalPitch;
  var gridHeight = p.labelHeight + (p.rows - 1) * p.verticalPitch;
  if (p.leftMargin + gridWidth > p.pageWidth + 1e-6) {
    errors.push('The labels extend beyond the page width. Reduce the left margin, label width, pitch, or column count.');
  }
  if (p.topMargin + gridHeight > p.pageHeight + 1e-6) {
    errors.push('The labels extend beyond the page height. Reduce the top margin, label height, pitch, or row count.');
  }
  return { valid: errors.length === 0, errors: errors, preset: preset };
}

/**
 * Flip an inch rect (top-left origin) into PDF points (bottom-left origin).
 * @param {{xIn: number, yIn: number, widthIn: number, heightIn: number}} rect
 * @param {number} pageHeightIn
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function labtoolsSheetRectToPdf(rect, pageHeightIn) {
  var pageH = labtoolsLabelInToPt(pageHeightIn);
  return {
    x: labtoolsLabelInToPt(rect.xIn),
    y: pageH - labtoolsLabelInToPt(rect.yIn) - labtoolsLabelInToPt(rect.heightIn),
    width: labtoolsLabelInToPt(rect.widthIn),
    height: labtoolsLabelInToPt(rect.heightIn),
  };
}

/**
 * Sheet geometry for a valid preset. Cells are row-major (index = row ×
 * columns + column). Percentages are of the page (for the preview); `pdf` is
 * the cell in PDF points.
 * @param {object} preset
 * @returns {object}
 */
function labtoolsBuildSheetGeometry(preset) {
  var p = preset;
  var gridWidth = p.labelWidth + (p.columns - 1) * p.horizontalPitch;
  var gridHeight = p.labelHeight + (p.rows - 1) * p.verticalPitch;
  var cells = [];
  for (var row = 0; row < p.rows; row += 1) {
    for (var column = 0; column < p.columns; column += 1) {
      var left = p.leftMargin + column * p.horizontalPitch;
      var top = p.topMargin + row * p.verticalPitch;
      var cell = {
        index: cells.length,
        row: row,
        column: column,
        xIn: left,
        yIn: top,
        widthIn: p.labelWidth,
        heightIn: p.labelHeight,
        leftPct: (left / p.pageWidth) * 100,
        topPct: (top / p.pageHeight) * 100,
        widthPct: (p.labelWidth / p.pageWidth) * 100,
        heightPct: (p.labelHeight / p.pageHeight) * 100,
      };
      cell.pdf = labtoolsSheetRectToPdf(cell, p.pageHeight);
      cells.push(cell);
    }
  }
  return {
    pageWidthIn: p.pageWidth,
    pageHeightIn: p.pageHeight,
    pageWidthPt: labtoolsLabelInToPt(p.pageWidth),
    pageHeightPt: labtoolsLabelInToPt(p.pageHeight),
    columns: p.columns,
    rows: p.rows,
    cellsPerSheet: p.columns * p.rows,
    gridLeftPct: (p.leftMargin / p.pageWidth) * 100,
    gridTopPct: (p.topMargin / p.pageHeight) * 100,
    gridWidthPct: (gridWidth / p.pageWidth) * 100,
    gridHeightPct: (gridHeight / p.pageHeight) * 100,
    cells: cells,
  };
}

/**
 * Uniform scale that fits a source box inside a target box.
 * @returns {{width: number, height: number}}
 */
function labtoolsFitWithinBox(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  var scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  return { width: sourceWidth * scale, height: sourceHeight * scale };
}

/**
 * Fit a source page into a PDF box, centred (letterboxed).
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @param {{x: number, y: number, width: number, height: number}} box
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function labtoolsLetterbox(sourceWidth, sourceHeight, box) {
  var fitted = labtoolsFitWithinBox(sourceWidth, sourceHeight, box.width, box.height);
  return {
    x: box.x + (box.width - fitted.width) / 2,
    y: box.y + (box.height - fitted.height) / 2,
    width: fitted.width,
    height: fitted.height,
  };
}

/**
 * Presets whose label size matches a page size (points) within a tolerance.
 * @param {object[]} presets
 * @param {number} widthPt
 * @param {number} heightPt
 * @param {number} [toleranceIn=0.05]
 * @returns {string[]} ids
 */
function labtoolsMatchLabelPresets(presets, widthPt, heightPt, toleranceIn) {
  var tol = labtoolsLabelInToPt(toleranceIn === undefined ? 0.05 : toleranceIn);
  return (presets || []).filter(function (p) {
    return Math.abs(labtoolsLabelInToPt(p.labelWidth) - widthPt) <= tol &&
      Math.abs(labtoolsLabelInToPt(p.labelHeight) - heightPt) <= tol;
  }).map(function (p) { return p.id; });
}

/** Format inches without trailing zeros ("1.28", "0.5"). */
function labtoolsFormatInches(value, digits) {
  var n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(digits === undefined ? 3 : digits).replace(/\.?0+$/, '');
}

/** "1.28 × 0.5 in" */
function labtoolsLabelPresetSize(preset) {
  if (!preset) return '—';
  return labtoolsFormatInches(preset.labelWidth) + ' × ' + labtoolsFormatInches(preset.labelHeight) + ' in';
}

function _ltlsSearchText(s) {
  return String(s || '').toLowerCase().replace(/[×✕]/g, 'x').replace(/["″'′]|\bin\b|inch(es)?/g, '').replace(/\s+/g, ' ');
}

/**
 * Filter presets by a free-text query: every whitespace-separated token must
 * appear in the name, vendor, SKU, label size ("1.28x0.5") or grid ("5x17").
 * @param {object[]} presets
 * @param {string} query
 * @returns {object[]}
 */
function labtoolsFilterLabelPresets(presets, query) {
  var q = _ltlsSearchText(query).replace(/\s*x\s*/g, 'x').trim();
  if (!q) return (presets || []).slice();
  var tokens = q.split(' ').filter(Boolean);
  return (presets || []).filter(function (p) {
    var size = labtoolsFormatInches(p.labelWidth) + 'x' + labtoolsFormatInches(p.labelHeight);
    var hay = _ltlsSearchText([p.name, p.vendor, p.sku, p.notes, size, p.columns + 'x' + p.rows].join(' ')).replace(/\s*x\s*/g, 'x');
    return tokens.every(function (t) { return hay.indexOf(t) !== -1; });
  });
}

/**
 * A stable key for per-preset memory: the id, or a geometry signature for
 * unsaved custom sheets.
 */
function labtoolsLabelPresetKey(preset) {
  if (!preset) return '';
  if (preset.id && preset.id.charAt(0) !== '_') return String(preset.id);
  return 'custom:' + LABTOOLS_LABEL_GEOMETRY_FIELDS.map(function (f) { return preset[f]; }).join('|');
}

/**
 * Canonical plain object for storage/export: field order fixed, blank / NaN
 * values and private (_origin) fields dropped.
 */
function labtoolsNormalizeLabelPreset(preset) {
  var out = {};
  LABTOOLS_LABEL_PRESET_FIELDS.forEach(function (f) {
    var v = preset ? preset[f] : undefined;
    if (v === '' || v === null || v === undefined) return;
    if (typeof v === 'number' && !Number.isFinite(v)) return;
    out[f] = v;
  });
  return out;
}

/** JS object-literal lines for pasting into labtools-label-presets.js. */
function labtoolsLabelPresetSnippet(preset) {
  var n = labtoolsNormalizeLabelPreset(preset);
  var lines = ['{'];
  LABTOOLS_LABEL_PRESET_FIELDS.forEach(function (f) {
    if (!(f in n)) return;
    lines.push('  ' + f + ': ' + (typeof n[f] === 'number' ? String(n[f]) : JSON.stringify(String(n[f]))) + ',');
  });
  lines.push('},');
  return lines.join('\n');
}

/** Serialize presets as importable JSON. */
function labtoolsLabelPresetsToJson(presets) {
  return JSON.stringify({ version: 2, presets: (presets || []).map(labtoolsNormalizeLabelPreset) }, null, 2);
}

/**
 * Parse an exported preset file (or a bare array). Invalid presets are
 * reported, not imported.
 * @param {string} text
 * @returns {{presets: object[], errors: string[]}}
 */
function labtoolsParseLabelPresetsJson(text) {
  var parsed;
  try { parsed = JSON.parse(String(text || '')); } catch (_) {
    return { presets: [], errors: ['The file is not valid JSON.'] };
  }
  var list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.presets) ? parsed.presets : null);
  if (!list) return { presets: [], errors: ['Expected a { presets: [...] } object or an array of presets.'] };
  var presets = [];
  var errors = [];
  list.forEach(function (raw, i) {
    var p = labtoolsSanitizeLabelPreset(raw, { origin: 'user', index: i });
    var check = p ? labtoolsValidateLabelPreset(p) : { valid: false, errors: ['not an object'] };
    if (check.valid) presets.push(p);
    else errors.push('Preset ' + (i + 1) + (p && p.name ? ' (' + p.name + ')' : '') + ': ' + check.errors[0]);
  });
  return { presets: presets, errors: errors };
}

var _LTLS_PDF_MAP = {
  '″': '"', '′': "'", '−': '-', '≤': '<=', '≥': '>=',
  '←': '<-', '→': '->', ' ': ' ', ' ': ' ', ' ': ' ',
};
// Characters outside Latin-1 that WinAnsi (standard PDF fonts) can encode.
var _LTLS_WINANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/**
 * Make text encodable with the standard PDF fonts (WinAnsi). Common
 * typographic characters are mapped; anything else becomes '?'. Without this
 * pdf-lib throws and the whole PDF fails.
 * @param {*} text
 * @returns {string}
 */
function labtoolsPdfSafeText(text) {
  var s = text === null || text === undefined ? '' : String(text);
  var out = '';
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    var code = s.charCodeAt(i);
    if (_LTLS_PDF_MAP[ch] !== undefined) { out += _LTLS_PDF_MAP[ch]; continue; }
    if (code === 9) { out += ' '; continue; }
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff) || _LTLS_WINANSI_EXTRA.indexOf(ch) !== -1) {
      out += ch;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) i += 1; // surrogate pair → one '?'
    if (code < 0x20) continue;
    out += '?';
  }
  return out;
}

// ─── Placement plan ─────────────────────────────────────────────────────────

function _ltlsUniqueSorted(list, min) {
  var seen = {};
  var out = [];
  (Array.isArray(list) ? list : []).forEach(function (v) {
    var n = Math.trunc(Number(v));
    if (!Number.isFinite(n) || n < (min || 0) || seen[n]) return;
    seen[n] = true;
    out.push(n);
  });
  return out.sort(function (a, b) { return a - b; });
}

/**
 * Build a placement plan.
 * @param {{cellsPerSheet: number, labelCount: number, startAt?: number, used?: number[]}} opts
 *   startAt and used are GLOBAL 0-based cell indices (sheet 2 starts at cellsPerSheet).
 * @returns {{
 *   cellsPerSheet: number, labelCount: number, startAt: number, used: number[],
 *   cells: string[], labelCells: number[], sheetCount: number, totalCells: number
 * }}
 */
function labtoolsPlacementPlan(opts) {
  var o = opts || {};
  var cps = Math.max(0, Math.trunc(Number(o.cellsPerSheet) || 0));
  var labelCount = Math.max(0, Math.trunc(Number(o.labelCount) || 0));
  var startAt = Math.max(0, Math.trunc(Number(o.startAt) || 0));
  var used = _ltlsUniqueSorted(o.used, 0);
  if (!cps) {
    return { cellsPerSheet: 0, labelCount: labelCount, startAt: startAt, used: used,
      cells: [], labelCells: [], sheetCount: 0, totalCells: 0 };
  }
  var usedSet = {};
  used.forEach(function (i) { usedSet[i] = true; });
  var labelCells = [];
  var index = startAt;
  while (labelCells.length < labelCount) {
    if (!usedSet[index]) labelCells.push(index);
    index += 1;
  }
  var lastRelevant = Math.max(
    labelCells.length ? labelCells[labelCells.length - 1] : -1,
    used.length ? used[used.length - 1] : -1,
    startAt - 1
  );
  var sheetCount = Math.max(1, Math.ceil((lastRelevant + 1) / cps));
  var totalCells = sheetCount * cps;
  var labelSet = {};
  labelCells.forEach(function (i) { labelSet[i] = true; });
  var cells = new Array(totalCells);
  for (var i = 0; i < totalCells; i += 1) {
    if (i < startAt) cells[i] = 'past';
    else if (usedSet[i]) cells[i] = 'skip';
    else if (labelSet[i]) cells[i] = 'use';
    else cells[i] = 'available';
  }
  return { cellsPerSheet: cps, labelCount: labelCount, startAt: startAt, used: used,
    cells: cells, labelCells: labelCells, sheetCount: sheetCount, totalCells: totalCells };
}

/** Map global cell index → 0-based label index. */
function labtoolsPlacementCellLabels(plan) {
  var map = new Map();
  (plan && plan.labelCells || []).forEach(function (cell, labelIndex) { map.set(cell, labelIndex); });
  return map;
}

/**
 * Per-sheet label ranges (1-based cell numbers within each sheet).
 * @returns {Array<{sheet: number, first: number, last: number, count: number}>}
 */
function labtoolsPlacementSheetRanges(plan) {
  var out = [];
  if (!plan || !plan.cellsPerSheet) return out;
  plan.labelCells.forEach(function (cell) {
    var sheet = Math.floor(cell / plan.cellsPerSheet) + 1;
    var local = (cell % plan.cellsPerSheet) + 1;
    var last = out[out.length - 1];
    if (last && last.sheet === sheet) { last.last = local; last.count += 1; }
    else out.push({ sheet: sheet, first: local, last: local, count: 1 });
  });
  return out;
}

/** "12 labels → sheet 1 cells 5–16" (multi-sheet: "… · sheet 2 cells 1–4"). */
function labtoolsPlacementSummary(plan) {
  if (!plan || !plan.labelCount) return 'No labels to place yet.';
  var ranges = labtoolsPlacementSheetRanges(plan);
  var n = plan.labelCount;
  return n + ' label' + (n === 1 ? '' : 's') + ' → ' + ranges.map(function (r) {
    return 'sheet ' + r.sheet + (r.first === r.last ? ' cell ' + r.first : ' cells ' + r.first + '–' + r.last);
  }).join(' · ');
}

/** Toggle a global cell index in a used list (returns a new sorted array). */
function labtoolsToggleUsedCell(used, index) {
  var list = _ltlsUniqueSorted(used, 0);
  var i = list.indexOf(index);
  if (i === -1) list.push(index); else list.splice(i, 1);
  return list.sort(function (a, b) { return a - b; });
}

/**
 * What a click on a sheet cell does. The tap mode ('start' by default, the
 * common case) applies to a plain click; Shift reverses it, so mouse users
 * get both without switching and touch users switch the mode.
 * @param {string} mode  'start' | 'used'
 * @param {boolean} shiftKey
 * @returns {'start'|'used'}
 */
function labtoolsSheetCellAction(mode, shiftKey) {
  var m = mode === 'used' ? 'used' : 'start';
  if (!shiftKey) return m;
  return m === 'start' ? 'used' : 'start';
}

/**
 * Apply a cell click to a placement. 'start' moves the start cell (sheet 1
 * only); 'used' toggles the cell (cells before the start already count as
 * used). Never mutates the input.
 * @param {{startAt: number, used: number[]}} placement
 * @param {object} plan  labtoolsPlacementPlan result
 * @param {number} index  global cell index
 * @param {'start'|'used'} action
 * @returns {{startAt: number, used: number[]}|{error: string}}
 */
function labtoolsApplySheetCellClick(placement, plan, index, action) {
  var used = _ltlsUniqueSorted(placement && placement.used, 0);
  var startAt = placement && Number.isInteger(placement.startAt) ? placement.startAt : 0;
  if (!plan || !plan.cellsPerSheet) return { error: 'Choose a sheet first.' };
  if (action === 'start') {
    if (index >= plan.cellsPerSheet) {
      return { error: 'The start cell must be on sheet 1 (cells 1–' + plan.cellsPerSheet + ').' };
    }
    return { startAt: index, used: used };
  }
  if (plan.cells[index] === 'past') {
    return { error: 'Cells before the start cell already count as used. Set an earlier start cell to free them.' };
  }
  return { startAt: startAt, used: labtoolsToggleUsedCell(used, index) };
}

/** One-line help for the sheet preview in the given tap mode. */
function labtoolsSheetTapHelp(mode) {
  return mode === 'used'
    ? 'Click a cell to mark it used (click again to free it); Shift-click sets the start cell. Labels flow into the free cells in order.'
    : 'Click a cell to start there; Shift-click marks a cell used (again to free it). Labels flow into the free cells in order.';
}

/**
 * After printing, which cells of the LAST printed sheet are no longer free
 * (local 0-based indices). Earlier sheets are fully consumed. A full sheet
 * returns [] (the next print starts on a fresh sheet).
 */
function labtoolsUsedCellsAfterPrint(plan) {
  if (!plan || !plan.cellsPerSheet || !plan.labelCells.length) return [];
  var cps = plan.cellsPerSheet;
  var lastSheet = Math.floor(plan.labelCells[plan.labelCells.length - 1] / cps);
  var out = [];
  for (var local = 0; local < cps; local += 1) {
    var state = plan.cells[lastSheet * cps + local];
    if (state === 'past' || state === 'skip' || state === 'use') out.push(local);
  }
  return out.length >= cps ? [] : out;
}

// ═══════════════════════════════════════════════════════════════════════════
//  DOM / BROWSER SECTION — nothing below runs at load time
// ═══════════════════════════════════════════════════════════════════════════

function _ltlsStore() {
  if (typeof labtoolsStore !== 'undefined' && labtoolsStore) return labtoolsStore;
  return {
    get: function (k, fb) {
      try { var raw = localStorage.getItem(k); return raw === null ? fb : JSON.parse(raw); } catch (_) { return fb; }
    },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } },
    remove: function (k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
  };
}

/**
 * Browser-saved presets. Reads `labtools:label-presets:user:v1`; while that
 * key is missing, reads the legacy Thermal → Laser key and migrates it (the
 * legacy key is left in place).
 * @returns {object[]}
 */
function labtoolsLoadUserLabelPresets() {
  var store = _ltlsStore();
  var current = store.get(LABTOOLS_LABEL_USER_PRESETS_KEY, null);
  if (Array.isArray(current)) return labtoolsSanitizeLabelPresetList(current, 'user');
  var legacy = store.get(LABTOOLS_LABEL_LEGACY_USER_PRESETS_KEY, null);
  if (!Array.isArray(legacy)) return [];
  var migrated = labtoolsSanitizeLabelPresetList(legacy.map(function (p) {
    return p && typeof p === 'object' ? Object.assign({ mode: 'laser-sheet' }, p) : p;
  }), 'user');
  store.set(LABTOOLS_LABEL_USER_PRESETS_KEY, migrated.map(labtoolsNormalizeLabelPreset));
  return migrated;
}

/** @param {object[]} presets @returns {boolean} */
function labtoolsSaveUserLabelPresets(presets) {
  return _ltlsStore().set(LABTOOLS_LABEL_USER_PRESETS_KEY, (presets || []).map(labtoolsNormalizeLabelPreset));
}

/**
 * Remove browser-saved presets (all, or only those matching `opts.mode`).
 * Clears the legacy copy when removing `'laser-sheet'` or all presets.
 * @param {{mode?: string}} [opts]
 */
function labtoolsClearUserLabelPresets(opts) {
  var store = _ltlsStore();
  var mode = opts && opts.mode;
  if (mode) {
    var remaining = labtoolsLoadUserLabelPresets().filter(function (p) { return p.mode !== mode; });
    labtoolsSaveUserLabelPresets(remaining);
    if (mode === 'laser-sheet') store.remove(LABTOOLS_LABEL_LEGACY_USER_PRESETS_KEY);
    return;
  }
  store.set(LABTOOLS_LABEL_USER_PRESETS_KEY, []);
  store.remove(LABTOOLS_LABEL_LEGACY_USER_PRESETS_KEY);
}

/**
 * Save (insert or replace by id) a browser preset. A preset without a user id
 * gets `user-<slug>-<timestamp>`.
 * @returns {object} the stored, sanitized preset
 */
function labtoolsUpsertUserLabelPreset(preset) {
  var list = labtoolsLoadUserLabelPresets();
  var id = preset.id && String(preset.id).indexOf('user-') === 0 ? preset.id : '';
  if (!id) {
    var slug = typeof labtoolsSlugify === 'function' ? labtoolsSlugify(preset.name) : String(preset.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    id = 'user-' + (slug || 'preset') + '-' + Date.now();
  }
  var saved = labtoolsSanitizeLabelPreset(Object.assign({}, preset, { id: id }), { origin: 'user' });
  var replaced = false;
  list = list.map(function (p) { if (p.id === id) { replaced = true; return saved; } return p; });
  if (!replaced) list.push(saved);
  labtoolsSaveUserLabelPresets(list);
  return saved;
}

/**
 * Shipped + browser-saved presets, optionally filtered by mode.
 * @param {{mode?: string}} [opts]
 * @returns {{builtin: object[], user: object[], all: object[]}}
 */
function labtoolsLabelPresetCatalog(opts) {
  var mode = opts && opts.mode;
  var shipped = (typeof LABTOOLS_LABEL_PRESETS !== 'undefined' && LABTOOLS_LABEL_PRESETS && LABTOOLS_LABEL_PRESETS.presets) || [];
  var builtin = labtoolsSanitizeLabelPresetList(shipped, 'builtin');
  var builtinIds = {};
  builtin.forEach(function (p) { builtinIds[p.id] = true; });
  var user = labtoolsLoadUserLabelPresets().filter(function (p) { return !builtinIds[p.id]; });
  if (mode) {
    builtin = builtin.filter(function (p) { return p.mode === mode; });
    user = user.filter(function (p) { return p.mode === mode; });
  }
  return { builtin: builtin, user: user, all: builtin.concat(user) };
}

/** "Remember used cells after printing" — per preset key, in localStorage. */
var labtoolsSheetMemory = {
  remember: function () { return _ltlsStore().get(LABTOOLS_LABEL_REMEMBER_KEY, true) !== false; },
  setRemember: function (on) { _ltlsStore().set(LABTOOLS_LABEL_REMEMBER_KEY, !!on); },
  /** @returns {{used: number[], savedAt: number}|null} */
  get: function (key) {
    if (!key) return null;
    var all = _ltlsStore().get(LABTOOLS_LABEL_USED_CELLS_KEY, {}) || {};
    var entry = all[key];
    if (!entry || !Array.isArray(entry.used)) return null;
    return { used: _ltlsUniqueSorted(entry.used, 0), savedAt: entry.savedAt || null };
  },
  set: function (key, used) {
    if (!key) return false;
    var store = _ltlsStore();
    var all = store.get(LABTOOLS_LABEL_USED_CELLS_KEY, {}) || {};
    var list = _ltlsUniqueSorted(used, 0);
    if (list.length) all[key] = { used: list, savedAt: Date.now() };
    else delete all[key];
    return store.set(LABTOOLS_LABEL_USED_CELLS_KEY, all);
  },
  clear: function (key) { return labtoolsSheetMemory.set(key, []); },
};

/** What a plain click on a sheet cell does ('start' | 'used'), shared by the label tools. */
var labtoolsSheetTapMode = {
  get: function () { return _ltlsStore().get(LABTOOLS_LABEL_TAP_MODE_KEY, 'start') === 'used' ? 'used' : 'start'; },
  set: function (mode) { _ltlsStore().set(LABTOOLS_LABEL_TAP_MODE_KEY, mode === 'used' ? 'used' : 'start'); },
};

/**
 * Wire a "Click sets: Start | Used" segmented control (buttons with
 * data-value="start" / "used") to labtoolsSheetTapMode.
 * @param {HTMLElement|string} el
 * @param {{onChange?: function(string): void}} [opts]
 */
function labtoolsSheetTapModeControl(el, opts) {
  var o = opts || {};
  return labtoolsSegmented(el, {
    value: labtoolsSheetTapMode.get(),
    onChange: function (v) {
      labtoolsSheetTapMode.set(v);
      if (typeof o.onChange === 'function') o.onChange(v === 'used' ? 'used' : 'start');
    },
  });
}

function _ltlsEsc(v) {
  if (typeof labtoolsEscapeHtml === 'function') return labtoolsEscapeHtml(v);
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var _LTLS_STATE_TEXT = { use: 'label', skip: 'marked used', past: 'used before start', available: 'free' };

/**
 * Render the sheet pages of a placement plan.
 *
 * @param {HTMLElement} container  rendered INTO (its children are replaced)
 * @param {{
 *   preset: object,                 valid preset
 *   plan: object,                   labtoolsPlacementPlan result
 *   compact?: boolean,              small rail preview: no rulers, no cell text
 *   interactive?: boolean,          cells are buttons (default true)
 *   onCellClick?: function(number, Event): void,   global cell index
 *   cellTitle?: function(number, string): string,  tooltip per cell
 *   maxSheets?: number,             render at most N sheets (default 12)
 *   legend?: boolean                (default true)
 * }} opts
 */
function labtoolsRenderSheetPreview(container, opts) {
  if (!container) return;
  var o = opts || {};
  var preset = o.preset;
  var plan = o.plan;
  if (!preset || !plan || !plan.cellsPerSheet) { container.innerHTML = ''; return; }
  var geometry = labtoolsBuildSheetGeometry(preset);
  var interactive = o.interactive !== false;
  var compact = !!o.compact;
  var labelMap = labtoolsPlacementCellLabels(plan);
  var maxSheets = o.maxSheets || 12;
  var shown = Math.min(plan.sheetCount, maxSheets);
  var aspect = preset.pageWidth + ' / ' + preset.pageHeight;
  var cps = plan.cellsPerSheet;
  var focusCell = container._ltlsFocusCell;
  var html = '<div class="lt-sheet-pages' + (compact ? ' lt-sheet-pages--compact' : '') + '">';

  for (var s = 0; s < shown; s += 1) {
    var start = s * cps;
    var onSheet = 0;
    for (var k = start; k < start + cps; k += 1) if (plan.cells[k] === 'use') onSheet += 1;
    html += '<section class="lt-sheet-page" aria-label="Sheet ' + (s + 1) + '">';
    html += '<div class="lt-sheet-page-head"><span class="lt-sheet-page-title">Sheet ' + (s + 1) + '</span>' +
      '<span class="lt-sheet-page-meta">' + onSheet + ' label' + (onSheet === 1 ? '' : 's') + '</span></div>';
    html += '<div class="lt-sheet-ruler' + (compact ? ' lt-sheet-ruler--none' : '') + '" style="--sheet-aspect:' + aspect + '">';
    if (!compact) {
      for (var c = 0; c < preset.columns; c += 1) {
        var rc = geometry.cells[c];
        html += '<span class="lt-sheet-axis lt-sheet-axis--col" aria-hidden="true" style="left:' + rc.leftPct + '%;width:' + rc.widthPct + '%">' + (c + 1) + '</span>';
      }
      for (var r = 0; r < preset.rows; r += 1) {
        var rr = geometry.cells[r * preset.columns];
        html += '<span class="lt-sheet-axis lt-sheet-axis--row" aria-hidden="true" style="top:' + rr.topPct + '%;height:' + rr.heightPct + '%">' + (r + 1) + '</span>';
      }
    }
    html += '<div class="lt-sheet-stage' + (compact ? ' lt-sheet-stage--compact' : '') + '" style="--sheet-aspect:' + aspect + '">';
    html += '<div class="lt-sheet-grid-region" style="left:' + geometry.gridLeftPct + '%;top:' + geometry.gridTopPct +
      '%;width:' + geometry.gridWidthPct + '%;height:' + geometry.gridHeightPct + '%"></div>';
    html += '<div class="lt-sheet-grid">';
    var firstFocusable = -1;
    for (var local = 0; local < cps; local += 1) {
      var gi = start + local;
      var st = plan.cells[gi] || 'available';
      if (firstFocusable === -1 && st !== 'past') firstFocusable = gi;
    }
    var sheetFocus = focusCell !== undefined && focusCell >= start && focusCell < start + cps ? focusCell : (firstFocusable === -1 ? start : firstFocusable);
    for (var li = 0; li < cps; li += 1) {
      var g = start + li;
      var cell = geometry.cells[li];
      var state = plan.cells[g] || 'available';
      var labelIndex = labelMap.has(g) ? labelMap.get(g) : -1;
      var token = state === 'use' ? 'L' + (labelIndex + 1) : '';
      var text = 'Sheet ' + (s + 1) + ', row ' + (cell.row + 1) + ', column ' + (cell.column + 1) +
        ', cell ' + (li + 1) + ', ' + (state === 'use' ? 'label ' + (labelIndex + 1) : _LTLS_STATE_TEXT[state]);
      var title = typeof o.cellTitle === 'function' ? o.cellTitle(g, state) : text;
      var style = 'left:' + cell.leftPct + '%;top:' + cell.topPct + '%;width:' + cell.widthPct + '%;height:' + cell.heightPct + '%';
      var inner = compact ? '' : '<span class="lt-sheet-cell-id">' + (li + 1) + '</span>' +
        (token ? '<span class="lt-sheet-cell-token">' + token + '</span>' : '');
      if (interactive) {
        html += '<button type="button" class="lt-sheet-cell lt-sheet-cell--' + state + '" data-cell="' + g + '" tabindex="' +
          (g === sheetFocus ? '0' : '-1') + '" aria-label="' + _ltlsEsc(text) + '" title="' + _ltlsEsc(title) + '"' +
          (state === 'past' ? ' aria-disabled="true"' : '') + ' style="' + style + '">' + inner + '</button>';
      } else {
        html += '<span class="lt-sheet-cell lt-sheet-cell--' + state + ' lt-sheet-cell--static" style="' + style + '" title="' + _ltlsEsc(title) + '">' + inner + '</span>';
      }
    }
    html += '</div></div></div></section>';
  }
  if (plan.sheetCount > shown) {
    html += '<p class="lt-sheet-more">+ ' + (plan.sheetCount - shown) + ' more sheet' + (plan.sheetCount - shown === 1 ? '' : 's') + ' (filled in order)</p>';
  }
  html += '</div>';
  if (o.legend !== false) {
    html += '<div class="lt-legend-row">' +
      '<span class="lt-legend-item"><span class="lt-legend-swatch lt-legend-swatch--use"></span>Label</span>' +
      '<span class="lt-legend-item"><span class="lt-legend-swatch lt-legend-swatch--skip"></span>Marked used</span>' +
      '<span class="lt-legend-item"><span class="lt-legend-swatch lt-legend-swatch--past"></span>Before start</span>' +
      '<span class="lt-legend-item"><span class="lt-legend-swatch lt-legend-swatch--open"></span>Free</span>' +
      '</div>';
  }
  container.innerHTML = html;
  container._ltlsOpts = o;
  container._ltlsColumns = preset.columns;

  if (!container._ltlsBound) {
    container._ltlsBound = true;
    container.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cell]');
      if (!btn || !container.contains(btn)) return;
      var idx = Number(btn.getAttribute('data-cell'));
      container._ltlsFocusCell = idx;
      var current = container._ltlsOpts || {};
      if (typeof current.onCellClick === 'function') current.onCellClick(idx, e);
    });
    container.addEventListener('keydown', function (e) {
      var btn = e.target.closest('[data-cell]');
      if (!btn || !container.contains(btn)) return;
      var grid = btn.parentNode;
      var cellsEls = Array.prototype.slice.call(grid.querySelectorAll('[data-cell]'));
      var i = cellsEls.indexOf(btn);
      var cols = container._ltlsColumns || 1;
      var next = -1;
      switch (e.key) {
        case 'ArrowRight': next = Math.min(cellsEls.length - 1, i + 1); break;
        case 'ArrowLeft': next = Math.max(0, i - 1); break;
        case 'ArrowDown': next = Math.min(cellsEls.length - 1, i + cols); break;
        case 'ArrowUp': next = Math.max(0, i - cols); break;
        case 'Home': next = 0; break;
        case 'End': next = cellsEls.length - 1; break;
        default: return;
      }
      e.preventDefault();
      var target = cellsEls[next];
      if (!target) return;
      cellsEls.forEach(function (el) { el.tabIndex = -1; });
      target.tabIndex = 0;
      container._ltlsFocusCell = Number(target.getAttribute('data-cell'));
      target.focus();
    });
  }
  // Keep keyboard focus on the same cell across re-renders.
  if (typeof document !== 'undefined' && container._ltlsRefocus) {
    var again = container.querySelector('[data-cell="' + container._ltlsFocusCell + '"]');
    if (again) again.focus();
  }
}

/**
 * Searchable preset list rendered as a radiogroup of `.lt-tile` rows.
 * Create once per container; call render() whenever the list changes.
 *
 * @param {HTMLElement} container
 * @param {{onSelect: function(string): void, label?: string}} opts
 * @returns {{render: function({presets: object[], selectedId: string, matchIds?: string[]}): void, get: function(): string|null}}
 */
function labtoolsPresetPicker(container, opts) {
  var o = opts || {};
  container.classList.add('lt-labels-picker');
  container.setAttribute('aria-label', o.label || 'Label sheet presets');
  var seg = null;
  var silent = false;
  var lastSig = null;
  function ensure() {
    if (seg || typeof labtoolsSegmented !== 'function') return;
    seg = labtoolsSegmented(container, {
      onChange: function (value) { if (!silent && typeof o.onSelect === 'function') o.onSelect(value); },
    });
  }
  return {
    render: function (state) {
      var s = state || {};
      var matches = s.matchIds || [];
      var presets = s.presets || [];
      // Rebuild only when the list changes, so focus/scroll survive selection.
      var sig = JSON.stringify(presets.map(function (p) {
        return [p.id, p.name, p.sku, p.labelWidth, p.labelHeight, p.columns, p.rows, p._origin, matches.indexOf(p.id) !== -1];
      }));
      if (sig === lastSig && seg) {
        silent = true; seg.set(s.selectedId || null, { silent: true }); silent = false;
        return;
      }
      lastSig = sig;
      if (!presets.length) {
        container.innerHTML = '<p class="lt-labels-picker-empty">No presets match.</p>';
      } else {
        container.innerHTML = presets.map(function (p) {
          var sub = [p.sku, labtoolsLabelPresetSize(p), p.mode === 'thermal' ? 'thermal' : p.columns + ' × ' + p.rows + ' = ' + (p.columns * p.rows) + '/sheet']
            .filter(Boolean).join(' · ');
          var badges = (matches.indexOf(p.id) !== -1 ? '<span class="lt-badge lt-badge-green">Matches PDF</span>' : '') +
            (p._origin === 'user' ? '<span class="lt-badge lt-badge-blue">Saved</span>' : '');
          return '<button type="button" class="lt-tile lt-tile--row lt-labels-preset" data-value="' + _ltlsEsc(p.id) + '">' +
            '<span class="lt-labels-preset-text"><span class="lt-tile-title">' + _ltlsEsc(p.name) + '</span>' +
            '<span class="lt-tile-sub">' + _ltlsEsc(sub) + '</span></span>' +
            (badges ? '<span class="lt-labels-preset-badges">' + badges + '</span>' : '') + '</button>';
        }).join('');
      }
      ensure();
      if (seg) { silent = true; seg.set(s.selectedId || null, { silent: true }); silent = false; }
    },
    get: function () { return seg ? seg.get() : null; },
  };
}

/**
 * Alignment test page: one page with every cell outlined, numbered and
 * cross-haired, plus a 1-inch scale bar. Print at 100% on plain paper and
 * hold it against a label sheet to check the preset.
 *
 * @param {object} preset valid preset
 * @param {{title?: string}} [opts]
 * @returns {Promise<Uint8Array>}
 */
function labtoolsAlignmentTestPdf(preset, opts) {
  var PDFLib = typeof window !== 'undefined' ? window.PDFLib : undefined;
  if (!PDFLib) return Promise.reject(new Error('The PDF library did not load. Reload the page and try again.'));
  var o = opts || {};
  var g = labtoolsBuildSheetGeometry(preset);
  var doc;
  return PDFLib.PDFDocument.create().then(function (created) {
    doc = created;
    return doc.embedFont(PDFLib.StandardFonts.Helvetica);
  }).then(function (font) {
    var page = doc.addPage([g.pageWidthPt, g.pageHeightPt]);
    var black = PDFLib.rgb(0, 0, 0);
    var grey = PDFLib.rgb(0.55, 0.55, 0.55);
    g.cells.forEach(function (cell) {
      var r = cell.pdf;
      page.drawRectangle({ x: r.x, y: r.y, width: r.width, height: r.height, borderColor: black, borderWidth: 0.5 });
      var cx = r.x + r.width / 2;
      var cy = r.y + r.height / 2;
      var arm = Math.min(r.width, r.height) * 0.12;
      page.drawLine({ start: { x: cx - arm, y: cy }, end: { x: cx + arm, y: cy }, thickness: 0.35, color: grey });
      page.drawLine({ start: { x: cx, y: cy - arm }, end: { x: cx, y: cy + arm }, thickness: 0.35, color: grey });
      var size = Math.max(3, Math.min(7, r.height * 0.22));
      if (r.height >= 14 && r.width >= 14) {
        page.drawText(String(cell.index + 1), { x: r.x + 1.5, y: r.y + r.height - size - 1, size: size, font: font, color: grey });
      }
    });
    var title = labtoolsPdfSafeText(o.title || ('Alignment test - ' + (preset.name || 'custom sheet') + (preset.sku ? ' (' + preset.sku + ')' : '')));
    var note = 'Print at 100% / Actual size on plain paper. The bar below must measure exactly 1 inch.';
    var topRoom = labtoolsLabelInToPt(preset.topMargin);
    if (topRoom >= 14 && g.pageWidthPt > 200) {
      var ts = Math.min(8, topRoom * 0.4);
      page.drawText(title, { x: 18, y: g.pageHeightPt - ts - 3, size: ts, font: font, color: black, maxWidth: g.pageWidthPt - 36 });
      if (topRoom >= 24) page.drawText(note, { x: 18, y: g.pageHeightPt - ts * 2 - 6, size: ts * 0.8, font: font, color: grey });
    }
    var gridBottomIn = preset.topMargin + preset.labelHeight + (preset.rows - 1) * preset.verticalPitch;
    var bottomRoomPt = labtoolsLabelInToPt(preset.pageHeight - gridBottomIn);
    if (bottomRoomPt >= 14 && g.pageWidthPt >= 108) {
      var by = Math.min(bottomRoomPt / 2, 18);
      page.drawLine({ start: { x: 18, y: by }, end: { x: 18 + 72, y: by }, thickness: 1, color: black });
      page.drawLine({ start: { x: 18, y: by - 3 }, end: { x: 18, y: by + 3 }, thickness: 1, color: black });
      page.drawLine({ start: { x: 90, y: by - 3 }, end: { x: 90, y: by + 3 }, thickness: 1, color: black });
      page.drawText('1 in', { x: 96, y: by - 2.5, size: 6, font: font, color: black });
    }
    doc.setTitle(title);
    doc.setProducer('LabTools');
    doc.setCreator('LabTools label sheets');
    return doc.save();
  });
}
