# LabTools v2 refactor + redesign — Hand-off

> **Historical (completed).** Every group below was finished, reviewed and
> committed; the work merged into `dev` via PR #26 on 2026-12-12. This file
> records the hand-off as it stood on 2026-12-10 and does not describe the
> current tree. For what landed see [DESIGN-DELIVERY.md](DESIGN-DELIVERY.md)
> §9; for current repo rules see `CLAUDE.md`.

**For:** the next agent (or human) finishing this work.
**Branch:** `refactor/ui-redesign`. The base is `main` at `44f93b6`.
**Written:** 2026-12-10, after the original lead paused all workers. Most of
the work is uncommitted in the working tree, and that work is real, so read
§3 before touching anything.

---

## 1. Goal (from the user)

> Refactor the code and redesign the interface based on the actual needs users
> have. Log detailed design-delivery documentation of important decisions and
> assumptions. Use sub-agents. First get an overview and make a clear design
> guide and per-tool design that maximises shared code and patterns. After each
> sub-agent finishes, two other agents review its **code** and its **UI**
> separately.

## 2. Read these first, in this order

1. `CLAUDE.md`: repo rules. No build step, zero runtime deps, tools never
   import from each other.
2. `docs/design/DESIGN-GUIDE.md`: the build contract. It covers page anatomy,
   `lt-` components, shared JS APIs, patterns and the definition of done.
3. `docs/design/DESIGN-DELIVERY.md`: the decisions (D-01…D-20), assumptions
   (A-01…A-08), **per-tool briefs (§6)**, the bug list (§7) and the review log
   (§9).
4. `docs/design/agent-rules/`:
   - `implementer-rules.md`: what each tool implementer was told.
   - `reviewer-rules.md`: the code and UI reviewer checklists.
   - `foundation-notes.md`: gotchas for the shared modules.

## 3. Current state

### 3.1 Committed (reviewed)
| Commit | Content |
|---|---|
| `08dd289` | Design guide, delivery record, `scripts/screenshot.mjs` (headless screenshot tool for UI review) |
| `b7cca7f` | `tests/unit/types.test.mjs` now scans `tool.js` and `index.html` for the literal `labtoolsRegisterToolTypes(...)` |
| `aecbc2d` | **F2**: `assets/js/labtools-plate.js` and `labtools-chart.js`, plus tests. Both reviews passed and every finding was fixed. |

### 3.2 Uncommitted work in the tree
Each group below was implemented by one sub-agent and paused mid-task. None
of the seven tool groups has been reviewed yet. **Nothing below is committed.**

| Group | Owns | Where it stopped | Remaining |
|---|---|---|---|
| **F1** shell foundation | `assets/css/labtools.css`, `assets/js/labtools-common.js`, `labtools-ui.js`, `labtools-registry.js`, `labtools-workbench.js`, `index.html` (hub), `tests/unit/{common,ui-registry}.test.mjs`, `tests/unit/helpers.mjs`, `workbench-model.test.mjs`, `tests/e2e/{shell,hub}.test.mjs`, `tests/e2e/pages/kitchen-sink.html` | It had built everything and both reviews were done. It was in the **review-fix round**, had just finished `hub.test.mjs`, and was about to run the full suites. | Confirm every fix in the list below (§5.1) landed. Fix the `shell.test.mjs` dropzone test failure (§4). Run the suites. Commit F1. |
| **T1** Cell Count + Seeding | `tools/cell-count/**`, `tools/seeding-calc/**`, `assets/js/labtools-hemocytometer.js`, `assets/css/labtools-hemocytometer.css`, `docs/counting-modes.html`, `tests/unit/hemocytometer.test.mjs`, `tests/e2e/cell-seeding.test.mjs` | Writing the READMEs (implementation looked complete) | Finish the READMEs. Run the tests. Take screenshots. Write the report (see "Each group" below). Reviews. |
| **T2** Stain Timer + Drug Dosage | `tools/stain-timer/**`, `tools/drug-dosage/**`, `assets/js/labtools-rows.js`, `assets/css/labtools-rows.css`, `tests/unit/{rows,stain-timer}.test.mjs`, `tests/e2e/{stain-timer,drug-dosage}.test.mjs` | Writing `tools/stain-timer/tool.js`. `stain-core.js` and `labtools-rows.js/.css` exist. Drug Dosage is **not started**. | Finish stain-timer: `index.html` + `tool.js`. Do all of drug-dosage (brief §6.4; it must stay disabled for users). Tests and reviews. |
| **T3** Label tools | `tools/label-generator/**`, `tools/thermal-to-laser/**`, `assets/js/labtools-labelsheet.js`, `labtools-label-presets.js`, `assets/css/labtools-labelsheet.css`, `assets/vendor/**`, plus the **consumer lines only** in `labtools-types.js` and `labtools-registry.js` | Thermal→Laser is rewritten. It was writing the Label Generator markup. Vendor libraries are moved to `assets/vendor/`; the old copies are deleted. | Finish Label Generator. Update the `labtools-types.js` and `labtools-registry.js` consumer lists (D-12). Write `tests/unit/labelsheet.test.mjs` and `tests/e2e/labels.test.mjs` (**neither exists yet**). Delete the per-tool `preset-config.js` files once nothing references them. Reviews. |
| **T4** RT Calculator | `tools/rt-calc/**`, `tests/unit/rt-core.test.mjs`, `tests/e2e/rt-calc.test.mjs` | Writing the README. Existing rt-calc e2e tests passed earlier. | Finish the README. Run the tests. Take screenshots. Reviews. |
| **T5** BCA Assay | `tools/bca-assay/**`, `tests/unit/bca-core.test.mjs`, `tests/e2e/bca-assay.test.mjs` | Golden tests and `bca-core.js` exist. It was writing the main tool script. **The page is currently broken**: test hooks don't register, so the bca e2e tests time out. | Finish `tool.js` and `index.html`. Restore the literal `labtoolsRegisterToolTypes('bca-assay', ['conc-data'], ['plate-layout'])`. Make the snapshots pass unchanged. Write the e2e spec. Reviews. |
| **T6** qPCR Analysis | `tools/qpcr-analysis/**`, `tests/unit/qpcr-core.test.mjs`, `tests/unit/fixtures-qpcr/**`, `tests/e2e/qpcr-analysis.test.mjs` | Golden captures and `qpcr-core.js` exist. It was about to write the new `index.html`; the old `index.html` is still in place and working. | Build the 5-step UI (brief §6.8). The statistics are **frozen** (D-16): the golden tests must stay identical. Write the e2e spec. Reviews. |
| **T7** Microplate Planner | `tools/microplate-layout-planner/**`, `tests/unit/planner-core.test.mjs`, `tests/e2e/planner.test.mjs` | `planner-core.js`, `tool.css` and part of `tool.js` exist. It was building the inspector panels. **The page is currently broken**: hooks don't register. | Finish `tool.js` and `index.html`. Pass the `apply→serialize` identity tests. Write the e2e spec. Reviews. |

Several agents ran at the same time in one tree. For any file, check that
nothing half-written was left behind. Run `node --check` on the JS and render
the page.

## 4. Test status of the working tree (2026-12-10)

| Suite | Result | Cause |
|---|---|---|
| `npm run test:unit` | 228 pass / **2 fail** | `types.test.mjs`: bca-assay and the planner are mid-rewrite and currently have no literal `labtoolsRegisterToolTypes` call. Resolves when T5 and T7 finish. |
| `npm run test:e2e` | 73 pass / **10 fail** | The bca and planner pages fail to register hooks, so those tests time out. `workbench.test.mjs` uses the **planner page as its host**, so it fails too. One real F1 failure: `shell.test.mjs` "components: dropzone…" (cause not yet investigated). |

**Environment.** Puppeteer's bundled Chrome is broken on this machine.
Always run e2e and screenshots with:

```bash
export PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

Useful commands:
- `npm run test:unit`
- `npm run test:e2e`
- `node --test --test-concurrency=1 --test-name-pattern "<x>" tests/e2e/*.test.mjs`
- `node scripts/screenshot.mjs <path> <out.png> [--width 390 --height 844] [--full] [--setup f.js] [--eval js] [--print]`

To get v1 before-screens, check out `44f93b6` into a temporary worktree and
run the screenshot script there.

## 5. Process to follow (what the user asked for)

For **each group**, in this order:
1. **Finish implementation.**
   - Follow `agent-rules/implementer-rules.md`, `DESIGN-GUIDE.md` §8 (definition of done), and the group's brief in `DESIGN-DELIVERY.md` §6.
   - The implementer ends with a report: what the user sees, files, the contract checklist, bugs fixed, promotion candidates, gaps, test counts, and screenshot and setup paths.
2. **Run two independent reviewers**, each a separate sub-agent that edits no files:
   - **Code reviewer:** `agent-rules/reviewer-rules.md`, code checklist.
   - **UI reviewer:** the same file, UI checklist. Screenshots at 1280×900 and 390×844 in the empty, filled, results and dialog states, compared against the v1 before-screens.
3. **Send both reports back** to an implementer to fix. The lead decides any disputed point and records it in the delivery doc.
4. **Verify and commit.** The lead runs the unit tests and the relevant e2e tests, then commits only that group's files with a Conventional Commit message ending in `Co-Authored-By: …`.
5. **Log it** in `DESIGN-DELIVERY.md` §9 (the review log; F2 is the template).

Groups can run in parallel because their files don't overlap. When more than
about 4 agents ran at once, the 5-hour usage limit kept interrupting them.
**Run 3–4 at a time.**

### 5.1 F1 review-fix list (verify each item landed)
**Code review**
- **C1.** Prompt and confirm dialogs don't close on a backdrop click. The picker ignores backdrop clicks within 400 ms or when `detail > 1` (double-click bug).
- **C2.** `labtoolsEnterAdvances` doesn't swallow Enter inside dialogs.
- **C3.** `labtoolsParseCsv` auto-delimiter scores the first ~10 non-blank lines, with a test on `tests/fixtures/bca-raw.txt`.
- **C4.** A Workbench duplicate means same name **and** same type. Cancel on replace returns to the name dialog.
- **C5.** `tests/e2e/shell.test.mjs` and `hub.test.mjs` exist.
- **Code nits:**
  - print rule on `.lt-card` only
  - `labtoolsParseNumber("1,5.5")` returns NaN (document the rules)
  - the CSV guard exempts a lone `-` or `+`
  - workbench `onChange` notifies same-tab listeners consistently

**UI review**
- **U1.** Label Generator legacy regression: svg `flex-shrink:0`, plus `white-space:normal` in the compat `.lt-btn`.
- **U2.** `--text-muted` darkened to ≥4.5:1 on `--bg` and `--surface`. Excluded rows use muted text plus a strike-through.
- **U3.** Touch sizes under `pointer:coarse`.
- **U4.** Inline "Deleted · Undo" row and Ctrl/Cmd+Z in the drawer.
- **U5.** `.lt-segmented { align-self: flex-start }`.
- **U6.** `.lt-table-wrap--scroll` for sticky headers.
- **U7.** Hub workflows:
  - a grid at ≥600 px
  - a collapsed `<details>` after All tools at <600 px
  - "Protein quant" replaced with "Plan plate → BCA"
- **UI nits:**
  - separator hidden <600 px
  - result-dock margins
  - table-input alignment
  - skip-link shadow only on focus
  - Workbench label at ≥480 px
  - Export and Clear disabled when the Workbench is empty
  - ↵ hint hidden on coarse pointers
  - picker type badge hidden when only one type is accepted

## 6. Integration (after all groups are committed)

1. **Legacy CSS removal (D-20).**
   - Delete the "LEGACY" section and the 21a compat block of `labtools.css` once `grep` shows no references: `.card`, `.btn-reset`, `.lt-nav`, `.lt-page-body`, `.lt-tool-title`, `.step-*`, `.mode-*`, `.count-*`, `.group-block`, `.params-row`, `.result-box`/`.r-*`, `.action-row`, and `.lg-workspace`/`.lg-bottom-bar` compat.
   - Consider merging `labtools-hemocytometer.css`, `labtools-rows.css` and `labtools-labelsheet.css` into `labtools.css`, or keep them and document them in the guide §2.1.
2. **Promotion candidates.** Collect them from each implementer report and promote the genuinely shared ones into `assets/`.
3. **CI** (`.github/workflows/test.yml`). Update the `node --check` list to cover every `assets/js/*.js` and every `tools/*/tool.js` and `*-core.js`.
4. **Docs.**
   - Update `README.md`, `CLAUDE.md` and `AGENTS.md`. All three list only 6–7 of the 10 tools and none of the v2 files.
   - Update `CONTRIBUTING.md`, the issue-template tool lists, `tests/review.html` (the drawer is now on the right, opened from the app bar), and `TODO.md`.
5. **Full verification.**
   - `npm test` is green, and `node scripts/gen-fixtures.mjs --check` passes.
   - Take screenshots of every tool at 1280 and 390.
6. **Finish `DESIGN-DELIVERY.md`.** Complete §7 (bug status), §9 (review log per group) and §10 (deferred items and follow-ups). Known follow-ups:
   - re-enabling Drug Dosage (an owner safety decision)
   - Drug Dosage volume-from-stock
   - the qPCR statistical issues in D-16 (a paired t-test, a sample split across plates, Pfaffl mean vs per-replicate)
   - dark mode
   - a shared plate renderer
7. Open a PR. Per `AGENTS.md`, PRs target `dev`; confirm with the user first.

## 7. Key decisions a finisher must not undo without asking the user

- **D-15.** ~~Drug Dosage stays **disabled for users**.~~ Superseded by **D-22** (owner, 2026-12-13): the tool is live, with strict/regular modes, overrides with reasons, locked protocols and a 2-hour responsibility acknowledgement.
- **D-16.** qPCR statistics are frozen. The only changes allowed are opt-in well exclusion and the fractional-efficiency guard.
- **D-17.** The following stay as they are, or are extended additively only:
  - Workbench schemas and test hooks
  - test-referenced IDs and globals
  - export columns and file names
  - parser snapshots
  - storage keys (migrate if renamed)
- **D-12.** The label tools stay two pages that share modules. Label Generator consumes `sample-list` and `plate-layout`; Thermal→Laser consumes nothing.
- **D-08.** The Workbench drawer sits on the right and opens from the app-bar button. The `<body>` is not re-parented.
