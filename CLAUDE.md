# CLAUDE.md

This file provides guidance to coding agents working with this repository.

## Project Overview

LabTools is a collection of zero-dependency, static HTML tools for cell biology bench work. Each tool is browser-runnable (`file://` and GitHub Pages compatible) and self-contained, built on shared v2 design tokens, UI primitives, calculation utilities, and Workbench data contracts in `assets/`.

**Dependency policy:** the *shipped* tools have no build step, bundler, or runtime dependency — that is a hard rule. The *dev/test tooling* is the one carve-out: `package.json` declares `puppeteer` as a devDependency so the headless e2e suite (`tests/e2e/`) can drive real tool pages in CI. Nothing under `tools/` or `assets/` may import it.

## Development And Deployment

Hosted on GitHub Pages from the `release` branch (`dev` is merged into `release` to publish). Open any `index.html` directly in a browser for development. An optional `python3 -m http.server` can be used when testing browser navigation or secure-context behavior.

## Architecture

```text
LabTools/
├── index.html                           # Registry-driven hub page
├── assets/
│   ├── css/
│   │   ├── labtools.css                 # Shared v2 design tokens & lt- components
│   │   ├── labtools-hemocytometer.css   # Shared hemocytometer styles
│   │   ├── labtools-rows.css            # Shared editable rows styles
│   │   ├── labtools-dilution.css        # Shared C₁V₁ calculator styles (D-26)
│   │   └── labtools-labelsheet.css      # Shared label-sheet picker & preview styles
│   ├── js/
│   │   ├── labtools-calc.js             # Shared pure bench math & qPCR statistics
│   │   ├── labtools-common.js           # Escaping, CSV, decode, storage, autosave, save
│   │   ├── labtools-registry.js         # Single source of truth for hub & app-bar menu
│   │   ├── labtools-icons.js            # Drawn SVG tool icons (labtoolsToolIconSvg)
│   │   ├── labtools-ui.js               # App bar, tabs/steps, segmented, dropzone, file list, dialogs, toast
│   │   ├── labtools-types.js            # Data-contract registry (workbench payload schemas)
│   │   ├── labtools-workbench.js        # IndexedDB store, right drawer, picker, labtoolsWireWorkbench
│   │   ├── labtools-plate.js            # Plate formats (6–1536), well IDs, selection binder
│   │   ├── labtools-chart.js            # Palette, nice ticks, scales, SVG/PNG export
│   │   ├── labtools-hemocytometer.js    # Shared hemocytometer counting component
│   │   ├── labtools-rows.js             # Shared editable ordered-rows component
│   │   ├── labtools-dilution.js         # Shared dilution maths: units/MW, C₁V₁, series, pipette model (D-26)
│   │   ├── labtools-dilution-ui.js      # Shared C₁V₁ calculator component (D-26)
│   │   ├── labtools-label-presets.js    # Shared laser-sheet & thermal label catalog
│   │   ├── labtools-labelsheet.js       # Label geometry, placement, memory, alignment PDF
│   │   └── labtools-export-dir.js       # Optional export folders (prototype; Drug Dosage)
│   ├── scripts/
│   │   └── labtools-sort.{command,ps1}  # File flat-named downloads into LabTools/<tool>/… folders
│   └── vendor/
│       ├── pdf-lib.min.js               # Shared PDF library (label tools)
│       └── bwip-js.min.js               # Shared barcode library (Label Generator)
├── tools/
│   ├── cell-count/                      # Hemocytometer calculator
│   ├── seeding-calc/                    # Count-to-seeding planner & C1V1 solver
│   ├── stain-timer/                     # Staining protocol timer with built-in protocols (D-23)
│   ├── rt-calc/                         # Reverse-transcription calculator
│   ├── qpcr-plate-planner/              # Multi-plate qPCR layout from sample factors
│   ├── qpcr-analysis/                   # 5-step Agilent AriaMx/Mx qPCR analyzer
│   ├── bca-assay/                       # 3-step BCA protein assay & loading calculator
│   ├── microplate-layout-planner/       # 6–1536 well plate layout designer
│   ├── label-generator/                 # Cryo/tube label designer with optional barcodes
│   ├── thermal-to-laser/                # Thermal PDF to laser sheet converter (one-page workspace, D-24)
│   ├── drug-dosage/                     # Per-animal dose hints, locked protocols & audited log (D-22)
│   └── dilution-planner/                # Wrapper on the shared dilution core: Simple C₁V₁, multi-step, serial & custom (D-25, D-26)
└── docs/
    ├── counting-modes.html              # Hemocytometer mode reference (driven by MODES/makeDiagram)
    ├── plate-dimensions.template.json   # Plate geometry reference template
    └── design/                          # DESIGN-GUIDE.md & DESIGN-DELIVERY.md
        └── icons/                       # Tool icon style guide (ICON-GUIDE.md) & SVG set
```

## Shared Libraries

All shared JS files are plain browser scripts with globals (`labtools*` / `LABTOOLS_*`), loadable via relative `<script>` tags and free of DOM side effects at load time where unit-tested in `node:vm`.

- **`assets/js/labtools-calc.js`**: `avgTwo`, `fmt`, `fmtSig`, `bestVolumeDisplay`, `autoBestConcUnit`, `convertBodyWeight`, `calcDoseFromBodyWeight`, `restrictToNumeric`, `calcCellDensity`, `calcTotalCells`, `calcViabilityPct`, `makeDiagram`, `MODES`, `SMALL_ALL`, `SMALL_5`, and qPCR statistics (`parseSampleAnnotation`, `tTestTwoSided`, `studentTPvalue`, `tCritical`, `stdCurveFit`, `genormM`).
- **`assets/js/labtools-common.js`**: `labtoolsEscapeHtml`, `labtoolsCsvCell`, `labtoolsToCsv` (D-18 non-numeric formula-injection guard), `labtoolsParseCsv`, `labtoolsDecodeText`, `labtoolsParseNumber`, `labtoolsToNumber`, `labtoolsClamp`, `labtoolsSlugify`, `labtoolsDebounce`, `labtoolsRelativeTime`, `labtoolsFormatTimestamp`, `labtoolsContrastText`, `labtoolsRequireGlobal`, `labtoolsSaveFile`, `labtoolsDownloadBlob`, `labtoolsDownloadText`, `labtoolsReadFileAsArrayBuffer`, `labtoolsCopyText`, `labtoolsSafeJsonParse`, `labtoolsStore`, `labtoolsAutosave`, `labtoolsFileSignature`, `labtoolsFileListAdd`/`Remove`/`Move` (D-24 file-list model), `labtoolsIsOwnStorageKey`, `labtoolsCountStoredKeys`, `labtoolsClearAllData` (the hub's "Clear all data"; a storage key outside the `labtools` prefix or a new IndexedDB database must be listed in `LABTOOLS_EXTRA_STORAGE_KEYS` / `LABTOOLS_DATABASES`).
- **`assets/js/labtools-ui.js`**: `labtoolsToast`, `labtoolsSetStatus`, `labtoolsTabs`, `labtoolsSegmented`, `labtoolsDropzone` (visible Select button, replace confirm, opt-in Downloads picker), `labtoolsFileList` (ordered multi-file list, D-24), `labtoolsNumberSteppers`, `labtoolsEnterAdvances`, `labtoolsCopyButton`, `labtoolsPromptDialog`, `labtoolsConfirmDialog` (`confirmPhrase` for type-to-confirm), `labtoolsRestoreNotice`, `labtoolsInitPage`.
- **`assets/js/labtools-types.js`** & **`assets/js/labtools-workbench.js`**: `DATA_TYPES`, `validateWorkbenchType`, `labtoolsRegisterToolTypes`, `workbench`, `showPicker`, `showToast`, `labtoolsWireWorkbench`, `labtoolsRegisterTestHooks`. Load `labtools-types.js` BEFORE `labtools-workbench.js`.
- **`assets/js/labtools-icons.js`**: `LABTOOLS_TOOL_ICONS`, `labtoolsToolIconSvg(id, { size, weight, label })`, `labtoolsHasToolIcon`. Load after `labtools-registry.js`, before `labtools-ui.js`.
- **Domain modules**: `labtools-plate.js` (6–1536 selection model + ARIA grid binder), `labtools-chart.js` (ticks, scales, SVG/PNG export), `labtools-hemocytometer.js`, `labtools-rows.js`, `labtools-label-presets.js`, `labtools-labelsheet.js`, `labtools-export-dir.js` (optional export folders with a flat-name download fallback; prototype used by Drug Dosage).
- **`assets/js/labtools-dilution.js`** (pure, `labtoolsDil*` / `LABTOOLS_DIL_*`) & **`assets/js/labtools-dilution-ui.js`** (`labtoolsMountDilutionSolver`, styles in `labtools-dilution.css`): the one copy of LabTools' dilution maths and the C₁V₁ calculator (D-26). Any tool that dilutes, converts concentration units or needs C₁V₁ uses them; never re-implement them. Tools still on their own copy are listed in issue #31.

## Shared Design System & Anatomy

See [docs/design/DESIGN-GUIDE.md](docs/design/DESIGN-GUIDE.md) for the full v2 build contract:
- Every page uses `<body data-tool="<id>">`, `.lt-appbar` with `[data-lt-appbar-actions]` (Workbench toggle & Tools menu injected automatically), `.lt-main` (`--narrow` | `--split` | `--wide` | `--workspace`), `.lt-page-header` (Load → Save → tool actions), and `.lt-footer`.
- Keep tool JS in `tool.js` (IIFE, no inline event handlers) and pure logic in optional `<id>-core.js` for `node:vm` unit tests.
- Use `var(--token)` exclusively; prefix tool-only CSS classes with the tool's short prefix; never override `lt-` classes globally.

## Tool Independence

Tools must not import from each other. Shared components and data live under `assets/`. Browser-saved sessions, presets, protocols, and logs stay in `localStorage` or IndexedDB (`labtools-workbench`) and never rewrite checked-in files.

## Adding A New Tool

1. Create `tools/<tool-name>/` with `index.html`, `tool.js` (plus optional `<id>-core.js`, `tool.css`), and `README.md`.
2. Add an entry to `assets/js/labtools-registry.js` (the hub and app-bar menu render from it) and update `assets/js/labtools-types.js` if it produces/consumes Workbench types.
   Draw its icon to `docs/design/icons/ICON-GUIDE.md` (`docs/design/icons/tools/<id>.svg` plus its body in `assets/js/labtools-icons.js`).
3. Register `labtoolsRegisterToolTypes` (literal arrays) and `labtoolsRegisterTestHooks` (`serialize`/`apply`/`state`).
4. Add unit tests (`tests/unit/`) and e2e tests (`tests/e2e/`).
5. Update top-level docs (`README.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`) and `.github/ISSUE_TEMPLATE/*.yml`.

## Counting Mode Formula

```text
Final Concentration (cells/mL) = avg_count x multiplier x DF x 10^4
```

| Mode | Multiplier |
|---|---:|
| All 25 small squares | 1 |
| 5 small squares | 5 |
| 4 corner squares | 0.25 |
| 1 corner square | 1 |
