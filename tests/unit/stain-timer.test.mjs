/**
 * Unit tests for tools/stain-timer/stain-core.js.
 * Run: node --test tests/unit/stain-timer.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-common.js');
for (const file of ['tools/stain-timer/stain-core.js', 'tools/stain-timer/stain-protocols.js']) {
  vm.runInContext(readFileSync(join(ROOT, file), 'utf8'), ctx, { filename: file });
}

const {
  STAIN_DEMO_PROTOCOL,
  STAIN_PROTOCOL_HEADER,
  STAIN_RESULTS_HEADER,
  stainDurationPart,
  stainStepDurationMs,
  stainFormatClock,
  stainFormatElapsed,
  stainFormatStepDuration,
  stainParseSlot,
  stainMaxSlot,
  stainNormalizeStep,
  stainPayloadStep,
  stainProtocolKey,
  stainSeedBuiltins,
  stainMissingBuiltins,
  STAIN_BUILTIN_PROTOCOLS,
  stainValidateProtocol,
  stainParseProtocolCsv,
  stainProtocolCsvRows,
  stainResultsCsvRows,
  stainResultsTable,
  stainRunCreate,
  stainRunIsValid,
  stainRunHasProgress,
  stainRunRemaining,
  stainRunStart,
  stainRunTick,
  stainRunPause,
  stainRunResume,
  stainRunNext,
  stainRunSkip,
  stainRunAcknowledge,
  stainRunTotals,
  labtoolsToCsv,
} = ctx;

const clone = (v) => JSON.parse(JSON.stringify(v));

// ── Step helpers & formatting ────────────────────────────────────────────────

test('duration parsing, formatting, slots and normalization', () => {
  assert.equal(stainDurationPart(''), 0);
  assert.equal(stainDurationPart(null), 0);
  assert.equal(stainDurationPart('15'), 15);
  assert.equal(Number.isNaN(stainDurationPart('abc')), true);

  assert.equal(stainStepDurationMs({ durationMin: 2, durationSec: 30 }), 150000);
  assert.equal(stainStepDurationMs({ durationMin: 0, durationSec: 2.5 }), 2500);
  assert.equal(Number.isNaN(stainStepDurationMs({ durationMin: 'x', durationSec: 0 })), true);

  assert.equal(stainFormatClock(0), '00:00');
  assert.equal(stainFormatClock(500), '00:01'); // rounds UP to whole second
  assert.equal(stainFormatClock(65000), '01:05');
  assert.equal(stainFormatClock(3661000), '1:01:01');

  assert.equal(stainFormatElapsed(null), '—');
  assert.equal(stainFormatElapsed(90000), '1:30');
  assert.equal(stainFormatElapsed(5400), '0:05');

  assert.equal(stainFormatStepDuration({ durationMin: 0, durationSec: 30 }), '30 sec');
  assert.equal(stainFormatStepDuration({ durationMin: 5, durationSec: 0 }), '5 min');
  assert.equal(stainFormatStepDuration({ durationMin: 1, durationSec: 30 }), '1 min 30 sec');
  assert.equal(stainFormatStepDuration({ durationMin: 'bad', durationSec: 0 }), '—');
  assert.equal(stainFormatStepDuration({ durationMin: 60, durationSec: 0 }), '1 h');
  assert.equal(stainFormatStepDuration({ durationMin: 90, durationSec: 30 }), '1 h 30 min');
  assert.equal(stainFormatStepDuration({ durationMin: 960, durationSec: 0 }), '16 h');
  assert.equal(stainFormatStepDuration({ durationMin: 1440, durationSec: 0 }), '24 h');
  assert.equal(stainFormatStepDuration({ durationMin: 13 * 1440, durationSec: 0 }), '13 d');
  assert.equal(stainFormatStepDuration({ durationMin: 2 * 1440 + 240, durationSec: 0 }), '2 d 4 h');

  assert.equal(stainParseSlot(' 3 '), 3);
  assert.equal(stainParseSlot('0'), null);
  assert.equal(stainParseSlot('-1'), null);
  assert.equal(stainParseSlot('1.5'), null);
  assert.equal(stainParseSlot('A1'), null);
  assert.equal(stainMaxSlot([{ slot: '' }, { slot: '4' }, { slot: '2' }]), 4);
  assert.equal(stainMaxSlot([{ slot: '' }]), null);

  assert.deepEqual(
    clone(stainNormalizeStep({ solution: 'PBS', durationMin: '', durationSec: '30', slot: 2, rowId: 'x' })),
    { solution: 'PBS', durationMin: 0, durationSec: 30, slot: '2', note: '' },
  );
  // Workbench payload steps drop an empty note (older payloads round-trip unchanged)
  assert.deepEqual(clone(stainPayloadStep({ solution: 'PBS', durationMin: 1, durationSec: 0, slot: '', note: '  ' })),
    { solution: 'PBS', durationMin: 1, durationSec: 0, slot: '' });
  assert.equal(stainPayloadStep({ solution: 'PBS', durationMin: 1, durationSec: 0, slot: '', note: 'Dark' }).note, 'Dark');
  // A note change is a protocol change
  assert.notEqual(
    stainProtocolKey([{ solution: 'PBS', durationMin: 1, durationSec: 0, slot: '' }]),
    stainProtocolKey([{ solution: 'PBS', durationMin: 1, durationSec: 0, slot: '', note: 'Dark' }]),
  );
  assert.equal(
    stainProtocolKey([{ solution: ' PBS ', durationMin: 1, durationSec: 0, slot: '1' }]),
    stainProtocolKey([{ solution: 'PBS', durationMin: '1', durationSec: '', slot: ' 1 ' }]),
  );
});

// ── Protocol validation ──────────────────────────────────────────────────────

test('stainValidateProtocol: catches errors, slot conflicts, and missing-slot warnings', () => {
  assert.equal(stainValidateProtocol(STAIN_DEMO_PROTOCOL).ok, true);
  assert.equal(stainValidateProtocol([]).ok, false);

  // Same solution reusing the same slot is allowed
  const reused = stainValidateProtocol([
    { solution: 'PBS', durationMin: 1, durationSec: 0, slot: '1' },
    { solution: 'pbs', durationMin: 2, durationSec: 0, slot: '1' },
  ]);
  assert.equal(reused.ok, true);

  // Two DIFFERENT solutions sharing a slot is an error on both rows
  const conflict = stainValidateProtocol([
    { solution: '70% EtOH', durationMin: 1, durationSec: 0, slot: '2' },
    { solution: '95% EtOH', durationMin: 1, durationSec: 0, slot: '2' },
  ]);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errors.filter((e) => e.field === 'slot').length, 2);

  // Zero duration, negative min, sec >= 60, non-integer min, bad slot
  const bad = stainValidateProtocol([
    { solution: '', durationMin: -1, durationSec: 60, slot: '0' },
    { solution: 'Water', durationMin: 0, durationSec: 0, slot: '' },
    { solution: 'EtOH', durationMin: 1.5, durationSec: 10, slot: '3' },
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.index === 0 && e.field === 'solution'));
  assert.ok(bad.errors.some((e) => e.index === 0 && e.field === 'durationMin'));
  assert.ok(bad.errors.some((e) => e.index === 0 && e.field === 'durationSec'));
  assert.ok(bad.errors.some((e) => e.index === 0 && e.field === 'slot'));
  assert.ok(bad.errors.some((e) => e.index === 1 && e.field === 'durationSec'));
  assert.ok(bad.errors.some((e) => e.index === 2 && e.field === 'durationMin'));
  // Step 1 has no slot while Step 2 has slot '3' -> warning
  assert.ok(bad.warnings.some((w) => w.index === 1 && w.field === 'slot'));
});

// ── CSV import & export ──────────────────────────────────────────────────────

test('stainParseProtocolCsv: imports by header name, tolerates BOM, reordered columns & aliases', () => {
  // UTF-8 BOM + reordered columns + aliases + semicolon delimiter + quoted comma
  const bomCsv = '\uFEFFSlot;Sec;Reagent;Minutes\r\n2;30;"Wash, PBS";1\r\n1;;Fixative;10\r\n\r\n';
  const parsed = stainParseProtocolCsv(bomCsv);
  assert.ok(parsed.steps, parsed.error);
  assert.deepEqual(clone(parsed.steps), [
    { solution: 'Wash, PBS', durationMin: 1, durationSec: 30, slot: '2', note: '' },
    { solution: 'Fixative', durationMin: 10, durationSec: 0, slot: '1', note: '' },
  ]);

  // Round-trip through stainProtocolCsvRows + labtoolsToCsv
  const exported = labtoolsToCsv(stainProtocolCsvRows(parsed.steps), { eol: '\n' });
  assert.equal(exported.split('\n')[0], STAIN_PROTOCOL_HEADER.join(','));
  const reimported = stainParseProtocolCsv(exported);
  assert.deepEqual(clone(reimported.steps), clone(parsed.steps));

  // Note column (any alias) round-trips, including commas and quotes
  const withNote = stainParseProtocolCsv('Solution,Min,Sec,Notes\nLFB,960,0,"Overnight, 56 °C ""sealed"""\n');
  assert.ok(withNote.steps, withNote.error);
  assert.equal(withNote.steps[0].note, 'Overnight, 56 °C "sealed"');
  const noteCsv = labtoolsToCsv(stainProtocolCsvRows(withNote.steps), { eol: '\n' });
  assert.equal(noteCsv.split('\n')[0], 'Step,Solution,Duration Min,Duration Sec,Slot,Note');
  assert.deepEqual(clone(stainParseProtocolCsv(noteCsv).steps), clone(withNote.steps));

  // Error cases
  assert.match(stainParseProtocolCsv('').error, /empty/i);
  assert.match(stainParseProtocolCsv('A,B,C\n1,2,3').error, /Solution/);
  assert.match(stainParseProtocolCsv('Solution,Slot\nPBS,1').error, /Duration/);
  assert.match(stainParseProtocolCsv('Solution,Min,Sec\nPBS,0,0').error, /more than 0/);
  assert.match(stainParseProtocolCsv('Solution,Min,Sec\nPBS,1,60').error, /seconds/i);
});

// ── Run state machine (pause exclusion, catch-up, early next, skip, CSV) ─────

test('run state machine: excludes paused time from actualMs and exports Paused (min)', () => {
  const steps = [
    { solution: 'Fix', durationMin: 1, durationSec: 0, slot: '1' },
    { solution: 'Wash', durationMin: 0, durationSec: 30, slot: '2' },
  ];
  let run = stainRunCreate(steps);
  assert.equal(stainRunIsValid(run), true);
  assert.equal(stainRunHasProgress(run), false);
  assert.equal(stainRunRemaining(run, 1000), 60000);

  // Start step 0 at t = 10_000 (endsAt = 70_000)
  const T0 = 10000;
  run = stainRunStart(run, T0);
  assert.equal(run.status, 'running');
  assert.equal(run.endsAt, T0 + 60000);
  assert.equal(stainRunHasProgress(run), true);

  // Tick midway at t = 30_000 (40 s remaining)
  let t1 = stainRunTick(run, T0 + 20000);
  assert.equal(t1.completed, null);
  assert.equal(stainRunRemaining(t1.run, T0 + 20000), 40000);

  // Pause at t = 30_000 for 30 s, resume at t = 60_000
  run = stainRunPause(run, T0 + 20000);
  assert.equal(run.status, 'paused');
  assert.equal(run.remainingMs, 40000);

  run = stainRunResume(run, T0 + 50000);
  assert.equal(run.status, 'running');
  assert.equal(run.results[0].pausedMs, 30000);
  assert.equal(run.endsAt, T0 + 90000); // 60_000 + 40_000 = 100_000

  // Catch-up: page wakes up 25 s LATE (at T0 + 115_000)
  const caught = stainRunTick(run, T0 + 115000);
  assert.deepEqual(clone(caught.completed), { index: 0, at: T0 + 90000 });
  run = caught.run;
  assert.equal(run.status, 'idle');
  assert.equal(run.index, 1);
  assert.deepEqual(clone(run.alarm), { index: 0, at: T0 + 90000 });

  // Actual duration MUST exclude the 30 s pause: (90s - 0s) - 30s = 60_000 ms (1.00 min)
  assert.equal(run.results[0].actualMs, 60000);
  assert.equal(run.results[0].pausedMs, 30000);

  // Acknowledge alarm
  run = stainRunAcknowledge(run);
  assert.equal(run.alarm, null);

  // Start step 1, end early via stainRunNext after 10 s -> finishes run
  run = stainRunStart(run, T0 + 120000);
  run = stainRunNext(run, T0 + 130000);
  assert.equal(run.status, 'done');
  assert.equal(run.results[1].actualMs, 10000);
  assert.equal(run.results[1].early, true);

  // Totals
  assert.deepEqual(clone(stainRunTotals(run)), { actualMs: 70000, pausedMs: 30000, completed: 2 });

  // Results CSV has Paused (min) appended and exact values
  const csvRows = stainResultsCsvRows(run);
  assert.deepEqual(clone(csvRows[0]), clone(STAIN_RESULTS_HEADER));
  assert.equal(csvRows[0][csvRows[0].length - 1], 'Paused (min)');
  assert.equal(csvRows[1][6], '1.00'); // actual 60 s = 1.00 min (excludes 30 s pause)
  assert.equal(csvRows[1][7], '0.50'); // paused 30 s = 0.50 min

  // Notebook results table
  const tbl = stainResultsTable(run);
  assert.equal(tbl[1][5], '1:00');
  assert.equal(tbl[1][6], '0:30');
  assert.equal(tbl[2][7], 'ended early');
});

test('run state machine: skip while paused closes pause and records 0 actualMs', () => {
  let run = stainRunCreate([
    { solution: 'A', durationMin: 1, durationSec: 0, slot: '' },
    { solution: 'B', durationMin: 1, durationSec: 0, slot: '' },
  ]);
  run = stainRunStart(run, 1000);
  run = stainRunPause(run, 11000);
  run = stainRunSkip(run, 21000);
  assert.equal(run.index, 1);
  assert.equal(run.status, 'idle');
  assert.equal(run.results[0].skipped, true);
  assert.equal(run.results[0].actualMs, 0);
  assert.equal(run.results[0].pausedMs, 10000);
});

// ── Built-in protocols (D-23) ────────────────────────────────────────────────

test('built-in protocols: unique ids and names, sources, and every one validates', () => {
  assert.ok(Array.isArray(STAIN_BUILTIN_PROTOCOLS) && STAIN_BUILTIN_PROTOCOLS.length >= 17);
  const ids = STAIN_BUILTIN_PROTOCOLS.map((p) => p.id);
  const names = STAIN_BUILTIN_PROTOCOLS.map((p) => p.name);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.equal(new Set(names).size, names.length, 'names are unique');
  for (const p of STAIN_BUILTIN_PROTOCOLS) {
    assert.match(p.id, /^[a-z0-9-]+$/, p.id);
    assert.ok(p.source && p.source.length > 10, `${p.name} names its source`);
    const v = stainValidateProtocol(p.steps);
    assert.equal(v.ok, true, `${p.name}: ${v.first}`);
    assert.equal(v.warnings.length, 0, `${p.name} has no warnings`);
    for (const step of p.steps) {
      assert.deepEqual(clone(stainNormalizeStep(step)), clone(step), `${p.name}: ${step.solution} is already normalized`);
      assert.ok(step.note.length <= 300, `${p.name}: ${step.solution} note fits the 300-char field`);
    }
  }
  // Spot-check sourced values
  const byId = Object.fromEntries(STAIN_BUILTIN_PROTOCOLS.map((p) => [p.id, p]));
  const find = (id, re) => byId[id].steps.find((s) => re.test(s.solution));
  assert.equal(find('fluoro-jade-c', /permanganate/).durationMin, 10);
  assert.equal(find('fluoro-jade-c', /Fluoro-Jade C/).durationMin, 10);
  assert.equal(find('myelin-black-gold-ii', /Black-Gold II/).durationMin, 12);
  assert.equal(find('myelin-lfb-cv', /Luxol/).durationMin, 960);
  assert.equal(find('golgi-cox-development', /Solution D/).durationMin, 10);
  assert.equal(find('silver-bielschowsky', /silver nitrate/).durationMin, 15);
});

test('stainSeedBuiltins: offers each built-in once and never overwrites the user', () => {
  const builtins = [
    { id: 'a', name: 'Alpha', steps: [{ solution: 'X', durationMin: 1, durationSec: 0, slot: '' }] },
    { id: 'b', name: 'Beta', steps: [{ solution: 'Y', durationMin: 2, durationSec: 0, slot: '', note: 'n' }] },
  ];
  const mine = { name: 'Beta', steps: [{ solution: 'Mine', durationMin: 5, durationSec: 0, slot: '' }], savedAt: 1 };

  // First load: Alpha is added; Beta is skipped because the user already has one with that name
  const first = stainSeedBuiltins([mine], [], builtins, 42);
  assert.deepEqual(clone(first.added), ['Alpha']);
  assert.deepEqual(clone(first.seededIds), ['a', 'b']);
  assert.deepEqual(clone(first.library.map((p) => p.name)), ['Alpha', 'Beta']);
  assert.equal(first.library[1].steps[0].solution, 'Mine');
  assert.deepEqual(clone(first.library[0].steps[0]), { solution: 'X', durationMin: 1, durationSec: 0, slot: '', note: '' });
  assert.equal(first.library[0].builtin, 'a');

  // The user deletes Alpha: it is not added again
  const afterDelete = first.library.filter((p) => p.name !== 'Alpha');
  const second = stainSeedBuiltins(afterDelete, first.seededIds, builtins, 43);
  assert.deepEqual(clone(second.added), []);
  assert.deepEqual(clone(second.library.map((p) => p.name)), ['Beta']);

  // A built-in added in a later version is offered once
  const third = stainSeedBuiltins(afterDelete, first.seededIds,
    builtins.concat([{ id: 'c', name: 'Gamma', steps: builtins[0].steps }]), 44);
  assert.deepEqual(clone(third.added), ['Gamma']);
  assert.deepEqual(clone(third.seededIds), ['a', 'b', 'c']);

  // Missing built-ins (for "Restore built-ins") are those whose name is gone
  assert.deepEqual(clone(stainMissingBuiltins(afterDelete, builtins).map((b) => b.id)), ['a']);
  assert.deepEqual(clone(stainMissingBuiltins(first.library, builtins)), []);
});
