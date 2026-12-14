# Dilution & Serial Dilution Planner

Solve C₁V₁ = C₂V₂, dilute in several steps, or plan a serial or custom dilution series tube by tube, with unit conversion and molar ↔ mass/volume conversion. Part of the [LabTools](../../) collection (decisions D-25, D-26). The tool is a wrapper around the shared dilution core in `assets/` (see [Code](#code)).

## Simple (the default tab)

The shared C₁V₁ = C₂V₂ calculator. The stock (source: C₁, V₁) is on the left, the final dilution (target: C₂, V₂) on the right, with an arrow between them (stacked on phones).

- **Fill any three; the blank one is calculated.** As soon as three values are valid, the blank field shows the answer in grey (a "preview" tag; the field itself stays empty, so you can type over it). Changing any value updates it at once.
- **Calculate** (or Enter in any field) confirms it: the value is written into the field in black with a "calculated" tag, the result turns black, and it is added to the **Calculation log**. Copy result and Save to Workbench work on a confirmed result only.
- **After Calculate**, editing another value turns the calculated field back into a grey preview. Typing into the calculated field makes it your own value.
- **Clearing a different field** after Calculate solves for that field: the calculated value stays as a typed number. If you then type into the cleared field again, the kept value goes back to a grey preview.
- **All four filled**: fine when C₁V₁ and C₂V₂ agree within 0.5 % (3-significant-figure rounding); Calculate then logs them as they are. Otherwise an amber warning shows both products and asks you to clear the value you want calculated.
- **Changing a unit is an edit**: on a value you typed, the number stays and its meaning changes (1 µL → 1 mL), and the answer is recomputed. On the calculated field it only changes how the answer reads. The other tabs work the same way.
- **Units**: C₁ and C₂ each have a unit picker (see Units below; molecular weight appears when one is molar and the other mass/volume). A blank target whose unit you never chose follows the stock's family. A solved field whose unit you never chose switches to a unit that reads better when the value would be below 0.1 or 10,000 and above (0.02 µM → 20 nM, 10,000 µL → 10 mL).
- **Problems** show under Calculate and block it: a target more concentrated than the stock, V₁ larger than V₂, units that can't be converted.
- **Options** (collapsed): available stock, diluent name and the low-volume flag.
- A typed C₁ is the stock of the other tabs, and the other way round (a calculated C₁ is never carried over).

### Calculation log

Each Calculate adds an entry: the time, the four values with their units (the calculated one in bold), the diluent to add and its name if given. The last 50 entries are kept in this browser. Each entry has **Copy**; the card has **Copy all** and **Clear** (confirmed). On the Simple tab the header buttons become **Export log CSV**, **Copy result** and **Print log**.

## Stock (Multi-step, Serial, Custom series)

- **C₁ · stock concentration** with a unit picker. This stock is shared by these three modes.
- **Molecular weight** (g/mol or kDa) appears only when the stock and target units are in different families, one molar and one mass/volume. Without a valid molecular weight nothing is calculated.
- **Available stock** (optional, µL or mL): every mode checks the plan against it. A plan that needs more shows a red error; one that uses 90 % or more shows a warning.
- **Diluent** (optional) names the diluent in the steps, table header and bench sheet, for example "PBS".

### Units

| Family | Units | Converts to |
|---|---|---|
| Molar | M, mM, µM, nM, pM | Molar; mass/volume with a molecular weight |
| Mass / volume | mg/mL, µg/mL, ng/µL, ng/mL, pg/mL, g/L, % w/v (1 % w/v = 10 mg/mL) | Mass/volume; molar with a molecular weight |
| % v/v | % v/v | Itself only |
| × (fold) | × | Itself only |
| Activity | U/mL, U/µL | Itself only |
| Cells | cells/mL, k cells/mL, M cells/mL, B cells/mL | Itself only |

Any other pair of families (for example × and mM) shows an error. A target unit you have not picked yourself follows the stock into its family.

## Modes

- **Multi-step**: one target reached through intermediate dilutions, for when one step would need too little stock to pipette.
  - Inputs: target concentration, final volume needed, overage (10 %), intermediate dilution (1:10), **Aim for at least** (1 µL) and **Smallest intermediate** (20 µL). The last two are browser preferences.
  - **Regular plan** (default): the fewest steps such that no draw is below "Aim for at least". Intermediates use the intermediate dilution and the last step takes the remainder. Each intermediate is made at the largest of: what the next step draws plus overage, the fold × the floor, and the smallest intermediate. This saves stock. Intermediates are named I1, I2…; the final tube gets the prefix name.
  - **Best accuracy plan** (optional button): searches up to 6 steps, with intermediates from 1:2 to 1:100, for the lowest estimated error. The last step dilutes at least 1:2. Plans within 25 % of the best estimate count as equal; among those, the fewest steps win, then the least stock, then more 1:10 steps. Plans that fit the available stock are preferred; if none fits, it shows the most accurate plan and the stock error.
  - **Error model**: ISO 8655-2:2002 Table 1 (air-displacement pipettes). The maximum permissible systematic and random errors of each pipette's largest volume apply across its whole 10–100 % range (§7.4). A 2.5 µL pipette uses the 5 µL row (§7.2). The set is fixed: P2.5, P10, P20, P100, P200 and P1000.
    - Volumes above 1 mL are split into equal P1000 draws.
    - Per step, the errors of the draw and the diluent combine; steps combine in quadrature.
    - The result is an estimate. Brand and calibration are not considered.
    - Note that a P2.5's ISO limit is no tighter than a P10's, so the model only prefers the P2.5 below 1 µL.
  - From **Simple**, a V₁ below "Aim for at least" shows **Too little stock to pipette accurately** with **Plan in multiple steps →** (already during the grey preview). That button carries C₁, C₂ (with their units) and V₂ into Multi-step.
- **Serial**: a constant 1:F dilution across N tubes (at most 96).
  - Inputs: top concentration (blank = stock ÷ F), dilution factor, number of tubes, volume needed per tube, and overage (default 10 %).
  - Tube 1 is made from stock. Tubes 2…N each hold `T × (F − 1)` diluent and receive `T = V ÷ (F − 1)` from the tube before, where `V = volume × (1 + overage)`.
  - **Discard the extra from the last tube** (on by default) removes T from the last tube so every tube ends with V.
- **Custom series**: one target per row, all in the same unit.
  - *Serial*: each tube is made from the one before. Volumes are worked out from the last tube up, so each tube makes V plus what the next tube takes. A target above its source is an error on that row.
  - *Parallel*: each tube is made straight from stock.

Tubes are named prefix + number (`S1`, `S2`, …; prefix and start number are editable). A custom row can have its own name.

## Results

- **Hero**: the solved value with a check line such as `10.0 mM × 10.0 µL = 100 µM × 1.00 mL` (Simple; grey until Calculate), or the stock needed plus the total diluent (other modes).
- **Bench steps**: a short numbered list, also printed on the bench sheet.
- **Tubes card** (not on Simple): an SVG strip (stock, then each tube with its transfer) and a table with Tube, Concentration, Source, Transfer, Diluent and Final. Concentrations show two lines:
  - the main line in the most readable prefix of the unit family (`2.40 M cells/mL`, `500 nM`);
  - below it, the scientific form in the unit you chose (`2.40 × 10⁶ cells/mL`, `0.5 µM`), shown only when it adds something.

  Notations you pick on purpose (ng/µL, g/L, % w/v, ×, U) are never switched. Volumes switch automatically between µL and mL. The maths is never rounded; the screen shows 3 significant figures.
- **Low volumes**: any stock, transfer or diluent volume below **Flag volumes below** (default 0.1 µL) is marked ⚠. In Serial and Custom series, a warning then suggests the smallest power-of-ten pre-dilution of the stock that brings the volume up to the threshold, provided the pre-diluted stock is still at least as concentrated as the target. Set it to 0 to turn the check off.

## Export and Workbench

- **Export log CSV** (Simple; `dilution-log-YYYY-MM-DD.csv`): `Time, C1, C1 unit, V1 (µL), C2, C2 unit, V2 (µL), Diluent (µL), Diluent, Calculated`.
- **Export CSV** (other modes; `dilution-<mode>-YYYY-MM-DD.csv`, CRLF, D-18 guard). Columns: `Tube, Concentration, Unit, Source, Transfer (µL), Diluent (µL), Final volume (µL), Discard (µL)`. Numbers are bare, at 4 significant figures, and concentrations are in the unit you chose.
- **Copy table**: the same columns as tab-separated text, for spreadsheets.
- **Print bench sheet**: steps, a tube table with a ✓ column, stock and diluent totals, and a notes box.
- **Save to Workbench** (`dilution-plan`): the inputs as typed, plus `results` (tube rows in full precision, µL). Simple stores its four fields, molecular weight and which field was calculated (`single.calc`); `results` is only filled once a result is confirmed. For Multi-step this also includes `multistep.best` and `results.errorRel`. Loading it back gives an identical payload.
- **Save tubes as Sample List** (`sample-list`): one sample per tube (`name`, `conc`, `unit` label), for example for Label Generator or the qPCR Plate Planner.
- **Load from Workbench**:
  - `dilution-plan` restores the whole plan.
  - `sample-list` and `conc-data` fill the stock (C₁ on Simple too). If the item has several samples, a dialog asks which one. An unrecognised unit leaves the stock unit blank and asks you to choose it.

## Data handling and storage

Everything stays in this browser.

- Session autosave: `labtools:dilution-planner:session:v1`. On reload a notice offers **Start fresh**.
- Calculation log: `labtools:dilution-planner:log:v1` (last 50 entries).
- Pipetting preferences: a separate preference, `labtools:dilution-planner:prefs:v1` (`{ minUL, floorUL, minInterUL }`), holding the low-volume threshold, "Aim for at least" and "Smallest intermediate". Loading a plan or resetting never changes it.

## Code

- All maths lives in the shared **`assets/js/labtools-dilution.js`** (pure, `labtoolsDil*` globals: units and molecular-weight conversion, the C₁V₁ solver with blank-field detection and the four-value check, multi-step/serial/custom plans, the ISO 8655-2 pipette model, formatting), unit-tested in `tests/unit/dilution.test.mjs`.
- The Simple tab is the shared calculator component **`assets/js/labtools-dilution-ui.js`** (`labtoolsMountDilutionSolver`, styles in `assets/css/labtools-dilution.css`), mounted with the id prefix `dp-s-`. Other tools reuse both; tools still on their own dilution code are listed in [issue #31](https://github.com/Yuxin-Ren-SZ/LabTool/issues/31).
- `tool.js` is the wrapper: tabs, the stock card, Multi-step/Serial/Custom screens, the log, exports and Workbench.
- `labtools-hemocytometer.js` is loaded only for `labtoolsFormatSci`, so large numbers use the same scientific form as Cell Count.
