---
name: labtools-tool-icons
description: Draw LabTools tool icons in the house style — flat SVG on a 24-px grid, ink outlines plus one category accent, in a small (stroke 1) and a large (stroke 0.75) weight. Use when adding a tool, replacing a registry emoji, or drawing any LabTools pictogram, so the new icon matches the existing set in docs/design/icons/tools/.
---

# LabTools tool icons: style guide

This file is the contract for every LabTools tool icon. It is written so an
agent can follow it without having seen the design rounds. Read it fully,
open `preview.html` beside it, and read two or three of the reference files in
`tools/` before drawing anything.

```text
docs/design/icons/
├── ICON-GUIDE.md      # this file
├── preview.html       # every icon at 16/20/24 (small), mono check, 48/64/96 (large)
└── tools/<id>.svg     # one canonical icon per registry id, small weight
```

**In the app:** `assets/js/labtools-icons.js` holds the same bodies inline and
renders them with `labtoolsToolIconSvg(id, { size, weight, label })` in the
hub cards and chips, the Tools menu and the page titles. The registry's
`icon` emoji is only the fallback. `tests/unit/icons.test.mjs` fails if a
body in the module differs from its file here, if a tool lacks an icon, or if
a colour or stroke width falls outside this guide.

---

## 1. The look in one paragraph

A calm, precise, flat pictogram that a bench scientist names in one word.
Thin ink outlines (`#37352f`, the app's `--text`) on a 24-unit grid, round
caps and joins, and exactly one accent colour taken from the tool's category,
used solid on the element the tool is about and as a pale tint for areas. No
gradients, shadows, perspective, text or emoji. It must sit quietly beside
the app's existing 16-px UI line icons (`.lt-icon`: stroke, `currentColor`,
round caps) and inside the hub's 40-px `--tag-bg` tile.

## 2. Grid and canvas

- `viewBox="0 0 24 24"`. Live area is **2–22** on both axes (2-unit safe
  margin). Wide objects may touch 2 and 22; nothing goes past 1 or 23.
- Centre the drawing optically, not by bounding box: a tall tube can sit at
  x 6–18, a wide plate at x 2–22.
- Put main shapes on whole or half units (`x="2"`, `y="3.5"`). Dots, cells and
  fine details may use finer coordinates.
- Draw diagonal objects (syringe, pencil) horizontally in local coordinates,
  then rotate the group: `<g transform="rotate(-45 12 12)">`. No other
  transforms.

## 3. Stroke: two optical sizes, one drawing

Each icon is one drawing with two weights. Only the stroke widths change.

| Weight | Use when rendered at | Main stroke | Rule |
|---|---|---|---|
| **Small** (canonical) | 16–32 px: hub tile (24 px in a 40-px tile), Tools menu (20 px), page titles, inline | `1` | The files in `tools/` are drawn at this weight. |
| **Large** | 40 px and up: docs, README, empty states, any hero use | `0.75` | Multiply **every** stroke width, root and explicit, by 0.75. Round to 2 decimals. |

Stroke roles, small weight (multiply by 0.75 for large):

| Role | Width | Examples |
|---|---|---|
| Main outline | 1 (root) | plate, tube, sheet, axes, curves, strands |
| Tight arrow / tick in a small gap | 0.87 | Thermal → Laser arrow, checkmarks |
| Accent ring, small marks | 0.8 | live-cell rings, 2D-code finder |
| Fine structure | 0.67 | counting-grid lines, ladder rungs, threshold line, NTC ring, seeded-well rings, syringe graduations |
| Dashed or perforated | 0.6 | label perforations, empty "next" slot |

- `stroke-linecap="round"` and `stroke-linejoin="round"` always.
- Dash patterns: `1 1` for perforations and empty slots, `1.5 2` for a
  threshold, `1.5 1.5` for read-off guide lines.
- Never thinner than 0.6 at small weight, never thicker than 1.
  1.5 and 1.25 were tried and rejected: they clog the wells, cells and
  barcodes at 20 px. 0.85 was judged too faint on 1× screens.

## 4. Colour

All colours are hex in the SVG (presentation attributes cannot read CSS
variables); each one equals a repo token.

| Use | Value | Token |
|---|---|---|
| All outlines and dark marks (dead cell, reference wells, barcode bars) | `#37352f` | `--text` |
| Empty or unassigned wells and cells | `#d6d4cf` | `--border-strong` |
| Knockout mark on a solid accent (the × badge) | `#ffffff` | `--surface` |

**One category accent per icon.** Solid on the key element, tint for
areas (liquid, the fill behind a ring, a ramp):

| Category (registry id) | Accent | Tint | Token |
|---|---|---|---|
| Cell culture (`cell-culture`) | `#009e73` | `#c7ebdf` | `--viz-3` bluish green |
| Molecular biology (`molecular`) | `#0072b2` | `#cce3f0` | `--viz-1` blue |
| Protein (`protein`) | `#cc79a7` | `#f3dbe8` | `--viz-5` reddish purple |
| Plates & labels (`plates-labels`) | `#e69f00` | `#fae5b8` | `--viz-2` orange |
| Animal work (`animal`) | `#d55e00` | `#f6d5bf` | `--viz-4` vermillion |
| Solutions & reagents (`solutions`) | `#56b4e9` | `#daeefa` | `--viz-6` sky blue (tint 22 % over white) |
| Lab equipment (`equipment`) | `#882255` | `#e5ceda` | `--viz-7` wine (tint 22 % over white) |

- **New category:** take the next unused colour-blind-safe token
  (`--viz-8` `#999933`), make the
  tint 20–25 % of the accent over white, and add a row here.
- **Colour as content (the only exception):** when the colour *is* the
  information, use the real colours. The one case so far is BCA Assay's
  reagent ramp `#d6ecc6` → `#c9b9dc` → `#9a7cc4` → `#6b46a8` (working reagent
  green to purple). Record any new exception here.
- **Mono test:** swap the accent for `#37352f` and the tint for `#e6e5e1`.
  The icon must still say what the tool does. Colour groups tools; it never
  carries the meaning alone.
- Flat fills only: no gradients, opacity, shadows, blur, filters or patterns.

## 5. Drawing rules

1. **Subject.** Draw the recognisable bench object, plus at most one cue for
   what the tool does with it: an arrow, a dashed target, highlighted wells,
   tally marks. About three distinct elements at most.
2. **Accent placement.** The accent marks what the tool is about: the live
   cells, the RNA strand, the assigned wells, the labels being moved. Use it
   once or in one family of marks, not scattered.
3. **Siblings differ in silhouette, not just colour.** qPCR Plate Planner is
   two stacked plates; Microplate Layout Planner is one plate with the A1
   corner cut. Check a new icon against every icon in its category.
4. **No text,** letters, digits, units, logos or emoji. No 3D or perspective.
   The only depth device is a flat offset copy (stacked plates, page stack).
5. **Corner radii:** sheets and slides `rx="1"`, plates `1.5`, cards and
   labels `2`, counting grid `2.5`, small cells and labels `.4`–`.5`.
6. **Dot sizes:** wells `r` 0.95–1.1, cells 1.6–2.2, eye or tiny detail ≥ 0.5.
7. **Spacing:** at least 1 unit between separate shapes, 0.75 between a dot
   and an outline. If it does not fit, remove an element rather than shrink.
8. **Paint order:** tints and fills first, then fine lines, then main
   outlines, then accent strokes on top.
9. **Keep it small:** each file under ~2 KB, no `id`, `class`, `<style>`,
   `<defs>`, `<use>`, `xlink` or embedded images.

## 6. Motif library

Reuse these before inventing new shapes. Coordinates are from the reference
files; copy and adapt them.

| Motif | How it is drawn | Seen in |
|---|---|---|
| Plate | `rect` rx 1.5, wells as dots in an even grid | qPCR Plate Planner |
| Plate map (generic) | path with the top-left (A1) corner cut: `M5 4h15a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7z` | Microplate Layout Planner |
| Well states | accent dot = assigned · ink dot = reference/anchor · grey `#d6d4cf` dot = empty · thin ink ring = NTC/empty control | both plate icons |
| Live / dead cell | live: tint fill + accent ring 0.8 · dead: solid ink dot (trypan-stained) | Cell Count |
| Conical tube | `M4 3.5v12.5l2 4.5 2-4.5V3.5` + cap line, accent liquid drawn first | Cell Seeding |
| Label sheet | `rect` rx 1, label cells rx .4 in a 2-column grid: accent = placed, grey = free, dashed = next | Thermal → Laser Labels |
| Thermal label strip | narrow `rect` rx 1, labels as accent bars, perforations dashed `1 1` at 0.6 | Thermal → Laser Labels |
| Label with 2D code | card `rect` rx 2, L-shaped finder at 0.8, ink timing squares, accent data squares, text lines | Label Generator |
| Arrow | straight shaft + two-segment chevron head about 1.2–1.7 units, e.g. `M12 9.5v4M10.3 11.8l1.7 1.7 1.7-1.7` | RT Calculator, Thermal → Laser Labels |
| Curved arrow | cubic arc + chevron head aligned to the end tangent | Cell Seeding |
| Axes | `M3 3v18h18` | qPCR Analysis |
| Curves | smooth cubic `c`/`S` segments, accent on the one that matters | qPCR Analysis |
| Single strand (RNA) | accent sine wave, four half-periods: `M3.5 6c1.4-1.9 2.85-1.9 4.25 0s2.85 1.9 4.25 0 …` | RT Calculator |
| Double strand (DNA) | two parallel lines with rungs at 0.67 | RT Calculator |
| Checklist + clock | rounded checkboxes, accent checks at 0.87, tint-filled clock face | Stain Timer |
| Syringe | drawn horizontally, accent liquid, graduations at 0.67, rotated −45° | Drug Dosage |
| Test tube | `M3 8v10.5a2 2 0 0 0 4 0V8`, liquid drawn first; accent → tint → meniscus line only for strong → weak | Dilution Planner |
| Rotor from above | tint-filled circle r 6.5, six accent tube holes r 1.2 on a 4.2 ring, ink hub, two arc arrows at r 8.75 | Centrifuge Calculator |

## 7. The set

| Registry id | Icon | What it shows |
|---|---|---|
| `cell-count` | Counting grid | hemocytometer square; live cells as rings, one dark trypan-stained dead cell |
| `seeding-calc` | Tube → plate | suspension in a conical tube, curved arrow, four seeded wells |
| `stain-timer` | Protocol + clock | two ticked steps, one open step, a clock |
| `rt-calc` | RNA → cDNA | single-strand RNA wave (accent), arrow, double-strand cDNA ladder |
| `qpcr-analysis` | Amplification curves | two sigmoid curves across a dashed threshold |
| `qpcr-plate-planner` | Stacked plates | reference column in ink, accent sample wells, one NTC ring |
| `bca-assay` | Colour series | four wells in the real BCA ramp above a concentration wedge |
| `microplate-layout-planner` | Plate map | 24-well map, A1 corner cut, two well groups |
| `label-generator` | Label + 2D code | a label with a DataMatrix-style code and text lines |
| `thermal-to-laser` | Strip → next cell | perforated thermal label strip, arrow into the sheet's next free cell |
| `drug-dosage` | Syringe | graduated syringe with the dose in accent |
| `dilution-planner` | Tube series | three test tubes, stock (accent) → diluted (tint) → clear, with transfer arcs |
| `buffer-recipes` | Bottle and weigh boat | reagent bottle (accent fill) beside a weigh boat with powder (tint) |
| `centrifuge-calc` | Spinning rotor | six-place rotor from above with two rotation arrows |

## 8. Workflow for a new icon

1. Read the tool's registry entry: `name`, `summary`, `category`.
2. List two or three metaphors (the object, the action, the result). Pick the
   one a bench scientist would name in a word, and that differs in silhouette
   from every icon in the category.
3. Draw it at small weight from the motif library, accent on the key element.
4. Make a contact sheet from `preview.html`: copy a row, then check it at
   16, 20, 24 in the 40-px `#f1f1ef` tile (radius 8), the mono version, and
   48/64/96 at the large weight, next to three or four existing icons.
   Render with headless Chrome (the repo's `puppeteer` devDependency) at
   device scale 1 and 2 and look at the image.
5. Run the checklist below, then save `tools/<id>.svg`, add its row to
   `preview.html`, and copy the element lines (one string per line, comment
   dropped) into `LABTOOLS_TOOL_ICONS` in `assets/js/labtools-icons.js`.
   Run `node --test tests/unit/icons.test.mjs`.

## 9. Checklist

- [ ] `viewBox="0 0 24 24"`, content inside 2–22, optically centred.
- [ ] Root: `fill="none" stroke="#37352f" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"`.
- [ ] Every stroke width is one of the roles in §3; large weight = all × 0.75.
- [ ] One category accent (plus tint, ink, grey, white). Colour-as-content only if recorded in §4.
- [ ] Mono version still reads.
- [ ] At 20 px every intended detail is visible; nothing touches by accident.
- [ ] Silhouette differs from every other icon in its category.
- [ ] No text, emoji, gradient, shadow, opacity, perspective, `id`, `<style>` or `<defs>`.
- [ ] Decorative use carries `aria-hidden="true"`; a standalone icon gets `role="img"` and an `aria-label` with the tool name.

## 10. Decision log

- **Round 1** compared three directions per tool. The "bench notebook"
  direction (ruled-paper tile, ink sketch, highlighter swipe) was rejected,
  as were the tally-mark, pipette-into-wells, stopwatch, PCR-tube,
  fold-change bar, × badge, standard-curve, pencil, cryovial, label-roll and
  mouse-on-scale alternatives.
- **Strokes:** 1.5 (round 1) → 1.25 (round 2) → small 1 and large 0.75
  (round 3), each time to keep small details legible.
- **RT Calculator** was redrawn in round 2. Chosen: single-strand RNA →
  double-strand cDNA. Not chosen: hybrid helix, layered reaction tube,
  reverse-flow arrow.
- **Thermal → Laser Labels** joins the perforated strip from one variant with
  the next-free-cell sheet from another.
- Colours come from the repo's Okabe–Ito data palette (`--viz-*`), so icon
  colours agree with plate and chart colours.
