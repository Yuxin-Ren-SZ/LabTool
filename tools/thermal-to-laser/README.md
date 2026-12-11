# Thermal → Laser Labels

Re-flow one or more one-label-per-page thermal-printer PDFs onto a laser label sheet, cell by cell. Part of the [LabTools](../../) collection.

## Workflow

1. **Source PDFs** — Drop or select one or more thermal PDFs (one label per page). Pages are grouped automatically by physical size (±0.5 pt) and exported from taller to shorter labels.
2. **Sheet** — Pick a laser sheet preset (auto-matched within ±0.05 in when unique, searchable by vendor/SKU/size) or open **Custom sheet…** to define custom geometry in inches from the top-left corner. Print an **Alignment test page** on plain paper to verify geometry.
3. **Placement** — Tap cells to mark them already used, or set **Start at cell** (or Shift-click a cell). Labels flow into free cells in order. Optionally remember used cells per preset after downloading.
4. **Export** — Generate the combined laser-sheet PDF, verify it in the inline preview, and download `thermal-to-laser-output.pdf`. Print at **100% / Actual size**.

## Presets & Geometry

Shipped laser sheet presets live in `assets/js/labtools-label-presets.js` and are shared with [Label Generator](../label-generator/index.html). Geometry uses inches with a top-left origin:

- Page width and height
- Top margin and left margin (`sideMargin` accepted as a legacy alias)
- Horizontal and vertical pitch
- Label width and height
- Columns and rows

In **Advanced: preset files**, you can export/import browser-saved presets as JSON, copy a JS config snippet for `assets/js/labtools-label-presets.js`, or clear browser-saved presets.

## Data Handling & Browser Storage

Source PDFs are processed locally in your browser via `pdf-lib` and are never uploaded or stored in `localStorage`.

| Storage key | Purpose |
|---|---|
| `labtools:thermal-to-laser:sheet:v1` | Autosaved sheet preset or custom sheet geometry. |
| `labtools:label-presets:user:v1` | Shared browser-saved presets (migrates automatically from legacy `labtools:thermal-to-laser:user-presets:v1`). |
| `labtools:label-sheets:used-cells:v1` | Remembered used cells per sheet preset. |
| `labtools:label-sheets:remember-used:v1` | "Remember used cells after printing" toggle. |

## Files

- `index.html` — Four-step page markup and `.t2l-*` styles
- `tool.js` — Source PDF grouping, preset/placement UI wiring, and PDF reflow export
- Shared modules: `../../assets/js/labtools-label-presets.js`, `../../assets/js/labtools-labelsheet.js`, `../../assets/css/labtools-labelsheet.css`, `../../assets/vendor/pdf-lib.min.js`
