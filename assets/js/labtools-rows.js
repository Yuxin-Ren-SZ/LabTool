/**
 * LabTools — Editable ordered rows (labtools-rows.js)
 * ===================================================
 * A small table editor for ordered rows (protocol steps, drugs). Used by
 * stain-timer and drug-dosage (DESIGN-GUIDE §2.1, brief 6.3).
 *
 *   const rows = labtoolsEditableRows(tbody, {
 *     columns: [{ key: 'solution', label: 'Solution', type: 'text', span: 'full' }, …],
 *     rows: [{ solution: 'PBS', … }],
 *     rowId: 'rowId',                 // property holding a stable id (generated when missing)
 *     onChange(rows, change) {},      // every edit / add / remove / move / setRows
 *     onReorder(rows, { from, to }) {},
 *     minRows: 1,
 *     blankRow: () => ({ solution: '' }),
 *   });
 *   rows.getRows(); rows.setRows(list); rows.add(); rows.remove(id); rows.move(from, to);
 *   rows.focusCell(id, key); rows.setCellState(id, key, 'invalid', 'Required');
 *
 * Behaviour
 * - Events are delegated on the <tbody>; nothing is bound per row.
 * - Rows have stable ids. Edits update the row data in place and never
 *   re-render the row, so typing keeps focus and caret even when the owner
 *   re-renders other parts of the page. Structural changes move/insert/remove
 *   only the affected <tr> and restore focus and caret afterwards.
 * - Reorder with ↑/↓ buttons, Arrow keys on the drag handle, or by dragging the
 *   handle (Pointer Events with pointer capture: mouse, pen and touch; no
 *   HTML5 drag-and-drop).
 * - Per-cell `.is-invalid` / `.is-warning` with a message (setCellState).
 * - Below 600px the table becomes stacked cards (CSS in labtools-rows.css),
 *   so every column stays visible and editable on phones.
 *
 * Column definition
 *   key         row property (also the cell's data-col)
 *   label       header text, stacked-card label and accessible-name prefix
 *   type        'text' | 'number' | 'stepper' | 'select' | 'checkbox' | 'custom'
 *   placeholder, inputmode, step, min, max, maxlength   applied to the control
 *   options     [{ value, label }] for 'select'
 *   width       CSS width for the column header (e.g. '7rem')
 *   span        'full' | 'half' (default) — stacked-card width below 600px
 *   align       'end' for numeric columns
 *   suffix      short unit text shown after the control ("min")
 *   parse(raw, row) → value     control value → stored value (defaults per type)
 *   format(value, row) → string stored value → control value
 *   custom cells:
 *     render(row, ctx) → HTML string; every control carries data-field="<prop>"
 *     update(row, field, raw, control)   apply an edit (default: row[field] = raw)
 *     sync(cell, row)                    refresh controls from row data in place
 *     relabel(cell, ctx)                 update accessible names when row index/label changes
 *
 * Pure helpers (no DOM; unit-tested): labtoolsRowsMove, labtoolsRowsDropIndex,
 * labtoolsRowsParseValue, labtoolsRowsFormatValue.
 *
 * Plain script; loads in node:vm without a DOM. CSS: assets/css/labtools-rows.css.
 */

// ─── Pure helpers ────────────────────────────────────────────────────────────

/**
 * Return a copy of `list` with the item at `from` moved to index `to`.
 * Out-of-range indexes are clamped; the input array is not modified.
 *
 * @template T
 * @param {T[]} list
 * @param {number} from
 * @param {number} to
 * @returns {T[]}
 * @example labtoolsRowsMove(['a', 'b', 'c'], 0, 2) // ['b', 'c', 'a']
 */
function labtoolsRowsMove(list, from, to) {
  const out = Array.isArray(list) ? list.slice() : [];
  if (!out.length) return out;
  const n = out.length;
  const f = Math.max(0, Math.min(n - 1, Math.trunc(Number(from)) || 0));
  const t = Math.max(0, Math.min(n - 1, Math.trunc(Number(to)) || 0));
  if (f === t) return out;
  const item = out.splice(f, 1)[0];
  out.splice(t, 0, item);
  return out;
}

/**
 * Target index for a dragged row: the number of OTHER rows whose vertical
 * midpoint lies above the dragged row's current centre. The result is the
 * index the row lands on after it is removed and re-inserted.
 *
 * @param {number[]} mids  midpoint Y of every row (original positions, same coordinate space as y)
 * @param {number} from    index of the dragged row
 * @param {number} y       current centre Y of the dragged row
 * @returns {number} 0 … mids.length - 1 (0 for an empty list)
 */
function labtoolsRowsDropIndex(mids, from, y) {
  if (!Array.isArray(mids) || !mids.length) return 0;
  let count = 0;
  for (let j = 0; j < mids.length; j++) {
    if (j === from) continue;
    if (Number(mids[j]) < y) count++;
  }
  return Math.min(count, mids.length - 1);
}

/**
 * Default control value → stored value conversion for a column type.
 * - checkbox → boolean
 * - number / stepper → '' when empty, the parsed number when it parses
 *   (labtoolsParseNumber when loaded), otherwise the raw string so the owner
 *   can flag it as invalid
 * - everything else → the raw string
 *
 * @param {string} type
 * @param {*} raw
 * @returns {*}
 */
function labtoolsRowsParseValue(type, raw) {
  if (type === 'checkbox') return raw === true || raw === 'true' || raw === 'on';
  if (type === 'number' || type === 'stepper') {
    if (raw === null || raw === undefined) return '';
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : '';
    const s = String(raw).trim();
    if (!s) return '';
    const n = typeof labtoolsParseNumber === 'function' ? labtoolsParseNumber(s) : Number(s);
    return Number.isFinite(n) ? n : String(raw);
  }
  return raw === null || raw === undefined ? '' : String(raw);
}

/**
 * Default stored value → control value conversion for a column type.
 *
 * @param {string} type
 * @param {*} value
 * @returns {string|boolean} boolean for checkbox, string otherwise
 */
function labtoolsRowsFormatValue(type, value) {
  if (type === 'checkbox') return value === true || value === 'true' || value === 1 || value === '1';
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value);
}

// ─── DOM component ───────────────────────────────────────────────────────────

/**
 * Turn a <tbody> into an editable ordered-rows table. See the file header for
 * the column definition and behaviour.
 *
 * @param {HTMLTableSectionElement|string} tbodyOrSelector
 * @param {{
 *   columns: Array<Object>,
 *   rows?: Array<Object>,
 *   rowId?: string,
 *   onChange?: function(Array<Object>, Object): void,
 *   onReorder?: function(Array<Object>, {from: number, to: number, id: string}): void,
 *   minRows?: number,
 *   blankRow?: function(): Object,
 *   rowLabel?: function(number, Object): string,
 *   numbered?: boolean,
 *   reorder?: boolean,
 *   removable?: boolean,
 *   removeLabel?: string
 * }} opts
 * @returns {{
 *   getRows: function(): Array<Object>,
 *   setRows: function(Array<Object>): void,
 *   add: function(Object=, number=): string,
 *   remove: function(string): (Object|null),
 *   move: function(number, number): boolean,
 *   focusCell: function(string, string=): boolean,
 *   getRowIds: function(): string[],
 *   getRow: function(string): (Object|null),
 *   indexOf: function(string): number,
 *   updateRow: function(string, Object): void,
 *   setCellState: function(string, string, (string|null), string=): void,
 *   clearCellStates: function(): void,
 *   count: function(): number
 * }}
 */
function labtoolsEditableRows(tbodyOrSelector, opts) {
  const o = opts || {};
  const tbody = typeof tbodyOrSelector === 'string'
    ? document.querySelector(tbodyOrSelector) : tbodyOrSelector;
  const columns = Array.isArray(o.columns) ? o.columns : [];
  const idKey = typeof o.rowId === 'string' && o.rowId ? o.rowId : 'rowId';
  const minRows = Math.max(0, Number.isFinite(o.minRows) ? o.minRows : 1);
  const numbered = o.numbered !== false;
  const reorderable = o.reorder !== false;
  const removable = o.removable !== false;
  const rowLabel = typeof o.rowLabel === 'function'
    ? o.rowLabel : function (i) { return 'Row ' + (i + 1); };
  const blankRow = typeof o.blankRow === 'function' ? o.blankRow : null;

  if (!tbody) {
    console.error('labtoolsEditableRows: tbody not found', tbodyOrSelector);
  }

  let seq = 0;
  const instance = 'ltr' + Math.random().toString(36).slice(2, 7);
  /** @type {Array<{id: string, data: Object}>} */
  let records = [];
  const states = {}; // id → { key → { state, message } }

  function newId() {
    seq += 1;
    return instance + '-' + seq;
  }

  function esc(v) {
    if (typeof labtoolsEscapeHtml === 'function') return labtoolsEscapeHtml(v);
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function colByKey(key) {
    for (let i = 0; i < columns.length; i++) if (columns[i].key === key) return columns[i];
    return null;
  }

  function copy(data) {
    const out = {};
    Object.keys(data).forEach(function (k) { out[k] = data[k]; });
    return out;
  }

  function makeRecord(row) {
    const data = copy(row && typeof row === 'object' ? row : {});
    let id = data[idKey];
    const taken = records.some(function (r) { return r.id === String(id); });
    if (id === null || id === undefined || id === '' || taken) id = newId();
    data[idKey] = String(id);
    return { id: String(id), data: data };
  }

  function indexOfId(id) {
    for (let i = 0; i < records.length; i++) if (records[i].id === id) return i;
    return -1;
  }

  function trOf(id) {
    if (!tbody) return null;
    const list = tbody.children;
    for (let i = 0; i < list.length; i++) {
      if (list[i].getAttribute('data-row-id') === id) return list[i];
    }
    return null;
  }

  // ── Header ────────────────────────────────────────────────────────────────

  function renderHead() {
    if (!tbody || !tbody.parentNode) return;
    const table = tbody.parentNode;
    table.classList.add('lt-rows-table');
    let thead = table.querySelector('thead');
    if (!thead) {
      thead = document.createElement('thead');
      table.insertBefore(thead, table.firstChild);
    }
    let html = '<tr>';
    html += '<th class="lt-rows-th-ctl" scope="col">' +
      (numbered ? '<span aria-hidden="true">#</span><span class="lt-sr-only">Order</span>'
        : '<span class="lt-sr-only">Order</span>') + '</th>';
    columns.forEach(function (c) {
      const style = c.width ? ' style="width:' + esc(c.width) + '"' : '';
      const cls = 'lt-rows-th' + (c.align === 'end' ? ' num' : '');
      html += '<th class="' + cls + '" scope="col"' + style + '>' + esc(c.label || c.key) + '</th>';
    });
    if (reorderable || removable) html += '<th class="lt-rows-th-actions" scope="col"><span class="lt-sr-only">Actions</span></th>';
    html += '</tr>';
    thead.innerHTML = html;
  }

  // ── Cells ─────────────────────────────────────────────────────────────────

  function attr(name, value) {
    if (value === null || value === undefined || value === '') return '';
    return ' ' + name + '="' + esc(value) + '"';
  }

  function cellAria(c, index, data) {
    return (c.label || c.key) + ', ' + rowLabel(index, data);
  }

  function controlHtml(c, data, index) {
    const type = c.type || 'text';
    const value = typeof c.format === 'function'
      ? c.format(data[c.key], data) : labtoolsRowsFormatValue(type, data[c.key]);
    const aria = attr('aria-label', cellAria(c, index, data));
    const common = ' data-field="' + esc(c.key) + '"' + aria +
      attr('placeholder', c.placeholder) + attr('maxlength', c.maxlength);
    if (type === 'checkbox') {
      return '<label class="lt-checkbox-row lt-rows-check"><input type="checkbox" data-field="' + esc(c.key) + '"' +
        aria + (value ? ' checked' : '') + '><span class="lt-rows-check-text">' + esc(c.checkLabel || 'Yes') + '</span></label>';
    }
    if (type === 'select') {
      const optsHtml = (c.options || []).map(function (opt) {
        const v = typeof opt === 'object' ? opt.value : opt;
        const l = typeof opt === 'object' ? (opt.label !== undefined ? opt.label : opt.value) : opt;
        return '<option value="' + esc(v) + '"' + (String(v) === String(value) ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('');
      return '<select class="lt-select lt-rows-input"' + common + '>' + optsHtml + '</select>';
    }
    const inputmode = c.inputmode || (type === 'number' || type === 'stepper' ? 'decimal' : '');
    const input = '<input class="lt-input lt-rows-input' + (c.align === 'end' ? ' lt-rows-input--num' : '') +
      '" type="text" autocomplete="off"' + common + attr('inputmode', inputmode) + attr('step', c.step) +
      attr('min', c.min) + attr('max', c.max) + ' value="' + esc(value) + '">';
    if (type === 'stepper') {
      const label = c.label || c.key;
      return '<div class="lt-number lt-rows-stepper"><button type="button" data-step="-1" tabindex="-1" aria-label="Decrease ' +
        esc(label) + '">−</button>' + input + '<button type="button" data-step="1" tabindex="-1" aria-label="Increase ' +
        esc(label) + '">+</button></div>';
    }
    return input;
  }

  function cellHtml(c, data, index) {
    const cls = 'lt-rows-cell' + (c.align === 'end' ? ' num' : '');
    let inner;
    if (c.type === 'custom' && typeof c.render === 'function') {
      inner = c.render(data, { index: index, label: cellAria(c, index, data), rowLabel: rowLabel(index, data), esc: esc });
    } else {
      inner = controlHtml(c, data, index);
    }
    const suffix = c.suffix ? '<span class="lt-rows-suffix">' + esc(c.suffix) + '</span>' : '';
    const body = suffix ? '<div class="lt-rows-control">' + inner + suffix + '</div>' : inner;
    return '<td class="' + cls + '" data-col="' + esc(c.key) + '" data-label="' + esc(c.label || c.key) +
      '" data-span="' + (c.span === 'full' ? 'full' : 'half') + '">' + body +
      '<p class="lt-rows-msg" aria-live="polite"></p></td>';
  }

  const ICON_UP = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4"/></svg>';
  const ICON_DOWN = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M4 9l4 4 4-4"/></svg>';
  const ICON_TRASH = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M6.5 4.5V3h3v1.5"/>' +
    '<path d="M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6"/></svg>';
  const ICON_GRIP = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="4" r=".9"/>' +
    '<circle cx="10" cy="4" r=".9"/><circle cx="6" cy="8" r=".9"/><circle cx="10" cy="8" r=".9"/>' +
    '<circle cx="6" cy="12" r=".9"/><circle cx="10" cy="12" r=".9"/></svg>';

  function buildRow(rec, index) {
    const tr = document.createElement('tr');
    tr.className = 'lt-rows-row';
    tr.setAttribute('data-row-id', rec.id);
    const label = rowLabel(index, rec.data);
    let html = '<td class="lt-rows-ctl">';
    if (reorderable) {
      html += '<button type="button" class="lt-rows-handle" data-rows-action="drag" aria-label="Reorder ' + esc(label) +
        ' (drag, or press the up and down arrow keys)" title="Drag to reorder">' + ICON_GRIP + '</button>';
    }
    if (numbered) html += '<span class="lt-rows-num">' + (index + 1) + '</span>';
    html += '<span class="lt-rows-title">' + esc(label) + '</span>';
    html += '</td>';
    columns.forEach(function (c) { html += cellHtml(c, rec.data, index); });
    if (reorderable || removable) {
      html += '<td class="lt-rows-actions">';
      if (reorderable) {
        html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-icon lt-rows-btn" data-rows-action="up" aria-label="Move ' +
          esc(label) + ' up" title="Move up">' + ICON_UP + '</button>';
        html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-icon lt-rows-btn" data-rows-action="down" aria-label="Move ' +
          esc(label) + ' down" title="Move down">' + ICON_DOWN + '</button>';
      }
      if (removable) {
        html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-icon lt-rows-btn lt-rows-btn--remove" data-rows-action="remove" aria-label="' +
          esc((o.removeLabel || 'Delete') + ' ' + label) + '" title="' + esc(o.removeLabel || 'Delete') + '">' + ICON_TRASH + '</button>';
      }
      html += '</td>';
    }
    tr.innerHTML = html;
    if (typeof labtoolsNumberSteppers === 'function') labtoolsNumberSteppers(tr);
    columns.forEach(function (c) {
      if (c.type === 'custom' && typeof c.sync === 'function') {
        const cell = tr.querySelector('td[data-col="' + cssEscape(c.key) + '"]');
        if (cell) c.sync(cell, rec.data);
      }
    });
    applyStatesToRow(tr, rec.id);
    return tr;
  }

  function cssEscape(s) {
    if (typeof CSS !== 'undefined' && CSS && typeof CSS.escape === 'function') return CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /** Refresh numbering, accessible names and up/down disabled states in place. */
  function relabel() {
    if (!tbody) return;
    records.forEach(function (rec, i) {
      const tr = trOf(rec.id);
      if (!tr) return;
      const label = rowLabel(i, rec.data);
      const num = tr.querySelector('.lt-rows-num');
      if (num) num.textContent = String(i + 1);
      const title = tr.querySelector('.lt-rows-title');
      if (title) title.textContent = label;
      const handle = tr.querySelector('.lt-rows-handle');
      if (handle) handle.setAttribute('aria-label', 'Reorder ' + label + ' (drag, or press the up and down arrow keys)');
      const up = tr.querySelector('[data-rows-action="up"]');
      const down = tr.querySelector('[data-rows-action="down"]');
      const rm = tr.querySelector('[data-rows-action="remove"]');
      if (up) { up.setAttribute('aria-label', 'Move ' + label + ' up'); up.disabled = i === 0; }
      if (down) { down.setAttribute('aria-label', 'Move ' + label + ' down'); down.disabled = i === records.length - 1; }
      if (rm) {
        rm.setAttribute('aria-label', (o.removeLabel || 'Delete') + ' ' + label);
        rm.disabled = records.length <= minRows && !blankRow;
      }
      columns.forEach(function (c) {
        const cell = tr.querySelector('td[data-col="' + cssEscape(c.key) + '"]');
        if (!cell) return;
        const ctl = cell.querySelector('[data-field]');
        if (c.type === 'custom') {
          if (typeof c.relabel === 'function') {
            c.relabel(cell, { index: i, label: cellAria(c, i, rec.data), rowLabel: label, esc: esc });
          }
        } else if (ctl) {
          ctl.setAttribute('aria-label', cellAria(c, i, rec.data));
        }
      });
    });
    if (reorderable) tbody.classList.toggle('lt-rows-single', records.length < 2);
  }

  /** Write row data into existing controls without re-rendering the row. */
  function syncRow(tr, rec) {
    columns.forEach(function (c) {
      const cell = tr.querySelector('td[data-col="' + cssEscape(c.key) + '"]');
      if (!cell) return;
      if (c.type === 'custom') {
        if (typeof c.sync === 'function') c.sync(cell, rec.data);
        else if (!cell.contains(document.activeElement)) {
          const msg = cell.querySelector('.lt-rows-msg');
          const msgHtml = msg ? msg.outerHTML : '<p class="lt-rows-msg" aria-live="polite"></p>';
          const idx = indexOfId(rec.id);
          cell.innerHTML = c.render(rec.data, { index: idx, label: cellAria(c, idx, rec.data), rowLabel: rowLabel(idx, rec.data), esc: esc }) + msgHtml;
        }
        return;
      }
      const ctl = cell.querySelector('[data-field]');
      if (!ctl) return;
      const type = c.type || 'text';
      const next = typeof c.format === 'function' ? c.format(rec.data[c.key], rec.data) : labtoolsRowsFormatValue(type, rec.data[c.key]);
      if (type === 'checkbox') {
        if (ctl.checked !== !!next) ctl.checked = !!next;
        return;
      }
      if (ctl.value === next) return;
      // Do not fight the user: if the focused control already parses to the
      // same stored value (e.g. "05" vs 5), leave the text alone.
      if (ctl === document.activeElement) {
        const parsed = typeof c.parse === 'function' ? c.parse(ctl.value, rec.data) : labtoolsRowsParseValue(type, ctl.value);
        if (parsed === rec.data[c.key]) return;
        const s = ctl.selectionStart;
        const e = ctl.selectionEnd;
        ctl.value = next;
        try { ctl.setSelectionRange(Math.min(s, next.length), Math.min(e, next.length)); } catch (_) { /* select */ }
        return;
      }
      ctl.value = next;
    });
  }

  // ── Focus preservation ────────────────────────────────────────────────────

  function captureFocus() {
    const el = document.activeElement;
    if (!tbody || !el || !tbody.contains(el)) return null;
    const tr = el.closest('tr[data-row-id]');
    if (!tr) return null;
    const snap = {
      el: el,
      id: tr.getAttribute('data-row-id'),
      index: indexOfId(tr.getAttribute('data-row-id')),
      field: el.getAttribute('data-field'),
      action: el.getAttribute('data-rows-action'),
      start: null,
      end: null,
    };
    try { snap.start = el.selectionStart; snap.end = el.selectionEnd; } catch (_) { /* not a text control */ }
    return snap;
  }

  function restoreFocus(snap) {
    if (!snap) return;
    let target = snap.el && snap.el.isConnected ? snap.el : null;
    if (!target) {
      // The row went away: focus the same control in the row now at that index.
      const rec = records[Math.min(snap.index, records.length - 1)];
      const tr = rec ? trOf(rec.id) : null;
      if (tr) {
        if (snap.field) target = tr.querySelector('[data-field="' + cssEscape(snap.field) + '"]');
        if (!target && snap.action) target = tr.querySelector('[data-rows-action="' + snap.action + '"]:not(:disabled)');
        if (!target) target = tr.querySelector('[data-field]');
      }
    }
    if (!target) return;
    if (target.disabled && snap.action) {
      const tr = target.closest('tr');
      const alt = tr && tr.querySelector('[data-rows-action]:not(:disabled)');
      if (alt) target = alt;
    }
    if (document.activeElement !== target) {
      try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
    }
    if (snap.start !== null && snap.start !== undefined && target === snap.el) {
      try { target.setSelectionRange(snap.start, snap.end); } catch (_) { /* ignore */ }
    }
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  /** Bring the DOM in line with `records`, reusing <tr>s by id. */
  function reconcile() {
    if (!tbody) return;
    const snap = captureFocus();
    const wanted = {};
    records.forEach(function (r) { wanted[r.id] = true; });
    Array.prototype.slice.call(tbody.children).forEach(function (tr) {
      if (!wanted[tr.getAttribute('data-row-id')]) tbody.removeChild(tr);
    });
    records.forEach(function (rec, i) {
      let tr = trOf(rec.id);
      if (!tr) tr = buildRow(rec, i);
      else syncRow(tr, rec);
      const at = tbody.children[i];
      if (at !== tr) tbody.insertBefore(tr, at || null);
    });
    relabel();
    restoreFocus(snap);
  }

  function rowsCopy() {
    return records.map(function (r) { return copy(r.data); });
  }

  function emit(change) {
    if (typeof o.onChange === 'function') {
      try { o.onChange(rowsCopy(), change); } catch (err) { console.error('labtoolsEditableRows onChange failed:', err); }
    }
  }

  // ── Cell states ───────────────────────────────────────────────────────────

  function applyStatesToRow(tr, id) {
    const rowStates = states[id] || {};
    columns.forEach(function (c) {
      const cell = tr.querySelector('td[data-col="' + cssEscape(c.key) + '"]');
      if (!cell) return;
      const st = rowStates[c.key] || null;
      cell.classList.toggle('is-invalid', !!st && st.state === 'invalid');
      cell.classList.toggle('is-warning', !!st && st.state === 'warning');
      const msg = cell.querySelector('.lt-rows-msg');
      if (msg) {
        const text = st && st.message ? st.message : '';
        if (msg.textContent !== text) msg.textContent = text;
        if (!msg.id) msg.id = instance + '-msg-' + id + '-' + c.key;
      }
      Array.prototype.forEach.call(cell.querySelectorAll('[data-field]'), function (ctl) {
        if (st && st.state === 'invalid') ctl.setAttribute('aria-invalid', 'true');
        else ctl.removeAttribute('aria-invalid');
        if (msg && st && st.message) ctl.setAttribute('aria-describedby', msg.id);
        else ctl.removeAttribute('aria-describedby');
      });
    });
  }

  // ── Live region for reorder announcements ─────────────────────────────────

  let live = null;
  function announce(text) {
    if (!tbody || !tbody.parentNode) return;
    if (!live || !live.isConnected) {
      live = document.createElement('p');
      live.className = 'lt-sr-only';
      live.setAttribute('aria-live', 'polite');
      const host = tbody.parentNode.parentNode || tbody.parentNode;
      host.appendChild(live);
    }
    live.textContent = '';
    setTimeout(function () { if (live) live.textContent = text; }, 30);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  function setRows(list) {
    const old = records;
    records = [];
    (Array.isArray(list) ? list : []).forEach(function (row) {
      records.push(makeRecord(row));
    });
    while (records.length < minRows && blankRow) records.push(makeRecord(blankRow()));
    // Drop states of rows that no longer exist.
    Object.keys(states).forEach(function (id) { if (indexOfId(id) === -1) delete states[id]; });
    reconcile();
    if (old.length || records.length) emit({ type: 'set' });
  }

  function add(row, index) {
    const rec = makeRecord(row || (blankRow ? blankRow() : {}));
    const at = index === undefined || index === null ? records.length
      : Math.max(0, Math.min(records.length, Math.trunc(index)));
    records.splice(at, 0, rec);
    reconcile();
    emit({ type: 'add', id: rec.id, index: at, row: copy(rec.data) });
    return rec.id;
  }

  function remove(id) {
    const i = indexOfId(id);
    if (i === -1) return null;
    const removed = copy(records[i].data);
    let replacedId = null;
    if (records.length <= minRows) {
      if (!blankRow) return null;
      delete states[id];
      const replacement = makeRecord(blankRow());
      replacedId = replacement.id;
      records[i] = replacement;
    } else {
      delete states[id];
      records.splice(i, 1);
    }
    reconcile();
    emit({ type: 'remove', id: id, index: i, row: removed, replacedId: replacedId });
    return removed;
  }

  function move(from, to) {
    const n = records.length;
    if (from < 0 || from >= n || to < 0 || to >= n || from === to) return false;
    const rec = records[from];
    records = labtoolsRowsMove(records, from, to);
    reconcile();
    const rows = rowsCopy();
    if (typeof o.onReorder === 'function') {
      try { o.onReorder(rows, { from: from, to: to, id: rec.id }); } catch (err) { console.error('onReorder failed:', err); }
    }
    emit({ type: 'move', id: rec.id, from: from, to: to, index: to });
    announce(rowLabel(to, rec.data) + ': moved to position ' + (to + 1) + ' of ' + n);
    return true;
  }

  function focusCell(id, key) {
    const tr = trOf(id);
    if (!tr) return false;
    let ctl = null;
    if (key) {
      const cell = tr.querySelector('td[data-col="' + cssEscape(key) + '"]');
      ctl = cell && cell.querySelector('[data-field]');
    }
    if (!ctl) ctl = tr.querySelector('[data-field]');
    if (!ctl) return false;
    ctl.focus();
    if (typeof ctl.select === 'function' && ctl.tagName === 'INPUT' && ctl.type === 'text') {
      try { ctl.select(); } catch (_) { /* ignore */ }
    }
    return true;
  }

  function updateRow(id, patch) {
    const i = indexOfId(id);
    if (i === -1 || !patch) return;
    Object.keys(patch).forEach(function (k) { if (k !== idKey) records[i].data[k] = patch[k]; });
    const tr = trOf(id);
    if (tr) syncRow(tr, records[i]);
  }

  function setCellState(id, key, state, message) {
    if (!states[id]) states[id] = {};
    if (state) states[id][key] = { state: state, message: message || '' };
    else delete states[id][key];
    const tr = trOf(id);
    if (tr) applyStatesToRow(tr, id);
  }

  function clearCellStates() {
    Object.keys(states).forEach(function (id) { delete states[id]; });
    if (!tbody) return;
    Array.prototype.forEach.call(tbody.children, function (tr) {
      applyStatesToRow(tr, tr.getAttribute('data-row-id'));
    });
  }

  // ── Events (delegated) ────────────────────────────────────────────────────

  function handleEdit(e) {
    const ctl = e.target && e.target.closest ? e.target.closest('[data-field]') : null;
    if (!ctl || !tbody.contains(ctl)) return;
    const isToggle = ctl.type === 'checkbox' || ctl.tagName === 'SELECT';
    if (e.type === 'input' && isToggle) return;     // handled on 'change'
    if (e.type === 'change' && !isToggle) return;   // handled on 'input'
    const tr = ctl.closest('tr[data-row-id]');
    const cell = ctl.closest('td[data-col]');
    if (!tr || !cell) return;
    const id = tr.getAttribute('data-row-id');
    const i = indexOfId(id);
    if (i === -1) return;
    const c = colByKey(cell.getAttribute('data-col'));
    if (!c) return;
    const field = ctl.getAttribute('data-field');
    const raw = ctl.type === 'checkbox' ? ctl.checked : ctl.value;
    const data = records[i].data;
    if (c.type === 'custom') {
      if (typeof c.update === 'function') c.update(data, field, raw, ctl);
      else data[field] = raw;
      if (typeof c.sync === 'function') c.sync(cell, data);
    } else {
      data[c.key] = typeof c.parse === 'function' ? c.parse(raw, data) : labtoolsRowsParseValue(c.type || 'text', raw);
    }
    emit({ type: 'input', id: id, key: c.key, field: field, index: i, row: copy(data) });
  }

  function handleClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-rows-action]') : null;
    if (!btn || !tbody.contains(btn) || btn.disabled) return;
    const action = btn.getAttribute('data-rows-action');
    if (action === 'drag') return;
    const tr = btn.closest('tr[data-row-id]');
    const id = tr && tr.getAttribute('data-row-id');
    const i = indexOfId(id);
    if (i === -1) return;
    if (action === 'up') move(i, i - 1);
    else if (action === 'down') move(i, i + 1);
    else if (action === 'remove') remove(id);
  }

  function handleKeydown(e) {
    const handle = e.target && e.target.closest ? e.target.closest('.lt-rows-handle') : null;
    if (handle && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const tr = handle.closest('tr[data-row-id]');
      const i = indexOfId(tr.getAttribute('data-row-id'));
      const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
      e.preventDefault();
      if (to >= 0 && to < records.length) move(i, to);
      return;
    }
    if (drag && e.key === 'Escape') { e.preventDefault(); endDrag(false); }
  }

  // ── Pointer drag on the handle ────────────────────────────────────────────

  let drag = null;

  function pageY(e) { return e.clientY + (window.scrollY || window.pageYOffset || 0); }

  function onPointerDown(e) {
    const handle = e.target && e.target.closest ? e.target.closest('.lt-rows-handle') : null;
    if (!handle || !tbody.contains(handle)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (records.length < 2) return;
    const tr = handle.closest('tr[data-row-id]');
    const from = indexOfId(tr.getAttribute('data-row-id'));
    if (from === -1) return;
    e.preventDefault();
    try { handle.focus({ preventScroll: true }); } catch (_) { handle.focus(); }
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* old browsers */ }
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const trs = records.map(function (r) { return trOf(r.id); });
    const rects = trs.map(function (row) {
      const r = row.getBoundingClientRect();
      return { top: r.top + scrollY, height: r.height };
    });
    drag = {
      pointerId: e.pointerId,
      handle: handle,
      tr: tr,
      trs: trs,
      rects: rects,
      mids: rects.map(function (r) { return r.top + r.height / 2; }),
      from: from,
      to: from,
      startY: pageY(e),
      active: false,
    };
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Gentle auto-scroll near the viewport edges.
    const edge = 48;
    if (drag.active) {
      if (e.clientY < edge) window.scrollBy(0, -12);
      else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 12);
    }
    const dy = pageY(e) - drag.startY;
    if (!drag.active) {
      if (Math.abs(dy) < 5) return;
      drag.active = true;
      drag.tr.classList.add('is-dragging');
      tbody.classList.add('is-reordering');
    }
    e.preventDefault();
    const fromRect = drag.rects[drag.from];
    const centre = fromRect.top + fromRect.height / 2 + dy;
    const to = labtoolsRowsDropIndex(drag.mids, drag.from, centre);
    drag.to = to;
    drag.tr.style.transform = 'translateY(' + Math.round(dy) + 'px)';
    const gap = fromRect.height;
    drag.trs.forEach(function (row, j) {
      if (j === drag.from) return;
      let shift = 0;
      if (to > drag.from && j > drag.from && j <= to) shift = -gap;
      else if (to < drag.from && j >= to && j < drag.from) shift = gap;
      row.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
    });
  }

  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    try { d.handle.releasePointerCapture(d.pointerId); } catch (_) { /* ignore */ }
    d.trs.forEach(function (row) { row.style.transform = ''; });
    d.tr.classList.remove('is-dragging');
    tbody.classList.remove('is-reordering');
    if (commit && d.active && d.to !== d.from) {
      move(d.from, d.to);
      const tr = trOf(records[d.to].id);
      const h = tr && tr.querySelector('.lt-rows-handle');
      if (h) { try { h.focus({ preventScroll: true }); } catch (_) { h.focus(); } }
    }
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(true);
  }

  function onPointerCancel(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag(false);
  }

  if (tbody) {
    tbody.classList.add('lt-rows-body');
    renderHead();
    tbody.addEventListener('input', handleEdit);
    tbody.addEventListener('change', handleEdit);
    tbody.addEventListener('click', handleClick);
    tbody.addEventListener('keydown', handleKeydown);
    tbody.addEventListener('pointerdown', onPointerDown);
    tbody.addEventListener('pointermove', onPointerMove);
    tbody.addEventListener('pointerup', onPointerUp);
    tbody.addEventListener('pointercancel', onPointerCancel);
    tbody.addEventListener('lostpointercapture', function (e) {
      if (drag && e.pointerId === drag.pointerId) endDrag(true);
    });
    records = (Array.isArray(o.rows) ? o.rows : []).map(function (r) { return makeRecord(r); });
    while (records.length < minRows && blankRow) records.push(makeRecord(blankRow()));
    tbody.innerHTML = '';
    reconcile();
  }

  return {
    getRows: rowsCopy,
    setRows: setRows,
    add: add,
    remove: remove,
    move: move,
    focusCell: focusCell,
    getRowIds: function () { return records.map(function (r) { return r.id; }); },
    getRow: function (id) { const i = indexOfId(id); return i === -1 ? null : copy(records[i].data); },
    indexOf: indexOfId,
    updateRow: updateRow,
    setCellState: setCellState,
    clearCellStates: clearCellStates,
    count: function () { return records.length; },
  };
}
