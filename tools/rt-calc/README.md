# RT Calculator

Reverse-transcription setup for NEB LunaScript kits: RNA and water volumes per sample from NanoDrop concentrations, a master mix with overage, and a printable bench sheet.

## Using it

1. **Kit & reaction.** Pick the kit (E3010 SuperMix, or E3025 MasterMix with Random Primer or Oligo-d(T)), then set the target RNA (ng per 1× reaction), the max RNA volume, and the reactions per sample. To change the reaction volume or reagent volumes, open **Edit reaction**.
2. **Samples.** Drop a NanoDrop export (tab-separated `.csv`/`.txt`, UTF-8 or UTF-16) on the drop zone, or use **Paste instead**. You can also add samples by hand. In the table you can edit names and concentrations, choose a scale (Auto/1×/1.5×/2×, or **Scale all…**), untick a row to skip it, or delete it (Undo is in the toast).
3. **Master mix & pipetting.** Set the overage as a percentage (default +10 %) or as extra reactions. The card shows the master mix totals and what goes into each tube. **Print bench sheet** prints a checklist with the kit, the master mix, and per-tube water → RNA → mix volumes. **Copy table** copies TSV, and **Download CSV** saves `rt-calc-results.csv`.

### Calculation
- RNA (µL) = target ng ÷ concentration, rounded to 0.1 µL. Water fills the reaction up to its volume.
- **Auto** uses 2× (then 1.5×) when the full scaled target fits both the free reaction volume and the max RNA volume. Otherwise it uses 1×, and the sample is **Capped** if even 1× doesn't fit.
- The master mix is counted in reaction equivalents (a 2× tube needs twice the mix). When the scales are mixed, it is given per 1× reaction.
- Purity flags: A260/280 outside 1.8–2.2, or A260/230 below 1.8 or above 2.4.

## Data handling
- Everything stays in the browser.
- **Autosave:** the kit, settings, overage and samples are saved to `localStorage` under `labtools:rt-calc:session:v1`. A restore notice offers **Start fresh**. The legacy `rt-calc-state` key is removed on load.
- **Workbench:** saves a `sample-list`. Loads `sample-list` (replaces the samples) or `conc-data`. `conc-data` is matched by sample name first, then by row order; if there are no samples yet, one sample is created per result. Concentrations in `sample-list` and `conc-data` are converted to ng/µL (`mg/mL`, `µg/µL`, `ng/mL`; `µg/mL` and unrecognised units are kept as-is).
- **CSV columns:** Sample, Conc (ng/µL), A260/A280, A260/A230, Scale, RNA Vol (µL), Water (µL), RNA Used (ng), cDNA Conc (ng/µL), Status. These are followed by Mix (µL), Reactions and Included, which were added in v2.

## Code
- `rt-core.js`: pure logic (parser, calculation, master mix, export rows). It has no DOM and is unit-tested with golden values from v1 in `tests/unit/rt-core.test.mjs`.
- `tool.js`: UI wiring, autosave, Workbench and test hooks. The e2e tests are in `tests/e2e/rt-calc.test.mjs`.
