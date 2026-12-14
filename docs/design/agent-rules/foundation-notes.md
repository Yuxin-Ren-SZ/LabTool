# Foundation hand-off notes (read before building a tool)

Collected from the F1 (shell) and F2 (plate/chart) implementers and their
reviews. The JSDoc headers in each `assets/js/labtools-*.js` file are the
authoritative reference; these are the gotchas.

## Shell (F1)
- `body[data-tool]` must equal your registry id (see `assets/js/labtools-registry.js`),
  otherwise "recent tools" and the app-bar Tools menu won't mark your page.
- App bar: the Workbench toggle is injected into `[data-lt-appbar-actions]`;
  the Tools menu is inserted before it. Don't build either yourself.
- **Never** wrap content in `.lt-page-body`, `.lg-workspace`,
  `.lg-bottom-bar` or use `.card`: those v1 classes and their compat CSS were
  removed (D-20, DESIGN-GUIDE §5.11). Use `.lt-main.lt-main--<variant>` and
  `.lt-card`.
- `labtoolsToolHref(id)` resolves relative links (root prefix from
  `data-root`, else the registry script src, else `body[data-tool]`). Use it
  for cross-tool links (e.g. "Plan seeding →").
- `labtoolsToast(msg, { tone, duration, action: { label, onAction } })`.
  Toasts sit bottom-centre and intercept clicks there: in e2e tests call
  `element.click()` rather than mouse-clicking by coordinates near the bottom.
- `labtoolsTabs(nav).select(id)` returns a Promise<boolean> (canLeave may be async).
- `showPicker` now opens a native modal `<dialog>`; prefer `labtoolsWireWorkbench`.
- `labtoolsWireWorkbench`: omit `produces`/`consumes` — they're read at click
  time from your literal `labtoolsRegisterToolTypes('<id>', [...], [...])`.
- The Workbench drawer docks at ≥1280px by adding right padding to `body` and
  fires a `labtools:workbench-drawer` window event on open/close. Size
  canvases/plates with ResizeObserver on their container.
- `labtools-workbench.js` and `labtools-ui.js` are IIFEs — only the documented
  globals exist. Tool code may define its own helpers without collisions, but
  should use the shared ones instead.
- `labtoolsDecodeText` falls back to Windows-1252 for invalid UTF-8 (instrument
  exports); `labtoolsParseNumber` treats commas as thousands separators.
- Extra CSS: `.lt-count` (small count pill).

## Plate (F2) — see `assets/js/labtools-plate.js` header for the final option list
- Recommended plate markup: container = single tab stop (`tabindex=0`,
  `role="grid"`, `aria-multiselectable="true"`); rows wrapped in `role="row"`
  (`display: contents` for CSS-grid layouts, `<g role="row">` in SVG); headers
  `role="columnheader"` / `role="rowheader"` with `data-col-header` /
  `data-row-header` (0-based); wells `data-well="B3"` + `role="gridcell"`.
  The binder maintains `aria-selected`, `aria-activedescendant`, `data-focus`,
  `tabindex=-1` on focusable wells and an `aria-label` fallback (or your
  `wellLabel(id)`).
- Style focus with `[data-focus]` (optionally only when the container has
  `data-modality="keyboard"`) and selection with `[aria-selected="true"]`.
- Render INSIDE the container; never replace the container element.
- One selection + binder per plate. Multi-plate views: use the event's
  gesture context (`source`, `additive`) to clear other plates on a plain click.
- Heavy re-renders (charts, tables) belong in `onGestureEnd`, light visual
  updates in `onChange`. For 384/1536 plates update well attributes in place
  instead of rebuilding innerHTML.
- Touch: default `touchDrag: 'longpress'` (swipe scrolls, tap selects, hold
  ~280 ms then drag selects). Offer a "multi-select" switch for touch users via
  `binder.setOptions({ touchTapMode: 'toggle' })` if your tool needs scattered
  selection on tablets.
- Document-level shortcuts (Delete, Ctrl+C/V) must check `event.defaultPrevented`.
- Use `onActivate` for Enter/double-press on a well; per-well click listeners
  won't fire (pointer capture retargets clicks to the container).

## Chart (F2)
- `LABTOOLS_PALETTE` == `--viz-1…10`.
- `labtoolsNiceTicks` returns a niced domain that contains the input; filter
  ticks if you only want ones inside the data range.
- `labtoolsSvgToString` inlines computed styles (classes and `var()`); mark
  UI-only elements with `data-export="skip"`. PNG export caps total pixel area
  (iOS canvas limit) — request a scale, not absolute giant sizes.
- `labtoolsExportPng` returns `Promise<Blob>`; PNG text falls back to system fonts.
