/**
 * LabTools — C₁V₁ = C₂V₂ calculator component (assets/js/labtools-dilution-ui.js), D-26
 *
 * The reusable "simple dilution" calculator: four fields laid out stock
 * (source) → final (target), the blank one is solved. Built on
 * labtools-dilution.js; also needs labtools-common.js (labtoolsEscapeHtml,
 * labtoolsParseNumber) and labtools-ui.js (labtoolsSegmented). Styles:
 * assets/css/labtools-dilution.css (prefix lt-dil-). No side effects at load.
 *
 * Behaviour (owner decisions, D-26)
 *   - Exactly one blank field and three valid ones → the blank field shows the
 *     answer at once, in grey (its placeholder: the field stays empty, so
 *     typing over it just works). Changing any input updates it live.
 *   - Calculate (or Enter in any field) writes the answer into the field in
 *     black with a "calculated" tag and fires onCommit.
 *   - Editing another field afterwards turns the calculated field back into a
 *     grey preview. Typing into the calculated field makes it a typed value.
 *   - Clearing a different field after Calculate solves for that field: the
 *     calculated value stays as a typed number. Until the cleared field is
 *     filled again it is only "provisional": refilling the cleared field turns
 *     it back into a grey preview, so retyping a value never trips the
 *     four-values check. Calculate makes it a typed value for good.
 *   - Four typed values that agree within LABTOOLS_DIL_BALANCE_TOL are fine
 *     (Calculate logs them as they are); otherwise a warning asks to clear one.
 *   - Changing the unit of a typed value is an edit: the number stays and its
 *     meaning changes (1 µL → 1 mL), like typing a new value. On the solved
 *     field it only changes how the answer is shown.
 *   - A preview/calculated field whose unit the user never chose switches to a
 *     unit that reads better when the value would look awkward.
 *
 * @param {HTMLElement} el  container (rendered into; never replaced)
 * @param {{
 *   idPrefix?: string,            element id prefix, default 'dil-'
 *   units?: string[],             concentration unit ids offered (default: all)
 *   defaults?: {c1Unit?: string, c2Unit?: string, v1Unit?: string, v2Unit?: string},
 *   state?: object,               initial state (see getState)
 *   labels?: {source?: string, target?: string, c1?: string, v1?: string, c2?: string, v2?: string},
 *   locked?: {c1?: boolean, ...}, fields the host fills (read-only, never solved)
 *   lockedHint?: string,          shown while a locked field is empty
 *   minUL?: number|function(): number,   low-volume threshold passed to the solver
 *   onChange?: function(object, object): void,  (result, state) after every change
 *   onCommit?: function(object): void           result, after Calculate
 * }} [opts]
 * @returns {{
 *   getState: function(): object, setState: function(object, {silent?: boolean}=): void,
 *   getResult: function(): object, update: function(): object,
 *   setField: function(string, string, string=): void,   a typed edit by the host (key, text, unit)
 *   setMw: function(string, string): void,               molecular weight (text, 'g/mol'|'kDa')
 *   fieldState: function(string): string,                'typed' | 'calc' | 'soft' | ''
 *   calculate: function(): boolean, reset: function(): void, focus: function(): void,
 *   isEmpty: function(): boolean
 * }}
 *
 * Result: { kind: 'need'|'preview'|'calculated'|'balanced'|'mismatch'|'invalid',
 *           solve: key|null (the solved field), committed: boolean, ok: boolean,
 *           values: {c1, c1Unit, c2, c2Unit, v1UL, v2UL}, diluentUL, res (labtoolsDilSolveSingle),
 *           problem, unitError, unitCode, balance, message }
 */
function labtoolsMountDilutionSolver(el, opts) {
  'use strict';
  var o = opts || {};
  var P = typeof o.idPrefix === 'string' ? o.idPrefix : 'dil-';
  var esc = labtoolsEscapeHtml;
  var KEYS = LABTOOLS_DIL_FIELDS;                       // c1, v1, c2, v2
  var CONC = { c1: true, c2: true };
  var SYM = { c1: 'C₁', v1: 'V₁', c2: 'C₂', v2: 'V₂' };
  var L = Object.assign({
    source: 'Stock', target: 'Final dilution',
    c1: 'Concentration', v1: 'Volume to take', c2: 'Concentration', v2: 'Final volume',
  }, o.labels || {});
  var locked = o.locked || {};
  var unitIds = Array.isArray(o.units) && o.units.length
    ? o.units.filter(function (u) { return !!labtoolsDilUnit(u); }) : LABTOOLS_DIL_UNIT_ORDER.slice();
  var d = o.defaults || {};
  var DEF_UNITS = {
    c1: labtoolsDilUnit(d.c1Unit) ? d.c1Unit : (unitIds.indexOf('mM') !== -1 ? 'mM' : unitIds[0]),
    c2: labtoolsDilUnit(d.c2Unit) ? d.c2Unit : (unitIds.indexOf('uM') !== -1 ? 'uM' : unitIds[0]),
    v1: LABTOOLS_DIL_VOL_UNITS[d.v1Unit] ? d.v1Unit : 'uL',
    v2: LABTOOLS_DIL_VOL_UNITS[d.v2Unit] ? d.v2Unit : 'uL',
  };

  // ── Field state ───────────────────────────────────────────────────────────
  // st[k]: '' (blank) | 'typed' | 'calc' (committed answer) | 'soft' (kept after
  // a clear, see header). unitTouched[k]: the user chose this field's unit.
  var st = { c1: '', v1: '', c2: '', v2: '' };
  var unitTouched = { c1: false, v1: false, c2: false, v2: false };
  var units = { c1: DEF_UNITS.c1, v1: DEF_UNITS.v1, c2: DEF_UNITS.c2, v2: DEF_UNITS.v2 };
  var calcBase = null;          // committed answer: number in the field's unit (conc) or µL (vol)
  var lastCalc = null;          // { key, text, unit } of the last committed answer (for "clear to solve")
  var softOwner = null;         // the cleared field whose refill turns the 'soft' field back to blank
  var fullCommitted = false;    // four balanced values were confirmed with Calculate
  var touched = {};
  var lastResult = null;

  function id(name) { return P + name; }
  function $(name) { return document.getElementById(id(name)); }
  function num(t) { return labtoolsParseNumber(t); }
  function trimNum(n) { return typeof n === 'number' && Number.isFinite(n) ? String(Number(n.toPrecision(4))) : ''; }

  // ── Markup ────────────────────────────────────────────────────────────────
  function unitOptions() {
    var html = '';
    var fam = null;
    unitIds.forEach(function (u) {
      var def = LABTOOLS_DIL_UNITS[u];
      if (def.family !== fam) {
        if (fam !== null) html += '</optgroup>';
        fam = def.family;
        html += '<optgroup label="' + esc(LABTOOLS_DIL_FAMILIES[fam].name) + '">';
      }
      html += '<option value="' + esc(u) + '">' + esc(def.label) + '</option>';
    });
    return html + '</optgroup>';
  }
  function field(k) {
    var unit = CONC[k]
      ? '<select class="lt-select lt-dil-unit" id="' + id(k + '-unit') + '" aria-label="' + esc(SYM[k] + ' unit') + '">' + unitOptions() + '</select>'
      : '<div class="lt-segmented lt-dil-seg" id="' + id(k + '-unit') + '" aria-label="' + esc(SYM[k] + ' unit') + '">' +
        '<button class="lt-segmented-btn" type="button" data-value="uL">µL</button>' +
        '<button class="lt-segmented-btn" type="button" data-value="mL">mL</button></div>';
    return '<div class="lt-field lt-dil-field" data-dil-field="' + k + '">' +
      '<label class="lt-label lt-dil-label" for="' + id(k) + '"><span class="lt-dil-sym">' + SYM[k] + '</span> ' + esc(L[k]) +
        '<span class="lt-dil-tag" id="' + id(k + '-tag') + '" hidden></span></label>' +
      '<div class="lt-dil-input-row">' +
        '<input class="lt-input lt-input-float lt-dil-input" id="' + id(k) + '" type="text" inputmode="decimal" autocomplete="off"' +
        (locked[k] ? ' readonly' : '') + ' aria-describedby="' + id(k + '-msg') + ' ' + id('status') + '" />' + unit +
      '</div>' +
      '<p class="lt-field-msg" id="' + id(k + '-msg') + '" aria-live="polite"></p>' +
    '</div>';
  }
  el.classList.add('lt-dil');
  el.innerHTML =
    '<p class="lt-dil-equation"><span class="lt-dil-eq">C₁ × V₁ = C₂ × V₂</span>' +
      '<span class="lt-dil-eq-help">Fill in any three; the blank one is calculated.</span></p>' +
    '<div class="lt-dil-sides">' +
      '<section class="lt-dil-side lt-dil-side--source" aria-labelledby="' + id('source-title') + '">' +
        '<h3 class="lt-dil-side-title" id="' + id('source-title') + '"><span class="lt-dil-side-kicker">From</span>' + esc(L.source) + '</h3>' +
        field('c1') + field('v1') +
      '</section>' +
      '<div class="lt-dil-flow" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M4 12h15M14 7l5 5-5 5"/></svg></div>' +
      '<section class="lt-dil-side lt-dil-side--target" aria-labelledby="' + id('target-title') + '">' +
        '<h3 class="lt-dil-side-title" id="' + id('target-title') + '"><span class="lt-dil-side-kicker">To</span>' + esc(L.target) + '</h3>' +
        field('c2') + field('v2') +
      '</section>' +
    '</div>' +
    '<div class="lt-field lt-dil-mw" id="' + id('mw-field') + '" hidden>' +
      '<label class="lt-label" for="' + id('mw') + '">Molecular weight</label>' +
      '<div class="lt-dil-input-row">' +
        '<input class="lt-input lt-input-float lt-dil-input" id="' + id('mw') + '" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 58.44" aria-describedby="' + id('mw-msg') + '" />' +
        '<select class="lt-select lt-dil-unit" id="' + id('mw-unit') + '" aria-label="Molecular weight unit">' +
          '<option value="g/mol">g/mol (Da)</option><option value="kDa">kDa</option></select>' +
      '</div>' +
      '<p class="lt-field-msg" id="' + id('mw-msg') + '" aria-live="polite"></p>' +
    '</div>' +
    '<div class="lt-dil-actions">' +
      '<button class="lt-btn lt-btn-primary" type="button" id="' + id('calc') + '">Calculate</button>' +
      '<p class="lt-dil-status" id="' + id('status') + '" aria-live="polite"></p>' +
    '</div>';

  var inputs = {}, segs = {};
  KEYS.forEach(function (k) {
    inputs[k] = $(k);
    if (CONC[k]) {
      $(k + '-unit').value = units[k];
      $(k + '-unit').addEventListener('change', function () { onUnit(k, $(k + '-unit').value); });
    } else {
      segs[k] = labtoolsSegmented($(k + '-unit'), { value: units[k], onChange: function (v) { onUnit(k, v); } });
    }
    inputs[k].addEventListener('input', function () { onInput(k); });
    inputs[k].addEventListener('blur', function () { if (inputs[k].value.trim()) { touched[k] = true; update(); } });
  });
  $('mw').addEventListener('input', function () { touched.mw = true; editedOther(null); update(); });
  $('mw-unit').addEventListener('change', function () { editedOther(null); update(); });
  $('calc').addEventListener('click', function () { calculate(); });
  el.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || !el.contains(t)) return;
    e.preventDefault();
    calculate();
  });

  // ── Editing rules ─────────────────────────────────────────────────────────
  function calcKey() {
    for (var i = 0; i < KEYS.length; i++) if (st[KEYS[i]] === 'calc') return KEYS[i];
    return null;
  }
  function softKey() {
    for (var i = 0; i < KEYS.length; i++) if (st[KEYS[i]] === 'soft') return KEYS[i];
    return null;
  }
  function blankField(k) {
    inputs[k].value = '';
    st[k] = '';
  }

  /** Scenario 2: any edit outside the calculated field turns it back into a preview. */
  function editedOther(k) {
    fullCommitted = false;
    var c = calcKey();
    if (c && c !== k) { blankField(c); calcBase = null; }
  }

  function onInput(k) {
    var text = inputs[k].value;
    var filled = text.trim() !== '';
    touched[k] = touched[k] || filled;
    fullCommitted = false;
    var was = st[k];
    if (was === 'soft') softOwner = null;          // the user takes over the kept answer
    if (was === 'calc') {
      // Typing into the calculated field: it becomes the user's own value.
      st[k] = filled ? 'typed' : '';
      calcBase = null;
      lastCalc = null;
    } else if (!filled) {
      st[k] = '';
      // Clearing a field after Calculate solves for it; the answer stays as a
      // provisional typed number. Either the answer is still committed (the
      // field was cleared in one go), or it was turned back into a preview
      // while the field was being erased character by character.
      var c = calcKey();
      var b = blanks();
      if (c && b.length === 1 && b[0] === k) {
        st[c] = 'soft';
        softOwner = k;
        calcBase = null;
      } else if (c) {
        blankField(c);
        calcBase = null;
      } else if (lastCalc && lastCalc.key !== k && st[lastCalc.key] === '' && b.length === 2 &&
                 b.indexOf(k) !== -1 && b.indexOf(lastCalc.key) !== -1) {
        inputs[lastCalc.key].value = lastCalc.text;
        setUnitSilently(lastCalc.key, lastCalc.unit);
        st[lastCalc.key] = 'soft';
        softOwner = k;
      }
    } else {
      editedOther(k);
      st[k] = 'typed';
      if (k === softOwner) {
        // The cleared field is filled again: the kept answer goes back to a preview.
        var s = softKey();
        if (s) blankField(s);
        softOwner = null;
      }
    }
    update();
  }

  function blanks() {
    return KEYS.filter(function (k) { return inputs[k].value.trim() === ''; });
  }

  function setUnitSilently(k, u) {
    if (CONC[k]) {
      if (labtoolsDilUnit(u) && unitIds.indexOf(u) !== -1) { units[k] = u; $(k + '-unit').value = u; }
    } else if (LABTOOLS_DIL_VOL_UNITS[u]) {
      units[k] = u;
      segs[k].set(u, { silent: true });
    }
  }

  /**
   * A blank concentration field whose unit the user never chose follows the
   * other one into its unit family (so a ng/µL stock gets a ng/µL target).
   */
  function followUnit(k) {
    var other = k === 'c1' ? 'c2' : 'c1';
    if (unitTouched[other] || inputs[other].value.trim() || st[other] === 'calc') return;
    var a = labtoolsDilUnit(units[k]), b = labtoolsDilUnit(units[other]);
    if (a && b && a.family !== b.family) setUnitSilently(other, units[k]);
  }

  /**
   * A unit change on a typed value is an edit (owner decision, D-26): the
   * number stays, its meaning changes ("1" µL → "1" mL), and any answer is
   * recomputed. On the solved field (preview or calculated) it only changes
   * how the answer is shown.
   */
  function onUnit(k, u) {
    var old = units[k];
    unitTouched[k] = true;
    units[k] = CONC[k] ? u : (LABTOOLS_DIL_VOL_UNITS[u] ? u : 'uL');
    if (CONC[k]) followUnit(k);
    if (st[k] === 'calc' && calcBase !== null) {
      if (CONC[k]) {
        var cv = labtoolsDilConvert(calcBase, old, u, { mw: mwGPerMol() });
        if (cv.ok) { calcBase = cv.value; inputs[k].value = trimNum(cv.value); }
      } else {
        inputs[k].value = trimNum(calcBase / LABTOOLS_DIL_VOL_UNITS[units[k]].factor);
      }
      if (lastCalc && lastCalc.key === k) { lastCalc.text = inputs[k].value; lastCalc.unit = units[k]; }
    } else if (st[k] === 'typed' || st[k] === 'soft') {
      if (st[k] === 'soft') { st[k] = 'typed'; softOwner = null; }   // the user takes over the kept answer
      editedOther(k);
    }
    update();
  }

  // ── Reading values ────────────────────────────────────────────────────────
  function mwGPerMol() { return labtoolsDilMwToGPerMol(num($('mw').value), $('mw-unit').value); }
  function valueOf(k) {
    var t = inputs[k].value.trim();
    if (!t) return NaN;
    var n = num(t);
    if (!Number.isFinite(n)) return NaN;
    return CONC[k] ? n : n * LABTOOLS_DIL_VOL_UNITS[units[k]].factor;
  }
  function minUL() { return typeof o.minUL === 'function' ? o.minUL() : (typeof o.minUL === 'number' ? o.minUL : 0); }

  // ── Compute ───────────────────────────────────────────────────────────────
  function compute() {
    var raw = {};
    KEYS.forEach(function (k) { raw[k] = inputs[k].value; });
    var c = calcKey();
    if (c) raw[c] = '';                          // a committed answer is still "the solved field"
    var det = labtoolsDilDetect(raw);
    var v = { c1: valueOf('c1'), v1UL: valueOf('v1'), c2: valueOf('c2'), v2UL: valueOf('v2') };
    var mw = mwGPerMol();
    var r = {
      kind: 'need', solve: null, committed: false, ok: false,
      values: { c1: v.c1, c1Unit: units.c1, c2: v.c2, c2Unit: units.c2, v1UL: v.v1UL, v2UL: v.v2UL },
      diluentUL: NaN, res: null, problem: null, unitError: null, unitCode: null, balance: null,
      blank: det.blank, errors: {}, message: '',
    };
    // Typed text that is not a positive number.
    KEYS.forEach(function (k) {
      if (k === c) return;
      var t = inputs[k].value.trim();
      if (!t) return;
      var n = num(t);
      if (!Number.isFinite(n)) r.errors[k] = 'Enter a number.';
      else if (n <= 0) r.errors[k] = 'Must be greater than 0.';
    });
    var conv = labtoolsDilConvertFactor(units.c1, units.c2, { mw: mw });
    if (!conv.ok) { r.unitError = conv.error; r.unitCode = conv.code; }

    if (det.kind === 'solve' && locked[det.solve]) {
      r.message = o.lockedHint || ('Enter ' + SYM[det.solve] + '.');
      return r;
    }
    if (det.kind === 'need') {
      r.message = det.blank.length === 4 ? 'Fill in any three of C₁, V₁, C₂ and V₂.' : 'Fill in three of the four values.';
      return r;
    }
    if (Object.keys(r.errors).length) { r.kind = 'invalid'; r.solve = det.solve; r.message = 'Fix the highlighted value.'; return r; }
    if (!conv.ok) { r.kind = 'invalid'; r.solve = det.solve; r.message = conv.error; return r; }

    if (det.kind === 'solve') {
      var res = labtoolsDilSolveSingle({
        solve: det.solve, c1: v.c1, c1Unit: units.c1, c2: v.c2, c2Unit: units.c2,
        v1UL: v.v1UL, v2UL: v.v2UL, mw: mw, minUL: minUL(),
      });
      r.res = res;
      r.solve = det.solve;
      r.kind = c ? 'calculated' : 'preview';
      r.committed = !!c;
      var vals = res.values;
      r.values = { c1: vals.c1, c1Unit: units.c1, c2: vals.c2, c2Unit: units.c2, v1UL: vals.v1UL, v2UL: vals.v2UL };
      r.diluentUL = res.diluentUL;
      r.problem = res.problem;
      r.ok = res.ok;
      if (!(Number.isFinite(res.value) && res.value > 0)) { r.kind = 'invalid'; r.committed = false; }
      return r;
    }

    // Four typed values.
    var bal = labtoolsDilBalance({ c1: v.c1, c1Unit: units.c1, c2: v.c2, c2Unit: units.c2, v1UL: v.v1UL, v2UL: v.v2UL, mw: mw });
    r.balance = bal;
    if (!bal.balanced) {
      r.kind = 'mismatch';
      return r;
    }
    var full = labtoolsDilSolveSingle({
      solve: 'c2', c1: v.c1, c1Unit: units.c1, c2: v.c2, c2Unit: units.c2, v1UL: v.v1UL, v2UL: v.v2UL, mw: mw, minUL: minUL(),
    });
    full.values = { c1: v.c1, c2: v.c2, v1UL: v.v1UL, v2UL: v.v2UL };
    full.diluentUL = v.v2UL - v.v1UL;
    r.res = full;
    r.kind = 'balanced';
    r.committed = fullCommitted;
    r.diluentUL = full.diluentUL;
    r.problem = full.problem;
    r.ok = full.ok;
    return r;
  }

  // ── Render ────────────────────────────────────────────────────────────────
  function fmtField(k, base) {
    if (CONC[k]) return trimNum(base);
    return trimNum(base / LABTOOLS_DIL_VOL_UNITS[units[k]].factor);
  }

  function render(r) {
    var mw = mwGPerMol();
    // Auto unit for the solved field when the user never chose one.
    var showSolved = r.solve && r.res && Number.isFinite(r.res.value) && r.res.value > 0 &&
      (r.kind === 'preview' || r.kind === 'calculated' || r.kind === 'invalid');
    if (showSolved && r.kind !== 'calculated' && !unitTouched[r.solve]) {
      var k0 = r.solve;
      if (CONC[k0]) {
        var better = labtoolsDilBestUnitIfAwkward(r.res.value, units[k0]);
        if (better !== units[k0] && unitIds.indexOf(better) !== -1) {
          var cv = labtoolsDilConvert(r.res.value, units[k0], better, { mw: mw });
          if (cv.ok) { setUnitSilently(k0, better); r.res.value = cv.value; r.values[k0] = cv.value; r.values[k0 + 'Unit'] = better; }
        }
      } else {
        setUnitSilently(k0, labtoolsDilBestVolumeUnit(r.res.value, units[k0]));
      }
    }

    KEYS.forEach(function (k) {
      var input = inputs[k];
      var isSolved = r.solve === k && showSolved;
      var preview = isSolved && r.kind !== 'calculated';
      var calc = st[k] === 'calc';
      input.classList.toggle('is-preview', preview);
      input.classList.toggle('is-calculated', calc);
      input.placeholder = preview ? fmtField(k, r.res.value) : (locked[k] ? '—' : '');
      var tag = $(k + '-tag');
      tag.hidden = !(preview || calc || (r.solve === k && r.kind === 'need'));
      tag.textContent = calc ? 'calculated' : 'preview';
      tag.classList.toggle('is-calculated', calc);
      var fieldEl = input.closest('.lt-field');
      var msg = touched[k] && r.errors[k] ? r.errors[k] : '';
      fieldEl.classList.toggle('is-invalid', !!msg);
      fieldEl.classList.toggle('is-solved', isSolved);
      if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      $(k + '-msg').textContent = msg;
    });

    // Molecular weight: shown when C₁ and C₂ need it (or it holds a value).
    var needsMw = labtoolsDilNeedsMw(units.c1, units.c2);
    $('mw-field').hidden = !needsMw && !$('mw').value.trim();
    var mwMsg = '';
    if (needsMw && r.unitCode === 'needs-mw') {
      mwMsg = $('mw').value.trim() ? 'Enter a molecular weight greater than 0.' : 'Needed: C₁ and C₂ use molar and mass units.';
    }
    $('mw-field').classList.toggle('is-invalid', !!mwMsg && !!$('mw').value.trim());
    $('mw-field').classList.toggle('is-warning', !!mwMsg && !$('mw').value.trim());
    $('mw-msg').textContent = mwMsg;

    var status = $('status');
    var tone = '';
    var text = r.message;
    if (r.kind === 'preview') {
      text = r.problem || (SYM[r.solve] + ' is calculated. Press Calculate (or Enter) to confirm.');
      tone = r.problem ? 'bad' : '';
    } else if (r.kind === 'calculated') {
      text = r.problem || (SYM[r.solve] + ' calculated.');
      tone = r.problem ? 'bad' : 'good';
    } else if (r.kind === 'balanced') {
      text = r.problem || (fullCommitted ? 'All four values balance.' : 'All four values balance. Press Calculate to confirm.');
      tone = r.problem ? 'bad' : (fullCommitted ? 'good' : '');
    } else if (r.kind === 'mismatch') {
      var b = r.balance;
      var u = labtoolsDilUnit(units.c2).label;
      text = 'All four values are filled and don’t balance (C₁V₁ = ' + labtoolsDilFormatSig(b.lhs, 3) + ' ' + u + '·µL, C₂V₂ = ' +
        labtoolsDilFormatSig(b.rhs, 3) + ' ' + u + '·µL). Clear the one you want calculated.';
      tone = 'warn';
    } else if (r.kind === 'invalid') {
      tone = r.unitCode === 'incompatible' ? 'bad' : '';
    }
    status.textContent = text;
    status.className = 'lt-dil-status' + (tone ? ' is-' + tone : '') +
      (tone === 'warn' ? ' lt-alert lt-alert-warn' : tone === 'bad' ? ' lt-alert lt-alert-danger' : '');
    $('calc').disabled = !canCalculate(r);
    el.classList.toggle('is-committed', !!r.committed);
  }

  function canCalculate(r) {
    return r.ok && !r.committed && (r.kind === 'preview' || r.kind === 'balanced');
  }

  function snapshot() { return getState(); }

  function update(silent) {
    var r = compute();
    render(r);
    lastResult = r;
    if (!silent && typeof o.onChange === 'function') o.onChange(r, snapshot());
    return r;
  }

  /** Commit the grey answer (or confirm four balanced values). */
  function calculate() {
    var r = lastResult || update(true);
    if (!canCalculate(r)) return false;
    if (r.kind === 'preview') {
      var k = r.solve;
      inputs[k].value = fmtField(k, r.res.value);
      st[k] = 'calc';
      calcBase = r.res.value;
      lastCalc = { key: k, text: inputs[k].value, unit: units[k] };
    } else {
      fullCommitted = true;
    }
    KEYS.forEach(function (x) { if (st[x] === 'soft') st[x] = 'typed'; });
    softOwner = null;
    var res = update();
    if (typeof o.onCommit === 'function') o.onCommit(res);
    return true;
  }

  // ── State ─────────────────────────────────────────────────────────────────
  function getState() {
    var s = {};
    KEYS.forEach(function (k) { s[k] = { value: inputs[k].value, unit: units[k] }; });
    s.mw = { value: $('mw').value, unit: $('mw-unit').value };
    s.calc = calcKey();
    s.confirmed = fullCommitted;
    s.unitTouched = KEYS.filter(function (k) { return unitTouched[k]; });
    return s;
  }

  function setState(s, setOpts) {
    var x = s || {};
    KEYS.forEach(function (k) {
      var f = x[k] || {};
      inputs[k].value = typeof f.value === 'string' ? f.value : '';
      setUnitSilently(k, f.unit || DEF_UNITS[k]);
      if (!(f.unit && (CONC[k] ? labtoolsDilUnit(f.unit) : LABTOOLS_DIL_VOL_UNITS[f.unit]))) setUnitSilently(k, DEF_UNITS[k]);
      st[k] = inputs[k].value.trim() ? 'typed' : '';
      touched[k] = !!inputs[k].value.trim();
    });
    var mw = x.mw || {};
    $('mw').value = typeof mw.value === 'string' ? mw.value : '';
    $('mw-unit').value = mw.unit === 'kDa' ? 'kDa' : 'g/mol';
    var ut = Array.isArray(x.unitTouched) ? x.unitTouched : [];
    KEYS.forEach(function (k) { unitTouched[k] = ut.indexOf(k) !== -1; });
    calcBase = null;
    lastCalc = null;
    softOwner = null;
    fullCommitted = false;
    if (KEYS.indexOf(x.calc) !== -1 && st[x.calc] === 'typed') {
      st[x.calc] = 'calc';
      calcBase = valueOf(x.calc);
      if (!CONC[x.calc]) calcBase = valueOf(x.calc);
      lastCalc = { key: x.calc, text: inputs[x.calc].value, unit: units[x.calc] };
    } else if (x.confirmed === true) {
      fullCommitted = true;
    }
    return update(setOpts && setOpts.silent);
  }

  /** A typed edit made by the host (e.g. a stock loaded from the Workbench). */
  function setField(k, text, unit) {
    if (KEYS.indexOf(k) === -1) return;
    if (unit) {
      setUnitSilently(k, unit);
      unitTouched[k] = true;
      if (CONC[k]) followUnit(k);
    }
    inputs[k].value = text == null ? '' : String(text);
    onInput(k);
  }

  /** Molecular weight set by the host (shared with its own MW field). */
  function setMw(text, unit) {
    $('mw').value = text == null ? '' : String(text);
    $('mw-unit').value = unit === 'kDa' ? 'kDa' : 'g/mol';
    editedOther(null);
    update();
  }

  function reset() {
    setState({});
    touched = {};
    update();
  }

  update(true);
  if (o.state) setState(o.state, { silent: true });

  return {
    getState: getState,
    setState: setState,
    getResult: function () { return lastResult || update(true); },
    update: function () { return update(); },
    setField: setField,
    setMw: setMw,
    fieldState: function (k) { return st[k] || ''; },
    calculate: calculate,
    reset: reset,
    focus: function () {
      var first = KEYS.filter(function (k) { return !locked[k]; })[0];
      if (first) inputs[first].focus();
    },
    isEmpty: function () { return KEYS.every(function (k) { return !inputs[k].value.trim(); }) && !$('mw').value.trim(); },
  };
}
