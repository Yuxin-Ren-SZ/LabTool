# LabTools Improvement Roadmap

Updated after completion of the LabTools v2 refactor & redesign (`refactor/ui-redesign`; see [docs/design/DESIGN-DELIVERY.md](docs/design/DESIGN-DELIVERY.md)).

## ✅ DONE — v2 Refactor & Redesign

- [x] **Shared v2 design system & shell** — unified `.lt-appbar`, `.lt-page-header`, layout variants (`narrow`/`split`/`wide`/`workspace`), tokens, print rules, `labtools-common.js`, `labtools-ui.js`, `labtools-registry.js`, right-side Workbench drawer with undo & focus management, legacy v1 CSS removed (D-20)
- [x] **Shared domain modules & vendor consolidation** — `labtools-plate.js`, `labtools-chart.js`, `labtools-hemocytometer.js`, `labtools-rows.js`, `labtools-label-presets.js`, `labtools-labelsheet.js`, single vendor copies in `assets/vendor/`
- [x] **cell-count & seeding-calc** — shared hemocytometer component, scientific + compact hero, session log, vessel-preset seeding planner, live `C₁V₁ = C₂V₂`, fixed ×10⁶ Workbench unit bug and comma parsing, URL hand-off, autosave
- [x] **stain-timer** — `labtools-rows.js` touch/keyboard reorder, wall-clock catch-up on `visibilitychange`, Notification API + Wake Lock + Focus mode, pause-excluded actual duration, `Paused (min)` CSV column, BOM-tolerant header-based CSV import, reload resume
- [x] **rt-calc** — master-mix + overage (% or +N reactions), printable bench sheet, inline editable table without focus loss, `labtoolsDownloadText` + `labtoolsCopyButton`, null-conc & `|| 4` fixes, autosave
- [x] **bca-assay** — 3-step Data → Layout → Results workflow, `labtools-plate.js` 96-well selection, arbitrary `n` replicates kept individually, `above-curve` quadratic flag, unit-aware loading calculator + print sheet, SVG/PNG curve export, fixed `applyFromWorkbench('plate-layout')`
- [x] **qpcr-plate-planner** — ported from the retired shared-layer v2 (D-21): split layout, factor/gene rows, keyboard-accessible combination toggles, `labtools-plate.js` coloured preview, well-for-well parity with the 8-plate fixture, `?wbLoad` hand-off to Layout Planner and qPCR Analysis (pending until import)
- [x] **qpcr-analysis** — 5-step Import → Annotate → QC → Results → Report workflow, opt-in outlier well exclusion updating ΔΔCq, fractional-efficiency guard, threshold-aware standard-curve cache, `plate-layout` category-name resolution, Prism TSV & SVG/PNG exports, golden-locked `qpcr-core.js` (D-16)
- [x] **microplate-layout-planner** — workspace layout, `labtools-plate.js` single-tab-stop keyboard/touch grid, `ResizeObserver` drawer-safe fit, replicate & series fill, ~50-step undo/redo, live inline rename without focus loss, multi-line CSV import preserving cut corners, per-plate print bench sheet
- [x] **label-generator & thermal-to-laser** — shared preset catalog/geometry/placement/used-cell memory/alignment test PDF, eliminated cross-tool imports, optional DataMatrix/QR/Code 128 barcodes, memoized previews, Label Generator Workbench load (`sample-list`/`plate-layout`, D-12), `PDFLib`/`bwipjs` load guards
- [x] **drug-dosage** — refactored onto v2 shell + `labtools-rows.js`, hard D-15 paused gate with localhost/`file://` `?review=1` preview, `min <= exact <= max` validation, max-dose blocking guardrail, >10% deviation warning, dirty-draft audit-integrity block, D-18 CSV injection guard
- [x] **Docs, CI & tests** — updated `README.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, issue templates, `tests/review.html`, and CI `node --check` coverage; expanded unit & headless e2e test suites

## DEFERRED / FOLLOW-UPS (see `docs/design/DESIGN-DELIVERY.md` §10)

- [ ] **drug-dosage re-enablement (owner safety decision)** — review `?review=1` guardrails and decide when to lift the D-15 paused gate for end users
- [ ] **drug-dosage volume-from-stock** — compute injection volume (µL/mL) from stock concentration (mg/mL)
- [ ] **qpcr-analysis statistical method updates (D-16)** — owner scientific sign-off + golden-test rebaseline for true paired t-test, cross-plate split-sample ΔCq pairing, and Pfaffl group-mean vs per-replicate harmonization
- [ ] **Dark mode** — add a dark theme token override layer on top of `assets/css/labtools.css`
- [ ] **Shared plate renderer** — optional unified `LabPlate` renderer building on `labtools-plate.js`
- [ ] **Workbench drag-drop from drawer** — optional enhancement beyond click/keyboard Load
- [ ] **Component promotions** — `.lt-menu` dropdown menu, `.lt-checklist` status cards, Excel multi-cell TSV paste handler
