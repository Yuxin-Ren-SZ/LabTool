# Drug Dosage

Per-animal dose hints from **your own** protocols, with an audited dosing log. Part of the [LabTools](../../) collection. Design decisions: [DESIGN-DELIVERY D-22](../../docs/design/DESIGN-DELIVERY.md).

> **LabTools provides no protocols and no dosing advice.** The amounts shown are hints calculated from the protocol you enter. You are fully responsible for the protocol, the calculation and every amount given.

## Acknowledgement

When the tool is in its initial state (no protocol open, nothing being created), it asks you to confirm the statement above unless you did so in the last **2 hours** in this browser. The check runs before an autosaved session is restored, and again after **Start over**. It never interrupts you while you work.

## Step 1: Protocol

- **Protocol library.** Protocols you saved or opened in this browser, most recently used first: **New**, **Save**, **Save as…**, **Revert** (unsaved edits), **Delete**.
- **Locking.** A protocol locks the first time an entry is logged under it and stays locked, even if those entries are later deleted. A locked protocol is read-only. **Edit as new copy** creates `<name> (YYYY-MM-DD HH:MM)` for you to change and save.
- **Files.** **Export protocol file** writes `dose-protocol-<name>.json`. **Open protocol file…** reads one a colleague exported:
  - identical content: nothing changes;
  - changed content and the library copy is locked: added as a dated copy;
  - changed content and the library copy is not locked: you are asked whether to replace it.

  Protocols also travel through the Workbench (type `dose-protocol`). A protocol file is a one-item Workbench export, so the Workbench drawer can import it too.
- **Details.** Name, IACUC ID, **mode** and **exact-dose tolerance** (± %, default 10).
  - **Regular** mode: only drug names are required. Any Min or Max you fill in is still enforced in Step 2.
  - **Strict** mode: Range drugs need Min, Target and Max. Min = Max is allowed; Target is optional when the measurement is *estimated*. Exact drugs need the amount.

  Both modes check Min ≤ Target ≤ Max for whatever is filled in.
- **Drugs** are collapsible cards. Reorder them by dragging the handle or with ↑/↓.
  - **Route.** A type-to-filter list (IP, IV, SC, IM, PO, IN, IT, ID, Topical, Ophthalmic, Inhalation) or free text.
  - **Controlled substance** flag.
  - **Dose basis:**
    - *per body weight* (g or kg);
    - *per area* (mm², cm² or m², converted);
    - *per other quantity* (a name and unit you choose, no conversion);
    - *fixed per animal*.
  - **Amount unit.** A type-to-filter list (mg, µg, mL, µL, IU, drops…) or free text.
  - **Kind.** *Range* or *Exact*.
  - **Measurement.** *Precise*, or *Estimated*, shown as `~1–2 drops`.
  - **Tiers (optional).** Split by age (days, weeks or months) or by body weight. Tiers run end to end: each one starts where the previous one stops.
- **Grey values are defaults.** They are written into the protocol when you save, export or start dosing:

  | Field | Default |
  |---|---|
  | Mode | Regular |
  | Tolerance | ±10 % |
  | Basis | Per body weight |
  | Units | mg/g |
  | Area unit | mm² |
  | Kind | Range |
  | Measurement | Precise |
  | Unit when estimated | drops |
  | Age tiers | Days |

## Step 2: Dose & Log

- The animal card asks only for what the protocol needs: animal ID, body weight (g or kg), age, and per-drug area or quantity. Operator name and ID are kept from one animal to the next.
- **Age conversion.** Ages convert with **1 wk = 7 d** and **1 mo = 30 d**, and the conversion is shown, e.g. `150 d → 5 mo`. The log stores the value as entered plus the value in the tier's unit.
- Each dose card shows Min / Target / Max, or Exact with its tolerance band, and how the amount was calculated. Enter the **amount given** for each drug you administer. Leave a drug empty if it was not given.
- **Violations:**
  - *Range drugs:* below Min or above Max.
  - *Precise Exact drugs:* outside ± tolerance.
  - *Estimated Exact drugs* are not checked.

  With any violation, **Save entry** becomes **Override & save…**. It lists the violations and needs a reason. The entry is then highlighted in the log, with the reason.
- **Far-from-target warnings.** For any *precise* drug with a Target, an amount more than ± tolerance away from the Target shows an amber warning, for example `+900% vs target 100 mg`. This applies even with no Min or Max set. A warning never blocks and needs no override.
- **Status labels.** *Within limits* appears only when a Min, a Max or an Exact band was actually checked. Otherwise the card says *No limits set in this protocol*.
- After saving, the animal fields clear for the **next animal**. Undo removes the entry, but the protocol stays locked.

## Administration log

- One log for all protocols. **Show** filters it, defaulting to the open protocol.
- The "N not exported" badge counts entries never included in a CSV export. **Clear log** and **Delete protocol** offer *Export CSV & continue*, *continue without export* or *Cancel* when entries would be lost unexported.
- **Copy notebook log** copies multi-line text.
- **Export CSV** writes `drug-dosage-log-<protocol>-<YYYYMMDD-HHMM>.csv`:
  - UTF-8 with BOM (opens correctly in Excel) and CRLF line ends;
  - one row per drug per animal;
  - ISO 8601 timestamps with the UTC offset;
  - bare numbers, with units in their own columns;
  - `true`/`false` booleans;
  - the D-18 guard against spreadsheet formula injection.

  The 40 columns are:

  `entry_id`, `timestamp`, `protocol_id`, `protocol_fingerprint`, `protocol_name`, `protocol_mode`, `iacuc_protocol_id`, `animal_id`, `body_weight_entered`, `body_weight_unit`, `body_weight_g`, `age_entered`, `age_unit`, `age_in_tier_unit`, `tier_unit`, `operator_name`, `operator_id`, `drug_order`, `drug_name`, `route`, `controlled_substance`, `kind`, `measurement`, `basis`, `quantity_name`, `quantity_value`, `quantity_unit`, `dose_unit`, `tier`, `planned_min`, `planned_target`, `planned_max`, `tolerance_pct`, `amount_unit`, `actual_amount`, `violation`, `override`, `override_reason`, `protocol_notes`, `drug_notes`.

## Export folder (optional)

**Chrome or Edge.** Choose a LabTools folder; the picker opens in Downloads. Exports then go to:

- `<LabTools folder>/drug-dosage/protocols/`
- `<LabTools folder>/drug-dosage/logs/`

You can also pick a different folder for this tool only.

- Logs never overwrite older files.
- A protocol file with identical content is skipped.
- A protocol file with changed content gets a date-time suffix.

**Firefox, Safari, or no folder chosen.** Files download named with their folder path, e.g. `LabTools__drug-dosage__logs__….csv`. The same happens when permission is refused or the folder is gone, and the tool says why. To file these downloads into folders, run the sorting script in your Downloads folder:

- macOS / Linux: [`labtools-sort.command`](../../assets/scripts/labtools-sort.command)
- Windows: [`labtools-sort.ps1`](../../assets/scripts/labtools-sort.ps1)

The scripts never overwrite. Exports are copies only: the data itself stays in this browser.

## Calculation

```text
amount = dose value × quantity in the drug's per-unit     (fixed basis: × 1)
```

Examples:

- `0.002 mg/g` for a `25 g` mouse = `0.05 mg`
- `5 mg/mm²` over `2 cm²` = `1000 mg`
- `5 mg` below 150 days, `10 mg` from 150 days: an animal of `149 d` gets `5 mg`

Volume from a stock concentration is not calculated.

## Data handling & storage keys

Everything stays in this browser (`localStorage`). Nothing is sent anywhere.

| Key | Purpose |
|---|---|
| `labtools:drug-dosage:protocols:v2` | Protocol library: `{ protocol, savedAt, lastUsedAt, lockedAt, origin }[]` |
| `labtools:drug-dosage:log:v2` | Administration log entries |
| `labtools:drug-dosage:snapshots:v2` | Protocol content by fingerprint, for logged entries |
| `labtools:drug-dosage:last-protocol:v2` | Last opened protocol id |
| `labtools:drug-dosage:acknowledged:v1` | Time of the last responsibility acknowledgement |
| `labtools:drug-dosage:session:v1` | Autosaved session: draft protocol, units, operator. Never body weight, age, animal ID or amounts. |

Keys of the pre-v2 tool (`user-protocols:v1`, `operation-entries:v1`, `last-selected-protocol:v1`) are deleted on load without migration (D-22). Export-folder handles live in IndexedDB `labtools-export-dir`.

## Files

- `drug-core.js`: pure logic (model, defaults, validation, calculation, violations, fingerprints, library and import rules, log entries, CSV, files). Unit-tested in `tests/unit/drug-dosage.test.mjs`.
- `tool.js`: UI wiring, Workbench and test hooks. e2e coverage in `tests/e2e/drug-dosage.test.mjs`.
- `tool.css`: tool-only styles (`dd-` prefix).
