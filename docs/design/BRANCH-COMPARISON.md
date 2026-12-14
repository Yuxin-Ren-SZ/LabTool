# `dev` vs `refactor/ui-redesign` — comparison for PR #26

> **Historical.** Option A was taken: PR #26 merged into `dev` on 2026-12-12
> (D-21), and `dev` now carries v2. As of 2026-12-14 `release`, and so
> GitHub Pages, still serves the August shared-layer build (PR #25) until the
> owner publishes. The branch table in §7 is a dated snapshot.

Date: 2026-12-11. Purpose: decide how `refactor/ui-redesign` (PR #26, this
redesign) should land, given that `dev` already carries a different v2
refactor that is live on GitHub Pages.

## 1. How the branches diverged

```
main 44f93b6 ──┬── refactor/ui-redesign (PR #26, Dec 2026, 13 commits)
               │
               └── dev ea2e55e (+47 commits, Aug 2026)
                     = feat/tool-workflows (artifact layer, qPCR Plate Planner)
                     + feat/shared-layer-v2 (PR #24) → released via PR #25
```

- `main` was never updated after PR #23, so it predates **both** efforts.
  This redesign started from `main` and has never seen the `dev` work.
- `dev` is what users have today (`release` ← `dev`, PR #25, 2026-08-13).
- The two efforts solved the same audit (dev's `docs/architecture-v2-plan.md`
  and our `DESIGN-DELIVERY.md` §7 list mostly the same bugs) in different ways.

## 2. What each refactor is

| | `dev` (shared-layer v2, PR #24) | `refactor/ui-redesign` (PR #26) |
|---|---|---|
| Focus | **Plumbing**: data model, storage, workflow, runtime | **User-facing redesign** + shared UI/domain components |
| Tool UI | Largely unchanged v1 pages (tool line counts within ±10 % of `main`), inline `<style>`/`<script>`, artifact control bar with inline styles | Every page rebuilt on v2 anatomy (app bar, steps, split/workspace layouts, result hero, right drawer), `tool.js` + `*-core.js` split |
| Shared JS | 14 files, ~5.5k lines: `contracts`, `store` (injectable IndexedDB + migrations), `workflow` (chain graph, sessions), `runtime` (manifest boot, load-order self-check), `artifact` + `artifact-ui`, `counting`, `hub`/`hub-config`, `laser-presets` | 12 files, ~9.6k lines: `common`, `ui` (tabs/steps/segmented/dropzone/dialogs/toast/restore), `registry`, `workbench`, `plate` (6–1536 selection binder), `chart`, `hemocytometer`, `rows`, `labelsheet`, `label-presets` |
| Tool declaration | `tools/<id>/manifest.js` + `labtools.runtime.boot` | literal `labtoolsRegisterToolTypes` + `labtoolsWireWorkbench` |
| Workbench DB | `labtools-workbench` **version 2** (`items` + new `records` store) | `labtools-workbench` **version 1** (`items` only) |
| Cross-tool hand-off | `?wbLoad` / `?wbSession` deep links, "Send to qPCR →", "Open in Layout Planner →", resumable sessions (`labtools:sessions:v1`) | Workbench drawer Load/Save; one URL hand-off (Cell Count → "Plan seeding →"); hub "Workflows" strip |
| Full-state save | Artifact envelope per tool: Save / Export CSV / Import / Load whole tool state | Per-tool autosave + restore notice (`labtools:<id>:session:v1`); Workbench holds typed results only |
| Tools | 11 (includes **qPCR Plate Planner**) | 10 |
| Drug Dosage | **Live** on hub, re-enabled with a max-dose cap | **Paused** (D-15); `?review=1` local preview only |
| Tests | 15 unit files, 10 e2e files | 272 unit / 120 e2e tests, all passing |

## 3. Things that would break if PR #26 simply replaced `dev`

1. **Workbench stops opening for every existing user (blocker).** Anyone who
   used the live site has `labtools-workbench` at version 2. Our
   `indexedDB.open('labtools-workbench', 1)` then fails with `VersionError`,
   so the drawer, Load and Save are dead for exactly the people with saved
   data. Fix is small: open at version 2 (or higher), create `items` only if
   missing, leave `records` alone. Their data lives in `items`, so nothing is
   lost.
2. **qPCR Plate Planner disappears.** A live tool (factor combinations →
   reference-anchored, duplicate-well, NTC multi-plate qPCR layout; produces
   `plate-layout`, consumes `sample-list`). Users' bookmarks would 404.
3. **Drug Dosage goes from live to paused.** Our D-15 decision vs dev's
   re-enable. One of them has to be chosen deliberately; this is a safety call.
4. **Saved `artifact` entries become unreadable.** `dev` stores whole-tool
   snapshots as Workbench type `artifact`; our `labtools-types.js` has no
   `artifact` type. They should at least show in the drawer (or be exportable)
   rather than be silently hidden.
5. **Deep links stop working.** `?wbLoad=` / `?wbSession=` URLs and the
   "Send to qPCR →" / "Open in Layout Planner →" buttons have no equivalent.
   Low impact (links are transient), but the one-click chain is a real
   convenience our design only partly replaces.

Storage keys otherwise line up: Drug Dosage keys are identical, Thermal →
Laser user presets are migrated (D-12), and the Label Generator template key
`labtools.labelGenerator.template.v1` is still read.

## 4. What `dev` has that is not worth porting

- Manifest/runtime boot, contracts v2, `records` store, sessions, artifact
  envelopes: these overlap with our registry + types + Workbench and would
  reintroduce the dual data model both audits flagged. Our design chose typed
  Workbench results + per-tool autosave instead (DESIGN-DELIVERY D-05 autosave, D-07 standard wiring, D-17 contract freeze).
- `design_handoff_label_generator/` (a React mock of a single-screen Label
  Generator) and `.hermes/plans/`: design inputs, not shipped code. Worth a
  look when reviewing our Label Generator, nothing to merge.

## 5. Options

| Option | What happens | Cost | Risk |
|---|---|---|---|
| **A. Merge `dev` into this branch, ours wins, port the gaps** (recommended) | Resolve conflicts in favour of the redesign; add §3 fixes 1, 2, 4 (and 5 as "next step" links if wanted); decide Drug Dosage; PR #26 then merges cleanly into `dev` and can ship to `release` | Medium: DB-version fix + `artifact` read path are small; porting qPCR Plate Planner onto v2 anatomy + `labtools-plate.js` is one tool group (implement → code + UI review) | Low once §3.1 is fixed and covered by an e2e test that seeds a v2 DB |
| B. Retarget PR #26 to `main` | Clean merge, no conflicts | None now | `main`, `dev` and live drift apart; the §3 breakages still hit users when it eventually ships, so the work is only deferred |
| C. Keep `dev`, port our UI onto its shared layer | Rebuild 10 redesigned pages on manifest/runtime/artifact | Large — essentially redo T1–T7 wiring | High; throws away reviewed work |

## 6. Recommended plan for option A

1. `git merge origin/dev` into `refactor/ui-redesign`; take ours for all
   overlapping files; delete dev-only shared modules no longer referenced
   (`contracts`, `store`, `workflow`, `runtime`, `artifact*`, `counting`,
   `hub*`, `laser-presets`) and their tests.
2. Workbench: open DB at version 2, tolerate the `records` store; e2e test that
   pre-seeds a v2 database with `items` and checks the drawer lists them.
3. Add a read-only `artifact` type (shown in the drawer, exportable, not
   loadable) so dev-era snapshots are not hidden.
4. Port qPCR Plate Planner as a new group (T8) on v2 anatomy, reusing
   `labtools-plate.js`; produces `plate-layout`, consumes `sample-list`;
   registry, hub workflow ("Gene × sample plates → qPCR"), tests, docs.
   Run the usual code + UI review.
5. Drug Dosage: apply the decision (keep paused, or adopt dev's re-enable on
   top of our refactor, which already has the max-dose block).
6. Optional: "Next step →" links for the main chains, using the Workbench
   instead of `?wbLoad`.
7. Record the merge as a decision in `DESIGN-DELIVERY.md` (§5, new D-21),
   re-run all suites, push; PR #26 should then show as mergeable and CI runs.

## 7. Decision and branch cleanup (2026-12-11)

Owner decision: this redesign is LabTools v2; older branches are removed
gradually (recorded as DESIGN-DELIVERY D-21). Option A is in progress:
`origin/dev` is merged into this branch with `-s ours`, the Workbench
database fix and the `artifact` display type are committed, and qPCR Plate
Planner is being ported (§6.10). Drug Dosage stays paused (D-15).

GitHub Pages serves `release` (checked via the Pages API), not `dev`;
`CLAUDE.md` and `README.md` are corrected.

Remote branches, checked against this branch on 2026-12-11. Deleting a
remote branch is only done after the owner confirms each step.

| Branch | Last commit | State vs this branch | Proposed step |
|---|---|---|---|
| ~~`doc`~~ | 2026-05-03 | fully merged | deleted 2026-12-13 |
| ~~`tool/2D-Code-Generator`~~ | 2026-05-16 | fully merged | deleted 2026-12-13 |
| ~~`tool/dosage-calculator`~~ | 2026-04-19 | fully merged | deleted 2026-12-13 |
| ~~`tool/microwellplate_generator`~~ | 2026-05-05 | fully merged | deleted 2026-12-13 |
| ~~`tool/thermal2laser`~~ | 2026-04-18 | fully merged | deleted 2026-12-13 |
| ~~`feat/shared-layer-v2`~~ | 2026-08-13 | fully merged (PR #24) | deleted 2026-12-13 |
| `design/claude-redesign` | 2026-06-22 | 3 unmerged commits: an earlier redesign draft + dark mode for the label tools | superseded by this redesign; delete after owner glance |
| `UI/DarkMode` | 2026-04-27 | 2 unmerged commits: dark-mode sync across pages | v2 has no dark mode yet; keep until dark mode is planned on v2 tokens, then delete |
| `codex/add-qpcr-workflow` | 2026-05-11 | open PR #20: a separate "RT-qPCR workflow" tool on v1 anatomy | close PR #20; if the tool is still wanted, rebuild on v2 like T8 |
| `feat/desktop-app` | 2026-08-13 | 4 unmerged commits: Electron shell, packaging, CI matrix | separate initiative, not superseded; rebase onto v2 after PR #26 lands, or archive |
| `main` | 2026-12-13 | fast-forwarded to this branch (owner decision) | carries v2 now |
| `dev`, `release` | 2026-08-13 | live line; `release` still serves the shared-layer v2 | keep; owner: do not update `release` yet. PR #26 → `dev` stays open |
