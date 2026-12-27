# LabTools Improvement Roadmap

A snapshot of finished and open work, last updated 2026-12-27. The canonical
follow-up list is [docs/design/DESIGN-DELIVERY.md](docs/design/DESIGN-DELIVERY.md)
§10. Bugs and requests live in GitHub issues.

## ✅ DONE — v2 Refactor & Redesign (PR #26, merged into `dev` 2026-12-12)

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
- [x] **drug-dosage** — refactored onto v2 shell + `labtools-rows.js`, D-15 paused gate (since superseded by D-22, below), `min <= exact <= max` validation, max-dose blocking guardrail, >10% deviation warning, dirty-draft audit-integrity block, D-18 CSV injection guard
- [x] **Docs, CI & tests** — updated `README.md`, `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, issue templates, `tests/review.html`, and CI `node --check` coverage; expanded unit & headless e2e test suites

## ✅ DONE — Since v2

- [x] **drug-dosage goes live (D-22, PR #28)** — hint tool on the user's own protocols: strict/regular modes, locked protocols, overrides with reasons, audited log, 2-hour acknowledgement; optional export folders (`labtools-export-dir.js`, prototype) and `assets/scripts/labtools-sort.*`
- [x] **stain-timer built-in protocols (D-23)** — 17 sourced protocols seeded once, per-step notes, **Restore built-ins**
- [x] **thermal-to-laser one-page workspace (D-24)** — shared dropzone Select button and ordered file list (`labtoolsFileList`), click/Shift-click placement shared with Label Generator
- [x] **Drawn SVG tool icons (PR #30)** — `labtools-icons.js` and `docs/design/icons/ICON-GUIDE.md`
- [x] **dilution-planner (D-25, D-26)** — new `solutions` category; Simple C₁V₁, multi-step, serial and custom plans on the shared dilution core (`labtools-dilution.js`, `labtools-dilution-ui.js`)
- [x] **centrifuge-calc (D-28)** — new `equipment` category; RCF ↔ RPM, rev/s, rad/s and m/s², saved rotors, maximum-speed warning
- [x] **buffer-recipes (D-30)** — 47 sourced buffer, stock and media recipes; live partial-name search; amounts from the reagents the user has; own recipes
- [x] **Hub** — GitHub link in the app bar; type-to-confirm **Clear all data** (`labtoolsClearAllData`)
- [x] **Published v2 (PR #32, 2026-12-14)** — `release`, and so GitHub Pages, now serves v2; the pre-v2 Drug Dosage data is deleted on load (unused, D-22)

## OPEN

### Release & process

- [ ] **D-19 independent reviews** — code and UI reviews are still outstanding for T9 (drug-dosage), T10 (stain-timer), T12 and T13 (dilution-planner), T15 (centrifuge-calc), T16 (buffer-recipes)
- [ ] **drug-dosage manual checks** — folder export in Chrome/Edge (headless tests cover only the download fallback) and the PowerShell sort script on Windows (T9)

### New tools

- [ ] **Roadmap ideas (D-32)** — seven hub roadmap entries with briefs, open questions and a proposed order in [docs/design/TOOL-IDEAS.md](docs/design/TOOL-IDEAS.md). Nothing is approved to build; each needs an owner decision. First three in the proposed order: Bench Maths, Reaction Mix Calculator + `labtools-mix.js`, Doubling Time & Split Scheduler

### Product & scientific (DESIGN-DELIVERY §10)

- [ ] **Shared dilution core migration ([#31](https://github.com/Yuxin-Ren-SZ/LabTool/issues/31))** — move Cell Seeding, BCA loading, RT input volume and plate-map dilution labels onto `labtools-dilution.js`; move `labtoolsFormatSci`/`labtoolsFormatCompact` out of `labtools-hemocytometer.js`
- [ ] **drug-dosage volume-from-stock** — compute injection volume (µL/mL) from stock concentration (mg/mL); also the shared Demo button for every tool
- [ ] **qpcr-analysis statistical method updates (D-16)** — owner scientific sign-off + golden-test rebaseline for true paired t-test, cross-plate split-sample ΔCq pairing, and Pfaffl group-mean vs per-replicate harmonization
- [ ] **Dark mode ([#17](https://github.com/Yuxin-Ren-SZ/LabTool/issues/17))** — add a dark theme token override layer on top of `assets/css/labtools.css`
- [ ] **Shared plate renderer** — optional unified `LabPlate` renderer building on `labtools-plate.js`
- [ ] **Workbench drag-drop from drawer** — optional enhancement beyond click/keyboard Load
- [ ] **Component promotions** — `.lt-menu` dropdown menu, `.lt-checklist` status cards, Excel multi-cell TSV paste handler, multi-choice dialog, sample-picker dialog, wider use of export folders
