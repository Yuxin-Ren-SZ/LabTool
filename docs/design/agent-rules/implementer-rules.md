# LabTools v2 — Tool implementer rules (read fully before starting)

Written for the v2 build-out (D-19) and reused for later sub-agent work. Work
in the repo root on the feature branch the lead names (branched from `dev`).
Scratch root: any temp dir outside the repo (e.g. `$TMPDIR/labtools/`); references to `<scratch>` below mean that dir. Before-screens: render the pages from the commit your branch started from (e.g. in a temporary `git worktree`).

## Read first
1. `CLAUDE.md`
2. `docs/design/DESIGN-GUIDE.md` — the build contract, entirely.
3. `docs/design/DESIGN-DELIVERY.md` §1–5 and YOUR brief(s) in §6. The brief's
   "Problems" list summarizes the audit of your tool.
4. Shared foundation headers/JSDoc (these are DONE — use them, never
   reimplement): `assets/css/labtools.css` (skim the section list and the
   component sections you need), `assets/js/labtools-common.js`,
   `labtools-ui.js`, `labtools-registry.js`, `labtools-workbench.js`
   (`labtoolsWireWorkbench`), and `labtools-plate.js` / `labtools-chart.js` if
   your tool has plates/charts.
5. Your tool(s), fully, and every test that touches them
   (`grep -rn "<tool-id>" tests/`).
6. Foundation hand-off notes: `docs/design/agent-rules/foundation-notes.md`.

## Ownership
- Edit ONLY the files listed as yours in your task message. Other implementers
  are editing other tool folders in the same working tree at the same time.
- Never edit shared assets you do not own (`labtools.css`, `labtools-common/ui/
  registry/workbench/plate/chart/calc/types.js`, `tests/unit/helpers.mjs`,
  `tests/e2e/harness.mjs`, other tools, other docs). If you need a shared helper
  or CSS component that does not exist, implement it locally (tool-prefixed)
  and list it as a **promotion candidate** in your report.
- Never edit existing shared test files (`tests/e2e/transforms.test.mjs`,
  `live-validation.test.mjs`, `parsers.test.mjs`, `workbench.test.mjs`,
  existing `tests/unit/*.test.mjs`). Add NEW files only:
  `tests/unit/<tool>.test.mjs`, `tests/e2e/<tool>.test.mjs`. If an existing
  assertion must change because of a brief-sanctioned contract change, do not
  edit it — report it.
- `tests/snapshots/*` must not change. Never run `test:e2e:update`.
- No git state changes (no add/commit/checkout/stash/reset/clean/restore).
  The lead commits.

## Build standards (from the guide — the ones most often missed)
- Page anatomy §4 exactly: `lt-appbar` with `[data-lt-appbar-actions]`,
  `body[data-tool]`, `lt-main lt-main--<variant>`, `lt-page-header` with
  actions (Load, Save, then tool actions), layout variant from your brief.
- Standard `<head>` script order (§2.2). Tool code in `tool.js` at end of body;
  pure logic in `<id>-core.js` (no DOM; loadable in node:vm for unit tests).
- Types declared with ONE literal `labtoolsRegisterToolTypes('<id>', [...], [...])`
  call; Workbench via `labtoolsWireWorkbench({ tool: '<id>', ... })` keeping
  `#wb-save-btn` / `#wb-load-btn`. Test hooks via `labtoolsRegisterTestHooks`
  with the SAME shapes as today.
- No inline handlers, no `style=""` (except dynamic values), no hard-coded
  colors, no global restyling of `lt-` classes, no legacy classes (§5.11).
  Tool-only selectors use your tool prefix.
- Replace every duplicated helper with the shared one (escape, CSV build/parse,
  download/save, copy, number parsing, status, storage/autosave, decode,
  plate geometry/selection, ticks/export).
- Autosave + restore notice per your brief (§7.1). Dialogs instead of
  `prompt/confirm/alert` (§6.2). Dropzone for file import (§7.3).
- Exports: preserve existing column orders + file names; append new columns
  at the end; CSV via `labtoolsToCsv` (pass the tool's existing `eol` to keep
  byte-compatible output where it matters).
- Accessibility checklist §7.7. Works at 360 px and 1280 px.
- Keep scientific behaviour identical unless the brief says otherwise. When in
  doubt about science or a contract, preserve current behaviour and note it.

## Testing
- Unit: `npm run test:unit`
- E2E: `node --test --test-concurrency=1 tests/e2e/<files>` (if the browser
  fails to launch, set `PUPPETEER_EXECUTABLE_PATH` to a working Chrome)
  Run the existing specs that touch your tool (use `--test-name-pattern` to
  filter) plus your new spec. Every test touching your tool must pass. Ignore
  failures in other tools' tests caused by their in-progress work (but mention
  them).
- Screenshots: `node scripts/screenshot.mjs <path> <out.png> [--width 390 --height 844] [--full] [--setup file.js] [--eval js] [--print] [--clear-storage]`
  (same env var if needed). Save under `<scratch>/<your-group>/`. LOOK at them at 1280
  and 390 in key states: empty, realistic filled data, results, any dialog.
  Before-screens: `<scratch>/shots/before/<tool>.png`.
- Write setup snippets (JS files in your scratch dir) that put the page into
  realistic states — reviewers will reuse them.

## Final report (≤ 800 words, plain text)
1. What the user sees now (the redesign in a few bullets per tool).
2. Files changed / created.
3. Contract checklist from your brief: each item preserved / changed-with-reason.
4. Bugs fixed (from the brief's Problems + any found).
5. Promotion candidates (local helpers/components that should become shared).
6. Known gaps / deferred items.
7. Test results (counts per command).
8. Screenshot paths and setup-snippet paths for reviewers.
