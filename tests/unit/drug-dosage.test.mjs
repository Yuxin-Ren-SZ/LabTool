/**
 * Unit tests for tools/drug-dosage/drug-core.js (DESIGN-DELIVERY D-22):
 * defaults, strict/regular validation, bases & tiers, age conversion,
 * violations & tolerance, fingerprints, library import rules, log entries,
 * the 40-column CSV, protocol files and the acknowledgement window.
 * Run: node --test tests/unit/drug-dosage.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-calc.js');
for (const f of ['assets/js/labtools-common.js', 'tools/drug-dosage/drug-core.js']) {
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const probe = vm.runInContext('({ DRUG_KEYS, DRUG_LEGACY_KEYS, DRUG_LOG_CSV_HEADER, DRUG_DEFAULTS, DRUG_ACK_TTL_MS })', ctx);
const { DRUG_KEYS, DRUG_LEGACY_KEYS, DRUG_LOG_CSV_HEADER, DRUG_DEFAULTS, DRUG_ACK_TTL_MS } = probe;
const {
  drugBlankProtocol, drugBlankDrug, drugEffectiveDrug, drugRealizeDefaults, drugDefaultedFields,
  drugValidateProtocol, drugCalculate, drugCheckActual, drugEvaluateOperation, drugBuildEntry,
  drugConvertAge, drugTierLabel, drugSubjectNeeds, drugFingerprint, drugPlanImport, drugLibraryPut,
  drugCopyName, drugBuildLogCsv, drugBuildLogCsvRows, drugLogFilename, drugProtocolFilename,
  drugBuildProtocolFile, drugParseProtocolFile, drugAckValid, drugCanonicalRoute,
  drugCanonicalAmountUnit, drugIsoWithOffset, drugFormatEntriesNotebook, drugSummary,
  drugCountUnexported, drugFilterLog, drugDoseUnitLabel, labtoolsParseCsv,
} = ctx;

const plain = (v) => JSON.parse(JSON.stringify(v));

function drug(over = {}) {
  return { ...drugBlankDrug(), name: 'Meloxicam', ...over };
}
function proto(drugs, over = {}) {
  return { ...drugBlankProtocol(), name: 'Mouse analgesia', drugs, ...over };
}
function tier(min, target, max, upTo = '') {
  return { upTo, min, target, max };
}

// ── Storage keys & defaults ──────────────────────────────────────────────────

test('storage keys are namespaced; pre-v2 keys listed for deletion', () => {
  for (const k of Object.values(DRUG_KEYS)) assert.match(k, /^labtools:drug-dosage:[a-z-]+:v\d$/);
  assert.deepEqual(plain(DRUG_LEGACY_KEYS), [
    'labtools:drug-dosage:user-protocols:v1',
    'labtools:drug-dosage:operation-entries:v1',
    'labtools:drug-dosage:last-selected-protocol:v1',
  ]);
});

test('defaults: regular, 10%, per body weight mg/g, mm², range, precise, drops, age in days', () => {
  const eff = drugEffectiveDrug(drugBlankDrug());
  assert.equal(eff.basis, 'weight');
  assert.equal(eff.perUnit, 'g');
  assert.equal(eff.amountUnit, 'mg');
  assert.equal(eff.kind, 'range');
  assert.equal(eff.measurement, 'precise');
  assert.equal(drugEffectiveDrug({ ...drugBlankDrug(), basis: 'area' }).perUnit, 'mm2');
  assert.equal(drugEffectiveDrug({ ...drugBlankDrug(), measurement: 'estimated' }).amountUnit, 'drops');
  const tiered = drugEffectiveDrug({ ...drugBlankDrug(), tiers: [tier('', 1, '', 5), tier('', 2, '')] });
  assert.equal(tiered.tierBy, 'age');
  assert.equal(tiered.tierUnit, 'd');
  assert.equal(DRUG_DEFAULTS.mode, 'regular');
  assert.equal(DRUG_DEFAULTS.tolerancePct, 10);
  assert.equal(DRUG_DEFAULTS.entryWeightUnit, 'g');
});

test('drugRealizeDefaults writes defaults in, drops blank drugs and hidden exact bounds', () => {
  const p = proto([
    drug({ kind: 'exact', tiers: [tier(1, 2, 3)] }),
    drugBlankDrug(),
  ]);
  const r = drugRealizeDefaults(p);
  assert.equal(r.mode, 'regular');
  assert.equal(r.tolerancePct, 10);
  assert.equal(r.drugs.length, 1);
  assert.equal(r.drugs[0].basis, 'weight');
  assert.equal(r.drugs[0].amountUnit, 'mg');
  assert.deepEqual(plain(r.drugs[0].tiers), [{ upTo: '', min: '', target: 2, max: '' }]);
  const flags = drugDefaultedFields(drugBlankDrug());
  assert.equal(flags.basis, true);
  assert.equal(drugDefaultedFields(r.drugs[0]).basis, false);
});

test('route and unit spellings are canonicalised', () => {
  assert.equal(drugCanonicalRoute('sc'), 'SC');
  assert.equal(drugCanonicalRoute('subcutaneous'), 'SC');
  assert.equal(drugCanonicalRoute('ophthalmic'), 'Ophthalmic');
  assert.equal(drugCanonicalRoute('retro-orbital'), 'retro-orbital');
  assert.equal(drugCanonicalAmountUnit('ul'), 'µL');
  assert.equal(drugCanonicalAmountUnit('ML'), 'mL');
  assert.equal(drugCanonicalAmountUnit('mcg'), 'µg');
  assert.equal(drugCanonicalAmountUnit('drop'), 'drops');
  assert.equal(drugCanonicalAmountUnit('pellets'), 'pellets');
});

// ── Validation ───────────────────────────────────────────────────────────────

test('regular mode: only names required; filled values are ordered', () => {
  assert.equal(drugValidateProtocol(proto([drug()])).ok, true, 'name + unit (default) is enough');
  const named = drugValidateProtocol(proto([drug({ name: '' , tiers: [tier(1, '', '')] })], { name: '' }));
  assert.deepEqual(plain(named.issues.map((i) => i.field).sort()), ['name', 'name']);
  const order = drugValidateProtocol(proto([drug({ tiers: [tier(5, 2, 1)] })]));
  assert.equal(order.ok, false);
  assert.ok(order.issues.some((i) => i.field === 'max' && /≥ Min/.test(i.message)));
  assert.ok(order.issues.some((i) => i.field === 'target'));
  const bad = drugValidateProtocol(proto([drug({ tiers: [tier('abc', 0, -1)] })]));
  assert.deepEqual(plain(bad.issues.map((i) => i.field)), ['min', 'target', 'max']);
  assert.equal(drugValidateProtocol(proto([drugBlankDrug()])).issues[0].message, 'Add at least one drug.');
});

test('strict mode: range needs min+max (+target unless estimated); exact needs target', () => {
  const strict = { mode: 'strict' };
  const r1 = drugValidateProtocol(proto([drug({ tiers: [tier('', '', '')] })], strict));
  assert.deepEqual(plain(r1.issues.map((i) => i.field)), ['min', 'max', 'target']);
  assert.equal(drugValidateProtocol(proto([drug({ tiers: [tier(1, 1, 1)] })], strict)).ok, true, 'min = max collapses');
  const est = drug({ measurement: 'estimated', tiers: [tier(1, '', 2)] });
  assert.equal(drugValidateProtocol(proto([est], strict)).ok, true, 'estimated range needs no target');
  const exact = drugValidateProtocol(proto([drug({ kind: 'exact', tiers: [tier(9, '', 9)] })], strict));
  assert.deepEqual(plain(exact.issues.map((i) => i.field)), ['target']);
  assert.equal(drugValidateProtocol(proto([drug({ kind: 'exact', tiers: [tier('', 3, '')] })], strict)).ok, true);
});

test('custom basis needs a quantity name and unit; tolerance 0–100', () => {
  const v = drugValidateProtocol(proto([drug({ basis: 'custom' })]));
  assert.deepEqual(plain(v.issues.map((i) => i.field)), ['quantityName', 'perUnit']);
  assert.equal(drugValidateProtocol(proto([drug()], { tolerancePct: 0 })).ok, true);
  assert.equal(drugValidateProtocol(proto([drug()], { tolerancePct: 150 })).ok, false);
});

test('tiers: thresholds must be positive and increasing', () => {
  const ok = drug({ tierBy: 'age', tierUnit: 'd', tiers: [tier('', 5, '', 150), tier('', 10, '')] });
  assert.equal(drugValidateProtocol(proto([ok])).ok, true);
  const missing = drug({ tiers: [tier('', 5, '', ''), tier('', 10, '')] });
  assert.equal(drugValidateProtocol(proto([missing])).issues[0].field, 'upTo');
  const dec = drug({ tiers: [tier('', 5, '', 150), tier('', 7, '', 100), tier('', 10, '')] });
  assert.match(drugValidateProtocol(proto([dec])).issues[0].message, /previous tier/);
  assert.equal(drugTierLabel(ok, 0), 'age < 150 d');
  assert.equal(drugTierLabel(ok, 1), 'age ≥ 150 d');
  const three = drug({ tierBy: 'weight', tierUnit: 'g', tiers: [tier('', 1, '', 20), tier('', 2, '', 30), tier('', 3, '')] });
  assert.equal(drugTierLabel(three, 1), 'weight 20–30 g');
});

// ── Calculation ──────────────────────────────────────────────────────────────

test('per body weight: value × weight in the per-unit (g/kg conversion)', () => {
  const d = drug({ perUnit: 'kg', tiers: [tier(1, 5, 10)] });
  const c = drugCalculate(d, { weight: 25, weightUnit: 'g' });
  assert.equal(c.status, 'ok');
  assert.equal(c.min, 0.025);
  assert.equal(c.target, 0.125);
  assert.equal(c.max, 0.25);
  assert.equal(drugCalculate(drug({ tiers: [tier('', 10, '')] }), { weight: 30, weightUnit: 'g' }).target, 300);
  assert.equal(drugCalculate(d, {}).status, 'missing');
  assert.equal(drugCalculate(d, { weight: -1 }).status, 'invalid');
  assert.equal(drugDoseUnitLabel(d), 'mg/kg');
});

test('fixed, area (mm²↔cm²) and custom quantity bases', () => {
  const fixed = drug({ basis: 'fixed', amountUnit: 'µL', kind: 'exact', tiers: [tier('', 100, '')] });
  assert.equal(drugCalculate(fixed, {}).target, 100);
  assert.equal(drugDoseUnitLabel(fixed), 'µL per animal');
  const area = drug({ basis: 'area', perUnit: 'mm2', tiers: [tier('', 5, '')] });
  assert.equal(drugCalculate(area, { quantity: 2, quantityUnit: 'cm2' }).target, 1000);
  assert.deepEqual(plain(drugCalculate(area, {}).missing), ['quantity']);
  const custom = drug({ basis: 'custom', quantityName: 'lesion length', perUnit: 'cm', tiers: [tier('', 2, '')] });
  assert.equal(drugCalculate(custom, { quantity: 1.5 }).target, 3);
  assert.equal(drugDoseUnitLabel(custom), 'mg/cm lesion length');
});

test('age tiers pick the tier after converting with 30 d = 1 mo, 7 d = 1 wk', () => {
  assert.equal(drugConvertAge(150, 'd', 'mo'), 5);
  assert.equal(drugConvertAge(2, 'wk', 'd'), 14);
  assert.equal(drugConvertAge(149, 'd', 'mo'), 4.96666666667);
  const d = drug({ basis: 'fixed', kind: 'exact', tierBy: 'age', tierUnit: 'mo', tiers: [tier('', 5, '', 5), tier('', 10, '')] });
  assert.equal(drugCalculate(d, { age: 4, ageUnit: 'mo' }).target, 5);
  const at = drugCalculate(d, { age: 150, ageUnit: 'd' });
  assert.equal(at.target, 10);
  assert.equal(at.ageInTierUnit, 5);
  assert.equal(at.tierLabel, 'age ≥ 5 mo');
  assert.deepEqual(plain(drugCalculate(d, {}).missing), ['age']);
});

test('weight tiers use the entered weight', () => {
  const d = drug({ basis: 'fixed', tierBy: 'weight', tierUnit: 'g', tiers: [tier(1, 2, 3, 20), tier(4, 5, 6)] });
  assert.equal(drugCalculate(d, { weight: 19.9, weightUnit: 'g' }).target, 2);
  assert.equal(drugCalculate(d, { weight: 0.02, weightUnit: 'kg' }).target, 5);
});

test('subject needs follow the protocol', () => {
  const p = proto([
    drug({ basis: 'fixed', tierBy: 'age', tierUnit: 'wk', tiers: [tier('', 1, '', 8), tier('', 2, '')] }),
    drug({ basis: 'area' }),
  ]);
  const n = drugSubjectNeeds(p);
  assert.equal(n.weight, false);
  assert.equal(n.age, true);
  assert.equal(n.ageUnit, 'wk');
  assert.equal(n.quantityDrugIds.length, 1);
});

// ── Violations ───────────────────────────────────────────────────────────────

test('range: below min / above max are violations; inside is ok', () => {
  const d = drug({ perUnit: 'g', tiers: [tier(0.04, 0.05, 0.06)] });
  const c = drugCalculate(d, { weight: 10 });
  assert.equal(drugCheckActual(c, d, '0.5', 10).state, 'ok');
  assert.match(drugCheckActual(c, d, '0.3', 10).violations[0], /^Below minimum: 0\.3 < 0\.4 mg$/);
  assert.match(drugCheckActual(c, d, '0.7', 10).violations[0], /^Above maximum/);
  assert.equal(drugCheckActual(c, d, '', 10).state, 'empty');
  assert.equal(drugCheckActual(c, d, 'x', 10).state, 'invalid');
  assert.equal(drugCheckActual(c, d, '0.6', 10).state, 'ok', 'exactly at max');
});

test('exact precise: outside ± tolerance; tolerance 0 means exact; estimated exact unchecked', () => {
  const d = drug({ kind: 'exact', basis: 'fixed', tiers: [tier('', 100, '')] });
  const c = drugCalculate(d, {});
  assert.equal(drugCheckActual(c, d, 110, 10).state, 'ok');
  const v = drugCheckActual(c, d, 111, 10);
  assert.equal(v.state, 'violation');
  assert.match(v.violations[0], /Outside ±10% of target 100 mg \(\+11%\)/);
  assert.equal(drugCheckActual(c, d, 100.5, 0).state, 'violation');
  assert.equal(drugCheckActual(c, d, 100, 0).state, 'ok');
  const est = drug({ kind: 'exact', basis: 'fixed', measurement: 'estimated', tiers: [tier('', 1, '')] });
  assert.equal(drugCheckActual(drugCalculate(est, {}), est, 5, 10).state, 'ok');
});

test('regular mode still enforces any bound that is filled', () => {
  const d = drug({ basis: 'fixed', tiers: [tier('', '', 2)] });
  assert.equal(drugCheckActual(drugCalculate(d, {}), d, 3, 10).state, 'violation');
});

test('range with only a target: far off target warns (never blocks); no limits → not "checked"', () => {
  // Reported case: regular mode, precise range drug, only Target = 0.5 mg/g, 200 g animal.
  const d = drug({ tiers: [tier('', 0.5, '')] });
  const c = drugCalculate(d, { weight: 200 });
  assert.equal(c.target, 100);
  const far = drugCheckActual(c, d, 1000, 10);
  assert.equal(far.state, 'ok', 'not a violation: no Min/Max set');
  assert.equal(far.checked, false);
  assert.deepEqual(plain(far.warnings), ['+900% vs target 100 mg (more than ±10%)']);
  const near = drugCheckActual(c, d, 105, 10);
  assert.equal(near.warnings.length, 0);
  // With bounds: in range but far from target still warns; outside → violation, no extra warning.
  const b = drug({ tiers: [tier(0.1, 0.5, 2)] });
  const cb = drugCalculate(b, { weight: 200 });
  const inRange = drugCheckActual(cb, b, 300, 10);
  assert.equal(inRange.state, 'ok');
  assert.equal(inRange.checked, true);
  assert.equal(inRange.warnings.length, 1);
  const over = drugCheckActual(cb, b, 500, 10);
  assert.equal(over.state, 'violation');
  assert.equal(over.warnings.length, 0);
  // Estimated drugs never warn.
  const est = drug({ measurement: 'estimated', basis: 'fixed', tiers: [tier('', 1, '')] });
  assert.equal(drugCheckActual(drugCalculate(est, {}), est, 5, 10).warnings.length, 0);
});

test('evaluateOperation collects warnings without requiring an override', () => {
  const p = drugRealizeDefaults(proto([drug({ id: 'd1', tiers: [tier('', 0.5, '')] })], { id: 'pw' }));
  const ev = drugEvaluateOperation({
    protocol: p, savedFingerprint: drugFingerprint(p),
    operation: { animalId: 'R1', weight: 200, weightUnit: 'g', actuals: { d1: 1000 } },
  });
  assert.equal(ev.canSave, true);
  assert.equal(ev.needsOverride, false);
  assert.equal(ev.warnings.length, 1);
});

// ── Operation & entries ──────────────────────────────────────────────────────

function savedProto() {
  return drugRealizeDefaults(proto([
    drug({ id: 'd1', perUnit: 'g', route: 'SC', tiers: [tier(0.04, 0.05, 0.06)] }),
    drug({ id: 'd2', name: 'Saline', basis: 'fixed', amountUnit: 'mL', kind: 'exact', tiers: [tier('', 0.5, '')] }),
  ], { id: 'p1', notes: 'Post-op' }));
}

test('evaluateOperation: save rules (saved, clean, animal id, weight, at least one amount)', () => {
  const p = savedProto();
  const fp = drugFingerprint(p);
  const base = { animalId: 'M1', weight: 25, weightUnit: 'g', actuals: { d1: 1.25 } };
  const ok = drugEvaluateOperation({ protocol: p, savedFingerprint: fp, operation: base });
  assert.equal(ok.canSave, true, ok.issues.join('; '));
  assert.equal(ok.needsOverride, false);
  const unsaved = drugEvaluateOperation({ protocol: p, savedFingerprint: '', operation: base });
  assert.match(unsaved.issues[0], /Save this protocol/);
  const dirty = drugEvaluateOperation({ protocol: { ...p, notes: 'changed' }, savedFingerprint: fp, operation: base });
  assert.equal(dirty.dirty, true);
  const missing = drugEvaluateOperation({ protocol: p, savedFingerprint: fp, operation: { weight: '', actuals: {} } });
  assert.deepEqual(plain(missing.issues), ['Enter an animal ID.', 'Enter a positive body weight.', 'Enter at least one amount given.']);
  const viol = drugEvaluateOperation({ protocol: p, savedFingerprint: fp, operation: { ...base, actuals: { d1: 2, d2: 0.9 } } });
  assert.equal(viol.canSave, true);
  assert.equal(viol.needsOverride, true);
  assert.equal(viol.violations.length, 2);
});

test('buildEntry: rows only for drugs given; override flags + reason; snapshot fields', () => {
  const p = savedProto();
  const op = { animalId: 'M1', weight: 25, weightUnit: 'g', operatorName: 'Ana', actuals: { d1: 2 } };
  const ev = drugEvaluateOperation({ protocol: p, savedFingerprint: drugFingerprint(p), operation: op });
  const e = drugBuildEntry(ev, op, { now: Date.UTC(2026, 11, 13, 13, 5), tzOffsetMin: 60, overrideReason: 'Dropped syringe', id: 'e1' });
  assert.equal(e.items.length, 1);
  assert.equal(e.items[0].override, true);
  assert.equal(e.override, true);
  assert.equal(e.overrideReason, 'Dropped syringe');
  assert.equal(e.weightG, 25);
  assert.equal(e.protocolFingerprint, drugFingerprint(p));
  assert.equal(e.exportedAt, null);
  assert.equal(drugIsoWithOffset(e.timestamp, e.tzOffsetMin), '2026-12-13T14:05:00+01:00');
  assert.equal(drugIsoWithOffset(Date.UTC(2026, 0, 1, 3, 0), -300), '2025-12-31T22:00:00-05:00');
});

// ── Fingerprints & library ───────────────────────────────────────────────────

test('fingerprint ignores ids and unrealized defaults; changes with content', () => {
  const a = proto([drug({ tiers: [tier(1, 2, 3)] })]);
  const b = { ...plain(a), id: 'other', drugs: a.drugs.map((d) => ({ ...d, id: 'x' })) };
  assert.equal(drugFingerprint(a), drugFingerprint(b));
  assert.equal(drugFingerprint(a), drugFingerprint(drugRealizeDefaults(a)));
  assert.notEqual(drugFingerprint(a), drugFingerprint({ ...a, notes: 'x' }));
  assert.match(drugFingerprint(a), /^[0-9a-f]{14}$/);
});

test('copy names use a local date-time suffix, replaced not stacked, unique', () => {
  const now = new Date(2026, 11, 13, 14, 5).getTime();
  assert.equal(drugCopyName('Analgesia', now, []), 'Analgesia (2026-12-13 14:05)');
  assert.equal(drugCopyName('Analgesia (2026-01-02 09:00)', now, []), 'Analgesia (2026-12-13 14:05)');
  const lib = [{ protocol: { id: 'a', name: 'Analgesia (2026-12-13 14:05)' } }];
  assert.equal(drugCopyName('Analgesia', now, lib), 'Analgesia (2026-12-13 14:05 2)');
});

test('import plan: unchanged / confirm-replace / added-copy (locked or name taken) / added', () => {
  const now = new Date(2026, 11, 13, 14, 5).getTime();
  const p = savedProto();
  let lib = drugLibraryPut([], p, { now });
  assert.equal(drugPlanImport(lib, p, now).action, 'unchanged');
  const edited = { ...p, notes: 'new' };
  assert.equal(drugPlanImport(lib, edited, now).action, 'confirm-replace');
  lib[0] = { ...lib[0], lockedAt: now };
  const copy = drugPlanImport(lib, edited, now);
  assert.equal(copy.action, 'added-copy');
  assert.notEqual(copy.protocol.id, p.id);
  assert.equal(copy.protocol.name, 'Mouse analgesia (2026-12-13 14:05)');
  assert.equal(drugPlanImport(lib, { ...p, id: 'other' }, now).action, 'unchanged', 'same content, other id');
  assert.equal(drugPlanImport(lib, { ...edited, id: 'other' }, now).action, 'added-copy', 'name taken');
  assert.equal(drugPlanImport(lib, { ...edited, id: 'other', name: 'Fresh' }, now).action, 'added');
  assert.equal(drugLibraryPut(lib, edited, { now }), null, 'locked records are never replaced');
});

// ── CSV, files, notebook ─────────────────────────────────────────────────────

test('CSV: BOM, 40 columns, one row per drug per animal, D-18 guard, filenames', () => {
  assert.equal(DRUG_LOG_CSV_HEADER.length, 40);
  const p = savedProto();
  const op = { animalId: '=HYPERLINK("x")', weight: 25, weightUnit: 'g', actuals: { d1: 1.25, d2: 0.5 } };
  const ev = drugEvaluateOperation({ protocol: p, savedFingerprint: drugFingerprint(p), operation: op });
  const e = drugBuildEntry(ev, op, { now: Date.UTC(2026, 11, 13), tzOffsetMin: 0 });
  const csv = drugBuildLogCsv([e]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const rows = labtoolsParseCsv(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(plain(rows[0]), plain(DRUG_LOG_CSV_HEADER));
  rows.forEach((r) => assert.equal(r.length, 40));
  const col = (name) => rows[1][DRUG_LOG_CSV_HEADER.indexOf(name)];
  assert.equal(col('animal_id'), '\'=HYPERLINK("x")');
  assert.equal(col('planned_target'), '1.25');
  assert.equal(col('dose_unit'), 'mg/g');
  assert.equal(col('override'), 'false');
  assert.equal(col('controlled_substance'), 'false');
  assert.equal(rows[2][DRUG_LOG_CSV_HEADER.indexOf('dose_unit')], 'mL/animal');
  assert.equal(rows[2][DRUG_LOG_CSV_HEADER.indexOf('tolerance_pct')], '10');
  assert.equal(drugBuildLogCsvRows([e])[0][1], '2026-12-13T00:00:00+00:00');
  const now = new Date(2026, 11, 13, 14, 5).getTime();
  assert.equal(drugLogFilename('Mouse post-op', now), 'drug-dosage-log-mouse-post-op-20261213-1405.csv');
  assert.equal(drugLogFilename('', now), 'drug-dosage-log-all-protocols-20261213-1405.csv');
  assert.equal(drugProtocolFilename('Mouse post-op'), 'dose-protocol-mouse-post-op.json');
});

test('protocol file round-trips through the Workbench envelope', () => {
  const p = savedProto();
  const text = drugBuildProtocolFile(p, Date.UTC(2026, 11, 13));
  const env = JSON.parse(text);
  assert.equal(env.items.length, 1);
  assert.equal(env.items[0].type, 'dose-protocol');
  const back = drugParseProtocolFile(text);
  assert.equal(back.error, '');
  assert.equal(drugFingerprint(back.protocols[0]), drugFingerprint(p));
  assert.equal(back.protocols[0].id, 'p1');
  assert.equal(drugParseProtocolFile('{').error, 'This file is not valid JSON.');
  assert.equal(drugParseProtocolFile('{"items":[]}').error, 'No dose protocol found in this file.');
  assert.equal(drugParseProtocolFile(JSON.stringify(p)).protocols.length, 1, 'bare protocol accepted');
});

test('notebook text, summaries, unexported count and log filter', () => {
  const p = savedProto();
  const op = { animalId: 'M1', weight: 25, weightUnit: 'g', actuals: { d1: 2 } };
  const ev = drugEvaluateOperation({ protocol: p, savedFingerprint: drugFingerprint(p), operation: op });
  const e = drugBuildEntry(ev, op, { now: Date.now(), tzOffsetMin: 0, overrideReason: 'Re-dose' });
  const text = drugFormatEntriesNotebook([e]);
  assert.match(text, /Animal M1 · 25 g/);
  assert.match(text, /OVERRIDE: Above maximum/);
  assert.match(text, /Override reason: Re-dose/);
  assert.equal(drugSummary(p.drugs[0]), '0.04–0.06 mg/g · target 0.05 · SC');
  assert.equal(drugSummary(drug({ measurement: 'estimated', basis: 'fixed', tiers: [tier(1, '', 2)] })), '~1–2 drops per animal');
  assert.equal(drugCountUnexported([e, { ...e, exportedAt: 1 }]), 1);
  assert.equal(drugFilterLog([e], 'p1').length, 1);
  assert.equal(drugFilterLog([e], 'nope').length, 0);
  assert.equal(drugFilterLog([e], '*').length, 1);
});

test('acknowledgement is valid for 2 hours', () => {
  const t = 1_000_000;
  assert.equal(DRUG_ACK_TTL_MS, 7_200_000);
  assert.equal(drugAckValid(t, t + 7_199_999), true);
  assert.equal(drugAckValid(t, t + 7_200_000), false);
  assert.equal(drugAckValid(null, t), false);
  assert.equal(drugAckValid(t + 5, t), false, 'future timestamps are not trusted');
});
