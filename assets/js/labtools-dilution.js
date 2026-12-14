/**
 * LabTools — shared dilution core (assets/js/labtools-dilution.js), D-26
 *
 * The one copy of LabTools' dilution maths. Tools load it with a relative
 * <script> and call the globals below; never copy it into a tool (D-26).
 * The reusable C₁V₁ calculator UI is labtools-dilution-ui.js, built on it.
 * Pure: no DOM, no side effects at load; unit-tested in node:vm
 * (tests/unit/dilution.test.mjs). Optional: labtoolsFormatSci (from
 * labtools-hemocytometer.js) for large numbers in labtoolsDilFormatSci.
 *
 * Globals
 *   Units + MW conversion:
 *     LABTOOLS_DIL_UNITS, LABTOOLS_DIL_UNIT_ORDER, LABTOOLS_DIL_FAMILIES,
 *     LABTOOLS_DIL_MW_UNITS, LABTOOLS_DIL_VOL_UNITS,
 *     labtoolsDilUnit(id), labtoolsDilParseUnit(text), labtoolsDilConvertible(from, to),
 *     labtoolsDilConvert(value, from, to, { mw }), labtoolsDilConvertFactor(from, to, { mw }),
 *     labtoolsDilMwToGPerMol(value, unit), labtoolsDilNeedsMw(from, to),
 *     labtoolsDilBestUnit(value, unit), labtoolsDilBestUnitIfAwkward(value, unit),
 *     labtoolsDilBestVolumeUnit(uL, unit)
 *   Pipette accuracy (ISO 8655-2:2002):
 *     LABTOOLS_DIL_PIPETTES, labtoolsDilPipetteFor(uL),
 *     labtoolsDilStepError(transferUL, diluentUL), labtoolsDilPlanError(rows)
 *   C₁V₁ = C₂V₂ (the calculator):
 *     labtoolsDilSolveSingle(input), labtoolsDilDetect(fields),
 *     labtoolsDilBalance(input), LABTOOLS_DIL_FIELDS, LABTOOLS_DIL_BALANCE_TOL
 *   Series and multi-step plans:
 *     labtoolsDilSerialPlan(input), labtoolsDilCustomPlan(input),
 *     labtoolsDilMultiStepPlan(input), labtoolsDilPreDilution(input)
 *   Formatting + names:
 *     labtoolsDilFormatSig(n, sig), labtoolsDilFormatSci(n, sig),
 *     labtoolsDilFormatConc(value, unit), labtoolsDilFormatVolume(uL, sig),
 *     labtoolsDilTubeName(prefix, start, index)
 *
 * Every volume inside the solvers is in µL. Every concentration inside a plan
 * is expressed in the plan's *work unit* (the target unit); the stock is
 * converted into it once, so the arithmetic is plain C₁V₁ = C₂V₂.
 *
 * Other tools still carry their own dilution arithmetic (Cell Seeding, BCA
 * loading, RT input volumes, plate-map dilution labels); their move onto this
 * module is tracked in a GitHub issue (see DESIGN-DELIVERY D-26).
 */
'use strict';

// ═════════════════════════════════════════════════════════════════════════════
// Unit families + molar ↔ mass/volume conversion.
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Unit families. `base` is the unit every member's `factor` converts into.
 * Only molar ↔ mass converts across families (needs a molecular weight).
 */
var LABTOOLS_DIL_FAMILIES = {
  molar:    { name: 'Molar',          base: 'mol/L' },
  mass:     { name: 'Mass / volume',  base: 'g/L' },
  vv:       { name: '% v/v',          base: '% v/v' },
  x:        { name: '× (fold)',       base: '×' },
  activity: { name: 'Activity',       base: 'U/mL' },
  cells:    { name: 'Cells',          base: 'cells/mL' },
};

/**
 * Concentration units. Ids are ASCII (stored in sessions and payloads);
 * `label` is what the user sees. value_in_base = value × factor.
 * `auto: true` marks the units the automatic prefix may pick.
 */
var LABTOOLS_DIL_UNITS = {
  'M':         { family: 'molar',    label: 'M',          factor: 1,     auto: true },
  'mM':        { family: 'molar',    label: 'mM',         factor: 1e-3,  auto: true },
  'uM':        { family: 'molar',    label: 'µM',         factor: 1e-6,  auto: true },
  'nM':        { family: 'molar',    label: 'nM',         factor: 1e-9,  auto: true },
  'pM':        { family: 'molar',    label: 'pM',         factor: 1e-12, auto: true },
  'g/L':       { family: 'mass',     label: 'g/L',        factor: 1 },
  'mg/mL':     { family: 'mass',     label: 'mg/mL',      factor: 1,     auto: true },
  'ug/mL':     { family: 'mass',     label: 'µg/mL',      factor: 1e-3,  auto: true },
  'ng/uL':     { family: 'mass',     label: 'ng/µL',      factor: 1e-3 },
  'ng/mL':     { family: 'mass',     label: 'ng/mL',      factor: 1e-6,  auto: true },
  'pg/mL':     { family: 'mass',     label: 'pg/mL',      factor: 1e-9,  auto: true },
  'pct_wv':    { family: 'mass',     label: '% w/v',      factor: 10 },        // 1 % w/v = 1 g/100 mL = 10 g/L
  'pct_vv':    { family: 'vv',       label: '% v/v',      factor: 1 },
  'x':         { family: 'x',        label: '×',          factor: 1 },
  'U/mL':      { family: 'activity', label: 'U/mL',       factor: 1 },
  'U/uL':      { family: 'activity', label: 'U/µL',       factor: 1e3 },
  'cells/mL':  { family: 'cells',    label: 'cells/mL',   factor: 1,     auto: true },
  'kcells/mL': { family: 'cells',    label: 'k cells/mL', factor: 1e3,   auto: true },
  'Mcells/mL': { family: 'cells',    label: 'M cells/mL', factor: 1e6,   auto: true },
  'Bcells/mL': { family: 'cells',    label: 'B cells/mL', factor: 1e9,   auto: true },
};

/** Display order for unit pickers (grouped by family). */
var LABTOOLS_DIL_UNIT_ORDER = [
  'M', 'mM', 'uM', 'nM', 'pM',
  'mg/mL', 'ug/mL', 'ng/uL', 'ng/mL', 'pg/mL', 'g/L', 'pct_wv',
  'pct_vv', 'x', 'U/mL', 'U/uL',
  'cells/mL', 'kcells/mL', 'Mcells/mL', 'Bcells/mL',
];

/** Molecular-weight units → g/mol. */
var LABTOOLS_DIL_MW_UNITS = {
  'g/mol': { label: 'g/mol (Da)', factor: 1 },
  'kDa':   { label: 'kDa',        factor: 1e3 },
};

/** Volume units → µL. */
var LABTOOLS_DIL_VOL_UNITS = {
  uL: { label: 'µL', factor: 1 },
  mL: { label: 'mL', factor: 1e3 },
};

/** @returns {object|null} unit definition by id */
function labtoolsDilUnit(id) {
  return Object.prototype.hasOwnProperty.call(LABTOOLS_DIL_UNITS, id) ? LABTOOLS_DIL_UNITS[id] : null;
}

/**
 * Map free text (a Workbench unit such as "ng/µL", "ug/ml", "cells/mL",
 * "% w/v", "uM") to a unit id. Case matters only where it changes meaning
 * (M vs m prefixes). Unknown → null.
 * @param {string} text
 * @returns {string|null}
 */
function labtoolsDilParseUnit(text) {
  if (typeof text !== 'string') return null;
  var t = text.trim().replace(/[µμ]/g, 'u').replace(/\s+/g, ' ');
  if (!t) return null;
  if (labtoolsDilUnit(t)) return t;
  var compact = t.replace(/\s+/g, '');
  // Exact (case-sensitive) labels first: M, mM, uM, nM, pM.
  for (var id in LABTOOLS_DIL_UNITS) {
    if (!Object.prototype.hasOwnProperty.call(LABTOOLS_DIL_UNITS, id)) continue;
    var label = LABTOOLS_DIL_UNITS[id].label.replace(/[µμ]/g, 'u').replace(/\s+/g, '');
    if (label === compact) return id;
  }
  var lower = compact.toLowerCase();
  var aliases = {
    'mol/l': 'M', 'mmol/l': 'mM', 'umol/l': 'uM', 'nmol/l': 'nM', 'pmol/l': 'pM',
    'g/l': 'g/L', 'mg/ml': 'mg/mL', 'ug/ul': 'mg/mL', 'mg/l': 'ug/mL', 'ug/ml': 'ug/mL',
    'ng/ul': 'ng/uL', 'ng/ml': 'ng/mL', 'ug/l': 'ng/mL', 'pg/ml': 'pg/mL', 'pg/ul': 'ng/mL',
    '%w/v': 'pct_wv', '%(w/v)': 'pct_wv', 'w/v%': 'pct_wv',
    '%v/v': 'pct_vv', '%(v/v)': 'pct_vv', 'v/v%': 'pct_vv',
    'x': 'x', '×': 'x', 'fold': 'x',
    'u/ml': 'U/mL', 'u/ul': 'U/uL', 'units/ml': 'U/mL', 'units/ul': 'U/uL',
    'cells/ml': 'cells/mL', 'cell/ml': 'cells/mL', 'cells': 'cells/mL',
    'kcells/ml': 'kcells/mL', 'k/ml': 'kcells/mL',
    'mcells/ml': 'Mcells/mL', 'bcells/ml': 'Bcells/mL', 'b/ml': 'Bcells/mL',
  };
  if (Object.prototype.hasOwnProperty.call(aliases, lower)) return aliases[lower];
  // "M/mL" (million cells per mL, Cell Seeding's label) — capital M only.
  if (compact === 'M/mL' || compact === 'M/ml') return 'Mcells/mL';
  if (compact === 'K/mL' || compact === 'K/ml') return 'kcells/mL';
  return null;
}

/**
 * Molecular weight in g/mol, or NaN when missing/invalid.
 * @param {number} value
 * @param {string} unit  'g/mol' | 'kDa'
 */
function labtoolsDilMwToGPerMol(value, unit) {
  var u = LABTOOLS_DIL_MW_UNITS[unit] || LABTOOLS_DIL_MW_UNITS['g/mol'];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value * u.factor : NaN;
}

/** True when converting between the two units needs a molecular weight. */
function labtoolsDilNeedsMw(from, to) {
  var a = labtoolsDilUnit(from), b = labtoolsDilUnit(to);
  if (!a || !b || a.family === b.family) return false;
  return (a.family === 'molar' && b.family === 'mass') || (a.family === 'mass' && b.family === 'molar');
}

/** True when the two units can be converted at all (possibly with an MW). */
function labtoolsDilConvertible(from, to) {
  var a = labtoolsDilUnit(from), b = labtoolsDilUnit(to);
  if (!a || !b) return false;
  return a.family === b.family || labtoolsDilNeedsMw(from, to);
}

/**
 * Multiplier k such that value_in_`to` = value_in_`from` × k. All supported
 * conversions are linear, so one factor converts any value.
 * @param {string} from  unit id
 * @param {string} to    unit id
 * @param {{mw?: number}} [opts]  molecular weight in g/mol (molar ↔ mass only)
 * @returns {{ok: boolean, factor: number, error: (string|null), code: (string|null)}}
 */
function labtoolsDilConvertFactor(from, to, opts) {
  var a = labtoolsDilUnit(from), b = labtoolsDilUnit(to);
  if (!a || !b) return { ok: false, factor: NaN, error: 'Unknown unit.', code: 'unknown-unit' };
  if (a.family === b.family) return { ok: true, factor: a.factor / b.factor, error: null, code: null };
  if (!labtoolsDilNeedsMw(from, to)) {
    return {
      ok: false, factor: NaN, code: 'incompatible',
      error: a.label + ' and ' + b.label + ' can’t be converted (' + LABTOOLS_DIL_FAMILIES[a.family].name +
        ' vs ' + LABTOOLS_DIL_FAMILIES[b.family].name + ').',
    };
  }
  var mw = opts && opts.mw;
  if (!(typeof mw === 'number' && Number.isFinite(mw) && mw > 0)) {
    return {
      ok: false, factor: NaN, code: 'needs-mw',
      error: 'Enter the molecular weight to convert between ' + a.label + ' and ' + b.label + '.',
    };
  }
  // molar base: mol/L; mass base: g/L.  g/L = mol/L × g/mol.
  var baseFactor = a.family === 'molar' ? mw : 1 / mw;
  return { ok: true, factor: a.factor * baseFactor / b.factor, error: null, code: null };
}

/**
 * Convert a concentration value between units.
 * @returns {{ok: boolean, value: number, error: (string|null), code: (string|null)}}
 */
function labtoolsDilConvert(value, from, to, opts) {
  var f = labtoolsDilConvertFactor(from, to, opts);
  if (!f.ok) return { ok: false, value: NaN, error: f.error, code: f.code };
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, value: NaN, error: 'Enter a number.', code: 'nan' };
  }
  return { ok: true, value: value * f.factor, error: null, code: null };
}

/**
 * The most readable unit in `unit`'s family for `value` (given in `unit`):
 * the auto-eligible unit whose displayed number is in [1, 1000), else the
 * nearest end. Only a prefix unit (`auto: true`) is swapped for another
 * prefix; a notation the user picked on purpose (ng/µL, g/L, % w/v, ×, U)
 * is kept.
 * @returns {string} unit id
 */
function labtoolsDilBestUnit(value, unit) {
  var u = labtoolsDilUnit(unit);
  if (!u || !u.auto || !(typeof value === 'number' && Number.isFinite(value)) || value === 0) return unit;
  var cands = LABTOOLS_DIL_UNIT_ORDER.filter(function (id) { return LABTOOLS_DIL_UNITS[id].family === u.family && LABTOOLS_DIL_UNITS[id].auto; });
  if (!cands.length) return unit;
  cands.sort(function (x, y) { return LABTOOLS_DIL_UNITS[y].factor - LABTOOLS_DIL_UNITS[x].factor; });   // largest first
  var base = Math.abs(value) * u.factor;
  for (var i = 0; i < cands.length; i++) {
    // 999.95 → rounds to 1000 at 3 s.f.; let it promote to the larger unit.
    if (Number((base / LABTOOLS_DIL_UNITS[cands[i]].factor).toPrecision(3)) >= 1) return cands[i];
  }
  return cands[cands.length - 1];
}

// ═════════════════════════════════════════════════════════════════════════════
// Pipette accuracy model.
//
// Source: ISO 8655-2:2002, Table 1 (air-displacement piston pipettes, type A):
// maximum permissible systematic and random errors, in µL. §7.4: for a
// variable-volume pipette the limits of its nominal (largest) volume apply to
// every selectable volume, so the relative error grows as the volume shrinks.
// §7.2: a nominal volume between table rows uses the next greater row, so a
// 2.5 µL pipette uses the 5 µL row. Brand, model and calibration are not
// considered (owner decision, D-25).
// ═════════════════════════════════════════════════════════════════════════════

/** The lab's standard pipette set (largest volume, ISO 8655-2 limits in µL). */
var LABTOOLS_DIL_PIPETTES = [
  { name: 'P2.5',  maxUL: 2.5,  sysUL: 0.125, randUL: 0.075 },
  { name: 'P10',   maxUL: 10,   sysUL: 0.12,  randUL: 0.08 },
  { name: 'P20',   maxUL: 20,   sysUL: 0.2,   randUL: 0.1 },
  { name: 'P100',  maxUL: 100,  sysUL: 0.8,   randUL: 0.3 },
  { name: 'P200',  maxUL: 200,  sysUL: 1.6,   randUL: 0.6 },
  { name: 'P1000', maxUL: 1000, sysUL: 8.0,   randUL: 3.0 },
];

/** A pipette's useful range starts at 10 % of its largest volume. */
var LABTOOLS_DIL_PIPETTE_MIN_FRACTION = 0.1;

/**
 * The most accurate way to measure `uL` with LABTOOLS_DIL_PIPETTES: the pipette whose
 * useful range holds it with the lowest relative error. Volumes above the
 * largest pipette are split into equal draws (systematic errors add,
 * random errors add in quadrature); volumes below every range use the
 * smallest pipette and are marked `inRange: false`.
 * @param {number} uL
 * @returns {{pipette: object, draws: number, errUL: number, rel: number, fill: number, inRange: boolean}|null}
 */
function labtoolsDilPipetteFor(uL) {
  if (!(typeof uL === 'number' && Number.isFinite(uL) && uL > 0)) return null;
  var best = null;
  for (var i = 0; i < LABTOOLS_DIL_PIPETTES.length; i++) {
    var p = LABTOOLS_DIL_PIPETTES[i];
    if (uL > p.maxUL * (1 + 1e-9) || uL < p.maxUL * LABTOOLS_DIL_PIPETTE_MIN_FRACTION * (1 - 1e-9)) continue;
    var e = Math.sqrt(p.sysUL * p.sysUL + p.randUL * p.randUL);
    if (!best || e / uL < best.rel) best = { pipette: p, draws: 1, errUL: e, rel: e / uL, fill: uL / p.maxUL, inRange: true };
  }
  if (best) return best;
  var big = LABTOOLS_DIL_PIPETTES[LABTOOLS_DIL_PIPETTES.length - 1];
  if (uL > big.maxUL) {
    var k = Math.ceil(uL / big.maxUL - 1e-9);
    var sys = k * big.sysUL, rand = Math.sqrt(k) * big.randUL;
    var ek = Math.sqrt(sys * sys + rand * rand);
    return { pipette: big, draws: k, errUL: ek, rel: ek / uL, fill: uL / k / big.maxUL, inRange: true };
  }
  var small = LABTOOLS_DIL_PIPETTES[0];
  var es = Math.sqrt(small.sysUL * small.sysUL + small.randUL * small.randUL);
  return { pipette: small, draws: 1, errUL: es, rel: es / uL, fill: uL / small.maxUL, inRange: false };
}

/**
 * Relative error of the concentration made by one step: `transferUL` of the
 * source plus `diluentUL` of diluent. C = C₀·t/(t+d), so
 * (δC/C)² = (d/(t+d) · δt/t)² + (δd/(t+d))². No diluent → no change → 0.
 * @returns {number} fraction (0.012 = 1.2 %), NaN for a missing transfer
 */
function labtoolsDilStepError(transferUL, diluentUL) {
  var t = transferUL, d = diluentUL;
  if (!(t > 0)) return NaN;
  if (!(d > 0)) return 0;
  var et = labtoolsDilPipetteFor(t).errUL, ed = labtoolsDilPipetteFor(d).errUL, tot = t + d;
  var a = d / tot * et / t, b = ed / tot;
  return Math.sqrt(a * a + b * b);
}

/**
 * Estimated relative error of the last tube of a chain of steps (each row:
 * transferUL, diluentUL): step errors combine in quadrature.
 * @param {Array<{transferUL: number, diluentUL: number}>} rows
 * @returns {number} fraction
 */
function labtoolsDilPlanError(rows) {
  var sum = 0;
  for (var i = 0; i < rows.length; i++) {
    var e = labtoolsDilStepError(rows[i].transferUL, rows[i].diluentUL);
    if (!Number.isFinite(e)) return NaN;
    sum += e * e;
  }
  return Math.sqrt(sum);
}

var LABTOOLS_DIL_EPS = 1e-9;

function _labtoolsDilNum(v) { return typeof v === 'number' && Number.isFinite(v) ? v : NaN; }

/**
 * Validate a positive number. Returns an error string or ''.
 * @private
 */
function _labtoolsDilPositive(v, emptyMsg) {
  if (typeof v !== 'number' || Number.isNaN(v)) return emptyMsg || 'Enter a value.';
  if (!Number.isFinite(v)) return 'Enter a finite number.';
  if (v <= 0) return 'Must be greater than 0.';
  return '';
}

/**
 * Pre-dilution hint for a pipetting volume below the minimum.
 * Picks the smallest power-of-ten pre-dilution 1:F that brings `volUL` to at
 * least `minUL`, provided the pre-diluted source is still at least as
 * concentrated as `targetConc` (both in the same unit).
 * @param {{volUL: number, minUL: number, sourceConc: number, targetConc: number}} input
 * @returns {{fold: number, conc: number, volUL: number}|null}
 */
function labtoolsDilPreDilution(input) {
  var i = input || {};
  var vol = _labtoolsDilNum(i.volUL), min = _labtoolsDilNum(i.minUL), src = _labtoolsDilNum(i.sourceConc), tgt = _labtoolsDilNum(i.targetConc);
  if (!(vol > 0) || !(min > 0) || vol >= min) return null;
  for (var f = 10; f <= 1e6; f *= 10) {
    if (vol * f >= min * (1 - LABTOOLS_DIL_EPS)) {
      if (Number.isFinite(src) && Number.isFinite(tgt) && src / f < tgt * (1 - LABTOOLS_DIL_EPS)) return null;
      return { fold: f, conc: Number.isFinite(src) ? src / f : NaN, volUL: vol * f };
    }
  }
  return null;
}

/**
 * Low-volume warnings for a list of pipetting steps.
 * @private
 * @param {Array<{tube: string, what: string, uL: number}>} steps
 * @param {number} minUL  0 or less disables the check
 */
function _labtoolsDilLowVolumes(steps, minUL) {
  if (!(minUL > 0)) return [];
  return steps.filter(function (s) { return s.uL > 0 && s.uL < minUL * (1 - LABTOOLS_DIL_EPS); });
}

// ── Single dilution (C₁V₁ = C₂V₂) ───────────────────────────────────────────

/**
 * Solve C₁V₁ = C₂V₂ for one variable. C₁ and C₂ may use different units
 * (converted with `mw` when molar meets mass/volume).
 *
 * @param {object} input
 * @param {'c1'|'c2'|'v1'|'v2'} input.solve
 * @param {number} input.c1   in input.c1Unit (ignored when solving c1)
 * @param {string} input.c1Unit
 * @param {number} input.c2   in input.c2Unit
 * @param {string} input.c2Unit
 * @param {number} input.v1UL
 * @param {number} input.v2UL
 * @param {number} [input.mw]     g/mol
 * @param {number} [input.minUL]  low-volume threshold (µL); 0 disables
 * @returns {{ok: boolean, solve: string, value: number, values: {c1,c2,v1UL,v2UL},
 *            diluentUL: number, errors: Object<string,string>, problem: (string|null),
 *            unitError: (string|null), unitCode: (string|null), lowVolumes: Array, preDilution: (object|null)}}
 */
function labtoolsDilSolveSingle(input) {
  var i = input || {};
  var solve = ['c1', 'c2', 'v1', 'v2'].indexOf(i.solve) !== -1 ? i.solve : 'v1';
  var v = { c1: _labtoolsDilNum(i.c1), c2: _labtoolsDilNum(i.c2), v1: _labtoolsDilNum(i.v1UL), v2: _labtoolsDilNum(i.v2UL) };
  var out = {
    ok: false, solve: solve, value: NaN,
    values: { c1: v.c1, c2: v.c2, v1UL: v.v1, v2UL: v.v2 },
    diluentUL: NaN, errors: {}, problem: null, unitError: null, unitCode: null,
    lowVolumes: [], preDilution: null,
  };
  ['c1', 'c2', 'v1', 'v2'].forEach(function (k) {
    if (k === solve) return;
    var e = _labtoolsDilPositive(v[k]);
    if (e) out.errors[k] = e;
  });
  var conv = labtoolsDilConvertFactor(i.c1Unit, i.c2Unit, { mw: i.mw });
  if (!conv.ok) { out.unitError = conv.error; out.unitCode = conv.code; }
  if (Object.keys(out.errors).length || !conv.ok) return out;

  var k = conv.factor;                       // c1 (in c1Unit) × k = c1 in c2Unit
  var r;
  if (solve === 'v1') r = v.c2 * v.v2 / (v.c1 * k);
  else if (solve === 'v2') r = v.c1 * k * v.v1 / v.c2;
  else if (solve === 'c2') r = v.c1 * k * v.v1 / v.v2;
  else r = v.c2 * v.v2 / v.v1 / k;            // c1, back in c1Unit
  var vals = { c1: v.c1, c2: v.c2, v1UL: v.v1, v2UL: v.v2 };
  vals[solve === 'v1' ? 'v1UL' : solve === 'v2' ? 'v2UL' : solve] = r;
  out.value = r;
  out.values = vals;
  out.diluentUL = vals.v2UL - vals.v1UL;
  // Both checks fail together; name the one about the values the user typed.
  var volProblem = vals.v1UL > vals.v2UL * (1 + LABTOOLS_DIL_EPS)
    ? 'The stock volume is larger than the final volume — check V₁ and V₂.' : null;
  var concProblem = vals.c2 > vals.c1 * k * (1 + LABTOOLS_DIL_EPS)
    ? 'The target is more concentrated than the stock — a dilution can’t concentrate. ' +
      'Use a more concentrated stock or a lower target.' : null;
  out.problem = solve === 'v1' || solve === 'v2' ? (concProblem || volProblem) : (volProblem || concProblem);
  out.ok = Number.isFinite(r) && r > 0 && !out.problem;
  if (out.ok) {
    out.lowVolumes = _labtoolsDilLowVolumes([
      { tube: '', what: 'stock', uL: vals.v1UL },
      { tube: '', what: 'diluent', uL: out.diluentUL },
    ], i.minUL);
    if (vals.v1UL < i.minUL * (1 - LABTOOLS_DIL_EPS)) {
      out.preDilution = labtoolsDilPreDilution({ volUL: vals.v1UL, minUL: i.minUL, sourceConc: vals.c1 * k, targetConc: vals.c2 });
    }
  }
  return out;
}

// ── The calculator: which field to solve, and do four values balance? ─────

/** The four C₁V₁ = C₂V₂ fields, in reading order (stock side first). */
var LABTOOLS_DIL_FIELDS = ['c1', 'v1', 'c2', 'v2'];

/**
 * Four typed values "balance" when C₁V₁ and C₂V₂ agree within this relative
 * margin: what rounding every value to 3 significant figures can produce
 * (owner decision, D-26).
 */
var LABTOOLS_DIL_BALANCE_TOL = 0.005;

/**
 * Which field the calculator solves, from which fields are blank (D-26).
 * Exactly one blank field (and every other one filled) → solve it; two or
 * more blanks → ask for more; none blank → the four values are checked
 * with labtoolsDilBalance.
 *
 * @param {{c1: string|number, v1: string|number, c2: string|number, v2: string|number}} fields
 *   raw field contents; '' / null / undefined / whitespace count as blank
 * @returns {{kind: 'need'|'solve'|'full', solve: (string|null), blank: string[]}}
 */
function labtoolsDilDetect(fields) {
  var f = fields || {};
  var blank = LABTOOLS_DIL_FIELDS.filter(function (k) {
    var v = f[k];
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ||
      (typeof v === 'number' && Number.isNaN(v));
  });
  if (blank.length === 1) return { kind: 'solve', solve: blank[0], blank: blank };
  if (blank.length === 0) return { kind: 'full', solve: null, blank: blank };
  return { kind: 'need', solve: null, blank: blank };
}

/**
 * Check four typed values against C₁V₁ = C₂V₂ (C₁ converted into C₂'s unit,
 * with `mw` when molar meets mass/volume).
 *
 * @param {{c1: number, c1Unit: string, c2: number, c2Unit: string, v1UL: number, v2UL: number,
 *          mw?: number, tol?: number}} input
 * @returns {{ok: boolean, balanced: boolean, lhs: number, rhs: number, relDiff: number,
 *            unitError: (string|null), unitCode: (string|null)}}
 *   lhs = C₁·V₁ and rhs = C₂·V₂, both in (C₂ unit)·µL; ok is false when a value
 *   is missing or not positive, or the units cannot be converted.
 */
function labtoolsDilBalance(input) {
  var i = input || {};
  var out = { ok: false, balanced: false, lhs: NaN, rhs: NaN, relDiff: NaN, unitError: null, unitCode: null };
  var c1 = _labtoolsDilNum(i.c1), c2 = _labtoolsDilNum(i.c2), v1 = _labtoolsDilNum(i.v1UL), v2 = _labtoolsDilNum(i.v2UL);
  if (!(c1 > 0 && c2 > 0 && v1 > 0 && v2 > 0)) return out;
  var conv = labtoolsDilConvertFactor(i.c1Unit, i.c2Unit, { mw: i.mw });
  if (!conv.ok) { out.unitError = conv.error; out.unitCode = conv.code; return out; }
  var tol = typeof i.tol === 'number' && i.tol >= 0 ? i.tol : LABTOOLS_DIL_BALANCE_TOL;
  out.ok = true;
  out.lhs = c1 * conv.factor * v1;
  out.rhs = c2 * v2;
  out.relDiff = Math.abs(out.lhs - out.rhs) / Math.max(out.lhs, out.rhs);
  out.balanced = out.relDiff <= tol + LABTOOLS_DIL_EPS;
  return out;
}

/**
 * Volume unit for showing `uL` when the field's unit was never chosen by the
 * user (D-26): switch only when the value would look awkward in `unit`
 * (below 0.1 or 10,000 and above) and the other unit reads better.
 * @param {number} uL
 * @param {'uL'|'mL'} unit
 * @returns {'uL'|'mL'}
 */
function labtoolsDilBestVolumeUnit(uL, unit) {
  var u = LABTOOLS_DIL_VOL_UNITS[unit] ? unit : 'uL';
  if (!(typeof uL === 'number' && Number.isFinite(uL) && uL > 0)) return u;
  var shown = uL / LABTOOLS_DIL_VOL_UNITS[u].factor;
  if (shown >= 0.1 && shown < 1e4) return u;
  return uL >= 1000 ? 'mL' : 'uL';
}

/**
 * Concentration unit for showing `value` (in `unit`) when the field's unit was
 * never chosen by the user (D-26): like labtoolsDilBestUnit, but only when the
 * value would look awkward in `unit` (below 0.1 or 10,000 and above).
 */
function labtoolsDilBestUnitIfAwkward(value, unit) {
  if (!(typeof value === 'number' && Number.isFinite(value) && value > 0)) return unit;
  if (value >= 0.1 && value < 1e4) return unit;
  return labtoolsDilBestUnit(value, unit);
}

// ── Series helpers ───────────────────────────────────────────────────────────

/** Tube name: prefix + (start + index); a blank prefix gives plain numbers. */
function labtoolsDilTubeName(prefix, start, index) {
  var s = typeof start === 'number' && Number.isFinite(start) ? Math.round(start) : 1;
  return String(prefix == null ? '' : prefix) + String(s + index);
}

/**
 * Validate the stock and convert it into the work (target) unit.
 * @private
 */
function _labtoolsDilStockInWork(i, errors) {
  var e = _labtoolsDilPositive(_labtoolsDilNum(i.stock), 'Enter the stock concentration.');
  if (e) errors.stock = e;
  var conv = labtoolsDilConvertFactor(i.stockUnit, i.unit, { mw: i.mw });
  return { conv: conv, stockWork: !e && conv.ok ? i.stock * conv.factor : NaN };
}

/** @private Per-tube volume need (µL) with overage, or NaN + error. */
function _labtoolsDilNeed(i, errors) {
  var e = _labtoolsDilPositive(_labtoolsDilNum(i.volumeUL), 'Enter the volume you need per tube.');
  if (e) errors.volume = e;
  var ov = i.overagePct === undefined || i.overagePct === null ? 0 : _labtoolsDilNum(i.overagePct);
  if (!Number.isFinite(ov) || ov < 0) { errors.overage = 'Overage must be 0 or more.'; ov = NaN; }
  return { need: e ? NaN : i.volumeUL * (1 + (Number.isFinite(ov) ? ov : 0) / 100), overagePct: ov };
}

/** @private Stock + diluent totals and low-volume steps for finished rows. */
function _labtoolsDilFinish(out, rows, minUL) {
  out.rows = rows;
  out.stockUL = rows.filter(function (r) { return r.source === null; })
    .reduce(function (s, r) { return s + r.transferUL; }, 0);
  out.diluentUL = rows.reduce(function (s, r) { return s + r.diluentUL; }, 0);
  var steps = [];
  rows.forEach(function (r) {
    steps.push({ tube: r.name, what: r.source === null ? 'stock' : 'transfer', uL: r.transferUL });
    steps.push({ tube: r.name, what: 'diluent', uL: r.diluentUL });
  });
  out.lowVolumes = _labtoolsDilLowVolumes(steps, minUL);
}

// ── Serial dilution (constant fold) ─────────────────────────────────────────

/**
 * Constant-fold serial dilution.
 *
 * Tube 1 (top) is made from stock (C₁V₁). Every later tube holds diluent
 * T·(F−1) and receives T from the tube before it; T is chosen so each tube
 * keeps the needed volume after passing T on: T = V / (F − 1), V = need ×
 * (1 + overage). With `discardLast` the last tube discards T after mixing so
 * every tube ends with V.
 *
 * @param {object} input
 * @param {number} input.stock       stock concentration, in input.stockUnit
 * @param {string} input.stockUnit
 * @param {number} [input.top]       top concentration in input.unit; NaN/undefined → stock ÷ fold
 * @param {string} input.unit        work (target) unit
 * @param {number} input.fold        F > 1
 * @param {number} input.count       N ≥ 1 tubes (≤ 96)
 * @param {number} input.volumeUL    volume needed per tube
 * @param {number} [input.overagePct=0]
 * @param {boolean} [input.discardLast=true]
 * @param {number} [input.mw]        g/mol
 * @param {number} [input.minUL]
 * @param {string} [input.prefix]    tube name prefix
 * @param {number} [input.start=1]   first tube number
 * @returns {{ok, errors, unitError, unitCode, problem, rows: Array<{name, conc, source, transferUL,
 *            diluentUL, finalUL, discardUL}>, transferUL, stockUL, diluentUL, topConc,
 *            topDefaulted, lowVolumes, preDilution}}
 */
function labtoolsDilSerialPlan(input) {
  var i = input || {};
  var errors = {};
  var out = {
    ok: false, errors: errors, unitError: null, unitCode: null, problem: null, rows: [],
    transferUL: NaN, stockUL: NaN, diluentUL: NaN, topConc: NaN, topDefaulted: false,
    lowVolumes: [], preDilution: null,
  };
  var st = _labtoolsDilStockInWork(i, errors);
  if (!st.conv.ok) { out.unitError = st.conv.error; out.unitCode = st.conv.code; }

  var F = _labtoolsDilNum(i.fold);
  if (Number.isNaN(F)) errors.fold = 'Enter the dilution factor, e.g. 2 or 10.';
  else if (!(F > 1)) errors.fold = 'The dilution factor must be greater than 1.';

  var N = _labtoolsDilNum(i.count);
  if (Number.isNaN(N)) errors.count = 'Enter the number of tubes.';
  else if (!Number.isInteger(N) || N < 1) errors.count = 'Use a whole number of 1 or more.';
  else if (N > 96) errors.count = 'Use at most 96 tubes.';

  var need = _labtoolsDilNeed(i, errors);

  var top = _labtoolsDilNum(i.top);
  if (Number.isNaN(top)) {
    out.topDefaulted = true;
    top = Number.isFinite(st.stockWork) && F > 1 ? st.stockWork / F : NaN;
  } else if (!(top > 0)) {
    errors.top = 'Must be greater than 0.';
  }
  out.topConc = top;
  if (Object.keys(errors).length || !st.conv.ok) return out;

  if (top > st.stockWork * (1 + LABTOOLS_DIL_EPS)) {
    out.problem = 'The top concentration is higher than the stock — a dilution can’t concentrate.';
    return out;
  }

  var V = need.need;
  var T = N > 1 ? V / (F - 1) : 0;
  var discard = i.discardLast !== false;
  var rows = [];
  for (var n = 0; n < N; n++) {
    var conc = top / Math.pow(F, n);
    var name = labtoolsDilTubeName(i.prefix, i.start, n);
    var last = n === N - 1;
    if (n === 0) {
      var total = V + T;                                       // keeps V, passes T on
      var fromStock = total * top / st.stockWork;
      rows.push({
        name: name, conc: conc, source: null, transferUL: fromStock, diluentUL: total - fromStock,
        finalUL: last ? total : V, discardUL: 0,
      });
    } else {
      rows.push({
        name: name, conc: conc, source: rows[n - 1].name, transferUL: T, diluentUL: T * (F - 1),
        finalUL: last ? (discard ? V : V + T) : V, discardUL: last && discard ? T : 0,
      });
    }
  }
  // The top tube equals the stock exactly → it is the stock itself (no diluent).
  if (Math.abs(rows[0].diluentUL) <= rows[0].transferUL * LABTOOLS_DIL_EPS) rows[0].diluentUL = 0;
  out.transferUL = T;
  _labtoolsDilFinish(out, rows, i.minUL);
  if (rows[0].transferUL < i.minUL * (1 - LABTOOLS_DIL_EPS)) {
    out.preDilution = labtoolsDilPreDilution({ volUL: rows[0].transferUL, minUL: i.minUL, sourceConc: st.stockWork, targetConc: top });
  }
  out.ok = true;
  return out;
}

// ── Custom series ───────────────────────────────────────────────────────────

/**
 * Custom series: each row has its own target concentration.
 *
 * method 'serial': tube 1 comes from stock, tube k from tube k−1. Volumes are
 * back-calculated from the last tube: each tube makes V (need with overage)
 * plus what the next tube takes. method 'parallel': each tube comes straight
 * from stock and makes V.
 *
 * @param {object} input
 * @param {number} input.stock
 * @param {string} input.stockUnit
 * @param {string} input.unit          unit of every row's target
 * @param {'serial'|'parallel'} input.method
 * @param {Array<{name?: string, conc: number}>} input.rows
 * @param {number} input.volumeUL
 * @param {number} [input.overagePct=0]
 * @param {number} [input.mw]
 * @param {number} [input.minUL]
 * @param {string} [input.prefix]
 * @param {number} [input.start=1]
 * @returns {{ok, errors, rowErrors: Object<number,string>, unitError, unitCode, problem,
 *            rows, stockUL, diluentUL, lowVolumes, preDilution}}
 */
function labtoolsDilCustomPlan(input) {
  var i = input || {};
  var errors = {};
  var rowErrors = {};
  var method = i.method === 'parallel' ? 'parallel' : 'serial';
  var out = {
    ok: false, method: method, errors: errors, rowErrors: rowErrors, unitError: null, unitCode: null,
    problem: null, rows: [], stockUL: NaN, diluentUL: NaN, lowVolumes: [], preDilution: null,
  };
  var st = _labtoolsDilStockInWork(i, errors);
  if (!st.conv.ok) { out.unitError = st.conv.error; out.unitCode = st.conv.code; }
  var need = _labtoolsDilNeed(i, errors);
  var src = Array.isArray(i.rows) ? i.rows : [];
  if (!src.length) errors.rows = 'Add at least one tube.';
  else if (src.length > 96) errors.rows = 'Use at most 96 tubes.';

  var targets = src.map(function (r, idx) {
    var c = _labtoolsDilNum(r && r.conc);
    var e = _labtoolsDilPositive(c, 'Enter a target concentration.');
    if (e) rowErrors[idx] = e;
    return c;
  });
  var names = src.map(function (r, idx) {
    var nm = r && typeof r.name === 'string' ? r.name.trim() : '';
    return nm || labtoolsDilTubeName(i.prefix, i.start, idx);
  });
  // Source checks need a valid stock.
  if (Number.isFinite(st.stockWork)) {
    targets.forEach(function (c, idx) {
      if (rowErrors[idx] || !Number.isFinite(c)) return;
      var srcConc = method === 'serial' && idx > 0 ? targets[idx - 1] : st.stockWork;
      if (!Number.isFinite(srcConc)) return;
      if (c > srcConc * (1 + LABTOOLS_DIL_EPS)) {
        rowErrors[idx] = method === 'serial' && idx > 0
          ? 'Higher than ' + names[idx - 1] + ', which it is made from — reorder the rows or switch to parallel.'
          : 'Higher than the stock — a dilution can’t concentrate.';
      }
    });
  }
  if (Object.keys(errors).length || Object.keys(rowErrors).length || !st.conv.ok) return out;

  var V = need.need;
  var rows = new Array(targets.length);
  if (method === 'parallel') {
    targets.forEach(function (c, idx) {
      var t = V * c / st.stockWork;
      rows[idx] = { name: names[idx], conc: c, source: null, transferUL: t, diluentUL: V - t, finalUL: V, discardUL: 0 };
    });
  } else {
    var nextTakes = 0;
    for (var k = targets.length - 1; k >= 0; k--) {
      var total = V + nextTakes;
      var srcConc = k === 0 ? st.stockWork : targets[k - 1];
      var t2 = total * targets[k] / srcConc;
      rows[k] = {
        name: names[k], conc: targets[k], source: k === 0 ? null : names[k - 1],
        transferUL: t2, diluentUL: total - t2, finalUL: V, discardUL: 0,
      };
      nextTakes = t2;
    }
  }
  rows.forEach(function (r) { if (Math.abs(r.diluentUL) <= r.transferUL * LABTOOLS_DIL_EPS) r.diluentUL = 0; });
  _labtoolsDilFinish(out, rows, i.minUL);
  var firstLow = rows.filter(function (r) { return r.source === null && r.transferUL < i.minUL * (1 - LABTOOLS_DIL_EPS); })[0];
  if (firstLow) {
    out.preDilution = labtoolsDilPreDilution({ volUL: firstLow.transferUL, minUL: i.minUL, sourceConc: st.stockWork, targetConc: firstLow.conc });
  }
  out.ok = true;
  return out;
}

// ── Multi-step dilution ─────────────────────────────────────────────────────

/** Folds the best-accuracy search may use for intermediates (1:10 preferred). */
var LABTOOLS_DIL_BEST_FOLDS = [100, 50, 20, 10, 5, 2];
var LABTOOLS_DIL_BEST_MAX_STEPS = 6;
/** Largest intermediate the best-accuracy search makes (a 1.5 mL tube). */
var LABTOOLS_DIL_MAX_INTERMEDIATE_UL = 1500;

/**
 * Regular plan folds: the fewest steps such that the last draw is ≥ floor;
 * intermediates use `fold`, the last step takes the remainder. When a tiny
 * final volume would push the last fold below 1, the last intermediate takes
 * the remainder instead (1 < remainder ≤ fold).
 * @private
 */
function _labtoolsDilRegularFolds(D, V, floorUL, F) {
  var fMax = floorUL > 0 ? V / floorUL : Infinity;      // largest last fold with draw ≥ floor
  if (D <= fMax * (1 + LABTOOLS_DIL_EPS)) return { inter: [], last: D };
  var k = Math.ceil(Math.log(D / fMax) / Math.log(F) - 1e-9);
  var inter = [];
  for (var j = 0; j < k; j++) inter.push(F);
  var last = D / Math.pow(F, k);
  if (last < 2 * (1 - LABTOOLS_DIL_EPS)) {
    // Too small a final volume for a real last step at this fold: the last
    // step takes the largest fold the floor allows (≤ 2 when the volume is
    // tiny) and the last intermediate takes the remainder.
    last = Math.min(fMax, 2);
    if (fMax >= 2) last = Math.max(2, Math.min(fMax, D / Math.pow(F, k - 1) / 1.000001));
    var rem = D / last / Math.pow(F, k - 1);
    if (rem < 1 + LABTOOLS_DIL_EPS) { inter.pop(); last = D / Math.pow(F, k - 1); }
    else inter[k - 1] = rem;
  }
  return { inter: inter, last: last };
}

/**
 * Intermediate volumes, worked out from the last step up.
 * `pick(F, lower)` returns the total volume to make for an intermediate with
 * fold F that must hold at least `lower` µL.
 * @private
 */
function _labtoolsDilChainVolumes(inter, last, V, ovFactor, pick) {
  var totals = new Array(inter.length);
  var nextDraw = V / last;
  for (var j = inter.length - 1; j >= 0; j--) {
    totals[j] = pick(inter[j], nextDraw * ovFactor, j);
    nextDraw = totals[j] / inter[j];
  }
  return totals;
}

/** @private rows for a chain of intermediates (+ final tube). */
function _labtoolsDilChainRows(inter, last, totals, V, stockWork, i) {
  var rows = [];
  var conc = stockWork;
  var nInter = inter.length;
  for (var j = 0; j <= nInter; j++) {
    var isLast = j === nInter;
    var F = isLast ? last : inter[j];
    var total = isLast ? V : totals[j];
    var t = total / F;
    conc = conc / F;
    var next = isLast ? 0 : (j + 1 < nInter ? totals[j + 1] / inter[j + 1] : V / last);
    rows.push({
      name: isLast ? labtoolsDilTubeName(i.prefix, i.start, 0) : 'I' + (j + 1),
      conc: isLast ? i.target : conc,
      source: j === 0 ? null : rows[j - 1].name,
      transferUL: t,
      diluentUL: total - t,
      finalUL: isLast ? V : total - next,
      discardUL: 0,
      fold: F,
      intermediate: !isLast,
    });
  }
  rows.forEach(function (r) { if (Math.abs(r.diluentUL) <= r.transferUL * LABTOOLS_DIL_EPS) r.diluentUL = 0; });
  return rows;
}

/** @private Best-accuracy candidate volumes for an intermediate. */
function _labtoolsDilBestPick(F, lower, stockCap) {
  var cap = Math.max(LABTOOLS_DIL_MAX_INTERMEDIATE_UL, lower);
  if (stockCap < cap) cap = Math.max(stockCap, lower);
  var cands = [lower, cap];
  LABTOOLS_DIL_PIPETTES.forEach(function (p) {
    cands.push(p.maxUL * F);                     // the draw fills a pipette
    if (F > 1) cands.push(p.maxUL * F / (F - 1)); // the diluent fills a pipette
  });
  var best = lower, bestErr = Infinity;
  cands.forEach(function (T) {
    if (!(T >= lower * (1 - LABTOOLS_DIL_EPS)) || T > cap * (1 + LABTOOLS_DIL_EPS)) return;
    var e = labtoolsDilStepError(T / F, T - T / F);
    if (e < bestErr * (1 - 1e-9) || (Math.abs(e - bestErr) <= bestErr * 1e-9 && T < best)) { bestErr = e; best = T; }
  });
  return best;
}

/** @private All non-increasing fold sequences (LABTOOLS_DIL_BEST_FOLDS) of length ≤ maxLen. */
function _labtoolsDilFoldSequences(maxLen, maxProd) {
  var out = [[]];
  function rec(seq, prod, from) {
    if (seq.length >= maxLen) return;
    for (var k = from; k < LABTOOLS_DIL_BEST_FOLDS.length; k++) {
      var p = prod * LABTOOLS_DIL_BEST_FOLDS[k];
      if (p > maxProd * (1 + LABTOOLS_DIL_EPS)) continue;
      var next = seq.concat([LABTOOLS_DIL_BEST_FOLDS[k]]);
      out.push(next);
      rec(next, p, k);
    }
  }
  rec([], 1, 0);
  return out;
}

/**
 * Multi-step dilution of a stock to one target concentration.
 *
 * strategy 'regular' (default): the fewest steps so that no draw is below
 * `floorUL`; intermediates 1:`fold`, the last step takes the remainder; each
 * intermediate is made at the largest of (next draw × overage, fold × floor,
 * `minInterUL`), so as little stock as possible is used.
 *
 * strategy 'best': searches 1–6 steps with intermediate folds 1:2…1:100 and
 * picks the plan with the lowest estimated error (ISO 8655-2 model,
 * labtoolsDilPlanError), ignoring the floor. The last step dilutes at least 1:2.
 * Plans that need more than `availableUL` of stock are skipped when another
 * plan fits; plans within 25 % of the lowest estimate count as equal and
 * the fewest steps, then the least stock, then more 1:10 steps win.
 *
 * @param {object} input
 * @param {number} input.stock
 * @param {string} input.stockUnit
 * @param {number} input.target      in input.unit
 * @param {string} input.unit
 * @param {number} input.volumeUL    final volume needed
 * @param {number} [input.overagePct=0]
 * @param {number} [input.fold=10]
 * @param {number} [input.floorUL=1]
 * @param {number} [input.minInterUL=20]
 * @param {number} [input.availableUL]
 * @param {'regular'|'best'} [input.strategy='regular']
 * @param {number} [input.mw]
 * @param {number} [input.minUL]
 * @param {string} [input.prefix]
 * @param {number} [input.start]
 * @returns {{ok, strategy, errors, unitError, unitCode, problem, rows, stockUL, diluentUL,
 *            wasteUL, errorRel, lowVolumes, preDilution}}
 */
function labtoolsDilMultiStepPlan(input) {
  var i = input || {};
  var strategy = i.strategy === 'best' ? 'best' : 'regular';
  var errors = {};
  var out = {
    ok: false, strategy: strategy, errors: errors, unitError: null, unitCode: null, problem: null,
    rows: [], stockUL: NaN, diluentUL: NaN, wasteUL: NaN, errorRel: NaN, lowVolumes: [], preDilution: null,
  };
  var st = _labtoolsDilStockInWork(i, errors);
  if (!st.conv.ok) { out.unitError = st.conv.error; out.unitCode = st.conv.code; }
  var te = _labtoolsDilPositive(_labtoolsDilNum(i.target), 'Enter the target concentration.');
  if (te) errors.target = te;
  var need = _labtoolsDilNeed(i, errors);
  var F = i.fold === undefined ? 10 : _labtoolsDilNum(i.fold);
  if (Number.isNaN(F)) errors.fold = 'Enter the dilution factor for intermediates.';
  else if (!(F > 1)) errors.fold = 'The dilution factor must be greater than 1.';
  var floorUL = i.floorUL === undefined ? 1 : _labtoolsDilNum(i.floorUL);
  if (!(floorUL > 0)) errors.floor = 'Enter a volume greater than 0.';
  var minInter = i.minInterUL === undefined ? 20 : _labtoolsDilNum(i.minInterUL);
  if (!(minInter >= 0)) errors.minInter = 'Enter 0 or a positive volume.';
  if (Object.keys(errors).length || !st.conv.ok) return out;

  var target = i.target;
  if (target > st.stockWork * (1 + LABTOOLS_DIL_EPS)) {
    out.problem = 'The target is more concentrated than the stock — a dilution can’t concentrate.';
    return out;
  }
  var V = need.need;
  var ovFactor = 1 + (Number.isFinite(need.overagePct) ? need.overagePct : 0) / 100;
  var D = st.stockWork / target;
  var ctx = { prefix: i.prefix, start: i.start, target: target };
  var plan;

  if (strategy === 'regular') {
    if (floorUL > 0 && V < floorUL * (1 - LABTOOLS_DIL_EPS)) {
      out.problem = 'The final volume is smaller than your minimum pipetting volume.';
      return out;
    }
    var rf = _labtoolsDilRegularFolds(D, V, floorUL, F);
    var totals = _labtoolsDilChainVolumes(rf.inter, rf.last, V, ovFactor, function (f, lower) {
      return Math.max(lower, f * floorUL, minInter);
    });
    plan = _labtoolsDilChainRows(rf.inter, rf.last, totals, V, st.stockWork, ctx);
  } else {
    var minPip = LABTOOLS_DIL_PIPETTES[0].maxUL * LABTOOLS_DIL_PIPETTE_MIN_FRACTION;
    var search = function (avail) {
    var cands = [];
    _labtoolsDilFoldSequences(LABTOOLS_DIL_BEST_MAX_STEPS - 1, D / 2).forEach(function (seq) {
      var prod = seq.reduce(function (a, b) { return a * b; }, 1);
      var last = D / prod;
      // The last step must really dilute (≥ 1:2); a lone step may be anything ≥ 1.
      if (seq.length ? last < 2 * (1 - LABTOOLS_DIL_EPS) : last < 1 - LABTOOLS_DIL_EPS) return;
      var tot = _labtoolsDilChainVolumes(seq, last, V, ovFactor, function (f, lower, j) {
        // Keep the first draw within the available stock when one is given.
        var cap = j === 0 && avail > 0 ? avail * f : Infinity;
        return _labtoolsDilBestPick(f, Math.max(lower, minInter), cap);
      });
      var rows = _labtoolsDilChainRows(seq, last, tot, V, st.stockWork, ctx);
      var err = labtoolsDilPlanError(rows);
      if (!Number.isFinite(err)) return;
      var pipettable = rows.every(function (r) {
        return (!(r.transferUL > 0) || r.transferUL >= minPip * (1 - LABTOOLS_DIL_EPS)) &&
          (!(r.diluentUL > 0) || r.diluentUL >= minPip * (1 - LABTOOLS_DIL_EPS));
      });
      cands.push({
        pipettable: pipettable,
        rows: rows, err: err, stock: rows[0].transferUL, steps: rows.length,
        tens: seq.filter(function (f) { return f === 10; }).length,
        fits: !(avail > 0) || rows[0].transferUL <= avail * (1 + LABTOOLS_DIL_EPS),
      });
    });
    return cands;
    };
    // Plans within the available stock; when none fits, the most accurate plan
    // regardless (the stock check then reports the shortfall).
    var avail = _labtoolsDilNum(i.availableUL);
    var cands = search(avail);
    if (avail > 0 && !cands.some(function (c) { return c.fits && c.pipettable; })) cands = search(NaN);
    var chosen = _labtoolsDilPickBest(cands);
    plan = chosen ? chosen.rows : [];
  }
  if (!plan.length) { out.problem = 'No plan found for this dilution.'; return out; }
  _labtoolsDilFinish(out, plan, i.minUL);
  out.wasteUL = plan.filter(function (r) { return r.intermediate; }).reduce(function (a, r) { return a + r.finalUL; }, 0);
  out.errorRel = labtoolsDilPlanError(plan);
  out.ok = true;
  return out;
}

/**
 * Best-accuracy choice. Plans whose volumes are all within a pipette's range
 * come first, then plans that fit the available stock (each filter is
 * dropped when nothing passes it). The error model is an estimate, so plans within
 * LABTOOLS_DIL_BEST_TOLERANCE of the lowest error count as equally accurate; among
 * them the fewest steps win, then the least stock, then more 1:10 steps,
 * then the lower error.
 * @private
 */
var LABTOOLS_DIL_BEST_TOLERANCE = 0.25;
function _labtoolsDilPickBest(cands) {
  if (!cands.length) return null;
  var pool = cands.filter(function (c) { return c.pipettable; });
  if (!pool.length) pool = cands;
  var fitting = pool.filter(function (c) { return c.fits; });
  if (fitting.length) pool = fitting;
  var minErr = Math.min.apply(null, pool.map(function (c) { return c.err; }));
  pool = pool.filter(function (c) { return c.err <= minErr * (1 + LABTOOLS_DIL_BEST_TOLERANCE) + 1e-12; });
  pool.sort(function (a, b) {
    if (a.steps !== b.steps) return a.steps - b.steps;
    if (Math.abs(a.stock - b.stock) > Math.max(a.stock, b.stock) * 1e-9) return a.stock - b.stock;
    if (a.tens !== b.tens) return b.tens - a.tens;
    return a.err - b.err;
  });
  return pool[0];
}

// ── Formatting ──────────────────────────────────────────────────────────────

var _LABTOOLS_DIL_SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

/**
 * `sig` significant figures keeping trailing zeros ("2.40", "500", "0.0500");
 * values ≥ 10⁶ or < 10⁻⁴ fall back to scientific form. Non-finite → '—'.
 */
function labtoolsDilFormatSig(n, sig) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  var s = sig || 3;
  var abs = Math.abs(n);
  if (abs >= 1e6 || abs < 1e-4) return labtoolsDilFormatSci(n, s);
  var r = Number(n.toPrecision(s));
  var digits = Math.floor(Math.log10(Math.abs(r))) + 1;
  var decimals = Math.max(0, s - digits);
  var str = r.toFixed(decimals);
  if (abs >= 1000) {
    var parts = str.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    str = parts.join('.');
  }
  return str;
}

/**
 * Scientific form "2.40 × 10⁶" / "1.20 × 10⁻⁷". Values in [10⁻³, 10³) are
 * plain (3 s.f.). Uses labtoolsFormatSci for large values when it is loaded,
 * so the cells display matches Cell Count exactly.
 */
function labtoolsDilFormatSci(n, sig) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  var s = sig || 3;
  var abs = Math.abs(n);
  if (abs >= 1e-3 && abs < 1000) return String(Number(n.toPrecision(s)));
  if (abs >= 1000 && typeof labtoolsFormatSci === 'function') return labtoolsFormatSci(n, s);
  var exp = Math.floor(Math.log10(abs));
  var m = n / Math.pow(10, exp);
  if (Math.abs(Number(m.toFixed(s - 1))) >= 10) { m /= 10; exp += 1; }
  var e = String(exp).split('').map(function (c) { return _LABTOOLS_DIL_SUP[c] || c; }).join('');
  return m.toFixed(s - 1) + ' × 10' + e;
}

/**
 * Two-line concentration display (owner decision, D-25): the compact form in
 * the automatically chosen prefix is the main line; the scientific form in
 * the user's chosen unit is the second line, omitted when it says the same.
 * @param {number} value  in `unit`
 * @param {string} unit   unit id
 * @returns {{main: string, sub: string, bestUnit: string}}
 */
function labtoolsDilFormatConc(value, unit) {
  var u = labtoolsDilUnit(unit);
  if (!u || typeof value !== 'number' || !Number.isFinite(value)) return { main: '—', sub: '', bestUnit: unit };
  var best = labtoolsDilBestUnit(value, unit);
  var bu = labtoolsDilUnit(best);
  var main = labtoolsDilFormatSig(value * u.factor / bu.factor, 3) + ' ' + bu.label;
  var sub = labtoolsDilFormatSci(value, 3) + ' ' + u.label;
  var plain = labtoolsDilFormatSig(value, 3) + ' ' + u.label;
  return { main: main, sub: sub === main || plain === main ? '' : sub, bestUnit: best };
}

/** Volume (µL) at 3 s.f. in µL below 1 mL, mL below 1 L, else L. */
function labtoolsDilFormatVolume(uL, sig) {
  if (typeof uL !== 'number' || !Number.isFinite(uL)) return '—';
  var s = sig || 3;
  var abs = Math.abs(uL);
  if (abs === 0) return '0 µL';
  if (Number(abs.toPrecision(s)) < 1000) return labtoolsDilFormatSig(uL, s) + ' µL';
  if (Number((abs / 1e3).toPrecision(s)) < 1000) return labtoolsDilFormatSig(uL / 1e3, s) + ' mL';
  return labtoolsDilFormatSig(uL / 1e6, s) + ' L';
}
