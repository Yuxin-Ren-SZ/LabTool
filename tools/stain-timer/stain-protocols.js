/**
 * Stain Timer — built-in protocols (stain-protocols.js)
 * =====================================================
 * No DOM. Loads in node:vm for unit tests (tests/unit/stain-timer.test.mjs).
 *
 * Common staining protocols that are added ONCE to the browser's saved-protocol
 * library (D-23). After that they are ordinary saved protocols: the user can
 * load, edit, overwrite or delete them, and a deleted one is not added again
 * unless the user asks to restore the built-ins.
 *
 * Times are typical starting values taken from the published sources listed
 * per protocol (also in tools/stain-timer/README.md). Steps whose end point is
 * judged under the microscope carry a note saying so. Temperatures that matter
 * are part of the solution name so they show on the run screen.
 *
 * Each protocol: { id, name, source, steps: [{ solution, durationMin, durationSec, slot, note }] }
 * `id` is stable and never reused; `name` is what appears in the library.
 */

var STAIN_BUILTIN_PROTOCOLS = (function () {
  'use strict';

  /** One step. Slots are left empty: rack positions are lab-specific. */
  function S(solution, min, sec, note) {
    return { solution: solution, durationMin: min, durationSec: sec || 0, slot: '', note: note || '' };
  }

  var HOUR = 60;
  var DAY = 24 * HOUR;

  /** Deparaffinize and rehydrate paraffin sections down to water. */
  function dewax() {
    return [
      S('Xylene 1', 3, 0, 'Paraffin sections. Work in a fume hood.'),
      S('Xylene 2', 3),
      S('Xylene 3', 3),
      S('100% EtOH 1', 2),
      S('100% EtOH 2', 2),
      S('95% EtOH', 2),
      S('70% EtOH', 2),
      S('dH₂O', 1),
    ];
  }

  /**
   * Dehydrate, clear and coverslip.
   * @param {{first95: (Array<number>|false), finalNote: string}} [opts]
   *   first95: the 95% step as [min, sec], or false to leave it out; finalNote replaces the coverslip note.
   */
  function dehydrate(opts) {
    var first95 = opts && opts.first95 !== undefined ? opts.first95 : [1, 0];
    var finalNote = (opts && opts.finalNote) || 'Coverslip from xylene with a resinous mountant (e.g. DPX).';
    var out = [];
    if (first95) out.push(S('95% EtOH (dehydrate)', first95[0], first95[1]));
    out.push(
      S('100% EtOH (dehydrate) 1', 2),
      S('100% EtOH (dehydrate) 2', 2),
      S('Xylene (clear) 1', 3),
      S('Xylene (clear) 2', 3, 0, finalNote)
    );
    return out;
  }

  function list() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) out = out.concat(arguments[i]);
    return out;
  }

  return [
    {
      id: 'he-paraffin',
      name: 'H&E — paraffin',
      source: 'Penn MPIC H&E protocol; Harvard EHS H&E SOP; URMC CMSR H&E',
      steps: list(dewax(), [
        S('Hematoxylin (Harris or Mayer’s)', 5, 0, 'Time depends on the hematoxylin: Mayer’s is often 1–10 min.'),
        S('Running tap water', 2),
        S('1% acid alcohol', 0, 10, 'Differentiate: a few dips. Nuclei crisp, background clear — check under the microscope.'),
        S('Running tap water', 1),
        S('Bluing reagent (Scott’s)', 1, 0, 'Until nuclei turn blue.'),
        S('Running tap water', 2),
        S('95% EtOH', 0, 30, 'Rinse before eosin.'),
        S('Eosin Y', 0, 40, '30–45 s; use the longer time for older eosin.'),
      ], dehydrate()),
    },
    {
      id: 'nissl-cresyl-violet',
      name: 'Nissl — cresyl violet (paraffin)',
      source: 'StainsFile cresyl violet for Nissl bodies; OLB cresyl violet; protocols.io Nissl counterstain',
      steps: list(dewax(), [
        S('0.1% cresyl violet', 10, 0, '4–15 min. Warming the stain (37–50 °C) speeds it up.'),
        S('dH₂O', 0, 30, 'Quick rinse.'),
        S('70% EtOH', 1),
        S('95% EtOH + acetic acid (differentiate)', 1, 0,
          'Seconds to 2 min — check under the microscope: Nissl bodies purple, background nearly clear.'),
      ], dehydrate({ first95: false })),
    },
    {
      id: 'nissl-thionin-frozen',
      name: 'Nissl — thionin (fresh-frozen, mounted)',
      source: 'StainsFile / MUN thionin for fresh-frozen sections; UW Rubel lab thionin; UCSD SOP 22',
      steps: [
        S('70% EtOH', 1, 0, 'Slide-mounted frozen sections. Never plunge straight into water — sections lift off.'),
        S('50% EtOH', 1),
        S('dH₂O', 1, 0, 'Water, not PBS: phosphate makes thionin precipitate.'),
        S('Thionin', 10, 0, '30 s–20 min depending on stain strength and age. Test one slide first.'),
        S('dH₂O', 1),
        S('50% EtOH', 1),
        S('95% EtOH (differentiate)', 1, 0, 'Check under the microscope: cells blue-violet, background clear.'),
        S('100% EtOH 1', 2),
        S('100% EtOH 2', 2),
        S('Xylene 1', 3),
        S('Xylene 2', 3, 0, 'Coverslip from xylene with a resinous mountant.'),
      ],
    },
    {
      id: 'myelin-lfb-cv',
      name: 'Myelin — Luxol fast blue + cresyl violet (Klüver–Barrera)',
      source: 'ProSciTech / EMS Klüver–Barrera method; LabCE LFB and LFB–cresyl violet; Abcam ab150675',
      steps: [
        S('Xylene 1', 3, 0, 'Paraffin sections. Work in a fume hood.'),
        S('Xylene 2', 3),
        S('Xylene 3', 3),
        S('100% EtOH 1', 2),
        S('100% EtOH 2', 2),
        S('95% EtOH', 2, 0, 'Stop at 95% — LFB is alcoholic.'),
        S('0.1% Luxol fast blue @ 56 °C', 16 * HOUR, 0,
          'Overnight in a sealed jar. Alternatives: 60 °C for 2–4 h, or room temperature for 24 h.'),
        S('95% EtOH (rinse)', 1, 0, 'Removes excess stain.'),
        S('dH₂O', 1),
        S('0.05% lithium carbonate', 0, 30, 'Differentiate slides one at a time (10–30 s).'),
        S('70% EtOH (differentiate)', 0, 30,
          'Repeat lithium carbonate → 70% EtOH until grey matter is clear and white matter sharp. Check under the microscope.'),
        S('dH₂O', 1),
        S('0.1% cresyl violet', 5, 0, 'Nissl counterstain; time varies by lab. Skip this and the next step for LFB alone.'),
        S('95% EtOH (differentiate)', 1, 0, 'Check under the microscope.'),
      ].concat(dehydrate({ first95: false })),
    },
    {
      id: 'myelin-black-gold-ii',
      name: 'Myelin — Black-Gold II (mounted)',
      source: 'MilliporeSigma Black-Gold II Myelin Staining Kit (AG105) instructions; Schmued et al. 2008, Brain Res',
      steps: list([
        S('dH₂O', 2, 0, 'Rehydrate dried, slide-mounted sections.'),
        S('0.3% Black-Gold II in 0.9% saline @ 60 °C', 12, 0,
          'Pre-heat the stain to 60 °C — staining is very temperature dependent. Done when the finest fibers are black (12–18 min).'),
        S('dH₂O rinse 1', 2),
        S('dH₂O rinse 2', 2),
        S('1% sodium thiosulfate @ 60 °C', 3, 0, 'Pre-heated. Fixes the stain.'),
        S('dH₂O rinse 3', 2),
        S('dH₂O rinse 4', 2),
        S('dH₂O rinse 5', 2),
      ], dehydrate()),
    },
    {
      id: 'fluoro-jade-c',
      name: 'Fluoro-Jade C — degenerating neurons (mounted)',
      source: 'Schmued et al. 2005, Brain Res; Ikeda et al. 2010, Acta Histochem Cytochem (doi:10.1267/ahc.09018)',
      steps: [
        S('1% NaOH in 80% EtOH', 5, 0, 'Air-dried, slide-mounted sections.'),
        S('70% EtOH', 2),
        S('dH₂O 1', 2),
        S('0.06% potassium permanganate', 10, 0,
          'If combining with immunofluorescence, do the IF first and shorten this to about 5 min.'),
        S('dH₂O 2', 2),
        S('0.0001% Fluoro-Jade C in 0.1% acetic acid', 10, 0, 'Protect from light. DAPI can be added to this solution.'),
        S('dH₂O wash 1', 1),
        S('dH₂O wash 2', 1),
        S('dH₂O wash 3', 1),
        S('Dry on 50 °C slide warmer', 10, 0, 'Until completely dry (5–30 min).'),
        S('Xylene', 1, 0, 'Coverslip with DPX.'),
      ],
    },
    {
      id: 'masson-trichrome',
      name: 'Masson’s trichrome — paraffin',
      source: 'URMC CMSR Masson’s trichrome; UCSD CPC Masson’s trichrome; NCI BRD SOP; WebPath (Tel Aviv) Masson',
      steps: list(dewax(), [
        S('Bouin’s @ 56 °C', 60, 0, 'Mordant. SOPs vary: 58 °C for 15 min, 65 °C for 30 min. Fume hood.'),
        S('Running tap water', 5, 0, 'Until the yellow color is gone.'),
        S('Weigert’s iron hematoxylin', 10, 0, 'Working solution: equal parts A + B, mixed fresh. 5–15 min.'),
        S('Running tap water', 10),
        S('dH₂O', 1),
        S('Biebrich scarlet–acid fuchsin', 5, 0, '3–5 min.'),
        S('dH₂O', 1),
        S('Phosphomolybdic / phosphotungstic acid', 10, 0, 'Until collagen is no longer red (2–15 min).'),
        S('Aniline blue', 5, 0, 'Transfer straight from PMA/PTA without rinsing. 3–15 min.'),
        S('dH₂O', 0, 30, 'Brief rinse.'),
        S('1% acetic acid', 2),
      ], dehydrate({ first95: [0, 30] })),
    },
    {
      id: 'pas-paraffin',
      name: 'PAS — periodic acid–Schiff (paraffin)',
      source: 'URMC CMSR PAS; UCSD CPC PAS; WebPath (Tel Aviv) PAS',
      steps: list(dewax(), [
        S('0.5% periodic acid', 5),
        S('dH₂O (rinse)', 1),
        S('Schiff reagent', 15, 0, 'Bring the reagent to room temperature first. 10–20 min.'),
        S('Running tap water', 5, 0, 'Pink color develops (5–10 min).'),
        S('Mayer’s hematoxylin', 1, 0, 'Nuclear counterstain.'),
        S('Running tap water', 5, 0, 'Blues the nuclei.'),
      ], dehydrate()),
    },
    {
      id: 'prussian-blue-perls',
      name: 'Prussian blue — Perls iron (paraffin)',
      source: 'SASoM method 131 Perls Prussian blue; NSCC Histotechnology (Perls); WebPath (Tel Aviv) iron stain',
      steps: list(dewax(), [
        S('20% HCl + 10% potassium ferrocyanide (1:1)', 20, 0, 'Mix equal parts just before use. Fume hood.'),
        S('dH₂O wash — 3 changes', 1, 30, 'Wash out every trace of acid ferrocyanide, or a red precipitate forms with the counterstain.'),
        S('Nuclear fast red', 5),
        S('dH₂O wash — 2 changes', 1),
      ], dehydrate()),
    },
    {
      id: 'congo-red-highman',
      name: 'Congo red — amyloid (Highman, paraffin)',
      source: 'IHC World modified Highman’s Congo red; StainsFile Highman’s Congo red; SASoM method 130',
      steps: list(dewax(), [
        S('Congo red solution', 15, 0, '15–20 min. Sections 8–10 µm.'),
        S('dH₂O (rinse)', 0, 30),
        S('Alkaline alcohol (differentiate)', 0, 5, '5–10 quick dips.'),
        S('Running tap water', 1),
        S('Gill’s hematoxylin', 0, 30),
        S('Running tap water', 2, 0, 'Blues the nuclei.'),
      ], dehydrate({ finalNote: 'Coverslip with a resinous mountant. Amyloid: red, with apple-green birefringence under polarized light.' })),
    },
    {
      id: 'toluidine-blue-mast',
      name: 'Toluidine blue — mast cells (paraffin)',
      source: 'WebPath (Tel Aviv) toluidine blue for mast cells; IHC World toluidine blue',
      steps: list(dewax(), [
        S('0.1% toluidine blue, pH 2.0–2.5', 2, 0, '1–3 min. Make fresh; above pH 2.5 contrast drops.'),
        S('dH₂O wash — 3 changes', 0, 30),
        S('95% EtOH (dehydrate)', 0, 10, 'About 10 quick dips — the stain fades in alcohol.'),
        S('100% EtOH (dehydrate) 1', 0, 10, 'About 10 quick dips.'),
        S('100% EtOH (dehydrate) 2', 0, 10, 'About 10 quick dips.'),
        S('Xylene (clear) 1', 3),
        S('Xylene (clear) 2', 3, 0, 'Coverslip from xylene with a resinous mountant. Mast cells violet/red-purple, background blue.'),
      ]),
    },
    {
      id: 'oil-red-o-frozen',
      name: 'Oil Red O — lipids (frozen)',
      source: 'UCSD CPC Oil Red O for frozen sections; USask Oil Red O frozen sections',
      steps: [
        S('Air dry', 30, 0, 'Frozen sections on slides, at least 30 min.'),
        S('10% neutral buffered formalin', 10),
        S('60% isopropanol', 0, 5, 'One quick dip.'),
        S('Oil Red O working solution', 15, 0, 'Freshly prepared and filtered. 10–20 min.'),
        S('60% isopropanol', 0, 5, 'One quick dip.'),
        S('dH₂O', 1),
        S('Mayer’s hematoxylin', 1, 0, 'Optional nuclear counterstain.'),
        S('Tap water', 2, 0,
          'Coverslip at once with an aqueous mountant; do not let it dry. No alcohol or xylene — they dissolve lipids. Don’t press the coverslip.'),
      ],
    },
    {
      id: 'sudan-black-b-frozen',
      name: 'Sudan Black B — lipids (frozen)',
      source: 'StatLab / PolyRnD Sudan Black B kit insert (IFU K050); Biorbyt Sudan Black B kit manual',
      steps: [
        S('Propylene glycol', 2, 0, 'Formalin-fixed frozen sections, 8–10 µm.'),
        S('Sudan Black B in propylene glycol', 60, 0, '1–2 h at room temperature. Some kits use 10 min at 60 °C instead.'),
        S('85% propylene glycol (differentiate)', 1, 0, '1–5 min.'),
        S('dH₂O', 1),
        S('0.1% nuclear fast red', 2),
        S('dH₂O', 1, 0, 'Mount in glycerine jelly or another aqueous mountant. No alcohol or xylene.'),
      ],
    },
    {
      id: 'silver-bielschowsky',
      name: 'Silver — Bielschowsky (paraffin)',
      source: 'WebPath (Univ. of Utah) Bielschowsky technique for senile plaques',
      steps: list(dewax(), [
        S('dH₂O — 3 changes', 1, 30, 'Acid-cleaned glassware throughout. Fume hood.'),
        S('20% silver nitrate @ 37 °C', 15, 0, 'Pre-warm the jar (about 35 s in a microwave), then 37 °C oven.'),
        S('dH₂O wash — 3 changes', 1, 30),
        S('Ammoniacal silver @ 37 °C', 10, 0, 'Make just before use and discard after (it can become explosive). 37 °C oven.'),
        S('Working developer', 2, 0,
          '1–5 min — check under the microscope: fibers black, background yellow-brown.'),
        S('Ammonia water', 0, 30, 'Fresh. Stops development.'),
        S('dH₂O wash — 3 changes', 1, 30),
        S('5% sodium thiosulfate', 2),
        S('dH₂O wash — 3 changes', 1, 30),
      ], dehydrate()),
    },
    {
      id: 'golgi-cox-impregnation',
      name: 'Golgi-Cox 1 — impregnation (FD Rapid GolgiStain)',
      source: 'Davies & Carriba 2020, Bio-protocol prep319 (based on FD Rapid GolgiStain kit); JoVE 63404',
      steps: [
        S('Impregnation solution A + B (day 1)', DAY, 0,
          'Mix A + B 1:1 24 h ahead; keep unstirred, in the dark, at room temperature. Replace with fresh solution after day 1.'),
        S('Impregnation solution A + B (fresh)', 13 * DAY, 0,
          '2 weeks in total, in the dark. Gently swirl every 4–5 days; leave the precipitate behind.'),
        S('Solution C (day 1)', DAY, 0, 'In the dark. Replace with fresh solution C after day 1.'),
        S('Solution C (fresh)', 2 * DAY, 0,
          '3–7 days in total (some protocols: 48–72 h at 4 °C). Then snap-freeze and section at 100–200 µm.'),
      ],
    },
    {
      id: 'golgi-cox-development',
      name: 'Golgi-Cox 2 — slide development (FD Rapid GolgiStain)',
      source: 'Davies & Carriba 2020, Bio-protocol prep319 (based on FD Rapid GolgiStain kit)',
      steps: [
        S('dH₂O 1', 4, 0, 'Sections on gelatin-coated slides, dried at least 24 h in the dark.'),
        S('dH₂O 2', 4),
        S('Solution D + E + dH₂O (1:1:2)', 10, 0, 'Mix just before use.'),
        S('dH₂O 3', 4),
        S('dH₂O 4', 4),
        S('50% EtOH', 4),
        S('75% EtOH', 4),
        S('95% EtOH', 4),
        S('100% EtOH 1', 4),
        S('100% EtOH 2', 4),
        S('100% EtOH 3', 4),
        S('100% EtOH 4', 4),
        S('Xylene 1', 4),
        S('Xylene 2', 4),
        S('Xylene 3', 4, 0, 'Coverslip with Permount or Eukitt.'),
      ],
    },
    {
      id: 'if-icc-cultured-cells',
      name: 'IF/ICC — cultured cells',
      source: 'Cell Signaling Technology immunofluorescence protocol for cultured cells',
      steps: [
        S('4% formaldehyde in PBS', 15, 0, 'Methanol-free; room temperature.'),
        S('PBS wash 1', 5),
        S('PBS wash 2', 5),
        S('PBS wash 3', 5),
        S('Blocking buffer (5% normal serum + 0.3% Triton X-100)', 60, 0,
          'Serum from the secondary antibody host species. Triton permeabilizes during blocking.'),
        S('Primary antibody @ 4 °C', 16 * HOUR, 0, 'Overnight. Some antibodies work at 1–2 h room temperature — check the datasheet.'),
        S('PBS wash 4', 5),
        S('PBS wash 5', 5),
        S('PBS wash 6', 5),
        S('Secondary antibody (dark)', 60, 0, '1–2 h at room temperature, protected from light.'),
        S('PBS wash 7', 5, 0, 'Keep in the dark from here on.'),
        S('PBS wash 8', 5),
        S('PBS wash 9', 5),
        S('DAPI / Hoechst', 5, 0, 'Optional: skip if the mountant contains DAPI.'),
        S('PBS wash 10', 5, 0, 'Mount with antifade mountant.'),
      ],
    },
  ];
})();
