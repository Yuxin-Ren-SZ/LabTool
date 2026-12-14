# Label Generator

Design printable sample labels from CSV/TSV files or Workbench items, with optional barcodes (DataMatrix, QR code, or Code 128), for laser label sheets or one-label-per-page thermal printers. Part of the [LabTools](../../) collection.

## Features

- **CSV, paste, or Workbench input** — Drop a CSV/TSV/semicolon-delimited file, paste tabular data, or load a `sample-list` or `plate-layout` from the LabTools Workbench.
- **Copies per row** — Print a fixed number of copies per row or read the copy count from a CSV column.
- **Laser sheets & thermal labels** — Switch between laser label sheets and one-label-per-page thermal output using the shared catalog in `assets/js/labtools-label-presets.js`, with search by name, vendor, SKU, or size (`1.28x0.5`).
- **Custom sheet geometry** — Define custom laser or thermal dimensions (inches, top-left origin), validate that labels fit the page, save presets in the browser, or export/import preset JSON.
- **Interactive snap-grid designer** — Automatic aspect-based grid with manual steppers, pointer drag/resize, keyboard arrow-key nudge (`Shift`+arrows to resize), overlap warnings, and live sample previews.
- **Optional barcodes** — Add DataMatrix, QR code, or Code 128 fields rendered with `bwip-js`, or design text-only labels with no barcode.
- **Named template library** — Save, load, and delete named label templates in browser storage (automatically migrates legacy `labtools.labelGenerator.template.v1` templates).
- **Partial-sheet placement & memory** — Click a cell to start there and Shift-click cells to mark them already used (**Click sets: Used cell** swaps the two for touchscreens), or type a starting cell; optionally remember used cells after printing (per preset), and print a plain-paper alignment test page.
- **100% scale PDF export** — Preview inline or download `labtools-labels-laser-sheet.pdf` / `labtools-labels-thermal.pdf` (optional label border outline). Runs entirely in your browser with zero external requests.

## Workflow

1. Drop a CSV/TSV file, paste CSV text, or click **Load from Workbench** (`sample-list` or `plate-layout`).
2. Confirm the header row setting and optional copies per row.
3. Choose **Laser sheet** or **Thermal** and pick a preset (or open **Custom sheet…**).
4. Add or edit barcode, CSV text, and static text fields; arrange them on the canvas.
5. For laser sheets, mark already-used cells or set **Start at cell** in the Placement panel.
6. Click **Preview PDF** or **Generate PDF**, then print at **100% / Actual size**.

## Printing Guidance

- Print laser sheet PDFs at **Actual size** or **100% scale** — disable "Fit to page" or "Shrink oversized pages".
- Use **Alignment test page** to print cell outlines and a 1-inch scale bar on plain paper and hold it behind a label sheet to verify alignment.
- Thermal mode creates one PDF page per label matching the chosen label dimensions.

## Data Handling & Browser Storage

All spreadsheet data, Workbench imports, and PDFs stay in your browser; nothing is uploaded.

| Storage key | Purpose |
|---|---|
| `labtools:label-generator:session:v1` | Autosaved workspace state (restored with a "Start fresh" notice). |
| `labtools:label-generator:templates:v1` | Named label template library. |
| `labtools.labelGenerator.template.v1` | Legacy v1 template key (read once and migrated into the template library). |
| `labtools:label-presets:user:v1` | Shared browser-saved custom label presets (migrated from `labtools:thermal-to-laser:user-presets:v1`). |
| `labtools:label-sheets:used-cells:v1` | Remembered used cells per sheet preset. |
| `labtools:label-sheets:remember-used:v1` | "Remember used cells after printing" toggle. |
| `labtools:label-sheets:tap-mode:v1` | What a click on a sheet cell does (`start` or `used`), shared by the label tools. |

## Files

- `index.html` — Page markup and layout
- `tool.css` — Tool-only workspace styles (`.lg-*`)
- `label-generator-core.js` — Pure CSV, grid, template, copies, Workbench conversion, and barcode validation logic
- `tool.js` — Interactive designer, Workbench integration, placement wiring, and PDF rendering
- Shared modules: `../../assets/js/labtools-label-presets.js`, `../../assets/js/labtools-labelsheet.js`, `../../assets/css/labtools-labelsheet.css`, `../../assets/vendor/pdf-lib.min.js`, `../../assets/vendor/bwip-js.min.js`
