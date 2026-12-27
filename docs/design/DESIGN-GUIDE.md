# LabTools Design Guide (v2)

This is the build contract for every LabTools page. It defines the page
anatomy, the shared CSS components, the shared JavaScript APIs, and the
patterns every tool must follow. Decisions and the reasons behind them are in
[DESIGN-DELIVERY.md](DESIGN-DELIVERY.md); this file is the "how".

If a tool needs something this guide does not cover, build it locally inside
the tool, then list it as a *promotion candidate* in your hand-off so the lead
can decide whether it becomes shared. Do not invent a parallel shared
component.

---

## 1. Principles (apply to every screen)

| # | Principle | What it means in practice |
|---|---|---|
| P1 | **Answer first** | The primary result is the largest thing on screen and updates live as inputs change. No "Calculate" buttons for cheap calculations. |
| P2 | **Never lose work** | Working state autosaves locally and restores on reload with a visible "Restored · Start fresh" notice. Destructive actions confirm or can be undone. |
| P3 | **One anatomy** | Every tool uses the same app bar, page header, action placement, Workbench controls, status, toast and dialog patterns. A user who learns one tool knows where things are in all of them. |
| P4 | **Bench ergonomics** | Primary controls ≥ 40 px tall (44 px on touch), primary bench actions 48 px. Results readable at arm's length. Works at 360 px width. Enter advances through numeric inputs. |
| P5 | **Show the work, quietly** | Formulas, assumptions and help live in collapsible `lt-details`, not paragraphs of prose in the main flow. |
| P6 | **Guardrails, not surprises** | Inline validation per field, sanity warnings for implausible values, never `NaN`/`undefined` on screen (use `—`). |
| P7 | **One implementation** | Each helper exists once, in `assets/`. Tools never import from other tools. |
| P8 | **Contracts are sacred** | Workbench payloads, test hooks, test-referenced IDs/globals, export columns, parser outputs and storage keys are preserved or migrated, never silently changed. |

---

## 2. Files, loading order, and code layout

### 2.1 Shared files

| File | Kind | Owns |
|---|---|---|
| `assets/css/labtools.css` | CSS | Tokens, base, all `lt-` components, print + reduced-motion rules |
| `assets/css/labtools-hemocytometer.css` | CSS | Styles for the shared hemocytometer counting component |
| `assets/css/labtools-rows.css` | CSS | Styles for the shared editable ordered-rows table (stacked cards < 600 px) |
| `assets/css/labtools-dilution.css` | CSS | Styles for the shared C₁V₁ calculator (prefix `lt-dil-`; stacked < 720 px) |
| `assets/css/labtools-labelsheet.css` | CSS | Styles for the shared label-sheet preset picker and sheet preview |
| `assets/js/labtools-calc.js` | pure | Bench math + formatting (`fmt`, `fmtSig`, stats). No DOM. |
| `assets/js/labtools-common.js` | pure-ish | Escaping, CSV build/parse, text decode, storage, autosave, download/save, number parsing, misc utils. Must load in a Node `vm` without a DOM (no DOM access at load time). |
| `assets/js/labtools-registry.js` | data | Tool registry, categories, workflows, roadmap |
| `assets/js/labtools-icons.js` | data | Drawn SVG tool icons (`labtoolsToolIconSvg`); rules in [icons/ICON-GUIDE.md](icons/ICON-GUIDE.md) |
| `assets/js/labtools-ui.js` | DOM | App bar enhancement, tabs/steps, segmented, dropzone, file list, number steppers, dialogs, toast, status, restore notice, copy button, Enter-advance |
| `assets/js/labtools-types.js` | data | Workbench data-contract registry (unchanged API) |
| `assets/js/labtools-workbench.js` | DOM | Workbench store, drawer, picker, `labtoolsWireWorkbench` |
| `assets/js/labtools-plate.js` | pure + DOM binding | Plate formats, well IDs, selection model, pointer/keyboard selection binding |
| `assets/js/labtools-chart.js` | pure + DOM | Nice ticks, scales, palette, SVG/PNG export |
| `assets/js/labtools-hemocytometer.js` | DOM + pure | Shared counting component (cell-count, seeding-calc) |
| `assets/js/labtools-rows.js` | DOM | Editable ordered-rows table (stain-timer, drug-dosage) |
| `assets/js/labtools-dilution.js` | Pure | Dilution maths: units/MW, C₁V₁ detection and solver, multi-step/serial/custom plans, ISO 8655-2 pipette model (dilution-planner; D-26) |
| `assets/js/labtools-dilution-ui.js` | DOM | `labtoolsMountDilutionSolver`, the C₁V₁ calculator (dilution-planner; more tools in issue #31) |
| `assets/js/labtools-labelsheet.js` | pure + DOM | Label-sheet presets, geometry, placement plan, sheet preview (label tools) |
| `assets/js/labtools-label-presets.js` | data | Shipped label-sheet + thermal catalog |
| `assets/js/labtools-export-dir.js` | pure + DOM/IDB | Optional export folders (`<root>/<tool>/<sub>/`), flat-name download fallback (prototype, D-22; Drug Dosage) |
| `assets/scripts/labtools-sort.{command,ps1}` | script | Files flat-named downloads (`LabTools__<tool>__<sub>__<file>`) into folders |
| `assets/vendor/*.min.js` | vendor | Third-party code (pdf-lib, bwip-js), one copy each |

All shared JS is **plain script with globals** (no ES modules, no build) so pages
keep working from `file://`. Shared function names use the `labtools` prefix
(`labtoolsEscapeHtml`); shared data constants use `LABTOOLS_` (`LABTOOLS_REGISTRY`).

### 2.2 Standard `<head>`

```html
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cell Count · LabTools</title>
<link rel="stylesheet" href="../../assets/css/labtools.css" />
<script src="../../assets/js/labtools-calc.js"></script>       <!-- if needed -->
<script src="../../assets/js/labtools-common.js"></script>
<script src="../../assets/js/labtools-registry.js"></script>
<script src="../../assets/js/labtools-icons.js"></script>
<script src="../../assets/js/labtools-ui.js"></script>
<script src="../../assets/js/labtools-types.js"></script>
<script src="../../assets/js/labtools-workbench.js"></script>
<!-- optional shared modules (plate, chart, hemocytometer, rows, labelsheet,
     dilution + dilution-ui, export-dir) and their CSS -->
```

Tool code loads at the end of `<body>`: `<script src="./tool.js"></script>`.
Order rule: `labtools-types.js` before `labtools-workbench.js`; `common` before
`ui`; `registry` then `icons` before `ui`; shared modules before tool code.

### 2.3 Tool folder layout

```
tools/<tool-id>/
  index.html        markup + (optional) small <style> with tool-only rules
  tool.js           UI wiring, rendering, event binding, workbench + test hooks
  <id>-core.js      OPTIONAL pure logic (parsers, calculations) — no DOM;
                    loadable in node:vm for unit tests
  tool.css          OPTIONAL if tool-only CSS > ~150 lines
  README.md
```

Rules:
- **No inline event handlers** (`onclick=`, `oninput=`). Bind in `tool.js`
  with `addEventListener` (delegate on containers for repeated rows).
- **No global leakage**: wrap tool code in an IIFE or keep top-level names
  tool-prefixed. Only expose on `window` what tests or other scripts need,
  explicitly (`window.selectMode = selectMode; // test contract`).
- **No `style=""` attributes** except dynamic values (positions, colors from
  data). Use classes.
- **Colors only via tokens** (`var(--…)`). Data colors (plate groups, chart
  series) come from `--viz-*` / `LABTOOLS_PALETTE` or user data.
- Tool-only CSS selectors are prefixed with a short tool prefix
  (`.cc-`, `.sc-`, `.st-`, `.dd-`, `.rt-`, `.bca-`, `.qp-`, `.qpp-`, `.mp-`,
  `.lg-`, `.t2l-`, `.dp-`, `.cf-`, `.br-`). Never restyle `lt-` classes globally inside a
  tool page (e.g. no `.lt-btn { padding: … }` overrides). Use a modifier class
  instead.

---

## 3. Tokens

Existing color, radius, shadow and font tokens remain. v2 adds:

```css
/* spacing */
--sp-1: 4px;  --sp-2: 8px;  --sp-3: 12px; --sp-4: 16px; --sp-5: 20px;
--sp-6: 24px; --sp-8: 32px; --sp-10: 40px; --sp-12: 48px;
/* type (adds to existing --fs-2xs … --fs-xl) */
--fs-lg: 1.05rem; --fs-2xl: 1.5rem; --fs-3xl: 2rem;
--fs-hero: clamp(2rem, 1.2rem + 3.5vw, 3.25rem);
--fs-display: clamp(4rem, 2rem + 14vw, 11rem);   /* timer countdown */
/* controls */
--control-h: 40px; --control-h-sm: 32px; --control-h-lg: 48px;
/* focus */
--focus: #3366cc; --focus-ring: 0 0 0 3px rgba(51, 102, 204, 0.28);
/* semantic additions */
--text-on-accent: #ffffff; --red-dark: #b42318;
/* layers */
--z-appbar: 100; --z-drawer: 200; --z-dialog: 300; --z-toast: 400;
/* layout widths */
--w-narrow: 760px; --w-split: 1180px; --w-wide: 1440px;
/* categorical data palette (plates, charts) — color-blind-friendly order */
--viz-1 … --viz-10
```

`@media (pointer: coarse)` raises `--control-h` to 44px.

Breakpoints (media queries cannot use variables, so use only these):
**600px** (phone ↔ tablet), **960px** (single ↔ split column), **1280px**
(drawer docks, wide layouts).

Dark mode is out of scope for this release; keep every color behind a token so
it can be added later.

---

## 4. Page anatomy

```html
<body data-tool="cell-count">
  <header class="lt-appbar">
    <a class="lt-appbar-brand" href="../../index.html">🔬 LabTools</a>
    <span class="lt-appbar-sep" aria-hidden="true">/</span>
    <span class="lt-appbar-title">Cell Count</span>
    <div class="lt-appbar-actions" data-lt-appbar-actions></div>
  </header>

  <main class="lt-main lt-main--split" id="main">
    <header class="lt-page-header">
      <div class="lt-page-heading">
        <h1 class="lt-page-title"><span class="lt-page-icon" data-tool-icon="cell-count" aria-hidden="true"></span>Cell Count</h1>
        <p class="lt-page-desc">Hemocytometer count with Trypan Blue viability.</p>
      </div>
      <div class="lt-page-actions">
        <button class="lt-btn lt-btn-secondary lt-btn-sm" id="wb-load-btn" type="button">Load from Workbench</button>
        <button class="lt-btn lt-btn-secondary lt-btn-sm" id="wb-save-btn" type="button">Save to Workbench</button>
      </div>
    </header>

    <!-- optional workflow steps -->
    <!-- layout content -->
  </main>

  <footer class="lt-footer">LabTools · runs entirely in your browser</footer>
</body>
```

- `data-tool` on `<body>` must equal the registry id. `labtools-ui.js` uses it
  to record "recent tools" and fill the app-bar tool menu.
- The Workbench drawer toggle is injected by `labtools-workbench.js` into
  `[data-lt-appbar-actions]` as a labeled button with an item-count badge.
- Only include the Workbench Save/Load buttons the tool supports. Order:
  **Load** then **Save**. Tool-specific actions (Reset, Help, Print) follow,
  separated by `.lt-page-actions-sep`.
- **Reset / Start over** lives in the page header actions as
  `lt-btn lt-btn-ghost lt-btn-sm`, always behind a confirm dialog when there is
  data to lose.

### 4.1 Layout variants (`.lt-main--*`)

| Variant | Max width | Use for | Structure |
|---|---|---|---|
| `--narrow` | `--w-narrow` | Single-flow forms, timers in setup | One column of cards |
| `--split` | `--w-split` | Calculators with a live result | `.lt-split` → `.lt-split-main` (inputs) + `.lt-split-aside` (sticky results). Stacks at < 960px with results **after** inputs, plus optional `.lt-result-dock` |
| `--wide` | `--w-wide` | Data-heavy analysis (tables, charts) | Steps/tabs + full-width cards; may use `.lt-split` inside |
| `--workspace` | 100% | Canvas tools (planner, label designer) | `.lt-workspace` grid: optional left rail, canvas, right rail; the page scrolls normally at < 960px |

### 4.2 Workflow steps

Multi-stage tools use numbered steps (tabs with order). The user can move
freely between steps that are enabled; a step is disabled only when it has no
meaningful content yet (e.g. "Results" before data exists).

```html
<nav class="lt-steps" role="tablist" aria-label="Workflow" id="flow">
  <button class="lt-step" role="tab" type="button" id="tab-data" aria-controls="panel-data" aria-selected="true">
    <span class="lt-step-num">1</span><span class="lt-step-label">Data</span>
  </button>
  <button class="lt-step" role="tab" type="button" id="tab-layout" aria-controls="panel-layout" aria-selected="false">
    <span class="lt-step-num">2</span><span class="lt-step-label">Layout</span>
  </button>
</nav>
<section class="lt-tabpanel" role="tabpanel" id="panel-data" aria-labelledby="tab-data">…</section>
<section class="lt-tabpanel" role="tabpanel" id="panel-layout" aria-labelledby="tab-layout" hidden>…</section>
```

Plain (unnumbered) tabs use `.lt-tabs` / `.lt-tab` with the same JS. A step
can carry `.is-done` (check mark replaces the number) and `aria-disabled`.

---

## 5. Components (CSS)

### 5.1 Surfaces
- `.lt-card` — white surface, `--sp-6` padding (`--sp-4` < 600px).
  `.lt-card--subtle` (inset, no shadow), `.lt-card--flush` (no padding, for tables).
- `.lt-card-header` — flex row: `.lt-card-title` (h2, `--fs-lg`, 700) + optional actions.
- `.lt-card-desc` — muted line under a title.
- `.lt-section-title` (h3) for sub-sections inside a card; `.lt-section-label`
  remains the small uppercase eyebrow.
- `.lt-stack` (vertical gap `--sp-4`), `.lt-stack--sm` / `--lg`;
  `.lt-row` (horizontal flex, wrap, gap `--sp-3`, align center);
  `.lt-grid-2`, `.lt-grid-3` (responsive, collapse < 600px);
  `.lt-form-grid` (auto-fit fields, existing).

### 5.2 Buttons
- `.lt-btn` + one variant: `.lt-btn-primary` (one per view), `.lt-btn-secondary`
  (outlined, surface fill), `.lt-btn-ghost` (quiet), `.lt-btn-danger`.
- Sizes: `.lt-btn-sm`, default, `.lt-btn-lg` (bench primary actions).
  `.lt-btn-block` for full width, `.lt-btn-icon` for square icon buttons
  (must have `aria-label`).
- `:disabled` / `[aria-disabled="true"]` styled; `:focus-visible` ring.
- Use `<button type="button">` always (forms are not submitted).

### 5.3 Fields
```html
<div class="lt-field">                                 <!-- add .is-invalid / .is-warning -->
  <label class="lt-label" for="df">Dilution factor <span class="lt-opt">optional</span></label>
  <div class="lt-input-group">
    <input class="lt-input lt-input-float" id="df" type="text" inputmode="decimal" />
    <span class="lt-input-addon">×</span>
  </div>
  <p class="lt-help">Trypan Blue 1:1 → 2</p>
  <p class="lt-field-msg" aria-live="polite"></p>     <!-- message shown when invalid/warning -->
</div>
```
- `.lt-input`, `.lt-select`, `.lt-textarea`, sizes `.lt-input-sm`.
- Numeric entry: prefer `type="text" inputmode="decimal"` (or `numeric`) parsed
  with `labtoolsParseNumber` so commas/spaces are tolerated; existing
  `type="number"` inputs referenced by tests may stay.
- `.lt-number` stepper wrapper: `<div class="lt-number"><button data-step="-1" aria-label="Decrease">−</button><input …><button data-step="1" aria-label="Increase">+</button></div>` enhanced by `labtoolsNumberSteppers(root)`.
- `.lt-checkbox-row` (existing), `.lt-choice-chip` (checkbox/radio styled as a chip).

### 5.4 Choice controls
- `.lt-segmented` + `.lt-segmented-btn` — radiogroup of 2–5 options
  (`role="radiogroup"` / `role="radio"`, `aria-checked`, `.active`).
- `.lt-pill-group` / `.lt-pill` — small inline unit pickers (same ARIA as segmented).
- `.lt-tile-group` / `.lt-tile` — large visual choice cards (counting modes,
  vessel presets, sheet presets). Same radiogroup semantics.

### 5.5 Results
```html
<div class="lt-result-hero" aria-live="polite">
  <div class="lt-result-label">Live cells</div>
  <div class="lt-result-value">2.40 × 10⁶<span class="lt-result-unit">cells/mL</span></div>
  <div class="lt-result-sub">92% viable · 4.80 × 10⁶ total</div>
</div>
<div class="lt-stat-grid">
  <div class="lt-stat is-good">
    <div class="lt-stat-label">Viability</div>
    <div class="lt-stat-value">92<span class="lt-stat-unit">%</span></div>
  </div>
</div>
```
- Tones on `.lt-result-hero` / `.lt-stat`: `.is-good`, `.is-warn`, `.is-bad`,
  `.is-muted` (placeholder state).
- `.lt-result-dock` — sticky bottom bar on phones (< 960px) that mirrors the
  hero value so it stays visible while editing inputs. Hidden ≥ 960px.
- `.lt-callout` — a prominent "do this at the bench" instruction block
  (e.g. "Mix 3.70 mL cells + 6.30 mL medium"). Larger text than an alert.

### 5.6 Tables
- `.lt-table-wrap` (horizontal scroll, rounded border) → `table.lt-table`.
- Modifiers: `.lt-table--compact`, `.lt-table--sticky` (sticky header — only
  works inside `.lt-table-wrap--scroll`, which bounds the height and scrolls
  both axes; a plain `.lt-table-wrap` scrolls horizontally only).
- Cells: `.num` (right-aligned, tabular numbers), `.lt-table-input` (inline
  edit input), row states `tr.is-selected`, `tr.is-excluded` (struck/muted),
  `tr.is-warn`, `tr.is-bad`.

### 5.7 Feedback
- `.lt-alert` + `-info | -success | -warn | -danger` (existing) with optional
  `.lt-alert-title` and actions row. Hide with the `hidden` attribute.
- `.lt-status` inline status text with `[data-tone="info|success|warn|danger"]`;
  set via `labtoolsSetStatus`.
- `.lt-badge` + `-default | -green | -blue | -yellow | -red`.
- `.lt-empty` — empty state (icon, title, one line, optional action).
- `.lt-restore` — restore-session notice (rendered by `labtoolsRestoreNotice`).
- `.lt-help-btn`, `.lt-help-dialog` — app-bar "?" and step-by-step help clips
  (rendered by `labtoolsHelpButton` / `labtoolsHelpDialog`, D-29).
- `.lt-toast` — rendered by `labtoolsToast`; never style per tool.
- `.lt-dialog` — `<dialog>` styling for `labtoolsPromptDialog` / `labtoolsConfirmDialog`.

### 5.8 Data import
- `.lt-dropzone` — drop target with icon, title, sub-text and a visually
  hidden `<input type="file">`; states `.is-dragover`, `.is-loaded`.
  `labtoolsDropzone` appends `.lt-dropzone-actions` with a visible
  **Select file…** button (D-24); `.lt-dropzone--compact` is the one-row
  variant used under file lists and in rails. Paste support is a separate
  `.lt-textarea` under a `lt-details` "Paste instead" disclosure.
- `.lt-filelist` — ordered file list rendered by `labtoolsFileList`: rows
  `.lt-filelist-item` (`.is-duplicate`, `.is-error`, drag states) with order
  number, name + meta, ✕ and optional drag handle + ↑/↓, followed by a
  compact add zone.

### 5.9 Disclosure, actions, misc
- `details.lt-details > summary` — collapsible help / advanced settings.
- `.lt-actions` — wrap row of action buttons under a result or table.
- `.lt-actionbar` — sticky bottom action bar for workspace tools.
- `.lt-toolbar` — compact control row (existing `.lt-toolbar-row` alias).
- `.lt-kbd` — keyboard hint.
- `.lt-swatch` — color dot/square (`--swatch` custom property).
- `.lt-sheet-*`, `.lt-legend-*` — label-sheet preview (existing).

### 5.10 Print
Shared print rules hide `.lt-appbar`, the Workbench UI, `.lt-page-actions`,
`.lt-actions`, `.lt-actionbar`, `.lt-dropzone`, `.lt-steps`, toasts and
`.lt-no-print`; show `.lt-print-only`; flatten cards (no shadow, thin border);
avoid page breaks inside `.lt-card` and `tr`; `.lt-print-break` forces a
break. Tools with a bench sheet render it into a `.lt-print-only` container
and call `window.print()`.

### 5.11 Legacy classes
All v1 legacy classes (`.lt-nav`, `.card`, `.btn-reset`, `.lt-page-body`,
`.lt-tool-title`, `.lt-tool-subtitle`, `.step-bar`/`.step-pip`/`.step-panel`,
`.mode-*`, `.group-block`, `.count-*`, `.params-row`, `.result-box`/`.r-*`,
`.action-row`, and the section 21a compat rules) have been removed from
`assets/css/labtools.css` following completion of the v2 migration (D-20).
**New code must not reintroduce them.**

---

## 6. Shared JavaScript APIs

Signatures below are the contract. Implementations must be dependency-free,
defensive (never throw on bad input unless documented), and documented with
JSDoc.

### 6.1 `labtools-common.js`
Existing (keep): `labtoolsDownloadBlob`, `labtoolsDownloadText`,
`labtoolsReadFileAsArrayBuffer`, `labtoolsCopyText`, `labtoolsSafeJsonParse`.

New:
```js
labtoolsEscapeHtml(value) → string                 // & < > " ' escaped; null/undefined → ''
labtoolsCsvCell(value, { guard = true } = {}) → string
  // Quotes when needed (comma, quote, CR/LF, leading/trailing space).
  // guard: prefix a ' to NON-NUMERIC strings starting with = + - @ \t \r
  // (formula-injection). Numbers and numeric strings like "-1.23" are untouched.
labtoolsToCsv(rows, { eol = '\r\n', guard = true } = {}) → string   // rows: any[][]
labtoolsParseCsv(text, { delimiter = 'auto', skipEmptyLines = false } = {}) → string[][]
  // RFC-4180: quoted fields, escaped quotes, CR/LF, multi-line quoted fields,
  // strips UTF-8 BOM. delimiter 'auto' picks tab/comma/semicolon from the
  // first ~10 non-blank lines.
labtoolsDecodeText(arrayBuffer) → string            // UTF-8 / UTF-16LE/BE (BOM or null-byte sniff);
                                                    // invalid UTF-8 falls back to Windows-1252
labtoolsParseNumber(value) → number                 // "1,500" → 1500, " 2.5e6 " → 2500000, "" → NaN
labtoolsToNumber(value, fallback) → number          // parseNumber with fallback for NaN
labtoolsClamp(n, min, max) → number
labtoolsSlugify(text) → string                      // "My Plate 1" → "my-plate-1"
labtoolsDebounce(fn, ms) → function (with .flush() and .cancel())
labtoolsRelativeTime(ts) → string                   // "just now", "5m ago", …
labtoolsFormatTimestamp(ts) → string                // "2026-12-07 14:05"
labtoolsContrastText(hex) → '#000000'|'#ffffff'     // handles #abc and #aabbcc
labtoolsRequireGlobal(name, message) → boolean      // false + console.error if window[name] missing
labtoolsSaveFile(filename, blob, { description, accept } = {}) → Promise<'saved'|'downloaded'|'cancelled'>
  // File System Access save picker when available, else labtoolsDownloadBlob.
labtoolsFileSignature(file) → string                // name + size: identity for "added twice"
labtoolsFileListAdd(list, files) → { list, added, duplicates }
labtoolsFileListRemove(list, id) → list
labtoolsFileListMove(list, id, toIndex) → list      // index clamped
  // Pure model behind labtoolsFileList (D-24). Entries { id, file, name, size,
  // duplicate }; duplicate = an earlier entry has the same signature.

labtoolsStore = {
  get(key, fallback), set(key, value) → boolean, remove(key), keys(prefix) → string[]
}   // JSON, try/catch around every access (private mode / quota) — never throws

labtoolsAutosave({ key, getState, applyState, debounceMs = 400, version = 1 })
  → { restore() → { restored: boolean, savedAt: number|null },
      schedule(),        // debounced save; call after every state change
      saveNow(),
      clear() }
  // Stored envelope: { v: version, savedAt, state }. Mismatched version → ignored.

labtoolsIsOwnStorageKey(key) → boolean   // `labtools:`/`-`/`.`/`_` prefix or LABTOOLS_EXTRA_STORAGE_KEYS
labtoolsCountStoredKeys() → number        // LabTools keys in localStorage + sessionStorage
labtoolsClearAllData({ blockedWaitMs = 3000 } = {})
  → Promise<{ keys, databases: [{ name, status: 'deleted'|'blocked'|'failed'|'unsupported' }] }>
  // The hub's "Clear all data": removes LabTools keys from both storages and
  // deletes LABTOOLS_DATABASES. Other sites' keys on the origin are kept.
```

Storage key convention: `labtools:<tool-id>:<purpose>:v<n>`
(e.g. `labtools:cell-count:session:v1`). Existing keys keep their names; if a
key must change, read the old key once and migrate. A key outside the
`labtools` prefix must be listed in `LABTOOLS_EXTRA_STORAGE_KEYS`, and a new
IndexedDB database in `LABTOOLS_DATABASES`, or "Clear all data" misses it
(`tests/unit/common.test.mjs` checks every `*KEY = '…'` constant).

### 6.2 `labtools-ui.js`
```js
labtoolsToast(message, { tone = 'info', duration = 2600, action: { label, onAction } } = {})
  → { dismiss(), el }
  // role="status" live region; queue-safe. window.showToast delegates here.
  // action adds a button (e.g. Undo) and makes the default duration 6000 ms;
  // duration 0 = sticky.
labtoolsSetStatus(el, message, tone = 'info')        // fills a .lt-status element; '' hides it
labtoolsTabs(navEl, { onChange(id, prevId), initial, canLeave(fromId, toId) → boolean|Promise<boolean> } = {})
  → { select(id), current(), setDone(id, bool), setDisabled(id, bool) }
  // Works for .lt-steps and .lt-tabs. Arrow keys / Home / End move focus;
  // panels toggled via [hidden]; ids are the tab button ids without 'tab-' prefix.
labtoolsSegmented(el, { value, onChange(value) } = {})
  → { get(), set(value, { silent }) }               // radiogroup semantics, arrow keys
labtoolsDropzone(el, { input, accept, multiple = false, onFiles(files), buttonLabel,
                       confirmReplace = true, startIn, pickerId, pickerTypes })
  → { reset(), setLoaded(label), open() }
  // Injects a visible "Select file…"/"Select files…" button (the keyboard
  // control); clicking the zone also opens the picker; drag-over styling;
  // drop and input 'change' both call onFiles(FileList as Array). Tests
  // dispatch 'change' on the input directly, so all parsing must hang off
  // onFiles. Single-file zones refuse a multi-file drop (toast) and, after
  // setLoaded(), confirm before a new file replaces the loaded one.
  // startIn (opt-in, e.g. 'downloads') uses the File System Access picker
  // where available: startIn first, then the last folder for pickerId.
labtoolsFileList(el, { accept, reorderable = false, title, sub, buttonLabel, label,
                       describe(entry) → { meta, error }, onChange(entries),
                       startIn, pickerId, pickerTypes })
  → { add(files), files(), remove(id), move(id, index), clear(), refresh(), open() }
  // Ordered multi-file list (D-24): drops and Select always append; ✕ removes;
  // reorderable adds drag + ↑/↓. Same name + size → added, flagged
  // "Duplicate", toast. Entries come from labtoolsFileListAdd (common).
labtoolsNumberSteppers(root)                         // enhance every .lt-number; dispatches 'input'
labtoolsEnterAdvances(root, { onLast } = {})         // Enter in an input/select focuses the next field
labtoolsCopyButton(button, getText)                  // copies, shows "Copied" feedback, toast on failure
labtoolsPromptDialog({ title, label, value = '', confirmText = 'Save', placeholder }) → Promise<string|null>
labtoolsConfirmDialog({ title, message, confirmText = 'Confirm', danger = false, confirmPhrase }) → Promise<boolean>
  // confirmPhrase: a field the user must type the phrase into (exact, case-
  // sensitive) before the (red) confirm button enables — for irreversible actions.
labtoolsRestoreNotice(container, { savedAt, onStartFresh, message }) → { dismiss() }
  // Inserts a .lt-restore notice as the container's first child.
labtoolsHelpButton({ toolId, onOpen, label }) → { button, seen(), markSeen() } | null
  // "?" after Workbench in the app bar; a dot until first opened
  // (labtools:<toolId>:help-seen:v1). Never opens by itself.
labtoolsHelpDialog({ title, startTopic, topics: [{ id, title, video, poster, steps: [{ caption, start, end }] }] }) → Promise<void>
  // Each step is a segment of one muted clip; it plays once and holds its
  // last frame (D-29). Replay button; no autoplay with reduced motion;
  // topic chips only when there are 2+ topics. Clips: scripts/record-demos.mjs.
labtoolsInitPage()                                   // auto-runs on DOMContentLoaded:
  // records recent tool (body[data-tool]), builds app-bar tool menu from the registry,
  // sets aria-current, wires the skip link.
labtoolsRecentTools() → string[]                     // recently opened registry ids, newest first (max 8)
```

### 6.3 `labtools-workbench.js`
Existing API is unchanged (`window.workbench.*`, `showPicker`, `showToast`,
`wbTypes`, `labtoolsRegisterTestHooks`). New:

```js
// Declare types ONCE with a literal call (unit tests scan tool files for it):
labtoolsRegisterToolTypes('cell-count', ['sample-list'], []);

labtoolsWireWorkbench({
  tool,                                // registry id
  produces, consumes,                  // OPTIONAL — default to the tool's labtoolsRegisterToolTypes declaration
  saveButton, loadButton,              // element or selector; omit when unsupported
  serialize,                           // () → payload | null   (null → "Nothing to save yet")
  saveType,                            // string, or (payload) → type when produces.length > 1
  suggestLabel,                        // () → default name
  metadata,                            // optional () → object
  apply,                               // (data, type, item) → void | Promise; throw → error toast
  hasData,                             // optional () → boolean; true → confirm before replacing on load
}) → { save(), load() }
```
Save flow: serialize → prompt dialog (prefilled with `suggestLabel()`) →
if the name exists, confirm "Replace existing item?" → `workbench.put` →
toast "Saved “name” to Workbench". Validation failures show the first schema
error in a danger toast. Load flow: compatible items only (by `consumes`),
empty → info toast naming the needed types; picker → optional replace
confirm → `apply` → toast "Loaded “name”".

Drawer: docked on the **right**, toggled by the app-bar "Workbench" button
(count badge, `aria-expanded`, `aria-controls`), closes on Escape and returns
focus. No re-parenting of `<body>`: at ≥ 1280px the open drawer reserves
space via `body.wb-drawer-open { padding-right: var(--wb-drawer-w) }`; below
that it overlays without a scrim. The closed drawer is `inert`. Items are
focusable; rename via a button (not double-click only); delete offers Undo in
the toast. Picker is a labelled dialog with focus trap, keyboard selection,
and a title naming the accepted types.

Tools size their canvases from their container (ResizeObserver), never from
`window.innerWidth`, so the docked drawer does not break layout.

### 6.4 `labtools-registry.js`
```js
LABTOOLS_CATEGORIES = [{ id, name, description }]
LABTOOLS_REGISTRY = [{
  id, name, icon, category, path,            // path relative to repo root, e.g. 'tools/cell-count/'
  summary,                                   // one sentence, ≤ 110 chars
  keywords: [],                              // search aliases
  status: 'live' | 'beta' | 'paused',
  statusNote,                                // optional, shown for non-live
  produces: [], consumes: [],                // mirrors labtools-types.js declarations
}]
LABTOOLS_WORKFLOWS = [{ id, name, steps: [toolId, …], note }]
LABTOOLS_ROADMAP = [{ name, icon, summary }]
labtoolsGetTool(id) → entry | null
labtoolsToolHref(id, fromRoot = false) → relative URL from the current page
```
Every tool page and the hub load it. A unit test asserts registry ids match
`tools/*/` folders and that produces/consumes match `labtools-types.js`.

Every tool also has a drawn SVG icon in `labtools-icons.js`
(`labtoolsToolIconSvg(id, { size, weight, label })`). The hub cards and
workflow chips, the app-bar Tools menu and the page title (an empty
`<span class="lt-page-icon" data-tool-icon="<id>">`, filled by
`labtoolsInitPage`) render it; `icon` (emoji) is the fallback when no drawing
exists. A new tool needs a drawing made to
[icons/ICON-GUIDE.md](icons/ICON-GUIDE.md), saved as
`icons/tools/<id>.svg` and copied into `labtools-icons.js`; a unit test keeps
the two identical.

### 6.5 `labtools-plate.js`
Shared plate *model and interaction*. Rendering stays in each tool (DOM grid,
SVG, canvas) because each tool draws different content.

```js
LABTOOLS_PLATE_FORMATS                       // '6','12','24','48','96','384','1536' → { rows, cols }
labtoolsPlateFormat(type) → { type, rows, cols, rowLabels[], colLabels[], wellCount }
labtoolsRowLabel(rowIndex) → 'A'…'Z','AA'…'AF'
labtoolsWellId(rowIndex, colIndex) → 'B12'
labtoolsParseWellId(id) → { row, col } | null      // accepts 'B12', 'b12', 'B012'
labtoolsNormalizeWellId(id) → 'B12' | null
labtoolsWellsInRect(a, b) → string[]              // a, b: well ids or {row,col}; row-major
labtoolsSortWellIds(ids, order = 'row') → string[] // 'row' (A1,A2…) or 'col' (A1,B1…)
labtoolsWellSelection({ format, onChange }) → {
  has(id), values() → string[], size, anchor, focus,
  set(ids), add(ids), remove(ids), toggle(id), clear(), selectAll(),
  selectRow(r, additive), selectCol(c, additive), selectRect(a, b, additive),
  moveFocus(dRow, dCol, extend)               // keyboard navigation; extend = shift
}
labtoolsBindPlateSelection(container, {
  selection,
  wellFromTarget(el) → id | null,             // map DOM/SVG target to a well id
  rowFromTarget(el) → index | null,           // header hit-tests (optional)
  colFromTarget(el) → index | null,
  onActivate(id),                             // optional: Enter/double-click on a well
  dragMode = 'rect',                          // 'rect' | 'paint'
}) → { destroy() }
  // Pointer events with pointer capture + elementFromPoint (touch works),
  // click / shift-click rect / ctrl|cmd-click toggle / drag rect / header select,
  // keyboard: arrows, shift+arrows, Ctrl/Cmd+A, Escape. Sets touch-action:none
  // on the container. Tools re-render only on selection onChange.
```

**Recommended plate markup and focus pattern** (binder default). The plate
container is the single tab stop. The binder maintains `aria-activedescendant`,
`aria-selected`, `data-focus`, `tabindex="-1"` on focusable wells, an
`aria-label` fallback (or `wellLabel(id)`), `data-modality`
(`keyboard|pointer`) and `data-drag` (`replace|add|subtract`) — even across
re-renders.

```html
<div class="xx-plate" role="grid" aria-multiselectable="true" aria-label="96-well plate">
  <div role="row" class="xx-plate-row"><span role="presentation"></span>
    <div role="columnheader" data-col-header="0"><button type="button" tabindex="-1">1</button></div>…</div>
  <div role="row" class="xx-plate-row">
    <div role="rowheader" data-row-header="0"><button type="button" tabindex="-1">A</button></div>
    <div role="gridcell" data-well="A1">A1</div>…</div>
</div>
<!-- .xx-plate-row { display: contents; } for CSS-grid layouts -->
<!-- SVG: <svg role="grid"> → <g role="row"> → <text role="columnheader|rowheader" data-*-header>
     and <circle role="gridcell" data-well="A1"> -->
```

- Style focus with `.xx-plate[data-modality="keyboard"]:focus [data-focus]`
  and selection with `[aria-selected="true"]`.
- Render *inside* the container — never replace the container element.
- One selection + binder per plate; multi-plate views use the event's
  `source`/`additive` context to clear other plates on a plain click.
- Light visual updates in `onChange`, heavy re-renders (charts, tables) in
  `onGestureEnd`; for 384/1536 update well attributes in place.
- Touch default `touchDrag: 'longpress'` (swipe scrolls, tap selects, hold
  then drag selects); `binder.setOptions({ touchTapMode: 'toggle' })` for a
  touch "multi-select" switch.
- Modifiers: ctrl/cmd-click toggles, ctrl/cmd-drag adds, alt-drag subtracts.
  Keyboard: arrows, shift+arrows, ctrl/cmd+arrows move cursor only, Space
  toggles, Shift+Space row, Ctrl/Cmd+Space column, Home/End, Ctrl+Home/End,
  PageUp/Down, Ctrl/Cmd+A, Escape.
- Document-level shortcuts must check `event.defaultPrevented`; use
  `onActivate` rather than per-well click listeners.
- Full option list: header of `assets/js/labtools-plate.js`.

### 6.6 `labtools-chart.js`
```js
LABTOOLS_PALETTE                              // 10 categorical colors (= --viz-1…10)
labtoolsNiceTicks(min, max, count = 5) → { ticks: number[], step, min, max }
labtoolsScaleLinear([d0, d1], [r0, r1]) → fn  // fn(v); fn.invert(px)
labtoolsScaleLog([d0, d1], [r0, r1], base = 10) → fn
labtoolsFormatTick(v, step) → string
labtoolsSvgToString(svgEl) → string           // inlines computed CSS variables & styles
labtoolsExportSvg(svgEl, filename)
labtoolsSvgToPng(svgEl, { scale = 2, background = '#ffffff' }) → Promise<Blob>
labtoolsExportPng(svgEl, filename, opts)
```

---

## 7. Patterns

### 7.1 Autosave + restore
1. Build UI with defaults.
2. `const saver = labtoolsAutosave({ key, getState, applyState });`
3. `const r = saver.restore(); if (r.restored) labtoolsRestoreNotice(main, { savedAt: r.savedAt, onStartFresh: reset });`
4. Call `saver.schedule()` after every state change; `saver.clear()` on reset.
Never autosave binary file contents (PDFs) or data over ~1 MB; persist the
derived/edited state instead.

### 7.2 Workbench
Declare types with one literal `labtoolsRegisterToolTypes('<id>', [...], [...])`
call (in `tool.js` or `index.html` — unit tests scan both, so keep the arrays
literal), then wire with `labtoolsWireWorkbench({ tool: '<id>', … })`, omitting
`produces`/`consumes`. Keep the existing button ids
`#wb-save-btn` / `#wb-load-btn`. Test hooks stay registered separately with
`labtoolsRegisterTestHooks(tool, { serialize, apply, state, … })`, using the
same functions as the wiring.

### 7.3 File import
`lt-dropzone` + hidden input (keep existing ids like `#fileInput`); parse in
`onFiles`; on success call `setLoaded()` with the file name and a summary, so
the zone collapses to a compact row that keeps its **Select file…** button;
picking another file then asks before replacing (D-24). On failure show an
inline `lt-alert-danger` (never `alert()`). Tools that combine several files
in order use `labtoolsFileList` (always appends; ✕, optional reordering).

### 7.4 Exports
`labtoolsToCsv` + `labtoolsDownloadText` (CSV) and `labtoolsSaveFile`
(binary). Preserve existing column orders and file names. New columns are
appended at the end. Copy buttons use `labtoolsCopyButton`; copying a table
for spreadsheets uses TSV.

### 7.5 Validation & warnings
- Field-level: toggle `.is-invalid` / `.is-warning` on `.lt-field` and fill
  `.lt-field-msg`. Results show `—` and a muted hero while invalid.
- Sanity warnings (implausible but allowed values) use `lt-alert-warn` next to
  the result and never block.
- Blocking errors (impossible requests) use `lt-alert-danger` and set the hero
  to `.is-bad`.

### 7.6 Destructive actions
Use `labtoolsConfirmDialog({ danger: true })`. Prefer undo for frequent
actions (deleting a row, clearing wells): perform immediately, then toast
with an Undo action when the tool supports history. For an irreversible,
far-reaching action (the hub's "Clear all data") add `confirmPhrase` so the
user types a phrase before it runs.

### 7.7 Keyboard & accessibility checklist
- Every interactive element is a `<button>`, `<a>`, or form control.
- Visible focus on everything (`:focus-visible`).
- Groups of choices are radiogroups with arrow-key support.
- Icon-only buttons have `aria-label`.
- Live results use `aria-live="polite"`.
- Dialogs trap focus and restore it on close.
- Color is never the only signal (pair with text/icon).

---

## 8. Definition of done (per tool)

- [ ] Uses the page anatomy, layout variant and components in this guide; no
      legacy classes; no inline handlers; no global `lt-` overrides.
- [ ] Duplicated helpers replaced with shared ones (escape, CSV, download,
      copy, number parsing, status, storage, plate/chart helpers where relevant).
- [ ] Autosave/restore implemented per the tool brief.
- [ ] Workbench via `labtoolsWireWorkbench`; test hooks preserved.
- [ ] All contracts in the tool brief preserved (or migration documented).
- [ ] Works at 360 px and 1280 px; no horizontal page scroll except inside
      `.lt-table-wrap` / canvases.
- [ ] No console errors; `npm run test:unit` and the tool's e2e tests pass.
- [ ] New pure logic has unit tests; new user flows have e2e coverage.
- [ ] Tool README updated (usage, data handling, storage keys).
