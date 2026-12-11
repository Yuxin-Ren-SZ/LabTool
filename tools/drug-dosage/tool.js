/**
 * Drug Dosage Calculator — page wiring (tool.js)
 * ==============================================
 * Pure logic lives in drug-core.js.
 *
 * STRICT D-15 SAFETY GATE:
 *   Returns immediately unless running on localhost / 127.0.0.1 / ::1 / file://
 *   with `?review=1`. On all other loads, only the "Paused for safety review"
 *   panel renders and no dosing UI is mounted or initialised.
 *
 * Contracts preserved:
 *   - localStorage keys:
 *       labtools:drug-dosage:user-protocols:v1
 *       labtools:drug-dosage:operation-entries:v1
 *       labtools:drug-dosage:last-selected-protocol:v1
 *   - protocol-config.js global format (window.DRUG_DOSAGE_PROTOCOL_CONFIG)
 *   - 20-column log CSV order and drug-dosage-log-<slug>.csv / drug-dosage-protocols.js filenames
 */
(function () {
  'use strict';

  // D-15: Hard safety gate — do not mount or initialise unless explicitly in local review mode.
  if (typeof drugIsReviewAllowed !== 'function' || !drugIsReviewAllowed(window.location)) {
    return;
  }

  var CONFIG_PATH = window.DRUG_DOSAGE_PROTOCOL_CONFIG_PATH || DRUG_DEFAULT_CONFIG_PATH;
  function $(id) { return document.getElementById(id); }

  var state = {
    builtInProtocols: [],
    userProtocols: [],
    operationEntries: [],
    selectedProtocolId: '__draft__',
    draftMeta: { id: '', name: '', iacucProtocolId: '', notes: '' },
    operation: {
      animalId: '',
      animalWeight: '',
      animalWeightUnit: 'g',
      operatorName: '',
      operatorId: '',
      actualAmounts: {},
    },
    showAllErrors: false,
    touchedRows: {},
    touchedName: false,
    resultsSignature: '',
  };

  var rows = null;
  var tabs = null;
  var weightUnitControl = null;

  // ── Storage helpers (preserving exact v1 keys & formats) ──────────────────

  function readLastSelectedId() {
    try {
      var raw = window.localStorage.getItem(DRUG_LAST_SELECTED_KEY);
      if (!raw) return '';
      if (raw.charAt(0) === '"') {
        var parsed = labtoolsSafeJsonParse(raw, '');
        return typeof parsed === 'string' ? parsed : '';
      }
      return raw;
    } catch (_) {
      return '';
    }
  }

  function writeLastSelectedId(id) {
    try {
      if (id && id !== '__draft__') window.localStorage.setItem(DRUG_LAST_SELECTED_KEY, String(id));
      else window.localStorage.removeItem(DRUG_LAST_SELECTED_KEY);
    } catch (_) { /* private mode / blocked */ }
  }

  function loadUserProtocols() {
    var raw = labtoolsStore.get(DRUG_STORAGE_KEY, []);
    return drugSanitizeProtocolList(raw, 'user');
  }

  function persistUserProtocols() {
    var normalized = state.userProtocols.map(drugNormalizeProtocol);
    return labtoolsStore.set(DRUG_STORAGE_KEY, normalized);
  }

  function loadOperationEntries() {
    var raw = labtoolsStore.get(DRUG_ENTRY_STORAGE_KEY, []);
    return (Array.isArray(raw) ? raw : []).map(drugSanitizeEntry).filter(Boolean);
  }

  function persistOperationEntries() {
    if (!state.operationEntries.length) {
      labtoolsStore.remove(DRUG_ENTRY_STORAGE_KEY);
      return true;
    }
    return labtoolsStore.set(DRUG_ENTRY_STORAGE_KEY, state.operationEntries);
  }

  // ── Protocol state helpers ────────────────────────────────────────────────

  function blankDrug() {
    return {
      id: '',
      name: '',
      administrationRoute: '',
      controlledSubstance: false,
      minDose: '',
      exactDose: '',
      maxDose: '',
      amountUnit: 'mg',
      weightUnit: 'g',
      _customUnit: false,
      notes: '',
    };
  }

  function allProtocols() {
    return state.builtInProtocols.concat(state.userProtocols);
  }

  function findProtocolById(id) {
    if (!id || id === '__draft__') return null;
    var list = allProtocols();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function selectedSourceProtocol() {
    return findProtocolById(state.selectedProtocolId);
  }

  function currentDraftProtocol() {
    return {
      id: state.draftMeta.id || '',
      name: state.draftMeta.name || '',
      iacucProtocolId: state.draftMeta.iacucProtocolId || '',
      notes: state.draftMeta.notes || '',
      drugs: rows ? rows.getRows() : [],
    };
  }

  function describeOrigin(protocol) {
    if (!protocol) return 'Unsaved draft';
    if (protocol._origin === 'builtin') return 'Built-in (protocol-config.js)';
    return 'Saved in this browser';
  }

  function draftDrugsFromProtocol(protocol) {
    var sanitized = drugSanitizeProtocol(protocol, 'editor', 0);
    if (!sanitized || !sanitized.drugs.length) return [blankDrug()];
    return sanitized.drugs.map(function (d) {
      var isCustom = DRUG_BUILTIN_AMOUNT_UNITS.indexOf(d.amountUnit) === -1;
      return {
        id: d.id || '',
        name: d.name || '',
        administrationRoute: d.administrationRoute || '',
        controlledSubstance: !!d.controlledSubstance,
        minDose: d.minDose === '' ? '' : d.minDose,
        exactDose: d.exactDose === '' ? '' : d.exactDose,
        maxDose: d.maxDose === '' ? '' : d.maxDose,
        amountUnit: d.amountUnit || 'mg',
        weightUnit: d.weightUnit || 'g',
        _customUnit: isCustom,
        notes: d.notes || '',
      };
    });
  }

  function loadDraftFromProtocol(protocol, selectedId) {
    state.selectedProtocolId = selectedId || '__draft__';
    state.draftMeta = protocol
      ? {
        id: protocol.id || '',
        name: protocol.name || '',
        iacucProtocolId: protocol.iacucProtocolId || '',
        notes: protocol.notes || '',
      }
      : { id: '', name: '', iacucProtocolId: '', notes: '' };
    state.touchedRows = {};
    state.touchedName = false;
    state.showAllErrors = false;
    $('protocolName').value = state.draftMeta.name;
    $('iacucProtocolId').value = state.draftMeta.iacucProtocolId;
    $('protocolNotes').value = state.draftMeta.notes;
    rows.setRows(protocol ? draftDrugsFromProtocol(protocol) : [blankDrug()]);
  }

  // ── Editable drug rows (labtools-rows.js) ─────────────────────────────────

  function unitOptionsHtml(selected) {
    var html = DRUG_BUILTIN_AMOUNT_UNITS.map(function (u) {
      return '<option value="' + labtoolsEscapeHtml(u) + '"' + (selected === u ? ' selected' : '') + '>' + labtoolsEscapeHtml(u) + '</option>';
    }).join('');
    return html + '<option value="__custom__"' + (selected === '__custom__' ? ' selected' : '') + '>Custom</option>';
  }

  var DRUG_COLUMNS = [
    { key: 'name', label: 'Drug', type: 'text', placeholder: 'e.g. Buprenorphine', span: 'full', maxlength: 140 },
    { key: 'administrationRoute', label: 'Route', type: 'text', placeholder: 'IP, SC, PO', width: '6.5rem', maxlength: 40 },
    { key: 'controlledSubstance', label: 'Controlled', type: 'checkbox', checkLabel: 'Yes', width: '5.5rem' },
    { key: 'minDose', label: 'Min', type: 'number', align: 'end', placeholder: 'opt', width: '5.5rem' },
    { key: 'exactDose', label: 'Exact', type: 'number', align: 'end', placeholder: 'opt', width: '5.5rem' },
    { key: 'maxDose', label: 'Max', type: 'number', align: 'end', placeholder: 'opt', width: '5.5rem' },
    {
      key: 'unit',
      label: 'Unit',
      type: 'custom',
      span: 'full',
      width: '10.5rem',
      render: function (row, ctx) {
        var isCustom = !!row._customUnit || (row.amountUnit !== '' && DRUG_BUILTIN_AMOUNT_UNITS.indexOf(row.amountUnit) === -1);
        var selVal = isCustom ? '__custom__' : (row.amountUnit || 'mg');
        var customVal = isCustom ? (row.amountUnit || '') : '';
        var wOpts = DRUG_WEIGHT_UNITS.map(function (w) {
          return '<option value="' + w + '"' + (row.weightUnit === w ? ' selected' : '') + '>' + w + '</option>';
        }).join('');
        return '<div class="dd-unit-stack">' +
          '<div class="dd-unit-inline">' +
            '<select class="lt-select lt-rows-input" data-field="amountUnitSelect" aria-label="Amount unit, ' + ctx.esc(ctx.rowLabel) + '">' +
              unitOptionsHtml(selVal) +
            '</select>' +
            '<span class="dd-unit-sep" aria-hidden="true">/</span>' +
            '<select class="lt-select lt-rows-input" data-field="weightUnit" aria-label="Weight unit, ' + ctx.esc(ctx.rowLabel) + '">' +
              wOpts +
            '</select>' +
          '</div>' +
          '<input class="lt-input lt-rows-input" type="text" data-field="amountUnitCustom" placeholder="Custom unit" autocomplete="off" aria-label="Custom amount unit, ' +
            ctx.esc(ctx.rowLabel) + '" value="' + ctx.esc(customVal) + '"' + (isCustom ? '' : ' hidden') + ' />' +
        '</div>';
      },
      relabel: function (cell, ctx) {
        var sel = cell.querySelector('[data-field="amountUnitSelect"]');
        var wSel = cell.querySelector('[data-field="weightUnit"]');
        var customInput = cell.querySelector('[data-field="amountUnitCustom"]');
        if (sel) sel.setAttribute('aria-label', 'Amount unit, ' + ctx.rowLabel);
        if (wSel) wSel.setAttribute('aria-label', 'Weight unit, ' + ctx.rowLabel);
        if (customInput) customInput.setAttribute('aria-label', 'Custom amount unit, ' + ctx.rowLabel);
      },
      update: function (row, field, raw) {
        if (field === 'amountUnitSelect') {
          if (raw === '__custom__') {
            row._customUnit = true;
            if (DRUG_BUILTIN_AMOUNT_UNITS.indexOf(row.amountUnit) !== -1) row.amountUnit = '';
          } else {
            row._customUnit = false;
            row.amountUnit = String(raw);
          }
        } else if (field === 'amountUnitCustom') {
          row._customUnit = true;
          row.amountUnit = String(raw).trim();
        } else if (field === 'weightUnit') {
          row.weightUnit = DRUG_WEIGHT_UNITS.indexOf(raw) !== -1 ? raw : 'g';
        }
      },
      sync: function (cell, row) {
        var isCustom = !!row._customUnit || (row.amountUnit !== '' && DRUG_BUILTIN_AMOUNT_UNITS.indexOf(row.amountUnit) === -1);
        var sel = cell.querySelector('[data-field="amountUnitSelect"]');
        var wSel = cell.querySelector('[data-field="weightUnit"]');
        var customInput = cell.querySelector('[data-field="amountUnitCustom"]');
        var targetSel = isCustom ? '__custom__' : (row.amountUnit || 'mg');
        if (sel && sel.value !== targetSel) sel.value = targetSel;
        if (wSel && wSel.value !== (row.weightUnit || 'g')) wSel.value = row.weightUnit || 'g';
        if (customInput) {
          var wasHidden = customInput.hidden;
          customInput.hidden = !isCustom;
          var targetVal = isCustom ? (row.amountUnit || '') : '';
          if (customInput !== document.activeElement && customInput.value !== targetVal) {
            customInput.value = targetVal;
          }
          if (wasHidden && isCustom && document.activeElement === sel) {
            customInput.focus();
          }
        }
      },
    },
    { key: 'notes', label: 'Notes', type: 'text', placeholder: 'Optional notes', span: 'full', maxlength: 200 },
  ];

  function onRowsChange(list, change) {
    if (change.type === 'input') {
      state.touchedRows[change.id] = true;
    }
    if (change.type === 'remove' && change.row) {
      delete state.operation.actualAmounts[change.id];
      var removed = change.row;
      var at = change.index;
      var replacedId = change.replacedId || null;
      if (!drugIsRowBlank(removed)) {
        labtoolsToast('Deleted drug' + (removed.name ? ' (' + removed.name + ')' : ''), {
          action: {
            label: 'Undo',
            onAction: function () {
              if (replacedId && rows.indexOf(replacedId) !== -1) {
                rows.updateRow(replacedId, removed);
                refreshAll();
              } else {
                rows.add(removed, at);
              }
            },
          },
        });
      }
    }
    refreshAll();
  }

  // ── Rendering (in-place, zero focus loss) ─────────────────────────────────

  function pruneActualAmounts() {
    var valid = {};
    (rows ? rows.getRowIds() : []).forEach(function (id) { valid[id] = true; });
    Object.keys(state.operation.actualAmounts).forEach(function (id) {
      if (!valid[id]) delete state.operation.actualAmounts[id];
    });
  }

  function renderProtocolLibrary(draft, saved, isDirty) {
    var sel = $('protocol-select');
    var list = allProtocols();
    var html = '<option value="">' + (list.length ? 'Choose a saved or built-in protocol…' : 'No saved protocols yet') + '</option>';
    if (state.builtInProtocols.length) {
      html += '<optgroup label="Built-in protocols">' + state.builtInProtocols.map(function (p) {
        return '<option value="' + labtoolsEscapeHtml(p.id) + '">' + labtoolsEscapeHtml(p.name || 'Untitled') +
          ' · ' + p.drugs.length + ' drug' + (p.drugs.length === 1 ? '' : 's') + '</option>';
      }).join('') + '</optgroup>';
    }
    if (state.userProtocols.length) {
      html += '<optgroup label="Saved in this browser">' + state.userProtocols.map(function (p) {
        return '<option value="' + labtoolsEscapeHtml(p.id) + '">' + labtoolsEscapeHtml(p.name || 'Untitled') +
          ' · ' + p.drugs.length + ' drug' + (p.drugs.length === 1 ? '' : 's') + '</option>';
      }).join('') + '</optgroup>';
    }
    if (sel.innerHTML !== html) sel.innerHTML = html;
    sel.disabled = !list.length;
    sel.value = saved ? saved.id : '';

    var badge = $('dd-source-badge');
    if (!saved) {
      badge.className = 'lt-badge lt-badge-default';
      badge.textContent = 'Unsaved draft';
    } else if (isDirty) {
      badge.className = 'lt-badge lt-badge-yellow';
      badge.textContent = 'Unsaved edits';
    } else if (saved._origin === 'builtin') {
      badge.className = 'lt-badge lt-badge-blue';
      badge.textContent = 'Built-in protocol';
    } else {
      badge.className = 'lt-badge lt-badge-green';
      badge.textContent = 'Saved in browser';
    }

    var saveBtn = $('save-protocol-btn');
    var saveAsNewBtn = $('save-as-new-btn');
    var revertBtn = $('revert-protocol-btn');
    var delBtn = $('delete-protocol-btn');
    var isUser = !!(saved && saved._origin === 'user');
    var isBuiltin = !!(saved && saved._origin === 'builtin');

    saveBtn.textContent = isUser ? (isDirty ? 'Save changes' : 'Update saved') : 'Save protocol';
    saveAsNewBtn.hidden = !saved;
    revertBtn.hidden = !(saved && isDirty);
    delBtn.disabled = !isUser;

    var dirtyNotice = $('dd-dirty-notice');
    if (saved && isDirty) {
      $('dd-dirty-text').textContent = isBuiltin
        ? 'You modified a built-in protocol ("' + saved.name + '"). Save as a new browser protocol before logging entries.'
        : 'You have unsaved edits to "' + saved.name + '". Save changes or save as a new protocol before logging entries.';
      dirtyNotice.hidden = false;
    } else {
      dirtyNotice.hidden = true;
    }

    $('protocol-select-note').textContent = list.length
      ? (saved ? 'Loaded: ' + saved.name + ' (' + describeOrigin(saved) + ').' : list.length + ' protocol' + (list.length === 1 ? '' : 's') + ' available.')
      : 'No saved protocols yet. Fill in the fields below and click Save protocol.';
  }

  function renderStep1Validation(protoEval) {
    var nameField = $('dd-field-name');
    var showNameErr = protoEval.protocolNameError && (state.showAllErrors || state.touchedName);
    nameField.classList.toggle('is-invalid', !!showNameErr);
    nameField.querySelector('.lt-field-msg').textContent = showNameErr ? 'Enter a protocol name.' : '';

    rows.clearCellStates();
    var ids = rows.getRowIds();
    protoEval.rowStates.forEach(function (rs, i) {
      if (rs.blank) return;
      var id = ids[i];
      var showRow = state.showAllErrors || !!state.touchedRows[id];
      ['name', 'minDose', 'exactDose', 'maxDose', 'unit'].forEach(function (field) {
        if (!rs.errors[field]) return;
        // Always show ordering errors immediately when two bounds conflict; gentle for empty fields.
        var isOrderingOrInvalid = rs.messages[field] && rs.messages[field] !== 'Required' && rs.messages[field] !== 'Enter a dose';
        if (showRow || isOrderingOrInvalid) {
          rows.setCellState(id, field, 'invalid', rs.messages[field] || '');
        }
      });
    });

    var alertEl = $('setup-status');
    if (state.showAllErrors && !protoEval.ok) {
      alertEl.textContent = protoEval.issues[0];
      alertEl.hidden = false;
    } else {
      alertEl.hidden = true;
    }
    if (protoEval.ok) state.showAllErrors = false;

    var count = protoEval.activeRows.length;
    $('dd-drug-summary').textContent = count
      ? count + ' drug' + (count === 1 ? '' : 's') + (protoEval.ok ? ' · ready to calculate doses' : ' · fix highlighted fields to continue')
      : 'Add at least one drug row to calculate doses.';

    if (tabs) tabs.setDone('protocol', protoEval.ok);
  }

  function renderStep2Header(draft, saved, isDirty) {
    $('dd-op-proto-name').textContent = draft.name || 'Untitled draft';
    var iacucBadge = $('dd-op-iacuc');
    if (draft.iacucProtocolId) {
      iacucBadge.textContent = 'IACUC ' + draft.iacucProtocolId;
      iacucBadge.hidden = false;
    } else {
      iacucBadge.hidden = true;
    }
    var srcBadge = $('dd-op-source');
    if (!saved) {
      srcBadge.className = 'lt-badge lt-badge-yellow';
      srcBadge.textContent = 'Unsaved draft';
    } else if (isDirty) {
      srcBadge.className = 'lt-badge lt-badge-yellow';
      srcBadge.textContent = 'Unsaved edits';
    } else if (saved._origin === 'builtin') {
      srcBadge.className = 'lt-badge lt-badge-blue';
      srcBadge.textContent = 'Built-in';
    } else {
      srcBadge.className = 'lt-badge lt-badge-green';
      srcBadge.textContent = 'Saved protocol';
    }
  }

  function renderWeightEquiv(evalRes) {
    var el = $('dd-weight-equiv');
    var field = $('dd-field-weight');
    var raw = String(state.operation.animalWeight === undefined || state.operation.animalWeight === null ? '' : state.operation.animalWeight).trim();
    if (!raw) {
      field.classList.remove('is-invalid');
      field.querySelector('.lt-field-msg').textContent = '';
      el.textContent = 'Enter a positive weight to calculate doses.';
      return;
    }
    if (!evalRes.weightValid) {
      field.classList.add('is-invalid');
      field.querySelector('.lt-field-msg').textContent = 'Enter a weight greater than 0.';
      el.textContent = '—';
      return;
    }
    field.classList.remove('is-invalid');
    field.querySelector('.lt-field-msg').textContent = '';
    el.textContent = drugFormatAmount(evalRes.weightInGrams) + ' g = ' + drugFormatAmount(evalRes.weightInKg) + ' kg';
  }

  function buildResultsSignature(evalRes) {
    if (!evalRes.canCalculate) return 'none:' + (evalRes.protocolEvaluation.ok ? 'w' : 'p');
    return evalRes.resultRows.map(function (r) {
      return [
        r.rowId, r.drug.name, r.drug.administrationRoute, r.drug.controlledSubstance,
        r.drug.amountUnit, r.drug.weightUnit, r.drug.notes,
        r.minAmount, r.exactAmount, r.maxAmount,
        r.drug.minDose, r.drug.exactDose, r.drug.maxDose,
      ].join('|');
    }).join('\n');
  }

  function buildDrugCardHtml(row) {
    var d = row.drug;
    var basisParts = [];
    if (d.minDose !== '') basisParts.push('min ' + drugFormatAmount(d.minDose));
    if (d.exactDose !== '') basisParts.push('exact ' + drugFormatAmount(d.exactDose));
    if (d.maxDose !== '') basisParts.push('max ' + drugFormatAmount(d.maxDose));
    var basis = basisParts.join(' · ') + ' ' + d.amountUnit + '/' + d.weightUnit;

    var blocks = '';
    if (row.minAmount !== '') {
      blocks += '<div class="lt-stat"><div class="lt-stat-label">Min</div>' +
        '<div class="dd-dose-value">' + labtoolsEscapeHtml(drugFormatAmount(row.minAmount)) +
        '<span class="dd-dose-unit">' + labtoolsEscapeHtml(d.amountUnit) + '</span></div>' +
        '<div class="lt-stat-sub">' + labtoolsEscapeHtml(drugFormatAmount(d.minDose) + ' ' + d.amountUnit + '/' + d.weightUnit) + '</div></div>';
    }
    if (row.exactAmount !== '') {
      blocks += '<div class="lt-stat dd-stat-exact"><div class="lt-stat-label">Exact</div>' +
        '<div class="dd-dose-value">' + labtoolsEscapeHtml(drugFormatAmount(row.exactAmount)) +
        '<span class="dd-dose-unit">' + labtoolsEscapeHtml(d.amountUnit) + '</span></div>' +
        '<div class="lt-stat-sub">' + labtoolsEscapeHtml(drugFormatAmount(d.exactDose) + ' ' + d.amountUnit + '/' + d.weightUnit) + '</div></div>';
    }
    if (row.maxAmount !== '') {
      blocks += '<div class="lt-stat"><div class="lt-stat-label">Max cap</div>' +
        '<div class="dd-dose-value">' + labtoolsEscapeHtml(drugFormatAmount(row.maxAmount)) +
        '<span class="dd-dose-unit">' + labtoolsEscapeHtml(d.amountUnit) + '</span></div>' +
        '<div class="lt-stat-sub">' + labtoolsEscapeHtml(drugFormatAmount(d.maxDose) + ' ' + d.amountUnit + '/' + d.weightUnit) + '</div></div>';
    }

    var actualRaw = state.operation.actualAmounts[row.rowId];
    var actualVal = actualRaw === undefined || actualRaw === null ? '' : String(actualRaw);
    var inputId = 'actual-' + row.rowId;

    return '<article class="dd-drug-card" data-result-row="' + labtoolsEscapeHtml(row.rowId) + '">' +
      '<div class="dd-drug-top">' +
        '<h3 class="dd-drug-name">' + labtoolsEscapeHtml(d.name) + '</h3>' +
        '<div class="dd-drug-badges">' +
          '<span class="lt-badge lt-badge-blue">' + labtoolsEscapeHtml(d.amountUnit + '/' + d.weightUnit) + '</span>' +
          (d.administrationRoute ? '<span class="lt-badge lt-badge-default">' + labtoolsEscapeHtml(d.administrationRoute) + '</span>' : '') +
          (d.controlledSubstance ? '<span class="lt-badge lt-badge-red">Controlled</span>' : '') +
        '</div>' +
      '</div>' +
      '<p class="dd-drug-basis">Protocol basis: ' + labtoolsEscapeHtml(basis) + '</p>' +
      '<div class="dd-dose-grid">' + blocks + '</div>' +
      '<div class="dd-actual-bar">' +
        '<div class="lt-field" data-actual-field="' + labtoolsEscapeHtml(row.rowId) + '">' +
          '<label class="lt-label" for="' + labtoolsEscapeHtml(inputId) + '">Actual amount given</label>' +
          '<div class="lt-input-group">' +
            '<input class="lt-input lt-input-float" id="' + labtoolsEscapeHtml(inputId) + '" type="text" inputmode="decimal" autocomplete="off" placeholder="Enter amount given" data-row-id="' + labtoolsEscapeHtml(row.rowId) + '" value="' + labtoolsEscapeHtml(actualVal) + '" />' +
            '<span class="lt-input-addon">' + labtoolsEscapeHtml(d.amountUnit) + '</span>' +
          '</div>' +
          '<p class="lt-field-msg" aria-live="polite"></p>' +
        '</div>' +
        '<div class="dd-actual-feedback" data-actual-feedback="' + labtoolsEscapeHtml(row.rowId) + '" aria-live="polite"></div>' +
      '</div>' +
      (d.notes ? '<p class="dd-drug-notes">' + labtoolsEscapeHtml(d.notes) + '</p>' : '') +
    '</article>';
  }

  function updateCardGuardrail(card, rowId, check) {
    if (!card) return;
    var field = card.querySelector('[data-actual-field]');
    var msgEl = field ? field.querySelector('.lt-field-msg') : null;
    var fbEl = card.querySelector('[data-actual-feedback]');
    var input = card.querySelector('[data-row-id]');

    var isBlocked = !!(check && check.blocked);
    var hasWarn = !!(check && !check.blocked && check.warnings && check.warnings.length);
    var isBelowMin = hasWarn && check.warnings.some(function (w) { return w.code === 'below-min'; });

    card.classList.toggle('is-blocked', isBlocked);
    card.classList.toggle('is-warned', hasWarn);
    if (field) {
      field.classList.toggle('is-invalid', isBlocked);
      field.classList.toggle('is-warning', hasWarn);
    }
    if (input) {
      if (isBlocked) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    if (msgEl) {
      msgEl.textContent = isBlocked
        ? (check.blockCode === 'exceeds-max' ? 'Exceeds maximum dose cap' : 'Enter 0 or greater')
        : (isBelowMin
          ? 'Outside target range — review before logging'
          : (hasWarn ? 'Differs >10% from planned exact dose — review before logging' : ''));
    }
    if (fbEl) {
      if (isBlocked) {
        fbEl.innerHTML = '<div class="lt-alert lt-alert-danger" role="alert">' + labtoolsEscapeHtml(check.blockReason) + '</div>';
      } else if (hasWarn) {
        fbEl.innerHTML = '<div class="lt-alert lt-alert-warn" role="status">' +
          check.warnings.map(function (w) { return labtoolsEscapeHtml(w.message); }).join(' ') + '</div>';
      } else {
        fbEl.innerHTML = '';
      }
    }
  }

  function renderResults(evalRes, forceRebuild) {
    var statusEl = $('operation-status');
    var listEl = $('results-list');

    if (!evalRes.protocolEvaluation.ok) {
      statusEl.className = 'lt-alert lt-alert-danger';
      statusEl.textContent = evalRes.protocolEvaluation.issues[0] || 'Fix protocol errors in Step 1.';
      statusEl.hidden = false;
    } else if (!evalRes.weightValid) {
      statusEl.className = 'lt-alert lt-alert-info';
      statusEl.textContent = 'Enter a positive body weight in g or kg to calculate doses.';
      statusEl.hidden = false;
    } else if (evalRes.hasBlockedActual) {
      statusEl.className = 'lt-alert lt-alert-danger';
      statusEl.textContent = 'One or more actual amounts exceed the maximum dose cap or are invalid. Logging is blocked.';
      statusEl.hidden = false;
    } else {
      statusEl.hidden = true;
    }

    var sig = buildResultsSignature(evalRes);
    if (forceRebuild || sig !== state.resultsSignature) {
      state.resultsSignature = sig;
      if (!evalRes.canCalculate) {
        listEl.innerHTML = '';
      } else {
        listEl.innerHTML = evalRes.resultRows.map(buildDrugCardHtml).join('');
      }
    }

    // Always update guardrails in place (never rebuilding inputs on actual-amount typing).
    if (evalRes.canCalculate) {
      evalRes.resultRows.forEach(function (row) {
        var card = listEl.querySelector('[data-result-row="' + row.rowId.replace(/["\\]/g, '\\$&') + '"]');
        updateCardGuardrail(card, row.rowId, evalRes.actualChecks[row.rowId]);
      });
    }

    $('save-entry-btn').disabled = evalRes.hasBlockedActual || !evalRes.canCalculate;
  }

  function currentScopedEntries(saved, isDirty) {
    if (!saved) return [];
    var key = drugStorageKeyForProtocol(saved);
    return state.operationEntries
      .filter(function (e) { return e.protocolStorageKey === key; })
      .sort(function (a, b) { return String(b.timestamp).localeCompare(String(a.timestamp)); });
  }

  var ICON_TRASH = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M6.5 4.5V3h3v1.5"/>' +
    '<path d="M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6"/></svg>';

  function renderLogSection(evalRes, saved) {
    var auditBox = $('log-save-required');
    var saveBtn = $('save-protocol-from-log-btn');
    var saveNewBtn = $('save-new-from-log-btn');
    var scopeEl = $('dd-log-scope');

    if (evalRes.auditBlocked) {
      auditBox.hidden = false;
      $('log-save-required-title').textContent = evalRes.isDirty
        ? 'Unsaved edits — logging blocked for audit integrity'
        : 'Save protocol before logging';
      $('log-save-required-note').textContent = evalRes.auditBlockReason + ' Your animal weight, ID, and actual-amount inputs will be kept.';
      if (evalRes.isDirty && saved && saved._origin === 'user') {
        saveBtn.textContent = 'Save changes to "' + saved.name + '"';
        saveNewBtn.hidden = false;
      } else {
        saveBtn.textContent = 'Save as new protocol';
        saveNewBtn.hidden = true;
      }
    } else {
      auditBox.hidden = true;
    }

    var entries = evalRes.auditBlocked && !saved ? [] : currentScopedEntries(saved, evalRes.isDirty);
    var canExport = !evalRes.auditBlocked && entries.length > 0;
    $('copy-entries-btn').disabled = !canExport;
    $('export-entries-btn').disabled = !canExport;
    $('clear-entries-btn').disabled = !canExport;

    if (!saved) {
      scopeEl.textContent = 'Save this protocol in this browser to unlock its administration log.';
    } else if (evalRes.isDirty) {
      scopeEl.textContent = 'Showing entries saved under "' + saved.name + '" (unmodified). Save your edits before logging new entries.';
    } else {
      scopeEl.textContent = entries.length + ' entr' + (entries.length === 1 ? 'y' : 'ies') + ' stored locally for "' + saved.name + '".';
    }

    var shell = $('entries-table-shell');
    var emptyEl = $('entries-empty');
    var tbody = $('entries-body');

    if (!entries.length) {
      tbody.innerHTML = '';
      shell.hidden = true;
      emptyEl.hidden = false;
      emptyEl.textContent = saved
        ? 'No saved entries for "' + saved.name + '" yet.'
        : 'Save this protocol in this browser to log administrations.';
      return;
    }

    tbody.innerHTML = entries.map(function (e) {
      var op = drugFormatOperator(e.operatorName, e.operatorId) || '—';
      return '<tr>' +
        '<td>' + labtoolsEscapeHtml(drugFormatTimestamp(e.timestamp)) + '</td>' +
        '<td>' + labtoolsEscapeHtml(e.animalId || '—') + '</td>' +
        '<td class="num">' + labtoolsEscapeHtml(drugFormatEntryWeight(e)) + '</td>' +
        '<td>' + labtoolsEscapeHtml(e.drugName || '—') + '</td>' +
        '<td class="num">' + labtoolsEscapeHtml(drugFormatPlannedAmount(e)) + '</td>' +
        '<td class="num">' + labtoolsEscapeHtml(drugFormatAmount(e.actualAmountGiven) + ' ' + (e.amountUnit || '')) + '</td>' +
        '<td>' + labtoolsEscapeHtml(e.administrationRoute || '—') + '</td>' +
        '<td>' + labtoolsEscapeHtml(op) + '</td>' +
        '<td>' + (e.controlledSubstance ? '<span class="lt-badge lt-badge-red">Yes</span>' : 'No') + '</td>' +
        '<td><button type="button" class="lt-btn lt-btn-ghost lt-btn-icon dd-log-del" data-delete-entry="' +
          labtoolsEscapeHtml(e.id) + '" aria-label="Delete log entry for ' +
          labtoolsEscapeHtml((e.animalId || 'animal') + ' ' + (e.drugName || 'drug')) + '" title="Delete entry">' +
          ICON_TRASH + '</button></td>' +
      '</tr>';
    }).join('');
    shell.hidden = false;
    emptyEl.hidden = true;
  }

  function refreshAll(opts) {
    pruneActualAmounts();
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var evalRes = drugEvaluateOperation(draft, saved, state.operation);
    renderProtocolLibrary(draft, saved, evalRes.isDirty);
    renderStep1Validation(evalRes.protocolEvaluation);
    renderStep2Header(draft, saved, evalRes.isDirty);
    renderWeightEquiv(evalRes);
    renderResults(evalRes, !!(opts && opts.rebuildResults));
    renderLogSection(evalRes, saved);
  }

  function refreshActualOnly() {
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var evalRes = drugEvaluateOperation(draft, saved, state.operation);
    renderResults(evalRes, false);
    renderLogSection(evalRes, saved);
  }

  // ── Step 1 actions ────────────────────────────────────────────────────────

  function focusFirstProtocolError(protoEval) {
    if (protoEval.protocolNameError) { $('protocolName').focus(); return; }
    if (!protoEval.activeRows.length) { rows.focusCell(rows.getRowIds()[0], 'name'); return; }
    var ids = rows.getRowIds();
    var order = ['name', 'minDose', 'exactDose', 'maxDose', 'unit'];
    for (var i = 0; i < protoEval.rowStates.length; i++) {
      var rs = protoEval.rowStates[i];
      if (!rs || rs.blank) continue;
      for (var k = 0; k < order.length; k++) {
        if (rs.errors[order[k]]) {
          rows.focusCell(ids[i], order[k]);
          return;
        }
      }
    }
  }

  function validateStep1OrFocus() {
    var protoEval = drugValidateProtocol(currentDraftProtocol());
    if (protoEval.ok) return true;
    state.showAllErrors = true;
    refreshAll();
    focusFirstProtocolError(protoEval);
    return false;
  }

  function saveProtocol(opts) {
    var o = opts || {};
    var draft = currentDraftProtocol();
    var protoEval = drugValidateProtocol(draft);
    if (!protoEval.ok) {
      state.showAllErrors = true;
      refreshAll();
      if (o.fromLog && tabs) tabs.select('protocol', { force: true });
      focusFirstProtocolError(protoEval);
      labtoolsSetStatus('#protocol-status', protoEval.issues[0], 'danger');
      return false;
    }

    var source = selectedSourceProtocol();
    var updateExisting = !o.asNew && !!(source && source._origin === 'user');
    var id = updateExisting
      ? source.id
      : 'user-' + drugSlug(draft.name || 'protocol') + '-' + Date.now();

    // Preserve actual amounts by index when saving from Step 2.
    var prevActualByIndex = null;
    if (o.preserveOperation) {
      var prevIds = rows.getRowIds();
      var prevRows = rows.getRows();
      prevActualByIndex = [];
      prevRows.forEach(function (d, idx) {
        if (!drugIsRowBlank(d)) {
          prevActualByIndex.push(state.operation.actualAmounts[prevIds[idx]]);
        }
      });
    }

    var normalized = drugNormalizeProtocol(draft);
    normalized.id = id;
    var savedObj = drugSanitizeProtocol(normalized, 'user', state.userProtocols.length);

    var prevProtocols = state.userProtocols.slice();
    if (updateExisting) {
      state.userProtocols = state.userProtocols.map(function (p) { return p.id === id ? savedObj : p; });
    } else {
      state.userProtocols.push(savedObj);
    }

    if (!persistUserProtocols()) {
      state.userProtocols = prevProtocols;
      var failMsg = 'Couldn’t save protocol — browser storage is full or blocked.';
      labtoolsSetStatus('#protocol-status', failMsg, 'danger');
      if (o.fromLog) labtoolsSetStatus('#log-status', failMsg, 'danger');
      labtoolsToast(failMsg, { tone: 'danger' });
      return false;
    }
    writeLastSelectedId(id);
    loadDraftFromProtocol(savedObj, id);

    if (o.preserveOperation && prevActualByIndex) {
      var newIds = rows.getRowIds();
      var remapped = {};
      newIds.forEach(function (rid, idx) {
        if (prevActualByIndex[idx] !== undefined) remapped[rid] = prevActualByIndex[idx];
      });
      state.operation.actualAmounts = remapped;
    } else {
      clearOperationForNewProtocol();
    }

    refreshAll({ rebuildResults: true });
    var msg = updateExisting ? 'Updated "' + savedObj.name + '" in this browser.' : 'Saved "' + savedObj.name + '" in this browser.';
    labtoolsSetStatus('#protocol-status', msg, 'success');
    labtoolsToast(msg, { tone: 'success' });
    if (o.fromLog) labtoolsSetStatus('#log-status', 'Protocol saved. You can now save the dosing entry.', 'success');
    return true;
  }

  function clearOperationForNewProtocol() {
    state.operation.animalId = '';
    state.operation.animalWeight = '';
    state.operation.actualAmounts = {};
    $('animalId').value = '';
    $('animalWeight').value = '';
    state.resultsSignature = '';
  }

  function onProtocolSelect() {
    var id = $('protocol-select').value;
    if (!id) return;
    var target = findProtocolById(id);
    if (!target) return;
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var dirty = saved ? drugIsProtocolDirty(draft, saved) : hasDraftContent(draft);
    var gate = dirty
      ? labtoolsConfirmDialog({
        title: 'Switch protocol?',
        message: 'Your current unsaved edits will be replaced by "' + target.name + '".',
        confirmText: 'Load protocol',
      })
      : Promise.resolve(true);
    gate.then(function (ok) {
      if (!ok) { $('protocol-select').value = saved ? saved.id : ''; return; }
      loadDraftFromProtocol(target, target.id);
      clearOperationForNewProtocol();
      writeLastSelectedId(target.id);
      refreshAll({ rebuildResults: true });
      labtoolsSetStatus('#protocol-status', 'Loaded "' + target.name + '".', 'info');
    });
  }

  function hasDraftContent(draft) {
    return !!String(draft.name || '').trim() ||
      !!String(draft.iacucProtocolId || '').trim() ||
      !!String(draft.notes || '').trim() ||
      (draft.drugs || []).some(function (d) { return !drugIsRowBlank(d); });
  }

  function onNewBlank() {
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var dirty = saved ? drugIsProtocolDirty(draft, saved) : hasDraftContent(draft);
    var gate = dirty
      ? labtoolsConfirmDialog({
        title: 'Start a new blank protocol?',
        message: 'Your current unsaved changes will be cleared. Browser-saved protocols are kept.',
        confirmText: 'Start blank',
        danger: true,
      })
      : Promise.resolve(true);
    gate.then(function (ok) {
      if (!ok) return;
      loadDraftFromProtocol(null, '__draft__');
      clearOperationForNewProtocol();
      writeLastSelectedId('');
      refreshAll({ rebuildResults: true });
      labtoolsSetStatus('#protocol-status', 'Started a new blank draft.', 'info');
      $('protocolName').focus();
    });
  }

  function onRevertProtocol() {
    var saved = selectedSourceProtocol();
    if (!saved) return;
    labtoolsConfirmDialog({
      title: 'Revert unsaved edits?',
      message: 'Restore "' + saved.name + '" to its last saved state?',
      confirmText: 'Revert',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      loadDraftFromProtocol(saved, saved.id);
      refreshAll({ rebuildResults: true });
      labtoolsToast('Reverted edits to "' + saved.name + '"');
    });
  }

  function onDeleteProtocol() {
    var saved = selectedSourceProtocol();
    if (!saved || saved._origin !== 'user') return;
    var key = drugStorageKeyForProtocol(saved);
    var count = state.operationEntries.filter(function (e) { return e.protocolStorageKey === key; }).length;
    var extra = count ? ' Its ' + count + ' logged entr' + (count === 1 ? 'y' : 'ies') + ' will also be removed.' : '';
    labtoolsConfirmDialog({
      title: 'Delete "' + saved.name + '"?',
      message: 'Remove this browser-saved protocol?' + extra,
      confirmText: 'Delete',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      var prevProtocols = state.userProtocols.slice();
      var prevEntries = state.operationEntries.slice();
      state.userProtocols = state.userProtocols.filter(function (p) { return p.id !== saved.id; });
      state.operationEntries = state.operationEntries.filter(function (e) { return e.protocolStorageKey !== key; });
      if (!persistUserProtocols() || !persistOperationEntries()) {
        state.userProtocols = prevProtocols;
        state.operationEntries = prevEntries;
        persistUserProtocols();
        var failMsg = 'Couldn’t update browser storage — storage may be full or blocked.';
        labtoolsSetStatus('#protocol-status', failMsg, 'danger');
        labtoolsToast(failMsg, { tone: 'danger' });
        return;
      }
      loadDraftFromProtocol(null, '__draft__');
      clearOperationForNewProtocol();
      writeLastSelectedId('');
      refreshAll({ rebuildResults: true });
      labtoolsToast('Deleted "' + saved.name + '"');
    });
  }

  function onClearSavedProtocols() {
    if (!state.userProtocols.length) {
      labtoolsToast('No browser-saved protocols to clear', { tone: 'info' });
      return;
    }
    labtoolsConfirmDialog({
      title: 'Clear all browser-saved protocols?',
      message: 'This removes ' + state.userProtocols.length + ' saved protocol(s) and their browser-local logs. Built-in entries in ' + CONFIG_PATH + ' are unchanged.',
      confirmText: 'Clear all',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      var prevProtocols = state.userProtocols.slice();
      var prevEntries = state.operationEntries.slice();
      var removedIds = {};
      state.userProtocols.forEach(function (p) { removedIds[p.id] = true; });
      state.userProtocols = [];
      state.operationEntries = state.operationEntries.filter(function (e) {
        return !(e.protocolOrigin === 'user' && removedIds[e.protocolId]);
      });
      if (!persistOperationEntries()) {
        state.userProtocols = prevProtocols;
        state.operationEntries = prevEntries;
        var failMsg = 'Couldn’t update browser storage — storage may be full or blocked.';
        labtoolsSetStatus('#protocol-status', failMsg, 'danger');
        labtoolsToast(failMsg, { tone: 'danger' });
        return;
      }
      labtoolsStore.remove(DRUG_STORAGE_KEY);
      if (removedIds[state.selectedProtocolId]) {
        loadDraftFromProtocol(null, '__draft__');
        clearOperationForNewProtocol();
        writeLastSelectedId('');
      }
      refreshAll({ rebuildResults: true });
      labtoolsToast('Cleared browser-saved protocols', { tone: 'success' });
    });
  }

  function onExportAllProtocols() {
    var protocols = allProtocols().map(drugNormalizeProtocol);
    var content = drugBuildConfigFileContent(protocols, CONFIG_PATH);
    labtoolsDownloadText('drug-dosage-protocols.js', content, 'application/javascript;charset=utf-8');
    labtoolsToast('Exported drug-dosage-protocols.js', { tone: 'success' });
  }

  // ── Step 2 actions ────────────────────────────────────────────────────────

  function nextAnimal(opts) {
    state.operation.animalId = '';
    state.operation.animalWeight = '';
    state.operation.actualAmounts = {};
    // Preserve animalWeightUnit, operatorName, and operatorId per §6.4!
    $('animalId').value = '';
    $('animalWeight').value = '';
    $('dd-field-animal-id').classList.remove('is-invalid');
    $('dd-field-animal-id').querySelector('.lt-field-msg').textContent = '';
    state.resultsSignature = '';
    refreshAll({ rebuildResults: true });
    if (!(opts && opts.silent)) {
      labtoolsSetStatus('#log-status', 'Ready for next animal (weight unit and operator kept).', 'info');
      $('animalWeight').focus();
    }
  }

  function onSaveEntry() {
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var evalRes = drugEvaluateOperation(draft, saved, state.operation);

    // 1. Guardrails check first (exceeds max / invalid actual amount).
    if (evalRes.hasBlockedActual) {
      var firstBlockedId = Object.keys(evalRes.actualChecks).filter(function (id) {
        return evalRes.actualChecks[id] && evalRes.actualChecks[id].blocked;
      })[0];
      var msg = firstBlockedId ? evalRes.actualChecks[firstBlockedId].blockReason : evalRes.saveIssues[0];
      labtoolsSetStatus('#log-status', msg, 'danger');
      if (firstBlockedId) {
        var inp = $('results-list').querySelector('[data-row-id="' + firstBlockedId.replace(/["\\]/g, '\\$&') + '"]');
        if (inp) inp.focus();
      }
      return;
    }

    // 2. Audit integrity: never log modified/unsaved draft under an unmodified saved protocol's key/ID.
    if (evalRes.auditBlocked) {
      labtoolsSetStatus('#log-status', evalRes.auditBlockReason, 'warn');
      refreshAll();
      $('save-protocol-from-log-btn').focus();
      return;
    }

    // 3. Required operation fields (weight, animal ID, at least one actual amount).
    if (!evalRes.canSaveEntries) {
      var issue = evalRes.saveIssues[0] || 'Check inputs before saving.';
      labtoolsSetStatus('#log-status', issue, 'danger');
      if (!evalRes.weightValid) { $('animalWeight').focus(); return; }
      if (!String(state.operation.animalId || '').trim()) {
        $('dd-field-animal-id').classList.add('is-invalid');
        $('dd-field-animal-id').querySelector('.lt-field-msg').textContent = 'Enter an Animal ID.';
        $('animalId').focus();
        return;
      }
      var firstActual = $('results-list').querySelector('[data-row-id]');
      if (firstActual) firstActual.focus();
      return;
    }

    var ts = new Date().toISOString();
    var newEntries = evalRes.entryDrafts.map(function (entry, i) {
      return drugSanitizeEntry(Object.assign({}, entry, {
        id: 'entry-' + Date.now() + '-' + (i + 1) + '-' + Math.random().toString(36).slice(2, 6),
        timestamp: ts,
      }));
    });

    var prevEntries = state.operationEntries.slice();
    state.operationEntries = newEntries.concat(state.operationEntries);
    if (!persistOperationEntries()) {
      state.operationEntries = prevEntries;
      var failMsg = 'Couldn’t save entry — browser storage is full or blocked. Entry was not logged.';
      labtoolsSetStatus('#log-status', failMsg, 'danger');
      labtoolsToast(failMsg, { tone: 'danger' });
      return;
    }
    nextAnimal({ silent: true });
    var savedMsg = 'Logged ' + newEntries.length + ' entr' + (newEntries.length === 1 ? 'y' : 'ies') + ' for ' + newEntries[0].animalId + '.';
    labtoolsSetStatus('#log-status', savedMsg, 'success');
    labtoolsToast(savedMsg, { tone: 'success' });
  }

  function onDeleteEntry(entryId) {
    var idx = -1;
    for (var i = 0; i < state.operationEntries.length; i++) {
      if (state.operationEntries[i].id === entryId) { idx = i; break; }
    }
    if (idx === -1) return;
    var prevEntries = state.operationEntries.slice();
    var removed = state.operationEntries.splice(idx, 1)[0];
    if (!persistOperationEntries()) {
      state.operationEntries = prevEntries;
      var failMsg = 'Couldn’t delete entry — browser storage is full or blocked.';
      labtoolsSetStatus('#log-status', failMsg, 'danger');
      labtoolsToast(failMsg, { tone: 'danger' });
      return;
    }
    refreshAll();
    labtoolsToast('Deleted entry for ' + (removed.animalId || 'animal') + ' (' + (removed.drugName || 'drug') + ')', {
      action: {
        label: 'Undo',
        onAction: function () {
          var beforeUndo = state.operationEntries.slice();
          state.operationEntries.splice(idx, 0, removed);
          if (!persistOperationEntries()) {
            state.operationEntries = beforeUndo;
            var undoFailMsg = 'Couldn’t restore entry — browser storage is full or blocked.';
            labtoolsSetStatus('#log-status', undoFailMsg, 'danger');
            labtoolsToast(undoFailMsg, { tone: 'danger' });
            return;
          }
          refreshAll();
        },
      },
    });
  }

  function onExportLogCsv() {
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var evalRes = drugEvaluateOperation(draft, saved, state.operation);
    if (evalRes.auditBlocked) {
      labtoolsSetStatus('#log-status', evalRes.auditBlockReason, 'warn');
      return;
    }
    var entries = currentScopedEntries(saved, false);
    if (!entries.length) {
      labtoolsToast('No saved entries to export', { tone: 'info' });
      return;
    }
    var csv = drugBuildLogCsv(entries);
    var filename = drugLogFilename(saved.name || draft.name);
    labtoolsDownloadText(filename, csv, 'text/csv;charset=utf-8');
    labtoolsToast('Exported ' + filename, { tone: 'success' });
  }

  function onClearLog() {
    var draft = currentDraftProtocol();
    var saved = selectedSourceProtocol();
    var evalRes = drugEvaluateOperation(draft, saved, state.operation);
    if (evalRes.auditBlocked || !saved) return;
    var entries = currentScopedEntries(saved, false);
    if (!entries.length) return;
    labtoolsConfirmDialog({
      title: 'Clear administration log?',
      message: 'Remove all ' + entries.length + ' logged entr' + (entries.length === 1 ? 'y' : 'ies') + ' for "' + saved.name + '"?',
      confirmText: 'Clear log',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      var prevEntries = state.operationEntries.slice();
      var key = drugStorageKeyForProtocol(saved);
      state.operationEntries = state.operationEntries.filter(function (e) { return e.protocolStorageKey !== key; });
      if (!persistOperationEntries()) {
        state.operationEntries = prevEntries;
        var failMsg = 'Couldn’t clear log — browser storage is full or blocked.';
        labtoolsSetStatus('#log-status', failMsg, 'danger');
        labtoolsToast(failMsg, { tone: 'danger' });
        return;
      }
      refreshAll();
      labtoolsToast('Cleared log for "' + saved.name + '"');
    });
  }

  // ── Init (review mode only) ───────────────────────────────────────────────

  function initReview() {
    $('dd-paused-panel').hidden = true;
    var badge = $('dd-paused-badge');
    badge.className = 'lt-badge lt-badge-red';
    badge.textContent = 'Review preview';
    $('dd-review-root').hidden = false;

    state.builtInProtocols = drugSanitizeProtocolList(
      (window.DRUG_DOSAGE_PROTOCOL_CONFIG && window.DRUG_DOSAGE_PROTOCOL_CONFIG.protocols) || [],
      'builtin'
    );
    state.userProtocols = loadUserProtocols();
    state.operationEntries = loadOperationEntries();

    rows = labtoolsEditableRows('#proto-body', {
      columns: DRUG_COLUMNS,
      rows: [blankDrug()],
      minRows: 1,
      blankRow: blankDrug,
      rowLabel: function (i) { return 'Drug ' + (i + 1); },
      onChange: onRowsChange,
    });

    tabs = labtoolsTabs('#dd-flow', {
      canLeave: function (from, to) {
        if (from === 'protocol' && to === 'dose') {
          return validateStep1OrFocus();
        }
        return true;
      },
      onChange: function (id) {
        if (id === 'dose') {
          refreshAll({ rebuildResults: true });
          $('animalWeight').focus({ preventScroll: true });
        }
      },
    });

    weightUnitControl = labtoolsSegmented('#animalWeightUnit', {
      value: state.operation.animalWeightUnit,
      onChange: function (unit) {
        state.operation.animalWeightUnit = unit === 'kg' ? 'kg' : 'g';
        refreshAll({ rebuildResults: true });
      },
    });

    // Restore last selected protocol if present.
    var lastId = readLastSelectedId();
    var initial = findProtocolById(lastId);
    if (initial) {
      loadDraftFromProtocol(initial, initial.id);
    } else {
      if (lastId) writeLastSelectedId('');
      loadDraftFromProtocol(null, '__draft__');
    }

    // Bind Step 1 events
    $('protocol-select').addEventListener('change', onProtocolSelect);
    $('protocolName').addEventListener('input', function (e) {
      state.draftMeta.name = e.target.value;
      state.touchedName = true;
      refreshAll();
    });
    $('iacucProtocolId').addEventListener('input', function (e) {
      state.draftMeta.iacucProtocolId = e.target.value;
      refreshAll();
    });
    $('protocolNotes').addEventListener('input', function (e) {
      state.draftMeta.notes = e.target.value;
      refreshAll();
    });
    $('new-draft-btn').addEventListener('click', onNewBlank);
    $('save-protocol-btn').addEventListener('click', function () { saveProtocol({ asNew: false }); });
    $('save-as-new-btn').addEventListener('click', function () { saveProtocol({ asNew: true }); });
    $('revert-protocol-btn').addEventListener('click', onRevertProtocol);
    $('delete-protocol-btn').addEventListener('click', onDeleteProtocol);
    $('add-drug-btn').addEventListener('click', function () {
      var id = rows.add();
      rows.focusCell(id, 'name');
    });
    $('btn-to-operation').addEventListener('click', function () { tabs.select('dose'); });
    $('export-all-btn').addEventListener('click', onExportAllProtocols);
    $('clear-saved-btn').addEventListener('click', onClearSavedProtocols);

    labtoolsCopyButton('#copy-current-btn', function () {
      var draft = currentDraftProtocol();
      var protoEval = drugValidateProtocol(draft);
      if (!protoEval.ok) {
        state.showAllErrors = true;
        refreshAll();
        return '';
      }
      var normalized = drugNormalizeProtocol(Object.assign({}, draft, {
        id: state.selectedProtocolId && state.selectedProtocolId !== '__draft__'
          ? state.selectedProtocolId
          : 'custom-' + drugSlug(draft.name || 'protocol'),
      }));
      return drugBuildProtocolSnippet(normalized, false);
    });

    // Bind Step 2 events
    $('btn-back-to-setup').addEventListener('click', function () { tabs.select('protocol', { force: true }); });
    $('animalWeight').addEventListener('input', function (e) {
      state.operation.animalWeight = e.target.value;
      refreshAll();
    });
    $('animalId').addEventListener('input', function (e) {
      state.operation.animalId = e.target.value;
      if (String(e.target.value || '').trim()) {
        $('dd-field-animal-id').classList.remove('is-invalid');
        $('dd-field-animal-id').querySelector('.lt-field-msg').textContent = '';
      }
    });
    $('operatorName').addEventListener('input', function (e) { state.operation.operatorName = e.target.value; });
    $('operatorId').addEventListener('input', function (e) { state.operation.operatorId = e.target.value; });
    $('next-animal-btn').addEventListener('click', function () { nextAnimal(); });
    $('next-animal-btn-2').addEventListener('click', function () { nextAnimal(); });

    $('results-list').addEventListener('input', function (e) {
      var input = e.target && e.target.closest ? e.target.closest('[data-row-id]') : null;
      if (!input) return;
      var rowId = input.getAttribute('data-row-id');
      state.operation.actualAmounts[rowId] = input.value;
      refreshActualOnly();
    });

    $('save-entry-btn').addEventListener('click', onSaveEntry);
    $('save-protocol-from-log-btn').addEventListener('click', function () {
      var saved = selectedSourceProtocol();
      var asNew = !(saved && saved._origin === 'user');
      saveProtocol({ asNew: asNew, preserveOperation: true, fromLog: true });
    });
    $('save-new-from-log-btn').addEventListener('click', function () {
      saveProtocol({ asNew: true, preserveOperation: true, fromLog: true });
    });
    $('export-entries-btn').addEventListener('click', onExportLogCsv);
    $('clear-entries-btn').addEventListener('click', onClearLog);

    $('entries-body').addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-delete-entry]') : null;
      if (!btn) return;
      onDeleteEntry(btn.getAttribute('data-delete-entry'));
    });

    labtoolsCopyButton('#copy-entries-btn', function () {
      var draft = currentDraftProtocol();
      var saved = selectedSourceProtocol();
      var evalRes = drugEvaluateOperation(draft, saved, state.operation);
      if (evalRes.auditBlocked) return '';
      var entries = currentScopedEntries(saved, false);
      if (!entries.length) return '';
      return drugFormatEntriesNotebook(entries);
    });

    labtoolsEnterAdvances('#dd-drugs-wrap', {
      onLast: function () { rows.focusCell(rows.add(), 'name'); },
    });

    refreshAll({ rebuildResults: true });
  }

  initReview();
})();
