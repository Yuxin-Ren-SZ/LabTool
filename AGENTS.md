# Repository Guidelines

## Project Structure & Module Organization

LabTools is a zero-dependency static site. The root `index.html` is a registry-driven tool hub. Shared styling lives in `assets/css/labtools.css` plus modular component sheets (`labtools-hemocytometer.css`, `labtools-rows.css`, `labtools-labelsheet.css`, `labtools-dilution.css`). Shared JS modules live in `assets/js/`:

- `labtools-calc.js` — pure bench math & qPCR statistics (no DOM)
- `labtools-common.js` — HTML escaping, CSV build/parse (D-18 guard), text decode, number parsing, storage/autosave, file save/download, file-list model (D-24), and the hub's "Clear all data" (`labtoolsClearAllData`)
- `labtools-registry.js` — single registry driving the hub and app-bar tool menu
- `labtools-icons.js` — drawn SVG tool icons (`labtoolsToolIconSvg`), kept identical to `docs/design/icons/tools/*.svg`
- `labtools-ui.js` — app bar enhancement, tabs/steps, segmented/pill/tile radiogroups, dropzone (visible Select button, replace confirm) and ordered file list (D-24), steppers, Enter-advance, copy button, `<dialog>` prompt/confirm (`confirmPhrase` for type-to-confirm), restore notice, toast (optional Undo action)
- `labtools-types.js` — Workbench data-contract registry and strict schema validator
- `labtools-workbench.js` — IndexedDB store, right-side drawer, picker, `labtoolsWireWorkbench`, `labtoolsRegisterTestHooks`
- `labtools-plate.js` & `labtools-chart.js` — 6–1536 plate selection model/binder and chart scales/ticks/SVG+PNG export
- `labtools-hemocytometer.js`, `labtools-rows.js`, `labtools-label-presets.js`, `labtools-labelsheet.js` — shared domain components
- `labtools-dilution.js` (pure dilution maths: unit families + molar ↔ mass/volume, C₁V₁ with blank-field detection, multi-step/serial/custom plans, ISO 8655-2 pipette model) and `labtools-dilution-ui.js` (`labtoolsMountDilutionSolver`, the reusable C₁V₁ calculator) — D-26
- `labtools-export-dir.js` — optional export folders (File System Access, flat-name download fallback; `assets/scripts/labtools-sort.*` files the downloads)
- `assets/vendor/` — single shared copies of `pdf-lib.min.js` and `bwip-js.min.js`

**Dilution maths is shared (D-26):** a tool that dilutes, converts concentration units or needs C₁V₁ uses `labtools-dilution.js` / `labtools-dilution-ui.js` and never re-implements them. Tools still on their own copy (Cell Seeding, BCA loading, RT input volume, plate-map dilution labels) are tracked in issue #31.

Each shipped tool is self-contained under `tools/<tool-name>/` with `index.html`, `tool.js` (plus optional `*-core.js` pure logic and `tool.css`), and `README.md`.

Current tools are `cell-count`, `seeding-calc`, `stain-timer`, `rt-calc`, `qpcr-plate-planner`, `qpcr-analysis`, `bca-assay`, `microplate-layout-planner`, `label-generator`, `thermal-to-laser`, `drug-dosage` *(live under D-22; ships no protocols)*, `dilution-planner` *(D-25; a wrapper on the shared dilution core, D-26)*, `centrifuge-calc` *(D-28; ships no rotor data)*, and `buffer-recipes` *(D-30; every built-in recipe needs a source link)*. Reference content and design documentation belong in `docs/` (`docs/design/DESIGN-GUIDE.md` is the v2 build contract; tool icons are drawn to `docs/design/icons/ICON-GUIDE.md`). `D-xx` labels refer to the decisions in `docs/design/DESIGN-DELIVERY.md` §5; a change to behavior, a shared API or a contract records a new or amended decision there, plus a review-log entry (§9). Built-in browser-editable data lives in `assets/js/labtools-label-presets.js` and, for Stain Timer protocols (D-23), `tools/stain-timer/stain-protocols.js`.

## Build, Test, And Development Commands

Shipped tools have no build step or runtime dependency. The only carve-out is dev/test tooling: `package.json` declares `puppeteer` (devDependency) for the headless e2e suite. Never import it from `tools/` or `assets/`.

- `open index.html` — opens the hub locally in a browser.
- `open tools/cell-count/index.html` — opens a specific tool for development and manual verification.
- `python3 -m http.server` — optional local server when testing browser navigation or secure-context features.
- `npm ci` then `npm test` — install the dev-only test tooling once, then run the unit and e2e suites (see below).
- `git status` and `git diff` — review only the files you intended to change before opening a PR.

## Coding Style & Naming Conventions

Use 2-space indentation in HTML, CSS, and JavaScript. Keep tools self-contained and framework-free; tools never import from one another. Keep tool JS in `tool.js` (IIFE, no inline event handlers) and extract pure logic into `<id>-core.js` so it is unit-testable in `node:vm`. Put reusable math in `assets/js/labtools-calc.js` and reusable browser helpers in `assets/js/labtools-common.js` or `labtools-ui.js`. Use shared design tokens in `labtools.css` (`var(--token)`) with no hardcoded colors or global `lt-` overrides; prefix tool-only CSS classes with the tool's short prefix. Tool folders use kebab-case names such as `stain-timer`.

## Testing Guidelines

### Automated test pipeline

Node ≥ 18 (CI uses Node 22). Fixtures + unit tests are zero-dependency; the e2e suite uses the `puppeteer` devDependency (`npm ci`).

- `node scripts/gen-fixtures.mjs` — regenerate deterministic fixtures in `tests/fixtures/`
- `node scripts/gen-fixtures.mjs --check` — verify fixtures are up to date (CI)
- `npm run test:unit` (`node --test tests/unit/*.test.mjs`) — headless unit tests of the shared modules (loaded in `node:vm`), registry/type/icon consistency, the workbench model, fixture schemas, and per-tool `*-core.js` modules
- `npm run test:e2e` — headless-Chromium integration suite (`tests/e2e/`) that drives real tool pages via `__labtoolsTestHooks`, using condition-polling (no fixed sleeps). Covers shell/hub, plate binder, per-tool workflows, apply→serialize round-trips, parsers (authoritative regenerable snapshots in `tests/snapshots/`), the real IndexedDB workbench, and per-producer live-serialize → `validateWorkbenchType` validation. Runs in CI on every PR and push to `dev`. If every test fails at browser launch, puppeteer's Chrome download is broken: run `npx puppeteer browsers install chrome` or set `PUPPETEER_EXECUTABLE_PATH` to a working Chrome.
- `npm test` — unit then e2e.
- After an intentional parser-output change, rebaseline snapshots with `npm run test:e2e:update` and commit them.
- Human visual-QA (right-side drawer animation, cross-tab visuals) lives on its own page: `python3 -m http.server 8000`, open `http://localhost:8000/tests/review.html`.
- `node scripts/screenshot.mjs <page> <out.png> [--width 390 --height 844] [--full]` — headless screenshot of a page for UI review.

### Test hooks convention

Tools register stable test hooks so the harness never reaches into globals:

```js
labtoolsRegisterTestHooks('tool-name', {
  serialize: serializeForWorkbench,   // output the tool's workbench payload
  apply: applyFromWorkbench,          // inject a workbench payload
  state: function () { return { ... }; }, // summary state for assertions
});
```

`labtoolsRegisterTestHooks` is provided by `assets/js/labtools-workbench.js`. Every tool with Workbench integration must register hooks; the harness fails loudly if hooks are missing.

## Commit & Pull Request Guidelines

Target the `dev` branch, not `main`. Use concise Conventional Commit-style subjects such as `feat(stain-timer): ...`, `fix(seeding-calc): ...`, or `docs(README): ...` when possible. Keep one concern per PR. Include a clear summary, linked issue when applicable, and screenshots for UI changes. If you add a new tool, follow the "Adding A New Tool" checklist in `CLAUDE.md`: registry entry, Workbench types, drawn icon, test hooks, unit and e2e tests, a `DESIGN-DELIVERY.md` decision, a tool-level `README.md`, top-level docs, and the issue-template tool lists.

## Security & Configuration Tips

Do not introduce build tooling or external dependencies without discussion. Keep the site portable for GitHub Pages and `file://` usage. Browser-saved sessions, presets, protocols, and logs use `localStorage` and IndexedDB; they stay local and do not rewrite checked-in config files. Storage keys follow `labtools:<tool-id>:<purpose>:v<n>`; a renamed key is migrated, not dropped. A key outside the `labtools` prefix must be listed in `LABTOOLS_EXTRA_STORAGE_KEYS`, and a new IndexedDB database in `LABTOOLS_DATABASES`, or the hub's "Clear all data" misses it. Use `labtoolsEscapeHtml` for HTML sinks and `labtoolsToCsv` / `labtoolsCsvCell` (D-18 formula-injection guard) for CSV exports.
