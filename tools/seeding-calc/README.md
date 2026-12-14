# Cell Seeding

Turn a cell count into a seeding plan: how much cell suspension and medium to mix, and how much to dispense per well. Part of the [LabTools](../../) collection.

## Step 1 — Stock

- **Count cells**: the same hemocytometer component as Cell Count (modes, live/dead counts, dilution factor, resuspension volume).
- **I know the concentration**: enter the value with a cells/mL, K/mL or M/mL pill (suffixes such as `2.5M` and thousands separators such as `1,500,000` also work) and, optionally, the available suspension volume.

Arriving from Cell Count's **Plan seeding →** (`?density=&vol=&name=`) fills the known concentration, volume and name, shows a notice, opens step 2, and removes the parameters from the address bar so a reload restores the autosaved session.

## Step 2 — Plan

**Seed wells** (default): choose a vessel, the number of wells or vessels, the medium volume per well, the target (cells/well, cells/mL or cells/cm²) and the overage (default 10 %). The result reads:

> Mix **X** of cell suspension + **Y** of medium (total **Z**), then dispense **V** into each of **N** wells.

with cells per well, seeding concentration, cells needed and cells available. The plan is blocked (red) when the stock is more dilute than the seeding concentration or needs more suspension than is available; it warns when it uses ≥ 90 % of the suspension, when the suspension volume is below 2 µL (make an intermediate dilution) or when overage is 0.

**Custom dilution**: live C₁V₁ = C₂V₂. C₁ is the stock from step 1; choose whether to solve V₁, V₂ or C₂ and fill the other two. Shows the medium to add and stock-volume warnings.

### Vessel presets (typical — edit to match your vessel)

Typical growth area and working volume per well/vessel. Source type: manufacturer typical values (Thermo Fisher and Corning cell-culture reference tables). Brands differ; always check your vessel's datasheet.

| Vessel | Growth area (cm²) | Preset volume | Typical working range |
|---|---:|---:|---|
| 96-well | 0.32 | 100 µL | 75–200 µL |
| 48-well | 1.1 | 300 µL | 200–400 µL |
| 24-well | 1.9 | 500 µL | 0.5–1.0 mL |
| 12-well | 3.5 | 1 mL | 1–2 mL |
| 6-well | 9.6 | 2 mL | 1.5–3 mL |
| 35 mm dish | 8 | 2 mL | 1.5–3 mL |
| 60 mm dish | 21 | 4 mL | 3–5 mL |
| 100 mm dish | 55 | 10 mL | 8–12 mL |
| T25 flask | 25 | 5 mL | 3–8 mL |
| T75 flask | 75 | 12 mL | 8–15 mL |
| T175 flask | 175 | 35 mL | 25–50 mL |

## Formulas

```text
cells per well   = target × (1 | volume per well | growth area)   for cells/well | cells/mL | cells/cm²
wells to prepare = wells × (1 + overage %)
suspension (mL)  = cells per well × wells to prepare ÷ stock (cells/mL)
medium (mL)      = volume per well × wells to prepare − suspension
```

## Export and Workbench

- **Export CSV** (`seeding-calc-results.csv`): the v1 Field/Value rows (cell count block, then the C₁V₁ block) followed by a new `=== Seeding plan ===` block. In Seed-wells mode the C₁V₁ rows describe the plan (C₁ stock, C₂ seeding concentration, V₁ suspension, V₂ total).
- **Export count CSV** in step 1 (`cell-count-results.csv`).
- **Save to Workbench** (`seeding-plan`): `stockConc`, `unit`, `c1`, `c2`, `v1`, `v2` (strings), `step1TotalVolML` as before; additive `sampleName`, `planType` (`wells`|`custom`), `units` and `plan`.
- **Load from Workbench**: the first sample of a `sample-list` or `conc-data` item becomes the known stock concentration, read as cells/mL (a warning appears if the item's unit is not cells/mL).

## Data handling and storage

Everything stays in this browser. Both steps autosave to `localStorage` under `labtools:seeding-calc:session:v1`; on reload a notice offers **Start fresh**.

## Independence

Shares the counting component with Cell Count via `assets/js/labtools-hemocytometer.js`; it never imports from `tools/cell-count/`.
