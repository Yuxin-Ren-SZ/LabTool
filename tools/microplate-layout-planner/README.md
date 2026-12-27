# Microplate Layout Planner

Interactive planner for laying out **one or more** multi-well plates, tagging each well
with a colored group, a sample ID and a gene. Part of the [LabTools](../../) collection.
Layouts autosave in this browser, share directly through the LabTools Workbench (`plate-layout`), and export to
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

## Selecting & Painting Wells

The inspector on the right is one **Paint wells** card (its header shows how many wells
are selected). Click **?** in the app bar for a short step-by-step demo: each step plays
once and stops on its last frame; **Next** carries on, **↻ Replay this step** plays it again.

- **Keyboard, mouse & touch selection:** Single tab stop on the plate grid (`aria-activedescendant`),
  arrow keys, `Shift`+arrows, `Ctrl/Cmd+A`, row/column header clicks, drag selection,
  and touch long-press-to-drag (regular swipes scroll).
- **Select / Paint / Erase modes:** Select wells then **Assign**, or switch to **Paint**
  or **Erase** to brush directly across wells.
- **Field and value:** Pick the field to write (Group, Sample ID, Gene), then a Group
  value (add a new one with **New value**, rename it inline, change its color, or delete
  it) or type a text value.
- **Copy / Paste & Delete:** `Ctrl/Cmd+C`, `Ctrl/Cmd+V`, and `Delete` preserve multi-well
  shapes and all field values; off-plate wells are skipped.
- **Undo / Redo:** ~50-step session history (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`).

## Plates, Fields & Legend

- **Plate tabs:** Add, duplicate, inline-rename (double-click or `F2`), or delete plates
  (with confirmation). **All plates** toggles a multi-plate overview grid.
- **Fields:** Every layout has `Group` (category, colored), `Sample ID` (text) and
  `Gene` (text). Fields cannot be added, renamed or deleted here. Extra fields that
  arrive in an imported CSV, a Workbench item or an older autosaved session are kept,
  appear in the **Field** list, and can be painted and exported like the others.
- **Legend:** **Color by** / **Label by** pick which field colors and labels the wells
  (category colors use WCAG contrast text).

## Autosave, Workbench, Export & Print

- **Autosave:** Working layouts persist to `localStorage`
  (`labtools:microplate-layout-planner:session:v1`) with a restore notice and **Start fresh** action.
  Opening the **?** help once is remembered under `labtools:microplate-layout-planner:help-seen:v1`
  (it only hides the "new" dot). The hub's **Clear all data** removes both keys.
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

## Help clip

`help/paint.mp4` (and its `paint.jpg` poster) is recorded from the real page by
`npm run demos:record` (`scripts/record-demos.mjs`; needs ffmpeg with libx264). Its step
start times must match `HELP_TOPICS` in `tool.js`; the script stops if they differ.
Re-record after any change to the Paint card or the plate canvas.
