/**
 * Drug Dosage Calculator — pure core (drug-core.js)
 * =================================================
 * No DOM. Loads in node:vm for unit tests (tests/unit/drug-dosage.test.mjs).
 * Depends on labtools-calc.js (convertBodyWeight, calcDoseFromBodyWeight) and
 * labtools-common.js (labtoolsParseNumber, labtoolsToCsv, labtoolsSlugify,
 * labtoolsFormatTimestamp).
 *
 * Contracts preserved (DESIGN-DELIVERY §6.4 & D-15):
 *   - 3 localStorage keys (user-protocols, operation-entries, last-selected-protocol)
 *   - protocol-config.js format
 *   - 20-column log CSV order and `drug-dosage-log-<slug>.csv` file name
 *   - D-15 safety gate (`drugIsReviewAllowed`)
 *   - D-18 CSV formula-injection guard via `labtoolsToCsv`
 */

var DRUG_STORAGE_KEY = 'labtools:drug-dosage:user-protocols:v1';
var DRUG_ENTRY_STORAGE_KEY = 'labtools:drug-dosage:operation-entries:v1';
var DRUG_LAST_SELECTED_KEY = 'labtools:drug-dosage:last-selected-protocol:v1';
var DRUG_DEFAULT_CONFIG_PATH = 'tools/drug-dosage/protocol-config.js';

var DRUG_BUILTIN_AMOUNT_UNITS = ['g', 'mg', 'ug', 'ng', 'L', 'mL', 'uL', 'U', 'IU'];
var DRUG_WEIGHT_UNITS = ['g', 'kg'];

/** Exact 20-column log CSV header order (contract). */
var DRUG_LOG_CSV_HEADER = [
  'timestamp',
  'protocol_name',
  'iacuc_protocol_id',
  'animal_id',
  'animal_weight_entered',
  'animal_weight_unit',
  'animal_weight_g',
  'operator_name',
  'operator_id',
  'drug_name',
  'administration_route',
  'controlled_substance',
  'planned_min_amount',
  'planned_exact_amount',
  'planned_max_amount',
  'actual_amount_given',
  'amount_unit',
  'dose_weight_unit',
  'protocol_notes',
  'drug_notes',
];

// ─── D-15 Safety gate ────────────────────────────────────────────────────────

/**
 * Return true ONLY when running on `file:` or localhost (`localhost`,
 * `127.0.0.1`, `::1`, `[::1]`) AND the query string includes `review=1`.
 *
 * @param {{protocol?: string, hostname?: string, search?: string}} loc
 * @returns {boolean}
 */
function drugIsReviewAllowed(loc) {
  if (!loc || typeof loc !== 'object') return false;
  var proto = String(loc.protocol || '').toLowerCase();
  var host = String(loc.hostname || '').toLowerCase();
  var isLocal = proto === 'file:' || host === 'localhost' || host === '127.0.0.1' ||
    host === '::1' || host === '[::1]';
  if (!isLocal) return false;
  var search = String(loc.search || '');
  if (!search) return false;
  try {
    if (typeof URLSearchParams === 'function') {
      return new URLSearchParams(search).get('review') === '1';
    }
  } catch (_) { /* fall through */ }
  return /(?:^\?|&)review=1(?:&|$)/.test(search);
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function drugParseBoolean(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function drugParseNumeric(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  var s = String(value).trim();
  if (!s) return '';
  var n = typeof labtoolsParseNumber === 'function' ? labtoolsParseNumber(s) : Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function drugSanitizeNumeric(value) {
  var n = drugParseNumeric(value);
  return n === '' || !Number.isFinite(n) ? '' : n;
}

function drugSlug(value) {
  if (typeof labtoolsSlugify === 'function') return labtoolsSlugify(value) || 'protocol';
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'protocol';
}

function drugTrimFixed(value, digits) {
  return Number(value).toFixed(digits).replace(/\.?0+$/, '');
}

/**
 * Format a calculated or entered dose/weight amount cleanly (`—` for non-finite).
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

function drugFormatTimestamp(value) {
  if (typeof labtoolsFormatTimestamp === 'function') {
    var d = new Date(value);
    if (!Number.isNaN(d.getTime())) return labtoolsFormatTimestamp(d.getTime());
  }
  var date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  var pad = function (x) { return String(x).padStart(2, '0'); };
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function drugFormatOperator(name, id) {
  var cleanName = String(name || '').trim();
  var cleanId = String(id || '').trim();
  if (cleanName && cleanId) return cleanName + ' (' + cleanId + ')';
  if (cleanName) return cleanName;
  if (cleanId) return cleanId;
  return '';
}

// ─── Protocol & entry sanitisation / normalisation ───────────────────────────

function drugIsRowBlank(drug) {
  if (!drug || typeof drug !== 'object') return true;
  return !String(drug.name || '').trim() &&
    !String(drug.administrationRoute || '').trim() &&
    !drug.controlledSubstance &&
    !String(drug.notes || '').trim() &&
    (drug.minDose === '' || drug.minDose === null || drug.minDose === undefined) &&
    (drug.exactDose === '' || drug.exactDose === null || drug.exactDose === undefined) &&
    (drug.maxDose === '' || drug.maxDose === null || drug.maxDose === undefined);
}

function drugSanitizeDrug(drug, origin, index) {
  if (!drug || typeof drug !== 'object') return null;
  var amountUnit = drug.amountUnit !== null && drug.amountUnit !== undefined ? String(drug.amountUnit).trim() : '';
  var weightUnit = DRUG_WEIGHT_UNITS.indexOf(drug.weightUnit) !== -1 ? drug.weightUnit : 'g';
  var route = drug.administrationRoute !== null && drug.administrationRoute !== undefined
    ? String(drug.administrationRoute).trim()
    : (drug.route !== null && drug.route !== undefined ? String(drug.route).trim() : '');
  return {
    id: drug.id !== null && drug.id !== undefined && drug.id !== '' ? String(drug.id) : (origin || 'user') + '-drug-' + ((index || 0) + 1),
    name: drug.name !== null && drug.name !== undefined ? String(drug.name).trim() : '',
    administrationRoute: route,
    controlledSubstance: drugParseBoolean(drug.controlledSubstance),
    notes: drug.notes !== null && drug.notes !== undefined ? String(drug.notes).trim() : '',
    minDose: drugSanitizeNumeric(drug.minDose),
    exactDose: drugSanitizeNumeric(drug.exactDose),
    maxDose: drugSanitizeNumeric(drug.maxDose),
    amountUnit: amountUnit || 'mg',
    weightUnit: weightUnit,
  };
}

function drugSanitizeProtocol(protocol, origin, index) {
  if (!protocol || typeof protocol !== 'object') return null;
  var orig = origin || protocol._origin || 'user';
  var rawDrugs = Array.isArray(protocol.drugs) ? protocol.drugs : [];
  return {
    id: protocol.id !== null && protocol.id !== undefined && protocol.id !== ''
      ? String(protocol.id)
      : orig + '-protocol-' + ((index || 0) + 1),
    name: protocol.name !== null && protocol.name !== undefined ? String(protocol.name).trim() : '',
    iacucProtocolId: protocol.iacucProtocolId !== null && protocol.iacucProtocolId !== undefined
      ? String(protocol.iacucProtocolId).trim()
      : (protocol.iacucId !== null && protocol.iacucId !== undefined ? String(protocol.iacucId).trim() : ''),
    notes: protocol.notes !== null && protocol.notes !== undefined ? String(protocol.notes).trim() : '',
    drugs: rawDrugs.map(function (d, i) { return drugSanitizeDrug(d, orig, i); }).filter(Boolean),
    _origin: orig,
  };
}

function drugSanitizeProtocolList(protocols, origin) {
  return (Array.isArray(protocols) ? protocols : [])
    .map(function (p, i) { return drugSanitizeProtocol(p, origin, i); })
    .filter(Boolean);
}

function drugSanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    id: entry.id !== null && entry.id !== undefined && entry.id !== ''
      ? String(entry.id)
      : 'entry-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    timestamp: entry.timestamp !== null && entry.timestamp !== undefined ? String(entry.timestamp) : new Date().toISOString(),
    protocolStorageKey: entry.protocolStorageKey !== null && entry.protocolStorageKey !== undefined ? String(entry.protocolStorageKey) : '',
    protocolOrigin: entry.protocolOrigin !== null && entry.protocolOrigin !== undefined ? String(entry.protocolOrigin) : '',
    protocolId: entry.protocolId !== null && entry.protocolId !== undefined ? String(entry.protocolId) : '',
    protocolName: entry.protocolName !== null && entry.protocolName !== undefined ? String(entry.protocolName).trim() : '',
    iacucProtocolId: entry.iacucProtocolId !== null && entry.iacucProtocolId !== undefined ? String(entry.iacucProtocolId).trim() : '',
    animalId: entry.animalId !== null && entry.animalId !== undefined ? String(entry.animalId).trim() : '',
    animalWeight: drugSanitizeNumeric(entry.animalWeight),
    animalWeightUnit: DRUG_WEIGHT_UNITS.indexOf(entry.animalWeightUnit) !== -1 ? entry.animalWeightUnit : 'g',
    animalWeightGrams: drugSanitizeNumeric(entry.animalWeightGrams),
    operatorName: entry.operatorName !== null && entry.operatorName !== undefined ? String(entry.operatorName).trim() : '',
    operatorId: entry.operatorId !== null && entry.operatorId !== undefined ? String(entry.operatorId).trim() : '',
    drugId: entry.drugId !== null && entry.drugId !== undefined ? String(entry.drugId) : '',
    drugName: entry.drugName !== null && entry.drugName !== undefined ? String(entry.drugName).trim() : '',
    administrationRoute: entry.administrationRoute !== null && entry.administrationRoute !== undefined ? String(entry.administrationRoute).trim() : '',
    controlledSubstance: drugParseBoolean(entry.controlledSubstance),
    plannedMinAmount: drugSanitizeNumeric(entry.plannedMinAmount),
    plannedExactAmount: drugSanitizeNumeric(entry.plannedExactAmount),
    plannedMaxAmount: drugSanitizeNumeric(entry.plannedMaxAmount),
    actualAmountGiven: drugSanitizeNumeric(entry.actualAmountGiven),
    amountUnit: entry.amountUnit !== null && entry.amountUnit !== undefined ? String(entry.amountUnit).trim() : '',
    doseWeightUnit: DRUG_WEIGHT_UNITS.indexOf(entry.doseWeightUnit) !== -1 ? entry.doseWeightUnit : 'g',
    protocolNotes: entry.protocolNotes !== null && entry.protocolNotes !== undefined ? String(entry.protocolNotes).trim() : '',
    drugNotes: entry.drugNotes !== null && entry.drugNotes !== undefined ? String(entry.drugNotes).trim() : '',
  };
}

function drugNormalizeDrug(drug, index) {
  var out = {
    id: drug.id || 'drug-' + drugSlug(drug.name || 'row-' + ((index || 0) + 1)),
    name: String(drug.name || '').trim(),
    amountUnit: String(drug.amountUnit || '').trim(),
    weightUnit: DRUG_WEIGHT_UNITS.indexOf(drug.weightUnit) !== -1 ? drug.weightUnit : 'g',
    controlledSubstance: !!drug.controlledSubstance,
  };
  var minN = drugParseNumeric(drug.minDose);
  var exactN = drugParseNumeric(drug.exactDose);
  var maxN = drugParseNumeric(drug.maxDose);
  if (minN !== '' && Number.isFinite(minN)) out.minDose = minN;
  if (exactN !== '' && Number.isFinite(exactN)) out.exactDose = exactN;
  if (maxN !== '' && Number.isFinite(maxN)) out.maxDose = maxN;
  var route = String(drug.administrationRoute || '').trim();
  if (route) out.administrationRoute = route;
  var notes = String(drug.notes || '').trim();
  if (notes) out.notes = notes;
  return out;
}

function drugNormalizeProtocol(protocol) {
  var p = protocol || {};
  var nonBlank = (Array.isArray(p.drugs) ? p.drugs : []).filter(function (d) { return !drugIsRowBlank(d); });
  var out = {
    id: p.id || 'custom-' + drugSlug(p.name || 'protocol'),
    name: String(p.name || '').trim(),
    drugs: nonBlank.map(function (d, i) { return drugNormalizeDrug(d, i); }),
  };
  var iacuc = String(p.iacucProtocolId || '').trim();
  if (iacuc) out.iacucProtocolId = iacuc;
  var notes = String(p.notes || '').trim();
  if (notes) out.notes = notes;
  return out;
}

/**
 * Canonical content signature of a protocol (ignoring internal ids / rowIds / blank rows).
 * Used to detect unsaved edits to a saved or built-in protocol for audit integrity.
 * @param {Object} protocol
 * @returns {string}
 */
function drugProtocolSignature(protocol) {
  var p = protocol || {};
  var drugs = (Array.isArray(p.drugs) ? p.drugs : [])
    .filter(function (d) { return !drugIsRowBlank(d); })
    .map(function (d) {
      var minN = drugParseNumeric(d.minDose);
      var exactN = drugParseNumeric(d.exactDose);
      var maxN = drugParseNumeric(d.maxDose);
      return [
        String(d.name || '').trim(),
        String(d.administrationRoute || '').trim(),
        !!d.controlledSubstance,
        minN === '' ? '' : (Number.isFinite(minN) ? minN : String(d.minDose)),
        exactN === '' ? '' : (Number.isFinite(exactN) ? exactN : String(d.exactDose)),
        maxN === '' ? '' : (Number.isFinite(maxN) ? maxN : String(d.maxDose)),
        String(d.amountUnit || '').trim(),
        String(d.weightUnit || 'g'),
        String(d.notes || '').trim(),
      ];
    });
  return JSON.stringify([
    String(p.name || '').trim(),
    String(p.iacucProtocolId || '').trim(),
    String(p.notes || '').trim(),
    drugs,
  ]);
}

/**
 * True when the draft diverges from its saved source protocol.
 * @param {Object} draft
 * @param {Object|null} saved
 * @returns {boolean}
 */
function drugIsProtocolDirty(draft, saved) {
  if (!saved) return false;
  return drugProtocolSignature(draft) !== drugProtocolSignature(saved);
}

function drugStorageKeyForProtocol(protocol) {
  if (!protocol || !protocol.id) return '';
  return (protocol._origin || 'saved') + ':' + protocol.id;
}

// ─── Protocol validation ─────────────────────────────────────────────────────

/**
 * Validate a single drug row. Enforces positive doses and min <= exact <= max.
 * @param {Object} drug
 * @returns {{blank: boolean, errors: Object, messages: Object, issues: string[]}}
 */
function drugValidateRow(drug) {
  var errors = {
    name: false,
    minDose: false,
    exactDose: false,
    maxDose: false,
    unit: false,
  };
  var messages = {};
  var issues = [];
  if (drugIsRowBlank(drug)) return { blank: true, errors: errors, messages: messages, issues: issues };

  var label = String(drug.name || '').trim() || 'Unnamed drug';
  function fail(field, cellMsg, issueMsg) {
    errors[field] = true;
    if (!messages[field]) messages[field] = cellMsg;
    issues.push(issueMsg);
  }

  if (!String(drug.name || '').trim()) {
    fail('name', 'Required', 'Each non-blank drug row needs a drug name.');
  }

  var minVal = drugParseNumeric(drug.minDose);
  var exactVal = drugParseNumeric(drug.exactDose);
  var maxVal = drugParseNumeric(drug.maxDose);
  var hasMin = minVal !== '';
  var hasExact = exactVal !== '';
  var hasMax = maxVal !== '';

  if (!hasMin && !hasExact && !hasMax) {
    fail('exactDose', 'Enter a dose', '"' + label + '" needs at least one of Min, Exact, or Max dose.');
    errors.minDose = true;
    errors.maxDose = true;
  }

  [['minDose', 'min', minVal], ['exactDose', 'exact', exactVal], ['maxDose', 'max', maxVal]].forEach(function (pair) {
    var field = pair[0], word = pair[1], val = pair[2];
    if (val === '') return;
    if (!Number.isFinite(val)) {
      fail(field, 'Enter a number', '"' + label + '" ' + word + ' dose must be a number.');
    } else if (val <= 0) {
      fail(field, 'Must be > 0', '"' + label + '" ' + word + ' dose must be greater than 0.');
    }
  });

  var minOk = Number.isFinite(minVal) && minVal > 0;
  var exactOk = Number.isFinite(exactVal) && exactVal > 0;
  var maxOk = Number.isFinite(maxVal) && maxVal > 0;

  if (minOk && exactOk && minVal > exactVal) {
    fail('minDose', 'Must be ≤ exact', '"' + label + '" must satisfy min ≤ exact.');
    if (!errors.exactDose) { errors.exactDose = true; messages.exactDose = 'Must be ≥ min'; }
  }
  if (exactOk && maxOk && exactVal > maxVal) {
    fail('exactDose', 'Must be ≤ max', '"' + label + '" must satisfy exact ≤ max.');
    if (!errors.maxDose) { errors.maxDose = true; messages.maxDose = 'Must be ≥ exact'; }
  }
  if (minOk && maxOk && minVal > maxVal) {
    fail('minDose', 'Must be ≤ max', '"' + label + '" must satisfy min ≤ max.');
    if (!errors.maxDose) { errors.maxDose = true; messages.maxDose = 'Must be ≥ min'; }
  }

  if (!String(drug.amountUnit || '').trim()) {
    fail('unit', 'Enter an amount unit', '"' + label + '" needs an amount unit.');
  } else if (DRUG_WEIGHT_UNITS.indexOf(drug.weightUnit) === -1) {
    fail('unit', 'Choose g or kg', '"' + label + '" needs a valid body-weight unit (g or kg).');
  }

  return { blank: false, errors: errors, messages: messages, issues: issues };
}

/**
 * Validate an entire protocol draft.
 * @param {Object} protocol
 * @returns {{ok: boolean, protocolNameError: boolean, activeRows: Array, rowStates: Array, rowIssues: string[], issues: string[]}}
 */
function drugValidateProtocol(protocol) {
  var p = protocol || {};
  var drugs = Array.isArray(p.drugs) ? p.drugs : [];
  var rowStates = drugs.map(drugValidateRow);
  var activeRows = [];
  var rowIssues = [];
  rowStates.forEach(function (rs, index) {
    if (rs.blank) return;
    activeRows.push({ rowIndex: index, drug: drugs[index] });
    rs.issues.forEach(function (iss) { rowIssues.push(iss); });
  });
  var protocolNameError = !String(p.name || '').trim();
  var issues = [];
  if (protocolNameError) issues.push('Protocol name is required.');
  if (!activeRows.length) issues.push('Add at least one drug row.');
  rowIssues.forEach(function (iss) { issues.push(iss); });
  return {
    ok: issues.length === 0,
    protocolNameError: protocolNameError,
    activeRows: activeRows,
    rowStates: rowStates,
    rowIssues: rowIssues,
    issues: issues,
  };
}

// ─── Dose calculations & safety guardrails ───────────────────────────────────

/**
 * Calculate min, exact and max amounts for one drug row using labtools-calc.js.
 * @param {Object} drug
 * @param {number} animalWeight
 * @param {string} animalWeightUnit 'g' | 'kg'
 * @returns {{drug: Object, minAmount: (number|''), exactAmount: (number|''), maxAmount: (number|'')}}
 */
function drugCalculateRow(drug, animalWeight, animalWeightUnit) {
  var minD = drugParseNumeric(drug.minDose);
  var exactD = drugParseNumeric(drug.exactDose);
  var maxD = drugParseNumeric(drug.maxDose);
  var calc = function (d) {
    if (d === '' || !Number.isFinite(d) || d <= 0) return '';
    var amt = calcDoseFromBodyWeight(d, drug.weightUnit, animalWeight, animalWeightUnit);
    return Number.isFinite(amt) ? amt : '';
  };
  return {
    drug: drug,
    minAmount: calc(minD),
    exactAmount: calc(exactD),
    maxAmount: calc(maxD),
  };
}

/**
 * Evaluate an actual-amount entry against safety guardrails (D-15):
 *   - BLOCK if non-numeric or < 0
 *   - BLOCK if actual > maxAmount (exceeds maximum dose cap)
 *   - WARN if |actual - exactAmount| / exactAmount > 10%
 *   - WARN if actual < minAmount
 *
 * @param {*} actualRaw
 * @param {{drug: Object, minAmount: (number|''), exactAmount: (number|''), maxAmount: (number|'')}} calcRow
 * @returns {{
 *   empty: boolean,
 *   value: (number|''),
 *   blocked: boolean,
 *   blockCode: (string|null),
 *   blockReason: (string|null),
 *   warnings: Array<{code: string, message: string}>,
 *   deviationPct: (number|null)
 * }}
 */
function drugCheckActualAmount(actualRaw, calcRow) {
  var unit = (calcRow && calcRow.drug && calcRow.drug.amountUnit) || '';
  var name = (calcRow && calcRow.drug && calcRow.drug.name) || 'Drug';
  var parsed = drugParseNumeric(actualRaw);
  if (parsed === '') {
    return { empty: true, value: '', blocked: false, blockCode: null, blockReason: null, warnings: [], deviationPct: null };
  }
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      empty: false,
      value: NaN,
      blocked: true,
      blockCode: 'invalid',
      blockReason: '"' + name + '" actual amount must be 0 or greater.',
      warnings: [],
      deviationPct: null,
    };
  }

  var eps = 1e-12;
  var warnings = [];
  var deviationPct = null;

  if (calcRow && calcRow.exactAmount !== '' && Number.isFinite(calcRow.exactAmount) && calcRow.exactAmount > 0) {
    var rel = (parsed - calcRow.exactAmount) / calcRow.exactAmount;
    deviationPct = rel * 100;
    if (Math.abs(rel) > 0.10 + 1e-9) {
      var dir = rel > 0 ? 'above' : 'below';
      warnings.push({
        code: 'deviation-over-10pct',
        message: Math.abs(deviationPct).toFixed(1) + '% ' + dir + ' planned exact dose (' +
          drugFormatAmount(calcRow.exactAmount) + ' ' + unit + ').',
      });
    }
  }

  if (calcRow && calcRow.minAmount !== '' && Number.isFinite(calcRow.minAmount) && parsed < calcRow.minAmount - eps) {
    warnings.push({
      code: 'below-min',
      message: 'Below planned minimum dose (' + drugFormatAmount(calcRow.minAmount) + ' ' + unit + ').',
    });
  }

  if (calcRow && calcRow.maxAmount !== '' && Number.isFinite(calcRow.maxAmount) && parsed > calcRow.maxAmount + eps) {
    return {
      empty: false,
      value: parsed,
      blocked: true,
      blockCode: 'exceeds-max',
      blockReason: '"' + name + '" actual amount (' + drugFormatAmount(parsed) + ' ' + unit +
        ') exceeds the maximum dose (' + drugFormatAmount(calcRow.maxAmount) + ' ' + unit + '). Logging is blocked.',
      warnings: warnings,
      deviationPct: deviationPct,
    };
  }

  return {
    empty: false,
    value: parsed,
    blocked: false,
    blockCode: null,
    blockReason: null,
    warnings: warnings,
    deviationPct: deviationPct,
  };
}

/**
 * Evaluate Step 2 state: calculations, guardrails, and audit-integrity logging eligibility.
 *
 * Audit-integrity rule:
 *   Entries may ONLY be logged under a saved protocol's key/ID when the draft matches
 *   the saved protocol verbatim (`!isDirty`). If the protocol is unsaved or has unsaved
 *   edits, `auditBlocked` is true and logging under the saved key is prevented.
 *
 * @param {Object} draftProtocol
 * @param {Object|null} savedProtocol  the persisted protocol currently selected (or null)
 * @param {{animalId: string, animalWeight: *, animalWeightUnit: string, operatorName: string, operatorId: string, actualAmounts: Object}} operation
 */
function drugEvaluateOperation(draftProtocol, savedProtocol, operation) {
  var op = operation || {};
  var protoEval = drugValidateProtocol(draftProtocol);
  var isDirty = drugIsProtocolDirty(draftProtocol, savedProtocol);
  var cleanSavedProtocol = savedProtocol && !isDirty ? savedProtocol : null;
  var auditStatus = !savedProtocol ? 'unsaved' : (isDirty ? 'dirty' : (savedProtocol._origin || 'user'));

  var weight = drugParseNumeric(op.animalWeight);
  var weightValid = weight !== '' && Number.isFinite(weight) && weight > 0;
  var weightUnit = DRUG_WEIGHT_UNITS.indexOf(op.animalWeightUnit) !== -1 ? op.animalWeightUnit : 'g';
  var weightInGrams = weightValid ? convertBodyWeight(weight, weightUnit, 'g') : NaN;
  var weightInKg = weightValid ? convertBodyWeight(weight, weightUnit, 'kg') : NaN;
  var canCalculate = protoEval.ok && weightValid;

  var resultRows = canCalculate
    ? protoEval.activeRows.map(function (item) {
      var calc = drugCalculateRow(item.drug, weight, weightUnit);
      calc.rowIndex = item.rowIndex;
      calc.rowId = item.drug.rowId || item.drug.rowKey || String(item.rowIndex);
      return calc;
    })
    : [];

  var actualChecks = {};
  var saveIssues = [];
  var hasBlockedActual = false;
  var entryDrafts = [];
  var protocolSnapshot = drugNormalizeProtocol(draftProtocol);
  var storageKey = cleanSavedProtocol ? drugStorageKeyForProtocol(cleanSavedProtocol) : '';

  if (!protoEval.ok) saveIssues.push(protoEval.issues[0] || 'Fix protocol errors in Step 1.');
  if (!weightValid) saveIssues.push('Enter a positive animal body weight.');
  if (!String(op.animalId || '').trim()) saveIssues.push('Animal ID is required before saving an entry.');

  var actualMap = (op.actualAmounts && typeof op.actualAmounts === 'object') ? op.actualAmounts : {};
  resultRows.forEach(function (row) {
    var raw = actualMap[row.rowId];
    var check = drugCheckActualAmount(raw === undefined ? '' : raw, row);
    actualChecks[row.rowId] = check;
    if (check.empty) return;
    if (check.blocked) {
      hasBlockedActual = true;
      saveIssues.push(check.blockReason);
      return;
    }
    entryDrafts.push({
      protocolStorageKey: storageKey,
      protocolOrigin: cleanSavedProtocol ? cleanSavedProtocol._origin : '',
      protocolId: cleanSavedProtocol ? cleanSavedProtocol.id : '',
      protocolName: protocolSnapshot.name,
      iacucProtocolId: protocolSnapshot.iacucProtocolId || '',
      animalId: String(op.animalId || '').trim(),
      animalWeight: weight,
      animalWeightUnit: weightUnit,
      animalWeightGrams: weightInGrams,
      operatorName: String(op.operatorName || '').trim(),
      operatorId: String(op.operatorId || '').trim(),
      drugId: row.drug.id || '',
      drugName: row.drug.name,
      administrationRoute: row.drug.administrationRoute || '',
      controlledSubstance: !!row.drug.controlledSubstance,
      plannedMinAmount: row.minAmount,
      plannedExactAmount: row.exactAmount,
      plannedMaxAmount: row.maxAmount,
      actualAmountGiven: check.value,
      amountUnit: row.drug.amountUnit,
      doseWeightUnit: row.drug.weightUnit,
      protocolNotes: protocolSnapshot.notes || '',
      drugNotes: row.drug.notes || '',
    });
  });

  if (!entryDrafts.length && !hasBlockedActual) {
    saveIssues.push('Enter at least one actual amount given before saving.');
  }

  var auditBlocked = !cleanSavedProtocol;
  var auditBlockReason = !savedProtocol
    ? 'Save this protocol in this browser before logging entries.'
    : (isDirty
      ? 'This protocol has unsaved edits. Save your changes or save as a new protocol before logging so entries match the saved protocol.'
      : null);

  return {
    protocolEvaluation: protoEval,
    isDirty: isDirty,
    auditStatus: auditStatus,
    auditBlocked: auditBlocked,
    auditBlockReason: auditBlockReason,
    cleanSavedProtocol: cleanSavedProtocol,
    animalWeight: weightValid ? weight : NaN,
    animalWeightUnit: weightUnit,
    weightValid: weightValid,
    weightInGrams: weightInGrams,
    weightInKg: weightInKg,
    canCalculate: canCalculate,
    resultRows: resultRows,
    actualChecks: actualChecks,
    hasBlockedActual: hasBlockedActual,
    saveIssues: saveIssues,
    canSaveEntries: !auditBlocked && saveIssues.length === 0,
    entryDrafts: entryDrafts,
  };
}

// ─── Export & display formatters ─────────────────────────────────────────────

function drugFormatEntryWeight(entry) {
  if (!entry || !(Number(entry.animalWeight) > 0)) return '—';
  return drugFormatAmount(entry.animalWeight) + ' ' + (entry.animalWeightUnit || 'g');
}

function drugFormatPlannedAmount(entry) {
  if (!entry) return '—';
  var unit = entry.amountUnit || '';
  if (entry.plannedExactAmount !== '' && entry.plannedExactAmount !== undefined && entry.plannedExactAmount !== null) {
    return drugFormatAmount(entry.plannedExactAmount) + ' ' + unit;
  }
  if (entry.plannedMinAmount !== '' && entry.plannedMaxAmount !== '') {
    return drugFormatAmount(entry.plannedMinAmount) + '–' + drugFormatAmount(entry.plannedMaxAmount) + ' ' + unit;
  }
  if (entry.plannedMinAmount !== '') return 'min ' + drugFormatAmount(entry.plannedMinAmount) + ' ' + unit;
  if (entry.plannedMaxAmount !== '') return 'max ' + drugFormatAmount(entry.plannedMaxAmount) + ' ' + unit;
  return '—';
}

/**
 * Multi-line lab-notebook text block for one logged administration entry.
 * @param {Object} entry
 * @returns {string}
 */
function drugFormatEntryNotebook(entry) {
  var operator = drugFormatOperator(entry.operatorName, entry.operatorId) || 'not recorded';
  var lines = [
    '[' + drugFormatTimestamp(entry.timestamp) + '] ' + (entry.protocolName || 'Untitled protocol') +
      (entry.iacucProtocolId ? ' (IACUC ' + entry.iacucProtocolId + ')' : ''),
    '  Animal: ' + (entry.animalId || '—') + ' · Weight: ' + drugFormatEntryWeight(entry),
    '  Drug: ' + (entry.drugName || '—') +
      (entry.administrationRoute ? ' (' + entry.administrationRoute + ')' : '') +
      (entry.controlledSubstance ? ' [Controlled]' : ''),
    '  Dose: planned ' + drugFormatPlannedAmount(entry) + ' · actual ' +
      drugFormatAmount(entry.actualAmountGiven) + ' ' + (entry.amountUnit || ''),
    '  Operator: ' + operator,
  ];
  return lines.join('\n');
}

function drugFormatEntriesNotebook(entries) {
  return (Array.isArray(entries) ? entries : []).map(drugFormatEntryNotebook).join('\n\n');
}

/**
 * Build CSV rows in the exact 20-column contract order.
 * @param {Array<Object>} entries
 * @returns {Array<Array<*>>}
 */
function drugBuildLogCsvRows(entries) {
  var rows = [DRUG_LOG_CSV_HEADER.slice()];
  (Array.isArray(entries) ? entries : []).forEach(function (e) {
    rows.push([
      e.timestamp,
      e.protocolName,
      e.iacucProtocolId,
      e.animalId,
      e.animalWeight,
      e.animalWeightUnit,
      e.animalWeightGrams,
      e.operatorName,
      e.operatorId,
      e.drugName,
      e.administrationRoute,
      e.controlledSubstance ? 'Yes' : 'No',
      e.plannedMinAmount,
      e.plannedExactAmount,
      e.plannedMaxAmount,
      e.actualAmountGiven,
      e.amountUnit,
      e.doseWeightUnit,
      e.protocolNotes,
      e.drugNotes,
    ]);
  });
  return rows;
}

/**
 * Build CSV text for log entries using labtoolsToCsv (D-18 formula-injection guard).
 * @param {Array<Object>} entries
 * @returns {string}
 */
function drugBuildLogCsv(entries) {
  return labtoolsToCsv(drugBuildLogCsvRows(entries), { eol: '\n' });
}

function drugLogFilename(protocolName) {
  return 'drug-dosage-log-' + drugSlug(protocolName || 'protocol') + '.csv';
}

// ─── protocol-config.js snippet / export builders (contract) ─────────────────

function _drugIndent(text, spaces) {
  var pad = '';
  for (var i = 0; i < spaces; i++) pad += ' ';
  return text.split('\n').map(function (line) { return pad + line; }).join('\n');
}

function drugBuildDrugSnippet(drug, trailingComma) {
  var lines = ['{'];
  lines.push('  id: ' + JSON.stringify(drug.id) + ',');
  lines.push('  name: ' + JSON.stringify(drug.name) + ',');
  if (drug.administrationRoute) lines.push('  administrationRoute: ' + JSON.stringify(drug.administrationRoute) + ',');
  lines.push('  controlledSubstance: ' + (drug.controlledSubstance ? 'true' : 'false') + ',');
  if (drug.notes) lines.push('  notes: ' + JSON.stringify(drug.notes) + ',');
  if (drug.minDose !== undefined && drug.minDose !== null && drug.minDose !== '') lines.push('  minDose: ' + drug.minDose + ',');
  if (drug.exactDose !== undefined && drug.exactDose !== null && drug.exactDose !== '') lines.push('  exactDose: ' + drug.exactDose + ',');
  if (drug.maxDose !== undefined && drug.maxDose !== null && drug.maxDose !== '') lines.push('  maxDose: ' + drug.maxDose + ',');
  lines.push('  amountUnit: ' + JSON.stringify(drug.amountUnit) + ',');
  lines.push('  weightUnit: ' + JSON.stringify(drug.weightUnit) + ',');
  lines.push('}' + (trailingComma === false ? '' : ','));
  return lines.join('\n');
}

function drugBuildProtocolSnippet(protocol, trailingComma) {
  var p = drugNormalizeProtocol(protocol);
  var lines = ['{'];
  lines.push('  id: ' + JSON.stringify(p.id) + ',');
  lines.push('  name: ' + JSON.stringify(p.name) + ',');
  if (p.iacucProtocolId) lines.push('  iacucProtocolId: ' + JSON.stringify(p.iacucProtocolId) + ',');
  if (p.notes) lines.push('  notes: ' + JSON.stringify(p.notes) + ',');
  lines.push('  drugs: [');
  p.drugs.forEach(function (d, i) {
    lines.push(_drugIndent(drugBuildDrugSnippet(d, i !== p.drugs.length - 1), 4));
  });
  lines.push('  ],');
  lines.push('}' + (trailingComma === false ? '' : ','));
  return lines.join('\n');
}

function drugBuildConfigFileContent(protocols, configPath) {
  var path = configPath || DRUG_DEFAULT_CONFIG_PATH;
  var list = Array.isArray(protocols) ? protocols : [];
  var lines = [
    '\'use strict\';',
    '',
    'window.DRUG_DOSAGE_PROTOCOL_CONFIG_PATH = ' + JSON.stringify(path) + ';',
    '',
    'window.DRUG_DOSAGE_PROTOCOL_CONFIG = {',
    '  version: 1,',
    '  protocols: [',
  ];
  list.forEach(function (p, i) {
    lines.push(_drugIndent(drugBuildProtocolSnippet(p, i !== list.length - 1), 4));
  });
  lines.push('  ],');
  lines.push('};');
  lines.push('');
  return lines.join('\n');
}
