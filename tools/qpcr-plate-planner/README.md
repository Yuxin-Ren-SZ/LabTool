# qPCR Plate Planner

Pack every sample × gene combination into 96-well qPCR plates, with a reference
gene anchored on each plate, then hand the layout to the Microplate Layout
Planner or straight to qPCR Analysis.

Rebuilt on the v2 design system from the `dev` branch's shared-layer version
(DESIGN-DELIVERY D-21, brief §6.10). The planning functions and their output
are unchanged.

## Using it

1. **Samples.** Each factor is a named list of values, comma-separated
   (e.g. *Treatment*: `Ctrl, T1, T2` and *Timepoint*: `TP1, TP2`). Samples are
   every combination across factors, joined with `_` (`Ctrl_TP1` …). Repeated
   values in a factor are ignored. **Load samples from Workbench** replaces the
   factors with one *Sample* factor from a saved sample list.
2. **Genes.** Mark each gene *Reference* or *Target*; reorder with the handle
   or arrows. The first reference gene is the **anchor**: it runs on band 1 of
   every plate (for inter-plate calibration) and can't be deleted while it is
   the anchor.
3. **Combinations.** Click (or Space/Enter) a combination to skip it, e.g. a
   control with no late timepoint. *Select all / none* reset the set. Skips of
   combinations that no longer exist are dropped.
4. **Layout options.** Replicates per sample (1–4), gene bands per plate
   (1–6; at most 12 ÷ (2 × replicates) fit), and the NTC row.

The plate plan updates as you type: samples, genes, plates and wells used, one
tab per plate (band headers name the gene; numbers in wells are sample numbers,
listed under *Sample numbers*; `N` wells are NTCs) and a legend. Problems that
stop a plan (no reference gene, more samples than a band holds, bands that
don't fit, every combination skipped, a duplicate gene name) show as a callout.

## Packing rules

- Each gene gets a vertical band of `2 × replicates` columns.
- Samples fill a band two per row, each across `replicates` adjacent columns.
- With the NTC row on, the last row of each band holds that gene's NTC in the
  band's first `replicates` columns; a band then holds 14 samples (16 without).
- The anchor takes band 1 of every plate; the other genes (other references
  included) fill bands 2… in list order and spill onto more plates. Unused
  bands stay empty.
- With 1 band per plate only the anchor fits (the `dev` version silently used
  2 bands here).

## Output and hand-offs

Produces a Workbench **`plate-layout`** shaped like the Layout Planner's own
export: `gene` is a coloured category field (colours from the `--viz` palette;
the anchor keeps the first colour to itself), `sample` and `content`
(`reference` / `target` / `NTC`) are text fields. Consumes **`sample-list`**.

- **Save to Workbench** stores the layout.
- **Open in Layout Planner →** and **Send to qPCR →** save it, then open that
  tool with `?wbLoad=<item id>`, which loads the item there. qPCR Analysis
  keeps it pending (a callout names it) until a run is imported, then labels
  the wells.

## Data and storage

Everything stays in the browser.

| Key | What |
|---|---|
| `labtools:qpcr-plate-planner:session:v1` | autosaved factors, genes, skips and options (restored with a notice; cleared by *Start over*) |
| IndexedDB `labtools-workbench` | layouts you save to the Workbench |

## Code

- `qpp-core.js` — pure planning (`qppCore`): `buildSamples`, `packPlates`,
  `toPlateLayout` (dev's `qpcrBuildSamples` / `qpcrPackPlates` /
  `qpcrToPlateLayout`), `planBands`, `plan(params)`; loads in `node:vm`.
- `tool.js` — page wiring, autosave, Workbench, test hooks
  (`serialize`, `apply`, `state`, `readParams`, `applyParams`).
- Tests: `tests/unit/qpcr-plate-planner.test.mjs` (including well-for-well
  parity with `tests/fixtures/qpcr-layout-neuronal-8plate.csv`) and
  `tests/e2e/qpcr-plate-planner.test.mjs`.
