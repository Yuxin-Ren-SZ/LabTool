# Drug Dosage Calculator (Paused for Safety Review)

> **Status: Paused.** This tool is disabled for end users while dosing guardrails and maximum-dose safety caps are under review. Opening the page normally shows only a **Paused for safety review** notice and does not mount or initialise the dosing calculator.

Build multi-drug dosing protocols, calculate per-animal dose amounts from body weight, and keep a browser-local administration log. Part of the [LabTools](../../) collection.

## Maintainer Review Preview (`?review=1`)

Maintainers can inspect the refactored UI **only** when serving locally (`http://localhost`, `http://127.0.0.1`, `http://[::1]`, or `file://`) with `?review=1` in the URL:

```text
http://localhost:8000/tools/drug-dosage/index.html?review=1
```

- On any non-local host (including GitHub Pages), `?review=1` is ignored and `tool.js` returns immediately without mounting the calculator.
- In review mode, a persistent, non-dismissible **Review preview — not for dosing** danger banner stays pinned above the workflow.

## Workflow (Review Preview)

### Step 1: Protocol

- Load a built-in protocol from [protocol-config.js](./protocol-config.js) or a browser-saved protocol, or build a new draft.
- Enter protocol metadata: **Protocol name** (required), **IACUC protocol ID** (optional), and **Protocol notes** (optional).
- Edit drugs in the ordered table (`labtools-rows.js`): Drug name, Route, Controlled-substance flag, Min / Exact / Max doses, Amount unit (built-in or custom) / Body-weight unit (`g` or `kg`), and Notes.
- Reorder rows via drag handle (mouse, touch, or Arrow keys) or ↑ / ↓ buttons.

### Step 2: Dose & Log

- Enter **Body weight** first with `g` / `kg` unit pills; per-drug Min, Exact, and Max amounts calculate live.
- Enter **Animal ID** (required for logging) and optional **Operator name / ID**.
- Enter **Actual amount given** per drug and click **Save entry**.
- **Next animal** clears Animal ID, Body weight, and Actual amounts while keeping the selected weight unit and operator details.
- The **Administration log** supports per-entry delete (with Undo), multi-line notebook copy, CSV export, and Clear log.

## Safety Guardrails & Audit Integrity

- **Dose ordering**: Every non-blank drug row requires at least one positive dose (`> 0`) and enforces `Min ≤ Exact ≤ Max`.
- **Maximum-dose block**: Entering an actual amount greater than the calculated `Max` cap displays a danger alert and **blocks** logging.
- **Deviation warning**: Entering an actual amount that deviates by more than **10%** from the calculated `Exact` dose (or falls below `Min`) displays a warning without blocking (unless it also exceeds `Max`).
- **Draft-vs-saved audit integrity**: Editing a saved or built-in protocol marks it as **Unsaved edits** and blocks logging under the unmodified protocol's key/ID until you save the changes (or save as a new protocol). Your current animal weight, ID, and actual-amount entries are preserved when saving from Step 2.

## Calculation

For each populated dose bound:

```text
final amount = dose value × animal weight converted to the drug row's denominator unit
```

Examples:

- `5 mg/kg` for a `25 g` animal = `0.125 mg`
- `10 uL/g` for a `30 g` animal = `300 uL`

This tool computes final drug amount only; stock-concentration volume calculation is out of scope.

## Data Handling & Storage Keys

All saved protocols and log entries stay in `localStorage` in the current browser only and never modify `protocol-config.js`.

| `localStorage` key | Purpose |
|---|---|
| `labtools:drug-dosage:user-protocols:v1` | Browser-saved user protocols (JSON array). |
| `labtools:drug-dosage:operation-entries:v1` | Logged administration entries (JSON array, scoped by `protocolStorageKey`). |
| `labtools:drug-dosage:last-selected-protocol:v1` | ID of the most recently selected protocol. |

Built-in protocols ship from `tools/drug-dosage/protocol-config.js` via `window.DRUG_DOSAGE_PROTOCOL_CONFIG = { version: 1, protocols: [...] }`.

## Exports

- **Copy protocol snippet**: Copies a JS object snippet for manual review and inclusion in `protocol-config.js`.
- **Export all protocols (.js)**: Downloads `drug-dosage-protocols.js` containing built-in and browser-saved protocols in the `protocol-config.js` format.
- **Copy notebook log**: Copies saved entries for the active protocol as structured multi-line text blocks.
- **Export CSV**: Downloads `drug-dosage-log-<protocol>.csv` via `labtoolsToCsv` (with Excel formula-injection protection on non-numeric text) using the 20-column schema:
  `timestamp`, `protocol_name`, `iacuc_protocol_id`, `animal_id`, `animal_weight_entered`, `animal_weight_unit`, `animal_weight_g`, `operator_name`, `operator_id`, `drug_name`, `administration_route`, `controlled_substance`, `planned_min_amount`, `planned_exact_amount`, `planned_max_amount`, `actual_amount_given`, `amount_unit`, `dose_weight_unit`, `protocol_notes`, `drug_notes`.
