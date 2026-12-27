/**
 * Centrifuge Calculator — tool wiring (tools/centrifuge-calc/tool.js)
 *
 * One setting (× g, RPM, rev/s, rad/s or m/s²) plus the rotor radius gives the
 * same run in every unit. Maths lives in ./centrifuge-core.js.
 *
 * Test contract: hooks serialize() → session state, apply(state),
 * state() → { result, rotors }, reset().
 */
(function () {
  'use strict';

  var TOOL = 'centrifuge-calc';
  var STORAGE_KEY = 'labtools:centrifuge-calc:session:v1';
  var ROTORS_KEY = 'labtools:centrifuge-calc:rotors:v1';
  var DEFAULTS = { value: '', unit: 'rcf', radius: '', radiusUnit: 'mm', maxRpm: '', step: '1', centrifuge: '', rotor: '' };

  labtoolsRegisterToolTypes('centrifuge-calc', [], []);

  var $ = function (id) { return document.getElementById(id); };
  var num = labtoolsParseNumber;
  var rotors = cfCleanRotors(labtoolsStore.get(ROTORS_KEY, []));
  var loaded = null;         // radius/unit/max last filled in from a saved rotor
  var result = { ok: false, need: 'value' };
  var saver = null;

  // ── Controls ──────────────────────────────────────────────────────────────
  var unitChoice = labtoolsSegmented('#cf-unit', { value: DEFAULTS.unit, onChange: changed });
  var stepChoice = labtoolsSegmented('#cf-step', { value: DEFAULTS.step, onChange: changed });
  var radiusUnitChoice = labtoolsSegmented('#cf-radius-unit', { value: DEFAULTS.radiusUnit, onChange: rotorEdited });
  $('cf-value').addEventListener('input', changed);
  $('cf-radius').addEventListener('input', rotorEdited);
  $('cf-max').addEventListener('input', rotorEdited);
  labtoolsEnterAdvances('#cf-inputs');

  function changed() {
    render();
    if (saver) saver.schedule();
  }

  function rotorEdited() {
    renderRotorStatus();
    changed();
  }

  // ── State ─────────────────────────────────────────────────────────────────
  function getState() {
    return {
      value: $('cf-value').value, unit: unitChoice.get(),
      radius: $('cf-radius').value, radiusUnit: radiusUnitChoice.get(),
      maxRpm: $('cf-max').value, step: stepChoice.get(),
      centrifuge: $('cf-centrifuge').value, rotor: $('cf-rotor').value,
    };
  }

  function applyState(state) {
    var s = Object.assign({}, DEFAULTS, state);
    $('cf-value').value = String(s.value);
    $('cf-radius').value = String(s.radius);
    $('cf-max').value = String(s.maxRpm);
    unitChoice.set(CF_UNITS[s.unit] ? s.unit : DEFAULTS.unit, { silent: true });
    radiusUnitChoice.set(CF_LENGTHS[s.radiusUnit] ? s.radiusUnit : DEFAULTS.radiusUnit, { silent: true });
    stepChoice.set(CF_STEPS.indexOf(Number(s.step)) >= 0 ? s.step : DEFAULTS.step, { silent: true });
    $('cf-centrifuge').value = String(s.centrifuge);
    $('cf-rotor').value = String(s.rotor);
    loaded = pairState() === 'saved' ? values() : null;
    renderRotorStatus();
    render();
  }

  function resetAll() {
    var snapshot = getState();
    applyState(DEFAULTS);
    if (saver) saver.clear();
    return snapshot;
  }

  function hasInput(s) { return !!(s.value.trim() || s.radius.trim() || s.maxRpm.trim() || s.centrifuge.trim() || s.rotor.trim()); }

  // ── Saved rotors ──────────────────────────────────────────────────────────
  function centrifugeName() { return $('cf-centrifuge').value.trim(); }
  function rotorName() { return $('cf-rotor').value.trim(); }
  function values() { return { radius: $('cf-radius').value.trim(), unit: radiusUnitChoice.get(), maxRpm: $('cf-max').value.trim() }; }
  function sameValues(a, b) { return a.radius === b.radius && a.unit === b.unit && a.maxRpm === b.maxRpm; }
  function savedValues() {
    var r = cfFindRotor(rotors, rotorName());
    var fit = cfFindFit(rotors, rotorName(), centrifugeName());
    return fit ? { radius: r.radius, unit: r.unit, maxRpm: fit.maxRpm } : null;
  }

  /** @returns {'none'|'new'|'unpaired'|'changed'|'saved'} how the fields relate to the saved list */
  function pairState() {
    if (!rotorName()) return 'none';
    if (!cfFindRotor(rotors, rotorName())) return 'new';
    var saved = savedValues();
    if (!saved) return centrifugeName() ? 'unpaired' : 'none';
    return sameValues(saved, values()) ? 'saved' : 'changed';
  }

  function valuesText(v) { return v.radius + ' ' + v.unit + (v.maxRpm ? ', max ' + v.maxRpm + ' RPM' : ', no maximum speed'); }

  function renderRotorStatus() {
    var state = pairState();
    $('cf-rotor-delete').disabled = !savedValues();
    $('cf-rotor-status').textContent = {
      none: 'To save a rotor, type its name and centrifuge above.',
      new: 'New rotor, not saved yet.',
      unpaired: 'Not saved for this centrifuge. Check that the rotor is approved for it before you add it.',
      changed: 'Differs from the saved values' + (savedValues() ? ' (' + valuesText(savedValues()) + ').' : '.'),
      saved: 'Saved.',
    }[state];
  }

  /**
   * Fill radius and maximum speed for the names in the fields. Values the user
   * typed are kept unless `force` (a choice from the list); values that came
   * from another saved rotor never stay behind under a new name.
   */
  function loadForNames(force) {
    var now = values();
    var typed = (now.radius || now.maxRpm) && !(loaded && sameValues(loaded, now));
    if (force || !typed) {
      var r = cfFindRotor(rotors, rotorName());
      var fit = cfFindFit(rotors, rotorName(), centrifugeName());
      $('cf-radius').value = r ? r.radius : '';
      if (r) radiusUnitChoice.set(r.unit, { silent: true });
      $('cf-max').value = fit ? fit.maxRpm : '';
      loaded = r ? values() : null;
    }
    rotorEdited();
  }

  function chooseCentrifuge(name) {
    $('cf-centrifuge').value = name;
    var fitting = rotors.filter(function (r) { return cfFindFit(rotors, r.name, name); });
    // Keep a rotor being named for the first time; replace one that does not fit.
    if (!rotorName() || (cfFindRotor(rotors, rotorName()) && !cfFindFit(rotors, rotorName(), name))) {
      $('cf-rotor').value = fitting.length === 1 ? fitting[0].name : '';
    }
    loadForNames(!!cfFindRotor(rotors, rotorName()));
  }

  function chooseRotor(name) {
    $('cf-rotor').value = name;
    var fits = cfFindRotor(rotors, name).fits;
    if (!cfFindFit(rotors, name, centrifugeName())) $('cf-centrifuge').value = fits.length === 1 ? fits[0].centrifuge : '';
    loadForNames(true);
  }

  /** Two groups: what fits the other field's saved name, then the rest. */
  function groups(names, other, otherIsSaved, fits) {
    if (!otherIsSaved) return [{ label: '', names: names }];
    return [
      { label: 'Fits ' + other, names: names.filter(fits) },
      { label: 'Not saved for ' + other, names: names.filter(function (n) { return !fits(n); }) },
    ];
  }

  /**
   * Editable dropdown: opens with every saved name, filters while typing, and
   * accepts any new text.
   * @param {{id: string, groups: function(): Array, choose: function(string)}} o
   */
  function mountCombo(o) {
    var input = $(o.id);
    var list = $(o.id + '-list');
    var options = [];
    var active = -1;

    function close() {
      list.hidden = true;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function setActive(i) {
      active = i;
      options.forEach(function (el, k) {
        el.classList.toggle('is-active', k === i);
        el.setAttribute('aria-selected', k === i ? 'true' : 'false');
      });
      if (i < 0) { input.removeAttribute('aria-activedescendant'); return; }
      input.setAttribute('aria-activedescendant', options[i].id);
      options[i].scrollIntoView({ block: 'nearest' });
    }
    function open(filter) {
      var q = cfNameKey(filter);
      list.textContent = '';
      options = [];
      o.groups().forEach(function (g) {
        var names = g.names.filter(function (n) { return cfNameKey(n).indexOf(q) >= 0; });
        if (!names.length) return;
        var box = document.createElement('div');
        if (g.label) {
          var head = document.createElement('div');
          head.className = 'cf-combo-group';
          head.textContent = g.label;
          head.setAttribute('aria-hidden', 'true');
          box.setAttribute('role', 'group');
          box.setAttribute('aria-label', g.label);
          box.appendChild(head);
        }
        names.forEach(function (n) {
          var el = document.createElement('div');
          el.className = 'cf-combo-option';
          el.id = o.id + '-opt-' + options.length;
          el.setAttribute('role', 'option');
          el.setAttribute('aria-selected', 'false');
          el.dataset.name = n;
          el.textContent = n;
          options.push(el);
          box.appendChild(el);
        });
        list.appendChild(box);
      });
      if (!options.length) { close(); return; }
      setActive(-1);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      list.scrollIntoView({ block: 'nearest' });
    }
    function choose(name) { close(); o.choose(name); }

    input.addEventListener('click', function () { if (list.hidden) open(''); });
    input.addEventListener('input', function () { open(input.value); rotorEdited(); });
    input.addEventListener('change', function () { loadForNames(false); });
    input.addEventListener('blur', close);
    input.addEventListener('keydown', function (e) {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) open('');
        if (!options.length) return;
        var step = e.key === 'ArrowDown' ? 1 : -1;
        setActive(active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length);
      } else if (e.key === 'Enter' && !list.hidden && active >= 0) {
        e.preventDefault();
        choose(options[active].dataset.name);
      } else if (e.key === 'Escape' && !list.hidden) {
        e.preventDefault();
        close();
      }
    });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep focus in the field
    list.addEventListener('click', function (e) {
      var el = e.target.closest('.cf-combo-option');
      if (el) choose(el.dataset.name);
    });
  }

  mountCombo({
    id: 'cf-centrifuge', choose: chooseCentrifuge,
    groups: function () {
      var r = cfFindRotor(rotors, rotorName());
      return groups(cfCentrifuges(rotors), r && r.name, !!r, function (n) { return !!cfFindFit(rotors, r.name, n); });
    },
  });
  mountCombo({
    id: 'cf-rotor', choose: chooseRotor,
    groups: function () {
      var c = cfCentrifuges(rotors).filter(function (n) { return cfNameKey(n) === cfNameKey(centrifugeName()); })[0];
      return groups(rotors.map(function (r) { return r.name; }), c, !!c, function (n) { return !!cfFindFit(rotors, n, c); });
    },
  });

  /** @returns {boolean} false when the browser refused to store the list */
  function storeRotors(list) {
    if (!labtoolsStore.set(ROTORS_KEY, list)) {
      labtoolsToast('This browser could not save the rotor list.', { tone: 'danger' });
      return false;
    }
    rotors = list;
    return true;
  }

  function askFor(id, message) {
    labtoolsToast(message, { tone: 'warn' });
    $(id).focus();
  }

  $('cf-rotor-save').addEventListener('click', async function () {
    var v = values();
    if (!centrifugeName()) return askFor('cf-centrifuge', 'Enter the centrifuge name or model.');
    if (!rotorName()) return askFor('cf-rotor', 'Enter the rotor name or model.');
    if (!Number.isFinite(cfRadiusMm(num(v.radius), v.unit))) return askFor('cf-radius', 'Enter the rotor radius.');
    if (v.maxRpm && !cfPositive(num(v.maxRpm))) return askFor('cf-max', 'Correct the maximum speed, or clear it.');

    var pair = { rotor: rotorName(), centrifuge: centrifugeName(), radius: v.radius, unit: v.unit, maxRpm: v.maxRpm };
    var existing = cfFindRotor(rotors, pair.rotor);
    var saved = savedValues();
    var others = existing ? existing.fits.map(function (f) { return f.centrifuge; })
      .filter(function (n) { return cfNameKey(n) !== cfNameKey(pair.centrifuge); }) : [];
    var newRadius = existing && (existing.radius !== v.radius || existing.unit !== v.unit);
    if ((saved && !sameValues(saved, v)) || newRadius) {
      var ok = await labtoolsConfirmDialog({
        title: 'Change “' + existing.name + '”?',
        message: 'Saved: ' + (saved ? valuesText(saved) : existing.radius + ' ' + existing.unit) + '. New: ' + valuesText(v) + '.' +
          (newRadius && others.length ? ' The new radius also applies to this rotor in ' + others.join(', ') + '.' : ''),
        confirmText: 'Change',
      });
      if (!ok) return;
    }
    if (!storeRotors(cfSavePair(rotors, pair))) return;
    loaded = v;
    rotorEdited();
    labtoolsToast('Saved “' + pair.rotor + '” for “' + pair.centrifuge + '”', { tone: 'success' });
  });

  $('cf-rotor-delete').addEventListener('click', function () {
    var saved = savedValues();
    if (!saved) return;
    var pair = Object.assign({ rotor: rotorName(), centrifuge: centrifugeName() }, saved);
    if (!storeRotors(cfDeletePair(rotors, pair.rotor, pair.centrifuge))) return;
    $('cf-rotor').value = '';
    loadForNames(true);
    $('cf-rotor').focus();
    labtoolsToast('Deleted “' + pair.rotor + '” for “' + pair.centrifuge + '”', {
      action: { label: 'Undo', onAction: function () {
        // Anything saved since then wins.
        if (cfFindFit(rotors, pair.rotor, pair.centrifuge)) return;
        var r = cfFindRotor(rotors, pair.rotor);
        if (!storeRotors(cfSavePair(rotors, r ? Object.assign({}, pair, { radius: r.radius, unit: r.unit }) : pair))) return;
        if (!rotorName() && !values().radius) chooseRotorIn(pair); else renderRotorStatus();
      } },
    });
  });

  function chooseRotorIn(pair) {
    $('cf-centrifuge').value = pair.centrifuge;
    $('cf-rotor').value = pair.rotor;
    loadForNames(true);
  }

  // ── Rendering ─────────────────────────────────────────────────────────────
  /** @param {'invalid'|'warning'|''} tone */
  function setField(id, tone, message) {
    $(id + '-field').classList.toggle('is-invalid', tone === 'invalid');
    $(id + '-field').classList.toggle('is-warning', tone === 'warning');
    $(id).setAttribute('aria-invalid', tone === 'invalid' ? 'true' : 'false');
    $(id + '-msg').textContent = message || '';
  }

  /** Parsed number; marks the field when it has text that is not a positive number. */
  function readField(id) {
    var n = num($(id).value);
    var bad = $(id).value.trim() !== '' && !cfPositive(n);
    setField(id, bad ? 'invalid' : '', bad ? 'Enter a number above 0.' : '');
    return { n: n, bad: bad };
  }

  function addAlert(tone, text) {
    var el = document.createElement('div');
    el.className = 'lt-alert lt-alert-' + tone;
    el.textContent = text;
    $('cf-warnings').appendChild(el);
  }

  function radiusText() { return $('cf-radius').value.trim() + ' ' + radiusUnitChoice.get(); }

  function render() {
    var value = readField('cf-value');
    var radius = readField('cf-radius');
    var max = readField('cf-max');
    var radiusMm = cfRadiusMm(radius.n, radiusUnitChoice.get());
    if (radiusMm < CF_RADIUS_WARN_MM.min || radiusMm > CF_RADIUS_WARN_MM.max) {
      setField('cf-radius', 'warning', 'Unusual for a lab rotor. Check the unit, and that this is the radius, not the diameter.');
    }

    // An unreadable maximum must not look like "no limit": hold the result back.
    result = max.bad ? { ok: false, need: 'max' }
      : cfSolve({ value: value.n, unit: unitChoice.get(), radiusMm: radiusMm, step: Number(stepChoice.get()), maxRpm: max.n });

    $('cf-warnings').textContent = '';
    ['rcf', 'rpm', 'hz', 'rads', 'ms2'].forEach(function (u) {
      $('cf-out-' + u).textContent = result.ok ? cfFormat(result.at[u]) : '—';
    });

    var forSpeed = CF_UNITS[unitChoice.get()].force;
    var label = forSpeed ? (result.overMax ? 'Would need' : 'Set the centrifuge to') : 'Relative centrifugal force';
    var shown = '—';
    var sub = '';
    if (!result.ok) {
      sub = result.need === 'max' ? 'Correct the maximum speed, or clear it.'
        : result.need === 'radius' ? 'Enter the rotor radius.'
          : 'Enter a speed or force.';
    } else if (forSpeed) {
      shown = cfFormat(result.at.rpm);
      sub = 'Gives ' + cfFormat(result.at.rcf) + ' × g at ' + radiusText();
    } else {
      shown = cfFormat(result.at.rcf);
      sub = shown === '—' ? 'Enter the rotor radius.' : 'At ' + cfFormat(result.at.rpm) + ' RPM and ' + radiusText();
    }
    var hasAnswer = shown !== '—';
    var unit = forSpeed ? 'RPM' : '× g';
    $('cf-hero-label').textContent = label;
    $('cf-hero-value').textContent = shown;
    $('cf-hero-unit').textContent = hasAnswer ? unit : '';
    $('cf-hero-sub').textContent = sub;
    $('cf-hero').classList.toggle('is-muted', !hasAnswer);
    $('cf-hero').classList.toggle('is-bad', !!result.overMax);
    $('cf-dock-label').textContent = result.overMax ? 'Too fast for this rotor' : forSpeed ? 'Set to' : 'RCF';
    $('cf-dock-value').textContent = hasAnswer ? shown + ' ' + unit : '—';
    $('cf-copy-btn').disabled = !hasAnswer;

    if (result.overMax) {
      addAlert('danger', 'Too fast for this rotor: its maximum is ' + cfFormat(max.n) + ' RPM' +
        (Number.isFinite(result.maxRcf) ? ' (' + cfFormat(result.maxRcf) + ' × g)' : '') + '.');
    }
    if (result.ok && Math.abs(result.deviation) > CF_ROUND_WARN) {
      addAlert('warn', 'Rounding to steps of ' + stepChoice.get() + ' RPM changes the force by ' +
        (result.deviation > 0 ? '+' : '−') + (Math.abs(result.deviation) * 100).toFixed(1) + '%.');
    }
  }

  labtoolsCopyButton('#cf-copy-btn', function () {
    return cfFormat(result.at.rpm) + ' RPM = ' + cfFormat(result.at.rcf) + ' × g (r = ' + radiusText() +
      (rotorName() ? ', ' + rotorName() + (centrifugeName() ? ' in ' + centrifugeName() : '') : '') + ')' + (result.overMax ? ' — ABOVE ROTOR MAXIMUM' : '');
  });

  // ── Reset, restore, hooks ─────────────────────────────────────────────────
  $('cf-reset-btn').addEventListener('click', async function () {
    if (hasInput(getState()) && !(await labtoolsConfirmDialog({
      title: 'Reset the calculator?',
      message: 'This clears the setting and rotor fields. Your saved rotors are kept.',
      confirmText: 'Reset', danger: true,
    }))) return;
    resetAll();
    $('cf-value').focus();
  });

  saver = labtoolsAutosave({
    key: STORAGE_KEY,
    getState: getState,
    applyState: applyState,
  });
  var restored = saver.restore();
  if (!restored.restored) applyState(DEFAULTS);
  else if (hasInput(getState())) {
    labtoolsRestoreNotice($('cf-notices'), {
      savedAt: restored.savedAt,
      onStartFresh: function () {
        var snapshot = resetAll();
        labtoolsToast('Started fresh', { action: { label: 'Undo', onAction: function () { applyState(snapshot); saver.schedule(); } } });
      },
    });
  }

  labtoolsRegisterTestHooks(TOOL, {
    serialize: getState,
    apply: function (state) { applyState(state); saver.schedule(); },
    state: function () { return { result: result, rotors: rotors }; },
    reset: resetAll,
  });

  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(function (entries) {
      $('cf-dock').classList.toggle('cf-dock-hidden', entries[entries.length - 1].isIntersecting);
    }).observe($('cf-hero'));
  }
})();
