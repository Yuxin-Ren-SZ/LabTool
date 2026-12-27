/**
 * Buffer Recipes — tool wiring (tools/buffer-recipes/tool.js), D-30
 *
 * Find a recipe by typing, pick the reagents on the shelf, read the amounts.
 * #br-layout.is-open = a recipe or the editor is showing; otherwise the finder
 * is a full-width index.
 * Data is in ./buffer-data.js, logic in ./buffer-core.js.
 *
 * Test contract: hooks serialize() → session, apply(session),
 * state() → { result, custom, shelf }, reset().
 */
(function () {
  'use strict';

  var TOOL = 'buffer-recipes';
  var STORAGE_KEY = 'labtools:buffer-recipes:session:v1';
  var RECIPES_KEY = 'labtools:buffer-recipes:recipes:v1';
  var SHELF_KEY = 'labtools:buffer-recipes:shelf:v1';

  labtoolsRegisterToolTypes('buffer-recipes', [], []);

  var $ = function (id) { return document.getElementById(id); };
  var custom = brCleanCustomList(labtoolsStore.get(RECIPES_KEY, []));
  var shelf = plainObject(labtoolsStore.get(SHELF_KEY, {}));
  var session = blank();
  var result = null;
  var saver = null;

  function blank() { return { selected: '', query: '', category: '', batches: {}, draft: null }; }
  function plainObject(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; }
  function all() { return custom.concat(BR_RECIPES); }
  function current() { return brFind(all(), session.selected); }
  function save() { if (saver) saver.schedule(); }
  function onePane() { return matchMedia('(max-width: 959.98px)').matches; }
  function setOpen(on) {
    $('br-layout').classList.toggle('is-open', on);
    $('main').classList.toggle('br-is-open', on);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function option(value, label) { var e = el('option', '', label); e.value = value; return e; }

  // ── Batch settings of the open recipe ─────────────────────────────────────
  function batch() {
    var r = current();
    var b = session.batches[r.id];
    if (!b) {
      var v = r.volume || 1000;
      b = session.batches[r.id] = { variant: '', strength: 0, volume: String(v >= 1000 ? v / 1000 : v), volumeUnit: v >= 1000 ? 'L' : 'mL', choices: {} };
    }
    var variant = brVariant(r, b.variant);
    b.variant = variant ? variant.id : '';
    var strengths = brStrengths(r, b.variant);
    if (strengths.indexOf(b.strength) < 0) b.strength = strengths[0];
    return b;
  }
  function options() {
    var b = batch();
    return { variant: b.variant, strength: b.strength, volumeML: labtoolsParseNumber(b.volume) * (b.volumeUnit === 'L' ? 1000 : 1), choices: b.choices, shelf: shelf };
  }

  // ── Finder ────────────────────────────────────────────────────────────────
  function renderCategories() {
    var sel = $('br-cat');
    sel.textContent = '';
    sel.appendChild(option('', 'All categories'));
    BR_CATEGORIES.forEach(function (c) {
      if (c.id !== 'mine' || custom.length) sel.appendChild(option(c.id, c.name));
    });
    sel.value = session.category;
  }

  function renderList() {
    var list = $('br-list');
    var found = brSearch(all(), session.query, session.category);
    var grouped = !brNormalize(session.query);
    list.textContent = '';
    list.classList.toggle('is-results', !grouped);
    if (grouped) {
      var order = BR_CATEGORIES.map(function (c) { return c.id; });
      order.unshift(order.pop());                          // own recipes first
      found = found.slice().sort(function (a, b) { return order.indexOf(a.cat) - order.indexOf(b.cat); });
    }
    var last = null;
    var box = list;
    found.forEach(function (r) {
      if (grouped && r.cat !== last) {
        last = r.cat;
        box = el('section', 'br-group');
        box.appendChild(el('h2', 'br-group-title', brCategoryName(r.cat)));
        list.appendChild(box);
      }
      var b = el('button', 'br-item');
      b.type = 'button';
      b.dataset.id = r.id;
      if (r.id === session.selected) b.setAttribute('aria-current', 'true');
      b.appendChild(el('span', 'br-item-name', r.name));
      if (!grouped) b.appendChild(el('span', 'br-item-tags', (r.tags || []).join(', ')));   // why it matched
      box.appendChild(b);
    });
    var n = found.length;
    $('br-count').textContent = n ? n + (n === 1 ? ' recipe' : ' recipes')
      : 'No recipe matches. Try fewer letters' + (session.category ? ', or choose All categories' : '') + '.';
  }

  /** Scroll the rail, never the page, to the category of the open recipe. */
  function showCurrentItem() {
    var list = $('br-list');
    var item = list.querySelector('[aria-current="true"]');
    if (!item || list.scrollHeight <= list.clientHeight) return;
    var box = list.getBoundingClientRect();
    var at = item.getBoundingClientRect();
    if (at.top < box.top + at.height || at.bottom > box.bottom) list.scrollTop += (item.closest('.br-group') || item).getBoundingClientRect().top - box.top;
  }

  function setQuery(q) { $('br-search').value = q; session.query = q; renderList(); save(); }

  $('br-search').addEventListener('input', function () { session.query = this.value; renderList(); save(); });
  $('br-search').addEventListener('keydown', function (e) {
    if (e.isComposing) return;
    var first = $('br-list').querySelector('.br-item');
    if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
    else if (e.key === 'Enter' && first && brNormalize(session.query)) { e.preventDefault(); openRecipe(first.dataset.id); }
    else if (e.key === 'Escape' && session.query) { e.preventDefault(); setQuery(''); }
  });
  $('br-list').addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var items = Array.prototype.slice.call(this.querySelectorAll('.br-item'));
    var i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    var next = i + (e.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) $('br-search').focus();
    else if (items[next]) items[next].focus();
  });
  $('br-list').addEventListener('click', function (e) {
    var b = e.target.closest('.br-item');
    if (b) openRecipe(b.dataset.id);
  });
  $('br-cat').addEventListener('change', function () { session.category = this.value; renderList(); save(); });

  // Typing anywhere on the page searches: the key press lands in the search box.
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1 || e.key === ' ') return;
    var t = e.target;
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="radiogroup"], [role="menu"], .wb-drawer')) return;
    if (document.querySelector('dialog[open]') || !$('br-editor').hidden) return;
    if (onePane()) setOpen(false);
    var s = $('br-search');
    s.focus();
    s.select();                                            // a new word replaces the old search
  });

  // ── Opening ───────────────────────────────────────────────────────────────
  async function openRecipe(id) {
    if (!(await leaveEditor())) return;
    session.selected = id;
    renderAll();
    setOpen(true);
    showCurrentItem();
    $('br-name').focus({ preventScroll: true });
    if ($('br-name').getBoundingClientRect().top < 0 || onePane()) window.scrollTo({ top: 0 });
    save();
  }
  async function showIndex() {
    if (!(await leaveEditor())) return;
    renderAll();
    setOpen(false);
    var item = $('br-list').querySelector('[aria-current="true"]');
    if (item) item.focus(); else $('br-search').focus();
    save();
  }
  $('br-back').addEventListener('click', showIndex);
  $('br-browse').addEventListener('click', function () {
    session.category = '';
    setQuery('');
    showIndex();
  });

  // ── Recipe ────────────────────────────────────────────────────────────────
  var volumeUnit = labtoolsSegmented('#br-volume-unit', { value: 'mL', onChange: function (u) { batch().volumeUnit = u; renderFinal(); save(); } });
  $('br-volume').addEventListener('input', function () { batch().volume = this.value; renderFinal(); save(); });
  $('br-variant').addEventListener('change', function () { batch().variant = this.value; renderRecipe(); save(); });
  var strengthPick = labtoolsSegmented('#br-strength', { onChange: function (v) { batch().strength = Number(v); renderRows(); renderFinal(); save(); } });
  $('br-tags').addEventListener('click', function (e) {
    var b = e.target.closest('.br-tag');
    if (!b) return;
    session.category = '';
    renderCategories();
    if (onePane()) setOpen(false);
    setQuery(b.textContent);
    $('br-search').focus();
  });

  function renderAll() {
    var editing = !!session.draft;
    var r = current();
    $('br-editor').hidden = !editing;
    $('br-recipe').hidden = editing || !r;
    renderCategories();
    renderList();
    if (editing) renderEditor();
    else if (r) renderRecipe();
    else result = null;
  }

  function sourceInto(box, r) {
    box.textContent = '';
    if (!r.src || (!r.src[0] && !r.src[1])) { box.textContent = 'None entered'; return; }
    if (!r.src[1]) { box.appendChild(document.createTextNode(r.src[0])); return; }
    var a = el('a', 'lt-link', (r.src[0] || r.src[1]) + ' ↗');
    a.href = r.src[1];
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    box.appendChild(a);
  }

  function renderRecipe() {
    var r = current();
    var b = batch();
    $('br-name').textContent = r.name;
    $('br-use').textContent = r.use || '';
    sourceInto($('br-source'), r);
    $('br-tags').textContent = '';
    (r.tags || []).forEach(function (t) {
      var c = el('button', 'br-tag', t);
      c.type = 'button';
      c.title = 'Find recipes tagged ' + t;
      $('br-tags').appendChild(c);
    });

    $('br-tags-fact').hidden = !(r.tags || []).length;

    $('br-variant-field').hidden = !r.variants;
    $('br-variant').textContent = '';
    (r.variants || []).forEach(function (v) { $('br-variant').appendChild(option(v.id, v.label)); });
    $('br-variant').value = b.variant;
    var strengths = brStrengths(r, b.variant);
    $('br-strength-field').hidden = strengths.length < 2;
    $('br-strength').textContent = '';
    strengths.forEach(function (s) {
      var x = el('button', 'lt-segmented-btn', s + '×');
      x.dataset.value = String(s);
      $('br-strength').appendChild(x);
    });
    strengthPick.set(b.strength, { silent: true });
    var ph = brPhTarget(r, b.variant);
    $('br-ph-field').hidden = !ph;
    $('br-ph').textContent = ph;
    $('br-ph').classList.toggle('is-text', !/\d/.test(ph));
    $('br-volume').value = b.volume;
    volumeUnit.set(b.volumeUnit, { silent: true });

    $('br-hazards').textContent = '';
    (r.hazards || []).forEach(function (h) { $('br-hazards').appendChild(alertBox('warn', h)); });
    $('br-edit-btn').hidden = $('br-delete-btn').hidden = !r.custom;
    renderRows();
    renderFinal();
  }

  function setChoice(row, choice) {
    batch().choices[row.key] = choice;
    // Remember real bottles only: stocks depend on the amount, and swaps are one-off.
    if (row.needsChoice && row.options.some(function (x) { return x.id === choice.form && x.group === 'reagent'; })) {
      shelf[row.shelfKey] = choice.form;
      labtoolsStore.set(SHELF_KEY, shelf);
    }
  }

  /** One cell of the ingredient table; roles keep the table semantics when phones lay rows out as a grid. */
  function cell(tag, cls, text) {
    var c = el(tag, cls, text);
    c.setAttribute('role', tag === 'th' ? 'rowheader' : 'cell');
    if (tag === 'th') c.scope = 'row';
    return c;
  }
  function tableRow(key, cls, name) {
    var tr = el('tr', cls);
    tr.setAttribute('role', 'row');
    if (key) tr.dataset.key = key;
    tr.appendChild(cell('th', 'br-ing', name));
    tr.appendChild(cell('td', 'num br-target'));
    tr.appendChild(cell('td', 'br-pick'));
    tr.appendChild(cell('td', 'num br-amount'));
    return tr;
  }

  /** Build the table: rows and bottle choices. renderFinal() fills in the numbers, so typing never rebuilds an input. */
  function renderRows() {
    var body = $('br-rows');
    var res = brCompute(current(), options());
    body.textContent = '';
    res.rows.forEach(function (row) {
      var tr = tableRow(row.key, (row.nested ? 'is-nested' : '') + (row.choice ? '' : ' is-pending'), row.name);
      var pick = tr.querySelector('.br-pick');
      if (row.options.length === 1 && row.choice) pick.appendChild(el('span', 'br-only', row.options[0].label));
      else pick.appendChild(reagentSelect(row));
      if (row.choice && row.choice.form === 'custom') pick.appendChild(stockInputs(row));
      if (row.choice && row.choice.from === 'shelf') pick.appendChild(el('div', 'br-note', 'Your last choice. Check the label.'));
      var msgs = el('div', 'br-msgs');
      msgs.setAttribute('aria-live', 'polite');
      pick.appendChild(msgs);
      body.appendChild(tr);
    });
    if (!res.rows.some(function (x) { return x.kind === 'solvent'; })) {
      body.appendChild(tableRow('', 'br-solvent', res.solvent.charAt(0).toUpperCase() + res.solvent.slice(1)));
    }
    $('br-usual-btn').hidden = !res.rows.some(function (r) { return !r.choice; });
  }

  function reagentSelect(row) {
    var sel = el('select', 'lt-select br-select');
    sel.setAttribute('aria-label', row.name + ', what you have');
    if (!row.choice) sel.appendChild(option('', 'Select what you have…'));
    [['reagent', ''], ['stock', 'Stock solution'], ['swap', 'Not the same salt or detergent']].forEach(function (g) {
      var opts = row.options.filter(function (x) { return x.group === g[0]; });
      if (!opts.length) return;
      var parent = sel;
      if (g[1]) { parent = el('optgroup'); parent.label = g[1]; sel.appendChild(parent); }
      opts.forEach(function (x) { parent.appendChild(option(x.id, x.label)); });
    });
    sel.value = row.choice ? row.choice.form : '';
    sel.addEventListener('change', function () {
      if (!sel.value) return;
      setChoice(row, sel.value === 'custom' ? { form: 'custom', value: '', unit: row.unit } : { form: sel.value });
      renderRows();
      renderFinal();
      save();
      var again = $('br-rows').querySelector('[data-key="' + row.key + '"]');
      var target = again && again.querySelector(sel.value === 'custom' ? 'input' : 'select');
      if (target) target.focus();
    });
    return sel;
  }

  function stockInputs(row) {
    var wrap = el('div', 'br-stock-row');
    var input = el('input', 'lt-input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.placeholder = 'Concentration';
    input.setAttribute('aria-label', row.name + ' stock concentration');
    input.value = row.choice.value || '';
    var unit = el('select', 'lt-select');
    unit.setAttribute('aria-label', row.name + ' stock unit');
    var chem = BR_CHEMICALS[row.shelfKey];
    var mw = chem && chem.forms[0].mw;
    BR_UNITS.filter(function (u) { return labtoolsDilConvertFactor(u, row.unit, { mw: mw }).ok; }).forEach(function (u) { unit.appendChild(option(u, labtoolsDilUnit(u).label)); });
    unit.value = row.choice.unit || row.unit;
    var update = function () {
      var n = labtoolsParseNumber(input.value);
      batch().choices[row.key] = { form: 'custom', value: Number.isFinite(n) ? String(n) : '', unit: unit.value };
      renderFinal();
      save();
    };
    input.addEventListener('input', update);
    unit.addEventListener('change', update);
    wrap.appendChild(input);
    wrap.appendChild(unit);
    return wrap;
  }

  $('br-usual-btn').addEventListener('click', function () {
    var b = batch();
    var missing = true;
    for (var pass = 0; pass < 3 && missing; pass++) {      // 'from the salts' reveals more rows
      missing = false;
      var comps = {};
      brComponents(current(), b.variant).forEach(function (c) { comps[c.key] = c; });
      brCompute(current(), options()).rows.forEach(function (row) {
        if (row.choice) return;
        var ids = row.options.map(function (x) { return x.id; });
        var c = comps[row.key];
        var pick = c && c.def && ids.indexOf(c.def) >= 0 ? c.def : ids[0];
        if (pick === 'custom') return;
        b.choices[row.key] = { form: pick };                // not remembered: the user did not confirm it
        missing = true;
      });
    }
    renderRows();
    renderFinal();
    save();
  });

  function alertBox(tone, text) { return el('div', 'lt-alert lt-alert-' + tone, text); }

  function renderFinal() {
    var r = current();
    var o = options();
    var res = result = brCompute(r, o);
    var badVolume = !(o.volumeML > 0);
    $('br-volume-field').classList.toggle('is-invalid', badVolume);
    $('br-volume').setAttribute('aria-invalid', String(badVolume));
    $('br-volume-msg').textContent = badVolume ? 'Enter a number above 0.' : '';
    $('br-final-sub').textContent = badVolume ? '' : brTitle(r, o, res) + ', ' + labtoolsDilFormatVolume(o.volumeML * 1000, 3);

    // Row problems show in their row; the status box has what is left to do before the steps make sense.
    var status = $('br-status');
    status.textContent = '';
    var rowErrors = res.rows.map(function (row) { return row.name + ': ' + row.error; });
    if (res.pending.length) status.appendChild(alertBox('info', 'To finish the recipe, select what you have for ' + brList(res.pending) + '.'));
    else if (badVolume) status.appendChild(alertBox('info', 'To finish the recipe, enter the volume.'));
    else if (res.rows.some(function (row) { return row.error; })) status.appendChild(alertBox('danger', 'Fix the ingredients marked in red.'));
    if (!badVolume) {
      res.errors.filter(function (e) { return rowErrors.indexOf(e) < 0; }).forEach(function (e) { status.appendChild(alertBox('danger', e)); });
    }

    var trs = $('br-rows').children;
    res.rows.forEach(function (row, i) {
      var tr = trs[i];
      var bad = !!row.error && row.kind !== 'pending';       // 'pending' = a stock still being typed
      tr.classList.toggle('is-bad', bad);
      tr.querySelector('.br-target').textContent = row.final;
      tr.querySelector('.br-amount').textContent = brRowAmount(row);
      var msgs = tr.querySelector('.br-msgs');
      msgs.textContent = '';
      if (row.error) msgs.appendChild(el('div', 'br-note' + (bad ? ' is-bad' : ''), row.error));
      row.warnings.forEach(function (w) { msgs.appendChild(el('div', 'br-note is-warn', w)); });
      row.notes.forEach(function (n) { msgs.appendChild(el('div', 'br-note', n)); });
    });
    var solvent = $('br-rows').querySelector('.br-solvent .br-amount');
    if (solvent) solvent.textContent = badVolume ? '—' : 'to ' + labtoolsDilFormatVolume(o.volumeML * 1000, 3);

    $('br-method').hidden = !res.ok;
    fill($('br-steps'), res.steps);
    var notes = brNotes(r, res);
    fill($('br-notes'), notes);
    $('br-notes-box').hidden = !notes.length;
    $('br-store').textContent = r.store || '';
    $('br-store-box').hidden = !r.store;
    $('br-aside').hidden = !notes.length && !r.store;
    $('br-print-btn').disabled = $('br-copy-btn').disabled = !res.ok;
  }

  function fill(list, items) {
    list.textContent = '';
    items.forEach(function (t) { list.appendChild(el('li', '', t)); });
  }

  // ── Copy, print ───────────────────────────────────────────────────────────
  labtoolsCopyButton('#br-copy-btn', function () { return result && result.ok ? brText(current(), options(), result) : ''; });

  function renderSheet() {
    var sheet = $('br-sheet');
    sheet.textContent = '';
    if (!result || !result.ok || session.draft) return;
    var r = current();
    var o = options();
    sheet.appendChild(el('h2', '', brTitle(r, o, result) + ', ' + labtoolsDilFormatVolume(o.volumeML * 1000, 3)));
    var from = (r.src || []).filter(Boolean).join(', ');
    if (from) sheet.appendChild(el('p', '', 'Source: ' + from));
    var table = el('table');
    var line = function (tag, cells) {
      var tr = el('tr');
      cells.forEach(function (c) { tr.appendChild(c && c.nodeType ? c : el(tag, '', c)); });
      return tr;
    };
    var head = el('thead');
    head.appendChild(line('th', ['Ingredient', 'Final', 'Amount', 'Added']));
    table.appendChild(head);
    var body = el('tbody');
    result.rows.forEach(function (row) {
      if (row.kind === 'group') return;
      var name = el('td');
      name.appendChild(el('div', 'br-sheet-name', row.name));
      if (row.formLabel) name.appendChild(el('div', '', row.formLabel));
      row.warnings.forEach(function (w) { name.appendChild(el('div', '', w)); });
      body.appendChild(line('td', [name, row.final, el('td', 'br-sheet-amount', brRowAmount(row)), '☐']));
    });
    var water = $('br-rows').querySelector('.br-solvent');
    if (water) body.appendChild(line('td', [el('td', 'br-sheet-name', water.firstChild.textContent), '', el('td', 'br-sheet-amount', water.lastChild.textContent), '☐']));
    table.appendChild(body);
    sheet.appendChild(table);
    var ol = el('ol');
    fill(ol, result.steps);
    sheet.appendChild(ol);
    (r.hazards || []).forEach(function (h) { sheet.appendChild(el('p', '', 'Safety: ' + h)); });
    var ul = el('ul');
    fill(ul, brNotes(r, result));
    sheet.appendChild(ul);
    if (r.store) sheet.appendChild(el('p', '', 'Storage: ' + r.store));
    sheet.appendChild(el('p', 'br-line', 'Made by: ______________    Date: ______________    pH: ________    Lot: ______________'));
  }
  $('br-print-btn').addEventListener('click', function () { renderSheet(); window.print(); });
  window.addEventListener('beforeprint', renderSheet);

  // ── Own recipes ───────────────────────────────────────────────────────────
  function storeCustom(list) {
    if (!labtoolsStore.set(RECIPES_KEY, list)) {
      labtoolsToast('This browser could not save the recipe.', { tone: 'danger' });
      return false;
    }
    custom = list;
    return true;
  }

  function startEditor(draft) {
    session.draft = Object.assign({ original: JSON.stringify(draft) }, draft);
    renderAll();
    setOpen(true);
    $('br-e-name').focus();
    $('br-e-name').select();
    save();
  }

  /** @returns {Promise<boolean>} false when the user keeps editing */
  async function leaveEditor() {
    var d = session.draft;
    if (!d) return true;
    var now = Object.assign({}, d);
    delete now.original;
    if (JSON.stringify(now) !== d.original && !(await labtoolsConfirmDialog({
      title: 'Discard your changes?', message: '“' + (d.name || 'New recipe') + '” has not been saved.', confirmText: 'Discard', danger: true,
    }))) return false;
    session.draft = null;
    return true;
  }

  $('br-new-btn').addEventListener('click', async function () {
    if (!(await leaveEditor())) return;
    startEditor({ id: '', name: '', tags: [], use: '', strengths: BR_CUSTOM_STRENGTHS.slice(), volume: 1000, solvent: 'water',
      comps: [{ name: '', amount: '', unit: 'mM', mw: '' }], textSteps: [], src: ['', ''], store: '' });
  });
  $('br-duplicate-btn').addEventListener('click', function () { startEditor(brDuplicate(current(), batch().variant)); });
  $('br-edit-btn').addEventListener('click', function () {
    var r = current();
    startEditor(JSON.parse(JSON.stringify(Object.assign({ textSteps: [] }, r, {
      comps: r.comps.map(function (c) { return Object.assign({ name: brCompName(c) }, c); }),
    }))));
  });
  $('br-delete-btn').addEventListener('click', function () {
    var r = current();
    var at = custom.indexOf(r);
    if (!storeCustom(custom.filter(function (x) { return x !== r; }))) return;
    session.selected = '';
    if (!custom.length && session.category === 'mine') session.category = '';
    renderAll();
    setOpen(false);
    save();
    labtoolsToast('Deleted “' + r.name + '”', { action: { label: 'Undo', onAction: function () {
      var list = custom.slice();
      list.splice(at, 0, r);
      if (storeCustom(list)) { renderAll(); if (!session.draft) openRecipe(r.id); }
    } } });
  });

  Object.keys(BR_CHEMICALS).forEach(function (id) { var o = option(BR_CHEMICALS[id].name, ''); $('br-chem-list').appendChild(o); });
  ['PBS', 'TBS'].forEach(function (n) { $('br-chem-list').appendChild(option(n, '')); });

  function renderEditor() {
    var d = session.draft;
    $('br-editor-title').textContent = d.id ? 'Edit recipe' : 'New recipe';
    $('br-e-name').value = d.name;
    $('br-e-tags').value = d.tags.join(', ');
    $('br-e-solvent').value = d.solvent;
    $('br-e-volume').value = d.volume;
    $('br-e-steps').value = d.textSteps.join('\n');
    $('br-e-src').value = d.src[0] || '';
    $('br-e-url').value = d.src[1] || '';
    $('br-e-store').value = d.store;
    $('br-e-errors').textContent = '';
    renderEditorRows();
  }

  function renderEditorRows() {
    var box = $('br-e-rows');
    box.textContent = '';
    session.draft.comps.forEach(function (c, i) {
      var line = el('div', 'br-e-row');
      var field = function (key, label, attrs) {
        var input = el('input', 'lt-input');
        input.type = 'text';
        input.autocomplete = 'off';
        input.value = c[key] === undefined || c[key] === null ? '' : c[key];
        input.placeholder = label;                          // hidden by CSS where the column heads show
        input.setAttribute('aria-label', 'Ingredient ' + (i + 1) + ' ' + label.toLowerCase());
        Object.keys(attrs || {}).forEach(function (a) { input.setAttribute(a, attrs[a]); });
        line.appendChild(input);
        return input;
      };
      var name = field('name', 'Name', { list: 'br-chem-list', maxlength: 80 });
      var amount = field('amount', 'Amount', { inputmode: 'decimal' });
      var unit = el('select', 'lt-select');
      unit.setAttribute('aria-label', 'Ingredient ' + (i + 1) + ' unit');
      BR_UNITS.forEach(function (u) { unit.appendChild(option(u, labtoolsDilUnit(u).label)); });
      unit.value = c.unit;
      line.appendChild(unit);
      var mw = field('mw', 'MW, g/mol', { inputmode: 'decimal' });
      mw.classList.add('br-e-mw');
      var remove = el('button', 'lt-btn lt-btn-ghost lt-btn-icon', '✕');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove ingredient ' + (i + 1));
      line.appendChild(remove);

      var knownText = el('span', 'br-e-known', 'MW known');
      line.insertBefore(knownText, remove);
      var known = function () { mw.disabled = mw.hidden = !!(c.chem || c.base); knownText.hidden = !mw.hidden; };
      known();
      name.addEventListener('input', function () {
        c.name = name.value;
        c.base = brMatchBase(name.value) || undefined;
        c.chem = c.base ? undefined : brMatchChemical(name.value) || undefined;
        delete c.only;
        if (c.base) { c.unit = 'x'; unit.value = 'x'; }
        if (mw.disabled !== !!(c.chem || c.base)) { c.mw = ''; mw.value = ''; }
        known();
        save();
      });
      amount.addEventListener('input', function () { c.amount = amount.value; save(); });
      mw.addEventListener('input', function () { c.mw = mw.value; save(); });
      unit.addEventListener('change', function () { c.unit = unit.value; save(); });
      remove.addEventListener('click', function () { session.draft.comps.splice(i, 1); renderEditorRows(); $('br-e-add').focus(); save(); });
      box.appendChild(line);
    });
  }

  $('br-e-add').addEventListener('click', function () {
    session.draft.comps.push({ name: '', amount: '', unit: 'mM', mw: '' });
    renderEditorRows();
    $('br-e-rows').lastChild.querySelector('input').focus();
    save();
  });
  [['br-e-name', function (d, v) { d.name = v; }], ['br-e-tags', function (d, v) { d.tags = v.split(',').map(function (t) { return t.trim(); }).filter(Boolean); }],
    ['br-e-solvent', function (d, v) { d.solvent = v; }], ['br-e-volume', function (d, v) { d.volume = v; }],
    ['br-e-steps', function (d, v) { d.textSteps = v.split('\n'); }], ['br-e-src', function (d, v) { d.src = [v, d.src[1]]; }],
    ['br-e-url', function (d, v) { d.src = [d.src[0], v]; }], ['br-e-store', function (d, v) { d.store = v; }],
  ].forEach(function (f) { $(f[0]).addEventListener('input', function () { f[1](session.draft, this.value); save(); }); });

  $('br-e-save').addEventListener('click', function () {
    var d = session.draft;
    var raw = Object.assign({}, d, {
      volume: labtoolsParseNumber(String(d.volume)),
      comps: d.comps.filter(function (c) { return String(c.name || '').trim() || String(c.amount || '').trim(); })
        .map(function (c) { return Object.assign({}, c, { amount: labtoolsParseNumber(String(c.amount)), mw: labtoolsParseNumber(String(c.mw || '')) }); }),
    });
    var clean = brCleanCustom(raw);
    if (!(raw.volume > 0)) clean.errors.push('Enter a usual volume above 0.');
    if (d.src[1].trim() && !brSafeUrl(d.src[1])) clean.errors.push('The source link must start with https:// or http://.');
    if (clean.recipe && all().some(function (r) { return r.id !== d.id && r.name.toLowerCase() === clean.recipe.name.toLowerCase(); })) {
      clean.errors.push('Another recipe already has this name.');
    }
    var box = $('br-e-errors');
    box.textContent = '';
    if (clean.errors.length) { clean.errors.forEach(function (e) { box.appendChild(alertBox('danger', e)); }); return; }
    var recipe = clean.recipe;
    if (!recipe.id) recipe.id = 'my-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    var at = custom.findIndex(function (r) { return r.id === recipe.id; });
    var list = custom.slice();
    if (at >= 0) list[at] = recipe; else list.push(recipe);
    if (!storeCustom(list)) return;
    delete session.batches[recipe.id];
    session.draft = null;
    openRecipe(recipe.id);
    labtoolsToast('Saved “' + recipe.name + '”', { tone: 'success' });
  });
  $('br-e-cancel').addEventListener('click', async function () {
    if (!(await leaveEditor())) return;
    renderAll();
    if (!current()) setOpen(false);
    save();
  });

  // ── Reset, restore, hooks ─────────────────────────────────────────────────
  function applyState(s) {
    var x = plainObject(s);
    session = blank();
    session.selected = typeof x.selected === 'string' ? x.selected : '';
    session.query = typeof x.query === 'string' ? x.query : '';
    session.category = BR_CATEGORIES.some(function (c) { return c.id === x.category; }) ? x.category : '';
    if (session.category === 'mine' && !custom.length) session.category = '';
    var batches = plainObject(x.batches);
    Object.keys(batches).forEach(function (id) {
      var b = plainObject(batches[id]);
      session.batches[id] = { variant: String(b.variant || ''), strength: Number(b.strength) || 0, volume: String(b.volume === undefined ? '' : b.volume),
        volumeUnit: b.volumeUnit === 'L' ? 'L' : 'mL', choices: plainObject(b.choices) };
    });
    if (x.draft && Array.isArray(x.draft.comps) && Array.isArray(x.draft.tags) && Array.isArray(x.draft.textSteps) && Array.isArray(x.draft.src)) session.draft = x.draft;
    $('br-search').value = session.query;
    renderAll();
    setOpen(!!(session.draft || current()));
    showCurrentItem();
  }
  function getState() { return JSON.parse(JSON.stringify(session)); }
  function resetAll() {
    var snapshot = getState();
    applyState({});
    if (saver) saver.clear();
    return snapshot;
  }
  function undoReset(snapshot) { applyState(snapshot); save(); }

  $('br-reset-btn').addEventListener('click', async function () {
    if (!(await labtoolsConfirmDialog({ title: 'Reset the page?', message: 'This clears the search, volumes and reagent choices, and any unsaved recipe. Your saved recipes are kept.', confirmText: 'Reset', danger: true }))) return;
    resetAll();
    shelf = {};
    labtoolsStore.remove(SHELF_KEY);
    $('br-search').focus();
  });

  saver = labtoolsAutosave({ key: STORAGE_KEY, getState: getState, applyState: applyState });
  var restored = saver.restore();
  if (!restored.restored) applyState({});
  else if (current() || session.draft) {
    labtoolsRestoreNotice($('br-notices'), { savedAt: restored.savedAt, onStartFresh: function () {
      var snapshot = resetAll();
      labtoolsToast('Started fresh', { action: { label: 'Undo', onAction: function () { undoReset(snapshot); } } });
    } });
  }

  labtoolsRegisterTestHooks(TOOL, {
    serialize: getState,
    apply: function (s) { applyState(s); save(); },
    state: function () { return { result: result, custom: custom, shelf: shelf }; },
    reset: resetAll,
  });
})();
