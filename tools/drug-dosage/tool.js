/**
 * Drug Dosage — UI wiring (tool.js)
 * ==================================
 * Pure logic lives in drug-core.js. Decisions: DESIGN-DELIVERY D-22.
 *
 *   Step 1  Protocol: library (select · New · Save · Save as… · Edit as new copy ·
 *           Revert · Delete), protocol files, details (mode, tolerance), drug cards
 *           (labtoolsEditableRows with one custom "card" column).
 *   Step 2  Dose & Log: animal measurements, per-drug dose hints and amounts given,
 *           sticky summary with Save entry / Override & save…, administration log.
 *
 * Storage (labtoolsStore): DRUG_KEYS in drug-core.js. Exports go through
 * labtoolsExportDir (folder when chosen, flat-named download otherwise).
 */
(function () {
  'use strict';

  var TOOL = DRUG_TOOL_ID;
  var K = DRUG_KEYS;
  var esc = labtoolsEscapeHtml;

  function $(id) { return document.getElementById(id); }
  function now() { return Date.now(); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  // ─── State ──────────────────────────────────────────────────────────────────

  function blankOp(keep) {
    var k = keep || {};
    return {
      animalId: '', weight: '', age: '',
      weightUnit: k.weightUnit || DRUG_DEFAULTS.entryWeightUnit,
      ageUnit: k.ageUnit || '',
      operatorName: k.operatorName || '', operatorId: k.operatorId || '',
      quantities: {}, actuals: {},
    };
  }

  var state = {
    library: [],
    log: [],
    snapshots: {},
    draft: drugBlankProtocol(),
    expanded: {},
    expandDefault: true,
    showAll: false,
    op: blankOp(),
    logFilter: '',
    doseSig: '',
  };

  var rows = null;
  var tabs = null;
  var modeSeg = null;
  var weightSeg = null;
  var ageSeg = null;
  var saver = null;
  var restoring = false;

  // ─── Storage ────────────────────────────────────────────────────────────────

  function loadStorage() {
    DRUG_LEGACY_KEYS.forEach(function (k) { labtoolsStore.remove(k); });
    state.library = drugSanitizeLibrary(labtoolsStore.get(K.protocols, []));
    state.log = drugSanitizeLog(labtoolsStore.get(K.log, []));
    var snaps = labtoolsStore.get(K.snapshots, {});
    state.snapshots = snaps && typeof snaps === 'object' && !Array.isArray(snaps) ? snaps : {};
  }

  function persist(key, value, what) {
    if (labtoolsStore.set(key, value)) return true;
    labtoolsToast('Could not save ' + what + ' in this browser (storage full or blocked).', { tone: 'danger', duration: 6000 });
    return false;
  }
  function saveLibrary() { return persist(K.protocols, state.library, 'the protocol library'); }
  function saveLog() {
    return persist(K.log, state.log, 'the administration log') &&
      persist(K.snapshots, state.snapshots, 'protocol snapshots');
  }
  function scheduleSave() { if (saver && !restoring) saver.schedule(); }

  // ─── Derived ────────────────────────────────────────────────────────────────

  function record() {
    var i = drugLibraryIndex(state.library, state.draft.id);
    return i === -1 ? null : state.library[i];
  }
  function locked() { var r = record(); return !!(r && r.lockedAt); }
  function savedFp() { var r = record(); return r ? drugFingerprint(r.protocol) : ''; }
  function isDirty() { var r = record(); return !r || drugFingerprint(r.protocol) !== drugFingerprint(state.draft); }
  function draftHasData() {
    var p = state.draft;
    return !!(String(p.name || '').trim() || String(p.iacucId || '').trim() || String(p.notes || '').trim() ||
      (p.drugs || []).some(function (d) { return !drugIsDrugBlank(d); }));
  }
  function opHasData() {
    var o = state.op;
    return !!(String(o.animalId).trim() || String(o.weight).trim() || String(o.age).trim() ||
      Object.keys(o.actuals).some(function (k) { return String(o.actuals[k] || '').trim(); }));
  }
  /** No protocol selected and nothing being created (D-22 acknowledgement trigger). */
  function isInitialState() { return !record() && !draftHasData(); }
  /** Unsaved work that loading something else would discard. */
  function hasUnsavedWork() { return draftHasData() && isDirty() && !locked(); }

  function evaluate() {
    return drugEvaluateOperation({ protocol: state.draft, savedFingerprint: savedFp(), operation: state.op });
  }

  function isExpanded(id) {
    return Object.prototype.hasOwnProperty.call(state.expanded, id) ? !!state.expanded[id] : state.expandDefault;
  }

  // ─── Dialogs (local; promotion candidate) ───────────────────────────────────

  /**
   * Modal dialog with custom body and buttons. Resolves with the chosen
   * button's value (Escape → cancelValue, or blocked when cancelValue is
   * undefined).
   */
  function ddDialog(opts) {
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'lt-dialog dd-dialog';
      var titleId = 'dd-dlg-' + Math.random().toString(36).slice(2, 8);
      dlg.setAttribute('aria-labelledby', titleId);
      var form = document.createElement('form');
      form.className = 'lt-dialog-form';
      form.method = 'dialog';
      form.noValidate = true;
      form.innerHTML = '<h2 class="lt-dialog-title" id="' + titleId + '">' + esc(opts.title) + '</h2>' +
        '<div class="dd-dialog-body">' + (opts.bodyHtml || '') + '</div>';
      var actions = document.createElement('div');
      actions.className = 'lt-dialog-actions dd-dialog-actions';
      var result = opts.cancelValue;
      var focusBtn = null;
      opts.buttons.forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lt-btn ' + (b.cls || 'lt-btn-secondary');
        btn.textContent = b.label;
        btn.setAttribute('data-value', b.value);
        btn.addEventListener('click', function () {
          if (typeof b.validate === 'function' && !b.validate(form)) return;
          result = typeof b.read === 'function' ? b.read(form) : b.value;
          dlg.close();
        });
        if (b.focus) focusBtn = btn;
        actions.appendChild(btn);
      });
      form.appendChild(actions);
      form.addEventListener('submit', function (e) { e.preventDefault(); });
      dlg.appendChild(form);
      dlg.addEventListener('cancel', function (e) {
        if (opts.cancelValue === undefined) e.preventDefault();
        else result = opts.cancelValue;
      });
      dlg.addEventListener('mousedown', function (e) { if (e.target === dlg) e.preventDefault(); });
      var opener = document.activeElement;
      dlg.addEventListener('close', function () {
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        if (opener && opener.isConnected && typeof opener.focus === 'function') {
          try { opener.focus({ preventScroll: true }); } catch (_) { opener.focus(); }
        }
        resolve(result);
      }, { once: true });
      document.body.appendChild(dlg);
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      var initial = (opts.initialFocus && form.querySelector(opts.initialFocus)) || focusBtn;
      if (initial) initial.focus();
    });
  }

  /** Three-way guard before losing entries that were never exported. */
  function exportGuard(title, message, actionLabel) {
    return ddDialog({
      title: title,
      bodyHtml: '<p class="lt-dialog-message">' + esc(message) + '</p>',
      cancelValue: null,
      buttons: [
        { label: 'Cancel', value: null, cls: 'lt-btn-secondary', focus: true },
        { label: actionLabel + ' without export', value: 'discard', cls: 'lt-btn-danger' },
        { label: 'Export CSV & ' + actionLabel.toLowerCase(), value: 'export', cls: 'lt-btn-primary' },
      ],
    });
  }

  function overrideDialog(violations) {
    var items = violations.map(function (v) {
      return '<li><strong>' + esc(v.drugName) + '</strong>: ' + esc(v.text) + '</li>';
    }).join('');
    return ddDialog({
      title: 'Override and log anyway?',
      bodyHtml: '<p class="lt-dialog-message">These amounts break the protocol’s limits:</p>' +
        '<ul class="dd-violation-list">' + items + '</ul>' +
        '<div class="lt-field" data-dd-reason-field><label class="lt-label" for="dd-override-reason">Reason for the override</label>' +
        '<textarea class="lt-textarea" id="dd-override-reason" rows="3" placeholder="e.g. Emergency re-dose after partial injection"></textarea>' +
        '<p class="lt-field-msg" aria-live="polite"></p></div>' +
        '<p class="lt-help">The entry is highlighted in the log and the reason is exported with it.</p>',
      cancelValue: null,
      initialFocus: '#dd-override-reason',
      buttons: [
        { label: 'Cancel', value: null, cls: 'lt-btn-secondary' },
        {
          label: 'Override & save', value: 'ok', cls: 'lt-btn-danger',
          validate: function (form) {
            var ta = form.querySelector('#dd-override-reason');
            var ok = !!ta.value.trim();
            var field = form.querySelector('[data-dd-reason-field]');
            field.classList.toggle('is-invalid', !ok);
            field.querySelector('.lt-field-msg').textContent = ok ? '' : 'Enter a reason to continue.';
            if (!ok) ta.focus();
            return ok;
          },
          read: function (form) { return form.querySelector('#dd-override-reason').value.trim(); },
        },
      ],
    });
  }

  // ─── Acknowledgement (D-22) ─────────────────────────────────────────────────

  function ackValid() { return drugAckValid(labtoolsStore.get(K.acknowledged, null), now()); }

  function ensureAck() {
    if (ackValid()) return Promise.resolve(true);
    return ddDialog({
      title: 'Before you dose',
      bodyHtml:
        '<p class="lt-dialog-message"><strong>LabTools provides no protocols and no dosing advice.</strong></p>' +
        '<p class="lt-dialog-message">Amounts shown here are hints calculated from the protocol you enter. ' +
        'You are fully responsible for the protocol, the calculation and every amount given.</p>' +
        '<p class="lt-help">This acknowledgement lasts 2 hours in this browser.</p>',
      cancelValue: undefined,
      buttons: [
        { label: 'Leave', value: 'leave', cls: 'lt-btn-secondary' },
        { label: 'I understand', value: 'ok', cls: 'lt-btn-primary', focus: true },
      ],
    }).then(function (v) {
      if (v === 'leave') {
        window.location.href = '../../index.html';
        return false;
      }
      labtoolsStore.set(K.acknowledged, now());
      return true;
    });
  }

  // ─── Drug cards (custom column of labtoolsEditableRows) ─────────────────────

  var BASIS_OPTIONS = [
    { value: 'weight', label: 'Per body weight' },
    { value: 'area', label: 'Per area' },
    { value: 'custom', label: 'Per other quantity' },
    { value: 'fixed', label: 'Fixed per animal' },
  ];
  var KIND_OPTIONS = [{ value: 'range', label: 'Range (min–max)' }, { value: 'exact', label: 'Exact amount' }];
  var MEASURE_OPTIONS = [{ value: 'precise', label: 'Precise' }, { value: 'estimated', label: 'Estimated (~)' }];
  var TIER_BY_OPTIONS = [{ value: 'age', label: 'Age' }, { value: 'weight', label: 'Body weight' }];
  var WEIGHT_UNIT_OPTIONS = [{ value: 'g', label: 'g' }, { value: 'kg', label: 'kg' }];
  var AREA_UNIT_OPTIONS = [{ value: 'mm2', label: 'mm²' }, { value: 'cm2', label: 'cm²' }, { value: 'm2', label: 'm²' }];
  var AGE_UNIT_OPTIONS = [{ value: 'd', label: 'days' }, { value: 'wk', label: 'weeks' }, { value: 'mo', label: 'months' }];

  function ctlId(drugId, field) { return 'dd-' + drugId + '-' + field.replace(/\./g, '-'); }

  function selectHtml(drugId, field, options, value, isDefault, disabled) {
    return '<select class="lt-select' + (isDefault ? ' dd-is-default' : '') + '" id="' + esc(ctlId(drugId, field)) +
      '" data-field="' + esc(field) + '"' + (disabled ? ' disabled' : '') + '>' +
      options.map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (o.value === value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('') + '</select>';
  }

  function inputHtml(drugId, field, value, extra, disabled) {
    var e = extra || {};
    return '<input class="lt-input' + (e.cls ? ' ' + e.cls : '') + '" id="' + esc(ctlId(drugId, field)) + '" type="text" autocomplete="off"' +
      ' data-field="' + esc(field) + '" value="' + esc(value === undefined || value === null ? '' : value) + '"' +
      (e.placeholder ? ' placeholder="' + esc(e.placeholder) + '"' : '') +
      (e.list ? ' list="' + esc(e.list) + '"' : '') +
      (e.numeric ? ' inputmode="decimal"' : '') +
      (disabled ? ' disabled' : '') + '>';
  }

  function fieldHtml(drugId, field, label, control, opt) {
    return '<div class="lt-field dd-f' + (opt && opt.cls ? ' ' + opt.cls : '') + '" data-dd-f="' + esc(field) + '">' +
      '<label class="lt-label" for="' + esc(ctlId(drugId, field)) + '">' + label + '</label>' + control +
      '<p class="lt-field-msg" aria-live="polite"></p></div>';
  }

  function valueFieldHtml(drug, eff, ti, key, label, ro) {
    var t = drug.tiers[ti] || {};
    var field = 'tier.' + ti + '.' + key;
    var control = '<div class="lt-input-group">' +
      inputHtml(drug.id, field, t[key], { numeric: true, cls: 'dd-num' }, ro) +
      '<span class="lt-input-addon" data-dd-unit>' + esc(drugDoseUnitLabel(eff)) + '</span></div>';
    return fieldHtml(drug.id, field, label, control, { cls: 'dd-f-value' });
  }

  function valuesHtml(drug, eff, ti, ro) {
    if (eff.kind === 'exact') {
      return '<div class="dd-values dd-values--exact">' +
        valueFieldHtml(drug, eff, ti, 'target', eff.measurement === 'estimated' ? 'Amount (~)' : 'Exact amount', ro) + '</div>';
    }
    return '<div class="dd-values">' +
      valueFieldHtml(drug, eff, ti, 'min', 'Min', ro) +
      valueFieldHtml(drug, eff, ti, 'target', 'Target' + (eff.measurement === 'estimated' ? ' <span class="lt-opt">optional</span>' : ''), ro) +
      valueFieldHtml(drug, eff, ti, 'max', 'Max', ro) + '</div>';
  }

  function cardSig(drug) {
    var eff = drugEffectiveDrug(drug);
    return [isExpanded(drug.id) ? 1 : 0, locked() ? 1 : 0, eff.basis, eff.kind, eff.measurement,
      eff.tierBy, drug.tiers.length].join('|');
  }

  function renderCard(drug) {
    var eff = drugEffectiveDrug(drug);
    var defs = drugDefaultedFields(drug);
    var ro = locked();
    var open = isExpanded(drug.id);
    var id = drug.id;
    var html = '<div class="dd-card' + (open ? '' : ' is-collapsed') + '" data-sig="' + esc(cardSig(drug)) + '">';
    html += '<div class="dd-card-head">' +
      '<button type="button" class="dd-card-toggle" data-dd-action="toggle" aria-expanded="' + (open ? 'true' : 'false') +
      '" aria-controls="' + esc(ctlId(id, 'body')) + '">' +
      '<span class="dd-card-chevron" aria-hidden="true">▸</span>' +
      '<span class="dd-card-name" data-dd-name>' + esc(drug.name || 'New drug') + '</span>' +
      '<span class="dd-card-summary" data-dd-summary>' + esc(drugSummary(drug)) + '</span></button>' +
      '<span class="lt-badge lt-badge-red dd-card-badge" data-dd-badge hidden></span></div>';
    html += '<div class="dd-card-body" id="' + esc(ctlId(id, 'body')) + '"' + (open ? '' : ' hidden') + '>';

    // Identity
    html += '<div class="dd-grid dd-grid--identity">' +
      fieldHtml(id, 'name', 'Drug name', inputHtml(id, 'name', drug.name, { placeholder: 'e.g. Meloxicam' }, ro)) +
      fieldHtml(id, 'route', 'Route <span class="lt-opt">optional</span>',
        inputHtml(id, 'route', drug.route, { list: 'dd-route-list', placeholder: 'Type to filter, e.g. SC' }, ro)) +
      '<div class="lt-field dd-f dd-f-check" data-dd-f="controlled"><span class="lt-label" aria-hidden="true">&nbsp;</span>' +
      '<label class="lt-checkbox-row"><input type="checkbox" data-field="controlled"' + (drug.controlled ? ' checked' : '') +
      (ro ? ' disabled' : '') + '> Controlled substance</label></div>' +
      '</div>';

    // Basis
    html += '<div class="dd-grid dd-grid--basis">' +
      fieldHtml(id, 'basis', 'Dose basis', selectHtml(id, 'basis', BASIS_OPTIONS, eff.basis, defs.basis, ro));
    if (eff.basis === 'weight') {
      html += fieldHtml(id, 'perUnit', 'Per', selectHtml(id, 'perUnit', WEIGHT_UNIT_OPTIONS, eff.perUnit, defs.perUnit, ro));
    } else if (eff.basis === 'area') {
      html += fieldHtml(id, 'perUnit', 'Per', selectHtml(id, 'perUnit', AREA_UNIT_OPTIONS, eff.perUnit, defs.perUnit, ro));
    } else if (eff.basis === 'custom') {
      html += fieldHtml(id, 'quantityName', 'Quantity', inputHtml(id, 'quantityName', drug.quantityName, { placeholder: 'e.g. lesion length' }, ro));
      html += fieldHtml(id, 'perUnit', 'Per unit', inputHtml(id, 'perUnit', drug.perUnit, { placeholder: 'e.g. cm' }, ro));
    }
    html += fieldHtml(id, 'amountUnit', 'Amount unit',
      inputHtml(id, 'amountUnit', drug.amountUnit, { list: 'dd-unit-list', placeholder: eff.amountUnit }, ro));
    html += '</div>';

    // Kind & measurement
    html += '<div class="dd-grid dd-grid--kind">' +
      fieldHtml(id, 'kind', 'Kind', selectHtml(id, 'kind', KIND_OPTIONS, eff.kind, defs.kind, ro)) +
      fieldHtml(id, 'measurement', 'Measurement', selectHtml(id, 'measurement', MEASURE_OPTIONS, eff.measurement, defs.measurement, ro)) +
      '</div>';

    // Values / tiers
    if (drug.tiers.length < 2) {
      html += valuesHtml(drug, eff, 0, ro);
      if (!ro) {
        html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm dd-tier-add" data-dd-action="split">' +
          'Split into tiers (by age or weight)…</button>';
      }
    } else {
      var unitOpts = eff.tierBy === 'weight' ? WEIGHT_UNIT_OPTIONS : AGE_UNIT_OPTIONS;
      html += '<div class="dd-tiers">' +
        '<div class="dd-grid dd-grid--tierby">' +
        fieldHtml(id, 'tierBy', 'Tiers by', selectHtml(id, 'tierBy', TIER_BY_OPTIONS, eff.tierBy, defs.tierBy, ro)) +
        fieldHtml(id, 'tierUnit', 'Unit', selectHtml(id, 'tierUnit', unitOpts, eff.tierUnit, defs.tierUnit, ro)) +
        '</div>';
      drug.tiers.forEach(function (t, ti) {
        var last = ti === drug.tiers.length - 1;
        html += '<fieldset class="dd-tier" data-tier="' + ti + '">' +
          '<legend class="dd-tier-legend"><span data-dd-tier-label="' + ti + '">' + esc(drugTierLabel(eff, ti)) + '</span>' +
          (ro ? '' : '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm dd-tier-remove" data-dd-action="remove-tier" data-tier="' + ti +
            '" aria-label="Remove tier ' + (ti + 1) + '">Remove</button>') + '</legend>';
        html += '<div class="dd-tier-row">';
        if (!last) {
          html += fieldHtml(id, 'tier.' + ti + '.upTo', 'Up to (not incl.)',
            '<div class="lt-input-group">' + inputHtml(id, 'tier.' + ti + '.upTo', t.upTo, { numeric: true, cls: 'dd-num' }, ro) +
            '<span class="lt-input-addon" data-dd-tier-unit>' + esc(drugUnitLabel(eff.tierUnit)) + '</span></div>', { cls: 'dd-f-upto' });
        } else {
          html += '<div class="lt-field dd-f-upto"><span class="lt-label">Up to</span><p class="dd-tier-open">and above</p></div>';
        }
        html += valuesHtml(drug, eff, ti, ro) + '</div></fieldset>';
      });
      if (!ro) html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm dd-tier-add" data-dd-action="add-tier">＋ Add tier</button>';
      html += '</div>';
    }

    html += '<div class="dd-grid dd-grid--notes">' +
      fieldHtml(id, 'notes', 'Notes <span class="lt-opt">optional</span>', inputHtml(id, 'notes', drug.notes, { placeholder: 'Stock, timing, site…' }, ro)) +
      '</div>';
    html += '</div></div>';
    return html;
  }

  function updateCard(drug, field, raw) {
    var m = /^tier\.(\d+)\.(upTo|min|target|max)$/.exec(field);
    if (m) {
      var ti = Number(m[1]);
      drug.tiers = drug.tiers.map(function (t) { return Object.assign({}, t); });
      if (drug.tiers[ti]) drug.tiers[ti][m[2]] = raw;
      return;
    }
    if (field === 'controlled') { drug.controlled = !!raw; return; }
    if (field === 'basis') { drug.basis = raw; drug.perUnit = ''; return; }
    if (field === 'tierBy') { drug.tierBy = raw; drug.tierUnit = ''; return; }
    drug[field] = raw;
  }

  function syncCard(cell, drug) {
    var card = cell.querySelector('.dd-card');
    var sig = cardSig(drug);
    if (!card || card.getAttribute('data-sig') !== sig) {
      var active = document.activeElement;
      var focusKey = null;
      if (active && cell.contains(active)) {
        focusKey = active.getAttribute('data-field') ? '[data-field="' + active.getAttribute('data-field') + '"]'
          : (active.getAttribute('data-dd-action') ? '[data-dd-action="' + active.getAttribute('data-dd-action') + '"]' : null);
      }
      var msg = cell.querySelector('.lt-rows-msg');
      cell.innerHTML = renderCard(drug) + (msg ? msg.outerHTML : '<p class="lt-rows-msg" aria-live="polite"></p>');
      if (focusKey) {
        var target = cell.querySelector(focusKey);
        if (target) target.focus();
      }
      return;
    }
    var eff = drugEffectiveDrug(drug);
    var defs = drugDefaultedFields(drug);
    card.querySelector('[data-dd-name]').textContent = drug.name || 'New drug';
    card.querySelector('[data-dd-summary]').textContent = drugSummary(drug);
    Array.prototype.forEach.call(card.querySelectorAll('[data-dd-unit]'), function (el) { el.textContent = drugDoseUnitLabel(eff); });
    Array.prototype.forEach.call(card.querySelectorAll('[data-dd-tier-unit]'), function (el) { el.textContent = drugUnitLabel(eff.tierUnit); });
    Array.prototype.forEach.call(card.querySelectorAll('[data-dd-tier-label]'), function (el) {
      el.textContent = drugTierLabel(eff, Number(el.getAttribute('data-dd-tier-label')));
    });
    Array.prototype.forEach.call(card.querySelectorAll('[data-field]'), function (ctl) {
      var f = ctl.getAttribute('data-field');
      if (ctl.tagName === 'SELECT') {
        var v = eff[f] !== undefined ? eff[f] : drug[f];
        if (ctl !== document.activeElement && ctl.value !== v) ctl.value = v;
        ctl.classList.toggle('dd-is-default', !!defs[f]);
        return;
      }
      if (ctl.type === 'checkbox') { ctl.checked = !!drug[f]; return; }
      if (f === 'amountUnit') ctl.placeholder = eff.amountUnit;
      if (ctl === document.activeElement) return;
      var m = /^tier\.(\d+)\.(\w+)$/.exec(f);
      var val = m ? (drug.tiers[Number(m[1])] || {})[m[2]] : drug[f];
      val = val === undefined || val === null ? '' : String(val);
      if (ctl.value !== val) ctl.value = val;
    });
  }

  function onCardAction(e) {
    var btn = e.target.closest('[data-dd-action]');
    if (!btn || !$('dd-drug-body').contains(btn)) return;
    var tr = btn.closest('tr[data-row-id]');
    if (!tr) return;
    var id = tr.getAttribute('data-row-id');
    var drug = rows.getRow(id);
    if (!drug) return;
    var action = btn.getAttribute('data-dd-action');
    if (action === 'toggle') {
      state.expanded[id] = !isExpanded(id);
      rows.updateRow(id, {});
      scheduleSave();
      refreshToggleAll();
      return;
    }
    if (locked()) return;
    var tiers = drug.tiers.map(function (t) { return Object.assign({}, t); });
    var patch = {};
    if (action === 'split') {
      tiers.push(drugBlankTier());
      patch.tiers = tiers;
    } else if (action === 'add-tier') {
      tiers.push(drugBlankTier());
      patch.tiers = tiers;
    } else if (action === 'remove-tier') {
      tiers.splice(Number(btn.getAttribute('data-tier')), 1);
      tiers[tiers.length - 1].upTo = '';
      patch.tiers = tiers;
      if (tiers.length < 2) { patch.tierBy = ''; patch.tierUnit = ''; }
    } else return;
    rows.updateRow(id, patch);
    state.draft.drugs = rows.getRows();
    onDraftChange();
    var cell = tr.querySelector('.dd-tiers, .dd-values');
    if (action !== 'remove-tier') {
      var inputs = tr.querySelectorAll('.dd-tier');
      var lastTier = inputs[inputs.length - 1];
      var first = lastTier && lastTier.querySelector('input');
      var upto = inputs.length > 1 ? inputs[inputs.length - 2].querySelector('.dd-f-upto input') : null;
      (upto && !upto.value ? upto : first || cell || btn).focus();
    }
  }

  // ─── Validation paint ───────────────────────────────────────────────────────

  function setFieldState(field, message) {
    if (!field) return;
    field.classList.toggle('is-invalid', !!message);
    var msg = field.querySelector('.lt-field-msg');
    if (msg) msg.textContent = message || '';
    Array.prototype.forEach.call(field.querySelectorAll('input, select, textarea'), function (c) {
      if (message) c.setAttribute('aria-invalid', 'true');
      else c.removeAttribute('aria-invalid');
    });
  }

  function paintValidation() {
    var v = drugValidateProtocol(state.draft);
    var protoMsgs = {};
    v.issues.forEach(function (i) { if (i.scope === 'protocol' && !protoMsgs[i.field]) protoMsgs[i.field] = i.message; });
    setFieldState($('dd-field-name'), state.showAll ? protoMsgs.name : '');
    setFieldState($('dd-field-tolerance'), protoMsgs.tolerancePct);

    var ids = rows.getRowIds();
    ids.forEach(function (id, di) {
      var tr = $('dd-drug-body').querySelector('tr[data-row-id="' + id + '"]');
      if (!tr) return;
      Array.prototype.forEach.call(tr.querySelectorAll('.dd-f'), function (f) { setFieldState(f, ''); });
      var mine = v.issues.filter(function (i) { return i.drugIndex === di; });
      mine.forEach(function (i) {
        var key = i.scope === 'tier' ? 'tier.' + i.tierIndex + '.' + i.field : i.field;
        var f = tr.querySelector('[data-dd-f="' + key + '"]');
        if (f && !f.classList.contains('is-invalid')) setFieldState(f, i.message);
      });
      var badge = tr.querySelector('[data-dd-badge]');
      if (badge) {
        badge.hidden = !mine.length;
        badge.textContent = mine.length ? plural(mine.length, 'issue') : '';
      }
      var card = tr.querySelector('.dd-card');
      if (card) card.classList.toggle('has-issues', mine.length > 0);
    });

    var setup = $('dd-setup-status');
    var shown = state.showAll && protoMsgs.drugs;
    setup.hidden = !shown;
    setup.textContent = shown ? protoMsgs.drugs : '';
    return v;
  }

  // ─── Protocol UI ────────────────────────────────────────────────────────────

  function setDetailsFromDraft() {
    var p = state.draft;
    var eff = drugEffectiveProtocol(p);
    if ($('dd-name') !== document.activeElement) $('dd-name').value = p.name || '';
    if ($('dd-iacuc') !== document.activeElement) $('dd-iacuc').value = p.iacucId || '';
    if ($('dd-notes') !== document.activeElement) $('dd-notes').value = p.notes || '';
    if ($('dd-tolerance') !== document.activeElement) $('dd-tolerance').value = p.tolerancePct === '' ? '' : String(p.tolerancePct);
    $('dd-tolerance').placeholder = String(DRUG_DEFAULTS.tolerancePct);
    modeSeg.set(eff.mode, { silent: true });
    $('dd-mode').classList.toggle('dd-is-default', !p.mode);
  }

  function renderLibrarySelect() {
    var sel = $('dd-protocol-select');
    var rec = record();
    var html = '';
    if (!rec) html += '<option value="" selected>' + esc(state.draft.name ? state.draft.name + ' (unsaved)' : 'New protocol (unsaved)') + '</option>';
    html += '<optgroup label="Saved in this browser">';
    var lib = drugSortLibrary(state.library);
    if (!lib.length) html += '<option value="__none" disabled>No saved protocols yet</option>';
    lib.forEach(function (r) {
      var p = r.protocol;
      html += '<option value="' + esc(p.id) + '"' + (rec && rec.protocol.id === p.id ? ' selected' : '') + '>' +
        esc(p.name + (r.lockedAt ? ' 🔒' : '') + (r.origin === 'imported' ? ' · imported' : '')) + '</option>';
    });
    html += '</optgroup>';
    sel.innerHTML = html;
  }

  function refreshToggleAll() {
    var ids = rows.getRowIds();
    var anyOpen = ids.some(isExpanded);
    $('dd-toggle-all').textContent = anyOpen ? 'Collapse all' : 'Expand all';
  }

  function refreshProtocolUi() {
    var rec = record();
    var isLocked = locked();
    var dirty = isDirty();
    var eff = drugEffectiveProtocol(state.draft);
    renderLibrarySelect();

    var badge = $('dd-source-badge');
    var text = 'Unsaved draft';
    var tone = 'lt-badge-default';
    if (isLocked) { text = 'Locked'; tone = 'lt-badge-blue'; }
    else if (rec && dirty) { text = 'Unsaved edits'; tone = 'lt-badge-yellow'; }
    else if (rec) { text = 'Saved'; tone = 'lt-badge-green'; }
    badge.textContent = text;
    badge.className = 'lt-badge ' + tone;

    $('dd-save-btn').disabled = isLocked || (!!rec && !dirty);
    $('dd-save-as-btn').disabled = !draftHasData();
    $('dd-copy-btn').hidden = !isLocked;
    $('dd-revert-btn').hidden = !(rec && dirty && !isLocked);
    $('dd-delete-btn').disabled = !rec;
    $('dd-export-file-btn').disabled = !draftHasData();
    $('dd-locked-notice').hidden = !isLocked;
    $('dd-dirty-notice').hidden = !(rec && dirty && !isLocked);

    ['dd-name', 'dd-iacuc', 'dd-notes', 'dd-tolerance', 'dd-add-drug'].forEach(function (id) { $(id).disabled = isLocked; });
    Array.prototype.forEach.call($('dd-mode').querySelectorAll('button'), function (b) { b.disabled = isLocked; });
    $('dd-drugs-wrap').classList.toggle('dd-readonly', isLocked);
    if (state.lastLocked !== isLocked) {
      state.lastLocked = isLocked;
      rows.getRowIds().forEach(function (id) { rows.updateRow(id, {}); });   // re-render cards read-only / editable
    }

    var strict = eff.mode === 'strict';
    $('dd-mode-help').textContent = strict
      ? 'Strict: every drug needs Min and Max (and a Target unless estimated), or an exact amount.'
      : 'Regular: fill in what you need. Any Min or Max you set is still enforced.';
    $('dd-drugs-desc').textContent = strict
      ? 'Strict mode — Range drugs need Min, Target and Max (Min = Max is allowed); Exact drugs need the amount.'
      : 'Regular mode — only names are required. Values you enter become hints and limits in Step 2.';

    var v = paintValidation();
    var count = v.activeCount;
    $('dd-drug-summary').textContent = count
      ? plural(count, 'drug') + ' · ' + (strict ? 'strict' : 'regular') + ' mode' + (v.ok ? '' : ' · ' + plural(v.issues.length, 'issue'))
      : 'Add at least one drug.';
    refreshToggleAll();
  }

  function onDraftChange() {
    refreshProtocolUi();
    if (tabs && tabs.current() === 'dose') renderDose();
    scheduleSave();
  }

  /**
   * Replace the editor with `protocol`.
   * @param {Object} protocol
   * @param {{ expand?: boolean, keepExpanded?: boolean }} [opts]
   */
  function loadDraft(protocol, opts) {
    var o = opts || {};
    state.draft = drugSanitizeProtocol(clone(protocol));
    if (!o.keepExpanded) {
      state.expanded = {};
      state.expandDefault = !!o.expand;
    }
    state.showAll = false;
    state.op.quantities = {};
    state.op.actuals = {};
    state.doseSig = '';
    if (!state.draft.drugs.length) state.draft.drugs = [drugBlankDrug()];
    rows.setRows(state.draft.drugs);
    state.draft.drugs = rows.getRows();
    setDetailsFromDraft();
    if (record()) labtoolsStore.set(K.lastProtocol, state.draft.id);
    onDraftChange();
  }

  /** Write grey defaults into the draft (save / export / Step 2). */
  function realizeDraft() {
    var realized = drugRealizeDefaults(state.draft);
    if (!realized.drugs.length) return;
    state.draft = realized;
    rows.setRows(realized.drugs);
    state.draft.drugs = rows.getRows();
    setDetailsFromDraft();
    refreshProtocolUi();
  }

  function focusFirstInvalid() {
    var v = drugValidateProtocol(state.draft);
    v.issues.forEach(function (i) { if (i.drugIndex >= 0) state.expanded[rows.getRowIds()[i.drugIndex]] = true; });
    rows.getRowIds().forEach(function (id) { rows.updateRow(id, {}); });
    refreshProtocolUi();
    var el = document.querySelector('#panel-protocol .is-invalid input, #panel-protocol .is-invalid select');
    if (el) el.focus();
  }

  /** Validate for save/export/use; paints and focuses errors when not ok. */
  function requireValid(what) {
    state.showAll = true;
    var v = drugValidateProtocol(state.draft);
    if (v.ok) return true;
    tabs.select('protocol', { force: true });
    focusFirstInvalid();
    labtoolsToast('Fix the highlighted fields before ' + what + '.', { tone: 'warn' });
    return false;
  }

  function confirmDiscard(what) {
    if (!hasUnsavedWork()) return Promise.resolve(true);
    return labtoolsConfirmDialog({
      title: 'Discard unsaved changes?',
      message: '“' + (state.draft.name || 'This protocol') + '” has changes that are not saved. ' + what,
      confirmText: 'Discard changes',
      danger: true,
    });
  }

  // ─── Library actions ────────────────────────────────────────────────────────

  function onLibrarySelect() {
    var id = $('dd-protocol-select').value;
    var idx = drugLibraryIndex(state.library, id);
    if (idx === -1) return;
    confirmDiscard('Open another protocol anyway?').then(function (ok) {
      if (!ok) { renderLibrarySelect(); return; }
      loadDraft(state.library[idx].protocol, { expand: false });
    });
  }

  function onNew() {
    confirmDiscard('Start a new protocol anyway?').then(function (ok) {
      if (!ok) return;
      loadDraft(drugBlankProtocol(), { expand: true });
      $('dd-name').focus();
    });
  }

  function commitToLibrary(protocol, origin) {
    var next = drugLibraryPut(state.library, protocol, { now: now(), origin: origin });
    if (!next) {
      labtoolsToast('This protocol is locked and can’t be changed.', { tone: 'danger' });
      return false;
    }
    state.library = next;
    if (!saveLibrary()) return false;
    loadDraft(protocol, { keepExpanded: true });
    return true;
  }

  function onSave() {
    if (locked()) return Promise.resolve(false);
    if (!requireValid('saving')) return Promise.resolve(false);
    var realized = drugRealizeDefaults(state.draft);
    var clash = drugLibraryFindByName(state.library, realized.name, realized.id);
    if (clash) {
      labtoolsToast('A protocol named “' + realized.name + '” already exists. Use Save as… with another name.', { tone: 'warn', duration: 5000 });
      return Promise.resolve(false);
    }
    var ok = commitToLibrary(realized, record() ? undefined : 'created');
    if (ok) labtoolsToast('Saved “' + realized.name + '”', { tone: 'success' });
    return Promise.resolve(ok);
  }

  function onSaveAs() {
    if (!requireValid('saving')) return Promise.resolve(false);
    function ask(value) {
      return labtoolsPromptDialog({ title: 'Save protocol as', label: 'Protocol name', value: value, confirmText: 'Save' })
        .then(function (name) {
          if (!name) return false;
          var clash = drugLibraryFindByName(state.library, name, null);
          if (clash && clash.lockedAt) {
            labtoolsToast('“' + name + '” is locked. Choose another name.', { tone: 'warn' });
            return ask(name);
          }
          var gate = clash ? labtoolsConfirmDialog({
            title: 'Replace “' + name + '”?',
            message: 'A protocol with this name is already in the library. Replace it with this one?',
            confirmText: 'Replace', danger: true,
          }) : Promise.resolve(true);
          return gate.then(function (yes) {
            if (!yes) return ask(name);
            if (clash) {
              state.library = state.library.filter(function (r) { return r !== clash; });
            }
            var copy = drugRealizeDefaults(state.draft);
            copy.id = drugNewId('p');
            copy.name = name;
            copy.drugs.forEach(function (d) { d.id = drugNewId('d'); });
            var ok = commitToLibrary(copy, 'created');
            if (ok) labtoolsToast('Saved “' + name + '”', { tone: 'success' });
            return ok;
          });
        });
    }
    return ask(state.draft.name || '');
  }

  function onCopy() {
    var rec = record();
    if (!rec) return;
    var copy = drugCopyProtocol(rec.protocol, now(), state.library);
    loadDraft(copy, { expand: true });
    labtoolsToast('Created “' + copy.name + '”. Edit it, then Save.', { tone: 'info', duration: 4000 });
  }

  function onRevert() {
    var rec = record();
    if (!rec) return;
    loadDraft(rec.protocol, { keepExpanded: true });
    labtoolsToast('Reverted to the saved version', { tone: 'info' });
  }

  function entriesOf(protocolId) { return drugFilterLog(state.log, protocolId); }

  function onDelete() {
    var rec = record();
    if (!rec) return;
    var name = rec.protocol.name;
    var unexported = drugCountUnexported(entriesOf(rec.protocol.id));
    var gate = unexported
      ? exportGuard('Delete “' + name + '”?',
        plural(unexported, 'log entry') + ' for this protocol ' + (unexported === 1 ? 'has' : 'have') +
        ' not been exported. Log entries are kept either way (they store a snapshot of the protocol).', 'Delete')
      : labtoolsConfirmDialog({
        title: 'Delete “' + name + '”?',
        message: 'It is removed from this browser’s library. Log entries are kept (they store a snapshot of the protocol).',
        confirmText: 'Delete', danger: true,
      }).then(function (ok) { return ok ? 'discard' : null; });
    gate.then(function (choice) {
      if (!choice) return null;
      var step = choice === 'export' ? exportLog(entriesOf(rec.protocol.id), name) : Promise.resolve(true);
      return step.then(function (done) {
        if (!done) return;
        state.library = state.library.filter(function (r) { return r.protocol.id !== rec.protocol.id; });
        saveLibrary();
        loadDraft(drugBlankProtocol(), { expand: true });
        labtoolsToast('Deleted “' + name + '”', { tone: 'success' });
      });
    });
  }

  // ─── Import (file / Workbench) ──────────────────────────────────────────────

  /**
   * Bring protocols into the library (D-22 rules) and open the last one.
   * @param {Object[]} protocols
   * @param {{ skipConfirm?: boolean, source?: string }} [opts]
   */
  function importProtocols(protocols, opts) {
    var o = opts || {};
    var gate = o.skipConfirm ? Promise.resolve(true) : confirmDiscard('Open the imported protocol anyway?');
    return gate.then(function (ok) {
      if (!ok) return false;
      var opened = null;
      var messages = [];
      var chain = Promise.resolve();
      protocols.forEach(function (raw) {
        chain = chain.then(function () {
          var t = now();
          var plan = drugPlanImport(state.library, raw, t);
          if (plan.action === 'unchanged') {
            opened = plan.targetId;
            messages.push('“' + plan.protocol.name + '” is already in your library');
            return null;
          }
          if (plan.action === 'confirm-replace') {
            return labtoolsConfirmDialog({
              title: 'Replace “' + plan.protocol.name + '”?',
              message: 'The file’s version differs from the copy in your library (nothing has been logged under it yet). Replace it?',
              confirmText: 'Replace', danger: true,
            }).then(function (yes) {
              if (!yes) return;
              state.library = drugLibraryPut(state.library, plan.protocol, { now: t, origin: 'imported' }) || state.library;
              opened = plan.targetId;
              messages.push('Replaced “' + plan.protocol.name + '”');
            });
          }
          state.library = state.library.concat([{ protocol: plan.protocol, savedAt: t, lastUsedAt: t, lockedAt: null, origin: 'imported' }]);
          opened = plan.targetId;
          messages.push(plan.action === 'added-copy'
            ? 'Added as “' + plan.protocol.name + '” (the original is locked or the name is taken)'
            : 'Added “' + plan.protocol.name + '” to your library');
          return null;
        });
      });
      return chain.then(function () {
        saveLibrary();
        var idx = drugLibraryIndex(state.library, opened);
        if (idx !== -1) loadDraft(state.library[idx].protocol, { expand: false });
        if (messages.length) labtoolsToast(messages.join(' · '), { tone: 'success', duration: 4500 });
        return idx !== -1;
      });
    });
  }

  function readFileText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(r.error); };
      r.readAsText(file);
    });
  }

  function importFile(file) {
    if (!file) return;
    readFileText(file).then(function (text) {
      var parsed = drugParseProtocolFile(text);
      if (parsed.error) { labtoolsToast(parsed.error, { tone: 'danger' }); return; }
      importProtocols(parsed.protocols, { source: file.name });
    }).catch(function () { labtoolsToast('Could not read that file.', { tone: 'danger' }); });
  }

  function onOpenFile() {
    var input = $('dd-file-input');
    var w = window;
    if (typeof w.showOpenFilePicker !== 'function' || !labtoolsExportDir.supported()) { input.value = ''; input.click(); return; }
    labtoolsExportDir.directory(TOOL, 'protocols').then(function (dir) {
      if (!dir) { input.value = ''; input.click(); return; }
      w.showOpenFilePicker({
        startIn: dir,
        types: [{ description: 'Dose protocol', accept: { 'application/json': ['.json'] } }],
      }).then(function (handles) { return handles[0].getFile(); }).then(importFile, function (err) {
        if (!err || err.name !== 'AbortError') { input.value = ''; input.click(); }
      });
    });
  }

  // ─── Exports ────────────────────────────────────────────────────────────────

  function exportToast(result, what) {
    if (result.how === 'folder') labtoolsToast(what + ' saved to ' + result.path, { tone: 'success', duration: 4500 });
    else if (result.how === 'skipped') labtoolsToast('Already saved: ' + result.path, { tone: 'info', duration: 4500 });
    else {
      var why = result.reason === 'permission' ? ' (folder access was refused)'
        : result.reason === 'error' ? ' (the export folder is unavailable)' : '';
      labtoolsToast('Downloaded ' + result.path + why, { tone: result.reason === 'permission' || result.reason === 'error' ? 'warn' : 'success', duration: 5000 });
    }
  }

  function onExportFile() {
    if (!requireValid('exporting')) return;
    realizeDraft();
    var t = now();
    var p = drugRealizeDefaults(state.draft);
    var blob = new Blob([drugBuildProtocolFile(p, t)], { type: 'application/json;charset=utf-8' });
    labtoolsExportDir.write(TOOL, 'protocols', drugProtocolFilename(p.name), blob, {
      skipIfIdentical: true, conflictSuffix: '-' + drugFileStamp(t),
    }).then(function (r) { exportToast(r, 'Protocol'); });
  }

  /**
   * Export entries as CSV and mark them exported.
   * @returns {Promise<boolean>}
   */
  function exportLog(entries, protocolName) {
    if (!entries.length) return Promise.resolve(false);
    var t = now();
    var blob = new Blob([drugBuildLogCsv(entries)], { type: 'text/csv;charset=utf-8' });
    return labtoolsExportDir.write(TOOL, 'logs', drugLogFilename(protocolName, t), blob, {}).then(function (r) {
      var ids = {};
      entries.forEach(function (e) { ids[e.id] = true; });
      state.log.forEach(function (e) { if (ids[e.id]) e.exportedAt = t; });
      saveLog();
      renderLog();
      exportToast(r, 'Log');
      return true;
    });
  }

  // ─── Export folder rows ─────────────────────────────────────────────────────

  var SCRIPT_LINKS = '<a href="../../assets/scripts/labtools-sort.command" download>macOS / Linux</a> · ' +
    '<a href="../../assets/scripts/labtools-sort.ps1" download>Windows</a>';

  function renderFolders() {
    labtoolsExportDir.status(TOOL).then(function (s) {
      var html;
      if (!s.supported) {
        html = '<p class="lt-help">Your browser can’t write into folders. Files download named with their folder path ' +
          '(<code>LabTools__drug-dosage__…</code>); run the sorting script in your Downloads folder to file them: ' + SCRIPT_LINKS + '.</p>';
      } else {
        html = '<div class="dd-folder-row"><span class="dd-folder-label">Export folder</span>' +
          '<strong class="dd-folder-name">' + esc(s.label) + '</strong>' +
          '<button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" data-folder-act="root">Choose LabTools folder…</button>' +
          '<button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" data-folder-act="tool">Other folder for this tool…</button>' +
          (s.mode === 'custom' ? '<button class="lt-btn lt-btn-ghost lt-btn-sm" type="button" data-folder-act="reset">Use LabTools folder</button>' : '') +
          '</div>' +
          (s.mode === 'none' ? '<p class="lt-help">Until a folder is chosen, files download named with their folder path; the sorting script files them: ' + SCRIPT_LINKS + '.</p>' : '');
      }
      Array.prototype.forEach.call(document.querySelectorAll('[data-dd-folder]'), function (el) {
        el.innerHTML = html;
        el.hidden = false;
      });
    });
  }

  function onFolderAction(e) {
    var btn = e.target.closest('[data-folder-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-folder-act');
    var p = act === 'root' ? labtoolsExportDir.chooseRoot()
      : act === 'tool' ? labtoolsExportDir.chooseToolFolder(TOOL)
        : labtoolsExportDir.resetToolFolder(TOOL).then(function () { return true; });
    p.then(function (changed) {
      if (changed) labtoolsToast('Export folder updated', { tone: 'success' });
      renderFolders();
    }, function () {
      labtoolsToast('Could not use that folder.', { tone: 'danger' });
    });
  }

  // ─── Step 2: dose ───────────────────────────────────────────────────────────

  function fmtAmt(v, approx) { return v === null || v === '' ? '—' : (approx ? '~' : '') + drugFormatAmount(v); }

  function stat(label, value, unit, cls) {
    return '<div class="lt-stat' + (cls ? ' ' + cls : '') + '"><div class="lt-stat-label">' + esc(label) + '</div>' +
      '<div class="lt-stat-value dd-dose-value">' + esc(value) + (value !== '—' ? '<span class="lt-stat-unit">' + esc(unit) + '</span>' : '') + '</div></div>';
  }

  function doseCardHtml(d) {
    var badges = [];
    if (d.route) badges.push('<span class="lt-badge lt-badge-default">' + esc(d.route) + '</span>');
    if (d.controlled) badges.push('<span class="lt-badge lt-badge-yellow">Controlled</span>');
    badges.push('<span class="lt-badge lt-badge-default">' + (d.kind === 'exact' ? 'Exact' : 'Range') + '</span>');
    if (d.measurement === 'estimated') badges.push('<span class="lt-badge lt-badge-default">Estimated</span>');
    var q = '';
    if (d.basis === 'area' || d.basis === 'custom') {
      var qid = 'dd-q-' + d.id;
      var unitCtl = d.basis === 'area'
        ? '<select class="lt-select dd-q-unit" data-q-unit="' + esc(d.id) + '" aria-label="Area unit">' +
          AREA_UNIT_OPTIONS.map(function (o) { return '<option value="' + o.value + '">' + esc(o.label) + '</option>'; }).join('') + '</select>'
        : '<span class="lt-input-addon">' + esc(d.perUnit) + '</span>';
      q = '<div class="lt-field dd-dose-q"><label class="lt-label" for="' + esc(qid) + '">' +
        esc(d.basis === 'area' ? 'Area' : (d.quantityName || 'Quantity')) + '</label>' +
        '<div class="dd-measure"><input class="lt-input" id="' + esc(qid) + '" type="text" inputmode="decimal" autocomplete="off" data-q-value="' +
        esc(d.id) + '" placeholder="e.g. 2">' + unitCtl + '</div></div>';
    }
    var aid = 'dd-actual-' + d.id;
    return '<article class="dd-dose" data-drug="' + esc(d.id) + '">' +
      '<div class="dd-dose-top"><h3 class="dd-dose-name">' + esc(d.name) + '</h3><div class="dd-dose-badges">' + badges.join('') + '</div></div>' +
      '<p class="dd-dose-basis" data-dd-basis></p>' + q +
      '<div class="dd-dose-grid" data-dd-stats></div>' +
      '<div class="dd-dose-actual"><div class="lt-field"><label class="lt-label" for="' + esc(aid) + '">Amount given</label>' +
      '<div class="lt-input-group"><input class="lt-input dd-actual-input" id="' + esc(aid) + '" type="text" inputmode="decimal" autocomplete="off" data-actual="' +
      esc(d.id) + '"><span class="lt-input-addon">' + esc(d.amountUnit) + '</span></div></div>' +
      '<div class="dd-dose-feedback" data-dd-feedback aria-live="polite"></div></div>' +
      (d.notes ? '<p class="dd-dose-notes">' + esc(d.notes) + '</p>' : '') +
      '</article>';
  }

  function basisText(r, ev) {
    var d = r.drug;
    var c = r.calc;
    var parts = [];
    var tierBit = c.tierLabel ? 'Tier ' + c.tierLabel : '';
    if (c.status === 'missing') {
      var need = c.missing.map(function (m) {
        return m === 'weight' ? 'body weight' : m === 'age' ? 'age' : (d.basis === 'area' ? 'area' : (d.quantityName || 'quantity'));
      });
      return 'Enter ' + need.join(' and ') + ' to calculate.';
    }
    if (c.status === 'invalid') return 'Check the measurements above.';
    if (d.basis === 'fixed') parts.push('Fixed amount per animal');
    else if (d.basis === 'weight') {
      parts.push('Dose (' + drugDoseUnitLabel(d) + ') × ' + drugFormatAmount(c.multiplier) + ' ' + drugUnitLabel(d.perUnit) + ' body weight');
    } else if (d.basis === 'area') {
      parts.push('Dose (' + drugDoseUnitLabel(d) + ') × ' + drugFormatAmount(c.multiplier) + ' ' + drugUnitLabel(d.perUnit));
    } else {
      parts.push('Dose (' + drugDoseUnitLabel(d) + ') × ' + drugFormatAmount(c.multiplier) + ' ' + d.perUnit);
    }
    if (tierBit) parts.push(tierBit + (d.tierBy === 'age' && c.ageInTierUnit !== '' && ev.needs.ageUnit !== d.tierUnit
      ? ' (age ' + drugFormatAmount(c.ageInTierUnit) + ' ' + drugUnitLabel(d.tierUnit) + ')' : ''));
    return parts.join(' · ');
  }

  function statsHtml(r, tol) {
    var c = r.calc;
    var d = r.drug;
    var approx = c.approx;
    var ok = c.status === 'ok';
    if (d.kind === 'exact') {
      var t = ok ? c.target : null;
      var band = '';
      if (ok && t !== null && d.measurement === 'precise') {
        band = '<p class="dd-dose-band">±' + esc(drugFormatAmount(tol)) + '%: ' + esc(drugFormatAmount(t * (1 - tol / 100))) + '–' +
          esc(drugFormatAmount(t * (1 + tol / 100))) + ' ' + esc(c.unit) + '</p>';
      }
      return stat('Exact', fmtAmt(t, approx), c.unit, 'dd-stat-target') + band;
    }
    var hasTarget = drugIsSet((d.tiers[c.tierIndex] || {}).target);
    return stat('Min', fmtAmt(ok ? c.min : null, approx), c.unit) +
      (hasTarget || !approx ? stat('Target', fmtAmt(ok ? c.target : null, approx), c.unit, 'dd-stat-target') : '') +
      stat('Max', fmtAmt(ok ? c.max : null, approx), c.unit);
  }

  function feedbackHtml(r) {
    var ch = r.check;
    if (ch.state === 'empty') return '';
    if (ch.state === 'invalid') return '<p class="dd-fb dd-fb--bad">Enter a number (0 or more).</p>';
    if (ch.state === 'violation') {
      return '<div class="lt-alert lt-alert-danger dd-fb-alert">' + ch.violations.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') +
        '<p class="dd-fb-note">Saving needs an override with a reason.</p></div>';
    }
    if (ch.warnings.length) {
      return '<div class="lt-alert lt-alert-warn dd-fb-alert"><p>Far from target: ' + esc(ch.warnings.join('; ')) + '</p>' +
        '<p class="dd-fb-note">Not blocked (no limit is set). Check the amount before saving.</p></div>';
    }
    if (r.calc.status !== 'ok') return '<p class="dd-fb">Recorded as given.</p>';
    var dev = ch.deviationPct;
    var devBit = dev !== null && dev !== 0 ? (dev > 0 ? '+' : '') + drugFormatAmount(dev) + '% vs target' : '';
    if (!ch.checked) {
      return '<p class="dd-fb">' + esc(['No limits set in this protocol', devBit].filter(Boolean).join(' · ')) + '</p>';
    }
    return '<p class="dd-fb dd-fb--ok">' + esc(['Within limits', devBit].filter(Boolean).join(' · ')) + '</p>';
  }

  function setFieldMsg(fieldEl, message) {
    fieldEl.classList.toggle('is-invalid', !!message);
    var msg = fieldEl.querySelector('.lt-field-msg');
    if (msg) msg.textContent = message || '';
  }

  function ageHint(ev) {
    var o = state.op;
    var age = drugNum(o.age);
    if (!drugIsNum(age) || age < 0) return 'Tiers use ' + ev.needs.ageUnits.map(function (u) { return DRUG_AGE_LABELS[u]; }).join(' and ') + '.';
    var unit = o.ageUnit || ev.needs.ageUnit;
    var out = [];
    ev.needs.ageUnits.forEach(function (u) {
      if (u === unit) return;
      out.push(drugFormatAmount(age) + ' ' + unit + ' → ' + drugFormatAmount(drugConvertAge(age, unit, u)) + ' ' + u);
    });
    return out.length ? out.join(' · ') + ' (30 d = 1 mo, 7 d = 1 wk)' : '';
  }

  function renderDose() {
    var ev = evaluate();
    var p = ev.protocol;
    var rec = record();

    $('dd-op-name').textContent = p.name || 'Untitled protocol';
    $('dd-op-mode').textContent = p.mode === 'strict' ? 'Strict' : 'Regular';
    $('dd-op-mode').className = 'lt-badge ' + (p.mode === 'strict' ? 'lt-badge-blue' : 'lt-badge-default');
    $('dd-op-iacuc').hidden = !p.iacucId;
    $('dd-op-iacuc').textContent = p.iacucId ? 'IACUC ' + p.iacucId : '';
    var st = $('dd-op-state');
    if (!rec) { st.textContent = 'Not saved'; st.className = 'lt-badge lt-badge-yellow'; }
    else if (ev.dirty) { st.textContent = 'Unsaved edits'; st.className = 'lt-badge lt-badge-yellow'; }
    else if (rec.lockedAt) { st.textContent = 'Locked'; st.className = 'lt-badge lt-badge-blue'; }
    else { st.textContent = 'Saved'; st.className = 'lt-badge lt-badge-green'; }

    // Measurements
    $('dd-field-weight').hidden = !ev.needs.weight;
    $('dd-field-age').hidden = !ev.needs.age;
    if (ev.needs.age && !state.op.ageUnit) state.op.ageUnit = ev.needs.ageUnit;
    weightSeg.set(state.op.weightUnit, { silent: true });
    ageSeg.set(state.op.ageUnit || ev.needs.ageUnit, { silent: true });
    $('dd-age-hint').textContent = ev.needs.age ? ageHint(ev) : '';
    var w = drugNum(state.op.weight);
    setFieldMsg($('dd-field-weight'), String(state.op.weight).trim() && !(drugIsNum(w) && w > 0) ? 'Enter a positive weight.' : '');
    var a = drugNum(state.op.age);
    setFieldMsg($('dd-field-age'), String(state.op.age).trim() && !(drugIsNum(a) && a >= 0) ? 'Enter an age (0 or more).' : '');

    // Dose cards (structure once per protocol content)
    var list = $('dd-dose-list');
    var sig = ev.fingerprint + '|' + p.drugs.map(function (d) { return d.id; }).join(',');
    if (state.doseSig !== sig) {
      state.doseSig = sig;
      list.innerHTML = p.drugs.length ? p.drugs.map(doseCardHtml).join('')
        : '<p class="lt-help">This protocol has no drugs yet.</p>';
      Array.prototype.forEach.call(list.querySelectorAll('[data-actual]'), function (inp) {
        inp.value = state.op.actuals[inp.getAttribute('data-actual')] || '';
      });
      Array.prototype.forEach.call(list.querySelectorAll('[data-q-value]'), function (inp) {
        var q = state.op.quantities[inp.getAttribute('data-q-value')] || {};
        inp.value = q.value || '';
      });
      Array.prototype.forEach.call(list.querySelectorAll('[data-q-unit]'), function (sel) {
        var id = sel.getAttribute('data-q-unit');
        var d = p.drugs.filter(function (x) { return x.id === id; })[0];
        var q = state.op.quantities[id] || {};
        sel.value = q.unit || (d ? d.perUnit : 'mm2');
      });
    }
    ev.results.forEach(function (r) {
      var card = list.querySelector('[data-drug="' + r.drug.id + '"]');
      if (!card) return;
      card.querySelector('[data-dd-basis]').textContent = basisText(r, ev);
      card.querySelector('[data-dd-stats]').innerHTML = statsHtml(r, p.tolerancePct);
      card.querySelector('[data-dd-feedback]').innerHTML = feedbackHtml(r);
      card.classList.toggle('is-violation', r.check.state === 'violation');
      card.classList.toggle('is-warned', r.check.state === 'ok' && r.check.warnings.length > 0);
      card.classList.toggle('is-given', r.check.state === 'ok' && !r.check.warnings.length && r.check.checked);
      var actualField = card.querySelector('.dd-dose-actual .lt-field');
      actualField.classList.toggle('is-invalid', r.check.state === 'invalid' || r.check.state === 'violation');
    });

    renderSummary(ev);
    renderLog();
  }

  function renderSummary(ev) {
    var o = state.op;
    var items = [['Animal', String(o.animalId).trim() || '—']];
    if (ev.needs.weight) {
      var w = drugNum(o.weight);
      items.push(['Body weight', drugIsNum(w) && w > 0 ? drugFormatAmount(w) + ' ' + o.weightUnit : '—']);
    }
    if (ev.needs.age) {
      var a = drugNum(o.age);
      items.push(['Age', drugIsNum(a) && a >= 0 ? drugFormatAmount(a) + ' ' + (o.ageUnit || ev.needs.ageUnit) : '—']);
    }
    var given = ev.results.filter(function (r) { return r.check.state === 'ok' || r.check.state === 'violation'; }).length;
    items.push(['Drugs given', given + ' of ' + ev.results.length]);
    $('dd-summary-list').innerHTML = items.map(function (it) {
      return '<div><dt>' + esc(it[0]) + '</dt><dd>' + esc(it[1]) + '</dd></div>';
    }).join('');

    var stateEl = $('dd-summary-state');
    if (ev.violations.length) {
      stateEl.innerHTML = '<div class="lt-alert lt-alert-danger"><div class="lt-alert-title">' +
        esc(plural(ev.violations.length, 'limit') + ' exceeded') + '</div><ul class="dd-violation-list">' +
        ev.violations.map(function (v) { return '<li><strong>' + esc(v.drugName) + '</strong>: ' + esc(v.text) + '</li>'; }).join('') +
        '</ul></div>';
    } else if (ev.warnings.length) {
      stateEl.innerHTML = '<div class="lt-alert lt-alert-warn"><div class="lt-alert-title">' +
        esc(plural(ev.warnings.length, 'amount') + ' far from target') + '</div><ul class="dd-violation-list">' +
        ev.warnings.map(function (v) { return '<li><strong>' + esc(v.drugName) + '</strong>: ' + esc(v.text) + '</li>'; }).join('') +
        '</ul><p class="dd-fb-note">Not blocked: no limit is set. Check before saving.</p></div>';
    } else if (ev.canSave) {
      stateEl.innerHTML = '<p class="dd-ready">Ready to log.</p>';
    } else stateEl.innerHTML = '';

    var needSave = ev.validation.ok && (!ev.saved || ev.dirty);
    $('dd-save-required').hidden = !needSave;
    $('dd-save-required-text').textContent = !ev.saved
      ? 'This protocol is not in your library yet. Save it before logging.'
      : 'This protocol has unsaved edits. Save them before logging.';

    var btn = $('dd-save-entry');
    btn.disabled = !ev.canSave;
    btn.textContent = ev.canSave && ev.needsOverride ? 'Override & save…' : 'Save entry';
    btn.classList.toggle('lt-btn-danger', ev.canSave && ev.needsOverride);
    btn.classList.toggle('lt-btn-primary', !(ev.canSave && ev.needsOverride));
    var hint = ev.issues.filter(function (t) { return !needSave || !/^(Save this protocol|This protocol has unsaved)/.test(t); })[0] || '';
    $('dd-save-hint').textContent = ev.canSave ? '' : hint;

    var rec = record();
    var recent = rec ? entriesOf(rec.protocol.id).slice(-5).reverse() : [];
    $('dd-recent').innerHTML = recent.length ? recent.map(function (e) {
      return '<li class="' + (e.override ? 'is-override' : '') + '"><span class="dd-recent-time">' + esc(drugLocalStamp(e.timestamp).slice(11)) +
        '</span> <strong>' + esc(e.animalId) + '</strong> · ' + esc(plural(e.items.length, 'drug')) +
        (e.override ? ' <span class="lt-badge lt-badge-red">Override</span>' : '') + '</li>';
    }).join('') : '<li class="dd-recent-empty">None yet for this protocol.</li>';
  }

  function onDoseInput(e) {
    var t = e.target;
    if (t.hasAttribute('data-actual')) state.op.actuals[t.getAttribute('data-actual')] = t.value;
    else if (t.hasAttribute('data-q-value')) {
      var id = t.getAttribute('data-q-value');
      state.op.quantities[id] = Object.assign({}, state.op.quantities[id], { value: t.value });
    } else if (t.hasAttribute('data-q-unit')) {
      var qid = t.getAttribute('data-q-unit');
      state.op.quantities[qid] = Object.assign({}, state.op.quantities[qid], { unit: t.value });
    } else return;
    renderDose();
  }

  function nextAnimal(opts) {
    state.op = blankOp(state.op);
    ['dd-animal-id', 'dd-weight', 'dd-age'].forEach(function (id) { $(id).value = ''; });
    state.doseSig = '';
    renderDose();
    scheduleSave();
    if (!(opts && opts.noFocus)) $('dd-animal-id').focus();
  }

  function onSaveEntry() {
    var ev = evaluate();
    if (!ev.canSave) return;
    var gate = ev.needsOverride ? overrideDialog(ev.violations) : Promise.resolve('');
    gate.then(function (reason) {
      if (reason === null || reason === undefined) return;
      var fresh = evaluate();
      if (!fresh.canSave) return;
      var t = now();
      var entry = drugBuildEntry(fresh, state.op, { now: t, tzOffsetMin: -new Date(t).getTimezoneOffset(), overrideReason: reason });
      state.log.push(entry);
      state.snapshots[fresh.fingerprint] = fresh.protocol;
      var rec = record();
      var newlyLocked = !rec.lockedAt;
      rec.lockedAt = rec.lockedAt || t;
      rec.lastUsedAt = t;
      saveLog();
      saveLibrary();
      nextAnimal();
      refreshProtocolUi();
      labtoolsToast('Logged ' + entry.animalId + ' · ' + plural(entry.items.length, 'drug') +
        (entry.override ? ' · override' : '') + (newlyLocked ? ' · protocol locked' : ''), {
        tone: entry.override ? 'warn' : 'success',
        action: {
          label: 'Undo',
          onAction: function () {
            state.log = state.log.filter(function (e) { return e.id !== entry.id; });
            saveLog();
            renderDose();
            labtoolsToast('Entry removed (the protocol stays locked)', { tone: 'info' });
          },
        },
      });
    });
  }

  // ─── Log ────────────────────────────────────────────────────────────────────

  function effectiveFilter() {
    var f = state.logFilter;
    var rec = record();
    if (!f) f = rec ? rec.protocol.id : '*';
    if (f !== '*' && !(rec && rec.protocol.id === f) && !state.log.some(function (e) { return e.protocolId === f; })) f = '*';
    return f;
  }

  function filterName(f) {
    if (f === '*') return '';
    var idx = drugLibraryIndex(state.library, f);
    if (idx !== -1) return state.library[idx].protocol.name;
    var e = state.log.filter(function (x) { return x.protocolId === f; })[0];
    return e ? e.protocolName : '';
  }

  function renderLogFilter(f) {
    var seen = {};
    var opts = [];
    var rec = record();
    if (rec) { seen[rec.protocol.id] = true; opts.push({ id: rec.protocol.id, label: rec.protocol.name + ' (open)' }); }
    state.log.slice().reverse().forEach(function (e) {
      if (seen[e.protocolId]) return;
      seen[e.protocolId] = true;
      var inLib = drugLibraryIndex(state.library, e.protocolId) !== -1;
      opts.push({ id: e.protocolId, label: e.protocolName + (inLib ? '' : ' (deleted)') });
    });
    var html = '<option value="*"' + (f === '*' ? ' selected' : '') + '>All protocols</option>' +
      opts.map(function (o) {
        return '<option value="' + esc(o.id) + '"' + (o.id === f ? ' selected' : '') + '>' + esc(o.label) + '</option>';
      }).join('');
    $('dd-log-filter').innerHTML = html;
  }

  function plannedText(it) {
    var approx = it.measurement === 'estimated' ? '~' : '';
    if (it.kind === 'exact') return it.plannedTarget === '' ? '—' : approx + drugFormatAmount(it.plannedTarget);
    var lo = it.plannedMin === '' ? '' : drugFormatAmount(it.plannedMin);
    var hi = it.plannedMax === '' ? '' : drugFormatAmount(it.plannedMax);
    var range = lo && hi ? lo + '–' + hi : (lo ? '≥ ' + lo : (hi ? '≤ ' + hi : ''));
    var target = it.plannedTarget === '' ? '' : drugFormatAmount(it.plannedTarget);
    if (!range && !target) return '—';
    return approx + (range && target ? range + ' (' + target + ')' : range || target);
  }

  function renderLog() {
    var f = effectiveFilter();
    renderLogFilter(f);
    var entries = drugFilterLog(state.log, f);
    var unexported = drugCountUnexported(entries);
    var badge = $('dd-unexported');
    badge.hidden = !unexported;
    badge.textContent = unexported ? unexported + ' not exported' : '';
    $('dd-export-log').disabled = !entries.length;
    $('dd-clear-log').disabled = !entries.length;
    $('dd-copy-log').disabled = !entries.length;
    $('dd-log-shell').hidden = !entries.length;
    $('dd-log-empty').hidden = !!entries.length;
    $('dd-log-empty').textContent = state.log.length ? 'No entries for this protocol yet.' : 'No entries yet.';
    var html = '';
    entries.slice().sort(function (a, b) { return b.timestamp - a.timestamp; }).forEach(function (e) {
      var animal = e.animalId + (e.weightEntered !== '' ? ' · ' + drugFormatAmount(e.weightEntered) + ' ' + e.weightUnit : '') +
        (e.ageEntered !== '' ? ' · ' + drugFormatAmount(e.ageEntered) + ' ' + e.ageUnit : '');
      var operator = [e.operatorName, e.operatorId].filter(Boolean).join(' · ');
      e.items.forEach(function (it, i) {
        html += '<tr class="' + (it.override ? 'is-bad' : '') + (i === 0 ? ' dd-log-first' : '') + '">' +
          '<td>' + (i === 0 ? esc(drugLocalStamp(e.timestamp)) + (f === '*' ? '<div class="dd-log-proto">' + esc(e.protocolName) + '</div>' : '') : '') + '</td>' +
          '<td>' + (i === 0 ? esc(animal) : '') + '</td>' +
          '<td>' + esc(it.name) + (it.tier ? '<div class="dd-log-tier">' + esc(it.tier) + '</div>' : '') + '</td>' +
          '<td class="num">' + esc(plannedText(it)) + '</td>' +
          '<td class="num">' + esc((it.measurement === 'estimated' ? '~' : '') + drugFormatAmount(it.actual) + ' ' + it.amountUnit) +
          (it.override ? ' <span class="lt-badge lt-badge-red" title="' + esc(it.violation) + '">Override</span>' : '') + '</td>' +
          '<td>' + esc(it.route || '') + '</td>' +
          '<td>' + (i === 0 ? esc(operator) : '') + '</td>' +
          '<td class="dd-log-actions">' + (i === 0 ? '<button class="lt-btn lt-btn-ghost lt-btn-icon lt-btn-sm dd-log-del" type="button" data-delete-entry="' +
            esc(e.id) + '" aria-label="Delete entry for ' + esc(e.animalId) + '" title="Delete entry">✕</button>' : '') + '</td></tr>';
        if (it.override) {
          html += '<tr class="is-bad dd-log-violation"><td></td><td colspan="7">' + esc(it.violation) + '</td></tr>';
        }
      });
      if (e.override && e.overrideReason) {
        html += '<tr class="is-bad dd-log-reason"><td></td><td colspan="7"><strong>Override reason:</strong> ' + esc(e.overrideReason) + '</td></tr>';
      }
    });
    $('dd-log-body').innerHTML = html;
  }

  function onLogClick(e) {
    var btn = e.target.closest('[data-delete-entry]');
    if (!btn) return;
    var id = btn.getAttribute('data-delete-entry');
    var idx = -1;
    state.log.forEach(function (x, i) { if (x.id === id) idx = i; });
    if (idx === -1) return;
    var removed = state.log.splice(idx, 1)[0];
    saveLog();
    renderDose();
    labtoolsToast('Deleted the entry for ' + removed.animalId, {
      tone: 'info',
      action: {
        label: 'Undo',
        onAction: function () {
          state.log.splice(Math.min(idx, state.log.length), 0, removed);
          saveLog();
          renderDose();
        },
      },
    });
  }

  function onExportLog() {
    var f = effectiveFilter();
    exportLog(drugFilterLog(state.log, f), filterName(f));
  }

  function onClearLog() {
    var f = effectiveFilter();
    var entries = drugFilterLog(state.log, f);
    if (!entries.length) return;
    var name = filterName(f);
    var scope = name ? 'for “' + name + '”' : 'for all protocols';
    var unexported = drugCountUnexported(entries);
    var gate = unexported
      ? exportGuard('Clear the log ' + scope + '?', plural(unexported, 'entry') + ' ' + (unexported === 1 ? 'has' : 'have') +
        ' not been exported. Locked protocols stay locked.', 'Clear')
      : labtoolsConfirmDialog({
        title: 'Clear the log ' + scope + '?',
        message: plural(entries.length, 'entry') + ' will be removed from this browser. Locked protocols stay locked.',
        confirmText: 'Clear log', danger: true,
      }).then(function (ok) { return ok ? 'discard' : null; });
    gate.then(function (choice) {
      if (!choice) return null;
      return (choice === 'export' ? exportLog(entries, name) : Promise.resolve(true)).then(function (done) {
        if (!done) return;
        var ids = {};
        entries.forEach(function (x) { ids[x.id] = true; });
        state.log = state.log.filter(function (x) { return !ids[x.id]; });
        saveLog();
        renderDose();
        labtoolsToast('Cleared ' + plural(entries.length, 'entry'), { tone: 'success' });
      });
    });
  }

  // ─── Session (autosave) ─────────────────────────────────────────────────────

  function getSession() {
    if (isInitialState() && !state.op.operatorName && !state.op.operatorId) return null;
    return {
      draft: state.draft,
      expanded: state.expanded,
      expandDefault: state.expandDefault,
      view: tabs ? tabs.current() : 'protocol',
      weightUnit: state.op.weightUnit,
      ageUnit: state.op.ageUnit,
      operatorName: state.op.operatorName,
      operatorId: state.op.operatorId,
      logFilter: state.logFilter,
    };
  }

  function applySession(s) {
    if (!s || typeof s !== 'object') return;
    if (s.draft) {
      state.expanded = s.expanded && typeof s.expanded === 'object' ? s.expanded : {};
      state.expandDefault = s.expandDefault !== false;
      loadDraft(s.draft, { keepExpanded: true });
    }
    state.op = blankOp({
      weightUnit: s.weightUnit === 'kg' ? 'kg' : 'g',
      ageUnit: DRUG_AGE_UNITS[s.ageUnit] ? s.ageUnit : '',
      operatorName: typeof s.operatorName === 'string' ? s.operatorName : '',
      operatorId: typeof s.operatorId === 'string' ? s.operatorId : '',
    });
    $('dd-operator-name').value = state.op.operatorName;
    $('dd-operator-id').value = state.op.operatorId;
    state.logFilter = typeof s.logFilter === 'string' ? s.logFilter : '';
    if (s.view === 'dose' && drugValidateProtocol(state.draft).ok) {
      tabs.select('dose', { force: true });
      renderDose();
    }
  }

  function resetAll() {
    state.op = blankOp();
    ['dd-animal-id', 'dd-weight', 'dd-age', 'dd-operator-name', 'dd-operator-id'].forEach(function (id) { $(id).value = ''; });
    state.logFilter = '';
    loadDraft(drugBlankProtocol(), { expand: true });
    tabs.select('protocol', { force: true });
    if (saver) saver.clear();
  }

  function onStartOver() {
    var gate = draftHasData() || opHasData()
      ? labtoolsConfirmDialog({
        title: 'Reset the editor?',
        message: 'This clears the protocol editor and the animal fields. Your saved library and the log are kept.',
        confirmText: 'Reset', danger: true,
      })
      : Promise.resolve(true);
    gate.then(function (ok) {
      if (!ok) return;
      var notice = document.querySelector('#main .lt-restore');
      if (notice && notice.parentNode) notice.parentNode.removeChild(notice);
      resetAll();
      ensureAck();
    });
  }

  // ─── Workbench ──────────────────────────────────────────────────────────────

  function serializeForWorkbench() {
    if (!draftHasData()) return null;
    var p = drugRealizeDefaults(state.draft);
    if (!p.name) throw new Error('give the protocol a name first');
    if (!p.drugs.length) throw new Error('add at least one drug first');
    realizeDraft();
    return p;
  }

  function applyFromWorkbench(data) {
    return importProtocols([data], { skipConfirm: true, source: 'Workbench' }).then(function (ok) {
      if (!ok) throw new Error('the protocol was not imported');
    });
  }

  // ─── Init ───────────────────────────────────────────────────────────────────

  function fillDatalists() {
    $('dd-route-list').innerHTML = DRUG_ROUTES.map(function (r) {
      return '<option value="' + esc(r.code) + '">' + esc(r.label) + '</option>';
    }).join('');
    $('dd-unit-list').innerHTML = DRUG_AMOUNT_UNITS.map(function (u) { return '<option value="' + esc(u) + '"></option>'; }).join('');
  }

  function bindDetails() {
    function bind(id, key) {
      $(id).addEventListener('input', function (e) { state.draft[key] = e.target.value; onDraftChange(); });
    }
    bind('dd-name', 'name');
    bind('dd-iacuc', 'iacucId');
    bind('dd-notes', 'notes');
    bind('dd-tolerance', 'tolerancePct');
    $('dd-name').addEventListener('blur', function () { if (String(state.draft.name).trim()) paintValidation(); });
  }

  function init() {
    loadStorage();
    fillDatalists();

    modeSeg = labtoolsSegmented('#dd-mode', {
      value: DRUG_DEFAULTS.mode,
      onChange: function (v) { if (locked()) return; state.draft.mode = v; $('dd-mode').classList.remove('dd-is-default'); onDraftChange(); },
    });
    weightSeg = labtoolsSegmented('#dd-weight-unit', {
      value: DRUG_DEFAULTS.entryWeightUnit,
      onChange: function (v) { state.op.weightUnit = v; renderDose(); scheduleSave(); },
    });
    ageSeg = labtoolsSegmented('#dd-age-unit', {
      value: DRUG_DEFAULTS.tierUnit.age,
      onChange: function (v) { state.op.ageUnit = v; renderDose(); scheduleSave(); },
    });

    rows = labtoolsEditableRows('#dd-drug-body', {
      columns: [{
        key: 'card', label: 'Drug', type: 'custom', span: 'full',
        render: function (row) { return renderCard(row); },
        update: updateCard,
        sync: syncCard,
      }],
      rows: state.draft.drugs,
      rowId: 'id',
      minRows: 1,
      blankRow: drugBlankDrug,
      removeLabel: 'Remove',
      rowLabel: function (i, row) { return 'Drug ' + (i + 1) + (row && row.name ? ' (' + row.name + ')' : ''); },
      onChange: function (list, change) {
        if (restoring && change.type === 'set') return;
        state.draft.drugs = list;
        if (change.type === 'add' && change.id) state.expanded[change.id] = true;
        onDraftChange();
      },
    });
    state.draft.drugs = rows.getRows();

    tabs = labtoolsTabs('#dd-flow', {
      canLeave: function (from, to) {
        if (from === 'protocol' && to === 'dose') {
          if (!requireValid('dosing')) return false;
          realizeDraft();
        }
        return true;
      },
      onChange: function (id) {
        if (id === 'dose') renderDose();
        // Start each step at its top (the Continue button sits at the bottom of Step 1).
        var nav = $('dd-flow');
        if (nav.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
        scheduleSave();
      },
    });

    bindDetails();
    $('dd-drug-body').addEventListener('click', onCardAction);
    $('dd-drug-body').addEventListener('focusout', function (e) {
      var tr = e.target.closest && e.target.closest('tr[data-row-id]');
      if (tr) setTimeout(function () { if (!tr.contains(document.activeElement)) rows.updateRow(tr.getAttribute('data-row-id'), {}); }, 0);
    });
    $('dd-add-drug').addEventListener('click', function () {
      var id = rows.add();
      state.expanded[id] = true;
      rows.updateRow(id, {});
      var inp = $('dd-drug-body').querySelector('tr[data-row-id="' + id + '"] [data-field="name"]');
      if (inp) inp.focus();
    });
    $('dd-toggle-all').addEventListener('click', function () {
      var ids = rows.getRowIds();
      var open = !ids.some(isExpanded);
      ids.forEach(function (id) { state.expanded[id] = open; rows.updateRow(id, {}); });
      refreshToggleAll();
      scheduleSave();
    });
    $('dd-continue').addEventListener('click', function () { tabs.select('dose'); });
    $('dd-back').addEventListener('click', function () { tabs.select('protocol'); });

    $('dd-protocol-select').addEventListener('change', onLibrarySelect);
    $('dd-new-btn').addEventListener('click', onNew);
    $('dd-save-btn').addEventListener('click', onSave);
    $('dd-save-as-btn').addEventListener('click', onSaveAs);
    $('dd-copy-btn').addEventListener('click', onCopy);
    $('dd-revert-btn').addEventListener('click', onRevert);
    $('dd-delete-btn').addEventListener('click', onDelete);
    $('dd-open-file-btn').addEventListener('click', onOpenFile);
    $('dd-file-input').addEventListener('change', function (e) { importFile(e.target.files && e.target.files[0]); });
    $('dd-export-file-btn').addEventListener('click', onExportFile);
    $('dd-start-over').addEventListener('click', onStartOver);
    document.addEventListener('click', onFolderAction);

    // Step 2
    $('dd-animal-id').addEventListener('input', function (e) { state.op.animalId = e.target.value; renderDose(); });
    $('dd-weight').addEventListener('input', function (e) { state.op.weight = e.target.value; renderDose(); });
    $('dd-age').addEventListener('input', function (e) { state.op.age = e.target.value; renderDose(); });
    $('dd-operator-name').addEventListener('input', function (e) { state.op.operatorName = e.target.value; scheduleSave(); });
    $('dd-operator-id').addEventListener('input', function (e) { state.op.operatorId = e.target.value; scheduleSave(); });
    $('dd-dose-list').addEventListener('input', onDoseInput);
    $('dd-dose-list').addEventListener('change', function (e) { if (e.target.hasAttribute('data-q-unit')) onDoseInput(e); });
    $('dd-save-entry').addEventListener('click', onSaveEntry);
    $('dd-next-animal').addEventListener('click', function () { nextAnimal(); });
    $('dd-save-from-dose').addEventListener('click', function () {
      (record() ? onSave() : onSaveAs()).then(function () { renderDose(); });
    });
    $('dd-log-body').addEventListener('click', onLogClick);
    $('dd-log-filter').addEventListener('change', function (e) { state.logFilter = e.target.value; renderLog(); scheduleSave(); });
    $('dd-export-log').addEventListener('click', onExportLog);
    $('dd-clear-log').addEventListener('click', onClearLog);
    labtoolsCopyButton('#dd-copy-log', function () { return drugFormatEntriesNotebook(drugFilterLog(state.log, effectiveFilter())); });
    labtoolsEnterAdvances('#dd-animal-card');

    setDetailsFromDraft();
    refreshProtocolUi();
    renderLog();
    renderFolders();

    saver = labtoolsAutosave({ key: K.session, getState: getSession, applyState: applySession });
  }

  /** After the acknowledgement: restore the previous session (D-22 order). */
  function restoreSession() {
    restoring = true;
    var r = saver.restore();
    restoring = false;
    if (r.restored && !isInitialState()) {
      labtoolsRestoreNotice($('main'), {
        savedAt: r.savedAt,
        message: 'Restored your previous session.',
        onStartFresh: function () { resetAll(); },
      });
    }
    refreshProtocolUi();
    // TODO(demo): the shared Demo button (planned for every tool) loads a demo protocol here.
  }

  labtoolsRegisterToolTypes('drug-dosage', ['dose-protocol'], ['dose-protocol']);

  init();

  labtoolsWireWorkbench({
    tool: TOOL,
    saveButton: '#wb-save-btn',
    loadButton: '#wb-load-btn',
    serialize: serializeForWorkbench,
    suggestLabel: function () { return String(state.draft.name || '').trim() || 'Dose protocol'; },
    metadata: function (p) { return { drugCount: p.drugs.length, mode: p.mode, fingerprint: drugFingerprint(p) }; },
    apply: applyFromWorkbench,
    hasData: hasUnsavedWork,
  });

  labtoolsRegisterTestHooks(TOOL, {
    serialize: serializeForWorkbench,
    apply: applyFromWorkbench,
    state: function () {
      var ev = evaluate();
      var rec = record();
      return {
        protocolName: state.draft.name,
        protocolId: state.draft.id,
        mode: drugEffectiveProtocol(state.draft).mode,
        drugCount: drugRealizeDefaults(state.draft).drugs.length,
        saved: !!rec,
        dirty: isDirty(),
        locked: locked(),
        libraryCount: state.library.length,
        logCount: state.log.length,
        unexported: drugCountUnexported(state.log),
        view: tabs.current(),
        canSave: ev.canSave,
        needsOverride: ev.needsOverride,
        issues: ev.issues,
      };
    },
    // Additive, test-only hooks.
    library: function () { return clone(state.library); },
    log: function () { return clone(state.log); },
    csv: function () { return drugBuildLogCsv(drugFilterLog(state.log, effectiveFilter())); },
  });

  ensureAck().then(function (ok) { if (ok) restoreSession(); });
})();
