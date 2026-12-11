/**
 * Unit tests for tools/drug-dosage/drug-core.js (D-15 safety gate, validation,
 * dose math, guardrails, audit integrity, notebook & CSV exports).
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

const {
  DRUG_STORAGE_KEY,
  DRUG_ENTRY_STORAGE_KEY,
  DRUG_LAST_SELECTED_KEY,
  DRUG_LOG_CSV_HEADER,
  drugIsReviewAllowed,
  drugValidateRow,
  drugValidateProtocol,
  drugCalculateRow,
  drugCheckActualAmount,
  drugEvaluateOperation,
  drugIsProtocolDirty,
  drugFormatEntriesNotebook,
  drugBuildLogCsv,
  drugLogFilename,
  drugBuildConfigFileContent,
  labtoolsParseCsv,
} = ctx;

// ── D-15 safety gate ─────────────────────────────────────────────────────────

test('D-15 safety gate: allows ONLY ?review=1 on file: or localhost/127.0.0.1/::1', () => {
  // Allowed cases
  assert.equal(drugIsReviewAllowed({ protocol: 'file:', hostname: '', search: '?review=1' }), true);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: 'localhost', search: '?review=1' }), true);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: '127.0.0.1', search: '?foo=bar&review=1' }), true);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: '::1', search: '?review=1' }), true);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: '[::1]', search: '?review=1' }), true);

  // Blocked: missing or wrong query param
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: 'localhost', search: '' }), false);
  assert.equal(drugIsReviewAllowed({ protocol: 'file:', hostname: '', search: '' }), false);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: '127.0.0.1', search: '?review=0' }), false);
  assert.equal(drugIsReviewAllowed({ protocol: 'http:', hostname: '127.0.0.1', search: '?review=true' }), false);

  // Blocked: non-local hosts even WITH ?review=1
  assert.equal(drugIsReviewAllowed({ protocol: 'https:', hostname: 'example.github.io', search: '?review=1' }), false);
  assert.equal(drugIsReviewAllowed({ protocol: 'https:', hostname: 'localhost.evil.com', search: '?review=1' }), false);
  assert.equal(drugIsReviewAllowed({ protocol: 'https:', hostname: '192.168.1.10', search: '?review=1' }), false);
  assert.equal(drugIsReviewAllowed(null), false);
});

// ── Contract constants ───────────────────────────────────────────────────────

test('contract keys and 20-column CSV header are preserved', () => {
  assert.equal(DRUG_STORAGE_KEY, 'labtools:drug-dosage:user-protocols:v1');
  assert.equal(DRUG_ENTRY_STORAGE_KEY, 'labtools:drug-dosage:operation-entries:v1');
  assert.equal(DRUG_LAST_SELECTED_KEY, 'labtools:drug-dosage:last-selected-protocol:v1');
  assert.equal(DRUG_LOG_CSV_HEADER.length, 20);
  assert.equal(DRUG_LOG_CSV_HEADER[0], 'timestamp');
  assert.equal(DRUG_LOG_CSV_HEADER[19], 'drug_notes');
  assert.equal(drugLogFilename('Mouse Post-Op Analgesia'), 'drug-dosage-log-mouse-post-op-analgesia.csv');
});

// ── Protocol validation (min <= exact <= max, positive doses) ────────────────

test('drugValidateRow: enforces positive doses and min <= exact <= max', () => {
  const ok = drugValidateRow({
    name: 'Meloxicam', minDose: 2, exactDose: 5, maxDose: 10, amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(ok.blank, false);
  assert.equal(ok.issues.length, 0);

  // Equal bounds are allowed (min == exact == max)
  const eq = drugValidateRow({
    name: 'Drug', minDose: 5, exactDose: 5, maxDose: 5, amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(eq.issues.length, 0);

  // min > exact fails
  const minGtExact = drugValidateRow({
    name: 'Drug', minDose: 8, exactDose: 5, maxDose: 10, amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(minGtExact.errors.minDose, true);
  assert.equal(minGtExact.errors.exactDose, true);
  assert.ok(minGtExact.issues.some((m) => /min ≤ exact/.test(m)));

  // exact > max fails
  const exactGtMax = drugValidateRow({
    name: 'Drug', minDose: 2, exactDose: 12, maxDose: 10, amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(exactGtMax.errors.exactDose, true);
  assert.equal(exactGtMax.errors.maxDose, true);
  assert.ok(exactGtMax.issues.some((m) => /exact ≤ max/.test(m)));

  // min > max (without exact) fails
  const minGtMax = drugValidateRow({
    name: 'Drug', minDose: 10, exactDose: '', maxDose: 5, amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(minGtMax.errors.minDose, true);
  assert.equal(minGtMax.errors.maxDose, true);

  // 0 or negative dose fails
  const zeroDose = drugValidateRow({
    name: 'Drug', minDose: '', exactDose: 0, maxDose: '', amountUnit: 'mg', weightUnit: 'kg',
  });
  assert.equal(zeroDose.errors.exactDose, true);

  // Blank custom unit fails
  const noUnit = drugValidateRow({
    name: 'Drug', minDose: '', exactDose: 5, maxDose: '', amountUnit: '', weightUnit: 'kg',
  });
  assert.equal(noUnit.errors.unit, true);
});

test('drugValidateProtocol: requires name and at least one non-blank drug', () => {
  const empty = drugValidateProtocol({ name: '', drugs: [{ name: '', minDose: '', exactDose: '', maxDose: '', amountUnit: 'mg', weightUnit: 'g' }] });
  assert.equal(empty.ok, false);
  assert.equal(empty.protocolNameError, true);
  assert.equal(empty.activeRows.length, 0);
});

// ── Dose calculation & D-15 guardrails ───────────────────────────────────────

test('drugCheckActualAmount: blocks > max and warns on >10% deviation from exact', () => {
  const drug = { name: 'Ketamine', minDose: 50, exactDose: 80, maxDose: 100, amountUnit: 'mg', weightUnit: 'kg' };
  // 25 g mouse -> min 1.25 mg, exact 2.0 mg, max 2.5 mg
  const calc = drugCalculateRow(drug, 25, 'g');
  assert.equal(calc.minAmount, 1.25);
  assert.equal(calc.exactAmount, 2);
  assert.equal(calc.maxAmount, 2.5);

  // Within 10% of exact (2.15 mg = +7.5%): clean
  const clean = drugCheckActualAmount('2.15', calc);
  assert.equal(clean.blocked, false);
  assert.equal(clean.warnings.length, 0);

  // Exactly 10% above exact (2.2 mg): not >10%, no warning
  const boundary = drugCheckActualAmount('2.2', calc);
  assert.equal(boundary.blocked, false);
  assert.equal(boundary.warnings.length, 0);

  // >10% above exact but <= max (2.3 mg = +15%): warns, does NOT block
  const warnHigh = drugCheckActualAmount('2.3', calc);
  assert.equal(warnHigh.blocked, false);
  assert.ok(warnHigh.warnings.some((w) => w.code === 'deviation-over-10pct'));

  // At exact max cap (2.5 mg = +25%): warns, does NOT block
  const atMax = drugCheckActualAmount('2.5', calc);
  assert.equal(atMax.blocked, false);
  assert.ok(atMax.warnings.some((w) => w.code === 'deviation-over-10pct'));

  // Above max cap (2.51 mg): BLOCKED
  const overMax = drugCheckActualAmount('2.51', calc);
  assert.equal(overMax.blocked, true);
  assert.equal(overMax.blockCode, 'exceeds-max');
  assert.match(overMax.blockReason, /exceeds the maximum dose/i);

  // Below min (1.0 mg): warns both >10% deviation and below-min, does NOT block
  const belowMin = drugCheckActualAmount('1.0', calc);
  assert.equal(belowMin.blocked, false);
  assert.ok(belowMin.warnings.some((w) => w.code === 'deviation-over-10pct'));
  assert.ok(belowMin.warnings.some((w) => w.code === 'below-min'));

  // Negative or non-numeric: BLOCKED
  assert.equal(drugCheckActualAmount('-0.5', calc).blocked, true);
  assert.equal(drugCheckActualAmount('abc', calc).blocked, true);
});

// ── Audit integrity (dirty draft vs saved protocol) ──────────────────────────

test('drugEvaluateOperation: blocks logging dirty draft under unmodified saved protocol key', () => {
  const saved = {
    id: 'user-analgesia-1',
    _origin: 'user',
    name: 'Mouse Analgesia',
    iacucProtocolId: '12345',
    notes: '',
    drugs: [
      { id: 'd1', rowId: 'r1', name: 'Meloxicam', administrationRoute: 'SC', controlledSubstance: false, minDose: 2, exactDose: 5, maxDose: 10, amountUnit: 'mg', weightUnit: 'kg', notes: '' },
    ],
  };
  const op = {
    animalId: 'M-001',
    animalWeight: '25',
    animalWeightUnit: 'g',
    operatorName: 'Ada',
    operatorId: 'OP-1',
    actualAmounts: { r1: '0.125' },
  };

  // Unmodified saved protocol -> allowed to log under user:user-analgesia-1
  const cleanEval = drugEvaluateOperation(saved, saved, op);
  assert.equal(cleanEval.isDirty, false);
  assert.equal(cleanEval.auditBlocked, false);
  assert.equal(cleanEval.canSaveEntries, true);
  assert.equal(cleanEval.entryDrafts[0].protocolStorageKey, 'user:user-analgesia-1');

  // User edits exactDose from 5 to 8 WITHOUT saving -> dirty!
  const dirtyDraft = JSON.parse(JSON.stringify(saved));
  dirtyDraft.drugs[0].exactDose = 8;
  assert.equal(drugIsProtocolDirty(dirtyDraft, saved), true);

  const dirtyEval = drugEvaluateOperation(dirtyDraft, saved, op);
  assert.equal(dirtyEval.isDirty, true);
  assert.equal(dirtyEval.auditBlocked, true);
  assert.equal(dirtyEval.canSaveEntries, false);
  assert.equal(dirtyEval.entryDrafts[0].protocolStorageKey, '', 'must NOT attach unmodified saved storage key');
  assert.equal(dirtyEval.entryDrafts[0].protocolId, '', 'must NOT attach unmodified saved protocol id');
});

// ── Notebook copy, CSV export (D-18 guard), config export ────────────────────

test('CSV export preserves 20 columns and guards formula injection (D-18)', () => {
  const entries = [{
    timestamp: '2026-12-11T10:00:00.000Z',
    protocolName: '=CMD|calc',
    iacucProtocolId: 'IACUC-1',
    animalId: '+M01',
    animalWeight: 25,
    animalWeightUnit: 'g',
    animalWeightGrams: 25,
    operatorName: '@admin',
    operatorId: '1',
    drugName: '-Buprenorphine',
    administrationRoute: 'SC',
    controlledSubstance: true,
    plannedMinAmount: 0.05,
    plannedExactAmount: 0.1,
    plannedMaxAmount: 0.2,
    actualAmountGiven: 0.1,
    amountUnit: 'mg',
    doseWeightUnit: 'kg',
    protocolNotes: 'ok',
    drugNotes: 'note',
  }];

  const csv = drugBuildLogCsv(entries);
  const parsed = labtoolsParseCsv(csv);
  assert.deepEqual(parsed[0], DRUG_LOG_CSV_HEADER);
  assert.equal(parsed[1][1], "'=CMD|calc");
  assert.equal(parsed[1][3], "'+M01");
  assert.equal(parsed[1][7], "'@admin");
  assert.equal(parsed[1][9], "'-Buprenorphine");
  // Numeric fields stay unguarded
  assert.equal(parsed[1][4], '25');
  assert.equal(parsed[1][13], '0.1');

  // Multi-line notebook copy includes multiple lines
  const nb = drugFormatEntriesNotebook(entries);
  assert.ok(nb.split('\n').length >= 5);
  assert.match(nb, /\[Controlled\]/);

  // Config file export evaluates back into window.DRUG_DOSAGE_PROTOCOL_CONFIG
  const js = drugBuildConfigFileContent([{
    id: 'p1', name: 'Test', drugs: [{ name: 'Saline', exactDose: 10, amountUnit: 'uL', weightUnit: 'g', controlledSubstance: false }],
  }]);
  const cfgBox = { window: {} };
  vm.createContext(cfgBox);
  vm.runInContext(js, cfgBox);
  assert.equal(cfgBox.window.DRUG_DOSAGE_PROTOCOL_CONFIG.version, 1);
  assert.equal(cfgBox.window.DRUG_DOSAGE_PROTOCOL_CONFIG.protocols.length, 1);
  assert.equal(cfgBox.window.DRUG_DOSAGE_PROTOCOL_CONFIG.protocols[0].name, 'Test');
});
