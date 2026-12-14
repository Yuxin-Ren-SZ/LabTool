# Thermal → Laser Labels

Re-flow one or more one-label-per-page thermal-printer PDFs onto a laser label sheet, cell by cell. Part of the [LabTools](../../) collection.

## Workflow

Everything is on one page (D-24).

1. **Add PDFs.** Drop thermal PDFs (one label per page) anywhere on the page, or use **Select PDFs…** / **Add PDFs…**. In Chromium the picker opens in Downloads the first time and in the last folder you used after that; other browsers use their normal file dialog. New files are always **added** to the list:
   - each row shows the label count and size, ✕ removes the file, and the drag handle or ↑/↓ reorders it (labels are placed in list order);
   - a file with the same name and size as one already listed is added again and marked **Duplicate**, with a short notice;
   - a file that isn't a readable PDF stays listed with an error and is left out.
2. **Sheet.** Pages are grouped by physical size (±0.5 pt) and exported from taller to shorter labels; with several sizes a switcher appears above the preview. Each size is matched to a laser sheet preset (±0.05 in) when exactly one fits (**Auto-detected**). **Change sheet…** opens the picker: search by vendor/SKU/size, **Custom sheet…** geometry in inches from the top-left corner, and **Advanced: preset files**. Print an **Alignment test page** on plain paper to check the geometry.
3. **Placement.** Click a cell in the sheet preview to start there (or type **Start at cell**) and Shift-click cells to mark them already used. On a touchscreen, switch **Click sets** to **Used cell** to mark cells by tapping (Shift-click then sets the start). Optionally remember used cells per preset after downloading. Adding, removing or reordering files keeps each size's sheet and placement.
4. **Export.** **Preview PDF** shows the combined laser-sheet PDF in a dialog; **Download PDF** saves `thermal-to-laser-output.pdf` directly. Both always build from the current settings. Print at **100% / Actual size**.

**Start over** removes all files and placement (your sheet presets are kept).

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
| `labtools:label-sheets:tap-mode:v1` | What a click on a sheet cell does (`start` or `used`), shared by the label tools. |

## Files

- `index.html` — One-page workspace markup, sheet and PDF dialogs, and `.t2l-*` styles
- `tool.js` — File list wiring, per-file parse cache, size grouping (kept across list changes), preset/placement UI, preview sizing, and PDF reflow export
- Shared modules: `../../assets/js/labtools-label-presets.js`, `../../assets/js/labtools-labelsheet.js`, `../../assets/css/labtools-labelsheet.css`, `../../assets/vendor/pdf-lib.min.js`
