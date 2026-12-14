/**
 * LabTools — Shared Browser Utilities (labtools-common.js)
 * ========================================================
 * Escaping, CSV build/parse, text decoding, number parsing, storage,
 * autosave, download/save and small helpers shared by every tool.
 *
 * Plain script with globals (no modules, no build). Loads in node:vm without
 * a DOM: nothing here touches the DOM at load time. Public names use the
 * `labtools` prefix; see docs/design/DESIGN-GUIDE.md §6.1 for the contract.
 *
 * Load order: before labtools-ui.js and labtools-workbench.js.
 */
'use strict';

/**
 * Trigger a browser download for an arbitrary Blob.
 *
 * @param {string} filename
 * @param {Blob} blob
 */
function labtoolsDownloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Trigger a browser download for plain text content.
 *
 * @param {string} filename
 * @param {string} content
 * @param {string} [mimeType]
 */
function labtoolsDownloadText(filename, content, mimeType) {
  const blob = new Blob([content], {
    type: mimeType || 'text/plain;charset=utf-8',
  });
  labtoolsDownloadBlob(filename, blob);
}

/**
 * Read a File object as ArrayBuffer.
 *
 * @param {File} file
 * @returns {Promise<ArrayBuffer>}
 */
function labtoolsReadFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Unable to read file.'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Copy text to the clipboard with a legacy fallback for non-secure contexts.
 *
 * @param {string} text
 * @returns {Promise<void>}
 */
function labtoolsCopyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }

  return new Promise((resolve, reject) => {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'readonly');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      if (!copied) throw new Error('Copy command was rejected.');
      resolve();
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Parse JSON safely and fall back when parsing fails.
 *
 * @param {string|null} raw
 * @param {*} fallback
 * @returns {*}
 */
function labtoolsSafeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch (error) {
    return fallback;
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// v2 additions (DESIGN-GUIDE §6.1)
// Everything below is dependency-free and touches no DOM at load time, so the
// file can be evaluated in node:vm for unit tests. DOM/browser APIs are only
// used inside function bodies and are always feature-checked.
// Private helpers use a leading underscore (`_labtools…`) to avoid colliding
// with tool-level globals; public names use the `labtools` prefix.
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Resolve the global object (window in browsers, the context in node:vm).
 * @returns {object}
 * @private
 */
function _labtoolsGlobal() {
  if (typeof window !== 'undefined' && window) return window;
  return globalThis;
}

// ─── Strings ─────────────────────────────────────────────────────────────────

/**
 * Escape a value for safe insertion into HTML text or a quoted attribute.
 * Escapes & < > " and '. `null`/`undefined` become an empty string.
 *
 * @param {*} value
 * @returns {string}
 * @example labtoolsEscapeHtml('<b>"x"</b>') // '&lt;b&gt;&quot;x&quot;&lt;/b&gt;'
 */
function labtoolsEscapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, function (ch) {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

/**
 * Turn arbitrary text into a URL/filename-friendly slug.
 * Lowercases, strips diacritics, collapses every run of non-alphanumerics
 * into one dash and trims leading/trailing dashes. Returns '' for empty input.
 *
 * @param {*} text
 * @returns {string}
 * @example labtoolsSlugify('My Plate 1') // 'my-plate-1'
 */
function labtoolsSlugify(text) {
  if (text === null || text === undefined) return '';
  let s = String(text);
  if (typeof s.normalize === 'function') s = s.normalize('NFKD');
  return s
    .replace(/[̀-ͯ]/g, '')
    .replace(/[µμ]/g, 'u')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ─── Numbers ─────────────────────────────────────────────────────────────────

/**
 * True when a string is a plain number as a person would type it:
 * optional sign, digits with optional thousands separators or decimal point,
 * optional exponent and optional trailing %. Used by the CSV injection guard.
 *
 * @param {string} s
 * @returns {boolean}
 * @private
 */
function _labtoolsIsNumericString(s) {
  const t = String(s).trim();
  if (!t) return false;
  return /^[+\-−]?(?:\d+(?:[.,]\d+)*|\d*[.,]\d+)(?:[eE][+-]?\d+)?%?$/.test(t);
}

/**
 * Parse a user-entered number tolerantly.
 *
 * Rules (anything else → NaN, including '' and null):
 * - numbers pass through (non-finite → NaN)
 * - surrounding whitespace is ignored; unicode minus (−) is accepted
 * - exponent notation: " 2.5e6 " → 2500000
 * - comma only: valid thousands grouping is removed ("12,345" → 12345,
 *   "1,500" → 1500); otherwise a single comma is a decimal comma
 *   ("2,5" → 2.5, "0,500" → 0.5); several ungrouped commas → NaN ("1,2,3")
 * - dot only: always a decimal point ("1.500" → 1.5)
 * - both: the LAST separator is the decimal mark and the other must be valid
 *   thousands grouping ("1,234.5" → 1234.5, "1.234,5" → 1234.5,
 *   "1,5.5" → NaN)
 * - spaces as thousands separators only in 3-digit groups ("1 500" → 1500;
 *   "1 2" → NaN)
 *
 * @param {*} value
 * @returns {number}
 */
function labtoolsParseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string') return NaN;
  let s = value.trim().replace(/−/g, '-');
  if (!s) return NaN;

  // Space-grouped thousands ("1 500", "12 000.5"): only when groups are 3 digits.
  if (/[\s   ]/.test(s)) {
    if (/^[+-]?\d{1,3}(?:[\s   ]\d{3})+(?:[.,]\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
      s = s.replace(/[\s   ]/g, '');
    } else {
      return NaN;
    }
  }

  const hasComma = s.indexOf(',') !== -1;
  const hasDot = s.indexOf('.') !== -1;
  if (hasComma && hasDot) {
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) {
      if (!/^[+-]?[1-9]\d{0,2}(?:,\d{3})+\.\d*(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
      s = s.replace(/,/g, '');                       // 1,234.5
    } else {
      if (!/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+,\d*$/.test(s)) return NaN;
      s = s.replace(/\./g, '').replace(',', '.');    // 1.234,5
    }
  } else if (hasComma) {
    if (/^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:[eE][+-]?\d+)?$/.test(s)) {
      s = s.replace(/,/g, '');                       // 1,500 / 12,000,000
    } else if ((s.match(/,/g) || []).length === 1) {
      s = s.replace(',', '.');                       // 2,5 (decimal comma)
    } else {
      return NaN;
    }
  }

  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * `labtoolsParseNumber` with a fallback for unparseable input.
 *
 * @param {*} value
 * @param {number} [fallback=0] returned when the value does not parse
 * @returns {number}
 */
function labtoolsToNumber(value, fallback) {
  const n = labtoolsParseNumber(value);
  if (!Number.isNaN(n)) return n;
  return fallback === undefined ? 0 : fallback;
}

/**
 * Clamp a number into [min, max]. Missing bounds are unbounded; swapped
 * bounds are tolerated. A NaN input returns `min` when it is finite, else NaN.
 *
 * @param {number} n
 * @param {number} [min=-Infinity]
 * @param {number} [max=Infinity]
 * @returns {number}
 */
function labtoolsClamp(n, min, max) {
  let lo = (min === undefined || min === null || Number.isNaN(Number(min))) ? -Infinity : Number(min);
  let hi = (max === undefined || max === null || Number.isNaN(Number(max))) ? Infinity : Number(max);
  if (lo > hi) { const t = lo; lo = hi; hi = t; }
  const v = Number(n);
  if (Number.isNaN(v)) return Number.isFinite(lo) ? lo : NaN;
  return Math.min(hi, Math.max(lo, v));
}

// ─── CSV ─────────────────────────────────────────────────────────────────────

/**
 * Format one CSV cell.
 *
 * - `null`/`undefined` and non-finite numbers → ''
 * - quotes the cell when it contains a comma, quote, CR/LF or has
 *   leading/trailing whitespace (embedded quotes are doubled)
 * - formula-injection guard (D-18): when `guard` is true (default) a `'` is
 *   prefixed to NON-NUMERIC strings starting with = + - @ TAB or CR.
 *   Numbers, numeric strings such as "-1.23", and a lone "-" or "+"
 *   (common placeholders) are left untouched.
 *
 * @param {*} value
 * @param {{guard?: boolean}} [opts]
 * @returns {string}
 */
function labtoolsCsvCell(value, opts) {
  const guard = !(opts && opts.guard === false);
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (guard && /^[=+\-@\t\r]/.test(s) && s !== '-' && s !== '+' && !_labtoolsIsNumericString(s)) s = "'" + s;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/**
 * Build CSV text from rows of cells (no trailing line break).
 *
 * @param {Array<Array<*>>} rows
 * @param {{eol?: string, guard?: boolean}} [opts] eol defaults to '\r\n'
 * @returns {string}
 */
function labtoolsToCsv(rows, opts) {
  const eol = (opts && typeof opts.eol === 'string') ? opts.eol : '\r\n';
  const cellOpts = { guard: !(opts && opts.guard === false) };
  if (!Array.isArray(rows)) return '';
  return rows.map(function (row) {
    const cells = Array.isArray(row) ? row : [row];
    return cells.map(function (c) { return labtoolsCsvCell(c, cellOpts); }).join(',');
  }).join(eol);
}

/**
 * Detect the delimiter of delimited text.
 *
 * Looks at up to the first 10 non-blank logical lines (line breaks inside
 * quotes do not split lines; delimiters inside quotes are ignored) and, for
 * each candidate (tab, comma, semicolon), counts how many lines contain it
 * and how many share its most common non-zero count. The candidate present
 * on the most lines wins; ties go to the more consistent count, then to
 * tab > comma > semicolon. This copes with instrument preambles such as a
 * SoftMax "##BLOCKS= 1" first line. Falls back to comma.
 *
 * @param {string} text
 * @returns {string}
 * @private
 */
function _labtoolsDetectDelimiter(text) {
  const CANDIDATES = ['\t', ',', ';'];
  const lines = [];
  let counts = { '\t': 0, ',': 0, ';': 0 };
  let hasContent = false;
  let inQuotes = false;
  const flush = function () {
    if (hasContent) lines.push(counts);
    counts = { '\t': 0, ',': 0, ';': 0 };
    hasContent = false;
  };
  for (let i = 0; i < text.length && lines.length < 10; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') { i++; continue; }
      inQuotes = !inQuotes;
      hasContent = true;
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      flush();
    } else {
      if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++;
      if (!/\s/.test(ch)) hasContent = true;
    }
  }
  if (lines.length < 10) flush();

  let best = ',';
  let bestLines = 0;
  let bestConsistency = 0;
  CANDIDATES.forEach(function (d) {
    const nonZero = lines.map(function (c) { return c[d]; }).filter(function (n) { return n > 0; });
    if (!nonZero.length) return;
    const freq = {};
    let consistency = 0;
    nonZero.forEach(function (n) {
      freq[n] = (freq[n] || 0) + 1;
      if (freq[n] > consistency) consistency = freq[n];
    });
    if (nonZero.length > bestLines || (nonZero.length === bestLines && consistency > bestConsistency)) {
      best = d;
      bestLines = nonZero.length;
      bestConsistency = consistency;
    }
  });
  return best;
}

/**
 * Parse delimited text (RFC 4180).
 *
 * Handles quoted fields, escaped quotes (""), CRLF/LF/CR line breaks,
 * line breaks inside quoted fields, and strips a leading UTF-8 BOM.
 * A trailing line break does not produce an extra empty row; blank lines in
 * the middle become `['']` rows unless `skipEmptyLines` is true.
 *
 * @param {string} text
 * @param {{delimiter?: string, skipEmptyLines?: boolean}} [opts]
 *   delimiter: 'auto' (default) picks tab / comma / semicolon from the first
 *   ~10 non-blank lines (see _labtoolsDetectDelimiter).
 * @returns {string[][]}
 */
function labtoolsParseCsv(text, opts) {
  if (text === null || text === undefined) return [];
  let src = String(text);
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (!src) return [];
  let delim = opts && opts.delimiter;
  if (!delim || delim === 'auto') delim = _labtoolsDetectDelimiter(src);
  const skipEmpty = !!(opts && opts.skipEmptyLines);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false; // whether the current field had any content/quotes
  const n = src.length;

  function endField() { row.push(field); field = ''; fieldStarted = false; }
  function endRow() {
    endField();
    if (!(skipEmpty && row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  }

  for (let i = 0; i < n; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) { inQuotes = true; fieldStarted = true; continue; }
    if (ch === delim) { endField(); continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRow();
      continue;
    }
    field += ch;
    fieldStarted = true;
  }
  // Flush the last row unless the text ended with a line break.
  if (fieldStarted || field !== '' || row.length > 0) endRow();
  return rows;
}

// ─── Text decoding ───────────────────────────────────────────────────────────

/**
 * Decode UTF-16 code units from bytes.
 * @private
 */
function _labtoolsDecodeUtf16(bytes, start, littleEndian) {
  let out = '';
  const CHUNK = 8192;
  let units = [];
  for (let i = start; i + 1 < bytes.length; i += 2) {
    units.push(littleEndian ? (bytes[i] | (bytes[i + 1] << 8)) : ((bytes[i] << 8) | bytes[i + 1]));
    if (units.length >= CHUNK) { out += String.fromCharCode.apply(null, units); units = []; }
  }
  if (units.length) out += String.fromCharCode.apply(null, units);
  return out;
}

/**
 * Strict UTF-8 decoder used when TextDecoder is unavailable.
 * Returns null when the bytes are not valid UTF-8.
 * @private
 */
function _labtoolsDecodeUtf8Strict(bytes, start) {
  const units = [];
  let out = '';
  let i = start;
  while (i < bytes.length) {
    const b = bytes[i];
    let cp;
    let extra;
    if (b < 0x80) { cp = b; extra = 0; }
    else if (b >= 0xc2 && b <= 0xdf) { cp = b & 0x1f; extra = 1; }
    else if (b >= 0xe0 && b <= 0xef) { cp = b & 0x0f; extra = 2; }
    else if (b >= 0xf0 && b <= 0xf4) { cp = b & 0x07; extra = 3; }
    else return null;
    for (let k = 1; k <= extra; k++) {
      const c = bytes[i + k];
      if (c === undefined || (c & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (c & 0x3f);
    }
    if ((extra === 2 && cp < 0x800) || (extra === 3 && (cp < 0x10000 || cp > 0x10ffff)) ||
        (cp >= 0xd800 && cp <= 0xdfff)) return null;
    if (cp > 0xffff) {
      cp -= 0x10000;
      units.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      units.push(cp);
    }
    i += extra + 1;
    if (units.length >= 8192) { out += String.fromCharCode.apply(null, units); units.length = 0; }
  }
  if (units.length) out += String.fromCharCode.apply(null, units);
  return out;
}

/**
 * Windows-1252 decoding used as a fallback for files that are not valid UTF-8
 * (common for instrument exports from Windows PCs, e.g. "µL").
 * @private
 */
function _labtoolsDecodeCp1252(bytes, start) {
  const HIGH = '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž�' +
               '�‘’“”•–—˜™š›œ�žŸ';
  let out = '';
  for (let i = start; i < bytes.length; i++) {
    const b = bytes[i];
    out += (b >= 0x80 && b <= 0x9f) ? HIGH[b - 0x80] : String.fromCharCode(b);
  }
  return out;
}

/**
 * Decode a file's bytes to text.
 *
 * Detects UTF-8 (with or without BOM) and UTF-16 LE/BE (via BOM, or by
 * sniffing null bytes in the first 512 bytes, as written by NanoDrop and
 * other Windows instrument software). Bytes that are not valid UTF-8 fall
 * back to Windows-1252. A string input is returned unchanged (minus a BOM).
 *
 * @param {ArrayBuffer|ArrayBufferView|string} arrayBuffer
 * @returns {string}
 */
function labtoolsDecodeText(arrayBuffer) {
  if (arrayBuffer === null || arrayBuffer === undefined) return '';
  if (typeof arrayBuffer === 'string') {
    return arrayBuffer.charCodeAt(0) === 0xfeff ? arrayBuffer.slice(1) : arrayBuffer;
  }
  if (typeof arrayBuffer !== 'object') return '';
  let bytes;
  try {
    if (arrayBuffer instanceof Uint8Array) bytes = arrayBuffer;
    else if (ArrayBuffer.isView(arrayBuffer)) {
      bytes = new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
    } else {
      bytes = new Uint8Array(arrayBuffer);
    }
  } catch (_) {
    return '';
  }
  if (!bytes.length) return '';

  const hasTD = typeof TextDecoder === 'function';
  const tryTD = function (label, start, fatal) {
    if (!hasTD) return undefined;
    try { return new TextDecoder(label, { fatal: !!fatal }).decode(bytes.subarray(start)); }
    catch (_) { return null; }
  };

  // BOMs
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const t = tryTD('utf-8', 3, false);
    return typeof t === 'string' ? t : (_labtoolsDecodeUtf8Strict(bytes, 3) || _labtoolsDecodeCp1252(bytes, 3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return _labtoolsDecodeUtf16(bytes, 2, true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return _labtoolsDecodeUtf16(bytes, 2, false);

  // Null-byte sniff for BOM-less UTF-16.
  const sample = Math.min(bytes.length, 512) & ~1;
  if (sample >= 2) {
    let evenZeros = 0;
    let oddZeros = 0;
    for (let i = 0; i < sample; i += 2) {
      if (bytes[i] === 0) evenZeros++;
      if (bytes[i + 1] === 0) oddZeros++;
    }
    const pairs = sample / 2;
    if (oddZeros / pairs > 0.3 && evenZeros / pairs < 0.05) return _labtoolsDecodeUtf16(bytes, 0, true);
    if (evenZeros / pairs > 0.3 && oddZeros / pairs < 0.05) return _labtoolsDecodeUtf16(bytes, 0, false);
  }

  // UTF-8, falling back to Windows-1252 for invalid sequences.
  const strict = tryTD('utf-8', 0, true);
  if (typeof strict === 'string') return strict;
  if (strict === undefined) {
    const manual = _labtoolsDecodeUtf8Strict(bytes, 0);
    if (manual !== null) return manual;
    return _labtoolsDecodeCp1252(bytes, 0);
  }
  const cp = tryTD('windows-1252', 0, false);
  return typeof cp === 'string' ? cp : _labtoolsDecodeCp1252(bytes, 0);
}

// ─── Time ────────────────────────────────────────────────────────────────────

/**
 * Coerce a timestamp-like value (ms number, Date, ISO string) to ms or NaN.
 * @private
 */
function _labtoolsToMs(ts) {
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string' && ts.trim()) {
    const asNum = Number(ts);
    return Number.isFinite(asNum) ? asNum : Date.parse(ts);
  }
  return NaN;
}

/**
 * Format a timestamp as local "YYYY-MM-DD HH:MM". Invalid input → ''.
 *
 * @param {number|Date|string} ts
 * @returns {string}
 */
function labtoolsFormatTimestamp(ts) {
  const ms = _labtoolsToMs(ts);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const p = function (v) { return (v < 10 ? '0' : '') + v; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/**
 * Human relative time: "just now", "5m ago", "3h ago", "2d ago", then the
 * date ("2026-11-02") after 30 days. Future times read "just now".
 * Invalid input → ''.
 *
 * @param {number|Date|string} ts
 * @returns {string}
 */
function labtoolsRelativeTime(ts) {
  const ms = _labtoolsToMs(ts);
  if (!Number.isFinite(ms)) return '';
  const sec = Math.floor((Date.now() - ms) / 1000);
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return min + 'm ago';
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + 'h ago';
  const d = Math.floor(hr / 24);
  if (d < 30) return d + 'd ago';
  return labtoolsFormatTimestamp(ms).slice(0, 10);
}

// ─── Functions ───────────────────────────────────────────────────────────────

/**
 * Debounce a function. The returned function delays calls until `ms` have
 * passed without another call; the last call's arguments and `this` win.
 *
 * - `.flush()` runs a pending call immediately and returns its result
 * - `.cancel()` drops a pending call
 * - `.pending()` reports whether a call is waiting
 *
 * @param {Function} fn
 * @param {number} [ms=250]
 * @returns {Function & {flush: Function, cancel: Function, pending: Function}}
 */
function labtoolsDebounce(fn, ms) {
  const wait = Number.isFinite(Number(ms)) ? Math.max(0, Number(ms)) : 250;
  let timer = null;
  let lastArgs = null;
  let lastThis = null;

  function run() {
    timer = null;
    const args = lastArgs || [];
    const ctx = lastThis;
    lastArgs = lastThis = null;
    return fn.apply(ctx, args);
  }
  function debounced() {
    lastArgs = Array.prototype.slice.call(arguments);
    lastThis = this;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(run, wait);
  }
  debounced.flush = function () {
    if (timer === null) return undefined;
    clearTimeout(timer);
    return run();
  };
  debounced.cancel = function () {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    lastArgs = lastThis = null;
  };
  debounced.pending = function () { return timer !== null; };
  return debounced;
}

// ─── File lists (D-24) ───────────────────────────────────────────────────────
// Pure model behind labtoolsFileList (labtools-ui.js). Entries are plain
// objects { id, file, name, size, duplicate }; every function returns a new
// array and never mutates its input.

let _labtoolsFileListSeq = 0;

/**
 * Identity used to spot a file added twice: same name and same size.
 * @param {{name?: string, size?: number}} file
 * @returns {string}
 */
function labtoolsFileSignature(file) {
  const f = file || {};
  return String(f.name || '') + '\u0000' + (Number.isFinite(f.size) ? f.size : '');
}

/** Re-flag duplicates: an entry is a duplicate when an earlier one has its signature. */
function _labtoolsFileListMark(list) {
  const seen = new Set();
  return list.map(function (e) {
    const sig = labtoolsFileSignature(e);
    const dup = seen.has(sig);
    seen.add(sig);
    return dup === e.duplicate ? e : Object.assign({}, e, { duplicate: dup });
  });
}

/**
 * Append files to a list. Duplicates (same name and size as an entry already
 * in the list, or earlier in this batch) are added too, and flagged.
 *
 * @param {Array<object>} list
 * @param {Array<File|{name: string, size: number}>} files
 * @returns {{list: Array<object>, added: Array<object>, duplicates: Array<object>}}
 */
function labtoolsFileListAdd(list, files) {
  const added = Array.prototype.slice.call(files || []).filter(Boolean).map(function (file) {
    _labtoolsFileListSeq += 1;
    return { id: 'f' + _labtoolsFileListSeq, file: file, name: String(file.name || ''),
      size: Number.isFinite(file.size) ? file.size : 0, duplicate: false };
  });
  const next = _labtoolsFileListMark((list || []).concat(added));
  const addedIds = new Set(added.map(function (e) { return e.id; }));
  const fresh = next.filter(function (e) { return addedIds.has(e.id); });
  return { list: next, added: fresh, duplicates: fresh.filter(function (e) { return e.duplicate; }) };
}

/**
 * Remove an entry by id (unknown ids leave the list unchanged).
 * @returns {Array<object>}
 */
function labtoolsFileListRemove(list, id) {
  return _labtoolsFileListMark((list || []).filter(function (e) { return e.id !== id; }));
}

/**
 * Move an entry to a new index (clamped to the list). Unknown ids leave the
 * list unchanged.
 * @returns {Array<object>}
 */
function labtoolsFileListMove(list, id, toIndex) {
  const src = (list || []).slice();
  const from = src.findIndex(function (e) { return e.id === id; });
  if (from === -1) return src;
  const to = Math.max(0, Math.min(src.length - 1, Math.floor(Number(toIndex) || 0)));
  const item = src.splice(from, 1)[0];
  src.splice(to, 0, item);
  return _labtoolsFileListMark(src);
}

// ─── Colors ──────────────────────────────────────────────────────────────────

/**
 * Pick black or white text for a background color, by WCAG contrast.
 * Accepts "#abc", "#aabbcc" (with or without "#", alpha digits ignored).
 * Invalid input → '#000000'.
 *
 * @param {string} hex
 * @returns {'#000000'|'#ffffff'}
 */
function labtoolsContrastText(hex) {
  let h = String(hex === null || hex === undefined ? '' : hex).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(h)) h = h.slice(0, 3).split('').map(function (c) { return c + c; }).join('');
  else if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) h = h.slice(0, 6);
  else return '#000000';
  const lin = function (i) {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  const vsBlack = (L + 0.05) / 0.05;
  const vsWhite = 1.05 / (L + 0.05);
  return vsBlack >= vsWhite ? '#000000' : '#ffffff';
}

// ─── Environment ─────────────────────────────────────────────────────────────

/**
 * Check that a global (e.g. a vendor library like `PDFLib`) is present.
 * Logs `message` (or a default) with console.error when it is missing.
 *
 * @param {string} name
 * @param {string} [message]
 * @returns {boolean}
 */
function labtoolsRequireGlobal(name, message) {
  const g = _labtoolsGlobal();
  let present = false;
  try { present = g[name] !== undefined && g[name] !== null; } catch (_) { present = false; }
  if (!present) {
    console.error(message || ('LabTools: required script "' + name + '" did not load.'));
  }
  return present;
}

/**
 * Save a Blob to disk. Uses the File System Access save picker when it is
 * available (secure context, top-level page), else a normal download.
 *
 * @param {string} filename suggested file name
 * @param {Blob} blob
 * @param {{description?: string, accept?: Object<string, string[]>}} [opts]
 *   accept follows showSaveFilePicker, e.g. { 'application/pdf': ['.pdf'] }.
 *   When omitted it is derived from blob.type and the filename extension.
 * @returns {Promise<'saved'|'downloaded'|'cancelled'>}
 */
function labtoolsSaveFile(filename, blob, opts) {
  const o = opts || {};
  const w = (typeof window !== 'undefined') ? window : null;
  let topLevel = false;
  try { topLevel = !!w && w.self === w.top; } catch (_) { topLevel = false; }
  const canPick = !!w && typeof w.showSaveFilePicker === 'function' && w.isSecureContext !== false && topLevel;

  if (canPick) {
    const types = [];
    const extMatch = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
    if (o.accept && typeof o.accept === 'object') {
      types.push({ description: o.description || 'File', accept: o.accept });
    } else if (extMatch && blob && /^[a-z]+\/[a-z0-9.+-]+$/i.test(String(blob.type || '').split(';')[0])) {
      const acc = {};
      acc[String(blob.type).split(';')[0]] = ['.' + extMatch[1].toLowerCase()];
      types.push({ description: o.description || extMatch[1].toUpperCase() + ' file', accept: acc });
    }
    const pickerOpts = { suggestedName: filename };
    if (types.length) pickerOpts.types = types;
    return Promise.resolve()
      .then(function () { return w.showSaveFilePicker(pickerOpts); })
      .then(function (handle) {
        return handle.createWritable().then(function (writable) {
          return Promise.resolve(writable.write(blob))
            .then(function () { return writable.close(); })
            .then(function () { return 'saved'; });
        });
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
        // SecurityError / NotAllowedError (no user activation, iframe) etc.
        labtoolsDownloadBlob(filename, blob);
        return 'downloaded';
      });
  }
  try {
    labtoolsDownloadBlob(filename, blob);
    return Promise.resolve('downloaded');
  } catch (err) {
    return Promise.reject(err);
  }
}

// ─── Storage ─────────────────────────────────────────────────────────────────

/**
 * Get localStorage if it exists and is accessible (it can throw in private
 * mode, sandboxed iframes, or with storage blocked).
 * @returns {Storage|null}
 * @private
 */
function _labtoolsStorage() {
  try {
    if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
  } catch (_) { /* access denied */ }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch (_) { /* access denied */ }
  return null;
}

/**
 * JSON localStorage wrapper. Every access is wrapped in try/catch (private
 * mode, quota, blocked storage), so it never throws.
 *
 * Key convention: `labtools:<tool-id>:<purpose>:v<n>`.
 *
 * @type {{
 *   get: function(string, *=): *,
 *   set: function(string, *): boolean,
 *   remove: function(string): void,
 *   keys: function(string=): string[]
 * }}
 */
var labtoolsStore = {
  /**
   * Read and JSON-parse a key.
   * @param {string} key
   * @param {*} [fallback] returned when missing, unreadable or invalid JSON
   * @returns {*}
   */
  get: function (key, fallback) {
    const s = _labtoolsStorage();
    if (!s) return fallback;
    try {
      const raw = s.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  },
  /**
   * JSON-stringify and write a key. `undefined` removes the key.
   * @param {string} key
   * @param {*} value
   * @returns {boolean} false when storage is unavailable or full
   */
  set: function (key, value) {
    const s = _labtoolsStorage();
    if (!s) return false;
    try {
      if (value === undefined) { s.removeItem(key); return true; }
      s.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  },
  /**
   * Remove a key (no-op when missing or storage is unavailable).
   * @param {string} key
   */
  remove: function (key) {
    const s = _labtoolsStorage();
    if (!s) return;
    try { s.removeItem(key); } catch (_) { /* ignore */ }
  },
  /**
   * List keys that start with `prefix`.
   * @param {string} [prefix='']
   * @returns {string[]}
   */
  keys: function (prefix) {
    const s = _labtoolsStorage();
    if (!s) return [];
    const p = prefix ? String(prefix) : '';
    const out = [];
    try {
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k !== null && k !== undefined && k.indexOf(p) === 0) out.push(k);
      }
    } catch (_) { return []; }
    return out;
  },
};

// ─── Clear all data ──────────────────────────────────────────────────────────

/**
 * Storage keys LabTools writes outside the `labtools…` prefix (older or
 * tool-specific names). Keep in step with the tools when adding a key.
 * @type {string[]}
 */
var LABTOOLS_EXTRA_STORAGE_KEYS = ['bca-plate-state', 'bca-manual-state', 'rt-calc-state', '_wb_sync'];

/**
 * IndexedDB databases LabTools creates (Workbench, export folders).
 * @type {string[]}
 */
var LABTOOLS_DATABASES = ['labtools-workbench', 'labtools-export-dir'];

/**
 * Whether a localStorage/sessionStorage key belongs to LabTools: the
 * `labtools:`, `labtools-`, `labtools.` or `labtools_` prefixes, or one of
 * LABTOOLS_EXTRA_STORAGE_KEYS. Other sites on the same origin (GitHub Pages
 * project sites, file://) are left alone.
 * @param {string} key
 * @returns {boolean}
 */
function labtoolsIsOwnStorageKey(key) {
  if (typeof key !== 'string') return false;
  return /^labtools[:.\-_]/.test(key) || LABTOOLS_EXTRA_STORAGE_KEYS.indexOf(key) !== -1;
}

/**
 * The LabTools keys present in one Storage area.
 * @param {Storage|null} s
 * @returns {string[]}
 * @private
 */
function _labtoolsOwnKeys(s) {
  const out = [];
  if (!s) return out;
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (labtoolsIsOwnStorageKey(k)) out.push(k);
    }
  } catch (_) { /* access denied */ }
  return out;
}

/** @returns {Storage|null} @private */
function _labtoolsSessionStorage() {
  try {
    if (typeof window !== 'undefined' && window && window.sessionStorage) return window.sessionStorage;
  } catch (_) { /* access denied */ }
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) return sessionStorage;
  } catch (_) { /* access denied */ }
  return null;
}

/**
 * Count the LabTools keys in localStorage and sessionStorage (for the
 * confirmation message before labtoolsClearAllData).
 * @returns {number}
 */
function labtoolsCountStoredKeys() {
  return _labtoolsOwnKeys(_labtoolsStorage()).length + _labtoolsOwnKeys(_labtoolsSessionStorage()).length;
}

/**
 * Delete everything LabTools keeps in this browser: its localStorage and
 * sessionStorage keys (see labtoolsIsOwnStorageKey) and its IndexedDB
 * databases (LABTOOLS_DATABASES). Keys of other sites on the same origin are
 * kept. Never rejects.
 *
 * A database another open LabTools tab still holds is "blocked": the browser
 * finishes deleting it once that tab closes or lets go, and the promise
 * resolves after `blockedWaitMs` without waiting for it.
 *
 * @param {{blockedWaitMs?: number}} [opts]
 * @returns {Promise<{keys: number, databases: Array<{name: string, status: string}>}>}
 *   status is 'deleted', 'blocked', 'failed' or 'unsupported'
 */
function labtoolsClearAllData(opts) {
  const o = opts || {};
  const wait = o.blockedWaitMs === undefined ? 3000 : o.blockedWaitMs;
  let keys = 0;
  [_labtoolsStorage(), _labtoolsSessionStorage()].forEach(function (s) {
    _labtoolsOwnKeys(s).forEach(function (k) {
      try { s.removeItem(k); keys++; } catch (_) { /* ignore */ }
    });
  });

  let idb = null;
  try { idb = typeof indexedDB !== 'undefined' ? indexedDB : null; } catch (_) { idb = null; }

  return Promise.all(LABTOOLS_DATABASES.map(function (name) {
    if (!idb || typeof idb.deleteDatabase !== 'function') return Promise.resolve({ name: name, status: 'unsupported' });
    return new Promise(function (resolve) {
      let done = false;
      let timer = null;
      function finish(status) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve({ name: name, status: status });
      }
      let req;
      try { req = idb.deleteDatabase(name); } catch (_) { finish('failed'); return; }
      req.onsuccess = function () { finish('deleted'); };
      req.onerror = function () { finish('failed'); };
      req.onblocked = function () { timer = setTimeout(function () { finish('blocked'); }, wait); };
    });
  })).then(function (databases) { return { keys: keys, databases: databases }; });
}

/**
 * Autosave a tool's working state to localStorage (DESIGN-GUIDE §7.1).
 *
 * Stored envelope: `{ v: version, savedAt, state }`. An envelope with a
 * different `version` is ignored by `restore()`. When `getState()` returns
 * null/undefined the key is removed instead of written. Pending saves are
 * flushed on `pagehide` and when the tab becomes hidden.
 *
 * @param {{
 *   key: string,
 *   getState: function(): *,
 *   applyState: function(*): void,
 *   debounceMs?: number,
 *   version?: number
 * }} opts
 * @returns {{
 *   restore: function(): {restored: boolean, savedAt: (number|null)},
 *   schedule: function(): void,
 *   saveNow: function(): boolean,
 *   clear: function(): void
 * }}
 */
function labtoolsAutosave(opts) {
  const o = opts || {};
  const key = o.key;
  const version = o.version === undefined ? 1 : o.version;
  const getState = typeof o.getState === 'function' ? o.getState : null;
  const applyState = typeof o.applyState === 'function' ? o.applyState : null;
  if (!key || !getState) {
    console.error('labtoolsAutosave: `key` and `getState` are required.');
  }

  function write() {
    if (!key || !getState) return false;
    let state;
    try { state = getState(); }
    catch (err) { console.error('labtoolsAutosave: getState failed', err); return false; }
    if (state === null || state === undefined) { labtoolsStore.remove(key); return true; }
    return labtoolsStore.set(key, { v: version, savedAt: Date.now(), state: state });
  }

  const debounced = labtoolsDebounce(write, o.debounceMs === undefined ? 400 : o.debounceMs);

  const w = (typeof window !== 'undefined') ? window : null;
  if (w && typeof w.addEventListener === 'function') {
    try {
      w.addEventListener('pagehide', function () { debounced.flush(); });
      if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'hidden') debounced.flush();
        });
      }
    } catch (_) { /* non-browser shim */ }
  }

  return {
    restore: function () {
      if (!key) return { restored: false, savedAt: null };
      const env = labtoolsStore.get(key, null);
      if (!env || typeof env !== 'object' || env.v !== version ||
          !Object.prototype.hasOwnProperty.call(env, 'state')) {
        return { restored: false, savedAt: null };
      }
      if (applyState) {
        try { applyState(env.state); }
        catch (err) {
          console.error('labtoolsAutosave: applyState failed', err);
          return { restored: false, savedAt: null };
        }
      }
      return { restored: true, savedAt: typeof env.savedAt === 'number' ? env.savedAt : null };
    },
    schedule: function () { debounced(); },
    saveNow: function () { debounced.cancel(); return write(); },
    clear: function () { debounced.cancel(); if (key) labtoolsStore.remove(key); },
  };
}
