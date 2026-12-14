/**
 * Stain Timer — pure core (stain-core.js)
 * =======================================
 * No DOM. Loads in node:vm for unit tests (tests/unit/stain-timer.test.mjs).
 * CSV parsing uses labtoolsParseCsv / labtoolsParseNumber from
 * labtools-common.js, which the page (and the unit test) loads first.
 *
 * Contents
 *   - step helpers: duration, formatting, slots
 *   - protocol validation (per-field errors and warnings)
 *   - CSV import (by header name, BOM tolerant) and export rows
 *   - run state machine: idle → running ⇄ paused → (step done) → … → done
 *
 * Run state (plain JSON, persisted for resume after reload):
 *   {
 *     v: 1,
 *     status: 'idle' | 'running' | 'paused' | 'done',
 *     index,                 current step (0-based)
 *     steps: [{ solution, durationMin, durationSec, slot, note }],   snapshot at run start
 *     endsAt,                wall-clock ms when the running step ends
 *     remainingMs,           ms left while paused
 *     pauseStartedAt,        wall-clock ms when the current pause began
 *     alarm,                 { index, at } — a step finished and is not acknowledged yet
 *     results: [{ startedAt, endedAt, actualMs, pausedMs, skipped, early }]
 *   }
 * Every transition takes `now` (ms) and returns a NEW state object, so the
 * machine is deterministic and an undo is just "restore the previous state"
 * (end times are wall-clock, so a restored running step keeps its schedule).
 *
 * Actual step duration = (endedAt − startedAt) − pausedMs: paused time does
 * not count as step time.
 */

/**
 * Short demo protocol kept as "Test run" (3 × 5 s). Built-in staining
 * protocols live in stain-protocols.js and are seeded into the library (D-23).
 */
var STAIN_DEMO_PROTOCOL = [
  { solution: 'Step A', durationMin: 0, durationSec: 5, slot: '1' },
  { solution: 'Step B', durationMin: 0, durationSec: 5, slot: '2' },
  { solution: 'Step C', durationMin: 0, durationSec: 5, slot: '3' },
];

/** Column order of stain-protocol.csv (`Note` appended in D-23). */
var STAIN_PROTOCOL_HEADER = ['Step', 'Solution', 'Duration Min', 'Duration Sec', 'Slot', 'Note'];

/** Column order of stain-results.csv (`Paused (min)` appended in v2). */
var STAIN_RESULTS_HEADER = ['Step', 'Solution', 'Duration Min', 'Duration Sec', 'Slot',
  'Started At', 'Actual Duration (min)', 'Paused (min)'];

// ─── Step helpers ────────────────────────────────────────────────────────────

/**
 * Coerce a duration field to a number: '' / null → 0, numbers pass,
 * numeric strings are parsed, anything else → NaN.
 * @param {*} v
 * @returns {number}
 */
function stainDurationPart(v) {
  if (v === '' || v === null || v === undefined) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v).trim();
  if (!s) return 0;
  const n = typeof labtoolsParseNumber === 'function' ? labtoolsParseNumber(s) : Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Step duration in milliseconds (NaN when a field is not a number).
 * @param {{durationMin: *, durationSec: *}} step
 * @returns {number}
 */
function stainStepDurationMs(step) {
  if (!step) return NaN;
  const min = stainDurationPart(step.durationMin);
  const sec = stainDurationPart(step.durationSec);
  if (!Number.isFinite(min) || !Number.isFinite(sec)) return NaN;
  return Math.round((min * 60 + sec) * 1000);
}

/**
 * Countdown text, rounded UP to the whole second: 'MM:SS', or 'H:MM:SS' from one hour.
 * @param {number} ms
 * @returns {string}
 */
function stainFormatClock(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = function (n) { return String(n).padStart(2, '0'); };
  return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
}

/**
 * Elapsed time as m:ss (rounded to the nearest second), '—' for null/NaN.
 * @param {number|null} ms
 * @returns {string}
 */
function stainFormatElapsed(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—';
  const total = Math.max(0, Math.round(Number(ms) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + String(s).padStart(2, '0');
}

/**
 * Human duration of a step: "1 min 30 sec", "45 sec", "10 min"; from one hour
 * "1 h 30 min" / "16 h" (seconds dropped), from two days "13 d" / "2 d 4 h";
 * '—' when invalid.
 * @param {{durationMin: *, durationSec: *}} step
 * @returns {string}
 */
function stainFormatStepDuration(step) {
  const min = stainDurationPart(step && step.durationMin);
  const sec = stainDurationPart(step && step.durationSec);
  if (!Number.isFinite(min) || !Number.isFinite(sec)) return '—';
  if (min >= 2 * 24 * 60) {
    const d = Math.floor(min / 1440);
    const h = Math.floor((min % 1440) / 60);
    return d + ' d' + (h ? ' ' + h + ' h' : '');
  }
  if (min >= 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h + ' h' + (m ? ' ' + m + ' min' : '');
  }
  const secText = Number.isInteger(sec) ? String(sec) : sec.toFixed(1).replace(/\.0$/, '');
  if (min === 0) return secText + ' sec';
  if (sec === 0) return min + ' min';
  return min + ' min ' + secText + ' sec';
}

/**
 * Wall-clock HH:MM:SS (local time) of a timestamp; '' for null.
 * @param {number|null} ts
 * @returns {string}
 */
function stainFormatWallClock(ts) {
  if (ts === null || ts === undefined || !Number.isFinite(Number(ts))) return '';
  return new Date(Number(ts)).toTimeString().slice(0, 8);
}

/**
 * Parse a slot value into a positive integer, or null (empty / invalid).
 * @param {*} slot
 * @returns {number|null}
 */
function stainParseSlot(slot) {
  if (slot === null || slot === undefined) return null;
  const raw = String(slot).trim();
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Highest assigned slot number across steps, or null when none is set.
 * @param {Array<{slot: *}>} steps
 * @returns {number|null}
 */
function stainMaxSlot(steps) {
  let max = null;
  (steps || []).forEach(function (s) {
    const n = stainParseSlot(s && s.slot);
    if (n !== null) max = max === null ? n : Math.max(max, n);
  });
  return max;
}

/**
 * Normalize a step to the Workbench `protocol` shape: numbers for durations
 * ('' / invalid → 0), a string slot and a string note ('' when none).
 * @param {Object} s
 * @returns {{solution: string, durationMin: number, durationSec: number, slot: string, note: string}}
 */
function stainNormalizeStep(s) {
  const st = s || {};
  const min = stainDurationPart(st.durationMin);
  const sec = stainDurationPart(st.durationSec);
  return {
    solution: st.solution === null || st.solution === undefined ? '' : String(st.solution),
    durationMin: Number.isFinite(min) ? min : 0,
    durationSec: Number.isFinite(sec) ? sec : 0,
    slot: st.slot === null || st.slot === undefined ? '' : String(st.slot),
    note: st.note === null || st.note === undefined ? '' : String(st.note),
  };
}

/**
 * A step for the Workbench `protocol` payload: normalized, with `note` left
 * out when it is empty so payloads written before notes existed round-trip
 * unchanged (D-17: the schema is only extended additively).
 * @param {Object} s
 * @returns {Object}
 */
function stainPayloadStep(s) {
  const n = stainNormalizeStep(s);
  if (!n.note.trim()) delete n.note;
  return n;
}

/**
 * Stable comparison key for a protocol (normalized steps).
 * @param {Array<Object>} steps
 * @returns {string}
 */
function stainProtocolKey(steps) {
  return JSON.stringify((steps || []).map(function (s) {
    const n = stainNormalizeStep(s);
    return [n.solution.trim(), n.durationMin, n.durationSec, n.slot.trim(), n.note.trim()];
  }));
}

// ─── Validation ──────────────────────────────────────────────────────────────

/**
 * Validate protocol steps.
 *
 * Errors (block running): empty solution, minutes not a whole number ≥ 0,
 * seconds outside 0 ≤ s < 60, zero duration, slot not a positive whole
 * number, and one slot holding two different solutions.
 * Warnings (allowed): a step without a slot while other steps have slots.
 *
 * @param {Array<Object>} steps
 * @returns {{
 *   ok: boolean,
 *   errors: Array<{index: number, field: string, message: string}>,
 *   warnings: Array<{index: number, field: string, message: string}>,
 *   first: (string|null)
 * }}
 */
function stainValidateProtocol(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const errors = [];
  const warnings = [];
  const add = function (arr, index, field, message) { arr.push({ index: index, field: field, message: message }); };

  if (!list.length) {
    return { ok: false, errors: [{ index: -1, field: '', message: 'Add at least one step.' }], warnings: [], first: 'Add at least one step.' };
  }

  const anySlot = stainMaxSlot(list) !== null;
  const bySlot = {}; // slot → { nameKey → { name, rows[] } }

  list.forEach(function (s, i) {
    const solution = String((s && s.solution) || '').trim();
    if (!solution) add(errors, i, 'solution', 'Enter a solution name.');

    const min = stainDurationPart(s && s.durationMin);
    const sec = stainDurationPart(s && s.durationSec);
    let durOk = true;
    if (!Number.isFinite(min) || min < 0 || !Number.isInteger(min)) {
      add(errors, i, 'durationMin', 'Minutes must be a whole number (0 or more).');
      durOk = false;
    }
    if (!Number.isFinite(sec) || sec < 0 || sec >= 60) {
      add(errors, i, 'durationSec', 'Seconds must be 0 to 59.');
      durOk = false;
    }
    if (durOk && stainStepDurationMs(s) <= 0) add(errors, i, 'durationSec', 'Set a duration longer than 0 s.');

    const slotRaw = String((s && s.slot) === null || (s && s.slot) === undefined ? '' : s.slot).trim();
    if (slotRaw) {
      const n = stainParseSlot(slotRaw);
      if (n === null) {
        add(errors, i, 'slot', 'Slot must be a whole number (1, 2, 3…).');
      } else if (solution) {
        const key = solution.toLowerCase();
        bySlot[n] = bySlot[n] || {};
        bySlot[n][key] = bySlot[n][key] || { name: solution, rows: [] };
        bySlot[n][key].rows.push(i);
      }
    } else if (anySlot) {
      add(warnings, i, 'slot', 'No slot — other steps have one.');
    }
  });

  Object.keys(bySlot).sort(function (a, b) { return a - b; }).forEach(function (slot) {
    const names = Object.keys(bySlot[slot]);
    if (names.length < 2) return;
    names.forEach(function (key) {
      const others = names.filter(function (k) { return k !== key; })
        .map(function (k) { return bySlot[slot][k].name; });
      bySlot[slot][key].rows.forEach(function (i) {
        add(errors, i, 'slot', 'Slot ' + slot + ' also holds ' + others.join(', ') + '.');
      });
    });
  });

  errors.sort(function (a, b) { return a.index - b.index; });
  const first = errors.length ? 'Step ' + (errors[0].index + 1) + ': ' + errors[0].message : null;
  return { ok: errors.length === 0, errors: errors, warnings: warnings, first: first };
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

function _stainNormHeader(h) {
  return String(h === null || h === undefined ? '' : h).toLowerCase().replace(/[^a-z0-9]/g, '');
}

var _STAIN_HEADER_ALIASES = {
  solution: ['solution', 'reagent', 'solutionname', 'stepname', 'name'],
  durationMin: ['durationmin', 'durationmins', 'durationminutes', 'min', 'mins', 'minutes'],
  durationSec: ['durationsec', 'durationsecs', 'durationseconds', 'sec', 'secs', 'seconds'],
  slot: ['slot', 'position', 'jar', 'station'],
  note: ['note', 'notes', 'comment', 'comments', 'instruction', 'instructions'],
};

/**
 * Parse protocol CSV by header NAME (column order does not matter; a UTF-8
 * BOM, semicolon or tab delimiters and quoted fields are fine). Required
 * columns: Solution plus at least one of Duration Min / Duration Sec. Slot and
 * Note are optional. Blank lines are skipped. Empty minutes/seconds count as 0.
 *
 * @param {string} text
 * @returns {{steps: Array<Object>} | {error: string}}
 */
function stainParseProtocolCsv(text) {
  if (typeof labtoolsParseCsv !== 'function') return { error: 'CSV parser not loaded.' };
  const rows = labtoolsParseCsv(text, { skipEmptyLines: true })
    .filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  if (!rows.length) return { error: 'The file is empty.' };

  const header = rows[0].map(_stainNormHeader);
  const col = {};
  Object.keys(_STAIN_HEADER_ALIASES).forEach(function (key) {
    const aliases = _STAIN_HEADER_ALIASES[key];
    for (let a = 0; a < aliases.length; a++) {
      const i = header.indexOf(aliases[a]);
      if (i !== -1) { col[key] = i; break; }
    }
  });
  const expected = 'Expected a header row like: ' + STAIN_PROTOCOL_HEADER.join(',');
  if (col.solution === undefined) return { error: 'No "Solution" column found. ' + expected };
  if (col.durationMin === undefined && col.durationSec === undefined) {
    return { error: 'No "Duration Min" or "Duration Sec" column found. ' + expected };
  }
  if (rows.length < 2) return { error: 'No steps found below the header row.' };

  const cell = function (r, key) {
    const i = col[key];
    return i === undefined ? '' : String(r[i] === undefined ? '' : r[i]).trim();
  };
  const steps = [];
  for (let r = 1; r < rows.length; r++) {
    const line = r + 1;
    const solution = cell(rows[r], 'solution');
    const min = stainDurationPart(cell(rows[r], 'durationMin'));
    const sec = stainDurationPart(cell(rows[r], 'durationSec'));
    const slot = cell(rows[r], 'slot');
    const note = cell(rows[r], 'note');
    if (!solution) return { error: 'Row ' + line + ': solution name is empty.' };
    if (!Number.isFinite(min) || min < 0 || !Number.isInteger(min)) return { error: 'Row ' + line + ': invalid duration minutes.' };
    if (!Number.isFinite(sec) || sec < 0 || sec >= 60) return { error: 'Row ' + line + ': invalid duration seconds.' };
    const step = { solution: solution, durationMin: min, durationSec: sec, slot: slot, note: note };
    if (!(stainStepDurationMs(step) > 0)) return { error: 'Row ' + line + ': duration must be more than 0 seconds.' };
    steps.push(step);
  }
  return { steps: steps };
}

/**
 * Rows for stain-protocol.csv (header first).
 * @param {Array<Object>} steps
 * @returns {Array<Array<*>>}
 */
function stainProtocolCsvRows(steps) {
  const out = [STAIN_PROTOCOL_HEADER.slice()];
  (steps || []).forEach(function (s, i) {
    out.push([i + 1, s.solution === undefined ? '' : s.solution, s.durationMin, s.durationSec,
      s.slot === undefined || s.slot === null ? '' : String(s.slot),
      s.note === undefined || s.note === null ? '' : String(s.note)]);
  });
  return out;
}

/**
 * Rows for stain-results.csv (header first). Existing columns are unchanged;
 * `Paused (min)` is appended. Minutes are fixed to 2 decimals.
 * @param {Object} run
 * @returns {Array<Array<*>>}
 */
function stainResultsCsvRows(run) {
  const out = [STAIN_RESULTS_HEADER.slice()];
  if (!run || !Array.isArray(run.steps)) return out;
  run.steps.forEach(function (s, i) {
    const r = (run.results && run.results[i]) || {};
    const started = r.startedAt !== null && r.startedAt !== undefined;
    out.push([
      i + 1,
      s.solution,
      s.durationMin,
      s.durationSec,
      s.slot,
      started ? stainFormatWallClock(r.startedAt) : '',
      r.actualMs !== null && r.actualMs !== undefined ? (r.actualMs / 60000).toFixed(2) : '',
      started ? ((r.pausedMs || 0) / 60000).toFixed(2) : '',
    ]);
  });
  return out;
}

/**
 * Notebook-ready table (header + rows of display strings) for the results card
 * and the TSV copy.
 * @param {Object} run
 * @returns {Array<Array<string>>}
 */
function stainResultsTable(run) {
  const out = [['Step', 'Solution', 'Slot', 'Planned', 'Started', 'Actual', 'Paused', 'Note']];
  if (!run || !Array.isArray(run.steps)) return out;
  run.steps.forEach(function (s, i) {
    const r = (run.results && run.results[i]) || {};
    const started = r.startedAt !== null && r.startedAt !== undefined;
    let note = '';
    if (r.skipped) note = 'skipped';
    else if (r.early) note = 'ended early';
    out.push([
      String(i + 1),
      String(s.solution),
      stainParseSlot(s.slot) !== null ? String(stainParseSlot(s.slot)) : '',
      stainFormatElapsed(stainStepDurationMs(s)),
      started ? stainFormatWallClock(r.startedAt) : '',
      r.actualMs !== null && r.actualMs !== undefined ? stainFormatElapsed(r.actualMs) : '',
      started && r.pausedMs ? stainFormatElapsed(r.pausedMs) : (started ? '0:00' : ''),
      note,
    ]);
  });
  return out;
}

// ─── Built-in protocols (D-23) ───────────────────────────────────────────────

/**
 * Add built-in protocols to a saved-protocol library. Each built-in is offered
 * ONCE: its id is recorded in `seededIds` whether or not it was added, so a
 * built-in the user deleted is not added again. A built-in is not added when a
 * saved protocol already has its name (the user's own protocol wins).
 *
 * @param {Array<{name: string, steps: Array}>} library  saved protocols
 * @param {Array<string>} seededIds  built-in ids offered before
 * @param {Array<{id: string, name: string, steps: Array}>} builtins
 * @param {number} now  timestamp for savedAt
 * @returns {{library: Array, seededIds: Array<string>, added: Array<string>}} new arrays; `added` lists names
 */
function stainSeedBuiltins(library, seededIds, builtins, now) {
  const lib = (library || []).slice();
  const seen = (seededIds || []).slice();
  const added = [];
  (builtins || []).forEach(function (b) {
    if (!b || !b.id || seen.indexOf(b.id) !== -1) return;
    seen.push(b.id);
    if (lib.some(function (p) { return p && p.name === b.name; })) return;
    lib.push({ name: b.name, steps: b.steps.map(stainNormalizeStep), savedAt: now, builtin: b.id });
    added.push(b.name);
  });
  lib.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { library: lib, seededIds: seen, added: added };
}

/**
 * Built-ins whose name is not in the library (deleted or renamed by the user).
 * @param {Array<{name: string}>} library
 * @param {Array<{id: string, name: string}>} builtins
 * @returns {Array<Object>}
 */
function stainMissingBuiltins(library, builtins) {
  const names = {};
  (library || []).forEach(function (p) { if (p && p.name) names[p.name] = true; });
  return (builtins || []).filter(function (b) { return b && !names[b.name]; });
}

// ─── Run state machine ───────────────────────────────────────────────────────

function _stainClone(run) { return JSON.parse(JSON.stringify(run)); }

function _stainBlankResult() {
  return { startedAt: null, endedAt: null, actualMs: null, pausedMs: 0, skipped: false, early: false };
}

/**
 * New idle run for a snapshot of the steps.
 * @param {Array<Object>} steps
 * @returns {Object}
 */
function stainRunCreate(steps) {
  const snap = (steps || []).map(stainNormalizeStep);
  return {
    v: 1,
    status: snap.length ? 'idle' : 'done',
    index: 0,
    steps: snap,
    endsAt: null,
    remainingMs: null,
    pauseStartedAt: null,
    alarm: null,
    results: snap.map(_stainBlankResult),
  };
}

/**
 * True when `run` looks like a valid persisted run state.
 * @param {*} run
 * @returns {boolean}
 */
function stainRunIsValid(run) {
  return !!run && typeof run === 'object' && Array.isArray(run.steps) && Array.isArray(run.results) &&
    run.steps.length === run.results.length && ['idle', 'running', 'paused', 'done'].indexOf(run.status) !== -1 &&
    Number.isInteger(run.index) && run.index >= 0 && run.index <= Math.max(0, run.steps.length - 1);
}

/** True once any step has started (the run has progress worth keeping). */
function stainRunHasProgress(run) {
  return !!run && Array.isArray(run.results) && run.results.some(function (r) { return r.startedAt !== null; });
}

/**
 * Milliseconds left in the current step.
 * @param {Object} run
 * @param {number} now
 * @returns {number}
 */
function stainRunRemaining(run, now) {
  if (!run || run.status === 'done') return 0;
  if (run.status === 'running') return Math.max(0, run.endsAt - now);
  if (run.status === 'paused') return Math.max(0, run.remainingMs || 0);
  return Math.max(0, stainStepDurationMs(run.steps[run.index]) || 0);
}

/**
 * Start the current step (from idle). Starting also acknowledges a pending alarm.
 * @param {Object} run
 * @param {number} now
 * @returns {Object}
 */
function stainRunStart(run, now) {
  if (!run || run.status !== 'idle') return run;
  const next = _stainClone(run);
  const i = next.index;
  next.results[i].startedAt = now;
  next.endsAt = now + (stainStepDurationMs(next.steps[i]) || 0);
  next.remainingMs = null;
  next.pauseStartedAt = null;
  next.status = 'running';
  next.alarm = null;
  return next;
}

function _stainCompleteAt(next, i, at, opts) {
  const r = next.results[i];
  if (r.startedAt === null) r.startedAt = at;
  r.endedAt = at;
  r.skipped = !!(opts && opts.skipped);
  r.early = !!(opts && opts.early);
  r.actualMs = r.skipped ? 0 : Math.max(0, at - r.startedAt - (r.pausedMs || 0));
  next.endsAt = null;
  next.remainingMs = null;
  next.pauseStartedAt = null;
  if (i < next.steps.length - 1) {
    next.index = i + 1;
    next.status = 'idle';
  } else {
    next.status = 'done';
  }
}

/**
 * Advance time. When the running step's end time has passed, the step is
 * completed AT its scheduled end time (catch-up after background throttling,
 * sleep or reload), an alarm is raised, and the run moves to the next step in
 * the idle state (the next step never starts by itself).
 *
 * @param {Object} run
 * @param {number} now
 * @returns {{run: Object, completed: ({index: number, at: number}|null)}}
 */
function stainRunTick(run, now) {
  if (!run || run.status !== 'running' || now < run.endsAt) return { run: run, completed: null };
  const next = _stainClone(run);
  const i = next.index;
  const at = next.endsAt;
  _stainCompleteAt(next, i, at, null);
  next.alarm = { index: i, at: at };
  return { run: next, completed: { index: i, at: at } };
}

/**
 * Pause the running step (completing it first if its time is already up).
 * @param {Object} run
 * @param {number} now
 * @returns {Object}
 */
function stainRunPause(run, now) {
  const ticked = stainRunTick(run, now).run;
  if (!ticked || ticked.status !== 'running') return ticked;
  const next = _stainClone(ticked);
  next.remainingMs = Math.max(0, next.endsAt - now);
  next.endsAt = null;
  next.pauseStartedAt = now;
  next.status = 'paused';
  return next;
}

/**
 * Resume a paused step; the pause length is added to the step's pausedMs.
 * @param {Object} run
 * @param {number} now
 * @returns {Object}
 */
function stainRunResume(run, now) {
  if (!run || run.status !== 'paused') return run;
  const next = _stainClone(run);
  const i = next.index;
  next.results[i].pausedMs = (next.results[i].pausedMs || 0) + Math.max(0, now - next.pauseStartedAt);
  next.endsAt = now + (next.remainingMs || 0);
  next.remainingMs = null;
  next.pauseStartedAt = null;
  next.status = 'running';
  return next;
}

function _stainClosePause(next, now) {
  if (next.status === 'paused' && next.pauseStartedAt !== null) {
    const r = next.results[next.index];
    r.pausedMs = (r.pausedMs || 0) + Math.max(0, now - next.pauseStartedAt);
    next.pauseStartedAt = null;
  }
}

/**
 * "Next step": end the current (running or paused) step now and start the
 * next one immediately. On the last step this finishes the run.
 * @param {Object} run
 * @param {number} now
 * @returns {Object}
 */
function stainRunNext(run, now) {
  const ticked = stainRunTick(run, now).run;
  if (!ticked) return ticked;
  if (ticked.status === 'idle') return stainRunStart(ticked, now);
  if (ticked.status !== 'running' && ticked.status !== 'paused') return ticked;
  const next = _stainClone(ticked);
  const i = next.index;
  _stainClosePause(next, now);
  _stainCompleteAt(next, i, now, { early: true });
  next.alarm = null;
  return next.status === 'idle' ? stainRunStart(next, now) : next;
}

/**
 * Skip the current step (idle, running or paused): it is recorded as skipped
 * with an actual duration of 0 and the run moves to the next step (idle).
 * @param {Object} run
 * @param {number} now
 * @returns {Object}
 */
function stainRunSkip(run, now) {
  if (!run || run.status === 'done') return run;
  const ticked = stainRunTick(run, now).run;
  if (ticked !== run) return ticked;  // the step had already finished on its own
  const next = _stainClone(run);
  _stainClosePause(next, now);
  _stainCompleteAt(next, next.index, now, { skipped: true });
  next.alarm = null;
  return next;
}

/**
 * Acknowledge (silence) a pending alarm.
 * @param {Object} run
 * @returns {Object}
 */
function stainRunAcknowledge(run) {
  if (!run || !run.alarm) return run;
  const next = _stainClone(run);
  next.alarm = null;
  return next;
}

/**
 * Totals over all steps: actual and paused milliseconds, completed count.
 * @param {Object} run
 * @returns {{actualMs: number, pausedMs: number, completed: number}}
 */
function stainRunTotals(run) {
  const t = { actualMs: 0, pausedMs: 0, completed: 0 };
  ((run && run.results) || []).forEach(function (r) {
    if (r.actualMs !== null && r.actualMs !== undefined) { t.actualMs += r.actualMs; t.completed += 1; }
    t.pausedMs += r.pausedMs || 0;
  });
  return t;
}
