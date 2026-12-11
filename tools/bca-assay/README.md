# BCA Protein Assay Calculator

Browser-based protein quantification calculator for the BCA (Bicinchoninic Acid) assay at 562 nm. Runs completely locally in your browser with no external dependencies or server uploads.

## Workflow

1. **Data** — Choose one of three input modes:
   - **Import file**: Drop or pick a SoftMax Pro / SpectraMax plate-format `.txt` export (reads the 8 × 12 block after the `Temperature` header line), or paste the raw export text.
   - **Paste grid**: Paste an 8 × 12 tab- or comma-separated block of OD 562 nm readings from Excel, CSV, or TSV.
   - **Manual entry**: Type or paste standard and sample ODs directly (1–6 replicates per row, with Enter-down navigation and Excel block paste). Manual entry skips the plate layout step.
2. **Layout** (plate modes) — Interactive 96-well plate map with an OD heatmap, keyboard navigation (arrows, Shift+arrows, Space, Ctrl/⌘+A, Delete), row/column header clicks, drag-select, and touch support (tap or hold-drag):
   - Use the **Standards** template stepper (`Basic · µg/well` or `Pierce · µg/mL`) or enter a custom concentration to assign standard wells.
   - Assign selected wells as **Samples** with name and dilution factor (DF); names auto-increment after each assignment (`Lysate 1` → `Lysate 2`).
   - All replicate wells are kept individually (any *n*, not capped at 3), preserving true replicate CV and outlier detection.
3. **Results** — Unified live analysis view:
   - **Fit & quality**: Linear or quadratic standard curve fit, adjustable CV threshold (default 15%), and a QC strip covering R², included standards, residual outliers (`|residual| > 2 × RMS`), high-CV groups, and flagged samples.
   - **Standard curve**: Responsive SVG plot showing standards (±SD error bars), excluded standards, sample overlays, equation, and R², with **SVG** and **PNG** export.
   - **Standards table**: Exclude/include individual standard points from the fit (keyed by row/point rather than concentration string).
   - **Samples table**: Display unit switcher (`µg/mL`, `mg/mL`, `µg/µL`), inline sample renaming (synced back to source rows or plate wells), quality flags (`Extrapolated`, `Below detection`, `Above curve`), **CSV export** (`bca-assay-results.csv`), and **Copy table (TSV)**.
   - **Loading calculator**: Equal-protein gel loading planner (`µg` per lane in final `µL`) that honours the active display unit, warns on overly dilute samples, and prints a bench-ready **Loading sheet**.

## Standard presets

Both the manual preset and the plate template use the same series:

- **Pierce BCA (`µg/mL`)** — 9-point Thermo Scientific Pierce BCA Protein Assay Kit series (vials A–I): `2000, 1500, 1000, 750, 500, 250, 125, 25, 0 µg/mL`. *(Updated in v2 so the plate template matches the full 9-point kit series used by the manual preset.)*
- **Basic (`µg/well`)** — 5-point series: `4, 2, 1, 0.5, 0 µg/well`, normalised to `µg/mL` using the configurable well volume (default `200 µL`).
- **Custom** — Edit, add, or remove standard rows freely in manual mode, or assign custom concentrations in plate mode.

## Calculations & quality flags

- All standards are normalised to `µg/mL` before fitting (`µg/well ÷ well volume in mL`). Display units (`mg/mL`, `µg/µL`) are presentation-only conversions, and the loading calculator always computes sample volume as `(target µg / conc in µg/mL) × 1000`.
- Quadratic inversion always selects the rising-branch root. Samples with OD above the apex of a concave-down quadratic are flagged **Above curve**; samples with negative or unsolvable low OD are flagged **Below detection**; samples outside the fitted standard OD range are flagged **Extrapolated**.
- Replicate outliers are flagged on the plate and in manual tables when a group has `n ≥ 3` replicates and CV exceeds the QC threshold.

## Workbench & data persistence

- **Workbench**: Produces `conc-data` (all interpolated sample concentrations in `µg/mL`, with `null` for blank/invalid rows) and consumes `plate-layout` (maps 96-well assignments from the Microplate Layout Planner directly onto the plate).
- **Local storage** (browser-only, 7-day expiry):
  - `bca-plate-state` — plate OD matrix, well assignments, excluded standards, template, and fit/display settings.
  - `bca-manual-state` — manual standard/sample rows, preset, replicate count, and fit/display settings.
  - Reloading restores saved work with a **Restored · Start fresh** notice; **Start over** clears both keys after confirmation.
