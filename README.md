# LabTools

A zero-dependency collection of interactive browser tools for cell biology bench work.
Open any tool directly in a browser or use the [GitHub Pages site](https://yuxin-ren-sz.github.io/LabTool/); there is no install, build, package manager, or dev server requirement. (The shipped tools stay dependency-free; only the dev/test tooling uses npm — see [CONTRIBUTING.md](CONTRIBUTING.md).)

## Tools

| Tool | Description |
|---|---|
| [Cell Count](tools/cell-count/) | Hemocytometer counts with Trypan Blue viability, four counting modes, dual-chamber averaging, session log, copy, and CSV export. |
| [Cell Seeding](tools/seeding-calc/) | Two-step count-to-seeding planner: vessel presets (cells/well, cells/mL, cells/cm²) with overage plus a live `C₁V₁ = C₂V₂` custom dilution tab. |
| [Stain Timer](tools/stain-timer/) | Step-by-step staining protocol timer with 17 editable built-in protocols (H&E, Nissl, myelin, special stains, Golgi-Cox, IF/ICC), per-step notes, wall-clock catch-up, slide slots, pause-excluding timing, alarms, Wake Lock, and CSV import/export. |
| [RT Calculator](tools/rt-calc/) | Reverse-transcription setup from NanoDrop exports: per-sample RNA/water volumes, purity flags, master mix with overage, and printable bench sheet. |
| [qPCR Plate Planner](tools/qpcr-plate-planner/) | Multi-plate qPCR layouts from sample factor combinations: reference-anchored gene bands, replicate wells, NTC rows, skip exceptions, and one-click hand-off to the Layout Planner or qPCR Analysis. |
| [qPCR Analysis](tools/qpcr-analysis/) | Five-step Agilent AriaMx/Mx analyzer: multi-plate annotation, MIQE QC with well exclusion, amplification & standard curves, ΔΔCq statistics, and reports. |
| [BCA Assay](tools/bca-assay/) | Three-step protein quantification: SoftMax/grid/manual input, interactive 96-well plate layout, linear/quadratic curve fitting, SVG/PNG export, and gel loading sheet. |
| [Microplate Layout Planner](tools/microplate-layout-planner/) | Paint 6- to 1536-well plate maps with colored groups, samples and genes, copy/paste, undo/redo, CSV round-trip, PNG export, printable bench sheets, and a short help clip. |
| [Label Generator](tools/label-generator/) | Design printable cryo/tube labels from CSV or Workbench items with optional DataMatrix, QR, or Code 128 barcodes for laser sheets or thermal rolls. |
| [Thermal → Laser Labels](tools/thermal-to-laser/) | Re-flow one-label-per-page thermal-printer PDFs onto laser label sheets on one page: an ordered file list, auto-matched shared presets, clickable placement with remembered used cells, and alignment test pages. |
| [Drug Dosage](tools/drug-dosage/) | Per-animal dose hints from your own protocols (weight, age, area or fixed; strict/regular modes) with locked protocols, overrides with reasons, and an audited dosing log. LabTools ships no protocols. |
| [Dilution Planner](tools/dilution-planner/) | Simple `C₁V₁ = C₂V₂` calculator (fill any three, the blank one is calculated; calculation log), multi-step dilutions (regular or best-accuracy plan from ISO 8655 pipette limits), serial (1:F) and custom dilution series: unit families incl. k/M/B cells/mL, molar ↔ mass conversion by molecular weight, available-stock checks, low-volume warnings, CSV, bench sheet, and tube lists for the Workbench. |
| [Buffer Recipes](tools/buffer-recipes/) | Search common buffers, stocks and growth media by partial name, pick the hydrates, salts or stocks you have, and get amounts and steps. Every built-in recipe links to its source; your own recipes are saved in the browser. |
| [Centrifuge Calculator](tools/centrifuge-calc/) | Convert between × g (RCF), RPM, rev/s, rad/s and m/s² for a rotor radius, rounded to the centrifuge's speed steps, with saved rotors and a maximum-speed warning. |

## Structure

```text
LabTools/
├── index.html                           # Registry-driven tool hub
├── README.md                            # Repo overview
├── CONTRIBUTING.md                      # Issue, PR, and test workflow
├── AGENTS.md                            # Coding-agent repository guidance
├── CLAUDE.md                            # Claude Code repository guidance
├── package.json                         # Dev/test tooling only (puppeteer, npm test)
├── assets/
│   ├── css/
│   │   ├── labtools.css                 # Shared v2 design tokens & lt- components
│   │   ├── labtools-hemocytometer.css   # Shared hemocytometer UI styles
│   │   ├── labtools-rows.css            # Shared editable ordered-rows table styles
│   │   ├── labtools-dilution.css        # Shared C₁V₁ calculator styles
│   │   └── labtools-labelsheet.css      # Shared label-sheet picker & preview styles
│   ├── js/
│   │   ├── labtools-calc.js             # Shared pure bench math & qPCR statistics
│   │   ├── labtools-common.js           # Escaping, CSV, decode, storage, autosave, save
│   │   ├── labtools-registry.js         # Tool catalog, categories, workflows, roadmap
│   │   ├── labtools-icons.js            # Drawn SVG tool icons
│   │   ├── labtools-ui.js               # App bar, tabs/steps, dialogs, toast, dropzone, file list
│   │   ├── labtools-types.js            # Workbench data-contract registry & validation
│   │   ├── labtools-workbench.js        # IndexedDB store, right drawer, picker, wiring
│   │   ├── labtools-plate.js            # Plate formats (6–1536) & pointer/keyboard binder
│   │   ├── labtools-chart.js            # Nice ticks, scales, palette, SVG/PNG export
│   │   ├── labtools-hemocytometer.js    # Shared hemocytometer component
│   │   ├── labtools-rows.js             # Shared editable ordered-rows component
│   │   ├── labtools-dilution.js         # Shared dilution maths (units/MW, C₁V₁, series, pipette model)
│   │   ├── labtools-dilution-ui.js      # Shared C₁V₁ calculator component
│   │   ├── labtools-label-presets.js    # Shipped laser-sheet & thermal label catalog
│   │   ├── labtools-labelsheet.js       # Label geometry, placement, memory, test page
│   │   └── labtools-export-dir.js       # Optional export folders (prototype; Drug Dosage)
│   ├── scripts/
│   │   └── labtools-sort.{command,ps1}  # File flat-named downloads into LabTools/<tool>/… folders
│   └── vendor/
│       ├── pdf-lib.min.js               # Single shared copy for label PDF tools
│       └── bwip-js.min.js               # Barcode generator for Label Generator
├── tools/
│   ├── cell-count/                      # index.html, tool.js, README.md
│   ├── seeding-calc/                    # index.html, seeding-core.js, tool.js, README.md
│   ├── stain-timer/                     # index.html, stain-core.js, stain-protocols.js, tool.js, README.md
│   ├── rt-calc/                         # index.html, rt-core.js, tool.js, README.md
│   ├── qpcr-plate-planner/              # index.html, tool.css, qpp-core.js, tool.js, README.md
│   ├── qpcr-analysis/                   # index.html, tool.css, qpcr-core.js, tool.js, README.md
│   ├── bca-assay/                       # index.html, bca-core.js, tool.js, README.md
│   ├── microplate-layout-planner/       # index.html, tool.css, planner-core.js, tool.js, README.md
│   ├── label-generator/                 # index.html, tool.css, label-generator-core.js, tool.js, README.md
│   ├── thermal-to-laser/                # index.html, tool.js, README.md
│   ├── drug-dosage/                     # index.html, tool.css, drug-core.js, tool.js, README.md
│   ├── dilution-planner/                # index.html, tool.css, tool.js, README.md
│   ├── centrifuge-calc/                 # index.html, centrifuge-core.js, tool.js, README.md
│   └── buffer-recipes/                  # index.html, buffer-data.js, buffer-core.js, tool.js, tool.css, README.md
├── scripts/                             # Test fixture generator & headless screenshot helper
├── tests/                               # Unit (node:test) & e2e (puppeteer) suites, fixtures, snapshots, review.html
├── .github/                             # CI workflow, issue & PR templates
└── docs/
    ├── counting-modes.html              # Hemocytometer mode reference diagrams
    ├── plate-dimensions.template.json   # Plate geometry reference template
    └── design/                          # v2 Design Guide, Design Delivery record (decisions D-xx), icon guide
```

Each tool folder is self-contained with its own `index.html`, `tool.js` (plus optional `*-core.js` pure logic and `tool.css`), and `README.md`. Tools never import from one another; genuinely shared code lives in `assets/`.

## Development

Open files directly in a browser:

```sh
open index.html
open tools/cell-count/index.html
```

An optional static server can be used when you want browser navigation to behave more like GitHub Pages:

```sh
python3 -m http.server
```

Run the automated checks before opening a PR (Node ≥ 18):

```sh
npm ci                                  # dev-only test tooling, once
node scripts/gen-fixtures.mjs --check
npm test                                # unit + headless e2e
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full test workflow.

## Deployment

The site is hosted on GitHub Pages from the `release` branch; `dev` is merged into `release` to publish, so the live site can lag behind `dev`. PRs should target `dev`, not `main`.

## Design And Data

The v2 build contract and architectural decisions are documented in [docs/design/DESIGN-GUIDE.md](docs/design/DESIGN-GUIDE.md) and [docs/design/DESIGN-DELIVERY.md](docs/design/DESIGN-DELIVERY.md).

All user sessions, presets, protocols, and logs stay strictly in the current browser (`localStorage` and the `labtools-workbench` IndexedDB store); nothing is uploaded to a server and browser save actions never rewrite checked-in files. **Clear all data…** on the hub (under *Data on this device*) removes all of it from the current browser.
