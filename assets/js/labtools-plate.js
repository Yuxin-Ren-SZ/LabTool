'use strict';

/**
 * LabTools — shared microplate model and interaction (DESIGN-GUIDE §6.5).
 *
 * Plain script, no dependencies, no DOM access at load time (loads in node:vm).
 * Internals live in an IIFE; only the public labtools* / LABTOOLS_* names below
 * become globals. Rendering stays in each tool (DOM grid, SVG, canvas).
 *
 *   Geometry / ids (pure)
 *     LABTOOLS_PLATE_FORMATS            '6','12','24','48','96','384','1536' → { rows, cols }
 *     labtoolsPlateFormat(type)         → { type, rows, cols, rowLabels, colLabels, wellCount } | null
 *     labtoolsRowLabel(i)               → 'A'…'Z','AA'…'AF'
 *     labtoolsWellId(r, c)              → 'B12'
 *     labtoolsParseWellId(id, format?)  → { row, col } | null
 *     labtoolsNormalizeWellId(id, format?) → 'B12' | null
 *     labtoolsWellsInRect(a, b)         → row-major ids
 *     labtoolsSortWellIds(ids, order)
 *   Selection model (pure)
 *     labtoolsWellSelection({ format, onChange, isSelectable })
 *   DOM binder (pointer + touch + keyboard; HTML or SVG wells)
 *     labtoolsBindPlateSelection(container, { selection, … })
 *
 * ── Recommended markup (copy into tools) ─────────────────────────────────────
 * ONE tab stop: the container. The current well is `selection.focus`, exposed
 * with aria-activedescendant; DOM focus never moves into wells, so tools may
 * re-render wells freely. The binder maintains, on every well element:
 * aria-selected, aria-label (= well id when the well has no text, or
 * opts.wellLabel(id)), tabindex="-1" (if natively focusable), data-focus on the
 * current well; and on the container: tabindex="0" (if missing),
 * aria-activedescendant, data-modality="keyboard|pointer", data-drag during a
 * drag, touch-action, user-select:none, -webkit-touch-callout:none.
 *
 * DOM grid (CSS grid; `display: contents` rows keep the grid layout):
 *
 *   <div class="xx-plate" role="grid" aria-multiselectable="true" aria-label="96-well plate">
 *     <div role="row" class="xx-plate-row">
 *       <span role="presentation"></span>
 *       <div role="columnheader" data-col-header="0"><button type="button" tabindex="-1">1</button></div>
 *       …
 *     </div>
 *     <div role="row" class="xx-plate-row">
 *       <div role="rowheader" data-row-header="0"><button type="button" tabindex="-1">A</button></div>
 *       <div role="gridcell" data-well="A1">A1</div>
 *       …
 *     </div>
 *   </div>
 *   .xx-plate-row { display: contents; }
 *   .xx-plate[data-modality="keyboard"]:focus [data-focus] { outline: 2px solid var(--focus); }
 *
 * SVG:
 *
 *   <svg class="xx-plate" role="grid" aria-multiselectable="true" aria-label="96-well plate" viewBox="…">
 *     <g role="row">
 *       <text role="columnheader" data-col-header="0" x="…" y="…">1</text>
 *       …
 *     </g>
 *     <g role="row">
 *       <text role="rowheader" data-row-header="0" x="…" y="…">A</text>
 *       <circle role="gridcell" data-well="A1" cx="…" cy="…" r="…"/>
 *       …
 *     </g>
 *   </svg>
 *   .xx-plate[data-modality="keyboard"]:focus [data-focus] { stroke: var(--focus); stroke-width: 3; }
 *
 * Rules: render INSIDE the bound container (never replace it); react to
 * selection changes only in `onChange` (cheap) / `onGestureEnd` (heavy work);
 * use `onActivate` for "open this well" — never per-well click listeners
 * (pointer capture retargets clicks to the container).
 */
(function (root) {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  /** @typedef {{ row: number, col: number }} LabtoolsWellPos  0-based indices */
  /**
   * @typedef {Object} LabtoolsPlateFormat
   * @property {string} type        '96', '384', … or 'RxC' for a custom geometry
   * @property {number} rows
   * @property {number} cols
   * @property {string[]} rowLabels  ['A', 'B', …]
   * @property {string[]} colLabels  ['1', '2', …]
   * @property {number} wellCount
   */
  /**
   * @typedef {Object} LabtoolsSelectionEvent
   * @property {string[]} values           selected ids, row-major
   * @property {string|null} anchor
   * @property {string|null} focus
   * @property {'click'|'toggle'|'rect'|'drag'|'header'|'keyboard'|'api'} source
   * @property {boolean} additive          gesture adds to / subtracts from the previous selection
   * @property {boolean} dragging          a pointer drag is in progress
   * @property {boolean} selectionChanged
   * @property {boolean} focusChanged
   * @property {object} selection          the selection model
   */

  /**
   * Standard plate formats keyed by well count.
   * @type {Readonly<Record<string, Readonly<{rows: number, cols: number}>>>}
   */
  const LABTOOLS_PLATE_FORMATS = Object.freeze({
    '6': Object.freeze({ rows: 2, cols: 3 }),
    '12': Object.freeze({ rows: 3, cols: 4 }),
    '24': Object.freeze({ rows: 4, cols: 6 }),
    '48': Object.freeze({ rows: 6, cols: 8 }),
    '96': Object.freeze({ rows: 8, cols: 12 }),
    '384': Object.freeze({ rows: 16, cols: 24 }),
    '1536': Object.freeze({ rows: 32, cols: 48 }),
  });

  const isIndex = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;

  /**
   * Resolve a plate format.
   *
   * @param {string|number|{rows:number, cols:number}} type
   *   A key of LABTOOLS_PLATE_FORMATS ('96' or 96), or `{ rows, cols }` for a
   *   custom geometry (e.g. a qPCR plate with extra rows). A custom geometry
   *   matching a standard one reports the standard type ('96'), else 'RxC'.
   * @returns {LabtoolsPlateFormat|null} a fresh object, or null when unresolvable
   */
  function labtoolsPlateFormat(type) {
    let rows;
    let cols;
    let key = null;
    if (type && typeof type === 'object') {
      rows = Number(type.rows);
      cols = Number(type.cols);
      if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) return null;
      for (const k of Object.keys(LABTOOLS_PLATE_FORMATS)) {
        const f = LABTOOLS_PLATE_FORMATS[k];
        if (f.rows === rows && f.cols === cols) { key = k; break; }
      }
      if (!key) key = rows + 'x' + cols;
    } else {
      key = String(type == null ? '' : type).trim();
      const f = Object.prototype.hasOwnProperty.call(LABTOOLS_PLATE_FORMATS, key) ? LABTOOLS_PLATE_FORMATS[key] : null;
      if (!f) return null;
      rows = f.rows;
      cols = f.cols;
    }
    const rowLabels = [];
    const colLabels = [];
    for (let r = 0; r < rows; r++) rowLabels.push(labtoolsRowLabel(r));
    for (let c = 0; c < cols; c++) colLabels.push(String(c + 1));
    return { type: key, rows, cols, rowLabels, colLabels, wellCount: rows * cols };
  }

  /**
   * Row label for a 0-based row index: 0 → 'A', 25 → 'Z', 26 → 'AA', 31 → 'AF'
   * (bijective base-26, like spreadsheet columns).
   *
   * @param {number} rowIndex
   * @returns {string} '' for a negative / non-integer index
   */
  function labtoolsRowLabel(rowIndex) {
    if (!isIndex(rowIndex)) return '';
    let label = '';
    let n = rowIndex;
    do {
      label = String.fromCharCode(65 + (n % 26)) + label;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return label;
  }

  /**
   * Canonical well id for 0-based indices: (1, 11) → 'B12'.
   *
   * @param {number} rowIndex
   * @param {number} colIndex
   * @returns {string} '' for invalid indices
   */
  function labtoolsWellId(rowIndex, colIndex) {
    if (!isIndex(rowIndex) || !isIndex(colIndex)) return '';
    return labtoolsRowLabel(rowIndex) + (colIndex + 1);
  }

  /** Accepts an already-resolved format object without re-resolving. */
  function resolveFormat(format) {
    if (format && typeof format === 'object' && Number.isInteger(format.rows) && Number.isInteger(format.cols)
        && format.rows > 0 && format.cols > 0) {
      return format;
    }
    return labtoolsPlateFormat(format);
  }

  /**
   * Parse a well id. Case-insensitive, tolerates surrounding whitespace and
   * zero-padded columns: 'B12', 'b12', 'B012', ' b012 ' → { row: 1, col: 11 }.
   *
   * @param {string} id
   * @param {string|number|{rows:number, cols:number}} [format]  OPTIONAL bounds
   *   check: ids outside the plate ('I1' or 'A13' on a 96) are rejected. A format
   *   that cannot be resolved rejects every id.
   * @returns {LabtoolsWellPos|null}
   */
  function labtoolsParseWellId(id, format) {
    if (typeof id !== 'string') return null;
    const m = /^\s*([A-Za-z]{1,3})0*(\d{1,5})\s*$/.exec(id);
    if (!m) return null;
    const letters = m[1].toUpperCase();
    let row = 0;
    for (let i = 0; i < letters.length; i++) row = row * 26 + (letters.charCodeAt(i) - 64);
    row -= 1;
    const col = parseInt(m[2], 10) - 1;
    if (row < 0 || col < 0) return null;
    if (format !== undefined && format !== null) {
      const f = resolveFormat(format);
      if (!f || row >= f.rows || col >= f.cols) return null;
    }
    return { row, col };
  }

  /**
   * Normalize a well id: 'b012' → 'B12'.
   *
   * @param {string} id
   * @param {string|number|{rows:number, cols:number}} [format]  optional bounds check
   * @returns {string|null}
   */
  function labtoolsNormalizeWellId(id, format) {
    const p = labtoolsParseWellId(id, format);
    return p ? labtoolsWellId(p.row, p.col) : null;
  }

  function toPos(x) {
    if (typeof x === 'string') return labtoolsParseWellId(x);
    if (x && typeof x === 'object' && isIndex(x.row) && isIndex(x.col)) return { row: x.row, col: x.col };
    return null;
  }

  /**
   * All wells in the rectangle spanned by two corners (either order), row-major.
   *
   * @param {string|LabtoolsWellPos} a
   * @param {string|LabtoolsWellPos} b
   * @returns {string[]} [] when either corner is invalid
   */
  function labtoolsWellsInRect(a, b) {
    const pa = toPos(a);
    const pb = toPos(b);
    if (!pa || !pb) return [];
    const out = [];
    for (let r = Math.min(pa.row, pb.row); r <= Math.max(pa.row, pb.row); r++) {
      for (let c = Math.min(pa.col, pb.col); c <= Math.max(pa.col, pb.col); c++) out.push(labtoolsWellId(r, c));
    }
    return out;
  }

  /**
   * Sort well ids by plate position. Returns a new array of the ORIGINAL strings
   * (not normalized); unparseable ids keep their relative order at the end.
   *
   * @param {Iterable<string>} ids
   * @param {'row'|'col'} [order='row']  'row' → A1, A2, …, B1; 'col' → A1, B1, …, A2
   * @returns {string[]}
   */
  function labtoolsSortWellIds(ids, order) {
    const byCol = order === 'col';
    const list = ids == null ? [] : Array.from(ids);
    const keyed = list.map((id, i) => ({ id, i, p: labtoolsParseWellId(id) }));
    keyed.sort((x, y) => {
      if (!x.p || !y.p) return (x.p ? 0 : 1) - (y.p ? 0 : 1) || x.i - y.i;
      const d = byCol ? (x.p.col - y.p.col) || (x.p.row - y.p.row) : (x.p.row - y.p.row) || (x.p.col - y.p.col);
      return d || x.i - y.i;
    });
    return keyed.map((k) => k.id);
  }

  /** Human summary of a selection for the live region. */
  function describeSelection(values) {
    if (!values.length) return 'No wells selected';
    if (values.length === 1) return values[0] + ' selected';
    let r0 = Infinity; let r1 = -1; let c0 = Infinity; let c1 = -1;
    for (const id of values) {
      const p = labtoolsParseWellId(id);
      if (!p) continue;
      r0 = Math.min(r0, p.row); r1 = Math.max(r1, p.row);
      c0 = Math.min(c0, p.col); c1 = Math.max(c1, p.col);
    }
    const isRect = (r1 - r0 + 1) * (c1 - c0 + 1) === values.length;
    return values.length + ' wells selected' + (isRect ? ', ' + labtoolsWellId(r0, c0) + '–' + labtoolsWellId(r1, c1) : '');
  }

  /**
   * Pure selection model with spreadsheet-style anchor/focus semantics.
   *
   * - `anchor` = fixed corner for shift-extension; `focus` = current well
   *   (keyboard cursor / last clicked).
   * - Ids are normalized ('b012' → 'B12'); ids outside the format or rejected
   *   by `isSelectable` are silently ignored.
   * - `onChange(values, event)` fires exactly once per mutating call whose
   *   selected SET changed (no-ops and cursor-only moves are silent). The event
   *   carries gesture context ({ source, additive, dragging }, see
   *   LabtoolsSelectionEvent); calls made directly by tool code report
   *   source 'api'.
   * - Re-entrancy safe: if onChange mutates the selection, subscribers only
   *   receive the newest event (a generation counter drops the stale one).
   *
   * @param {Object} [opts]
   * @param {string|number|{rows:number, cols:number}} [opts.format='96']
   * @param {(values: string[], event: LabtoolsSelectionEvent) => void} [opts.onChange]
   * @param {(id: string) => boolean} [opts.isSelectable]  e.g. only wells with
   *   data (qPCR). The cursor may still move onto non-selectable wells.
   */
  function labtoolsWellSelection(opts) {
    const o = opts || {};
    let format = labtoolsPlateFormat(o.format == null ? '96' : o.format) || labtoolsPlateFormat('96');
    const onChange = typeof o.onChange === 'function' ? o.onChange : null;
    const selectableFn = typeof o.isSelectable === 'function' ? o.isSelectable : null;
    const listeners = new Set();
    const ctxStack = [];
    let generation = 0;
    let selected = new Set();
    let anchor = null;
    let focus = null;
    let cache = null;

    const norm = (id) => labtoolsNormalizeWellId(id, format);
    const normPos = (x) => {
      const p = toPos(x);
      return p && p.row < format.rows && p.col < format.cols ? p : null;
    };
    const canSelect = (id) => !selectableFn || !!selectableFn(id);
    const toList = (ids) => {
      if (ids == null) return [];
      if (typeof ids === 'string') return [ids];
      try { return Array.from(ids); } catch (_) { return []; }
    };
    const cleanIds = (ids) => {
      const out = [];
      for (const raw of toList(ids)) {
        const id = norm(raw);
        if (id && canSelect(id)) out.push(id);
      }
      return out;
    };
    const sameSet = (a, b) => {
      if (a.size !== b.size) return false;
      for (const x of a) if (!b.has(x)) return false;
      return true;
    };
    const rowIds = (r) => { const out = []; for (let c = 0; c < format.cols; c++) out.push(labtoolsWellId(r, c)); return out; };
    const colIds = (c) => { const out = []; for (let r = 0; r < format.rows; r++) out.push(labtoolsWellId(r, c)); return out; };
    const validRow = (r) => isIndex(r) && r < format.rows;
    const validCol = (c) => isIndex(c) && c < format.cols;

    function commit(nextSet, nextAnchor, nextFocus) {
      const selChanged = !sameSet(selected, nextSet);
      const focusChanged = nextAnchor !== anchor || nextFocus !== focus;
      if (!selChanged && !focusChanged) return;
      if (selChanged) { selected = nextSet; cache = null; }
      anchor = nextAnchor;
      focus = nextFocus;
      const gen = ++generation;
      const c = ctxStack.length ? ctxStack[ctxStack.length - 1] : null;
      const evt = {
        values: api.values(), anchor, focus,
        source: c ? c.source : 'api', additive: c ? c.additive : false, dragging: c ? c.dragging : false,
        selectionChanged: selChanged, focusChanged, selection: api,
      };
      if (selChanged && onChange) onChange(evt.values.slice(), evt);
      for (const fn of Array.from(listeners)) {
        if (gen !== generation) return;   // a nested mutation already dispatched newer state
        fn(evt);
      }
    }

    // Cursor target for a (dRow, dCol) step, clamped; first press lands on anchor/first selected/A1.
    function stepTarget(dRow, dCol) {
      const dr = Number(dRow) || 0;
      const dc = Number(dCol) || 0;
      const cur = focus ? labtoolsParseWellId(focus) : null;
      if (!cur) return { pos: labtoolsParseWellId(anchor || api.values()[0] || 'A1'), cur: null };
      return {
        pos: {
          row: Math.min(format.rows - 1, Math.max(0, cur.row + dr)),
          col: Math.min(format.cols - 1, Math.max(0, cur.col + dc)),
        },
        cur,
      };
    }

    const api = {
      /** Resolved plate format. */
      get format() { return format; },
      /** Number of selected wells. */
      get size() { return selected.size; },
      /** Fixed corner for shift-extension (well id) or null. */
      get anchor() { return anchor; },
      /** Current well (keyboard cursor) or null. */
      get focus() { return focus; },

      /** @param {string} id @returns {boolean} */
      has(id) {
        const n = norm(id);
        return !!n && selected.has(n);
      },

      /** Selected ids as a new array sorted by position. @param {'row'|'col'} [order='row'] */
      values(order) {
        if (order === 'col') return labtoolsSortWellIds(selected, 'col');
        if (!cache) cache = labtoolsSortWellIds(selected, 'row');
        return cache.slice();
      },

      /** Is this well allowed in the selection (format bounds + isSelectable)? */
      isSelectable(id) {
        const n = norm(id);
        return !!n && canSelect(n);
      },

      /**
       * Replace the selection. Anchor/focus are kept unless given (null clears;
       * an invalid id is ignored and keeps the current value).
       * @param {Iterable<string>|string} ids
       * @param {{anchor?: string|null, focus?: string|null}} [setOpts]
       */
      set(ids, setOpts) {
        const so = setOpts || {};
        const pick = (v, cur) => (v === undefined ? cur : v === null ? null : (norm(v) || cur));
        commit(new Set(cleanIds(ids)), pick(so.anchor, anchor), pick(so.focus, focus));
      },

      /** Click semantics: select only `id`, anchor = focus = id. */
      select(id) {
        const n = norm(id);
        if (!n) return;
        commit(new Set(canSelect(n) ? [n] : []), n, n);
      },

      /** Add ids (anchor/focus unchanged). */
      add(ids) {
        const next = new Set(selected);
        for (const id of cleanIds(ids)) next.add(id);
        commit(next, anchor, focus);
      },

      /** Remove ids (anchor/focus unchanged). */
      remove(ids) {
        const next = new Set(selected);
        for (const raw of toList(ids)) {
          const id = norm(raw);
          if (id) next.delete(id);
        }
        commit(next, anchor, focus);
      },

      /** Ctrl/Cmd-click semantics: flip one well; anchor = focus = id. */
      toggle(id) {
        const n = norm(id);
        if (!n) return;
        const next = new Set(selected);
        if (next.has(n)) next.delete(n);
        else if (canSelect(n)) next.add(n);
        commit(next, n, n);
      },

      /** Empty the selection (anchor/focus kept so the keyboard cursor stays). */
      clear() { commit(new Set(), anchor, focus); },

      /** Select every selectable well (anchor/focus unchanged). */
      selectAll() {
        const all = [];
        for (let r = 0; r < format.rows; r++) for (let c = 0; c < format.cols; c++) all.push(labtoolsWellId(r, c));
        commit(new Set(all.filter(canSelect)), anchor, focus);
      },

      /** Select row r (replace, or add when additive). anchor = focus = first well of the row. */
      selectRow(r, additive) {
        if (!validRow(r)) return;
        const next = additive ? new Set(selected) : new Set();
        for (const id of rowIds(r)) if (canSelect(id)) next.add(id);
        const first = labtoolsWellId(r, 0);
        commit(next, first, first);
      },

      /** Select column c (replace, or add when additive). anchor = focus = top well of the column. */
      selectCol(c, additive) {
        if (!validCol(c)) return;
        const next = additive ? new Set(selected) : new Set();
        for (const id of colIds(c)) if (canSelect(id)) next.add(id);
        const first = labtoolsWellId(0, c);
        commit(next, first, first);
      },

      /** Add row r, or remove it when every selectable well in it is already selected. */
      toggleRow(r) {
        if (!validRow(r)) return;
        const ids = rowIds(r).filter(canSelect);
        const next = new Set(selected);
        const all = ids.length > 0 && ids.every((id) => next.has(id));
        for (const id of ids) { if (all) next.delete(id); else next.add(id); }
        const first = labtoolsWellId(r, 0);
        commit(next, first, first);
      },

      /** Add column c, or remove it when every selectable well in it is already selected. */
      toggleCol(c) {
        if (!validCol(c)) return;
        const ids = colIds(c).filter(canSelect);
        const next = new Set(selected);
        const all = ids.length > 0 && ids.every((id) => next.has(id));
        for (const id of ids) { if (all) next.delete(id); else next.add(id); }
        const first = labtoolsWellId(0, c);
        commit(next, first, first);
      },

      /**
       * Rectangle a…b (replace, or add when additive). anchor = a, focus = b.
       * @param {string|LabtoolsWellPos} a
       * @param {string|LabtoolsWellPos} b
       * @param {boolean} [additive=false]
       */
      selectRect(a, b, additive) {
        const pa = normPos(a);
        const pb = normPos(b);
        if (!pa || !pb) return;
        const next = additive ? new Set(selected) : new Set();
        for (const id of labtoolsWellsInRect(pa, pb)) if (canSelect(id)) next.add(id);
        commit(next, labtoolsWellId(pa.row, pa.col), labtoolsWellId(pb.row, pb.col));
      },

      /**
       * Keyboard navigation: move the cursor by (dRow, dCol), clamped.
       * extend=false → selection = the new focus well (anchor = focus);
       * extend=true (shift) → selection = rectangle anchor…focus.
       * With no focus yet the cursor first lands on the anchor, the first
       * selected well or A1 (delta not applied). Large deltas jump to the edge.
       * @returns {string|null} the new focus id
       */
      moveFocus(dRow, dCol, extend) {
        const t = stepTarget(dRow, dCol);
        const f = labtoolsWellId(t.pos.row, t.pos.col);
        if (extend) {
          const a = anchor || (t.cur ? labtoolsWellId(t.cur.row, t.cur.col) : f);
          commit(new Set(labtoolsWellsInRect(a, f).filter(canSelect)), a, f);
        } else {
          commit(new Set(canSelect(f) ? [f] : []), f, f);
        }
        return focus;
      },

      /**
       * Move the cursor WITHOUT changing the selection (Ctrl/Cmd+arrows), so
       * keyboard users can build scattered selections with Space. anchor = focus.
       * @returns {string|null} the new focus id
       */
      moveCursor(dRow, dCol) {
        const t = stepTarget(dRow, dCol);
        const f = labtoolsWellId(t.pos.row, t.pos.col);
        commit(selected, f, f);
        return focus;
      },

      /**
       * Move the cursor without changing the selection. Also moves the anchor
       * unless keepAnchor (the anchor is always set when it was null).
       * @param {string|null} id
       * @param {{keepAnchor?: boolean}} [focusOpts]
       */
      setFocus(id, focusOpts) {
        const keep = !!(focusOpts && focusOpts.keepAnchor);
        const n = id == null ? null : norm(id);
        if (id != null && !n) return;
        commit(selected, keep && anchor ? anchor : n, n);
      },

      /** Switch plate format; drops ids / anchor / focus outside the new plate. */
      setFormat(nextFormat) {
        const f = labtoolsPlateFormat(nextFormat);
        if (!f) return;
        format = f;
        cache = null;
        const keep = new Set();
        for (const id of selected) if (labtoolsParseWellId(id, f) && canSelect(id)) keep.add(id);
        commit(keep, anchor && labtoolsParseWellId(anchor, f) ? anchor : null,
          focus && labtoolsParseWellId(focus, f) ? focus : null);
      },

      /**
       * Run fn with a gesture context; mutations inside report it in their
       * events. Used by the DOM binder; nestable.
       * @param {{source?: string, additive?: boolean, dragging?: boolean}} ctx
       * @param {() => any} fn
       */
      withContext(ctx, fn) {
        const c = ctx || {};
        ctxStack.push({ source: typeof c.source === 'string' ? c.source : 'api', additive: !!c.additive, dragging: !!c.dragging });
        try { return typeof fn === 'function' ? fn() : undefined; } finally { ctxStack.pop(); }
      },

      /**
       * Low-level change feed (used by the binder). Fires after onChange, also
       * for focus/anchor-only changes, with the same LabtoolsSelectionEvent.
       * @returns {() => void} unsubscribe
       */
      subscribe(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    return api;
  }

  /**
   * Bind pointer, touch and keyboard selection to a rendered plate (HTML or SVG
   * wells). The tool keeps rendering; it re-renders from the selection's
   * onChange. The container must persist across re-renders. One selection per
   * container; multi-plate views bind each plate's wrapper separately.
   *
   * Mouse: click = select one (anchor); shift-click = rectangle from the anchor
   * (ctrl/cmd+shift adds it); ctrl/cmd-click (no movement) = toggle; alt-click =
   * deselect one; drag (≥ 3 px) = replace with rectangle ('rect') or path
   * ('paint'); ctrl/cmd-drag = add; alt/option-drag = subtract. Two presses on
   * one well within 450 ms = onActivate. Headers: click = row/column;
   * ctrl/cmd = toggle it; alt = remove it; shift = range from the anchor;
   * dragging across headers = range of rows/columns. Dragging past the wells
   * snaps to the nearest row/column and auto-scrolls the nearest scrollable
   * ancestor. The container gets data-drag="replace|add|subtract" while dragging.
   *
   * Touch/pen: touchDrag 'longpress' (default) keeps native scroll and pinch on
   * the plate — a tap selects (or toggles, touchTapMode 'toggle'), hold ~280 ms
   * then move to drag-select. touchDrag 'immediate' drags after 8 px
   * (touch-action:none, no scrolling on the plate). pointercancel restores the
   * selection from before the gesture.
   *
   * Keyboard (container focused): arrows move + select; shift+arrows extend;
   * ctrl/cmd+arrows move the cursor only; Space toggles the cursor well;
   * shift+Space selects its row, ctrl/cmd+Space its column; Home/End = row
   * ends, ctrl/cmd+Home/End = plate corners; PageUp/PageDown = one visible page
   * (8 rows when the plate fits); ctrl/cmd+A = all; Escape clears; Enter =
   * onActivate (or toggle). Alt combos are never handled. Handled keys call
   * preventDefault (document-level shortcuts can check event.defaultPrevented).
   *
   * @param {Element} container  persistent element containing the wells (HTML or SVG)
   * @param {Object} opts
   * @param {ReturnType<typeof labtoolsWellSelection>} opts.selection
   * @param {(el: Element, point: {clientX: number, clientY: number}|null) => (string|null)} [opts.wellFromTarget]
   *   Map a target (or the element under a dragging pointer) to a well id.
   *   Default: closest `[data-well]`. `point` allows coordinate hit-testing
   *   (null for keyboard/focus events).
   * @param {(el: Element) => (number|null)} [opts.rowFromTarget]  default: closest `[data-row-header]` (0-based)
   * @param {(el: Element) => (number|null)} [opts.colFromTarget]  default: closest `[data-col-header]` (0-based)
   * @param {(id: string) => (Element|null)} [opts.wellElement]  id → element (default `[data-well="B12"]`)
   * @param {(id: string) => string} [opts.wellLabel]  accessible name per well, e.g. 'B3, S1, Cq 24.1'
   * @param {(id: string) => void} [opts.onActivate]  Enter / double-click on a well
   * @param {(id: string|null) => void} [opts.onFocus]  cursor moved
   * @param {(values: string[], info: {source: string, additive: boolean}) => void} [opts.onGestureEnd]
   *   once per completed pointer gesture / keystroke that changed the selection
   * @param {'rect'|'paint'} [opts.dragMode='rect']
   * @param {'longpress'|'immediate'} [opts.touchDrag='longpress']
   * @param {'replace'|'toggle'} [opts.touchTapMode='replace']
   * @param {number} [opts.longPressMs=280]
   * @param {boolean} [opts.autoScroll=true]
   * @param {boolean} [opts.announce=true]  polite live region summarising each gesture
   * @returns {{ destroy(): void, setOptions(patch: object): void,
   *   focusWell(id: string, o?: {scroll?: boolean}): void, refresh(): void,
   *   readonly focus: string|null }}
   */
  function labtoolsBindPlateSelection(container, opts) {
    const o = Object.assign({}, opts || {});
    const sel = o.selection;
    const noop = { destroy() {}, setOptions() {}, focusWell() {}, refresh() {}, get focus() { return null; } };
    if (!container || container.nodeType !== 1 || !sel || typeof sel.subscribe !== 'function' || typeof sel.withContext !== 'function') {
      if (typeof console !== 'undefined') console.error('labtoolsBindPlateSelection: a container element and a labtoolsWellSelection are required');
      return noop;
    }
    const doc = container.ownerDocument || document;
    const view = doc.defaultView || window;
    const raf = (fn) => (view.requestAnimationFrame ? view.requestAnimationFrame(fn) : view.setTimeout(fn, 16));
    const caf = (h) => (view.cancelAnimationFrame ? view.cancelAnimationFrame(h) : view.clearTimeout(h));
    const TOUCH_SLOP = 8;
    const MOUSE_SLOP = 3;
    const bindId = 'lt-plate-' + (labtoolsBindPlateSelection._seq = (labtoolsBindPlateSelection._seq || 0) + 1);

    const settings = {};
    function readSettings() {
      settings.dragMode = o.dragMode === 'paint' ? 'paint' : 'rect';
      settings.touchDrag = o.touchDrag === 'immediate' ? 'immediate' : 'longpress';
      settings.touchTapMode = o.touchTapMode === 'toggle' ? 'toggle' : 'replace';
      settings.longPressMs = Number(o.longPressMs) > 0 ? Number(o.longPressMs) : 280;
      settings.autoScroll = o.autoScroll !== false;
      settings.announce = o.announce !== false;
    }
    readSettings();

    const isEl = (el) => !!el && el.nodeType === 1;
    const inside = (el) => isEl(el) && (el === container || container.contains(el));
    const isInt = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
    const cssEscape = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'));
    const closestIn = (el, selector) => {
      if (!isEl(el) || typeof el.closest !== 'function') return null;
      const hit = el.closest(selector);
      return hit && inside(hit) ? hit : null;
    };
    const headerIndex = (el, attr) => {
      const hit = closestIn(el, '[' + attr + ']');
      if (!hit) return null;
      const n = Number(hit.getAttribute(attr));
      return Number.isInteger(n) && n >= 0 ? n : null;
    };
    const wellFromTargetRaw = (el, point) => (typeof o.wellFromTarget === 'function'
      ? o.wellFromTarget(el, point)
      : (() => { const hit = closestIn(el, '[data-well]'); return hit ? hit.getAttribute('data-well') : null; })());
    const rowAt = (el) => {
      if (!inside(el)) return null;
      const r = typeof o.rowFromTarget === 'function' ? o.rowFromTarget(el) : headerIndex(el, 'data-row-header');
      return isInt(r) && r < sel.format.rows ? r : null;
    };
    const colAt = (el) => {
      if (!inside(el)) return null;
      const c = typeof o.colFromTarget === 'function' ? o.colFromTarget(el) : headerIndex(el, 'data-col-header');
      return isInt(c) && c < sel.format.cols ? c : null;
    };
    const wellAt = (el, point) => {
      if (!inside(el)) return null;
      const raw = wellFromTargetRaw(el, point || null);
      return raw == null ? null : labtoolsNormalizeWellId(String(raw), sel.format);
    };
    const run = (ctx, fn) => sel.withContext(ctx, fn);
    const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

    // ── well element lookup (cached map, rebuilt after re-renders) ──
    let wellCache = null;
    function wellMap() {
      if (wellCache) return wellCache;
      const map = new Map();
      if (typeof o.wellElement === 'function') {
        const f = sel.format;
        for (let r = 0; r < f.rows; r++) {
          for (let c = 0; c < f.cols; c++) {
            const id = labtoolsWellId(r, c);
            const el = o.wellElement(id);
            if (isEl(el)) map.set(id, el);
          }
        }
      } else {
        container.querySelectorAll('[data-well]').forEach((el) => {
          const id = labtoolsNormalizeWellId(el.getAttribute('data-well'), sel.format);
          if (id && !map.has(id)) map.set(id, el);
        });
      }
      wellCache = map;
      return map;
    }
    function elFor(id) {
      if (!id) return null;
      if (typeof o.wellElement === 'function') return o.wellElement(id) || null;
      let el = wellMap().get(id);
      if (el && !el.isConnected) { wellCache = null; el = wellMap().get(id); }
      if (!el && wellCache && wellCache.size === 0) { wellCache = null; el = wellMap().get(id); }
      return el || null;
    }

    // ── container setup (restored on destroy) ──
    const saved = {
      touchAction: container.style ? container.style.touchAction : '',
      userSelect: container.style ? container.style.getPropertyValue('user-select') : '',
      webkitUserSelect: container.style ? container.style.getPropertyValue('-webkit-user-select') : '',
      callout: container.style ? container.style.getPropertyValue('-webkit-touch-callout') : '',
      hadTabindex: container.hasAttribute('tabindex'),
    };
    function applyContainerStyle() {
      if (!container.style) return;
      container.style.touchAction = settings.touchDrag === 'immediate' ? 'none' : 'pan-x pan-y pinch-zoom';
      container.style.setProperty('user-select', 'none');
      container.style.setProperty('-webkit-user-select', 'none');
      container.style.setProperty('-webkit-touch-callout', 'none');
    }
    applyContainerStyle();
    if (!saved.hadTabindex) container.setAttribute('tabindex', '0');

    let destroyed = false;
    let warnedDetached = false;
    function checkConnected() {
      if (!destroyed && !warnedDetached && !container.isConnected) {
        warnedDetached = true;
        if (typeof console !== 'undefined') {
          console.warn('labtoolsBindPlateSelection: the plate container was removed from the document while bound. ' +
            'Render inside the container instead of replacing it, or destroy() and bind the new element.');
        }
      }
    }

    // ── ARIA on wells (aria-selected, aria-label, tabindex=-1) ──
    const labeledByUs = new WeakSet();
    const tabindexSaved = new WeakMap();
    let ariaShown = new Set();
    function syncWell(el, id, isSelected) {
      const want = isSelected ? 'true' : 'false';
      if (el.getAttribute('aria-selected') !== want) el.setAttribute('aria-selected', want);
      const label = typeof o.wellLabel === 'function' ? o.wellLabel(id) : null;
      if (label != null && String(label) !== '') {
        if (el.getAttribute('aria-label') !== String(label)) el.setAttribute('aria-label', String(label));
        labeledByUs.add(el);
      } else if (labeledByUs.has(el)) {
        if (el.getAttribute('aria-label') !== id) el.setAttribute('aria-label', id);
      } else if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !(el.textContent || '').trim()) {
        el.setAttribute('aria-label', id);
        labeledByUs.add(el);
      }
      if (el !== container && el.tabIndex >= 0 && el.getAttribute('tabindex') !== '-1') {
        if (!tabindexSaved.has(el)) tabindexSaved.set(el, el.getAttribute('tabindex'));
        el.setAttribute('tabindex', '-1');
      }
    }
    function fullSync() {
      if (destroyed) return;
      wellCache = null;
      const on = new Set(sel.values());
      for (const [id, el] of wellMap()) syncWell(el, id, on.has(id));
      ariaShown = on;
    }
    function diffSync(values) {
      const on = new Set(values);
      for (const id of ariaShown) if (!on.has(id)) { const el = elFor(id); if (el) syncWell(el, id, false); }
      for (const id of on) if (!ariaShown.has(id)) { const el = elFor(id); if (el) syncWell(el, id, true); }
      ariaShown = on;
    }

    // ── focus marker (data-focus + aria-activedescendant) ──
    let markedEl = null;
    function applyFocusMarker() {
      if (destroyed) return;
      const id = sel.focus;
      const el = id ? elFor(id) : null;
      if (markedEl && markedEl !== el) markedEl.removeAttribute('data-focus');
      if (el) {
        if (!el.hasAttribute('data-focus')) el.setAttribute('data-focus', '');
        if (!el.id) el.id = bindId + '-' + id;
      }
      markedEl = el;
      if (el && el.id) container.setAttribute('aria-activedescendant', el.id);
      else container.removeAttribute('aria-activedescendant');
    }

    // ── live region ──
    let live = null;
    function announce(msg) {
      if (!settings.announce || !msg || destroyed) return;
      if (!live && doc.body) {
        live = doc.createElement('div');
        live.setAttribute('role', 'status');
        live.setAttribute('aria-live', 'polite');
        live.setAttribute('aria-atomic', 'true');
        live.setAttribute('data-lt-plate-live', bindId);
        live.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;' +
          'clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;';
        doc.body.appendChild(live);
      }
      if (live) live.textContent = live.textContent === msg ? msg + '\u00a0' : msg;
    }
    function removeLive() {
      if (live) live.remove();
      live = null;
    }

    // ── gestures (one per pointer press or keystroke) ──
    let gesture = null;
    function beginGesture(source, additive) {
      gesture = { source, additive: !!additive, toggledId: null, before: { values: sel.values(), anchor: sel.anchor, focus: sel.focus } };
      return gesture;
    }
    function endGesture(announceIt) {
      const g = gesture;
      gesture = null;
      if (!g || destroyed) return;
      const values = sel.values();
      if (sameList(values, g.before.values)) return;
      if (typeof o.onGestureEnd === 'function') o.onGestureEnd(values, { source: g.source, additive: g.additive });
      if (announceIt !== false) {
        announce(g.toggledId ? g.toggledId + (sel.has(g.toggledId) ? ' selected' : ' not selected') : describeSelection(values));
      }
    }

    let lastFocusId = sel.focus;
    const unsubscribe = sel.subscribe((evt) => {
      checkConnected();
      if (evt.selectionChanged) diffSync(evt.values);
      applyFocusMarker();
      if (evt.focus !== lastFocusId) {
        lastFocusId = evt.focus;
        if (typeof o.onFocus === 'function') o.onFocus(evt.focus);
      }
    });

    // Re-sync after the tool re-renders wells; warn if the container is replaced.
    let observer = null;
    let parentObserver = null;
    let syncQueued = false;
    let geomCache = null;
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        wellCache = null;
        geomCache = null;
        if (syncQueued) return;
        syncQueued = true;
        Promise.resolve().then(() => {
          syncQueued = false;
          if (destroyed) return;
          if (markedEl && !markedEl.isConnected) markedEl = null;
          fullSync();
          applyFocusMarker();
        });
      });
      observer.observe(container, { childList: true, subtree: true });
      if (container.parentNode) {
        parentObserver = new MutationObserver(checkConnected);
        parentObserver.observe(container.parentNode, { childList: true });
      }
    }

    let pointerFocusing = false;
    function focusContainer() {
      try { container.focus({ preventScroll: true }); } catch (_) { container.focus(); }
    }
    function focusFromPointer() {
      pointerFocusing = true;
      try { focusContainer(); } finally { pointerFocusing = false; }
    }
    function scrollFocusIntoView() {
      const el = elFor(sel.focus);
      if (el && typeof el.scrollIntoView === 'function') {
        try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) { /* old engines */ }
      }
    }

    // ── geometry: nearest row/column for off-plate drags, page size ──
    function localPoint(x, y) {
      const cr = container.getBoundingClientRect();
      return { x: x - cr.left + (container.scrollLeft || 0), y: y - cr.top + (container.scrollTop || 0) };
    }
    function geometry() {
      if (geomCache) return geomCache;
      const cr = container.getBoundingClientRect();
      const sx = container.scrollLeft || 0;
      const sy = container.scrollTop || 0;
      const rowAcc = new Map();
      const colAcc = new Map();
      const acc = (m, k, v) => { const a = m.get(k) || [0, 0]; a[0] += v; a[1] += 1; m.set(k, a); };
      for (const [id, el] of wellMap()) {
        const b = el.getBoundingClientRect();
        if (!b.width && !b.height) continue;
        const p = labtoolsParseWellId(id);
        acc(rowAcc, p.row, b.top + b.height / 2 - cr.top + sy);
        acc(colAcc, p.col, b.left + b.width / 2 - cr.left + sx);
      }
      const avg = (m) => Array.from(m.entries()).map(([i, a]) => ({ i, v: a[0] / a[1] })).sort((a, b) => a.i - b.i);
      geomCache = { rows: avg(rowAcc), cols: avg(colAcc) };
      return geomCache;
    }
    const nearest = (list, v) => {
      let best = null;
      let bd = Infinity;
      for (const e of list) { const d = Math.abs(e.v - v); if (d < bd) { bd = d; best = e.i; } }
      return best;
    };
    function snapWell(x, y) {
      const g = geometry();
      if (!g.rows.length || !g.cols.length) return null;
      const p = localPoint(x, y);
      return labtoolsWellId(nearest(g.rows, p.y), nearest(g.cols, p.x));
    }
    function findScroller() {
      for (let el = container; el && el.nodeType === 1; el = el.parentElement) {
        if (el === doc.body || el === doc.documentElement) break;
        const cs = view.getComputedStyle(el);
        const canY = /(auto|scroll|overlay)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
        const canX = /(auto|scroll|overlay)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
        if (canX || canY) return el;
      }
      return doc.scrollingElement || doc.documentElement;
    }
    const isPageScroller = (sc) => sc === doc.scrollingElement || sc === doc.documentElement || sc === doc.body;
    function scrollerBox(sc) {
      if (isPageScroller(sc)) return { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight, height: view.innerHeight };
      const b = sc.getBoundingClientRect();
      const left = b.left + sc.clientLeft;
      const top = b.top + sc.clientTop;
      return { left, top, right: left + sc.clientWidth, bottom: top + sc.clientHeight, height: sc.clientHeight };
    }
    function pageRows() {
      const g = geometry();
      const f = sel.format;
      if (g.rows.length < 2) return Math.min(8, f.rows);
      const pitch = Math.abs(g.rows[1].v - g.rows[0].v) / Math.max(1, g.rows[1].i - g.rows[0].i);
      const n = Math.floor(scrollerBox(findScroller()).height / pitch) - 1;
      if (!Number.isFinite(n) || n < 1) return Math.min(8, f.rows);
      return Math.min(n, f.rows);
    }

    // ── pointer gesture state ──
    let press = null;
    let lastPress = null;    // { id, t } for double-press activation
    let moveRaf = 0;
    let scrollRaf = 0;

    function gridLine(a, b) {
      const pa = labtoolsParseWellId(a);
      const pb = labtoolsParseWellId(b);
      if (!pa || !pb) return [b];
      const n = Math.max(Math.abs(pb.row - pa.row), Math.abs(pb.col - pa.col));
      const out = [];
      for (let i = 1; i <= n; i++) {
        out.push(labtoolsWellId(Math.round(pa.row + ((pb.row - pa.row) * i) / n), Math.round(pa.col + ((pb.col - pa.col) * i) / n)));
      }
      return out.length ? out : [b];
    }

    function headerIds(kind, a, b) {
      const f = sel.format;
      return kind === 'row'
        ? labtoolsWellsInRect({ row: a, col: 0 }, { row: b, col: f.cols - 1 })
        : labtoolsWellsInRect({ row: 0, col: a }, { row: f.rows - 1, col: b });
    }
    const headerWell = (kind, i) => (kind === 'row' ? labtoolsWellId(i, 0) : labtoolsWellId(0, i));

    function applyIds(base, ids, mode, anchor, focus, ctx) {
      const next = new Set(base);
      for (const x of ids) { if (mode === 'subtract') next.delete(x); else next.add(x); }
      run(ctx, () => sel.set(next, { anchor, focus }));
    }

    function activateIfDouble(id) {
      const now = Date.now();
      const isDouble = lastPress && lastPress.id === id && now - lastPress.t < 450 && typeof o.onActivate === 'function';
      lastPress = isDouble ? null : { id, t: now };
      if (isDouble) o.onActivate(id);
      return isDouble;
    }

    // Immediate effect of a mouse press (before we know whether it is a drag).
    function applyMouseDown(p) {
      if (p.kind === 'well') {
        if (p.mods.shift && p.hasAnchor) {
          gesture.source = 'rect';
          gesture.additive = p.mods.add;
          run({ source: 'rect', additive: p.mods.add }, () => sel.selectRect(p.start, p.id, p.mods.add));
        } else if (!p.mods.add && !p.mods.sub) {
          gesture.source = 'click';
          run({ source: 'click' }, () => sel.select(p.id));
          activateIfDouble(p.id);
        }
        return;
      }
      gesture.source = 'header';
      if (p.mods.shift && p.hasAnchor) {
        gesture.additive = p.mods.add;
        applyIds(p.mods.add ? sel.values() : [], headerIds(p.kind, p.start, p.index), 'add',
          sel.anchor, headerWell(p.kind, p.index), { source: 'header', additive: p.mods.add });
      } else if (!p.mods.add && !p.mods.sub) {
        run({ source: 'header' }, () => (p.kind === 'row' ? sel.selectRow(p.index) : sel.selectCol(p.index)));
      }
    }

    // A press released without dragging: modifier clicks (mouse) and taps (touch/pen).
    function applyRelease(p) {
      const toggleTap = p.touchLike && settings.touchTapMode === 'toggle';
      if (p.touchLike) {
        focusFromPointer();
        if (p.mods.shift && p.hasAnchor) { applyMouseDown(p); return; }
      } else if (p.mods.shift) {
        return;   // already applied on press
      }
      if (p.kind === 'well') {
        if (p.mods.add || toggleTap) {
          Object.assign(gesture, { source: 'toggle', additive: true, toggledId: p.id });
          run({ source: 'toggle', additive: true }, () => sel.toggle(p.id));
        } else if (p.mods.sub) {
          Object.assign(gesture, { source: 'toggle', additive: true, toggledId: p.id });
          applyIds(sel.values(), [p.id], 'subtract', p.id, p.id, { source: 'toggle', additive: true });
        } else if (p.touchLike) {
          gesture.source = 'click';
          run({ source: 'click' }, () => sel.select(p.id));
          activateIfDouble(p.id);
        }
        return;
      }
      gesture.source = 'header';
      if (p.mods.add || toggleTap) {
        gesture.additive = true;
        run({ source: 'header', additive: true }, () => (p.kind === 'row' ? sel.toggleRow(p.index) : sel.toggleCol(p.index)));
      } else if (p.mods.sub) {
        gesture.additive = true;
        const w = headerWell(p.kind, p.index);
        applyIds(sel.values(), headerIds(p.kind, p.index, p.index), 'subtract', w, w, { source: 'header', additive: true });
      } else if (p.touchLike) {
        run({ source: 'header' }, () => (p.kind === 'row' ? sel.selectRow(p.index) : sel.selectCol(p.index)));
      }
    }

    function startDrag() {
      const p = press;
      p.dragging = true;
      lastPress = null;
      p.base = p.dragMode === 'replace' ? [] : p.baseline;
      p.painted = new Set();
      p.lastPaint = null;
      p.last = null;
      p.scroller = findScroller();
      if (gesture) {
        gesture.source = p.kind === 'well' ? 'drag' : 'header';
        gesture.additive = p.dragMode !== 'replace';
        gesture.toggledId = null;
      }
      container.setAttribute('data-drag', p.dragMode);
      processMove(true);
      if (settings.autoScroll && !scrollRaf) scrollRaf = raf(autoScrollTick);
    }

    function processMove(force) {
      const p = press;
      if (!p || !p.dragging) return;
      const x = p.lastX;
      const y = p.lastY;
      const pt = { clientX: x, clientY: y };
      const el = doc.elementFromPoint(x, y);
      const ctx = { source: p.kind === 'well' ? 'drag' : 'header', additive: p.dragMode !== 'replace', dragging: true };
      if (p.kind === 'well') {
        const id = wellAt(el, pt) || snapWell(x, y);
        if (!id || (id === p.last && !force)) return;
        p.last = id;
        const paint = settings.dragMode === 'paint' && !(p.mods.shift && p.hasAnchor);
        let ids;
        if (paint) {
          const from = p.lastPaint || p.id;
          p.painted.add(from);
          for (const w of gridLine(from, id)) p.painted.add(w);
          p.lastPaint = id;
          ids = p.painted;
        } else {
          ids = labtoolsWellsInRect(p.start, id);
        }
        applyIds(p.base, ids, p.dragMode, paint ? p.id : p.start, id, ctx);
        return;
      }
      let idx = p.kind === 'row' ? rowAt(el) : colAt(el);
      if (idx == null) {
        const w = wellAt(el, pt);
        const wp = w ? labtoolsParseWellId(w) : null;
        if (wp) idx = p.kind === 'row' ? wp.row : wp.col;
        else {
          const g = geometry();
          const lp = localPoint(x, y);
          idx = p.kind === 'row' ? nearest(g.rows, lp.y) : nearest(g.cols, lp.x);
        }
      }
      if (idx == null || (idx === p.last && !force)) return;
      p.last = idx;
      applyIds(p.base, headerIds(p.kind, p.start, idx), p.dragMode, headerWell(p.kind, p.start), headerWell(p.kind, idx), ctx);
    }

    function scheduleMove() {
      if (!moveRaf) moveRaf = raf(() => { moveRaf = 0; processMove(false); });
    }

    function autoScrollTick() {
      scrollRaf = 0;
      const p = press;
      if (!p || !p.dragging || !settings.autoScroll || destroyed) return;
      const sc = p.scroller;
      const box = scrollerBox(sc);
      const EDGE = 32;
      const MAX = 20;
      const speed = (d) => (d >= EDGE ? 0 : Math.max(1, Math.round(MAX * Math.min(1, (EDGE - d) / EDGE))));
      let dx = 0;
      let dy = 0;
      if (p.lastX < box.left + EDGE) dx = -speed(p.lastX - box.left);
      else if (p.lastX > box.right - EDGE) dx = speed(box.right - p.lastX);
      if (p.lastY < box.top + EDGE) dy = -speed(p.lastY - box.top);
      else if (p.lastY > box.bottom - EDGE) dy = speed(box.bottom - p.lastY);
      if (dx || dy) {
        const page = isPageScroller(sc);
        const bx = page ? view.scrollX : sc.scrollLeft;
        const by = page ? view.scrollY : sc.scrollTop;
        const target = page ? view : sc;
        try { target.scrollTo({ left: bx + dx, top: by + dy, behavior: 'instant' }); } catch (_) {
          if (page) view.scrollBy(dx, dy); else { sc.scrollLeft = bx + dx; sc.scrollTop = by + dy; }
        }
        const moved = page ? (view.scrollX !== bx || view.scrollY !== by) : (sc.scrollLeft !== bx || sc.scrollTop !== by);
        if (moved) processMove(true);
      }
      scrollRaf = raf(autoScrollTick);
    }

    function finishPress() {
      const p = press;
      press = null;
      if (!p) return;
      clearTimeout(p.timer);
      if (moveRaf) { caf(moveRaf); moveRaf = 0; }
      if (scrollRaf) { caf(scrollRaf); scrollRaf = 0; }
      container.removeAttribute('data-drag');
      if (p.touchTarget) p.touchTarget.removeEventListener('touchmove', onTouchMove, touchMoveOpts);
      try { if (container.hasPointerCapture && container.hasPointerCapture(p.pointerId)) container.releasePointerCapture(p.pointerId); } catch (_) { /* ignore */ }
    }

    function onPointerDown(e) {
      if (press) {
        // Another finger while a gesture runs: ignore. A new primary pointer means
        // the old gesture lost its pointerup (alt-tab, …): drop it.
        if (!e.isPrimary && e.pointerId !== press.pointerId) return;
        finishPress();
        gesture = null;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const t = e.target;
      let kind = null;
      let index = null;
      let id = null;
      const r = rowAt(t);
      const c = r == null ? colAt(t) : null;
      if (r != null) { kind = 'row'; index = r; } else if (c != null) { kind = 'col'; index = c; } else {
        id = wellAt(t, e);
        if (id) kind = 'well';
      }
      if (!kind) return;
      container.setAttribute('data-modality', 'pointer');
      const touchLike = e.pointerType === 'touch' || e.pointerType === 'pen';
      const add = !!(e.ctrlKey || e.metaKey);
      const mods = { shift: !!e.shiftKey, add, sub: !!e.altKey && !add };
      const anchorPos = sel.anchor ? labtoolsParseWellId(sel.anchor) : null;
      const hasAnchor = !!anchorPos;
      let start;
      if (kind === 'well') start = mods.shift && hasAnchor ? sel.anchor : id;
      else start = mods.shift && hasAnchor ? (kind === 'row' ? anchorPos.row : anchorPos.col) : index;
      const dragMode = mods.sub ? 'subtract'
        : (mods.add || (touchLike && settings.touchTapMode === 'toggle')) ? 'add' : 'replace';
      press = {
        pointerId: e.pointerId, touchLike, x0: e.clientX, y0: e.clientY, lastX: e.clientX, lastY: e.clientY,
        kind, index, id, mods, hasAnchor, start, dragMode, baseline: sel.values(),
        dragging: false, armed: false, abandoned: false, timer: 0,
      };
      beginGesture(kind === 'well' ? 'click' : 'header', mods.add || mods.sub);
      try { container.setPointerCapture(e.pointerId); } catch (_) { /* synthetic events */ }
      if (touchLike && t && t !== container) {
        // Touch events keep targeting the touchstart node even after a re-render
        // detaches it (they then never bubble to the container), so the
        // scroll-blocking listener must also sit on that node.
        press.touchTarget = t;
        t.addEventListener('touchmove', onTouchMove, touchMoveOpts);
      }
      if (!touchLike) {
        e.preventDefault();
        focusFromPointer();
        applyMouseDown(press);
      } else if (settings.touchDrag === 'immediate') {
        e.preventDefault();
      } else {
        press.timer = setTimeout(armLongPress, settings.longPressMs);
      }
    }

    function armLongPress() {
      const p = press;
      if (!p || p.dragging || p.abandoned || destroyed) return;
      p.armed = true;
      focusFromPointer();
      startDrag();
    }

    function onPointerMove(e) {
      const p = press;
      if (!p || e.pointerId !== p.pointerId || p.abandoned) return;
      p.lastX = e.clientX;
      p.lastY = e.clientY;
      if (!p.dragging) {
        const dist = Math.hypot(e.clientX - p.x0, e.clientY - p.y0);
        if (p.touchLike && settings.touchDrag === 'longpress') {
          if (dist > TOUCH_SLOP) { clearTimeout(p.timer); p.abandoned = true; }   // a scroll / pan: let the browser have it
          return;
        }
        if (dist < (p.touchLike ? TOUCH_SLOP : MOUSE_SLOP)) return;
        startDrag();
        return;
      }
      scheduleMove();
    }

    function onPointerUp(e) {
      const p = press;
      if (!p || e.pointerId !== p.pointerId) return;
      if (moveRaf) { caf(moveRaf); moveRaf = 0; }
      if (p.dragging) processMove(false);
      else if (!p.abandoned) applyRelease(p);
      finishPress();
      endGesture(true);
    }

    function onPointerCancel(e) {
      const p = press;
      if (!p || e.pointerId !== p.pointerId) return;
      finishPress();
      const g = gesture;
      gesture = null;
      if (!g) return;
      const b = g.before;
      if (!sameList(sel.values(), b.values) || sel.anchor !== b.anchor || sel.focus !== b.focus) {
        run({ source: g.source }, () => sel.set(b.values, { anchor: b.anchor, focus: b.focus }));
      }
    }

    function onLostCapture(e) {
      // Ignore the bubbling event from a touch target's implicit capture being replaced by ours.
      if (e.target === container && press && e.pointerId === press.pointerId) {   // capture taken away mid-gesture: keep what we have
        finishPress();
        endGesture(true);
      }
    }

    function onTouchMove(e) {
      if (press && press.touchLike && (press.armed || press.dragging) && e.cancelable) e.preventDefault();
    }

    function onContextMenu(e) {
      if (press) e.preventDefault();   // macOS ctrl-click, touch long-press
    }

    // Keyboard activation of header <button>s (pointer clicks are handled above).
    function onClick(e) {
      if (e.detail !== 0) return;
      const r = rowAt(e.target);
      const c = r == null ? colAt(e.target) : null;
      if (r == null && c == null) return;
      e.preventDefault();
      const kind = r != null ? 'row' : 'col';
      const index = r != null ? r : c;
      const add = !!(e.ctrlKey || e.metaKey);
      const anchorPos = sel.anchor ? labtoolsParseWellId(sel.anchor) : null;
      beginGesture('header', add);
      if (e.shiftKey && anchorPos) {
        const a = kind === 'row' ? anchorPos.row : anchorPos.col;
        applyIds(add ? sel.values() : [], headerIds(kind, a, index), 'add', sel.anchor, headerWell(kind, index), { source: 'header', additive: add });
      } else if (add) {
        run({ source: 'header', additive: true }, () => (kind === 'row' ? sel.toggleRow(index) : sel.toggleCol(index)));
      } else {
        run({ source: 'header' }, () => (kind === 'row' ? sel.selectRow(index) : sel.selectCol(index)));
      }
      endGesture(true);
    }

    // ── keyboard ──
    function isTypingTarget(el) {
      if (!isEl(el)) return false;
      const tag = el.tagName ? el.tagName.toUpperCase() : '';
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
    }
    const ARROWS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

    function onKeyDown(e) {
      if (e.altKey || press) return;
      const t = e.target;
      if (isTypingTarget(t)) return;
      if (t !== container && !wellAt(t, null)) return;   // e.g. a header <button>: let it click
      const f = sel.format;
      const mod = !!(e.ctrlKey || e.metaKey);
      const shift = !!e.shiftKey;
      let op = null;
      let moved = false;
      let quiet = false;     // plain cursor moves: the activedescendant change is announced already
      let additive = false;
      let toggledId = null;
      const key = e.key;
      if (ARROWS[key]) {
        const [dr, dc] = ARROWS[key];
        moved = true;
        if (mod && !shift) { op = () => sel.moveCursor(dr, dc); quiet = true; }
        else { op = () => sel.moveFocus(dr, dc, shift); quiet = !shift; }
      } else if (key === 'Home' || key === 'End') {
        const s = key === 'Home' ? -1 : 1;
        moved = true;
        quiet = !shift;
        op = () => sel.moveFocus(mod ? s * f.rows : 0, s * f.cols, shift);
      } else if (key === 'PageUp' || key === 'PageDown') {
        const n = pageRows() * (key === 'PageUp' ? -1 : 1);
        moved = true;
        quiet = !shift;
        op = () => sel.moveFocus(n, 0, shift);
      } else if (key === ' ' || key === 'Spacebar') {
        const cur = sel.focus ? labtoolsParseWellId(sel.focus) : null;
        if (!cur) op = () => sel.moveFocus(0, 0, false);
        else if (shift && !mod) op = () => sel.set(headerIds('row', cur.row, cur.row), { anchor: sel.focus, focus: sel.focus });
        else if (mod && !shift) op = () => sel.set(headerIds('col', cur.col, cur.col), { anchor: sel.focus, focus: sel.focus });
        else { additive = true; toggledId = sel.focus; op = () => sel.toggle(sel.focus); }
      } else if (key === 'Enter') {
        if (!sel.focus) op = () => sel.moveFocus(0, 0, false);
        else if (typeof o.onActivate === 'function') { e.preventDefault(); o.onActivate(sel.focus); return; }
        else { additive = true; toggledId = sel.focus; op = () => sel.toggle(sel.focus); }
      } else if (key === 'Escape') {
        if (sel.size === 0) return;
        op = () => sel.clear();
      } else if (mod && (key === 'a' || key === 'A')) {
        op = () => sel.selectAll();
      } else {
        return;
      }
      e.preventDefault();
      container.setAttribute('data-modality', 'keyboard');
      const g = beginGesture('keyboard', additive);
      g.toggledId = toggledId;
      run({ source: 'keyboard', additive }, op);
      if (moved) scrollFocusIntoView();
      endGesture(!quiet);
      if (!container.contains(doc.activeElement)) focusContainer();   // a re-render dropped focus
    }

    function onFocusIn(e) {
      const t = e.target;
      if (t === container) {
        if (!pointerFocusing) {
          container.setAttribute('data-modality', 'keyboard');
          if (!sel.focus) {
            const vals = sel.values();
            sel.setFocus(sel.anchor || vals[0] || 'A1', { keepAnchor: true });
          }
        }
        applyFocusMarker();
        return;
      }
      const id = wellAt(t, null);
      if (id && id !== sel.focus) sel.setFocus(id);
    }

    const touchMoveOpts = { passive: false };
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointercancel', onPointerCancel);
    container.addEventListener('lostpointercapture', onLostCapture);
    container.addEventListener('touchmove', onTouchMove, touchMoveOpts);
    container.addEventListener('contextmenu', onContextMenu);
    container.addEventListener('click', onClick);
    container.addEventListener('keydown', onKeyDown);
    container.addEventListener('focusin', onFocusIn);
    fullSync();
    applyFocusMarker();

    return {
      /** Remove every listener and restore the container (styles, tabindex, wells' labels/tabindex). */
      destroy() {
        if (destroyed) return;
        finishPress();
        gesture = null;
        destroyed = true;
        container.removeEventListener('pointerdown', onPointerDown);
        container.removeEventListener('pointermove', onPointerMove);
        container.removeEventListener('pointerup', onPointerUp);
        container.removeEventListener('pointercancel', onPointerCancel);
        container.removeEventListener('lostpointercapture', onLostCapture);
        container.removeEventListener('touchmove', onTouchMove, touchMoveOpts);
        container.removeEventListener('contextmenu', onContextMenu);
        container.removeEventListener('click', onClick);
        container.removeEventListener('keydown', onKeyDown);
        container.removeEventListener('focusin', onFocusIn);
        unsubscribe();
        if (observer) observer.disconnect();
        if (parentObserver) parentObserver.disconnect();
        if (markedEl) markedEl.removeAttribute('data-focus');
        markedEl = null;
        wellCache = null;
        for (const el of wellMap().values()) {
          if (labeledByUs.has(el)) el.removeAttribute('aria-label');
          if (tabindexSaved.has(el)) {
            const prev = tabindexSaved.get(el);
            if (prev == null) el.removeAttribute('tabindex'); else el.setAttribute('tabindex', prev);
          }
        }
        container.querySelectorAll('[id^="' + bindId + '-"]').forEach((el) => el.removeAttribute('id'));
        container.removeAttribute('aria-activedescendant');
        container.removeAttribute('data-modality');
        container.removeAttribute('data-drag');
        if (container.style) {
          container.style.touchAction = saved.touchAction || '';
          const restore = (prop, v) => { if (v) container.style.setProperty(prop, v); else container.style.removeProperty(prop); };
          restore('user-select', saved.userSelect);
          restore('-webkit-user-select', saved.webkitUserSelect);
          restore('-webkit-touch-callout', saved.callout);
        }
        if (!saved.hadTabindex) container.removeAttribute('tabindex');
        removeLive();
      },
      /**
       * Change options at runtime: dragMode, touchDrag, touchTapMode,
       * longPressMs, autoScroll, announce, wellLabel, onActivate, onFocus,
       * onGestureEnd (e.g. a "multi-select" switch: { touchTapMode: 'toggle' }).
       * @param {object} patch
       */
      setOptions(patch) {
        if (destroyed || !patch) return;
        const allowed = ['dragMode', 'touchDrag', 'touchTapMode', 'longPressMs', 'autoScroll', 'announce',
          'wellLabel', 'onActivate', 'onFocus', 'onGestureEnd'];
        for (const k of allowed) if (Object.prototype.hasOwnProperty.call(patch, k)) o[k] = patch[k];
        readSettings();
        applyContainerStyle();
        if (!settings.announce) removeLive();
        if (Object.prototype.hasOwnProperty.call(patch, 'wellLabel')) fullSync();
      },
      /**
       * Move the cursor to a well (selection unchanged; anchor moves too), give
       * the container focus and scroll the well into view.
       * @param {string} id
       * @param {{scroll?: boolean}} [fo]
       */
      focusWell(id, fo) {
        if (destroyed) return;
        sel.setFocus(id);
        applyFocusMarker();
        focusContainer();
        if (!fo || fo.scroll !== false) scrollFocusIntoView();
      },
      /** Re-apply ARIA and the focus marker now (normally automatic after re-renders). */
      refresh() {
        if (destroyed) return;
        fullSync();
        applyFocusMarker();
      },
      /** Current cursor well id. */
      get focus() { return sel.focus; },
    };
  }

  root.LABTOOLS_PLATE_FORMATS = LABTOOLS_PLATE_FORMATS;
  root.labtoolsPlateFormat = labtoolsPlateFormat;
  root.labtoolsRowLabel = labtoolsRowLabel;
  root.labtoolsWellId = labtoolsWellId;
  root.labtoolsParseWellId = labtoolsParseWellId;
  root.labtoolsNormalizeWellId = labtoolsNormalizeWellId;
  root.labtoolsWellsInRect = labtoolsWellsInRect;
  root.labtoolsSortWellIds = labtoolsSortWellIds;
  root.labtoolsWellSelection = labtoolsWellSelection;
  root.labtoolsBindPlateSelection = labtoolsBindPlateSelection;
})(typeof window !== 'undefined' ? window : globalThis);
