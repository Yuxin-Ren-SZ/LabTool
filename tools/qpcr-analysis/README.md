# qPCR Analysis

Browser-based 5-step viewer and analyzer for **Agilent qPCR** text exports (AriaMx / Stratagene Mx software). Drop exported `.txt` / `.csv` files to annotate plates, run MIQE quality control, adjust thresholds, fit standard curves, compute ΔΔCq / Pfaffl relative quantification, and draft a MIQE 2.0 methods paragraph. Everything runs locally in your browser — no files are uploaded.

## 5-Step Workflow

1. **Import** — Drop one or more Agilent exports (auto-detected by header content; UTF-8 and UTF-16 BOM supported). Auto-advances to Annotate on load. Companion files (e.g. a plate labels `.csv` or Amplification Plots `.txt`) can also be dropped onto an already-loaded run.
2. **Annotate** — Interactive multi-plate SVG map (mouse drag, touch long-press or tap multi-select, row/column headers, full keyboard navigation via `labtools-plate.js`), a single-action bulk-assign bar for **Sample / Group / Gene / Well type** (`Unknown`, `NTC`, `NRT`, `Standard`), and an inline-editable wells table with live parsed `{ group, bioRep }` feedback chips.
3. **QC** — **"Run OK?"** verdict card first (NTC/NRT contamination, replicate SD, LOD/n.d. cutoff, design and efficiency checks), Replicate Summary table with one-click **Exclude** / **Include** on outlier or individual wells (excluded wells appear struck through everywhere), interactive SVG amplification curves with draggable/editable threshold (recomputing Cqs and refitting standard curves live), and an SVG standard curve plot + table.
4. **Results** — Reference gene picker with **geNorm M** stability readout, control group & inter-plate calibrator pickers, efficiency-corrected (Pfaffl) toggle, "Pin control group at fold 1 (unpaired ΔCq t-test)" toggle, SVG/PNG fold-change figure, ΔΔCq summary table, per-biological-replicate table, and exports.
5. **Report** — Editable MIQE 2.0 methods paragraph with one-click copy and a 12-item MIQE 2.0 compliance checklist (Bustin et al. 2025).

## Supported Export Files

| Export | Role |
|---|---|
| **Tabular Results (`.txt`)** | **Required.** One row per well × dye (Cq, Final Call, Target, Well Type, Threshold, Baseline, Efficiency, Quantity). Drop multiple files to load a multi-plate run. |
| **Amplification Plots (`.txt`)** | Optional. Per-well ΔR-vs-cycle traces for the curve viewer and custom-threshold Cq recomputation (single-plate runs). |
| **Plate Setup (`.txt`)** | Optional. Pre-fills sample names. |
| **Thermal Profile (`.txt`)** | Optional. Summarized in the run overview. |
| **Experiment Notes (`.txt`)** | Optional. Shown in the run overview and saved with Workbench payloads. |
| **Plate Map / Labels (`.csv`)** | Optional. Microplate Layout Planner CSV or a labels CSV exported from this tool (`Well,Sample,Group,Gene[,Well Type,Excluded]`, with `Plate` for multi-plate runs). |

## Workbench Integration

- **Produces:** `qpcr-results` (experiment metadata, dyes, targets, and per-well `{ sample, gene, group }` annotations).
- **Consumes:** `plate-layout` (resolves category IDs such as `c1` to human category names via `categoriesByField`, re-derives records, and only marks explicitly labelled wells as user-named) and `sample-list` (assigns sample names in well load order).

## Statistical Conventions (Frozen — D-16)

All statistical calculations live in `qpcr-core.js` and are locked by golden-value unit tests (`tests/unit/qpcr-core.test.mjs`):

- Technical replicates sharing a sample name are averaged first into one biological replicate; multiple reference genes are combined by arithmetic mean Cq (geometric mean of quantities).
- Two-tailed Student's t-tests run on biological-replicate ΔCq values (Yuan 2006) with Holm–Bonferroni multiple-testing adjustment across targets.
- **Opt-in well exclusion:** excluding a well leaves it out of replicate means, standard curves, ΔCq, QC checks, and stats; un-excluding restores identical outputs.
- **Fractional efficiency guard:** exported efficiencies `≤ 2` are interpreted sensibly (`0 < v < 1.25` as fraction `E = 1 + v`, `1.25 ≤ v ≤ 2` as factor `E = v`, `v > 2` as percent `E = 1 + v/100`), with out-of-range warnings when `E` falls outside `1.5–2.2`.
- **Documented conventions preserved for continuity:**
  - *"Pin control group at fold 1 (unpaired ΔCq t-test)"* pins control ΔΔCq to 0 (hiding control error bars) while running the same unpaired two-tailed ΔCq t-test.
  - A sample appearing on multiple plates uses its first plate for ΔCq unless an inter-plate calibrator is applied.
  - With efficiency correction enabled, group mean fold uses `E_target^(-ΔΔCq)` while per-replicate dots use the Pfaffl ratio.

## Exports

- **Copy for Prism (TSV):** Grouped table (Fold, ΔΔCq, or ΔCq) ready to paste into GraphPad Prism.
- **CSVs (formula-injection guarded via `labtoolsToCsv`):** `<exp>_ddcq.csv` (ΔΔCq summary), `<exp>_replicates.csv` (per-biological-replicate), `<exp>_results.csv` (all wells), and `<exp>_labels.csv` (round-trip re-importable labels including well-type overrides and exclusions).
- **Figures:** SVG and 2× PNG exports for plate map(s), amplification curves, standard curves, and fold-change chart.

## Data Handling & Storage

- **No raw run autosave (D-05):** Raw qPCR exports (especially amplification traces) are kept in memory only and never written to `localStorage`. Any legacy `labtools-qpcr-v1` key is removed on load.
- **Unsaved-label protection:** A `beforeunload` confirmation warns before closing or reloading the tab if well annotations were edited since the last `Export labels CSV`.
- **Workbench storage:** Explicit saves use the shared IndexedDB store (`labtools-workbench` v1).
