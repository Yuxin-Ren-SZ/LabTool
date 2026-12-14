/**
 * label-generator-core.js — pure logic for Label Generator (no DOM; loads in node:vm).
 *
 *   lgParseCsv(text, { delimiter, header }) → { headers, rows, delimiter, header }
 *       delimiter 'auto' scores , \t ; (consistent width wins) — v1 behaviour;
 *       header 'auto' treats a non-numeric first row as headers.
 *   lgGridForLabel(w, h) → { cols, rows }           (aspect-based snap grid)
 *   lgClampField(field, grid) / lgRemapFields(fields, from, to) / lgOverlapIds(fields)
 *   lgSanitizeTemplate(raw) → { version: 2, grid, fields } | null
 *       migrates v1 ('datamatrix' fields → barcode/datamatrix).
 *   lgFieldValue(field, row) / lgExpandCopies(rows, copies, copiesColumn)
 *   lgRowsFromSampleList(data) / lgRowsFromPlateLayout(data) → { headers, rows }
 *   lgBarcodeIssues(fields, rows) → [{ rowIndex, label, severity, message }]
 */
'use strict';

var LG_SYMBOLOGIES = {
  datamatrix: { bcid: 'datamatrix', name: 'DataMatrix', square: true },
  qrcode: { bcid: 'qrcode', name: 'QR code', square: true },
  code128: { bcid: 'code128', name: 'Code 128', square: false },
};
var LG_FIELD_TYPES = ['barcode', 'csvText', 'staticText'];

function lgClamp(v, min, max) { return Math.min(Math.max(v, min), max); }
function lgNum(v, fb) { var n = Number(v); return Number.isFinite(n) ? n : fb; }

function _lgParseDelimited(text, delimiter) {
  if (typeof labtoolsParseCsv === 'function') {
    return labtoolsParseCsv(text, { delimiter: delimiter, skipEmptyLines: true })
      .filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  var rows = [], row = [], cell = '', inQuotes = false, fieldStarted = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i], next = text[i + 1];
    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') { cell += '"'; i++; } else { inQuotes = false; }
      } else { cell += ch; }
      continue;
    }
    if (ch === '"' && !fieldStarted) { inQuotes = true; fieldStarted = true; continue; }
    if (ch === delimiter) { row.push(cell); cell = ''; fieldStarted = false; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = ''; fieldStarted = false;
      continue;
    }
    cell += ch;
    fieldStarted = true;
  }
  if (fieldStarted || cell !== '' || row.length > 0) {
    row.push(cell); rows.push(row);
  }
  return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
}

/**
 * Parse CSV/TSV text (quoted cells, "" escapes, multi-line quoted cells).
 * @param {string} text
 * @param {{delimiter?: string, header?: 'auto'|boolean}} [opts]
 */
function lgParseCsv(text, opts) {
  var o = opts || {};
  var src = String(text || '').replace(/^﻿/, '');
  if (!src.trim()) return { headers: [], rows: [], delimiter: ',', header: true };
  var best;
  if (o.delimiter && o.delimiter !== 'auto') {
    best = { delimiter: o.delimiter, rows: _lgParseDelimited(src, o.delimiter) };
  } else {
    best = [',', '\t', ';'].map(function (d) {
      var parsed = _lgParseDelimited(src, d);
      var width = parsed.length ? parsed[0].length : 0;
      var same = parsed.every(function (r) { return r.length === width; });
      return { delimiter: d, rows: parsed, score: (same ? 1000 : 0) + width * 10 + parsed.length };
    }).sort(function (a, b) { return b.score - a.score; })[0];
  }
  if (!best.rows.length) return { headers: [], rows: [], delimiter: best.delimiter, header: true };
  var useHeader;
  if (o.header === true || o.header === false) useHeader = o.header && best.rows.length > 1;
  else useHeader = best.rows.length > 1 && best.rows[0].every(function (c) { return c.trim() === '' || isNaN(Number(c)); });
  var width = best.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
  if (useHeader) {
    return {
      headers: best.rows[0].map(function (c, i) { return c.trim() || 'Column ' + (i + 1); }),
      rows: best.rows.slice(1), delimiter: best.delimiter, header: true,
    };
  }
  return {
    headers: Array.from({ length: width }, function (_, i) { return 'Col ' + (i + 1); }),
    rows: best.rows, delimiter: best.delimiter, header: false,
  };
}

/** Snap grid from the label aspect ratio (handoff design). */
function lgGridForLabel(w, h) {
  var r = w / h;
  if (!(r > 0)) return { cols: 8, rows: 3 };
  if (r >= 4.0) return { cols: 12, rows: 3 };
  if (r >= 2.4) return { cols: 8, rows: 3 };
  if (r >= 1.6) return { cols: 6, rows: 4 };
  if (r >= 1.0) return { cols: 5, rows: 4 };
  return { cols: 4, rows: 5 };
}

/** Keep a field inside the grid (1-based start, exclusive end), size ≥ 1×1. */
function lgClampField(field, grid) {
  var w = Math.max(1, field.colEnd - field.colStart);
  var h = Math.max(1, field.rowEnd - field.rowStart);
  w = Math.min(w, grid.cols);
  h = Math.min(h, grid.rows);
  field.colStart = lgClamp(Math.round(field.colStart), 1, grid.cols + 1 - w);
  field.rowStart = lgClamp(Math.round(field.rowStart), 1, grid.rows + 1 - h);
  field.colEnd = field.colStart + w;
  field.rowEnd = field.rowStart + h;
  return field;
}

/** Scale field positions proportionally from one grid to another. */
function lgRemapFields(fields, from, to) {
  (fields || []).forEach(function (f) {
    if (from && from.cols && from.rows) {
      f.colStart = Math.round((f.colStart - 1) / from.cols * to.cols) + 1;
      f.colEnd = Math.round((f.colEnd - 1) / from.cols * to.cols) + 1;
      f.rowStart = Math.round((f.rowStart - 1) / from.rows * to.rows) + 1;
      f.rowEnd = Math.round((f.rowEnd - 1) / from.rows * to.rows) + 1;
    }
    lgClampField(f, to);
  });
  return fields;
}

function lgOverlapIds(fields) {
  var ids = {};
  var list = fields || [];
  for (var i = 0; i < list.length; i++) {
    for (var j = i + 1; j < list.length; j++) {
      var a = list[i], b = list[j];
      if (a.colStart < b.colEnd && a.colEnd > b.colStart && a.rowStart < b.rowEnd && a.rowEnd > b.rowStart) {
        ids[a.id] = true; ids[b.id] = true;
      }
    }
  }
  return Object.keys(ids);
}

var _lgIdCounter = 0;
function lgFieldId() { _lgIdCounter += 1; return 'field-' + Date.now().toString(36) + '-' + _lgIdCounter; }

function lgFieldTypeName(field) {
  if (field.type === 'barcode') return (LG_SYMBOLOGIES[field.symbology] || LG_SYMBOLOGIES.datamatrix).name;
  if (field.type === 'staticText') return 'Static text';
  return 'CSV text';
}

/** Sanitize one stored field (v1 or v2). */
function lgSanitizeField(raw, grid) {
  if (!raw || typeof raw !== 'object') return null;
  var type = raw.type === 'datamatrix' ? 'barcode' : raw.type;
  if (LG_FIELD_TYPES.indexOf(type) === -1) return null;
  var symbology = raw.type === 'datamatrix' ? 'datamatrix' : (LG_SYMBOLOGIES[raw.symbology] ? raw.symbology : 'datamatrix');
  var f = {
    id: lgFieldId(),
    type: type,
    label: '',
    sourceColumn: Math.max(0, Math.round(lgNum(raw.sourceColumn, 0))),
    staticText: String(raw.staticText || ''),
    colStart: Math.round(lgNum(raw.colStart, 1)),
    rowStart: Math.round(lgNum(raw.rowStart, 1)),
    colEnd: Math.round(lgNum(raw.colEnd, 2)),
    rowEnd: Math.round(lgNum(raw.rowEnd, 2)),
    align: ['left', 'center', 'right'].indexOf(raw.align) >= 0 ? raw.align : 'left',
    fontScale: lgClamp(lgNum(raw.fontScale, 1), 0.6, 2),
  };
  if (type === 'barcode') f.symbology = symbology;
  f.label = String(raw.label || lgFieldTypeName(f));
  if (grid) lgClampField(f, grid);
  return f;
}

/**
 * Sanitize a stored template. Accepts v1 ({version:1, grid, fields with
 * 'datamatrix'}) and v2. Returns null when unusable.
 */
function lgSanitizeTemplate(raw) {
  var parsed = raw;
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch (_) { return null; } }
  if (!parsed || (parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.fields)) return null;
  var g = parsed.grid || {};
  var grid = { cols: lgClamp(Math.round(lgNum(g.cols, 8)), 2, 20), rows: lgClamp(Math.round(lgNum(g.rows, 3)), 1, 10) };
  var fields = parsed.fields.map(function (f) { return lgSanitizeField(f, grid); }).filter(Boolean);
  if (!fields.length) return null;
  return { version: 2, grid: grid, fields: fields };
}

/** Serializable template (ids dropped). */
function lgSerializeTemplate(template) {
  return {
    version: 2,
    grid: { cols: template.grid.cols, rows: template.grid.rows },
    fields: template.fields.map(function (f) {
      var out = { type: f.type, label: f.label, sourceColumn: f.sourceColumn, staticText: f.staticText,
        colStart: f.colStart, rowStart: f.rowStart, colEnd: f.colEnd, rowEnd: f.rowEnd, align: f.align, fontScale: f.fontScale };
      if (f.type === 'barcode') out.symbology = f.symbology;
      return out;
    }),
  };
}

function lgDefaultTemplate() {
  var grid = { cols: 8, rows: 3 };
  return {
    version: 2, grid: grid,
    fields: [
      { id: lgFieldId(), type: 'barcode', symbology: 'datamatrix', label: 'DataMatrix', sourceColumn: 0, staticText: '',
        colStart: 1, rowStart: 1, colEnd: 4, rowEnd: 4, align: 'center', fontScale: 1 },
      { id: lgFieldId(), type: 'csvText', label: 'Sample ID', sourceColumn: 0, staticText: '',
        colStart: 4, rowStart: 1, colEnd: 9, rowEnd: 2, align: 'left', fontScale: 1.1 },
      { id: lgFieldId(), type: 'staticText', label: 'Static Text', sourceColumn: 0, staticText: 'LabTools',
        colStart: 4, rowStart: 2, colEnd: 9, rowEnd: 4, align: 'left', fontScale: 0.9 },
    ],
  };
}

function lgFieldValue(field, row) {
  if (field.type === 'staticText') return field.staticText || '';
  return String((row && row[field.sourceColumn]) || '').trim();
}

/**
 * Repeat each row `copies` times; with a copies column, that row's integer
 * value wins (blank/invalid → default; 0 skips the row). Max 500 per row.
 * @returns {{rows: Array, sourceIndex: number[]}}
 */
function lgExpandCopies(rows, copies, copiesColumn) {
  var def = lgClamp(Math.round(lgNum(copies, 1)), 1, 500);
  var col = copiesColumn === '' || copiesColumn === null || copiesColumn === undefined ? -1 : Number(copiesColumn);
  var out = [], src = [];
  (rows || []).forEach(function (row, i) {
    var n = def;
    if (col >= 0) {
      var raw = String(row[col] === undefined ? '' : row[col]).trim();
      var v = Number(raw);
      if (raw !== '' && Number.isFinite(v) && v >= 0) n = Math.min(500, Math.round(v));
    }
    for (var k = 0; k < n; k++) { out.push(row); src.push(i); }
  });
  return { rows: out, sourceIndex: src };
}

function _lgCell(v) { return v === null || v === undefined ? '' : String(v); }

/** Workbench sample-list → label rows. */
function lgRowsFromSampleList(data) {
  var samples = (data && data.samples) || [];
  var headers = ['Name', 'Concentration', 'Unit'];
  var hasPurity = samples.some(function (s) { return s.a260_280 != null || s.a260_230 != null; });
  if (hasPurity) headers.push('A260/280', 'A260/230');
  var rows = samples.map(function (s) {
    var r = [_lgCell(s.name), _lgCell(s.conc), _lgCell(s.unit)];
    if (hasPurity) r.push(_lgCell(s.a260_280), _lgCell(s.a260_230));
    return r;
  });
  return { headers: headers, rows: rows };
}

function _lgWellKey(id) {
  var m = /^([A-Z]{1,2})(\d+)$/.exec(String(id));
  if (!m) return [9999, 9999];
  var r = m[1].length === 1 ? m[1].charCodeAt(0) - 65 : 26 + (m[1].charCodeAt(1) - 65);
  return [r, Number(m[2])];
}

/**
 * Workbench plate-layout → one row per assigned well:
 * Plate, Well, then every field (category ids resolved to names).
 */
function lgRowsFromPlateLayout(data) {
  var plates = (data && data.plates) || [];
  var fields = Array.isArray(data && data.fields) ? data.fields : [];
  var cats = (data && data.categoriesByField) || {};
  var keys = fields.map(function (f) { return f.key || f.id; }).filter(Boolean);
  plates.forEach(function (p) {
    Object.keys(p.assignments || {}).forEach(function (w) {
      Object.keys(p.assignments[w] || {}).forEach(function (k) { if (keys.indexOf(k) === -1) keys.push(k); });
    });
  });
  var names = keys.map(function (k) {
    var f = fields.filter(function (x) { return (x.key || x.id) === k; })[0];
    return f && f.name ? f.name : k;
  });
  var rows = [];
  plates.forEach(function (p) {
    Object.keys(p.assignments || {}).sort(function (a, b) {
      var ka = _lgWellKey(a), kb = _lgWellKey(b);
      return ka[0] - kb[0] || ka[1] - kb[1];
    }).forEach(function (well) {
      var a = p.assignments[well] || {};
      rows.push([_lgCell(p.name), well].concat(keys.map(function (k) {
        var v = a[k];
        var list = cats[k];
        if (Array.isArray(list)) {
          var c = list.filter(function (x) { return x.id === v; })[0];
          if (c) return _lgCell(c.name);
        }
        return _lgCell(v);
      })));
    });
  });
  return { headers: ['Plate', 'Well'].concat(names), rows: rows };
}

/** Barcode problems: blank values block; long values warn. */
function lgBarcodeIssues(fields, rows) {
  var issues = [];
  (fields || []).filter(function (f) { return f.type === 'barcode'; }).forEach(function (f) {
    (rows || []).forEach(function (row, i) {
      var v = lgFieldValue(f, row);
      if (!v) issues.push({ rowIndex: i, label: f.label, severity: 'danger', message: 'blank barcode value' });
      else if (v.length > 120) issues.push({ rowIndex: i, label: f.label, severity: 'warn', message: 'long barcode value may scan poorly' });
      else if (f.symbology === 'code128' && /[^\x00-\x7f]/.test(v)) {
        issues.push({ rowIndex: i, label: f.label, severity: 'danger', message: 'Code 128 supports ASCII only' });
      }
    });
  });
  return issues;
}

function lgIssueSummary(issues) {
  if (!issues || !issues.length) return '';
  var first = issues[0];
  var more = issues.length > 1 ? ' and ' + (issues.length - 1) + ' more issue' + (issues.length - 1 === 1 ? '' : 's') : '';
  return 'Row ' + (first.rowIndex + 1) + ': ' + first.message + ' in ' + first.label + more + '.';
}
