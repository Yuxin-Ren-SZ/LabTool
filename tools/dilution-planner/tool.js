/**
 * Dilution & Serial Dilution Planner — tool wiring (tools/dilution-planner/tool.js)
 *
 * A shared stock card (C₁ + unit, available volume, molecular weight when
 * molar meets mass/volume, diluent name) and four modes: Single (solve
 * C₁V₁ = C₂V₂ for any one variable), Multi-step (intermediates, regular or
 * best-accuracy plan), Serial (constant fold) and Custom series (serial or
 * parallel). Pure maths lives in ./dilution-core.js (D-25).
 *
 * Storage: session autosave `labtools:dilution-planner:session:v1`; the
 * low-volume threshold, planning floor and smallest intermediate are a
 * separate browser preference `labtools:dilution-planner:prefs:v1`
 * ({ minUL, floorUL, minInterUL }) that Workbench loads never change.
 *
 * Test contract: hooks serialize() → dilution-plan payload,
 * apply(data, 'dilution-plan'|'sample-list'|'conc-data'), state() →
 * { mode, ok, unit, rows, stockUL, diluentUL, minUL, best, errorRel }, sampleList() →
 * sample-list payload | null, reset() → defaults with the session cleared;
 * #wb-save-btn / #wb-load-btn.
 */
(function () {
  'use strict';

  var TOOL = 'dilution-planner';
  var STORAGE_KEY = 'labtools:dilution-planner:session:v1';
  var PREFS_KEY = 'labtools:dilution-planner:prefs:v1';
  var DEFAULT_MIN_UL = 0.1;

  labtoolsRegisterToolTypes('dilution-planner', ['dilution-plan', 'sample-list'], ['dilution-plan', 'conc-data', 'sample-list']);

  var $ = function (id) { return document.getElementById(id); };
  var num = function (v) { return labtoolsParseNumber(v); };
  var esc = labtoolsEscapeHtml;

  var MODE_LABELS = { single: 'Single dilution', multistep: 'Multi-step dilution', serial: 'Serial dilution', custom: 'Custom series' };
  var SOLVE_LABELS = {
    v1: 'V₁ · volume of stock', v2: 'V₂ · final volume', c2: 'C₂ · final concentration', c1: 'C₁ · stock concentration',
  };
  var UNIT_SELECTS = ['dp-stock-unit', 'dp-c2-unit', 'dp-mt-unit', 'dp-top-unit', 'dp-cunit'];
  var DEFAULT_UNITS = { 'dp-stock-unit': 'mM', 'dp-c2-unit': 'uM', 'dp-mt-unit': 'nM', 'dp-top-unit': 'uM', 'dp-cunit': 'uM' };
  var PREF_DEFAULTS = { minUL: 0.1, floorUL: 1, minInterUL: 20 };

  // ── State not held in form fields ─────────────────────────────────────────
  var solve = 'v1';
  var volUnits = { v1: 'uL', v2: 'uL', mvol: 'uL', svol: 'uL', cvol: 'uL', avail: 'uL' };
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
    DP_UNIT_ORDER.forEach(function (id) {
      var u = DP_UNITS[id];
      if (u.family !== fam) {
        if (fam !== null) html += '</optgroup>';
        fam = u.family;
        html += '<optgroup label="' + esc(DP_FAMILIES[fam].name) + '">';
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
    $(id).value = dpUnit(unit) ? unit : (id === 'dp-stock-unit' ? '' : DEFAULT_UNITS[id]);
    if (id === 'dp-stock-unit') $('dp-stock-unit').options[0].hidden = $(id).value !== '';
  }

  /** Target units the user never picked follow the stock into its family. */
  function followStockUnit() {
    var su = unitOf('dp-stock-unit');
    var s = dpUnit(su);
    if (!s) return;
    ['dp-c2-unit', 'dp-mt-unit', 'dp-top-unit', 'dp-cunit'].forEach(function (id) {
      if (unitTouched[id]) return;
      var t = dpUnit(unitOf(id));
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
  var tabs = labtoolsTabs('#dp-mode-tabs', { initial: 'single', onChange: function () { refresh(); } });
  function mode() { return tabs.current() || 'single'; }

  var solveSeg = labtoolsSegmented('#dp-solve', { value: solve, onChange: function (v) { setSolve(v); } });
  var methodSeg = labtoolsSegmented('#dp-method', {
    value: method,
    onChange: function (v) { method = v === 'parallel' ? 'parallel' : 'serial'; refresh(); },
  });
  var volSegs = {};
  Object.keys(volUnits).forEach(function (f) {
    volSegs[f] = labtoolsSegmented('#dp-' + f + '-pills', { value: volUnits[f], onChange: function (v) { setVolUnit(f, v); } });
  });
  labtoolsNumberSteppers($('panel-serial'));
  ['panel-single', 'panel-serial', 'panel-custom'].forEach(function (id) { labtoolsEnterAdvances($(id)); });

  function volUL(f) {
    var n = num($('dp-' + f).value);
    return Number.isFinite(n) ? n * DP_VOL_UNITS[volUnits[f]].factor : NaN;
  }

  function setVolUnit(f, v) {
    var old = DP_VOL_UNITS[volUnits[f]].factor;
    var next = DP_VOL_UNITS[v] ? v : 'uL';
    var n = num($('dp-' + f).value);
    volUnits[f] = next;
    volSegs[f].set(next, { silent: true });
    var isSolved = mode() === 'single' && f === solve;
    if (!isSolved && Number.isFinite(n)) $('dp-' + f).value = trimNum(n * old / DP_VOL_UNITS[next].factor);
    refresh();
  }

  /** Solved field id for a solve key. */
  function solvedInput(key) { return key === 'c1' ? $('dp-stock') : $('dp-' + key); }

  function setSolve(v) {
    var prev = solve;
    solve = ['v1', 'v2', 'c2', 'c1'].indexOf(v) !== -1 ? v : 'v1';
    solveSeg.set(solve, { silent: true });
    // The previously solved field keeps its value and becomes editable.
    if (prev !== solve) touched[prev === 'c1' ? 'stock' : prev] = !!solvedInput(prev).value.trim();
    refresh();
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
  var FIELD_IDS = ['dp-stock', 'dp-avail', 'dp-mw', 'dp-diluent', 'dp-c2', 'dp-v1', 'dp-v2', 'dp-mt', 'dp-mvol', 'dp-mover',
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
      : m === 'multistep' ? unitOf('dp-mt-unit') : unitOf('dp-c2-unit');
  }
  function mwGPerMol() { return dpMwToGPerMol(num($('dp-mw').value), $('dp-mw-unit').value); }
  /** Available stock (µL), NaN when blank or invalid. */
  function availUL() {
    var t = $('dp-avail').value.trim();
    if (!t) return NaN;
    var n = num(t);
    return n > 0 ? n * DP_VOL_UNITS[volUnits.avail].factor : NaN;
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
      res = dpSolveSingle({
        solve: solve, c1: stock, c1Unit: stockUnit, c2: num($('dp-c2').value), c2Unit: unit,
        v1UL: volUL('v1'), v2UL: volUL('v2'), mw: mw, minUL: minUL,
      });
      if (Number.isFinite(res.value) && res.value > 0 && !res.unitError) {
        rows = [{
          name: dpTubeName(common.prefix, common.start, 0), conc: res.values.c2, source: null,
          transferUL: res.values.v1UL, diluentUL: res.diluentUL, finalUL: res.values.v2UL, discardUL: 0,
        }];
      }
    } else if (m === 'multistep') {
      var msIn = Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, target: num($('dp-mt').value), volumeUL: volUL('mvol'),
        overagePct: overage('dp-mover'), fold: num($('dp-mfold').value), floorUL: prefs.floorUL,
        minInterUL: prefs.minInterUL, availableUL: availUL(),
      }, common);
      var reg = dpMultiStepPlan(Object.assign({ strategy: 'regular' }, msIn));
      var bst = dpMultiStepPlan(Object.assign({ strategy: 'best' }, msIn));
      res = msBest && bst.ok ? bst : reg;
      res.regular = reg;
      res.best = bst;
      rows = res.ok ? res.rows : [];
    } else if (m === 'serial') {
      var topRaw = $('dp-top').value.trim();
      res = dpSerialPlan(Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, top: topRaw === '' ? NaN : num(topRaw),
        fold: num($('dp-fold').value), count: num($('dp-count').value), volumeUL: volUL('svol'),
        overagePct: overage('dp-sover'), discardLast: $('dp-discard').checked,
      }, common));
      if (topRaw !== '' && !Number.isFinite(num(topRaw))) { res.errors.top = 'Enter a number, or leave blank.'; res.ok = false; }
      rows = res.ok ? res.rows : [];
    } else {
      res = dpCustomPlan(Object.assign({
        stock: stock, stockUnit: stockUnit, unit: unit, method: method, volumeUL: volUL('cvol'),
        overagePct: overage('dp-cover'), rows: customRows.map(function (r) { return { name: r.name, conc: num(r.conc) }; }),
      }, common));
      rows = res.ok ? res.rows : [];
    }
    // Solving C₁ makes the stock an output; an empty stock is only an error otherwise.
    if (m === 'single' && solve === 'c1') delete res.errors.c1;
    var stockErr = m === 'single' ? res.errors.c1 : res.errors.stock;
    if (stockErr && Number.isNaN(stock)) stockErr = 'Enter the stock concentration.';
    return { mode: m, unit: unit, stockUnit: stockUnit, res: res, rows: rows, ok: res.ok, stockErr: stockErr };
  }

  // ── Render ────────────────────────────────────────────────────────────────
  function renderInputs(c) {
    var m = c.mode;
    var res = c.res;
    var e = res.errors || {};
    // Solved field (single mode)
    var stockSolved = m === 'single' && solve === 'c1';
    $('dp-stock').readOnly = stockSolved;
    $('dp-stock').classList.toggle('dp-solved', stockSolved);
    $('dp-stock').placeholder = stockSolved ? 'solved' : 'e.g. 10';
    ['c2', 'v1', 'v2'].forEach(function (f) {
      var isSolved = m === 'single' && f === solve;
      $('dp-' + f).readOnly = isSolved;
      $('dp-' + f).classList.toggle('dp-solved', isSolved);
      $('dp-' + f).placeholder = isSolved ? 'solved' : 'enter a value';
    });
    if (m === 'single') {
      var shown = Number.isFinite(res.value) && res.value > 0 && !res.unitError;
      var el = solvedInput(solve);
      if (solve === 'v1' || solve === 'v2') el.value = shown ? trimNum(res.value / DP_VOL_UNITS[volUnits[solve]].factor) : '';
      else el.value = shown ? trimNum(res.value) : '';
    }
    $('dp-stock-label').textContent = stockSolved ? 'C₁ · stock concentration (solved)' : 'C₁ · stock concentration';

    var stockMsg = '';
    if (!stockSolved) {
      if (!unitOf('dp-stock-unit')) stockMsg = 'Choose the stock unit.';
      else if (touched.stock && c.stockErr) stockMsg = c.stockErr;
    }
    setFieldMsg($('dp-stock-field'), $('dp-stock-msg'), stockMsg, 'invalid');

    // Molecular weight: shown when this mode converts molar ↔ mass, or when filled.
    var needsMw = dpNeedsMw(c.stockUnit, c.unit);
    $('dp-mw-field').hidden = !needsMw && !$('dp-mw').value.trim();
    var mwMsg = '';
    var mwTone = 'invalid';
    if (needsMw && res.unitCode === 'needs-mw') {
      mwMsg = $('dp-mw').value.trim() ? 'Enter a molecular weight greater than 0.' : 'Needed: the stock and target units differ (molar vs mass).';
      mwTone = $('dp-mw').value.trim() ? 'invalid' : 'warning';
    }
    setFieldMsg($('dp-mw-field'), $('dp-mw-msg'), mwMsg, mwTone);

    var map;
    if (m === 'single') map = { c2: 'c2', v1: 'v1', v2: 'v2' };
    else if (m === 'serial') map = { top: 'top', fold: 'fold', count: 'count', volume: 'svol', overage: 'sover' };
    else if (m === 'multistep') map = { target: 'mt', volume: 'mvol', overage: 'mover', fold: 'mfold' };
    else map = { volume: 'cvol', overage: 'cover' };
    Object.keys(map).forEach(function (k) {
      var f = map[k];
      if (m === 'single' && f === solve) { setFieldMsg(document.querySelector('[data-dp-field="' + f + '"]'), $('dp-' + f + '-msg'), '', 'invalid'); return; }
      var show = touched[f] ? (e[k] || '') : '';
      setFieldMsg(document.querySelector('[data-dp-field="' + f + '"]'), $('dp-' + f + '-msg'), show, 'invalid');
    });

    var at = $('dp-avail').value.trim();
    setFieldMsg(document.querySelector('[data-dp-field="avail"]'), $('dp-avail-msg'),
      at && !(num(at) > 0) ? 'Enter a volume greater than 0, or leave blank.' : '', 'invalid');

    if (m === 'serial') {
      var help = 'Leave blank to start at stock ÷ dilution factor.';
      if (res.topDefaulted && Number.isFinite(res.topConc)) help = 'Blank: starts at stock ÷ dilution factor = ' + dpFormatConc(res.topConc, c.unit).main + '.';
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
        tr.querySelector('input[data-field="name"]').placeholder = dpTubeName(namePrefix(), nameStart(), idx);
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

  function fmtVol(uL) { return dpFormatVolume(uL); }
  function fmtPct(rel) { return Number.isFinite(rel) ? dpFormatSig(rel * 100, 2) + ' %' : '—'; }
  function concMain(v, unit) { return dpFormatConc(v, unit).main; }
  function diluentName() { return $('dp-diluent').value.trim() || 'diluent'; }
  function isLow(uL) { return minUL > 0 && uL > 0 && uL < minUL * (1 - 1e-9); }

  /** First message telling the user what to fill next. */
  function nextStep(c) {
    var e = c.res.errors || {};
    if (!unitOf('dp-stock-unit')) return 'Choose the stock unit.';
    if (c.stockErr) return c.stockErr;
    var order = c.mode === 'single' ? ['c2', 'v1', 'v2'] : c.mode === 'serial'
      ? ['top', 'fold', 'count', 'volume', 'overage']
      : c.mode === 'multistep' ? ['target', 'volume', 'overage', 'fold', 'floor', 'minInter'] : ['volume', 'overage', 'rows'];
    for (var i = 0; i < order.length; i++) {
      if (!e[order[i]]) continue;
      if (c.mode === 'single') return 'Enter ' + SOLVE_LABELS[order[i]].split(' · ')[0] + ' (' + SOLVE_LABELS[order[i]].split(' · ')[1] + ').';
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
      label = 'Solved: ' + SOLVE_LABELS[solve];
      var has = Number.isFinite(res.value) && res.value > 0 && !res.unitError;
      if (has) {
        if (solve === 'v1' || solve === 'v2') {
          value = fmtVol(res.value);
        } else {
          var u = solve === 'c1' ? c.stockUnit : c.unit;
          var f = dpFormatConc(res.value, u);
          value = f.main;
          sub = f.sub;
        }
        var v = res.values;
        var check = trimNum(v.c1) + ' ' + dpUnit(c.stockUnit).label + ' × ' + fmtVol(v.v1UL) + ' = ' +
          trimNum(v.c2) + ' ' + dpUnit(c.unit).label + ' × ' + fmtVol(v.v2UL);
        sub = sub ? sub + ' · ' + check : check;
        if (res.problem) hero.classList.add('is-bad');
      } else {
        hero.classList.add('is-muted');
        sub = nextStep(c) || 'Fill in the other values.';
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
    box.classList.toggle('is-good', !!lines.length);
    box.innerHTML = lines.length > 1
      ? '<ol class="dp-steps">' + lines.map(function (l) { return '<li class="dp-callout-line">' + l + '</li>'; }).join('') + '</ol>'
      : lines.map(function (l) { return '<div class="dp-callout-line">' + l + '</div>'; }).join('');
  }

  function renderAlerts(c) {
    var box = $('dp-alerts');
    box.innerHTML = '';
    var res = c.res;
    if (res.unitError && res.unitCode === 'incompatible') box.appendChild(alertEl('danger', esc(res.unitError)));
    else if (res.unitError && res.unitCode === 'needs-mw' && !c.stockErr) box.appendChild(alertEl('warn', esc(res.unitError)));
    if (res.problem && (c.mode !== 'single' || (Number.isFinite(res.value) && res.value > 0))) box.appendChild(alertEl('danger', esc(res.problem)));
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
      if (isLow(r.transferUL)) low.push(r.name + ' · ' + (r.source === null ? 'stock' : 'transfer') + ' ' + fmtVol(r.transferUL));
      if (isLow(r.diluentUL)) low.push(r.name + ' · ' + diluentName() + ' ' + fmtVol(r.diluentUL));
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
    var f = dpFormatConc(v, unit);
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
    var show = c.ok && c.rows.length > 0;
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
    if (!c.ok || !c.rows.length) { host.hidden = true; host.innerHTML = ''; return; }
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
    var stockLabel = Number.isFinite(num($('dp-stock').value)) && dpUnit(c.stockUnit)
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
    var v = last && last.res && last.res.values;
    if (!v) return;
    $('dp-mt').value = trimNum(v.c2);
    setUnit('dp-mt-unit', unitOf('dp-c2-unit'));
    unitTouched['dp-mt-unit'] = true;
    volUnits.mvol = volUnits.v2;
    volSegs.mvol.set(volUnits.mvol, { silent: true });
    $('dp-mvol').value = trimNum(v.v2UL / DP_VOL_UNITS[volUnits.mvol].factor);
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
    var label = dpUnit(last.unit).label;
    return last.rows.map(function (r) {
      return [r.name, sig4(r.conc), label, r.source === null ? 'Stock' : r.source,
        sig4(r.transferUL), sig4(r.diluentUL), sig4(r.finalUL), r.discardUL > 0 ? sig4(r.discardUL) : 0];
    });
  }

  function fileStamp() { return labtoolsFormatTimestamp(Date.now()).slice(0, 10); }

  $('dp-csv-btn').addEventListener('click', function () {
    var rows = tableRows();
    if (!rows) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    var name = 'dilution-' + mode() + '-' + fileStamp() + '.csv';
    labtoolsDownloadText(name, labtoolsToCsv([CSV_HEAD].concat(rows)), 'text/csv;charset=utf-8');
    labtoolsToast('Downloaded ' + name, { tone: 'success' });
  });

  labtoolsCopyButton($('dp-copy-btn'), function () {
    var rows = tableRows();
    if (!rows) return '';
    return [CSV_HEAD].concat(rows).map(function (r) { return r.join('\t'); }).join('\n');
  });

  function renderPrintSheet() {
    var c = last;
    var meta = [];
    meta.push('Stock: ' + $('dp-stock').value.trim() + ' ' + (dpUnit(c.stockUnit) ? dpUnit(c.stockUnit).label : ''));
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
        return '<tr><td class="dp-box">☐</td><td>' + esc(r.name) + '</td><td>' + esc(dpFormatConc(r.conc, c.unit).main) + '</td>' +
          '<td>' + esc(r.source === null ? 'Stock' : r.source) + '</td><td class="num">' + esc(fmtVol(r.transferUL)) + '</td>' +
          '<td class="num">' + esc(r.diluentUL > 0 ? fmtVol(r.diluentUL) : '—') + '</td><td class="num">' + esc(fmtVol(r.finalUL)) +
          (r.discardUL > 0 ? ' (discard ' + esc(fmtVol(r.discardUL)) + ')' : '') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (c.mode !== 'single' ? '<p class="dp-sheet-meta">Stock needed ' + esc(fmtVol(c.res.stockUL)) + ' · ' + esc(diluentName()) + ' needed ' + esc(fmtVol(c.res.diluentUL)) + '</p>' : '') +
      '<div class="dp-sheet-notes">Notes</div>';
    $('dp-print-sheet').innerHTML = html;
  }

  $('dp-print-btn').addEventListener('click', function () {
    if (!last || !last.ok || !last.rows.length) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    renderPrintSheet();
    window.print();
  });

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
      single: {
        solve: solve,
        c2: { value: $('dp-c2').value, unit: unitOf('dp-c2-unit') },
        v1: vol('v1'), v2: vol('v2'),
      },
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
      results: c.ok && c.rows.length ? {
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
    var label = dpUnit(last.unit).label;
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
      $('dp-mw-unit').value = DP_MW_UNITS[mw.unit] ? mw.unit : 'g/mol';
      $('dp-diluent').value = typeof p.diluent === 'string' ? p.diluent : '';
      var nm = p.names || {};
      $('dp-prefix').value = typeof nm.prefix === 'string' ? nm.prefix : 'S';
      $('dp-start').value = typeof nm.start === 'string' ? nm.start : '1';

      var si = p.single || {};
      solve = ['v1', 'v2', 'c2', 'c1'].indexOf(si.solve) !== -1 ? si.solve : 'v1';
      solveSeg.set(solve, { silent: true });
      var c2 = si.c2 || {};
      $('dp-c2').value = typeof c2.value === 'string' ? c2.value : '';
      setUnit('dp-c2-unit', c2.unit);
      ['v1', 'v2'].forEach(function (f) { applyVol(f, si[f]); });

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
      ['stock', 'avail', 'mw', 'c2', 'v1', 'v2', 'mt', 'mvol', 'mover', 'mfold', 'top', 'fold', 'count', 'svol', 'sover',
        'cvol', 'cover'].forEach(function (f) {
        var el = $('dp-' + f);
        touched[f] = !!(el && el.value.trim());
      });
      customRows.forEach(function (r, i) { touched['row' + i] = !!r.conc.trim(); });
      unitTouched = {};
      UNIT_SELECTS.forEach(function (id) { unitTouched[id] = true; });

      var m = ['single', 'multistep', 'serial', 'custom'].indexOf(p.mode) !== -1 ? p.mode : 'single';
      var done = tabs.select(m);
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
    volUnits[f] = DP_VOL_UNITS[o.unit] ? o.unit : 'uL';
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
      var unit = dpParseUnit(s.unit);
      setUnit('dp-stock-unit', unit || '');
      if (unit) followStockUnit();
      if (mode() === 'single' && solve === 'c1') setSolve('v1');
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
    serialize: function () { return $('dp-stock').value.trim() || (last && last.ok) ? serializePlan() : null; },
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
    metadata: function () { return { sampleCount: last && last.ok ? last.rows.length : 0, unit: last ? dpUnit(last.unit).label : '' }; },
  });
  $('dp-save-samples-btn').addEventListener('click', function () {
    if (!serializeSamples()) { labtoolsToast('Complete the plan first', { tone: 'info' }); return; }
    samplesWb.saveItem({ title: 'Save tubes as Sample List' });
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializePlan,
    apply: applyFromWorkbench,
    sampleList: serializeSamples,
    reset: function () { resetAll(); if (saver) saver.clear(); },
    state: function () {
      var c = last || compute();
      return {
        mode: c.mode, ok: !!c.ok, unit: c.unit,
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
      !p.single.c2.value.trim() && !p.single.v1.value.trim() && !p.single.v2.value.trim() &&
      !p.serial.top.value.trim() && !p.serial.volume.value.trim() && !p.custom.volume.value.trim() &&
      p.custom.rows.every(function (r) { return !r.name.trim() && !r.conc.trim(); });
    return empty ? null : p;
  }

  var DEFAULT_STATE = {
    version: 1, mode: 'single',
    stock: { value: '', unit: 'mM', available: { value: '', unit: 'uL' } }, mw: { value: '', unit: 'g/mol' }, diluent: '',
    names: { prefix: 'S', start: '1' },
    single: { solve: 'v1', c2: { value: '', unit: 'uM' }, v1: { value: '', unit: 'uL' }, v2: { value: '', unit: 'uL' } },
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
