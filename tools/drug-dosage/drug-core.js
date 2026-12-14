/**
 * Drug Dosage Calculator — pure core (drug-core.js)
 * =================================================
 * No DOM. Loads in node:vm for unit tests (tests/unit/drug-dosage.test.mjs).
 * Uses labtools-common.js when present (labtoolsParseNumber, labtoolsToCsv,
 * labtoolsSlugify); every helper has a local fallback.
 *
 * Decisions: DESIGN-DELIVERY D-22 (replaces D-15).
 *
 * Protocol model (one `dose-protocol` Workbench payload)
 *   { id, name, iacucId, notes,
 *     mode: 'regular' | 'strict',
 *     tolerancePct,                      // ± % for precise Exact drugs
 *     drugs: [{
 *       id, name, route, controlled, notes,
 *       basis: 'fixed' | 'weight' | 'area' | 'custom',
 *       perUnit,                         // g|kg (weight), mm2|cm2|m2 (area), free text (custom)
 *       quantityName,                    // custom basis only, e.g. "lesion length"
 *       amountUnit,                      // mg, µL, drops …
 *       kind: 'range' | 'exact',
 *       measurement: 'precise' | 'estimated',
 *       tierBy: '' | 'age' | 'weight',   // '' when there is a single tier
 *       tierUnit,                        // d|wk|mo (age) or g|kg (weight)
 *       tiers: [{ upTo, min, target, max }]   // upTo: exclusive upper bound; last tier open
 *     }] }
 *
 * Unset fields are '' in a draft and resolve to DRUG_DEFAULTS (shown grey in
 * the editor). drugRealizeDefaults() writes them in on save / export / use.
 *
 * Amount = dose value × quantity in the drug's per-unit (1 for fixed).
 */

// ─── Constants ────────────────────────────────────────────────────────────────

var DRUG_TOOL_ID = 'drug-dosage';
var DRUG_TYPE = 'dose-protocol';

var DRUG_KEYS = {
  protocols: 'labtools:drug-dosage:protocols:v2',
  log: 'labtools:drug-dosage:log:v2',
  snapshots: 'labtools:drug-dosage:snapshots:v2',
  lastProtocol: 'labtools:drug-dosage:last-protocol:v2',
  acknowledged: 'labtools:drug-dosage:acknowledged:v1',
  session: 'labtools:drug-dosage:session:v1',
};

/** Pre-v2 keys (live from Aug 2026, unused per the owner); deleted on load without migration (D-22). */
var DRUG_LEGACY_KEYS = [
  'labtools:drug-dosage:user-protocols:v1',
  'labtools:drug-dosage:operation-entries:v1',
  'labtools:drug-dosage:last-selected-protocol:v1',
];

/** The responsibility acknowledgement stays valid this long. */
var DRUG_ACK_TTL_MS = 2 * 60 * 60 * 1000;

var DRUG_DEFAULTS = {
  mode: 'regular',
  tolerancePct: 10,
  basis: 'weight',
  kind: 'range',
  measurement: 'precise',
  amountUnit: 'mg',
  amountUnitEstimated: 'drops',
  perUnit: { weight: 'g', area: 'mm2', custom: '', fixed: '' },
  tierBy: 'age',
  tierUnit: { age: 'd', weight: 'g' },
  entryWeightUnit: 'g',
};

var DRUG_MODES = ['regular', 'strict'];
var DRUG_BASES = ['fixed', 'weight', 'area', 'custom'];
var DRUG_KINDS = ['range', 'exact'];
var DRUG_MEASUREMENTS = ['precise', 'estimated'];
var DRUG_TIER_ATTRS = ['age', 'weight'];

/** Unit → factor to the base unit (g, mm², days). */
var DRUG_WEIGHT_UNITS = { g: 1, kg: 1000 };
var DRUG_AREA_UNITS = { mm2: 1, cm2: 100, m2: 1e6 };
var DRUG_AGE_UNITS = { d: 1, wk: 7, mo: 30 };

var DRUG_UNIT_LABELS = { mm2: 'mm²', cm2: 'cm²', m2: 'm²', d: 'd', wk: 'wk', mo: 'mo', g: 'g', kg: 'kg' };
var DRUG_AGE_LABELS = { d: 'days', wk: 'weeks', mo: 'months' };

/** Suggestions for the type-to-filter amount-unit field (canonical spelling). */
var DRUG_AMOUNT_UNITS = ['mg', 'µg', 'ng', 'g', 'mL', 'µL', 'IU', 'U', 'mmol', 'µmol',
  'drops', 'sprays', 'applications', 'puffs', 'tablets'];

/** Routes for the type-to-filter route field. Free text is allowed too. */
var DRUG_ROUTES = [
  { code: 'IP', label: 'Intraperitoneal' },
  { code: 'IV', label: 'Intravenous' },
  { code: 'SC', label: 'Subcutaneous' },
  { code: 'IM', label: 'Intramuscular' },
  { code: 'PO', label: 'Oral / gavage' },
  { code: 'IN', label: 'Intranasal' },
  { code: 'IT', label: 'Intrathecal' },
  { code: 'ID', label: 'Intradermal' },
  { code: 'Topical', label: 'Topical' },
  { code: 'Ophthalmic', label: 'Eye' },
  { code: 'Inhalation', label: 'Inhaled' },
];

var DRUG_LOG_CSV_HEADER = [
  'entry_id', 'timestamp', 'protocol_id', 'protocol_fingerprint', 'protocol_name', 'protocol_mode',
  'iacuc_protocol_id', 'animal_id', 'body_weight_entered', 'body_weight_unit', 'body_weight_g',
  'age_entered', 'age_unit', 'age_in_tier_unit', 'tier_unit', 'operator_name', 'operator_id',
  'drug_order', 'drug_name', 'route', 'controlled_substance', 'kind', 'measurement', 'basis',
  'quantity_name', 'quantity_value', 'quantity_unit', 'dose_unit', 'tier', 'planned_min',
  'planned_target', 'planned_max', 'tolerance_pct', 'amount_unit', 'actual_amount', 'violation',
  'override', 'override_reason', 'protocol_notes', 'drug_notes',
];

// ─── Small helpers ────────────────────────────────────────────────────────────

function drugStr(v) {
  return v === null || v === undefined ? '' : String(v);
}

function drugTrim(v) {
  return drugStr(v).trim();
}

/**
 * Parse a numeric field. '' / null / whitespace → ''. Numbers pass through.
 * Unparseable text is returned unchanged so validation can flag it.
 * @param {*} v
 * @returns {number|string}
 */
function drugNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  var s = drugTrim(v);
  if (!s) return '';
  var n = typeof labtoolsParseNumber === 'function' ? labtoolsParseNumber(s) : Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : s;
}

function drugIsNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function drugIsSet(v) {
  return v !== '' && v !== null && v !== undefined;
}

/** Remove binary floating-point noise (0.1 × 3 → 0.3). */
function drugRound(v) {
  return drugIsNum(v) ? Number(v.toPrecision(12)) : v;
}

function drugOneOf(v, list, fallback) {
  return list.indexOf(v) !== -1 ? v : fallback;
}

function drugNewId(prefix) {
  return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function drugSlug(value) {
  var s = typeof labtoolsSlugify === 'function'
    ? labtoolsSlugify(value)
    : drugStr(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'protocol';
}

function drugPad(n) {
  return (n < 10 ? '0' : '') + n;
}

/** Local "YYYY-MM-DD HH:MM" for a ms timestamp. */
function drugLocalStamp(ms) {
  var d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + drugPad(d.getMonth() + 1) + '-' + drugPad(d.getDate()) +
    ' ' + drugPad(d.getHours()) + ':' + drugPad(d.getMinutes());
}

/** Local "YYYYMMDD-HHMM" for file names. */
function drugFileStamp(ms) {
  var d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + drugPad(d.getMonth() + 1) + drugPad(d.getDate()) + '-' +
    drugPad(d.getHours()) + drugPad(d.getMinutes());
}

/**
 * ISO 8601 with the UTC offset that applied when the entry was made,
 * e.g. "2026-12-13T14:05:09+01:00".
 * @param {number} ms
 * @param {number} offsetMin  minutes east of UTC (−Date#getTimezoneOffset())
 * @returns {string}
 */
function drugIsoWithOffset(ms, offsetMin) {
  if (!Number.isFinite(ms)) return '';
  var off = Number.isFinite(offsetMin) ? offsetMin : 0;
  var d = new Date(ms + off * 60000);
  var sign = off >= 0 ? '+' : '-';
  var a = Math.abs(off);
  return d.getUTCFullYear() + '-' + drugPad(d.getUTCMonth() + 1) + '-' + drugPad(d.getUTCDate()) +
    'T' + drugPad(d.getUTCHours()) + ':' + drugPad(d.getUTCMinutes()) + ':' + drugPad(d.getUTCSeconds()) +
    sign + drugPad(Math.floor(a / 60)) + ':' + drugPad(a % 60);
}

function drugTrimFixed(value, digits) {
  return Number(value).toFixed(digits).replace(/\.?0+$/, '');
}

/**
 * Format an amount for display (`—` for unset / non-finite).
 * @param {*} value
 * @returns {string}
 */
function drugFormatAmount(value) {
  if (value === '' || value === null || value === undefined) return '—';
  var n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '0';
  var abs = Math.abs(n);
  if (abs < 0.001) return n.toExponential(3);
  if (abs < 0.01) return drugTrimFixed(n, 5);
  if (abs < 0.1) return drugTrimFixed(n, 4);
  if (abs < 10) return drugTrimFixed(n, 3);
  if (abs < 1000) return drugTrimFixed(n, 2);
  return drugTrimFixed(n, 1);
}

function drugUnitLabel(unit) {
  return Object.prototype.hasOwnProperty.call(DRUG_UNIT_LABELS, unit) ? DRUG_UNIT_LABELS[unit] : drugStr(unit);
}

/**
 * Canonical spelling of a typed amount unit: matches the suggestion list
 * case-insensitively ("ML" → "mL", "ul"/"uL" → "µL", "mcg" → "µg").
 * Unknown units are kept as typed (trimmed).
 * @param {string} text
 * @returns {string}
 */
function drugCanonicalAmountUnit(text) {
  var s = drugTrim(text);
  if (!s) return '';
  var key = s.toLowerCase().replace(/^u(?=[a-z])/, 'µ').replace(/^μ/, 'µ').replace(/^mc(?=g$)/, 'µ');
  for (var i = 0; i < DRUG_AMOUNT_UNITS.length; i++) {
    if (DRUG_AMOUNT_UNITS[i].toLowerCase() === key) return DRUG_AMOUNT_UNITS[i];
  }
  var singular = { drop: 'drops', spray: 'sprays', application: 'applications', puff: 'puffs', tablet: 'tablets' };
  if (singular[key]) return singular[key];
  return s;
}

/**
 * Canonical route: a list code or label typed in any case becomes the code
 * ("sc" → "SC", "subcutaneous" → "SC"). Free text is kept as typed.
 * @param {string} text
 * @returns {string}
 */
function drugCanonicalRoute(text) {
  var s = drugTrim(text);
  if (!s) return '';
  var key = s.toLowerCase();
  for (var i = 0; i < DRUG_ROUTES.length; i++) {
    var r = DRUG_ROUTES[i];
    if (r.code.toLowerCase() === key || r.label.toLowerCase() === key ||
        (r.code + ' — ' + r.label).toLowerCase() === key) return r.code;
  }
  return s;
}

// ─── Model: blank, sanitize, defaults ────────────────────────────────────────

function drugBlankTier() {
  return { upTo: '', min: '', target: '', max: '' };
}

function drugBlankDrug() {
  return {
    id: drugNewId('d'), name: '', route: '', controlled: false, notes: '',
    basis: '', perUnit: '', quantityName: '', amountUnit: '',
    kind: '', measurement: '', tierBy: '', tierUnit: '',
    tiers: [drugBlankTier()],
  };
}

function drugBlankProtocol() {
  return {
    id: drugNewId('p'), name: '', iacucId: '', notes: '',
    mode: '', tolerancePct: '', drugs: [drugBlankDrug()],
  };
}

function drugSanitizeTier(raw) {
  var t = raw && typeof raw === 'object' ? raw : {};
  return { upTo: drugNum(t.upTo), min: drugNum(t.min), target: drugNum(t.target), max: drugNum(t.max) };
}

/**
 * Coerce any object into the drug shape. Enumerations outside their lists
 * become '' (= default); numbers are parsed; ids are kept or generated.
 */
function drugSanitizeDrug(raw) {
  var d = raw && typeof raw === 'object' ? raw : {};
  var tiers = Array.isArray(d.tiers) && d.tiers.length ? d.tiers.map(drugSanitizeTier) : [drugBlankTier()];
  return {
    id: drugTrim(d.id) || drugNewId('d'),
    name: drugTrim(d.name),
    route: drugCanonicalRoute(d.route),
    controlled: d.controlled === true || d.controlled === 'true',
    notes: drugStr(d.notes).trim(),
    basis: drugOneOf(d.basis, DRUG_BASES, ''),
    perUnit: drugTrim(d.perUnit),
    quantityName: drugTrim(d.quantityName),
    amountUnit: drugCanonicalAmountUnit(d.amountUnit),
    kind: drugOneOf(d.kind, DRUG_KINDS, ''),
    measurement: drugOneOf(d.measurement, DRUG_MEASUREMENTS, ''),
    tierBy: drugOneOf(d.tierBy, DRUG_TIER_ATTRS, ''),
    tierUnit: drugTrim(d.tierUnit),
    tiers: tiers,
  };
}

function drugSanitizeProtocol(raw) {
  var p = raw && typeof raw === 'object' ? raw : {};
  return {
    id: drugTrim(p.id) || drugNewId('p'),
    name: drugTrim(p.name),
    iacucId: drugTrim(p.iacucId),
    notes: drugStr(p.notes).trim(),
    mode: drugOneOf(p.mode, DRUG_MODES, ''),
    tolerancePct: drugNum(p.tolerancePct),
    drugs: Array.isArray(p.drugs) ? p.drugs.map(drugSanitizeDrug) : [],
  };
}

function drugIsTierBlank(t) {
  return !drugIsSet(t.min) && !drugIsSet(t.target) && !drugIsSet(t.max) && !drugIsSet(t.upTo);
}

/** A drug row with nothing typed into it (ignored on save and in validation). */
function drugIsDrugBlank(d) {
  if (!d) return true;
  if (drugTrim(d.name) || drugTrim(d.route) || drugTrim(d.notes) || drugTrim(d.quantityName)) return false;
  if (d.controlled) return false;
  var tiers = Array.isArray(d.tiers) ? d.tiers : [];
  return tiers.every(drugIsTierBlank);
}

/**
 * The drug with every default resolved (values untouched).
 * @param {Object} drug
 * @returns {Object}
 */
function drugEffectiveDrug(drug) {
  var d = drugSanitizeDrug(drug);
  var basis = d.basis || DRUG_DEFAULTS.basis;
  var measurement = d.measurement || DRUG_DEFAULTS.measurement;
  var perUnit = d.perUnit;
  if (basis === 'weight') perUnit = drugOneOf(perUnit, Object.keys(DRUG_WEIGHT_UNITS), DRUG_DEFAULTS.perUnit.weight);
  else if (basis === 'area') perUnit = drugOneOf(perUnit, Object.keys(DRUG_AREA_UNITS), DRUG_DEFAULTS.perUnit.area);
  else if (basis === 'fixed') perUnit = '';
  var tiered = d.tiers.length > 1;
  var tierBy = tiered ? (d.tierBy || DRUG_DEFAULTS.tierBy) : '';
  var tierUnit = '';
  if (tierBy === 'age') tierUnit = drugOneOf(d.tierUnit, Object.keys(DRUG_AGE_UNITS), DRUG_DEFAULTS.tierUnit.age);
  else if (tierBy === 'weight') tierUnit = drugOneOf(d.tierUnit, Object.keys(DRUG_WEIGHT_UNITS), DRUG_DEFAULTS.tierUnit.weight);
  return {
    id: d.id, name: d.name, route: d.route, controlled: d.controlled, notes: d.notes,
    basis: basis,
    perUnit: perUnit,
    quantityName: basis === 'custom' ? d.quantityName : '',
    amountUnit: d.amountUnit || (measurement === 'estimated' ? DRUG_DEFAULTS.amountUnitEstimated : DRUG_DEFAULTS.amountUnit),
    kind: d.kind || DRUG_DEFAULTS.kind,
    measurement: measurement,
    tierBy: tierBy,
    tierUnit: tierUnit,
    tiers: d.tiers.map(function (t, i) {
      return { upTo: i === d.tiers.length - 1 ? '' : t.upTo, min: t.min, target: t.target, max: t.max };
    }),
  };
}

function drugEffectiveProtocol(protocol) {
  var p = drugSanitizeProtocol(protocol);
  return {
    id: p.id, name: p.name, iacucId: p.iacucId, notes: p.notes,
    mode: p.mode || DRUG_DEFAULTS.mode,
    tolerancePct: drugIsSet(p.tolerancePct) ? p.tolerancePct : DRUG_DEFAULTS.tolerancePct,
    drugs: p.drugs.map(drugEffectiveDrug),
  };
}

/**
 * Write every default into the protocol and drop blank drug rows. Exact
 * drugs lose their (hidden) Min/Max. Used on save, export, and Step 2.
 * @param {Object} protocol
 * @returns {Object}
 */
function drugRealizeDefaults(protocol) {
  var p = drugEffectiveProtocol(protocol);
  p.drugs = p.drugs.filter(function (d) { return !drugIsDrugBlank(d); }).map(function (d) {
    if (d.kind === 'exact') {
      d.tiers = d.tiers.map(function (t) { return { upTo: t.upTo, min: '', target: t.target, max: '' }; });
    }
    return d;
  });
  return p;
}

/**
 * Which fields of a draft are still showing a grey default.
 * @param {Object} drug  raw (unrealized) drug
 * @returns {Object<string, boolean>}
 */
function drugDefaultedFields(drug) {
  var d = drugSanitizeDrug(drug);
  return {
    basis: !d.basis,
    perUnit: !d.perUnit,
    amountUnit: !d.amountUnit,
    kind: !d.kind,
    measurement: !d.measurement,
    tierBy: !d.tierBy,
    tierUnit: !d.tierUnit,
  };
}

// ─── Labels ──────────────────────────────────────────────────────────────────

/** "mg/g", "mg/mm²", "µL/cm lesion", "mg per animal". */
function drugDoseUnitLabel(drug) {
  var d = drugEffectiveDrug(drug);
  if (d.basis === 'fixed') return d.amountUnit + ' per animal';
  if (d.basis === 'custom') return d.amountUnit + '/' + (d.perUnit || '?') + (d.quantityName ? ' ' + d.quantityName : '');
  return d.amountUnit + '/' + drugUnitLabel(d.perUnit);
}

/** Same as drugDoseUnitLabel but ASCII-friendly for CSV ("mg/mm2", "mg/animal"). */
function drugDoseUnitCsv(drug) {
  var d = drugEffectiveDrug(drug);
  if (d.basis === 'fixed') return d.amountUnit + '/animal';
  return d.amountUnit + '/' + (d.perUnit || '');
}

/** Tier range label: "< 150 d", "150–300 d", "≥ 300 d"; '' when untiered. */
function drugTierLabel(drug, index) {
  var d = drugEffectiveDrug(drug);
  if (d.tiers.length < 2 || !d.tierBy) return '';
  var unit = drugUnitLabel(d.tierUnit);
  var attr = d.tierBy === 'age' ? 'age' : 'weight';
  var lo = index > 0 ? d.tiers[index - 1].upTo : '';
  var hi = index < d.tiers.length - 1 ? d.tiers[index].upTo : '';
  var f = function (v) { return drugIsNum(v) ? drugFormatAmount(v) : '?'; };
  if (index === 0) return attr + ' < ' + f(hi) + ' ' + unit;
  if (index === d.tiers.length - 1) return attr + ' ≥ ' + f(lo) + ' ' + unit;
  return attr + ' ' + f(lo) + '–' + f(hi) + ' ' + unit;
}

/**
 * One-line summary of a drug for its collapsed card.
 * e.g. "0.05–0.1 mg/g · target 0.08 · SC", "~1–2 drops per animal · Ophthalmic".
 */
function drugSummary(drug) {
  var d = drugEffectiveDrug(drug);
  var unit = drugDoseUnitLabel(d);
  var approx = d.measurement === 'estimated' ? '~' : '';
  var parts = [];
  function valueText(t) {
    if (d.kind === 'exact') return drugIsNum(t.target) ? approx + drugFormatAmount(t.target) + ' ' + unit : '';
    var lo = drugIsNum(t.min) ? drugFormatAmount(t.min) : '';
    var hi = drugIsNum(t.max) ? drugFormatAmount(t.max) : '';
    var s = lo && hi ? (lo === hi ? lo : lo + '–' + hi) : (lo ? '≥ ' + lo : (hi ? '≤ ' + hi : ''));
    var text = s ? approx + s + ' ' + unit : '';
    if (drugIsNum(t.target) && !(lo && hi && lo === hi)) text += (text ? ' · ' : '') + 'target ' + drugFormatAmount(t.target);
    return text;
  }
  if (d.tiers.length > 1) parts.push(d.tiers.length + ' tiers by ' + d.tierBy);
  else {
    var v = valueText(d.tiers[0]);
    parts.push(v || unit);
  }
  if (d.route) parts.push(d.route);
  return parts.join(' · ');
}

// ─── Validation ──────────────────────────────────────────────────────────────

/**
 * Validate a protocol (draft or saved). Blank drug rows are ignored.
 *
 * Both modes: protocol name; drug name; custom basis needs quantity name + unit;
 * numbers must parse and be ≥ 0 (Target/Max > 0); Min ≤ Target ≤ Max for
 * whatever is filled; tier thresholds positive and increasing.
 * Strict mode adds: Range → Min and Max (and Target unless estimated);
 * Exact → Target.
 *
 * @param {Object} protocol
 * @returns {{ ok: boolean, issues: Array<{scope: string, drugIndex: number, tierIndex: number, field: string, message: string}>, activeCount: number }}
 */
function drugValidateProtocol(protocol) {
  var p = drugEffectiveProtocol(protocol);
  var issues = [];
  function add(scope, drugIndex, tierIndex, field, message) {
    issues.push({ scope: scope, drugIndex: drugIndex, tierIndex: tierIndex, field: field, message: message });
  }
  if (!p.name) add('protocol', -1, -1, 'name', 'Enter a protocol name.');
  if (!drugIsNum(p.tolerancePct) || p.tolerancePct < 0 || p.tolerancePct > 100) {
    add('protocol', -1, -1, 'tolerancePct', 'Tolerance must be a number from 0 to 100.');
  }
  var strict = p.mode === 'strict';
  var active = 0;
  p.drugs.forEach(function (d, di) {
    if (drugIsDrugBlank(d)) return;
    active += 1;
    if (!d.name) add('drug', di, -1, 'name', 'Enter a drug name.');
    if (d.basis === 'custom') {
      if (!d.quantityName) add('drug', di, -1, 'quantityName', 'Name the measured quantity.');
      if (!d.perUnit) add('drug', di, -1, 'perUnit', 'Enter the quantity unit.');
    }
    var tiered = d.tiers.length > 1;
    var prevUpTo = 0;
    d.tiers.forEach(function (t, ti) {
      if (tiered && ti < d.tiers.length - 1) {
        if (!drugIsSet(t.upTo)) add('tier', di, ti, 'upTo', 'Enter where this tier ends.');
        else if (!drugIsNum(t.upTo)) add('tier', di, ti, 'upTo', 'Enter a number.');
        else if (t.upTo <= prevUpTo) {
          add('tier', di, ti, 'upTo', ti === 0 ? 'Must be greater than 0.' : 'Must be greater than the previous tier.');
        } else prevUpTo = t.upTo;
      }
      var fields = d.kind === 'exact' ? ['target'] : ['min', 'target', 'max'];
      var bad = {};
      fields.forEach(function (f) {
        var v = t[f];
        if (!drugIsSet(v)) return;
        if (!drugIsNum(v)) { add('tier', di, ti, f, 'Enter a number.'); bad[f] = true; return; }
        if (v < 0) { add('tier', di, ti, f, 'Must be 0 or more.'); bad[f] = true; return; }
        if (v === 0 && f !== 'min') { add('tier', di, ti, f, 'Must be greater than 0.'); bad[f] = true; }
      });
      var ok = function (f) { return fields.indexOf(f) !== -1 && drugIsNum(t[f]) && !bad[f]; };
      if (ok('min') && ok('max') && t.min > t.max) add('tier', di, ti, 'max', 'Max must be ≥ Min.');
      if (ok('min') && ok('target') && t.target < t.min) add('tier', di, ti, 'target', 'Target must be ≥ Min.');
      if (ok('target') && ok('max') && t.target > t.max) add('tier', di, ti, 'target', 'Target must be ≤ Max.');
      if (strict) {
        if (d.kind === 'exact') {
          if (!drugIsSet(t.target)) add('tier', di, ti, 'target', 'Strict mode: enter the exact amount.');
        } else {
          if (!drugIsSet(t.min)) add('tier', di, ti, 'min', 'Strict mode: enter a minimum.');
          if (!drugIsSet(t.max)) add('tier', di, ti, 'max', 'Strict mode: enter a maximum.');
          if (d.measurement !== 'estimated' && !drugIsSet(t.target)) {
            add('tier', di, ti, 'target', 'Strict mode: enter a target.');
          }
        }
      }
    });
  });
  if (!active) add('protocol', -1, -1, 'drugs', 'Add at least one drug.');
  return { ok: issues.length === 0, issues: issues, activeCount: active };
}

// ─── Conversions ─────────────────────────────────────────────────────────────

function drugConvert(table, value, from, to) {
  if (!drugIsNum(value) || !table[from] || !table[to]) return NaN;
  return drugRound(value * table[from] / table[to]);
}

/** Age conversion with 1 wk = 7 d and 1 mo = 30 d (agreed convention). */
function drugConvertAge(value, from, to) { return drugConvert(DRUG_AGE_UNITS, value, from, to); }
function drugConvertWeight(value, from, to) { return drugConvert(DRUG_WEIGHT_UNITS, value, from, to); }
function drugConvertArea(value, from, to) { return drugConvert(DRUG_AREA_UNITS, value, from, to); }

/**
 * What Step 2 must ask for, given the protocol.
 * @param {Object} protocol
 * @returns {{ weight: boolean, age: boolean, ageUnit: string, ageUnits: string[], quantityDrugIds: string[] }}
 */
function drugSubjectNeeds(protocol) {
  var p = drugRealizeDefaults(protocol);
  var out = { weight: false, age: false, ageUnit: DRUG_DEFAULTS.tierUnit.age, ageUnits: [], quantityDrugIds: [] };
  p.drugs.forEach(function (d) {
    if (d.basis === 'weight' || d.tierBy === 'weight') out.weight = true;
    if (d.tierBy === 'age') {
      if (!out.age) out.ageUnit = d.tierUnit;
      out.age = true;
      if (out.ageUnits.indexOf(d.tierUnit) === -1) out.ageUnits.push(d.tierUnit);
    }
    if (d.basis === 'area' || d.basis === 'custom') out.quantityDrugIds.push(d.id);
  });
  return out;
}

// ─── Calculation ─────────────────────────────────────────────────────────────

/**
 * Planned amounts for one (realized) drug and one animal.
 *
 * @param {Object} drug
 * @param {{ weight?: *, weightUnit?: string, age?: *, ageUnit?: string, quantity?: *, quantityUnit?: string }} subject
 * @returns {{
 *   status: 'ok'|'missing'|'invalid', missing: string[],
 *   tierIndex: number, tierLabel: string, ageInTierUnit: (number|string),
 *   multiplier: number, quantity: (number|string), quantityUnit: string,
 *   min: (number|null), target: (number|null), max: (number|null),
 *   unit: string, approx: boolean, doseUnit: string
 * }}
 */
function drugCalculate(drug, subject) {
  var d = drugEffectiveDrug(drug);
  var s = subject || {};
  var out = {
    status: 'ok', missing: [], tierIndex: 0, tierLabel: '', ageInTierUnit: '',
    multiplier: NaN, quantity: '', quantityUnit: '',
    min: null, target: null, max: null,
    unit: d.amountUnit, approx: d.measurement === 'estimated', doseUnit: drugDoseUnitLabel(d),
  };
  var weight = drugNum(s.weight);
  var weightUnit = drugOneOf(s.weightUnit, Object.keys(DRUG_WEIGHT_UNITS), DRUG_DEFAULTS.entryWeightUnit);
  var needsWeight = d.basis === 'weight' || d.tierBy === 'weight';
  if (needsWeight) {
    if (!drugIsSet(weight)) out.missing.push('weight');
    else if (!drugIsNum(weight) || weight <= 0) out.status = 'invalid';
  }
  // Tier
  if (d.tierBy) {
    var attrValue = NaN;
    if (d.tierBy === 'age') {
      var age = drugNum(s.age);
      var ageUnit = drugOneOf(s.ageUnit, Object.keys(DRUG_AGE_UNITS), d.tierUnit);
      if (!drugIsSet(age)) out.missing.push('age');
      else if (!drugIsNum(age) || age < 0) out.status = 'invalid';
      else {
        attrValue = drugConvertAge(age, ageUnit, d.tierUnit);
        out.ageInTierUnit = attrValue;
      }
    } else if (drugIsNum(weight) && weight > 0) {
      attrValue = drugConvertWeight(weight, weightUnit, d.tierUnit);
    }
    if (Number.isFinite(attrValue)) {
      var idx = d.tiers.length - 1;
      for (var i = 0; i < d.tiers.length - 1; i++) {
        if (drugIsNum(d.tiers[i].upTo) && attrValue < d.tiers[i].upTo) { idx = i; break; }
      }
      out.tierIndex = idx;
      out.tierLabel = drugTierLabel(d, idx);
    }
  }
  // Multiplier
  if (d.basis === 'fixed') out.multiplier = 1;
  else if (d.basis === 'weight') {
    if (drugIsNum(weight) && weight > 0) out.multiplier = drugConvertWeight(weight, weightUnit, d.perUnit);
  } else {
    var q = drugNum(s.quantity);
    out.quantity = q;
    if (d.basis === 'area') {
      var qUnit = drugOneOf(s.quantityUnit, Object.keys(DRUG_AREA_UNITS), d.perUnit);
      out.quantityUnit = qUnit;
      if (!drugIsSet(q)) out.missing.push('quantity');
      else if (!drugIsNum(q) || q <= 0) out.status = 'invalid';
      else out.multiplier = drugConvertArea(q, qUnit, d.perUnit);
    } else {
      out.quantityUnit = d.perUnit;
      if (!drugIsSet(q)) out.missing.push('quantity');
      else if (!drugIsNum(q) || q <= 0) out.status = 'invalid';
      else out.multiplier = q;
    }
  }
  if (out.status === 'invalid') return out;
  if (out.missing.length) { out.status = 'missing'; return out; }
  var tier = d.tiers[out.tierIndex] || drugBlankTier();
  var m = out.multiplier;
  function amt(v) { return drugIsNum(v) && Number.isFinite(m) ? drugRound(v * m) : null; }
  out.target = amt(tier.target);
  if (d.kind === 'range') {
    out.min = amt(tier.min);
    out.max = amt(tier.max);
  }
  return out;
}

/**
 * Check an actual amount against planned amounts.
 * - Range: below Min or above Max → violation.
 * - Exact, precise: outside ± tolerance of Target → violation.
 * - Exact, estimated: no bound to check.
 * - Any precise drug with a Target, not already in violation: more than
 *   ± tolerance away from the Target → warning (never blocks, no override).
 * `checked` tells whether any limit (Min, Max or an Exact band) applied.
 *
 * @param {Object} calc         drugCalculate() result (status 'ok')
 * @param {Object} drug         the drug (kind / measurement read from it)
 * @param {*} actualRaw
 * @param {number} tolerancePct
 * @returns {{ state: 'empty'|'invalid'|'ok'|'violation', value: (number|string), violations: string[],
 *   warnings: string[], checked: boolean, deviationPct: (number|null) }}
 */
function drugCheckActual(calc, drug, actualRaw, tolerancePct) {
  var d = drugEffectiveDrug(drug);
  var v = drugNum(actualRaw);
  var out = { state: 'ok', value: v, violations: [], warnings: [], checked: false, deviationPct: null };
  if (!drugIsSet(v)) { out.state = 'empty'; return out; }
  if (!drugIsNum(v) || v < 0) { out.state = 'invalid'; return out; }
  if (!calc || calc.status !== 'ok') return out;
  var unit = calc.unit ? ' ' + calc.unit : '';
  if (drugIsNum(calc.target) && calc.target > 0) {
    out.deviationPct = drugRound((v - calc.target) / calc.target * 100);
  }
  var tol = drugIsNum(tolerancePct) ? tolerancePct : DRUG_DEFAULTS.tolerancePct;
  var offTarget = out.deviationPct !== null && Math.abs(out.deviationPct) > tol + 1e-9;
  var devText = out.deviationPct === null ? '' : (out.deviationPct > 0 ? '+' : '') + drugFormatAmount(out.deviationPct) + '%';
  if (d.kind === 'range') {
    out.checked = calc.min !== null || calc.max !== null;
    if (calc.min !== null && v < calc.min - Math.abs(calc.min) * 1e-9) {
      out.violations.push('Below minimum: ' + drugFormatAmount(v) + ' < ' + drugFormatAmount(calc.min) + unit);
    }
    if (calc.max !== null && v > calc.max + Math.abs(calc.max) * 1e-9) {
      out.violations.push('Above maximum: ' + drugFormatAmount(v) + ' > ' + drugFormatAmount(calc.max) + unit);
    }
  } else if (d.measurement === 'precise' && drugIsNum(calc.target) && calc.target > 0) {
    out.checked = true;
    if (offTarget) {
      out.violations.push('Outside ±' + drugFormatAmount(tol) + '% of target ' + drugFormatAmount(calc.target) + unit +
        ' (' + devText + ')');
    }
  }
  if (out.violations.length) out.state = 'violation';
  else if (offTarget && d.measurement === 'precise') {
    out.warnings.push(devText + ' vs target ' + drugFormatAmount(calc.target) + unit + ' (more than ±' + drugFormatAmount(tol) + '%)');
  }
  return out;
}

/**
 * Everything Step 2 needs to render and to decide whether an entry can be
 * logged.
 *
 * @param {{
 *   protocol: Object,           // the draft in the editor
 *   savedFingerprint?: string,  // fingerprint of the library copy ('' when not saved)
 *   operation: { animalId, weight, weightUnit, age, ageUnit, operatorName, operatorId,
 *                quantities: Object<drugId, {value, unit}>, actuals: Object<drugId, *> }
 * }} input
 * @returns {Object}
 */
function drugEvaluateOperation(input) {
  var src = input || {};
  var op = src.operation || {};
  var protocol = drugRealizeDefaults(src.protocol || {});
  var validation = drugValidateProtocol(protocol);
  var fingerprint = drugFingerprint(protocol);
  var saved = !!src.savedFingerprint;
  var dirty = saved && src.savedFingerprint !== fingerprint;
  var needs = drugSubjectNeeds(protocol);
  var issues = [];
  var weight = drugNum(op.weight);
  var age = drugNum(op.age);

  if (!validation.ok) issues.push('Fix the protocol in Step 1 first.');
  else if (!saved) issues.push('Save this protocol in the library before logging.');
  else if (dirty) issues.push('This protocol has unsaved edits. Save it before logging.');
  if (!drugTrim(op.animalId)) issues.push('Enter an animal ID.');
  if (needs.weight && !(drugIsNum(weight) && weight > 0)) issues.push('Enter a positive body weight.');
  if (needs.age && !(drugIsNum(age) && age >= 0)) issues.push('Enter the animal’s age.');

  var quantities = op.quantities && typeof op.quantities === 'object' ? op.quantities : {};
  var actuals = op.actuals && typeof op.actuals === 'object' ? op.actuals : {};
  var results = protocol.drugs.map(function (d) {
    var q = quantities[d.id] || {};
    var calc = drugCalculate(d, {
      weight: op.weight, weightUnit: op.weightUnit, age: op.age, ageUnit: op.ageUnit,
      quantity: q.value, quantityUnit: q.unit,
    });
    var check = drugCheckActual(calc, d, actuals[d.id], protocol.tolerancePct);
    return { drug: d, calc: calc, check: check };
  });

  var given = 0;
  var violations = [];
  var warnings = [];
  results.forEach(function (r) {
    if (r.check.state === 'empty') return;
    if (r.check.state === 'invalid') { issues.push(r.drug.name + ': enter a valid amount given.'); return; }
    given += 1;
    if (r.calc.status === 'missing' && r.calc.missing.indexOf('quantity') !== -1) {
      issues.push(r.drug.name + ': enter the ' + (r.drug.basis === 'area' ? 'area' : r.drug.quantityName || 'quantity') + '.');
    } else if (r.calc.status === 'invalid' && (r.drug.basis === 'area' || r.drug.basis === 'custom')) {
      issues.push(r.drug.name + ': enter a positive ' + (r.drug.basis === 'area' ? 'area' : r.drug.quantityName || 'quantity') + '.');
    }
    r.check.violations.forEach(function (text) {
      violations.push({ drugId: r.drug.id, drugName: r.drug.name, text: text });
    });
    r.check.warnings.forEach(function (text) {
      warnings.push({ drugId: r.drug.id, drugName: r.drug.name, text: text });
    });
  });
  if (!given) issues.push('Enter at least one amount given.');

  return {
    protocol: protocol,
    fingerprint: fingerprint,
    validation: validation,
    saved: saved,
    dirty: dirty,
    needs: needs,
    results: results,
    issues: issues,
    violations: violations,
    warnings: warnings,
    canSave: issues.length === 0,
    needsOverride: violations.length > 0,
  };
}

/**
 * Build one log entry from an evaluation that canSave. Only drugs with an
 * amount given become rows.
 *
 * @param {Object} evaluation   drugEvaluateOperation() result
 * @param {Object} operation    the same operation input
 * @param {{ now: number, tzOffsetMin: number, overrideReason?: string, id?: string }} meta
 * @returns {Object}
 */
function drugBuildEntry(evaluation, operation, meta) {
  var ev = evaluation;
  var op = operation || {};
  var m = meta || {};
  var p = ev.protocol;
  var weight = drugNum(op.weight);
  var weightUnit = drugOneOf(op.weightUnit, Object.keys(DRUG_WEIGHT_UNITS), DRUG_DEFAULTS.entryWeightUnit);
  var age = drugNum(op.age);
  var reason = drugTrim(m.overrideReason);
  var items = [];
  ev.results.forEach(function (r, i) {
    if (r.check.state !== 'ok' && r.check.state !== 'violation') return;
    var d = r.drug;
    var violated = r.check.violations.length > 0;
    items.push({
      order: i + 1,
      drugId: d.id,
      name: d.name,
      route: d.route,
      controlled: !!d.controlled,
      kind: d.kind,
      measurement: d.measurement,
      basis: d.basis,
      quantityName: d.basis === 'custom' ? d.quantityName : (d.basis === 'area' ? 'area' : ''),
      quantityValue: d.basis === 'area' || d.basis === 'custom' ? r.calc.quantity : '',
      quantityUnit: d.basis === 'area' || d.basis === 'custom' ? r.calc.quantityUnit : '',
      doseUnit: drugDoseUnitCsv(d),
      tier: r.calc.tierLabel,
      tierUnit: d.tierUnit,
      ageInTierUnit: d.tierBy === 'age' ? r.calc.ageInTierUnit : '',
      plannedMin: r.calc.min === null ? '' : r.calc.min,
      plannedTarget: r.calc.target === null ? '' : r.calc.target,
      plannedMax: r.calc.max === null ? '' : r.calc.max,
      tolerancePct: d.kind === 'exact' && d.measurement === 'precise' ? p.tolerancePct : '',
      amountUnit: d.amountUnit,
      actual: r.check.value,
      violation: r.check.violations.join('; '),
      override: violated,
      notes: d.notes,
    });
  });
  return {
    id: m.id || drugNewId('e'),
    timestamp: m.now,
    tzOffsetMin: Number.isFinite(m.tzOffsetMin) ? m.tzOffsetMin : 0,
    protocolId: p.id,
    protocolFingerprint: ev.fingerprint,
    protocolName: p.name,
    protocolMode: p.mode,
    iacucId: p.iacucId,
    protocolNotes: p.notes,
    animalId: drugTrim(op.animalId),
    weightEntered: drugIsNum(weight) ? weight : '',
    weightUnit: drugIsNum(weight) ? weightUnit : '',
    weightG: drugIsNum(weight) ? drugConvertWeight(weight, weightUnit, 'g') : '',
    ageEntered: drugIsNum(age) ? age : '',
    ageUnit: drugIsNum(age) ? drugOneOf(op.ageUnit, Object.keys(DRUG_AGE_UNITS), DRUG_DEFAULTS.tierUnit.age) : '',
    operatorName: drugTrim(op.operatorName),
    operatorId: drugTrim(op.operatorId),
    override: items.some(function (it) { return it.override; }),
    overrideReason: items.some(function (it) { return it.override; }) ? reason : '',
    exportedAt: null,
    items: items,
  };
}

// ─── Fingerprint ─────────────────────────────────────────────────────────────

/** Protocol content without ids (ids are random; content decides identity). */
function drugProtocolContent(protocol) {
  var p = drugRealizeDefaults(protocol);
  return {
    name: p.name, iacucId: p.iacucId, notes: p.notes, mode: p.mode, tolerancePct: p.tolerancePct,
    drugs: p.drugs.map(function (d) {
      return {
        name: d.name, route: d.route, controlled: d.controlled, notes: d.notes,
        basis: d.basis, perUnit: d.perUnit, quantityName: d.quantityName, amountUnit: d.amountUnit,
        kind: d.kind, measurement: d.measurement, tierBy: d.tierBy, tierUnit: d.tierUnit,
        tiers: d.tiers.map(function (t) { return [t.upTo, t.min, t.target, t.max]; }),
      };
    }),
  };
}

/** cyrb53: small, fast, well-distributed 53-bit string hash. */
function drugHash53(str) {
  var h1 = 0xdeadbeef;
  var h2 = 0x41c6ce57;
  for (var i = 0; i < str.length; i++) {
    var ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  var s = n.toString(16);
  while (s.length < 14) s = '0' + s;
  return s;
}

/**
 * Content fingerprint (14 hex chars). Equal content → equal fingerprint,
 * regardless of ids or of whether defaults were written in.
 */
function drugFingerprint(protocol) {
  return drugHash53(JSON.stringify(drugProtocolContent(protocol)));
}

// ─── Library ─────────────────────────────────────────────────────────────────
// A library record: { protocol, savedAt, lastUsedAt, lockedAt, origin: 'created'|'imported' }

function drugSanitizeRecord(raw) {
  if (!raw || typeof raw !== 'object' || !raw.protocol) return null;
  var protocol = drugRealizeDefaults(raw.protocol);
  if (!protocol.name) return null;
  var num = function (v) { return Number.isFinite(v) ? v : null; };
  return {
    protocol: protocol,
    savedAt: num(raw.savedAt),
    lastUsedAt: num(raw.lastUsedAt),
    lockedAt: num(raw.lockedAt),
    origin: raw.origin === 'imported' ? 'imported' : 'created',
  };
}

function drugSanitizeLibrary(raw) {
  var seen = {};
  return (Array.isArray(raw) ? raw : []).map(drugSanitizeRecord).filter(function (r) {
    if (!r || seen[r.protocol.id]) return false;
    seen[r.protocol.id] = true;
    return true;
  });
}

/** Most recently used (or saved) first. */
function drugSortLibrary(library) {
  return library.slice().sort(function (a, b) {
    var ta = a.lastUsedAt || a.savedAt || 0;
    var tb = b.lastUsedAt || b.savedAt || 0;
    if (tb !== ta) return tb - ta;
    return a.protocol.name.localeCompare(b.protocol.name);
  });
}

function drugLibraryIndex(library, id) {
  for (var i = 0; i < library.length; i++) if (library[i].protocol.id === id) return i;
  return -1;
}

function drugLibraryFindByName(library, name, exceptId) {
  var key = drugTrim(name).toLowerCase();
  for (var i = 0; i < library.length; i++) {
    if (library[i].protocol.id !== exceptId && library[i].protocol.name.toLowerCase() === key) return library[i];
  }
  return null;
}

var DRUG_COPY_SUFFIX_RE = /\s\(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?: \d+)?\)$/;

/**
 * Name for a copy: "<base> (YYYY-MM-DD HH:MM)", unique in the library.
 * An existing date suffix is replaced, not stacked.
 */
function drugCopyName(name, now, library) {
  var base = drugTrim(name).replace(DRUG_COPY_SUFFIX_RE, '') || 'Protocol';
  var stamp = drugLocalStamp(now);
  var candidate = base + ' (' + stamp + ')';
  var n = 2;
  while (library && drugLibraryFindByName(library, candidate)) {
    candidate = base + ' (' + stamp + ' ' + n + ')';
    n += 1;
  }
  return candidate;
}

/**
 * Decide what importing a protocol (file or Workbench) does to the library.
 *
 * - Same id, same content → 'unchanged' (marked used).
 * - Same id, different content: locked → 'added-copy'; unlocked → 'confirm-replace'.
 * - New id but identical content to a library protocol → 'unchanged' (that one).
 * - New id, name taken → 'added-copy'; otherwise 'added'.
 *
 * @param {Array} library
 * @param {Object} protocol
 * @param {number} now
 * @returns {{ action: string, protocol: Object, targetId: string }}
 *   protocol: the realized protocol to store (copies get a new id + name)
 */
function drugPlanImport(library, protocol, now) {
  var incoming = drugRealizeDefaults(protocol);
  var fp = drugFingerprint(incoming);
  var idx = drugLibraryIndex(library, incoming.id);
  if (idx !== -1) {
    var rec = library[idx];
    if (drugFingerprint(rec.protocol) === fp) return { action: 'unchanged', protocol: rec.protocol, targetId: rec.protocol.id };
    if (rec.lockedAt) {
      var copy = drugCopyProtocol(incoming, now, library);
      return { action: 'added-copy', protocol: copy, targetId: copy.id };
    }
    return { action: 'confirm-replace', protocol: incoming, targetId: incoming.id };
  }
  for (var i = 0; i < library.length; i++) {
    if (drugFingerprint(library[i].protocol) === fp) {
      return { action: 'unchanged', protocol: library[i].protocol, targetId: library[i].protocol.id };
    }
  }
  if (drugLibraryFindByName(library, incoming.name)) {
    var named = drugCopyProtocol(incoming, now, library);
    return { action: 'added-copy', protocol: named, targetId: named.id };
  }
  return { action: 'added', protocol: incoming, targetId: incoming.id };
}

/** A copy with fresh ids and a date-time suffixed name. */
function drugCopyProtocol(protocol, now, library) {
  var p = drugSanitizeProtocol(JSON.parse(JSON.stringify(protocol)));
  p.id = drugNewId('p');
  p.name = drugCopyName(p.name, now, library);
  p.drugs = p.drugs.map(function (d) { d.id = drugNewId('d'); return d; });
  return p;
}

/**
 * Insert or replace a record (by protocol id). Returns a new array.
 * A locked record is never replaced: returns null instead.
 */
function drugLibraryPut(library, protocol, meta) {
  var m = meta || {};
  var realized = drugRealizeDefaults(protocol);
  var out = library.slice();
  var idx = drugLibraryIndex(out, realized.id);
  if (idx !== -1 && out[idx].lockedAt) return null;
  var prev = idx !== -1 ? out[idx] : null;
  var rec = {
    protocol: realized,
    savedAt: m.now,
    lastUsedAt: m.now,
    lockedAt: null,
    origin: m.origin || (prev ? prev.origin : 'created'),
  };
  if (idx === -1) out.push(rec);
  else out[idx] = rec;
  return out;
}

// ─── Log ─────────────────────────────────────────────────────────────────────

function drugSanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items) || !raw.items.length) return null;
  if (!Number.isFinite(raw.timestamp)) return null;
  return raw;
}

function drugSanitizeLog(raw) {
  return (Array.isArray(raw) ? raw : []).map(drugSanitizeEntry).filter(Boolean);
}

function drugCountUnexported(entries) {
  return (entries || []).filter(function (e) { return !e.exportedAt; }).length;
}

/** Entries of one protocol id, or all when id is '' / '*'. */
function drugFilterLog(entries, protocolId) {
  if (!protocolId || protocolId === '*') return (entries || []).slice();
  return (entries || []).filter(function (e) { return e.protocolId === protocolId; });
}

function drugBool(v) { return v ? 'true' : 'false'; }

function drugCsvNum(v) {
  return drugIsNum(v) ? drugRound(v) : '';
}

/** One CSV row per drug per animal, in DRUG_LOG_CSV_HEADER order. */
function drugBuildLogCsvRows(entries) {
  var rows = [];
  (entries || []).slice().sort(function (a, b) { return a.timestamp - b.timestamp; }).forEach(function (e) {
    e.items.forEach(function (it) {
      rows.push([
        e.id,
        drugIsoWithOffset(e.timestamp, e.tzOffsetMin),
        e.protocolId,
        e.protocolFingerprint,
        e.protocolName,
        e.protocolMode,
        e.iacucId || '',
        e.animalId,
        drugCsvNum(e.weightEntered),
        e.weightUnit || '',
        drugCsvNum(e.weightG),
        drugCsvNum(e.ageEntered),
        e.ageUnit || '',
        drugCsvNum(it.ageInTierUnit),
        it.tier ? it.tierUnit : '',
        e.operatorName || '',
        e.operatorId || '',
        it.order,
        it.name,
        it.route || '',
        drugBool(it.controlled),
        it.kind,
        it.measurement,
        it.basis,
        it.quantityName || '',
        drugCsvNum(it.quantityValue),
        it.quantityUnit || '',
        it.doseUnit,
        it.tier || '',
        drugCsvNum(it.plannedMin),
        drugCsvNum(it.plannedTarget),
        drugCsvNum(it.plannedMax),
        drugCsvNum(it.tolerancePct),
        it.amountUnit,
        drugCsvNum(it.actual),
        it.violation || '',
        drugBool(it.override),
        it.override ? (e.overrideReason || '') : '',
        e.protocolNotes || '',
        it.notes || '',
      ]);
    });
  });
  return rows;
}

function drugCsvFallback(rows) {
  return rows.map(function (r) {
    return r.map(function (c) {
      var s = drugStr(c);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',');
  }).join('\r\n');
}

/**
 * Full CSV text with a UTF-8 BOM (Excel opens µ/² correctly), CRLF line
 * ends, and the D-18 formula-injection guard on non-numeric text.
 */
function drugBuildLogCsv(entries) {
  var rows = [DRUG_LOG_CSV_HEADER.slice()].concat(drugBuildLogCsvRows(entries));
  var body = typeof labtoolsToCsv === 'function' ? labtoolsToCsv(rows) : drugCsvFallback(rows);
  return '﻿' + body + '\r\n';
}

function drugLogFilename(protocolName, now) {
  var slug = protocolName ? drugSlug(protocolName) : 'all-protocols';
  return 'drug-dosage-log-' + slug + '-' + drugFileStamp(now) + '.csv';
}

function drugProtocolFilename(name) {
  return 'dose-protocol-' + drugSlug(name) + '.json';
}

/**
 * Multi-line text for a lab notebook, one block per animal.
 */
function drugFormatEntriesNotebook(entries) {
  return (entries || []).slice().sort(function (a, b) { return a.timestamp - b.timestamp; }).map(function (e) {
    var lines = [];
    lines.push(drugLocalStamp(e.timestamp) + ' — ' + e.protocolName + (e.iacucId ? ' (IACUC ' + e.iacucId + ')' : '') +
      ' [' + e.protocolMode + ']');
    var animal = 'Animal ' + e.animalId;
    if (e.weightEntered !== '') animal += ' · ' + drugFormatAmount(e.weightEntered) + ' ' + e.weightUnit;
    if (e.ageEntered !== '') animal += ' · age ' + drugFormatAmount(e.ageEntered) + ' ' + e.ageUnit;
    if (e.operatorName || e.operatorId) {
      animal += ' · operator ' + [e.operatorName, e.operatorId ? '(' + e.operatorId + ')' : ''].filter(Boolean).join(' ');
    }
    lines.push(animal);
    e.items.forEach(function (it) {
      var planned = [];
      if (it.plannedMin !== '') planned.push('min ' + drugFormatAmount(it.plannedMin));
      if (it.plannedTarget !== '') planned.push('target ' + drugFormatAmount(it.plannedTarget));
      if (it.plannedMax !== '') planned.push('max ' + drugFormatAmount(it.plannedMax));
      var line = '  ' + it.order + '. ' + it.name + (it.route ? ' ' + it.route : '') + ': ' +
        (it.measurement === 'estimated' ? '~' : '') + drugFormatAmount(it.actual) + ' ' + it.amountUnit +
        (planned.length ? ' (planned ' + planned.join(', ') + ')' : '') + (it.tier ? ' [' + it.tier + ']' : '');
      if (it.override) line += ' — OVERRIDE: ' + it.violation;
      lines.push(line);
    });
    if (e.override && e.overrideReason) lines.push('  Override reason: ' + e.overrideReason);
    return lines.join('\n');
  }).join('\n\n');
}

// ─── Protocol files (single-item Workbench envelope) ─────────────────────────

/**
 * JSON for one protocol, in the Workbench export envelope so the Workbench
 * drawer's Import accepts it too.
 */
function drugBuildProtocolFile(protocol, now) {
  var p = drugRealizeDefaults(protocol);
  return JSON.stringify({
    version: 1,
    exportedAt: new Date(now).toISOString(),
    items: [{
      id: 'wb-' + p.id,
      type: DRUG_TYPE,
      label: p.name,
      tool: DRUG_TOOL_ID,
      timestamp: now,
      data: p,
      metadata: { drugCount: p.drugs.length, mode: p.mode, fingerprint: drugFingerprint(p) },
    }],
  }, null, 2);
}

/**
 * Read protocols from a file: the envelope above (any number of
 * dose-protocol items) or a bare protocol object.
 * @param {string} text
 * @returns {{ protocols: Object[], error: string }}
 */
function drugParseProtocolFile(text) {
  var data;
  try { data = JSON.parse(drugStr(text).replace(/^﻿/, '')); }
  catch (_) { return { protocols: [], error: 'This file is not valid JSON.' }; }
  var list = [];
  if (data && Array.isArray(data.items)) {
    data.items.forEach(function (it) { if (it && it.type === DRUG_TYPE && it.data) list.push(it.data); });
  } else if (data && Array.isArray(data.drugs)) {
    list.push(data);
  }
  var protocols = list.map(drugSanitizeProtocol).map(drugRealizeDefaults).filter(function (p) { return p.name; });
  if (!protocols.length) return { protocols: [], error: 'No dose protocol found in this file.' };
  return { protocols: protocols, error: '' };
}

// ─── Acknowledgement ─────────────────────────────────────────────────────────

/** True while an acknowledgement given at `ackAt` is still valid at `now`. */
function drugAckValid(ackAt, now) {
  return Number.isFinite(ackAt) && Number.isFinite(now) && ackAt <= now && now - ackAt < DRUG_ACK_TTL_MS;
}
