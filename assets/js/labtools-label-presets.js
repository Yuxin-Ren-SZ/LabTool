/**
 * LabTools — Shipped label-sheet + thermal label catalog (labtools-label-presets.js)
 * ==================================================================================
 * One catalog for Label Generator and Thermal → Laser (D-12). Data only.
 *
 * Geometry is in INCHES with a TOP-LEFT origin:
 *   cell (row r, column c) starts at
 *     x = leftMargin + c × horizontalPitch
 *     y = topMargin  + r × verticalPitch
 *   and is labelWidth × labelHeight. labtools-labelsheet.js flips this into
 *   PDF space (bottom-left origin, 72 pt per inch).
 *
 * Fields (canonical names — `sideMargin` is accepted as a legacy alias for
 * `leftMargin` when sanitizing, see labtoolsSanitizeLabelPreset):
 *   id, name, mode ('laser-sheet' | 'thermal'), vendor, sku,
 *   pageWidth, pageHeight, topMargin, leftMargin,
 *   horizontalPitch, verticalPitch, labelWidth, labelHeight,
 *   columns, rows, notes
 *
 * Thermal presets are one label per page (page = label, 1 × 1 grid).
 * Browser-saved presets are NOT written here; they live in localStorage under
 * `labtools:label-presets:user:v1`. To ship a new preset, paste the snippet
 * from a tool's "Advanced → Copy config snippet" into the array below.
 */
'use strict';

var LABTOOLS_LABEL_PRESETS = {
  version: 2,
  presets: [
    // ── USA Scientific laser sheets (8.5 × 11 in) ──────────────────────────
    {
      id: 'labtools-9125-0170', name: 'CryoClear 1.28x0.5"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9125-0170',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.24, leftMargin: 0.77,
      horizontalPitch: 1.4, verticalPitch: 0.63, labelWidth: 1.28, labelHeight: 0.5,
      columns: 5, rows: 17, notes: '',
    },
    {
      id: 'labtools-9125-0238', name: 'CryoClear 0.94x0.5"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9125-0238',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.24, leftMargin: 0.56,
      horizontalPitch: 1.07, verticalPitch: 0.63, labelWidth: 0.94, labelHeight: 0.5,
      columns: 7, rows: 17, notes: '',
    },
    {
      id: 'labtools-9187-1200', name: 'CryoBaby 1.50x0.75"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9187-1200',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.31, leftMargin: 0.25,
      horizontalPitch: 1.63, verticalPitch: 0.88, labelWidth: 1.5, labelHeight: 0.75,
      columns: 5, rows: 12, notes: '',
    },
    {
      id: 'labtools-9187-1100', name: 'CryoBaby 1.69x0.75"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9187-1100',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.63, leftMargin: 0.7,
      horizontalPitch: 1.8, verticalPitch: 0.75, labelWidth: 1.69, labelHeight: 0.75,
      columns: 4, rows: 13, notes: '',
    },
    {
      id: 'labtools-9187-1258', name: 'CryoBaby 2.625x1.00"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9187-1258',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, leftMargin: 0.19,
      horizontalPitch: 2.75, verticalPitch: 1, labelWidth: 2.625, labelHeight: 1,
      columns: 3, rows: 10, notes: '',
    },
    {
      id: 'labtools-9187-7433', name: 'CryoBaby 1.50x0.25"', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9187-7433',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.62, leftMargin: 0.5,
      horizontalPitch: 2, verticalPitch: 0.25, labelWidth: 1.5, labelHeight: 0.25,
      columns: 4, rows: 39, notes: '',
    },
    {
      id: 'labtools-9185-1000', name: 'Catalog 9185-1000', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9185-1000',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.62, leftMargin: 0.69,
      horizontalPitch: 0.63, verticalPitch: 0.63, labelWidth: 0.38, labelHeight: 0.38,
      columns: 12, rows: 16, notes: '',
    },
    {
      id: 'labtools-9185-2000', name: 'Catalog 9185-2000', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9185-2000',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.52, leftMargin: 0.52,
      horizontalPitch: 0.63, verticalPitch: 0.63, labelWidth: 0.5, labelHeight: 0.5,
      columns: 12, rows: 16, notes: '',
    },
    {
      id: 'labtools-9185-3000', name: 'Catalog 9185-3000', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9185-3000',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.31, leftMargin: 0.35,
      horizontalPitch: 0.88, verticalPitch: 0.88, labelWidth: 0.75, labelHeight: 0.75,
      columns: 9, rows: 12, notes: '',
    },
    {
      id: 'labtools-9185-4000', name: 'Catalog 9185-4000', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9185-4000',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.5, leftMargin: 0.35,
      horizontalPitch: 1.13, verticalPitch: 1.13, labelWidth: 1, labelHeight: 1,
      columns: 7, rows: 9, notes: '',
    },
    {
      id: 'labtools-9185-5000', name: 'Catalog 9185-5000', mode: 'laser-sheet',
      vendor: 'USA Scientific Inc.', sku: '9185-5000',
      pageWidth: 8.5, pageHeight: 11, topMargin: 0.44, leftMargin: 0.59,
      horizontalPitch: 0.57, verticalPitch: 0.57, labelWidth: 0.44, labelHeight: 0.44,
      columns: 13, rows: 18, notes: '',
    },

    // ── Thermal printer labels (one label per page) ────────────────────────
    {
      id: 'thermal-cryo-128x05', name: 'Cryo Label 1.28 × 0.5 in', mode: 'thermal',
      vendor: 'Generic', sku: '',
      pageWidth: 1.28, pageHeight: 0.5, topMargin: 0, leftMargin: 0,
      horizontalPitch: 1.28, verticalPitch: 0.5, labelWidth: 1.28, labelHeight: 0.5,
      columns: 1, rows: 1, notes: 'Common cryogenic vial label size.',
    },
    {
      id: 'thermal-cryo-1x05', name: 'Cryo Label 1.0 × 0.5 in', mode: 'thermal',
      vendor: 'Generic', sku: '',
      pageWidth: 1, pageHeight: 0.5, topMargin: 0, leftMargin: 0,
      horizontalPitch: 1, verticalPitch: 0.5, labelWidth: 1, labelHeight: 0.5,
      columns: 1, rows: 1, notes: 'Larger cryogenic vial label.',
    },
    {
      id: 'thermal-tube-1x075', name: 'Tube Label 1.0 × 0.75 in', mode: 'thermal',
      vendor: 'Generic', sku: '',
      pageWidth: 1, pageHeight: 0.75, topMargin: 0, leftMargin: 0,
      horizontalPitch: 1, verticalPitch: 0.75, labelWidth: 1, labelHeight: 0.75,
      columns: 1, rows: 1, notes: 'Microcentrifuge tube label size.',
    },
    {
      id: 'thermal-cryo-0375x0375', name: 'Cryo Cap Label 0.375 × 0.375 in', mode: 'thermal',
      vendor: 'Generic', sku: '',
      pageWidth: 0.375, pageHeight: 0.375, topMargin: 0, leftMargin: 0,
      horizontalPitch: 0.375, verticalPitch: 0.375, labelWidth: 0.375, labelHeight: 0.375,
      columns: 1, rows: 1, notes: 'Small cryo vial cap label.',
    },
  ],
};
