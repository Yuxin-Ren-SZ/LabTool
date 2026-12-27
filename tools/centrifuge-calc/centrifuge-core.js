/**
 * Centrifuge Calculator — pure logic (tools/centrifuge-calc/centrifuge-core.js)
 *
 * Every conversion goes through the angular velocity ω (rad/s):
 *   ω = 2π · RPM / 60        a = ω² · r        RCF = a / g₀
 * With r in cm this is the textbook RCF = 1.118 × 10⁻⁵ · r · RPM².
 *
 * No DOM access: loaded by index.html and by tests/unit/centrifuge-core.test.mjs.
 */
'use strict';

/** Standard gravity, m/s² (exact by definition). */
var CF_G0 = 9.80665;

/** Settings the tool converts between. `force` units need a radius. */
var CF_UNITS = {
  rcf:  { label: '× g',   force: true },
  rpm:  { label: 'RPM',   force: false },
  hz:   { label: 'rev/s', force: false },
  rads: { label: 'rad/s', force: false },
  ms2:  { label: 'm/s²',  force: true },
};

/** Radius units → millimetres. */
var CF_LENGTHS = { mm: 1, cm: 10, in: 25.4 };

/** Speed steps a centrifuge may offer, RPM. */
var CF_STEPS = [1, 10, 50, 100];

/** Radii outside this range are allowed but probably a unit or diameter mix-up. */
var CF_RADIUS_WARN_MM = { min: 20, max: 300 };

/** RCF change from speed rounding that is worth a warning (fraction). */
var CF_ROUND_WARN = 0.05;

function cfPositive(n) { return typeof n === 'number' && Number.isFinite(n) && n > 0; }

/** @returns {number} millimetres, or NaN */
function cfRadiusMm(value, unit) {
  return cfPositive(value) && Object.prototype.hasOwnProperty.call(CF_LENGTHS, unit)
    ? value * CF_LENGTHS[unit] : NaN;
}

/** Angular velocity (rad/s) of a setting; NaN when it cannot be computed. */
function cfToOmega(value, unit, radiusMm) {
  if (!cfPositive(value)) return NaN;
  if (unit === 'rpm') return value * 2 * Math.PI / 60;
  if (unit === 'hz') return value * 2 * Math.PI;
  if (unit === 'rads') return value;
  if (!cfPositive(radiusMm)) return NaN;
  if (unit === 'rcf') return Math.sqrt(value * CF_G0 / (radiusMm / 1000));
  if (unit === 'ms2') return Math.sqrt(value / (radiusMm / 1000));
  return NaN;
}

/** All units for an angular velocity; rcf and ms2 are NaN without a radius. */
function cfFromOmega(omega, radiusMm) {
  var a = cfPositive(radiusMm) ? omega * omega * radiusMm / 1000 : NaN;
  return { rcf: a / CF_G0, rpm: omega * 60 / (2 * Math.PI), hz: omega / (2 * Math.PI), rads: omega, ms2: a };
}

/**
 * Nearest speed the centrifuge can be set to: a multiple of `step`, at least
 * one step. Never rounds a permitted speed up past the rotor's maximum.
 */
function cfRoundRpm(rpm, step, maxRpm) {
  if (!cfPositive(rpm) || !cfPositive(step)) return NaN;
  var out = Math.max(step, Math.round(rpm / step) * step);
  if (cfPositive(maxRpm) && rpm <= maxRpm && out > maxRpm) {
    var down = Math.floor(rpm / step) * step;
    if (down > 0) out = down;
  }
  return out;
}

/**
 * Convert one setting.
 *
 * A force input gives the speed to set, rounded to `step`; `at` then describes
 * that rounded speed, so the numbers shown belong to one real run. A speed
 * input is taken as set and is not rounded.
 *
 * @param {{value: number, unit: string, radiusMm?: number, step?: number, maxRpm?: number}} o
 * @returns {{ok: false, need: 'value'|'radius'} |
 *   {ok: true, solvedFor: 'speed'|'force', at: object, exact: object, deviation: number,
 *    overMax: boolean, maxRcf: number}}
 *   deviation: relative RCF change caused by rounding (0 for speed input)
 */
function cfSolve(o) {
  var unit = CF_UNITS[o.unit];
  if (!unit || !cfPositive(o.value)) return { ok: false, need: 'value' };
  if (unit.force && !cfPositive(o.radiusMm)) return { ok: false, need: 'radius' };
  var omega = cfToOmega(o.value, o.unit, o.radiusMm);
  var exact = cfFromOmega(omega, o.radiusMm);
  var at = exact;
  if (unit.force) {
    var rpm = cfRoundRpm(exact.rpm, o.step || 1, o.maxRpm);
    at = cfFromOmega(cfToOmega(rpm, 'rpm'), o.radiusMm);
    at.rpm = rpm;
  }
  var hasMax = cfPositive(o.maxRpm);
  return {
    ok: true,
    solvedFor: unit.force ? 'speed' : 'force',
    at: at,
    exact: exact,
    deviation: unit.force ? at.rcf / exact.rcf - 1 : 0,
    // The tolerance absorbs the rev/s and rad/s round trip at exactly the limit.
    overMax: hasMax && at.rpm > o.maxRpm * (1 + 1e-9),
    maxRcf: hasMax ? cfFromOmega(cfToOmega(o.maxRpm, 'rpm'), o.radiusMm).rcf : NaN,
  };
}

/** Bench formatting: integers from 100 up, fewer digits as numbers shrink. '—' when not finite. */
function cfFormat(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n > 0 && n < 0.1) return String(Number(n.toPrecision(2)));
  var digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/*
 * Saved rotors: [{ name, radius, unit, fits: [{ centrifuge, maxRpm }] }]
 * A rotor always belongs to at least one centrifuge. The radius is the
 * rotor's own; the maximum speed belongs to the rotor–centrifuge pair.
 * Names match case-insensitively. Numbers are kept as typed.
 */

/** Centrifuge given to rotors saved before rotors were tied to centrifuges. */
var CF_UNKNOWN_CENTRIFUGE = 'Unknown centrifuge';

function cfNameKey(name) { return String(name === null || name === undefined ? '' : name).trim().toLowerCase(); }
function cfByName(a, b) { return a.localeCompare(b, undefined, { numeric: true }); }

/** @returns {object|null} saved rotor */
function cfFindRotor(list, name) {
  var key = cfNameKey(name);
  return list.filter(function (r) { return cfNameKey(r.name) === key; })[0] || null;
}

/** @returns {{centrifuge: string, maxRpm: string}|null} the pair, when it is saved */
function cfFindFit(list, rotorName, centrifuge) {
  var r = cfFindRotor(list, rotorName);
  var key = cfNameKey(centrifuge);
  return (r && r.fits.filter(function (f) { return cfNameKey(f.centrifuge) === key; })[0]) || null;
}

/** Every centrifuge name in the list, once, sorted. */
function cfCentrifuges(list) {
  var seen = {};
  list.forEach(function (r) {
    r.fits.forEach(function (f) { seen['k' + cfNameKey(f.centrifuge)] = seen['k' + cfNameKey(f.centrifuge)] || f.centrifuge; });
  });
  return Object.keys(seen).map(function (k) { return seen[k]; }).sort(cfByName);
}

/** Keep only well-formed saved rotors (storage may be old or hand-edited). */
function cfCleanRotors(list) {
  if (!Array.isArray(list)) return [];
  var out = [];
  list.forEach(function (r) {
    if (!r || !cfNameKey(r.name) || typeof r.radius !== 'string' ||
        !Object.prototype.hasOwnProperty.call(CF_LENGTHS, r.unit) || cfFindRotor(out, r.name)) return;
    var fits = [];
    (Array.isArray(r.fits) ? r.fits : [{ centrifuge: CF_UNKNOWN_CENTRIFUGE, maxRpm: r.maxRpm }]).forEach(function (f) {
      if (!f || !cfNameKey(f.centrifuge) ||
          fits.some(function (g) { return cfNameKey(g.centrifuge) === cfNameKey(f.centrifuge); })) return;
      fits.push({ centrifuge: String(f.centrifuge).trim(), maxRpm: typeof f.maxRpm === 'string' ? f.maxRpm : '' });
    });
    if (fits.length) out.push({ name: String(r.name).trim(), radius: r.radius, unit: r.unit, fits: fits });
  });
  return out;
}

/**
 * Save one rotor–centrifuge pair. A known rotor keeps its other centrifuges and
 * takes the new radius; known names keep their saved spelling.
 *
 * @param {object[]} list
 * @param {{rotor: string, centrifuge: string, radius: string, unit: string, maxRpm: string}} p
 */
function cfSavePair(list, p) {
  var rotor = cfFindRotor(list, p.rotor);
  var centrifuge = cfCentrifuges(list).filter(function (n) { return cfNameKey(n) === cfNameKey(p.centrifuge); })[0] || p.centrifuge.trim();
  var fits = (rotor ? rotor.fits : [])
    .filter(function (f) { return cfNameKey(f.centrifuge) !== cfNameKey(centrifuge); })
    .concat([{ centrifuge: centrifuge, maxRpm: p.maxRpm }])
    .sort(function (a, b) { return cfByName(a.centrifuge, b.centrifuge); });
  return list.filter(function (r) { return r !== rotor; })
    .concat([{ name: rotor ? rotor.name : p.rotor.trim(), radius: p.radius, unit: p.unit, fits: fits }])
    .sort(function (a, b) { return cfByName(a.name, b.name); });
}

/** Remove one pair; a rotor left without a centrifuge goes too. */
function cfDeletePair(list, rotorName, centrifuge) {
  var rotor = cfFindRotor(list, rotorName);
  return list.map(function (r) {
    return r !== rotor ? r : Object.assign({}, r, {
      fits: r.fits.filter(function (f) { return cfNameKey(f.centrifuge) !== cfNameKey(centrifuge); }),
    });
  }).filter(function (r) { return r.fits.length > 0; });
}
