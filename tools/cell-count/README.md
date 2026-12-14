# Cell Count

Hemocytometer calculator for Neubauer improved chambers, with Trypan Blue viability, a session log and a hand-off to Cell Seeding. Part of the [LabTools](../../) collection.

## Using it

1. Optionally name the sample.
2. Pick the counting mode that matches the squares you counted (diagram tiles). See the [counting-mode reference](../../docs/counting-modes.html).
3. Enter live Count 1 (and Count 2 for the second chamber; the two are averaged). Enter moves to the next field; −/+ and ↑/↓ step the counts.
4. Optionally enter dead counts for viability, or tick **Count all cells** when no Trypan Blue was used.
5. Check the dilution factor (default 20) and enter the resuspension volume for total cells.

The result updates as you type: live-cell concentration in scientific notation (with a compact K/M form), viability (green ≥ 90 %, amber 70–90 %, red < 70 %), total live cells and the average count. On phones a bar at the bottom of the screen mirrors the result while you type.

Sanity warnings never block the result. They appear when fewer than 50 live cells were counted (shows the Poisson error), a square is too dense to count (> 200 per large square or > 40 per small square), the two counts differ by more than 20 %, or the dilution factor is below 1.

## Actions

- **Add to log**: appends the sample to the session log and clears the counts for the next sample (mode, dilution factor and volume are kept). Undo is offered.
- **Plan seeding →**: opens Cell Seeding with `?density=<cells/mL>&vol=<mL>&name=<sample>`.
- **Copy result**, **Export CSV** (`cell-count-results.csv`, Field/Value rows; a `Sample name` row is appended at the end).
- Session log: **Export log CSV** (`cell-count-log.csv`, one row per sample), **Save log to Workbench** (all logged samples as a `sample-list`), **Clear log** (confirmed), per-row remove with undo.
- **Save to Workbench**: the current result as a `sample-list` (`{ samples: [{ name, conc, unit: 'cells/mL' }] }`).
- **Reset**: clears counts, volume and sample name (mode, dilution factor and log are kept).

## Formulas

```text
cells/mL     = average count × mode multiplier × DF × 10^4
total cells  = cells/mL × resuspension volume (mL)
viability %  = live / (live + dead) × 100
```

| Mode | What to enter | Multiplier |
|---|---|---:|
| All 25 small squares | Total across the 25 small squares of the centre box | 1 |
| 5 small squares | Total across the 4 corner + centre small squares | 5 |
| 4 corner squares | Total across the 4 large corner squares | 0.25 |
| 1 corner square | Cells in one large corner square | 1 |

The counting UI and maths are shared with Cell Seeding through `assets/js/labtools-hemocytometer.js`.

## Data handling and storage

Everything stays in this browser. Inputs and the session log autosave to `localStorage` under `labtools:cell-count:session:v1`; on reload a notice offers **Start fresh**. Workbench items live in IndexedDB (`labtools-workbench`).
