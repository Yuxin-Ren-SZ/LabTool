# Stain Timer

A step-by-step staining protocol timer with editable ordered steps, built-in staining protocols, browser-local protocol library, per-step notes, wall-clock countdown, slide-slot rack display, repeating alarms, background notifications, screen wake lock, Workbench integration, and notebook-ready run logs. Part of the [LabTools](../../) collection.

## Step 1: Protocol

Build, load, or import a protocol as an ordered table of steps. The default **Test run** (3 × 5 s) is a short demo for testing the timer and alarm; common staining protocols are added to **Saved protocols** the first time the page opens (see [Built-in protocols](#built-in-protocols)).

| Field | Required | Description |
|---|---|---|
| Solution | Yes | Staining solution name, such as `70% EtOH`. Typing a solution name already assigned to a slot auto-fills that slot. |
| Min | Yes | Whole minutes (`0` or more). |
| Sec | Yes | Seconds (`0` to `< 60`; decimals allowed). Total step duration must be greater than `0 s`. |
| Slot | No | Optional physical rack position (positive whole number). Different solutions cannot share the same slot. |
| Note | No | Optional instruction for the step (up to 300 characters), such as an end point to check under the microscope. Shown under the solution on the run screen and in the step list. |

Actions:

- Reorder steps with the drag handle (mouse, touch, or Arrow Up/Down keys) or the ↑ / ↓ buttons.
- Add or delete steps (deleting offers Undo; at least one row is kept).
- Save and reload named protocols in this browser, or Save/Load `protocol` items via the LabTools Workbench.
- **Restore built-ins (n)** appears when built-in protocols were deleted or renamed, and adds them back (your own protocols are never overwritten).
- Configure alarm sound, repeating alarm (plus vibration on mobile), background Notifications (permission requested on opt-in), and Wake Lock (keep screen awake while a step runs).
- Import or export CSV under **Import or export CSV**.

## Built-in protocols

Seventeen common protocols are added to the saved-protocol list **once**, the first time the page opens in a browser (D-23). After that they are ordinary saved protocols: load, edit, save over, rename or delete them. A deleted built-in is not added again unless you click **Restore built-ins**. If you already have a saved protocol with the same name, yours is kept.

Times are typical starting values from the published sources below; where sources disagree the step note gives the range. Steps whose end point is judged under the microscope (differentiation, development) carry a note saying so — shorten them with **Next step** or extend with **Pause**. Temperatures that matter are part of the solution name. Slots are left empty because rack positions are lab-specific; repeated changes of the same solution are numbered (`Xylene 1`, `Xylene 2`, …). **Always check a protocol against your lab’s SOP and the reagent datasheet before use.**

| Protocol | Tissue | Source |
|---|---|---|
| Congo red — amyloid (Highman, paraffin) | Paraffin | [IHC World modified Highman’s](https://ihcworld.com/?p=1058); [StainsFile Highman’s Congo red](https://www.stainsfile.com/?p=1822); [SASoM method 130](https://med.st-andrews.ac.uk/wp-content/uploads/sites/27/2021/04/SASoM-METHOD-130-Congo-Red-Staining.pdf) |
| Fluoro-Jade C — degenerating neurons (mounted) | Mounted sections | Schmued et al. 2005, *Brain Res*; [Ikeda et al. 2010, *Acta Histochem Cytochem*](https://doi.org/10.1267/ahc.09018) |
| Golgi-Cox 1 — impregnation (FD Rapid GolgiStain) | Whole brain, days | [Davies & Carriba 2020, Bio-protocol prep319](https://bio-protocol.org/prep319) (based on the FD kit); [JoVE 63404](https://app.jove.com/t/63404/rapid-golgi-stain-for-dendritic-spine-visualization-hippocampus) |
| Golgi-Cox 2 — slide development (FD Rapid GolgiStain) | Mounted 100–200 µm | [Davies & Carriba 2020, Bio-protocol prep319](https://bio-protocol.org/prep319) |
| H&E — paraffin | Paraffin | [Penn MPIC](https://www.med.upenn.edu/CMSDLD/assets/user-content/documents/mpic-protocols/hande-staining-protocol.doc); [Harvard EHS SOP](https://www.ehs.harvard.edu/node/7717); [URMC CMSR](https://www.urmc.rochester.edu/MediaLibraries/URMCMedia/musculoskeletal-research/core-services/histology/documents/CMSRH-E.pdf) |
| IF/ICC — cultured cells | Cells on coverslips | [Cell Signaling Technology IF protocol](https://www.cellsignal.com/learn-and-support/protocols/protocol-if-cell-based-imaging) |
| Masson’s trichrome — paraffin | Paraffin | [URMC CMSR](https://urmcpublic-lb1.urmc.rochester.edu/MediaLibraries/URMCMedia/musculoskeletal-research/core-services/histology/documents/CMSR-Masson-s-trichrome.pdf); [UCSD CPC](https://grtc.ucsd.edu/_files/services/comparative-phenotyping/histopathology/cpc-massons-trichrome.pdf); [NCI BRD SOP](https://brd.nci.nih.gov/brd/sop/download-pdf/3078); [WebPath](https://www.tau.ac.il/medicine/tau-only/webpath/histhtml/manuals/massons.pdf) |
| Myelin — Black-Gold II (mounted) | Mounted sections | [MilliporeSigma Black-Gold II kit AG105](http://www.merckmillipore.com/DE/de/product/Black-Gold-II-Myelin-Staining-Kit,MM_NF-AG105); Schmued et al. 2008, *Brain Res* |
| Myelin — Luxol fast blue + cresyl violet (Klüver–Barrera) | Paraffin | [ProSciTech / EMS Klüver–Barrera](https://proscitech.freshdesk.com/support/solutions/articles/44002563623-kluver-barrera-method-for-myelin-and-nerve-cells); [LabCE LFB–CV](https://www.labce.com/spg538509_luxol_fast_blue_lfb___cresyl_violet_staining___sta.aspx); [Abcam ab150675](https://content.abcam.com/content/dam/abcam/product/documents/150/ab150675/Luxol-Fast-Blue-stain-protocol-book-v4b-ab150675%20(website).pdf) |
| Nissl — cresyl violet (paraffin) | Paraffin | [StainsFile](https://www.stainsfile.com/protocols/cresyl-violet-stain-for-nissl-bodies/); [OLB](https://theolb.readthedocs.io/en/latest/histology/cresyl-violet-staining-nissl-staining.html); [protocols.io](https://www.protocols.io/view/nissl-counterstaining-cresyl-violet-dfsv3ne6.html) |
| Nissl — thionin (fresh-frozen, mounted) | Frozen, mounted | [MUN thionin](https://play.psych.mun.ca/~smilway/thionin.html); [UW Rubel lab](https://depts.washington.edu/rubelab/protocols/Thionin-stain.html); [UCSD SOP 22](https://neurophysics.ucsd.edu/lab/sop%2022.pdf) |
| Oil Red O — lipids (frozen) | Frozen | [UCSD CPC](https://grtc.ucsd.edu/_files/services/comparative-phenotyping/histopathology/cpc-oil-red-o.pdf); [USask](https://healthsciencestest.usask.ca/facility-services/Histology/oil-red-o-staining-protocol-frozen-sections-version-1.0-january-2023.pdf) |
| PAS — periodic acid–Schiff (paraffin) | Paraffin | [URMC CMSR](https://urmcpublic-lb1.urmc.rochester.edu/MediaLibraries/URMCMedia/musculoskeletal-research/core-services/histology/documents/CMSR-PAS.pdf); [UCSD CPC](https://grtc.ucsd.edu/_files/services/comparative-phenotyping/histopathology/cpc-pas-stain.pdf); [WebPath](https://www.tau.ac.il/medicine/tau-only/webpath/histhtml/manuals/pas.pdf) |
| Prussian blue — Perls iron (paraffin) | Paraffin | [SASoM method 131](https://med.st-andrews.ac.uk/wp-content/uploads/sites/27/2021/04/SASoM-METHOD-131-Perls-Prussian-Blue-Staining.pdf); [NSCC Histotechnology](https://pressbooks.nscc.ca/histotechnology/?p=364); [WebPath](https://www.tau.ac.il/medicine/tau-only/webpath/histhtml/manuals/iron.pdf) |
| Silver — Bielschowsky (paraffin) | Paraffin | [WebPath (Univ. of Utah) Bielschowsky technique](https://webpath.med.utah.edu/HISTHTML/MANUALS/BIELSCH.PDF) |
| Sudan Black B — lipids (frozen) | Frozen | [StatLab / PolyRnD IFU K050](https://statlab.com/pdfs/ifu/IFU_k050.pdf); [Biorbyt kit manual](https://biorbyt.com/images/pub/media/additional_documents/New_site/Manual/orb1711001.pdf) |
| Toluidine blue — mast cells (paraffin) | Paraffin | [WebPath](https://www.tau.ac.il/medicine/tau-only/webpath/histhtml/manuals/toluid.pdf); [IHC World](https://ihcworld.com/?p=1141) |

The protocol data lives in [`stain-protocols.js`](stain-protocols.js) (`STAIN_BUILTIN_PROTOCOLS`, with a stable `id` and `source` per protocol). To add one, append it with a new `id`; browsers that already opened the page get it once on their next visit.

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
| `labtools:stain-timer:protocols:v1` | Named protocols saved to the browser-local library (built-ins carry a `builtin` id once added). |
| `labtools:stain-timer:builtins:v1` | Ids of built-in protocols already offered, so a deleted built-in is not added again. |

Workbench items (`protocol` type) are stored in the shared LabTools IndexedDB Workbench. A step note is saved as an optional `note` string and left out when empty, so older items load unchanged.

## CSV Import & Export

- **Import**: Reads columns by header name (column order does not matter; UTF-8 BOM, quoted fields, and comma/tab/semicolon delimiters are tolerated). Recognised headers include `Solution` (or `Reagent` / `Name`), `Duration Min` (or `Min`), `Duration Sec` (or `Sec`), optional `Slot` (or `Position` / `Jar` / `Station`), and optional `Note` (or `Notes` / `Comment` / `Instructions`).
- **Protocol CSV** (`stain-protocol.csv`):
  `Step,Solution,Duration Min,Duration Sec,Slot,Note`
  - **Change in D-23**: `Note` is appended as the final column.
- **Results CSV** (`stain-results.csv`):
  `Step,Solution,Duration Min,Duration Sec,Slot,Started At,Actual Duration (min),Paused (min)`
  - **Change in v2**: `Actual Duration (min)` now **excludes paused time** (`(endedAt - startedAt) - pausedMs`), and `Paused (min)` is appended as the final column.
  - All exported CSV cells are written through `labtoolsToCsv` with Excel formula-injection protection for non-numeric text.
- **Copy table**: Copies the notebook-ready results summary as tab-separated values (TSV).
