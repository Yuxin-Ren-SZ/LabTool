/**
 * Cell Seeding — tool wiring (tools/seeding-calc/tool.js)
 *
 * Step 1 (Stock): the shared hemocytometer component, or a known
 * concentration. Step 2 (Plan): "Seed wells" (vessel presets → pipetting
 * callout) or "Custom dilution" (live C₁V₁ = C₂V₂). Pure maths lives in
 * ./seeding-core.js and assets/js/labtools-hemocytometer.js.
 *
 * Test contract: hooks serialize() → seeding-plan payload,
 * apply(data, 'conc-data'|'sample-list'), state() → { density: number,
 * bypassOn: boolean }; #wb-save-btn / #wb-load-btn.
 * URL hand-off from Cell Count: ?density=<cells/mL>&vol=<mL>&name=<text>.
 */
(function () {
  'use strict';

  var TOOL = 'seeding-calc';
  var STORAGE_KEY = 'labtools:seeding-calc:session:v1';

  labtoolsRegisterToolTypes('seeding-calc', ['seeding-plan'], ['conc-data', 'sample-list']);

  var $ = function (id) { return document.getElementById(id); };
  var num = function (v) { return labtoolsParseNumber(v); };
  var sci = function (n) { return labtoolsFormatSci(n, 3); };

  // ── State not held in form fields ─────────────────────────────────────────
  var stockMode = 'count';      // 'count' | 'known'
  var knownUnit = 'M';
  var vesselId = '96';
  var wellVolUnit = 'uL';
  var targetMode = 'well';
  var solve = 'v1';
  var dilUnits = { c1: 'M', c2: 'M', v1: 'mL', v2: 'mL' };
  var saver = null;
  var restoring = false;
  var lastStock = { density: NaN, volML: NaN, hemo: null };
  var lastPlan = null;
  var lastDil = null;
  var touched = {};

  // ── Step tabs ─────────────────────────────────────────────────────────────
  var steps = labtoolsTabs('#sc-steps', {
    initial: 'stock',
    onChange: function () { renderDock(); schedule(); },
  });
  var planTabs = labtoolsTabs('#sc-plan-tabs', {
    initial: 'wells',
    onChange: function () { renderPlanSide(); renderDock(); schedule(); },
  });

  // ── Step 1: stock ─────────────────────────────────────────────────────────
  var hemo = labtoolsMountHemocytometer($('sc-hemo'), {
    idPrefix: '',
    docsHref: '../../docs/counting-modes.html',
    volumeLabel: 'Resuspension volume',
    volumeHelp: 'Volume of your cell suspension — the plan checks you have enough cells.',
    onChange: function () { refresh(); },
  });

  var stockSeg = labtoolsSegmented('#sc-stock-mode', {
    value: stockMode,
    onChange: function (v) { setStockMode(v); },
  });
  var knownSeg = labtoolsSegmented('#bypass-conc-pills', {
    value: knownUnit,
    onChange: function (v) { setKnownUnit(v); },
  });

  function setStockMode(v) {
    stockMode = v === 'known' ? 'known' : 'count';
    stockSeg.set(stockMode, { silent: true });
    $('sc-count-panel').hidden = stockMode !== 'count';
    $('sc-known-panel').hidden = stockMode !== 'known';
    refresh();
  }

  /** Convert the displayed known value so the cells/mL quantity is preserved. */
  function setKnownUnit(v) {
    var old = SC_CONC_UNITS[knownUnit] || SC_CONC_UNITS.M;
    var next = SC_CONC_UNITS[v] ? v : 'M';
    var el = $('bypass-conc');
    var cells = labtoolsParseCellConc(el.value);
    var hasSuffix = /[kmb]\s*$/i.test(el.value.trim());
    knownUnit = next;
    knownSeg.set(next, { silent: true });
    if (Number.isFinite(cells) && !hasSuffix) {
      el.value = trimNum(cells * old.mult / SC_CONC_UNITS[next].mult);
    }
    refresh();
  }

  /** Plain number to 4 significant figures, no separators ("4.25", "362.5"). */
  function trimNum(n) {
    if (!Number.isFinite(n)) return '';
    return String(Number(n.toPrecision(4)));
  }

  function knownDensity() {
    var raw = $('bypass-conc').value;
    var t = raw.trim();
    if (!t) return { value: NaN, error: '' };
    // A K/M/B suffix is absolute ("2.5M" = 2,500,000); a plain number uses the pill unit.
    var hasSuffix = /[kmb]\s*$/i.test(t);
    var n = labtoolsParseCellConc(t);
    if (!Number.isFinite(n)) return { value: NaN, error: 'Enter a number, e.g. 2.5 or 2.5M.' };
    if (n <= 0) return { value: NaN, error: 'Concentration must be greater than 0.' };
    return { value: hasSuffix ? n : n * (SC_CONC_UNITS[knownUnit] || SC_CONC_UNITS.M).mult, error: '' };
  }

  function knownVolume() {
    var t = $('sc-known-vol').value.trim();
    if (!t) return { value: NaN, error: '' };
    var n = num(t);
    if (!Number.isFinite(n)) return { value: NaN, error: 'Enter a number.' };
    if (n <= 0) return { value: NaN, error: 'Volume must be greater than 0.' };
    return { value: n, error: '' };
  }

  function computeStock() {
    if (stockMode === 'known') {
      var d = knownDensity();
      var v = knownVolume();
      return { density: d.value, volML: v.value, hemo: null, errors: { conc: d.error, vol: v.error } };
    }
    var r = hemo.getResult();
    return { density: r.ok ? r.density : NaN, volML: r.volML, hemo: r, errors: {} };
  }

  function setFieldMsg(fieldEl, msgEl, msg, tone) {
    if (fieldEl) {
      var invalid = tone === 'invalid' && !!msg;
      fieldEl.classList.toggle('is-invalid', invalid);
      fieldEl.classList.toggle('is-warning', tone === 'warning' && !!msg);
      var input = fieldEl.querySelector('input, select, textarea');
      if (input) {
        if (invalid) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
    }
    if (msgEl) msgEl.textContent = msg || '';
  }

  function setStat(id, tone) {
    var el = $(id);
    ['is-good', 'is-warn', 'is-bad', 'is-muted'].forEach(function (c) { el.classList.remove(c); });
    if (tone) el.classList.add('is-' + tone);
  }

  function renderStock(s) {
    var ok = Number.isFinite(s.density);
    $('sc-stock-hero').classList.toggle('is-muted', !ok);
    $('sc-stock-value').textContent = ok ? sci(s.density) : '—';
    var sub;
    if (ok) {
      sub = labtoolsFormatCompact(s.density, 3) + '/mL';
      if (s.hemo && Number.isFinite(s.hemo.viability)) sub += ' · ' + s.hemo.viability.toFixed(1) + '% viable';
      if (Number.isFinite(s.volML)) sub += ' · ' + s.volML + ' mL available';
    } else {
      sub = stockMode === 'known' ? 'Enter the stock concentration.' : 'Enter a live count to see the concentration.';
    }
    $('sc-stock-sub').textContent = sub;

    var name = $('sc-name').value.trim();
    $('sc-stock-badge').hidden = !name;
    $('sc-stock-badge').textContent = name;

    // Viability (count mode only)
    var r = s.hemo;
    $('sc-stat-via').hidden = stockMode !== 'count';
    if (r && r.countAll) { $('res-via').textContent = 'N/A'; setStat('sc-stat-via', 'muted'); }
    else if (r && Number.isFinite(r.viability)) { $('res-via').textContent = r.viability.toFixed(1) + '%'; setStat('sc-stat-via', r.viabilityTone); }
    else { $('res-via').textContent = '—'; setStat('sc-stat-via', 'muted'); }

    var total = ok && Number.isFinite(s.volML) ? Math.round(s.density * s.volML) : NaN;
    $('res-total-label').textContent = (r && r.countAll) || stockMode === 'known' ? 'Total cells' : 'Total live cells';
    $('res-total').textContent = Number.isFinite(total) ? sci(total) : '—';
    $('res-total-note').textContent = Number.isFinite(total) ? 'in ' + s.volML + ' mL' : 'enter a volume';
    setStat('sc-stat-total', Number.isFinite(total) ? null : 'muted');

    // Field messages for the known-concentration panel (after interaction)
    setFieldMsg($('sc-known-field'), $('bypass-conc-msg'), touched.conc ? s.errors.conc : '', 'invalid');
    setFieldMsg($('sc-known-vol-field'), $('sc-known-vol-msg'), touched.kvol ? s.errors.vol : '', 'invalid');

    var box = $('sc-stock-warnings');
    box.innerHTML = '';
    if (r && stockMode === 'count') {
      r.warnings.forEach(function (w) {
        if (w.code === 'df-below-1' && !r.ok) return;
        var div = document.createElement('div');
        div.className = 'lt-alert lt-alert-warn';
        div.textContent = w.message;
        box.appendChild(div);
      });
    }

    var canPlan = s.density > 0;
    $('sc-next-btn').disabled = !canPlan;
    steps.setDisabled('plan', !canPlan);
    steps.setDone('stock', canPlan);
    if (!canPlan && steps.current() === 'plan') steps.select('stock', { force: true });
  }

  $('sc-next-btn').addEventListener('click', function () {
    steps.select('plan', { focus: true }).then(function () {
      var first = planTabs.current() === 'custom' ? $(solve === 'c2' ? 'v1' : 'c2') : $('sc-count');
      if (first && !first.value) first.focus();
    });
  });
  $('sc-edit-stock-btn').addEventListener('click', function () { steps.select('stock', { focus: true }); });

  ['bypass-conc', 'sc-known-vol', 'sc-name'].forEach(function (idName) {
    $(idName).addEventListener('input', function () {
      if (idName === 'bypass-conc') touched.conc = true;
      if (idName === 'sc-known-vol') touched.kvol = true;
      refresh();
    });
  });
  $('sc-name').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (stockMode === 'known') $('bypass-conc').focus();
      else hemo.focus();
    }
  });

  // ── Step 2a: seed wells ───────────────────────────────────────────────────
  (function buildVessels() {
    var esc = labtoolsEscapeHtml;
    $('sc-vessels').innerHTML = SC_VESSELS.map(function (v) {
      var sub = v.id === 'custom' ? 'your values'
        : (v.areaCm2 + '\u00A0cm² · ' + scFormatVolume(v.volML, 3).replace(' ', '\u00A0'));
      return '<button type="button" class="lt-tile sc-vessel" data-value="' + esc(v.id) + '" ' +
        'aria-label="' + esc(v.name + (v.id === 'custom' ? ', custom values' : ', typical ' + v.areaCm2 + ' cm², ' + scFormatVolume(v.volML))) + '">' +
        '<span class="lt-tile-title">' + esc(v.short) + '</span>' +
        '<span class="lt-tile-sub" aria-hidden="true">' + esc(sub) + '</span></button>';
    }).join('');
  })();
  var vesselSeg = labtoolsSegmented('#sc-vessels', { value: vesselId, onChange: function (v) { selectVessel(v, true); } });
  var wellVolSeg = labtoolsSegmented('#sc-wellvol-pills', { value: wellVolUnit, onChange: function (v) { setWellVolUnit(v); } });
  var targetSeg = labtoolsSegmented('#sc-target-mode', { value: targetMode, onChange: function (v) { setTargetMode(v); } });
  labtoolsNumberSteppers($('panel-wells'));
  labtoolsEnterAdvances($('panel-wells'));
  labtoolsEnterAdvances($('panel-custom'));
  labtoolsEnterAdvances($('sc-known-panel'));

  function vessel() { return scVessel(vesselId) || SC_VESSELS[0]; }

  function selectVessel(id, fill) {
    var v = scVessel(id);
    if (!v) return;
    vesselId = v.id;
    vesselSeg.set(v.id, { silent: true });
    if (fill && v.id !== 'custom') {
      $('sc-area').value = String(v.areaCm2);
      var unit = v.volML < 1 ? 'uL' : 'mL';
      wellVolUnit = unit;
      wellVolSeg.set(unit, { silent: true });
      $('sc-wellvol').value = trimNum(v.volML / SC_VOL_UNITS[unit].mult);
    }
    renderVesselLabels();
    refresh();
  }

  function renderVesselLabels() {
    var isWell = vessel().kind === 'well';
    $('sc-count-label').textContent = isWell ? 'Number of wells' : 'Number of vessels';
    $('sc-wellvol-label').textContent = isWell ? 'Medium per well' : 'Medium per vessel';
    $('sc-target-mode').querySelector('[data-value="well"]').textContent = isWell ? 'cells / well' : 'cells / vessel';
    $('sc-target-addon').textContent = targetMode === 'well' ? (isWell ? 'cells / well' : 'cells / vessel')
      : targetMode === 'mL' ? 'cells / mL' : 'cells / cm²';
    $('sc-stat-cpw').querySelector('.lt-stat-label').textContent = isWell ? 'Cells per well' : 'Cells per vessel';
  }

  function setWellVolUnit(v) {
    var old = SC_VOL_UNITS[wellVolUnit];
    var next = SC_VOL_UNITS[v] ? v : 'uL';
    var n = num($('sc-wellvol').value);
    wellVolUnit = next;
    wellVolSeg.set(next, { silent: true });
    if (Number.isFinite(n)) $('sc-wellvol').value = trimNum(n * old.mult / SC_VOL_UNITS[next].mult);
    refresh();
  }

  function setTargetMode(v) {
    targetMode = v === 'mL' || v === 'cm2' ? v : 'well';
    targetSeg.set(targetMode, { silent: true });
    renderVesselLabels();
    refresh();
  }

  function planInput(stock) {
    return {
      stockConc: stock.density,
      stockVolML: stock.volML,
      count: num($('sc-count').value),
      areaCm2: num($('sc-area').value),
      volPerWellML: num($('sc-wellvol').value) * SC_VOL_UNITS[wellVolUnit].mult,
      targetMode: targetMode,
      target: labtoolsParseCellConc($('sc-target').value),
      overagePct: $('sc-overage').value.trim() === '' ? 10 : num($('sc-overage').value),
    };
  }

  function wellWord(n) {
    var isWell = vessel().kind === 'well';
    var word = isWell ? 'well' : (vessel().id.charAt(0) === 't' ? 'flask' : vessel().id.charAt(0) === 'd' ? 'dish' : 'vessel');
    return n === 1 ? word : word + (word === 'dish' ? 'es' : 's');
  }

  function renderPlan(stock) {
    var input = planInput(stock);
    var p = scSeedPlan(input);
    lastPlan = { input: input, result: p };

    var fieldMap = { count: 'count', vol: 'wellvol', target: 'target', area: 'area', overage: 'overage' };
    Object.keys(fieldMap).forEach(function (k) {
      var name = fieldMap[k];
      var field = document.querySelector('[data-sc-field="' + name + '"]');
      var show = touched[name] ? (p.errors[k] || '') : '';
      var tone = 'invalid';
      if (k === 'overage' && !show && touched.overage) {
        var ho = p.warnings.filter(function (w) { return w.code === 'high-overage'; })[0];
        if (ho) { show = 'Above 100% — check it.'; tone = 'warning'; }
      }
      setFieldMsg(field, $('sc-' + name + '-msg'), show, tone);
    });

    var t = labtoolsParseCellConc($('sc-target').value);
    var help = 'Suffixes work: 10K = 10,000 · 1.5M = 1,500,000.';
    if (Number.isFinite(t) && t > 0) {
      help = '= ' + Math.round(t).toLocaleString('en-US') + ' ' + $('sc-target-addon').textContent.replace(' / ', ' per ');
    }
    $('sc-target-help').textContent = help;

    var callout = $('sc-callout');
    callout.classList.remove('is-bad', 'is-warn', 'is-good');
    var esc = labtoolsEscapeHtml;
    var n = input.count;
    if (Object.keys(p.errors).length) {
      var missing = p.errors.stock || p.errors.count || p.errors.vol || p.errors.target || p.errors.area || p.errors.overage;
      callout.innerHTML = '<div class="lt-callout-title">Next step</div><div class="lt-muted">' + esc(missing) + '</div>';
    } else if (p.problems.length) {
      callout.classList.add('is-bad');
      callout.innerHTML = '<div class="lt-callout-title">Can’t make this plan</div>' +
        '<div>' + esc(p.problems[0].message) + '</div>';
    } else {
      callout.classList.add('is-good');
      callout.innerHTML = '<div class="lt-callout-title">' + esc(vessel().name + ' · ' + n + ' ' + wellWord(n) +
        ' + ' + trimNum(input.overagePct) + '% overage') + '</div>' +
        '<div class="sc-callout-line">Mix <strong>' + esc(scFormatVolume(p.suspVolML)) + '</strong> of cell suspension + ' +
        '<strong>' + esc(scFormatVolume(p.mediumVolML)) + '</strong> of medium <span class="lt-nowrap">(total ' +
        esc(scFormatVolume(p.totalVolML)) + ')</span>,</div>' +
        '<div class="sc-callout-line">then dispense <strong>' + esc(scFormatVolume(input.volPerWellML)) + '</strong> into each of ' +
        '<strong>' + esc(String(n)) + '</strong> ' + esc(wellWord(n)) + '.</div>';
    }

    var computed = Number.isFinite(p.cellsPerWell);
    $('sc-cpw').textContent = computed ? sci(p.cellsPerWell) : '—';
    $('sc-cpw-sub').textContent = computed ? sci(p.seedConc) + ' cells/mL' +
      (input.areaCm2 > 0 ? ' · ' + sci(p.cellsPerWell / input.areaCm2) + '/cm²' : '') : '';
    $('sc-need').textContent = computed ? sci(p.totalCells) : '—';
    var needSub = '';
    if (computed) {
      needSub = 'incl. ' + trimNum(input.overagePct) + '% overage';
      if (Number.isFinite(p.cellsAvailable)) needSub += ' · ' + sci(p.cellsAvailable) + ' available';
    }
    $('sc-need-sub').textContent = needSub;
    setStat('sc-stat-cpw', computed ? null : 'muted');
    setStat('sc-stat-need', !computed ? 'muted' : p.problems.some(function (x) { return x.code === 'not-enough-cells'; }) ? 'bad' : null);

    var box = $('sc-plan-alerts');
    box.innerHTML = '';
    p.problems.slice(1).forEach(function (x) { box.appendChild(alertEl('danger', x.message)); });
    p.warnings.forEach(function (x) { box.appendChild(alertEl('warn', x.message)); });
    if (computed && !Number.isFinite(input.stockVolML) && !p.problems.length) {
      box.appendChild(alertEl('info', 'Add the available suspension volume in step 1 to check you have enough cells.'));
    }
  }

  function alertEl(tone, msg) {
    var div = document.createElement('div');
    div.className = 'lt-alert lt-alert-' + tone;
    div.textContent = msg;
    return div;
  }

  ['sc-count', 'sc-area', 'sc-wellvol', 'sc-target', 'sc-overage'].forEach(function (idName) {
    $(idName).addEventListener('input', function () {
      touched[idName.slice(3)] = true;
      refresh();
    });
  });

  // ── Step 2b: custom dilution (live C₁V₁ = C₂V₂) ───────────────────────────
  var solveSeg = labtoolsSegmented('#sc-solve', { value: solve, onChange: function (v) { setSolve(v); } });
  var unitSegs = {};
  ['c1', 'c2', 'v1', 'v2'].forEach(function (f) {
    unitSegs[f] = labtoolsSegmented('#' + f + '-pills', { value: dilUnits[f], onChange: function (v) { setDilUnit(f, v); } });
  });

  function dilUnitDef(f) {
    return f.charAt(0) === 'c' ? (SC_CONC_UNITS[dilUnits[f]] || SC_CONC_UNITS.M) : (SC_VOL_UNITS[dilUnits[f]] || SC_VOL_UNITS.mL);
  }
  function dilBase(f) {
    var n = num($(f).value);
    return Number.isFinite(n) ? n * dilUnitDef(f).mult : NaN;
  }

  function setSolve(v) {
    var prev = solve;
    solve = ['v1', 'v2', 'c2'].indexOf(v) !== -1 ? v : 'v1';
    solveSeg.set(solve, { silent: true });
    // The previously solved field keeps its computed value and becomes editable.
    if (prev !== solve && lastDil && lastDil.ok) $(prev).value = trimNum(lastDil.values[prev] / dilUnitDef(prev).mult);
    refresh();
  }

  function setDilUnit(f, v) {
    var oldMult = dilUnitDef(f).mult;
    var n = num($(f).value);
    dilUnits[f] = v;
    unitSegs[f].set(v, { silent: true });
    if (f !== 'c1' && f !== solve && Number.isFinite(n)) $(f).value = trimNum(n * oldMult / dilUnitDef(f).mult);
    refresh();
  }

  var DIL_LABELS = {
    c1: 'C₁ — Stock Concentration', c2: 'C₂ — Target Concentration',
    v1: 'V₁ — Volume from Stock', v2: 'V₂ — Final Volume',
  };

  function renderCustom(stock) {
    var c1 = stock.density;
    $('c1').value = c1 > 0 ? trimNum(c1 / dilUnitDef('c1').mult) : '';
    ['c2', 'v1', 'v2'].forEach(function (f) {
      var isSolved = f === solve;
      $(f).readOnly = isSolved;
      $(f).classList.toggle('sc-solved', isSolved);
      $(f).placeholder = isSolved ? 'solved' : 'enter a value';
    });
    var d = scSolveDilution({ solve: solve, c1: c1, c2: dilBase('c2'), v1: dilBase('v1'), v2: dilBase('v2') });
    lastDil = d;
    ['c2', 'v1', 'v2'].forEach(function (f) {
      var field = document.querySelector('[data-dil="' + f + '"]');
      setFieldMsg(field, $(f + '-msg'), f !== solve && touched[f] ? (d.errors[f] || '') : '', 'invalid');
    });
    var computed = Number.isFinite(d.value) && d.value > 0;
    $(solve).value = computed ? trimNum(d.value / dilUnitDef(solve).mult) : '';

    $('ans-label').textContent = 'Solved: ' + DIL_LABELS[solve];
    var hero = $('sc-dil-hero');
    hero.classList.toggle('is-muted', !computed);
    hero.classList.toggle('is-bad', computed && !!d.problem);
    $('ans-value').textContent = computed ? scFormatNum(d.value / dilUnitDef(solve).mult, 4) : '—';
    $('ans-unit').textContent = computed ? dilUnitDef(solve).label : '';
    if (computed) {
      var v = d.values;
      $('ans-sub').textContent = trimNum(v.c1 / dilUnitDef('c1').mult) + ' ' + dilUnitDef('c1').label + ' × ' +
        trimNum(v.v1 / dilUnitDef('v1').mult) + ' ' + dilUnitDef('v1').label + ' = ' +
        trimNum(v.c2 / dilUnitDef('c2').mult) + ' ' + dilUnitDef('c2').label + ' × ' +
        trimNum(v.v2 / dilUnitDef('v2').mult) + ' ' + dilUnitDef('v2').label;
    } else {
      $('ans-sub').textContent = c1 > 0 ? 'Fill in the other two values.' : 'Enter a stock concentration in step 1.';
    }

    var media = $('media-note');
    var esc = labtoolsEscapeHtml;
    if (d.ok && d.mediumML >= 0) {
      media.hidden = false;
      media.innerHTML = 'Add <strong>' + esc(scFormatVolume(d.mediumML)) + '</strong> of medium to <strong>' +
        esc(scFormatVolume(d.values.v1)) + '</strong> of stock → ' + esc(scFormatVolume(d.values.v2)) +
        ' at <strong>' + esc(trimNum(d.values.c2 / dilUnitDef('c2').mult)) + ' ' + esc(dilUnitDef('c2').label) + '</strong>';
    } else {
      media.hidden = true;
      media.textContent = '';
    }

    var box = $('sc-dil-alerts');
    box.innerHTML = '';
    if (computed && d.problem) box.appendChild(alertEl('danger', d.problem));
    if (d.ok && Number.isFinite(stock.volML)) {
      var pctUsed = d.values.v1 / stock.volML * 100;
      if (d.values.v1 > stock.volML * (1 + 1e-9)) {
        box.appendChild(alertEl('danger', 'Insufficient stock: you need ' + scFormatVolume(d.values.v1) +
          ' of stock but only have ' + scFormatVolume(stock.volML) + '. Use a smaller final volume (V₂) or lower target concentration (C₂).'));
      } else if (pctUsed >= 90) {
        box.appendChild(alertEl('warn', 'Low stock: this uses ' + Math.round(pctUsed) + '% of your ' +
          scFormatVolume(stock.volML) + ' suspension.'));
      }
    }
  }

  ['c2', 'v1', 'v2'].forEach(function (f) {
    $(f).addEventListener('input', function () { touched[f] = true; refresh(); });
  });

  // ── Rendering glue ────────────────────────────────────────────────────────
  function renderPlanSide() {
    var custom = planTabs.current() === 'custom';
    $('sc-wells-out').hidden = custom;
    $('sc-custom-out').hidden = !custom;
  }

  function renderDock() {
    var label = 'Stock';
    var value = Number.isFinite(lastStock.density) ? sci(lastStock.density) + ' /mL' : '—';
    if (steps.current() === 'plan') {
      if (planTabs.current() === 'custom') {
        label = 'Solved ' + solve.toUpperCase();
        value = lastDil && lastDil.ok ? scFormatNum(lastDil.value / dilUnitDef(solve).mult, 4) + ' ' + dilUnitDef(solve).label : '—';
      } else {
        var p = lastPlan && lastPlan.result;
        label = 'Mix';
        value = p && p.ok && Number.isFinite(p.suspVolML)
          ? scFormatVolume(p.suspVolML) + ' + ' + scFormatVolume(p.mediumVolML) : '—';
      }
    }
    $('sc-dock-label').textContent = label;
    $('sc-dock-value').textContent = value;
  }

  function schedule() { if (!restoring && saver) saver.schedule(); }

  function refresh() {
    var s = computeStock();
    lastStock = s;
    renderStock(s);
    var summary = s.density > 0
      ? 'Stock: <strong>' + labtoolsEscapeHtml(sci(s.density)) + ' cells/mL</strong>' +
        (Number.isFinite(s.volML) ? ' · ' + labtoolsEscapeHtml(String(s.volML)) + ' mL available' : '') +
        ($('sc-name').value.trim() ? ' · ' + labtoolsEscapeHtml($('sc-name').value.trim()) : '')
      : 'Stock: not set yet';
    $('sc-stock-summary-text').innerHTML = summary;
    renderPlan(s);
    renderCustom(s);
    renderPlanSide();
    renderDock();
    schedule();
  }

  // ── Exports ───────────────────────────────────────────────────────────────
  function getCellCountRows() {
    if (stockMode === 'known') {
      return [
        ['=== Cell Count ===', ''],
        ['Mode', 'Bypass — concentration entered directly'],
        ['Known concentration (cells/mL)', fmt(lastStock.density)],
        ['Final concentration (cells/mL)', fmt(lastStock.density)],
      ];
    }
    var st = hemo.getState();
    var r = hemo.getResult();
    var mode = (MODES || []).filter(function (m) { return m.id === st.modeId; })[0] || MODES[0];
    return [
      ['=== Cell Count ===', ''],
      ['Counting mode', mode.tag.replace(/\n/g, ' ')],
      ['Formula', mode.formulaNote],
      ['Count all cells (no Trypan Blue)', st.countAll ? 'Yes' : 'No'],
      ['Live count 1', st.live1 || ''],
      ['Live count 2', st.live2 || ''],
      ['Dead count 1', st.dead1 || ''],
      ['Dead count 2', st.dead2 || ''],
      ['Dilution factor', st.df || ''],
      ['Resuspension volume (mL)', st.vol || ''],
      ['Average live count', r.live.n > 0 && Number.isFinite(r.live.avg) ? r.live.avg.toFixed(1) : '—'],
      ['Viability', st.countAll ? 'N/A' : (Number.isFinite(r.viability) ? r.viability.toFixed(1) + '%' : '—')],
      ['Final concentration (cells/mL)', fmt(r.density)],
      ['Total cells', fmt(r.totalCells)],
    ];
  }

  /** C₁/C₂/V₁/V₂ as display strings + units, from the active plan type. */
  function dilutionValues() {
    var custom = planTabs.current() === 'custom';
    if (!custom) {
      var p = lastPlan && lastPlan.result;
      if (!p || !Number.isFinite(p.suspVolML) || !Number.isFinite(lastStock.density)) {
        return { source: 'wells', c1: null, c2: null, v1: null, v2: null, units: null, solved: null, media: '' };
      }
      var cu = scBestConcUnit(lastStock.density);
      var c2u = scBestConcUnit(p.seedConc);
      return {
        source: 'wells',
        c1: trimNum(lastStock.density / SC_CONC_UNITS[cu].mult),
        c2: trimNum(p.seedConc / SC_CONC_UNITS[c2u].mult),
        v1: trimNum(p.suspVolML), v2: trimNum(p.totalVolML),
        units: { c1: SC_CONC_UNITS[cu].label, c2: SC_CONC_UNITS[c2u].label, v1: 'mL', v2: 'mL' },
        solved: 'v1',
        media: p.mediumVolML >= 0 ? 'Add ' + scFormatVolume(p.mediumVolML) + ' of media to ' + scFormatVolume(p.suspVolML) +
          ' of stock → ' + scFormatVolume(p.totalVolML) + ' total' : '',
      };
    }
    var val = function (f) { var t = $(f).value.trim(); return t ? t : null; };
    return {
      source: 'custom',
      c1: val('c1'), c2: val('c2'), v1: val('v1'), v2: val('v2'),
      units: { c1: dilUnitDef('c1').label, c2: dilUnitDef('c2').label, v1: dilUnitDef('v1').label, v2: dilUnitDef('v2').label },
      solved: lastDil && lastDil.ok ? solve : null,
      media: $('media-note').hidden ? '' : $('media-note').textContent,
    };
  }

  function getDilutionRows() {
    var d = dilutionValues();
    var u = d.units || { c1: 'M/mL', c2: 'M/mL', v1: 'mL', v2: 'mL' };
    var solvedVal = d.solved ? (d[d.solved] || '') + ' ' + u[d.solved] : '—';
    return [
      ['=== Dilution (C₁V₁ = C₂V₂) ===', ''],
      ['C₁ — Stock concentration (' + u.c1 + ')', d.c1 || ''],
      ['V₁ — Volume from stock (' + u.v1 + ')', d.v1 || ''],
      ['C₂ — Target concentration (' + u.c2 + ')', d.c2 || ''],
      ['V₂ — Final volume (' + u.v2 + ')', d.v2 || ''],
      ['Solved for', d.solved ? DIL_LABELS[d.solved] : '—'],
      ['Solved value', solvedVal],
      ['Media to add', d.media],
    ];
  }

  function getPlanRows() {
    var p = lastPlan && lastPlan.result;
    var input = lastPlan && lastPlan.input;
    var ok = p && Number.isFinite(p.suspVolML);
    var targetUnit = targetMode === 'well' ? 'cells/well' : targetMode === 'mL' ? 'cells/mL' : 'cells/cm²';
    var v = function (n) { return Number.isFinite(n) ? Number(n.toPrecision(6)) : ''; };
    return [
      ['=== Seeding plan ===', ''],
      ['Vessel', vessel().name],
      [vessel().kind === 'well' ? 'Wells' : 'Vessels', input && Number.isFinite(input.count) ? input.count : ''],
      ['Growth area per well (cm²)', input ? v(input.areaCm2) : ''],
      ['Medium per well (mL)', input ? v(input.volPerWellML) : ''],
      ['Target (' + targetUnit + ')', input ? v(input.target) : ''],
      ['Overage (%)', input ? v(input.overagePct) : ''],
      ['Cells per well', ok ? Math.round(p.cellsPerWell) : ''],
      ['Seeding concentration (cells/mL)', ok ? Math.round(p.seedConc) : ''],
      ['Cell suspension (mL)', ok ? v(p.suspVolML) : ''],
      ['Medium (mL)', ok ? v(p.mediumVolML) : ''],
      ['Total volume (mL)', ok ? v(p.totalVolML) : ''],
      ['Cells needed', ok ? Math.round(p.totalCells) : ''],
      ['Plan status', !ok ? '' : p.problems.length ? p.problems[0].message : 'OK'],
      ['Sample name', $('sc-name').value.trim()],
    ];
  }

  function csvDownload(filename, rows) {
    var csv = rows.map(function (row) {
      var cells = Array.isArray(row) ? row : [row];
      return cells.map(function (c, idx) {
        var isSection = idx === 0 && typeof c === 'string' && c.indexOf('===') === 0;
        return labtoolsCsvCell(c, isSection ? { guard: false } : undefined);
      }).join(',');
    }).join('\n');
    labtoolsDownloadText(filename, csv, 'text/csv;charset=utf-8');
    labtoolsToast('Downloaded ' + filename, { tone: 'success' });
  }

  $('sc-csv-count-btn').addEventListener('click', function () {
    if (!Number.isFinite(lastStock.density)) { labtoolsToast('Enter a stock concentration first', { tone: 'info' }); return; }
    csvDownload('cell-count-results.csv', [['Field', 'Value']].concat(getCellCountRows()));
  });
  $('sc-csv-plan-btn').addEventListener('click', function () {
    if (!Number.isFinite(lastStock.density)) { labtoolsToast('Enter a stock concentration first', { tone: 'info' }); return; }
    csvDownload('seeding-calc-results.csv', [['Field', 'Value']].concat(getCellCountRows(), [['', '']],
      getDilutionRows(), [['', '']], getPlanRows()));
  });

  labtoolsCopyButton($('sc-copy-count-btn'), function () {
    if (!Number.isFinite(lastStock.density)) return '';
    return ['Cell Seeding — stock', ''].concat(getCellCountRows().slice(1).map(function (r) { return r[0] + ': ' + r[1]; })).join('\n');
  });
  labtoolsCopyButton($('sc-copy-plan-btn'), function () {
    if (!Number.isFinite(lastStock.density)) return '';
    var name = $('sc-name').value.trim();
    var lines = ['Seeding plan' + (name ? ' — ' + name : ''), 'Stock: ' + sci(lastStock.density) + ' cells/mL', ''];
    if (planTabs.current() === 'custom') {
      if (!lastDil || !lastDil.ok) return '';
      lines.push($('ans-sub').textContent);
      if (!$('media-note').hidden) lines.push($('media-note').textContent);
    } else {
      var p = lastPlan && lastPlan.result;
      if (!p || !Number.isFinite(p.suspVolML)) return '';
      lines.push(Array.prototype.map.call($('sc-callout').querySelectorAll('.sc-callout-line'), function (l) { return l.textContent; }).join(' '));
      lines.push('Vessel: ' + vessel().name + ' · ' + lastPlan.input.count + ' ' + wellWord(lastPlan.input.count));
      lines.push('Cells per well: ' + sci(p.cellsPerWell) + ' (' + sci(p.seedConc) + ' cells/mL)');
      lines.push('Cells needed: ' + sci(p.totalCells) + ' incl. ' + trimNum(lastPlan.input.overagePct) + '% overage');
    }
    return lines.join('\n');
  });

  // ── Workbench ─────────────────────────────────────────────────────────────
  function serializeForWorkbench() {
    var density = lastStock.density;
    var d = dilutionValues();
    var p = lastPlan && lastPlan.result;
    var out = {
      stockConc: density > 0 ? density : null,   // cells/mL
      unit: 'cells/mL',
      c1: d.c1, c2: d.c2, v1: d.v1, v2: d.v2,
      step1TotalVolML: Number.isFinite(lastStock.volML) ? lastStock.volML : null,
      // ── additive (v2) ──
      sampleName: $('sc-name').value.trim() || null,
      planType: d.source,
      units: d.units,
    };
    if (p && Number.isFinite(p.suspVolML)) {
      var input = lastPlan.input;
      out.plan = {
        vessel: vessel().name, count: input.count, areaCm2: Number.isFinite(input.areaCm2) ? input.areaCm2 : null,
        volPerWellML: input.volPerWellML, targetMode: targetMode, target: input.target, overagePct: input.overagePct,
        cellsPerWell: p.cellsPerWell, seedConc: p.seedConc, suspensionML: p.suspVolML,
        mediumML: p.mediumVolML, totalML: p.totalVolML, ok: p.ok,
      };
    }
    return out;
  }

  /** Put a cells/mL value into "I know the concentration" with a fitting unit pill. */
  function setKnownConcentration(cellsPerML, name, volML) {
    var unit = scBestConcUnit(cellsPerML);
    knownUnit = unit;
    knownSeg.set(unit, { silent: true });
    $('bypass-conc').value = trimNum(cellsPerML / SC_CONC_UNITS[unit].mult);
    if (volML !== undefined) {
      $('sc-known-vol').value = Number.isFinite(volML) && volML > 0 ? String(volML) : '';
      touched.kvol = Number.isFinite(volML) && volML > 0;
    }
    if (typeof name === 'string' && name) $('sc-name').value = name;
    touched.conc = true;
    setStockMode('known');
  }

  function applyFromWorkbench(data, type) {
    var item = null;
    if (type === 'conc-data') item = ((data && data.results) || [])[0] || null;
    else if (type === 'sample-list') item = ((data && data.samples) || [])[0] || null;
    else throw new Error('unsupported type ' + type);
    if (!item) throw new Error('it has no samples');
    var conc = typeof item.conc === 'number' ? item.conc : labtoolsParseNumber(item.conc);
    if (!Number.isFinite(conc) || conc <= 0) throw new Error('the first sample has no concentration');
    // Values arrive in cells/mL and must land as cells/mL (v1 read them as M/mL — ×10⁶ bug).
    setKnownConcentration(conc, item.name || item.sample || '', NaN);
    if (item.unit && !/cells\s*\/\s*mL/i.test(item.unit)) {
      labtoolsToast('Loaded value is in ' + item.unit + ' — check it is a cell concentration (cells/mL)', { tone: 'warn', duration: 6000 });
    }
    steps.select('stock');
  }

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: function () { return lastStock.density > 0 ? serializeForWorkbench() : null; },
    suggestLabel: function () {
      var name = $('sc-name').value.trim();
      return 'Seeding Plan ' + (name ? name + ' ' : '') + labtoolsFormatTimestamp(Date.now()).slice(0, 10);
    },
    metadata: function () { return { unit: 'cells/mL' }; },
    apply: applyFromWorkbench,
    hasData: function () { return lastStock.density > 0; },
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeForWorkbench,
    apply: applyFromWorkbench,
    state: function () {
      return {
        density: Number.isFinite(lastStock.density) ? lastStock.density : NaN,
        bypassOn: stockMode === 'known',
      };
    },
  });

  // ── Reset / autosave ──────────────────────────────────────────────────────
  var DEFAULT_PLAN = { vessel: '96', count: '', target: '', targetMode: 'well', overage: '10', tab: 'wells' };

  function getState() {
    var plan = {
      vessel: vesselId, area: $('sc-area').value, wellVol: $('sc-wellvol').value, wellVolUnit: wellVolUnit,
      count: $('sc-count').value, targetMode: targetMode, target: $('sc-target').value,
      overage: $('sc-overage').value, tab: planTabs.current() || 'wells',
    };
    var untouched = hemo.isEmpty() && !$('bypass-conc').value.trim() && !$('sc-name').value.trim() &&
      !plan.count.trim() && !plan.target.trim() && !$('c2').value.trim() && !$('v1').value.trim() && !$('v2').value.trim();
    if (untouched) return null;
    return {
      step: steps.current() || 'stock',
      stockMode: stockMode,
      hemo: hemo.getState(),
      known: { value: $('bypass-conc').value, unit: knownUnit, vol: $('sc-known-vol').value },
      name: $('sc-name').value,
      plan: plan,
      dil: { solve: solve, units: dilUnits, c2: $('c2').value, v1: $('v1').value, v2: $('v2').value },
    };
  }

  function applyState(s) {
    if (!s || typeof s !== 'object') return;
    restoring = true;
    var asyncCleared = false;
    try {
      $('sc-name').value = s.name || '';
      if (s.hemo) hemo.setState(s.hemo, { silent: true });
      var k = s.known || {};
      knownUnit = SC_CONC_UNITS[k.unit] ? k.unit : 'M';
      if (knownUnit === 'B') {                    // v1 had a B/mL pill; show it in M/mL
        var b = num(k.value);
        k.value = Number.isFinite(b) ? trimNum(b * 1000) : k.value;
        knownUnit = 'M';
      }
      knownSeg.set(knownUnit, { silent: true });
      $('bypass-conc').value = k.value || '';
      $('sc-known-vol').value = k.vol || '';
      var p = s.plan || DEFAULT_PLAN;
      vesselId = scVessel(p.vessel) ? p.vessel : '96';
      vesselSeg.set(vesselId, { silent: true });
      wellVolUnit = SC_VOL_UNITS[p.wellVolUnit] ? p.wellVolUnit : 'uL';
      wellVolSeg.set(wellVolUnit, { silent: true });
      $('sc-area').value = p.area !== undefined ? p.area : '';
      $('sc-wellvol').value = p.wellVol !== undefined ? p.wellVol : '';
      $('sc-count').value = p.count || '';
      $('sc-target').value = p.target || '';
      $('sc-overage').value = p.overage !== undefined ? p.overage : '10';
      targetMode = p.targetMode === 'mL' || p.targetMode === 'cm2' ? p.targetMode : 'well';
      targetSeg.set(targetMode, { silent: true });
      var d = s.dil || {};
      solve = ['v1', 'v2', 'c2'].indexOf(d.solve) !== -1 ? d.solve : 'v1';
      solveSeg.set(solve, { silent: true });
      ['c1', 'c2', 'v1', 'v2'].forEach(function (f) {
        var u = d.units && d.units[f];
        var ok = f.charAt(0) === 'c' ? (SC_CONC_UNITS[u] && u !== 'B') : SC_VOL_UNITS[u];
        dilUnits[f] = ok ? u : (f.charAt(0) === 'c' ? 'M' : 'mL');
        unitSegs[f].set(dilUnits[f], { silent: true });
      });
      $('c2').value = d.c2 || '';
      $('v1').value = d.v1 || '';
      $('v2').value = d.v2 || '';
      ['count', 'target', 'wellvol', 'area', 'overage'].forEach(function (f) { touched[f] = !!String($('sc-' + f).value).trim(); });
      ['c2', 'v1', 'v2'].forEach(function (f) { touched[f] = !!$(f).value.trim(); });
      touched.conc = !!$('bypass-conc').value.trim();
      touched.kvol = !!$('sc-known-vol').value.trim();
      setStockMode(s.stockMode === 'known' ? 'known' : 'count');
      renderVesselLabels();
      var p1 = planTabs.select(p.tab === 'custom' ? 'custom' : 'wells');
      refresh();
      var p2 = steps.select(s.step === 'plan' && lastStock.density > 0 ? 'plan' : 'stock');
      asyncCleared = true;
      Promise.all([p1, p2]).then(function () { restoring = false; }, function () { restoring = false; });
    } finally {
      if (!asyncCleared) restoring = false;
    }
  }

  function resetAll() {
    hemo.reset({ silent: true });
    applyState({ plan: DEFAULT_PLAN, known: {}, dil: {} });
    selectVessel('96', true);
    Object.keys(touched).forEach(function (k) { delete touched[k]; });
    steps.select('stock');
    refresh();
  }

  $('sc-reset-btn').addEventListener('click', function () {
    if (!getState()) { resetAll(); return; }
    labtoolsConfirmDialog({
      title: 'Reset Cell Seeding?',
      message: 'Clears the stock, the seeding plan and the custom dilution.',
      confirmText: 'Reset',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      resetAll();
      saver.clear();
    });
  });

  // ── Init ──────────────────────────────────────────────────────────────────
  var urlHandoff = (function readUrlParams() {
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (_) { return null; }
    var density = labtoolsParseNumber(params.get('density') || '');
    if (!(density > 0)) return null;
    var vol = labtoolsParseNumber(params.get('vol') || '');
    var name = (params.get('name') || '').slice(0, 80);
    return { density: density, vol: vol, name: name };
  })();

  selectVessel('96', true);          // typical 96-well values as the starting point
  saver = labtoolsAutosave({ key: STORAGE_KEY, getState: getState, applyState: applyState });
  var restored = saver.restore();
  if (restored.restored && !urlHandoff) {
    labtoolsRestoreNotice($('sc-notices'), {
      savedAt: restored.savedAt,
      onStartFresh: function () {
        var snapshot = getState();
        resetAll();
        saver.clear();
        labtoolsToast('Started fresh', { action: { label: 'Undo', onAction: function () { applyState(snapshot); saver.schedule(); } } });
      },
    });
  }

  // URL hand-off from Cell Count (overrides restored stock values).
  (function applyUrlParams() {
    if (!urlHandoff) return;
    var density = urlHandoff.density;
    var vol = urlHandoff.vol;
    var name = urlHandoff.name;
    setKnownConcentration(density, name, Number.isFinite(vol) && vol > 0 ? vol : NaN);
    refresh();
    var note = document.createElement('div');
    note.className = 'lt-alert lt-alert-info sc-handoff';
    note.setAttribute('role', 'status');
    var text = document.createElement('span');
    text.textContent = 'Stock from Cell Count: ' + (name ? name + ' · ' : '') + sci(density) + ' cells/mL' +
      (vol > 0 ? ' · ' + vol + ' mL' : '') + '. Edit it in step 1 if needed.';
    var dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'lt-btn lt-btn-ghost lt-btn-sm';
    dismiss.textContent = 'Dismiss';
    dismiss.addEventListener('click', function () { note.remove(); });
    var row = document.createElement('div');
    row.className = 'lt-row lt-row--between';
    row.appendChild(text);
    row.appendChild(dismiss);
    note.appendChild(row);
    $('sc-notices').appendChild(note);
    // Drop the params so a reload restores the autosaved session instead.
    try { window.history.replaceState(null, '', window.location.pathname + window.location.hash); } catch (_) { /* file:// */ }
    steps.select('plan').then(function () {
      if (saver) saver.saveNow();
    });
  })();

  refresh();

  if (typeof IntersectionObserver === 'function') {
    var dock = $('sc-dock');
    var visible = {};
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
      dock.classList.toggle('sc-dock-hidden', !!(visible['sc-stock-hero'] || visible['sc-callout'] || visible['sc-dil-hero']));
    });
    ['sc-stock-hero', 'sc-callout', 'sc-dil-hero'].forEach(function (i) { obs.observe($(i)); });
  }
})();
