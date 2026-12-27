# LabTools — Tool Ideas And Roadmap Rationale

Written 2026-12-27. This file is the **why** behind `LABTOOLS_ROADMAP` in
`assets/js/labtools-registry.js`: what each roadmap entry is meant to be, what
was deliberately folded into another entry or left off, and what still needs an
owner decision before it can be built.

The hub shows only the short roadmap summaries. This file holds the briefs.
Once an idea here is settled and built it gets a `D-xx` decision in
[DESIGN-DELIVERY.md](DESIGN-DELIVERY.md) §5 and a tool brief in §6, exactly as
the Dilution Planner did (D-25, D-26), and its roadmap entry is removed.

Status vocabulary used below:

| Status | Meaning |
|---|---|
| **Roadmap** | On the hub roadmap. Agreed in principle, not yet designed. |
| **Considering** | A real idea, not yet agreed. Not on the hub. |
| **Declined** | Decided against, with the reason, so it is not re-proposed. |

---

## 1. Where the gaps actually are

Twelve tools are live across six categories. Mapping them onto bench work
leaves three structural holes:

| Hole | Evidence |
|---|---|
| **Time** | No tool does dates or schedules. Stain Timer counts minutes inside one session; nothing plans a split day, a multi-day protocol, or a breeding window. |
| **Inventory** | Nothing records what is in the freezer, the primer box or the antibody shelf, so labels and dosing logs have nothing to point at. |
| **A second analysis tool** | BCA Assay is the only curve fitter and its fitting, QC and interpolation are hard-wired to BCA. Anyone doing ELISA, MTT/CCK-8 or any other standard curve exports to Prism. |

Per category:

| Category | Live | Gap |
|---|---|---|
| Cell culture | cell-count, seeding-calc, stain-timer | nothing about time (doubling, split day) or freezing |
| Molecular | rt-calc, qpcr-plate-planner, qpcr-analysis | nothing upstream of RT (primers, nucleic-acid molar maths, gels, cloning) |
| Protein | bca-assay | nothing after quantification (gel, transfer, antibodies) |
| Plates & labels | microplate-layout-planner, label-generator, thermal-to-laser | covered |
| Animal work | drug-dosage | no longitudinal record (weights, endpoints), no group allocation |
| Solutions & reagents | dilution-planner | no buffer/recipe from solids |

## 2. Two rules this list is written against

**R1 — Resist micro-tools.** Every tool costs a registry entry, a drawn icon
(ICON-GUIDE), a README, Workbench types, unit and e2e tests, issue-template
dropdown entries and a hub card. T-F1 already found that "coming soon" cards
ate about 40% of the hub (D-09). So: prefer one tabbed tool over six
converters, and prefer a new *mode* in an existing tool over a new tool. Three
former roadmap entries are folded into others below on this ground.

**R2 — Every new tool should pay for a shared core.** The tools worth building
first are the ones whose logic also simplifies a tool that already ships —
`labtools-mix.js` out of RT Calculator, `labtools-fit.js` out of BCA Assay, a
date/`.ics` helper shared by the schedule tools. This is the pattern D-26
proved with `labtools-dilution.js`: the shared core landed first, the new tool
was a thin wrapper, and an existing tool had its duplicate deleted. Tool count
then grows more slowly than capability.

## 3. Roadmap (on the hub)

Ordered by the sequence proposed in §5.

### 3.1 Buffer Recipe Calculator ⚖️ — Roadmap

Component masses for a target molarity and final volume.

- **Inputs:** component list (name, MW or formula weight, target
  concentration, unit), final volume, optional purity/hydrate factor.
- **Outputs:** mass or stock volume per component, a pipette/weigh sheet,
  and the same plan as a ×-stock ("make 500 mL of 10×").
- **Presets:** Tris, PBS, TBS-T, TAE/TBE, RIPA — the same set already named in
  the roadmap summary. A-05 applies: published recipes only, cited, editable.
- **Also covers:** "make 500 mL medium + 10 % FBS + 1 % P/S", which is the
  request people actually bring. A percentage-additive row type handles it.
- **Shared code:** `labtools-dilution.js` for units and molar ↔ mass (D-26);
  no new maths beyond mass = C × V × MW and the hydrate factor.
- **Category:** `solutions` (D-25 already reserved it for this tool).
- **Workbench:** produces `dilution-plan`; consumes nothing at first.
- **Open questions:** does it do pH at all? Recommendation: **no** — list the
  acid/base pair and the titration step as text, never predict a pH.

### 3.2 Bench Maths 🔢 — Roadmap

One tabbed tool for the one-line conversions that individually do not deserve
a hub card (R1).

- **Tabs:** RCF ↔ RPM (rotor radius, rotor presets); molarity ↔ mass; % w/v ↔
  g/L ↔ mg/mL; A260 → ng/µL; ng/µL ↔ nM for a given length or MW; dilution
  factor; ×-stock ↔ final; temperature.
- **Absorbs:** the unwritten `feat/centrifuge-calc` branch. RCF = 1.118 × 10⁻⁵
  × r(cm) × rpm² is the whole tool it was going to be; as a tab it ships.
- **Shared code:** `labtools-dilution.js` for every concentration tab. Only
  RCF and the nucleic-acid factors are new, and both belong in
  `labtools-calc.js`.
- **Workbench:** none. This is a scratchpad.
- **Open questions:** rotor presets need real manufacturer radii (A-05). Ship
  with a handful of common rotors clearly labelled "typical — check your
  rotor", in the same spirit as the vessel presets (A-06), or ship with none
  and only the radius field.

### 3.3 Reaction Mix Calculator 🌡️ — Roadmap

Replaces the roadmap's "PCR Master-Mix Calculator": the same tool, generalised
so one implementation serves PCR, qPCR, RT, digests, ligations and transfection
mixes.

- **Inputs:** a reagent table (name, stock conc, final conc or µL per
  reaction), reactions n, overage as % or +N reactions, dead volume, optional
  second mix (master mix + sample mix).
- **Outputs:** per-reaction and per-batch volumes, what goes in each tube, a
  printable pipetting sheet, CSV/TSV.
- **Shared core (R2):** `labtools-mix.js`, lifted from `rt-core.js`, whose
  master-mix and overage logic is already golden-tested against v1 values.
  RT Calculator then migrates onto it and loses its copy, the way Cell Seeding
  and BCA are to migrate onto the dilution core (issue #31).
- **Workbench:** consumes `sample-list` (n and names); produces `protocol`
  if the recipe is to be reusable, otherwise nothing.
- **Also answers draft PR #20.** That PR adds a fourth qPCR tool duplicating
  rt-calc and qpcr-plate-planner. The generic mix calculator plus the two
  existing tools cover its reagent and RNA-input pages, and D-16 keeps its
  ΔΔCt page out of scope.

### 3.4 Doubling Time & Split Scheduler ⏳ — Roadmap

- **Inputs:** two counts and the hours between them (or a count history),
  seeded and harvested cell numbers, current confluence, target confluence,
  split ratio.
- **Outputs:** doubling time, population doublings and cumulative PDL, and the
  predicted day/time to reach the target — "split Thursday morning".
- **Shared code:** `labtools-hemocytometer.js` is not needed; this consumes
  counts rather than taking them. First tool to do dates, so it introduces the
  shared date/`.ics` helper that §3.6 also uses.
- **Workbench:** consumes `sample-list` (cell counts from Cell Count);
  produces nothing at first. A `growth-series` type is possible later.
- **Category:** `cell-culture`.
- **Open questions:** does it keep a per-cell-line history (localStorage), or
  is it a stateless calculator? A history makes PDL meaningful across
  passages, which is the scientifically useful part, and overlaps §3.8.

### 3.5 Standard Curve & Dose–Response 📉 — Roadmap

The flagship addition, and the one that closes the analysis hole.

- **Mode A — standard curve:** import a plate-reader export, assign standards
  and samples, fit linear / quadratic / 4PL, interpolate, flag CV and
  out-of-range points. ELISA, Bradford, Lowry, LDH, AP — anything BCA Assay
  cannot be pointed at.
- **Mode B — dose–response:** 4PL/5PL fit of response vs log concentration,
  IC50/EC50 with a confidence interval, Hill slope, top/bottom constraints,
  normalisation to controls. MTT, CCK-8, CellTiter-Glo, inhibitor titrations.
- **Shared core (R2):** `labtools-fit.js` — the fitting, inversion and
  residual QC generalised out of `bca-core.js`. BCA keeps its presets and its
  golden tests and loses its private fitter.
- **Shared code:** `labtools-plate.js` for selection, `labtools-chart.js` for
  the plot and SVG/PNG export, `labtools-dilution.js` for the series on the
  x-axis (a serial dilution plan is exactly a dose row).
- **Workbench:** consumes `plate-layout` and `dilution-plan`; produces
  `conc-data`, so every existing `conc-data` consumer (RT Calc, Cell Seeding,
  Dilution Planner) gains it for free.
- **Needs a new `analysis` category**, which the registry cannot gain until
  the first tool in it exists (the category unit test requires every category
  to have tools).
- **Open questions:** one tool with two modes, or two tools? Recommendation:
  **one tool, two modes** — the engine, the plate import, the QC strip and the
  export are the same; only the x-axis and the readout differ. Also: 4PL
  fitting needs an iterative solver (Levenberg–Marquardt), the first
  non-closed-form maths in the codebase. It must be pure, in `*-core.js`, and
  golden-tested against published datasets before anything ships.

### 3.6 Experiment Timeline 📅 — Roadmap

- **Inputs:** a protocol as day/hour offsets (day −1 seed, day 0 treat, day 2
  harvest), a start date, optional working-days-only.
- **Outputs:** real dates, a weekend/holiday warning, a printable plan, and
  `.ics` export so it lands in the user's own calendar.
- **Absorbs the former "Breeding / Weaning Timeline" entry** (R1): mating date
  → +19–21 d birth → +21 d wean → +7–10 d genotype is one preset of this tool,
  not a tool. Presets carry their sources (A-05).
- **Shared code:** the date/`.ics` helper from §3.4; `labtools-rows.js` for the
  editable, reorderable step list, as Stain Timer already uses it.
- **Workbench:** consumes and produces `protocol`, so a Stain Timer protocol
  can be scheduled and a scheduled plan can be run.
- **Category:** needs a new `planning` category (see §3.5 for the constraint).

### 3.7 Body Weight & Endpoints 🐁 — Roadmap

Replaces the roadmap's "Body-Weight Tracker", which as a sparkline alone is a
spreadsheet.

- **Inputs:** per-animal weight log (ID, date, weight), baseline date, species
  and strain, optional body-condition score.
- **Outputs:** growth curve, **percent change from baseline**, and a flag when
  loss crosses the humane-endpoint thresholds the user has configured (−15 % /
  −20 % are the usual IACUC values, and must be the user's own setting, not a
  shipped default — the same stance D-22 took for doses).
- **Shared code:** `labtools-chart.js`; `labtools-rows.js`; the Drug Dosage
  audited-log pattern for an append-only record.
- **Workbench:** consumes `dose-protocol` (the animals already in Drug Dosage);
  produces a `weight-series` type, or extends `dose-protocol`.
- **Open questions:** this is the second tool to touch animal welfare. It must
  inherit D-22's framing exactly — hints and the user's own thresholds, never
  a recommendation, with the responsibility acknowledgement — or it must not
  ship. Owner sign-off required, as for D-15/D-22.

### 3.8 Lab Inventory 🧊 — Roadmap

Widened from "Cryo / Passage Inventory", which is too narrow to justify a card
on its own.

- **Covers:** cryo vials (cell line, passage, freeze date, location, operator),
  plasmids, primers/oligos, antibodies (clone, lot, host, working dilution),
  and stocks with expiry dates.
- **Outputs:** search and filter, expiry warnings, a label hand-off to Label
  Generator, and CSV import/export.
- **Workbench:** produces `sample-list`; consumes `sample-list`.
- **Honest risk, to state in the README:** browser-local storage is a weak
  promise for a shared freezer. This is a *personal register*, not a lab LIMS;
  CSV export is the real backup, and A-02 means there is no sync. If the owner
  wants a shared inventory, this tool is the wrong shape and should not be
  built.
- **Open question:** is this one tool with item types, or does it stay cryo-
  only? Item types share one table, one search and one label hand-off, so one
  tool is cheaper than three.

## 4. Considering (not on the hub)

| Idea | Why it is interesting | Why it is not on the roadmap yet |
|---|---|---|
| **Randomization & Blinding** 🎲 | Allocate animals or samples to groups (simple, block, weight-stratified), generate blinding codes with a sealed key, randomize plate positions. A rigor tool, not a convenience tool, and pure testable logic. | Needs an owner decision on whether LabTools takes on study design at all. Pairs with §3.7, so decide them together. |
| **Sample Size / Power** 📐 | n per group for a two-sample t-test or one-way ANOVA from effect size, SD, α, β — what ethics and IACUC forms demand. Small and pure. | Statistical scope. D-16 froze the qPCR statistics precisely to avoid unreviewed method changes; a power calculator needs the same sign-off and golden tests. |
| **Western Blot Workbench** 🧷 | The most-used downstream workflow with zero coverage: gel casting recipe at a given %T, transfer settings, antibody dilution, antibody register. BCA already supplies the loading. | Large and multi-part. Its antibody register overlaps §3.8 and its gel recipe overlaps §3.1; both should ship first so this is thin. |
| **Primer / Oligo Resuspension** 🧵 | nmol → 100 µM stock volume, working dilutions, GC and Tm, primer-pair sanity. Very common. | Thin on its own (R1). Should be a Bench Maths tab or a Reaction Mix mode. Tm in particular needs a stated model (nearest-neighbour vs Wallace) and a citation. |
| **Cloning helper** | Insert:vector molar ratio for ligation, digest and Gibson planning. | Real, but a different audience from the rest of LabTools. Hold until the molecular gap above it is filled. |

## 5. Proposed sequence

1. **Buffer Recipe Calculator** — closes the oldest roadmap promise; pure reuse
   of the dilution core; lowest risk.
2. **Bench Maths** — absorbs the centrifuge branch and a dozen micro-requests
   into one card.
3. **Reaction Mix Calculator + `labtools-mix.js`** — ships a tool *and* pays
   down RT Calculator's duplication.
4. **Doubling Time & Split Scheduler** — cheap, pairs with Cell Count,
   introduces the shared date helper.
5. **Standard Curve & Dose–Response + `labtools-fit.js`** — the flagship; needs
   the 4PL solver decision in §3.5 first.
6. **Experiment Timeline** — then fold the breeding preset in.
7. **Body Weight & Endpoints** — after owner sign-off per §3.7.
8. **Lab Inventory** — after the shape question in §3.8 is answered.

Items in §4 are revisited after step 5.

## 6. Declined

| Idea | Reason |
|---|---|
| **Fluorophore / filter panel designer** | Needs a maintained spectral database for dyes, lasers and filters. That is an ongoing data commitment and would mean shipping values we cannot source per A-05. |
| **Image-based tools** (confluence estimation, counting cells from photographs) | Would need a real image-processing dependency, against the zero-dependency rule for shipped tools. |
| **A fourth qPCR tool** (draft PR #20) | Duplicates rt-calc and qpcr-plate-planner; its ΔΔCt page reopens the frozen statistics (D-16). Answer it with §3.3 plus the two existing tools. |
| **Standalone RCF/centrifuge tool** | One formula. Folded into Bench Maths (§3.2); the `feat/centrifuge-calc` branch can be deleted. |
| **Standalone breeding/weaning tool** | Three date offsets. Folded into Experiment Timeline (§3.6). |
| **Standalone cryo-only inventory** | Too narrow for a card; widened into Lab Inventory (§3.8). |

## 7. Shared-layer consequences

If §5 is followed, three shared modules come out of it, and each one deletes a
duplicate:

| New shared module | Comes from | Removes from |
|---|---|---|
| `labtools-mix.js` | §3.3 | `rt-core.js` master-mix and overage |
| `labtools-fit.js` | §3.5 | `bca-core.js` fitting, inversion and residual QC |
| date / `.ics` helper (in `labtools-common.js`) | §3.4, §3.6 | — (new capability) |

Two new categories are also needed — `analysis` (§3.5) and `planning` (§3.6) —
and neither can be added to the registry before its first tool exists, because
`tests/unit/ui-registry.test.mjs` requires every category to have tools. Both
also relate to issue #19 (grouping and tags).
