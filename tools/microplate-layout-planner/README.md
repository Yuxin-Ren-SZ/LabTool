# Microplate Layout Planner

Interactive planner for laying out **one or more** multi-well plates, tagging each well
with colored groups plus any number of custom fields (Sample ID, Gene/Target, Dose,
Timepoint, …). Part of the [LabTools](../../) collection. Layouts autosave in this
browser, share directly through the LabTools Workbench (`plate-layout`), and export to
CSV files that round-trip back into the planner and load straight into **qPCR Analysis**.

## Plate Formats & Orientation

Supports all standard SBS footprints:

- **6-well** (2 × 3) · **12-well** (3 × 4) · **24-well** (4 × 6) · **48-well** (6 × 8) — round wells
- **96-well** (8 × 12) — round wells
- **384-well** (16 × 24) · **1536-well** (32 × 48) — square wells

Geometry follows physical millimeter dimensions mirrored in
[docs/plate-dimensions.template.json](../../docs/plate-dimensions.template.json). The
plate canvas fits its container automatically via `ResizeObserver` (so opening the
Workbench drawer never causes overflow) and provides **Zoom / Fit** controls (50%–600%)
for inspecting 384- and 1536-well layouts. Cut-corner orientation markers appear as
explicit chips (`A1 corner`, `H12 corner`, etc.) stored per plate.

## Selection, Paint & Fill Tools

- **Keyboard, mouse & touch selection:** Single tab stop on the plate grid (`aria-activedescendant`),
  arrow keys, `Shift`+arrows, `Ctrl/Cmd+A`, row/column header clicks, drag selection,
  and touch long-press-to-drag (regular swipes scroll).
- **Select / Paint / Erase modes:** Select wells then **Assign**, or switch to **Paint**
  or **Erase** to brush directly across wells.
- **Fill tab:** works on the current selection (the status line at the top says which wells).
  - **Replicate selected wells:** each selected well becomes ×2, ×3 or ×4 copies, placed to the
    right or below; the other selected wells shift to make room (S1 S2 S3, ×3 → S1 S1 S1 S2 S2 S2
    S3 S3 S3). The panel shows the result range first and warns when copies would replace data
    outside the selection or fall off the plate.
  - **Number a series:** writes counting-up values (e.g. `S1, S2, …`) or serial dilutions
    (e.g. `100 µM, 50 µM, 25 µM, …`) row by row or column by column, with optional wells per
    value; a well-by-well preview shows what each well gets.
- **Copy / Paste & Delete:** `Ctrl/Cmd+C`, `Ctrl/Cmd+V`, and `Delete` preserve multi-well
  shapes and all field values; off-plate wells are skipped.
- **Undo / Redo:** ~50-step session history (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`).

## Multiple Plates & Fields

- **Plate tabs:** Add, duplicate, inline-rename (double-click or `F2`), or delete plates
  (with confirmation). **All plates** toggles a multi-plate overview grid.
- **Fields & values:** A field is one value you record for every well (one CSV column).
  **Category** fields hold a short list of named, colored values; **Text** fields hold free text.
  Default fields are `Group` (category), `Sample ID` (text), and `Gene` (text). On the Fields tab,
  **Paint** opens the Paint tab with that field selected. Rename fields or category values inline, add custom Category or Text
  fields, pick colors (with WCAG contrast text), and switch **Color by** / **Label by**.
  At least one category field is always protected.

## Autosave, Workbench, Export & Print

- **Autosave:** Working layouts persist to `localStorage`
  (`labtools:microplate-layout-planner:session:v1`) with a restore notice and **Start fresh** action. **Reset** (page header) returns to a
  blank 96-well layout after confirmation; it can be undone.
- **Workbench:** **Save to Workbench** / **Load from Workbench** store and reload
  `plate-layout` items for cross-tool workflows (e.g. qPCR Analysis, BCA Assay).
- **Export ▾ menu:**
  - **CSV** (`microplate-layout-planner-<type>-well.csv` or `-<n>-plates.csv`): header
    `plate_type,[plate],row,column,well,<field keys…>,<category key>_color…`
    (`plate` included when > 1 plate). Re-imports via the **Import CSV** button or dropzone
    (order-tolerant, handles multi-line quoted values, preserves cut corners, and accepts
    legacy `group_abbreviation` exports).
  - **PNG image:** 1920 × 1080 slide-ready export of all plates with a full-name legend.
  - **Print bench sheet:** One plate per page with SVG map, full category names, and a
    complete row-major well table.
