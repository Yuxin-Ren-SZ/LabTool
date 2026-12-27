'use strict';

/**
 * Microplate Layout Planner — pure core (no DOM; loads in node:vm).
 *
 * Depends on (loaded before this file):
 *   labtools-plate.js   labtoolsPlateFormat, labtoolsWellId, labtoolsParseWellId,
 *                       labtoolsNormalizeWellId, labtoolsSortWellIds
 *   labtools-common.js  labtoolsParseCsv (CSV import)
 *   labtools-chart.js   LABTOOLS_PALETTE (category colors; optional)
 *   labtools-dilution.js labtoolsDilParseUnit, labtoolsDilUnit, labtoolsDilConvert,
 *                       LABTOOLS_DIL_UNIT_ORDER (number-field units; optional)
 *
 * Publishes ONE global: `mpCore`.
 *
 * ── State shape ─────────────────────────────────────────────────────────────
 *   {
 *     plates: [{ id, name, plateType, cutCorners: string[], assignments: { [well]: { [fieldId]: value } } }],
 *     fields: [{ id, key, name, kind: 'category'|'text'|'number', unit?, scale? }],
 *     categoriesByField: { [fieldId]: [{ id, name, color }] },
 *     activePlateId, colorFieldId, labelFieldId, activeFieldId,
 *     activeCatByField: { [fieldId]: categoryId|null },
 *   }
 * A category value is a category id ('c1'); a text value is a string; a
 * number value is a finite JS number in the field's one `unit` (D-28: a
 * dilution-module unit id such as 'uM', an extra such as 'h', or free text;
 * '' = no unit) and `scale` is the heatmap scale ('auto'|'linear'|'log').
 * Field `key` is the CSV column name (qPCR interop: group / sample / gene); `name` is
 * the editable display label. All state is plain JSON (undo snapshots,
 * autosave). Mutators change the state in place and report what they did.
 *
 * ── Workbench contract (plate-layout) ───────────────────────────────────────
 *   serialize(state) → { plates: [{ name, plateType, cutCorners, assignments }],
 *                        fields: [{ id, key, name, kind, unit?, scale? }], categoriesByField }
 *   (unit + scale only on number fields — an additive D-28 change.)
 *   fromPayload(serialize(x)) → serialize(...) is an identity (plate ids aside).
 */
(function (root) {
  const PLATE_TYPES = ['6', '12', '24', '48', '96', '384', '1536'];

  /** Physical reference geometry (mm, SBS footprint). rows/cols come from labtoolsPlateFormat. */
  const PLATE_REFERENCE_MM = Object.freeze({
    '6': Object.freeze({ a1RowOffsetMm: 23.16, a1ColOffsetMm: 24.76, pitchMm: 39.12, wellDiameterMm: 34.8, shape: 'round' }),
    '12': Object.freeze({ a1RowOffsetMm: 16.79, a1ColOffsetMm: 24.94, pitchMm: 26.01, wellDiameterMm: 22.11, shape: 'round' }),
    '24': Object.freeze({ a1RowOffsetMm: 13.78, a1ColOffsetMm: 17.46, pitchMm: 19.3, wellDiameterMm: 15.62, shape: 'round' }),
    '48': Object.freeze({ a1RowOffsetMm: 10.08, a1ColOffsetMm: 18.16, pitchMm: 13.08, wellDiameterMm: 11.05, shape: 'round' }),
    '96': Object.freeze({ a1RowOffsetMm: 11.2, a1ColOffsetMm: 14.3, pitchMm: 9.0, wellDiameterMm: 6.35, shape: 'round' }),
    '384': Object.freeze({ a1RowOffsetMm: 8.99, a1ColOffsetMm: 12.12, pitchMm: 4.5, wellDiameterMm: 2.67, shape: 'square' }),
    '1536': Object.freeze({ a1RowOffsetMm: 7.86, a1ColOffsetMm: 11.0, pitchMm: 2.25, wellDiameterMm: 1.63, shape: 'square' }),
  });

  /** Plate outline (mm). */
  const PLATE_UI_MM = Object.freeze({
    outerWidth: 127.8,
    outerHeight: 85.5,
    cornerCutMm: 8.5,
    colLabelBandMm: 3.5,
    rowLabelBandMm: 6.5,
  });

  const CORNERS = Object.freeze([
    Object.freeze({ id: 'top-left', label: 'Top-left' }),
    Object.freeze({ id: 'top-right', label: 'Top-right' }),
    Object.freeze({ id: 'bottom-left', label: 'Bottom-left' }),
    Object.freeze({ id: 'bottom-right', label: 'Bottom-right' }),
  ]);
  const CORNER_IDS = CORNERS.map((c) => c.id);

  /** CSV structural columns; every other column is a field (or a derived *_color / *_abbreviation). */
  const CSV_STRUCTURAL = Object.freeze(['plate_type', 'plate', 'row', 'column', 'well']);
  const HISTORY_LIMIT = 50;
  const FALLBACK_COLOR = '#0072b2';
  /** CSV columns that carry derived data for the field named by their prefix. */
  const DERIVED_SUFFIX = /_(color|abbreviation|unit)$/;

  /** Number-field units beyond the dilution module's concentration units (D-28). */
  const NUMBER_EXTRA_UNITS = Object.freeze(['h', 'min', 'd', 'cells/well', 'mg/kg', '%']);
  const SCALES = Object.freeze(['auto', 'linear', 'log']);
  /** Auto switches to a log scale when the positive values span at least this ratio. */
  const AUTO_LOG_RATIO = 100;
  /** Single-hue sequential ramp (light → dark blue) for number heatmaps. */
  const HEAT_STOPS = Object.freeze(['#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b']);

  /**
   * Built-in field library (D-28): offered by the "+ New field…" picker, never
   * added by default. `key` is the preferred CSV column / field id.
   */
  const BUILTIN_FIELDS = Object.freeze([
    Object.freeze({ id: 'well-type', name: 'Well type', key: 'type', kind: 'category',
      values: Object.freeze(['Sample', 'Standard', 'Blank', 'Negative ctrl', 'Positive ctrl', 'Empty']) }),
    Object.freeze({ id: 'treatment', name: 'Treatment', key: 'treatment', kind: 'category', values: Object.freeze(['Vehicle', 'Treated']) }),
    Object.freeze({ id: 'concentration', name: 'Concentration', key: 'conc', kind: 'number', unit: 'uM' }),
    Object.freeze({ id: 'time-point', name: 'Time point', key: 'time_point', kind: 'category', values: Object.freeze(['0 h', '24 h', '48 h']) }),
    Object.freeze({ id: 'cell-line', name: 'Cell line', key: 'cell_line', kind: 'text' }),
  ]);

  // Shared helpers are globals; in node:vm they may sit on the sandbox rather than `window`.
  const G = (name) => (root[name] !== undefined ? root[name] : globalThis[name]);
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const str = (v, fallback) => (v === null || v === undefined ? (fallback === undefined ? '' : fallback) : String(v));

  function palette() {
    const p = G('LABTOOLS_PALETTE');
    return Array.isArray(p) && p.length ? p : [FALLBACK_COLOR];
  }
  function paletteColor(i) {
    const p = palette();
    return p[((i % p.length) + p.length) % p.length];
  }

  // ── Geometry ─────────────────────────────────────────────────────────────

  function isPlateType(type) { return PLATE_TYPES.indexOf(String(type)) !== -1; }

  /** labtoolsPlateFormat for a planner plate type (falls back to 96). */
  function plateFormat(type) {
    return G('labtoolsPlateFormat')(isPlateType(type) ? String(type) : '96');
  }

  function plateLabel(type) { return String(type) + '-well plate'; }

  /** The well that sits at a physical corner, e.g. ('96', 'bottom-right') → 'H12'. */
  function cornerWell(type, cornerId) {
    const f = plateFormat(type);
    const bottom = /^bottom/.test(cornerId);
    const right = /right$/.test(cornerId);
    return G('labtoolsWellId')(bottom ? f.rows - 1 : 0, right ? f.cols - 1 : 0);
  }

  function cornerLabel(cornerId) {
    const c = CORNERS.find((x) => x.id === cornerId);
    return c ? c.label : String(cornerId);
  }

  /** Corner-cut size in px for a frame of w × h at pxPerMm. */
  function cutSizePx(w, h, pxPerMm) {
    const requested = PLATE_UI_MM.cornerCutMm * pxPerMm;
    const safeMax = Math.max(6, Math.min(w / 2 - 4, h / 2 - 4));
    return Math.max(0, Math.min(requested, safeMax));
  }

  /** Outline polygon of the plate with the given cut corners: [[x, y], …] clockwise from top-left. */
  function framePoints(w, h, cut, cutCorners) {
    const has = new Set(Array.isArray(cutCorners) ? cutCorners : []);
    const pts = [];
    pts.push(has.has('top-left') ? [cut, 0] : [0, 0]);
    if (has.has('top-right')) pts.push([w - cut, 0], [w, cut]); else pts.push([w, 0]);
    if (has.has('bottom-right')) pts.push([w, h - cut], [w - cut, h]); else pts.push([w, h]);
    if (has.has('bottom-left')) pts.push([cut, h], [0, h - cut]); else pts.push([0, h]);
    if (has.has('top-left')) pts.push([0, cut]);
    return pts;
  }

  /** Label density for a rendered well diameter in px. */
  function labelMode(wellDiameterPx) {
    if (wellDiameterPx >= 40) return 'rich';
    if (wellDiameterPx >= 24) return 'compact';
    return 'color';
  }

  /** Two-letter initials for compact well labels: 'Treatment A' → 'TA', 'Control' → 'CO'. */
  function groupInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  // ── Number fields: units, parsing, heatmap scale (D-28) ──────────────────

  const dilUnit = (id) => { const f = G('labtoolsDilUnit'); return typeof f === 'function' ? f(id) : null; };

  /** Unit ids the number-field unit picker offers: the dilution module's, then the extras. */
  function numberUnits() {
    const order = G('LABTOOLS_DIL_UNIT_ORDER');
    return (Array.isArray(order) ? order.slice() : []).concat(NUMBER_EXTRA_UNITS);
  }

  /** What the user sees for a unit id: 'uM' → 'µM', 'h' → 'h', free text as is. */
  function unitLabel(unit) {
    const u = dilUnit(unit);
    return u ? u.label : str(unit, '');
  }

  /** Free text / label → unit id: 'µM' → 'uM', 'H' → 'h'; unknown text is kept (trimmed, ≤ 20 chars). */
  function normalizeUnit(text) {
    const t = str(text, '').trim().replace(/\s+/g, ' ');
    if (!t) return '';
    const extra = NUMBER_EXTRA_UNITS.find((x) => x.toLowerCase() === t.toLowerCase());
    if (extra) return extra;
    const parse = G('labtoolsDilParseUnit');
    const id = typeof parse === 'function' ? parse(t) : null;
    return id || t.slice(0, 20);
  }

  const unitMatchKey = (u) => str(u, '').replace(/[µμ]/g, 'u').replace(/\s+/g, '').toLowerCase();

  /** Compact number text: integers exact, others to 4 significant figures (0.30000000000000004 → 0.3). */
  function formatNumber(v) {
    if (!Number.isFinite(v)) return '';
    if (Number.isInteger(v)) return String(v);
    return String(Number(v.toPrecision(4)));
  }

  /** "100 µM" (or "100" without a unit). */
  function formatQuantity(v, unit) {
    const n = formatNumber(v);
    const label = unitLabel(unit);
    return n && label ? n + ' ' + label : n;
  }

  /**
   * Read a typed number for a field in `unit`. Accepts 0.5, 1e-3, 1,000 and an
   * optional unit after the number: the field's own unit is accepted, a unit
   * the dilution module can convert into it is converted (50 nM → 0.05 in a
   * µM field), anything else is rejected — so every stored value is in the
   * field's unit and a heatmap compares like with like.
   * @returns {{ ok: true, value: number, converted: string } | { ok: false, error: string }}
   *   `converted` is '' or a note such as '50 nM = 0.05 µM'.
   */
  function parseNumberInput(text, unit) {
    const raw = str(text, '').trim();
    if (!raw) return { ok: false, error: 'Enter a number.' };
    const m = /^([+-]?(?:\d[\d,]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/.exec(raw);
    if (!m) return { ok: false, error: '“' + raw + '” is not a number.' };
    let numText = m[1];
    if (numText.indexOf(',') !== -1) {
      if (!/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?([eE][+-]?\d+)?$/.test(numText)) {
        return { ok: false, error: 'Use a dot for decimals (0.5), commas only between thousands (1,000).' };
      }
      numText = numText.replace(/,/g, '');
    }
    const value = Number(numText);
    if (!Number.isFinite(value)) return { ok: false, error: '“' + raw + '” is not a number.' };
    const typed = m[2].trim();
    const fieldUnit = str(unit, '');
    if (!typed) return { ok: true, value, converted: '' };
    const fieldLabel = unitLabel(fieldUnit);
    if (!fieldUnit) return { ok: false, error: 'This field has no unit. Enter just the number.' };
    const typedId = normalizeUnit(typed);
    if (typedId === fieldUnit) return { ok: true, value, converted: '' };
    // Free-text and extra units match loosely; concentration units go through
    // the dilution module's parser, where case matters ('mM' is not 'MM').
    if (!dilUnit(fieldUnit) && unitMatchKey(typed) === unitMatchKey(fieldLabel)) return { ok: true, value, converted: '' };
    const from = dilUnit(typedId);
    const to = dilUnit(fieldUnit);
    const convert = G('labtoolsDilConvert');
    if (from && to && typeof convert === 'function') {
      const res = convert(value, typedId, fieldUnit);
      if (res.ok) {
        const out = Number(res.value.toPrecision(12));
        return { ok: true, value: out, converted: formatQuantity(value, typedId) + ' = ' + formatQuantity(out, fieldUnit) };
      }
      if (res.code === 'needs-mw') {
        return { ok: false, error: from.label + ' can’t be converted to ' + to.label + ' without a molecular weight. Enter the value in ' + to.label + '.' };
      }
    }
    return { ok: false, error: 'This field is in ' + fieldLabel + '. “' + typed + '” can’t be converted to it.' };
  }

  /** Every finite value of a number field across all plates. */
  function numberValues(state, fieldId) {
    const out = [];
    for (const p of state.plates || []) {
      for (const w of Object.keys(p.assignments || {})) {
        const v = p.assignments[w][fieldId];
        if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
      }
    }
    return out;
  }

  /**
   * Heatmap scale for a number field — one scale across all plates. Auto uses
   * log when the positive values span ≥ AUTO_LOG_RATIO; log places only
   * positive values (≤ 0 wells are flagged `nonPositive`), and falls back to
   * linear when nothing is positive.
   * @returns {{ mode, log: boolean, lo: number, hi: number, count: number, nonPositive: number, unit: string }}
   */
  function numberScale(state, fieldId) {
    const field = getField(state, fieldId);
    const mode = field && SCALES.indexOf(field.scale) !== -1 ? field.scale : 'auto';
    const vals = field && field.kind === 'number' ? numberValues(state, fieldId) : [];
    const pos = vals.filter((v) => v > 0);
    const minPos = pos.length ? Math.min(...pos) : NaN;
    const maxPos = pos.length ? Math.max(...pos) : NaN;
    const log = mode === 'log' ? pos.length > 0
      : mode === 'auto' ? pos.length > 1 && maxPos / minPos >= AUTO_LOG_RATIO : false;
    const lo = log ? minPos : (vals.length ? Math.min(...vals) : NaN);
    const hi = log ? maxPos : (vals.length ? Math.max(...vals) : NaN);
    return {
      mode, log, lo, hi,
      count: vals.length,
      nonPositive: log ? vals.length - pos.length : 0,
      unit: field ? str(field.unit, '') : '',
    };
  }

  /** Position 0…1 of v on a scale; null when v can't be placed (≤ 0 on a log scale, not a number). */
  function scalePosition(scale, v) {
    if (typeof v !== 'number' || !Number.isFinite(v) || !scale || !(scale.count > 0)) return null;
    if (scale.log && v <= 0) return null;
    const a = scale.log ? Math.log10(scale.lo) : scale.lo;
    const b = scale.log ? Math.log10(scale.hi) : scale.hi;
    const x = scale.log ? Math.log10(v) : v;
    if (!(b > a)) return 0.6;
    return Math.max(0, Math.min(1, (x - a) / (b - a)));
  }

  /** Hex color on the heat ramp for t in 0…1. */
  function heatColor(t) {
    const n = HEAT_STOPS.length - 1;
    const x = Math.max(0, Math.min(1, Number(t) || 0)) * n;
    const i = Math.min(n - 1, Math.floor(x));
    const f = x - i;
    const a = HEAT_STOPS[i];
    const b = HEAT_STOPS[i + 1];
    const ch = (hex, k) => parseInt(hex.slice(1 + k * 2, 3 + k * 2), 16);
    let out = '#';
    for (let k = 0; k < 3; k++) {
      out += Math.round(ch(a, k) + (ch(b, k) - ch(a, k)) * f).toString(16).padStart(2, '0');
    }
    return out;
  }

  /** Value at position t (0…1) of a scale (for legend ticks). */
  function scaleValueAt(scale, t) {
    if (!scale || !(scale.count > 0)) return NaN;
    if (scale.log) return Math.pow(10, Math.log10(scale.lo) + (Math.log10(scale.hi) - Math.log10(scale.lo)) * t);
    return scale.lo + (scale.hi - scale.lo) * t;
  }

  /**
   * Legend for a number field: the scale, three ticks (min, middle, max; the
   * middle is geometric on a log scale) labelled with the unit, and counts.
   */
  function numberLegend(state, fieldId, plate) {
    const scale = numberScale(state, fieldId);
    let count = 0;
    let nonPositiveHere = 0;
    if (plate) {
      for (const w of Object.keys(plate.assignments || {})) {
        const v = plate.assignments[w][fieldId];
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        count += 1;
        if (scale.log && v <= 0) nonPositiveHere += 1;
      }
    }
    const ticks = !scale.count ? [] : scale.lo === scale.hi
      ? [{ t: 0.6, value: scale.lo, label: formatQuantity(scale.lo, scale.unit) }]
      : [0, 0.5, 1].map((t) => {
        const v = scaleValueAt(scale, t);
        return { t, value: v, label: formatQuantity(v, scale.unit) };
      });
    return { scale, ticks, count: plate ? count : scale.count, total: scale.count, nonPositive: plate ? nonPositiveHere : scale.nonPositive, stops: HEAT_STOPS.slice() };
  }

  // ── State basics ─────────────────────────────────────────────────────────

  function defaultFields() {
    return [
      { id: 'group', key: 'group', name: 'Group', kind: 'category' },
      { id: 'sample', key: 'sample', name: 'Sample ID', kind: 'text' },
      { id: 'gene', key: 'gene', name: 'Gene', kind: 'text' },
    ];
  }

  function defaultCategories() {
    return {
      group: [
        { id: 'c1', name: 'Control', color: paletteColor(0) },
        { id: 'c2', name: 'Treatment', color: paletteColor(1) },
      ],
    };
  }

  function nextPlateId(state) {
    let max = 0;
    for (const p of state.plates || []) {
      const m = /^p(\d+)$/.exec(p.id || '');
      if (m) max = Math.max(max, Number(m[1]));
    }
    return 'p' + (max + 1);
  }

  function nextPlateName(plates, base) {
    const taken = new Set((plates || []).map((p) => p.name));
    if (base) {
      if (!taken.has(base)) return base;
      let n = 2;
      while (taken.has(base + ' ' + n)) n += 1;
      return base + ' ' + n;
    }
    let n = (plates || []).length + 1;
    while (taken.has('Plate ' + n)) n += 1;
    return 'Plate ' + n;
  }

  function defaultState() {
    const state = {
      plates: [],
      fields: defaultFields(),
      categoriesByField: defaultCategories(),
      activePlateId: null,
      colorFieldId: 'group',
      labelFieldId: 'group',
      activeFieldId: 'group',
      activeCatByField: { group: 'c1' },
    };
    const plate = { id: 'p1', name: 'Plate 1', plateType: '96', cutCorners: ['top-left'], assignments: {} };
    state.plates.push(plate);
    state.activePlateId = plate.id;
    return state;
  }

  function getPlate(state, plateId) {
    return (state.plates || []).find((p) => p.id === plateId) || null;
  }
  function activePlate(state) {
    return getPlate(state, state.activePlateId) || state.plates[0] || null;
  }
  function getField(state, fieldId) {
    return (state.fields || []).find((f) => f.id === fieldId) || null;
  }
  function categoryFields(state) {
    return (state.fields || []).filter((f) => f.kind === 'category');
  }
  /** Fields that can color the plate: category fields and number fields (heatmap). */
  function colorableFields(state) {
    return (state.fields || []).filter((f) => f.kind === 'category' || f.kind === 'number');
  }
  function cats(state, fieldId) {
    const list = state.categoriesByField && state.categoriesByField[fieldId];
    return Array.isArray(list) ? list : [];
  }
  function getCat(state, fieldId, catId) {
    return cats(state, fieldId).find((c) => c.id === catId) || null;
  }
  /** Resolve a category by id first, falling back to category name (legacy layouts). */
  function resolveCat(state, fieldId, value) {
    if (value === undefined || value === null || value === '') return null;
    const list = cats(state, fieldId);
    return list.find((c) => c.id === value) || list.find((c) => c.name === value) || null;
  }
  function wellValue(plate, wellId, fieldId) {
    const rec = plate && plate.assignments ? plate.assignments[wellId] : null;
    return rec ? rec[fieldId] : undefined;
  }

  /** Human value for a stored value: category → its name, text → itself; missing → ''. */
  function displayValue(state, fieldId, value) {
    if (value === undefined || value === null || value === '') return '';
    const field = getField(state, fieldId);
    if (field && field.kind === 'category') {
      const cat = resolveCat(state, fieldId, value);
      return cat ? cat.name : String(value);
    }
    if (field && field.kind === 'number' && typeof value === 'number') return formatQuantity(value, field.unit);
    return String(value);
  }

  /**
   * Fill color of a well under the "Color by" field: the category color, or
   * the heat-ramp color of a number value. Pass a precomputed `scale`
   * (numberScale) when coloring many wells. '' = no color.
   */
  function colorForWell(state, plate, wellId, scale) {
    const h = heatOrColor(state, plate, wellId, scale);
    return h ? h.color : '';
  }

  /** { color } | { nonPositive: true } (≤ 0 on a log scale) | null. */
  function heatOrColor(state, plate, wellId, scale) {
    if (!state.colorFieldId) return null;
    const field = getField(state, state.colorFieldId);
    if (!field) return null;
    const v = wellValue(plate, wellId, field.id);
    if (field.kind === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      const sc = scale || numberScale(state, field.id);
      const t = scalePosition(sc, v);
      return t === null ? { color: '', nonPositive: true } : { color: heatColor(t) };
    }
    const cat = resolveCat(state, field.id, v);
    return cat ? { color: cat.color } : null;
  }

  function labelForWell(state, plate, wellId) {
    if (!state.labelFieldId) return '';
    return displayValue(state, state.labelFieldId, wellValue(plate, wellId, state.labelFieldId));
  }

  /** Short label for small wells: category/text initials, or the bare number. */
  function shortLabelForWell(state, plate, wellId) {
    const field = getField(state, state.labelFieldId);
    if (!field) return '';
    const v = wellValue(plate, wellId, field.id);
    if (field.kind === 'number') return typeof v === 'number' ? formatNumber(v) : '';
    return groupInitials(displayValue(state, field.id, v));
  }

  function assignedCount(plate) {
    return plate && plate.assignments ? Object.keys(plate.assignments).length : 0;
  }
  function totalAssigned(state) {
    return (state.plates || []).reduce((n, p) => n + assignedCount(p), 0);
  }

  /** Keep the UI pointers valid after any change (never touches serialized data). */
  function normalizeState(state) {
    if (!Array.isArray(state.plates) || !state.plates.length) {
      state.plates = [{ id: 'p1', name: 'Plate 1', plateType: '96', cutCorners: ['top-left'], assignments: {} }];
    }
    if (!Array.isArray(state.fields)) state.fields = [];
    if (!isObj(state.categoriesByField)) state.categoriesByField = {};
    if (!isObj(state.activeCatByField)) state.activeCatByField = {};
    if (!getPlate(state, state.activePlateId)) state.activePlateId = state.plates[0].id;
    const catFields = categoryFields(state);
    const color = getField(state, state.colorFieldId);
    if (!color || (color.kind !== 'category' && color.kind !== 'number')) state.colorFieldId = catFields.length ? catFields[0].id : null;
    if (!getField(state, state.labelFieldId)) {
      state.labelFieldId = state.colorFieldId || (state.fields[0] ? state.fields[0].id : null);
    }
    if (!getField(state, state.activeFieldId)) {
      state.activeFieldId = state.colorFieldId || (state.fields[0] ? state.fields[0].id : null);
    }
    for (const k of Object.keys(state.activeCatByField)) {
      if (!getField(state, k)) delete state.activeCatByField[k];
    }
    for (const f of catFields) {
      if (!getCat(state, f.id, state.activeCatByField[f.id])) {
        const first = cats(state, f.id)[0];
        state.activeCatByField[f.id] = first ? first.id : null;
      }
    }
    return state;
  }

  // ── Workbench contract ───────────────────────────────────────────────────

  /** plate-layout payload (shape frozen by the Workbench contract). */
  function serialize(state) {
    return {
      plates: state.plates.map((p) => ({
        name: p.name,
        plateType: p.plateType,
        cutCorners: p.cutCorners.slice(),
        assignments: clone(p.assignments),
      })),
      fields: state.fields.map(serializeField),
      categoriesByField: clone(state.categoriesByField),
    };
  }

  function serializeField(f) {
    const out = { id: f.id, key: f.key, name: f.name, kind: f.kind };
    if (f.kind === 'number') {
      out.unit = str(f.unit, '');
      out.scale = SCALES.indexOf(f.scale) !== -1 ? f.scale : 'auto';
    }
    return out;
  }

  function sanitizeFieldKey(name) {
    return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
  }

  /** CSV-safe unique key for a new field ('Dose (µM)' → 'dose_m'). */
  function uniqueFieldKey(fields, name) {
    let base = sanitizeFieldKey(name);
    // *_color / *_abbreviation / *_unit columns carry derived data in the CSV — nudge them.
    if (DERIVED_SUFFIX.test(base)) base += '_f';
    const taken = new Set((fields || []).map((f) => f.key).concat(CSV_STRUCTURAL));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(base + '_' + n)) n += 1;
    return base + '_' + n;
  }

  function prettyFieldName(key) {
    const known = { group: 'Group', sample: 'Sample ID', gene: 'Gene' };
    if (known[key]) return known[key];
    return String(key).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function cleanCorners(list) {
    const out = [];
    for (const c of Array.isArray(list) ? list : []) {
      if (CORNER_IDS.indexOf(c) !== -1 && out.indexOf(c) === -1) out.push(c);
    }
    return out;
  }

  /** Drop assignments outside the plate bounds and normalize well ids. Returns wells removed. */
  function trimPlate(plate) {
    const f = plateFormat(plate.plateType);
    const next = {};
    let removed = 0;
    for (const raw of Object.keys(plate.assignments || {})) {
      const id = G('labtoolsNormalizeWellId')(raw, f);
      const rec = plate.assignments[raw];
      if (!id || !isObj(rec)) { removed += 1; continue; }
      next[id] = rec;
    }
    plate.assignments = next;
    return removed;
  }

  /** Wells with data that a switch to `type` would remove. */
  function countOutside(plate, type) {
    const f = plateFormat(type);
    let n = 0;
    for (const id of Object.keys(plate.assignments || {})) if (!G('labtoolsParseWellId')(id, f)) n += 1;
    return n;
  }

  /**
   * Build a fresh state from a plate-layout payload. Field ids/keys, category
   * ids/colors, plate names/types/corners and assignments are kept exactly.
   */
  function fromPayload(data) {
    const d = isObj(data) ? data : {};
    const state = defaultState();
    const fieldsIn = Array.isArray(d.fields) ? d.fields.filter(isObj) : [];
    if (fieldsIn.length) {
      const seen = new Set();
      state.fields = [];
      for (const f of fieldsIn) {
        const key = str(f.key, '') || str(f.id, '') || sanitizeFieldKey(f.name || 'field');
        const id = str(f.id, '') || key;
        if (seen.has(id)) continue;
        seen.add(id);
        const kind = f.kind === 'category' || f.kind === 'number' ? f.kind : 'text';
        const field = { id, key, name: str(f.name, '') || prettyFieldName(key), kind };
        if (kind === 'number') {
          field.unit = str(f.unit, '');
          field.scale = SCALES.indexOf(f.scale) !== -1 ? f.scale : 'auto';
        }
        state.fields.push(field);
      }
      state.categoriesByField = {};
      if (isObj(d.categoriesByField)) {
        for (const fid of Object.keys(d.categoriesByField)) {
          const list = d.categoriesByField[fid];
          if (!Array.isArray(list)) continue;
          state.categoriesByField[fid] = list.filter(isObj).map((c, i) => ({
            id: str(c.id, 'c' + (i + 1)),
            name: str(c.name, ''),
            color: str(c.color, '') || paletteColor(i),
          }));
        }
      }
    }
    const platesIn = Array.isArray(d.plates) ? d.plates.filter(isObj) : [];
    if (platesIn.length) {
      state.plates = platesIn.map((p, i) => {
        const plate = {
          id: 'p' + (i + 1),
          name: str(p.name, '') || 'Plate ' + (i + 1),
          plateType: isPlateType(p.plateType) ? String(p.plateType) : '96',
          cutCorners: cleanCorners(p.cutCorners),
          assignments: isObj(p.assignments) ? clone(p.assignments) : {},
        };
        trimPlate(plate);
        return plate;
      });
    }
    state.activePlateId = state.plates[0].id;
    state.colorFieldId = null;
    state.labelFieldId = null;
    state.activeFieldId = null;
    state.activeCatByField = {};
    return normalizeState(state);
  }

  // ── Autosave session (doc + UI pointers) ─────────────────────────────────

  function toSession(state) {
    const idx = Math.max(0, state.plates.findIndex((p) => p.id === state.activePlateId));
    return {
      doc: serialize(state),
      ui: {
        activePlateIndex: idx,
        colorFieldId: state.colorFieldId,
        labelFieldId: state.labelFieldId,
        activeFieldId: state.activeFieldId,
        activeCatByField: clone(state.activeCatByField),
      },
    };
  }

  function fromSession(session) {
    if (!isObj(session) || !isObj(session.doc)) return null;
    const state = fromPayload(session.doc);
    const ui = isObj(session.ui) ? session.ui : {};
    const idx = Number(ui.activePlateIndex);
    if (Number.isInteger(idx) && state.plates[idx]) state.activePlateId = state.plates[idx].id;
    if (ui.colorFieldId !== undefined) state.colorFieldId = ui.colorFieldId;
    if (ui.labelFieldId !== undefined) state.labelFieldId = ui.labelFieldId;
    if (ui.activeFieldId !== undefined) state.activeFieldId = ui.activeFieldId;
    if (isObj(ui.activeCatByField)) state.activeCatByField = clone(ui.activeCatByField);
    return normalizeState(state);
  }

  /** Undo snapshot of the whole document + pointers. */
  function snapshot(state) { return JSON.stringify(state); }
  function restoreSnapshot(json) { return normalizeState(JSON.parse(json)); }

  // ── Well mutations ───────────────────────────────────────────────────────

  function wellList(plate, wellIds) {
    const f = plateFormat(plate.plateType);
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(wellIds) ? wellIds : []) {
      const id = G('labtoolsNormalizeWellId')(raw, f);
      if (id && !seen.has(id)) { seen.add(id); out.push(id); }
    }
    return out;
  }

  function setRecordValue(plate, wellId, fieldId, value) {
    const prev = wellValue(plate, wellId, fieldId);
    if (value === undefined || value === null || value === '') {
      if (prev === undefined) return false;
      delete plate.assignments[wellId][fieldId];
      if (!Object.keys(plate.assignments[wellId]).length) delete plate.assignments[wellId];
      return true;
    }
    if (prev === value) return false;
    (plate.assignments[wellId] = plate.assignments[wellId] || {})[fieldId] = value;
    return true;
  }

  /** Set fieldId = value on wells ('' clears that field). Returns wells changed. */
  function assign(state, plateId, wellIds, fieldId, value) {
    const plate = getPlate(state, plateId);
    if (!plate || !getField(state, fieldId)) return 0;
    let n = 0;
    for (const id of wellList(plate, wellIds)) if (setRecordValue(plate, id, fieldId, value)) n += 1;
    return n;
  }

  /** Clear wells entirely (or only `fieldId`). Returns wells changed. */
  function clearWells(state, plateId, wellIds, fieldId) {
    const plate = getPlate(state, plateId);
    if (!plate) return 0;
    let n = 0;
    for (const id of wellList(plate, wellIds)) {
      if (fieldId) { if (setRecordValue(plate, id, fieldId, '')) n += 1; }
      else if (plate.assignments[id]) { delete plate.assignments[id]; n += 1; }
    }
    return n;
  }

  /** Copy a well pattern: { cells: [{ dr, dc, rec }] } relative to the top-left selected well. */
  function copyWells(state, plateId, wellIds) {
    const plate = getPlate(state, plateId);
    if (!plate) return null;
    const ids = wellList(plate, wellIds);
    if (!ids.length) return null;
    const pos = ids.map((id) => ({ id, p: G('labtoolsParseWellId')(id) }));
    const r0 = Math.min(...pos.map((x) => x.p.row));
    const c0 = Math.min(...pos.map((x) => x.p.col));
    return {
      cells: pos.map((x) => ({ dr: x.p.row - r0, dc: x.p.col - c0, rec: clone(plate.assignments[x.id] || {}) })),
    };
  }

  /** Paste a copied pattern with its top-left at anchorWell. Off-plate cells are skipped. */
  function pasteWells(state, plateId, clip, anchorWell) {
    const plate = getPlate(state, plateId);
    const anchor = G('labtoolsParseWellId')(anchorWell || '');
    if (!plate || !clip || !Array.isArray(clip.cells) || !anchor) return { pasted: [], skipped: 0 };
    const f = plateFormat(plate.plateType);
    const pasted = [];
    let skipped = 0;
    for (const cell of clip.cells) {
      const r = anchor.row + cell.dr;
      const c = anchor.col + cell.dc;
      if (r < 0 || c < 0 || r >= f.rows || c >= f.cols) { skipped += 1; continue; }
      const id = G('labtoolsWellId')(r, c);
      const nextRec = {};
      if (isObj(cell.rec)) {
        for (const fid of Object.keys(cell.rec)) {
          const field = getField(state, fid);
          if (!field) continue;
          const v = cell.rec[fid];
          if (v === undefined || v === null || v === '') continue;
          if (field.kind === 'category' && !resolveCat(state, fid, v)) continue;
          if (field.kind === 'number' && !(typeof v === 'number' && Number.isFinite(v))) continue;
          nextRec[fid] = v;
        }
      }
      if (Object.keys(nextRec).length) plate.assignments[id] = nextRec;
      else delete plate.assignments[id];
      pasted.push(id);
    }
    return { pasted, skipped };
  }

  /**
   * Replicate fill: every selected well is copied into the next (factor − 1)
   * wells across (or down), expanding the selection's bounding box from its
   * top-left — S1 S2 S3 selected across, ×3 → S1 S1 S1 S2 S2 S2 S3 S3 S3.
   * replicatePlan() is the dry run: it changes nothing and also counts the
   * `overwrites` — target wells outside the selection that already hold data.
   * @returns {{ moves: {from: string, to: string}[], targets: string[], skipped: number, overwrites: number }}
   */
  function replicatePlan(state, plateId, wellIds, opts) {
    const empty = { moves: [], targets: [], skipped: 0, overwrites: 0 };
    const plate = getPlate(state, plateId);
    const o = opts || {};
    const factor = Math.max(1, Math.min(12, Math.floor(Number(o.factor) || 1)));
    const down = o.direction === 'down';
    if (!plate) return empty;
    const ids = wellList(plate, wellIds);
    if (!ids.length) return empty;
    const f = plateFormat(plate.plateType);
    const src = ids.map((id) => ({ id, p: G('labtoolsParseWellId')(id) }));
    const r0 = Math.min(...src.map((s) => s.p.row));
    const c0 = Math.min(...src.map((s) => s.p.col));
    const selected = new Set(ids);
    const moves = [];
    let skipped = 0;
    let overwrites = 0;
    for (const s of src) {
      for (let k = 0; k < factor; k++) {
        const r = down ? r0 + (s.p.row - r0) * factor + k : s.p.row;
        const c = down ? s.p.col : c0 + (s.p.col - c0) * factor + k;
        if (r >= f.rows || c >= f.cols) { skipped += 1; continue; }
        const to = G('labtoolsWellId')(r, c);
        const rec = plate.assignments[to];
        if (!selected.has(to) && rec && Object.keys(rec).length) overwrites += 1;
        moves.push({ from: s.id, to });
      }
    }
    return { moves, targets: G('labtoolsSortWellIds')(moves.map((m) => m.to), 'row'), skipped, overwrites };
  }

  /** @returns {{ targets: string[], skipped: number, overwrites: number }} */
  function replicate(state, plateId, wellIds, opts) {
    const plan = replicatePlan(state, plateId, wellIds, opts);
    const plate = getPlate(state, plateId);
    if (!plate || !plan.moves.length) return { targets: plan.targets, skipped: plan.skipped, overwrites: plan.overwrites };
    const recs = new Map();
    for (const m of plan.moves) if (!recs.has(m.from)) recs.set(m.from, clone(plate.assignments[m.from] || null));
    for (const m of plan.moves) {
      const rec = recs.get(m.from);
      if (rec && Object.keys(rec).length) plate.assignments[m.to] = clone(rec);
      else delete plate.assignments[m.to];
    }
    return { targets: plan.targets, skipped: plan.skipped, overwrites: plan.overwrites };
  }

  /**
   * Values for a series fill.
   * mode 'numbered': prefix + (start + i·step) + suffix → S1, S2, …
   * mode 'dilution': prefix + start / factor^i + suffix → 100, 50, 25, …
   * `repeat` repeats each value that many times (replicates).
   * With `numeric: true` (number fields) the values are numbers and the
   * prefix/suffix are ignored; dilutions are rounded to 4 significant figures.
   */
  function seriesValues(opts, count) {
    const o = opts || {};
    const n = Math.max(0, Math.floor(Number(count) || 0));
    const repeat = Math.max(1, Math.floor(Number(o.repeat) || 1));
    const prefix = str(o.prefix, '');
    const suffix = str(o.suffix, '');
    const start = Number.isFinite(Number(o.start)) && o.start !== '' ? Number(o.start) : 1;
    const out = [];
    for (let i = 0; i < n; i++) {
      const g = Math.floor(i / repeat);
      let v;
      if (o.mode === 'dilution') {
        const factor = Number(o.factor) > 0 ? Number(o.factor) : 2;
        v = Number((start / Math.pow(factor, g)).toPrecision(4));
      } else {
        const step = Number.isFinite(Number(o.step)) && o.step !== '' ? Number(o.step) : 1;
        v = Number((start + g * step).toFixed(10));
      }
      out.push(o.numeric ? v : prefix + (o.mode === 'dilution' ? formatNumber(v) : String(v)) + suffix);
    }
    return out;
  }

  /** Well order for a fill direction: 'across' = A1, A2 …; 'down' = A1, B1 … */
  function orderWells(wellIds, direction) {
    return G('labtoolsSortWellIds')(wellIds, direction === 'down' ? 'col' : 'row');
  }

  /**
   * Series fill on the selected wells in direction order. A category field
   * gets (or reuses, by name) one category per distinct value.
   * A number field gets numbers (prefix/suffix ignored; the field's unit applies).
   * @returns {{ wells: string[], values: (string|number)[], created: number }}
   */
  function seriesFill(state, plateId, wellIds, opts) {
    const o = opts || {};
    const plate = getPlate(state, plateId);
    const field = getField(state, o.fieldId);
    if (!plate || !field) return { wells: [], values: [], created: 0 };
    const wells = orderWells(wellList(plate, wellIds), o.direction);
    const values = seriesValues(Object.assign({}, o, { numeric: field.kind === 'number' }), wells.length);
    let created = 0;
    wells.forEach((id, i) => {
      let value = values[i];
      if (field.kind === 'category') {
        let cat = cats(state, field.id).find((c) => c.name === value);
        if (!cat) { cat = addCategory(state, field.id, value); created += 1; }
        value = cat.id;
      }
      setRecordValue(plate, id, field.id, value);
    });
    return { wells, values, created };
  }

  // ── Plates ───────────────────────────────────────────────────────────────

  function addPlate(state, plateType, name) {
    const src = activePlate(state);
    const plate = {
      id: nextPlateId(state),
      name: name || nextPlateName(state.plates),
      plateType: isPlateType(plateType) ? String(plateType) : (src ? src.plateType : '96'),
      cutCorners: src ? src.cutCorners.slice() : ['top-left'],
      assignments: {},
    };
    state.plates.push(plate);
    state.activePlateId = plate.id;
    return plate;
  }

  function duplicatePlate(state, plateId) {
    const src = getPlate(state, plateId);
    if (!src) return null;
    const plate = {
      id: nextPlateId(state),
      name: nextPlateName(state.plates, src.name + ' copy'),
      plateType: src.plateType,
      cutCorners: src.cutCorners.slice(),
      assignments: clone(src.assignments),
    };
    state.plates.splice(state.plates.indexOf(src) + 1, 0, plate);
    state.activePlateId = plate.id;
    return plate;
  }

  function removePlate(state, plateId) {
    if (state.plates.length <= 1) return false;
    const i = state.plates.findIndex((p) => p.id === plateId);
    if (i === -1) return false;
    state.plates.splice(i, 1);
    if (state.activePlateId === plateId) state.activePlateId = state.plates[Math.min(i, state.plates.length - 1)].id;
    return true;
  }

  function renamePlate(state, plateId, name) {
    const plate = getPlate(state, plateId);
    const next = str(name, '').trim();
    if (!plate || !next || next === plate.name) return false;
    plate.name = next;
    return true;
  }

  /** Change a plate's format; assignments outside the new bounds are removed. Returns wells removed. */
  function setPlateType(state, plateId, type) {
    const plate = getPlate(state, plateId);
    if (!plate || !isPlateType(type)) return 0;
    plate.plateType = String(type);
    return trimPlate(plate);
  }

  function setCorner(state, plateId, cornerId, on) {
    const plate = getPlate(state, plateId);
    if (!plate || CORNER_IDS.indexOf(cornerId) === -1) return false;
    const has = plate.cutCorners.indexOf(cornerId) !== -1;
    if (on && !has) plate.cutCorners = CORNER_IDS.filter((c) => c === cornerId || plate.cutCorners.indexOf(c) !== -1);
    else if (!on && has) plate.cutCorners = plate.cutCorners.filter((c) => c !== cornerId);
    else return false;
    return true;
  }

  // ── Fields + categories ──────────────────────────────────────────────────

  function nextFieldId(state) {
    const taken = new Set(state.fields.map((f) => f.id));
    let n = 1;
    while (taken.has('f' + n)) n += 1;
    return 'f' + n;
  }

  /**
   * Add a field and make it the Paint field. opts (D-28): `unit` for a number
   * field, `key` a preferred CSV key (also used as the id when free, like the
   * default fields), `values` starter category values [{ name, color? } | name].
   */
  function addField(state, name, kind, opts) {
    const o = opts || {};
    const label = str(name, '').trim() || 'Field';
    const k = kind === 'category' || kind === 'number' ? kind : 'text';
    const key = uniqueFieldKey(state.fields, o.key ? str(o.key, '') : label);
    const idTaken = (id) => state.fields.some((f) => f.id === id) || hasOwn(state.categoriesByField || {}, id);
    const id = o.key && key === sanitizeFieldKey(o.key) && !idTaken(key) ? key : nextFieldId(state);
    const field = { id, key, name: label, kind: k };
    if (k === 'number') {
      field.unit = normalizeUnit(o.unit);
      field.scale = 'auto';
    }
    state.fields.push(field);
    if (k === 'category') {
      state.categoriesByField[field.id] = [];
      state.activeCatByField[field.id] = null;
      for (const v of Array.isArray(o.values) ? o.values : []) {
        const vname = isObj(v) ? v.name : v;
        if (str(vname, '').trim()) addCategory(state, field.id, vname, isObj(v) ? v.color : undefined);
      }
      const first = cats(state, field.id)[0];
      state.activeCatByField[field.id] = first ? first.id : null;
    }
    state.activeFieldId = field.id;
    normalizeState(state);
    return field;
  }

  /** Relabel a number field's unit; values are NOT converted (D-28). */
  function setFieldUnit(state, fieldId, unit) {
    const field = getField(state, fieldId);
    if (!field || field.kind !== 'number') return false;
    const next = normalizeUnit(unit);
    if (next === str(field.unit, '')) return false;
    field.unit = next;
    return true;
  }

  function setFieldScale(state, fieldId, scale) {
    const field = getField(state, fieldId);
    if (!field || field.kind !== 'number' || SCALES.indexOf(scale) === -1 || field.scale === scale) return false;
    field.scale = scale;
    return true;
  }

  // ── Field presets: built-in library + "My fields" (D-28) ─────────────────

  /** A field already on the layout that matches a preset (same key or name). */
  function presetMatch(state, preset) {
    if (!isObj(preset)) return null;
    const name = str(preset.name, '').trim().toLowerCase();
    const key = preset.key ? sanitizeFieldKey(preset.key) : '';
    return (state.fields || []).find((f) => (key && f.key === key) || f.name.trim().toLowerCase() === name) || null;
  }

  /** Clean a stored/unknown preset; null when unusable. */
  function cleanPreset(p) {
    if (!isObj(p)) return null;
    const name = str(p.name, '').trim().slice(0, 32);
    if (!name) return null;
    const kind = p.kind === 'category' || p.kind === 'number' ? p.kind : 'text';
    const out = { name, kind };
    if (p.key) out.key = sanitizeFieldKey(p.key);
    if (kind === 'number') out.unit = normalizeUnit(p.unit);
    if (kind === 'category') {
      out.values = (Array.isArray(p.values) ? p.values : []).map((v) => {
        const vname = str(isObj(v) ? v.name : v, '').trim().slice(0, 40);
        if (!vname) return null;
        const color = isObj(v) && isHexColor(v.color) ? v.color : '';
        return color ? { name: vname, color } : { name: vname };
      }).filter(Boolean).slice(0, 64);
    }
    return out;
  }

  /** "My fields" preset from a field on the layout: name, type, unit, values + colors. */
  function presetFromField(state, fieldId) {
    const f = getField(state, fieldId);
    if (!f) return null;
    return cleanPreset({
      name: f.name,
      kind: f.kind,
      unit: f.unit,
      values: f.kind === 'category' ? cats(state, f.id).map((c) => ({ name: c.name, color: c.color })) : undefined,
    });
  }

  /** Add a field from a preset (built-in or saved). Returns the field, or null if one already matches. */
  function addFieldFromPreset(state, preset) {
    const p = cleanPreset(preset);
    if (!p || presetMatch(state, p)) return null;
    return addField(state, p.name, p.kind, { key: p.key, unit: p.unit, values: p.values });
  }

  /** Add or replace (by name, case-insensitive) a preset in a "My fields" list. Returns the new list. */
  function upsertPreset(list, preset) {
    const p = cleanPreset(preset);
    const cur = (Array.isArray(list) ? list : []).map(cleanPreset).filter(Boolean);
    if (!p) return cur;
    const i = cur.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (i === -1) cur.push(p); else cur[i] = p;
    return cur;
  }

  /** True when a field's name is one of the built-in presets (those can't be saved to My fields). */
  function isBuiltinName(name) {
    const n = str(name, '').trim().toLowerCase();
    return BUILTIN_FIELDS.some((b) => b.name.toLowerCase() === n);
  }

  function renameField(state, fieldId, name) {
    const field = getField(state, fieldId);
    const next = str(name, '').trim();
    if (!field || !next || next === field.name) return false;
    field.name = next;
    return true;
  }

  /** Wells (all plates) that carry a value for fieldId (optionally a specific value). */
  function fieldUsage(state, fieldId, value) {
    let n = 0;
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        const v = p.assignments[w][fieldId];
        if (v !== undefined && (value === undefined || v === value)) n += 1;
      }
    }
    return n;
  }

  function categoryUsage(state, fieldId, catId) {
    const target = resolveCat(state, fieldId, catId);
    if (!target) return 0;
    let n = 0;
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        const v = p.assignments[w][fieldId];
        if (v === undefined || v === null || v === '') continue;
        const resolved = resolveCat(state, fieldId, v);
        if (resolved && resolved.id === target.id) n += 1;
      }
    }
    return n;
  }

  /** Delete a field and its values. The last category field cannot be deleted. Returns wells cleared or -1. */
  function deleteField(state, fieldId) {
    const field = getField(state, fieldId);
    if (!field) return -1;
    if (field.kind === 'category' && categoryFields(state).length === 1) return -1;
    let n = 0;
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        if (hasOwn(p.assignments[w], fieldId)) {
          n += 1;
          delete p.assignments[w][fieldId];
          if (!Object.keys(p.assignments[w]).length) delete p.assignments[w];
        }
      }
    }
    state.fields = state.fields.filter((f) => f.id !== fieldId);
    delete state.categoriesByField[fieldId];
    delete state.activeCatByField[fieldId];
    normalizeState(state);
    return n;
  }

  function nextCategoryId(state) {
    let max = 0;
    for (const fid of Object.keys(state.categoriesByField || {})) {
      for (const c of cats(state, fid)) {
        const m = /^c(\d+)$/.exec(c.id || '');
        if (m) max = Math.max(max, Number(m[1]));
      }
    }
    return 'c' + (max + 1);
  }

  function addCategory(state, fieldId, name, color) {
    const field = getField(state, fieldId);
    if (!field || field.kind !== 'category') return null;
    const list = state.categoriesByField[fieldId] = cats(state, fieldId).slice();
    const label = str(name, '').trim() || 'Value ' + (list.length + 1);
    const cat = { id: nextCategoryId(state), name: label, color: isHexColor(color) ? color : paletteColor(list.length) };
    list.push(cat);
    state.categoriesByField[fieldId] = list;
    state.activeCatByField[fieldId] = cat.id;
    return cat;
  }

  function renameCategory(state, fieldId, catId, name) {
    const cat = getCat(state, fieldId, catId);
    const next = str(name, '').trim();
    if (!cat || !next || next === cat.name) return false;
    cat.name = next;
    return true;
  }

  function setCategoryColor(state, fieldId, catId, color) {
    const cat = getCat(state, fieldId, catId);
    if (!cat || !isHexColor(color) || cat.color === color) return false;
    cat.color = color;
    return true;
  }

  /** Delete a category value and clear it from every well. Returns wells cleared (−1 if not found). */
  function deleteCategory(state, fieldId, catId) {
    const cat = getCat(state, fieldId, catId);
    if (!cat) return -1;
    let n = 0;
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        const v = p.assignments[w][fieldId];
        if (v === undefined) continue;
        const resolved = resolveCat(state, fieldId, v);
        if (resolved && resolved.id === cat.id) {
          n += 1;
          delete p.assignments[w][fieldId];
          if (!Object.keys(p.assignments[w]).length) delete p.assignments[w];
        }
      }
    }
    state.categoriesByField[fieldId] = cats(state, fieldId).filter((c) => c.id !== cat.id);
    normalizeState(state);
    return n;
  }

  /** Legend rows for a category field: [{ id, name, color, index, count, total }]. */
  function legend(state, fieldId, plate) {
    const list = cats(state, fieldId);
    const counts = new Map();
    const totals = new Map();
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        const v = p.assignments[w][fieldId];
        if (v === undefined || v === null || v === '') continue;
        const cat = resolveCat(state, fieldId, v);
        if (!cat) continue;
        totals.set(cat.id, (totals.get(cat.id) || 0) + 1);
        if (!plate || p === plate) counts.set(cat.id, (counts.get(cat.id) || 0) + 1);
      }
    }
    return list.map((c, i) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      index: i + 1,
      count: counts.get(c.id) || 0,
      total: totals.get(c.id) || 0,
    }));
  }

  function isHexColor(v) { return /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(String(v == null ? '' : v).trim()); }

  // ── CSV ──────────────────────────────────────────────────────────────────

  /**
   * CSV rows (header first). Header: plate_type, [plate], row, column, well,
   * <field keys…>, <category key>_color…, <number key>_unit… — `plate` only
   * with > 1 plate. A number column holds the plain number; its unit is in
   * the `_unit` column (D-28).
   */
  function csvRows(state) {
    const multi = state.plates.length > 1;
    const catFields = categoryFields(state);
    const numFields = state.fields.filter((f) => f.kind === 'number');
    const header = ['plate_type'].concat(multi ? ['plate'] : [], ['row', 'column', 'well'],
      state.fields.map((f) => f.key), catFields.map((f) => f.key + '_color'), numFields.map((f) => f.key + '_unit'));
    const rows = [header];
    for (const plate of state.plates) {
      const fmt = plateFormat(plate.plateType);
      for (let r = 0; r < fmt.rows; r++) {
        for (let c = 0; c < fmt.cols; c++) {
          const id = G('labtoolsWellId')(r, c);
          const rec = plate.assignments[id] || {};
          const vals = state.fields.map((f) => (f.kind === 'number'
            ? (typeof rec[f.id] === 'number' ? String(rec[f.id]) : '')
            : displayValue(state, f.id, rec[f.id])));
          const colors = catFields.map((f) => { const cat = resolveCat(state, f.id, rec[f.id]); return cat ? cat.color : ''; });
          const units = numFields.map((f) => (typeof rec[f.id] === 'number' ? unitLabel(f.unit) : ''));
          rows.push([plate.plateType].concat(multi ? [plate.name] : [], [fmt.rowLabels[r], String(c + 1), id], vals, colors, units));
        }
      }
    }
    return rows;
  }

  /** Export file name: microplate-layout-planner-<type>-well.<ext> or -<n>-plates.<ext>. */
  function exportFileName(state, ext) {
    const p = activePlate(state);
    return state.plates.length > 1
      ? 'microplate-layout-planner-' + state.plates.length + '-plates.' + ext
      : 'microplate-layout-planner-' + (p ? p.plateType : '96') + '-well.' + ext;
  }

  /** Undo the shared CSV writer's formula-injection guard ("'=x" → "=x"). */
  function unguard(s) {
    return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
  }

  /**
   * Rebuild plates + fields from a CSV in this tool's export format. Columns
   * are matched by header (order-tolerant); `*_color` columns make a field a
   * category (as does the legacy `group`), `*_unit` columns a number field
   * (D-28; a row's unit is converted into the field's unit, cells that aren't
   * numbers or can't be converted are skipped and counted in `rejected`).
   * Corner marks are kept from `prev` (matched by plate name, then by
   * position) because the CSV has no corner column.
   * @returns {{ ok: true, state, plates: number, wells: number, fields: number, rejected: number } | { ok: false, error: string }}
   */
  function importCsv(text, prev) {
    const rows = G('labtoolsParseCsv')(text, { skipEmptyLines: true })
      .filter((r) => r.some((c) => String(c).trim() !== ''));
    if (rows.length < 2) return { ok: false, error: 'The CSV has no data rows.' };
    const header = rows[0].map((h) => String(h).trim().toLowerCase());
    const idx = {};
    header.forEach((h, i) => { if (h && !hasOwn(idx, h)) idx[h] = i; });
    if (!hasOwn(idx, 'well')) return { ok: false, error: 'The CSV needs a "well" column.' };
    const colorCols = new Set(header.filter((h) => /_color$/.test(h)));
    // A `<key>_unit` column is derived only when `<key>` is a column too;
    // otherwise it is an ordinary field that happens to end in _unit.
    const isDerived = (h) => /_color$|_abbreviation$/.test(h) || (/_unit$/.test(h) && hasOwn(idx, h.replace(/_unit$/, '')));
    const fieldKeys = Object.keys(idx).filter((h) => CSV_STRUCTURAL.indexOf(h) === -1 && !isDerived(h));
    if (!fieldKeys.length) return { ok: false, error: 'The CSV has no field columns (e.g. group, sample, gene).' };

    const prevState = isObj(prev) ? prev : null;
    const prevField = (key) => (prevState ? (prevState.fields || []).find((f) => f.key === key) : null) || null;
    const state = defaultState();
    const firstCell = (key) => {
      for (let i = 1; i < rows.length; i++) {
        const v = hasOwn(idx, key) ? String(rows[i][idx[key]] == null ? '' : rows[i][idx[key]]).trim() : '';
        if (v) return v;
      }
      return '';
    };
    state.fields = fieldKeys.map((key) => {
      const pf = prevField(key);
      const name = pf ? pf.name : prettyFieldName(key);
      if (hasOwn(idx, key + '_unit')) {
        return { id: key, key, name, kind: 'number', unit: normalizeUnit(firstCell(key + '_unit')), scale: pf && pf.kind === 'number' && SCALES.indexOf(pf.scale) !== -1 ? pf.scale : 'auto' };
      }
      return { id: key, key, name, kind: colorCols.has(key + '_color') || key === 'group' ? 'category' : 'text' };
    });
    if (!state.fields.some((f) => f.kind === 'category')) {
      const firstNonNumber = state.fields.find((f) => f.kind !== 'number');
      if (firstNonNumber) firstNonNumber.kind = 'category';
      else return { ok: false, error: 'The CSV needs at least one column that is not a number (e.g. group).' };
    }
    state.categoriesByField = {};
    const lookup = {};
    for (const f of state.fields) {
      if (f.kind !== 'category') continue;
      state.categoriesByField[f.id] = [];
      lookup[f.id] = new Map();
    }
    let catSeq = 0;
    let rejected = 0;
    const plateMap = new Map();
    const getPlateFor = (name, type) => {
      const key = name || 'Plate 1';
      let p = plateMap.get(key);
      if (!p) {
        p = { id: 'p' + (plateMap.size + 1), name: key, plateType: isPlateType(type) ? type : '96', cutCorners: null, assignments: {} };
        plateMap.set(key, p);
      } else if (isPlateType(type)) {
        p.plateType = type;
      }
      return p;
    };
    const cell = (r, key) => (hasOwn(idx, key) ? unguard(String(r[idx[key]] == null ? '' : r[idx[key]]).trim()) : '');

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const well = G('labtoolsNormalizeWellId')(String(r[idx.well] == null ? '' : r[idx.well]).trim().toUpperCase());
      if (!well) continue;
      const plate = getPlateFor(cell(r, 'plate'), cell(r, 'plate_type'));
      for (const f of state.fields) {
        const raw = cell(r, f.key);
        if (!raw) continue;
        let value = raw;
        if (f.kind === 'number') {
          const rowUnit = cell(r, f.key + '_unit');
          const parsed = parseNumberInput(rowUnit && /^[+-]?[\d.,]+([eE][+-]?\d+)?$/.test(raw) ? raw + ' ' + rowUnit : raw, f.unit);
          if (!parsed.ok) { rejected += 1; continue; }
          value = parsed.value;
        } else if (f.kind === 'category') {
          value = lookup[f.id].get(raw);
          if (!value) {
            catSeq += 1;
            value = 'c' + catSeq;
            const list = state.categoriesByField[f.id];
            const colorCell = cell(r, f.key + '_color');
            const pf = prevField(f.key);
            const prevCat = pf ? cats(prevState, pf.id).find((c) => c.name === raw) : null;
            const color = isHexColor(colorCell) ? colorCell : (prevCat ? prevCat.color : paletteColor(list.length));
            list.push({ id: value, name: raw, color });
            lookup[f.id].set(raw, value);
          }
        }
        (plate.assignments[well] = plate.assignments[well] || {})[f.id] = value;
      }
    }

    const plates = Array.from(plateMap.values());
    if (!plates.length) return { ok: false, error: 'No wells found in the CSV.' };
    const prevPlates = prevState && Array.isArray(prevState.plates) ? prevState.plates : [];
    plates.forEach((p, i) => {
      trimPlate(p);
      const match = prevPlates.find((q) => q.name === p.name) || prevPlates[i] || null;
      p.cutCorners = match ? cleanCorners(match.cutCorners) : ['top-left'];
    });
    state.plates = plates;
    state.activePlateId = plates[0].id;
    state.colorFieldId = null;
    state.labelFieldId = null;
    state.activeFieldId = null;
    state.activeCatByField = {};
    normalizeState(state);
    return { ok: true, state, plates: plates.length, wells: totalAssigned(state), fields: state.fields.length, rejected };
  }

  // ── Print ────────────────────────────────────────────────────────────────

  /** Well table for the bench sheet: { columns: [field names], rows: [{ well, cells: [display values] }] }. */
  function wellTable(state, plate) {
    const ids = G('labtoolsSortWellIds')(Object.keys(plate.assignments || {}), 'row');
    // A number column carries its unit in the header ("Concentration (µM)") and bare numbers in the cells.
    const cellText = (f, v) => (f.kind === 'number' ? (typeof v === 'number' ? formatNumber(v) : '') : displayValue(state, f.id, v));
    return {
      columns: state.fields.map((f) => (f.kind === 'number' && f.unit ? f.name + ' (' + unitLabel(f.unit) + ')' : f.name)),
      rows: ids.map((id) => ({ well: id, cells: state.fields.map((f) => cellText(f, plate.assignments[id][f.id])) })),
    };
  }

  // ── Undo history ─────────────────────────────────────────────────────────

  /**
   * Snapshot-based undo/redo. push(snapshot, label) BEFORE a change; undo(current)
   * returns the previous entry and moves `current` onto the redo stack.
   */
  function createHistory(limit) {
    const max = Math.max(1, Math.floor(Number(limit) || HISTORY_LIMIT));
    let undoStack = [];
    let redoStack = [];
    return {
      push(snap, label) {
        undoStack.push({ snapshot: snap, label: str(label, '') });
        if (undoStack.length > max) undoStack.splice(0, undoStack.length - max);
        redoStack = [];
      },
      undo(current) {
        const e = undoStack.pop();
        if (!e) return null;
        redoStack.push({ snapshot: current, label: e.label });
        return e;
      },
      redo(current) {
        const e = redoStack.pop();
        if (!e) return null;
        undoStack.push({ snapshot: current, label: e.label });
        return e;
      },
      clear() { undoStack = []; redoStack = []; },
      get canUndo() { return undoStack.length > 0; },
      get canRedo() { return redoStack.length > 0; },
      get undoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; },
      get redoLabel() { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; },
      get size() { return undoStack.length; },
      get redoSize() { return redoStack.length; },
    };
  }

  root.mpCore = Object.freeze({
    PLATE_TYPES: Object.freeze(PLATE_TYPES.slice()),
    PLATE_REFERENCE_MM, PLATE_UI_MM, CORNERS, CSV_STRUCTURAL, HISTORY_LIMIT,
    BUILTIN_FIELDS, NUMBER_EXTRA_UNITS, SCALES, AUTO_LOG_RATIO, HEAT_STOPS,
    // geometry
    isPlateType, plateFormat, plateLabel, cornerWell, cornerLabel, cutSizePx, framePoints, labelMode, groupInitials,
    // state
    defaultState, normalizeState, getPlate, activePlate, getField, categoryFields, colorableFields, cats, getCat, resolveCat, wellValue,
    displayValue, colorForWell, heatOrColor, labelForWell, shortLabelForWell, assignedCount, totalAssigned, nextPlateName,
    // number fields (D-28)
    numberUnits, unitLabel, normalizeUnit, formatNumber, formatQuantity, parseNumberInput,
    numberValues, numberScale, scalePosition, scaleValueAt, heatColor, numberLegend,
    // contract + persistence
    serialize, fromPayload, toSession, fromSession, snapshot, restoreSnapshot,
    // wells
    assign, clearWells, copyWells, pasteWells, replicatePlan, replicate, seriesValues, seriesFill, orderWells, countOutside, trimPlate,
    // plates
    addPlate, duplicatePlate, removePlate, renamePlate, setPlateType, setCorner,
    // fields
    addField, renameField, deleteField, fieldUsage, uniqueFieldKey, prettyFieldName, setFieldUnit, setFieldScale,
    presetMatch, cleanPreset, presetFromField, addFieldFromPreset, upsertPreset, isBuiltinName,
    addCategory, renameCategory, setCategoryColor, deleteCategory, categoryUsage, legend, isHexColor,
    // csv + print
    csvRows, exportFileName, importCsv, wellTable,
    // history
    createHistory,
  });
})(typeof window !== 'undefined' ? window : globalThis);
