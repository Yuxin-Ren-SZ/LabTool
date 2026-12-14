/**
 * Microplate Layout Planner — UI wiring (tool.js).
 * Pure logic lives in planner-core.js (`mpCore`). Every change goes through
 * `mutate()` (undo snapshot → change → renderAll → autosave), every load
 * (Workbench, CSV, autosave, undo) through `replaceState()` → renderAll, so the
 * plate-type select, corner chips and lists are always in sync with the state.
 */
(function () {
  'use strict';

  const C = window.mpCore;
  const TOOL = 'microplate-layout-planner';
  const STORAGE_KEY = 'labtools:microplate-layout-planner:session:v1';
  const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6];
  const POINTER_SOURCES = ['click', 'toggle', 'rect', 'drag', 'header'];

  labtoolsRegisterToolTypes('microplate-layout-planner', ['plate-layout'], ['plate-layout']);

  let state = C.defaultState();
  const history = C.createHistory(C.HISTORY_LIMIT);
  let clipboard = null;
  let mode = 'select';
  let zoom = 1;
  let fitPpm = 4;
  let overview = false;
  let built = null;          // { type, plateId } of the DOM grid
  let wellEls = new Map();
  const wellSig = new WeakMap();
  let selection = null;
  let binder = null;
  let saver = null;
  let dropzone = null;
  let restoreNotice = null;
  let inspectorTabs = null;
  let svgClipSeq = 0;
  const seg = {};
  const els = {};
  const $ = (id) => document.getElementById(id);
  const esc = labtoolsEscapeHtml;

  // ── Small helpers ────────────────────────────────────────────────────────
  const AP = () => C.activePlate(state);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  function setValue(input, value) {
    if (input && document.activeElement !== input && input.value !== value) input.value = value;
  }
  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function status(msg, tone) { labtoolsSetStatus(els.status, msg, tone || 'info'); }
  function undoToast(msg, tone) {
    labtoolsToast(msg, { tone: tone || 'info', action: { label: 'Undo', onAction: undo } });
  }
  /** Keyed list reconciliation: keeps existing nodes (and focus) in place. */
  function reconcile(container, items, keyOf, create, update) {
    const existing = new Map();
    for (const node of Array.from(container.children)) existing.set(node.dataset.key, node);
    const wanted = items.map((item) => {
      const key = keyOf(item);
      let node = existing.get(key);
      if (!node) { node = create(item); node.dataset.key = key; }
      existing.delete(key);
      update(node, item);
      return node;
    });
    for (const node of existing.values()) node.remove();
    wanted.forEach((node, i) => { if (container.children[i] !== node) container.insertBefore(node, container.children[i] || null); });
  }

  // ── State changes + history ──────────────────────────────────────────────
  /** Apply fn(state) as one undoable step. fn returning false = no-op. */
  function mutate(label, fn) {
    const before = C.snapshot(state);
    const result = fn(state);
    if (result === false) return result;
    C.normalizeState(state);
    if (C.snapshot(state) !== before) {
      history.push(before, label);
      saver.schedule();
    }
    renderAll();
    return result;
  }
  /** UI-pointer change (active field/value, color/label by): no undo step. */
  function setUi(fn) {
    fn(state);
    C.normalizeState(state);
    renderAll();
    saver.schedule();
  }
  /** Replace the whole state (load/import/reset) as one undoable step. */
  function replaceState(next, label) {
    if (restoreNotice) { restoreNotice.dismiss(); restoreNotice = null; }
    const before = C.snapshot(state);
    state = C.normalizeState(next);
    if (label) history.push(before, label);
    clipboard = null;
    if (selection) selection.clear();
    renderAll();
    saver.schedule();
  }
  function undo() {
    const e = history.undo(C.snapshot(state));
    if (!e) return;
    state = C.restoreSnapshot(e.snapshot);
    renderAll();
    saver.schedule();
    status('Undid: ' + e.label);
  }
  function redo() {
    const e = history.redo(C.snapshot(state));
    if (!e) return;
    state = C.restoreSnapshot(e.snapshot);
    renderAll();
    saver.schedule();
    status('Redid: ' + e.label);
  }

  /** Live inline rename: updates as you type, one undo step per edit session. */
  function liveEdit(input, getCurrent, applyName, label) {
    let before = null;
    let original = '';
    input.addEventListener('focus', () => { before = C.snapshot(state); original = getCurrent() || ''; });
    input.addEventListener('input', () => {
      const v = input.value.trim();
      if (v && applyName(v)) {
        renderAll();
        saver.schedule();
      }
    });
    const commit = () => {
      if (!input.value.trim()) { applyName(original); input.value = original; renderAll(); }
      if (before && C.snapshot(state) !== before) { history.push(before, label()); saver.schedule(); renderHistory(); }
      before = C.snapshot(state);
    };
    input.addEventListener('change', commit);
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      else if (e.key === 'Escape') { applyName(original); input.value = original; before = C.snapshot(state); renderAll(); input.blur(); }
    });
  }

  // ── Render ───────────────────────────────────────────────────────────────
  function renderAll() {
    const plate = AP();
    if (selection && selection.format.type !== plate.plateType) selection.setFormat(plate.plateType);
    renderTabs();
    renderPlateHead();
    renderPlate();
    renderPaint();
    renderLegend();
    renderFill();
    renderFields();
    renderHistory();
    renderSelectionState();
    if (overview) renderOverview();
    els.dropzone.hidden = C.totalAssigned(state) > 0;
    if (window.matchMedia && window.matchMedia('print').matches) renderPrintSheet();
  }

  function renderHistory() {
    els.undo.disabled = !history.canUndo;
    els.redo.disabled = !history.canRedo;
    els.undo.title = history.canUndo ? 'Undo ' + history.undoLabel + ' (Ctrl+Z)' : 'Nothing to undo';
    els.redo.title = history.canRedo ? 'Redo ' + history.redoLabel + ' (Ctrl+Shift+Z)' : 'Nothing to redo';
  }

  // Plate tabs (role=tablist, roving tabindex; one shared panel = the canvas card)
  function renderTabs() {
    reconcile(els.tabs, state.plates, (p) => p.id, (p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lt-tab mp-tab';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'canvas-card');
      b.dataset.plate = p.id;
      b.innerHTML = '<span class="mp-tab-name"></span><span class="mp-tab-meta"></span><span class="lt-count"></span>';
      return b;
    }, (b, p) => {
      const on = p.id === state.activePlateId;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      b.querySelector('.mp-tab-name').textContent = p.name;
      b.querySelector('.mp-tab-meta').textContent = p.plateType;
      const n = C.assignedCount(p);
      const count = b.querySelector('.lt-count');
      count.textContent = String(n);
      count.hidden = n === 0;
      b.title = p.name + ' · ' + C.plateLabel(p.plateType) + ' · ' + plural(n, 'labelled well') + ' (double-click to rename)';
    });
  }

  function switchPlate(plateId, focusTab) {
    if (plateId === state.activePlateId) return;
    setUi((s) => { s.activePlateId = plateId; });
    selection.clear();
    if (focusTab) {
      const tab = els.tabs.querySelector('[data-plate="' + plateId + '"]');
      if (tab) tab.focus();
    }
    status('Editing ' + AP().name + '.');
  }

  function renderPlateHead() {
    const plate = AP();
    setValue(els.plateName, plate.name);
    if (els.plateType.value !== plate.plateType) els.plateType.value = plate.plateType;
    reconcile(els.corners, C.CORNERS, (c) => c.id, (c) => {
      const label = document.createElement('label');
      label.className = 'lt-choice-chip';
      label.innerHTML = '<input type="checkbox" data-corner="' + c.id + '" /><span></span>';
      return label;
    }, (label, c) => {
      const input = label.querySelector('input');
      input.checked = plate.cutCorners.indexOf(c.id) !== -1;
      label.querySelector('span').textContent = C.cornerWell(plate.plateType, c.id) + ' corner';
      label.title = c.label + ' corner (' + C.cornerWell(plate.plateType, c.id) + ') is cut';
    });
    els.deletePlate.disabled = state.plates.length <= 1;
  }

  // Plate grid: built once per (plate, format); assignments update wells in place.
  function buildPlate(plate) {
    const type = plate.plateType;
    const fmt = C.plateFormat(type);
    const ref = C.PLATE_REFERENCE_MM[type];
    const ui = C.PLATE_UI_MM;
    const frame = els.frame.style;
    frame.setProperty('--mp-x0', ref.a1ColOffsetMm);
    frame.setProperty('--mp-y0', ref.a1RowOffsetMm);
    frame.setProperty('--mp-pitch', ref.pitchMm);
    frame.setProperty('--mp-well', ref.wellDiameterMm);
    frame.setProperty('--mp-colmid', Math.max(ref.a1RowOffsetMm - ref.wellDiameterMm / 2, ui.colLabelBandMm) / 2);
    frame.setProperty('--mp-rowmid', Math.max(ref.a1ColOffsetMm - ref.wellDiameterMm / 2, ui.rowLabelBandMm) / 2);
    els.grid.dataset.plate = type;
    els.grid.dataset.shape = ref.shape;
    let h = '<div role="row" class="mp-row"><span role="presentation"></span>';
    for (let c = 0; c < fmt.cols; c++) {
      h += '<div role="columnheader" class="mp-axis mp-axis--col" data-col-header="' + c + '" style="--c:' + c + '">' +
        '<button type="button" tabindex="-1" aria-label="Column ' + (c + 1) + '">' + (c + 1) + '</button></div>';
    }
    h += '</div>';
    for (let r = 0; r < fmt.rows; r++) {
      const rl = fmt.rowLabels[r];
      h += '<div role="row" class="mp-row"><div role="rowheader" class="mp-axis mp-axis--row" data-row-header="' + r + '" style="--r:' + r + '">' +
        '<button type="button" tabindex="-1" aria-label="Row ' + rl + '">' + rl + '</button></div>';
      for (let c = 0; c < fmt.cols; c++) {
        const id = rl + (c + 1);
        h += '<div role="gridcell" class="mp-well" data-well="' + id + '" style="--r:' + r + ';--c:' + c + '">' +
          '<span class="mp-well-id">' + id + '</span><span class="mp-well-label"></span><span class="mp-well-short"></span></div>';
      }
      h += '</div>';
    }
    els.grid.innerHTML = h;
    wellEls = new Map();
    els.grid.querySelectorAll('[data-well]').forEach((el) => wellEls.set(el.dataset.well, el));
    built = { type, plateId: plate.id };
    applySize();
  }

  function renderPlate() {
    const plate = AP();
    if (!built || built.type !== plate.plateType) buildPlate(plate);
    built.plateId = plate.id;
    els.grid.setAttribute('aria-label', plate.name + ', ' + C.plateLabel(plate.plateType));
    for (const [id, el] of wellEls) {
      const rec = plate.assignments[id];
      const rawColor = C.colorForWell(state, plate, id);
      const color = C.isHexColor(rawColor) ? rawColor : '';
      const label = C.labelForWell(state, plate, id);
      const sig = (rec ? 1 : 0) + '|' + color + '|' + label;
      if (wellSig.get(el) === sig) continue;
      wellSig.set(el, sig);
      el.classList.toggle('has-data', !!rec);
      el.classList.toggle('is-colored', !!color);
      el.classList.toggle('has-label', !!label);
      if (color) {
        el.style.setProperty('--mp-fill', color);
        el.style.setProperty('--mp-ink', labtoolsContrastText(color));
      } else {
        el.style.removeProperty('--mp-fill');
        el.style.removeProperty('--mp-ink');
      }
      el.children[1].textContent = label;
      el.children[2].textContent = C.groupInitials(label);
    }
    renderOutline();
    if (binder) binder.refresh();
  }

  function wellA11yLabel(id) {
    const plate = AP();
    const rec = plate.assignments[id];
    if (!rec) return id + ', empty';
    const parts = [id];
    for (const f of state.fields) {
      const v = C.displayValue(state, f.id, rec[f.id]);
      if (v) parts.push(f.name + ' ' + v);
    }
    return parts.join(', ');
  }

  // ── Size / zoom (from the stage container, never the window) ─────────────
  function computeFit() {
    const stage = els.stage;
    const cs = getComputedStyle(stage);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const w = stage.clientWidth - padX;
    const maxH = parseFloat(cs.maxHeight);
    if (w <= 0) return false;
    const byW = w / C.PLATE_UI_MM.outerWidth;
    const byH = Number.isFinite(maxH) ? (maxH - padY - 2) / C.PLATE_UI_MM.outerHeight : Infinity;
    const next = labtoolsClamp(Math.min(byW, byH), 1.2, 10);
    if (Math.abs(next - fitPpm) < 0.01) return false;
    fitPpm = next;
    return true;
  }

  function currentPpm() { return fitPpm * zoom; }

  function applySize() {
    const ppm = currentPpm();
    els.frame.style.setProperty('--mp-ppm', String(Math.round(ppm * 1000) / 1000));
    const plate = AP();
    const ref = C.PLATE_REFERENCE_MM[plate.plateType];
    els.grid.dataset.labelMode = C.labelMode(ref.wellDiameterMm * ppm);
    els.zoomFit.textContent = zoom === 1 ? 'Fit' : Math.round(zoom * 100) + '%';
    els.zoomFit.setAttribute('aria-label', zoom === 1 ? 'Zoom: fit to window' : 'Zoom ' + Math.round(zoom * 100) + '%, reset to fit');
    els.zoomOut.disabled = zoom <= ZOOM_STEPS[0];
    els.zoomIn.disabled = zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
    renderOutline();
  }

  function renderOutline() {
    const ppm = currentPpm();
    const w = C.PLATE_UI_MM.outerWidth * ppm;
    const h = C.PLATE_UI_MM.outerHeight * ppm;
    const cut = C.cutSizePx(w, h, ppm);
    const pts = C.framePoints(w, h, cut, AP().cutCorners);
    els.outline.setAttribute('viewBox', '0 0 ' + w.toFixed(2) + ' ' + h.toFixed(2));
    els.outlinePath.setAttribute('d', pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ') + ' Z');
  }

  function setZoom(next) {
    zoom = labtoolsClamp(next, ZOOM_STEPS[0], ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    applySize();
  }
  function zoomStep(dir) {
    const i = ZOOM_STEPS.findIndex((z) => z >= zoom - 1e-9);
    const idx = dir > 0 ? Math.min(ZOOM_STEPS.length - 1, (ZOOM_STEPS[i] > zoom + 1e-9 ? i : i + 1))
      : Math.max(0, i - 1);
    setZoom(ZOOM_STEPS[idx]);
  }
  let fitRaf = 0;
  function scheduleFit() {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => { fitRaf = 0; if (computeFit()) applySize(); });
  }

  // ── Selection ────────────────────────────────────────────────────────────
  function selectedIds() { return selection ? selection.values() : []; }

  function describeIds(ids) {
    if (!ids.length) return 'No wells selected';
    if (ids.length === 1) return '1 well selected · ' + ids[0];
    let r0 = Infinity; let r1 = -1; let c0 = Infinity; let c1 = -1;
    for (const id of ids) {
      const p = labtoolsParseWellId(id);
      r0 = Math.min(r0, p.row); r1 = Math.max(r1, p.row); c0 = Math.min(c0, p.col); c1 = Math.max(c1, p.col);
    }
    const rect = (r1 - r0 + 1) * (c1 - c0 + 1) === ids.length;
    return ids.length + ' wells selected' + (rect ? ' · ' + labtoolsWellId(r0, c0) + '–' + labtoolsWellId(r1, c1) : '');
  }

  function renderSelectionState() {
    const ids = selectedIds();
    const n = ids.length;
    els.selSummary.textContent = describeIds(ids) + (clipboard ? ' · ' + plural(clipboard.cells.length, 'well') + ' copied' : '');
    els.selCount.textContent = String(n);
    els.clipCount.textContent = clipboard ? String(clipboard.cells.length) : '0';
    els.assign.disabled = n === 0 || overview;
    els.assign.textContent = n ? 'Assign to ' + plural(n, 'well') : 'Assign';
    els.clear.disabled = n === 0 || overview;
    els.copy.disabled = n === 0 || overview;
    els.paste.disabled = !clipboard || overview;
    renderFillButtons();
  }

  function onGestureEnd(values, info) {
    if (mode === 'select') return;
    if (POINTER_SOURCES.indexOf(info.source) === -1) return;
    paintWells(values);
  }
  function paintWells(ids) {
    if (!ids.length) return;
    const plate = AP();
    const field = C.getField(state, state.activeFieldId);
    if (!field) return;
    if (mode === 'erase') {
      const n = mutate('Erase ' + field.name, (s) => C.clearWells(s, plate.id, ids, field.id) > 0);
      status(n === false ? 'Nothing to erase there.' : 'Cleared ' + field.name + ' in ' + plural(ids.length, 'well') + '.');
    } else {
      const value = activeValue(field);
      if (!value) { status(field.kind === 'category' ? 'Add or pick a ' + field.name + ' value first.' : 'Type a ' + field.name + ' value first.', 'warn'); }
      else {
        mutate('Paint ' + field.name, (s) => C.assign(s, plate.id, ids, field.id, value) > 0);
        status('Painted ' + field.name + ' = “' + C.displayValue(state, field.id, value) + '” on ' + plural(ids.length, 'well') + '.', 'success');
      }
    }
    // Each stroke starts fresh so the next click always registers.
    queueMicrotask(() => selection.clear());
  }

  function onActivate(id) {
    if (mode === 'select') { assignToSelection(); return; }
    const ids = selectedIds();
    paintWells(ids.length ? ids : [id]);
  }

  function updateModeHelp() {
    const field = C.getField(state, state.activeFieldId);
    const fname = field ? field.name : 'value';
    els.modeHelp.textContent = mode === 'paint'
      ? 'Click or drag across wells to paint the ' + fname + ' value below. Hold then drag on touch.'
      : mode === 'erase'
        ? 'Click or drag across wells to clear their ' + fname + '.'
        : 'Click, drag or use the arrow keys to select wells, then assign a value.';
  }

  function setMode(next) {
    mode = next === 'paint' || next === 'erase' ? next : 'select';
    if (binder) binder.setOptions({ dragMode: mode === 'select' ? 'rect' : 'paint' });
    if (mode !== 'select' && selection) selection.clear();
    els.grid.dataset.mode = mode;
    updateModeHelp();
    if (seg.mode && seg.mode.get() !== mode) seg.mode.set(mode, { silent: true });
  }

  // ── Inspector: Paint ─────────────────────────────────────────────────────
  function toHex6(hex) {
    const s = String(hex || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return ((window.LABTOOLS_PALETTE && window.LABTOOLS_PALETTE[0]) || '').toLowerCase();
  }

  function syncSelect(select, items, selectedValue) {
    const opts = Array.from(select.options);
    const same = opts.length === items.length &&
      items.every((it, i) => opts[i].value === it.value && opts[i].textContent === it.label);
    if (!same) {
      select.innerHTML = '';
      for (const it of items) {
        const opt = document.createElement('option');
        opt.value = it.value;
        opt.textContent = it.label;
        select.appendChild(opt);
      }
    }
    const target = selectedValue || '';
    if (select.value !== target) select.value = target;
  }

  function activeValue(field) {
    if (!field) return '';
    if (field.kind === 'category') return state.activeCatByField[field.id] || '';
    return els.textValue.value.trim();
  }

  function pulseWells(ids) {
    for (const id of ids) {
      const el = wellEls.get(id);
      if (!el) continue;
      el.classList.remove('is-pasted');
      void el.offsetWidth;
      el.classList.add('is-pasted');
    }
    setTimeout(() => {
      for (const id of ids) {
        const el = wellEls.get(id);
        if (el) el.classList.remove('is-pasted');
      }
    }, 550);
  }

  function renderPaint() {
    syncSelect(els.activeField, state.fields.map((f) => ({ value: f.id, label: f.name })), state.activeFieldId);
    updateModeHelp();
    const field = C.getField(state, state.activeFieldId);
    if (!field) {
      els.valueList.hidden = true;
      els.addValueRow.hidden = true;
      els.textValueRow.hidden = true;
      return;
    }
    if (field.kind === 'category') {
      els.valueList.hidden = false;
      els.addValueRow.hidden = false;
      els.textValueRow.hidden = true;
      const list = C.cats(state, field.id);
      const legendRows = C.legend(state, field.id, AP());
      const counts = new Map(legendRows.map((r) => [r.id, r]));
      const activeId = state.activeCatByField[field.id];
      const multi = state.plates.length > 1;
      reconcile(els.valueList, list, (c) => field.id + ':' + c.id, (c) => {
        const row = document.createElement('div');
        row.className = 'mp-value';
        row.setAttribute('role', 'radio');
        row.dataset.field = field.id;
        row.dataset.cat = c.id;
        row.innerHTML =
          '<label class="mp-color" title="Change color"><input type="color" /></label>' +
          '<input type="text" class="lt-input lt-input-sm mp-value-name" maxlength="40" autocomplete="off" />' +
          '<span class="lt-count"></span>' +
          '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon mp-value-del" title="Delete value">×</button>';
        const nameInput = row.querySelector('.mp-value-name');
        const colorInput = row.querySelector('.mp-color input');
        const delBtn = row.querySelector('.mp-value-del');
        const selectCat = () => {
          if (state.activeCatByField[row.dataset.field] !== row.dataset.cat) {
            setUi((s) => { s.activeCatByField[row.dataset.field] = row.dataset.cat; });
          }
        };
        row.addEventListener('click', (e) => {
          if (e.target.closest('.mp-value-del')) return;
          selectCat();
        });
        nameInput.addEventListener('focus', selectCat);
        liveEdit(
          nameInput,
          () => { const cur = C.getCat(state, row.dataset.field, row.dataset.cat); return cur ? cur.name : ''; },
          (v) => C.renameCategory(state, row.dataset.field, row.dataset.cat, v),
          () => 'Rename value'
        );
        let colorBefore = null;
        colorInput.addEventListener('input', () => {
          if (!colorBefore) colorBefore = C.snapshot(state);
          if (C.setCategoryColor(state, row.dataset.field, row.dataset.cat, colorInput.value)) renderAll();
        });
        colorInput.addEventListener('change', () => {
          if (colorBefore && C.snapshot(state) !== colorBefore) {
            history.push(colorBefore, 'Change color');
            saver.schedule();
            renderHistory();
          }
          colorBefore = null;
        });
        delBtn.addEventListener('click', () => deleteCategoryAction(row.dataset.field, row.dataset.cat));
        return row;
      }, (row, c) => {
        row.dataset.field = field.id;
        row.dataset.cat = c.id;
        const on = activeId === c.id;
        const firstFallback = !activeId && list[0] && list[0].id === c.id;
        row.classList.toggle('is-active', on);
        row.setAttribute('aria-checked', on ? 'true' : 'false');
        row.tabIndex = on || firstFallback ? 0 : -1;
        row.setAttribute('aria-label', 'Select ' + c.name);
        const safeColor = C.isHexColor(c.color) ? c.color : '';
        const nameInput = row.querySelector('.mp-value-name');
        setValue(nameInput, c.name);
        nameInput.setAttribute('aria-label', 'Rename ' + c.name);
        const colorLabel = row.querySelector('.mp-color');
        colorLabel.style.backgroundColor = safeColor;
        const colorInput = colorLabel.querySelector('input');
        setValue(colorInput, toHex6(c.color));
        colorInput.setAttribute('aria-label', 'Color for ' + c.name);
        const info = counts.get(c.id) || { count: 0, total: 0 };
        const countEl = row.querySelector('.lt-count');
        countEl.textContent = String(info.count);
        countEl.title = multi
          ? plural(info.count, 'well') + ' on this plate (' + info.total + ' across all plates)'
          : plural(info.count, 'well');
        row.querySelector('.mp-value-del').setAttribute('aria-label', 'Delete ' + c.name);
      });
    } else {
      els.valueList.hidden = true;
      els.addValueRow.hidden = true;
      els.textValueRow.hidden = false;
      els.textValueLabel.textContent = field.name + ' value';
      els.textValue.placeholder = 'Enter ' + field.name.toLowerCase();
      const seen = new Set();
      for (const p of state.plates) {
        for (const w of Object.keys(p.assignments)) {
          const v = p.assignments[w][field.id];
          if (v) seen.add(String(v));
        }
      }
      const opts = Array.from(seen).sort();
      const sig = opts.join('\u0000');
      if (els.textValueOptions.dataset.sig !== sig) {
        els.textValueOptions.dataset.sig = sig;
        els.textValueOptions.innerHTML = opts.map((v) => '<option value="' + esc(v) + '"></option>').join('');
      }
    }
  }

  function addCategoryFromInput() {
    const field = C.getField(state, state.activeFieldId);
    if (!field || field.kind !== 'category') return;
    const raw = els.newCatName.value.trim();
    let created = null;
    mutate('Add value', (s) => {
      created = C.addCategory(s, field.id, raw);
      return !!created;
    });
    if (created) {
      els.newCatName.value = '';
      status('Added “' + created.name + '” to ' + field.name + '.', 'success');
    }
  }

  async function deleteCategoryAction(fieldId, catId) {
    const cat = C.getCat(state, fieldId, catId);
    if (!cat) return;
    const used = C.categoryUsage(state, fieldId, catId);
    if (used > 0) {
      const ok = await labtoolsConfirmDialog({
        title: 'Delete “' + cat.name + '”?',
        message: 'This value is used in ' + plural(used, 'well') + ' and will be cleared from them. You can undo this.',
        confirmText: 'Delete',
        danger: true,
      });
      if (!ok) return;
    }
    mutate('Delete ' + cat.name, (s) => C.deleteCategory(s, fieldId, catId) >= 0);
    undoToast('Deleted “' + cat.name + '”.');
  }

  function assignToSelection() {
    const ids = selectedIds();
    if (!ids.length || overview) return;
    const field = C.getField(state, state.activeFieldId);
    if (!field) return;
    const value = activeValue(field);
    if (!value) {
      status(field.kind === 'category' ? 'Add or pick a ' + field.name + ' value first.' : 'Type a ' + field.name + ' value first.', 'warn');
      if (field.kind === 'category') els.newCatName.focus();
      else els.textValue.focus();
      return;
    }
    const changed = mutate('Assign ' + field.name, (s) => C.assign(s, AP().id, ids, field.id, value) > 0);
    if (changed === false) status('Selected wells already have that value.');
    else status('Assigned ' + field.name + ' = “' + C.displayValue(state, field.id, value) + '” to ' + plural(ids.length, 'well') + '.', 'success');
  }

  function clearSelection() {
    const ids = selectedIds();
    if (!ids.length || overview) return;
    const changed = mutate('Clear wells', (s) => C.clearWells(s, AP().id, ids) > 0);
    if (changed === false) status('Selected wells are already empty.');
    else undoToast('Cleared ' + plural(ids.length, 'well') + '.');
  }

  function copySelection() {
    const ids = selectedIds();
    if (!ids.length || overview) return;
    clipboard = C.copyWells(state, AP().id, ids);
    renderSelectionState();
    status('Copied ' + plural(clipboard.cells.length, 'well') + '. Select a target well and press Paste (Ctrl+V).');
  }

  function pasteSelection() {
    if (overview) return;
    if (!clipboard) { status('Copy wells first before pasting.', 'warn'); return; }
    const ids = selectedIds();
    const anchor = ids[0] || (selection && selection.focus) || 'A1';
    let res = null;
    mutate('Paste wells', (s) => {
      res = C.pasteWells(s, AP().id, clipboard, anchor);
      return res.pasted.length > 0;
    });
    if (res && res.pasted.length) {
      selection.set(res.pasted);
      pulseWells(res.pasted);
      status('Pasted ' + plural(res.pasted.length, 'well') + ' at ' + anchor +
        (res.skipped ? ' (' + res.skipped + ' off-plate skipped)' : '') + '.', 'success');
    }
  }

  // ── Inspector: Legend ────────────────────────────────────────────────────
  function renderLegend() {
    syncSelect(els.colorBy, C.categoryFields(state).map((f) => ({ value: f.id, label: f.name })), state.colorFieldId);
    syncSelect(els.labelBy, state.fields.map((f) => ({ value: f.id, label: f.name })), state.labelFieldId);
    const rows = state.colorFieldId ? C.legend(state, state.colorFieldId, AP()) : [];
    const multi = state.plates.length > 1;
    els.legendHint.hidden = !(multi && rows.length > 0);
    if (!rows.length) {
      els.legendList.innerHTML = '<li class="mp-legend-empty">No category values yet.</li>';
      return;
    }
    els.legendList.innerHTML = rows.map((r) => {
      const countText = multi ? r.count + ' / ' + r.total : String(r.count);
      const countTitle = multi
        ? plural(r.count, 'well') + ' on ' + AP().name + ', ' + r.total + ' total'
        : plural(r.count, 'well');
      const safeColor = C.isHexColor(r.color) ? r.color : '';
      const swatchStyle = safeColor ? ' style="background:' + esc(safeColor) + '"' : '';
      return '<li>' +
        '<span class="lt-swatch"' + swatchStyle + '></span>' +
        '<span class="mp-legend-name" title="' + esc(r.name) + '">' + esc(r.name) + '</span>' +
        '<span class="mp-legend-count" title="' + esc(countTitle) + '">' + esc(countText) + '</span>' +
      '</li>';
    }).join('');
  }

  // ── Inspector: Fill tools ────────────────────────────────────────────────
  let seriesFieldId = 'sample';

  function resolveSeriesField() {
    if (C.getField(state, seriesFieldId)) return seriesFieldId;
    if (C.getField(state, 'sample')) return (seriesFieldId = 'sample');
    return (seriesFieldId = state.activeFieldId || (state.fields[0] ? state.fields[0].id : ''));
  }

  function readSeriesOpts() {
    const modeVal = seg.seriesMode ? seg.seriesMode.get() : 'numbered';
    const start = labtoolsParseNumber(els.seriesStart.value);
    if (!Number.isFinite(start)) return { ok: false, error: 'Start must be a number.' };
    const opts = {
      fieldId: els.seriesField.value || resolveSeriesField(),
      mode: modeVal,
      prefix: els.seriesPrefix.value,
      suffix: els.seriesSuffix.value,
      start,
      direction: seg.seriesDir ? seg.seriesDir.get() : 'across',
      repeat: Math.max(1, Number(els.seriesRepeat.value) || 1),
    };
    if (modeVal === 'dilution') {
      const factor = labtoolsParseNumber(els.seriesFactor.value);
      if (!Number.isFinite(factor) || factor <= 0) return { ok: false, error: 'Fold must be greater than 0.' };
      opts.factor = factor;
    } else {
      const step = labtoolsParseNumber(els.seriesStep.value);
      if (!Number.isFinite(step)) return { ok: false, error: 'Step must be a number.' };
      opts.step = step;
    }
    return { ok: true, opts };
  }

  /** "A1–A3" for a filled rectangle, else "5 wells". */
  function rangeText(ids) {
    if (!ids.length) return 'no wells';
    if (ids.length === 1) return ids[0];
    let r0 = Infinity; let r1 = -1; let c0 = Infinity; let c1 = -1;
    for (const id of ids) {
      const p = labtoolsParseWellId(id);
      r0 = Math.min(r0, p.row); r1 = Math.max(r1, p.row); c0 = Math.min(c0, p.col); c1 = Math.max(c1, p.col);
    }
    return (r1 - r0 + 1) * (c1 - c0 + 1) === ids.length
      ? labtoolsWellId(r0, c0) + '–' + labtoolsWellId(r1, c1)
      : plural(ids.length, 'well');
  }

  function renderFill() {
    const fid = resolveSeriesField();
    syncSelect(els.seriesField, state.fields.map((f) => ({ value: f.id, label: f.name + (f.kind === 'category' ? ' (category)' : '') })), fid);
    const isDil = (seg.seriesMode ? seg.seriesMode.get() : 'numbered') === 'dilution';
    els.seriesStepField.hidden = isDil;
    els.seriesFactorField.hidden = !isDil;
    renderFillButtons();
  }

  function renderFillButtons() {
    const ids = overview ? [] : selectedIds();
    const n = ids.length;

    // What the fill tools will act on
    els.fillStatus.textContent = overview
      ? 'Open a single plate to use the fill tools.'
      : n ? 'Using the selection: ' + describeIds(ids).replace(/ selected/, '') + '.'
        : 'Select wells on the plate first. Fill tools work on the selection.';
    els.fillStatus.classList.toggle('is-ready', n > 0);

    // Replicate: a worked example from the real selection, plus overwrite/edge warnings
    const factor = Number(seg.repFactor ? seg.repFactor.get() : 3) || 3;
    const dir = seg.repDir ? seg.repDir.get() : 'across';
    const copies = factor - 1;
    const where = dir === 'down' ? 'below' : 'to the right';
    const copyText = plural(copies, 'copy', 'copies') + ' ' + where;
    const plan = n ? C.replicatePlan(state, AP().id, ids, { factor, direction: dir }) : null;
    if (!plan) {
      const eg = ['S1', 'S2', 'S3'];
      const out = [];
      for (const v of eg) for (let k = 0; k < factor; k++) out.push(v);
      els.repHelp.textContent = 'Each well gets ' + copyText + '. Example: S1 S2 S3 ' +
        (dir === 'down' ? 'in a column' : 'in a row') + ' → ' + out.join(' ') + '.';
    } else {
      els.repHelp.textContent = rangeText(ids) + ' → ' + rangeText(plan.targets) +
        ': each well gets ' + copyText + '. The other selected wells shift ' + (dir === 'down' ? 'down' : 'right') + ' to make room.';
    }
    const warns = [];
    if (plan && plan.overwrites) warns.push('Replaces data in ' + plural(plan.overwrites, 'well') + ' outside the selection.');
    if (plan && plan.skipped) warns.push(plural(plan.skipped, 'copy', 'copies') + ' would fall off the plate and are skipped.');
    els.repWarn.textContent = warns.join(' ');
    els.repWarn.hidden = !warns.length;
    els.repBtn.disabled = !plan || !plan.targets.length;
    els.repBtn.textContent = plan ? 'Replicate ' + plural(n, 'well') + ' into ' + plural(plan.targets.length, 'well') : 'Replicate';

    // Series: a well-by-well preview
    const parsed = readSeriesOpts();
    if (!parsed.ok) {
      els.seriesMsg.textContent = parsed.error;
      els.seriesPreview.textContent = '';
      els.seriesBtn.disabled = true;
      els.seriesBtn.textContent = 'Fill series';
      return;
    }
    els.seriesMsg.textContent = '';
    const field = C.getField(state, parsed.opts.fieldId);
    const catNote = field && field.kind === 'category' ? ' New names are added as ' + field.name + ' values.' : '';
    if (!n) {
      els.seriesPreview.textContent = 'Gives ' + C.seriesValues(parsed.opts, 4).join(', ') + ', …' + catNote;
    } else {
      const wells = C.orderWells(ids, parsed.opts.direction);
      const vals = C.seriesValues(parsed.opts, wells.length);
      const pair = (i) => wells[i] + ' = ' + vals[i];
      const shown = wells.length <= 4
        ? wells.map((w, i) => pair(i))
        : [pair(0), pair(1), pair(2), '…', pair(wells.length - 1)];
      els.seriesPreview.textContent = shown.join(', ') + '.' + catNote;
    }
    els.seriesBtn.disabled = n === 0 || !parsed.opts.fieldId;
    els.seriesBtn.textContent = n ? 'Fill ' + plural(n, 'well') : 'Fill series';
  }

  function runReplicate() {
    const ids = selectedIds();
    if (!ids.length || overview) return;
    const factor = Number(seg.repFactor.get()) || 3;
    const direction = seg.repDir.get() || 'across';
    let res = null;
    mutate('Replicate ×' + factor + ' ' + direction, (s) => {
      res = C.replicate(s, AP().id, ids, { factor, direction });
      return res.targets.length > 0;
    });
    if (res && res.targets.length) {
      selection.set(res.targets);
      pulseWells(res.targets);
      const notes = [];
      if (res.overwrites) notes.push(res.overwrites + ' replaced');
      if (res.skipped) notes.push(res.skipped + ' off-plate skipped');
      undoToast('Replicated into ' + plural(res.targets.length, 'well') + (notes.length ? ' (' + notes.join(', ') + ')' : '') + '.', 'success');
    }
  }

  function runSeriesFill() {
    const ids = selectedIds();
    if (!ids.length || overview) return;
    const parsed = readSeriesOpts();
    if (!parsed.ok) return;
    let res = null;
    mutate('Fill series', (s) => {
      res = C.seriesFill(s, AP().id, ids, parsed.opts);
      return res.wells.length > 0;
    });
    if (res && res.wells.length) {
      pulseWells(res.wells);
      const first = res.values[0];
      const last = res.values[res.values.length - 1];
      status('Filled ' + plural(res.wells.length, 'well') + ' (' + first + (res.values.length > 1 ? ' … ' + last : '') + ').', 'success');
    }
  }

  // ── Inspector: Fields editor ─────────────────────────────────────────────
  /** Distinct text values per text field, across all plates. */
  function textValueCounts() {
    const sets = new Map();
    for (const p of state.plates) {
      for (const w of Object.keys(p.assignments)) {
        const rec = p.assignments[w];
        for (const k of Object.keys(rec)) {
          if (!sets.has(k)) sets.set(k, new Set());
          sets.get(k).add(String(rec[k]));
        }
      }
    }
    return sets;
  }

  function paintWithField(fieldId) {
    if (state.activeFieldId !== fieldId) setUi((s) => { s.activeFieldId = fieldId; });
    if (inspectorTabs) inspectorTabs.select('paint');
    els.activeField.focus();
  }

  function renderFields() {
    const catCount = C.categoryFields(state).length;
    const distinct = textValueCounts();
    reconcile(els.fieldList, state.fields, (f) => f.id, (f) => {
      const row = document.createElement('div');
      row.className = 'mp-field';
      row.innerHTML =
        '<div class="mp-field-top">' +
          '<input type="text" class="lt-input lt-input-sm mp-field-name" maxlength="32" autocomplete="off" />' +
          '<span class="mp-field-count"></span>' +
          '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon mp-field-del">×</button>' +
        '</div>' +
        '<div class="mp-field-meta">' +
          '<span class="lt-badge mp-field-kind"></span>' +
          '<span class="mp-field-values"></span>' +
          '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm mp-field-paint">Paint</button>' +
        '</div>';
      const nameInput = row.querySelector('.mp-field-name');
      liveEdit(
        nameInput,
        () => { const cur = C.getField(state, row.dataset.key); return cur ? cur.name : ''; },
        (v) => C.renameField(state, row.dataset.key, v),
        () => 'Rename field'
      );
      row.querySelector('.mp-field-del').addEventListener('click', () => deleteFieldAction(row.dataset.key));
      row.querySelector('.mp-field-paint').addEventListener('click', () => paintWithField(row.dataset.key));
      return row;
    }, (row, f) => {
      const active = f.id === state.activeFieldId;
      row.classList.toggle('is-active', active);
      row.title = active ? 'This is the field the Paint tab is using' : '';
      const isCat = f.kind === 'category';
      const kind = row.querySelector('.mp-field-kind');
      kind.textContent = isCat ? 'Category' : 'Text';
      kind.className = 'lt-badge mp-field-kind ' + (isCat ? 'lt-badge-blue' : 'lt-badge-default');
      const nameInput = row.querySelector('.mp-field-name');
      setValue(nameInput, f.name);
      nameInput.setAttribute('aria-label', 'Rename field ' + f.name);
      nameInput.title = 'Click to rename';
      const used = C.fieldUsage(state, f.id);
      const countEl = row.querySelector('.mp-field-count');
      countEl.textContent = plural(used, 'well');
      countEl.title = plural(used, 'well') + ' with a ' + f.name + ' value' + (state.plates.length > 1 ? ', all plates' : '');
      let values;
      if (isCat) {
        const names = C.cats(state, f.id).map((c) => c.name);
        values = names.length ? plural(names.length, 'value') + ': ' + names.join(', ') : 'No values yet. Add them on the Paint tab.';
      } else {
        const d = distinct.has(f.id) ? distinct.get(f.id).size : 0;
        values = d ? plural(d, 'different value') : 'Not used yet';
      }
      const valuesEl = row.querySelector('.mp-field-values');
      valuesEl.textContent = values;
      valuesEl.title = values;
      const paintBtn = row.querySelector('.mp-field-paint');
      paintBtn.setAttribute('aria-label', 'Paint with ' + f.name);
      paintBtn.title = 'Open the Paint tab with ' + f.name + ' selected';
      const protectedLast = isCat && catCount <= 1;
      const delBtn = row.querySelector('.mp-field-del');
      delBtn.disabled = protectedLast;
      delBtn.setAttribute('aria-label', 'Delete field ' + f.name);
      delBtn.title = protectedLast ? 'At least one category field is required' : 'Delete field ' + f.name;
    });
  }

  function addFieldFromInput() {
    const name = els.newFieldName.value.trim();
    if (!name) {
      els.newFieldName.focus();
      status('Enter a name for the new field.', 'warn');
      return;
    }
    const kind = els.newFieldKind.value === 'category' ? 'category' : 'text';
    let added = null;
    mutate('Add field ' + name, (s) => {
      added = C.addField(s, name, kind);
      return !!added;
    });
    if (added) {
      els.newFieldName.value = '';
      status('Added ' + kind + ' field “' + added.name + '”.', 'success');
    }
  }

  async function deleteFieldAction(fieldId) {
    const field = C.getField(state, fieldId);
    if (!field) return;
    if (field.kind === 'category' && C.categoryFields(state).length <= 1) return;
    const used = C.fieldUsage(state, fieldId);
    const ok = await labtoolsConfirmDialog({
      title: 'Delete field “' + field.name + '”?',
      message: used
        ? 'This removes “' + field.name + '” from ' + plural(used, 'well') + '. You can undo this.'
        : 'Remove this unused field from the layout?',
      confirmText: 'Delete field',
      danger: true,
    });
    if (!ok) return;
    mutate('Delete field ' + field.name, (s) => C.deleteField(s, fieldId) >= 0);
    undoToast('Deleted field “' + field.name + '”.');
  }

  // ── Inline plate tab rename + plate actions ──────────────────────────────
  function startTabRename(tab) {
    const plateId = tab.dataset.plate;
    const plate = C.getPlate(state, plateId);
    if (!plate) return;
    if (plateId !== state.activePlateId) switchPlate(plateId, false);
    const liveTab = els.tabs.querySelector('[data-plate="' + plateId + '"]') || tab;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'lt-input lt-input-sm mp-tab-input';
    input.maxLength = 40;
    input.value = plate.name;
    input.setAttribute('aria-label', 'Rename ' + plate.name);
    liveTab.hidden = true;
    liveTab.parentNode.insertBefore(input, liveTab);
    input.focus();
    input.select();

    let finished = false;
    const finish = (commit, refocus) => {
      if (finished) return;
      finished = true;
      const next = input.value.trim();
      input.remove();
      liveTab.hidden = false;
      if (commit && next && next !== plate.name) {
        mutate('Rename plate', (s) => C.renamePlate(s, plateId, next));
      }
      if (refocus) {
        const nextTab = els.tabs.querySelector('[data-plate="' + plateId + '"]');
        if (nextTab) nextTab.focus();
      }
    };
    input.addEventListener('blur', () => finish(true, false));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true, true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false, true); }
    });
  }

  async function onPlateTypeChange() {
    const plate = AP();
    const nextType = els.plateType.value;
    if (nextType === plate.plateType) return;
    const lost = C.countOutside(plate, nextType);
    if (lost > 0) {
      const ok = await labtoolsConfirmDialog({
        title: 'Switch to ' + C.plateLabel(nextType) + '?',
        message: plural(lost, 'labelled well') + ' outside the smaller plate will be removed. You can undo this.',
        confirmText: 'Switch format',
        danger: true,
      });
      if (!ok) {
        els.plateType.value = plate.plateType;
        return;
      }
    }
    mutate('Change format to ' + nextType + '-well', (s) => {
      C.setPlateType(s, plate.id, nextType);
      return true;
    });
    selection.clear();
    status('Switched ' + plate.name + ' to ' + C.plateLabel(nextType) +
      (lost ? ' (' + plural(lost, 'well') + ' trimmed)' : '') + '.');
  }

  async function onDeletePlate() {
    if (state.plates.length <= 1) return;
    const plate = AP();
    const n = C.assignedCount(plate);
    const ok = await labtoolsConfirmDialog({
      title: 'Delete “' + plate.name + '”?',
      message: n
        ? 'This plate has ' + plural(n, 'labelled well') + '. You can undo after deleting.'
        : 'Remove this empty plate from the session?',
      confirmText: 'Delete plate',
      danger: true,
    });
    if (!ok) return;
    mutate('Delete ' + plate.name, (s) => C.removePlate(s, plate.id));
    selection.clear();
    undoToast('Deleted “' + plate.name + '”.');
  }

  async function onReset() {
    const ok = await labtoolsConfirmDialog({
      title: 'Reset the layout?',
      message: 'This resets all plates, fields and well assignments to a blank 96-well plate. You can undo this.',
      confirmText: 'Reset',
      danger: true,
    });
    if (!ok) return;
    replaceState(C.defaultState(), 'Reset');
    setOverview(false);
    setZoom(1);
    undoToast('Reset to a blank 96-well layout.');
  }

  // ── SVG plate renderer (overview, print, PNG) ────────────────────────────
  function plateSvgBody(plate, opts) {
    const o = opts || {};
    const fmt = C.plateFormat(plate.plateType);
    const ref = C.PLATE_REFERENCE_MM[plate.plateType];
    const ui = C.PLATE_UI_MM;
    const pts = C.framePoints(ui.outerWidth, ui.outerHeight, ui.cornerCutMm, plate.cutCorners);
    const dPath = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ') + ' Z';
    const colMid = Math.max(ref.a1RowOffsetMm - ref.wellDiameterMm / 2, ui.colLabelBandMm) / 2;
    const rowMid = Math.max(ref.a1ColOffsetMm - ref.wellDiameterMm / 2, ui.rowLabelBandMm) / 2;
    const axisFont = Math.min(ref.pitchMm * 0.62, 2.8);
    const showText = o.showWellText !== false && ref.wellDiameterMm >= 5;
    const defaultInk = cssVar('--text', 'currentColor');
    let out = '<path class="mp-svg-frame" d="' + dPath + '" />';

    for (let c = 0; c < fmt.cols; c++) {
      const x = ref.a1ColOffsetMm + c * ref.pitchMm;
      out += '<text class="mp-svg-axis" x="' + x.toFixed(2) + '" y="' + colMid.toFixed(2) +
        '" text-anchor="middle" dominant-baseline="central" font-size="' + axisFont.toFixed(2) + '">' + (c + 1) + '</text>';
    }
    for (let r = 0; r < fmt.rows; r++) {
      const y = ref.a1RowOffsetMm + r * ref.pitchMm;
      out += '<text class="mp-svg-axis" x="' + rowMid.toFixed(2) + '" y="' + y.toFixed(2) +
        '" text-anchor="middle" dominant-baseline="central" font-size="' + axisFont.toFixed(2) + '">' + fmt.rowLabels[r] + '</text>';
    }

    const d = ref.wellDiameterMm;
    const rad = d / 2;
    const rx = (d * 0.18).toFixed(2);
    const clipPrefix = 'mp-clip-' + (++svgClipSeq) + '-';
    const clipRad = (rad * 0.92).toFixed(2);
    const clipHalf = rad * 0.92;
    const clipSize = (d * 0.92).toFixed(2);
    let defs = '';
    for (let r = 0; r < fmt.rows; r++) {
      const cy = ref.a1RowOffsetMm + r * ref.pitchMm;
      for (let c = 0; c < fmt.cols; c++) {
        const cx = ref.a1ColOffsetMm + c * ref.pitchMm;
        const id = labtoolsWellId(r, c);
        const rec = plate.assignments[id];
        const rawColor = C.colorForWell(state, plate, id);
        const color = C.isHexColor(rawColor) ? rawColor : '';
        const label = C.labelForWell(state, plate, id);
        const cls = 'mp-svg-well' + (color ? ' is-colored' : rec ? ' is-data' : '');
        const styleAttr = color ? ' style="fill:' + esc(color) + '"' : '';
        if (ref.shape === 'round') {
          out += '<circle class="' + cls + '" cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="' + rad.toFixed(2) + '"' + styleAttr + ' />';
        } else {
          out += '<rect class="' + cls + '" x="' + (cx - rad).toFixed(2) + '" y="' + (cy - rad).toFixed(2) +
            '" width="' + d.toFixed(2) + '" height="' + d.toFixed(2) + '" rx="' + rx + '"' + styleAttr + ' />';
        }
        if (showText && (d >= 10 || label)) {
          const clipId = clipPrefix + id;
          if (ref.shape === 'round') {
            defs += '<clipPath id="' + clipId + '"><circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="' + clipRad + '" /></clipPath>';
          } else {
            defs += '<clipPath id="' + clipId + '"><rect x="' + (cx - clipHalf).toFixed(2) + '" y="' + (cy - clipHalf).toFixed(2) +
              '" width="' + clipSize + '" height="' + clipSize + '" rx="' + rx + '" /></clipPath>';
          }
          const ink = color ? labtoolsContrastText(color) : defaultInk;
          out += '<g clip-path="url(#' + clipId + ')">';
          if (d >= 10) {
            const idSize = Math.min(d * 0.19, 3.0);
            const lblSize = Math.min(d * 0.14, 2.5);
            const chord = 0.78 * d;
            const maxChars = Math.max(3, Math.floor(chord / (lblSize * 0.68)));
            const yId = label ? cy - d * 0.13 : cy;
            out += '<text class="mp-svg-text" x="' + cx.toFixed(2) + '" y="' + yId.toFixed(2) +
              '" text-anchor="middle" dominant-baseline="central" font-size="' + idSize.toFixed(2) +
              '" fill="' + esc(ink) + '" opacity="0.8">' + esc(id) + '</text>';
            if (label) {
              const clipped = label.length > maxChars ? label.slice(0, maxChars - 1) + '…' : label;
              out += '<text class="mp-svg-text" x="' + cx.toFixed(2) + '" y="' + (cy + d * 0.18).toFixed(2) +
                '" text-anchor="middle" dominant-baseline="central" font-size="' + lblSize.toFixed(2) +
                '" fill="' + esc(ink) + '">' + esc(clipped) + '</text>';
            }
          } else if (label) {
            out += '<text class="mp-svg-text" x="' + cx.toFixed(2) + '" y="' + cy.toFixed(2) +
              '" text-anchor="middle" dominant-baseline="central" font-size="2.2" fill="' + esc(ink) + '">' +
              esc(C.groupInitials(label)) + '</text>';
          }
          out += '</g>';
        }
      }
    }
    return (defs ? '<defs>' + defs + '</defs>' : '') + out;
  }

  function buildPlateSvgHtml(plate, className, ariaLabel) {
    const ui = C.PLATE_UI_MM;
    const cls = className ? ' class="' + esc(className) + '"' : '';
    const lbl = ariaLabel ? ' role="img" aria-label="' + esc(ariaLabel) + '"' : ' aria-hidden="true"';
    return '<svg xmlns="http://www.w3.org/2000/svg"' + cls + lbl +
      ' viewBox="0 0 ' + ui.outerWidth + ' ' + ui.outerHeight + '">' +
      plateSvgBody(plate) + '</svg>';
  }

  // ── Overview (All plates) ────────────────────────────────────────────────
  function setOverview(on) {
    overview = !!on;
    els.viewAll.setAttribute('aria-pressed', overview ? 'true' : 'false');
    els.viewAll.textContent = overview ? 'Edit plate' : 'All plates';
    els.stage.hidden = overview;
    els.overview.hidden = !overview;
    if (overview) renderOverview();
    else scheduleFit();
    renderSelectionState();
  }

  function renderOverview() {
    els.overview.innerHTML = state.plates.map((p) => {
      const active = p.id === state.activePlateId;
      const n = C.assignedCount(p);
      return '<button type="button" class="mp-overview-plate" data-plate="' + esc(p.id) + '"' +
        (active ? ' aria-current="true"' : '') + '>' +
        '<span class="mp-overview-title">' + esc(p.name) + '</span>' +
        '<span class="mp-overview-meta">' + esc(C.plateLabel(p.plateType)) + ' · ' + esc(plural(n, 'labelled well')) + '</span>' +
        buildPlateSvgHtml(p, '', '') +
      '</button>';
    }).join('');
  }

  // ── Print bench sheet ────────────────────────────────────────────────────
  function formatCornerSummary(plate) {
    if (!plate.cutCorners.length) return 'No cut corner';
    return 'Cut corner: ' + plate.cutCorners.map((c) => C.cornerWell(plate.plateType, c) + ' (' + C.cornerLabel(c) + ')').join(', ');
  }

  function renderPrintSheet() {
    const totalPlates = state.plates.length;
    const colorField = C.getField(state, state.colorFieldId);
    els.printSheet.innerHTML = state.plates.map((plate, idx) => {
      const assigned = C.assignedCount(plate);
      const legendRows = state.colorFieldId ? C.legend(state, state.colorFieldId, plate) : [];
      const table = C.wellTable(state, plate);
      const meta = [
        C.plateLabel(plate.plateType),
        formatCornerSummary(plate),
        plural(assigned, 'labelled well'),
        totalPlates > 1 ? 'Plate ' + (idx + 1) + ' of ' + totalPlates : '',
      ].filter(Boolean).join(' · ');

      const ref = C.PLATE_REFERENCE_MM[plate.plateType];
      const usesInitials = ref.wellDiameterMm >= 5 && ref.wellDiameterMm < 10 && state.labelFieldId === state.colorFieldId;
      const legendHtml = legendRows.length
        ? '<ul class="mp-print-legend">' + legendRows.map((r) => {
          const safeColor = C.isHexColor(r.color) ? r.color : '';
          const swatchStyle = safeColor ? ' style="background:' + esc(safeColor) + '"' : '';
          const abbr = usesInitials ? C.groupInitials(r.name) : '';
          const text = (abbr ? abbr + ' · ' : '') + r.name + ' (' + r.count + ')';
          return '<li><span class="lt-swatch"' + swatchStyle + '></span><span>' + esc(text) + '</span></li>';
        }).join('') + '</ul>'
        : '';

      const tableHtml = table.rows.length
        ? '<table class="lt-table mp-print-table"><thead><tr><th>Well</th>' +
          table.columns.map((c) => '<th>' + esc(c) + '</th>').join('') +
          '</tr></thead><tbody>' +
          table.rows.map((row) =>
            '<tr><td>' + esc(row.well) + '</td>' +
            row.cells.map((v) => '<td>' + esc(v) + '</td>').join('') +
            '</tr>'
          ).join('') + '</tbody></table>'
        : '<p class="lt-help">No wells assigned on this plate.</p>';

      return '<article class="mp-print-plate">' +
        '<header class="mp-print-head"><h2>' + esc(plate.name) + '</h2><p>' + esc(meta) +
        (colorField ? ' · Colored by ' + esc(colorField.name) : '') + '</p></header>' +
        buildPlateSvgHtml(plate, 'mp-print-map', plate.name + ' map') +
        legendHtml +
        tableHtml +
      '</article>';
    }).join('');
  }

  // ── Export (CSV, PNG, Print) + Export menu ───────────────────────────────
  function exportCsv() {
    const filename = C.exportFileName(state, 'csv');
    const csv = labtoolsToCsv(C.csvRows(state), { eol: '\n' });
    labtoolsDownloadText(filename, csv, 'text/csv;charset=utf-8');
    status('Exported ' + filename + '.', 'success');
  }

  function exportPng() {
    const W = 1920;
    const H = 1080;
    const pad = 48;
    const headerH = 72;
    const legendRows = state.colorFieldId ? C.legend(state, state.colorFieldId) : [];
    const legendH = legendRows.length ? 92 : 24;
    const gridX = pad;
    const gridY = pad + headerH;
    const gridW = W - pad * 2;
    const gridH = H - gridY - legendH - pad;
    const n = state.plates.length;
    const cols = n === 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
    const rows = Math.ceil(n / cols);
    const gap = 28;
    const cellW = (gridW - gap * (cols - 1)) / cols;
    const cellH = (gridH - gap * (rows - 1)) / rows;
    const titleH = 34;
    const aspect = C.PLATE_UI_MM.outerWidth / C.PLATE_UI_MM.outerHeight;
    const colorField = C.getField(state, state.colorFieldId);
    const labelField = C.getField(state, state.labelFieldId);
    const bg = cssVar('--surface', 'white');
    const ink = cssVar('--text', 'black');
    const subInk = cssVar('--text-secondary', ink);
    const font = cssVar('--font', 'system-ui, sans-serif');

    let inner = '';
    const title = n === 1
      ? state.plates[0].name + ' — ' + C.plateLabel(state.plates[0].plateType)
      : 'Microplate Layout (' + plural(n, 'plate') + ')';
    const subtitle = [
      plural(C.totalAssigned(state), 'labelled well'),
      colorField ? 'Color: ' + colorField.name : '',
      labelField ? 'Label: ' + labelField.name : '',
    ].filter(Boolean).join(' · ');
    inner += '<text x="' + pad + '" y="' + (pad + 26) + '" font-family="' + esc(font) +
      '" font-size="28" font-weight="700" fill="' + esc(ink) + '">' + esc(title) + '</text>';
    inner += '<text x="' + pad + '" y="' + (pad + 52) + '" font-family="' + esc(font) +
      '" font-size="16" fill="' + esc(subInk) + '">' + esc(subtitle) + '</text>';

    state.plates.forEach((plate, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x0 = gridX + c * (cellW + gap);
      const y0 = gridY + r * (cellH + gap);
      const availH = Math.max(40, cellH - titleH);
      let pw = cellW;
      let ph = pw / aspect;
      if (ph > availH) { ph = availH; pw = ph * aspect; }
      const px = x0 + (cellW - pw) / 2;
      const py = y0 + titleH + (availH - ph) / 2;
      if (n > 1) {
        inner += '<text x="' + px.toFixed(1) + '" y="' + (y0 + 22).toFixed(1) + '" font-family="' + esc(font) +
          '" font-size="17" font-weight="700" fill="' + esc(ink) + '">' +
          esc(plate.name + ' · ' + plate.plateType + '-well (' + C.assignedCount(plate) + ')') + '</text>';
      }
      inner += '<svg x="' + px.toFixed(1) + '" y="' + py.toFixed(1) + '" width="' + pw.toFixed(1) + '" height="' + ph.toFixed(1) +
        '" viewBox="0 0 ' + C.PLATE_UI_MM.outerWidth + ' ' + C.PLATE_UI_MM.outerHeight + '">' +
        plateSvgBody(plate) + '</svg>';
    });

    if (legendRows.length) {
      const ly = H - pad - legendH + 28;
      let lx = pad;
      let rowY = ly;
      for (const item of legendRows) {
        const text = item.name + ' (' + item.total + ')';
        const estW = 28 + text.length * 9.5 + 24;
        if (lx + estW > W - pad && lx > pad) { lx = pad; rowY += 32; }
        const safeColor = C.isHexColor(item.color) ? item.color : '';
        inner += '<rect x="' + lx.toFixed(1) + '" y="' + (rowY - 13).toFixed(1) + '" width="16" height="16" rx="3" fill="' +
          esc(safeColor || subInk) + '" stroke="' + esc(cssVar('--swatch-ring', subInk)) + '" stroke-width="1" />';
        inner += '<text x="' + (lx + 24).toFixed(1) + '" y="' + rowY.toFixed(1) + '" font-family="' + esc(font) +
          '" font-size="16" font-weight="600" fill="' + esc(ink) + '">' + esc(text) + '</text>';
        lx += estW;
      }
    }

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;width:1920px;height:1080px;pointer-events:none;';
    host.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
      inner + '</svg>';
    document.body.appendChild(host);
    const svgEl = host.firstElementChild;
    const filename = C.exportFileName(state, 'png');
    labtoolsExportPng(svgEl, filename, { scale: 1, background: bg }).then(() => {
      status('Exported ' + filename + '.', 'success');
    }).catch((err) => {
      console.error('PNG export failed:', err);
      labtoolsToast('Could not export PNG image.', { tone: 'danger' });
    }).finally(() => {
      host.remove();
    });
  }

  function setMenuOpen(open, focusItem) {
    els.exportMenu.hidden = !open;
    els.exportBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      els.exportMenu.style.transform = '';
      const r = els.exportMenu.getBoundingClientRect();
      const pad = 8;
      const vw = document.documentElement.clientWidth;
      let dx = 0;
      if (r.right > vw - pad) dx = (vw - pad) - r.right;
      if (r.left + dx < pad) dx = pad - r.left;
      if (dx) els.exportMenu.style.transform = 'translateX(' + Math.round(dx) + 'px)';
      if (focusItem) {
        const first = els.exportMenu.querySelector('[role="menuitem"]');
        if (first) first.focus();
      }
    } else {
      els.exportMenu.style.transform = '';
    }
  }

  // ── CSV Import ───────────────────────────────────────────────────────────
  async function handleImportFiles(files) {
    const file = files && files[0];
    if (!file) return;
    try {
      const buf = await labtoolsReadFileAsArrayBuffer(file);
      const text = labtoolsDecodeText(buf);
      const res = C.importCsv(text, state);
      els.importInput.value = '';
      if (!res.ok) {
        els.importError.textContent = res.error;
        els.importError.hidden = false;
        status(res.error, 'danger');
        return;
      }
      els.importError.hidden = true;
      replaceState(res.state, 'Import CSV');
      setOverview(false);
      undoToast('Imported ' + plural(res.plates, 'plate') + ' (' + plural(res.wells, 'well') + ', ' + plural(res.fields, 'field') + ').', 'success');
    } catch (err) {
      els.importInput.value = '';
      const msg = 'Could not read CSV file: ' + (err && err.message ? err.message : String(err));
      els.importError.textContent = msg;
      els.importError.hidden = false;
      status(msg, 'danger');
    }
  }

  // ── Global keyboard shortcuts ────────────────────────────────────────────
  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    return !!el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
  }

  function onDocumentKeydown(e) {
    if (e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape' && !els.exportMenu.hidden) {
      e.preventDefault();
      setMenuOpen(false, false);
      els.exportBtn.focus();
      return;
    }
    if (isEditableTarget(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && !e.altKey) {
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) { e.preventDefault(); redo(); }
      else if (key === 'c' && !e.shiftKey && selectedIds().length) { e.preventDefault(); copySelection(); }
      else if (key === 'v' && !e.shiftKey && clipboard) { e.preventDefault(); pasteSelection(); }
    } else if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace')) {
      if (selectedIds().length) { e.preventDefault(); clearSelection(); }
    }
  }

  // ── Bootstrap ────────────────────────────────────────────────────────────
  function cacheElements() {
    els.app = $('mp-app');
    els.tabs = $('plate-tabs');
    els.addPlate = $('add-plate-btn');
    els.undo = $('undo-btn');
    els.redo = $('redo-btn');
    els.zoomOut = $('zoom-out-btn');
    els.zoomFit = $('zoom-fit-btn');
    els.zoomIn = $('zoom-in-btn');
    els.viewAll = $('view-all-btn');
    els.plateName = $('plate-name');
    els.plateType = $('plate-type');
    els.corners = $('corner-toggles');
    els.dupPlate = $('duplicate-plate-btn');
    els.deletePlate = $('delete-plate-btn');
    els.importError = $('import-error');
    els.stage = $('plate-stage');
    els.frame = $('plate-frame');
    els.outline = $('plate-outline');
    els.outlinePath = $('plate-outline-path');
    els.grid = $('plate-grid');
    els.overview = $('overview-stage');
    els.selSummary = $('selection-summary');
    els.status = $('status-line');
    els.dropzone = $('import-dropzone');
    els.importInput = $('import-csv-input');
    els.importBtn = $('import-csv-btn');
    els.exportBtn = $('export-btn');
    els.exportMenu = $('export-menu');
    els.resetBtn = $('reset-btn');
    els.selCount = $('selected-count');
    els.modeHelp = $('mode-help');
    els.activeField = $('active-field');
    els.valueList = $('value-list');
    els.addValueRow = $('add-value-row');
    els.newCatName = $('new-cat-name');
    els.addCatBtn = $('add-cat-btn');
    els.textValueRow = $('text-value-row');
    els.textValueLabel = $('text-value-label');
    els.textValue = $('text-value');
    els.textValueOptions = $('text-value-options');
    els.assign = $('assign-btn');
    els.clear = $('clear-btn');
    els.copy = $('copy-btn');
    els.paste = $('paste-btn');
    els.clipCount = $('clipboard-count');
    els.colorBy = $('color-by');
    els.labelBy = $('label-by');
    els.legendHint = $('legend-hint');
    els.legendList = $('legend-list');
    els.fillStatus = $('fill-status');
    els.repHelp = $('rep-help');
    els.repWarn = $('rep-warn');
    els.repBtn = $('replicate-btn');
    els.seriesField = $('series-field');
    els.seriesPrefix = $('series-prefix');
    els.seriesStart = $('series-start');
    els.seriesStepField = $('series-step-field');
    els.seriesStep = $('series-step');
    els.seriesFactorField = $('series-factor-field');
    els.seriesFactor = $('series-factor');
    els.seriesSuffix = $('series-suffix');
    els.seriesRepeat = $('series-repeat');
    els.seriesPreview = $('series-preview');
    els.seriesMsg = $('series-msg');
    els.seriesBtn = $('series-btn');
    els.fieldList = $('field-list');
    els.newFieldName = $('new-field-name');
    els.newFieldKind = $('new-field-kind');
    els.addFieldBtn = $('add-field-btn');
    els.printSheet = $('print-sheet');
  }

  function init() {
    cacheElements();

    // Populate plate formats dropdown
    els.plateType.innerHTML = C.PLATE_TYPES.map((t) => {
      const f = C.plateFormat(t);
      return '<option value="' + t + '">' + t + '-well (' + f.rows + ' × ' + f.cols + ')</option>';
    }).join('');

    // Autosave setup + restore
    const defaultSessionSig = JSON.stringify(C.toSession(C.defaultState()));
    saver = labtoolsAutosave({
      key: STORAGE_KEY,
      version: 1,
      getState: () => {
        const s = C.toSession(state);
        return JSON.stringify(s) === defaultSessionSig ? null : s;
      },
      applyState: (saved) => {
        const restored = C.fromSession(saved);
        if (restored) state = restored;
      },
    });
    const restored = saver.restore();

    // Shared plate selection + DOM binder
    selection = labtoolsWellSelection({
      format: AP().plateType,
      onChange: () => renderSelectionState(),
    });
    binder = labtoolsBindPlateSelection(els.grid, {
      selection,
      wellElement: (id) => wellEls.get(id) || null,
      wellLabel: wellA11yLabel,
      onActivate,
      onGestureEnd,
      dragMode: 'rect',
      touchDrag: 'longpress',
    });

    // Segmented controls & inspector tabs
    inspectorTabs = labtoolsTabs('#inspector-tabs', { initial: 'paint' });
    seg.mode = labtoolsSegmented('#mode-seg', { value: 'select', onChange: (v) => setMode(v) });
    seg.repFactor = labtoolsSegmented('#rep-factor', { value: '3', onChange: () => renderFill() });
    seg.repDir = labtoolsSegmented('#rep-dir', { value: 'across', onChange: () => renderFill() });
    seg.seriesMode = labtoolsSegmented('#series-mode', { value: 'numbered', onChange: () => renderFill() });
    seg.seriesDir = labtoolsSegmented('#series-dir', { value: 'across', onChange: () => renderFillButtons() });

    // Dropzone for CSV import
    dropzone = labtoolsDropzone(els.dropzone, {
      input: els.importInput,
      accept: '.csv,.tsv,.txt,text/csv',
      onFiles: handleImportFiles,
    });
    els.importBtn.addEventListener('click', () => els.importInput.click());

    // Toolbar: plate tabs
    els.tabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (tab && els.tabs.contains(tab)) switchPlate(tab.dataset.plate, false);
    });
    els.tabs.addEventListener('dblclick', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (tab && els.tabs.contains(tab)) startTabRename(tab);
    });
    els.tabs.addEventListener('keydown', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (!tab || !els.tabs.contains(tab)) return;
      if (e.key === 'F2') { e.preventDefault(); startTabRename(tab); return; }
      const list = Array.from(els.tabs.querySelectorAll('[role="tab"]'));
      const i = list.indexOf(tab);
      let next = null;
      if (e.key === 'ArrowRight') next = list[(i + 1) % list.length];
      else if (e.key === 'ArrowLeft') next = list[(i - 1 + list.length) % list.length];
      else if (e.key === 'Home') next = list[0];
      else if (e.key === 'End') next = list[list.length - 1];
      if (next) { e.preventDefault(); switchPlate(next.dataset.plate, true); }
    });

    els.addPlate.addEventListener('click', () => {
      mutate('Add plate', (s) => { C.addPlate(s); return true; });
      selection.clear();
      setOverview(false);
      status('Added ' + AP().name + '.', 'success');
    });
    els.undo.addEventListener('click', undo);
    els.redo.addEventListener('click', redo);
    els.zoomOut.addEventListener('click', () => zoomStep(-1));
    els.zoomIn.addEventListener('click', () => zoomStep(1));
    els.zoomFit.addEventListener('click', () => setZoom(1));
    els.viewAll.addEventListener('click', () => setOverview(!overview));

    // Plate header controls
    liveEdit(els.plateName, () => AP().name, (v) => C.renamePlate(state, AP().id, v), () => 'Rename plate');
    els.plateType.addEventListener('change', onPlateTypeChange);
    els.corners.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-corner]');
      if (!input) return;
      mutate('Toggle cut corner', (s) => C.setCorner(s, AP().id, input.dataset.corner, input.checked));
    });
    els.dupPlate.addEventListener('click', () => {
      const srcName = AP().name;
      mutate('Duplicate plate', (s) => !!C.duplicatePlate(s, AP().id));
      selection.clear();
      setOverview(false);
      status('Duplicated ' + srcName + ' as ' + AP().name + '.', 'success');
    });
    els.deletePlate.addEventListener('click', onDeletePlate);
    els.resetBtn.addEventListener('click', onReset);

    // Overview click -> edit that plate
    els.overview.addEventListener('click', (e) => {
      const btn = e.target.closest('.mp-overview-plate[data-plate]');
      if (!btn) return;
      switchPlate(btn.dataset.plate, false);
      setOverview(false);
    });

    // Export menu
    els.exportBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMenuOpen(els.exportMenu.hidden, false);
    });
    els.exportBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.exportMenu.hidden) {
        e.preventDefault();
        setMenuOpen(false, false);
        els.exportBtn.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        if (els.exportMenu.hidden) { e.preventDefault(); setMenuOpen(true, true); }
      }
    });
    els.exportMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[role="menuitem"]');
      if (!item) return;
      setMenuOpen(false, false);
      const act = item.dataset.action;
      if (act === 'csv') exportCsv();
      else if (act === 'png') exportPng();
      else if (act === 'print') { renderPrintSheet(); window.print(); }
    });
    els.exportMenu.addEventListener('keydown', (e) => {
      const items = Array.from(els.exportMenu.querySelectorAll('[role="menuitem"]'));
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); setMenuOpen(false, false); els.exportBtn.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    });
    document.addEventListener('click', (e) => {
      if (!els.exportMenu.hidden && !els.exportMenu.contains(e.target) && e.target !== els.exportBtn) {
        setMenuOpen(false, false);
      }
    });

    // Paint panel
    els.activeField.addEventListener('change', () => {
      setUi((s) => { s.activeFieldId = els.activeField.value; });
    });
    els.valueList.addEventListener('keydown', (e) => {
      const row = e.target;
      if (!row || !row.classList || !row.classList.contains('mp-value')) return;
      const rows = Array.from(els.valueList.querySelectorAll('.mp-value'));
      const i = rows.indexOf(row);
      let next = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = rows[(i + 1) % rows.length];
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = rows[(i - 1 + rows.length) % rows.length];
      else if (e.key === 'Home') next = rows[0];
      else if (e.key === 'End') next = rows[rows.length - 1];
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setUi((s) => { s.activeCatByField[row.dataset.field] = row.dataset.cat; });
        return;
      }
      if (next) {
        e.preventDefault();
        setUi((s) => { s.activeCatByField[next.dataset.field] = next.dataset.cat; });
        next.focus();
      }
    });
    els.addCatBtn.addEventListener('click', addCategoryFromInput);
    els.newCatName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCategoryFromInput(); } });
    els.textValue.addEventListener('keydown', (e) => { if (e.key === 'Enter' && selectedIds().length) { e.preventDefault(); assignToSelection(); } });
    els.assign.addEventListener('click', assignToSelection);
    els.clear.addEventListener('click', clearSelection);
    els.copy.addEventListener('click', copySelection);
    els.paste.addEventListener('click', pasteSelection);

    // Legend selects
    els.colorBy.addEventListener('change', () => setUi((s) => { s.colorFieldId = els.colorBy.value; }));
    els.labelBy.addEventListener('change', () => setUi((s) => { s.labelFieldId = els.labelBy.value; }));

    // Fill tools
    els.repBtn.addEventListener('click', runReplicate);
    els.seriesField.addEventListener('change', () => { seriesFieldId = els.seriesField.value; renderFillButtons(); });
    for (const input of [els.seriesPrefix, els.seriesStart, els.seriesStep, els.seriesFactor, els.seriesSuffix, els.seriesRepeat]) {
      input.addEventListener('input', renderFillButtons);
      input.addEventListener('change', renderFillButtons);
    }
    els.seriesBtn.addEventListener('click', runSeriesFill);

    // Fields editor
    els.addFieldBtn.addEventListener('click', addFieldFromInput);
    els.newFieldName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFieldFromInput(); } });

    // ResizeObserver on stage container (never window.innerWidth) + drawer event
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(scheduleFit).observe(els.stage);
    }
    window.addEventListener('resize', scheduleFit);
    window.addEventListener('labtools:workbench-drawer', scheduleFit);

    // Print bench sheet hooks
    window.addEventListener('beforeprint', renderPrintSheet);
    if (window.matchMedia) {
      const mql = window.matchMedia('print');
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', (e) => { if (e.matches) renderPrintSheet(); });
      }
    }

    // Document-level keyboard shortcuts
    document.addEventListener('keydown', onDocumentKeydown);

    // Workbench integration
    labtoolsWireWorkbench({
      tool: TOOL,
      saveButton: '#wb-save-btn',
      loadButton: '#wb-load-btn',
      serialize: () => C.serialize(state),
      apply: (data) => {
        els.importError.hidden = true;
        replaceState(C.fromPayload(data), 'Load from Workbench');
        setOverview(false);
        setZoom(1);
      },
      hasData: () => C.totalAssigned(state) > 0 || state.plates.length > 1,
      suggestLabel: () => (state.plates.length > 1 ? state.plates.length + ' plates' : AP().name),
      metadata: (payload) => {
        const plates = payload.plates || [];
        const wells = plates.reduce((n, p) => n + Object.keys(p.assignments || {}).length, 0);
        return { plates: plates.length, wells };
      },
    });

    // Test hooks (contract)
    labtoolsRegisterTestHooks(TOOL, {
      serialize: () => C.serialize(state),
      apply: (data) => {
        els.importError.hidden = true;
        replaceState(C.fromPayload(data), 'Load layout');
        setOverview(false);
        setZoom(1);
        return true;
      },
      state: () => {
        const plate = AP();
        return {
          plateCount: state.plates.length,
          activePlate: plate.name,
          activePlateType: plate.plateType,
          plateType: plate.plateType,
          cutCorners: plate.cutCorners.slice(),
          assignedCount: C.assignedCount(plate),
          totalAssigned: C.totalAssigned(state),
          fieldCount: state.fields.length,
          selected: selectedIds(),
          mode,
          zoom,
          overview,
          canUndo: history.canUndo,
          canRedo: history.canRedo,
        };
      },
    });

    // Initial render
    setMode('select');
    renderAll();
    if (computeFit()) applySize();

    if (restored.restored) {
      restoreNotice = labtoolsRestoreNotice(els.app, {
        savedAt: restored.savedAt,
        message: 'Restored your previous plate layout.',
        onStartFresh: () => {
          restoreNotice = null;
          saver.clear();
          history.clear();
          replaceState(C.defaultState());
          setOverview(false);
          setZoom(1);
          status('Started a fresh 96-well layout.');
        },
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
