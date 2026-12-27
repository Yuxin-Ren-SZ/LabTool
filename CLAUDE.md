# CLAUDE.md

This file provides guidance to coding agents working with this repository.

## Project Overview

LabTools is a collection of zero-dependency, static HTML tools for cell biology bench work. Each tool is browser-runnable (`file://` and GitHub Pages compatible) and self-contained, built on shared v2 design tokens, UI primitives, calculation utilities, and Workbench data contracts in `assets/`.

**Dependency policy:** the *shipped* tools have no build step, bundler, or runtime dependency — that is a hard rule. The *dev/test tooling* is the one carve-out: `package.json` declares `puppeteer` as a devDependency so the headless e2e suite (`tests/e2e/`) can drive real tool pages in CI. Nothing under `tools/` or `assets/` may import it.

## Development And Deployment

Open any `index.html` directly in a browser; there is nothing to build. An optional `python3 -m http.server` can be used when testing browser navigation or secure-context behavior.

- **Branches:** work on a feature branch off `dev`. PRs target `dev`, not `main`. Commit subjects use Conventional Commits: `type(scope): description`, e.g. `feat(stain-timer): …` or `docs: …`.
- **Deployment:** GitHub Pages serves the `release` branch (<https://yuxin-ren-sz.github.io/LabTool/>). The owner merges `dev` into `release` to publish, so the live site can lag behind `dev`.

## Testing

```sh
npm ci                    # once: installs puppeteer and its Chrome (dev only)
npm run test:unit         # node --test tests/unit/*.test.mjs (no dependencies, fast)
npm run test:e2e          # headless Chrome suite, tests/e2e/*.test.mjs, one file at a time
npm test                  # unit, then e2e
npm run fixtures:check    # tests/fixtures/ match scripts/gen-fixtures.mjs (fixtures:write regenerates)
```

- Unit tests load shared files and `*-core.js` into `node:vm` (`tests/unit/helpers.mjs`), so those files must not touch the DOM at load time.
- e2e tests drive real pages through the hooks registered with `labtoolsRegisterTestHooks` (`window.__labtoolsTestHooks`), using condition polling and never fixed sleeps. To run one test: `node --test --test-concurrency=1 --test-name-pattern "<name>" tests/e2e/<file>.test.mjs`.
- Parser snapshots in `tests/snapshots/` are authoritative. After an intentional parser-output change, run `npm run test:e2e:update` and commit the new snapshots.
- CI (`.github/workflows/test.yml`) runs on every PR and every push to `dev`. It runs the fixture check, the unit tests, `node --check` on `assets/js/*.js`, `tools/*/tool.js` and `tools/*/*-core.js`, and the e2e suite.
- If every e2e test fails at browser launch, puppeteer's Chrome download is broken. Reinstall it with `npx puppeteer browsers install chrome`, or point `PUPPETEER_EXECUTABLE_PATH` at a working Chrome.
- `node scripts/screenshot.mjs <page> <out.png> [--width 390 --height 844] [--full]` renders a page headlessly for visual checks. `tests/review.html` is the human visual-QA checklist.

## Architecture

```text
LabTools/
├── index.html                           # Registry-driven hub page
├── package.json                         # Dev/test only: puppeteer + npm test scripts
├── assets/
│   ├── css/
│   │   ├── labtools.css                 # Shared v2 design tokens & lt- components
│   │   ├── labtools-hemocytometer.css   # Shared hemocytometer styles
│   │   ├── labtools-rows.css            # Shared editable rows styles
│   │   ├── labtools-dilution.css        # Shared C₁V₁ calculator styles (D-26)
│   │   └── labtools-labelsheet.css      # Shared label-sheet picker & preview styles
│   ├── js/
│   │   ├── labtools-calc.js             # Shared pure bench math & qPCR statistics
│   │   ├── labtools-common.js           # Escaping, CSV, decode, storage, autosave, save, clear all data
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
│   ├── dilution-planner/                # Wrapper on the shared dilution core: Simple C₁V₁, multi-step, serial & custom (D-25, D-26)
│   ├── centrifuge-calc/                 # RCF ↔ RPM and other units, with saved rotors (D-28)
│   └── buffer-recipes/                  # Sourced buffer & media recipes from the reagents on the shelf (D-30)
├── scripts/
│   ├── gen-fixtures.mjs                 # Deterministic test fixtures (--check in CI)
│   └── screenshot.mjs                   # Headless page screenshots for UI review
├── tests/
│   ├── unit/                            # node:test on shared modules and *-core.js (via node:vm)
│   ├── e2e/                             # Puppeteer suite driving real pages via test hooks
│   ├── fixtures/, snapshots/            # Generated inputs; authoritative parser outputs
│   └── review.html                      # Human visual-QA checklist
└── docs/
    ├── counting-modes.html              # Hemocytometer mode reference (driven by MODES/makeDiagram)
    ├── plate-dimensions.template.json   # Plate geometry reference template
    └── design/
        ├── DESIGN-GUIDE.md              # v2 build contract: anatomy, components, shared JS APIs
        ├── DESIGN-DELIVERY.md           # Decisions (D-xx), tool briefs, review log (T-xx), follow-ups
        ├── agent-rules/                 # Implementer & reviewer rules for sub-agent work (D-19)
        └── icons/                       # Tool icon style guide (ICON-GUIDE.md) & SVG set
```

`docs/design/HANDOFF.md` and `BRANCH-COMPARISON.md` are historical records of how v2 was finished and merged. They do not describe the current state.

## Shared Libraries

All shared JS files are plain browser scripts with globals (`labtools*` / `LABTOOLS_*`), loadable via relative `<script>` tags and free of DOM side effects at load time where unit-tested in `node:vm`.

- **`assets/js/labtools-calc.js`**: `avgTwo`, `fmt`, `fmtSig`, `bestVolumeDisplay`, `autoBestConcUnit`, `convertBodyWeight`, `calcDoseFromBodyWeight`, `restrictToNumeric`, `calcCellDensity`, `calcTotalCells`, `calcViabilityPct`, `makeDiagram`, `MODES`, `SMALL_ALL`, `SMALL_5`, and qPCR statistics (`parseSampleAnnotation`, `tTestTwoSided`, `studentTPvalue`, `tCritical`, `stdCurveFit`, `genormM`).
- **`assets/js/labtools-common.js`**: `labtoolsEscapeHtml`, `labtoolsCsvCell`, `labtoolsToCsv` (D-18 non-numeric formula-injection guard), `labtoolsParseCsv`, `labtoolsDecodeText`, `labtoolsParseNumber`, `labtoolsToNumber`, `labtoolsClamp`, `labtoolsSlugify`, `labtoolsDebounce`, `labtoolsRelativeTime`, `labtoolsFormatTimestamp`, `labtoolsContrastText`, `labtoolsRequireGlobal`, `labtoolsSaveFile`, `labtoolsDownloadBlob`, `labtoolsDownloadText`, `labtoolsReadFileAsArrayBuffer`, `labtoolsCopyText`, `labtoolsSafeJsonParse`, `labtoolsStore`, `labtoolsAutosave`, `labtoolsFileSignature`, `labtoolsFileListAdd`/`Remove`/`Move` (D-24 file-list model), `labtoolsIsOwnStorageKey`, `labtoolsCountStoredKeys`, `labtoolsClearAllData` (the hub's "Clear all data"; see Tool Independence And Storage).
- **`assets/js/labtools-ui.js`**: `labtoolsToast` (optional Undo `action`), `labtoolsSetStatus`, `labtoolsTabs`, `labtoolsSegmented`, `labtoolsDropzone` (visible Select button, replace confirm, opt-in Downloads picker), `labtoolsFileList` (ordered multi-file list, D-24), `labtoolsNumberSteppers`, `labtoolsEnterAdvances`, `labtoolsCopyButton`, `labtoolsPromptDialog`, `labtoolsConfirmDialog` (`confirmPhrase` for type-to-confirm), `labtoolsRestoreNotice`, `labtoolsHelpButton` + `labtoolsHelpDialog` ("?" step-by-step help clips that play once, D-29), `labtoolsRecentTools`, `labtoolsInitPage`.
- **`assets/js/labtools-types.js`** & **`assets/js/labtools-workbench.js`**: `DATA_TYPES`, `validateWorkbenchType`, `labtoolsRegisterToolTypes`, `workbench`, `showPicker`, `showToast`, `labtoolsWireWorkbench`, `labtoolsRegisterTestHooks`. Load `labtools-types.js` BEFORE `labtools-workbench.js`.
- **`assets/js/labtools-icons.js`**: `LABTOOLS_TOOL_ICONS`, `labtoolsToolIconSvg(id, { size, weight, label })`, `labtoolsHasToolIcon`. Load after `labtools-registry.js`, before `labtools-ui.js`.
- **Domain modules**: `labtools-plate.js` (6–1536 selection model + ARIA grid binder), `labtools-chart.js` (ticks, scales, SVG/PNG export), `labtools-hemocytometer.js`, `labtools-rows.js`, `labtools-label-presets.js`, `labtools-labelsheet.js`, `labtools-export-dir.js` (optional export folders with a flat-name download fallback; prototype used by Drug Dosage).
- **`assets/js/labtools-dilution.js`** (pure, `labtoolsDil*` / `LABTOOLS_DIL_*`) & **`assets/js/labtools-dilution-ui.js`** (`labtoolsMountDilutionSolver`, styles in `labtools-dilution.css`): the one copy of LabTools' dilution maths and the C₁V₁ calculator (D-26). Any tool that dilutes, converts concentration units or needs C₁V₁ uses them; never re-implement them. Tools still on their own copy are listed in issue #31.

## Shared Design System & Anatomy

See [docs/design/DESIGN-GUIDE.md](docs/design/DESIGN-GUIDE.md) for the full v2 build contract:
- Every page uses `<body data-tool="<id>">`, `.lt-appbar` with `[data-lt-appbar-actions]` (Workbench toggle & Tools menu injected automatically), `.lt-main` (`--narrow` | `--split` | `--wide` | `--workspace`), `.lt-page-header` (Load → Save → tool actions), and `.lt-footer`.
- Keep tool JS in `tool.js` (IIFE, no inline event handlers) and pure logic in optional `<id>-core.js` for `node:vm` unit tests.
- Use `var(--token)` exclusively; prefix tool-only CSS classes with the tool's short prefix; never override `lt-` classes globally.

## Design Decisions

`D-xx` labels in these docs and in code comments refer to the decisions in [docs/design/DESIGN-DELIVERY.md](docs/design/DESIGN-DELIVERY.md) §5. A change to a tool's behavior, a shared API or a contract gets three records in that file: a new or amended D-entry, an updated tool brief (§6), and a review-log entry (§9, `T-xx`). Deferred work goes to §10. Contracts are Workbench payloads, test hooks, test-referenced IDs and globals, export columns, parser output, and storage keys. They are preserved or migrated, never silently changed (D-17).

## Tool Independence And Storage

Tools must not import from each other. Shared components and data live under `assets/`. Browser-saved sessions, presets, protocols, and logs stay in `localStorage` or IndexedDB (`labtools-workbench`) and never rewrite checked-in files.

Storage keys follow `labtools:<tool-id>:<purpose>:v<n>`. To rename a key, read the old key once and migrate it. The hub's "Clear all data" removes every key with a `labtools` prefix. A key outside that prefix must be listed in `LABTOOLS_EXTRA_STORAGE_KEYS`, and a new IndexedDB database in `LABTOOLS_DATABASES` (both in `labtools-common.js`); `tests/unit/common.test.mjs` checks this.

## Adding A New Tool

1. Create `tools/<tool-id>/` with `index.html` (`<body data-tool="<tool-id>">`), `tool.js` (plus optional `<id>-core.js`, `tool.css`), and `README.md` (usage, data handling, storage keys).
2. Add an entry to `assets/js/labtools-registry.js` (the hub and app-bar menu render from it) and update `assets/js/labtools-types.js` if it produces/consumes Workbench types. The two must agree (unit-tested).
3. Draw its icon to `docs/design/icons/ICON-GUIDE.md`: save `docs/design/icons/tools/<id>.svg`, add a row to `preview.html`, and copy its body into `assets/js/labtools-icons.js`.
4. Register `labtoolsRegisterToolTypes` (one literal call; unit tests scan for it) and `labtoolsRegisterTestHooks` (`serialize`/`apply`/`state`).
5. Add unit tests (`tests/unit/`) and e2e tests (`tests/e2e/`). Meet the definition of done in DESIGN-GUIDE §8.
6. Record the decision and brief in `docs/design/DESIGN-DELIVERY.md`. Update the top-level docs: the `README.md` tool table and tree, `CLAUDE.md`, `AGENTS.md`, and `CONTRIBUTING.md`. Add the tool to the dropdowns in `.github/ISSUE_TEMPLATE/{bug,enhance,feat}.yml`.

## Counting Mode Formula

```text
Final Concentration (cells/mL) = avg_count x multiplier x DF x 10^4
```

`avg_count` is the count entered for the chosen squares, averaged over the chambers counted. The source of truth is `MODES` in `assets/js/labtools-calc.js`. `docs/counting-modes.html` renders from it; keep the table in `tools/cell-count/README.md` in step with it.

| Mode | Multiplier |
|---|---:|
| All 25 small squares | 1 |
| 5 small squares | 5 |
| 4 corner squares | 0.25 |
| 1 corner square | 1 |
