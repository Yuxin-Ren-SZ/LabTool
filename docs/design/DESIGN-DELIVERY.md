# LabTools v2 — Design Delivery Record

Started 2026-12-07 on `refactor/ui-redesign`; merged into `dev` by PR #26
(2026-12-12). Since then this file is the running decision log: later work
adds decisions to §5 (D-21 onward), briefs to §6, review-log entries to §9
and follow-ups to §10.

This document records **why** the v2 refactor and redesign look the way they
do. It covers the method, the users and assumptions, every significant
decision with its alternatives, the per-tool design briefs that the
implementers built against, and the review log. The build contract itself
(components, APIs, patterns) is in [DESIGN-GUIDE.md](DESIGN-GUIDE.md).

---

## 1. Scope

**In scope:** all 10 tools, the hub, the shared CSS/JS, the Workbench drawer,
tests, and docs.

- Code refactor: one implementation per helper, shared modules, tool code split
  out of HTML, and bugs fixed.
- Interface redesign: a consistent page anatomy, each tool restructured around
  its real bench workflow, and bench ergonomics.

**Out of scope:** new tools, new instrument parsers, dark mode, accounts/sync,
and statistical method changes in qPCR (see D-16). Re-enabling Drug Dosage for
end users is also out of scope (see D-15).

## 2. Method

1. **Audit.** Six read-only audits covered every tool and the shared shell.
   Each audit reported the real workflow, bench pain points, duplicated code,
   bugs, and the contract surface that tests and other tools depend on.
   Baseline: 47 unit and 24 e2e tests green. Screenshots of every page were
   taken before the change.
2. **Design.** The lead wrote the design system ([DESIGN-GUIDE.md](DESIGN-GUIDE.md))
   and the per-tool briefs (§6) before any implementation started. The goal was
   that all tools reuse the same shared modules and patterns.
3. **Foundation first.** The shared CSS/JS, registry, hub and drawer were built
   and reviewed before the tool work began.
4. **Per-tool implementation.** One implementer per tool group worked in its own
   folders, against its brief.
5. **Dual review.** After each implementer finished, two independent reviewers
   ran. A **code** reviewer checked correctness, contracts, shared-code reuse and
   tests. A **UI** reviewer checked screenshots at 1280 px and 390 px against the
   guide and brief. Findings went back to the implementer for fixes. The lead
   then verified the tests and committed.
6. **Integration.** The lead removed legacy CSS, updated docs and CI, ran the
   full suites, and completed the review log (§9).

## 3. Users, contexts and assumptions

### 3.1 Personas

| Persona | Where / device | Tools | What matters |
|---|---|---|---|
| **Bench scientist**: counting, seeding, staining, dosing, setting up RT | At the hood or bench. Gloves. Lab PC, tablet, or phone propped up | Cell Count, Seeding, Stain Timer, RT Calc, Drug Dosage | Fast entry. A big readable answer. Never losing state. A printable sheet to pipette from |
| **Desk analyst**: after an instrument run | Laptop or desktop | qPCR Analysis, BCA Assay | Import, then QC, then results. Exclude bad wells. Figures and exports for Prism/Excel and lab meetings |
| **Prep planner**: before an experiment | Desktop, printing | Microplate Planner, Label Generator, Thermal→Laser | Fast layout. Reuse partial label sheets. Legible printouts. Hand-off to the analysis tools |

### 3.2 Assumptions

| ID | Assumption | Consequence |
|---|---|---|
| A-01 | Main browsers are current Chrome, Edge, Safari and Firefox. Tablets at the bench are common; phones are secondary. | We can use `<dialog>`, `inert`, Pointer Events, ResizeObserver and `:focus-visible` without polyfills. |
| A-02 | One user, data stays in their browser, no accounts. | `localStorage` and IndexedDB are acceptable persistence. Users are told where data lives. |
| A-03 | Pages must keep working from `file://` and on GitHub Pages. | Plain scripts with globals, no ES modules, no build step. Features degrade gracefully when the File System Access API or Notifications are missing. |
| A-04 | Instrument formats stay the same: Agilent AriaMx/Mx, SoftMax Pro text, NanoDrop TSV. | Parsers are moved, not rewritten. Snapshots lock their output. |
| A-05 | Only scientific defaults that already exist are shipped: LunaScript kits, Pierce/Basic BCA standards, hemocytometer modes. | No invented protocols. Stain Timer's built-in staining protocols (D-23) are taken from published sources, cited per protocol, and editable. |
| A-06 | Vessel presets in the seeding planner use typical manufacturer growth areas and working volumes. They are labelled "typical — edit to match your vessel". | This is the one new set of defaults (D-14). Values are listed in the tool README. |
| A-07 | Accessibility target is WCAG 2.1 AA for shared components: keyboard, focus, contrast and labels. Complex canvases get keyboard selection and labels on a best-effort basis. | Shared components carry ARIA and focus handling, so tools inherit it. |
| A-08 | No telemetry. The "recent tools" list lives in `localStorage` only. | — |

## 4. Design principles

The principles are P1–P8 in [DESIGN-GUIDE.md §1](DESIGN-GUIDE.md#1-principles-apply-to-every-screen):

- Answer first
- Never lose work
- One anatomy
- Bench ergonomics
- Show the work, quietly
- Guardrails
- One implementation
- Contracts are sacred

Every decision below traces back to one of them.

## 5. Decisions

Each decision is listed as **Decision**, **Why**, **Alternatives considered**
and **Consequences**.

### D-01 Evolve the visual identity; do not rebrand
- **Decision.** Keep the neutral, Notion-like palette, typography and radii.
  Add a spacing scale, control heights, a focus ring, a data palette, layers
  and print rules.
- **Why.** Users already recognise the look. The problems were inconsistency
  and missing primitives, not the aesthetic.
- **Alternatives considered.** A new visual language, which was rejected as churn
  with no user benefit. Dark mode now, which was deferred: about 30 hard-coded
  colors in tools had to be removed first, and that work makes dark mode cheap later.
- **Consequences.** Tokens are complete enough to add dark mode as a follow-up.

### D-02 One page anatomy for every tool
- **Decision.**
  - Every page uses a sticky app bar (brand, tool name, tool menu, Workbench
    button), then a page header (title, one-line purpose, actions), then one of
    four layout variants: narrow, split, wide or workspace.
  - Workbench Load/Save and Reset always sit in the page header actions, in that
    order.
- **Why.** The audit found five different shells:
  - centered 600 px cards
  - wide cards
  - a full-screen app
  - a disabled page
  - Workbench buttons in four different places

  Users had to re-learn each tool.
- **Alternatives considered.** A per-tool free layout with shared atoms only,
  which was rejected because it repeats today's drift.
- **Consequences.** Tools differ only inside the layout region.

### D-03 Plain-script shared modules, vendor folder
- **Decision.**
  - New shared code lives in `assets/js/labtools-*.js` as globals.
  - Third-party libraries move to `assets/vendor/`, one copy each. `pdf-lib`
    was duplicated byte-for-byte in two tools.
- **Why.** Zero-dependency and `file://` support are hard rules (CLAUDE.md, A-03).
- **Alternatives considered.** ES modules, which break on `file://` in Chrome.
  A bundler, which the rules forbid.
- **Consequences.** We rely on a naming discipline (`labtools*`, `LABTOOLS_*`)
  instead of module scoping.

### D-04 Tool code layout: `index.html` + `tool.js` (+ `*-core.js`)
- **Decision.**
  - Tool JavaScript moves out of the HTML into `tool.js`.
  - Pure logic (parsers, math) goes into an optional `<id>-core.js` that loads in
    Node for unit tests.
  - No inline event handlers. Explicit `window.*` shims are kept only for
    existing test contracts.
- **Why.** HTML files of up to 2,983 lines mixed 800 lines of CSS with
  2,000 lines of script. CI could not `node --check` inline scripts, and core
  logic could not be unit-tested.
- **Alternatives considered.** Keeping inline scripts, which was rejected for
  testability.
- **Consequences.** CI syntax-checks every `tool.js` and core file.

### D-05 Autosave everywhere it is safe
- **Decision.**
  - Each tool autosaves its working state through `labtoolsAutosave` and shows
    a restore notice with "Start fresh".
  - Exceptions:
    - Raw instrument data that is large or binary is not stored. This covers
      Thermal→Laser source PDFs and qPCR raw runs.
    - qPCR keeps its unsaved-labels warning instead.
- **Why.**
  - "Lost everything on reload" appeared in 7 of 10 audits.
  - The original fear of stale state is handled by the visible restore notice.
- **Alternatives considered.**
  - Workbench-only saving, which is too much ceremony for a bench calculation.
  - Silent restore, which risks confusing users with stale values.
- **Consequences.**
  - New `localStorage` keys under the `labtools:<tool>:…:v1` convention.
  - Existing keys are kept, or migrated where renamed.

### D-06 Live results; no Calculate buttons for cheap math
- **Decision.** Results recompute on input. The only explicit actions are those
  that cost something (PDF generation) or commit something (Save entry, Run).
- **Why.** Seeding had live Step 1 and a manual "Calculate" in Step 2. The mixed
  model left stale answers on screen.
- **Consequences.** Validation must be live and gentle: no error is shown for an
  empty field until the user has interacted with it.

### D-07 Standard Workbench wiring
- **Decision.**
  - One helper, `labtoolsWireWorkbench`, implements Save and Load for every tool.
  - Save names the item in a dialog and confirms before overwriting a duplicate
    name.
  - Load is filtered to compatible types and confirms before replacing.
- **Why.**
  - The same `const label = prompt(); label = label.trim()` crash exists in
    cell-count, seeding-calc and stain-timer, so Save is broken in all three.
  - Each tool wrote its own flow.
- **Consequences.** Fixing the flow once fixes it everywhere. Test hooks stay
  separate and unchanged.

### D-08 Workbench drawer on the right, opened from the app bar
- **Decision.**
  - A labelled "Workbench (n)" button in the app bar opens the drawer on the
    right.
  - At ≥1280 px the drawer docks and reserves space. Below that it overlays,
    without a scrim.
  - The drawer no longer re-parents `<body>`.
  - Keyboard and screen-reader support is complete: Escape, focus return,
    `inert` when closed, a picker with focus trap.
  - Delete supports undo.
- **Why.** The old 38×80 px emoji tab on the left edge was undiscoverable. It
  overlapped tool inputs and broke page-width math in the planner by shifting
  the body. It was also not keyboard-accessible.
- **Alternatives considered.**
  - A left drawer with the button on the right, rejected because the two would
    be disconnected.
  - A modal drawer, rejected because PR #22 deliberately made it non-blocking.
- **Consequences.** Tools must size canvases from their container (ResizeObserver).

### D-09 Registry-driven hub
- **Decision.**
  - `labtools-registry.js` is the single list of tools: name, icon, category,
    summary, keywords, status, and produces/consumes.
  - The hub renders:
    - search with aliases, a `/` shortcut and Enter to open
    - "Recent" (tools visited)
    - workflow chains (Count → Seed, RNA → RT → qPCR, Plan plate → analyse)
    - compact category sections
    - a collapsed roadmap
  - The app bar tool menu uses the same registry.
  - A status badge appears only when a tool is not live.
- **Why.**
  - The hub, README and CLAUDE.md had drifted: CLAUDE.md lists 7 of 10 tools.
  - "Coming soon" cards took about 40% of the hub.
  - Every card said "Live", which tells the user nothing.
  - Drug Dosage was marked Live although it is disabled.
- **Consequences.** A unit test keeps the registry consistent with the folders
  and with `labtools-types.js`.

### D-10 Shared plate model and interaction; per-tool rendering
- **Decision.**
  - `labtools-plate.js` provides plate formats, well-ID utilities and a
    selection model.
  - It also provides one pointer and keyboard selection binder, with touch,
    rectangle, row/column headers, arrows and Ctrl+A.
  - The planner, BCA and qPCR keep their own renderers (DOM grid, OD heatmap,
    SVG with Cq colours).
- **Why.**
  - Three tools reimplemented selection, and each version had different gaps:
    BCA was mouse-only, the planner had no keyboard support, and qPCR rebuilt
    the whole SVG on every move.
  - The renderers draw genuinely different content. Forcing one renderer was
    the riskiest possible change for the least benefit.
- **Alternatives considered.** A full shared `LabPlate` renderer, deferred. It
  becomes viable once all three use the shared model.
- **Consequences.** All three tools now support touch-drag and keyboard selection.

### D-11 Minimal shared chart helpers
- **Decision.**
  - `labtools-chart.js` provides nice ticks, linear and log scales, a palette,
    and SVG→string/SVG/PNG export that resolves CSS variables.
  - Chart drawing stays in each tool.
- **Why.**
  - `niceTicks` and the export code were duplicated.
  - qPCR's export used a hand-copied token map that had already drifted from
    the CSS.
- **Consequences.** BCA and qPCR figures gain SVG export, which Prism and
  Illustrator users need.

### D-12 Label tools stay two pages but share everything sheet-related
- **Decision.**
  - Label Generator (designs labels from CSV) and Thermal→Laser (re-flows
    existing PDFs) stay separate tools.
  - The hub shows them side by side under "Plates & labels" with cross-links.
  - They share one preset catalog, sheet geometry, placement plan, preview,
    "used cells" memory and alignment test page, all through
    `labtools-labelsheet.js` and `labtools-label-presets.js`.
  - Label Generator gains Workbench input: `sample-list` and `plate-layout`
    become label rows.
  - Thermal→Laser drops its `plate-layout` consumer. It only appended text to
    preset notes and had no effect on output.
- **Why.**
  - The inputs, outputs and frequency of use differ, so merging would bloat one
    page.
  - The duplication was real: three copies of the preset table, two placement
    state machines with different semantics, and Label Generator importing
    Thermal→Laser's files and reading its `localStorage`, which breaks the
    tool-independence rule.
- **Consequences.**
  - `labtools-types.js` consumer lists change. The registry and unit test are
    updated to match.
  - User presets migrate from `labtools:thermal-to-laser:user-presets:v1` to
    `labtools:label-presets:user:v1`. The old key is still read.

### D-13 Shared hemocytometer component; two tools with a hand-off
- **Decision.**
  - `labtools-hemocytometer.js` renders the counting UI and computes results
    for both Cell Count and Seeding.
  - Cell Count stays the quick tool. Its "Plan seeding →" action opens Seeding
    prefilled through URL parameters.
- **Why.**
  - About 250 lines were hand-copied under a "⟳ SYNC" comment and had already
    drifted.
  - Many counts are for passaging only, so a forced two-step flow would slow
    the common case.
- **Alternatives considered.** Merging into one tool, rejected because it slows
  the most frequent task.
- **Consequences.** IDs and globals that the tests rely on (`#live1`, `#dead1`,
  `#df`, `selectMode`, `calculate`) are preserved in Cell Count.

### D-14 Seeding planner built around vessels and wells
- **Decision.**
  - Step 2 becomes a seeding plan.
  - The user picks a vessel preset (typical area and volume, editable), the
    number of wells or vessels, and the target as cells per well, cells/mL or
    cells/cm². Overage defaults to 10%.
  - The tool outputs a "pipette this" callout: cell suspension volume plus
    medium volume, and the volume to dispense per well.
  - The classic C₁V₁ solver remains as a "Custom dilution" tab, and it is live.
- **Why.**
  - The old Step 2 made users compute total volume by hand, then solve for an
    empty field.
  - Plate math is the actual bench task.
- **Consequences.**
  - The `seeding-plan` payload keeps every existing field (`c1`, `c2`, `v1`,
    `v2` strings, `stockConc`, `unit`, `step1TotalVolML`).
  - It adds optional plan fields, which the schema allows.

### D-15 Drug Dosage stays disabled for users; refactored and guard-railed
> **Superseded by D-22 (owner, 2026-12-13).** Kept for the record.

- **Decision.**
  - The page keeps showing a clear "Paused for safety review" state to end
    users. The hub card says Paused.
  - The code is refactored onto the v2 shell and shared helpers.
  - Two integrity bugs are fixed: draft-vs-saved logging and CSV injection.
  - Guardrails are added:
    - actual amounts above max are blocked
    - large deviation from the planned amount warns
    - min/exact/max ordering is enforced
  - Maintainers can review the UI only on `localhost` or `file://`, with
    `?review=1`. The preview carries a persistent "Not for dosing" banner.
- **Why.**
  - The tool was intentionally disabled pending a maximum-dose safety cap
    (TODO.md).
  - Re-enabling an animal-dosing calculator is a safety decision for the owner,
    not a refactor side effect.
  - Before this change the full UI was only hidden by CSS, while the hub and
    README called it Live.
- **Alternatives considered.**
  - Re-enable with guardrails, rejected because it is not ours to decide.
  - Leave the code untouched, rejected because it would rot and stay
    inconsistent with the shell.
- **Consequences.**
  - Re-enabling is a follow-up for the owner (§10).
  - Volume-from-stock is deferred so the safety-review scope stays small.

### D-16 qPCR statistics are frozen
- **Decision.**
  - No change to Cq, ΔCq/ΔΔCq, t-test, Holm, inter-plate or standard-curve
    computations. Two exceptions:
    - **Opt-in well exclusion.** It changes results only when the user excludes
      wells.
    - **A fractional-efficiency guard.** An exported efficiency of 0.95 was
      read as 0.95%, which made fold changes wildly wrong.
  - Known method issues are documented, not changed:
    - the "paired" toggle runs an unpaired test
    - a sample split across plates uses one plate for ΔCq
    - the efficiency-corrected mean fold is computed differently from the
      per-replicate fold
- **Why.** Users have analyses and Prism templates built on these numbers.
  Method changes need the owner's scientific review and golden-value tests.
- **Consequences.**
  - Golden-value unit tests lock the current outputs before code is moved into
    `qpcr-core.js`.
  - The "paired" toggle is relabelled to say what it actually does.

### D-17 Contract freeze
- **Decision.** The following are preserved byte-for-byte or extended
  additively only:
  - Workbench payload schemas
  - test hook names and shapes
  - element IDs and globals used by tests
  - export column orders and file names
  - parser outputs (snapshots)
  - `localStorage` keys
- **Exceptions.** Each one is listed in the tool brief, with a migration where
  one is needed.
- **Why.** Other tools, saved user data and spreadsheets depend on these.

### D-18 CSV formula-injection guard for text only
- **Decision.** The shared CSV writer prefixes `'` to *non-numeric* strings that
  start with `= + - @`, a tab or a CR. Numbers and numeric strings such as
  `-1.23` are untouched.
- **Why.** Sample and drug names are user input and open in Excel. A naive guard
  would corrupt negative ΔCq values.

### D-19 Process: lead-designed, dual-reviewed
- **Decision.**
  - The lead designs, and implementers work one tool group each.
  - Two independent reviewers run per group: code and UI.
  - Fixes loop back to the original implementer, who keeps the context.
  - Implementers never edit shared files they don't own and never commit. The
    lead commits per group after verification.
- **Why.** The user asked for it, and it keeps parallel work conflict-free.

### D-20 Legacy CSS removed after migration
- **Decision.** Tool-specific classes that had leaked into the shared sheet
  (`.mode-*`, `.count-*`, `.result-box`, `.step-*`) and legacy aliases
  (`.card`, `.btn-reset`, `.lt-nav`) are removed once no page references them.
  Hemocytometer styles move into the component's CSS section.
- **Why.** The shared sheet must describe the system, not one tool's history.

### D-21 This redesign is LabTools v2; `dev`'s shared-layer v2 is retired
- **Context.** `dev` already carried a parallel v2 (PR #24, live via
  `release` since 2026-08-13) that rebuilt storage, contracts, sessions and a
  manifest runtime but left the tool pages close to v1. This branch started
  from `main` and never saw it. Full comparison:
  [BRANCH-COMPARISON.md](BRANCH-COMPARISON.md).
- **Decision (owner, 2026-12-11).** This redesign is v2. `origin/dev` is
  merged with `-s ours` (its history recorded, its tree not taken); older
  branches are removed gradually. What users of the live site would otherwise
  lose is ported:
  - Workbench opens IndexedDB at **version 2** (the live site's version) and
    falls back to the current version on `VersionError`; `items` stays the
    only store read, `records` is created but unused.
  - A display-only `artifact` type keeps that site's whole-tool snapshots
    visible, renamable and exportable. No tool produces or loads it.
  - **qPCR Plate Planner** is rebuilt on v2 anatomy (§6.10).
  - `?wbLoad=<id>` deep links are honoured by `labtoolsWireWorkbench`, so
    "Open in Layout Planner →" / "Send to qPCR →" keep working.
  - Drug Dosage stays **paused** (D-15) even though `dev` re-enabled it.
    *(Later superseded: D-22 makes it live.)*
- **Not ported.** Manifest runtime, contracts v2, `records` envelopes,
  sessions and artifact envelopes: they reintroduce the dual data model both
  audits flagged, and D-05/D-07/D-17 cover the same needs.

### D-22 Drug Dosage goes live as a hint tool with an audited log (replaces D-15)
- **Context.** The owner reviewed the paused tool (D-15) and decided its
  shape for release in a design interview on 2026-12-13. The pre-v2 tool was
  on the live site from the August 2026 release (PR #25), but the owner
  confirmed on 2026-12-14 that nobody used it, so no stored data or file
  format is carried over.
- **Decision (owner, 2026-12-13).**
  - **Live.** The pause, the `?review=1` preview and its banner are removed;
    the registry status is `live`.
  - **Responsibility.** LabTools ships no protocols. Amounts are hints; the
    user is fully responsible for the protocol and every amount given. A
    blocking acknowledgement appears when the tool is in its initial state (no
    protocol open, nothing being created) and no acknowledgement was given in
    the last **2 hours** (`labtools:drug-dosage:acknowledged:v1`, checked
    before any autosave restore and again after Start over). Step 2 carries a
    permanent warning.
  - **Modes, per protocol.** *Strict*: Range drugs need Min, Target and Max
    (Min = Max collapses to one amount; Target optional for estimated drugs);
    Exact drugs need the amount. *Regular*: only names are required; any bound
    that is filled is still enforced. Both modes check Min ≤ Target ≤ Max.
  - **Dose model.** Basis `fixed` · per body weight (g/kg) · per area
    (mm²/cm²/m², converted) · per custom quantity (free unit, no conversion);
    optional end-to-end tiers by age (d/wk/mo; 1 wk = 7 d, 1 mo = 30 d) or
    body weight; kind Range/Exact; measurement precise/estimated ("~1–2
    drops"). Free-form formulas are out of scope.
  - **Defaults** (grey until written in on save, export or Step 2): regular,
    ±10 %, per body weight, mg/g, mm², range, precise, drops when estimated,
    age tiers in days, body weight entered in g.
  - **Violations.** Range: below Min or above Max. Exact, precise: outside the
    protocol's ± tolerance (0 % allowed). Exact, estimated: not checked. Any
    violation turns Save entry into **Override & save…**, which lists the
    violations and requires a reason; the entry is highlighted in the log and
    the CSV carries `violation`, `override`, `override_reason`.
  - **Off-target warning (owner feedback, 2026-12-13).** Any precise drug
    with a Target that is not already in violation warns (amber, never
    blocks, no override) when the amount is more than ± tolerance from the
    Target, including Range drugs with no Min/Max. "Within limits" is shown
    only when a limit was actually checked; otherwise "No limits set".
  - **Library.** Protocols live in this browser, most recently used first.
    A protocol **locks** when the first entry is logged under it and stays
    locked (also after its entries are deleted). Locked protocols are
    read-only; **Edit as new copy** names the copy `<name> (YYYY-MM-DD HH:MM)`.
    Delete is always possible: each log entry keeps the protocol's content
    fingerprint and a deduplicated snapshot (`…:snapshots:v2`).
  - **Sharing.** New Workbench type `dose-protocol` (produced and consumed).
    A protocol file is a one-item Workbench export envelope
    (`dose-protocol-<name>.json`), so the drawer's Import reads it too.
    Opening a file or a Workbench item adds it to the library: identical
    content → nothing; changed content → a dated copy when the library copy is
    locked, otherwise a Replace confirm.
  - **Log.** One log for all protocols with a filter; "N not exported" count;
    Clear log and Delete protocol offer *Export CSV & continue* / *continue
    without export* / *Cancel*. CSV: UTF-8 with BOM, CRLF, one row per drug per
    animal, ISO 8601 timestamps with offset, bare numbers with units in their
    own columns, `true`/`false`, D-18 guard; 40 columns (tool README).
  - **Export folders (prototype, `labtools-export-dir.js`).** Optional. In
    Chromium the user picks a LabTools root (picker opens in Downloads) or a
    folder for this tool; files go to `drug-dosage/{protocols,logs}/`, logs
    never overwrite, identical protocol files are skipped. Elsewhere (or with
    no folder, refused permission, missing folder) files download flat as
    `LabTools__drug-dosage__logs__….csv`; `assets/scripts/labtools-sort.command`
    / `.ps1` file them into folders without overwriting.
  - **Shell.** v2 anatomy: Workbench Load/Save + Start over in the header,
    `lt-main--split`, two steps, sticky "This animal" aside, drug cards
    (collapsible, reorderable via `labtools-rows.js`), type-to-filter
    `<datalist>` fields for route and amount unit, `tool.css`. Closes #15.
  - **No compatibility.** The pre-v2 keys (`user-protocols:v1`,
    `operation-entries:v1`, `last-selected-protocol:v1`) are deleted on load
    without migration;
    `protocol-config.js` and the built-in/JS-snippet exports are removed.
- **Deferred.** The Demo button (a shared button for every tool, separate
  work; `TODO(demo)` marks the hook point), volume-from-stock, more CSV columns.

### D-23 Stain Timer ships built-in staining protocols and step notes (amends A-05)
- **Context.** A-05 kept the Stain Timer free of staining templates. The
  owner reviewed a researched list of common protocols on 2026-12-13 and asked
  for all of them, plus IF/ICC, PAS, Golgi-Cox and the other common special
  stains.
- **Decision (owner, 2026-12-13).**
  - **Built-ins.** 17 protocols in `tools/stain-timer/stain-protocols.js`
    (`STAIN_BUILTIN_PROTOCOLS`): H&E; Nissl (cresyl violet, thionin); myelin
    (Luxol fast blue + cresyl violet, Black-Gold II); Fluoro-Jade C; Masson's
    trichrome; PAS; Perls Prussian blue; Congo red; toluidine blue; Oil Red O;
    Sudan Black B; Bielschowsky silver; Golgi-Cox (impregnation and slide
    development); IF/ICC for cultured cells. Each has a stable `id` and a
    `source`; times are typical published values, with ranges in the notes.
    Temperatures that matter go in the solution name. Slots are left empty.
  - **Treated as regular protocols.** Each built-in is added to the saved
    library once per browser (`labtools:stain-timer:builtins:v1` records the
    ids offered). After that users load, edit, overwrite, rename or delete it
    like any saved protocol; a deleted built-in is not re-added. A saved
    protocol with the same name is never overwritten. **Restore built-ins (n)**
    re-adds the missing ones. The "Test run" demo stays the default.
  - **Step notes.** Steps gain an optional `note` (≤ 300 characters), shown
    under the solution on the run screen and in the step list. Additive
    contract changes (D-17): the `protocol` schema gets an optional `note`
    string, left out of payloads when empty, so existing items and the
    apply→serialize identity are unchanged; `stain-protocol.csv` appends a
    `Note` column; import accepts `Note`/`Notes`/`Comment`/`Instructions`.
    `stain-results.csv` is unchanged.
  - **Display.** Step durations from one hour read "16 h", from two days
    "13 d" (step list and Next strip only; exports unchanged).
- **Why.** Typing a 20-step protocol on a bench tablet is the main source of
  friction; published starting points that the user then adjusts are safer
  than retyping them. Notes carry the end points (differentiation, development)
  that a fixed timer can't.

### D-24 Thermal → Laser becomes one page; shared file selection (Select button, file list)
- **Context.** The owner reviewed Thermal → Laser on 2026-12-13: four steps
  (Source PDFs → Sheet → Placement → Export) took about six clicks for a
  typical run whose sheet is auto-detected; after a PDF loaded it was unclear
  where to click to pick again; the "Loaded N labels" alert sat against the
  "Choose from Downloads…" button, which duplicated the drop area. The design
  was settled in a design interview the same day.
- **Decision (owner, 2026-12-13).**
  - **One page.** No steps. Before any PDF: one large drop area (the whole
    page accepts dropped PDFs). After: a rail with **Thermal PDFs** (file list)
    and the **sheet card** (name, Auto-detected badge, label/grid/page,
    **Change sheet…**, **Alignment test page**), and a canvas with the size
    switcher (only with several sizes), a placement toolbar (summary, start
    cell, Clear used cells, Remember used cells) and the clickable sheet
    preview, scaled to the viewport height so a 16:10 laptop needs no
    scrolling; several sheets sit side by side and only the preview scrolls.
    Main width is `max(80vw, 1200px)`; narrow screens stack at full width.
    The no-scroll fit is a goal, not a hard constraint — revisit if it is too
    crowded on small laptops.
  - **Cell clicks (owner feedback, 2026-12-13; Label Generator too).**
    Setting the start cell is more common than skipping one, so a click now
    sets the start cell and Shift-click marks a cell used (the reverse of
    before). A **Click sets: Start cell | Used cell** control swaps them for
    touchscreens; the choice is shared by both label tools
    (`labtools:label-sheets:tap-mode:v1`). Shared helpers in
    `labtools-labelsheet.js`: `labtoolsSheetCellAction`,
    `labtoolsApplySheetCellClick`, `labtoolsSheetTapMode`,
    `labtoolsSheetTapModeControl`, `labtoolsSheetTapHelp`.
  - **Sheet dialog.** Search, the preset list, the custom-sheet editor and
    "Advanced: preset files" move into a dialog opened from the sheet card.
  - **No Generate step.** **Download PDF** builds and saves in one click;
    **Preview PDF** builds and shows the PDF in a dialog with Download. Both
    always build from the current settings. The on-page PDF iframe, the
    Generate button and the "Loaded N labels" success alert are removed
    (the alert area only shows reading/errors).
  - **File list.** Dropping or selecting PDFs always appends. Each row shows
    the name, label count and size, ✕ to remove, a drag handle and ↑/↓ (shown
    on hover/focus, always on touch) to reorder whole files. A file with the
    same name and size as one already listed is added, its row flagged
    "Duplicate" until either copy is removed, with a non-blocking toast.
    Unreadable files stay listed with an error and are left out. **Start
    over** (confirmed, keeps sheet choices) is the only clear-all.
  - **Kept by size.** On every list change groups are rebuilt; a size that
    was already present keeps its sheet, start cell and used cells; a new size
    is auto-matched; a size that disappears drops its settings.
  - **File picker location.** "Choose from Downloads…" is removed. With the
    opt-in `startIn` option the shared picker uses the File System Access
    picker where available (Chromium, secure context): Downloads the first
    time, then the last folder picked with the same id. Elsewhere the plain
    file dialog opens (the OS remembers its own last folder).
  - **Shared component, all tools.** `labtoolsDropzone` injects a visible
    **Select file…/Select files…** button (the keyboard control; the zone is
    no longer a nested `role="button"`); in single-file zones a new file
    replaces a loaded one only after a confirm, and a drop of several files is
    refused with a toast. New `labtoolsFileList` (ordered list, opt-in
    reordering) with pure helpers in `labtools-common.js`. Thermal → Laser
    uses the list; BCA, RT Calc, Microplate Layout, Label Generator and Stain
    Timer use the single-file mode; qPCR keeps its multi-file merge.
- **Deferred.** Multi-file input for BCA and the other single-file tools, and
  moving qPCR's file handling onto the list, are separate decisions per tool.

### D-25 Dilution & Serial Dilution Planner ships (new `solutions` category)
- **Context.** The roadmap listed a dilution planner. The owner settled its
  design in an interview on 2026-12-13/14. D-24 is reserved for the Thermal →
  Laser workspace work (T11), which happened at the same time on `dev`.
- **Decision (owner, 2026-12-13/14).**
  - **Tool.** `tools/dilution-planner/` ("Dilution & Serial Dilution Planner",
    short name "Dilution Planner", 💧), `live`, in a new `solutions` category
    ("Solutions & reagents"), which the Buffer Recipe Calculator will join.
    It is removed from the roadmap.
  - **Modes.**
    - *Single*: C₁V₁ = C₂V₂, solving for V₁, V₂, C₂ or C₁. *Superseded by
      D-26: the tab is now **Simple**, the shared calculator, and the blank
      field is the one solved.*
    - *Serial*: constant 1:F, up to 96 tubes. Tube 1 is made from stock; each
      later tube holds `T(F−1)` diluent and receives `T = V/(F−1)`, with
      `V = need × (1 + overage)`. The top concentration defaults to
      stock ÷ F. "Discard T from the last tube" is on by default.
    - *Custom series*: targets typed per row; *serial* (volumes worked out
      from the last tube up) or *parallel* (each tube from stock).
    - Presets, standard-curve templates and multi-component mixtures are out
      of scope for v1.
  - **Units.** Families:
    - molar (M…pM)
    - mass/volume (mg/mL, µg/mL, ng/µL, ng/mL, pg/mL, g/L, % w/v = 10 g/L)
    - % v/v
    - ×
    - U/mL, U/µL
    - cells/mL with k, M and B prefixes

    Conversion happens within a family, plus molar ↔ mass/volume with a
    molecular weight (g/mol or kDa). The MW field appears only when it is
    needed. Every other pair is refused.
  - **Display (owner, 2026-12-14; trial).** Concentrations show the compact
    form in the automatically chosen prefix as the main line, and the
    scientific form in the user's chosen unit as the second line (omitted
    when identical). Only prefix units are swapped automatically; notations
    picked on purpose (ng/µL, g/L, % w/v, ×, U) are kept. Volumes switch
    automatically between µL and mL. There is no display-unit override.
    *Fallback if this doesn't work well:* a "Display unit" select (Auto or any
    unit of the family) above the table, and the same for volumes, both saved
    with the session.
  - **Multi-step (amendment, owner, 2026-12-14).** A fourth tab, between
    Single and Serial, for targets that one step can't reach without
    pipetting too little stock. The payload gets a `mode: 'multistep'` value,
    `multistep` settings, `stock.available` and `results.errorRel`.
    - *Regular plan* (default): the fewest steps such that no draw is below
      **Aim for at least** (default 1 µL). Intermediates are 1:10 (editable)
      and the last step takes the remainder. Each intermediate is the
      smallest allowed: the next draw × overage, fold × floor, and
      **Smallest intermediate** (default 20 µL). Both defaults are browser
      preferences.
    - *Best accuracy plan* (optional button, not the default):
      - Searches ≤ 6 steps with intermediates from 1:2 to 1:100, and the last
        step at least 1:2.
      - Error model: ISO 8655-2:2002 Table 1 limits for P2.5, P10, P20, P100,
        P200 and P1000. The largest volume's limits apply over 10–100 % of the
        range (§7.4), and P2.5 uses the 5 µL row (§7.2). The draw and diluent
        errors combine per step; steps combine in quadrature.
      - Plans within 25 % of the best estimate are equal; then the fewest
        steps, the least stock, and more 1:10 steps win.
      - Picks from plans that fit the available stock; if none fits, it shows
        the most accurate plan and the stock error.
      - The button shows the gain and a short note: ISO limits; brand and
        calibration are not considered.
    - *Scope.* The pipette set is fixed (not editable this phase). There is
      no per-volume pipette label, no manual override of steps or folds, and
      no "one step is enough" note.
    - *Single → Multi-step.* When V₁ is below the floor, the pre-dilution
      hint is replaced by **Plan in multiple steps →**, which carries C₂ and
      V₂ over. Serial and Custom series keep their hint.
    - *Available stock.* An optional field in the Stock card, checked in
      every mode: a red error when exceeded, a warning at ≥ 90 %.
    - *Overage.* Stays 10 % in every mode (standard reagent-prep practice),
      and also applies to intermediates.
  - **Precision.** The maths is never rounded. The screen shows 3 significant
    figures; the CSV has 4; Workbench payloads keep full precision.
    Volumes are not rounded to pipette increments.
  - **Low volumes.** Any pipetted volume below a threshold is flagged, with a
    hint to pre-dilute the stock by the smallest power of ten that brings the
    volume up to the threshold. The tool never inserts an intermediate step
    itself. The default is **0.1 µL** (owner: a 0.1–2.5 µL pipette is about
    5 % accurate there); 0 turns the check off. The value is a browser
    preference (`labtools:dilution-planner:prefs:v1`), kept apart from the
    session and Workbench payloads.
  - **Names.** A diluent name and a tube prefix + start number (S1…Sn), used
    in the table, CSV, bench sheet and sample list.
  - **Workbench.**
    - Produces a new `dilution-plan` type (inputs as typed plus `results`;
      strict apply→serialize identity).
    - Produces `sample-list` through a second, button-less wiring behind
      **Save tubes as Sample List**.
    - Consumes `dilution-plan`, `sample-list` and `conc-data`. For
      `sample-list` and `conc-data`, a dialog picks the sample when there are
      several. An unknown unit leaves the stock unit blank with a warning.
  - **Exports.** **Export CSV** (`dilution-<mode>-YYYY-MM-DD.csv`), **Copy
    table** (TSV) and **Print bench sheet** (steps, tube table with a ✓
    column, totals, notes).
  - **Shared code.** The unit/MW conversion and the C₁V₁ solver stay in
    `dilution-core.js` for now. They are marked with a REUSE NOTICE and are
    tracked for promotion to `labtools-calc.js` (with Cell Seeding's
    `scSolveDilution` and `labtoolsFormatSci`/`labtoolsFormatCompact`) in
    issue #29. `CLAUDE.md` and `AGENTS.md` tell later sessions to promote it
    rather than copy it. *Superseded by D-26: the code moved to
    `assets/js/labtools-dilution.js` before the tool merged.*
- **Why.** Dilutions are the most common bench calculation not yet covered.
  Serial math, overage and carry-over are where hand calculations go wrong.
  Molar ↔ mass conversion is needed for most reagent stocks, and will become
  a shared tool later.

### D-26 Shared dilution core; Simple C₁V₁ calculator with blank-field detection (amends D-25)
- **Context.** The owner reviewed the Dilution Planner on 2026-12-14 before
  it merged: the first tab had too many elements, while the most common use
  is a plain C₁V₁ = C₂V₂. Dilution maths is also needed by many other tools,
  so it should be one shared core with the tool as a wrapper. The design was
  settled in a design interview the same day.
- **Decision (owner, 2026-12-14).**
  - **Shared core.** All dilution maths moves to
    `assets/js/labtools-dilution.js` (pure; `labtoolsDil*` /
    `LABTOOLS_DIL_*`): unit families and molar ↔ mass/volume conversion,
    the C₁V₁ solver, `labtoolsDilDetect` (which field is blank) and
    `labtoolsDilBalance` (four values), multi-step/serial/custom plans, the
    ISO 8655-2 pipette model and formatting. It is a separate module, not
    part of `labtools-calc.js` (as issue #29 proposed), because it is about
    1,000 lines and every tool loads `labtools-calc.js`.
  - **Shared calculator.** `assets/js/labtools-dilution-ui.js`
    (`labtoolsMountDilutionSolver`) with `assets/css/labtools-dilution.css`
    (prefix `lt-dil-`): a host can lock a field it fills itself (e.g. Cell
    Seeding's C₁ from step 1), limit the units, change labels, and get
    `onChange`/`onCommit`. The Multi-step, Serial and Custom screens stay in
    the tool until a second tool needs them.
  - **Wrapper.** The Dilution Planner keeps the tabs, the other modes, the
    log, exports and Workbench.
  - **Migration.** Other tools with their own dilution maths (Cell Seeding,
    BCA loading, RT input volume, plate-map dilution labels, the shared
    formatters) are listed in issue #31; #29 closes when this merges.
  - **Simple tab** (replaces Single; default; mode id stays `single`). No
    "Solve for" switch.
    - *Layout.* The stock (source: C₁, V₁) and the final dilution (target:
      C₂, V₂) sit side by side with an arrow between them, stacked on phones,
      so the source → target direction is clear at a glance. The molecular
      weight appears only when needed.
    - *Moved off the first page.* The Stock card, tube names, Tubes card,
      Save tubes as Sample List and "How this is calculated" are hidden on
      Simple. Available stock, diluent name (optional) and the low-volume
      flag move into a collapsed **Options** panel. A typed C₁ is shared with
      the other tabs' stock both ways; a calculated C₁ is never carried over.
  - **Field states.** Typed, preview (grey), calculated (black, tagged).
    - Exactly one blank field with three valid values → it shows the answer
      at once in grey, as its placeholder, so you can type over it (scenario
      1). Before Calculate, the grey answer follows every input change
      (scenario 3).
    - **Calculate** (or Enter) writes it into the field in black with a
      "calculated" tag; the result turns black and can be logged, copied
      and saved.
    - Editing any other value afterwards turns it back into a live grey
      preview (scenario 2). Typing into the calculated field makes it a
      typed value. Changing a unit only reformats a calculated or preview
      value.
    - Two or more blanks → "Fill in three of the four values"; Calculate is
      disabled.
    - Clearing a different field after Calculate solves for that field; the
      calculated value stays as a typed number. *Implementation detail:*
      until the cleared field is filled again that number is provisional;
      refilling the cleared field turns it back into a grey preview, so
      erasing and retyping a value never trips the four-value check.
  - **Four typed values** (scenario 4) are accepted when C₁V₁ and C₂V₂ agree
    within 0.5 % (what 3-significant-figure rounding produces); Calculate
    logs them as they are. Otherwise an amber warning shows both products
    and asks to clear the one to calculate; nothing is calculated. The
    problem checks (target above stock, V₁ > V₂, the low-volume Multi-step
    prompt) also show during the grey preview.
  - **Changing a unit is an edit (owner, 2026-12-14).** On a typed value the
    number stays and its meaning changes (1 µL → 1 mL, 10 mM → 10 M), exactly
    like typing a new number: a calculated answer goes back to a grey preview
    and is recomputed. On the solved field a unit change only changes how
    the answer reads. This applies to every volume and concentration unit in
    the Dilution Planner (it replaces the earlier convert-the-number
    behaviour of the µL/mL pills) and to tools that adopt the calculator.
    The µL/mL control is a full-height segmented control aligned with its
    input.
  - **Units of a solved value.** Shown in the field's unit; if the user
    never picked that unit and the value would be below 0.1 or 10,000 and
    above, it switches to a unit that reads better. A blank target whose
    unit was never picked follows the stock's family.
  - **Calculation log.** Calculate adds an entry: time, the four values with
    units (the calculated one marked), the diluent to add and its name if
    given. Newest first, last 50, kept in the browser
    (`labtools:dilution-planner:log:v1`). Each entry has Copy; the card has
    Copy all and Clear (confirmed). On Simple the header buttons become
    **Export log CSV**, **Copy result** (the confirmed result) and **Print
    log**.
  - **Workbench.** `single` now stores C₁, V₁, C₂, V₂, the molecular weight
    and which field was calculated (`calc`); `results` is only filled once a
    result is confirmed.
- **Why.** The plain C₁V₁ case should take four fields and one button.
  Detecting the blank field removes the "Solve for" step, and the grey
  preview shows the answer without committing to it. One shared core stops
  the dilution maths drifting apart between tools.

### D-27 (not shipped) Clearer planner Fill and Fields tabs; one "Reset" label
Recorded on branch `feat/planner-fill-fields-reset` (commit `a62bed4`), which
also carries number fields, a built-in field picker, "My fields" and a
four-topic help trial. That branch is preserved but **not** merged: D-31
replaced it for `main` and `release`. Read D-27 there before reviving it.

### D-28 Centrifuge Calculator ships (new `equipment` category)
- **Context.** The owner asked for a tool that converts centrifuge settings
  between RCF, RPM and other units. RCF depends on the rotor radius, which
  people have to look up again for every rotor.
- **Decision.**
  - One setting in × g, RPM, rev/s, rad/s or m/s² plus a radius (mm, cm,
    inch) gives the same run in every unit, live.
  - A force input gives the RPM to set, rounded to the centrifuge's speed step
    (1, 10, 50 or 100). Every number shown is for the rounded speed, and a
    change in force above 5 % warns. Rounding never takes a permitted speed
    past the rotor's maximum.
  - Changing a unit keeps the typed number, as in D-26.
  - Centrifuge and rotor are editable dropdowns. A new name is typed into the
    field and **Save rotor** saves it, with no name dialog (owner feedback on
    the first version, which asked for the name after the click).
  - Rotors and centrifuges are tied many-to-many. Each dropdown lists what
    fits the other field first; choosing something not saved for it switches
    the other field. The radius belongs to the rotor, the maximum speed to the
    pair, because the same rotor can have a lower limit in another centrifuge.
  - Users save their own rotors. **LabTools ships no
    rotor data:** radii differ by rotor, bucket and adapter, and a wrong one is
    a safety problem.
  - An optional maximum speed turns the result red when exceeded. A maximum
    that cannot be read holds the result back instead of counting as no limit.
  - New category `equipment` (Lab equipment), accent `--viz-7`: the tool
    serves every other category, so it belongs to none of them.
- **Consequences.** No Workbench types. Two new storage keys (§6.12).

### D-29 Short step-by-step help clips that play once
- **Context.** A help trial on the preserved branch played each help step as
  a looping segment of a short screen recording. The owner (2026-12-27):
  looping back to the start of a step "breaks the flow when the user clicks
  Next", and four topics were too much.
- **Decision.** Shared `labtoolsHelpButton` / `labtoolsHelpDialog` in
  `labtools-ui.js`: a "?" in the app bar (after Workbench; a dot until first
  opened, remembered under `labtools:<tool>:help-seen:v1`) opens a dialog of
  steps, each a time segment of one muted clip with a one-line caption.
  - A step **plays once and holds its last frame**; it never jumps back to
    its start. Next carries on from there; "↻ Replay this step" replays.
    The end is checked per video frame so the next step never flashes.
  - Reduced motion: no autoplay; the poster shows with "▶ Play this step".
  - One topic → no topic chips. Clips are recorded from the real page by
    `scripts/record-demos.mjs` (dev only, needs ffmpeg) and their step times
    are checked against the tool's.
- **Scope.** Only the Microplate Layout Planner, with one topic (Paint).

### D-30 Buffer Recipes ships (`solutions` category)
- **Context.** The owner asked for a buffer recipe tool with common recipes,
  where one ingredient can come from different materials (anhydrous or hydrate,
  acid or salt, solid or stock).
- **Decision (owner, 2026-12-27).**
  - Built in: only recipes that labs broadly agree on, plus growth media.
    FACS buffer, aCSF and mild stripping buffer are left out because they vary.
  - Each recipe has a category, tags and other names. Search is live, matches
    partial names and ingredients, and starts when the user types anywhere on
    the page.
  - **Every built-in recipe links to its source**, shown under its name.
  - **The user says what is on the shelf.** An ingredient with more than one
    real form has no default: amounts for it, the steps, Copy and Print wait
    for the choice. The last bottle chosen is remembered and marked as such.
    **Fill in the usual ones** is a shortcut and is not remembered.
  - Another salt or detergent (K for Na phosphate, Triton for NP-40) is
    offered apart, with a warning.
  - Users add, duplicate, edit and delete their own recipes.
- **Decision (implementer).**
  - All conversions use the shared dilution core (D-26). % w/v and g/L refer to
    the first listed form, and other hydrates keep the same moles.
  - **The tool never predicts pH.** It names the acid or base for the chosen
    form and tells the user to measure. Recipes that must not be titrated (TAE,
    TBE, running and transfer buffers) offer Tris base only.
- **Decision (interface redesign, 2026-12-27).**
  - **One ingredient table.** The bottle and its amount share a row. The first
    version listed every ingredient twice, with the amounts below the fold.
  - **The finder is an index, then a rail.** With nothing open it fills the page
    with all recipes by category, instead of an empty panel.
  - Category is one select, because the list already has category headings. Tags
    show only in search results, where they explain the match.
  - The target pH is shown beside volume and strength, as "Do not adjust" where
    that applies.
- **Consequences.** No Workbench types. Three new storage keys (§6.13).
  "Buffer Recipe Calculator" leaves the roadmap.

### D-31 Microplate Layout Planner ships Paint only (amends D-10, §6.9)
- **Decision (owner, 2026-12-27).** The planner was too complex for users.
  On `main` and `release` the Fill tab (replicate, numbered/dilution series)
  and the Fields tab (add, rename, retype, delete fields) are **removed from
  the UI completely**; the planner shows only Paint, as before v2: select /
  paint / erase wells, pick a field and value (adding a value to a category
  field still works), Assign, Clear, Copy/Paste, plus plates, undo/redo,
  import/export, print and Workbench.
- **Contracts kept (D-17).** `plate-layout` payload and apply→serialize
  identity, default field ids, CSV columns and round-trip, test hooks, storage
  keys and file names are unchanged. Fields that arrive by CSV import,
  Workbench or an older autosave still appear in the field list and can be
  painted; they just can't be created or edited here.
- **Kept for later.** `planner-core.js` keeps its replicate/series functions
  and unit tests so the preserved branch (`feat/planner-fill-fields-reset`)
  can be revived; the UI for them is gone.

### D-32 Roadmap reshaped; tool ideas get their own record

- **Context.** The hub roadmap had carried the same six ideas since D-09, with
  no record of what each one was meant to be or why anything was left off.
  Draft PR #20 (a fourth qPCR tool) and issue #27 pointed at ideas with
  nowhere to live. A brainstorm on 2026-12-27 reviewed the six, the gaps per
  category, and the new candidates.
- **Decision.**
  - **[TOOL-IDEAS.md](TOOL-IDEAS.md) is the record** for anything not yet
    designed: per-idea briefs, the sequence, what was folded in, and what was
    declined with its reason. `LABTOOLS_ROADMAP` keeps only the one-line
    summaries the hub renders; a shipped idea moves out of the roadmap and
    into a `D-xx` plus a §6 brief, as the Dilution Planner did (D-25).
  - **Seven roadmap entries.** Two were folded in on the anti-micro-tool rule
    (TOOL-IDEAS §2 R1): breeding/weaning into **Experiment Timeline**, and
    cryo-only inventory into a widened **Lab Inventory**. **Bench Maths** is
    new. The first draft also listed a buffer calculator and folded the
    centrifuge calculator into Bench Maths; both shipped as their own tools
    before this merged (D-30, D-28), so neither is listed. The PCR master-mix
    entry is generalised to a **Reaction Mix Calculator**, and the body-weight
    tracker becomes **Body Weight & Endpoints**. **Standard Curve &
    Dose–Response** is new, and closes the analysis gap left by BCA Assay
    being the only curve fitter.
  - **Each new tool should pay for a shared core** (TOOL-IDEAS §2 R2), the
    D-26 pattern: `labtools-mix.js` out of `rt-core.js`, `labtools-fit.js` out
    of `bca-core.js`, a date/`.ics` helper for the two schedule tools.
  - **Two categories are deferred, not added.** `analysis` and `planning` wait
    for their first tool, because `tests/unit/ui-registry.test.mjs` requires
    every category to have tools.
  - **Not decided here:** nothing in TOOL-IDEAS §3 is approved to build. Each
    still needs its own owner decision, and §3.5 (a 4PL iterative solver),
    §3.7 (animal welfare framing, per D-22) and §3.8 (browser-local storage as
    an inventory) each carry an open question called out in that file.
- **Why.** Ideas were being argued from memory in issues and branches. One
  file with the reasons, including the declined ones, stops the same
  micro-tools being re-proposed and keeps the hub honest about what is coming.
- **Scope.** Docs plus `LABTOOLS_ROADMAP` and its unit test. No tool, shared
  module or contract changed.

## 6. Per-tool design briefs

Each brief has four parts: the problems it addresses (from the audits), the
target design, the contract to preserve, and acceptance criteria. Implementers
own only the files listed under **Owns**.

### 6.0 Foundation (shell, hub, shared modules)
**Owns:**
- `assets/css/labtools.css`
- `assets/js/labtools-common.js`, `-ui.js`, `-registry.js`, `-workbench.js`, `-plate.js`, `-chart.js`
- `index.html`
- `tests/unit/` (new files plus helpers)

**Builds:**
- everything in DESIGN-GUIDE §3–§6.6, keeping legacy classes until the end
- the hub redesign (D-09)
- the drawer rework (D-08)

**Contract to preserve:**
- the `workbench.*` API, `showPicker`, `showToast`, `wbTypes`, `labtoolsRegisterTestHooks`
- the IndexedDB name and version
- the export/import envelope
- tools that have not migrated must keep working, falling back to the floating toggle when there is no app-bar slot

**Acceptance criteria:**
- unit tests for every new pure function (CSV round-trip including multi-line quotes and the injection guard, number parsing, decode, plate geometry and selection, ticks, registry consistency)
- the e2e suite stays green
- the hub works at 360 px with search, recent tools, workflows and the roadmap

### 6.1 Cell Count (`tools/cell-count`) + shared hemocytometer
**Owns:**
- `tools/cell-count/**`, `tools/seeding-calc/**`
- `assets/js/labtools-hemocytometer.js`
- `docs/counting-modes.html`
- new per-tool tests

**Problems:**
- Save is broken (const crash).
- `serialize` falls back to the raw count labelled cells/mL.
- Nothing persists.
- Results are small and printed as a full integer.
- There are no sanity warnings and no multi-sample log.
- Code is duplicated with seeding.

**Design (split layout):**
- *Inputs:*
  - sample name (optional)
  - counting mode as `lt-tile-group` (4 tiles; 2×2 on phones)
  - live counts 1–2 with Enter-advance and steppers
  - dead counts 1–2
  - "Count all cells (no Trypan Blue)" toggle
  - dilution factor (keep the current default of 20, per A-05, but stop silently resetting a user's value) and resuspension volume
- *Result (sticky aside, plus a phone dock):*
  - hero: live-cell concentration in scientific notation, with a compact M/mL form
  - stats: viability (good ≥ 90, warn 70–90, bad < 70), total live cells, average count
  - formula in `lt-details`
  - sanity warnings: average count per square outside a plausible range (too few cells → high error; too many → dilute), two counts that disagree by more than 20%, DF < 1
- *Actions:*
  - Copy result
  - Export CSV (same `cell-count-results.csv` format)
  - Save to Workbench
  - **Add to log**: a session table, one row per sample, CSV export one row per sample
  - **Plan seeding →**: opens seeding-calc with `?density=&vol=&name=`
- *Autosave:* inputs and log.

**Shared component (`labtools-hemocytometer.js`):**
- `labtoolsHemoCalc(input) → result`, pure
- `labtoolsMountHemocytometer(el, { idPrefix, onChange, state })` returning `{ getState, setState, getResult, reset }`
- formatting helpers for cell concentrations

**Contract:**
- `sample-list` producer; hooks `serialize`/`state` shapes
- `window.selectMode(i)`, `window.calculate()`
- IDs `live1 live2 dead1 dead2 df vol res-density`
- `cell-count-results.csv` columns

**Also:** migrate `docs/counting-modes.html` to the shared CSS and to the calc `MODES`/`makeDiagram`, so formulas cannot drift.

### 6.2 Cell Seeding (`tools/seeding-calc`)
Same implementer as 6.1.

**Problems:**
- the hand-synced copy of the count UI
- a manual Calculate step and a solve-for-the-empty-field model
- no plate math
- a ×10⁶ unit bug on Workbench load (cells/mL read as M/mL)
- comma parsing in `serialize`
- no persistence

**Design (steps: 1 Stock → 2 Plan; split layout inside each step):**
- **Step 1, Stock.**
  - Either the shared hemocytometer component or "I know the concentration" (value with unit pills cells/K/M per mL), plus the available suspension volume.
  - URL params prefill "known concentration".
- **Step 2, Plan.**
  - Two tabs: **Seed wells** (default) and **Custom dilution** (C₁V₁, live).
  - Seed wells inputs:
    - vessel preset tiles (96/48/24/12/6-well, 35/60/100 mm dish, T25/T75/T175, Custom), each with typical growth area and working volume, all editable
    - number of wells or vessels
    - target as cells/well, cells/mL or cells/cm²
    - volume per well
    - overage % (default 10)
  - Seed wells output callout: "Mix **X** of cell suspension + **Y** of medium (total **Z**), then dispense **V** per well", plus cells needed versus cells available.
  - Danger states: the stock is more dilute than the target, or more cells are needed than are available.
- *Autosave:* both steps.

**Contract:**
- `seeding-plan` payload fields unchanged; plan fields are additive
- hooks `serialize`/`apply(conc-data|sample-list)`/`state() → { density:number, bypassOn:boolean }`
- `#wb-save-btn`, `#wb-load-btn`
- `seeding-calc-results.csv`

**Bug fixes:**
- Apply sets the unit pill correctly. A value in cells/mL lands as cells/mL.
- Serialize uses `labtoolsParseNumber`.

### 6.3 Stain Timer (`tools/stain-timer`) + shared rows
**Owns:**
- `tools/stain-timer/**`, `tools/drug-dosage/**`
- `assets/js/labtools-rows.js`
- new tests

**Problems:**
- The Workbench save crashes.
- Nothing persists, including a running timer.
- The countdown is throttled in background tabs, with no catch-up, notification or wake lock.
- The 2.8 rem countdown is unreadable across a room.
- Row controls are tiny, and drag reorder doesn't work on touch.
- The Slot column is hidden on phones.
- Paused time counts as step time.
- CSV import is position-based.

**Design (steps: 1 Protocol → 2 Run):**
- **Protocol.**
  - Saved protocol library (named, in `localStorage`), plus Import/Export CSV.
  - Editable rows via `labtools-rows.js`: solution, duration as min:sec steppers, slot.
  - Reorder with up/down or a drag handle that works on touch.
  - Settings: alarm on/off, repeat alarm until acknowledged, notifications (permission button), keep screen awake.
  - Validation: duplicate or empty slots, zero durations.
  - Built-in staining protocols seeded once into the library and editable (D-23). Keep the short demo protocol as "Test run" as the default.
  - Optional per-step note shown on the run screen (D-23).
- **Run.**
  - Countdown at `--fs-display`, with current solution and slot, progress, and next step.
  - One giant primary button that cycles Start → Next step.
  - Pause, skip and reset behind confirm or undo.
  - Last 10 s change colour.
  - On completion: a repeating alarm until acknowledged, plus vibration and a Notification when the tab is hidden.
  - Wall-clock end times, with catch-up on `visibilitychange`.
  - Wake Lock while running.
  - "Focus mode" goes fullscreen.
  - Leaving Run while a timer is running asks first.
- **Persistence.** The protocol and the in-progress run (step index, end time, recorded times) restore after reload. If a step finished while the page was away, it says so with the time.
- **Results.** Notebook-ready table, Copy (TSV), and Export CSV.

**Contract:**
- the `protocol` type and schema
- hooks `serialize`/`apply`/`state() → { stepCount, solutions }`
- CSV formats:
  - `stain-protocol.csv`: `Step,Solution,Duration Min,Duration Sec,Slot` (`Note` appended in D-23)
  - `stain-results.csv`: as before, with `Paused (min)` appended
- Actual duration now excludes pauses. This is documented as a change.
- Import by header name, tolerating a BOM.

**Shared rows (`labtools-rows.js`):**
- `labtoolsEditableRows(tbody, { columns, rows, rowId, onChange, onReorder, minRows, blankRow })` returning `{ getRows, setRows, add, remove, move, focusCell }`
- delegated events
- no focus loss on re-render

### 6.4 Drug Dosage (`tools/drug-dosage`)
Rebuilt for release under **D-22** (the earlier brief kept the tool disabled
under D-15).

**Design:**
- Header: Load / Save to Workbench (`dose-protocol`), Start over.
- **Step 1, Protocol.** Library card (select, New, Save, Save as…, Edit as
  new copy, Revert, Delete; Open / Export protocol file; export folder row),
  details card (name, IACUC ID, mode, tolerance, notes), drug cards with
  basis, units, kind, measurement, values or tiers.
- **Step 2, Dose & Log.** Responsibility warning, protocol strip, split
  layout: animal card (only the measurements the protocol uses) and dose
  cards on the left, sticky "This animal" summary with Save entry /
  Override & save… on the right; the administration log below.

**Contract:** storage keys `labtools:drug-dosage:{protocols,log,snapshots,last-protocol}:v2`,
`…:acknowledged:v1`, `…:session:v1`; the `dose-protocol` schema; the
40-column CSV; file names `drug-dosage-log-<protocol>-<YYYYMMDD-HHMM>.csv`
and `dose-protocol-<name>.json`.

### 6.5 Label Generator + Thermal→Laser (`tools/label-generator`, `tools/thermal-to-laser`)
**Owns:**
- both tool folders
- `assets/js/labtools-labelsheet.js`, `assets/js/labtools-label-presets.js`
- `assets/vendor/pdf-lib.min.js`, `assets/vendor/bwip-js.min.js`
- the consumer arrays for these two tools in `labtools-types.js` (only those lines)
- new tests

**Problems:**
- the cross-tool import
- three preset copies
- two placement state machines
- no remembered used cells
- the developer-facing preset export up front
- DataMatrix is mandatory
- no Workbench in Label Generator
- a useless Workbench in Thermal→Laser
- no check that pdf-lib loaded

**Shared design:**
- A **sheet picker**: preset tiles or list with search by vendor/SKU/size. "Custom sheet…" opens the geometry editor in `lt-details`.
- A **placement panel**:
  - tap cells to mark them already used; labels flow into free cells in order
  - "Start at cell N" shortcut
  - a summary such as "12 labels → sheet 1 cells 5–16"
  - "Remember used cells after printing", per preset, in `localStorage`
  - "Clear used cells"
- An **alignment test page**: a PDF of cell outlines for the chosen preset. This supersedes `pdf_label_test.html` (remove it once the feature covers it).
- An "Advanced" disclosure holds preset JSON export/import and a config snippet.

**Label Generator (workspace layout):**
- Keep the handoff layout: data and format rail, canvas with sample strip, content and placement rail, bottom action bar. Rebuild it on `lt-` components.
- Barcode is optional (none, DataMatrix, QR, Code 128 via bwip-js).
- Copies per row.
- Named templates (a list in `localStorage`; migrate `labtools.labelGenerator.template.v1`).
- Workbench Load of `sample-list` / `plate-layout` into rows.

**Thermal→Laser (one-page workspace, D-24; was wide layout with four steps):** file list + sheet card in the rail, size switcher + placement toolbar + sheet preview in the canvas, sheet picker in a dialog, Preview PDF (dialog) and Download PDF in the page header, both built from the current settings.

**Contract:**
- preset geometry semantics (inches, top-left origin, flip to PDF space)
- output file names
- thermal output is one page per label
- user preset migration (D-12)
- `labtools.labelGenerator.template.v1` migration

### 6.6 RT Calculator (`tools/rt-calc`)
**Owns:** `tools/rt-calc/**` and new tests.

**Problems:**
- nothing persists
- no master-mix or overage output to pipette from
- samples can't be deleted or edited
- the table re-renders and drops focus
- `alert()` on errors
- null concentration crashes rendering
- `|| 4` turns a 0 into 4
- `conc-data` is applied by index only
- the download uses a `data:` URI
- the copy fallback is broken

**Design (wide layout, three cards in order):**
1. **Kit & reaction.** Preset select plus a reaction summary line. The editable reagent fields go in `lt-details` "Edit reaction".
2. **Samples.**
   - Dropzone for the NanoDrop export, or a paste disclosure.
   - Inline "Add sample" row.
   - Editable table: name, concentration, A260/280, A260/230 flags, scale (Auto/1×/1.5×/2×), RNA µL, water µL, ng used, status.
   - Row include/skip and delete.
   - Bulk scale.
3. **Master mix & pipetting.**
   - Master-mix card: per reaction, × (n + overage), overage as a % or "+1 reaction".
   - Per-sample pipetting list.
   - Print bench sheet, Copy (TSV), Download CSV.
- *Autosave:* kit, samples and settings.

**Contract:**
- `sample-list` producer; `conc-data`/`sample-list` consumer
- hooks `serialize`/`apply`/`state() → { sampleCount, names }`
- `#fileInput`, `#btnParse` (enabled after a file loads)
- parser output (snapshot `nanodrop-rt.json`)
- CSV export header
- `apply(conc-data)` matches by name, then falls back to index for samples that didn't match (the existing test relies on the index fill)

### 6.7 BCA Assay (`tools/bca-assay`)
**Owns:** `tools/bca-assay/**` and new tests.

**Problems:**
- three modes plus a duplicated results pane
- replicate wells beyond 3 are averaged away, so CV and outlier QC are lost
- mouse-only plate
- `applyFromWorkbench(plate-layout)` throws because the render functions don't exist
- the quadratic fit flags a value above the apex as "Low"
- the loading calculator ignores the display unit
- standards are excluded by concentration string
- the Pierce preset differs from the Pierce template
- about 750 lines of inline CSS

**Design (wide layout, steps: 1 Data → 2 Layout → 3 Results):**
- **Data.** Segmented control: Import file | Paste grid | Manual entry.
  - Import uses a dropzone.
  - Manual mode skips Layout.
- **Layout.**
  - The plate grid uses the shared selection binder: touch, row/column headers, keyboard.
  - Template stepper for standards; assign wells to standards or samples (name, DF).
  - Replicate wells are kept individually, any n.
- **Results.** A single render:
  - QC strip: R², residual outliers, CV flags
  - chart (equation and R² on the plot), with linear/quadratic choice
  - results table with the unit toggle
  - loading calculator that honours the unit, with a printable loading sheet
  - figure export SVG/PNG, CSV export, copy table (TSV)
- *Autosave:* the existing keys continue.

**Contract:**
- `conc-data` producer, `plate-layout` consumer
- hooks `serialize`/`apply`/`state`/`seedManual` shapes, with snapshots `bca-raw.json` and `bca-manual.json` unchanged
- `window.switchMode`, `window.parsePlate`, `#plate-textarea`
- `localStorage` keys `bca-plate-state` and `bca-manual-state` (with a 7-day expiry)
- CSV format

**Pierce standards:** follow the Pierce kit manual's 9-point series. Document any change to the presets.

### 6.8 qPCR Analysis (`tools/qpcr-analysis`)
**Owns:** `tools/qpcr-analysis/**` and new tests.

**Problems:**
- a 6–9 screen single scroll in tool order, not task order
- QC appears after the results it should gate
- outliers can be flagged but not excluded
- the Results view is buried
- no per-replicate export, TSV copy or SVG
- bugs:
  - `serialize` gene key mismatch
  - apply does not re-derive records
  - apply marks every well as user-named
  - plate-layout `group` category ids are used as names
  - the standard-curve cache misses threshold changes
  - fractional efficiency is misread
  - no CSV-injection guard

**Design (wide layout, sticky run header with name, QC status pill, Workbench and Clear):**
1. **Import.** Dropzone, recognised files, run summary. Auto-advances on success.
2. **Annotate.** Plate map using the shared selection binder, plus a bulk-assign bar for Sample/Group/Gene in one action. Also:
   - well-type override (Unknown/NTC/NRT/Standard)
   - the results table with inline sample editing
   - a feedback chip showing the group/replicate parsed from each name
3. **QC.**
   - A "Run OK?" verdict card first.
   - The replicate summary, with outlier rows offering **Exclude**.
   - Amplification curves with threshold.
   - Standard curve.
   - Excluded wells shown struck through everywhere.
4. **Results.**
   - Reference genes, control group and calibrator.
   - Fold-change chart and ΔΔCq table.
   - Per-replicate table.
   - Exports: Copy for Prism (TSV), CSVs, SVG/PNG.
5. **Report.** MIQE checklist and methods paragraph.

Help prose moves into `lt-details`.

**Contract:**
- `qpcr-results` schema
- hooks `serialize`/`apply`/`state() → { expName, plates, wellCount, namedWells }`, with snapshots unchanged
- `#fileInput`
- export columns and file names
- the `PSEP` uid scheme
- `beforeunload` when labels are dirty

**Rules:**
- Statistics are frozen (D-16).
- Golden tests lock `ddCompute` outputs before the code moves into `qpcr-core.js`.

### 6.9 Microplate Layout Planner (`tools/microplate-layout-planner`)
**Owns:** `tools/microplate-layout-planner/**` and new tests.

> **Amended 2026-12-27 (D-31, D-29).** The shipped planner is **Paint only**:
> the Fill (replicate, series) and Fields (add/rename/retype/delete) UI
> described below was removed. The right rail is one "Paint wells" card
> (Select/Paint/Erase, field, values, Assign, Clear, Copy/Paste) plus the
> legend. A "?" in the app bar opens a four-step Paint help clip that plays
> each step once. The full design below lives on `feat/planner-fill-fields-reset`.

**Problems:**
- nothing persists, and there is no undo
- replicates and series are slow
- no keyboard selection, every well is a tab stop, touch drag is broken
- the plate overflows when the drawer is open
- print is colour-only for 384/1536 and uses cryptic abbreviations
- eight legacy header buttons
- bugs:
  - `apply` doesn't sync the dropdown or corners
  - field rename loses focus
  - `contrastText` handles 3-digit hex wrong
  - CSV import breaks on multi-line quotes
  - import resets the corners

**Design (workspace layout):**
- **Toolbar:**
  - plate tabs: add, duplicate, rename inline, delete with confirm
  - plate type
  - undo/redo
  - zoom/fit
  - a single "Export ▾" menu (CSV, PNG, Print sheet)
  - Import
- **Canvas:**
  - plate grid using the shared selection binder (single tab stop with `aria-activedescendant`, arrows, shift-extend, Ctrl+A, touch)
  - ResizeObserver fit
  - zoom for 384/1536
  - corner markers as clear chips ("A1 corner")
- **Right rail (inspector):**
  - **Paint:** active field and value, paint mode
  - **Fill tools:** replicate ×2/×3/×4 across or down, series fill (prefix + start + step, across or down, e.g. S1…S12, or a 2-fold dilution series)
  - **Fields & values** editor
  - **Legend** with counts
  - selection summary
- **Print bench sheet:** one plate per page, full value names, and a well table.
- *Autosave:* plates, fields, active plate. Plus an undo history of about 50 steps (not persisted).

**Contract:**
- `plate-layout` producer and consumer
- `apply → serialize` identity for both fixtures
- default field ids `group`, `sample`, `gene` and category ids `c1…`
- CSV header and round-trip
- file names

**Note:** qPCR resolves group category ids to names through `categoriesByField` on its side. The planner's serialize stays unchanged, so the round-trip identity holds.

### 6.10 qPCR Plate Planner (`tools/qpcr-plate-planner`) — T8, ported from `dev`
**Owns:** `tools/qpcr-plate-planner/**`; its registry entry and hub workflow
in `assets/js/labtools-registry.js`; `plate-layout`/`sample-list`
producer/consumer lists in `assets/js/labtools-types.js`; the `?wbLoad`
deep-link handling in `labtoolsWireWorkbench` (`assets/js/labtools-workbench.js`);
the pending-layout hand-off in `tools/qpcr-analysis/tool.js` (wiring only —
D-16 statistics stay frozen); new unit/e2e tests and fixtures.

**Source.** `origin/dev:tools/qpcr-plate-planner/`, pure functions
`qpcrBuildSamples` / `qpcrPackPlates` / `qpcrToPlateLayout` in
`origin/dev:assets/js/labtools-calc.js` §8, `tests/unit/qpcr-planner.test.mjs`
and the parity fixture `qpcr-layout-neuronal-8plate.csv`.

**What it does (keep):**
- sample factors (named value lists) → every combination is a sample
- genes marked reference or target; the first reference is the anchor on
  band 0 of every plate and cannot be removed
- click a combination to skip it
- options: replicates (1–4, default 2), gene bands per plate (1–6, default 3),
  96-well, NTC row on/off
- genes packed into vertical bands, samples two per row × replicate columns,
  NTC duplicate in the last row of each band; genes spill onto more plates
- output: `plate-layout` shaped exactly like the Layout Planner's export
  (`gene` coloured category field, `sample` and `content` literal text)

**Problems to fix from the dev version:** v1 anatomy and inline styles; a
`<span>` combo chip with no keyboard access; every keystroke re-renders twice;
the gene role select loses focus on rebuild; stale skips survive factor edits;
no autosave; preview is text-heavy.

**Design (`lt-main--split`):**
- **Left (inputs, in order):** Samples (factors as `labtools-rows` rows: name +
  comma-separated values; "Load samples from Workbench" seeds a factor from a
  `sample-list`), Genes (`labtools-rows`: name + reference/target segmented),
  Combinations (toggle buttons with `aria-pressed`, "N of M included", select
  all / none), Layout options (number steppers, NTC switch).
- **Right (result):** stat grid (samples, genes, plates, wells used / free),
  one read-only plate per tab or stacked, rendered with `labtools-plate.js`
  geometry, wells coloured by gene from `--viz-*`, NTC wells marked, legend;
  errors as `lt-callout` (no reference gene, nothing to place).
- **Page header actions:** Load from Workbench → Save to Workbench →
  "Open in Layout Planner →" and "Send to qPCR →" (each saves, then navigates
  with `?wbLoad=<id>`), Start over.
- Live recompute, debounced once per input; autosave
  `labtools:qpcr-plate-planner:session:v1` with restore notice; test hooks
  `serialize` / `apply` / `state`.

**Shared `?wbLoad=<id>`:** on init `labtoolsWireWorkbench` reads the param,
loads the item if its type is in the tool's consumes, applies it through the
normal apply path (replace confirm when `hasData`), toasts, and strips the
param with `history.replaceState`. Unknown id or wrong type → warning toast.
qPCR Analysis: if no run is loaded, keep the item pending, show a callout
naming it, and apply it right after the next import.

**Contract:** produces `plate-layout`, consumes `sample-list`; output
well-for-well identical to the dev version for the neuronal 8-plate fixture;
Layout Planner and qPCR Analysis both load it.

**Acceptance:** core unit tests incl. parity; e2e for build → save → open in
Layout Planner and → qPCR (pending then applied after import); keyboard-only
run; 390 px without horizontal scroll; no console errors.

### 6.11 Dilution Planner (`tools/dilution-planner`) — T12, T13, D-25, D-26
**Design.** *Simple tab (D-26):* only the shared calculator (stock → final
dilution panels, Calculate, status line) and a collapsed Options panel; the
aside shows the hero (grey until Calculate), the bench sentence, warnings
and the Calculation log card. The rest of this brief describes the other
tabs.
- Uses `lt-main--split`:
  - Left: a *Stock* card (C₁ + unit select, conditional molecular weight,
    diluent) and a *Dilution* card (tabs Single / Serial / Custom series, tube
    prefix and start number).
  - Tabs: Simple (was Single, D-26) · Multi-step · Serial · Custom series. The Stock card also
    holds the optional available stock.
  - Right: a sticky *Pipette this* aside (hero; the Multi-step plan choice
    box; numbered bench steps; warnings; low-volume threshold; Save tubes as
    Sample List; "How this is calculated").
  - Below the split: a full-width *Tubes* card with the SVG tube strip and
    the table.

  The table moved out of the aside because six columns don't fit at 1280 px.
- Page header: Load → Save → Export CSV, Copy table, Print bench sheet → Reset.
- Live recompute. Field messages appear after the field is touched.
  Impossible requests are `lt-alert-danger`; a missing MW is `warn`.

**Contract.**
- Produces `dilution-plan` and `sample-list`; consumes `dilution-plan`,
  `sample-list` and `conc-data`.
- Test hooks: `serialize`, `apply`, `state`, `sampleList`, `reset`.
- Storage: `labtools:dilution-planner:session:v1` and
  `labtools:dilution-planner:prefs:v1` (`{ minUL, floorUL, minInterUL }`).
- State hook adds `best` and `errorRel`; D-26 adds `committed`, `kind`,
  `solve` and `logCount`. Log: `labtools:dilution-planner:log:v1`.

**Acceptance.**
- Unit tests for every family, MW conversion, the solvers (hand-worked
  values), pre-dilution hints and formatting.
- E2E: each mode, MW, threshold persistence, round-trip identity, the picker
  dialog, and the Label Generator hand-off.
- Works at 360 px and 1280 px with no console errors.

### 6.12 Centrifuge Calculator (`tools/centrifuge-calc`) — T15, D-28
**Design.** `lt-main--split`: *Setting to convert* and *Rotor* cards on the
left; a sticky result with hero, warnings, the all-units table, Copy and the
formulas on the right; a result dock on phones. Reset keeps saved rotors.

**Contract.**
- Workbench: produces and consumes nothing.
- Test hooks: `serialize`, `apply`, `state`, `reset`.
- Storage: `labtools:centrifuge-calc:session:v1` and
  `labtools:centrifuge-calc:rotors:v1` (`[{ name, radius, unit,
  fits: [{ centrifuge, maxRpm }] }]`, strings as typed; an entry without `fits`
  is read as belonging to "Unknown centrifuge").

**Acceptance.** Unit tests for hand-worked values, round trips, rounding and
limits; e2e for both directions, rotors, restore and the 360 px layout.

### 6.13 Buffer Recipes (`tools/buffer-recipes`) — T16, D-30
**Problems in the first version.** Ingredients listed twice; a choice and the
amount it changes in different cards; category chips in four rows above a list
already grouped by category; an empty start page; pH only inside the steps.

**Design.**
- *Finder* (search, category select, grouped list): a full-width index in columns
  while no recipe is open, a 280 px sticky rail beside an open one. **Browse all**
  returns to the index. Below 960 px one pane shows at a time.
- *Recipe card*: name with Copy and Print, use, source and tags; a batch bar with
  volume, strength, version and target pH; safety; the ingredient table
  (ingredient, final, what you have, amount). Rows without a choice are yellow,
  and row problems show in their row. Edit, Duplicate and Delete sit under the
  table. Below 600 px each row stacks: name, final and amount, then the bottle.
- *Steps card*: steps beside notes and storage. Until every bottle is chosen it
  says what is missing.
- `renderRows()` builds the table and `renderFinal()` updates the numbers in
  place, so typing a stock concentration keeps the focus.

Data is in `buffer-data.js`, logic in `buffer-core.js`.

**Contract.**
- Workbench: produces and consumes nothing.
- Test hooks: `serialize`, `apply`, `state`, `reset`.
- Storage: `labtools:buffer-recipes:session:v1` (search, open recipe, batch
  settings, unsaved draft), `labtools:buffer-recipes:recipes:v1` (own recipes)
  and `labtools:buffer-recipes:shelf:v1` (`{ chemical: form id }`). Recipe ids,
  chemical ids and form ids are stored, so they must not be renamed.

**Acceptance.** Unit tests: every recipe has an https source; every version,
strength and form computes; masses match published grams; search. e2e: search by
typing, the reagent gate, own recipes, restore, bench sheet and 360 px.

## 7. Bugs found by the audit
All 21 bugs identified in the v1 audit were resolved during the v2 refactor; see §9 for per-group review verification.

| Tool | Bug | Fix owner | Status |
|---|---|---|---|
| cell-count, seeding-calc, stain-timer | Workbench Save crashes (`const label` reassigned) | D-07 / each tool | Fixed (`labtoolsWireWorkbench`, F1 + T1/T2) |
| cell-count | `serialize` falls back to the raw count labelled cells/mL | 6.1 | Fixed (`tools/cell-count/tool.js`, T1) |
| seeding-calc | Workbench apply reads cells/mL as M/mL (×10⁶) | 6.2 | Fixed (`tools/seeding-calc/tool.js`, T1) |
| seeding-calc | Comma-formatted bypass value parsed as 1 | 6.2 | Fixed (`labtoolsParseNumber`, T1) |
| stain-timer | Paused time counted as step time | 6.3 | Fixed (`tools/stain-timer/stain-core.js`, T2) |
| drug-dosage | Log entry snapshots draft under saved protocol key | 6.4 | Fixed (`tools/drug-dosage/drug-core.js`, T2) |
| drug-dosage, qpcr, stain-timer | CSV formula injection | D-18 | Fixed (`labtoolsToCsv` / `labtoolsCsvCell`, F1 + all tools) |
| bca-assay | `applyFromWorkbench(plate-layout)` ReferenceError | 6.7 | Fixed (`tools/bca-assay/tool.js`, T5) |
| bca-assay | Quadratic above-apex labelled "Low" | 6.7 | Fixed (`above-curve` in `bca-core.js`, T5) |
| bca-assay | Loading calculator ignores display unit | 6.7 | Fixed (`bca-core.js` / `tool.js`, T5) |
| bca-assay | More than 3 replicate wells averaged into one OD | 6.7 | Fixed (arbitrary `n` replicates in `bca-core.js`, T5) |
| rt-calc | Null concentration crashes table; `|| 4` turns 0 into 4; copy fallback broken | 6.6 | Fixed (`rt-core.js` + `labtoolsCopyButton`, T4) |
| qpcr | `serialize` gene always empty (key mismatch) | 6.8 | Fixed (`qpcr-core.js`, T6) |
| qpcr | `apply` doesn't re-derive records; marks all wells user-named | 6.8 | Fixed (`qpcr-core.js` / `tool.js`, T6) |
| qpcr | plate-layout group ids (`c1`) used as group names | 6.8 | Fixed (`categoriesByField` resolution in `qpcr-core.js`, T6) |
| qpcr | Std-curve cache misses threshold changes | 6.8 | Fixed (content-keyed cache in `qpcr-core.js`, T6) |
| qpcr | Fractional efficiency read as percent | 6.8 | Fixed (`effValueToE` / `effInfo` in `qpcr-core.js`, T6) |
| planner | `apply` leaves plate-type/corner UI stale | 6.9 | Fixed (`replaceState` → `renderAll` in `tool.js`, T7) |
| planner | Field rename loses focus; 3-digit hex contrast; multi-line CSV import | 6.9 | Fixed (`reconcile`, `labtoolsContrastText`, `labtoolsParseCsv`, T7) |
| label-generator | Cross-tool import of thermal-to-laser files/storage | 6.5 | Fixed (`labtools-labelsheet.js` + `labtools-label-presets.js`, T3) |
| workbench | Picker keydown listener leaks; drawer not keyboard accessible | 6.0 | Fixed (native `<dialog>` picker + `inert` right drawer, F1) |

## 8. Contract inventory
The per-tool briefs above list each tool's contract. Across all tools:

- `labtools-types.js` schemas.
- `tests/e2e/*` rely on these IDs and globals: `#fileInput`, `#btnParse`, `#plate-textarea`, `#live1`, `#dead1`, `#df`, `window.selectMode`, `window.calculate`, `window.switchMode`, `window.parsePlate`.
- `tests/snapshots/*.json`.
- IndexedDB `labtools-workbench` v1.

## 9. Review log
One entry per group. Each entry gives the implementer summary, the code-review
findings and their resolution, the UI-review findings and their resolution, and
the final test status.

### F1 — Shell foundation, hub and Workbench drawer
- **Implementer.**
  - `assets/css/labtools.css`: added v2 tokens (`--sp-*`, `--control-h*`, `--focus*`, `--viz-1…10`, `--z-*`, `--w-*`), page anatomy (`.lt-appbar`, `.lt-page-header`, `.lt-main--narrow|split|wide|workspace`), and components (`.lt-steps`, `.lt-tabs`, `.lt-segmented`, `.lt-pill-group`, `.lt-tile-group`, `.lt-dropzone`, `.lt-number`, `.lt-result-hero`, `.lt-stat-grid`, `.lt-callout`, `.lt-result-dock`, `.lt-dialog`, `.lt-toast`, `.lt-restore`, `.lt-status`, `.lt-actionbar`, print rules). Legacy classes kept in section 21/21a until migration completes.
  - `assets/js/labtools-common.js`, `labtools-ui.js`, `labtools-registry.js`, `labtools-workbench.js`, `index.html`, and `tests/e2e/pages/kitchen-sink.html`.
- **Code review.**
  - C1: prompt and confirm dialogs ignore backdrop clicks; picker ignores backdrop clicks within 400 ms or when `detail > 1`.
  - C2: `labtoolsEnterAdvances` ignores inputs inside `<dialog>` / `form[method="dialog"]`.
  - C3: `labtoolsParseCsv` auto-delimiter scores up to ~10 non-blank lines (tested against `tests/fixtures/bca-raw.txt`).
  - C4: Workbench duplicate check requires same name **and** same type; cancelling replace returns to the name prompt.
  - C5: added `tests/e2e/shell.test.mjs` and `tests/e2e/hub.test.mjs`.
  - Code nits: print `break-inside: avoid` scoped to `.lt-card`, `labtoolsParseNumber("1,5.5")` returns `NaN`, CSV guard exempts lone `-`/`+`, Workbench `onChange` notifies same-tab listeners consistently.
- **UI review.**
  - U1: preserved Label Generator legacy `.lt-btn` `svg { flex-shrink: 0 }` and `white-space: normal` in compat rules.
  - U2: darkened `--text-muted` to ≥ 4.5:1 on `--bg` and `--surface`; added strike-through + muted text for `tr.is-excluded`.
  - U3: coarse-pointer touch targets raised via `@media (pointer: coarse)`.
  - U4: inline `"Deleted · Undo"` row and `Ctrl/Cmd+Z` undo in the Workbench drawer.
  - U5: `.lt-segmented { align-self: flex-start }`.
  - U6: `.lt-table-wrap--scroll` for sticky table headers.
  - U7: Hub workflows render as an open grid above All tools ≥ 600 px and a collapsed `<details>` after All tools < 600 px; replaced "Protein quant" with "Plan plate → BCA".
  - UI nits: app-bar separator hidden < 600 px, result-dock margins, table-input alignment, skip-link shadow on focus only, Workbench button label at ≥ 480 px, Export/Clear disabled when empty, `↵` hint hidden on coarse pointers, picker type badge hidden for single accepted type. All fixed.
- **Final.** 56 unit tests (`common`, `ui-registry`, `workbench-model`) and 25 e2e tests (`shell`, `hub`) pass.

### F2 — Plate selection + chart helpers
- **Implementer.**
  - `labtools-plate.js`: formats, well IDs, the selection model and the DOM binder.
  - `labtools-chart.js`: ticks, scales, palette and SVG/PNG export.
  - 32 unit and 11 e2e tests on a fixture page.
- **Code review.** No blockers; 5 should-fix:
  - presentation attributes overrode class rules on export
  - an SVG in a hidden host exported blank
  - PNG area was unbounded beyond the iOS canvas limit
  - re-entrant `onChange` dispatched stale events
  - no gesture context or drag-end hook for multi-plate qPCR

  Also 9 nits, including Alt+arrow being swallowed and the first header click
  jumping focus to A1. All were fixed.
- **Interaction/a11y review.** 2 blockers:
  - **Touch.** Swiping on a plate blocked scrolling and pinch-zoom, and a 6 px
    slip selected two wells. **Resolution:** long-press-to-drag is now the
    default on touch, with drag thresholds, cancel-restore and a toggle-tap mode
    that tools can turn on.
  - **ARIA.** The recommended ARIA tree was invalid (no rows or header roles),
    and SVG wells had no names. **Resolution:** the binder now maintains
    `aria-selected`, adds a label fallback and documents a valid grid markup.

  Should-fix items:
  - Ctrl-drag subtracted instead of adding. **Decision:** spreadsheet semantics
    (ctrl-click toggles, ctrl-drag adds, alt-drag subtracts).
  - No off-plate snap or auto-scroll.
  - Keyboard gaps (Shift/Ctrl+Space, PageUp/Down, cursor-only Ctrl+arrows).
  - Guard rails.

  Polish: a live-region announcement, rAF batching, `data-modality` and
  header-range drag. All were fixed.
- **Final.** 38 unit and 20 e2e tests pass. Committed `aecbc2d`.

### T1 — Cell Count, Cell Seeding, and shared hemocytometer
- **Implementer.**
  - Shared `assets/js/labtools-hemocytometer.js` and `assets/css/labtools-hemocytometer.css` eliminate the v1 hand-synced duplicate counting code.
  - Rebuilt `tools/cell-count/` (split layout, scientific + compact hero, viability tones, sanity warnings, session log with CSV export, `Plan seeding →` URL hand-off, autosave) and `tools/seeding-calc/` (2-step Stock → Plan with Seed wells vessel presets + live Custom dilution, fixing the v1 ×10⁶ Workbench unit bug and comma-parsing bug). Migrated `docs/counting-modes.html` to `labtools.css` and `MODES`/`makeDiagram`.
- **Code review.** No blockers; 6 should-fix, 1 nit:
  - Removed duplicated `guardText()` and fixed CSV injection + uncorrupted Copy text via shared `labtoolsToCsv` / `labtoolsCsvCell`.
  - Gated Seeding Step 2, Workbench save, and Cell Count hand-off on `density > 0` (zero live count no longer unlocks broken Step 2).
  - Fixed Custom dilution exact-100% stock check (`> volML * (1 + 1e-9)`) and advice text.
  - Moved `overage > 100%` to a non-blocking sanity warning (`high-overage`) per DESIGN-GUIDE §7.5.
  - Cleared stale volume on Workbench load (`NaN`) and fixed Enter navigation in `#sc-name` when in known-concentration mode.
  - Fixed async `labtoolsTabs.select()` race during restore and URL hand-off.
  - Nit polish: `aria-invalid`, `countAll` guard, `Number.isFinite(viability)`, plus extra unit/e2e tests. All fixed.
- **UI review.** No blockers; 4 should-fix, 3 nits:
  - Stacked `.lt-hemo-counts` to 1 column on phones (<600 px) and removed 34 px stepper shrink override so steppers stay ≥40 px.
  - Aligned "Medium per well" unit pills inline next to the input.
  - Suppressed stacked restore banner when arriving via a valid Cell Count URL hand-off.
  - Replaced `display: none` dock toggle with visual hiding + moved `#cc-dock` to end of `<main>` to prevent layout shift and stray dock over Session Log.
  - Nits: non-breaking spaces in vessel tiles, non-repetitive empty callout eyebrow, full-width `#cc-stat-avg`, aligned counting-modes diagram headers. All fixed.
- **Final.** 14 unit tests (`hemocytometer`) and 13 e2e tests (`cell-seeding` 9 + contract 4) pass; zero 390 px overflow or console errors.

### T2 — Stain Timer, Drug Dosage (D-15 paused), and shared rows
- **Implementer.**
  - Shared `assets/js/labtools-rows.js` and `assets/css/labtools-rows.css`: delegated editable ordered rows with focus/caret preservation across edits and reorders, pointer-capture touch/mouse drag + Arrow-key/↑↓ reorder, stacked cards at <600 px.
  - Rebuilt `tools/stain-timer/` (`stain-core.js`, `index.html`, `tool.js`, `README.md`): 2-step Protocol → Run flow, `--fs-display` countdown, wall-clock catch-up on `visibilitychange`, pause-excluded actual step durations, repeating alarm + Notification + Wake Lock + Focus mode, reload resume with restore notice, BOM-tolerant header-based CSV import, and `Paused (min)` appended to `stain-results.csv`.
  - Refactored `tools/drug-dosage/` (`drug-core.js`, `index.html`, `tool.js`, `README.md`) keeping **D-15** hard safety gate (default load shows only "Paused for safety review" and never mounts dosing UI; `?review=1` works only on `localhost`/`127.0.0.1`/`::1`/`file://` beneath a persistent "Review preview — not for dosing" danger banner). Added `min <= exact <= max` validation, max-dose blocking guardrail, >10% deviation warning, dirty-draft audit-integrity block, Next animal keeping unit/operator, and D-18 guarded CSV export preserving all 3 storage keys and 20-column CSV layout.
- **Code review.** No blockers; 3 should-fix, 3 nits:
  - Stain Timer `#alarm-toggle` and `#st-repeat` now cancel scheduled oscillators/repeat loops when unchecked and gate repeating/vibration on `state.settings.alarm`; gated `navigator.vibrate` on user activation to avoid Chrome console errors.
  - Drug Dosage `persistUserProtocols()` / `persistOperationEntries()` check `labtoolsStore.set()` return value and revert + show danger toast on quota/write failure instead of silently losing audit entries.
  - Stain Timer `renderLibrary()` matches saved protocols before falling back to `"Test run"` and prefixes saved option values (`saved:`) to prevent shadowing or collision.
  - Nits: cleared spurious `"Invalid"` fallback on optional Min/Max cells while typing drug name; added `rowLabel` + custom `relabel()` hook in `labtools-rows.js` to fix duplicate `"Unit"` aria-labels; removed dead code. All fixed.
- **UI review.** 1 blocker, 5 should-fix, 2 nits:
  - **Blocker:** Stain Timer reload restore called `setRun()` before `tabs.select('run')`, overwriting `localStorage` with `view: 'protocol'`. **Resolution:** added `restoring` guard and selected `'run'` before `setRun()` (verified on `stain-run-390.png`).
  - Replaced 22 px `.lt-pill-group` on Drug Dosage body-weight unit (`g`/`kg`) with ≥40 px `.lt-segmented`.
  - Disabled `#btn-copy-results` in Stain Timer alongside `#btn-export-results` until a step finishes.
  - Added top margin on `#dd-drug-actions`, differentiated deviation-from-exact vs outside-min-max warning copy, aligned `.dd-actual-bar` to `flex-start`, and passed `{ preventScroll: true }` on Step 2 weight focus.
  - Nits: `.lt-grid-2` for Operator name/ID, `.lt-textarea--prose` for protocol notes, ≥40/44 px touch targets on `.dd-log-del` and `.lt-rows-stepper`. All fixed.
- **Final.** 17 unit tests (`rows`, `stain-timer`, `drug-dosage`) and 9 e2e tests (`stain-timer` 5 + `drug-dosage` 2 + contract 2) pass; zero 390/1280 px overflow or console errors.

### T3 — Label Generator, Thermal → Laser Labels, and shared label-sheet modules
- **Implementer.**
  - Consolidated third-party libraries into single copies under `assets/vendor/` (`pdf-lib.min.js`, `bwip-js.min.js`) and removed duplicate vendor files, per-tool `preset-config.js` copies, and `pdf_label_test.html` (superseded by the shared alignment test page PDF).
  - Built shared `assets/js/labtools-label-presets.js`, `assets/js/labtools-labelsheet.js`, and `assets/css/labtools-labelsheet.css`: searchable preset picker, geometry/PDF coordinate flip, unified placement model, per-preset remembered used cells, plain-paper alignment test PDF, and `labtools:thermal-to-laser:user-presets:v1` → `labtools:label-presets:user:v1` migration.
  - Rebuilt `tools/label-generator/` (`label-generator-core.js`, `index.html`, `tool.css`, `tool.js`, `README.md`) onto the v2 workspace anatomy: optional barcodes (none / DataMatrix / QR / Code 128), per-row copies, named template library migrating `labtools.labelGenerator.template.v1`, Workbench Load of `sample-list` & `plate-layout` (D-12), and `PDFLib`/`bwipjs` load guards. Rebuilt `tools/thermal-to-laser/` onto 4-step wide layout with inline PDF preview and dropped its unused `plate-layout` consumer (D-12). Updated D-12 consumer arrays in `labtools-types.js` and `labtools-registry.js`.
- **Code review.** No blockers; 6 should-fix, 4 nits:
  - Scoped Label Generator arrow-key nudging strictly to `#lg-stage-canvas`/`#field-list` and ignored keys while any `<dialog open>` is active.
  - Migrated `LEGACY_TEMPLATE_KEY` only when `TEMPLATES_KEY` is absent and skipped `recomputeGrid(false)` on first migration so custom v1 grids survive and deleted v1 templates stay deleted.
  - Scoped `labtoolsClearUserLabelPresets({ mode })` so clearing laser presets in Thermal→Laser preserves thermal presets from Label Generator.
  - Allowed unnamed custom sheets (`requireName: false`) in Thermal→Laser preview/placement/export (requiring a name only when saving/exporting presets).
  - Restricted Shift-click start cell to Sheet 1 (`index < plan.cellsPerSheet`) so sheet 2+ clicks cannot create a blank leading PDF page.
  - Delegated `_lgParseDelimited` to `labtoolsParseCsv` / `!fieldStarted` so unquoted inch marks (`"`) no longer corrupt CSV rows.
  - Nits: dedicated async barcode export canvas, strict numeric parsing in `_ltlsNum`/`_ltlsInt`, synced `#delimiter-select` on Workbench load, inline `.lt-field-msg` validation, and `labtoolsEnterAdvances` on custom geometry editors. All fixed.
- **UI review.** 1 blocker, 4 should-fix, 4 nits:
  - **Blocker:** `.lt-labels-preset` lacked `flex-shrink: 0` inside scrolling `.lt-labels-picker`, slicing multi-line preset titles vertically on desktop. **Resolution:** added `flex-shrink: 0`.
  - Reserved 72 px bottom clearance on `.lg-layout .lt-workspace-rail` so `.lt-actionbar` never occludes rail bottoms at ≥960 px.
  - Updated `#samples-sub` via `renderSamples()` on all placement changes.
  - Switched `.lt-sheet-page .lt-sheet-cell` to a compact horizontal row below 600 px so `L1–L8` tokens never clip at 390 px.
  - Added `class="lt-link"` to D-12 cross-links on both tools.
  - Nits: matched `#paste-details` padding, 2-column `.lg-dropzone.is-loaded` grid so filenames don't break mid-extension, Thermal→Laser Step 3 `.is-done` timing & dropzone `setLoaded`/`reset`. All fixed.
- **Final.** 19 unit tests (`labelsheet`) and 5 e2e tests (`labels`) pass; `types.test.mjs` and `ui-registry.test.mjs` match D-12; zero 390/1280 px overflow or console errors.

### T4 — RT Calculator
- **Implementer.**
  - Split pure logic into `tools/rt-calc/rt-core.js` (parser, calculation, master mix with % or +N reaction overage, batch totals, CSV export rows preserving v1 columns and appending `Mix (µL)`, `Reactions`, `Included`).
  - Rebuilt `tools/rt-calc/index.html` and `tools/rt-calc/tool.js` onto the v2 wide 3-card anatomy (Kit & reaction with collapsible `Edit reaction`, Samples with `lt-dropzone` + inline editing without focus loss + include/skip/delete with Undo + bulk scale, Master mix & pipetting + printable bench sheet). Autosave (`labtools:rt-calc:session:v1`), `labtoolsWireWorkbench`, and unit/e2e tests (`tests/unit/rt-core.test.mjs`, `tests/e2e/rt-calc.test.mjs`).
- **Code review.** No blockers; 4 should-fix, 2 nits:
  - Double toast when copying with invalid settings → disabled Copy/Download when empty or invalid and Print when unmixable.
  - Header Reset left `.lt-restore` visible → stored and dismissed the restore notice handle in `resetAll()`.
  - Undoing a row with invalid concentration rendered a blank red box → stored `concRaw` and restored it cleanly.
  - Clearing `#manConc` to empty left its error stuck → cleared on empty input too.
  - Nits: switched `.rt-empty` to shared `.lt-empty`; applied `rtUnitFactor(s.unit)` in `applyFromWorkbench('sample-list')`. All fixed.
- **UI review.** 1 blocker, 2 should-fix, 3 nits:
  - **Blocker:** horizontal overflow at 390 px (`scrollWidth=989`) because `.lt-sr-only` inside `#sampleTable` escaped static-positioned `.lt-table-wrap`. **Resolution:** added `position: relative` to `.lt-table-wrap` (shared) and `.rt-table-wrap`.
  - Loaded dropzone cramped at 390 px → wrapped title + sub in `.rt-dz-copy` column and removed static `aria-label` overriding loaded filename.
  - Card 3 export/print CTAs stayed enabled when empty → disabled until valid samples exist.
  - Nits: `.rt-overage` `align-items: flex-start`, `.lt-empty` reuse, larger `.rt-check-hit` touch targets. All fixed; verified `scrollWidth <= innerWidth` at 390 px.
- **Final.** 17 unit tests (`rt-core`) and 14 e2e tests (`rt-calc` 10 + contract 4) pass; `nanodrop-rt.json` snapshot unchanged.

### T5 — BCA Assay
- **Implementer.**
  - Extracted pure math and parsers into `tools/bca-assay/bca-core.js` (`window.BcaCore`): linear/quadratic fits, rising-branch quadratic inversion with `above-curve` flag, arbitrary `n` replicate preservation, 9-point Pierce kit standard series across both manual preset and plate template, unit-aware loading plan, CSV/TSV builders, and 24 unit tests (`tests/unit/bca-core.test.mjs`).
  - Rebuilt `tools/bca-assay/index.html` and `tools/bca-assay/tool.js` onto the v2 wide 3-step workflow (1 Data: Import file / Paste grid / Manual entry; 2 Layout: 96-well OD grid with `labtools-plate.js`; 3 Results: unified QC strip, SVG curve with `labtools-chart.js` SVG/PNG export, unit toggle, loading calculator, printable loading sheet). Fixed `applyFromWorkbench('plate-layout')` ReferenceError, preserved `bca-plate-state`/`bca-manual-state` 7-day persistence, `window.switchMode`/`window.parsePlate`, and snapshots `bca-raw.json` & `bca-manual.json`.
- **Code review.** 1 blocker, 3 should-fix, 2 nits:
  - **Blocker:** editing a standard concentration in manual Basic (`µg/well`) mode switched `currentPreset` to `'custom'` and silently dropped the `µg/well` ÷ well-volume normalization (5× error). **Resolution:** tracked `manualStdUnit` separately from `currentPreset` and persisted it in `bca-manual-state`.
  - Dropping from 3 to 2 standards in Quadratic mode deadlocked Results → auto-fallback to Linear with warn toast when `n >= 2`.
  - Flat quadratic (`a ≈ 0, b = 0`) leaked `Infinity` into CSV/TSV and loading plan → guarded `b` in `interpolate()` and switched to `!Number.isFinite(...)`.
  - Re-assigning a previously excluded plate standard kept it excluded → cleared key on re-assign and pruned orphans on well clear (restored on Undo).
  - Nits: negative/zero DF fallback to `1`; added D-18 formula-injection guard to `tsv()`. All fixed.
- **UI review.** 2 blockers, 3 should-fix, 1 nit:
  - **Blocker:** `lt-input-sm` on `.bca-reps` stepper collapsed the `<input>` to 0 px, hiding the replicate digit. **Resolution:** removed `lt-input-sm` from `.lt-number` wrapper and widened `.bca-reps` to `140px`.
  - **Blocker:** `.lt-badge` uppercase transform turned `µL` into `ML` in "Too dilute (needs … µL)". **Resolution:** split into unit-free badge + regular-case sibling volume span.
  - Print loading sheet printed interactive UI and duplicated the loading table → hid `.lt-page-header` and `.lt-tabpanel` in `@media print` when `#bca-print-sheet:not(:empty)`.
  - Reordered Results Samples columns to `Sample | Conc | Flag | CV | Mean OD | n | DF` so primary results stay visible at 390 px (CSV column order unchanged).
  - Added vertical spacing between stacked card elements and polish for outlier badges, toolbar eyebrows, and unique row `aria-label`s. All fixed.
- **Final.** 24 unit tests (`bca-core`) and 9 e2e tests (`bca-assay` 6 + contract/snapshots 3) pass; `bca-raw.json` and `bca-manual.json` snapshots unchanged; zero 390 px overflow or console errors.

### T6 — qPCR Analysis
- **Implementer.**
  - Extracted pure parsers, frozen **D-16** statistical calculations, opt-in well exclusion (`run.excluded`), fractional-efficiency guard (`E <= 2`), content-keyed standard-curve cache, MIQE checks, and CSV/TSV builders into `tools/qpcr-analysis/qpcr-core.js` (`window.QpcrCore`), locked by 25 golden unit tests (`tests/unit/qpcr-core.test.mjs` + `tests/unit/fixtures-qpcr/`).
  - Rebuilt `tools/qpcr-analysis/{index.html,tool.css,tool.js}` onto the v2 wide 5-step workflow with a sticky run summary bar: 1 Import (`lt-dropzone` `#fileInput`, companion-file merge), 2 Annotate (multi-plate SVG maps via `labtools-plate.js`, bulk-assign bar, inline wells table with `parseSampleAnnotation` chip), 3 QC ("Run OK?" verdict card, replicate summary with one-click Exclude/Include, SVG amplification curves with draggable threshold, SVG standard curve), 4 Results (reference genes with geNorm `M`, control/calibrator pickers, accurately labelled "Pin control group at fold 1 (unpaired ΔCq t-test)" toggle, SVG/PNG fold-change figure, ΔΔCq + per-replicate tables, Prism TSV + CSV exports), 5 Report (editable MIQE 2.0 methods draft + 12-item checklist). Fixed `serialize` gene key mismatch, `plate-layout` `categoriesByField` ID resolution, and `userNamed` over-marking; preserved `beforeunload` dirty-labels guard and `qpcr-ariamx-lf.json` / `qpcr-ariamx-crlf.json` snapshots.
- **Code review.** 1 blocker, 3 should-fix, 2 nits:
  - **Blocker:** `labtoolsWellSelection` invokes `onChange(values, evt)` (`values` first, `evt` second), whereas `tool.js` read `(evt)`, causing multi-plate `Select all` and additive selection to clear earlier plates. **Resolution:** fixed signature to `onChange: (_values, evt) =>` and added multi-plate `#btnSelAll` e2e test.
  - Passed element reference `$('assignStatus')` to `labtoolsSetStatus` instead of bare ID string.
  - Unified QC checks + efficiency warnings via `getQcItems()` across sticky run header, step `.is-done` state, and Verdict Hero, and refreshed header on `#ddCal`/`#ddControl` changes.
  - Reset all table/summary filter inputs (`resetFilterControls()`) on new run import and Clear run.
  - Nits: marked `labelsDirty = true` on `#btnRestoreExcluded` and added `touch-action: none` on `.qp-chart-thr-hit`. All fixed.
- **UI review.** 1 blocker, 4 should-fix, 4 nits:
  - **Blocker:** `SVGElement` lacks `.hidden`, so `svg.hidden = false` never removed `hidden` from `<svg id="ampSvg" hidden>`, keeping amplification curves invisible. **Resolution:** switched all SVG visibility toggles to `svg.toggleAttribute('hidden', bool)` and added bounding-box height assertions in e2e.
  - Mapped internal `'v2'` tag to `'manual'` in QC checklist badges without touching frozen `qpcr-core.js`.
  - Set `min-width: 110px` on `.qp-sample-input` and `min-width: 280px` on `.qp-rep-wells` for compact horizontal scrolling at 390 px.
  - Placed `"fold = 1"` cleanly in the right margin (`MR = 52`) so it never collides with bars, and set `.qp-chart-svg { min-width: 560px }` for readable mobile figures.
  - Added high-contrast double-ring selection halo (`.qp-well-halo` + `.qp-well-ring`) on dark palette fills and raised `.qp-btn-mini` coarse-pointer touch targets to 40 px.
  - Nits: stacked Replicate summary card description, single `.lt-btn-primary` per view, constrained `#ddControl` max-width, shortened `"Flagged"` filter label, and added `<button>` + `aria-sort` on sortable table headers. All fixed.
- **Final.** 25 golden unit tests (`qpcr-core`) and 9 e2e tests (`qpcr-analysis` 4 + contract/snapshots 5) pass; `qpcr-ariamx-lf.json` and `qpcr-ariamx-crlf.json` snapshots unchanged; zero 390/1280 px overflow or console errors.

### T7 — Microplate Layout Planner
- **Implementer.**
  - Extracted pure planner model into `tools/microplate-layout-planner/planner-core.js` (`window.mpCore`, 22 unit tests in `tests/unit/planner-core.test.mjs`): multi-plate state, 6–1536 formats, cut corners, fields/categories, replicate & numbered/dilution series fill, copy/paste, multi-line CSV import preserving cut corners (`labtoolsParseCsv`), and strict `plate-layout` `fromPayload → serialize` identity.
  - Rebuilt `tools/microplate-layout-planner/{index.html,tool.css,tool.js}` onto the v2 workspace anatomy: plate tabs (add/duplicate/inline rename/confirm delete), single-tab-stop `labtools-plate.js` grid with `ResizeObserver` fit (zero overflow when right Workbench drawer docks at ≥1280 px) and 50%–600% zoom, ~50-step Undo/Redo, Inspector rail (Paint / Fill / Fields tabs + Legend + Shortcuts), Export ▾ menu (CSV, PNG via `labtools-chart.js`, Print bench sheet `#print-sheet`), and `labtoolsAutosave` + `labtoolsRestoreNotice`.
- **Code review.** 1 blocker, 4 should-fix, 2 nits:
  - **Blocker:** legacy name-keyed category values (e.g. `plate-layout-8plate.json` storing `"Ctrl"` instead of `"c1"`) lost well colors, legend counts, CSV colors, and delete cleanup. **Resolution:** added `resolveCat(state, fieldId, value)` matching ID first then name fallback across color/display/CSV/legend/usage/delete without mutating stored assignments (`apply → serialize` identity preserved).
  - Dismissed `.lt-restore` notice handle inside `replaceState()` (Start over, Workbench load, CSV import).
  - Filtered deleted fields and orphaned category IDs inside `pasteWells()`.
  - Disabled and guarded Clear/Copy/Paste when All-plates overview is active.
  - Fixed inline tab rename blur stealing focus back to the tab (`refocus` flag).
  - Nits: numbered series avoids `toPrecision(4)` truncation (`start=1000, step=0.5`), gated inline color CSS on `isHexColor`, autosaved on input in `liveEdit()`, and wired Escape on Export menu. All fixed.
- **UI review.** 1 blocker, 3 should-fix, 2 nits:
  - **Blocker:** SVG/print well labels overflowed and collided across adjacent wells on 24/48-well plates. **Resolution:** scaled label font/character limit to inner chord width (`0.78 * d`) and clipped text inside per-well `<clipPath>` elements.
  - Consolidated Paint / Fill / Fields into `.lt-tabs` in the inspector rail so every tool header stays above the fold at 1280×900.
  - Clamped `.mp-menu-panel` within the viewport on 390 px screens so Export ▾ never clips off-screen.
  - Consolidated Paint rows to one color swatch/picker + `text-overflow: ellipsis` on category names.
  - Nits: added print legend initials key (`TA · Treatment A`), removed unused screen legend numbers + added multi-plate count hint, tightened `.mp-plate-head` wrapping, and expanded field row click/touch hit area. All fixed.
- **Final.** 22 unit tests (`planner-core`) and 16 e2e tests (`planner` 10 + `transforms` 2 + `live-validation` 1 + `workbench` 3) pass; zero 390/1280 px overflow or console errors.

### T8 — qPCR Plate Planner (ported from `dev`, D-21)
- **Implementer.**
  - `tools/qpcr-plate-planner/` rebuilt on the v2 split layout: factor and
    gene rows (`labtools-rows.js`), keyboard-accessible combination toggles,
    `labtools-plate.js` coloured plate preview with an always-visible sample
    key, stat grid, result dock, autosave/restore.
  - `qpp-core.js` ports dev's `qpcrBuildSamples` / `qpcrPackPlates` /
    `qpcrToPlateLayout`; well-for-well parity with the 8-plate fixture.
  - `labtoolsWireWorkbench`: `?wbLoad=<id>` deep links, `saveItem()`,
    `loadById()`; "Open in Layout Planner →" / "Send to qPCR →" hand-offs.
  - qPCR Analysis holds a layout that arrives before a run (survives reload
    via sessionStorage) and applies it after import.
- **Code review.** 1 blocker, 3 should-fix, 2 nits:
  - **Blocker:** a multi-plate layout sent to qPCR Analysis mixed plates
    (names never match file-derived plate ids, so bare well ids from every
    plate overwrote each other). **Resolution:** a "Match plates" dialog
    (default by name, then by order) applies one plate per run plate; e2e
    asserts genes from two bands on the right wells.
  - Error ping-pong at 4 replicates; silent duplicate factor values;
    prototype-key names (`constructor`, `toString`); combination-id
    collisions; restore notice left over after a deep-link load. All fixed.
- **UI review.** No blockers; 5 should-fix, 7 nits:
  - Oval wells at tablet widths; sample identity tooltip-only; result far
    below inputs on phones (no dock); shouting pending callout lost on
    reload; two near-identical hub workflows. All fixed (round wells capped
    at 440 px, visible key, dock, "Layout waiting for a run", distinct
    workflows "Gene × sample plates → qPCR" / "Custom plate map → qPCR").
  - Nits: hand-off dialog wording, auto-lowering bands when replicates rise,
    out-of-range message, duplicate gene row flagged, "Ctrl · 6h" chips,
    anchor-band marker and band dividers, plain NTC checkbox. All fixed.
- **Final.** 292 unit and 130 e2e tests pass; snapshots unchanged.

### T9 — Drug Dosage goes live (D-22)
- **Implementer.** Rebuilt `tools/drug-dosage/` (`drug-core.js`, `index.html`,
  `tool.js`, new `tool.css`, `README.md`; `protocol-config.js` removed), new
  `dose-protocol` type, new shared prototype `assets/js/labtools-export-dir.js`
  and `assets/scripts/labtools-sort.{command,ps1}`; registry status `live`.
- **Tests.** `tests/unit/drug-dosage.test.mjs` (25), `tests/unit/export-dir.test.mjs`
  (5, runs the shell sorting script), new type test; `tests/e2e/drug-dosage.test.mjs`
  (5 flows, each in its own browser context). Hub/registry tests updated for
  "no paused tools".
- **Not yet done.** The independent code and UI reviews of D-19, and a manual
  check of the folder export in Chrome/Edge (headless tests cover only the
  download fallback) and of the PowerShell script on Windows.
- **Final.** 318 unit and 134 e2e tests pass (after the off-target warning fix).

### T10 — Stain Timer built-in protocols and step notes (D-23)
- **Implementer.** New `tools/stain-timer/stain-protocols.js` (17 sourced
  protocols); `stain-core.js` gains `note` in normalized steps, the protocol
  key and CSV, `stainPayloadStep`, `stainSeedBuiltins`,
  `stainMissingBuiltins`, and hour/day step-duration display; `tool.js` seeds
  built-ins once, adds the Note column, run-screen and step-list notes and
  **Restore built-ins**; `protocol` schema gets optional `note`.
- **Tests.** Unit: every built-in validates with no warnings, unique ids and
  names, spot checks of sourced times, seeding/restore semantics, Note CSV
  round-trip, payload note omission, duration formatting. E2E: built-ins
  seeded on a fresh browser, notes in editor, payload and run screen, delete
  survives reload, restore brings it back.
- **Not yet done.** The independent code and UI reviews of D-19.

### T11 — Thermal → Laser one-page workspace and shared file selection (D-24)
- **Implementer.** `labtools-common.js`: `labtoolsFileSignature`,
  `labtoolsFileListAdd/Remove/Move`. `labtools-ui.js`: `labtoolsDropzone`
  gains the injected Select button, replace confirm, multi-drop refusal,
  input reset and the opt-in `startIn`/`pickerId`/`pickerTypes` picker;
  new `labtoolsFileList`. `labtools.css`: `.lt-dropzone-actions`,
  `.lt-dropzone--compact`, `.lt-filelist-*`. Thermal → Laser rebuilt on
  `lt-main--workspace` (rail + canvas, sheet and PDF dialogs, parse cache by
  list entry, groups kept by size, measured preview sizing). Label
  Generator's loaded-zone grid fits the button. Follow-up fixes: the
  preview no longer shrinks on re-render (the space below the sheet was
  read from `scrollHeight`, which includes the empty area under short
  content); click / Shift-click swapped in both label tools with the shared
  tap-mode control.
- **Tests.** Unit: file-list helpers (duplicates by name + size, remove,
  clamped move, no mutation) and the new globals. E2E: shared zone (button,
  replace confirm and cancel, multi-drop refusal), file list (append,
  duplicate badge and toast, ↑, ✕, drag), Thermal → Laser D-24 flow (empty
  state, append + duplicate, kept placement, remove/reorder, non-PDF row,
  blocked export, fresh preview, sheet dialog, Start over; sheet width
  stable across cell clicks and group switches; click / Shift-click / tap
  mode in both label tools). Unit: tap-mode action, cell-click rules, stored
  mode.

### T12 — Dilution & Serial Dilution Planner (D-25)
- **Implementer.** New `tools/dilution-planner/`:
  - `dilution-core.js`: unit families, MW conversion, `dpSolveSingle`,
    `dpSerialPlan`, `dpCustomPlan`, `dpPreDilution`, formatting.
  - `tool.js`, `tool.css`, `index.html`, `README.md`.
  - Registry entry and the `solutions` category; the roadmap entry is
    removed.
  - `dilution-plan` schema; `dilution-planner` added to the `sample-list`
    producers/consumers and the `conc-data` consumers.
  - Fixture `tests/fixtures/dilution-plan.json`.
- **Tests.**
  - `tests/unit/dilution-planner.test.mjs` (17 tests); registry/types tests
    updated (new category, roadmap 6 entries, fixture).
  - `tests/e2e/dilution-planner.test.mjs` (8 tests); the hub card count goes
    from 11 to 12.
  - Full suites green: 337 unit, 143 e2e.
- **Self-review** against `reviewer-rules.md`. Screenshots at 360 px and
  1280 px, plus print media. These led to moving the table and strip into a
  full-width card and fixing the strip's arrow labels.
- **Multi-step amendment.**
  - Core: `dpMultiStepPlan` (regular and best), plus a second REUSE-NOTICE
    block with `DP_PIPETTES`, `dpPipetteFor`, `dpStepError` and
    `dpPlanError` (ISO 8655-2:2002 Table 1, read from the standard's text).
  - UI: the Multi-step tab, the plan choice box, available stock, the Single
    → Multi-step prompt, and the two new preferences.
  - Tests: 6 more unit tests (23 total) and 3 more e2e tests (11 total).
    Full suites green: 343 unit, 146 e2e.
  - During implementation the best-accuracy search first preferred eight 1:2
    steps and a "1:1" last step. Fixed with a minimum last fold of 1:2, a 6-step
    cap and the 25 % tolerance. It now gives bench-style plans (1:100 ×3 →
    1:10 for 10 mM → 1 nM) in ~30 ms.
- **Not yet done.** The independent code and UI reviews of D-19.

### T13 — Shared dilution core and the Simple calculator (D-26)
- **Implementer.**
  - Rebased `feat/dilution-planner` onto `dev` (D-24, drawn icons) and drew
    the Dilution Planner icon (tube series; new `solutions` accent `--viz-6`
    sky blue, tint `#daeefa`; ICON-GUIDE §4, §6, §7 updated).
  - `tools/dilution-planner/dilution-core.js` → `assets/js/labtools-dilution.js`
    (`dp*` → `labtoolsDil*`, `DP_*` → `LABTOOLS_DIL_*`; REUSE NOTICEs
    removed) plus `labtoolsDilDetect`, `labtoolsDilBalance`,
    `labtoolsDilBestVolumeUnit`, `labtoolsDilBestUnitIfAwkward`.
  - New `assets/js/labtools-dilution-ui.js` and
    `assets/css/labtools-dilution.css`.
  - Dilution Planner: Simple tab on the component, Options panel (nodes
    moved between the stock card/aside and the panel), mode-aware header
    buttons, Calculation log, stock/MW sync with the calculator, new
    `single` payload shape (fixture updated).
  - Issue #31 opened for the remaining migrations; #29 commented.
- **Tests.**
  - `tests/unit/dilution-planner.test.mjs` → `tests/unit/dilution.test.mjs`
    (26 tests: detection, balance tolerance and auto units added).
  - E2E (14 tests): scenarios 1–4, clear-to-solve, molar ↔ mass and
    problems, log CSV/copy/persistence/clear, round-trip of a calculated
    field; the existing low-volume, picker, Multi-step and available-stock
    tests moved onto the calculator.
  - Full suites green: 353 unit, 153 e2e; fixtures up to date.
- **Self-review.** Screenshots at 390 px and 1280 px (preview, calculated,
  options, Multi-step hand-off), no console errors.
- **Not yet done.** The independent code and UI reviews of D-19.

### T15 — Centrifuge Calculator (D-28)
- **Implementer.** New tool with `centrifuge-core.js`, the `equipment` category
  and the spinning-rotor icon (ICON-GUIDE §4, §6, §7). D-27 and T14 belong to
  the planner branch `feat/planner-fill-fields-reset`, so this entry skips them.
- **Tests.** `tests/unit/centrifuge-core.test.mjs` and
  `tests/e2e/centrifuge-calc.test.mjs`.
- **Not yet done.** The independent code and UI reviews of D-19.

### T16 — Buffer Recipes (D-30)
- **Implementer.** New tool with 47 recipes, the bottle-and-weigh-boat icon, and
  the roadmap entry removed.
- **Sources.** Read directly: Promega, Biomol, OpenWetWare, FDA and UC Merced.
  The other compositions were confirmed from search results. Cold Spring Harbor,
  QIAGEN, Agilent, Bio-Rad and Merck refuse automated requests, and Abcam,
  Sigma-Aldrich and R&D Systems timed out, so a person should open those links.
- **Interface redesign.** One ingredient table, index and rail finder, batch bar
  with pH (§6.13). Amounts, search, storage and hooks are unchanged;
  `buffer-core.js` gains `brPhTarget`. Checked by screenshot at 1280, 768, 390
  and 360 px, with the Workbench drawer open, and in print.
- **Tests.** `tests/unit/buffer-core.test.mjs`, `tests/e2e/buffer-recipes.test.mjs`.
- **Not yet done.** The independent code and UI reviews of D-19.

### T17 — Microplate Layout Planner ships Paint only; help clips play once (D-29, D-31)
- **Implementer.**
  - Fill (replicate, series) and Fields (add/rename/retype/delete) UI
    removed; the rail is one "Paint wells" card plus the legend.
    `planner-core.js`, the `plate-layout` payload, CSV, test hooks and
    storage keys are unchanged; imported or autosaved extra fields still
    paint and round-trip.
  - Shared `labtoolsHelpButton` / `labtoolsHelpDialog` ported from the
    preserved branch; steps play once and hold their last frame (checked per
    video frame), with Replay. One Paint topic, 4 steps, 15.5 s clip
    (173 KB) re-recorded on the Paint-only UI by `scripts/record-demos.mjs`.
  - The full version (D-27 and the help trial) is preserved on
    `feat/planner-fill-fields-reset`.
- **Code review.** No blockers; 3 should-fix, 2 nits: decision numbers
  clashed with the Centrifuge Calculator's D-28 (renumbered to D-29/D-30
  and rebased; D-30 became D-31 when Buffer Recipes merged first); missing review-log entry (this one); double-clicking "?"
  closed help at once (backdrop now needs mousedown and click on it);
  closing help mid-download leaked a blob URL and left the clip playing
  (cleaned up on close); unused test helper and a fixed sleep (now polls
  frames). All fixed, with e2e checks for the two bugs.
- **UI review.** No blockers; confirmed every step holds its last frame and
  Next continues without a jump. 1 should-fix, 4 nits: the Replay overlay
  covered the step's result (moved into the caption row); two captions
  promised more than the clip shows (rewritten to match); "Paint · Step n"
  read like Paint mode (one topic → "Step n of 4"); reduced motion showed
  the previous step's end (now shows this step's end frame). All fixed.
  Deferred: a tighter phone crop of the clip (§10).
- **Final.** 368 unit and 164 e2e tests pass; help tests pass 3 runs in a row.

## 10. Deferred and follow-ups

### Product & scientific follow-ups
1. ~~**Re-enabling Drug Dosage (D-15).**~~ Done: the owner made the tool live under D-22 (strict/regular modes, overrides with reasons, locked protocols, 2-hour responsibility acknowledgement).
2. **Drug Dosage volume-from-stock.** Computing injection volume (µL/mL) from a stock concentration (mg/mL) is still deferred (D-22). So is the shared Demo button for every tool.
3. **qPCR statistical method revisions (D-16).** Three pre-existing method behaviors were intentionally kept frozen so existing analyses and Prism templates stay reproducible, and require owner scientific sign-off + updated golden tests to change:
   - True paired t-test option (the current toggle pins the control group at fold 1 while running the same unpaired ΔCq t-test, now accurately labelled).
   - Multi-plate ΔCq pairing when a single biological sample's reference and target wells are split across plates.
   - Harmonizing efficiency-corrected group-mean fold (`base^-ΔΔCq`) with per-replicate Pfaffl ratios.
4. **Dark mode.** All shipped CSS now routes colors exclusively through `var(--token)` variables (D-01), making a dark theme straightforward to add as a token override layer.
5. **Shared plate renderer.** With Microplate Layout Planner, BCA Assay, and qPCR Analysis all using `labtools-plate.js` for formats and selection (D-10), a unified `LabPlate` renderer is now feasible as a future refactor if desired.
6. **Workbench drag-and-drop from drawer.** Still optional/deferred; click/keyboard Load via `labtoolsWireWorkbench` covers all cross-tool flows.
7. **Centrifuge Calculator extras (D-28).** Minimum radius (force at the top of the tube, k-factor) and matching a run time between rotors by k-factor.
8. **Buffer Recipes extras (D-30).** Send a recipe to Label Generator; import and export of own recipes.
9. **Help clips on phones (D-29).** The Paint clip is recorded at a 1000 px desktop layout, so on a 390 px phone its rail text is about 3–4 px. Record a tighter crop (plate + Paint card) or zoom per step.
10. **Planner Fill and Fields (D-27, D-31).** Replicate, series fill, the Fields editor, number fields and the field picker are preserved on `feat/planner-fill-fields-reset`; revive only as a simpler design.
11. **New tools.** The roadmap's seven entries, the candidates still only being considered, and the declined ideas all live in [TOOL-IDEAS.md](TOOL-IDEAS.md) with their briefs, open questions and proposed order (D-32). Nothing there is approved to build.

### Promotion candidates (collected from T1–T7 reports)
- **Accessible dropdown action menu (`.lt-menu` / `labtoolsMenu`)** — built locally as `.mp-menu` in Microplate Layout Planner (Export ▾ with roving arrow/Escape navigation and viewport clamping).
- **Status-coded checklist cards (`.lt-checklist`)** — built locally as `.qp-qc-list` / `.qp-qc-item` in qPCR Analysis (reused across Step 3 QC and Step 5 MIQE).
- **Excel multi-cell TSV paste handler** — built locally in BCA Assay manual tables; could promote into `labtools-rows.js` or `labtools-ui.js`.
- **Multi-choice / custom-body dialog** — built locally as `ddDialog` in Drug Dosage (three-way export guard, override-with-reason, blocking acknowledgement); `labtoolsConfirmDialog` / `labtoolsPromptDialog` cover only two buttons and one text field.
- **Export folders** — `assets/js/labtools-export-dir.js` is shared but only Drug Dosage uses it (D-22 prototype); other tools can adopt it for their exports.
- ~~**Concentration units, MW conversion, C₁V₁ and the ISO 8655 pipette-accuracy model (issue #29)**~~ — promoted to `assets/js/labtools-dilution.js` and `labtools-dilution-ui.js` (D-26). Moving the other tools onto it (Cell Seeding's `scSolveDilution` and seeding volumes, BCA loading, RT input volume, plate-map dilution labels) and moving `labtoolsFormatSci`/`labtoolsFormatCompact` out of `labtools-hemocytometer.js` is issue #31.
- **Sample-picker dialog** — built locally as `pickSample` in the Dilution Planner (choose one item of a multi-sample Workbench payload); Cell Seeding and RT Calculator take the first sample instead.
- **Editable dropdown (combobox)** — built locally as `mountCombo` in the Centrifuge Calculator (grouped options, filter while typing, free text).
- **Optional CSS consolidation** — `labtools-hemocytometer.css`, `labtools-rows.css`, and `labtools-labelsheet.css` are currently modular and documented in `DESIGN-GUIDE.md` §2.1; they can be merged into `assets/css/labtools.css` later if fewer HTTP requests are preferred.
