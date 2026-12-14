/**
 * Stain Timer — page wiring (tool.js)
 * Pure logic (validation, CSV, run state machine) lives in stain-core.js.
 * Contracts kept: `protocol` Workbench type, test hooks serialize/apply/state,
 * #wb-save-btn / #wb-load-btn, stain-protocol.csv / stain-results.csv.
 */
(function () {
  'use strict';

  var TOOL = 'stain-timer';
  var SESSION_KEY = 'labtools:stain-timer:session:v1';
  var LIBRARY_KEY = 'labtools:stain-timer:protocols:v1';
  var BUILTINS_KEY = 'labtools:stain-timer:builtins:v1'; // ids of built-in protocols already offered (D-23)
  var DEMO_NAME = 'Test run';
  var DEMO_VALUE = '__demo__';
  var SAVED_PREFIX = 'saved:';

  var clockOffset = 0; // test hook only (advanceClock)
  function now() { return Date.now() + clockOffset; }
  function $(id) { return document.getElementById(id); }

  var state = {
    settings: { alarm: true, repeat: true, notify: false, wake: true },
    run: null,
    view: 'protocol',
    libraryName: DEMO_NAME,
    showAllErrors: false,
  };
  var touched = {};
  var rows = null;
  var tabs = null;
  var saver = null;
  var tickTimer = null;
  var restoring = false;

  // ── Rows ──────────────────────────────────────────────────────────────────

  function blankStep() { return { solution: '', durationMin: '', durationSec: '', slot: '', note: '' }; }
  function demoSteps() { return STAIN_DEMO_PROTOCOL.map(function (s) { return Object.assign({}, s); }); }
  function steps() { return rows ? rows.getRows() : []; }

  var COLUMNS = [
    { key: 'solution', label: 'Solution', type: 'text', placeholder: 'e.g. 70% EtOH', span: 'full', maxlength: 160 },
    { key: 'durationMin', label: 'Min', type: 'stepper', step: 1, min: 0, inputmode: 'numeric', width: '9rem' },
    { key: 'durationSec', label: 'Sec', type: 'stepper', step: 5, min: 0, max: 59, width: '9rem' },
    { key: 'slot', label: 'Slot', type: 'text', inputmode: 'numeric', placeholder: '—', width: '5.5rem',
      parse: function (raw) { return String(raw).trim(); } },
    { key: 'note', label: 'Note', type: 'text', placeholder: 'Optional note', span: 'full', maxlength: 300 },
  ];

  function onRowsChange(list, change) {
    if (change.type === 'input') {
      touched[change.id] = true;
      if (change.key === 'solution') tryAutoFillSlot(change.id);
    }
    if (change.type === 'remove' && change.row) {
      var removed = change.row;
      var at = change.index;
      var replacedId = change.replacedId || null;
      labtoolsToast('Deleted step ' + (at + 1) + (removed.solution ? ' (' + removed.solution + ')' : ''), {
        action: {
          label: 'Undo',
          onAction: function () {
            if (replacedId && rows.indexOf(replacedId) !== -1) {
              rows.updateRow(replacedId, removed);
              refreshProtocolUi();
              scheduleSave();
            } else {
              rows.add(removed, at);
            }
          },
        },
      });
    }
    if (change.type !== 'input' || change.key === 'solution') state.libraryName = state.libraryName || '';
    refreshProtocolUi();
    scheduleSave();
  }

  function tryAutoFillSlot(id) {
    var row = rows.getRow(id);
    if (!row || String(row.slot || '').trim()) return;
    var name = String(row.solution || '').trim().toLowerCase();
    if (!name) return;
    var match = steps().filter(function (s) {
      return s.rowId !== id && String(s.solution || '').trim().toLowerCase() === name && String(s.slot || '').trim();
    })[0];
    if (match) rows.updateRow(id, { slot: String(match.slot).trim() });
  }

  function refreshProtocolUi() {
    var list = steps();
    var v = stainValidateProtocol(list);
    rows.clearCellStates();
    var ids = rows.getRowIds();
    v.warnings.forEach(function (w) {
      if (state.showAllErrors || touched[ids[w.index]]) rows.setCellState(ids[w.index], w.field, 'warning', w.message);
    });
    v.errors.forEach(function (e) {
      if (e.index < 0) return;
      var id = ids[e.index];
      var row = list[e.index];
      var value = row ? row[e.field] : '';
      var isEmpty = value === '' || value === null || value === undefined;
      // Gentle validation: empty fields are flagged only after interaction or a run attempt.
      if (state.showAllErrors || touched[id] || !isEmpty) rows.setCellState(id, e.field, 'invalid', e.message);
    });
    var alert = $('st-validation');
    if (state.showAllErrors && !v.ok) { alert.textContent = v.first; alert.hidden = false; }
    else alert.hidden = true;
    if (v.ok) state.showAllErrors = false;

    var total = list.reduce(function (sum, s) {
      var ms = stainStepDurationMs(s);
      return sum + (Number.isFinite(ms) && ms > 0 ? ms : 0);
    }, 0);
    $('st-total').innerHTML = '<strong>' + list.length + '</strong> step' + (list.length === 1 ? '' : 's') +
      ' · total <strong>' + labtoolsEscapeHtml(stainFormatElapsed(total)) + '</strong>' +
      (v.ok ? '' : ' · <span>fix the highlighted fields to run</span>');
    renderLibrary();
    renderMismatch();
  }

  // ── Library (saved protocols in this browser) ─────────────────────────────

  function library() {
    var list = labtoolsStore.get(LIBRARY_KEY, []);
    return Array.isArray(list) ? list.filter(function (p) { return p && p.name && Array.isArray(p.steps); }) : [];
  }

  function builtins() { return typeof STAIN_BUILTIN_PROTOCOLS !== 'undefined' ? STAIN_BUILTIN_PROTOCOLS : []; }

  /** Add built-in protocols not offered before to the library (once each, D-23). */
  function seedBuiltins() {
    var seen = labtoolsStore.get(BUILTINS_KEY, []);
    var r = stainSeedBuiltins(library(), Array.isArray(seen) ? seen : [], builtins(), Date.now());
    if (r.seededIds.length === (Array.isArray(seen) ? seen.length : 0)) return;
    if (r.added.length && !labtoolsStore.set(LIBRARY_KEY, r.library)) return; // storage full: try again next load
    labtoolsStore.set(BUILTINS_KEY, r.seededIds);
  }

  function onLibraryRestore() {
    var missing = stainMissingBuiltins(library(), builtins());
    if (!missing.length) return;
    var lib = library().concat(missing.map(function (b) {
      return { name: b.name, steps: b.steps.map(stainNormalizeStep), savedAt: Date.now(), builtin: b.id };
    }));
    lib.sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (!labtoolsStore.set(LIBRARY_KEY, lib)) { labtoolsToast('Couldn’t restore — browser storage is full or blocked', { tone: 'danger' }); return; }
    renderLibrary();
    labtoolsToast('Restored ' + missing.length + ' built-in protocol' + (missing.length === 1 ? '' : 's'), { tone: 'success' });
  }

  function renderLibrary() {
    var sel = $('st-library-select');
    var lib = library();
    var key = stainProtocolKey(steps());
    var current = '';
    lib.forEach(function (p) {
      if (!current && p.name === state.libraryName && stainProtocolKey(p.steps) === key) {
        current = SAVED_PREFIX + p.name;
      }
    });
    if (!current && key === stainProtocolKey(STAIN_DEMO_PROTOCOL)) current = DEMO_VALUE;
    var html = '<option value="">' + (current ? 'Choose a protocol…' : 'Unsaved protocol') + '</option>' +
      '<option value="' + DEMO_VALUE + '">' + DEMO_NAME + ' (3 × 5 s demo)</option>';
    lib.forEach(function (p) {
      html += '<option value="' + labtoolsEscapeHtml(SAVED_PREFIX + p.name) + '">' + labtoolsEscapeHtml(p.name) + ' · ' + p.steps.length + ' step' + (p.steps.length === 1 ? '' : 's') + '</option>';
    });
    if (sel.innerHTML !== html) sel.innerHTML = html;
    sel.value = current;
    $('st-library-delete').disabled = !current || current === DEMO_VALUE;
    $('st-library-note').textContent = lib.length
      ? lib.length + ' saved protocol' + (lib.length === 1 ? '' : 's') + ' in this browser. Built-in protocols use typical published times — check them against your lab’s SOP.'
      : 'Saved protocols stay in this browser.';
    var missing = stainMissingBuiltins(lib, builtins()).length;
    var restore = $('st-library-restore');
    restore.hidden = !missing;
    restore.textContent = 'Restore built-ins (' + missing + ')';
  }

  function replaceSteps(list, label, name) {
    var before = steps();
    var beforeName = state.libraryName;
    touched = {};
    state.showAllErrors = false;
    state.libraryName = name || '';
    rows.setRows(list);
    if (label) {
      labtoolsToast(label, {
        action: { label: 'Undo', onAction: function () { state.libraryName = beforeName; rows.setRows(before); } },
      });
    }
  }

  function onLibrarySelect() {
    var v = $('st-library-select').value;
    if (!v) return;
    if (v === DEMO_VALUE) { replaceSteps(demoSteps(), 'Loaded “' + DEMO_NAME + '”', DEMO_NAME); return; }
    if (v.indexOf(SAVED_PREFIX) !== 0) return;
    var name = v.slice(SAVED_PREFIX.length);
    var p = library().filter(function (x) { return x.name === name; })[0];
    if (p) replaceSteps(p.steps.map(stainNormalizeStep), 'Loaded “' + p.name + '”', p.name);
  }

  function onLibrarySave() {
    var suggested = state.libraryName && state.libraryName !== DEMO_NAME ? state.libraryName : '';
    labtoolsPromptDialog({ title: 'Save protocol', label: 'Protocol name', value: suggested, confirmText: 'Save',
      message: 'Saved in this browser so you can load it again from the list.' })
      .then(function (name) {
        if (!name) return;
        var lib = library();
        var exists = lib.some(function (p) { return p.name === name; });
        var gate = exists ? labtoolsConfirmDialog({ title: 'Replace saved protocol?',
          message: '“' + name + '” already exists. Replace it with the current steps?', confirmText: 'Replace', danger: true })
          : Promise.resolve(true);
        return gate.then(function (ok) {
          if (!ok) return;
          var entry = { name: name, steps: steps().map(stainNormalizeStep), savedAt: Date.now() };
          lib = lib.filter(function (p) { return p.name !== name; });
          lib.push(entry);
          lib.sort(function (a, b) { return a.name.localeCompare(b.name); });
          if (!labtoolsStore.set(LIBRARY_KEY, lib)) { labtoolsToast('Couldn’t save — browser storage is full or blocked', { tone: 'danger' }); return; }
          state.libraryName = name;
          renderLibrary();
          scheduleSave();
          labtoolsToast('Saved “' + name + '”', { tone: 'success' });
        });
      });
  }

  function onLibraryDelete() {
    var v = $('st-library-select').value;
    if (!v || v === DEMO_VALUE || v.indexOf(SAVED_PREFIX) !== 0) return;
    var name = v.slice(SAVED_PREFIX.length);
    labtoolsConfirmDialog({ title: 'Delete saved protocol?', message: '“' + name + '” will be removed from this browser. The steps in the editor stay.',
      confirmText: 'Delete', danger: true }).then(function (ok) {
      if (!ok) return;
      if (!labtoolsStore.set(LIBRARY_KEY, library().filter(function (p) { return p.name !== name; }))) {
        labtoolsToast('Couldn’t delete — browser storage is full or blocked', { tone: 'danger' });
        return;
      }
      state.libraryName = '';
      renderLibrary();
      scheduleSave();
      labtoolsToast('Deleted “' + name + '”');
    });
  }

  // ── CSV import / export ───────────────────────────────────────────────────

  var dropzone = null;

  function importFile(file) {
    var err = $('st-import-error');
    err.hidden = true;
    labtoolsReadFileAsArrayBuffer(file).then(function (buf) {
      var parsed = stainParseProtocolCsv(labtoolsDecodeText(buf));
      if (parsed.error) {
        err.textContent = 'Couldn’t import ' + file.name + ': ' + parsed.error;
        err.hidden = false;
        if (dropzone) dropzone.reset();
        return;
      }
      replaceSteps(parsed.steps, 'Imported ' + parsed.steps.length + ' step' + (parsed.steps.length === 1 ? '' : 's') + ' from ' + file.name,
        String(file.name).replace(/\.[^.]+$/, ''));
      if (dropzone) { dropzone.reset(); dropzone.setLoaded('Imported ' + file.name + ' — drop another file to replace'); }
    }).catch(function (e) {
      err.textContent = 'Couldn’t read ' + file.name + ': ' + (e && e.message ? e.message : e);
      err.hidden = false;
    });
  }

  function exportProtocol() {
    labtoolsDownloadText('stain-protocol.csv', labtoolsToCsv(stainProtocolCsvRows(steps()), { eol: '\n' }), 'text/csv;charset=utf-8');
  }

  function exportResults() {
    if (!state.run) return;
    labtoolsDownloadText('stain-results.csv', labtoolsToCsv(stainResultsCsvRows(state.run), { eol: '\n' }), 'text/csv;charset=utf-8');
  }

  function resultsTsv() {
    if (!state.run || !stainRunHasProgress(state.run)) return '';
    return stainResultsTable(state.run).map(function (r) {
      return r.map(function (c) { return String(c).replace(/[\t\r\n]+/g, ' '); }).join('\t');
    }).join('\n');
  }

  // ── Alarm, vibration, notifications, wake lock ────────────────────────────

  var alarm = {
    ctx: null, scheduled: [], scheduledFor: null, repeatTimer: null,
    ensure: function () {
      if (!this.ctx) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) { try { this.ctx = new Ctx(); } catch (_) { this.ctx = null; } }
      }
      if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (_) { /* ignore */ } }
    },
    pattern: function (startAt) {
      var ctx = this.ctx;
      if (!ctx) return [];
      var out = [];
      [0, 0.42, 0.84].forEach(function (t) {
        try {
          var osc = ctx.createOscillator();
          var gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.frequency.value = 880;
          gain.gain.setValueAtTime(0.0001, startAt + t);
          gain.gain.exponentialRampToValueAtTime(0.3, startAt + t + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, startAt + t + 0.38);
          osc.start(startAt + t);
          osc.stop(startAt + t + 0.4);
          out.push(osc);
        } catch (_) { /* context closed */ }
      });
      return out;
    },
    /** Pre-schedule the end-of-step beeps on the audio clock (not throttled in background tabs). */
    schedule: function (endsAt) {
      this.cancelScheduled();
      if (!state.settings.alarm || !this.ctx) return;
      var delay = (endsAt - now()) / 1000;
      if (delay < 0.05) return;
      this.scheduled = this.pattern(this.ctx.currentTime + delay);
      this.scheduledFor = endsAt;
    },
    cancelScheduled: function () {
      this.scheduled.forEach(function (o) { try { o.stop(0); o.disconnect(); } catch (_) { /* ignore */ } });
      this.scheduled = [];
      this.scheduledFor = null;
    },
    ring: function (at) {
      var self = this;
      if (state.settings.alarm && this.ctx) {
        var alreadyPlayed = this.scheduledFor === at && now() - at < 2500;
        if (!alreadyPlayed) this.pattern(this.ctx.currentTime + 0.02);
      }
      this.scheduled = [];
      this.scheduledFor = null;
      if (state.settings.alarm) vibrate();
      clearInterval(this.repeatTimer);
      this.repeatTimer = null;
      if (state.settings.alarm && state.settings.repeat) {
        this.repeatTimer = setInterval(function () {
          if (!state.run || !state.run.alarm || !state.settings.alarm || !state.settings.repeat) { self.silence(); return; }
          if (self.ctx) self.pattern(self.ctx.currentTime + 0.02);
          vibrate();
        }, 3000);
      }
    },
    silence: function () {
      clearInterval(this.repeatTimer);
      this.repeatTimer = null;
      this.cancelScheduled();
      if (canVibrate()) { try { navigator.vibrate(0); } catch (_) { /* ignore */ } }
    },
  };

  function canVibrate() {
    return typeof navigator.vibrate === 'function' &&
      (!navigator.userActivation || navigator.userActivation.hasBeenActive);
  }

  function vibrate() {
    if (canVibrate()) { try { navigator.vibrate([300, 150, 300]); } catch (_) { /* ignore */ } }
  }

  var notifySupported = typeof window.Notification === 'function';

  function notify(title, body) {
    if (!notifySupported || !state.settings.notify || Notification.permission !== 'granted') return;
    if (document.visibilityState !== 'hidden') return;
    try {
      var n = new Notification(title, { body: body, tag: 'stain-timer', requireInteraction: true });
      n.onclick = function () { try { window.focus(); } catch (_) { /* ignore */ } n.close(); };
    } catch (_) { /* e.g. Android Chrome requires a service worker */ }
  }

  function renderNotifySetting() {
    var box = $('st-notify');
    var help = $('st-notify-help');
    if (!notifySupported) {
      box.checked = false; box.disabled = true;
      help.textContent = 'Notifications aren’t supported in this browser. Keep this tab visible or rely on the alarm.';
      return;
    }
    box.checked = !!state.settings.notify && Notification.permission === 'granted';
    if (Notification.permission === 'denied') help.textContent = 'Notifications are blocked for this page in your browser settings.';
    else if (box.checked) help.textContent = 'You’ll get a notification when a step ends while this tab is hidden.';
    else help.textContent = 'Your browser asks for permission the first time you turn this on.';
  }

  function onNotifyToggle() {
    var box = $('st-notify');
    if (!box.checked) { state.settings.notify = false; renderNotifySetting(); scheduleSave(); return; }
    // Permission is requested only here, from the user's click.
    Promise.resolve(Notification.permission === 'default' ? Notification.requestPermission() : Notification.permission)
      .then(function (perm) {
        state.settings.notify = perm === 'granted';
        renderNotifySetting();
        scheduleSave();
      }, function () { state.settings.notify = false; renderNotifySetting(); });
  }

  var wake = {
    supported: !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function'),
    sentinel: null,
    pending: false,
    update: function () {
      var self = this;
      if (!this.supported) return;
      var want = state.settings.wake && state.run && (state.run.status === 'running' || !!state.run.alarm) &&
        document.visibilityState === 'visible';
      if (want && !this.sentinel && !this.pending) {
        this.pending = true;
        navigator.wakeLock.request('screen').then(function (s) {
          self.pending = false;
          self.sentinel = s;
          s.addEventListener('release', function () { if (self.sentinel === s) self.sentinel = null; });
        }, function () { self.pending = false; });
      } else if (!want && this.sentinel) {
        var s = this.sentinel;
        this.sentinel = null;
        try { s.release(); } catch (_) { /* ignore */ }
      }
    },
  };

  // ── Run ───────────────────────────────────────────────────────────────────

  function setRun(next, opts) {
    state.run = next;
    if (!next || !next.alarm) alarm.silence();
    if (next && next.status === 'running') {
      if (!(opts && opts.keepSchedule)) alarm.schedule(next.endsAt);
    } else if (!(next && next.alarm)) {
      alarm.cancelScheduled();
    }
    wake.update();
    ensureTicking();
    renderRun();
    if (saver && !restoring && !(opts && opts.skipSave)) saver.saveNow();
  }

  function ensureTicking() {
    var need = state.run && (state.run.status === 'running');
    if (need && !tickTimer) tickTimer = setInterval(tick, 200);
    if (!need && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  function tick() {
    if (!state.run) return;
    var r = stainRunTick(state.run, now());
    if (r.completed) {
      state.run = r.run;
      onStepCompleted(r.completed);
      setRun(r.run, { keepSchedule: true });
      return;
    }
    renderCountdown();
  }

  function onStepCompleted(c) {
    var run = state.run;
    var s = run.steps[c.index];
    var late = now() - c.at > 3000;
    alarm.ring(c.at);
    var title = run.status === 'done' ? 'Protocol complete' : 'Step ' + (c.index + 1) + ' done';
    var nextStep = run.status === 'done' ? null : run.steps[run.index];
    notify(title, nextStep ? 'Move slides to ' + nextStep.solution + slotSuffix(nextStep) + '.' : 'All ' + run.steps.length + ' steps finished.');
    announce(title + '. ' + (nextStep ? 'Next: ' + nextStep.solution + '.' : ''));
    if (late || document.visibilityState === 'hidden') {
      $('st-away-text').textContent = 'Step ' + (c.index + 1) + ' (' + s.solution + ') finished at ' +
        stainFormatWallClock(c.at) + ' while this page was in the background or closed.';
      $('st-away').hidden = false;
    }
  }

  function slotSuffix(step) {
    var n = stainParseSlot(step && step.slot);
    return n !== null ? ' (slot ' + n + ')' : '';
  }

  function announce(text) {
    var el = $('st-announce');
    el.textContent = '';
    setTimeout(function () { el.textContent = text; }, 30);
  }

  function withUndo(prev, message) {
    var after = state.run;
    labtoolsToast(message, {
      action: {
        label: 'Undo',
        onAction: function () {
          if (state.run !== after) return;
          setRun(prev);
        },
      },
    });
  }

  function onPrimary() {
    alarm.ensure();
    var run = state.run;
    if (!run) return;
    var t = now();
    if (run.status === 'idle') {
      setRun(stainRunStart(run, t));
      announce('Step ' + (run.index + 1) + ' started.');
    } else if (run.status === 'running') {
      var last = run.index >= run.steps.length - 1;
      setRun(stainRunNext(run, t));
      withUndo(run, last ? 'Finished the protocol early' : 'Ended step ' + (run.index + 1) + ' early, started step ' + (run.index + 2));
    } else if (run.status === 'paused') {
      setRun(stainRunResume(run, t));
    } else if (run.status === 'done') {
      if (run.alarm) { setRun(stainRunAcknowledge(run)); return; }
      labtoolsConfirmDialog({ title: 'Run again?', message: 'The results table will be cleared. Copy or export it first if you need it.',
        confirmText: 'Run again' }).then(function (ok) { if (ok) setRun(stainRunCreate(run.steps)); });
    }
  }

  function onPause() {
    alarm.ensure();
    var run = state.run;
    if (!run) return;
    if (run.status === 'running') setRun(stainRunPause(run, now()));
    else if (run.status === 'paused') setRun(stainRunResume(run, now()));
  }

  function onSkip() {
    var run = state.run;
    if (!run || run.status === 'done') return;
    setRun(stainRunSkip(run, now()));
    withUndo(run, 'Skipped step ' + (run.index + 1));
  }

  function onResetRun() {
    var run = state.run;
    if (!run) return;
    var gate = stainRunHasProgress(run)
      ? labtoolsConfirmDialog({ title: 'Reset the run?', message: 'The timer goes back to step 1 and recorded times are cleared.',
        confirmText: 'Reset', danger: true })
      : Promise.resolve(true);
    gate.then(function (ok) {
      if (!ok) return;
      $('st-away').hidden = true;
      setRun(stainRunCreate(run.steps));
    });
  }

  function onMismatchReset() {
    var v = stainValidateProtocol(steps());
    if (!v.ok) { tabs.select('protocol', { force: true }); state.showAllErrors = true; refreshProtocolUi(); return; }
    labtoolsConfirmDialog({ title: 'Reset with the edited protocol?', message: 'The current run and its recorded times are cleared.',
      confirmText: 'Reset', danger: true }).then(function (ok) {
      if (ok) setRun(stainRunCreate(steps()));
    });
  }

  function setFocusButton(on) {
    var btn = $('btn-focus');
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.textContent = on ? '⛶ Exit focus mode' : '⛶ Focus mode';
  }

  function onFocusMode() {
    var card = $('st-run-card');
    var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    if (document.body.classList.contains('st-focus')) {
      document.body.classList.remove('st-focus');
      setFocusButton(false);
      return;
    }
    var req = card.requestFullscreen || card.webkitRequestFullscreen;
    if (req) {
      Promise.resolve(req.call(card)).catch(function () {
        document.body.classList.add('st-focus');
        setFocusButton(true);
      });
    } else {
      document.body.classList.add('st-focus');
      setFocusButton(true);
    }
  }

  function onFullscreenChange() {
    var on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    setFocusButton(on);
  }

  /** Create the run for the current protocol, keeping a run that has progress. */
  function ensureRun() {
    var run = state.run;
    if (run && stainRunHasProgress(run)) return;
    setRun(stainRunCreate(steps()));
  }

  function validateForRun() {
    var v = stainValidateProtocol(steps());
    if (v.ok) return true;
    state.showAllErrors = true;
    refreshProtocolUi();
    var first = v.errors[0];
    if (first && first.index >= 0) rows.focusCell(rows.getRowIds()[first.index], first.field);
    return false;
  }

  // ── Run rendering ─────────────────────────────────────────────────────────

  function renderCountdown() {
    var run = state.run;
    var el = $('countdown');
    if (!run) { el.textContent = '--:--'; return; }
    var t = now();
    var step = run.steps[run.index];
    var remaining = stainRunRemaining(run, t);
    var text = run.status === 'done' ? '✓' : stainFormatClock(remaining);
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('is-long', text.length > 5);
    el.classList.toggle('is-ending', run.status === 'running' && remaining <= 10000);
    el.classList.toggle('is-paused', run.status === 'paused');
    el.classList.toggle('is-done', run.status === 'done');
    var dur = stainStepDurationMs(step) || 0;
    var pct = run.status === 'done' ? 100 : (dur > 0 ? Math.min(100, Math.max(0, (1 - remaining / dur) * 100)) : 0);
    $('progress-fill').style.width = pct.toFixed(1) + '%';
    $('st-progress').setAttribute('aria-valuenow', String(Math.round(pct)));
    if (run.status === 'running') document.title = stainFormatClock(remaining) + ' — ' + step.solution + ' | Stain Timer';
    var cur = document.querySelector('#steps-list li.is-current .st-steps-meta');
    if (cur && run.status === 'running') cur.textContent = stainFormatClock(remaining) + ' left';
  }

  function renderRun() {
    var run = state.run;
    if (!run) return;
    var step = run.steps[run.index];
    var n = run.steps.length;
    var done = run.status === 'done';
    $('st-run-card').classList.toggle('is-done', done);
    $('step-counter').textContent = done ? 'All ' + n + ' steps done' : 'Step ' + (run.index + 1) + ' of ' + n;
    var slot = stainParseSlot(step.slot);
    $('step-slot-label').textContent = slot !== null ? 'Slot ' + slot : 'No slot';
    $('step-solution').textContent = done ? 'Protocol complete' : step.solution;
    var note = done ? '' : String(step.note || '').trim();
    $('step-note').textContent = note;
    $('step-note').hidden = !note;

    var next = !done && run.index < n - 1 ? run.steps[run.index + 1] : null;
    var strip = $('next-strip');
    if (done) {
      var tot = stainRunTotals(run);
      strip.textContent = 'Total ' + stainFormatElapsed(tot.actualMs) + (tot.pausedMs ? ' · paused ' + stainFormatElapsed(tot.pausedMs) : '');
    } else if (next) {
      strip.innerHTML = '<strong>Next:</strong> step ' + (run.index + 2) + ' · ' + labtoolsEscapeHtml(next.solution) +
        labtoolsEscapeHtml(slotSuffix(next)) + ' · ' + labtoolsEscapeHtml(stainFormatStepDuration(next));
    } else {
      strip.textContent = 'Last step.';
    }

    var primary = $('btn-start');
    var label;
    if (run.status === 'idle') label = stainRunHasProgress(run) ? '▶ Start step ' + (run.index + 1) : '▶ Start';
    else if (run.status === 'running') label = run.index < n - 1 ? 'Next step →' : '✓ Finish';
    else if (run.status === 'paused') label = '▶ Resume';
    else label = run.alarm ? '🔕 Silence alarm' : '↺ Run again';
    primary.textContent = label;

    var pause = $('btn-pause');
    pause.disabled = !(run.status === 'running' || run.status === 'paused');
    pause.textContent = run.status === 'paused' ? '▶ Resume' : '⏸ Pause';
    $('btn-skip').disabled = done;
    $('btn-reset-timer').disabled = !stainRunHasProgress(run);

    // Alarm banner
    var banner = $('st-alarm');
    if (run.alarm) {
      var fin = run.steps[run.alarm.index];
      var html = '<strong>Step ' + (run.alarm.index + 1) + ' done</strong> (' + labtoolsEscapeHtml(fin.solution) + ') at ' +
        labtoolsEscapeHtml(stainFormatWallClock(run.alarm.at)) + '. ';
      html += done ? 'Protocol complete.' : 'Move slides to <strong>' + labtoolsEscapeHtml(step.solution) + '</strong>' +
        labtoolsEscapeHtml(slotSuffix(step)) + ', then start the next step.';
      $('st-alarm-text').innerHTML = html;
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }

    if (run.status === 'paused') document.title = 'Paused — Stain Timer · LabTools';
    else if (run.alarm) document.title = '⏰ Step done — Stain Timer · LabTools';
    else if (done) document.title = '✓ Done — Stain Timer · LabTools';
    else if (run.status !== 'running') document.title = 'Stain Timer · LabTools';

    renderSlotRack();
    renderStepsList();
    renderResults();
    renderMismatch();
    renderCountdown();
    if (tabs) tabs.setDone('protocol', true);
  }

  function renderSlotRack() {
    var run = state.run;
    var rack = $('slot-rack');
    var max = stainMaxSlot(run.steps);
    if (max === null) { rack.hidden = true; return; }
    rack.hidden = false;
    var step = run.steps[run.index];
    var cur = run.status === 'done' ? null : stainParseSlot(step.slot);
    var html = '';
    for (var s = 1; s <= Math.min(max, 60); s++) {
      html += '<span class="st-slot' + (s === cur ? ' is-active' : '') + '"' + (s === cur ? ' aria-current="true"' : '') + '>' + s + '</span>';
    }
    $('slot-rack-row').innerHTML = html;
    var status = $('slot-rack-status');
    if (run.status === 'done') { status.textContent = 'Run complete.'; status.className = 'st-rack-status'; }
    else if (cur !== null) { status.textContent = 'Slides go in ' + step.solution + ', slot ' + cur + '.'; status.className = 'st-rack-status'; }
    else { status.textContent = 'No slot assigned for ' + step.solution + '.'; status.className = 'st-rack-status is-unassigned'; }
  }

  function renderStepsList() {
    var run = state.run;
    var html = '';
    run.steps.forEach(function (s, i) {
      var r = run.results[i];
      var isDone = r.endedAt !== null;
      var isCur = run.status !== 'done' && i === run.index;
      var cls = isCur ? 'is-current' : (isDone ? 'is-done' : '');
      var icon = isCur ? '→' : (isDone ? (r.skipped ? '⏭' : '✓') : '');
      var meta = isDone ? (r.skipped ? 'skipped' : stainFormatElapsed(r.actualMs)) : stainFormatStepDuration(s);
      var slot = stainParseSlot(s.slot);
      var note = String(s.note || '').trim();
      html += '<li class="' + cls + '"' + (isCur ? ' aria-current="step"' : '') + '><span class="st-steps-icon" aria-hidden="true">' + icon +
        '</span><span class="st-steps-num">' + (i + 1) + '</span><span class="st-steps-sol">' + labtoolsEscapeHtml(s.solution) +
        (slot !== null ? ' <span class="lt-muted">· slot ' + slot + '</span>' : '') +
        (note ? '<span class="st-steps-note">' + labtoolsEscapeHtml(note) + '</span>' : '') +
        '</span><span class="st-steps-meta">' + labtoolsEscapeHtml(meta) + '</span></li>';
    });
    $('steps-list').innerHTML = html;
  }

  function renderResults() {
    var run = state.run;
    var table = stainResultsTable(run);
    var head = table[0];
    $('st-results-table').tHead.innerHTML = '<tr>' + head.map(function (h, i) {
      return '<th' + (i >= 3 && i <= 6 ? ' class="num"' : '') + '>' + labtoolsEscapeHtml(h) + '</th>';
    }).join('') + '</tr>';
    $('st-results-table').tBodies[0].innerHTML = table.slice(1).map(function (r) {
      return '<tr>' + r.map(function (c, i) {
        return '<td' + (i >= 3 && i <= 6 ? ' class="num"' : '') + '>' + (c === '' ? '<span class="lt-muted">—</span>' : labtoolsEscapeHtml(c)) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    var has = stainRunHasProgress(run);
    $('btn-copy-results').disabled = !has;
    $('btn-export-results').disabled = !has;
    var tot = stainRunTotals(run);
    $('st-results-total').textContent = has
      ? tot.completed + ' of ' + run.steps.length + ' steps recorded · total ' + stainFormatElapsed(tot.actualMs) +
        ' · paused ' + stainFormatElapsed(tot.pausedMs)
      : 'Times appear here as steps finish.';
  }

  function renderMismatch() {
    var el = $('st-mismatch');
    if (!el || !rows) return;
    el.hidden = !(state.run && stainRunHasProgress(state.run) &&
      stainProtocolKey(state.run.steps) !== stainProtocolKey(steps()));
  }

  // ── Workbench + hooks ─────────────────────────────────────────────────────

  function serializeForWorkbench() {
    return { steps: steps().map(stainPayloadStep) };
  }

  function applyFromWorkbench(data, type) {
    if (type !== 'protocol' || !data || !Array.isArray(data.steps) || !data.steps.length) {
      throw new Error('expected a protocol with at least one step');
    }
    replaceSteps(data.steps.map(function (s) {
      return {
        solution: s.solution === null || s.solution === undefined ? '' : String(s.solution),
        durationMin: s.durationMin === null || s.durationMin === undefined ? 0 : s.durationMin,
        durationSec: s.durationSec === null || s.durationSec === undefined ? 0 : s.durationSec,
        slot: s.slot === null || s.slot === undefined ? '' : String(s.slot),
        note: s.note === null || s.note === undefined ? '' : String(s.note),
      };
    }), null, '');
    if (tabs && tabs.current() !== 'protocol') tabs.select('protocol', { force: true });
  }

  function hasData() {
    return stainProtocolKey(steps()) !== stainProtocolKey(STAIN_DEMO_PROTOCOL) &&
      steps().some(function (s) { return String(s.solution || '').trim(); });
  }

  // ── Persistence ───────────────────────────────────────────────────────────

  function getSession() {
    return {
      steps: steps().map(function (s) {
        return { solution: s.solution, durationMin: s.durationMin, durationSec: s.durationSec, slot: s.slot, note: s.note || '' };
      }),
      settings: state.settings,
      run: state.run,
      view: restoring ? state.view : (tabs ? tabs.current() : state.view),
      libraryName: state.libraryName,
    };
  }

  function applySession(s) {
    if (!s || !Array.isArray(s.steps) || !s.steps.length) throw new Error('bad session');
    if (s.settings && typeof s.settings === 'object') {
      ['alarm', 'repeat', 'notify', 'wake'].forEach(function (k) {
        if (typeof s.settings[k] === 'boolean') state.settings[k] = s.settings[k];
      });
    }
    state.libraryName = typeof s.libraryName === 'string' ? s.libraryName : '';
    rows.setRows(s.steps);
    state.run = stainRunIsValid(s.run) ? s.run : null;
    state.view = s.view === 'run' && state.run ? 'run' : 'protocol';
  }

  function scheduleSave() { if (saver && !restoring) saver.schedule(); }

  function startFresh() {
    alarm.silence();
    touched = {};
    state.showAllErrors = false;
    state.libraryName = DEMO_NAME;
    $('st-away').hidden = true;
    rows.setRows(demoSteps());
    state.run = null;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    wake.update();
    document.title = 'Stain Timer · LabTools';
    if (saver) saver.clear();
    Promise.resolve(tabs.select('protocol', { force: true })).then(function () {
      if (saver) saver.clear();
    });
  }

  function onStartOver() {
    var busy = hasData() || (state.run && stainRunHasProgress(state.run));
    var gate = busy ? labtoolsConfirmDialog({ title: 'Reset the stain timer?',
      message: 'The protocol goes back to the Test run demo and any run in progress is cleared. Saved protocols are kept.',
      confirmText: 'Reset', danger: true }) : Promise.resolve(true);
    gate.then(function (ok) { if (ok) startFresh(); });
  }

  function syncSettingsUi() {
    $('alarm-toggle').checked = state.settings.alarm;
    $('st-repeat').checked = state.settings.repeat;
    $('st-wake').checked = state.settings.wake;
    $('st-repeat').disabled = !state.settings.alarm;
    $('st-wake').disabled = !wake.supported;
    if (!wake.supported) {
      $('st-wake').checked = false;
      $('st-wake-help').textContent = 'Not supported in this browser — set your device to stay awake during a run.';
    }
    renderNotifySetting();
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  function init() {
    rows = labtoolsEditableRows('#proto-body', {
      columns: COLUMNS,
      rows: demoSteps(),
      minRows: 1,
      blankRow: blankStep,
      rowLabel: function (i) { return 'Step ' + (i + 1); },
      onChange: onRowsChange,
    });

    tabs = labtoolsTabs('#st-flow', {
      canLeave: function (from, to) {
        if (from === 'protocol' && to === 'run') {
          if (!validateForRun()) return false;
          ensureRun();
          return true;
        }
        if (from === 'run' && state.run && (state.run.status === 'running' || state.run.status === 'paused')) {
          return labtoolsConfirmDialog({ title: 'Leave the run?',
            message: 'The timer keeps counting and the alarm still sounds. Come back to the Run step any time.',
            confirmText: 'Go to protocol', cancelText: 'Stay' });
        }
        return true;
      },
      onChange: function (id) {
        state.view = id;
        if (id === 'run') renderRun();
        scheduleSave();
      },
    });

    seedBuiltins();
    saver = labtoolsAutosave({ key: SESSION_KEY, getState: getSession, applyState: applySession });
    restoring = true;
    var restored = saver.restore();
    syncSettingsUi();
    refreshProtocolUi();

    if (state.run) {
      if (state.view === 'run') tabs.select('run', { force: true });
      var caught = stainRunTick(state.run, now());
      if (caught.completed) {
        state.run = caught.run;
        onStepCompleted(caught.completed);
      }
      setRun(state.run, { keepSchedule: false, skipSave: !caught.completed });
    }
    restoring = false;
    if (restored.restored && (hasData() || (state.run && stainRunHasProgress(state.run)))) {
      labtoolsRestoreNotice($('main'), {
        savedAt: restored.savedAt,
        message: state.run && stainRunHasProgress(state.run)
          ? 'Restored your protocol and the run in progress.' : 'Restored your previous session.',
        onStartFresh: function () { startFresh(); },
      });
    }

    $('st-add-step').addEventListener('click', function () { rows.focusCell(rows.add(), 'solution'); });
    $('st-clear-steps').addEventListener('click', function () { replaceSteps([blankStep()], 'Cleared all steps', ''); rows.focusCell(rows.getRowIds()[0], 'solution'); });
    $('btn-run').addEventListener('click', function () { tabs.select('run'); });
    $('st-start-over').addEventListener('click', onStartOver);
    $('st-library-select').addEventListener('change', onLibrarySelect);
    $('st-library-save').addEventListener('click', onLibrarySave);
    $('st-library-delete').addEventListener('click', onLibraryDelete);
    $('st-library-restore').addEventListener('click', onLibraryRestore);
    $('st-export-protocol').addEventListener('click', exportProtocol);
    dropzone = labtoolsDropzone('#st-import-zone', { input: '#import-input', accept: '.csv,.tsv,.txt,text/csv',
      onFiles: function (files) { importFile(files[0]); } });
    labtoolsEnterAdvances('#st-steps-wrap', { onLast: function () { rows.focusCell(rows.add(), 'solution'); } });

    $('alarm-toggle').addEventListener('change', function (e) {
      state.settings.alarm = e.target.checked;
      if (e.target.checked) {
        alarm.ensure();
        if (state.run && state.run.status === 'running') alarm.schedule(state.run.endsAt);
      } else {
        alarm.silence();
      }
      syncSettingsUi();
      scheduleSave();
    });
    $('st-repeat').addEventListener('change', function (e) {
      state.settings.repeat = e.target.checked;
      if (!e.target.checked) {
        clearInterval(alarm.repeatTimer);
        alarm.repeatTimer = null;
      }
      scheduleSave();
    });
    $('st-wake').addEventListener('change', function (e) { state.settings.wake = e.target.checked; wake.update(); scheduleSave(); });
    $('st-notify').addEventListener('change', onNotifyToggle);

    $('btn-start').addEventListener('click', onPrimary);
    $('btn-pause').addEventListener('click', onPause);
    $('btn-skip').addEventListener('click', onSkip);
    $('btn-reset-timer').addEventListener('click', onResetRun);
    $('btn-silence').addEventListener('click', function () { if (state.run) setRun(stainRunAcknowledge(state.run)); });
    $('btn-focus').addEventListener('click', onFocusMode);
    $('st-away-dismiss').addEventListener('click', function () { $('st-away').hidden = true; });
    $('st-mismatch-reset').addEventListener('click', onMismatchReset);
    $('btn-export-results').addEventListener('click', exportResults);
    labtoolsCopyButton('#btn-copy-results', resultsTsv);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('st-focus') && !e.defaultPrevented) {
        document.body.classList.remove('st-focus');
        setFocusButton(false);
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { tick(); wake.update(); }
    });
  }

  labtoolsRegisterToolTypes('stain-timer', ['protocol'], ['protocol']);

  // tool.js loads at the end of <body>, so the markup is ready: initialise now
  // (test hooks below must never see an uninitialised page).
  init();

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: serializeForWorkbench,
    suggestLabel: function () {
      return state.libraryName && state.libraryName !== DEMO_NAME
        ? state.libraryName : 'Staining Protocol ' + new Date().toISOString().slice(0, 10);
    },
    metadata: function () { return { stepCount: steps().length }; },
    apply: applyFromWorkbench,
    hasData: hasData,
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeForWorkbench,
    apply: applyFromWorkbench,
    state: function () {
      var list = steps();
      return { stepCount: list.length, solutions: list.map(function (s) { return s.solution; }) };
    },
    // Additive, test-only hooks.
    runState: function () {
      return state.run ? Object.assign(JSON.parse(JSON.stringify(state.run)), { remainingMs: stainRunRemaining(state.run, now()) }) : null;
    },
    advanceClock: function (ms) { clockOffset += Number(ms) || 0; tick(); return now(); },
  });

})();
