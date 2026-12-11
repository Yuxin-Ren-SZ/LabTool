# Stain Timer

A step-by-step staining protocol timer with editable ordered steps, browser-local protocol library, wall-clock countdown, slide-slot rack display, repeating alarms, background notifications, screen wake lock, Workbench integration, and notebook-ready run logs. Part of the [LabTools](../../) collection.

## Step 1: Protocol

Build, load, or import a protocol as an ordered table of steps. The tool ships no staining templates; the default **Test run** (3 × 5 s) is only a short demo for testing the timer and alarm.

| Field | Required | Description |
|---|---|---|
| Solution | Yes | Staining solution name, such as `70% EtOH`. Typing a solution name already assigned to a slot auto-fills that slot. |
| Min | Yes | Whole minutes (`0` or more). |
| Sec | Yes | Seconds (`0` to `< 60`; decimals allowed). Total step duration must be greater than `0 s`. |
| Slot | No | Optional physical rack position (positive whole number). Different solutions cannot share the same slot. |

Actions:

- Reorder steps with the drag handle (mouse, touch, or Arrow Up/Down keys) or the ↑ / ↓ buttons.
- Add or delete steps (deleting offers Undo; at least one row is kept).
- Save and reload named protocols in this browser, or Save/Load `protocol` items via the LabTools Workbench.
- Configure alarm sound, repeating alarm (plus vibration on mobile), background Notifications (permission requested on opt-in), and Wake Lock (keep screen awake while a step runs).
- Import or export CSV under **Import or export CSV**.

## Step 2: Run

Clicking **Run protocol →** (or selecting step 2) opens the timer view with a large across-the-room countdown and progress bar. The countdown uses wall-clock end times and catches up automatically on `visibilitychange` or page reload.

| Control | Action |
|---|---|
| Primary button (**Start** / **Next step →** / **Resume** / **Silence alarm** / **Run again**) | Starts the current step, ends a running step early and advances to the next (with Undo), resumes a paused step, silences a finished-step alarm, or starts a fresh run after completion. |
| **Pause** / **Resume** | Freezes remaining time. Paused time is tracked separately and excluded from actual step duration. |
| **Skip step** | Records the step as skipped (`0:00` actual) and moves to the next step (with Undo). |
| **Reset** | Returns to step 1 and clears recorded times (behind a confirmation dialog when progress exists). |
| **Focus mode** | Expands the timer card to fullscreen (or full-window fallback) for bench visibility. |

Additional run-time behaviours:

- The last 10 seconds highlight in red.
- When a step completes, an alarm rings (repeating until acknowledged if enabled), the next step is shown (never auto-started), and a browser Notification is sent if enabled and the tab is hidden.
- Leaving **Run** while a step is running or paused prompts for confirmation; the timer continues counting in the background.
- If any step uses a slot number, a **Slide position** rack highlights the active slot.

## Data Handling & Storage Keys

Everything runs locally in your browser; nothing is uploaded.

| `localStorage` key | Purpose |
|---|---|
| `labtools:stain-timer:session:v1` | Autosaved working session (protocol steps, alarm/screen settings, active tab, and any in-progress run snapshot including wall-clock end time and recorded results). Restored on reload with a **Start fresh** notice; if a step finished while the page was closed, an alert notes the completion time. |
| `labtools:stain-timer:protocols:v1` | Named protocols saved to the browser-local library. |

Workbench items (`protocol` type) are stored in the shared LabTools IndexedDB Workbench.

## CSV Import & Export

- **Import**: Reads columns by header name (column order does not matter; UTF-8 BOM, quoted fields, and comma/tab/semicolon delimiters are tolerated). Recognised headers include `Solution` (or `Reagent` / `Name`), `Duration Min` (or `Min`), `Duration Sec` (or `Sec`), and optional `Slot` (or `Position` / `Jar` / `Station`).
- **Protocol CSV** (`stain-protocol.csv`):
  `Step,Solution,Duration Min,Duration Sec,Slot`
- **Results CSV** (`stain-results.csv`):
  `Step,Solution,Duration Min,Duration Sec,Slot,Started At,Actual Duration (min),Paused (min)`
  - **Change in v2**: `Actual Duration (min)` now **excludes paused time** (`(endedAt - startedAt) - pausedMs`), and `Paused (min)` is appended as the final column.
  - All exported CSV cells are written through `labtoolsToCsv` with Excel formula-injection protection for non-numeric text.
- **Copy table**: Copies the notebook-ready results summary as tab-separated values (TSV).
