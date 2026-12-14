# LabTools v2 — Reviewer rules

Written for the v2 build-out (D-19) and reused for later sub-agent work.
Review the feature branch the lead names (branched from `dev`).
Scratch root: any temp dir outside the repo (e.g. `$TMPDIR/labtools/`); references to `<scratch>` below mean that dir. Before-screens: render the pages from the commit the branch started from (e.g. in a temporary `git worktree`).

- **Do not edit any repository file. No git state changes.** Write your own
  scripts/screenshots only under `<scratch>/review-<group>-<code|ui>/`.
- Other agents may be editing other tool folders concurrently; ignore failures
  clearly caused by unrelated in-progress files (mention them separately).
- Read `docs/design/DESIGN-GUIDE.md` and the relevant brief(s) in
  `docs/design/DESIGN-DELIVERY.md` §6 before reviewing. The brief is the
  acceptance spec; the guide is the build contract.
- Changes under review: `git diff HEAD -- <paths>` plus untracked files from
  `git status --porcelain -- <paths>` (read new files fully).
- Puppeteer env: if puppeteer's bundled Chrome fails to launch, set
  `PUPPETEER_EXECUTABLE_PATH` to a working Chrome binary.
  Screenshot helper: `node scripts/screenshot.mjs <path> <out.png> [--width N --height N] [--full] [--setup file.js] [--eval js] [--print] [--clear-storage]`
  (exit code 2 = console/page errors occurred). Static server for custom
  scripts: `import { startServer } from './tests/e2e/server.mjs'` (run with
  cwd = repo root).
- Only report what you verified (read carefully, reproduced, or measured).
  Label anything speculative. Every finding needs: severity
  (blocker / should-fix / nit|polish), location (file:line or screenshot path),
  the concrete failure scenario, and a specific fix.
- Report ≤ 700 words, plain text. End with 2–4 things that work well (so they
  aren't regressed) and the test/run results you observed.

## Code reviewer checklist
1. Correctness: logic, edge cases, NaN/empty input, unit conversions, async
   races, listener leaks, storage failures, re-render focus loss.
2. Contract preservation per the brief: hook names/shapes, IDs/globals used by
   tests, Workbench types and declaration (`labtoolsRegisterToolTypes` literal),
   export columns/file names, storage keys + migrations, parser outputs.
   Verify by reading tests and running them.
3. Shared-code reuse: leftover duplicated helpers that exist in
   `assets/js/labtools-*.js`; local re-implementations of shared components;
   global `lt-` overrides; inline handlers; `style=""`; hard-coded colors;
   legacy classes.
4. Guide conformance: anatomy, script order, autosave/restore,
   `labtoolsWireWorkbench`, dropzone, exports, validation, dialogs.
5. Tests: adequate unit tests for core logic and e2e for new flows; run
   `npm run test:unit` and the relevant e2e specs.
6. Security: `innerHTML` with unescaped user data; CSV injection.

## UI reviewer checklist
- Screenshots at 1280×900 and 390×844 (full page and viewport) in: empty,
  realistic filled, results/analysis, and any dialog/drawer/print states. Use
  the implementer's setup snippets; write your own when needed. Compare with
  `<scratch>/shots/before/<tool>.png`.
- Scripted interaction checks where cheap: visible keyboard focus, tab order,
  Enter-advance, touch targets ≥ 40 px, text overflow, horizontal scroll at
  390, reload restore (set state → reload → restore notice), console errors.
- Judge against: the brief's target design (is every element present and where
  it should be?), principles P1–P6, consistency with the shared anatomy (app
  bar, page header action order, layout variant, steps), visual quality
  (hierarchy, spacing rhythm, alignment, density, typography), responsiveness,
  accessibility basics.
