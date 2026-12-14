/**
 * LabTools Workbench — Shared Data Clipboard & Cross-Tool Transport
 * ==================================================================
 * IndexedDB-backed persistent data store + right-side drawer UI.
 * All tools on the same origin share the same database.
 * BroadcastChannel keeps multiple tabs in sync.
 *
 * Loaded via <script src="../../assets/js/labtools-workbench.js">
 * (AFTER labtools-types.js). Exposes the global `workbench` API and
 * auto-injects the drawer on DOMContentLoaded.
 *
 * Public surface (tools depend on these — do not rename):
 *   window.workbench.{ put, getAll, getByType, getItem, findByName, remove,
 *                      clear, updateLabel, exportJSON, importJSON, onChange }
 *   window.showPicker(items, onSelect, types?)   (now also returns Promise<item|null>)
 *   window.showToast(message)                    (delegates to labtoolsToast when loaded)
 *   window.wbTypes                               — alias of window.DATA_TYPES
 *   window.labtoolsRegisterTestHooks(tool, hooks)
 *   window.labtoolsWireWorkbench(opts)           — standard Save/Load wiring (§6.3)
 *
 * Drawer (D-08): docked on the right. The toggle is a labelled "Workbench"
 * button with an item-count badge, injected into [data-lt-appbar-actions]
 * when the page has the v2 app bar, else a floating tab on the right edge.
 * At ≥ 1280px the open drawer reserves space via body.wb-drawer-open
 * (padding-right: var(--wb-drawer-w)); below that it overlays without a
 * scrim. The page <body> is never re-parented. The closed drawer is inert.
 *
 * Works without labtools-ui.js: dialogs fall back to prompt()/confirm() and
 * toasts to a minimal built-in toast.
 *
 * Everything is wrapped in an IIFE so no helper names leak into tool scripts.
 */

(function () {
  'use strict';

  // ───────────────────────────────────────────────────────────────────────────
  // 1. Constants
  // ───────────────────────────────────────────────────────────────────────────

  const DB_NAME      = 'labtools-workbench';
  // Version 2 matches the database the shared-layer v2 site (live Aug–Dec
  // 2026) already created in users' browsers. Opening it at a lower version
  // fails with VersionError, so never go below the highest deployed version.
  // Saved items live in `items`; `records` is that site's derived copy, kept
  // so the schema stays identical but not read here (BRANCH-COMPARISON §3.1).
  const DB_VERSION   = 2;
  const STORE_NAME   = 'items';
  const LEGACY_RECORDS_STORE = 'records';
  const CHANNEL_NAME = 'labtools-workbench';
  const EXPORT_VERSION = 1;
  const DRAWER_ID    = 'wb-drawer';

  const ICONS = {
    tray: '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 9.5h3.2l1 1.5h3.6l1-1.5H14"/>' +
          '<path d="M3.6 3h8.8L14 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9.5z"/></svg>',
    edit: '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.8 2.7a1.6 1.6 0 0 1 2.3 2.3' +
          'L5.4 12.7 2.5 13.5l.8-2.9z"/><path d="M9.6 3.9l2.3 2.3"/></svg>',
    trash: '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M6.5 4.5V3h3v1.5"/>' +
           '<path d="M4 4.5l.7 8.6a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8.6"/></svg>',
    close: '<svg class="lt-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  };

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Small utilities
  // ───────────────────────────────────────────────────────────────────────────

  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function relativeTime(ts) {
    if (typeof window.labtoolsRelativeTime === 'function') return window.labtoolsRelativeTime(ts);
    const diff = Date.now() - ts;
    const sec  = Math.floor(diff / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    const d = Math.floor(hr / 24);
    if (d < 30) return d + 'd ago';
    return new Date(ts).toLocaleDateString();
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Display metadata (label/icon/color per type) is derived from the
  // data-contract registry (assets/js/labtools-types.js).
  function typeMeta(type) {
    const def = (window.DATA_TYPES || {})[type];
    if (def) {
      return { icon: def.icon || '📄', name: def.name || type, label: (def.name || type) + 's', color: def.color || '' };
    }
    return { icon: '📄', name: type || 'Generic', label: (type || 'generic') + 's', color: '' };
  }

  function toolName(id) {
    if (!id) return '';
    if (typeof window.labtoolsGetTool === 'function') {
      const t = window.labtoolsGetTool(id);
      if (t) return t.name;
    }
    return id;
  }

  function joinOr(names) {
    if (names.length <= 1) return names.join('');
    return names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1];
  }

  function resolveEl(elOrSelector) {
    if (!elOrSelector) return null;
    if (typeof elOrSelector === 'string') {
      try { return document.querySelector(elOrSelector); } catch (_) { return null; }
    }
    return elOrSelector;
  }

  function supportsDialog() {
    try {
      return typeof window.HTMLDialogElement === 'function' &&
        typeof document.createElement('dialog').showModal === 'function';
    } catch (_) { return false; }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 3. IndexedDB helpers
  // ───────────────────────────────────────────────────────────────────────────

  function upgradeDB(db) {
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      store.createIndex('type', 'type', { unique: false });
      store.createIndex('label', 'label', { unique: false });
      store.createIndex('timestamp', 'timestamp', { unique: false });
    }
    if (!db.objectStoreNames.contains(LEGACY_RECORDS_STORE)) {
      const records = db.createObjectStore(LEGACY_RECORDS_STORE, { keyPath: 'id' });
      ['kind', 'tool', 'contract', 'label', 'updatedAt'].forEach(function (k) {
        records.createIndex(k, k, { unique: false });
      });
    }
  }

  function openDB() {
    function attempt(version) {
      return new Promise(function (resolve, reject) {
        const req = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
        req.onupgradeneeded = function (e) { upgradeDB(e.target.result); };
        req.onsuccess = function (e) { resolve(e.target.result); };
        req.onerror   = function (e) { e.preventDefault(); reject(e.target.error); };
      });
    }
    return attempt(DB_VERSION).catch(function (err) {
      // A newer build already upgraded the database: open it at its current
      // version instead of failing. `items` is all this build needs.
      if (err && err.name === 'VersionError') return attempt(0);
      throw err;
    });
  }

  // Run `fn(store, tx)` inside a transaction. Resolves with fn's return value
  // once the transaction completes (so writes are durable before resolving).
  function dbExec(mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result;
        try { result = fn(store, tx); }
        catch (err) { db.close(); reject(err); return; }
        tx.oncomplete = function () { db.close(); resolve(result); };
        tx.onerror    = function (e) { db.close(); reject(e.target.error); };
        tx.onabort    = function (e) { db.close(); reject(e.target.error); };
      });
    });
  }

  // Collect all rows from a cursor over the given index, newest first.
  function collectDescending(indexName) {
    return dbExec('readonly', function (store) {
      return new Promise(function (resolve) {
        const items = [];
        store.index(indexName).openCursor(null, 'prev').onsuccess = function (e) {
          const cursor = e.target.result;
          if (cursor) { items.push(cursor.value); cursor.continue(); }
          else resolve(items);
        };
      });
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Cross-tab sync (BroadcastChannel, localStorage fallback)
  // ───────────────────────────────────────────────────────────────────────────

  const instanceId = uuid();
  const listeners  = [];

  let channel = null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = function (event) {
      const msg = event.data || {};
      if (msg._sender === instanceId) return;
      const action = msg.action;
      if ((action === 'put' || action === 'update') && msg.id) {
        workbench.getItem(msg.id).then(function (item) { notify(action, item); renderDrawer(); });
      } else if (action === 'remove') {
        notify(action, { id: msg.id }); renderDrawer();
      } else if (action === 'clear') {
        notify(action, null); renderDrawer();
      } else {
        renderDrawer();
      }
    };
  } catch (_) {
    window.addEventListener('storage', function (e) {
      if (e.key !== '_wb_sync') return;
      try {
        const msg = JSON.parse(e.newValue);
        if (msg._sender === instanceId) return;
        renderDrawer();
      } catch (_) { /* ignore */ }
    });
  }

  function broadcast(action, id) {
    const msg = { action: action, id: id, timestamp: Date.now(), _sender: instanceId };
    if (channel) {
      channel.postMessage(msg);
    } else {
      try { localStorage.setItem('_wb_sync', JSON.stringify(msg)); } catch (_) { /* ignore */ }
    }
  }

  function notify(action, item) {
    listeners.forEach(function (fn) {
      try { fn({ action: action, item: item }); } catch (_) { /* ignore */ }
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Public API
  // ───────────────────────────────────────────────────────────────────────────

  const workbench = {

    /**
     * Store data in the workbench.
     * Validates the payload against the data-contract registry (strict mode):
     * rejects when the shape is invalid (the caller shows the toast).
     *
     * @param {string} type       e.g. 'plate-layout', 'sample-list'
     * @param {string} label      user-given name
     * @param {*}      data       JSON-serializable payload
     * @param {object} [metadata] optional { wellCount, unit, ... }
     * @param {string} [tool]     source tool name, e.g. 'bca-assay'
     * @returns {Promise<string>} the new item's id
     */
    put: function (type, label, data, metadata, tool) {
      if (window.validateWorkbenchType) {
        const check = window.validateWorkbenchType(type, data);
        if (!check.valid) {
          const detail = check.errors.slice(0, 5).join('; ');
          const err = new Error('Invalid ' + type + ' data — ' +
            check.errors.length + ' schema violation(s): ' + detail);
          console.error('Workbench put rejected:', err.message, check.errors);
          return Promise.reject(err);
        }
      }

      const item = {
        id: uuid(),
        type: type,
        label: label,
        tool: tool || '',
        timestamp: Date.now(),
        data: data,
        metadata: metadata || null,
      };
      return dbExec('readwrite', function (store) {
        store.put(item);
        return item.id;
      }).then(function (id) {
        broadcast('put', id);
        notify('put', item);
        renderDrawer();
        return id;
      });
    },

    /** All items, newest first. @returns {Promise<Array>} */
    getAll: function () {
      return collectDescending('timestamp');
    },

    /** Items of one type, newest first. @returns {Promise<Array>} */
    getByType: function (type) {
      return dbExec('readonly', function (store) {
        return new Promise(function (resolve) {
          const items = [];
          store.index('type').openCursor(IDBKeyRange.only(type), 'prev').onsuccess = function (e) {
            const cursor = e.target.result;
            if (cursor) { items.push(cursor.value); cursor.continue(); }
            else resolve(items);
          };
        });
      });
    },

    /** Single item by id, or null. @returns {Promise<object|null>} */
    getItem: function (id) {
      return dbExec('readonly', function (store) {
        return new Promise(function (resolve) {
          const req = store.get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror   = function () { resolve(null); };
        });
      });
    },

    /** First item with an exact label match, or null. @returns {Promise<object|null>} */
    findByName: function (label) {
      return dbExec('readonly', function (store) {
        return new Promise(function (resolve) {
          const req = store.index('label').get(label);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror   = function () { resolve(null); };
        });
      });
    },

    /** Remove an item by id. @returns {Promise<void>} */
    remove: function (id) {
      return dbExec('readwrite', function (store) {
        store.delete(id);
      }).then(function () {
        broadcast('remove', id);
        notify('remove', { id: id });
        renderDrawer();
      });
    },

    /** Remove every item. @returns {Promise<void>} */
    clear: function () {
      return dbExec('readwrite', function (store) {
        store.clear();
      }).then(function () {
        broadcast('clear', null);
        notify('clear', null);
        renderDrawer();
      });
    },

    /** Rename an item. @returns {Promise<void>} */
    updateLabel: function (id, newLabel) {
      let updated = null;
      return dbExec('readwrite', function (store) {
        return new Promise(function (resolve, reject) {
          const req = store.get(id);
          req.onsuccess = function () {
            const item = req.result;
            if (!item) { reject(new Error('Item not found')); return; }
            item.label = newLabel;
            item.timestamp = Date.now();
            store.put(item);
            updated = item;
            resolve();
          };
          req.onerror = function () { reject(req.error); };
        });
      }).then(function () {
        broadcast('update', id);
        notify('update', updated);
        renderDrawer();
      });
    },

    /**
     * Export all items as a JSON string with a portable envelope.
     * @returns {Promise<string>}
     */
    exportJSON: function () {
      return workbench.getAll().then(function (items) {
        return JSON.stringify({
          version: EXPORT_VERSION,
          exportedAt: new Date().toISOString(),
          items: items,
        }, null, 2);
      });
    },

    /**
     * Import items from a previously exported JSON string. Skips duplicate ids.
     * @param {string} json
     * @returns {Promise<{imported: number, skipped: number}>}
     */
    importJSON: function (json) {
      let data;
      try { data = JSON.parse(json); }
      catch (_) { return Promise.reject(new Error('Invalid JSON')); }
      if (!data || !Array.isArray(data.items)) {
        return Promise.reject(new Error('Invalid workbench export format'));
      }

      return workbench.getAll().then(function (existing) {
        const existingIds = {};
        existing.forEach(function (item) { existingIds[item.id] = true; });

        const toImport = data.items.filter(function (item) { return item && !existingIds[item.id]; });
        const skipped  = data.items.length - toImport.length;
        if (toImport.length === 0) return { imported: 0, skipped: skipped };

        return dbExec('readwrite', function (store) {
          toImport.forEach(function (item) { store.put(item); });
        }).then(function () {
          broadcast('put', null);
          toImport.forEach(function (item) { notify('put', item); });
          renderDrawer();
          return { imported: toImport.length, skipped: skipped };
        });
      });
    },

    /**
     * Subscribe to changes made in this tab or any other tab.
     * Actions: 'put' (item), 'update' (item), 'remove' ({ id }), 'clear' (null).
     * @param {function} callback  called with { action, item }
     * @returns {function} unsubscribe
     */
    onChange: function (callback) {
      listeners.push(callback);
      return function () {
        const i = listeners.indexOf(callback);
        if (i >= 0) listeners.splice(i, 1);
      };
    },

  };

  /** Put an exact item back (same id/timestamp) — used by delete → Undo. */
  function restoreItem(item) {
    return dbExec('readwrite', function (store) {
      store.put(item);
    }).then(function () {
      broadcast('put', item.id);
      notify('put', item);
      renderDrawer();
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 6. Toast + dialog bridges (labtools-ui.js when present, else fallbacks)
  // ───────────────────────────────────────────────────────────────────────────

  let toastTimer = null;
  let toastEl = null;

  function fallbackToast(message) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'wb-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('wb-toast--visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('wb-toast--visible');
    }, 2600);
  }

  function inferTone(message) {
    const s = String(message || '').trim();
    if (/^[✓✔]/.test(s)) return 'success';
    if (/^⚠/.test(s)) return 'warn';
    if (/^[✗✘×]/.test(s) || /\b(failed|error|invalid)\b/i.test(s)) return 'danger';
    return 'info';
  }

  /**
   * Show a short message. Delegates to labtoolsToast (tone inferred from a
   * leading ✓ / ✗ / ⚠) when labtools-ui.js is loaded.
   * @param {string} message
   */
  function showToast(message) {
    if (typeof window.labtoolsToast === 'function') {
      window.labtoolsToast(String(message), { tone: inferTone(message) });
      return;
    }
    fallbackToast(String(message));
  }

  function toast(message, tone, extra) {
    if (typeof window.labtoolsToast === 'function') {
      const opts = { tone: tone || 'info' };
      if (extra) Object.keys(extra).forEach(function (k) { opts[k] = extra[k]; });
      return window.labtoolsToast(message, opts);
    }
    fallbackToast(message);
    return null;
  }

  function askName(opts) {
    if (typeof window.labtoolsPromptDialog === 'function') return window.labtoolsPromptDialog(opts);
    const raw = window.prompt(opts.title + (opts.label ? ' — ' + opts.label : ''), opts.value || '');
    if (raw === null || raw === undefined) return Promise.resolve(null);
    return Promise.resolve(String(raw).trim() || null);
  }

  function askConfirm(opts) {
    if (typeof window.labtoolsConfirmDialog === 'function') return window.labtoolsConfirmDialog(opts);
    return Promise.resolve(!!window.confirm(opts.message ? opts.title + '\n\n' + opts.message : opts.title));
  }

  function firstSchemaError(err) {
    const msg = (err && err.message) ? err.message : String(err);
    const m = /schema violation\(s\): ([^;]+)/.exec(msg);
    return m ? m[1] : msg;
  }

  function trapTab(container) {
    container.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      const items = Array.prototype.slice.call(container.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(function (el) { return !el.hidden && !el.closest('[hidden]') && el.getClientRects().length; });
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 7. Picker — let a tool prompt the user to choose an item
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Open the item picker as a labelled modal dialog.
   * @param {Array} items
   * @param {string[]} [types] accepted types (named in the title)
   * @returns {Promise<object|null>} the chosen item, or null when dismissed
   */
  function openPicker(items, types) {
    return new Promise(function (resolve) {
      document.querySelectorAll('dialog.wb-picker').forEach(function (d) {
        if (typeof d.close === 'function' && d.open) d.close(); else d.remove();
      });

      const list = Array.isArray(items) ? items : [];
      const typeList = (Array.isArray(types) && types.length) ? types
        : list.map(function (i) { return i.type; }).filter(function (t, i, a) { return t && a.indexOf(t) === i; });
      const names = typeList.map(function (t) { return typeMeta(t).name; });
      const titleText = names.length ? 'Load ' + joinOr(names) : 'Load from Workbench';
      const titleId = 'wb-picker-title-' + uuid().slice(0, 8);
      const subId = titleId + '-sub';
      const withFilter = list.length > 6;
      const showTypeBadge = typeList.length > 1;

      const dlg = document.createElement('dialog');
      dlg.className = 'lt-dialog wb-picker';
      dlg.setAttribute('aria-labelledby', titleId);
      dlg.setAttribute('aria-describedby', subId);

      let html = '<div class="wb-picker-header"><div class="wb-picker-heading">' +
        '<h2 class="wb-picker-title" id="' + titleId + '">' + escapeHtml(titleText) + '</h2>' +
        '<p class="wb-picker-sub" id="' + subId + '">' +
        (list.length ? list.length + ' saved item' + (list.length === 1 ? '' : 's') + ' · newest first'
          : 'From your Workbench') + '</p></div>' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon wb-picker-close" aria-label="Close">' +
        ICONS.close + '</button></div>';
      if (withFilter) {
        html += '<div class="wb-picker-filter"><input class="lt-input lt-input-sm" type="search" ' +
          'placeholder="Filter by name or tool" aria-label="Filter items" autocomplete="off"></div>';
      }
      html += '<div class="wb-picker-list">';
      if (!list.length) {
        html += '<div class="wb-empty">No matching items in the Workbench.</div>';
      } else {
        list.forEach(function (item) {
          const meta = typeMeta(item.type);
          const when = item.timestamp ? relativeTime(item.timestamp) : '';
          const by = toolName(item.tool);
          html += '<button type="button" class="wb-picker-item" data-id="' + escapeHtml(item.id) + '"' +
            ' data-search="' + escapeHtml((item.label + ' ' + by + ' ' + meta.name).toLowerCase()) + '">' +
            '<span class="wb-picker-item-icon" aria-hidden="true">' + meta.icon + '</span>' +
            '<span class="wb-picker-item-info">' +
            '<span class="wb-picker-item-label">' + escapeHtml(item.label) + '</span>' +
            '<span class="wb-picker-item-meta">' + escapeHtml([by, when].filter(Boolean).join(' · ')) + '</span>' +
            '</span>' +
            (showTypeBadge ? '<span class="lt-badge lt-badge-default wb-picker-item-type">' + escapeHtml(meta.name) + '</span>' : '') +
            '</button>';
        });
        html += '<p class="wb-picker-nomatch" hidden>No items match this filter.</p>';
      }
      html += '</div><div class="wb-picker-footer">' +
        '<button type="button" class="lt-btn lt-btn-secondary" data-act="cancel">Cancel</button></div>';
      dlg.innerHTML = html;

      const opener = document.activeElement;
      let chosen = null;
      let finished = false;
      const native = supportsDialog();

      function finish() {
        if (finished) return;
        finished = true;
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
        resolve(chosen);
      }
      function close() {
        if (native && dlg.open) dlg.close(); else finish();
      }

      dlg.addEventListener('close', finish);
      dlg.querySelector('.wb-picker-close').addEventListener('click', close);
      dlg.querySelector('[data-act="cancel"]').addEventListener('click', close);
      // Backdrop click closes the picker, except for the tail of a double-click
      // on the opener (e.detail > 1) or any click within 400 ms of opening.
      let openedAt = Infinity;
      let downOnBackdrop = false;
      dlg.addEventListener('mousedown', function (e) { downOnBackdrop = e.target === dlg; });
      dlg.addEventListener('click', function (e) {
        if (e.target === dlg) {
          if (downOnBackdrop && e.detail <= 1 && Date.now() - openedAt > 400) close();
          downOnBackdrop = false;
          return;
        }
        downOnBackdrop = false;
        const btn = e.target.closest('.wb-picker-item');
        if (!btn) return;
        const id = btn.getAttribute('data-id');
        chosen = list.find(function (it) { return it.id === id; }) || null;
        close();
      });

      function visibleItems() {
        return Array.prototype.slice.call(dlg.querySelectorAll('.wb-picker-item:not([hidden])'));
      }
      dlg.addEventListener('keydown', function (e) {
        if (!native && e.key === 'Escape') { e.preventDefault(); close(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const vis = visibleItems();
        if (!vis.length) return;
        const i = vis.indexOf(document.activeElement);
        e.preventDefault();
        if (i === -1) { (e.key === 'ArrowDown' ? vis[0] : vis[vis.length - 1]).focus(); return; }
        const next = e.key === 'ArrowDown' ? vis[Math.min(vis.length - 1, i + 1)] : vis[Math.max(0, i - 1)];
        if (next === vis[0] && e.key === 'ArrowUp' && i === 0 && filter) { filter.focus(); return; }
        next.focus();
      });

      const filter = dlg.querySelector('.wb-picker-filter input');
      if (filter) {
        filter.addEventListener('input', function () {
          const q = filter.value.trim().toLowerCase();
          let shown = 0;
          dlg.querySelectorAll('.wb-picker-item').forEach(function (b) {
            const hit = !q || b.getAttribute('data-search').indexOf(q) !== -1;
            b.hidden = !hit;
            if (hit) shown++;
          });
          const none = dlg.querySelector('.wb-picker-nomatch');
          if (none) none.hidden = shown > 0;
        });
        filter.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            const vis = visibleItems();
            if (vis.length === 1) vis[0].click();
            else if (vis.length) vis[0].focus();
          }
        });
      }

      trapTab(dlg);
      document.body.appendChild(dlg);
      openedAt = Date.now();
      if (native) dlg.showModal();
      else { dlg.setAttribute('open', ''); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.classList.add('wb-picker--fallback'); }
      const firstItem = dlg.querySelector('.wb-picker-item');
      (filter || firstItem || dlg.querySelector('[data-act="cancel"]')).focus();
    });
  }

  /**
   * Legacy picker entry point (kept for tools that have not migrated).
   * @param {Array}    items    items to choose from
   * @param {function} onSelect called with the chosen item
   * @param {string[]} [types]  optional type list (used in the title)
   * @returns {Promise<object|null>}
   */
  function showPicker(items, onSelect, types) {
    return openPicker(items, types).then(function (item) {
      if (item && typeof onSelect === 'function') onSelect(item);
      return item;
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 8. Drawer UI
  // ───────────────────────────────────────────────────────────────────────────

  let drawerOpen = false;
  let drawerEl   = null;
  let toggleEl   = null;
  let pendingFocus = null;     // { id } card, { undo: id } undo row, or { heading: true }; see requestFocus()
  let renderQueued = false;
  let lastItems = [];
  let deletedRows = [];        // [{ item, restored, timer, toast }] shown as inline "Deleted · Undo" rows
  let lastDeleted = null;      // most recent deletion, for Ctrl/Cmd+Z
  const UNDO_ROW_MS = 8000;

  function buildToggle() {
    const slot = document.querySelector('[data-lt-appbar-actions]');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-wb-toggle', '');
    btn.setAttribute('aria-controls', DRAWER_ID);
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = ICONS.tray + '<span class="wb-toggle-label">Workbench</span>' +
      '<span class="lt-count wb-toggle-count" hidden></span>';
    if (slot) {
      btn.className = 'lt-btn lt-btn-secondary lt-btn-sm wb-toggle wb-toggle--appbar';
      slot.appendChild(btn);
    } else {
      btn.className = 'wb-toggle wb-toggle--float';
      document.body.appendChild(btn);
    }
    btn.addEventListener('click', toggleDrawer);
    return btn;
  }

  function initDrawer() {
    if (drawerEl || !document.body) return; // already initialized

    toggleEl = buildToggle();

    drawerEl = document.createElement('aside');
    drawerEl.className = 'wb-drawer';
    drawerEl.id = DRAWER_ID;
    drawerEl.setAttribute('aria-label', 'Workbench');
    drawerEl.setAttribute('inert', '');
    drawerEl.innerHTML =
      '<div class="wb-drawer-header">' +
        '<h2 class="wb-drawer-title" tabindex="-1">Workbench</h2>' +
        '<span class="lt-count wb-drawer-count" hidden></span>' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm lt-btn-icon wb-drawer-close" aria-label="Close Workbench">' +
          ICONS.close + '</button>' +
      '</div>' +
      '<p class="wb-drawer-intro">Results saved here can be loaded into other tools. Stored only in this browser.</p>' +
      '<div class="wb-drawer-body" id="wb-drawer-body">' +
        '<div class="wb-empty">No items in Workbench.</div>' +
      '</div>' +
      '<div class="wb-drawer-footer">' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm" id="wb-import">Import</button>' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm" id="wb-export">Export</button>' +
        '<span class="wb-drawer-footer-spacer"></span>' +
        '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm wb-danger-text" id="wb-clear-all">Clear all</button>' +
      '</div>';
    document.body.appendChild(drawerEl);

    drawerEl.querySelector('.wb-drawer-close').addEventListener('click', function () {
      setDrawer(false, { returnFocus: true });
    });

    drawerEl.querySelector('#wb-clear-all').addEventListener('click', function () {
      const n = lastItems.length;
      if (!n) { toast('The Workbench is already empty', 'info'); return; }
      askConfirm({
        title: 'Clear the Workbench?',
        message: 'Delete all ' + n + ' saved item' + (n === 1 ? '' : 's') + ' from this browser. This can’t be undone.',
        confirmText: 'Delete all',
        danger: true,
      }).then(function (ok) {
        if (!ok) return;
        pendingFocus = requestFocus({ heading: true });
        deletedRows.forEach(function (e) { clearTimeout(e.timer); e.restored = true; });
        deletedRows = [];
        lastDeleted = null;
        workbench.clear().then(function () { toast('Workbench cleared', 'success'); });
      });
    });

    drawerEl.querySelector('#wb-export').addEventListener('click', function () {
      workbench.exportJSON().then(function (json) {
        const filename = 'labtools-workbench-' + new Date().toISOString().slice(0, 10) + '.json';
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        if (typeof window.labtoolsDownloadBlob === 'function') {
          window.labtoolsDownloadBlob(filename, blob);
        } else {
          const url  = URL.createObjectURL(blob);
          const a    = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        }
      }).catch(function (e) { toast('Export failed: ' + e.message, 'danger'); });
    });

    drawerEl.querySelector('#wb-import').addEventListener('click', function () {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.addEventListener('change', function () {
        const file = input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
          workbench.importJSON(reader.result).then(function (r) {
            toast('Imported ' + r.imported + ' item' + (r.imported === 1 ? '' : 's') +
              (r.skipped ? ' · ' + r.skipped + ' already present' : ''), 'success');
          }).catch(function (e) { toast('Import failed: ' + e.message, 'danger'); });
        };
        reader.readAsText(file);
      });
      input.click();
    });

    const body = drawerEl.querySelector('#wb-drawer-body');
    body.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      if (btn.getAttribute('data-act') === 'undo') {
        const row = btn.closest('[data-deleted-id]');
        const id = row && row.getAttribute('data-deleted-id');
        undoDelete(deletedRows.filter(function (en) { return en.item.id === id; })[0]);
        return;
      }
      const card = btn.closest('.wb-card');
      if (!card) return;
      const item = findItem(card.getAttribute('data-id'));
      if (!item) return;
      if (btn.getAttribute('data-act') === 'rename') startRename(card, item);
      else if (btn.getAttribute('data-act') === 'delete') deleteItem(card, item);
    });
    body.addEventListener('dblclick', function (e) {
      const label = e.target.closest('.wb-card-label');
      if (!label) return;
      const card = label.closest('.wb-card');
      const item = card && findItem(card.getAttribute('data-id'));
      if (item) startRename(card, item);
    });
    body.addEventListener('keydown', function (e) {
      const card = e.target.classList && e.target.classList.contains('wb-card') ? e.target : null;
      if (!card) {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest('.wb-card-btn')) {
          moveCardFocus(e.target.closest('.wb-card'), e.key === 'ArrowDown' ? 1 : -1, e);
        }
        return;
      }
      const item = findItem(card.getAttribute('data-id'));
      if (!item) return;
      if (e.key === 'F2') { e.preventDefault(); startRename(card, item); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteItem(card, item); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') moveCardFocus(card, e.key === 'ArrowDown' ? 1 : -1, e);
    });

    drawerEl.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'z') return;
      if (e.target.closest && e.target.closest('input, textarea')) return; // native text undo
      if (!lastDeleted || lastDeleted.restored) return;
      e.preventDefault();
      undoDelete(lastDeleted);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !drawerOpen || e.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      const a = document.activeElement;
      if (!a || a === document.body || a === toggleEl || drawerEl.contains(a)) {
        e.preventDefault();
        setDrawer(false, { returnFocus: true });
      }
    });

    renderDrawer();
  }

  /** Stamp a focus request so stale requests expire (see renderDrawer). */
  function requestFocus(target) {
    target.at = Date.now();
    return target;
  }

  function moveCardFocus(card, dir, e) {
    const cards = Array.prototype.slice.call(drawerEl.querySelectorAll('.wb-card:not(.wb-card--deleted)'));
    const i = cards.indexOf(card);
    const next = cards[i + dir];
    if (next) { e.preventDefault(); next.focus(); }
  }

  function findItem(id) {
    for (let i = 0; i < lastItems.length; i++) if (lastItems[i].id === id) return lastItems[i];
    return null;
  }

  function startRename(card, item) {
    const labelEl = card.querySelector('.wb-card-label');
    if (!labelEl || card.querySelector('.wb-rename-input')) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'lt-input lt-input-sm wb-rename-input';
    input.value = item.label;
    input.setAttribute('aria-label', 'New name for “' + item.label + '”');
    labelEl.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    function finish(save) {
      if (done) return;
      done = true;
      const v = input.value.trim();
      input.replaceWith(labelEl);
      if (save && v && v !== item.label) {
        pendingFocus = requestFocus({ id: item.id });
        workbench.updateLabel(item.id, v).then(function () {
          toast('Renamed to “' + v + '”', 'success');
        }).catch(function (err) { toast('Rename failed: ' + err.message, 'danger'); });
      } else {
        card.focus();
        if (renderQueued) renderDrawer();
      }
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
  }

  /**
   * Delete immediately. The card is replaced by an inline "Deleted · Undo"
   * row for a few seconds (focus moves to its Undo button), a toast offers
   * Undo too, and Ctrl/Cmd+Z inside the drawer restores the last deletion.
   */
  function deleteItem(card, item) {
    const entry = { item: item, restored: false, timer: null, toast: null };
    deletedRows.push(entry);
    lastDeleted = entry;
    pendingFocus = requestFocus({ undo: item.id });
    workbench.remove(item.id).then(function () {
      entry.timer = setTimeout(function () { expireUndoRow(entry); }, UNDO_ROW_MS);
      entry.toast = toast('Deleted “' + item.label + '”', 'info', {
        action: { label: 'Undo', onAction: function () { undoDelete(entry); } },
      });
    }).catch(function (err) {
      deletedRows = deletedRows.filter(function (en) { return en !== entry; });
      pendingFocus = requestFocus({ id: item.id });
      renderDrawer();
      toast('Delete failed: ' + err.message, 'danger');
    });
  }

  function expireUndoRow(entry) {
    if (deletedRows.indexOf(entry) === -1) return;
    const row = drawerEl && drawerEl.querySelector('[data-deleted-id="' + cssEscape(entry.item.id) + '"]');
    if (row && row.contains(document.activeElement)) {
      const sib = nearestCard(row);
      pendingFocus = requestFocus(sib ? { id: sib.getAttribute('data-id') } : { heading: true });
    }
    deletedRows = deletedRows.filter(function (en) { return en !== entry; });
    renderDrawer();
  }

  function nearestCard(row) {
    let el = row.nextElementSibling;
    while (el && !(el.classList.contains('wb-card') && !el.classList.contains('wb-card--deleted'))) el = el.nextElementSibling;
    if (el) return el;
    const all = Array.prototype.slice.call(drawerEl.querySelectorAll('.wb-card:not(.wb-card--deleted)'));
    return all.length ? all[all.length - 1] : null;
  }

  function undoDelete(entry) {
    if (!entry || entry.restored) return Promise.resolve(false);
    entry.restored = true;
    clearTimeout(entry.timer);
    deletedRows = deletedRows.filter(function (en) { return en !== entry; });
    if (entry.toast && typeof entry.toast.dismiss === 'function') entry.toast.dismiss();
    pendingFocus = requestFocus({ id: entry.item.id });
    return restoreItem(entry.item).then(function () {
      toast('Restored “' + entry.item.label + '”', 'success');
      return true;
    }).catch(function (err) {
      toast('Undo failed: ' + err.message, 'danger');
      return false;
    });
  }

  function cssEscape(v) {
    return (window.CSS && typeof window.CSS.escape === 'function') ? window.CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&');
  }

  function setDrawer(open, opts) {
    if (!drawerEl) return;
    const o = opts || {};
    const wasInside = drawerEl.contains(document.activeElement);
    drawerOpen = !!open;
    drawerEl.classList.toggle('open', drawerOpen);
    if (drawerOpen) drawerEl.removeAttribute('inert'); else drawerEl.setAttribute('inert', '');
    if (toggleEl) {
      toggleEl.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
      toggleEl.classList.toggle('open', drawerOpen);
    }
    document.body.classList.toggle('wb-drawer-open', drawerOpen);
    if (drawerOpen) {
      renderDrawer();
      const heading = drawerEl.querySelector('.wb-drawer-title');
      if (heading) heading.focus({ preventScroll: true });
    } else if ((o.returnFocus || wasInside) && toggleEl) {
      toggleEl.focus();
    }
    try {
      window.dispatchEvent(new CustomEvent('labtools:workbench-drawer', { detail: { open: drawerOpen } }));
    } catch (_) { /* old browsers */ }
  }

  function toggleDrawer() {
    setDrawer(!drawerOpen, { returnFocus: drawerOpen });
  }

  function updateCount(n) {
    const label = n + ' item' + (n === 1 ? '' : 's');
    [toggleEl && toggleEl.querySelector('.wb-toggle-count'),
     drawerEl && drawerEl.querySelector('.wb-drawer-count')].forEach(function (el) {
      if (!el) return;
      el.textContent = String(n);
      el.hidden = n === 0;
    });
    if (toggleEl) toggleEl.setAttribute('aria-label', 'Workbench, ' + label);
  }

  function renderDrawer() {
    const body = document.getElementById('wb-drawer-body');
    if (!body) return;
    if (body.querySelector('.wb-rename-input')) { renderQueued = true; return; }
    renderQueued = false;

    workbench.getAll().then(function (items) {
      lastItems = items;
      updateCount(items.length);
      // A rename may have started while the data was loading: don't clobber it.
      if (body.querySelector('.wb-rename-input')) { renderQueued = true; return; }
      const exportBtn = drawerEl && drawerEl.querySelector('#wb-export');
      const clearBtn = drawerEl && drawerEl.querySelector('#wb-clear-all');
      if (exportBtn) exportBtn.disabled = !items.length;
      if (clearBtn) clearBtn.disabled = !items.length;

      const active = document.activeElement;
      const activeCard = active && body.contains(active) && active.closest ? active.closest('.wb-card') : null;
      const requested = pendingFocus;
      const focusAfter = requested || (activeCard ? (activeCard.getAttribute('data-id')
        ? { id: activeCard.getAttribute('data-id') } : { undo: activeCard.getAttribute('data-deleted-id') }) : null);

      const liveIds = {};
      items.forEach(function (it) { liveIds[it.id] = true; });
      const pendingRows = deletedRows.filter(function (en) { return !liveIds[en.item.id]; });
      const rows = items.map(function (it) { return { item: it, deleted: false }; })
        .concat(pendingRows.map(function (en) { return { item: en.item, deleted: true }; }))
        .sort(function (a, b) { return (b.item.timestamp || 0) - (a.item.timestamp || 0); });

      if (!rows.length) {
        body.innerHTML = '<div class="wb-empty"><div class="wb-empty-icon" aria-hidden="true">' + ICONS.tray +
          '</div><p class="wb-empty-title">Nothing saved yet</p>' +
          '<p>Use <strong>Save to Workbench</strong> in a tool to keep results here and load them into other tools.</p></div>';
      } else {
        const groups = {};
        rows.forEach(function (row) {
          const t = row.item.type || 'generic';
          (groups[t] || (groups[t] = [])).push(row);
        });

        let html = '';
        Object.keys(groups).forEach(function (type) {
          const meta = typeMeta(type);
          const groupRows = groups[type];
          const liveCount = groupRows.filter(function (r) { return !r.deleted; }).length;
          html += '<section class="wb-group" aria-label="' + escapeHtml(meta.name) + '">';
          html += '<div class="wb-group-header">';
          html += '<span class="wb-group-icon" aria-hidden="true">' + meta.icon + '</span>';
          html += '<span class="wb-group-label">' + escapeHtml(meta.name) + '</span>';
          html += '<span class="wb-group-count">' + liveCount + '</span>';
          html += '</div>';
          groupRows.forEach(function (row) {
            const item = row.item;
            if (row.deleted) {
              html += '<div class="wb-card wb-card--deleted" data-deleted-id="' + escapeHtml(item.id) + '">';
              html += '<span class="wb-card-main"><span class="wb-card-deleted-text">Deleted “' + escapeHtml(item.label) + '”</span></span>';
              html += '<button type="button" class="lt-btn lt-btn-ghost lt-btn-sm wb-undo-btn" data-act="undo" aria-label="Undo delete of “' +
                escapeHtml(item.label) + '”">Undo</button>';
              html += '</div>';
              return;
            }
            const by = toolName(item.tool);
            const when = item.timestamp ? relativeTime(item.timestamp) : '';
            html += '<div class="wb-card" tabindex="0" data-id="' + escapeHtml(item.id) + '"' +
              ' aria-label="' + escapeHtml(item.label + ', ' + meta.name + (when ? ', saved ' + when : '')) + '">';
            html += '<div class="wb-card-main">';
            html += '<span class="wb-card-label" title="' + escapeHtml(item.label) + '">' + escapeHtml(item.label) + '</span>';
            html += '<span class="wb-card-meta">' + escapeHtml([by, when].filter(Boolean).join(' · ')) + '</span>';
            html += '</div>';
            html += '<div class="wb-card-actions">';
            html += '<button type="button" class="wb-card-btn" data-act="rename" aria-label="Rename “' +
              escapeHtml(item.label) + '”" title="Rename">' + ICONS.edit + '</button>';
            html += '<button type="button" class="wb-card-btn wb-card-btn--danger" data-act="delete" aria-label="Delete “' +
              escapeHtml(item.label) + '”" title="Delete">' + ICONS.trash + '</button>';
            html += '</div></div>';
          });
          html += '</section>';
        });
        body.innerHTML = html;
      }

      if (focusAfter && drawerOpen) {
        let target = null;
        if (focusAfter.undo) {
          const row = body.querySelector('[data-deleted-id="' + cssEscape(focusAfter.undo) + '"]');
          target = row && row.querySelector('.wb-undo-btn');
        } else if (focusAfter.id) {
          const cards = body.querySelectorAll('.wb-card');
          for (let i = 0; i < cards.length; i++) {
            if (cards[i].getAttribute('data-id') === focusAfter.id) { target = cards[i]; break; }
          }
        }
        // A render that started before the change landed may not contain the
        // target yet: keep a fresh request for the next render.
        if (!target && requested && pendingFocus === requested && Date.now() - (requested.at || 0) < 1500) return;
        if (!target) target = drawerEl.querySelector('.wb-drawer-title');
        if (target) target.focus({ preventScroll: false });
      }
      if (requested && pendingFocus === requested) pendingFocus = null;
    }).catch(function (err) {
      console.error('Workbench render error:', err);
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 9. Standard Save / Load wiring (DESIGN-GUIDE §6.3)
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Wire a tool's "Save to Workbench" / "Load from Workbench" buttons.
   *
   * `produces` / `consumes` are OPTIONAL: when omitted they are read (at click
   * time) from `window.__labtoolsToolTypes[tool]`, i.e. from the tool's single
   * literal `labtoolsRegisterToolTypes('id', [...], [...])` call, which unit
   * tests scan for. When passed they are used as given, and registered via
   * labtoolsRegisterToolTypes only if the tool has no declaration yet.
   *
   * Save: serialize() → (null → "Nothing to save yet") → schema check (first
   * error shown) → name dialog prefilled with suggestLabel() → if an item of
   * the same type already has that name, confirm the replacement (declining
   * returns to the name dialog) → workbench.put → toast.
   * Load: compatible items only (by consumes) → picker → confirm when
   * hasData() is true → apply(data, type, item) → toast. Errors thrown by
   * apply (sync or async) show a danger toast. An apply that returns (or
   * resolves to) exactly `false` has handled its own feedback (e.g. qPCR
   * Analysis keeps a layout pending until a run is imported), so the
   * "Loaded" toast is skipped.
   *
   * Deep link (D-21): when the page URL carries `?wbLoad=<item id>`, the first
   * wired tool on the page loads that item through the same path as Load
   * (replace confirm when hasData(), apply, toast) once the page has
   * initialised, and the parameter is stripped with history.replaceState so a
   * reload does not load it again. An unknown id, or an item whose type is not
   * in `consumes`, shows a warning toast instead.
   *
   * After a successful deep-link load any restore notice on the page is
   * dismissed, so its "Start fresh" cannot wipe the loaded item.
   *
   * The returned `saveItem(opts?)` saves like `save()` but resolves the stored
   * item (`{ id, label, type }`) or null, so a tool can hand it to another page
   * (`labtoolsToolHref(id) + '?wbLoad=' + item.id`). opts: `title`,
   * `confirmText`, `message` (name dialog text) and `uniqueName` (suggest
   * "name (2)" instead of a taken name). `loadById(id)` runs the deep-link
   * load for an id.
   *
   * @param {{
   *   tool: string,
   *   produces?: string[],
   *   consumes?: string[],
   *   saveButton?: (HTMLElement|string),
   *   loadButton?: (HTMLElement|string),
   *   serialize?: function(): *,
   *   saveType?: (string|function(*): string),
   *   suggestLabel?: function(): string,
   *   metadata?: function(*): object,
   *   apply?: function(*, string, object): (void|Promise<void>),
   *   hasData?: function(): boolean
   * }} opts
   * @returns {{save: function(): Promise<boolean>, load: function(): Promise<boolean>,
   *            saveItem: function(Object=): Promise<?{id: string, label: string, type: string}>,
   *            loadById: function(string): Promise<boolean>}}
   */
  function labtoolsWireWorkbench(opts) {
    const o = opts || {};
    const tool = o.tool || '';
    const passedProduces = Array.isArray(o.produces);
    const passedConsumes = Array.isArray(o.consumes);

    const declaredNow = (window.__labtoolsToolTypes || {})[tool];
    if ((passedProduces || passedConsumes) && !declaredNow &&
        typeof window.labtoolsRegisterToolTypes === 'function') {
      window.labtoolsRegisterToolTypes(tool, o.produces || [], o.consumes || []);
    }

    function resolveTypes() {
      const d = (window.__labtoolsToolTypes || {})[tool] || null;
      return {
        produces: passedProduces ? o.produces : ((d && d.produces) || []),
        consumes: passedConsumes ? o.consumes : ((d && d.consumes) || []),
      };
    }

    let busy = false;

    function saveItem(saveOpts) {
      const so = saveOpts || {};
      if (busy) return Promise.resolve(null);
      let payload;
      try { payload = typeof o.serialize === 'function' ? o.serialize() : null; }
      catch (err) {
        console.error('Workbench serialize failed:', err);
        toast('Couldn’t prepare the data to save: ' + (err && err.message ? err.message : err), 'danger');
        return Promise.resolve(null);
      }
      if (payload === null || payload === undefined) {
        toast('Nothing to save yet', 'info');
        return Promise.resolve(null);
      }
      const types = resolveTypes();
      let type;
      try { type = typeof o.saveType === 'function' ? o.saveType(payload) : (o.saveType || types.produces[0]); }
      catch (err) { type = null; console.error('Workbench saveType failed:', err); }
      if (!type) {
        console.error('labtoolsWireWorkbench: no save type for tool "' + tool + '"');
        toast('This tool can’t save to the Workbench', 'danger');
        return Promise.resolve(null);
      }
      if (typeof window.validateWorkbenchType === 'function') {
        const check = window.validateWorkbenchType(type, payload);
        if (!check.valid) {
          console.warn('Workbench save blocked by schema:', check.errors);
          toast('Can’t save: ' + check.errors[0], 'danger');
          return Promise.resolve(null);
        }
      }
      const typeName = typeMeta(type).name;
      let suggested = '';
      try { suggested = typeof o.suggestLabel === 'function' ? (o.suggestLabel() || '') : ''; }
      catch (_) { suggested = ''; }
      if (!suggested) {
        const stamp = typeof window.labtoolsFormatTimestamp === 'function'
          ? window.labtoolsFormatTimestamp(Date.now()) : new Date().toISOString().slice(0, 10);
        suggested = typeName + ' ' + stamp;
      }

      busy = true;

      // A duplicate is an item with the same name AND the same type.
      function findDuplicate(name) {
        return workbench.getByType(type).then(function (items) {
          for (let i = 0; i < items.length; i++) if (items[i].label === name) return items[i];
          return null;
        });
      }
      // Ask for a name; if it is taken, confirm the replacement. Declining the
      // replacement returns to the name dialog (prefilled) instead of aborting.
      function chooseName(value) {
        return askName({
          title: so.title || 'Save to Workbench',
          label: 'Name',
          value: String(value),
          confirmText: so.confirmText || 'Save',
          message: so.message || ('Saved as a ' + typeName + ' in this browser, ready to load into other tools.'),
        }).then(function (name) {
          if (!name) return null;
          return findDuplicate(name).then(function (existing) {
            if (!existing) return { name: name, existing: null };
            return askConfirm({
              title: 'Replace existing item?',
              message: 'A ' + typeName + ' named “' + name + '” is already in the Workbench. ' +
                'Replace it with the current data?',
              confirmText: 'Replace',
              cancelText: 'Change name',
              danger: true,
            }).then(function (ok) { return ok ? { name: name, existing: existing } : chooseName(name); });
          });
        });
      }

      // uniqueName: suggest "name (2)" when the name is taken, so a hand-off is
      // one step (the replace confirm only appears for a name the user typed).
      function freeName(name) {
        if (!so.uniqueName) return Promise.resolve(name);
        return workbench.getByType(type).then(function (items) {
          const taken = {};
          items.forEach(function (it) { taken['=' + it.label] = true; });
          let candidate = name;
          for (let n = 2; taken['=' + candidate]; n++) candidate = name + ' (' + n + ')';
          return candidate;
        }, function () { return name; });
      }

      return freeName(suggested).then(chooseName).then(function (r) {
        if (!r) return null;
        let meta = null;
        try { meta = typeof o.metadata === 'function' ? o.metadata(payload) : null; } catch (_) { meta = null; }
        let savedId = null;
        return workbench.put(type, r.name, payload, meta, tool).then(function (id) {
          savedId = id;
          return r.existing ? workbench.remove(r.existing.id) : null;
        }).then(function () {
          toast('Saved “' + r.name + '” to Workbench', 'success');
          return { id: savedId, label: r.name, type: type };
        });
      }).catch(function (err) {
        console.error('Workbench save failed:', err);
        toast('Couldn’t save: ' + firstSchemaError(err), 'danger');
        return null;
      }).then(function (result) { busy = false; return result; });
    }

    function save() {
      return saveItem().then(function (item) { return !!item; });
    }

    // Replace confirm (when hasData) → apply → toast. Shared by Load and ?wbLoad.
    function applyChosen(item) {
      let needsConfirm = false;
      try { needsConfirm = typeof o.hasData === 'function' && !!o.hasData(); } catch (_) { needsConfirm = false; }
      const gate = needsConfirm ? askConfirm({
        title: 'Replace current data?',
        message: 'Loading “' + item.label + '” will replace the data on this page.',
        confirmText: 'Load',
      }) : Promise.resolve(true);
      return gate.then(function (ok) {
        if (!ok) return false;
        return Promise.resolve()
          .then(function () {
            if (typeof o.apply !== 'function') throw new Error('this tool has no apply()');
            return o.apply(item.data, item.type, item);
          })
          .then(function (res) {
            if (res === false) return false;   // the tool reported the outcome itself
            toast('Loaded “' + item.label + '”', 'success');
            return true;
          }, function (err) {
            console.warn('Workbench apply failed:', err);
            toast('Couldn’t load “' + item.label + '”: ' + (err && err.message ? err.message : err), 'danger');
            return false;
          });
      });
    }

    function load() {
      if (busy) return Promise.resolve(false);
      const types = resolveTypes();
      if (!types.consumes.length) {
        toast('This tool can’t load Workbench items', 'info');
        return Promise.resolve(false);
      }
      const names = types.consumes.map(function (t) { return typeMeta(t).name; });
      busy = true;
      return Promise.all(types.consumes.map(function (t) { return workbench.getByType(t); }))
        .then(function (groups) {
          const items = [].concat.apply([], groups).sort(function (a, b) {
            return (b.timestamp || 0) - (a.timestamp || 0);
          });
          if (!items.length) {
            toast('No ' + joinOr(names) + ' items in the Workbench yet', 'info');
            return false;
          }
          return openPicker(items, types.consumes).then(function (item) {
            if (!item) return false;
            return applyChosen(item);
          });
        })
        .catch(function (err) {
          console.error('Workbench load failed:', err);
          toast('Couldn’t read the Workbench: ' + (err && err.message ? err.message : err), 'danger');
          return false;
        })
        .then(function (result) { busy = false; return result; });
    }

    // Load one item by id (the ?wbLoad deep link): unknown id or a type this
    // tool does not consume → warning toast; otherwise the normal apply path.
    function loadById(id) {
      if (busy) return Promise.resolve(false);
      const types = resolveTypes();
      busy = true;
      return Promise.resolve()
        .then(function () { return workbench.getItem(String(id)); })
        .then(function (item) {
          if (!item) {
            toast('The linked Workbench item wasn’t found. It may have been deleted.', 'warn');
            return false;
          }
          if (types.consumes.indexOf(item.type) === -1) {
            toast('“' + item.label + '” is a ' + typeMeta(item.type).name + ', which this tool can’t load', 'warn');
            return false;
          }
          return applyChosen(item).then(function (ok) {
            // The linked item now replaces any restored session, so its
            // "Start fresh" action must not be able to wipe it.
            if (ok) dismissRestoreNotices();
            return ok;
          });
        })
        .catch(function (err) {
          console.warn('Workbench deep link failed:', err);
          toast('Couldn’t read the Workbench: ' + (err && err.message ? err.message : err), 'danger');
          return false;
        })
        .then(function (result) { busy = false; return result; });
    }

    function bind() {
      const sb = resolveEl(o.saveButton);
      const lb = resolveEl(o.loadButton);
      if (sb && !sb.__ltWbBound) {
        sb.__ltWbBound = true;
        sb.addEventListener('click', function (e) { e.preventDefault(); save(); });
      }
      if (lb && !lb.__ltWbBound) {
        lb.__ltWbBound = true;
        lb.addEventListener('click', function (e) { e.preventDefault(); load(); });
      }
      const linkId = takeDeepLinkId();
      // Let the tool finish initialising (autosave restore, first render)
      // before the linked item is applied over it.
      if (linkId) setTimeout(function () { loadById(linkId); }, 0);
    }
    if (document.readyState === 'loading' || document.readyState === undefined) {
      if (typeof document.addEventListener === 'function') document.addEventListener('DOMContentLoaded', bind);
    } else {
      bind();
    }

    return { save: save, load: load, saveItem: saveItem, loadById: loadById };
  }

  /** Dismiss any "Restored your previous session" notice on the page. */
  function dismissRestoreNotices() {
    try {
      Array.prototype.forEach.call(document.querySelectorAll('.lt-restore'), function (el) {
        const close = el.querySelector('.lt-restore-actions [aria-label="Dismiss"]');
        if (close) close.click();
        else if (el.parentNode) el.parentNode.removeChild(el);
      });
    } catch (_) { /* non-browser shim */ }
  }

  // ?wbLoad=<id> is consumed once per page, by the first wired tool.
  let deepLinkTaken = false;

  /**
   * Read and strip `?wbLoad=<id>` from the page URL (once per page).
   * @returns {?string}
   */
  function takeDeepLinkId() {
    if (deepLinkTaken) return null;
    let loc = null;
    try { loc = window.location; } catch (_) { loc = null; }
    const search = loc && typeof loc.search === 'string' ? loc.search : '';
    if (!search) return null;
    const parts = search.replace(/^\?/, '').split('&');
    let id = null;
    const rest = [];
    parts.forEach(function (part) {
      if (!part) return;
      const eq = part.indexOf('=');
      const key = eq === -1 ? part : part.slice(0, eq);
      if (key === 'wbLoad') {
        if (id === null) {
          try { id = decodeURIComponent((eq === -1 ? '' : part.slice(eq + 1)).replace(/\+/g, ' ')); }
          catch (_) { id = ''; }
        }
      } else {
        rest.push(part);
      }
    });
    if (id === null) return null;
    deepLinkTaken = true;
    try {
      const url = (loc.pathname || '') + (rest.length ? '?' + rest.join('&') : '') + (loc.hash || '');
      window.history.replaceState(window.history.state, '', url);
    } catch (_) { /* file:// or a non-browser shim */ }
    if (!id) {
      toast('The linked Workbench item wasn’t found. It may have been deleted.', 'warn');
      return null;
    }
    return id;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // 10. Bootstrap + global exposure
  // ───────────────────────────────────────────────────────────────────────────

  // Scripts load in <head> before DOMContentLoaded, so the listener is the
  // normal path; the interactive/complete branch only covers late/dynamic
  // injection. (In a non-browser shim readyState is undefined → neither runs.)
  if (document.readyState === 'interactive' || document.readyState === 'complete') {
    initDrawer();
  } else {
    document.addEventListener('DOMContentLoaded', initDrawer);
  }

  window.workbench  = workbench;
  window.showPicker = showPicker;
  window.showToast  = showToast;
  window.wbTypes    = (window.DATA_TYPES || {});
  window.labtoolsWireWorkbench = labtoolsWireWorkbench;

  /**
   * Register stable test hooks for a tool so the integration harness
   * (tests/e2e) can drive it without reaching into globals.
   *
   * @param {string} toolName  e.g. 'bca-assay'
   * @param {object} hooks     { serialize?, apply?, state?, describe? }
   */
  function labtoolsRegisterTestHooks(toolName, hooks) {
    window.__labtoolsTestHooks = window.__labtoolsTestHooks || {};
    window.__labtoolsTestHooks[toolName] = hooks;
  }
  window.labtoolsRegisterTestHooks = labtoolsRegisterTestHooks;
})();
