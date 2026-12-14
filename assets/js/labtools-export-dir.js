/**
 * LabTools — Export folders (labtools-export-dir.js) · prototype
 * ==============================================================
 * Optional: lets a tool write its exports straight into a folder tree
 *
 *   <LabTools root you pick>/<tool-id>/<subfolder>/<file>
 *
 * using the File System Access API (Chromium browsers). The user can also
 * point one tool at any other folder. Folder handles are remembered in
 * IndexedDB (`labtools-export-dir`); the files themselves are only exports —
 * the tools keep their data in localStorage / the Workbench as before.
 *
 * Everywhere else (Firefox, Safari, no folder chosen, permission refused,
 * folder moved) the file downloads normally with its folder path folded into
 * the name, e.g. `LabTools__drug-dosage__logs__drug-dosage-log-….csv`, so
 * assets/scripts/labtools-sort.{command,ps1} can file it later.
 *
 *   labtoolsExportDir.supported() → boolean
 *   labtoolsExportDir.status(tool) → Promise<{ supported, mode: 'unsupported'|'none'|'root'|'custom', label }>
 *   labtoolsExportDir.chooseRoot() → Promise<boolean>          // picker opens in Downloads
 *   labtoolsExportDir.chooseToolFolder(tool) → Promise<boolean>
 *   labtoolsExportDir.resetToolFolder(tool) → Promise<void>
 *   labtoolsExportDir.directory(tool, subdir) → Promise<FileSystemDirectoryHandle|null>  // no prompts
 *   labtoolsExportDir.write(tool, subdir, filename, blob, { skipIfIdentical, conflictSuffix })
 *     → Promise<{ how: 'folder'|'skipped'|'download', path: string, reason: string }>
 *
 * Pure helpers (unit-tested): labtoolsExportSafePart, labtoolsExportFlatName,
 * labtoolsExportAltName.
 *
 * Plain script; no DOM or IndexedDB access at load time (loads in node:vm).
 * Promotion note (DESIGN-DELIVERY D-22): Drug Dosage is the first user.
 */

var LABTOOLS_EXPORT_ROOT_NAME = 'LabTools';
var LABTOOLS_EXPORT_SEP = '__';

/**
 * Make one path part safe for a file name: no path separators or reserved
 * characters, no "__" (the flat-name separator), trimmed.
 * @param {string} part
 * @returns {string}
 */
function labtoolsExportSafePart(part) {
  var s = String(part === null || part === undefined ? '' : part)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return s || 'file';
}

/**
 * Flat download name that encodes the folder path.
 * @param {string} tool
 * @param {string} subdir   '' for the tool folder itself
 * @param {string} filename
 * @returns {string} e.g. "LabTools__drug-dosage__logs__log.csv"
 */
function labtoolsExportFlatName(tool, subdir, filename) {
  var parts = [LABTOOLS_EXPORT_ROOT_NAME, tool];
  if (subdir) parts.push(subdir);
  parts.push(filename);
  return parts.map(labtoolsExportSafePart).join(LABTOOLS_EXPORT_SEP);
}

/**
 * Alternative name when `filename` is taken: insert `suffix` (and/or " (n)")
 * before the extension. n ≤ 1 adds no counter.
 * @param {string} filename
 * @param {string} suffix
 * @param {number} n
 * @returns {string}
 */
function labtoolsExportAltName(filename, suffix, n) {
  var name = String(filename);
  var dot = name.lastIndexOf('.');
  var stem = dot > 0 ? name.slice(0, dot) : name;
  var ext = dot > 0 ? name.slice(dot) : '';
  return stem + (suffix || '') + (n > 1 ? ' (' + n + ')' : '') + ext;
}

var labtoolsExportDir = (function () {
  var DB_NAME = 'labtools-export-dir';
  var STORE = 'handles';
  var dbPromise = null;

  function win() { return typeof window !== 'undefined' ? window : null; }

  function supported() {
    var w = win();
    if (!w || typeof w.showDirectoryPicker !== 'function') return false;
    if (w.isSecureContext === false) return false;
    try { if (w.self !== w.top) return false; } catch (_) { return false; }
    return typeof indexedDB !== 'undefined' && !!indexedDB;
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () {
        var db = req.result;
        // Let go when another tab deletes or upgrades the database (the hub's
        // "Clear all data"), so its request is not blocked; reopen on next use.
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error); };
    }).catch(function (err) { dbPromise = null; throw err; });
    return dbPromise;
  }

  function idb(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode);
        var req = fn(tx.objectStore(STORE));
        tx.oncomplete = function () { resolve(req ? req.result : undefined); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  function getHandle(key) {
    if (!supported()) return Promise.resolve(null);
    return idb('readonly', function (s) { return s.get(key); }).then(function (h) { return h || null; })
      .catch(function () { return null; });
  }
  function setHandle(key, h) { return idb('readwrite', function (s) { return s.put(h, key); }); }
  function delHandle(key) { return idb('readwrite', function (s) { return s.delete(key); }); }

  function toolKey(tool) { return 'tool:' + tool; }

  function pick(startIn) {
    var w = win();
    var opts = { id: 'labtools-export', mode: 'readwrite' };
    if (startIn) opts.startIn = startIn;
    return Promise.resolve().then(function () { return w.showDirectoryPicker(opts); })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return null;
        // Some versions reject an unknown startIn; retry without it.
        if (startIn) return w.showDirectoryPicker({ mode: 'readwrite' });
        throw err;
      });
  }

  function ensurePermission(handle, prompt) {
    if (!handle || typeof handle.queryPermission !== 'function') return Promise.resolve(!!handle);
    var desc = { mode: 'readwrite' };
    return Promise.resolve(handle.queryPermission(desc)).then(function (state) {
      if (state === 'granted') return true;
      if (!prompt || typeof handle.requestPermission !== 'function') return false;
      return Promise.resolve(handle.requestPermission(desc)).then(function (s) { return s === 'granted'; });
    }).catch(function () { return false; });
  }

  /** The tool's base folder (custom, or <root>/<tool>) — or null. */
  function baseFolder(tool, opts) {
    var o = opts || {};
    return getHandle(toolKey(tool)).then(function (custom) {
      if (custom) return { handle: custom, custom: true };
      return getHandle('root').then(function (root) { return root ? { handle: root, custom: false } : null; });
    }).then(function (base) {
      if (!base) return null;
      return ensurePermission(base.handle, !!o.prompt).then(function (ok) {
        if (!ok) { var e = new Error('permission'); e.code = 'permission'; throw e; }
        if (base.custom) return base.handle;
        return base.handle.getDirectoryHandle(tool, { create: !!o.create });
      });
    });
  }

  function status(tool) {
    if (!supported()) return Promise.resolve({ supported: false, mode: 'unsupported', label: '' });
    return getHandle(toolKey(tool)).then(function (custom) {
      if (custom) return { supported: true, mode: 'custom', label: custom.name };
      return getHandle('root').then(function (root) {
        if (root) return { supported: true, mode: 'root', label: root.name + ' / ' + tool };
        return { supported: true, mode: 'none', label: 'Downloads (no folder set)' };
      });
    });
  }

  function chooseRoot() {
    if (!supported()) return Promise.resolve(false);
    return pick('downloads').then(function (h) {
      if (!h) return false;
      return setHandle('root', h).then(function () { return true; });
    });
  }

  function chooseToolFolder(tool) {
    if (!supported()) return Promise.resolve(false);
    return getHandle('root').then(function (root) {
      return pick(root || 'downloads');
    }).then(function (h) {
      if (!h) return false;
      return setHandle(toolKey(tool), h).then(function () { return true; });
    });
  }

  function resetToolFolder(tool) {
    if (!supported()) return Promise.resolve();
    return delHandle(toolKey(tool)).catch(function () {});
  }

  /** Folder handle for pickers' startIn — never prompts, never creates. */
  function directory(tool, subdir) {
    if (!supported()) return Promise.resolve(null);
    return baseFolder(tool, { prompt: false, create: false }).then(function (base) {
      if (!base || !subdir) return base;
      return base.getDirectoryHandle(subdir, { create: false }).catch(function () { return base; });
    }).catch(function () { return null; });
  }

  function readText(fileHandle) {
    return fileHandle.getFile().then(function (f) { return f.text(); });
  }

  function blobText(blob) {
    if (blob && typeof blob.text === 'function') return blob.text();
    return Promise.resolve(String(blob));
  }

  function download(tool, subdir, filename, blob, reason) {
    var flat = labtoolsExportFlatName(tool, subdir, filename);
    if (typeof labtoolsDownloadBlob === 'function') labtoolsDownloadBlob(flat, blob);
    return { how: 'download', path: flat, reason: reason || '' };
  }

  function write(tool, subdir, filename, blob, opts) {
    var o = opts || {};
    if (!supported()) return Promise.resolve(download(tool, subdir, filename, blob, 'unsupported'));
    return baseFolder(tool, { prompt: true, create: true }).then(function (base) {
      if (!base) return download(tool, subdir, filename, blob, 'none');
      var dirP = subdir ? base.getDirectoryHandle(subdir, { create: true }) : Promise.resolve(base);
      return dirP.then(function (dir) {
        function exists(name) {
          return dir.getFileHandle(name, { create: false }).then(function (h) { return h; }, function () { return null; });
        }
        function freeName(n) {
          var candidate = labtoolsExportAltName(filename, o.conflictSuffix || '', n);
          return exists(candidate).then(function (h) { return h ? freeName(n + 1) : candidate; });
        }
        return exists(filename).then(function (existing) {
          if (!existing) return filename;
          if (!o.skipIfIdentical) return freeName(o.conflictSuffix ? 1 : 2);
          return Promise.all([readText(existing), blobText(blob)]).then(function (pair) {
            return pair[0] === pair[1] ? null : freeName(o.conflictSuffix ? 1 : 2);
          });
        }).then(function (name) {
          var path = [base.name, subdir, name].filter(Boolean).join('/');
          if (name === null) return { how: 'skipped', path: [base.name, subdir, filename].filter(Boolean).join('/'), reason: 'identical' };
          return dir.getFileHandle(name, { create: true })
            .then(function (fh) { return fh.createWritable(); })
            .then(function (w) {
              return Promise.resolve(w.write(blob)).then(function () { return w.close(); });
            })
            .then(function () { return { how: 'folder', path: path, reason: '' }; });
        });
      });
    }).catch(function (err) {
      var reason = err && err.code === 'permission' ? 'permission' : 'error';
      return download(tool, subdir, filename, blob, reason);
    });
  }

  return {
    supported: supported,
    status: status,
    chooseRoot: chooseRoot,
    chooseToolFolder: chooseToolFolder,
    resetToolFolder: resetToolFolder,
    directory: directory,
    write: write,
  };
})();

if (typeof window !== 'undefined') window.labtoolsExportDir = labtoolsExportDir;
