'use strict';

/**
 * Microplate Layout Planner — pure core (no DOM; loads in node:vm).
 *
 * Depends on (loaded before this file):
 *   labtools-plate.js   labtoolsPlateFormat, labtoolsWellId, labtoolsParseWellId,
 *                       labtoolsNormalizeWellId, labtoolsSortWellIds
 *   labtools-common.js  labtoolsParseCsv (CSV import)
 *   labtools-chart.js   LABTOOLS_PALETTE (category colors; optional)
 *
 * Publishes ONE global: `mpCore`.
 *
 * ── State shape ─────────────────────────────────────────────────────────────
 *   {
 *     plates: [{ id, name, plateType, cutCorners: string[], assignments: { [well]: { [fieldId]: value } } }],
 *     fields: [{ id, key, name, kind: 'category'|'text' }],
 *     categoriesByField: { [fieldId]: [{ id, name, color }] },
 *     activePlateId, colorFieldId, labelFieldId, activeFieldId,
 *     activeCatByField: { [fieldId]: categoryId|null },
 *   }
 * A category value is a category id ('c1'); a text value is a string. Field
 * `key` is the CSV column name (qPCR interop: group / sample / gene); `name` is
 * the editable display label. All state is plain JSON (undo snapshots,
 * autosave). Mutators change the state in place and report what they did.
 *
 * ── Workbench contract (plate-layout) ───────────────────────────────────────
 *   serialize(state) → { plates: [{ name, plateType, cutCorners, assignments }],
 *                        fields: [{ id, key, name, kind }], categoriesByField }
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
    return String(value);
  }

  function colorForWell(state, plate, wellId) {
    if (!state.colorFieldId) return '';
    const cat = resolveCat(state, state.colorFieldId, wellValue(plate, wellId, state.colorFieldId));
    return cat ? cat.color : '';
  }

  function labelForWell(state, plate, wellId) {
    if (!state.labelFieldId) return '';
    return displayValue(state, state.labelFieldId, wellValue(plate, wellId, state.labelFieldId));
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
    if (!color || color.kind !== 'category') state.colorFieldId = catFields.length ? catFields[0].id : null;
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
      fields: state.fields.map((f) => ({ id: f.id, key: f.key, name: f.name, kind: f.kind })),
      categoriesByField: clone(state.categoriesByField),
    };
  }

  function sanitizeFieldKey(name) {
    return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
  }

  /** CSV-safe unique key for a new field ('Dose (µM)' → 'dose_m'). */
  function uniqueFieldKey(fields, name) {
    let base = sanitizeFieldKey(name);
    // *_color / *_abbreviation columns carry derived data in the CSV — nudge them.
    if (/_color$|_abbreviation$/.test(base)) base += '_f';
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
        state.fields.push({ id, key, name: str(f.name, '') || prettyFieldName(key), kind: f.kind === 'category' ? 'category' : 'text' });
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

  function formatNumber(v) {
    if (!Number.isFinite(v)) return '';
    if (Number.isInteger(v)) return String(v);
    const rounded = Number(v.toPrecision(4));
    return String(rounded);
  }

  /**
   * Values for a series fill.
   * mode 'numbered': prefix + (start + i·step) + suffix → S1, S2, …
   * mode 'dilution': prefix + start / factor^i + suffix → 100, 50, 25, …
   * `repeat` repeats each value that many times (replicates).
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
        v = formatNumber(start / Math.pow(factor, g));
      } else {
        const step = Number.isFinite(Number(o.step)) && o.step !== '' ? Number(o.step) : 1;
        v = String(Number((start + g * step).toFixed(10)));
      }
      out.push(prefix + v + suffix);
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
   * @returns {{ wells: string[], values: string[], created: number }}
   */
  function seriesFill(state, plateId, wellIds, opts) {
    const o = opts || {};
    const plate = getPlate(state, plateId);
    const field = getField(state, o.fieldId);
    if (!plate || !field) return { wells: [], values: [], created: 0 };
    const wells = orderWells(wellList(plate, wellIds), o.direction);
    const values = seriesValues(o, wells.length);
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

  function addField(state, name, kind) {
    const label = str(name, '').trim() || 'Field';
    const field = { id: nextFieldId(state), key: uniqueFieldKey(state.fields, label), name: label, kind: kind === 'category' ? 'category' : 'text' };
    state.fields.push(field);
    if (field.kind === 'category') {
      state.categoriesByField[field.id] = [];
      state.activeCatByField[field.id] = null;
    }
    state.activeFieldId = field.id;
    normalizeState(state);
    return field;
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
   * <field keys…>, <category key>_color… — `plate` only with > 1 plate.
   */
  function csvRows(state) {
    const multi = state.plates.length > 1;
    const catFields = categoryFields(state);
    const header = ['plate_type'].concat(multi ? ['plate'] : [], ['row', 'column', 'well'],
      state.fields.map((f) => f.key), catFields.map((f) => f.key + '_color'));
    const rows = [header];
    for (const plate of state.plates) {
      const fmt = plateFormat(plate.plateType);
      for (let r = 0; r < fmt.rows; r++) {
        for (let c = 0; c < fmt.cols; c++) {
          const id = G('labtoolsWellId')(r, c);
          const rec = plate.assignments[id] || {};
          const vals = state.fields.map((f) => displayValue(state, f.id, rec[f.id]));
          const colors = catFields.map((f) => { const cat = resolveCat(state, f.id, rec[f.id]); return cat ? cat.color : ''; });
          rows.push([plate.plateType].concat(multi ? [plate.name] : [], [fmt.rowLabels[r], String(c + 1), id], vals, colors));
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
   * category (as does the legacy `group`). Corner marks are kept from `prev`
   * (matched by plate name, then by position) because the CSV has no corner column.
   * @returns {{ ok: true, state, plates: number, wells: number, fields: number } | { ok: false, error: string }}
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
    const fieldKeys = Object.keys(idx).filter((h) => CSV_STRUCTURAL.indexOf(h) === -1 && !/_color$|_abbreviation$/.test(h));
    if (!fieldKeys.length) return { ok: false, error: 'The CSV has no field columns (e.g. group, sample, gene).' };

    const prevState = isObj(prev) ? prev : null;
    const prevField = (key) => (prevState ? (prevState.fields || []).find((f) => f.key === key) : null) || null;
    const state = defaultState();
    state.fields = fieldKeys.map((key) => {
      const pf = prevField(key);
      return { id: key, key, name: pf ? pf.name : prettyFieldName(key), kind: colorCols.has(key + '_color') || key === 'group' ? 'category' : 'text' };
    });
    if (!state.fields.some((f) => f.kind === 'category')) state.fields[0].kind = 'category';
    state.categoriesByField = {};
    const lookup = {};
    for (const f of state.fields) {
      if (f.kind !== 'category') continue;
      state.categoriesByField[f.id] = [];
      lookup[f.id] = new Map();
    }
    let catSeq = 0;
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
        if (f.kind === 'category') {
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
    return { ok: true, state, plates: plates.length, wells: totalAssigned(state), fields: state.fields.length };
  }

  // ── Print ────────────────────────────────────────────────────────────────

  /** Well table for the bench sheet: { columns: [field names], rows: [{ well, cells: [display values] }] }. */
  function wellTable(state, plate) {
    const ids = G('labtoolsSortWellIds')(Object.keys(plate.assignments || {}), 'row');
    return {
      columns: state.fields.map((f) => f.name),
      rows: ids.map((id) => ({ well: id, cells: state.fields.map((f) => displayValue(state, f.id, plate.assignments[id][f.id])) })),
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
    // geometry
    isPlateType, plateFormat, plateLabel, cornerWell, cornerLabel, cutSizePx, framePoints, labelMode, groupInitials,
    // state
    defaultState, normalizeState, getPlate, activePlate, getField, categoryFields, cats, getCat, resolveCat, wellValue,
    displayValue, colorForWell, labelForWell, assignedCount, totalAssigned, nextPlateName,
    // contract + persistence
    serialize, fromPayload, toSession, fromSession, snapshot, restoreSnapshot,
    // wells
    assign, clearWells, copyWells, pasteWells, replicatePlan, replicate, seriesValues, seriesFill, orderWells, countOutside, trimPlate,
    // plates
    addPlate, duplicatePlate, removePlate, renamePlate, setPlateType, setCorner,
    // fields
    addField, renameField, deleteField, fieldUsage, uniqueFieldKey, prettyFieldName,
    addCategory, renameCategory, setCategoryColor, deleteCategory, categoryUsage, legend, isHexColor,
    // csv + print
    csvRows, exportFileName, importCsv, wellTable,
    // history
    createHistory,
  });
})(typeof window !== 'undefined' ? window : globalThis);
