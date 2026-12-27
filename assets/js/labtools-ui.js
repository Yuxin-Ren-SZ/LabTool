/**
 * LabTools — Shared UI Behaviours (labtools-ui.js)
 * =================================================
 * DOM helpers every tool page uses: toast, status, tabs/steps, segmented
 * controls, dropzone, file list, number steppers, Enter-to-advance, copy buttons,
 * prompt/confirm dialogs, the restore-session notice, and page init
 * (recent tools, app-bar "Tools" menu, skip link).
 *
 * Plain script; everything is wrapped in an IIFE and only `labtools*`
 * functions are published on `window` (see DESIGN-GUIDE §6.2).
 * Load after labtools-common.js (and labtools-registry.js for the menu).
 * `labtoolsInitPage()` runs automatically on DOMContentLoaded.
 *
 * Extras beyond the guide (additive):
 *   labtoolsToast(..., { action: { label, onAction } }) → { dismiss() }
 *   labtoolsRecentTools() → string[]    recent tool ids, newest first
 *   LABTOOLS_RECENT_KEY                 'labtools:recent-tools:v1'
 */

(function () {
  'use strict';

  if (typeof window === 'undefined') return;

  var RECENT_KEY = 'labtools:recent-tools:v1';
  var RECENT_MAX = 8;
  var TOAST_MAX = 3;
  var TONES = ['info', 'success', 'warn', 'danger'];
  var uidCounter = 0;

  // ─── Small internals ──────────────────────────────────────────────────────

  function uid(prefix) {
    uidCounter += 1;
    return (prefix || 'lt') + '-' + Date.now().toString(36) + '-' + uidCounter;
  }

  function resolveEl(elOrSelector, root) {
    if (!elOrSelector) return null;
    if (typeof elOrSelector === 'string') {
      try { return (root || document).querySelector(elOrSelector); } catch (_) { return null; }
    }
    return elOrSelector;
  }

  function store() {
    if (typeof window.labtoolsStore === 'object' && window.labtoolsStore) return window.labtoolsStore;
    return {
      get: function (k, fb) {
        try { var raw = window.localStorage.getItem(k); return raw === null ? fb : JSON.parse(raw); }
        catch (_) { return fb; }
      },
      set: function (k, v) {
        try { window.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; }
      },
      remove: function (k) { try { window.localStorage.removeItem(k); } catch (_) { /* ignore */ } },
    };
  }

  function relTime(ts) {
    if (typeof window.labtoolsRelativeTime === 'function') return window.labtoolsRelativeTime(ts);
    return '';
  }

  var FOCUSABLE = 'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]),' +
    ' select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"]),' +
    ' [contenteditable="true"]';

  function isVisible(el) {
    if (!el || el.hidden) return false;
    if (el.closest && el.closest('[hidden], [inert]')) return false;
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  function focusables(root) {
    return Array.prototype.slice.call(root.querySelectorAll(FOCUSABLE)).filter(isVisible);
  }

  /** Keep Tab / Shift+Tab inside `container`. Returns a remover. */
  function trapFocus(container) {
    function onKey(e) {
      if (e.key !== 'Tab') return;
      var items = focusables(container);
      if (!items.length) { e.preventDefault(); return; }
      var first = items[0];
      var last = items[items.length - 1];
      var active = document.activeElement;
      if (e.shiftKey && (active === first || !container.contains(active))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (active === last || !container.contains(active))) {
        e.preventDefault(); first.focus();
      }
    }
    container.addEventListener('keydown', onKey);
    return function () { container.removeEventListener('keydown', onKey); };
  }

  function restoreFocus(el) {
    if (el && el.isConnected && typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
    }
  }

  function supportsDialog() {
    try {
      return typeof window.HTMLDialogElement === 'function' &&
        typeof document.createElement('dialog').showModal === 'function';
    } catch (_) { return false; }
  }

  // ─── Toast ────────────────────────────────────────────────────────────────

  var toastRegion = null;

  function ensureToastRegion() {
    if (toastRegion && toastRegion.isConnected) return { el: toastRegion, fresh: false };
    toastRegion = document.querySelector('.lt-toast-region');
    if (toastRegion) return { el: toastRegion, fresh: false };
    toastRegion = document.createElement('div');
    toastRegion.className = 'lt-toast-region';
    toastRegion.setAttribute('role', 'status');
    toastRegion.setAttribute('aria-live', 'polite');
    toastRegion.setAttribute('aria-relevant', 'additions');
    document.body.appendChild(toastRegion);
    return { el: toastRegion, fresh: true };
  }

  /**
   * Show a transient message in a shared `role="status"` live region.
   * Up to three toasts stack; repeating the newest message restarts its timer
   * instead of stacking a duplicate. Hovering or focusing a toast pauses it.
   *
   * @param {string} message
   * @param {{
   *   tone?: 'info'|'success'|'warn'|'danger',
   *   duration?: number,
   *   action?: {label: string, onAction: function(): void}
   * }} [opts] duration defaults to 2600 ms (6000 ms with an action; 0 = sticky)
   * @returns {{dismiss: function(): void, el: (HTMLElement|null)}}
   */
  function labtoolsToast(message, opts) {
    var o = opts || {};
    var text = message === null || message === undefined ? '' : String(message);
    if (typeof document === 'undefined' || !document.body) {
      console.log('[toast]', text);
      return { dismiss: function () {}, el: null };
    }
    var tone = TONES.indexOf(o.tone) !== -1 ? o.tone : 'info';
    var action = o.action && o.action.label ? o.action : null;
    var duration = typeof o.duration === 'number' ? o.duration : (action ? 6000 : 2600);
    var region = ensureToastRegion();

    // Same message as the newest toast → restart it instead of stacking.
    var lastEl = region.el.lastElementChild;
    if (!action && lastEl && lastEl._ltToast && lastEl._ltToast.text === text &&
        lastEl._ltToast.tone === tone && !lastEl.classList.contains('is-leaving')) {
      lastEl._ltToast.restart();
      return { dismiss: lastEl._ltToast.dismiss, el: lastEl };
    }

    var el = document.createElement('div');
    el.className = 'lt-toast';
    el.setAttribute('data-tone', tone);
    if (tone === 'danger') el.setAttribute('role', 'alert');
    var msg = document.createElement('span');
    msg.className = 'lt-toast-msg';
    msg.textContent = text;
    el.appendChild(msg);

    var timer = null;
    var closed = false;
    function dismiss() {
      if (closed) return;
      closed = true;
      if (timer) clearTimeout(timer);
      el.classList.add('is-leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 180);
    }
    function start() {
      if (timer) clearTimeout(timer);
      if (duration > 0) timer = setTimeout(dismiss, duration);
    }
    function pause() { if (timer) { clearTimeout(timer); timer = null; } }

    if (action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lt-toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', function () {
        dismiss();
        try { if (typeof action.onAction === 'function') action.onAction(); }
        catch (err) { console.error('Toast action failed:', err); }
      });
      el.appendChild(btn);
    }

    el._ltToast = { text: text, tone: tone, restart: start, dismiss: dismiss };
    el.addEventListener('mouseenter', pause);
    el.addEventListener('mouseleave', start);
    el.addEventListener('focusin', pause);
    el.addEventListener('focusout', start);

    function mount() {
      region.el.appendChild(el);
      while (region.el.children.length > TOAST_MAX) {
        var oldest = region.el.firstElementChild;
        if (oldest && oldest._ltToast) oldest._ltToast.dismiss();
        if (oldest && oldest.parentNode) oldest.parentNode.removeChild(oldest);
      }
      start();
    }
    // A live region created in the same tick may miss its first message.
    if (region.fresh) setTimeout(mount, 60); else mount();
    return { dismiss: dismiss, el: el };
  }

  // ─── Status ───────────────────────────────────────────────────────────────

  /**
   * Fill a `.lt-status` element. An empty message hides it.
   *
   * @param {HTMLElement|string} el element or selector
   * @param {string} message
   * @param {'info'|'success'|'warn'|'danger'} [tone='info']
   */
  function labtoolsSetStatus(el, message, tone) {
    var node = resolveEl(el);
    if (!node) return;
    var text = message === null || message === undefined ? '' : String(message);
    node.textContent = text;
    node.setAttribute('data-tone', TONES.indexOf(tone) !== -1 ? tone : 'info');
    node.hidden = !text;
  }

  // ─── Tabs / steps ─────────────────────────────────────────────────────────

  /**
   * Wire a `.lt-steps` or `.lt-tabs` tablist.
   * Tab ids are the button ids without the 'tab-' prefix; panels come from
   * `aria-controls` (or `panel-<id>`) and are toggled with [hidden].
   * Arrow keys / Home / End move focus; Enter / Space / click select.
   * Disabled tabs (`aria-disabled="true"`) stay focusable but cannot be selected.
   *
   * @param {HTMLElement|string} navEl
   * @param {{
   *   onChange?: function(string, (string|null)): void,
   *   initial?: string,
   *   canLeave?: function(string, string): (boolean|Promise<boolean>)
   * }} [opts]
   * @returns {{
   *   select: function(string, {focus?: boolean, force?: boolean}=): Promise<boolean>,
   *   current: function(): (string|null),
   *   setDone: function(string, boolean): void,
   *   setDisabled: function(string, boolean): void
   * }}
   */
  function labtoolsTabs(navEl, opts) {
    var o = opts || {};
    var nav = resolveEl(navEl);
    var stub = {
      select: function () { return Promise.resolve(false); },
      current: function () { return null; },
      setDone: function () {}, setDisabled: function () {},
    };
    if (!nav) { console.error('labtoolsTabs: tablist not found', navEl); return stub; }
    if (!nav.getAttribute('role')) nav.setAttribute('role', 'tablist');

    function tabs() {
      var list = Array.prototype.slice.call(nav.querySelectorAll('[role="tab"]'));
      if (!list.length) {
        list = Array.prototype.slice.call(nav.querySelectorAll('.lt-step, .lt-tab'));
        list.forEach(function (t) { t.setAttribute('role', 'tab'); });
      }
      return list;
    }
    function idOf(tab) {
      return (tab.id || tab.getAttribute('data-tab') || '').replace(/^tab-/, '');
    }
    function find(id) {
      var list = tabs();
      for (var i = 0; i < list.length; i++) if (idOf(list[i]) === id) return list[i];
      return null;
    }
    function panelOf(tab) {
      var pid = tab.getAttribute('aria-controls');
      return (pid && document.getElementById(pid)) || document.getElementById('panel-' + idOf(tab));
    }
    function isDisabled(tab) {
      return tab.getAttribute('aria-disabled') === 'true' || tab.disabled;
    }

    tabs().forEach(function (tab) {
      if (tab.tagName === 'BUTTON' && !tab.getAttribute('type')) tab.setAttribute('type', 'button');
      var panel = panelOf(tab);
      if (panel) {
        if (!panel.getAttribute('role')) panel.setAttribute('role', 'tabpanel');
        if (tab.id && !panel.getAttribute('aria-labelledby')) panel.setAttribute('aria-labelledby', tab.id);
        if (!tab.getAttribute('aria-controls') && panel.id) tab.setAttribute('aria-controls', panel.id);
      }
    });

    var current = null;

    function render(id) {
      tabs().forEach(function (tab) {
        var sel = idOf(tab) === id;
        tab.setAttribute('aria-selected', sel ? 'true' : 'false');
        tab.tabIndex = sel ? 0 : -1;
        tab.classList.toggle('is-active', sel);
        var panel = panelOf(tab);
        if (panel) panel.hidden = !sel;
      });
    }

    function select(id, selOpts) {
      var so = selOpts || {};
      var tab = find(id);
      if (!tab) return Promise.resolve(false);
      if (isDisabled(tab) && !so.force) return Promise.resolve(false);
      if (id === current) { if (so.focus) tab.focus(); return Promise.resolve(true); }
      var from = current;
      var gate = (from !== null && typeof o.canLeave === 'function' && !so.force)
        ? Promise.resolve().then(function () { return o.canLeave(from, id); })
        : Promise.resolve(true);
      return gate.then(function (ok) {
        if (!ok || current !== from) return false;
        current = id;
        render(id);
        if (so.focus) tab.focus();
        if (typeof o.onChange === 'function') {
          try { o.onChange(id, from); } catch (err) { console.error('labtoolsTabs onChange failed:', err); }
        }
        return true;
      }, function (err) {
        console.error('labtoolsTabs canLeave failed:', err);
        return false;
      });
    }

    // Initial selection (no onChange).
    var initial = o.initial && find(o.initial) ? o.initial : null;
    if (!initial) {
      var pre = tabs().filter(function (t) { return t.getAttribute('aria-selected') === 'true'; })[0];
      if (pre) initial = idOf(pre);
    }
    if (!initial) {
      var firstEnabled = tabs().filter(function (t) { return !isDisabled(t); })[0] || tabs()[0];
      if (firstEnabled) initial = idOf(firstEnabled);
    }
    if (initial) { current = initial; render(initial); }

    nav.addEventListener('click', function (e) {
      var tab = e.target.closest('[role="tab"]');
      if (!tab || !nav.contains(tab)) return;
      if (isDisabled(tab)) { e.preventDefault(); return; }
      select(idOf(tab));
    });

    nav.addEventListener('keydown', function (e) {
      var tab = e.target.closest('[role="tab"]');
      if (!tab || !nav.contains(tab)) return;
      var list = tabs();
      var i = list.indexOf(tab);
      var next = null;
      switch (e.key) {
        case 'ArrowRight': case 'ArrowDown': next = list[(i + 1) % list.length]; break;
        case 'ArrowLeft': case 'ArrowUp': next = list[(i - 1 + list.length) % list.length]; break;
        case 'Home': next = list[0]; break;
        case 'End': next = list[list.length - 1]; break;
        default: return;
      }
      e.preventDefault();
      if (next) {
        list.forEach(function (t) { t.tabIndex = t === next ? 0 : -1; });
        next.focus();
      }
    });

    // When focus leaves the tablist, the selected tab is the tab stop again.
    nav.addEventListener('focusout', function (e) {
      if (e.relatedTarget && nav.contains(e.relatedTarget)) return;
      tabs().forEach(function (t) { t.tabIndex = idOf(t) === current ? 0 : -1; });
    });

    function setDone(id, done) {
      var tab = find(id);
      if (!tab) return;
      tab.classList.toggle('is-done', !!done);
      var sr = tab.querySelector('.lt-step-sr');
      if (done && !sr) {
        sr = document.createElement('span');
        sr.className = 'lt-sr-only lt-step-sr';
        sr.textContent = ' (done)';
        tab.appendChild(sr);
      } else if (!done && sr) {
        sr.parentNode.removeChild(sr);
      }
    }

    function setDisabled(id, disabled) {
      var tab = find(id);
      if (!tab) return;
      if (disabled) tab.setAttribute('aria-disabled', 'true');
      else tab.removeAttribute('aria-disabled');
    }

    return {
      select: select,
      current: function () { return current; },
      setDone: setDone,
      setDisabled: setDisabled,
    };
  }

  // ─── Segmented / pills / tiles (radiogroup) ──────────────────────────────

  /**
   * Give a `.lt-segmented`, `.lt-pill-group` or `.lt-tile-group` radiogroup
   * semantics: role="radiogroup"/"radio", aria-checked, `.active` class,
   * roving tabindex, arrow keys / Home / End select. Option values come from
   * `data-value` (falling back to the trimmed text).
   *
   * @param {HTMLElement|string} el
   * @param {{value?: string, onChange?: function(string): void}} [opts]
   * @returns {{get: function(): (string|null), set: function(string, {silent?: boolean}=): void}}
   */
  function labtoolsSegmented(el, opts) {
    var o = opts || {};
    var group = resolveEl(el);
    if (!group) {
      console.error('labtoolsSegmented: element not found', el);
      return { get: function () { return null; }, set: function () {} };
    }
    group.setAttribute('role', 'radiogroup');

    function options() {
      var list = Array.prototype.slice.call(
        group.querySelectorAll('.lt-segmented-btn, .lt-pill, .lt-tile, [role="radio"], [data-value]'));
      if (!list.length) list = Array.prototype.slice.call(group.querySelectorAll('button'));
      return list.filter(function (b, i, arr) { return arr.indexOf(b) === i; });
    }
    function valueOf(btn) {
      var v = btn.getAttribute('data-value');
      return v !== null ? v : (btn.textContent || '').trim();
    }
    function isDisabled(btn) { return btn.disabled || btn.getAttribute('aria-disabled') === 'true'; }

    var value = null;
    function render() {
      var list = options();
      var hasChecked = list.some(function (b) { return valueOf(b) === value; });
      list.forEach(function (b, i) {
        var on = valueOf(b) === value;
        if (b.tagName === 'BUTTON' && !b.getAttribute('type')) b.setAttribute('type', 'button');
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.classList.toggle('active', on);
        b.tabIndex = (on || (!hasChecked && i === 0)) ? 0 : -1;
      });
    }
    function set(v, setOpts) {
      var next = v === null || v === undefined ? null : String(v);
      var changed = next !== value;
      value = next;
      render();
      if (changed && !(setOpts && setOpts.silent) && typeof o.onChange === 'function') {
        try { o.onChange(value); } catch (err) { console.error('labtoolsSegmented onChange failed:', err); }
      }
    }

    var initial = o.value !== undefined && o.value !== null ? String(o.value) : null;
    if (initial === null) {
      var pre = options().filter(function (b) {
        return b.classList.contains('active') || b.getAttribute('aria-checked') === 'true';
      })[0];
      if (pre) initial = valueOf(pre);
    }
    if (initial === null && options()[0]) initial = valueOf(options()[0]);
    value = initial;
    render();

    group.addEventListener('click', function (e) {
      var btn = e.target.closest('[role="radio"]');
      if (!btn || !group.contains(btn) || isDisabled(btn)) return;
      set(valueOf(btn));
    });
    group.addEventListener('keydown', function (e) {
      var btn = e.target.closest('[role="radio"]');
      if (!btn || !group.contains(btn)) return;
      var list = options().filter(function (b) { return !isDisabled(b); });
      var i = list.indexOf(btn);
      var next = null;
      switch (e.key) {
        case 'ArrowRight': case 'ArrowDown': next = list[(i + 1) % list.length]; break;
        case 'ArrowLeft': case 'ArrowUp': next = list[(i - 1 + list.length) % list.length]; break;
        case 'Home': next = list[0]; break;
        case 'End': next = list[list.length - 1]; break;
        default: return;
      }
      e.preventDefault();
      if (next) { set(valueOf(next)); next.focus(); }
    });

    return { get: function () { return value; }, set: set };
  }

  // ─── Dropzone ─────────────────────────────────────────────────────────────

  // ─── Dropzone & file list (D-24) ──────────────────────────────────────────

  function canUseOpenPicker() {
    return !!(window.isSecureContext && typeof window.showOpenFilePicker === 'function');
  }

  /**
   * Build the "open the file picker" action. With `startIn` (opt-in, D-24) the
   * File System Access picker is used where available: it opens in `startIn`
   * (e.g. 'downloads') the first time and in the last folder picked with the
   * same `pickerId` after that. Anywhere else, or when that picker fails, the
   * plain file input opens (the OS dialog remembers its own last folder).
   */
  function makeOpener(input, o, multiple, deliver) {
    function plain() { try { input.click(); } catch (_) { /* ignore */ } }
    return function open() {
      if (!o.startIn || !canUseOpenPicker()) { plain(); return; }
      var pickerOpts = { multiple: !!multiple, startIn: o.startIn };
      if (o.pickerId) pickerOpts.id = o.pickerId;
      if (o.pickerTypes) pickerOpts.types = o.pickerTypes;
      var picked;
      try { picked = window.showOpenFilePicker(pickerOpts); } catch (err) { plain(); return; }
      Promise.resolve(picked).then(function (handles) {
        return Promise.all(handles.map(function (h) { return h.getFile(); }));
      }).then(function (files) { deliver(files); }, function (err) {
        if (!err || err.name !== 'AbortError') plain();
      });
    };
  }

  /**
   * Wire a `.lt-dropzone` (DESIGN-GUIDE §7.3, D-24). A visible "Select file…"
   * button is injected (keyboard / screen-reader control); clicking anywhere
   * else on the zone opens the picker too, and drag-over toggles
   * `.is-dragover`. A drop and the input's 'change' event both deliver files
   * (tests dispatch 'change' on the input directly, so put all parsing in
   * onFiles). `accept` applies to the picker only — validate dropped files in
   * onFiles.
   *
   * Single-file zones (the default) reject a drop of several files with a
   * toast, and once `setLoaded()` has been called they ask before a new file
   * replaces the loaded one (`confirmReplace: false` turns that off).
   * Multi-file zones deliver everything; the tool decides whether it adds or
   * replaces (see labtoolsFileList for an ordered list).
   *
   * @param {HTMLElement|string} el
   * @param {{
   *   input?: (HTMLInputElement|string),
   *   accept?: string,
   *   multiple?: boolean,
   *   buttonLabel?: string,
   *   confirmReplace?: boolean,
   *   startIn?: string, pickerId?: string, pickerTypes?: Array<object>,
   *   onFiles: function(File[]): void
   * }} opts
   * @returns {{reset: function(): void, setLoaded: function(string): void, open: function(): void}}
   */
  function labtoolsDropzone(el, opts) {
    var o = opts || {};
    var zone = resolveEl(el);
    var noop = { reset: function () {}, setLoaded: function () {}, open: function () {} };
    if (!zone) { console.error('labtoolsDropzone: element not found', el); return noop; }
    var input = resolveEl(o.input, zone) || resolveEl(o.input) || zone.querySelector('input[type="file"]');
    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      zone.appendChild(input);
    }
    var multiple = !!o.multiple;
    if (o.accept) input.setAttribute('accept', o.accept);
    input.multiple = multiple;
    input.classList.add('lt-dropzone-input');
    input.tabIndex = -1;

    var titleEl = zone.querySelector('.lt-dropzone-title');
    var originalTitle = titleEl ? titleEl.textContent : '';
    var loaded = false;

    // The visible button is the accessible control; the zone is a mouse/drop target.
    var button = zone.querySelector('[data-lt-dropzone-select]');
    if (!button) {
      var actions = document.createElement('span');
      actions.className = 'lt-dropzone-actions';
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'lt-btn lt-btn-secondary lt-btn-sm';
      button.setAttribute('data-lt-dropzone-select', '');
      button.textContent = o.buttonLabel || (multiple ? 'Select files…' : 'Select file…');
      actions.appendChild(button);
      zone.appendChild(actions); // after the copy; the input is visually hidden wherever it sits
    }
    if (zone.getAttribute('role') === 'button') zone.removeAttribute('role');
    if (zone.getAttribute('tabindex') === '0') zone.removeAttribute('tabindex');
    if (zone.hasAttribute('aria-label') && !zone.getAttribute('role')) zone.setAttribute('role', 'group');

    function emit(files) {
      if (typeof o.onFiles !== 'function') return;
      try { o.onFiles(files); } catch (err) { console.error('labtoolsDropzone onFiles failed:', err); }
    }
    function deliver(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      // Clear the input so picking the same file again still fires 'change'.
      try { input.value = ''; } catch (_) { /* ignore */ }
      if (!files.length) return;
      if (!multiple && files.length > 1) {
        labtoolsToast('This tool reads one file at a time. Choose just one.', { tone: 'warn', duration: 4000 });
        return;
      }
      if (!multiple && loaded && o.confirmReplace !== false) {
        labtoolsConfirmDialog({
          title: 'Replace the loaded file?',
          message: '“' + files[0].name + '” will replace the file that is loaded now.',
          confirmText: 'Replace',
        }).then(function (ok) { if (ok) emit(files); });
        return;
      }
      emit(files);
    }
    var open = makeOpener(input, o, multiple, deliver);

    button.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); open(); });
    zone.addEventListener('click', function (e) {
      if (e.target === input) return;
      var interactive = e.target.closest('a, button, input, select, textarea, label');
      if (interactive && interactive !== zone && zone.contains(interactive)) return;
      open();
    });

    var depth = 0;
    zone.addEventListener('dragenter', function (e) {
      e.preventDefault(); depth += 1; zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragleave', function () {
      depth = Math.max(0, depth - 1);
      if (!depth) zone.classList.remove('is-dragover');
    });
    zone.addEventListener('drop', function (e) {
      e.preventDefault();
      depth = 0;
      zone.classList.remove('is-dragover');
      deliver(e.dataTransfer && e.dataTransfer.files);
    });
    input.addEventListener('change', function () { deliver(input.files); });

    return {
      reset: function () {
        loaded = false;
        try { input.value = ''; } catch (_) { /* ignore */ }
        zone.classList.remove('is-loaded', 'is-dragover');
        if (titleEl) titleEl.textContent = originalTitle;
      },
      setLoaded: function (label) {
        loaded = true;
        zone.classList.add('is-loaded');
        if (titleEl && label) titleEl.textContent = String(label);
      },
      open: open,
    };
  }

  /**
   * Ordered multi-file list with a compact add zone (D-24). Dropping or
   * selecting files always appends; each row has ✕ (remove) and, with
   * `reorderable`, a drag handle plus ↑/↓ buttons. A file with the same name
   * and size as one already listed is still added, flagged "Duplicate", and
   * announced with a toast. `onChange(entries)` runs after every change.
   * Entries are { id, file, name, size, duplicate } (labtoolsFileListAdd).
   *
   * @param {HTMLElement|string} el  empty container
   * @param {{
   *   accept?: string, reorderable?: boolean, label?: string,
   *   title?: string, sub?: string, icon?: string, buttonLabel?: string,
   *   startIn?: string, pickerId?: string, pickerTypes?: Array<object>,
   *   describe?: function(object): ({meta?: string, error?: string}|null),
   *   onChange?: function(Array<object>): void
   * }} opts
   * @returns {{add: function(File[]): Array<object>, files: function(): Array<object>,
   *   remove: function(string): void, move: function(string, number): void,
   *   clear: function(): void, refresh: function(): void, open: function(): void}}
   */
  function labtoolsFileList(el, opts) {
    var o = opts || {};
    var root = resolveEl(el);
    var noopApi = { add: function () { return []; }, files: function () { return []; }, remove: function () {},
      move: function () {}, clear: function () {}, refresh: function () {}, open: function () {} };
    if (!root) { console.error('labtoolsFileList: element not found', el); return noopApi; }
    var esc = window.labtoolsEscapeHtml || function (v) { return String(v); };
    var list = [];
    var dragId = null;

    root.classList.add('lt-filelist');
    root.innerHTML = '';
    var ol = document.createElement('ol');
    ol.className = 'lt-filelist-items';
    ol.setAttribute('aria-label', o.label || 'Files');
    var zoneEl = document.createElement('div');
    zoneEl.className = 'lt-dropzone lt-dropzone--compact';
    zoneEl.innerHTML = '<span class="lt-dropzone-icon" aria-hidden="true">' + esc(o.icon || '📄') + '</span>' +
      '<span class="lt-dropzone-copy"><span class="lt-dropzone-title">' + esc(o.title || 'Drop files here') + '</span>' +
      (o.sub ? '<span class="lt-dropzone-sub">' + esc(o.sub) + '</span>' : '') + '</span>';
    root.appendChild(ol);
    root.appendChild(zoneEl);
    var zone = labtoolsDropzone(zoneEl, {
      accept: o.accept, multiple: true, buttonLabel: o.buttonLabel || 'Select files…',
      startIn: o.startIn, pickerId: o.pickerId, pickerTypes: o.pickerTypes,
      onFiles: function (files) { add(files); },
    });

    function changed() {
      render();
      if (typeof o.onChange === 'function') {
        try { o.onChange(list.slice()); } catch (err) { console.error('labtoolsFileList onChange failed:', err); }
      }
    }

    function add(files) {
      var res = window.labtoolsFileListAdd(list, files);
      if (!res.added.length) return [];
      list = res.list;
      changed();
      if (res.duplicates.length) {
        var msg = res.duplicates.length === 1
          ? 'Added “' + res.duplicates[0].name + '” again. Remove it if that wasn’t intended.'
          : 'Added ' + res.duplicates.length + ' files that are already in the list. Remove them if that wasn’t intended.';
        labtoolsToast(msg, { tone: 'warn', duration: 5000 });
      }
      return res.added;
    }

    function rowHtml(e, i) {
      var d = (typeof o.describe === 'function' && o.describe(e)) || {};
      var name = esc(e.name);
      var meta = d.error ? '<span class="lt-filelist-error">' + esc(d.error) + '</span>'
        : (d.meta ? '<span class="lt-filelist-meta">' + esc(d.meta) + '</span>' : '');
      var reorder = o.reorderable && list.length > 1;
      return '<li class="lt-filelist-item' + (e.duplicate ? ' is-duplicate' : '') + (d.error ? ' is-error' : '') +
        '" data-id="' + esc(e.id) + '"' + (reorder ? ' draggable="true"' : '') + '>' +
        (reorder ? '<span class="lt-filelist-handle" aria-hidden="true" title="Drag to reorder">⠿</span>' : '') +
        '<span class="lt-filelist-order">' + (i + 1) + '.</span>' +
        '<span class="lt-filelist-body"><span class="lt-filelist-name" title="' + name + '">' + name + '</span>' + meta + '</span>' +
        (e.duplicate ? '<span class="lt-badge lt-badge-yellow">Duplicate</span>' : '') +
        (reorder ? '<span class="lt-filelist-move">' +
          '<button type="button" class="lt-filelist-btn" data-act="up" aria-label="Move ' + name + ' up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="lt-filelist-btn" data-act="down" aria-label="Move ' + name + ' down"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '</span>' : '') +
        '<button type="button" class="lt-filelist-btn lt-filelist-remove" data-act="remove" aria-label="Remove ' + name + '" title="Remove">✕</button>' +
        '</li>';
    }

    function render() {
      ol.innerHTML = list.map(rowHtml).join('');
      ol.hidden = !list.length;
      root.classList.toggle('has-files', list.length > 0);
    }

    function focusRow(id, act) {
      var row = ol.querySelector('[data-id="' + id + '"]');
      var target = row && row.querySelector('[data-act="' + act + '"]:not([disabled])');
      if (!target && row) target = row.querySelector('[data-act="remove"]');
      if (target) target.focus();
    }

    ol.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn || !ol.contains(btn)) return;
      var row = btn.closest('[data-id]');
      var id = row && row.getAttribute('data-id');
      var index = list.findIndex(function (x) { return x.id === id; });
      if (index === -1) return;
      var act = btn.getAttribute('data-act');
      if (act === 'remove') {
        var next = list[index + 1] || list[index - 1];
        list = window.labtoolsFileListRemove(list, id);
        changed();
        if (next) focusRow(next.id, 'remove');
        else { var sel = zoneEl.querySelector('[data-lt-dropzone-select]'); if (sel) sel.focus(); }
      } else if (act === 'up' || act === 'down') {
        list = window.labtoolsFileListMove(list, id, index + (act === 'up' ? -1 : 1));
        changed();
        focusRow(id, act);
      }
    });

    // Drag to reorder (rows) — and dropping files on the list adds them.
    function hasFiles(e) {
      var types = e.dataTransfer && e.dataTransfer.types;
      return !!types && Array.prototype.indexOf.call(types, 'Files') !== -1;
    }
    function clearMarks() {
      Array.prototype.forEach.call(ol.querySelectorAll('.is-drop-before, .is-drop-after, .is-dragging'), function (r) {
        r.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging');
      });
    }
    function dropTarget(e) {
      var row = e.target.closest && e.target.closest('[data-id]');
      if (!row || !ol.contains(row)) return null;
      var rect = row.getBoundingClientRect();
      return { row: row, after: e.clientY > rect.top + rect.height / 2 };
    }
    ol.addEventListener('dragstart', function (e) {
      var row = e.target.closest && e.target.closest('[data-id]');
      if (!row || !o.reorderable) return;
      dragId = row.getAttribute('data-id');
      row.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', row.querySelector('.lt-filelist-name').textContent); } catch (_) { /* ignore */ }
      }
    });
    ol.addEventListener('dragover', function (e) {
      if (!dragId && !hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = dragId ? 'move' : 'copy';
      if (!dragId) return;
      var t = dropTarget(e);
      Array.prototype.forEach.call(ol.querySelectorAll('.is-drop-before, .is-drop-after'), function (r) {
        r.classList.remove('is-drop-before', 'is-drop-after');
      });
      if (t && t.row.getAttribute('data-id') !== dragId) t.row.classList.add(t.after ? 'is-drop-after' : 'is-drop-before');
    });
    ol.addEventListener('drop', function (e) {
      if (!dragId) {
        if (!hasFiles(e)) return;
        e.preventDefault();
        add(e.dataTransfer.files);
        return;
      }
      e.preventDefault();
      var t = dropTarget(e);
      var id = dragId;
      dragId = null;
      clearMarks();
      if (!t) return;
      var from = list.findIndex(function (x) { return x.id === id; });
      var to = list.findIndex(function (x) { return x.id === t.row.getAttribute('data-id'); }) + (t.after ? 1 : 0);
      if (from < to) to -= 1;
      if (from === -1 || from === to) return;
      list = window.labtoolsFileListMove(list, id, to);
      changed();
    });
    ol.addEventListener('dragend', function () { dragId = null; clearMarks(); });

    render();
    return {
      add: add,
      files: function () { return list.slice(); },
      remove: function (id) { var n = window.labtoolsFileListRemove(list, id); if (n.length !== list.length) { list = n; changed(); } },
      move: function (id, index) { list = window.labtoolsFileListMove(list, id, index); changed(); },
      clear: function () { if (!list.length) return; list = []; zone.reset(); changed(); },
      refresh: render,
      open: zone.open,
    };
  }

  // ─── Number steppers ──────────────────────────────────────────────────────

  function decimalsOf(n) {
    var s = String(n);
    if (s.indexOf('e-') !== -1) return parseInt(s.split('e-')[1], 10) || 0;
    var dot = s.indexOf('.');
    return dot === -1 ? 0 : s.length - dot - 1;
  }

  /**
   * Enhance every `.lt-number` under `root`: its `[data-step]` buttons add
   * data-step × the input's `step` (1 when step is missing/"any"), clamp to
   * min/max, and dispatch bubbling 'input' and 'change' events. Safe to call
   * repeatedly (already-enhanced wrappers are skipped).
   *
   * @param {ParentNode} [root=document]
   */
  function labtoolsNumberSteppers(root) {
    var scope = resolveEl(root) || document;
    var wrappers = scope.matches && scope.matches('.lt-number') ? [scope]
      : Array.prototype.slice.call(scope.querySelectorAll('.lt-number'));
    wrappers.forEach(function (wrap) {
      if (wrap.getAttribute('data-lt-enhanced') === '1') return;
      wrap.setAttribute('data-lt-enhanced', '1');
      wrap.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-step]');
        if (!btn || !wrap.contains(btn) || btn.disabled) return;
        var input = wrap.querySelector('input');
        if (!input || input.disabled || input.readOnly) return;
        var parse = typeof window.labtoolsParseNumber === 'function'
          ? window.labtoolsParseNumber : function (v) { return parseFloat(v); };
        var stepAttr = parseFloat(input.getAttribute('step'));
        var unit = Number.isFinite(stepAttr) && stepAttr > 0 ? stepAttr : 1;
        var delta = (parseFloat(btn.getAttribute('data-step')) || 0) * unit;
        var current = parse(input.value);
        if (!Number.isFinite(current)) current = 0;
        var next = current + delta;
        var min = parseFloat(input.getAttribute('min'));
        var max = parseFloat(input.getAttribute('max'));
        if (Number.isFinite(min)) next = Math.max(min, next);
        if (Number.isFinite(max)) next = Math.min(max, next);
        var places = Math.max(decimalsOf(unit), decimalsOf(delta), decimalsOf(current));
        next = Number(next.toFixed(Math.min(places, 10)));
        input.value = String(next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  }

  // ─── Enter advances ───────────────────────────────────────────────────────

  /**
   * Pressing Enter in an input or select under `root` moves focus to the next
   * field (and selects its text). On the last field `onLast()` is called.
   * Textareas, buttons, IME composition, already-handled events, and fields
   * inside a <dialog> (unless `root` itself is inside that dialog) or a
   * form[method=dialog] are left alone.
   *
   * @param {ParentNode|string} [root=document]
   * @param {{onLast?: function(HTMLElement): void}} [opts]
   */
  function labtoolsEnterAdvances(root, opts) {
    var o = opts || {};
    var scope = resolveEl(root) || document;
    var FIELD = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"])' +
      ':not([type="file"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])';
    scope.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing ||
          e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
      var t = e.target;
      if (!t || !(t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      // Leave dialogs alone: Enter submits a prompt dialog's form.
      var dlg = t.closest('dialog');
      if (dlg && !(scope !== document && dlg.contains(scope))) return;
      if (t.closest('form[method="dialog" i]')) return;
      if (t.type === 'checkbox' || t.type === 'radio' || t.type === 'file' || t.type === 'submit') return;
      var fields = Array.prototype.slice.call(scope.querySelectorAll(FIELD)).filter(isVisible);
      var i = fields.indexOf(t);
      if (i === -1) return;
      e.preventDefault();
      var next = fields[i + 1];
      if (next) {
        next.focus();
        if (typeof next.select === 'function' && next.tagName === 'INPUT') {
          try { next.select(); } catch (_) { /* number inputs in some browsers */ }
        }
      } else if (typeof o.onLast === 'function') {
        o.onLast(t);
      }
    });
  }

  // ─── Copy button ──────────────────────────────────────────────────────────

  /**
   * Copy text on click. Shows "Copied" on the button for 1.5 s; a danger
   * toast explains failures. `getText` may return a string or a Promise.
   *
   * @param {HTMLElement|string} button
   * @param {function(): (string|Promise<string>)} getText
   */
  function labtoolsCopyButton(button, getText) {
    var btn = resolveEl(button);
    if (!btn) { console.error('labtoolsCopyButton: button not found', button); return; }
    var original = null;
    var timer = null;
    btn.addEventListener('click', function () {
      Promise.resolve()
        .then(function () { return typeof getText === 'function' ? getText() : ''; })
        .then(function (text) {
          if (text === null || text === undefined || text === '') {
            labtoolsToast('Nothing to copy yet', { tone: 'info' });
            return null;
          }
          var copy = typeof window.labtoolsCopyText === 'function'
            ? window.labtoolsCopyText
            : function (t) { return navigator.clipboard.writeText(t); };
          return copy(String(text)).then(function () { return true; });
        })
        .then(function (ok) {
          if (!ok) return;
          if (original === null) original = btn.innerHTML;
          btn.textContent = '✓ Copied';
          btn.classList.add('is-copied');
          if (timer) clearTimeout(timer);
          timer = setTimeout(function () {
            btn.innerHTML = original;
            btn.classList.remove('is-copied');
            original = null;
          }, 1500);
        })
        .catch(function (err) {
          console.error('Copy failed:', err);
          labtoolsToast('Couldn’t copy — your browser blocked clipboard access', { tone: 'danger' });
        });
    });
  }

  // ─── Dialogs ──────────────────────────────────────────────────────────────

  function buildDialog(titleText) {
    var dlg = document.createElement('dialog');
    dlg.className = 'lt-dialog';
    var titleId = uid('lt-dialog-title');
    dlg.setAttribute('aria-labelledby', titleId);
    var form = document.createElement('form');
    form.className = 'lt-dialog-form';
    form.method = 'dialog';
    form.noValidate = true;
    var h = document.createElement('h2');
    h.className = 'lt-dialog-title';
    h.id = titleId;
    h.textContent = titleText;
    form.appendChild(h);
    dlg.appendChild(form);
    return { dlg: dlg, form: form, titleId: titleId };
  }

  function buildActions(cancelText, confirmText, confirmClass) {
    var row = document.createElement('div');
    row.className = 'lt-dialog-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'lt-btn lt-btn-secondary';
    cancel.textContent = cancelText;
    var ok = document.createElement('button');
    ok.type = 'submit';
    ok.className = 'lt-btn ' + confirmClass;
    ok.textContent = confirmText;
    row.appendChild(cancel);
    row.appendChild(ok);
    return { row: row, cancel: cancel, ok: ok };
  }

  /** Open a built dialog modally; resolves with getResult() after it closes. */
  function runDialog(dlg, initialFocus, getResult) {
    return new Promise(function (resolve) {
      var opener = document.activeElement;
      var releaseTrap = trapFocus(dlg);
      // Backdrop clicks never dismiss prompt/confirm dialogs (the second click
      // of a double-click on the opener would otherwise close them at once);
      // only the buttons and Escape do. They also must not steal focus from
      // the field the user is typing in.
      dlg.addEventListener('mousedown', function (e) { if (e.target === dlg) e.preventDefault(); });
      dlg.addEventListener('close', function () {
        releaseTrap();
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        restoreFocus(opener);
        resolve(getResult());
      }, { once: true });
      document.body.appendChild(dlg);
      dlg.showModal();
      if (initialFocus) {
        initialFocus.focus();
        if (typeof initialFocus.select === 'function' && initialFocus.tagName === 'INPUT') initialFocus.select();
      }
    });
  }

  /**
   * Ask for a line of text in a modal `<dialog>` (focus trapped, Escape
   * cancels, backdrop clicks are ignored, focus restored afterwards). Empty
   * input is rejected inline. Falls back to window.prompt without <dialog>.
   *
   * @param {{
   *   title?: string, label?: string, value?: string, confirmText?: string,
   *   cancelText?: string, placeholder?: string, message?: string
   * }} [opts]
   * @returns {Promise<string|null>} the trimmed text, or null when cancelled
   */
  function labtoolsPromptDialog(opts) {
    var o = opts || {};
    var title = o.title || 'Enter a name';
    var label = o.label || 'Name';
    var value = o.value === undefined || o.value === null ? '' : String(o.value);
    if (!supportsDialog()) {
      var raw = window.prompt(o.message ? title + '\n' + o.message : title, value);
      if (raw === null || raw === undefined) return Promise.resolve(null);
      var t = String(raw).trim();
      return Promise.resolve(t || null);
    }

    var built = buildDialog(title);
    var form = built.form;
    if (o.message) {
      var p = document.createElement('p');
      p.className = 'lt-dialog-message';
      p.textContent = o.message;
      form.appendChild(p);
    }
    var field = document.createElement('div');
    field.className = 'lt-field';
    var inputId = uid('lt-dialog-input');
    var msgId = uid('lt-dialog-msg');
    var lab = document.createElement('label');
    lab.className = 'lt-label';
    lab.setAttribute('for', inputId);
    lab.textContent = label;
    var input = document.createElement('input');
    input.className = 'lt-input';
    input.id = inputId;
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = value;
    if (o.placeholder) input.placeholder = o.placeholder;
    input.setAttribute('aria-describedby', msgId);
    var msg = document.createElement('p');
    msg.className = 'lt-field-msg';
    msg.id = msgId;
    msg.setAttribute('aria-live', 'polite');
    field.appendChild(lab);
    field.appendChild(input);
    field.appendChild(msg);
    form.appendChild(field);
    var actions = buildActions(o.cancelText || 'Cancel', o.confirmText || 'Save', 'lt-btn-primary');
    form.appendChild(actions.row);

    var result = null;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) {
        field.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        msg.textContent = 'Enter a ' + label.toLowerCase() + ' to continue.';
        input.focus();
        return;
      }
      result = v;
      built.dlg.close();
    });
    input.addEventListener('input', function () {
      if (field.classList.contains('is-invalid') && input.value.trim()) {
        field.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
        msg.textContent = '';
      }
    });
    actions.cancel.addEventListener('click', function () { result = null; built.dlg.close(); });
    built.dlg.addEventListener('cancel', function () { result = null; });
    return runDialog(built.dlg, input, function () { return result; });
  }

  /**
   * Ask a yes/no question in a modal `<dialog>`. With `danger: true` the
   * confirm button is red and Cancel gets initial focus. Escape cancels;
   * backdrop clicks are ignored. Falls back to window.confirm without <dialog>.
   *
   * With `confirmPhrase` (for irreversible actions) the dialog adds a field
   * and the confirm button stays disabled until the user types the phrase
   * exactly (case-sensitive, outer spaces ignored); the field gets initial
   * focus. Without <dialog> it falls back to window.prompt.
   *
   * @param {{
   *   title?: string, message?: string, confirmText?: string,
   *   cancelText?: string, danger?: boolean, confirmPhrase?: string
   * }} [opts]
   * @returns {Promise<boolean>}
   */
  function labtoolsConfirmDialog(opts) {
    var o = opts || {};
    var title = o.title || 'Are you sure?';
    var phrase = o.confirmPhrase ? String(o.confirmPhrase) : '';
    if (!supportsDialog()) {
      if (phrase) {
        var typed = window.prompt((o.message ? title + '\n\n' + o.message : title) +
          '\n\nType “' + phrase + '” to confirm.', '');
        return Promise.resolve(typed !== null && typed !== undefined && String(typed).trim() === phrase);
      }
      return Promise.resolve(!!window.confirm(o.message ? title + '\n\n' + o.message : title));
    }
    if (phrase) return confirmWithPhrase(o, title, phrase);
    var built = buildDialog(title);
    var form = built.form;
    if (o.message) {
      var p = document.createElement('p');
      p.className = 'lt-dialog-message';
      p.id = uid('lt-dialog-desc');
      p.textContent = o.message;
      form.appendChild(p);
      built.dlg.setAttribute('aria-describedby', p.id);
    }
    var actions = buildActions(o.cancelText || 'Cancel', o.confirmText || 'Confirm',
      o.danger ? 'lt-btn-danger' : 'lt-btn-primary');
    form.appendChild(actions.row);
    var result = false;
    form.addEventListener('submit', function (e) { e.preventDefault(); result = true; built.dlg.close(); });
    actions.cancel.addEventListener('click', function () { result = false; built.dlg.close(); });
    built.dlg.addEventListener('cancel', function () { result = false; });
    return runDialog(built.dlg, o.danger ? actions.cancel : actions.ok, function () { return result; });
  }

  /** labtoolsConfirmDialog with a typed confirmation phrase (see there). */
  function confirmWithPhrase(o, title, phrase) {
    var built = buildDialog(title);
    var form = built.form;
    if (o.message) {
      var p = document.createElement('p');
      p.className = 'lt-dialog-message';
      p.id = uid('lt-dialog-desc');
      p.textContent = o.message;
      form.appendChild(p);
      built.dlg.setAttribute('aria-describedby', p.id);
    }
    var field = document.createElement('div');
    field.className = 'lt-field';
    var inputId = uid('lt-dialog-input');
    var lab = document.createElement('label');
    lab.className = 'lt-label';
    lab.setAttribute('for', inputId);
    lab.appendChild(document.createTextNode('To confirm, type '));
    var code = document.createElement('strong');
    code.className = 'lt-dialog-phrase';
    code.textContent = phrase;
    lab.appendChild(code);
    lab.appendChild(document.createTextNode(' below'));
    var input = document.createElement('input');
    input.className = 'lt-input';
    input.id = inputId;
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('data-lt-confirm-phrase', '');
    field.appendChild(lab);
    field.appendChild(input);
    form.appendChild(field);
    var actions = buildActions(o.cancelText || 'Cancel', o.confirmText || 'Confirm',
      o.danger === false ? 'lt-btn-primary' : 'lt-btn-danger');
    form.appendChild(actions.row);

    function matches() { return input.value.trim() === phrase; }
    function sync() { actions.ok.disabled = !matches(); }
    sync();
    input.addEventListener('input', sync);

    var result = false;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!matches()) { input.focus(); return; }
      result = true;
      built.dlg.close();
    });
    actions.cancel.addEventListener('click', function () { result = false; built.dlg.close(); });
    built.dlg.addEventListener('cancel', function () { result = false; });
    return runDialog(built.dlg, input, function () { return result; });
  }

  // ─── Help: "?" button + step-by-step demo dialog (D-29) ───────────

  /** Storage key that remembers a tool's help was opened once. */
  function helpSeenKey(toolId) { return 'labtools:' + toolId + ':help-seen:v1'; }

  function prefersReducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (_) { return false; }
  }

  /**
   * Put the tool's "?" help button in the app bar (fixed slot: Tools ▾ ·
   * Workbench · ?, by CSS order). Until help has been opened once it shows a
   * small dot; it never opens by itself. Opening is remembered under
   * `labtools:<toolId>:help-seen:v1`.
   *
   * @param {{ toolId: string, onOpen: function(): void, label?: string }} opts
   * @returns {{ button: HTMLButtonElement, seen: function(): boolean, markSeen: function(): void } | null}
   */
  function labtoolsHelpButton(opts) {
    var o = opts || {};
    var toolId = o.toolId || (document.body && document.body.getAttribute('data-tool')) || '';
    if (!toolId || typeof o.onOpen !== 'function') return null;
    var key = helpSeenKey(toolId);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon lt-help-btn';
    btn.setAttribute('data-lt-help', '');
    var label = o.label || 'How to use this tool';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.innerHTML = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<circle cx="8" cy="8" r="6.25"/><path d="M6.1 6.2a1.95 1.95 0 1 1 2.6 1.85c-.45.17-.7.5-.7.95v.6"/>' +
      '<circle cx="8" cy="11.4" r=".35" fill="currentColor"/></svg>';
    var dot = document.createElement('span');
    dot.className = 'lt-help-dot';
    dot.setAttribute('aria-hidden', 'true');
    btn.appendChild(dot);

    function seen() { return !!store().get(key, false); }
    function sync() {
      var s = seen();
      dot.hidden = s;
      btn.classList.toggle('is-new', !s);
      btn.setAttribute('aria-label', s ? label : label + ' (new)');
    }
    function markSeen() { store().set(key, true); sync(); }
    sync();
    btn.addEventListener('click', function () { markSeen(); o.onOpen(); });

    var bar = document.querySelector('[data-lt-appbar-actions]');
    if (bar) bar.appendChild(btn);
    else document.body.appendChild(btn);
    return { button: btn, seen: seen, markSeen: markSeen };
  }

  /**
   * Step-by-step help in a modal dialog. Each topic is one short muted clip;
   * its steps are time segments of that clip with a one-line caption. A step
   * plays once and holds on its last frame (no loop), so Next carries on from
   * where the demo stopped; "Replay this step" (in the caption row, so it
   * never covers the demo) plays it again. Topic chips switch topics; with a
   * single topic the chip row and the topic name in the counter are dropped.
   * With prefers-reduced-motion nothing autoplays: each step shows its end
   * frame (its result) with "Play this step". A clip that fails to load leaves
   * the poster and captions. Escape, the × button, a single click on the
   * backdrop or Done close it.
   *
   * @param {{
   *   title?: string,
   *   startTopic?: string,
   *   topics: Array<{ id: string, title: string, video?: string, poster?: string,
   *     aspect?: string, steps: Array<{ caption: string, start?: number, end?: number }> }>
   * }} opts
   * @returns {Promise<void>} resolves when the dialog closes
   */
  function labtoolsHelpDialog(opts) {
    var o = opts || {};
    var topics = (Array.isArray(o.topics) ? o.topics : []).filter(function (t) {
      return t && t.id && Array.isArray(t.steps) && t.steps.length;
    });
    if (!topics.length || !supportsDialog()) return Promise.resolve();
    var reduced = prefersReducedMotion();

    var built = buildDialog(o.title || 'How to use this tool');
    var dlg = built.dlg;
    dlg.classList.add('lt-help-dialog');
    var form = built.form;
    form.classList.add('lt-help-form');

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon lt-help-close';
    close.setAttribute('aria-label', 'Close help');
    close.innerHTML = '<span aria-hidden="true">×</span>';
    form.insertBefore(close, form.firstChild);

    var chips = document.createElement('div');
    chips.className = 'lt-help-topics';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Help topics');
    chips.hidden = topics.length < 2;
    form.appendChild(chips);

    var stage = document.createElement('div');
    stage.className = 'lt-help-stage';
    var video = document.createElement('video');
    video.className = 'lt-help-video';
    video.muted = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.setAttribute('aria-hidden', 'true');
    stage.appendChild(video);
    form.appendChild(stage);

    // Caption row: "Step n of m" + Play/Replay (outside the clip, so the
    // button never hides the result the demo ends on), then the caption.
    var cap = document.createElement('div');
    cap.className = 'lt-help-caption';
    var capHead = document.createElement('div');
    capHead.className = 'lt-help-caption-head';
    var count = document.createElement('p');
    count.className = 'lt-help-count';
    var play = document.createElement('button');
    play.type = 'button';
    play.className = 'lt-btn lt-btn-secondary lt-btn-sm lt-help-play';
    var PLAY_LABEL = '▶ Play this step';
    var REPLAY_LABEL = '↻ Replay this step';
    play.textContent = PLAY_LABEL;
    play.hidden = true;
    capHead.appendChild(count);
    capHead.appendChild(play);
    var text = document.createElement('p');
    text.className = 'lt-help-text';
    text.setAttribute('aria-live', 'polite');
    cap.appendChild(capHead);
    cap.appendChild(text);
    form.appendChild(cap);

    var nav = document.createElement('div');
    nav.className = 'lt-dialog-actions lt-help-nav';
    var dots = document.createElement('div');
    dots.className = 'lt-help-dots';
    dots.setAttribute('aria-hidden', 'true');
    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'lt-btn lt-btn-secondary';
    back.textContent = 'Back';
    var next = document.createElement('button');
    next.type = 'button';
    next.className = 'lt-btn lt-btn-primary';
    nav.appendChild(dots);
    nav.appendChild(back);
    nav.appendChild(next);
    form.appendChild(nav);

    var topicIdx = Math.max(0, topics.findIndex(function (t) { return t.id === o.startTopic; }));
    var stepIdx = 0;
    var loadedSrc = '';
    var videoFailed = false;
    var wantPlay = false;
    var closed = false;   // set by the 'close' event, which fires a task after dlg.close()
    /** Closed or closing: dlg.open turns false at once, the 'close' event comes later. */
    function gone() { return closed || !dlg.open; }
    var frameReq = null;  // pending { video: id } or { raf: id } of the end-of-step watch
    var blobUrls = {};   // clip URL → object URL, for servers without range requests

    topics.forEach(function (t, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'lt-help-chip';
      b.textContent = t.title;
      b.setAttribute('data-topic', t.id);
      b.addEventListener('click', function () { topicIdx = i; stepIdx = 0; render(true); });
      chips.appendChild(b);
    });

    function seg() {
      var t = topics[topicIdx];
      var s = t.steps[stepIdx];
      var start = Number(s.start) || 0;
      var end = Number(s.end);
      if (!(end > start)) {
        var nxt = t.steps[stepIdx + 1];
        end = nxt && Number(nxt.start) > start ? Number(nxt.start) : Infinity;
      }
      return { start: start, end: end };
    }

    /** True when the whole clip can be seeked (a server without range requests gives [0, 0]). */
    function seekable() {
      var n = video.seekable ? video.seekable.length : 0;
      return n > 0 && isFinite(video.duration) && video.seekable.end(n - 1) >= video.duration - 0.25;
    }

    /** Where a step's result shows: just before its end (or the clip's end). */
    function endFrame() {
      var g = seg();
      if (isFinite(g.end)) return Math.max(g.start, g.end - 0.05);
      return isFinite(video.duration) ? Math.max(g.start, video.duration - 0.05) : g.start;
    }

    function goToStep() {
      if (gone()) return;
      // Playing starts at the step's start; a held step (reduced motion)
      // shows its end frame, the result, not the previous step's end.
      try { video.currentTime = wantPlay ? seg().start : endFrame(); } catch (_) { /* not seekable yet */ }
      if (wantPlay) {
        var p = video.play();
        if (p && typeof p.catch === 'function') p.catch(function () { play.hidden = false; });
      }
    }

    function seekToStep(autoplay) {
      wantPlay = !!autoplay;
      if (videoFailed || !video.getAttribute('src')) return;
      if (video.readyState >= 1 && (seekable() || video.dataset.blob)) goToStep();
      // otherwise 'loadedmetadata' below calls goToStep()
    }

    video.addEventListener('loadedmetadata', function () {
      if (!seekable() && !video.dataset.blob && loadedSrc && typeof fetch === 'function' &&
          window.URL && typeof URL.createObjectURL === 'function') {
        // Steps jump within the clip; a server without range requests (e.g.
        // python -m http.server) makes it unseekable, so play it from a blob.
        var url = loadedSrc;
        fetch(url).then(function (r) { return r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status)); })
          .then(function (b) {
            // Closed (or switched clip) while fetching: make no blob URL.
            if (gone() || loadedSrc !== url) return;
            blobUrls[url] = blobUrls[url] || URL.createObjectURL(b);
            video.dataset.blob = '1';
            video.src = blobUrls[url];
            video.load();
          })
          .catch(function () { if (gone()) return; video.dataset.blob = '1'; goToStep(); });
        return;
      }
      goToStep();
    });

    // A step plays once, then holds its last frame. Checked every frame while
    // playing ('timeupdate' alone fires ~4×/s and would show the next step).
    function holdAtEnd() {
      var g = seg();
      if (!isFinite(g.end) || video.paused || video.currentTime < g.end - 0.05) return false;
      video.pause();
      try { video.currentTime = Math.max(g.start, g.end - 0.05); } catch (_) { /* ignore */ }
      play.textContent = REPLAY_LABEL;
      play.hidden = videoFailed;
      return true;
    }
    function watch() {
      frameReq = null;
      if (gone() || video.paused || holdAtEnd()) return;
      if (typeof video.requestVideoFrameCallback === 'function') frameReq = { video: video.requestVideoFrameCallback(watch) };
      else frameReq = { raf: window.requestAnimationFrame(watch) };
    }
    function cancelWatch() {
      if (!frameReq) return;
      try {
        if (frameReq.video != null && typeof video.cancelVideoFrameCallback === 'function') video.cancelVideoFrameCallback(frameReq.video);
        if (frameReq.raf != null) window.cancelAnimationFrame(frameReq.raf);
      } catch (_) { /* ignore */ }
      frameReq = null;
    }
    video.addEventListener('playing', function () { play.hidden = true; cancelWatch(); watch(); });
    video.addEventListener('timeupdate', holdAtEnd);
    video.addEventListener('ended', function () {
      play.textContent = REPLAY_LABEL;
      play.hidden = videoFailed;
    });
    video.addEventListener('error', function () { videoFailed = true; stage.classList.add('is-poster-only'); play.hidden = true; });
    play.addEventListener('click', function () { play.hidden = true; seekToStep(true); });

    function render(topicChanged) {
      var t = topics[topicIdx];
      Array.prototype.forEach.call(chips.children, function (b, i) {
        b.setAttribute('aria-pressed', i === topicIdx ? 'true' : 'false');
      });
      stage.style.setProperty('--lt-help-aspect', t.aspect || '16 / 10');
      if (topicChanged || loadedSrc !== (t.video || '')) {
        loadedSrc = t.video || '';
        videoFailed = !t.video;
        stage.classList.toggle('is-poster-only', !t.video);
        if (t.poster) video.poster = t.poster; else video.removeAttribute('poster');
        delete video.dataset.blob;
        if (t.video && blobUrls[t.video]) video.dataset.blob = '1';
        // data-clip names the clip even after src is swapped for a blob URL.
        if (t.video) video.setAttribute('data-clip', t.video); else video.removeAttribute('data-clip');
        if (t.video) { video.src = blobUrls[t.video] || t.video; video.load(); } else video.removeAttribute('src');
      }
      var s = t.steps[stepIdx];
      count.textContent = (topics.length > 1 ? t.title + ' · ' : '') + 'Step ' + (stepIdx + 1) + ' of ' + t.steps.length;
      text.textContent = s.caption || '';
      dots.innerHTML = '';
      t.steps.forEach(function (_, i) {
        var d = document.createElement('span');
        if (i === stepIdx) d.className = 'is-on';
        dots.appendChild(d);
      });
      back.disabled = stepIdx === 0;
      var last = stepIdx === t.steps.length - 1;
      var nextTopic = topics[topicIdx + 1];
      next.textContent = !last ? 'Next' : nextTopic ? 'Next: ' + nextTopic.title : 'Done';
      play.textContent = PLAY_LABEL;
      play.hidden = !reduced || videoFailed;
      if (!reduced) seekToStep(true);
      else { video.pause(); seekToStep(false); }
    }

    back.addEventListener('click', function () { if (stepIdx > 0) { stepIdx -= 1; render(false); } });
    next.addEventListener('click', function () {
      var t = topics[topicIdx];
      if (stepIdx < t.steps.length - 1) { stepIdx += 1; render(false); return; }
      if (topicIdx < topics.length - 1) { topicIdx += 1; stepIdx = 0; render(true); return; }
      dlg.close();
    });
    close.addEventListener('click', function () { dlg.close(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    dlg.addEventListener('keydown', function (e) {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); if (!next.disabled && next.textContent !== 'Done') next.click(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back.click(); }
    });
    // Help is harmless to dismiss: a single click on the backdrop closes it.
    // Both halves of the click must land on the backdrop, and a repeat click
    // (detail > 1) is ignored: the second click of a double-click on "?"
    // lands on the backdrop of the dialog the first click opened.
    var downOnBackdrop = false;
    dlg.addEventListener('mousedown', function (e) { downOnBackdrop = e.target === dlg && e.detail <= 1; });
    dlg.addEventListener('click', function (e) {
      var ok = e.target === dlg && downOnBackdrop && e.detail <= 1;
      downOnBackdrop = false;
      if (ok) dlg.close();
    });
    dlg.addEventListener('close', function () {
      closed = true;
      cancelWatch();
      // Stop the (soon detached) video for good and drop its blob.
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (_) { /* ignore */ }
      Object.keys(blobUrls).forEach(function (k) { try { URL.revokeObjectURL(blobUrls[k]); } catch (_) { /* ignore */ } });
      blobUrls = {};
    });

    render(true);
    return runDialog(dlg, next, function () { return undefined; });
  }

  // ─── Restore notice ───────────────────────────────────────────────────────

  /**
   * Insert a "Restored your previous session · Start fresh" notice as the
   * first child of `container` (DESIGN-GUIDE §7.1).
   *
   * @param {HTMLElement|string} container
   * @param {{savedAt?: number|null, onStartFresh?: function(): void, message?: string}} [opts]
   * @returns {{dismiss: function(): void}}
   */
  function labtoolsRestoreNotice(container, opts) {
    var o = opts || {};
    var host = resolveEl(container);
    if (!host) return { dismiss: function () {} };
    var prev = host.querySelector(':scope > .lt-restore');
    if (prev) prev.parentNode.removeChild(prev);

    var el = document.createElement('div');
    el.className = 'lt-restore';
    el.setAttribute('role', 'status');
    var icon = document.createElement('span');
    icon.className = 'lt-restore-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '↺';
    var text = document.createElement('span');
    text.className = 'lt-restore-text';
    text.textContent = o.message || 'Restored your previous session.';
    var when = relTime(o.savedAt);
    if (o.savedAt && when) {
      var time = document.createElement('span');
      time.className = 'lt-restore-time';
      time.textContent = ' Saved ' + when + '.';
      if (typeof window.labtoolsFormatTimestamp === 'function') {
        time.title = window.labtoolsFormatTimestamp(o.savedAt);
      }
      text.appendChild(time);
    }
    var actions = document.createElement('span');
    actions.className = 'lt-restore-actions';
    var fresh = document.createElement('button');
    fresh.type = 'button';
    fresh.className = 'lt-btn lt-btn-secondary lt-btn-sm';
    fresh.textContent = 'Start fresh';
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    actions.appendChild(fresh);
    actions.appendChild(close);
    el.appendChild(icon);
    el.appendChild(text);
    el.appendChild(actions);

    function dismiss() { if (el.parentNode) el.parentNode.removeChild(el); }
    fresh.addEventListener('click', function () {
      dismiss();
      if (typeof o.onStartFresh === 'function') {
        try { o.onStartFresh(); } catch (err) { console.error('onStartFresh failed:', err); }
      }
    });
    close.addEventListener('click', dismiss);
    host.insertBefore(el, host.firstChild);
    return { dismiss: dismiss };
  }

  // ─── Recent tools ─────────────────────────────────────────────────────────

  /**
   * Recently opened tool ids, newest first (max 8), filtered to ids that
   * exist in LABTOOLS_REGISTRY when the registry is loaded.
   * @returns {string[]}
   */
  function labtoolsRecentTools() {
    var list = store().get(RECENT_KEY, []);
    if (!Array.isArray(list)) return [];
    var known = typeof window.labtoolsGetTool === 'function' ? window.labtoolsGetTool : null;
    return list.filter(function (id) {
      return typeof id === 'string' && id && (!known || known(id));
    }).slice(0, RECENT_MAX);
  }

  function recordRecent(id) {
    if (!id || id === 'hub') return;
    if (typeof window.labtoolsGetTool === 'function' && !window.labtoolsGetTool(id)) return;
    var list = store().get(RECENT_KEY, []);
    if (!Array.isArray(list)) list = [];
    list = [id].concat(list.filter(function (x) { return x !== id; })).slice(0, RECENT_MAX);
    store().set(RECENT_KEY, list);
  }

  // ─── App-bar tools menu ───────────────────────────────────────────────────

  function buildToolMenu(currentId) {
    var bar = document.querySelector('.lt-appbar');
    var registry = window.LABTOOLS_REGISTRY;
    if (!bar || !Array.isArray(registry) || !registry.length) return;
    if (currentId === 'hub' || bar.querySelector('.lt-appbar-menu')) return;
    var cats = Array.isArray(window.LABTOOLS_CATEGORIES) ? window.LABTOOLS_CATEGORIES : [];
    var href = typeof window.labtoolsToolHref === 'function'
      ? window.labtoolsToolHref : function (id) { return '../' + id + '/index.html'; };
    var root = typeof window.labtoolsRootPrefix === 'function' ? window.labtoolsRootPrefix() : '../../';

    var details = document.createElement('details');
    details.className = 'lt-appbar-menu';
    var summary = document.createElement('summary');
    summary.className = 'lt-btn lt-btn-ghost lt-btn-sm lt-appbar-menu-btn';
    summary.setAttribute('aria-label', 'All tools');
    summary.innerHTML = '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true">' +
      '<rect x="2" y="2" width="5" height="5" rx="1.2"/><rect x="9" y="2" width="5" height="5" rx="1.2"/>' +
      '<rect x="2" y="9" width="5" height="5" rx="1.2"/><rect x="9" y="9" width="5" height="5" rx="1.2"/></svg>' +
      '<span class="lt-appbar-menu-label">Tools</span>';
    details.appendChild(summary);

    var panel = document.createElement('nav');
    panel.className = 'lt-appbar-menu-panel';
    panel.setAttribute('aria-label', 'All tools');
    var order = cats.length ? cats : [{ id: null, name: '' }];
    order.forEach(function (cat) {
      var items = registry.filter(function (t) { return cat.id === null || t.category === cat.id; });
      if (!items.length) return;
      var group = document.createElement('div');
      group.className = 'lt-appbar-menu-group';
      if (cat.name) {
        var head = document.createElement('div');
        head.className = 'lt-appbar-menu-heading';
        head.textContent = cat.name;
        group.appendChild(head);
      }
      items.forEach(function (t) {
        var a = document.createElement('a');
        a.className = 'lt-appbar-menu-item';
        a.href = href(t.id) || '#';
        if (t.id === currentId) a.setAttribute('aria-current', 'page');
        var ic = document.createElement('span');
        ic.className = 'lt-appbar-menu-icon';
        ic.setAttribute('aria-hidden', 'true');
        var svg = toolIconSvg(t.id, 20);
        if (svg) ic.innerHTML = svg;
        else ic.textContent = t.icon || '';
        var nm = document.createElement('span');
        nm.className = 'lt-appbar-menu-name';
        nm.textContent = t.name;
        a.appendChild(ic);
        a.appendChild(nm);
        if (t.status && t.status !== 'live') {
          var b = document.createElement('span');
          b.className = 'lt-badge ' + (t.status === 'paused' ? 'lt-badge-yellow' : 'lt-badge-blue');
          b.textContent = t.status === 'paused' ? 'Paused' : 'Beta';
          a.appendChild(b);
        }
        group.appendChild(a);
      });
      panel.appendChild(group);
    });
    var all = document.createElement('a');
    all.className = 'lt-appbar-menu-all';
    all.href = root + 'index.html';
    all.textContent = 'All tools →';
    panel.appendChild(all);
    details.appendChild(panel);

    var actions = bar.querySelector('[data-lt-appbar-actions]');
    if (actions) actions.insertBefore(details, actions.firstChild);
    else bar.appendChild(details);

    function close(focusSummary) {
      if (!details.open) return;
      details.open = false;
      if (focusSummary) summary.focus();
    }
    document.addEventListener('click', function (e) {
      if (details.open && !details.contains(e.target)) close(false);
    });
    details.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && details.open) { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (!details.open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      var links = Array.prototype.slice.call(panel.querySelectorAll('a'));
      if (!links.length) return;
      e.preventDefault();
      var i = links.indexOf(document.activeElement);
      var next = e.key === 'ArrowDown' ? links[(i + 1) % links.length]
        : links[(i - 1 + links.length) % links.length];
      next.focus();
    });
    details.addEventListener('toggle', function () {
      if (!details.open) return;
      var cur = panel.querySelector('[aria-current="page"]');
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    });
  }

  // ─── Skip link ────────────────────────────────────────────────────────────

  function wireSkipLink() {
    var main = document.getElementById('main');
    if (!main) return;
    var link = document.querySelector('.lt-skip-link');
    if (!link) {
      link = document.createElement('a');
      link.className = 'lt-skip-link';
      link.href = '#main';
      link.textContent = 'Skip to content';
      document.body.insertBefore(link, document.body.firstChild);
    }
    link.addEventListener('click', function (e) {
      e.preventDefault();
      if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
      main.focus();
      if (main.scrollIntoView) main.scrollIntoView({ block: 'start' });
    });
  }

  // ─── Page init ────────────────────────────────────────────────────────────

  var initDone = false;

  /**
   * Page bootstrap (runs automatically on DOMContentLoaded; safe to call again):
   * records body[data-tool] as a recent tool (never 'hub'), pre-creates the
   * toast live region, wires/creates the skip link for `#main`, and builds
   * the app-bar "Tools" menu from LABTOOLS_REGISTRY with the current tool
   * marked aria-current, and fills empty `[data-tool-icon]` spans with the
   * drawn tool icon (labtools-icons.js; registry emoji as fallback). No-ops
   * gracefully without a registry or app bar.
   */
  function labtoolsInitPage() {
    if (initDone || !document.body) return;
    initDone = true;
    var toolId = document.body.getAttribute('data-tool');
    try { recordRecent(toolId); } catch (err) { console.error('labtools recent-tools failed:', err); }
    try { ensureToastRegion(); } catch (_) { /* ignore */ }
    try { wireSkipLink(); } catch (err) { console.error('labtools skip link failed:', err); }
    try { fillToolIcons(); } catch (err) { console.error('labtools tool icons failed:', err); }
    try { buildToolMenu(toolId); } catch (err) { console.error('labtools tools menu failed:', err); }
  }

  /**
   * Drawn SVG for a tool (labtools-icons.js), or '' when that module or the
   * icon is missing — callers then fall back to the registry emoji.
   */
  function toolIconSvg(id, size) {
    return typeof window.labtoolsToolIconSvg === 'function' ? window.labtoolsToolIconSvg(id, { size: size }) : '';
  }

  /**
   * Fills every empty `[data-tool-icon="<id>"]` (the page-title icon) with the
   * tool's drawn icon, falling back to the registry emoji.
   */
  function fillToolIcons() {
    var els = document.querySelectorAll('[data-tool-icon]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.firstChild) continue;
      var id = el.getAttribute('data-tool-icon');
      var svg = toolIconSvg(id, 24);
      if (svg) { el.innerHTML = svg; continue; }
      var t = typeof window.labtoolsGetTool === 'function' ? window.labtoolsGetTool(id) : null;
      if (t && t.icon) el.textContent = t.icon;
    }
  }

  // ─── Exports ──────────────────────────────────────────────────────────────

  window.labtoolsToast = labtoolsToast;
  window.labtoolsSetStatus = labtoolsSetStatus;
  window.labtoolsTabs = labtoolsTabs;
  window.labtoolsSegmented = labtoolsSegmented;
  window.labtoolsDropzone = labtoolsDropzone;
  window.labtoolsFileList = labtoolsFileList;
  window.labtoolsNumberSteppers = labtoolsNumberSteppers;
  window.labtoolsEnterAdvances = labtoolsEnterAdvances;
  window.labtoolsCopyButton = labtoolsCopyButton;
  window.labtoolsPromptDialog = labtoolsPromptDialog;
  window.labtoolsConfirmDialog = labtoolsConfirmDialog;
  window.labtoolsHelpButton = labtoolsHelpButton;
  window.labtoolsHelpDialog = labtoolsHelpDialog;
  window.labtoolsRestoreNotice = labtoolsRestoreNotice;
  window.labtoolsInitPage = labtoolsInitPage;
  window.labtoolsRecentTools = labtoolsRecentTools;
  window.LABTOOLS_RECENT_KEY = RECENT_KEY;

  if (typeof document !== 'undefined' && document) {
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
      labtoolsInitPage();
    } else if (typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', labtoolsInitPage);
    }
  }
})();
