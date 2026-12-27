/**
 * Buffer Recipes — built-in chemicals and recipes (data only, no DOM).
 *
 * BR_CHEMICALS[id]
 *   name, search?     search: extra words that find recipes using it
 *   forms[]           what the bottle can hold. The first form is the default
 *                     and the reference for mass-based amounts (% w/v, g/L).
 *     { id, label, mw }          a solid; mw in g/mol, hydrate water included
 *     { id, label, stock: [v, unit] }   a liquid, dosed by volume
 *     titrate         acid/base needed when this form sets the pH
 *     swap            text: NOT chemically identical; shown as a warning
 *     note            text shown when the form is chosen
 *   stocks[]          [value, unit] of common stock solutions
 *
 * BR_RECIPES[]        amounts are for 1×; `strengths[0]` is the default
 *   comps[]           { chem | base, amount, unit, only?, def?, buffer?, late? }
 *     base            another recipe id (PBS in PBS-T)
 *     only            allowed form ids; also hides stock solutions
 *     def             default choice id ('s:0.5:M' = 0.5 M stock)
 *     buffer          this component sets the pH
 *     late            added after the rest (see `lateStep`)
 *   variants[]        { id, label, amounts?: {chem: n}, ph?, strengths?, after? }
 *   ph                { v, with } adjust · { v, check: true } only check ·
 *                     { none: text } leave alone
 *   src               [label, url]; every built-in recipe cites one (A-05)
 *
 * Units are the ids of LABTOOLS_DIL_UNITS (labtools-dilution.js).
 */
'use strict';

var BR_CATEGORIES = [
  { id: 'saline', name: 'Saline & cell work' },
  { id: 'stock', name: 'Stock solutions' },
  { id: 'nucleic', name: 'DNA & RNA' },
  { id: 'protein', name: 'Protein & western blot' },
  { id: 'histology', name: 'Fixation, IHC & ELISA' },
  { id: 'media', name: 'Growth media' },
  { id: 'mine', name: 'My recipes' },
];

var BR_K_FOR_NA = 'Potassium salt in place of sodium: same phosphate, different ions. Avoid it with SDS (potassium dodecyl sulfate precipitates).';
var BR_NA_FOR_K = 'Sodium salt in place of potassium: same phosphate, different ions.';

var BR_CHEMICALS = {
  nacl: { name: 'NaCl', search: 'sodium chloride salt', forms: [{ id: 'solid', label: 'Solid', mw: 58.44 }], stocks: [[5, 'M']] },
  kcl: { name: 'KCl', search: 'potassium chloride', forms: [{ id: 'solid', label: 'Solid', mw: 74.55 }], stocks: [[1, 'M'], [3, 'M']] },
  na2hpo4: { name: 'Na₂HPO₄', search: 'disodium hydrogen phosphate dibasic', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 141.96 },
    { id: '2h2o', label: 'Dihydrate · 2H₂O', mw: 177.99 },
    { id: '7h2o', label: 'Heptahydrate · 7H₂O', mw: 268.07 },
    { id: '12h2o', label: 'Dodecahydrate · 12H₂O', mw: 358.14 },
    { id: 'k', label: 'K₂HPO₄, anhydrous', mw: 174.18, swap: BR_K_FOR_NA },
    { id: 'k3h2o', label: 'K₂HPO₄ · 3H₂O', mw: 228.22, swap: BR_K_FOR_NA },
  ], stocks: [[1, 'M'], [0.5, 'M']] },
  nah2po4: { name: 'NaH₂PO₄', search: 'sodium dihydrogen phosphate monobasic', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 119.98 },
    { id: 'h2o', label: 'Monohydrate · H₂O', mw: 137.99 },
    { id: '2h2o', label: 'Dihydrate · 2H₂O', mw: 156.01 },
    { id: 'k', label: 'KH₂PO₄', mw: 136.09, swap: BR_K_FOR_NA },
  ], stocks: [[1, 'M']] },
  kh2po4: { name: 'KH₂PO₄', search: 'potassium dihydrogen phosphate monobasic', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 136.09 },
    { id: 'na', label: 'NaH₂PO₄, anhydrous', mw: 119.98, swap: BR_NA_FOR_K },
    { id: 'nah2o', label: 'NaH₂PO₄ · H₂O', mw: 137.99, swap: BR_NA_FOR_K },
    { id: 'na2h2o', label: 'NaH₂PO₄ · 2H₂O', mw: 156.01, swap: BR_NA_FOR_K },
  ], stocks: [[1, 'M']] },
  k2hpo4: { name: 'K₂HPO₄', search: 'dipotassium hydrogen phosphate dibasic', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 174.18 },
    { id: '3h2o', label: 'Trihydrate · 3H₂O', mw: 228.22 },
  ], stocks: [[1, 'M']] },
  cacl2: { name: 'CaCl₂', search: 'calcium chloride', forms: [
    { id: '2h2o', label: 'Dihydrate · 2H₂O', mw: 147.01 },
    { id: 'anh', label: 'Anhydrous', mw: 110.98, note: 'Heats up as it dissolves. It also takes up water in storage, so a solution made from an old bottle can be weak.' },
    { id: '6h2o', label: 'Hexahydrate · 6H₂O', mw: 219.08 },
  ], stocks: [[1, 'M']] },
  mgcl2: { name: 'MgCl₂', search: 'magnesium chloride', forms: [
    { id: '6h2o', label: 'Hexahydrate · 6H₂O', mw: 203.30 },
    { id: 'anh', label: 'Anhydrous', mw: 95.21, note: 'Heats up strongly as it dissolves. Add it slowly.' },
    { id: 'so4', label: 'MgSO₄ · 7H₂O', mw: 246.47, swap: 'Sulfate in place of chloride: same magnesium, different anion.' },
  ], stocks: [[1, 'M'], [2, 'M']] },
  mgso4: { name: 'MgSO₄', search: 'magnesium sulfate', forms: [
    { id: '7h2o', label: 'Heptahydrate · 7H₂O', mw: 246.47 },
    { id: 'anh', label: 'Anhydrous', mw: 120.37, note: 'Heats up as it dissolves.' },
  ], stocks: [[1, 'M']] },
  glucose: { name: 'Glucose', search: 'dextrose sugar', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 180.16 },
    { id: 'h2o', label: 'Monohydrate · H₂O', mw: 198.17 },
  ], stocks: [[1, 'M'], [40, 'pct_wv'], [20, 'pct_wv']] },
  nahco3: { name: 'NaHCO₃', search: 'sodium bicarbonate hydrogen carbonate', forms: [{ id: 'solid', label: 'Solid', mw: 84.01 }], stocks: [[7.5, 'pct_wv']] },
  khco3: { name: 'KHCO₃', search: 'potassium bicarbonate', forms: [
    { id: 'solid', label: 'Solid', mw: 100.12 },
    { id: 'na', label: 'NaHCO₃', mw: 84.01, swap: 'Sodium salt in place of potassium: same bicarbonate, different ions.' },
  ], stocks: [[1, 'M']] },
  na2co3: { name: 'Na₂CO₃', search: 'sodium carbonate', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 105.99 },
    { id: 'h2o', label: 'Monohydrate · H₂O', mw: 124.00 },
    { id: '10h2o', label: 'Decahydrate · 10H₂O', mw: 286.14 },
  ], stocks: [[1, 'M']] },
  nh4cl: { name: 'NH₄Cl', search: 'ammonium chloride', forms: [{ id: 'solid', label: 'Solid', mw: 53.49 }], stocks: [] },
  tris: { name: 'Tris', search: 'trizma tromethamine', forms: [
    { id: 'base', label: 'Tris base', mw: 121.14, titrate: 'HCl' },
    { id: 'hcl', label: 'Tris-HCl', mw: 157.60, titrate: 'NaOH', note: 'Starts acidic, so NaOH sets the pH. The buffer holds more NaCl than one made from Tris base.' },
  ], stocks: [[1, 'M']] },
  hepes: { name: 'HEPES', search: '', forms: [
    { id: 'acid', label: 'Free acid', mw: 238.30, titrate: 'NaOH' },
    { id: 'na', label: 'Sodium salt', mw: 260.29, titrate: 'HCl', note: 'Starts alkaline, so HCl sets the pH. This adds chloride.' },
  ], stocks: [[1, 'M']] },
  mes: { name: 'MES', search: '', forms: [
    { id: 'h2o', label: 'Monohydrate · H₂O', mw: 213.25 },
    { id: 'anh', label: 'Anhydrous', mw: 195.24 },
  ], stocks: [] },
  mops: { name: 'MOPS', search: '', forms: [{ id: 'acid', label: 'Free acid', mw: 209.26 }], stocks: [] },
  edta: { name: 'EDTA', search: 'edetate chelator', forms: [
    { id: 'na2', label: 'Disodium · 2H₂O', mw: 372.24, titrate: 'NaOH' },
    { id: 'acid', label: 'Free acid', mw: 292.24, titrate: 'NaOH', note: 'Dissolves only with extra NaOH: about twice as much as the disodium salt. Recheck the pH.' },
  ], stocks: [[0.5, 'M']] },
  citrate: { name: 'Citrate', search: 'trisodium sodium citrate citric acid', forms: [
    { id: 'na3', label: 'Trisodium citrate · 2H₂O', mw: 294.10, titrate: 'HCl' },
    { id: 'na3anh', label: 'Trisodium citrate, anhydrous', mw: 258.07, titrate: 'HCl' },
    { id: 'acid', label: 'Citric acid, anhydrous', mw: 192.12, titrate: 'NaOH', note: 'Same citrate; NaOH supplies the sodium.' },
    { id: 'acidh2o', label: 'Citric acid · H₂O', mw: 210.14, titrate: 'NaOH', note: 'Same citrate; NaOH supplies the sodium.' },
  ], stocks: [] },
  naoac: { name: 'Sodium acetate', search: 'naoac ch3coona', forms: [
    { id: 'anh', label: 'Anhydrous', mw: 82.03 },
    { id: '3h2o', label: 'Trihydrate · 3H₂O', mw: 136.08 },
  ], stocks: [] },
  koac: { name: 'Potassium acetate', search: 'koac ch3cook', forms: [{ id: 'solid', label: 'Solid', mw: 98.14 }], stocks: [[5, 'M']] },
  acetic: { name: 'Acetic acid', search: 'glacial', forms: [{ id: 'glacial', label: 'Glacial (17.5 M)', stock: [17.5, 'M'] }], stocks: [] },
  boric: { name: 'Boric acid', search: 'borate', forms: [{ id: 'solid', label: 'Solid', mw: 61.83 }], stocks: [] },
  glycine: { name: 'Glycine', search: '', forms: [{ id: 'solid', label: 'Solid', mw: 75.07 }], stocks: [] },
  imidazole: { name: 'Imidazole', search: '', forms: [{ id: 'solid', label: 'Solid', mw: 68.08 }], stocks: [[1, 'M'], [2, 'M']] },
  naoh: { name: 'NaOH', search: 'sodium hydroxide', forms: [{ id: 'solid', label: 'Pellets', mw: 40.00 }], stocks: [[10, 'M'], [5, 'M'], [1, 'M']] },
  dtt: { name: 'DTT', search: 'dithiothreitol', forms: [{ id: 'solid', label: 'Solid', mw: 154.25 }], stocks: [[1, 'M']] },
  bme: { name: 'β-Mercaptoethanol', search: 'beta bme 2-mercaptoethanol', forms: [{ id: 'neat', label: 'Neat liquid', stock: [100, 'pct_vv'] }], stocks: [] },
  sds: { name: 'SDS', search: 'sodium dodecyl lauryl sulfate', forms: [{ id: 'solid', label: 'Solid', mw: 288.38 }], stocks: [[10, 'pct_wv'], [20, 'pct_wv']] },
  doc: { name: 'Sodium deoxycholate', search: 'doc', forms: [{ id: 'solid', label: 'Solid' }], stocks: [[10, 'pct_wv']] },
  np40: { name: 'NP-40', search: 'nonidet igepal ca-630', forms: [
    { id: 'neat', label: 'NP-40 or IGEPAL CA-630, neat', stock: [100, 'pct_vv'] },
    { id: 'triton', label: 'Triton X-100, neat', stock: [100, 'pct_vv'], swap: 'Triton X-100 in place of NP-40: a very similar detergent, but not the same one.' },
  ], stocks: [[10, 'pct_vv']] },
  tween: { name: 'Tween-20', search: 'polysorbate', forms: [{ id: 'neat', label: 'Neat liquid', stock: [100, 'pct_vv'], note: 'Thick liquid: draw it up slowly, or use a 10% stock.' }], stocks: [[10, 'pct_vv']] },
  glycerol: { name: 'Glycerol', search: 'glycerin', forms: [{ id: 'neat', label: 'Neat liquid', stock: [100, 'pct_vv'], note: 'Thick liquid: pour it into a cylinder or draw it up slowly.' }], stocks: [[50, 'pct_vv']] },
  methanol: { name: 'Methanol', search: 'meoh', forms: [{ id: 'neat', label: 'Neat liquid', stock: [100, 'pct_vv'] }], stocks: [] },
  bpb: { name: 'Bromophenol blue', search: 'dye', forms: [{ id: 'solid', label: 'Solid' }], stocks: [[1, 'pct_wv']] },
  bsa: { name: 'BSA', search: 'bovine serum albumin', forms: [{ id: 'solid', label: 'Powder' }], stocks: [[10, 'pct_wv'], [7.5, 'pct_wv'], [30, 'pct_wv']] },
  rnase: { name: 'RNase A', search: 'ribonuclease', forms: [{ id: 'solid', label: 'Powder' }], stocks: [[10, 'mg/mL'], [100, 'mg/mL']] },
  pfa: { name: 'Paraformaldehyde', search: 'pfa formaldehyde', forms: [{ id: 'solid', label: 'Powder' }], stocks: [[16, 'pct_wv'], [32, 'pct_wv']] },
  formalin: { name: 'Formaldehyde solution (37–40%)', search: 'formalin', forms: [{ id: 'neat', label: 'Concentrated formalin', stock: [100, 'pct_vv'] }], stocks: [] },
  tryptone: { name: 'Tryptone', search: '', forms: [{ id: 'solid', label: 'Powder' }], stocks: [] },
  peptone: { name: 'Peptone', search: '', forms: [{ id: 'solid', label: 'Powder' }], stocks: [] },
  yeast: { name: 'Yeast extract', search: '', forms: [{ id: 'solid', label: 'Powder' }], stocks: [] },
  agar: { name: 'Agar', search: '', forms: [{ id: 'solid', label: 'Powder' }], stocks: [] },
};

var BR_SRC = {
  promega: ['Promega, Recipes for Common Laboratory Solutions', 'https://promega.com/-/media/files/resources/technical-references/recipes-for-common-lab-solutions.pdf'],
  thermo: ['Thermo Fisher, protein electrophoresis and western blot recipes', 'https://assets.thermofisher.com/TFS-Assets/BID/Reference-Materials/protein-electrophoresis-western-blot-recipes-protocol.pdf'],
  abcam: ['Abcam, buffers and stock solutions for western blot', 'https://www.abcam.com/en-us/technical-resources/guides/western-blot-guide/buffers-and-stock-solutions'],
  qiagen: ['QIAGEN, plasmid buffer composition (FAQ 418)', 'https://www.qiagen.com/us/resources/faq/418'],
  heyer: ['Heyer lab, UC Davis: reagents and solutions (Current Protocols appendix)', 'https://heyerlab.ucdavis.edu/wp-content/uploads/2013/11/Solutions-2.pdf'],
};
function brCsh(rec) { return ['Cold Spring Harbor Protocols', 'https://cshprotocols.cshlp.org/content/' + rec + '.short']; }

/** 0.1 M sodium phosphate, 25 °C: % of the phosphate that is Na₂HPO₄. */
var BR_PHOSPHATE = [['5.8', 7.9], ['6.0', 12.0], ['6.2', 17.8], ['6.4', 25.5], ['6.6', 35.2], ['6.8', 46.3],
  ['7.0', 57.7], ['7.2', 68.4], ['7.4', 77.4], ['7.6', 84.5], ['7.8', 89.6], ['8.0', 93.2]];

function brPhVariants(list, withWhat) {
  return list.map(function (v) { return { id: v, label: 'pH ' + v, ph: { v: v, with: withWhat } }; });
}

var BR_STERILE = 'Autoclave, or filter through 0.22 µm.';
var BR_AGAR = 'Autoclave, cool to about 55 °C, add antibiotic if needed, and pour (20–25 mL per 10 cm plate).';
var BR_AUTOCLAVE = 'Autoclave for 20 min on a liquid cycle. Cool before adding antibiotic.';

var BR_RECIPES = [
  // ── Saline & cell work ────────────────────────────────────────────────────
  { id: 'pbs', name: 'PBS', aka: ['Phosphate-buffered saline'], cat: 'saline', tags: ['wash', 'cell culture', 'IHC', 'phosphate'],
    use: 'Isotonic wash and diluent, without calcium or magnesium.', strengths: [1, 10],
    comps: [{ chem: 'nacl', amount: 137, unit: 'mM' }, { chem: 'kcl', amount: 2.7, unit: 'mM' },
      { chem: 'na2hpo4', amount: 10, unit: 'mM', buffer: true }, { chem: 'kh2po4', amount: 1.8, unit: 'mM' }],
    ph: { v: '7.4', with: 'HCl' }, after: [BR_STERILE],
    notes: ['The pH shifts when a 10× stock is diluted. Check the pH at 1×.', 'A cold 10× stock can form crystals. Warm it to dissolve them.'],
    store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'dpbs', name: 'DPBS', aka: ['Dulbecco’s phosphate-buffered saline'], cat: 'saline', tags: ['wash', 'cell culture', 'phosphate'],
    use: 'Cell wash. Use the version without Ca/Mg before trypsin.',
    variants: [{ id: 'free', label: 'Without Ca²⁺/Mg²⁺', amounts: { cacl2: 0, mgcl2: 0 }, strengths: [1, 10] }, { id: 'camg', label: 'With Ca²⁺/Mg²⁺' }], strengths: [1],
    comps: [{ chem: 'nacl', amount: 137.9, unit: 'mM' }, { chem: 'kcl', amount: 2.67, unit: 'mM' },
      { chem: 'na2hpo4', amount: 8.06, unit: 'mM', buffer: true }, { chem: 'kh2po4', amount: 1.47, unit: 'mM' },
      { chem: 'mgcl2', amount: 0.493, unit: 'mM' }, { chem: 'cacl2', amount: 0.901, unit: 'mM' }],
    mix: 'Dissolve the salts one at a time. If the recipe has CaCl₂, add it last, already dissolved in a little water, while stirring.',
    ph: { v: '7.0–7.2', with: 'HCl' }, after: ['Filter through 0.22 µm. Do not autoclave the version with calcium: it can precipitate.'],
    store: 'Room temperature.', src: ['Thermo Fisher, formulation 14040', 'https://www.thermofisher.com/us/en/home/technical-resources/media-formulation.144.html'] },
  { id: 'pbst', name: 'PBS-T', aka: ['PBST', 'PBS with Tween-20'], cat: 'saline', tags: ['wash', 'western blot', 'ELISA', 'IHC', 'detergent'],
    use: 'Wash buffer for immunoassays and staining.', strengths: [1],
    variants: [{ id: '01', label: '0.1% Tween-20' }, { id: '005', label: '0.05% Tween-20', amounts: { tween: 0.05 } }],
    comps: [{ base: 'pbs', amount: 1, unit: 'x', buffer: true }, { chem: 'tween', amount: 0.1, unit: 'pct_vv', late: true }],
    ph: { v: '7.4', with: 'HCl' }, lateStep: 'Add {late} and stir gently to limit foam.', store: 'Room temperature.', src: BR_SRC.abcam },
  { id: 'hbss', name: 'HBSS', aka: ['Hanks’ balanced salt solution', 'Hank'], cat: 'saline', tags: ['wash', 'cell culture', 'tissue'],
    use: 'Holds cells and tissue for short periods in room air.', strengths: [1],
    variants: [{ id: 'camg', label: 'With Ca²⁺/Mg²⁺' }, { id: 'free', label: 'Without Ca²⁺/Mg²⁺', amounts: { cacl2: 0, mgcl2: 0, mgso4: 0 } }],
    comps: [{ chem: 'nacl', amount: 137.9, unit: 'mM' }, { chem: 'kcl', amount: 5.33, unit: 'mM' }, { chem: 'na2hpo4', amount: 0.338, unit: 'mM' },
      { chem: 'kh2po4', amount: 0.441, unit: 'mM' }, { chem: 'glucose', amount: 5.56, unit: 'mM' }, { chem: 'nahco3', amount: 4.17, unit: 'mM' },
      { chem: 'mgcl2', amount: 0.493, unit: 'mM' }, { chem: 'mgso4', amount: 0.407, unit: 'mM' }, { chem: 'cacl2', amount: 1.26, unit: 'mM' }],
    mix: 'Dissolve the ingredients one at a time. If the recipe has CaCl₂, add it last, already dissolved in a little water, while stirring.',
    ph: { v: '7.2–7.4', check: true }, after: ['Filter through 0.22 µm. Do not autoclave: glucose and bicarbonate break down.'],
    store: '4 °C.', src: ['Thermo Fisher, formulation 14025', 'https://www.thermofisher.com/us/en/home/technical-resources/media-formulation.153.html'] },
  { id: 'macs', name: 'MACS buffer', aka: ['Magnetic cell separation buffer', 'autoMACS'], cat: 'saline', tags: ['cell sorting', 'flow cytometry', 'wash'],
    use: 'Magnetic cell separation; also works as a flow cytometry stain buffer.', strengths: [1], volume: 500,
    comps: [{ base: 'pbs', amount: 1, unit: 'x', buffer: true }, { chem: 'bsa', amount: 0.5, unit: 'pct_wv' }, { chem: 'edta', amount: 2, unit: 'mM', def: 's:0.5:M' }],
    mix: 'Add the ingredients. Sprinkle BSA powder on the surface and let it sink; do not stir hard.',
    ph: { v: '7.2', check: true }, after: ['Filter through 0.22 µm. Degas before use: bubbles block the column.'],
    store: '4 °C.', src: ['Miltenyi Biotec, MicroBead data sheet', 'https://static.miltenyibiotec.com/asset/150655405641/document_kgc6ftt7bh1m3fmdkb4tdo5r67?content-disposition=inline'] },
  { id: 'ack', name: 'ACK lysis buffer', aka: ['Red blood cell lysis buffer', 'RBC lysis', 'Ammonium-chloride-potassium'], cat: 'saline', tags: ['lysis', 'blood', 'spleen', 'flow cytometry'],
    use: 'Lyses red blood cells in blood, spleen or marrow.', strengths: [1, 10],
    comps: [{ chem: 'nh4cl', amount: 150, unit: 'mM' }, { chem: 'khco3', amount: 10, unit: 'mM' }, { chem: 'edta', amount: 0.1, unit: 'mM', def: 's:0.5:M' }],
    ph: { v: '7.2–7.4', with: 'HCl' }, after: ['Filter through 0.22 µm.'], store: '4 °C for storage. Warm to room temperature before use.',
    src: ['STAR Protocols, 10× ACK lysis buffer', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7806516/table/undtbl5'] },
  { id: 'hbs', name: '2× HBS', aka: ['HEPES-buffered saline', 'Calcium phosphate transfection buffer'], cat: 'saline', tags: ['transfection', 'cell culture'],
    use: 'Calcium phosphate transfection.', strengths: [2], volume: 500,
    comps: [{ chem: 'hepes', amount: 25, unit: 'mM', buffer: true }, { chem: 'nacl', amount: 140, unit: 'mM' }, { chem: 'na2hpo4', amount: 0.75, unit: 'mM' }],
    ph: { v: '7.05', with: 'NaOH' }, after: ['Filter through 0.22 µm. Test each batch.'],
    notes: ['The pH decides whether transfection works. Set it to within 0.05, or make batches at 6.95, 7.00 and 7.05 and test them.'],
    store: '−20 °C in aliquots.', src: ['Merck, Calcium Phosphate Transfection Kit', 'https://www.merckmillipore.com/AE/en/technical-documents/protocol/cell-culture-and-cell-culture-analysis/transfection-and-gene-editing/calcium-phosphate-transfection-kit'] },

  // ── Stock solutions ───────────────────────────────────────────────────────
  { id: 'tris', name: 'Tris-HCl stock', aka: ['Tris buffer', '1 M Tris', '1.5 M Tris pH 8.8'], cat: 'stock', tags: ['pH buffer', 'SDS-PAGE', 'gel casting'],
    use: '1 M stock; 1.5 M at pH 8.8 for resolving gels.', strengths: [1],
    variants: [].concat(brPhVariants(['6.8', '7.4', '7.5', '7.6', '8.0'], 'HCl').map(function (v) { v.label = '1 M, ' + v.label; return v; }),
      [{ id: '8.8', label: '1.5 M, pH 8.8', amounts: { tris: 1.5 }, ph: { v: '8.8', with: 'HCl' } }]), defaultVariant: '8.0',
    comps: [{ chem: 'tris', amount: 1, unit: 'M', buffer: true }], after: ['Autoclave.'],
    notes: ['From Tris base, 1 L needs roughly 70 mL concentrated HCl for pH 7.4, 60 mL for 7.6 and 42 mL for 8.0. Add most of it, let the solution cool, then finish.'],
    store: 'Room temperature.', src: brCsh('2006/1/pdb.rec8747') },
  { id: 'edta', name: 'EDTA stock, 0.5 M', aka: ['0.5 M EDTA pH 8.0'], cat: 'stock', tags: ['chelator'],
    use: 'Chelator stock for most buffers here.', strengths: [1], volume: 500,
    comps: [{ chem: 'edta', amount: 0.5, unit: 'M', buffer: true }], ph: { v: '8.0', with: 'NaOH' }, after: ['Autoclave.'],
    notes: ['EDTA dissolves only as the pH nears 8.0. Keep stirring and add NaOH: about 20 g of pellets per litre for the disodium salt.'],
    store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'hepes', name: 'HEPES stock, 1 M', aka: ['1 M HEPES'], cat: 'stock', tags: ['pH buffer', 'cell culture'],
    use: 'Buffer stock for media and cell work.', strengths: [1], volume: 500, variants: brPhVariants(['7.2', '7.4', '7.5', '7.9'], 'NaOH'), defaultVariant: '7.4',
    comps: [{ chem: 'hepes', amount: 1, unit: 'M', buffer: true }], after: ['Filter through 0.22 µm.'], store: '4 °C, away from light.', src: ['AAT Bioquest, HEPES buffer (1 M, pH 7.5)', 'https://www.aatbio.com/resources/buffer-preparations-and-recipes/hepes-buffer-ph-7-5'] },
  { id: 'phosphate', name: 'Sodium phosphate buffer, 0.1 M', aka: ['Phosphate buffer', 'PB', 'NaPi', 'Sørensen Sorensen'], cat: 'stock', tags: ['pH buffer', 'fixation', 'phosphate'],
    use: 'Phosphate buffer without salt. The two salts set the pH.', strengths: [1], defaultVariant: '7.4',
    variants: BR_PHOSPHATE.map(function (r) {
      return { id: r[0], label: 'pH ' + r[0], amounts: { na2hpo4: r[1], nah2po4: Math.round((100 - r[1]) * 10) / 10 }, ph: { v: r[0], check: true } };
    }),
    comps: [{ chem: 'na2hpo4', amount: 77.4, unit: 'mM' }, { chem: 'nah2po4', amount: 22.6, unit: 'mM' }],
    after: [BR_STERILE], notes: ['The ratio is for 0.1 M at 25 °C. The pH moves when the buffer is diluted.'],
    store: 'Room temperature.', src: ['UTEP, phosphate buffer table (0.1 M, 25 °C)', 'https://utminers.utep.edu/rbernal/Resources/SOPs/Documents/Phosphate_buffer.pdf'] },
  { id: 'naoac', name: 'Sodium acetate, 3 M', aka: ['NaOAc pH 5.2'], cat: 'stock', tags: ['DNA precipitation', 'ethanol precipitation'],
    use: 'Ethanol precipitation of DNA and RNA.', strengths: [1], volume: 500, first: 0.7,
    comps: [{ chem: 'naoac', amount: 3, unit: 'M', buffer: true }], ph: { v: '5.2', with: 'glacial acetic acid' }, after: ['Autoclave.'],
    store: 'Room temperature.', src: brCsh('2006/1/pdb.rec8026') },
  { id: 'nacl', name: 'NaCl stock, 5 M', aka: ['Sodium chloride'], cat: 'stock', tags: ['salt'], use: 'Salt stock.', strengths: [1],
    comps: [{ chem: 'nacl', amount: 5, unit: 'M' }], mix: 'Add NaCl in portions while stirring. The last part dissolves slowly.', after: ['Autoclave.'], store: 'Room temperature.', src: brCsh('2006/1/pdb.rec8038') },
  { id: 'kcl', name: 'KCl stock, 1 M', aka: ['Potassium chloride'], cat: 'stock', tags: ['salt'], use: 'Salt stock.', strengths: [1], volume: 500,
    comps: [{ chem: 'kcl', amount: 1, unit: 'M' }], after: ['Autoclave.'], store: 'Room temperature.', src: BR_SRC.heyer },
  { id: 'mgcl2', name: 'MgCl₂ stock, 1 M', aka: ['Magnesium chloride'], cat: 'stock', tags: ['salt', 'PCR'], use: 'Magnesium stock.', strengths: [1], volume: 100,
    comps: [{ chem: 'mgcl2', amount: 1, unit: 'M' }], after: ['Autoclave.'], notes: ['MgCl₂ takes up water from the air. Use a fresh bottle and close it quickly.'], store: 'Room temperature.', src: BR_SRC.heyer },
  { id: 'cacl2', name: 'CaCl₂ stock, 1 M', aka: ['Calcium chloride'], cat: 'stock', tags: ['salt', 'transfection', 'competent cells'], use: 'Calcium stock.', strengths: [1], volume: 100,
    comps: [{ chem: 'cacl2', amount: 1, unit: 'M' }], after: ['Filter through 0.22 µm.'], store: '4 °C.', src: BR_SRC.heyer },
  { id: 'sds', name: 'SDS stock, 10%', aka: ['Sodium dodecyl sulfate', 'SLS'], cat: 'stock', tags: ['detergent', 'SDS-PAGE'], use: 'Detergent stock.', strengths: [1], volume: 500,
    comps: [{ chem: 'sds', amount: 10, unit: 'pct_wv' }], mix: 'Add SDS slowly and warm to 68 °C to dissolve. Stir gently to limit foam.', ph: { v: '7.2', with: 'HCl' },
    after: ['Do not autoclave.'], hazards: ['SDS dust irritates the airways. Wear a mask or weigh it in a hood.'],
    notes: ['Crystals form in the cold. Warm the bottle to dissolve them.'], store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'dtt', name: 'DTT stock, 1 M', aka: ['Dithiothreitol'], cat: 'stock', tags: ['reducing agent', 'SDS-PAGE'], use: 'Reducing agent stock.', strengths: [1], volume: 10,
    comps: [{ chem: 'dtt', amount: 1, unit: 'M' }], after: ['Filter through 0.22 µm. Do not autoclave.'],
    notes: ['Some protocols dissolve DTT in 10 mM sodium acetate pH 5.2 instead of water, which slows oxidation.'],
    store: '−20 °C in single-use aliquots.', src: BR_SRC.promega },

  // ── DNA & RNA ─────────────────────────────────────────────────────────────
  { id: 'tae', name: 'TAE', aka: ['Tris-acetate-EDTA'], cat: 'nucleic', tags: ['agarose gel', 'electrophoresis', 'running buffer', 'cloning'],
    use: 'Agarose gels, especially for gel extraction and long fragments.', strengths: [50, 10, 1],
    comps: [{ chem: 'tris', amount: 40, unit: 'mM', only: ['base'] }, { chem: 'acetic', amount: 20, unit: 'mM', only: ['glacial'] }, { chem: 'edta', amount: 1, unit: 'mM', def: 's:0.5:M' }],
    ph: { none: 'Do not adjust the pH. It is about 8.3–8.5 at 1×.' }, hazards: ['Add glacial acetic acid in a fume hood.'],
    notes: ['Some recipes use 2 mM EDTA at 1×.'], store: 'Room temperature.', src: ['Biomol, buffer recipes', 'https://www.biomol.com/cat/index/sCategory/412'] },
  { id: 'tbe', name: 'TBE', aka: ['Tris-borate-EDTA'], cat: 'nucleic', tags: ['agarose gel', 'electrophoresis', 'running buffer', 'PAGE'],
    use: 'Agarose and polyacrylamide gels, especially for small fragments.', strengths: [10, 5, 1, 0.5],
    comps: [{ chem: 'tris', amount: 89, unit: 'mM', only: ['base'] }, { chem: 'boric', amount: 89, unit: 'mM' }, { chem: 'edta', amount: 2, unit: 'mM', def: 's:0.5:M' }],
    ph: { none: 'Do not adjust the pH. It is about 8.3.' }, notes: ['A 10× stock can form a precipitate over time. Make 5× if that happens.'],
    hazards: ['Boric acid can harm fertility. Avoid breathing the dust.'], store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'te', name: 'TE buffer', aka: ['Tris-EDTA', 'Low TE', 'TE-4'], cat: 'nucleic', tags: ['DNA storage', 'primers', 'elution'],
    use: 'Dissolves and stores DNA.', strengths: [1, 10], volume: 500,
    variants: [{ id: 'te', label: '1 mM EDTA' }, { id: 'low', label: 'Low TE, 0.1 mM EDTA', amounts: { edta: 0.1 } }],
    comps: [{ chem: 'tris', amount: 10, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'edta', amount: 1, unit: 'mM', def: 's:0.5:M' }],
    ph: { v: '8.0', with: 'HCl' }, after: ['Autoclave.'], store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'ssc', name: 'SSC', aka: ['Saline-sodium citrate'], cat: 'nucleic', tags: ['hybridization', 'in situ hybridization', 'FISH', 'Southern blot', 'northern blot'],
    use: 'Hybridization and stringency washes.', strengths: [20, 2, 1],
    comps: [{ chem: 'nacl', amount: 150, unit: 'mM' }, { chem: 'citrate', amount: 15, unit: 'mM', only: ['na3', 'na3anh'], buffer: true }],
    ph: { v: '7.0', with: 'HCl' }, after: ['Autoclave.'], store: 'Room temperature.', src: BR_SRC.promega },
  { id: 'p1', name: 'Buffer P1 (resuspension)', aka: ['Miniprep solution 1', 'Alkaline lysis I'], cat: 'nucleic', tags: ['plasmid prep', 'miniprep', 'bacteria'],
    use: 'Step 1 of plasmid preps: resuspends the pellet.', strengths: [1], volume: 100,
    comps: [{ chem: 'tris', amount: 50, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'edta', amount: 10, unit: 'mM', def: 's:0.5:M' }, { chem: 'rnase', amount: 100, unit: 'ug/mL', def: 's:10:mg/mL', late: true }],
    ph: { v: '8.0', with: 'HCl' }, lateStep: 'Add {late}.', store: '4 °C once RNase A is in.', src: BR_SRC.qiagen },
  { id: 'p2', name: 'Buffer P2 (lysis)', aka: ['Miniprep solution 2', 'Alkaline lysis II'], cat: 'nucleic', tags: ['plasmid prep', 'miniprep', 'bacteria', 'lysis'],
    use: 'Step 2 of plasmid preps: lyses the cells.', strengths: [1], volume: 100,
    comps: [{ chem: 'naoh', amount: 200, unit: 'mM' }, { chem: 'sds', amount: 1, unit: 'pct_wv', def: 's:10:pct_wv' }],
    mix: 'Add NaOH to the water first and SDS last. Stir gently to limit foam.', hazards: ['NaOH burns skin and eyes. Wear gloves and eye protection.'],
    notes: ['SDS comes out of solution in the cold. Warm it until clear.'], store: 'Room temperature, tightly closed.', src: BR_SRC.qiagen },
  { id: 'p3', name: 'Buffer P3 (neutralization)', aka: ['Miniprep solution 3', 'Alkaline lysis III', 'Potassium acetate pH 5.5'], cat: 'nucleic', tags: ['plasmid prep', 'miniprep', 'bacteria'],
    use: 'Step 3 of plasmid preps, for anion-exchange columns.', strengths: [1], volume: 500, first: 0.5,
    comps: [{ chem: 'koac', amount: 3, unit: 'M', buffer: true }], ph: { v: '5.5', with: 'glacial acetic acid' },
    notes: ['Expect to use about 110 mL glacial acetic acid per litre.', 'Silica spin columns use N3, which is a different buffer.'],
    hazards: ['Add glacial acetic acid in a fume hood.'], store: '4 °C or room temperature.', src: BR_SRC.qiagen },

  // ── Protein & western blot ────────────────────────────────────────────────
  { id: 'tbs', name: 'TBS', aka: ['Tris-buffered saline'], cat: 'protein', tags: ['western blot', 'wash', 'IHC'],
    use: 'Wash buffer. Prefer it to PBS for phospho-antibodies and AP detection.', strengths: [10, 1],
    comps: [{ chem: 'tris', amount: 20, unit: 'mM', buffer: true }, { chem: 'nacl', amount: 150, unit: 'mM' }],
    ph: { v: '7.6', with: 'HCl' }, notes: ['Some labs use 50 mM Tris at 1×. Duplicate this recipe to change it.'], store: 'Room temperature.',
    src: ['Sigma-Aldrich, 10× TBS for western blots', 'https://www.sigmaaldrich.com/US/en/support/calculators-and-apps/10x-tris-buffered-saline'] },
  { id: 'tbst', name: 'TBS-T', aka: ['TBST', 'TTBS', 'TBS with Tween-20'], cat: 'protein', tags: ['western blot', 'wash', 'detergent', 'blocking'],
    use: 'Western blot washes; the base for milk or BSA blocking.', strengths: [1],
    variants: [{ id: '01', label: '0.1% Tween-20' }, { id: '005', label: '0.05% Tween-20', amounts: { tween: 0.05 } }],
    comps: [{ base: 'tbs', amount: 1, unit: 'x', buffer: true }, { chem: 'tween', amount: 0.1, unit: 'pct_vv', late: true }],
    ph: { v: '7.6', with: 'HCl' }, lateStep: 'Add {late} and stir gently to limit foam.', store: 'Room temperature.', src: BR_SRC.abcam },
  { id: 'ripa', name: 'RIPA buffer', aka: ['Radioimmunoprecipitation assay buffer'], cat: 'protein', tags: ['lysis', 'western blot', 'detergent'],
    use: 'Strong lysis for whole-cell extracts.', strengths: [1], volume: 100,
    comps: [{ chem: 'tris', amount: 50, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'nacl', amount: 150, unit: 'mM', def: 's:5:M' }, { chem: 'np40', amount: 1, unit: 'pct_vv' },
      { chem: 'doc', amount: 0.5, unit: 'pct_wv', def: 's:10:pct_wv' }, { chem: 'sds', amount: 0.1, unit: 'pct_wv', def: 's:10:pct_wv' }],
    ph: { v: '8.0', with: 'HCl' }, after: ['Just before use, add protease inhibitors, and phosphatase inhibitors if needed.'],
    notes: ['Some labs use pH 7.4. Deoxycholate starts to come out of solution below about pH 7.5.'], store: '4 °C without inhibitors.', src: BR_SRC.abcam },
  { id: 'np40', name: 'NP-40 lysis buffer', aka: ['Nonidet lysis buffer'], cat: 'protein', tags: ['lysis', 'western blot', 'immunoprecipitation', 'detergent'],
    use: 'Mild lysis that keeps most protein complexes.', strengths: [1], volume: 100,
    comps: [{ chem: 'tris', amount: 50, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'nacl', amount: 150, unit: 'mM', def: 's:5:M' }, { chem: 'np40', amount: 1, unit: 'pct_vv' }],
    ph: { v: '8.0', with: 'HCl' }, after: ['Just before use, add protease inhibitors.'], store: '4 °C without inhibitors.', src: brCsh('2006/1/pdb.rec10423') },
  { id: 'hypotonic', name: 'Hypotonic lysis buffer', aka: ['Dignam buffer A', 'Nuclear extract buffer A'], cat: 'protein', tags: ['lysis', 'nuclear extract', 'fractionation'],
    use: 'Swells cells before nuclear extraction.', strengths: [1], volume: 100,
    comps: [{ chem: 'hepes', amount: 10, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'mgcl2', amount: 1.5, unit: 'mM', def: 's:1:M' }, { chem: 'kcl', amount: 10, unit: 'mM', def: 's:1:M' }, { chem: 'dtt', amount: 0.5, unit: 'mM', def: 's:1:M', late: true }],
    ph: { v: '7.9', with: 'NaOH' }, lateStep: 'Just before use, add {late} and protease inhibitors.', store: '4 °C without DTT.',
    src: ['Morimoto lab, nuclear extract protocol (Dignam)', 'https://morimotolab.org/_files/ugd/594a6c_18d7a13abef84ac398979fb9c72bdcc7.pdf'] },
  { id: 'laemmli', name: 'Laemmli sample buffer', aka: ['SDS loading buffer', 'SDS sample buffer', 'Loading dye'], cat: 'protein', tags: ['SDS-PAGE', 'western blot', 'reducing agent'],
    use: 'Denatures protein samples for SDS-PAGE.', strengths: [2, 4], volume: 50, first: 0.2,
    variants: [{ id: 'bme', label: 'β-Mercaptoethanol', amounts: { dtt: 0 } }, { id: 'dtt', label: 'DTT', amounts: { bme: 0 } }],
    comps: [{ chem: 'tris', amount: 62.5, unit: 'mM', def: 's:1:M', buffer: true }, { chem: 'sds', amount: 2, unit: 'pct_wv' }, { chem: 'glycerol', amount: 10, unit: 'pct_vv' },
      { chem: 'bpb', amount: 0.002, unit: 'pct_wv' }, { chem: 'bme', amount: 5, unit: 'pct_vv', late: true }, { chem: 'dtt', amount: 75, unit: 'mM', late: true, def: 's:1:M' }],
    mix: 'Add the ingredients and warm gently until the SDS dissolves.', ph: { v: '6.8', with: 'HCl' }, lateStep: 'Just before use, add {late}.',
    hazards: ['Handle β-mercaptoethanol in a fume hood.'], store: 'Room temperature without the reducing agent; −20 °C with it.', src: BR_SRC.abcam },
  { id: 'tgs', name: 'Tris-glycine SDS running buffer', aka: ['TGS', 'Laemmli running buffer', 'SDS-PAGE running buffer'], cat: 'protein', tags: ['SDS-PAGE', 'western blot', 'running buffer', 'electrophoresis'],
    use: 'Runs Tris-glycine gels.', strengths: [10, 1],
    comps: [{ chem: 'tris', amount: 25, unit: 'mM', only: ['base'] }, { chem: 'glycine', amount: 192, unit: 'mM' }, { chem: 'sds', amount: 0.1, unit: 'pct_wv' }],
    ph: { none: 'Do not adjust the pH. It is about 8.3 at 1×.' }, store: 'Room temperature.', src: ['STAR Protocols, SDS-PAGE running buffer (10×)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8784426/table/undtbl3'] },
  { id: 'mops', name: 'MOPS SDS running buffer', aka: ['NuPAGE MOPS'], cat: 'protein', tags: ['SDS-PAGE', 'western blot', 'running buffer', 'Bis-Tris gel', 'electrophoresis'],
    use: 'Runs Bis-Tris gels; best for mid-size to large proteins.', strengths: [20, 1], volume: 500,
    comps: [{ chem: 'mops', amount: 50, unit: 'mM' }, { chem: 'tris', amount: 50, unit: 'mM', only: ['base'] }, { chem: 'sds', amount: 0.1, unit: 'pct_wv' }, { chem: 'edta', amount: 1, unit: 'mM' }],
    ph: { none: 'Do not adjust the pH. It is about 7.7 at 1×.' }, store: '4 °C, away from light.', src: BR_SRC.thermo },
  { id: 'mes', name: 'MES SDS running buffer', aka: ['NuPAGE MES'], cat: 'protein', tags: ['SDS-PAGE', 'western blot', 'running buffer', 'Bis-Tris gel', 'electrophoresis'],
    use: 'Runs Bis-Tris gels; best for small proteins.', strengths: [20, 1], volume: 500,
    comps: [{ chem: 'mes', amount: 50, unit: 'mM' }, { chem: 'tris', amount: 50, unit: 'mM', only: ['base'] }, { chem: 'sds', amount: 0.1, unit: 'pct_wv' }, { chem: 'edta', amount: 1, unit: 'mM' }],
    ph: { none: 'Do not adjust the pH. It is about 7.3 at 1×.' }, store: '4 °C, away from light.', src: BR_SRC.thermo },
  { id: 'towbin', name: 'Towbin transfer buffer', aka: ['Western transfer buffer', 'Tris-glycine transfer buffer'], cat: 'protein', tags: ['western blot', 'transfer', 'blotting'],
    use: 'Wet transfer to PVDF or nitrocellulose.', strengths: [1],
    comps: [{ chem: 'tris', amount: 25, unit: 'mM', only: ['base'] }, { chem: 'glycine', amount: 192, unit: 'mM' }, { chem: 'methanol', amount: 20, unit: 'pct_vv' }], first: 0.6,
    mix: 'Dissolve Tris and glycine, then add the methanol.', ph: { none: 'Do not adjust the pH. It is about 8.3. Added acid raises the current and heats the transfer.' },
    hazards: ['Methanol is toxic and flammable. Collect the waste.'], store: '4 °C.', src: ['Bio-Rad, transfer buffer for western blots', 'https://www.bio-rad.com/featured/en/western-blot-transfer-buffer.html'] },
  { id: 'his', name: 'His-tag purification buffer', aka: ['Ni-NTA buffer', 'Native lysis, wash and elution', 'IMAC'], cat: 'protein', tags: ['protein purification', 'Ni-NTA', 'chromatography'],
    use: 'Native purification of His-tagged protein.', strengths: [1], volume: 500,
    variants: [{ id: 'bind', label: 'Lysis / binding, 10 mM imidazole' }, { id: 'wash', label: 'Wash, 20 mM imidazole', amounts: { imidazole: 20 } }, { id: 'elute', label: 'Elution, 250 mM imidazole', amounts: { imidazole: 250 } }],
    comps: [{ chem: 'nah2po4', amount: 50, unit: 'mM', buffer: true }, { chem: 'nacl', amount: 300, unit: 'mM' }, { chem: 'imidazole', amount: 10, unit: 'mM' }],
    ph: { v: '8.0', with: 'NaOH' }, after: ['Filter through 0.22 µm.'], notes: ['Imidazole raises the pH. Set the pH after it has dissolved.', 'Leave out EDTA and DTT: they strip or reduce the nickel.'],
    store: '4 °C.', src: ['OpenWetWare, Knight lab native His-tag purification', 'https://openwetware.org/wiki/Knight:Purification_of_His-tagged_proteins/Native'] },

  // ── Fixation, IHC & ELISA ─────────────────────────────────────────────────
  { id: 'pfa', name: '4% PFA', aka: ['Paraformaldehyde in PBS', 'Formaldehyde fixative'], cat: 'histology', tags: ['fixation', 'IHC', 'immunofluorescence', 'perfusion'],
    use: 'Fixes cells and tissue.', strengths: [1], volume: 500, first: 0.7,
    comps: [{ chem: 'pfa', amount: 4, unit: 'pct_wv' }, { base: 'pbs', amount: 1, unit: 'x', buffer: true }],
    mix: 'In a fume hood, heat the liquid to 60 °C (never above 65 °C). Add the PFA powder, then 1 M NaOH drop by drop until the solution is clear. Cool to room temperature.',
    mixStock: 'In a fume hood, mix the ingredients. No heating is needed.', ph: { v: '7.4', with: 'HCl' }, after: ['Filter.'],
    hazards: ['Formaldehyde is toxic and a carcinogen. Work in a fume hood with gloves and eye protection, and collect the waste.'],
    store: '4 °C for up to a week, or −20 °C in single-use aliquots.', src: ['R&D Systems, 4% formaldehyde solution in PBS', 'https://rndsystems.com/node/1471'] },
  { id: 'nbf', name: '10% neutral buffered formalin', aka: ['NBF', 'Formalin'], cat: 'histology', tags: ['fixation', 'IHC', 'histology', 'paraffin'],
    use: 'Fixes tissue for paraffin sections. Holds about 4% formaldehyde.', strengths: [1],
    comps: [{ chem: 'formalin', amount: 10, unit: 'pct_vv' }, { chem: 'nah2po4', amount: 29, unit: 'mM' }, { chem: 'na2hpo4', amount: 45.8, unit: 'mM' }],
    mix: 'In a fume hood, dissolve the phosphates, then add the formaldehyde solution.', ph: { v: '6.8–7.2', check: true },
    hazards: ['Formaldehyde is toxic and a carcinogen. Work in a fume hood with gloves and eye protection, and collect the waste.'],
    store: 'Room temperature.', src: brCsh('2022/11/pdb.rec108006') },
  { id: 'citrate', name: 'Citrate antigen retrieval buffer', aka: ['Sodium citrate buffer pH 6.0', 'HIER'], cat: 'histology', tags: ['antigen retrieval', 'IHC', 'paraffin'],
    use: 'Heat-induced antigen retrieval.', strengths: [1, 10],
    comps: [{ chem: 'citrate', amount: 10, unit: 'mM', buffer: true }, { chem: 'tween', amount: 0.05, unit: 'pct_vv', late: true }],
    ph: { v: '6.0', with: 'HCl' }, lateStep: 'Add {late} and stir gently to limit foam.', store: '4 °C.',
    src: ['Northwestern University, citrate buffer retrieval', 'https://labs.feinberg.northwestern.edu/arispe/docs/immunohistochemistry/immunohistochemistry-citrate-buffer-retrieval_final.pdf'] },
  { id: 'trisedta', name: 'Tris-EDTA antigen retrieval buffer', aka: ['TE pH 9.0', 'HIER'], cat: 'histology', tags: ['antigen retrieval', 'IHC', 'paraffin'],
    use: 'Heat-induced antigen retrieval at high pH.', strengths: [1, 10],
    comps: [{ chem: 'tris', amount: 10, unit: 'mM', only: ['base'], buffer: true }, { chem: 'edta', amount: 1, unit: 'mM' }, { chem: 'tween', amount: 0.05, unit: 'pct_vv', late: true }],
    ph: { v: '9.0', with: 'NaOH or HCl' }, lateStep: 'Add {late} and stir gently to limit foam.', store: '4 °C.',
    src: ['OpenWetWare, Griffin lab antigen retrieval', 'https://www.openwetware.org/wiki/Griffin:Antigen_Retrieval_Technique'] },
  { id: 'coating', name: 'ELISA coating buffer', aka: ['Carbonate-bicarbonate buffer', 'Bicarbonate buffer pH 9.6'], cat: 'histology', tags: ['ELISA', 'coating', 'immunoassay'],
    use: 'Coats antibody or antigen onto ELISA plates.', strengths: [1],
    comps: [{ chem: 'na2co3', amount: 15, unit: 'mM' }, { chem: 'nahco3', amount: 35, unit: 'mM' }], ph: { v: '9.6', check: true },
    store: 'Room temperature for up to 2 weeks. It loses its pH as it takes up CO₂.', src: ['FDA, BAM R4 bicarbonate buffer', 'https://www.fda.gov/food/laboratory-methods/bam-r4-01-m-bicarbonate-buffer-ph-96'] },

  // ── Growth media ──────────────────────────────────────────────────────────
  { id: 'lb', name: 'LB medium', aka: ['Lysogeny broth', 'Luria-Bertani', 'LB agar plates', 'Miller', 'Lennox'], cat: 'media', tags: ['bacteria', 'E. coli', 'plates', 'cloning'],
    use: 'Everyday E. coli medium.', strengths: [1],
    variants: [{ id: 'miller', label: 'Broth, Miller (10 g/L NaCl)', amounts: { agar: 0 } }, { id: 'miller-agar', label: 'Agar plates, Miller', after: [BR_AGAR] },
      { id: 'lennox', label: 'Broth, Lennox (5 g/L NaCl)', amounts: { agar: 0, nacl: 5 } }, { id: 'lennox-agar', label: 'Agar plates, Lennox', amounts: { nacl: 5 }, after: [BR_AGAR] }],
    comps: [{ chem: 'tryptone', amount: 10, unit: 'g/L' }, { chem: 'yeast', amount: 5, unit: 'g/L' }, { chem: 'nacl', amount: 10, unit: 'g/L' }, { chem: 'agar', amount: 15, unit: 'g/L', late: true }],
    ph: { v: '7.0', with: 'NaOH' }, lateStep: 'Add {late}. It melts in the autoclave.', after: [BR_AUTOCLAVE], store: 'Broth at room temperature; plates at 4 °C.',
    notes: ['Use the low-salt Lennox version with salt-sensitive antibiotics such as blasticidin or Zeocin.'], src: ['Barrick lab, media recipes', 'https://barricklab.org/twiki/bin/view/Lab/ProtocolsMediaRecipes'] },
  { id: 'soc', name: 'SOC / SOB medium', aka: ['Super optimal broth', 'Recovery medium'], cat: 'media', tags: ['bacteria', 'E. coli', 'transformation', 'cloning'],
    use: 'Recovers competent cells after transformation.', strengths: [1], volume: 500,
    variants: [{ id: 'soc', label: 'SOC (with glucose)' }, { id: 'sob', label: 'SOB (no glucose)', amounts: { glucose: 0 } }],
    comps: [{ chem: 'tryptone', amount: 20, unit: 'g/L' }, { chem: 'yeast', amount: 5, unit: 'g/L' }, { chem: 'nacl', amount: 0.5, unit: 'g/L' }, { chem: 'kcl', amount: 2.5, unit: 'mM' },
      { chem: 'mgcl2', amount: 10, unit: 'mM', def: 's:2:M', late: true }, { chem: 'glucose', amount: 20, unit: 'mM', def: 's:1:M', late: true }],
    ph: { v: '7.0', with: 'NaOH' }, lateStep: 'Autoclave. Cool to 60 °C or less, then add sterile {late}.', store: 'Room temperature, or −20 °C in aliquots.', src: brCsh('2018/3/pdb.rec098863') },
  { id: '2xyt', name: '2×YT medium', aka: ['2xYT', '2YT'], cat: 'media', tags: ['bacteria', 'E. coli', 'phage', 'protein expression'], use: 'Rich medium for phage and protein expression.', strengths: [1],
    variants: [{ id: 'broth', label: 'Broth', amounts: { agar: 0 } }, { id: 'agar', label: 'Agar plates', after: [BR_AGAR] }],
    comps: [{ chem: 'tryptone', amount: 16, unit: 'g/L' }, { chem: 'yeast', amount: 10, unit: 'g/L' }, { chem: 'nacl', amount: 5, unit: 'g/L' }, { chem: 'agar', amount: 15, unit: 'g/L', late: true }],
    ph: { v: '7.0', with: 'NaOH' }, lateStep: 'Add {late}. It melts in the autoclave.', after: [BR_AUTOCLAVE], store: 'Broth at room temperature; plates at 4 °C.',
    src: ['Agilent, bacterial culture media', 'https://www.agilent.com/files/Mobio/Media_Bacterial_Culture_Media.pdf'] },
  { id: 'tb', name: 'Terrific Broth', aka: ['TB medium'], cat: 'media', tags: ['bacteria', 'E. coli', 'plasmid prep', 'protein expression'], use: 'High-density culture for plasmid and protein yield.', strengths: [1], lateFrac: 0.1,
    comps: [{ chem: 'tryptone', amount: 12, unit: 'g/L' }, { chem: 'yeast', amount: 24, unit: 'g/L' }, { chem: 'glycerol', amount: 0.4, unit: 'pct_vv' }, { chem: 'kh2po4', amount: 17, unit: 'mM', only: ['anh'], late: true }, { chem: 'k2hpo4', amount: 72, unit: 'mM', only: ['anh', '3h2o'], late: true }],
    lateStep: 'Dissolve {late} in {latevol} water. Autoclave both bottles separately, cool to 60 °C or less, then combine.', ph: { none: 'Do not adjust the pH. The phosphate sets it.' },
    store: 'Room temperature.', src: ['Cold Spring Harbor Protocols', 'https://cshprotocols.cshlp.org/content/2006/1/pdb.rec8620.full'] },
  { id: 'm9', name: 'M9 minimal salts', aka: ['M9 medium', 'Minimal medium'], cat: 'media', tags: ['bacteria', 'E. coli', 'minimal medium', 'isotope labelling'], use: 'Salt base for minimal medium.', strengths: [5, 1],
    comps: [{ chem: 'na2hpo4', amount: 47.7, unit: 'mM' }, { chem: 'kh2po4', amount: 22, unit: 'mM' }, { chem: 'nacl', amount: 8.56, unit: 'mM' }, { chem: 'nh4cl', amount: 18.7, unit: 'mM' }],
    after: ['Autoclave.'], notes: ['For complete 1× medium, add sterile stocks to the diluted salts: 2 mM MgSO₄, 0.1 mM CaCl₂ and a carbon source such as 0.4% glucose.'],
    store: 'Room temperature.', src: ['UC Merced, LiWang group, 5× M9 salts', 'https://faculty.ucmerced.edu/pliwang.backup/Protocols/protocol-m9salts.htm'] },
  { id: 'ypd', name: 'YPD medium', aka: ['YEPD', 'Yeast extract peptone dextrose', 'YPD agar plates'], cat: 'media', tags: ['yeast', 'plates'], use: 'Rich medium for budding and other yeast.', strengths: [1],
    variants: [{ id: 'broth', label: 'Broth', amounts: { agar: 0 } }, { id: 'agar', label: 'Agar plates', after: [BR_AGAR] }],
    comps: [{ chem: 'yeast', amount: 10, unit: 'g/L' }, { chem: 'peptone', amount: 20, unit: 'g/L' }, { chem: 'glucose', amount: 20, unit: 'g/L' }, { chem: 'agar', amount: 20, unit: 'g/L', late: true }],
    lateStep: 'Add {late}. It melts in the autoclave.', after: [BR_AUTOCLAVE], notes: ['To limit browning, autoclave without glucose and add it from a sterile 40% stock.'],
    store: 'Broth at room temperature; plates at 4 °C.', src: ['Cold Spring Harbor Protocols', 'https://cshprotocols.cshlp.org/content/2017/8/pdb.rec090563'] },
];
