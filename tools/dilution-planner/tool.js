/**
 * Dilution & Serial Dilution Planner — tool wiring (tools/dilution-planner/tool.js)
 *
 * The wrapper around the shared dilution core (D-26). Four modes:
 *   - Simple (mode id `single`, the default): the shared C₁V₁ calculator
 *     (assets/js/labtools-dilution-ui.js) — fill any three, the blank one is
 *     previewed in grey; Calculate confirms it and adds it to the log.
 *   - Multi-step (intermediates, regular or best-accuracy plan), Serial
 *     (constant fold) and Custom series (serial or parallel), which share a
 *     stock card (C₁ + unit, available volume, molecular weight, diluent).
 * All maths lives in assets/js/labtools-dilution.js (D-25, D-26).
 *
 * Storage: session autosave `labtools:dilution-planner:session:v1`; the
 * low-volume threshold, planning floor and smallest intermediate are a
 * separate browser preference `labtools:dilution-planner:prefs:v1`
 * ({ minUL, floorUL, minInterUL }) that Workbench loads never change; the
 * Simple calculation log is `labtools:dilution-planner:log:v1` (last 50).
 *
 * Test contract: hooks serialize() → dilution-plan payload,
 * apply(data, 'dilution-plan'|'sample-list'|'conc-data'), state() →
 * { mode, ok, committed, kind, solve, unit, rows, stockUL, diluentUL, minUL, best, errorRel,
 *   logCount }, sampleList() → sample-list payload | null, reset() → defaults
 * with the session (and log) cleared; #wb-save-btn / #wb-load-btn; the
 * calculator's ids use the prefix `dp-s-` (#dp-s-c1, #dp-s-v1, #dp-s-c2,
 * #dp-s-v2, #dp-s-calc, #dp-s-status).
 */
(function () {
  'use strict';

  var TOOL = 'dilution-planner';
  var STORAGE_KEY = 'labtools:dilution-planner:session:v1';
  var PREFS_KEY = 'labtools:dilution-planner:prefs:v1';
  var LOG_KEY = 'labtools:dilution-planner:log:v1';
  var LOG_MAX = 50;
  var DEFAULT_MIN_UL = 0.1;

  labtoolsRegisterToolTypes('dilution-planner', ['dilution-plan', 'sample-list'], ['dilution-plan', 'conc-data', 'sample-list']);

  var $ = function (id) { return document.getElementById(id); };
  var num = function (v) { return labtoolsParseNumber(v); };
  var esc = labtoolsEscapeHtml;

  var MODE_LABELS = { single: 'Simple dilution', multistep: 'Multi-step dilution', serial: 'Serial dilution', custom: 'Custom series' };
  var SOLVE_LABELS = {
    v1: 'V₁ · volume of stock', v2: 'V₂ · final volume', c2: 'C₂ · final concentration', c1: 'C₁ · stock concentration',
  };
  var UNIT_SELECTS = ['dp-stock-unit', 'dp-mt-unit', 'dp-top-unit', 'dp-cunit'];
  var DEFAULT_UNITS = { 'dp-stock-unit': 'mM', 'dp-mt-unit': 'nM', 'dp-top-unit': 'uM', 'dp-cunit': 'uM' };
  var PREF_DEFAULTS = { minUL: 0.1, floorUL: 1, minInterUL: 20 };

  // ── State not held in form fields ─────────────────────────────────────────
  var volUnits = { mvol: 'uL', svol: 'uL', cvol: 'uL', avail: 'uL' };
  var msBest = false;           // Multi-step: best-accuracy plan chosen
  var method = 'serial';
  var customRows = blankRows(3);
  var touched = {};
  var unitTouched = {};
  var prefs = readPrefs();
  var minUL = prefs.minUL;
  var saver = null;
  var restoring = false;
  var last = null;              // { mode, unit, res, rows, ok }

  function blankRows(n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push({ name: '', conc: '' });
    return out;
  }

  /** Plain number to 4 significant figures, no separators ("4.25", "362.5"). */
  function trimNum(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '';
    return String(Number(n.toPrecision(4)));
  }

  // ── Unit selects ──────────────────────────────────────────────────────────
  function fillUnitSelect(sel, withBlank) {
    var html = withBlank ? '<option value="">Choose unit…</option>' : '';
    var fam = null;
    LABTOOLS_DIL_UNIT_ORDER.forEach(function (id) {
      var u = LABTOOLS_DIL_UNITS[id];
      if (u.family !== fam) {
        if (fam !== null) html += '</optgroup>';
        fam = u.family;
        html += '<optgroup label="' + esc(LABTOOLS_DIL_FAMILIES[fam].name) + '">';
      }
      html += '<option value="' + esc(id) + '">' + esc(u.label) + '</option>';
    });
    html += '</optgroup>';
    sel.innerHTML = html;
  }
  UNIT_SELECTS.forEach(function (id) {
    fillUnitSelect($(id), id === 'dp-stock-unit');
    $(id).value = DEFAULT_UNITS[id];
  });
  // The blank "Choose unit…" option is only offered when a loaded unit is unknown.
  $('dp-stock-unit').options[0].hidden = true;

  function unitOf(id) { return $(id).value; }
  function setUnit(id, unit) {
    $(id).value = labtoolsDilUnit(unit) ? unit : (id === 'dp-stock-unit' ? '' : DEFAULT_UNITS[id]);
    if (id === 'dp-stock-unit') $('dp-stock-unit').options[0].hidden = $(id).value !== '';
  }

  /** Target units the user never picked follow the stock into its family. */
  function followStockUnit() {
    var su = unitOf('dp-stock-unit');
    var s = labtoolsDilUnit(su);
    if (!s) return;
    ['dp-mt-unit', 'dp-top-unit', 'dp-cunit'].forEach(function (id) {
      if (unitTouched[id]) return;
      var t = labtoolsDilUnit(unitOf(id));
      if (!t || t.family !== s.family) setUnit(id, su);
    });
  }

  UNIT_SELECTS.forEach(function (id) {
    $(id).addEventListener('change', function () {
      unitTouched[id] = true;
      if (id === 'dp-stock-unit') {
        $('dp-stock-unit').options[0].hidden = $(id).value !== '';
        followStockUnit();
      }
      refresh();
    });
  });
  $('dp-mw-unit').addEventListener('change', function () { refresh(); });

  // ── Tabs / segmented controls ─────────────────────────────────────────────
  var tabs = labtoolsTabs('#dp-mode-tabs', { initial: 'single', onChange: function (m) { onModeChange(m); } });
  function mode() { return tabs.current() || 'single'; }

  // ── Simple: the shared C₁V₁ calculator (D-26) ─────────────────────────────
  var solverReady = false;
  var solver = labtoolsMountDilutionSolver($('dp-solver'), {
    idPrefix: 'dp-s-',
    defaults: { c1Unit: 'mM', c2Unit: 'uM' },
    labels: { source: 'Stock', target: 'Final dilution' },
    minUL: function () { return minUL; },
    onChange: function () {
      if (!solverReady) return;
      solverToStock();
      refresh();
    },
    onCommit: function (r) { addLogEntry(r); },
  });
  var methodSeg = labtoolsSegmented('#dp-method', {
    value: method,
    onChange: function (v) { method = v === 'parallel' ? 'parallel' : 'serial'; refresh(); },
  });
  var volSegs = {};
  Object.keys(volUnits).forEach(function (f) {
    volSegs[f] = labtoolsSegmented('#dp-' + f + '-pills', { value: volUnits[f], onChange: function (v) { setVolUnit(f, v); } });
  });
  labtoolsNumberSteppers($('panel-serial'));
  ['panel-serial', 'panel-custom'].forEach(function (id) { labtoolsEnterAdvances($(id)); });

  function volUL(f) {
    var n = num($('dp-' + f).value);
    return Number.isFinite(n) ? n * LABTOOLS_DIL_VOL_UNITS[volUnits[f]].factor : NaN;
  }

  function setVolUnit(f, v) {
    var old = LABTOOLS_DIL_VOL_UNITS[volUnits[f]].factor;
    var next = LABTOOLS_DIL_VOL_UNITS[v] ? v : 'uL';
    var n = num($('dp-' + f).value);
    volUnits[f] = next;
    volSegs[f].set(next, { silent: true });
    if (Number.isFinite(n)) $('dp-' + f).value = trimNum(n * old / LABTOOLS_DIL_VOL_UNITS[next].factor);
    refresh();
  }

  /** The calculator's typed stock is the stock of the other modes (never a calculated one). */
  function solverToStock() {
    var st = solver.getState();
    var k = solver.fieldState('c1');
    if (k === 'typed' || k === 'soft') {
      $('dp-stock').value = st.c1.value;
      setUnit('dp-stock-unit', st.c1.unit);
    }
    if ($('dp-mw').value !== st.mw.value || $('dp-mw-unit').value !== st.mw.unit) {
      $('dp-mw').value = st.mw.value;
      $('dp-mw-unit').value = st.mw.unit;
    }
  }
  /** Back on Simple: carry a stock typed on another tab, unless C₁ is being solved. */
  function stockToSolver() {
    var st = solver.getState();
    var text = $('dp-stock').value.trim();
    var unit = unitOf('dp-stock-unit');
    if ($('dp-mw').value !== st.mw.value || $('dp-mw-unit').value !== st.mw.unit) solver.setMw($('dp-mw').value, $('dp-mw-unit').value);
    if (!text || !unit) return;
    var k = solver.fieldState('c1');
    var solvingC1 = k === '' && solver.getResult().kind !== 'need';
    if (k === 'calc' || solvingC1) return;
    if (st.c1.value.trim() === text && st.c1.unit === unit) return;
    solver.setField('c1', text, unit);
  }

  // ── Browser preferences: low-volume threshold, planning floor, smallest intermediate ──
  function readPrefs() {
    var p = labtoolsStore.get(PREFS_KEY, null) || {};
    var ok = function (v, positive) { return typeof v === 'number' && Number.isFinite(v) && (positive ? v > 0 : v >= 0); };
    return {
      minUL: ok(p.minUL) ? p.minUL : PREF_DEFAULTS.minUL,
      floorUL: ok(p.floorUL, true) ? p.floorUL : PREF_DEFAULTS.floorUL,
      minInterUL: ok(p.minInterUL) ? p.minInterUL : PREF_DEFAULTS.minInterUL,
    };
  }
  function writePrefs() { labtoolsStore.set(PREFS_KEY, prefs); }

  /** Bind a preference field: valid input is stored at once; invalid input shows a message. */
  function bindPref(id, key, positive, onValid) {
    var el = $(id);
    el.value = String(prefs[key]);
    el.addEventListener('input', function () {
      var t = el.value.trim();
      var n = t === '' ? NaN : num(t);
      var bad = !Number.isFinite(n) || (positive ? n <= 0 : n < 0);
      setFieldMsg(el.closest('.lt-field'), $(id + '-msg'), bad ? (positive ? 'Enter a volume greater than 0.' : 'Enter 0 or a positive volume.') : '', 'invalid');
      if (bad) return;
      prefs[key] = n;
      writePrefs();
      onValid();
    });
  }
  bindPref('dp-min', 'minUL', false, function () { minUL = prefs.minUL; renderResult(); });
  bindPref('dp-floor', 'floorUL', true, function () { refresh(); });
  bindPref('dp-mininter', 'minInterUL', false, function () { refresh(); });

  // ── Custom rows editor ────────────────────────────────────────────────────
  function renderRows() {
    var tb = $('dp-rows');
    tb.innerHTML = customRows.map(function (r, i) {
      return '<tr data-row="' + i + '">' +
        '<td class="dp-row-num">' + (i + 1) + '</td>' +
        '<td><input class="lt-table-input" type="text" data-field="name" autocomplete="off" maxlength="40" ' +
          'aria-label="Name of tube ' + (i + 1) + '" value="' + esc(r.name) + '" /></td>' +
        '<td><input class="lt-table-input lt-input-float" type="text" inputmode="decimal" data-field="conc" autocomplete="off" ' +
          'aria-label="Target concentration of tube ' + (i + 1) + '" value="' + esc(r.conc) + '" />' +
          '<span class="dp-row-err" aria-live="polite"></span></td>' +
        '<td class="dp-row-remove"><button class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon" type="button" data-remove="' + i + '" ' +
          'aria-label="Remove tube ' + (i + 1) + '"' + (customRows.length <= 1 ? ' disabled' : '') + '>✕</button></td>' +
        '</tr>';
    }).join('');
  }

  $('dp-rows').addEventListener('input', function (e) {
    var input = e.target.closest('input[data-field]');
    if (!input) return;
    var idx = Number(input.closest('tr').dataset.row);
    if (!customRows[idx]) return;
    customRows[idx][input.dataset.field] = input.value;
    if (input.dataset.field === 'conc') touched['row' + idx] = true;
    refresh();
  });
  $('dp-rows').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var input = e.target.closest('input[data-field="conc"]');
    if (!input) return;
    e.preventDefault();
    var idx = Number(input.closest('tr').dataset.row);
    if (idx === customRows.length - 1) addRow();
    else focusRow(idx + 1);
  });
  $('dp-rows').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-remove]');
    if (!btn) return;
    var idx = Number(btn.dataset.remove);
    customRows.splice(idx, 1);
    touched = Object.keys(touched).reduce(function (acc, k) {
      if (!/^row\d+$/.test(k)) { acc[k] = touched[k]; return acc; }
      var n = Number(k.slice(3));
      if (n < idx) acc[k] = touched[k];
      else if (n > idx) acc['row' + (n - 1)] = touched[k];
      return acc;
    }, {});
    renderRows();
    refresh();
    focusRow(Math.min(idx, customRows.length - 1));
  });
  function focusRow(idx) {
    var el = document.querySelector('#dp-rows tr[data-row="' + idx + '"] input[data-field="conc"]');
    if (el) el.focus();
  }
  function addRow() {
    if (customRows.length >= 96) { labtoolsToast('Use at most 96 tubes', { tone: 'info' }); return; }
    customRows.push({ name: '', conc: '' });
    renderRows();
    refresh();
    focusRow(customRows.length - 1);
  }
  $('dp-add-row').addEventListener('click', addRow);

  // ── Inputs ────────────────────────────────────────────────────────────────
  var FIELD_IDS = ['dp-stock', 'dp-avail', 'dp-mw', 'dp-diluent', 'dp-mt', 'dp-mvol', 'dp-mover',
    'dp-mfold', 'dp-top', 'dp-fold', 'dp-count', 'dp-svol', 'dp-sover', 'dp-cvol', 'dp-cover', 'dp-prefix', 'dp-start'];
  FIELD_IDS.forEach(function (id) {
    $(id).addEventListener('input', function () { touched[id.slice(3)] = true; refresh(); });
  });
  $('dp-discard').addEventListener('change', function () { refresh(); });

  function setFieldMsg(fieldEl, msgEl, msg, tone) {
    if (fieldEl) {
      var invalid = tone === 'invalid' && !!msg;
      fieldEl.classList.toggle('is-invalid', invalid);
      fieldEl.classList.toggle('is-warning', tone === 'warning' && !!msg);
      var input = fieldEl.querySelector('input, select, textarea');
      if (input) {
        if (invalid) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
    }
    if (msgEl) msgEl.textContent = msg || '';
  }

  function namePrefix() { return $('dp-prefix').value; }
  function nameStart() {
    var n = parseInt($('dp-start').value, 10);
    return Number.isFinite(n) ? n : 1;
  }
  function workUnit(m) {
    return m === 'serial' ? unitOf('dp-top-unit') : m === 'custom' ? unitOf('dp-cunit')
      : m === 'multistep' ? unitOf('dp-mt-unit') : solver.getResult().values.c2Unit;
  }
  function mwGPerMol() { return labtoolsDilMwToGPerMol(num($('dp-mw').value), $('dp-mw-unit').value); }
  /** Available stock (µL), NaN when blank or invalid. */
  function availUL() {
    var t = $('dp-avail').value.trim();
    if (!t) return NaN;
    var n = num(t);
    return n > 0 ? n * LABTOOLS_DIL_VOL_UNITS[volUnits.avail].factor : NaN;
  }
  function overage(id) {
    var t = $(id).value.trim();
    return t === '' ? 0 : num(t);
  }

  // ── Compute ───────────────────────────────────────────────────────────────
  function compute() {
    var m = mode();
    var unit = workUnit(m);
    var stockUnit = unitOf('dp-stock-unit');
    var stock = num($('dp-stock').value);
    var mw = mwGPerMol();
    var common = { prefix: namePrefix(), start: nameStart(), mw: mw, minUL: minUL };
    var res;
    var rows = [];
    if (m === 'single') {
      var sr = solver.getResult();
      var shown = sr.kind === 'preview' || sr.kind === 'calculated' || sr.kind === 'balanced';
      res = sr.res ? Object.assign({}, sr.res) : { errors: {}, problem: null, unitError: sr.unitError, unitCode: sr.unitCode };
      res.errors = {};
      res.solver = sr;
      stockUnit = sr.values.c1Unit;
      if (shown && sr.ok) {
        rows = [{
          name: labtoolsDilTubeName(common.prefix, common.start, 0), conc: sr.values.c2, source: null,
          transferUL: sr.values.v1UL, diluentUL: sr.diluentUL, finalUL: sr.values.v2UL, discardUL: 0,
        }];
      }
      return { mode: m, unit: unit, stockUnit: stockUnit, res: res, rows: rows, ok: shown && sr.ok,
        committed: !!sr.committed, solver: sr, stockErr: '' };
    } else if (m === 'multistep') {
      var msIn = Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, target: num($('dp-mt').value), volumeUL: volUL('mvol'),
        overagePct: overage('dp-mover'), fold: num($('dp-mfold').value), floorUL: prefs.floorUL,
        minInterUL: prefs.minInterUL, availableUL: availUL(),
      }, common);
      var reg = labtoolsDilMultiStepPlan(Object.assign({ strategy: 'regular' }, msIn));
      var bst = labtoolsDilMultiStepPlan(Object.assign({ strategy: 'best' }, msIn));
      res = msBest && bst.ok ? bst : reg;
      res.regular = reg;
      res.best = bst;
      rows = res.ok ? res.rows : [];
    } else if (m === 'serial') {
      var topRaw = $('dp-top').value.trim();
      res = labtoolsDilSerialPlan(Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, top: topRaw === '' ? NaN : num(topRaw),
        fold: num($('dp-fold').value), count: num($('dp-count').value), volumeUL: volUL('svol'),
        overagePct: overage('dp-sover'), discardLast: $('dp-discard').checked,
      }, common));
      if (topRaw !== '' && !Number.isFinite(num(topRaw))) { res.errors.top = 'Enter a number, or leave blank.'; res.ok = false; }
      rows = res.ok ? res.rows : [];
    } else {
      res = labtoolsDilCustomPlan(Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, method: method, volumeUL: volUL('cvol'),
        overagePct: overage('dp-cover'), rows: customRows.map(function (r) { return { name: r.name, conc: num(r.conc) }; }),
      }, common));
      rows = res.ok ? res.rows : [];
    }
    var stockErr = res.errors.stock;
    if (stockErr && Number.isNaN(stock)) stockErr = 'Enter the stock concentration.';
    return { mode: m, unit: unit, stockUnit: stockUnit, res: res, rows: rows, ok: res.ok, committed: res.ok, stockErr: stockErr };
  }

  // ── Render ────────────────────────────────────────────────────────────────
  function renderInputs(c) {
    var m = c.mode;
    var res = c.res;
    var e = res.errors || {};
    var stockMsg = '';
    if (m !== 'single') {
      if (!unitOf('dp-stock-unit')) stockMsg = 'Choose the stock unit.';
      else if (touched.stock && c.stockErr) stockMsg = c.stockErr;
    }
    setFieldMsg($('dp-stock-field'), $('dp-stock-msg'), stockMsg, 'invalid');

    // Molecular weight: shown when this mode converts molar ↔ mass, or when filled.
    var needsMw = labtoolsDilNeedsMw(c.stockUnit, c.unit);
    $('dp-mw-field').hidden = !needsMw && !$('dp-mw').value.trim();
    var mwMsg = '';
    var mwTone = 'invalid';
    if (needsMw && res.unitCode === 'needs-mw') {
      mwMsg = $('dp-mw').value.trim() ? 'Enter a molecular weight greater than 0.' : 'Needed: the stock and target units differ (molar vs mass).';
      mwTone = $('dp-mw').value.trim() ? 'invalid' : 'warning';
    }
    setFieldMsg($('dp-mw-field'), $('dp-mw-msg'), mwMsg, mwTone);

    var map;
    if (m === 'single') map = {};
    else if (m === 'serial') map = { top: 'top', fold: 'fold', count: 'count', volume: 'svol', overage: 'sover' };
    else if (m === 'multistep') map = { target: 'mt', volume: 'mvol', overage: 'mover', fold: 'mfold' };
    else map = { volume: 'cvol', overage: 'cover' };
    Object.keys(map).forEach(function (k) {
      var f = map[k];
      var show = touched[f] ? (e[k] || '') : '';
      setFieldMsg(document.querySelector('[data-dp-field="' + f + '"]'), $('dp-' + f + '-msg'), show, 'invalid');
    });

    var at = $('dp-avail').value.trim();
    setFieldMsg(document.querySelector('[data-dp-field="avail"]'), $('dp-avail-msg'),
      at && !(num(at) > 0) ? 'Enter a volume greater than 0, or leave blank.' : '', 'invalid');

    if (m === 'serial') {
      var help = 'Leave blank to start at stock ÷ dilution factor.';
      if (res.topDefaulted && Number.isFinite(res.topConc)) help = 'Blank: starts at stock ÷ dilution factor = ' + labtoolsDilFormatConc(res.topConc, c.unit).main + '.';
      $('dp-top-help').textContent = help;
    }
    if (m === 'custom') {
      var rowErrs = res.rowErrors || {};
      Array.prototype.forEach.call(document.querySelectorAll('#dp-rows tr'), function (tr) {
        var idx = Number(tr.dataset.row);
        var msg = rowErrs[idx] && (touched['row' + idx] || /Higher than/.test(rowErrs[idx])) ? rowErrs[idx] : '';
        tr.classList.toggle('is-bad', !!msg);
        tr.querySelector('.dp-row-err').textContent = msg;
        var conc = tr.querySelector('input[data-field="conc"]');
        if (msg) conc.setAttribute('aria-invalid', 'true'); else conc.removeAttribute('aria-invalid');
        tr.querySelector('input[data-field="name"]').placeholder = labtoolsDilTubeName(namePrefix(), nameStart(), idx);
      });
      $('dp-rows-msg').textContent = e.rows || '';
    }
  }

  function alertEl(tone, html) {
    var div = document.createElement('div');
    div.className = 'lt-alert lt-alert-' + tone;
    div.innerHTML = html;
    return div;
  }

  function fmtVol(uL) { return labtoolsDilFormatVolume(uL); }
  function fmtPct(rel) { return Number.isFinite(rel) ? labtoolsDilFormatSig(rel * 100, 2) + ' %' : '—'; }
  function concMain(v, unit) { return labtoolsDilFormatConc(v, unit).main; }
  function diluentName() { return $('dp-diluent').value.trim() || 'diluent'; }
  function isLow(uL) { return minUL > 0 && uL > 0 && uL < minUL * (1 - 1e-9); }

  /** First message telling the user what to fill next. */
  function nextStep(c) {
    var e = c.res.errors || {};
    if (c.mode === 'single') return c.solver.message || '';
    if (!unitOf('dp-stock-unit')) return 'Choose the stock unit.';
    if (c.stockErr) return c.stockErr;
    var order = c.mode === 'serial'
      ? ['top', 'fold', 'count', 'volume', 'overage']
      : c.mode === 'multistep' ? ['target', 'volume', 'overage', 'fold', 'floor', 'minInter'] : ['volume', 'overage', 'rows'];
    for (var i = 0; i < order.length; i++) {
      if (!e[order[i]]) continue;
      return e[order[i]];
    }
    if (c.res.rowErrors && Object.keys(c.res.rowErrors).length) return 'Fix the highlighted tubes.';
    if (c.res.unitError) return c.res.unitError;
    return '';
  }

  function renderHero(c) {
    var hero = $('dp-hero');
    var res = c.res;
    hero.classList.remove('is-bad', 'is-muted', 'is-good');
    var label, value = '—', sub = '';
    if (c.mode === 'single') {
      var sr = c.solver;
      var shown = sr.kind === 'preview' || sr.kind === 'calculated' || sr.kind === 'balanced';
      label = 'Result';
      if (shown) {
        var v = sr.values;
        if (sr.kind === 'balanced') {
          label = 'All four values balance';
          value = fmtVol(sr.diluentUL > 0 ? sr.diluentUL : 0) + ' ' + diluentName();
        } else {
          label = (sr.committed ? 'Calculated: ' : 'Preview: ') + SOLVE_LABELS[sr.solve];
          if (sr.solve === 'v1' || sr.solve === 'v2') {
            value = fmtVol(v[sr.solve + 'UL']);
          } else {
            var f = labtoolsDilFormatConc(v[sr.solve], v[sr.solve + 'Unit']);
            value = f.main;
            sub = f.sub;
          }
        }
        var check = equationText(v);
        sub = sub ? sub + ' · ' + check : check;
        if (sr.problem) hero.classList.add('is-bad');
        else if (!sr.committed) hero.classList.add('is-muted');
      } else {
        hero.classList.add('is-muted');
        sub = nextStep(c) || 'Fill in three of the four values.';
      }
    } else {
      label = 'Stock needed';
      if (c.ok && c.mode === 'multistep') {
        value = fmtVol(res.stockUL);
        var ns = res.rows.length;
        sub = ns + ' step' + (ns === 1 ? '' : 's') + ' · ≈ ±' + fmtPct(res.errorRel) + ' · + ' + fmtVol(res.diluentUL) + ' ' +
          diluentName() + ' in total' + (res.wasteUL > 0 ? ' · ' + fmtVol(res.wasteUL) + ' left in intermediates' : '');
      } else if (c.ok) {
        value = fmtVol(res.stockUL);
        var n = res.rows.length;
        sub = '+ ' + fmtVol(res.diluentUL) + ' ' + diluentName() + ' in total · ' + n + ' tube' + (n === 1 ? '' : 's') +
          ', ' + concMain(res.rows[0].conc, c.unit) + (n > 1 ? ' → ' + concMain(res.rows[n - 1].conc, c.unit) : '');
      } else {
        hero.classList.add(res.problem ? 'is-bad' : 'is-muted');
        sub = res.problem ? '' : (nextStep(c) || 'Fill in the series.');
      }
    }
    $('dp-hero-label').textContent = label;
    $('dp-hero-value').textContent = value;
    $('dp-hero-sub').textContent = sub;
  }

  /** "10 mM × 5 µL = 50 µM × 1 mL" in the units the user chose. */
  function equationText(v) {
    var cu = function (x, u) { return labtoolsDilFormatSig(x, 3) + ' ' + (labtoolsDilUnit(u) ? labtoolsDilUnit(u).label : ''); };
    return cu(v.c1, v.c1Unit) + ' × ' + fmtVol(v.v1UL) + ' = ' + cu(v.c2, v.c2Unit) + ' × ' + fmtVol(v.v2UL);
  }

  /** Bench instructions, as plain-text lines with <strong> markup (escaped parts). */
  function benchSteps(c) {
    var res = c.res;
    var dil = esc(diluentName());
    var rows = c.rows;
    if (!c.ok || !rows.length) return [];
    var b = function (s) { return '<strong>' + esc(s) + '</strong>'; };
    if (c.mode === 'single') {
      var r = rows[0];
      if (r.diluentUL <= 0) return ['Use the stock as is: ' + b(fmtVol(r.finalUL)) + ' at ' + b(concMain(r.conc, c.unit)) + '.'];
      return ['Add ' + b(fmtVol(r.diluentUL)) + ' ' + dil + ' to ' + b(fmtVol(r.transferUL)) + ' stock → ' +
        b(fmtVol(r.finalUL)) + ' at ' + b(concMain(r.conc, c.unit)) + '.'];
    }
    if (c.mode === 'multistep') {
      return rows.map(function (r) {
        var src = r.source === null ? 'stock' : 'of ' + b(r.source);
        return r.diluentUL > 0
          ? 'Make ' + b(r.name) + ': ' + b(fmtVol(r.transferUL)) + ' ' + src + ' + ' + b(fmtVol(r.diluentUL)) + ' ' + dil + ', mix.'
          : 'Put ' + b(fmtVol(r.transferUL)) + ' ' + src + ' in ' + b(r.name) + '.';
      });
    }
    var lines = [];
    var parallel = c.mode === 'custom' && method === 'parallel';
    if (c.mode === 'serial' && rows.length > 1) {
      lines.push('Put ' + b(fmtVol(rows[1].diluentUL)) + ' ' + dil + ' in each of ' +
        b(rows[1].name + (rows.length > 2 ? '–' + rows[rows.length - 1].name : '')) + '.');
    } else if (!parallel && rows.length > 1) {
      lines.push('Put the diluent listed for each tube in ' + b(rows[1].name + (rows.length > 2 ? '–' + rows[rows.length - 1].name : '')) + ' first.');
    }
    if (parallel) {
      lines.push('Make each tube straight from stock: stock + ' + dil + ' as listed, then mix.');
    } else {
      var top = rows[0];
      lines.push(top.diluentUL > 0
        ? 'Make ' + b(top.name) + ': ' + b(fmtVol(top.transferUL)) + ' stock + ' + b(fmtVol(top.diluentUL)) + ' ' + dil + ', mix.'
        : 'Put ' + b(fmtVol(top.transferUL)) + ' stock in ' + b(top.name) + ' (undiluted).');
      if (rows.length > 1) {
        lines.push(c.mode === 'serial'
          ? 'Transfer ' + b(fmtVol(res.transferUL)) + ' from each tube to the next, mixing before each transfer, down to ' + b(rows[rows.length - 1].name) + '.'
          : 'Work down the series: transfer the volume listed from the tube before, mix, then move on.');
      }
      var lastRow = rows[rows.length - 1];
      if (lastRow.discardUL > 0) lines.push('Discard ' + b(fmtVol(lastRow.discardUL)) + ' from ' + b(lastRow.name) + ' so every tube holds ' + b(fmtVol(lastRow.finalUL)) + '.');
    }
    return lines;
  }

  function renderCallout(c) {
    var lines = benchSteps(c);
    var box = $('dp-callout');
    box.hidden = !lines.length;
    var preview = c.mode === 'single' && !c.committed;
    box.classList.toggle('is-good', !!lines.length && !preview);
    box.classList.toggle('dp-preview', !!lines.length && preview);
    box.innerHTML = lines.length > 1
      ? '<ol class="dp-steps">' + lines.map(function (l) { return '<li class="dp-callout-line">' + l + '</li>'; }).join('') + '</ol>'
      : lines.map(function (l) { return '<div class="dp-callout-line">' + l + '</div>'; }).join('');
  }

  function renderAlerts(c) {
    var box = $('dp-alerts');
    box.innerHTML = '';
    var res = c.res;
    // Simple: the calculator shows unit and value problems next to its fields.
    if (c.mode !== 'single') {
      if (res.unitError && res.unitCode === 'incompatible') box.appendChild(alertEl('danger', esc(res.unitError)));
      else if (res.unitError && res.unitCode === 'needs-mw' && !c.stockErr) box.appendChild(alertEl('warn', esc(res.unitError)));
      if (res.problem) box.appendChild(alertEl('danger', esc(res.problem)));
    }
    // Regular multi-step plan impossible but the best-accuracy one exists: the
    // choice box offers it, so the problem stays as stated above.
    if (!c.ok || !c.rows.length) return;

    // Available stock (all modes)
    var avail = availUL();
    var needed = c.mode === 'single' ? c.rows[0].transferUL : res.stockUL;
    if (avail > 0 && needed > 0) {
      if (needed > avail * (1 + 1e-9)) {
        box.appendChild(alertEl('danger', '<div class="lt-alert-title">Not enough stock</div><div>This needs ' +
          esc(fmtVol(needed)) + ' of stock; you have ' + esc(fmtVol(avail)) + '.</div>'));
      } else if (needed >= avail * 0.9) {
        box.appendChild(alertEl('warn', 'This uses ' + esc(String(Math.round(needed / avail * 100))) + ' % of your ' +
          esc(fmtVol(avail)) + ' stock.'));
      }
    }

    // Single: too little stock to pipette accurately → offer Multi-step
    var prompt = c.mode === 'single' && c.rows[0].transferUL < prefs.floorUL * (1 - 1e-9);
    if (prompt) {
      box.appendChild(alertEl('warn', '<div class="lt-alert-title">Too little stock to pipette accurately</div>' +
        '<div>This needs ' + esc(fmtVol(c.rows[0].transferUL)) + ' of stock.</div>' +
        '<div class="lt-alert-actions"><button class="lt-btn lt-btn-secondary lt-btn-sm" type="button" data-action="to-multistep">' +
        'Plan in multiple steps →</button></div>'));
    }

    var low = [];
    c.rows.forEach(function (r) {
      var who = c.mode === 'single' ? '' : r.name + ' · ';
      if (isLow(r.transferUL)) low.push(who + (r.source === null ? 'stock' : 'transfer') + ' ' + fmtVol(r.transferUL));
      if (isLow(r.diluentUL)) low.push(who + diluentName() + ' ' + fmtVol(r.diluentUL));
    });
    if (low.length) {
      var html = '<div class="lt-alert-title">' + esc(low.length === 1 ? 'One volume is below ' : low.length + ' volumes are below ') +
        esc(fmtVol(minUL)) + '</div><div>' + esc(low.join('; ')) + '.</div>';
      var pd = res.preDilution;
      if (prompt || c.mode === 'multistep') {
        // The multi-step prompt (or plan) already deals with it.
      } else if (pd) {
        html += '<div>Pre-dilute the stock <strong>1:' + esc(String(pd.fold)) + '</strong> (to ' + esc(concMain(pd.conc, c.unit)) +
          ') first, then take ' + esc(fmtVol(pd.volUL)) + ' of it instead.</div>';
      } else {
        html += '<div>Make a larger volume, or pre-dilute the source first.</div>';
      }
      box.appendChild(alertEl('warn', html));
    }
  }

  function concCell(v, unit) {
    var f = labtoolsDilFormatConc(v, unit);
    return '<span class="dp-conc-main">' + esc(f.main) + '</span>' + (f.sub ? '<span class="dp-conc-sub">' + esc(f.sub) + '</span>' : '');
  }
  function volCell(uL) {
    if (!(uL > 0)) return '<td class="num">—</td>';
    var low = isLow(uL);
    return '<td class="num' + (low ? ' dp-low' : '') + '">' + esc(fmtVol(uL)) +
      (low ? '<span class="dp-low-mark" aria-label="below your minimum" title="Below your minimum pipetting volume">⚠</span>' : '') + '</td>';
  }

  function renderTable(c) {
    var wrap = $('dp-table-wrap');
    var show = c.ok && c.rows.length > 0 && c.mode !== 'single';
    wrap.hidden = !show;
    $('dp-tubes-card').hidden = !show;
    var tb = $('dp-table').querySelector('tbody');
    if (!show) { tb.innerHTML = ''; return; }
    tb.innerHTML = c.rows.map(function (r) {
      var anyLow = isLow(r.transferUL) || isLow(r.diluentUL);
      var cls = [anyLow ? 'is-warn' : '', r.intermediate ? 'dp-inter' : ''].filter(Boolean).join(' ');
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' +
        '<th scope="row">' + esc(r.name) + '</th>' +
        '<td>' + concCell(r.conc, c.unit) + '</td>' +
        '<td>' + esc(r.source === null ? 'Stock' : r.source) + '</td>' +
        volCell(r.transferUL) + volCell(r.diluentUL) +
        '<td class="num">' + esc(fmtVol(r.finalUL)) +
          (r.discardUL > 0 ? '<span class="dp-note">after discarding ' + esc(fmtVol(r.discardUL)) + '</span>' : '') +
          (r.intermediate ? '<span class="dp-note">left over</span>' : '') + '</td>' +
        '</tr>';
    }).join('');
  }

  // Tube strip: stock bottle, then one tube per row; arrows follow the source chain.
  function renderStrip(c) {
    var host = $('dp-strip');
    if (!c.ok || !c.rows.length || c.mode === 'single') { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    var rows = c.rows;
    var W = 72, H = 142, tubeW = 26, tubeH = 54, top = 36;
    var width = W * (rows.length + 1) + 8;
    var concs = rows.map(function (r) { return r.conc; }).filter(function (x) { return x > 0; });
    var hi = Math.max.apply(null, concs), lo = Math.min.apply(null, concs);
    var op = function (v) {
      if (!(hi > lo)) return 0.85;
      return 0.18 + 0.67 * Math.log(v / lo) / Math.log(hi / lo);
    };
    var parts = [];
    var x0 = function (i) { return 4 + W * i + (W - tubeW) / 2; };
    function tube(i, cls, opacity, name, conc) {
      var x = x0(i);
      parts.push('<g>' +
        '<rect class="dp-tube-body" x="' + x + '" y="' + top + '" width="' + tubeW + '" height="' + tubeH + '" rx="9" />' +
        '<rect class="' + cls + '" x="' + (x + 2) + '" y="' + (top + 16) + '" width="' + (tubeW - 4) + '" height="' + (tubeH - 18) + '" rx="7" fill-opacity="' + opacity.toFixed(2) + '" />' +
        '<text class="dp-tube-name" x="' + (x + tubeW / 2) + '" y="' + (top + tubeH + 16) + '" text-anchor="middle">' + esc(name) + '</text>' +
        '<text class="dp-tube-conc" x="' + (x + tubeW / 2) + '" y="' + (top + tubeH + 30) + '" text-anchor="middle">' + esc(conc) + '</text>' +
        '</g>');
    }
    function arrow(from, to, label) {
      // Arc over the gap between the tubes; the volume sits above the arc.
      var y = top + 8;
      var xa = x0(from) + tubeW / 2 + 4, xb = x0(to) + tubeW / 2 - 4;
      var mid = (xa + xb) / 2;
      parts.push('<path class="dp-arrow" d="M' + xa + ' ' + (y - 4) + ' Q' + mid + ' ' + (y - 26) + ' ' + xb + ' ' + (y - 4) + '" />' +
        '<path class="dp-arrow-head" d="M' + xb + ' ' + y + ' L' + (xb - 5) + ' ' + (y - 7) + ' L' + (xb + 2) + ' ' + (y - 8) + ' Z" />' +
        '<text class="dp-arrow-label" x="' + mid + '" y="' + (y - 20) + '" text-anchor="middle">' + esc(label) + '</text>');
    }
    var stockLabel = Number.isFinite(num($('dp-stock').value)) && labtoolsDilUnit(c.stockUnit)
      ? concMain(num($('dp-stock').value), c.stockUnit) : '';
    tube(0, 'dp-stock-fill', 0.85, 'Stock', stockLabel);
    var parallel = rows.every(function (r) { return r.source === null; }) && rows.length > 1;
    rows.forEach(function (r, i) {
      tube(i + 1, 'dp-tube-fill', op(r.conc), r.name, concMain(r.conc, c.unit));
      if (r.source === null && (!parallel || i === 0)) arrow(0, i + 1, fmtVol(r.transferUL));
      else if (r.source !== null) arrow(i, i + 1, fmtVol(r.transferUL));
    });
    var caption = parallel ? 'Each tube is made straight from stock.' : '';
    host.innerHTML = '<svg class="dp-strip" role="img" viewBox="0 0 ' + width + ' ' + H + '" width="' + width + '" height="' + H + '" ' +
      'aria-label="' + esc('Stock, then ' + rows.map(function (r) { return r.name + ' ' + concMain(r.conc, c.unit); }).join(', ')) + '">' +
      parts.join('') + '</svg>' + (caption ? '<p class="lt-help">' + esc(caption) + '</p>' : '');
  }

  function planKey(rows) {
    return rows.map(function (r) { return r.transferUL.toPrecision(6) + '/' + r.diluentUL.toPrecision(6); }).join('|');
  }

  /** Multi-step: offer the best-accuracy plan, or a way back to the regular one. */
  function renderChoice(c) {
    var box = $('dp-choice');
    var res = c.res;
    var reg = res.regular, bst = res.best;
    var show = c.mode === 'multistep' && bst && bst.ok && (msBest || !reg.ok || planKey(reg.rows) !== planKey(bst.rows));
    box.hidden = !show;
    if (!show) { box.innerHTML = ''; return; }
    var note = '<p class="dp-choice-note">Picks volumes near the top of P2.5, P10, P20, P100, P200 and P1000, where pipettes ' +
      'are most accurate (ISO 8655-2 limits). Brand and calibration are not considered.</p>';
    var html;
    if (msBest) {
      html = '<div class="dp-choice-row"><span class="dp-choice-text">Showing the <strong>best accuracy plan</strong> · ≈ ±' +
        esc(fmtPct(bst.errorRel)) + ' · ' + esc(fmtVol(bst.stockUL)) + ' stock</span>' +
        '<button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" data-action="regular-plan">Back to regular plan</button></div>';
    } else {
      var gain = reg.ok
        ? '≈ ±<strong>' + esc(fmtPct(bst.errorRel)) + '</strong> instead of ±' + esc(fmtPct(reg.errorRel)) + ' · uses <strong>' +
          esc(fmtVol(bst.stockUL)) + '</strong> stock instead of ' + esc(fmtVol(reg.stockUL))
        : '≈ ±<strong>' + esc(fmtPct(bst.errorRel)) + '</strong> · uses <strong>' + esc(fmtVol(bst.stockUL)) + '</strong> stock';
      html = '<div class="dp-choice-row"><span class="dp-choice-text">' + gain + '</span>' +
        '<button class="lt-btn lt-btn-secondary lt-btn-sm" type="button" data-action="best-plan">Best accuracy plan</button></div>';
    }
    box.innerHTML = html + note;
  }

  $('dp-choice').addEventListener('click', function (e) {
    var b = e.target.closest('[data-action]');
    if (!b) return;
    msBest = b.dataset.action === 'best-plan';
    refresh();
    var next = $('dp-choice').querySelector('[data-action]');
    if (next) next.focus();
  });

  /** Single → Multi-step, carrying C₂ (with its unit) and V₂. */
  function toMultistep() {
    var sr = last && last.solver;
    if (!sr || !sr.ok) return;
    var v = sr.values;
    var st = solver.getState();
    // The stock goes with it, even when it was the calculated value.
    $('dp-stock').value = trimNum(v.c1);
    setUnit('dp-stock-unit', v.c1Unit);
    $('dp-mt').value = trimNum(v.c2);
    setUnit('dp-mt-unit', v.c2Unit);
    unitTouched['dp-mt-unit'] = true;
    volUnits.mvol = st.v2.unit === 'mL' ? 'mL' : 'uL';
    volSegs.mvol.set(volUnits.mvol, { silent: true });
    $('dp-mvol').value = trimNum(v.v2UL / LABTOOLS_DIL_VOL_UNITS[volUnits.mvol].factor);
    touched.mt = touched.mvol = true;
    msBest = false;
    tabs.select('multistep', { focus: true });
    refresh();
  }
  $('dp-alerts').addEventListener('click', function (e) {
    if (e.target.closest('[data-action="to-multistep"]')) toMultistep();
  });

  function renderResult() {
    if (!last) return;
    renderHero(last);
    renderChoice(last);
    renderCallout(last);
    renderAlerts(last);
    renderTable(last);
    renderStrip(last);
  }

  function schedule() { if (!restoring && saver) saver.schedule(); }

  function refresh() {
    var c = compute();
    last = c;
    renderInputs(c);
    renderResult();
    schedule();
  }

  // ── Exports ───────────────────────────────────────────────────────────────
  function sig4(n) { return typeof n === 'number' && Number.isFinite(n) ? Number(n.toPrecision(4)) : ''; }
  var CSV_HEAD = ['Tube', 'Concentration', 'Unit', 'Source', 'Transfer (µL)', 'Diluent (µL)', 'Final volume (µL)', 'Discard (µL)'];

  function tableRows() {
    if (!last || !last.ok || !last.rows.length) return null;
    var label = labtoolsDilUnit(last.unit).label;
    return last.rows.map(function (r) {
      return [r.name, sig4(r.conc), label, r.source === null ? 'Stock' : r.source,
        sig4(r.transferUL), sig4(r.diluentUL), sig4(r.finalUL), r.discardUL > 0 ? sig4(r.discardUL) : 0];
    });
  }

  function fileStamp() { return labtoolsFormatTimestamp(Date.now()).slice(0, 10); }

  $('dp-csv-btn').addEventListener('click', function () {
    if (mode() === 'single') { exportLogCsv(); return; }
    var rows = tableRows();
    if (!rows) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    var name = 'dilution-' + mode() + '-' + fileStamp() + '.csv';
    labtoolsDownloadText(name, labtoolsToCsv([CSV_HEAD].concat(rows)), 'text/csv;charset=utf-8');
    labtoolsToast('Downloaded ' + name, { tone: 'success' });
  });

  labtoolsCopyButton($('dp-copy-btn'), function () {
    if (mode() === 'single') return last && last.committed && last.ok ? resultText(last.solver) : '';
    var rows = tableRows();
    if (!rows) return '';
    return [CSV_HEAD].concat(rows).map(function (r) { return r.join('\t'); }).join('\n');
  });

  function renderPrintSheet() {
    var c = last;
    var meta = [];
    meta.push('Stock: ' + $('dp-stock').value.trim() + ' ' + (labtoolsDilUnit(c.stockUnit) ? labtoolsDilUnit(c.stockUnit).label : ''));
    if (!$('dp-mw-field').hidden && $('dp-mw').value.trim()) meta.push('MW: ' + $('dp-mw').value.trim() + ' ' + $('dp-mw-unit').value);
    meta.push('Diluent: ' + diluentName());
    if (c.mode === 'serial') meta.push('1:' + $('dp-fold').value.trim() + ' × ' + c.rows.length + ' tubes');
    if (c.mode === 'multistep') meta.push((msBest ? 'Best accuracy plan' : 'Regular plan') + ', ' + c.rows.length + ' steps, ≈ ±' + fmtPct(c.res.errorRel));
    if (c.mode === 'custom') meta.push(method === 'parallel' ? 'Each tube from stock' : 'Serial, each from the tube before');
    var steps = benchSteps(c);
    var html = '<h2>' + esc(MODE_LABELS[c.mode]) + '</h2>' +
      '<div class="dp-sheet-meta">' + esc(labtoolsFormatTimestamp(Date.now())) + ' · ' + esc(meta.join(' · ')) + '</div>' +
      (steps.length ? '<h3>Steps</h3><ol>' + steps.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ol>' : '') +
      '<h3>Tubes</h3><table><thead><tr><th class="dp-box">✓</th><th>Tube</th><th>Concentration</th><th>Source</th>' +
      '<th class="num">Transfer</th><th class="num">' + esc(diluentName()) + '</th><th class="num">Final</th></tr></thead><tbody>' +
      c.rows.map(function (r) {
        return '<tr><td class="dp-box">☐</td><td>' + esc(r.name) + '</td><td>' + esc(labtoolsDilFormatConc(r.conc, c.unit).main) + '</td>' +
          '<td>' + esc(r.source === null ? 'Stock' : r.source) + '</td><td class="num">' + esc(fmtVol(r.transferUL)) + '</td>' +
          '<td class="num">' + esc(r.diluentUL > 0 ? fmtVol(r.diluentUL) : '—') + '</td><td class="num">' + esc(fmtVol(r.finalUL)) +
          (r.discardUL > 0 ? ' (discard ' + esc(fmtVol(r.discardUL)) + ')' : '') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (c.mode !== 'single' ? '<p class="dp-sheet-meta">Stock needed ' + esc(fmtVol(c.res.stockUL)) + ' · ' + esc(diluentName()) + ' needed ' + esc(fmtVol(c.res.diluentUL)) + '</p>' : '') +
      '<div class="dp-sheet-notes">Notes</div>';
    $('dp-print-sheet').innerHTML = html;
  }

  $('dp-print-btn').addEventListener('click', function () {
    if (mode() === 'single') {
      if (!logEntries.length) { labtoolsToast('The calculation log is empty', { tone: 'info' }); return; }
      renderLogPrintSheet();
      window.print();
      return;
    }
    if (!last || !last.ok || !last.rows.length) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    renderPrintSheet();
    window.print();
  });

  // ── Simple: calculation log (D-26) ────────────────────────────────────────
  var LOG_FIELD = { c1: 'C₁', v1: 'V₁', c2: 'C₂', v2: 'V₂' };

  function readLog() {
    var list = labtoolsStore.get(LOG_KEY, null);
    if (!Array.isArray(list)) return [];
    return list.filter(function (e) {
      return e && typeof e === 'object' && [e.c1, e.c2, e.v1UL, e.v2UL].every(function (x) { return typeof x === 'number' && Number.isFinite(x); }) &&
        !!labtoolsDilUnit(e.c1Unit) && !!labtoolsDilUnit(e.c2Unit);
    }).slice(0, LOG_MAX);
  }
  var logEntries = readLog();
  function writeLog() { labtoolsStore.set(LOG_KEY, logEntries); }

  function concText(x, u) { return labtoolsDilFormatSig(x, 3) + ' ' + labtoolsDilUnit(u).label; }

  /** One result as plain text: the equation, then what to pipette. */
  function resultText(r) {
    var v = r.values;
    var e = { c1: v.c1, c1Unit: v.c1Unit, c2: v.c2, c2Unit: v.c2Unit, v1UL: v.v1UL, v2UL: v.v2UL,
      diluentUL: r.diluentUL, solved: r.kind === 'calculated' ? r.solve : null, diluent: $('dp-diluent').value.trim() };
    return entryText(e);
  }
  function entryText(e) {
    var line1 = 'C₁ ' + concText(e.c1, e.c1Unit) + ' × V₁ ' + fmtVol(e.v1UL) + ' = C₂ ' + concText(e.c2, e.c2Unit) + ' × V₂ ' + fmtVol(e.v2UL) +
      (e.solved ? ' (' + LOG_FIELD[e.solved] + ' calculated)' : '');
    var line2 = e.diluentUL > 0
      ? 'Add ' + fmtVol(e.diluentUL) + ' ' + (e.diluent || 'diluent') + ' to ' + fmtVol(e.v1UL) + ' stock.'
      : 'Use the stock as is.';
    return line1 + '\n' + line2;
  }

  function addLogEntry(r) {
    if (!r || !r.ok) return;
    var v = r.values;
    logEntries.unshift({
      at: Date.now(), c1: v.c1, c1Unit: v.c1Unit, v1UL: v.v1UL, c2: v.c2, c2Unit: v.c2Unit, v2UL: v.v2UL,
      diluentUL: r.diluentUL, solved: r.kind === 'calculated' ? r.solve : null, diluent: $('dp-diluent').value.trim(),
    });
    logEntries = logEntries.slice(0, LOG_MAX);
    writeLog();
    renderLog();
  }

  function renderLog() {
    var list = $('dp-log');
    $('dp-log-empty').hidden = logEntries.length > 0;
    $('dp-log-copy').disabled = $('dp-log-clear').disabled = !logEntries.length;
    list.innerHTML = logEntries.map(function (e, i) {
      var part = function (k, text) {
        return e.solved === k ? '<strong class="dp-log-solved">' + esc(text) + '</strong>' : esc(text);
      };
      return '<li class="dp-log-entry">' +
        '<div class="dp-log-eq">' + part('c1', concText(e.c1, e.c1Unit)) + ' × ' + part('v1', fmtVol(e.v1UL)) +
          ' <span aria-hidden="true">→</span><span class="lt-sr-only">gives</span> ' +
          part('c2', concText(e.c2, e.c2Unit)) + ' × ' + part('v2', fmtVol(e.v2UL)) + '</div>' +
        '<div class="dp-log-meta"><span>' + esc(labtoolsFormatTimestamp(e.at).slice(11, 16)) + ' · ' +
          esc(e.diluentUL > 0 ? 'add ' + fmtVol(e.diluentUL) + ' ' + (e.diluent || 'diluent') : 'stock as is') +
          (e.solved ? ' · ' + LOG_FIELD[e.solved] + ' calculated' : '') + '</span>' +
          '<button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" data-log-copy="' + i + '" aria-label="Copy entry ' + (i + 1) + '">Copy</button></div>' +
        '</li>';
    }).join('');
  }

  $('dp-log').addEventListener('click', function (e) {
    var b = e.target.closest('[data-log-copy]');
    if (!b) return;
    var entry = logEntries[Number(b.dataset.logCopy)];
    if (!entry) return;
    labtoolsCopyText(entryText(entry)).then(function () {
      labtoolsToast('Copied', { tone: 'success' });
    }, function () { labtoolsToast('Copy failed', { tone: 'danger' }); });
  });
  labtoolsCopyButton($('dp-log-copy'), function () {
    return logEntries.map(function (e) { return labtoolsFormatTimestamp(e.at) + '\n' + entryText(e); }).join('\n\n');
  });
  $('dp-log-clear').addEventListener('click', function () {
    if (!logEntries.length) return;
    labtoolsConfirmDialog({
      title: 'Clear the calculation log?',
      message: 'Removes all ' + logEntries.length + ' entries from this browser.',
      confirmText: 'Clear', danger: true,
    }).then(function (ok) {
      if (!ok) return;
      logEntries = [];
      writeLog();
      renderLog();
    });
  });

  var LOG_CSV_HEAD = ['Time', 'C1', 'C1 unit', 'V1 (µL)', 'C2', 'C2 unit', 'V2 (µL)', 'Diluent (µL)', 'Diluent', 'Calculated'];
  function logCsvRows() {
    return logEntries.map(function (e) {
      return [labtoolsFormatTimestamp(e.at), sig4(e.c1), labtoolsDilUnit(e.c1Unit).label, sig4(e.v1UL), sig4(e.c2),
        labtoolsDilUnit(e.c2Unit).label, sig4(e.v2UL), sig4(e.diluentUL), e.diluent || '', e.solved ? LOG_FIELD[e.solved] : ''];
    });
  }
  function exportLogCsv() {
    if (!logEntries.length) { labtoolsToast('The calculation log is empty', { tone: 'info' }); return; }
    var name = 'dilution-log-' + fileStamp() + '.csv';
    labtoolsDownloadText(name, labtoolsToCsv([LOG_CSV_HEAD].concat(logCsvRows())), 'text/csv;charset=utf-8');
    labtoolsToast('Downloaded ' + name, { tone: 'success' });
  }
  function renderLogPrintSheet() {
    var html = '<h2>Dilution calculations</h2><div class="dp-sheet-meta">' + esc(labtoolsFormatTimestamp(Date.now())) + '</div>' +
      '<table><thead><tr><th class="dp-box">✓</th><th>Time</th><th>Stock (C₁ × V₁)</th><th>Final (C₂ × V₂)</th><th class="num">Diluent</th></tr></thead><tbody>' +
      logEntries.map(function (e) {
        return '<tr><td class="dp-box">☐</td><td>' + esc(labtoolsFormatTimestamp(e.at)) + '</td>' +
          '<td>' + esc(concText(e.c1, e.c1Unit) + ' × ' + fmtVol(e.v1UL)) + '</td>' +
          '<td>' + esc(concText(e.c2, e.c2Unit) + ' × ' + fmtVol(e.v2UL)) + '</td>' +
          '<td class="num">' + esc(e.diluentUL > 0 ? fmtVol(e.diluentUL) + (e.diluent ? ' ' + e.diluent : '') : '—') + '</td></tr>';
      }).join('') + '</tbody></table><div class="dp-sheet-notes">Notes</div>';
    $('dp-print-sheet').innerHTML = html;
  }

  // ── Mode chrome: what each tab shows ──────────────────────────────────────
  // Simple keeps only the calculator; available stock, diluent and the
  // low-volume flag move into its Options panel, and back for the other modes.
  var homes = {};
  ['avail', 'diluent', 'min'].forEach(function (k) {
    var node = k === 'avail' ? document.querySelector('[data-dp-field="avail"]') : $('dp-' + k + '-field');
    homes[k] = { node: node, parent: node.parentNode, next: node.nextSibling };
  });
  var COPY_LABELS = { single: ['Export log CSV', 'Copy result', 'Print log'], other: ['Export CSV', 'Copy table', 'Print bench sheet'] };
  function renderModeChrome(m) {
    var simple = m === 'single';
    ['avail', 'diluent', 'min'].forEach(function (k) {
      var h = homes[k];
      if (simple) $('dp-options-body').appendChild(h.node);
      else if (h.node.parentNode !== h.parent) h.parent.insertBefore(h.node, h.next);
    });
    $('dp-stock-card').hidden = simple;
    $('dp-names').hidden = simple;
    $('dp-formula').hidden = simple;
    $('dp-save-samples-row').hidden = simple;
    $('dp-log-card').hidden = !simple;
    var labels = simple ? COPY_LABELS.single : COPY_LABELS.other;
    if (!$('dp-copy-btn').classList.contains('is-copied')) $('dp-copy-btn').textContent = labels[1];
    $('dp-csv-btn').textContent = labels[0];
    $('dp-print-btn').textContent = labels[2];
  }

  function onModeChange(m) {
    if (!solverReady) return;
    if (m === 'single') stockToSolver();
    renderModeChrome(m);
    refresh();
  }

  // ── Workbench ─────────────────────────────────────────────────────────────
  function vol(f) { return { value: $('dp-' + f).value, unit: volUnits[f] }; }

  function serializePlan() {
    var c = last || compute();
    return {
      version: 1,
      mode: c.mode,
      stock: { value: $('dp-stock').value, unit: unitOf('dp-stock-unit'), available: vol('avail') },
      mw: { value: $('dp-mw').value, unit: $('dp-mw-unit').value },
      diluent: $('dp-diluent').value,
      names: { prefix: $('dp-prefix').value, start: $('dp-start').value },
      single: solver.getState(),
      multistep: {
        target: { value: $('dp-mt').value, unit: unitOf('dp-mt-unit') },
        volume: vol('mvol'), overage: $('dp-mover').value, fold: $('dp-mfold').value, best: msBest,
      },
      serial: {
        top: { value: $('dp-top').value, unit: unitOf('dp-top-unit') },
        fold: $('dp-fold').value, count: $('dp-count').value, volume: vol('svol'),
        overage: $('dp-sover').value, discardLast: $('dp-discard').checked,
      },
      custom: {
        unit: unitOf('dp-cunit'), method: method, volume: vol('cvol'), overage: $('dp-cover').value,
        rows: customRows.map(function (r) { return { name: r.name, conc: r.conc }; }),
      },
      results: c.ok && c.committed && c.rows.length ? {
        unit: c.unit,
        rows: c.rows.map(function (r) {
          return {
            name: r.name, conc: r.conc, source: r.source, transferUL: r.transferUL,
            diluentUL: r.diluentUL, finalUL: r.finalUL, discardUL: r.discardUL,
          };
        }),
        stockUL: c.mode === 'single' ? c.rows[0].transferUL : c.res.stockUL,
        diluentUL: c.mode === 'single' ? c.rows[0].diluentUL : c.res.diluentUL,
        errorRel: c.mode === 'multistep' && Number.isFinite(c.res.errorRel) ? c.res.errorRel : null,
      } : null,
    };
  }

  function serializeSamples() {
    if (!last || !last.ok || !last.rows.length) return null;
    var label = labtoolsDilUnit(last.unit).label;
    return {
      samples: last.rows.map(function (r) { return { name: r.name, conc: r.conc, unit: label }; }),
    };
  }

  /** Apply a dilution-plan payload (or an autosaved state of the same shape). */
  function applyPlan(p) {
    if (!p || typeof p !== 'object') throw new Error('it has no dilution plan');
    restoring = true;
    try {
      var s = p.stock || {};
      $('dp-stock').value = typeof s.value === 'string' ? s.value : '';
      setUnit('dp-stock-unit', s.unit);
      applyVol('avail', s.available);
      var mw = p.mw || {};
      $('dp-mw').value = typeof mw.value === 'string' ? mw.value : '';
      $('dp-mw-unit').value = LABTOOLS_DIL_MW_UNITS[mw.unit] ? mw.unit : 'g/mol';
      $('dp-diluent').value = typeof p.diluent === 'string' ? p.diluent : '';
      var nm = p.names || {};
      $('dp-prefix').value = typeof nm.prefix === 'string' ? nm.prefix : 'S';
      $('dp-start').value = typeof nm.start === 'string' ? nm.start : '1';

      var si = p.single || {};
      // Older payloads kept C₁ in the stock card only.
      if (!si.c1) si = Object.assign({}, si, { c1: { value: typeof s.value === 'string' ? s.value : '', unit: s.unit } });
      solver.setState(si, { silent: true });

      var ms = p.multistep || {};
      var mt = ms.target || {};
      $('dp-mt').value = typeof mt.value === 'string' ? mt.value : '';
      setUnit('dp-mt-unit', mt.unit);
      applyVol('mvol', ms.volume);
      $('dp-mover').value = typeof ms.overage === 'string' ? ms.overage : '10';
      $('dp-mfold').value = typeof ms.fold === 'string' ? ms.fold : '10';
      msBest = ms.best === true;

      var se = p.serial || {};
      var top = se.top || {};
      $('dp-top').value = typeof top.value === 'string' ? top.value : '';
      setUnit('dp-top-unit', top.unit);
      $('dp-fold').value = typeof se.fold === 'string' ? se.fold : '2';
      $('dp-count').value = typeof se.count === 'string' ? se.count : '6';
      applyVol('svol', se.volume);
      $('dp-sover').value = typeof se.overage === 'string' ? se.overage : '10';
      $('dp-discard').checked = se.discardLast !== false;

      var cu = p.custom || {};
      setUnit('dp-cunit', cu.unit);
      method = cu.method === 'parallel' ? 'parallel' : 'serial';
      methodSeg.set(method, { silent: true });
      applyVol('cvol', cu.volume);
      $('dp-cover').value = typeof cu.overage === 'string' ? cu.overage : '10';
      customRows = Array.isArray(cu.rows) && cu.rows.length
        ? cu.rows.slice(0, 96).map(function (r) {
          return { name: r && typeof r.name === 'string' ? r.name : '', conc: r && r.conc != null ? String(r.conc) : '' };
        })
        : blankRows(3);
      renderRows();

      touched = {};
      ['stock', 'avail', 'mw', 'mt', 'mvol', 'mover', 'mfold', 'top', 'fold', 'count', 'svol', 'sover',
        'cvol', 'cover'].forEach(function (f) {
        var el = $('dp-' + f);
        touched[f] = !!(el && el.value.trim());
      });
      customRows.forEach(function (r, i) { touched['row' + i] = !!r.conc.trim(); });
      unitTouched = {};
      UNIT_SELECTS.forEach(function (id) { unitTouched[id] = true; });

      var m = ['single', 'multistep', 'serial', 'custom'].indexOf(p.mode) !== -1 ? p.mode : 'single';
      var done = tabs.select(m);
      renderModeChrome(m);
      refresh();
      return Promise.resolve(done).then(function () { restoring = false; refresh(); }, function () { restoring = false; });
    } catch (err) {
      restoring = false;
      throw err;
    }
  }

  function applyVol(f, v) {
    var o = v || {};
    $('dp-' + f).value = typeof o.value === 'string' ? o.value : '';
    volUnits[f] = LABTOOLS_DIL_VOL_UNITS[o.unit] ? o.unit : 'uL';
    volSegs[f].set(volUnits[f], { silent: true });
  }

  /** Ask which sample becomes the stock when an item holds several. */
  function pickSample(list) {
    if (typeof HTMLDialogElement !== 'function') return Promise.resolve(list[0]);
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'lt-dialog';
      dlg.setAttribute('aria-labelledby', 'dp-pick-title');
      var html = '<form class="lt-dialog-form" method="dialog">' +
        '<h2 class="lt-dialog-title" id="dp-pick-title">Use which sample as the stock?</h2>' +
        '<p class="lt-dialog-message">Its concentration and unit fill C₁.</p><div class="dp-pick-list" role="list">' +
        list.map(function (s, i) {
          return '<button class="lt-btn lt-btn-secondary" type="button" role="listitem" data-pick="' + i + '">' +
            '<span>' + esc(s.name || ('Sample ' + (i + 1))) + '</span>' +
            '<span class="dp-pick-conc">' + esc(trimNum(s.conc) + (s.unit ? ' ' + s.unit : '')) + '</span></button>';
        }).join('') +
        '</div><div class="lt-dialog-actions"><button class="lt-btn lt-btn-secondary" type="button" data-cancel>Cancel</button></div></form>';
      dlg.innerHTML = html;
      document.body.appendChild(dlg);
      var chosen = null;
      dlg.addEventListener('click', function (e) {
        var b = e.target.closest('[data-pick]');
        if (b) { chosen = list[Number(b.dataset.pick)]; dlg.close(); return; }
        if (e.target.closest('[data-cancel]')) dlg.close();
      });
      dlg.addEventListener('close', function () {
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        resolve(chosen);
      });
      dlg.showModal();
      var first = dlg.querySelector('[data-pick]');
      if (first) first.focus();
    });
  }

  function applyStockFrom(data, type) {
    var list;
    if (type === 'conc-data') {
      list = ((data && data.results) || []).map(function (r) {
        return { name: r && r.sample, conc: r && r.conc, unit: (r && r.unit) || (data && data.unit) || '' };
      });
    } else {
      list = ((data && data.samples) || []).map(function (s) { return { name: s && s.name, conc: s && s.conc, unit: (s && s.unit) || '' }; });
    }
    list = list.filter(function (s) { return typeof s.conc === 'number' && Number.isFinite(s.conc) && s.conc > 0; });
    if (!list.length) throw new Error('it has no samples with a concentration');
    var pick = list.length === 1 ? Promise.resolve(list[0]) : pickSample(list);
    return pick.then(function (s) {
      if (!s) return false;
      $('dp-stock').value = trimNum(s.conc);
      touched.stock = true;
      var unit = labtoolsDilParseUnit(s.unit);
      setUnit('dp-stock-unit', unit || '');
      if (unit) followStockUnit();
      if (unit) solver.setField('c1', trimNum(s.conc), unit);
      refresh();
      if (!unit) {
        labtoolsToast('Unit “' + (s.unit || 'none') + '” isn’t recognised — choose the stock unit', { tone: 'warn', duration: 6000 });
      }
      return undefined;
    });
  }

  function applyFromWorkbench(data, type) {
    if (type === 'dilution-plan') return applyPlan(data);
    if (type === 'sample-list' || type === 'conc-data') return applyStockFrom(data, type);
    throw new Error('unsupported type ' + type);
  }

  function suggestLabel() {
    var d = $('dp-diluent').value.trim();
    return 'Dilution ' + (MODE_LABELS[mode()] || '').toLowerCase() + (d ? ' in ' + d : '') + ' ' + fileStamp();
  }

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: function () { return $('dp-stock').value.trim() || !solver.isEmpty() || (last && last.ok) ? serializePlan() : null; },
    saveType: 'dilution-plan',
    suggestLabel: suggestLabel,
    metadata: function () { return { mode: mode(), tubes: last && last.ok ? last.rows.length : 0 }; },
    apply: applyFromWorkbench,
    hasData: function () { return !!getState(); },
  });

  // Second wiring: the tube list as a sample-list (no buttons of its own).
  var samplesWb = labtoolsWireWorkbench({
    tool: TOOL,
    produces: ['sample-list'],
    consumes: [],
    serialize: serializeSamples,
    saveType: 'sample-list',
    suggestLabel: function () { return 'Dilution tubes ' + fileStamp(); },
    metadata: function () { return { sampleCount: last && last.ok ? last.rows.length : 0, unit: last ? labtoolsDilUnit(last.unit).label : '' }; },
  });
  $('dp-save-samples-btn').addEventListener('click', function () {
    if (!serializeSamples()) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    samplesWb.saveItem({ title: 'Save tubes as Sample List' });
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializePlan,
    apply: applyFromWorkbench,
    sampleList: serializeSamples,
    reset: function () { resetAll(); if (saver) saver.clear(); logEntries = []; writeLog(); renderLog(); },
    state: function () {
      var c = last || compute();
      var sr = c.mode === 'single' ? c.solver : null;
      return {
        mode: c.mode, ok: !!c.ok, unit: c.unit,
        committed: !!c.committed, kind: sr ? sr.kind : null, solve: sr ? sr.solve : null,
        logCount: logEntries.length,
        rows: JSON.parse(JSON.stringify(c.rows)),
        stockUL: c.mode === 'single' ? (c.rows[0] ? c.rows[0].transferUL : null) : (c.ok ? c.res.stockUL : null),
        diluentUL: c.mode === 'single' ? (c.rows[0] ? c.rows[0].diluentUL : null) : (c.ok ? c.res.diluentUL : null),
        minUL: minUL,
        best: msBest,
        errorRel: c.mode === 'multistep' && c.ok ? c.res.errorRel : null,
      };
    },
  });

  // ── Reset / autosave ──────────────────────────────────────────────────────
  function getState() {
    var p = serializePlan();
    delete p.results;
    var empty = !p.stock.value.trim() && !p.stock.available.value.trim() && !p.mw.value.trim() && !p.diluent.trim() &&
      !p.multistep.target.value.trim() && !p.multistep.volume.value.trim() &&
      ['c1', 'v1', 'c2', 'v2'].every(function (k) { return !p.single[k].value.trim(); }) && !p.single.mw.value.trim() &&
      !p.serial.top.value.trim() && !p.serial.volume.value.trim() && !p.custom.volume.value.trim() &&
      p.custom.rows.every(function (r) { return !r.name.trim() && !r.conc.trim(); });
    return empty ? null : p;
  }

  var DEFAULT_STATE = {
    version: 1, mode: 'single',
    stock: { value: '', unit: 'mM', available: { value: '', unit: 'uL' } }, mw: { value: '', unit: 'g/mol' }, diluent: '',
    names: { prefix: 'S', start: '1' },
    single: {
      c1: { value: '', unit: 'mM' }, v1: { value: '', unit: 'uL' }, c2: { value: '', unit: 'uM' }, v2: { value: '', unit: 'uL' },
      mw: { value: '', unit: 'g/mol' }, calc: null, confirmed: false, unitTouched: [],
    },
    multistep: { target: { value: '', unit: 'nM' }, volume: { value: '', unit: 'uL' }, overage: '10', fold: '10', best: false },
    serial: { top: { value: '', unit: 'uM' }, fold: '2', count: '6', volume: { value: '', unit: 'uL' }, overage: '10', discardLast: true },
    custom: { unit: 'uM', method: 'serial', volume: { value: '', unit: 'uL' }, overage: '10', rows: [] },
  };

  function resetAll() {
    applyPlan(JSON.parse(JSON.stringify(DEFAULT_STATE)));
    touched = {};
    unitTouched = {};
    refresh();
  }

  $('dp-reset-btn').addEventListener('click', function () {
    if (!getState()) { resetAll(); return; }
    labtoolsConfirmDialog({
      title: 'Reset the Dilution Planner?',
      message: 'Clears the stock and every dilution mode. Your pipetting preferences are kept.',
      confirmText: 'Reset',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      resetAll();
      saver.clear();
    });
  });

  // ── Init ──────────────────────────────────────────────────────────────────
  renderRows();
  renderLog();
  renderModeChrome(mode());
  solverReady = true;
  saver = labtoolsAutosave({
    key: STORAGE_KEY,
    getState: getState,
    applyState: function (s) { applyPlan(s); },
  });
  var restored = saver.restore();
  if (restored.restored) {
    labtoolsRestoreNotice($('dp-notices'), {
      savedAt: restored.savedAt,
      onStartFresh: function () {
        var snapshot = getState();
        resetAll();
        saver.clear();
        labtoolsToast('Started fresh', {
          action: { label: 'Undo', onAction: function () { if (snapshot) applyPlan(snapshot); saver.schedule(); } },
        });
      },
    });
  }
  refresh();
})();
