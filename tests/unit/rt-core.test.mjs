/**
 * Unit tests for tools/rt-calc/rt-core.js.
 *
 * GOLDEN VALUES: every expected number/string in CALC_GOLDEN, REAGENT_GOLDEN,
 * CSV_GOLDEN, BATCH_GOLDEN and PARSE_GOLDEN was produced by running the v1
 * implementation (the inline script of tools/rt-calc/index.html at commit
 * aecbc2d) in node:vm with a fake DOM, before any code was moved. They prove
 * the moved parser/calculation behave identically. Do not "fix" them without
 * a scientific review — change the code under test instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadBrowserJs } from './helpers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ctx = loadBrowserJs('assets/js/labtools-common.js');
vm.runInContext(readFileSync(join(ROOT, 'tools/rt-calc/rt-core.js'), 'utf8'), ctx,
  { filename: 'tools/rt-calc/rt-core.js' });
const {
  rtCalcSample, rtReagentMap, rtTotalReagentVol, rtTotalVol, rtCdnaConc, rtScaleLabel,
  rtParseNanodrop, rtBatchTotals, rtMasterMix, rtExportRows, rtNormalizeSettings,
  rtMatchConcResults, rtUnitFactor, rtRatioFlag, labtoolsToCsv,
} = ctx;
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── Configs (numeric) used to produce the goldens ───────────────────────────
const CFG = {
  "A_e3010_default": {
    "mode": "super",
    "primerName": "Random Primer",
    "baseVol": 20,
    "superMix": 4,
    "masterMix": 4,
    "primer": 1,
    "targetRNA": 1000,
    "maxRNAVol": 19
  },
  "B_e3025_rp": {
    "mode": "master",
    "primerName": "Random Primer",
    "baseVol": 20,
    "superMix": 4,
    "masterMix": 4,
    "primer": 1,
    "targetRNA": 1000,
    "maxRNAVol": 19
  },
  "C_e3025_dt": {
    "mode": "master",
    "primerName": "Oligo-d(T)",
    "baseVol": 20,
    "superMix": 4,
    "masterMix": 4,
    "primer": 2,
    "targetRNA": 1000,
    "maxRNAVol": 19
  },
  "D_super_t500_max10": {
    "mode": "super",
    "primerName": "Oligo-d(T)",
    "baseVol": 20,
    "superMix": 4,
    "masterMix": 4,
    "primer": 2,
    "targetRNA": 500,
    "maxRNAVol": 10
  },
  "E_master_p2_t2000_base25": {
    "mode": "master",
    "primerName": "Oligo-d(T)",
    "baseVol": 25,
    "superMix": 4,
    "masterMix": 4,
    "primer": 2,
    "targetRNA": 2000,
    "maxRNAVol": 19
  },
  "F_super_sm5_base30_t800_max12": {
    "mode": "super",
    "primerName": "Oligo-d(T)",
    "baseVol": 30,
    "superMix": 5,
    "masterMix": 4,
    "primer": 2,
    "targetRNA": 800,
    "maxRNAVol": 12
  }
};

// ── rtCalcSample goldens ────────────────────────────────────────────────────
// [conc, userScale, scale, rnaVol, water, rnaUsed, status, excess, cappedBy, target, cdnaConc]
const CALC_GOLDEN = {
  "A_e3010_default": [
    [5000,-1,2,0.4,31.6,2000,"ok",null,null,2000,50],
    [5000,1,1,0.2,15.8,1000,"ok",null,null,1000,50],
    [5000,1.5,1.5,0.3,23.7,1500,"ok",null,null,1500,50],
    [5000,2,2,0.4,31.6,2000,"ok",null,null,2000,50],
    [1416.3,-1,2,1.4,30.6,2000,"ok",null,null,2000,50],
    [1416.3,1,1,0.7,15.3,991,"capped",9,"volume",1000,49.5],
    [1416.3,1.5,1.5,1.1,22.9,1500,"ok",null,null,1500,50],
    [1416.3,2,2,1.4,30.6,1983,"capped",17,"volume",2000,49.6],
    [839.6,-1,2,2.4,29.6,2000,"ok",null,null,2000,50],
    [839.6,1,1,1.2,14.8,1000,"ok",null,null,1000,50],
    [839.6,1.5,1.5,1.8,22.2,1500,"ok",null,null,1500,50],
    [839.6,2,2,2.4,29.6,2000,"ok",null,null,2000,50],
    [318,-1,2,6.3,25.7,2000,"ok",null,null,2000,50],
    [318,1,1,3.1,12.9,986,"capped",14,"volume",1000,49.3],
    [318,1.5,1.5,4.7,19.3,1495,"capped",5,"volume",1500,49.8],
    [318,2,2,6.3,25.7,2000,"ok",null,null,2000,50],
    [277.9,-1,2,7.2,24.8,2000,"ok",null,null,2000,50],
    [277.9,1,1,3.6,12.4,1000,"ok",null,null,1000,50],
    [277.9,1.5,1.5,5.4,18.6,1500,"ok",null,null,1500,50],
    [277.9,2,2,7.2,24.8,2000,"ok",null,null,2000,50],
    [105.3,-1,2,19,13,2000,"ok",null,null,2000,50],
    [105.3,1,1,9.5,6.5,1000,"ok",null,null,1000,50],
    [105.3,1.5,1.5,14.2,9.8,1495,"capped",5,"volume",1500,49.8],
    [105.3,2,2,19,13,2000,"ok",null,null,2000,50],
    [105.2,-1,2,19,13,2000,"ok",null,null,2000,50],
    [105.2,1,1,9.5,6.5,999,"capped",1,"volume",1000,50],
    [105.2,1.5,1.5,14.3,9.7,1500,"ok",null,null,1500,50],
    [105.2,2,2,19,13,1999,"capped",1,"limit",2000,50],
    [79,-1,1.5,19,5,1500,"ok",null,null,1500,50],
    [79,1,1,12.7,3.3,1000,"ok",null,null,1000,50],
    [79,1.5,1.5,19,5,1500,"ok",null,null,1500,50],
    [79,2,2,19,13,1501,"capped",499,"limit",2000,37.5],
    [78.9,-1,1.5,19,5,1500,"ok",null,null,1500,50],
    [78.9,1,1,12.7,3.3,1000,"ok",null,null,1000,50],
    [78.9,1.5,1.5,19,5,1499,"capped",1,"limit",1500,50],
    [78.9,2,2,19,13,1499,"capped",501,"limit",2000,37.5],
    [62.5,-1,1,16,0,1000,"ok",null,null,1000,50],
    [62.5,1,1,16,0,1000,"ok",null,null,1000,50],
    [62.5,1.5,1.5,19,5,1188,"capped",312,"limit",1500,39.6],
    [62.5,2,2,19,13,1188,"capped",812,"limit",2000,29.7],
    [62.4,-1,1,16,0,1000,"ok",null,null,1000,50],
    [62.4,1,1,16,0,998,"capped",2,"volume",1000,49.9],
    [62.4,1.5,1.5,19,5,1186,"capped",314,"limit",1500,39.5],
    [62.4,2,2,19,13,1186,"capped",814,"limit",2000,29.6],
    [52.6,-1,1,16,0,842,"capped",158,"volume",1000,42.1],
    [52.6,1,1,16,0,842,"capped",158,"volume",1000,42.1],
    [52.6,1.5,1.5,19,5,999,"capped",501,"limit",1500,33.3],
    [52.6,2,2,19,13,999,"capped",1001,"limit",2000,25],
    [30,-1,1,16,0,480,"capped",520,"volume",1000,24],
    [30,1,1,16,0,480,"capped",520,"volume",1000,24],
    [30,1.5,1.5,19,5,570,"capped",930,"limit",1500,19],
    [30,2,2,19,13,570,"capped",1430,"limit",2000,14.3],
    [10,-1,1,16,0,160,"capped",840,"volume",1000,8],
    [10,1,1,16,0,160,"capped",840,"volume",1000,8],
    [10,1.5,1.5,19,5,190,"capped",1310,"limit",1500,6.3],
    [10,2,2,19,13,190,"capped",1810,"limit",2000,4.8],
    [1,-1,1,16,0,16,"capped",984,"volume",1000,0.8],
    [1,1,1,16,0,16,"capped",984,"volume",1000,0.8],
    [1,1.5,1.5,19,5,19,"capped",1481,"limit",1500,0.6],
    [1,2,2,19,13,19,"capped",1981,"limit",2000,0.5],
  ],
  "B_e3025_rp": [
    [5000,-1,2,0.4,29.6,2000,"ok",null,null,2000,50],
    [5000,1,1,0.2,14.8,1000,"ok",null,null,1000,50],
    [5000,1.5,1.5,0.3,22.2,1500,"ok",null,null,1500,50],
    [5000,2,2,0.4,29.6,2000,"ok",null,null,2000,50],
    [1416.3,-1,2,1.4,28.6,2000,"ok",null,null,2000,50],
    [1416.3,1,1,0.7,14.3,991,"capped",9,"volume",1000,49.5],
    [1416.3,1.5,1.5,1.1,21.4,1500,"ok",null,null,1500,50],
    [1416.3,2,2,1.4,28.6,1983,"capped",17,"volume",2000,49.6],
    [839.6,-1,2,2.4,27.6,2000,"ok",null,null,2000,50],
    [839.6,1,1,1.2,13.8,1000,"ok",null,null,1000,50],
    [839.6,1.5,1.5,1.8,20.7,1500,"ok",null,null,1500,50],
    [839.6,2,2,2.4,27.6,2000,"ok",null,null,2000,50],
    [318,-1,2,6.3,23.7,2000,"ok",null,null,2000,50],
    [318,1,1,3.1,11.9,986,"capped",14,"volume",1000,49.3],
    [318,1.5,1.5,4.7,17.8,1495,"capped",5,"volume",1500,49.8],
    [318,2,2,6.3,23.7,2000,"ok",null,null,2000,50],
    [277.9,-1,2,7.2,22.8,2000,"ok",null,null,2000,50],
    [277.9,1,1,3.6,11.4,1000,"ok",null,null,1000,50],
    [277.9,1.5,1.5,5.4,17.1,1500,"ok",null,null,1500,50],
    [277.9,2,2,7.2,22.8,2000,"ok",null,null,2000,50],
    [105.3,-1,2,19,11,2000,"ok",null,null,2000,50],
    [105.3,1,1,9.5,5.5,1000,"ok",null,null,1000,50],
    [105.3,1.5,1.5,14.2,8.3,1495,"capped",5,"volume",1500,49.8],
    [105.3,2,2,19,11,2000,"ok",null,null,2000,50],
    [105.2,-1,2,19,11,2000,"ok",null,null,2000,50],
    [105.2,1,1,9.5,5.5,999,"capped",1,"volume",1000,50],
    [105.2,1.5,1.5,14.3,8.2,1500,"ok",null,null,1500,50],
    [105.2,2,2,19,11,1999,"capped",1,"limit",2000,50],
    [79,-1,1.5,19,3.5,1500,"ok",null,null,1500,50],
    [79,1,1,12.7,2.3,1000,"ok",null,null,1000,50],
    [79,1.5,1.5,19,3.5,1500,"ok",null,null,1500,50],
    [79,2,2,19,11,1501,"capped",499,"limit",2000,37.5],
    [78.9,-1,1.5,19,3.5,1500,"ok",null,null,1500,50],
    [78.9,1,1,12.7,2.3,1000,"ok",null,null,1000,50],
    [78.9,1.5,1.5,19,3.5,1499,"capped",1,"limit",1500,50],
    [78.9,2,2,19,11,1499,"capped",501,"limit",2000,37.5],
    [62.5,-1,1,15,0,938,"capped",62,"volume",1000,46.9],
    [62.5,1,1,15,0,938,"capped",62,"volume",1000,46.9],
    [62.5,1.5,1.5,19,3.5,1188,"capped",312,"limit",1500,39.6],
    [62.5,2,2,19,11,1188,"capped",812,"limit",2000,29.7],
    [62.4,-1,1,15,0,936,"capped",64,"volume",1000,46.8],
    [62.4,1,1,15,0,936,"capped",64,"volume",1000,46.8],
    [62.4,1.5,1.5,19,3.5,1186,"capped",314,"limit",1500,39.5],
    [62.4,2,2,19,11,1186,"capped",814,"limit",2000,29.6],
    [52.6,-1,1,15,0,789,"capped",211,"volume",1000,39.5],
    [52.6,1,1,15,0,789,"capped",211,"volume",1000,39.5],
    [52.6,1.5,1.5,19,3.5,999,"capped",501,"limit",1500,33.3],
    [52.6,2,2,19,11,999,"capped",1001,"limit",2000,25],
    [30,-1,1,15,0,450,"capped",550,"volume",1000,22.5],
    [30,1,1,15,0,450,"capped",550,"volume",1000,22.5],
    [30,1.5,1.5,19,3.5,570,"capped",930,"limit",1500,19],
    [30,2,2,19,11,570,"capped",1430,"limit",2000,14.3],
    [10,-1,1,15,0,150,"capped",850,"volume",1000,7.5],
    [10,1,1,15,0,150,"capped",850,"volume",1000,7.5],
    [10,1.5,1.5,19,3.5,190,"capped",1310,"limit",1500,6.3],
    [10,2,2,19,11,190,"capped",1810,"limit",2000,4.8],
    [1,-1,1,15,0,15,"capped",985,"volume",1000,0.8],
    [1,1,1,15,0,15,"capped",985,"volume",1000,0.8],
    [1,1.5,1.5,19,3.5,19,"capped",1481,"limit",1500,0.6],
    [1,2,2,19,11,19,"capped",1981,"limit",2000,0.5],
  ],
  "C_e3025_dt": [
    [5000,-1,2,0.4,27.6,2000,"ok",null,null,2000,50],
    [5000,1,1,0.2,13.8,1000,"ok",null,null,1000,50],
    [5000,1.5,1.5,0.3,20.7,1500,"ok",null,null,1500,50],
    [5000,2,2,0.4,27.6,2000,"ok",null,null,2000,50],
    [1416.3,-1,2,1.4,26.6,2000,"ok",null,null,2000,50],
    [1416.3,1,1,0.7,13.3,991,"capped",9,"volume",1000,49.5],
    [1416.3,1.5,1.5,1.1,19.9,1500,"ok",null,null,1500,50],
    [1416.3,2,2,1.4,26.6,1983,"capped",17,"volume",2000,49.6],
    [839.6,-1,2,2.4,25.6,2000,"ok",null,null,2000,50],
    [839.6,1,1,1.2,12.8,1000,"ok",null,null,1000,50],
    [839.6,1.5,1.5,1.8,19.2,1500,"ok",null,null,1500,50],
    [839.6,2,2,2.4,25.6,2000,"ok",null,null,2000,50],
    [318,-1,2,6.3,21.7,2000,"ok",null,null,2000,50],
    [318,1,1,3.1,10.9,986,"capped",14,"volume",1000,49.3],
    [318,1.5,1.5,4.7,16.3,1495,"capped",5,"volume",1500,49.8],
    [318,2,2,6.3,21.7,2000,"ok",null,null,2000,50],
    [277.9,-1,2,7.2,20.8,2000,"ok",null,null,2000,50],
    [277.9,1,1,3.6,10.4,1000,"ok",null,null,1000,50],
    [277.9,1.5,1.5,5.4,15.6,1500,"ok",null,null,1500,50],
    [277.9,2,2,7.2,20.8,2000,"ok",null,null,2000,50],
    [105.3,-1,2,19,9,2000,"ok",null,null,2000,50],
    [105.3,1,1,9.5,4.5,1000,"ok",null,null,1000,50],
    [105.3,1.5,1.5,14.2,6.8,1495,"capped",5,"volume",1500,49.8],
    [105.3,2,2,19,9,2000,"ok",null,null,2000,50],
    [105.2,-1,2,19,9,2000,"ok",null,null,2000,50],
    [105.2,1,1,9.5,4.5,999,"capped",1,"volume",1000,50],
    [105.2,1.5,1.5,14.3,6.7,1500,"ok",null,null,1500,50],
    [105.2,2,2,19,9,1999,"capped",1,"limit",2000,50],
    [79,-1,1.5,19,2,1500,"ok",null,null,1500,50],
    [79,1,1,12.7,1.3,1000,"ok",null,null,1000,50],
    [79,1.5,1.5,19,2,1500,"ok",null,null,1500,50],
    [79,2,2,19,9,1501,"capped",499,"limit",2000,37.5],
    [78.9,-1,1.5,19,2,1500,"ok",null,null,1500,50],
    [78.9,1,1,12.7,1.3,1000,"ok",null,null,1000,50],
    [78.9,1.5,1.5,19,2,1499,"capped",1,"limit",1500,50],
    [78.9,2,2,19,9,1499,"capped",501,"limit",2000,37.5],
    [62.5,-1,1,14,0,875,"capped",125,"volume",1000,43.8],
    [62.5,1,1,14,0,875,"capped",125,"volume",1000,43.8],
    [62.5,1.5,1.5,19,2,1188,"capped",312,"limit",1500,39.6],
    [62.5,2,2,19,9,1188,"capped",812,"limit",2000,29.7],
    [62.4,-1,1,14,0,874,"capped",126,"volume",1000,43.7],
    [62.4,1,1,14,0,874,"capped",126,"volume",1000,43.7],
    [62.4,1.5,1.5,19,2,1186,"capped",314,"limit",1500,39.5],
    [62.4,2,2,19,9,1186,"capped",814,"limit",2000,29.6],
    [52.6,-1,1,14,0,736,"capped",264,"volume",1000,36.8],
    [52.6,1,1,14,0,736,"capped",264,"volume",1000,36.8],
    [52.6,1.5,1.5,19,2,999,"capped",501,"limit",1500,33.3],
    [52.6,2,2,19,9,999,"capped",1001,"limit",2000,25],
    [30,-1,1,14,0,420,"capped",580,"volume",1000,21],
    [30,1,1,14,0,420,"capped",580,"volume",1000,21],
    [30,1.5,1.5,19,2,570,"capped",930,"limit",1500,19],
    [30,2,2,19,9,570,"capped",1430,"limit",2000,14.3],
    [10,-1,1,14,0,140,"capped",860,"volume",1000,7],
    [10,1,1,14,0,140,"capped",860,"volume",1000,7],
    [10,1.5,1.5,19,2,190,"capped",1310,"limit",1500,6.3],
    [10,2,2,19,9,190,"capped",1810,"limit",2000,4.8],
    [1,-1,1,14,0,14,"capped",986,"volume",1000,0.7],
    [1,1,1,14,0,14,"capped",986,"volume",1000,0.7],
    [1,1.5,1.5,19,2,19,"capped",1481,"limit",1500,0.6],
    [1,2,2,19,9,19,"capped",1981,"limit",2000,0.5],
  ],
  "D_super_t500_max10": [
    [5000,-1,2,0.2,31.8,1000,"ok",null,null,1000,25],
    [5000,1,1,0.1,15.9,500,"ok",null,null,500,25],
    [5000,1.5,1.5,0.1,23.9,500,"capped",250,"volume",750,16.7],
    [5000,2,2,0.2,31.8,1000,"ok",null,null,1000,25],
    [1416.3,-1,2,0.7,31.3,1000,"ok",null,null,1000,25],
    [1416.3,1,1,0.4,15.6,500,"ok",null,null,500,25],
    [1416.3,1.5,1.5,0.5,23.5,708,"capped",42,"volume",750,23.6],
    [1416.3,2,2,0.7,31.3,991,"capped",9,"volume",1000,24.8],
    [839.6,-1,2,1.2,30.8,1000,"ok",null,null,1000,25],
    [839.6,1,1,0.6,15.4,500,"ok",null,null,500,25],
    [839.6,1.5,1.5,0.9,23.1,750,"ok",null,null,750,25],
    [839.6,2,2,1.2,30.8,1000,"ok",null,null,1000,25],
    [318,-1,2,3.1,28.9,1000,"ok",null,null,1000,25],
    [318,1,1,1.6,14.4,500,"ok",null,null,500,25],
    [318,1.5,1.5,2.4,21.6,750,"ok",null,null,750,25],
    [318,2,2,3.1,28.9,986,"capped",14,"volume",1000,24.6],
    [277.9,-1,2,3.6,28.4,1000,"ok",null,null,1000,25],
    [277.9,1,1,1.8,14.2,500,"ok",null,null,500,25],
    [277.9,1.5,1.5,2.7,21.3,750,"ok",null,null,750,25],
    [277.9,2,2,3.6,28.4,1000,"ok",null,null,1000,25],
    [105.3,-1,2,9.5,22.5,1000,"ok",null,null,1000,25],
    [105.3,1,1,4.7,11.3,495,"capped",5,"volume",500,24.8],
    [105.3,1.5,1.5,7.1,16.9,748,"capped",2,"volume",750,24.9],
    [105.3,2,2,9.5,22.5,1000,"ok",null,null,1000,25],
    [105.2,-1,2,9.5,22.5,1000,"ok",null,null,1000,25],
    [105.2,1,1,4.8,11.2,500,"ok",null,null,500,25],
    [105.2,1.5,1.5,7.1,16.9,747,"capped",3,"volume",750,24.9],
    [105.2,2,2,9.5,22.5,999,"capped",1,"volume",1000,25],
    [79,-1,1.5,9.5,14.5,750,"ok",null,null,750,25],
    [79,1,1,6.3,9.7,498,"capped",2,"volume",500,24.9],
    [79,1.5,1.5,9.5,14.5,750,"ok",null,null,750,25],
    [79,2,2,10,22,790,"capped",210,"limit",1000,19.8],
    [78.9,-1,1.5,9.5,14.5,750,"ok",null,null,750,25],
    [78.9,1,1,6.3,9.7,497,"capped",3,"volume",500,24.9],
    [78.9,1.5,1.5,9.5,14.5,750,"ok",null,null,750,25],
    [78.9,2,2,10,22,789,"capped",211,"limit",1000,19.7],
    [62.5,-1,1,8,8,500,"ok",null,null,500,25],
    [62.5,1,1,8,8,500,"ok",null,null,500,25],
    [62.5,1.5,1.5,10,14,625,"capped",125,"limit",750,20.8],
    [62.5,2,2,10,22,625,"capped",375,"limit",1000,15.6],
    [62.4,-1,1,8,8,500,"ok",null,null,500,25],
    [62.4,1,1,8,8,499,"capped",1,"volume",500,24.9],
    [62.4,1.5,1.5,10,14,624,"capped",126,"limit",750,20.8],
    [62.4,2,2,10,22,624,"capped",376,"limit",1000,15.6],
    [52.6,-1,1,9.5,6.5,500,"ok",null,null,500,25],
    [52.6,1,1,9.5,6.5,500,"ok",null,null,500,25],
    [52.6,1.5,1.5,10,14,526,"capped",224,"limit",750,17.5],
    [52.6,2,2,10,22,526,"capped",474,"limit",1000,13.2],
    [30,-1,1,10,6,300,"capped",200,"limit",500,15],
    [30,1,1,10,6,300,"capped",200,"limit",500,15],
    [30,1.5,1.5,10,14,300,"capped",450,"limit",750,10],
    [30,2,2,10,22,300,"capped",700,"limit",1000,7.5],
    [10,-1,1,10,6,100,"capped",400,"limit",500,5],
    [10,1,1,10,6,100,"capped",400,"limit",500,5],
    [10,1.5,1.5,10,14,100,"capped",650,"limit",750,3.3],
    [10,2,2,10,22,100,"capped",900,"limit",1000,2.5],
    [1,-1,1,10,6,10,"capped",490,"limit",500,0.5],
    [1,1,1,10,6,10,"capped",490,"limit",500,0.5],
    [1,1.5,1.5,10,14,10,"capped",740,"limit",750,0.3],
    [1,2,2,10,22,10,"capped",990,"limit",1000,0.3],
  ],
  "E_master_p2_t2000_base25": [
    [5000,-1,2,0.8,37.2,4000,"ok",null,null,4000,80],
    [5000,1,1,0.4,18.6,2000,"ok",null,null,2000,80],
    [5000,1.5,1.5,0.6,27.9,3000,"ok",null,null,3000,80],
    [5000,2,2,0.8,37.2,4000,"ok",null,null,4000,80],
    [1416.3,-1,2,2.8,35.2,4000,"ok",null,null,4000,80],
    [1416.3,1,1,1.4,17.6,1983,"capped",17,"volume",2000,79.3],
    [1416.3,1.5,1.5,2.1,26.4,2974,"capped",26,"volume",3000,79.3],
    [1416.3,2,2,2.8,35.2,3966,"capped",34,"volume",4000,79.3],
    [839.6,-1,2,4.8,33.2,4000,"ok",null,null,4000,80],
    [839.6,1,1,2.4,16.6,2000,"ok",null,null,2000,80],
    [839.6,1.5,1.5,3.6,24.9,3000,"ok",null,null,3000,80],
    [839.6,2,2,4.8,33.2,4000,"ok",null,null,4000,80],
    [318,-1,2,12.6,25.4,4000,"ok",null,null,4000,80],
    [318,1,1,6.3,12.7,2000,"ok",null,null,2000,80],
    [318,1.5,1.5,9.4,19.1,2989,"capped",11,"volume",3000,79.7],
    [318,2,2,12.6,25.4,4000,"ok",null,null,4000,80],
    [277.9,-1,2,14.4,23.6,4000,"ok",null,null,4000,80],
    [277.9,1,1,7.2,11.8,2000,"ok",null,null,2000,80],
    [277.9,1.5,1.5,10.8,17.7,3000,"ok",null,null,3000,80],
    [277.9,2,2,14.4,23.6,4000,"ok",null,null,4000,80],
    [105.3,-1,1,19,0,2000,"ok",null,null,2000,80],
    [105.3,1,1,19,0,2000,"ok",null,null,2000,80],
    [105.3,1.5,1.5,19,9.5,2001,"capped",999,"limit",3000,53.4],
    [105.3,2,2,19,19,2001,"capped",1999,"limit",4000,40],
    [105.2,-1,1,19,0,2000,"ok",null,null,2000,80],
    [105.2,1,1,19,0,1999,"capped",1,"volume",2000,80],
    [105.2,1.5,1.5,19,9.5,1999,"capped",1001,"limit",3000,53.3],
    [105.2,2,2,19,19,1999,"capped",2001,"limit",4000,40],
    [79,-1,1,19,0,1501,"capped",499,"volume",2000,60],
    [79,1,1,19,0,1501,"capped",499,"volume",2000,60],
    [79,1.5,1.5,19,9.5,1501,"capped",1499,"limit",3000,40],
    [79,2,2,19,19,1501,"capped",2499,"limit",4000,30],
    [78.9,-1,1,19,0,1499,"capped",501,"volume",2000,60],
    [78.9,1,1,19,0,1499,"capped",501,"volume",2000,60],
    [78.9,1.5,1.5,19,9.5,1499,"capped",1501,"limit",3000,40],
    [78.9,2,2,19,19,1499,"capped",2501,"limit",4000,30],
    [62.5,-1,1,19,0,1188,"capped",812,"volume",2000,47.5],
    [62.5,1,1,19,0,1188,"capped",812,"volume",2000,47.5],
    [62.5,1.5,1.5,19,9.5,1188,"capped",1812,"limit",3000,31.7],
    [62.5,2,2,19,19,1188,"capped",2812,"limit",4000,23.8],
    [62.4,-1,1,19,0,1186,"capped",814,"volume",2000,47.4],
    [62.4,1,1,19,0,1186,"capped",814,"volume",2000,47.4],
    [62.4,1.5,1.5,19,9.5,1186,"capped",1814,"limit",3000,31.6],
    [62.4,2,2,19,19,1186,"capped",2814,"limit",4000,23.7],
    [52.6,-1,1,19,0,999,"capped",1001,"volume",2000,40],
    [52.6,1,1,19,0,999,"capped",1001,"volume",2000,40],
    [52.6,1.5,1.5,19,9.5,999,"capped",2001,"limit",3000,26.6],
    [52.6,2,2,19,19,999,"capped",3001,"limit",4000,20],
    [30,-1,1,19,0,570,"capped",1430,"volume",2000,22.8],
    [30,1,1,19,0,570,"capped",1430,"volume",2000,22.8],
    [30,1.5,1.5,19,9.5,570,"capped",2430,"limit",3000,15.2],
    [30,2,2,19,19,570,"capped",3430,"limit",4000,11.4],
    [10,-1,1,19,0,190,"capped",1810,"volume",2000,7.6],
    [10,1,1,19,0,190,"capped",1810,"volume",2000,7.6],
    [10,1.5,1.5,19,9.5,190,"capped",2810,"limit",3000,5.1],
    [10,2,2,19,19,190,"capped",3810,"limit",4000,3.8],
    [1,-1,1,19,0,19,"capped",1981,"volume",2000,0.8],
    [1,1,1,19,0,19,"capped",1981,"volume",2000,0.8],
    [1,1.5,1.5,19,9.5,19,"capped",2981,"limit",3000,0.5],
    [1,2,2,19,19,19,"capped",3981,"limit",4000,0.4],
  ],
  "F_super_sm5_base30_t800_max12": [
    [5000,-1,2,0.3,49.7,1600,"ok",null,null,1600,26.7],
    [5000,1,1,0.2,24.8,800,"ok",null,null,800,26.7],
    [5000,1.5,1.5,0.2,37.3,1000,"capped",200,"volume",1200,22.2],
    [5000,2,2,0.3,49.7,1500,"capped",100,"volume",1600,25],
    [1416.3,-1,2,1.1,48.9,1600,"ok",null,null,1600,26.7],
    [1416.3,1,1,0.6,24.4,800,"ok",null,null,800,26.7],
    [1416.3,1.5,1.5,0.8,36.7,1133,"capped",67,"volume",1200,25.2],
    [1416.3,2,2,1.1,48.9,1558,"capped",42,"volume",1600,26],
    [839.6,-1,2,1.9,48.1,1600,"ok",null,null,1600,26.7],
    [839.6,1,1,1,24,800,"ok",null,null,800,26.7],
    [839.6,1.5,1.5,1.4,36.1,1175,"capped",25,"volume",1200,26.1],
    [839.6,2,2,1.9,48.1,1595,"capped",5,"volume",1600,26.6],
    [318,-1,2,5,45,1600,"ok",null,null,1600,26.7],
    [318,1,1,2.5,22.5,795,"capped",5,"volume",800,26.5],
    [318,1.5,1.5,3.8,33.7,1200,"ok",null,null,1200,26.7],
    [318,2,2,5,45,1590,"capped",10,"volume",1600,26.5],
    [277.9,-1,2,5.8,44.2,1600,"ok",null,null,1600,26.7],
    [277.9,1,1,2.9,22.1,800,"ok",null,null,800,26.7],
    [277.9,1.5,1.5,4.3,33.2,1195,"capped",5,"volume",1200,26.6],
    [277.9,2,2,5.8,44.2,1600,"ok",null,null,1600,26.7],
    [105.3,-1,1.5,11.4,26.1,1200,"ok",null,null,1200,26.7],
    [105.3,1,1,7.6,17.4,800,"ok",null,null,800,26.7],
    [105.3,1.5,1.5,11.4,26.1,1200,"ok",null,null,1200,26.7],
    [105.3,2,2,12,38,1264,"capped",336,"limit",1600,21.1],
    [105.2,-1,1.5,11.4,26.1,1200,"ok",null,null,1200,26.7],
    [105.2,1,1,7.6,17.4,800,"ok",null,null,800,26.7],
    [105.2,1.5,1.5,11.4,26.1,1199,"capped",1,"volume",1200,26.6],
    [105.2,2,2,12,38,1262,"capped",338,"limit",1600,21],
    [79,-1,1,10.1,14.9,800,"ok",null,null,800,26.7],
    [79,1,1,10.1,14.9,798,"capped",2,"volume",800,26.6],
    [79,1.5,1.5,12,25.5,948,"capped",252,"limit",1200,21.1],
    [79,2,2,12,38,948,"capped",652,"limit",1600,15.8],
    [78.9,-1,1,10.1,14.9,800,"ok",null,null,800,26.7],
    [78.9,1,1,10.1,14.9,797,"capped",3,"volume",800,26.6],
    [78.9,1.5,1.5,12,25.5,947,"capped",253,"limit",1200,21],
    [78.9,2,2,12,38,947,"capped",653,"limit",1600,15.8],
    [62.5,-1,1,12,13,750,"capped",50,"limit",800,25],
    [62.5,1,1,12,13,750,"capped",50,"limit",800,25],
    [62.5,1.5,1.5,12,25.5,750,"capped",450,"limit",1200,16.7],
    [62.5,2,2,12,38,750,"capped",850,"limit",1600,12.5],
    [62.4,-1,1,12,13,749,"capped",51,"limit",800,25],
    [62.4,1,1,12,13,749,"capped",51,"limit",800,25],
    [62.4,1.5,1.5,12,25.5,749,"capped",451,"limit",1200,16.6],
    [62.4,2,2,12,38,749,"capped",851,"limit",1600,12.5],
    [52.6,-1,1,12,13,631,"capped",169,"limit",800,21],
    [52.6,1,1,12,13,631,"capped",169,"limit",800,21],
    [52.6,1.5,1.5,12,25.5,631,"capped",569,"limit",1200,14],
    [52.6,2,2,12,38,631,"capped",969,"limit",1600,10.5],
    [30,-1,1,12,13,360,"capped",440,"limit",800,12],
    [30,1,1,12,13,360,"capped",440,"limit",800,12],
    [30,1.5,1.5,12,25.5,360,"capped",840,"limit",1200,8],
    [30,2,2,12,38,360,"capped",1240,"limit",1600,6],
    [10,-1,1,12,13,120,"capped",680,"limit",800,4],
    [10,1,1,12,13,120,"capped",680,"limit",800,4],
    [10,1.5,1.5,12,25.5,120,"capped",1080,"limit",1200,2.7],
    [10,2,2,12,38,120,"capped",1480,"limit",1600,2],
    [1,-1,1,12,13,12,"capped",788,"limit",800,0.4],
    [1,1,1,12,13,12,"capped",788,"limit",800,0.4],
    [1,1.5,1.5,12,25.5,12,"capped",1188,"limit",1200,0.3],
    [1,2,2,12,38,12,"capped",1588,"limit",1600,0.2],
  ],
};

test('rtCalcSample matches v1 for every config × concentration × scale', () => {
  let n = 0;
  for (const [key, rows] of Object.entries(CALC_GOLDEN)) {
    for (const row of rows) {
      const [conc, userScale, scale, rnaVol, water, rnaUsed, status, excess, cappedBy, target, cdna] = row;
      const r = rtCalcSample(conc, userScale, CFG[key]);
      const got = [conc, userScale, r.scale, r.rnaVol, r.water, r.rnaUsed, r.status,
        r.excess ?? null, r.cappedBy ?? null, r.target, rtCdnaConc(r, CFG[key])];
      assert.deepEqual(got, row, `${key} conc=${conc} scale=${userScale}`);
      n++;
    }
  }
  assert.equal(n, 360);
});

// ── Reagent maps ────────────────────────────────────────────────────────────
const REAGENT_GOLDEN = {"A_e3010_default":{"1":{"map":{"Super Mix":4},"totalReagent":4,"totalVol":20},"2":{"map":{"Super Mix":8},"totalReagent":8,"totalVol":40},"1.5":{"map":{"Super Mix":6},"totalReagent":6,"totalVol":30}},"B_e3025_rp":{"1":{"map":{"Master Mix":4,"Random Primer":1},"totalReagent":5,"totalVol":20},"2":{"map":{"Master Mix":8,"Random Primer":2},"totalReagent":10,"totalVol":40},"1.5":{"map":{"Master Mix":6,"Random Primer":1.5},"totalReagent":7.5,"totalVol":30}},"C_e3025_dt":{"1":{"map":{"Master Mix":4,"Oligo-d(T)":2},"totalReagent":6,"totalVol":20},"2":{"map":{"Master Mix":8,"Oligo-d(T)":4},"totalReagent":12,"totalVol":40},"1.5":{"map":{"Master Mix":6,"Oligo-d(T)":3},"totalReagent":9,"totalVol":30}},"D_super_t500_max10":{"1":{"map":{"Super Mix":4},"totalReagent":4,"totalVol":20},"2":{"map":{"Super Mix":8},"totalReagent":8,"totalVol":40},"1.5":{"map":{"Super Mix":6},"totalReagent":6,"totalVol":30}},"E_master_p2_t2000_base25":{"1":{"map":{"Master Mix":4,"Oligo-d(T)":2},"totalReagent":6,"totalVol":25},"2":{"map":{"Master Mix":8,"Oligo-d(T)":4},"totalReagent":12,"totalVol":50},"1.5":{"map":{"Master Mix":6,"Oligo-d(T)":3},"totalReagent":9,"totalVol":37.5}},"F_super_sm5_base30_t800_max12":{"1":{"map":{"Super Mix":5},"totalReagent":5,"totalVol":30},"2":{"map":{"Super Mix":10},"totalReagent":10,"totalVol":60},"1.5":{"map":{"Super Mix":7.5},"totalReagent":7.5,"totalVol":45}}};

test('rtReagentMap / rtTotalReagentVol / rtTotalVol match v1', () => {
  for (const [key, byScale] of Object.entries(REAGENT_GOLDEN)) {
    for (const [s, exp] of Object.entries(byScale)) {
      const scale = Number(s);
      assert.deepEqual(plain(rtReagentMap(CFG[key], scale)), exp.map, `${key} map ${s}`);
      assert.equal(rtTotalReagentVol(CFG[key], scale), exp.totalReagent, `${key} reagents ${s}`);
      assert.equal(rtTotalVol(CFG[key], scale), exp.totalVol, `${key} total ${s}`);
    }
  }
});

// ── Export CSV + batch totals for a mixed sample set ────────────────────────
const SAMPLE_SET = [
  { name: 'CSF_01', conc: 839.6, a260_280: 2.04, a260_230: 1.55, scale: -1 },
  { name: 'CSF_02', conc: 1416.3, a260_280: 1.88, a260_230: 2.18, scale: 1 },
  { name: 'Low A', conc: 52.6, a260_280: null, a260_230: null, scale: -1 },
  { name: 'Mid', conc: 79, a260_280: 1.7, a260_230: 2.5, scale: 1.5 },
  { name: 'Tiny', conc: 10, a260_280: 2.3, a260_230: 1.2, scale: 2 },
  { name: 'Hi2x', conc: 318, a260_280: 1.94, a260_230: 1.75, scale: 2 },
];
const CSV_GOLDEN = {
  "A_e3010_default|1": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,2.4,29.6,2000,50,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.7,15.3,991,49.5,Capped (volume)\nLow A,52.6,,,1×,16.0,0.0,842,42.1,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,5.0,1500,50,OK 1.5×\nTiny,10.0,2.30,1.20,2×,19.0,13.0,190,4.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,6.3,25.7,2000,50,OK 2×",
  "A_e3010_default|3": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,2.4,29.6,2000,50,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.7,15.3,991,49.5,Capped (volume)\nLow A,52.6,,,1×,16.0,0.0,842,42.1,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,5.0,1500,50,OK 1.5×\nTiny,10.0,2.30,1.20,2×,19.0,13.0,190,4.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,6.3,25.7,2000,50,OK 2×",
  "B_e3025_rp|1": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,2.4,27.6,2000,50,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.7,14.3,991,49.5,Capped (volume)\nLow A,52.6,,,1×,15.0,0.0,789,39.5,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,3.5,1500,50,OK 1.5×\nTiny,10.0,2.30,1.20,2×,19.0,11.0,190,4.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,6.3,23.7,2000,50,OK 2×",
  "B_e3025_rp|3": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,2.4,27.6,2000,50,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.7,14.3,991,49.5,Capped (volume)\nLow A,52.6,,,1×,15.0,0.0,789,39.5,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,3.5,1500,50,OK 1.5×\nTiny,10.0,2.30,1.20,2×,19.0,11.0,190,4.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,6.3,23.7,2000,50,OK 2×",
  "D_super_t500_max10|1": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,1.2,30.8,1000,25,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.4,15.6,500,25,OK 1×\nLow A,52.6,,,1×,9.5,6.5,500,25,OK 1×\nMid,79.0,1.70,2.50,1.5×,9.5,14.5,750,25,OK 1.5×\nTiny,10.0,2.30,1.20,2×,10.0,22.0,100,2.5,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,3.1,28.9,986,24.6,Capped (volume)",
  "D_super_t500_max10|3": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,1.2,30.8,1000,25,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,0.4,15.6,500,25,OK 1×\nLow A,52.6,,,1×,9.5,6.5,500,25,OK 1×\nMid,79.0,1.70,2.50,1.5×,9.5,14.5,750,25,OK 1.5×\nTiny,10.0,2.30,1.20,2×,10.0,22.0,100,2.5,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,3.1,28.9,986,24.6,Capped (volume)",
  "E_master_p2_t2000_base25|1": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,4.8,33.2,4000,80,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,1.4,17.6,1983,79.3,Capped (volume)\nLow A,52.6,,,1×,19.0,0.0,999,40,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,9.5,1501,40,Capped (limit)\nTiny,10.0,2.30,1.20,2×,19.0,19.0,190,3.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,12.6,25.4,4000,80,OK 2×",
  "E_master_p2_t2000_base25|3": "Sample,Conc (ng/µL),A260/A280,A260/A230,Scale,RNA Vol (µL),Water (µL),RNA Used (ng),cDNA Conc (ng/µL),Status\nCSF_01,839.6,2.04,1.55,2×,4.8,33.2,4000,80,OK 2×\nCSF_02,1416.3,1.88,2.18,1×,1.4,17.6,1983,79.3,Capped (volume)\nLow A,52.6,,,1×,19.0,0.0,999,40,Capped (volume)\nMid,79.0,1.70,2.50,1.5×,19.0,9.5,1501,40,Capped (limit)\nTiny,10.0,2.30,1.20,2×,19.0,19.0,190,3.8,Capped (limit)\nHi2x,318.0,1.94,1.75,2×,12.6,25.4,4000,80,OK 2×"
};
const BATCH_GOLDEN = {
  "A_e3010_default|1": [
    [
      "Super Mix",
      "38.0"
    ],
    [
      "Nuclease-free Water",
      "88.6"
    ]
  ],
  "A_e3010_default|3": [
    [
      "Super Mix",
      "114.0"
    ],
    [
      "Nuclease-free Water",
      "265.8"
    ]
  ],
  "B_e3025_rp|1": [
    [
      "Master Mix",
      "38.0"
    ],
    [
      "Random Primer",
      "9.5"
    ],
    [
      "Nuclease-free Water",
      "80.1"
    ]
  ],
  "B_e3025_rp|3": [
    [
      "Master Mix",
      "114.0"
    ],
    [
      "Random Primer",
      "28.5"
    ],
    [
      "Nuclease-free Water",
      "240.3"
    ]
  ],
  "D_super_t500_max10|1": [
    [
      "Super Mix",
      "38.0"
    ],
    [
      "Nuclease-free Water",
      "118.3"
    ]
  ],
  "D_super_t500_max10|3": [
    [
      "Super Mix",
      "114.0"
    ],
    [
      "Nuclease-free Water",
      "354.9"
    ]
  ],
  "E_master_p2_t2000_base25|1": [
    [
      "Master Mix",
      "38.0"
    ],
    [
      "Oligo-d(T)",
      "19.0"
    ],
    [
      "Nuclease-free Water",
      "104.7"
    ]
  ],
  "E_master_p2_t2000_base25|3": [
    [
      "Master Mix",
      "114.0"
    ],
    [
      "Oligo-d(T)",
      "57.0"
    ],
    [
      "Nuclease-free Water",
      "314.1"
    ]
  ]
};

test('rtExportRows (first 10 columns, eol \\n) is byte-identical to the v1 CSV', () => {
  for (const [k, expected] of Object.entries(CSV_GOLDEN)) {
    const [key, reactions] = k.split('|');
    const rows = rtExportRows(SAMPLE_SET, CFG[key], { reactions: Number(reactions) });
    const v1Cols = rows.map((r) => r.slice(0, 10));
    assert.equal(labtoolsToCsv(v1Cols, { eol: '\n' }), expected, k);
  }
});

test('rtExportRows appends Mix / Reactions / Included columns', () => {
  const samples = SAMPLE_SET.map((s, i) => ({ ...s, include: i !== 2 }));
  const rows = rtExportRows(samples, CFG.A_e3010_default, { reactions: 3 });
  assert.deepEqual(plain(rows[0].slice(10)), ['Mix (µL)', 'Reactions', 'Included']);
  assert.deepEqual(plain(rows[1].slice(10)), ['8.0', 3, 'Yes']);   // CSF_01 auto → 2×
  assert.deepEqual(plain(rows[3].slice(10)), ['4.0', 3, 'No']);    // Low A → 1×, skipped
});

test('rtBatchTotals matches the v1 "Batch Totals" panel', () => {
  for (const [k, expected] of Object.entries(BATCH_GOLDEN)) {
    const [key, reactions] = k.split('|');
    const got = rtBatchTotals(SAMPLE_SET, CFG[key], Number(reactions)).map(([n, v]) => [n, v.toFixed(1)]);
    assert.deepEqual(plain(got), expected, k);
  }
});

// ── Parser ──────────────────────────────────────────────────────────────────
const FIXTURE = readFileSync(join(ROOT, 'tests/fixtures/nanodrop.csv'), 'utf8');
const FIXTURE_GOLDEN = {"samples":[{"name":"CSF_01","conc":1014.2,"a260_280":1.89,"a260_230":2.01,"scale":-1},{"name":"CSF_02","conc":463.8,"a260_280":2.09,"a260_230":1.67,"scale":-1},{"name":"CSF_03","conc":1079.9,"a260_280":1.96,"a260_230":1.61,"scale":-1},{"name":"CSF_04","conc":1233.3,"a260_280":2.08,"a260_230":2.13,"scale":-1},{"name":"CSF_05","conc":890.5,"a260_280":1.85,"a260_230":1.65,"scale":-1},{"name":"CSF_06","conc":368.9,"a260_280":1.95,"a260_230":2.27,"scale":-1}]};
const PARSE_GOLDEN = {
 "corrected_fallback": {
  "input": "Sample Name\tNucleic Acid(ng/uL)\tCorrected (ng/uL)\tA260/A280\tA260/A230\nS1\t\t120.5\t2.01\t1.9\nS2\t88.2\t90\t1.95\t\nS3\tn/a\t45.1\t\t2.2\nS4\t0\t0\t1.9\t1.9\n\t250\t\t2.1\t2.0",
  "output": {
   "samples": [
    {
     "name": "S1",
     "conc": 120.5,
     "a260_280": 2.01,
     "a260_230": 1.9,
     "scale": -1
    },
    {
     "name": "S2",
     "conc": 88.2,
     "a260_280": 1.95,
     "a260_230": null,
     "scale": -1
    },
    {
     "name": "S3",
     "conc": 45.1,
     "a260_280": null,
     "a260_230": 2.2,
     "scale": -1
    },
    {
     "name": "Sample 1",
     "conc": 250,
     "a260_280": 2.1,
     "a260_230": 2,
     "scale": -1
    }
   ]
  }
 },
 "corrected_only": {
  "input": "Sample Name\tCorrected (ng/µL)\t260/280\t260/230\nA\t12.3\t1.8\t2.1\nB\t-5\t1.8\t2.1\n",
  "output": {
   "samples": [
    {
     "name": "A",
     "conc": 12.3,
     "a260_280": 1.8,
     "a260_230": 2.1,
     "scale": -1
    }
   ]
  }
 },
 "micro_header_autoname": {
  "input": "Nucleic Acid(ng/µL)\tA260/A280\n55.5\t2.0\n66.6\tx\n\n",
  "output": {
   "samples": [
    {
     "name": "Sample 1",
     "conc": 55.5,
     "a260_280": 2,
     "a260_230": null,
     "scale": -1
    },
    {
     "name": "Sample 2",
     "conc": 66.6,
     "a260_280": null,
     "a260_230": null,
     "scale": -1
    }
   ]
  }
 },
 "nbsp_spaces": {
  "input": "Sample  Name\tNucleic Acid(ng/uL)\tA260/A280\tA260/A230\n  Padded  \t 12.5 \t2\t0\n",
  "output": {
   "samples": [
    {
     "name": "Padded",
     "conc": 12.5,
     "a260_280": 2,
     "a260_230": null,
     "scale": -1
    }
   ]
  }
 },
 "zero_ratio": {
  "input": "Sample Name\tNucleic Acid(ng/uL)\tA260/A280\tA260/A230\nZ\t100\t0\t0.0\n",
  "output": {
   "samples": [
    {
     "name": "Z",
     "conc": 100,
     "a260_280": null,
     "a260_230": null,
     "scale": -1
    }
   ]
  }
 },
 "missing_conc": {
  "input": "Sample Name\tA260/A280\nA\t2.0\n",
  "output": {
   "error": "Missing concentration column. Found: sample name, a260/a280. Need \"Nucleic Acid(ng/uL)\" or \"Corrected (ng/uL)\"."
  }
 },
 "too_short": {
  "input": "Sample Name\tNucleic Acid(ng/uL)\n",
  "output": {
   "error": "CSV too short — need at least a header + 1 data row"
  }
 },
 "no_valid_rows": {
  "input": "Sample Name\tNucleic Acid(ng/uL)\nA\t0\nB\t-1\nC\t\n",
  "output": {
   "error": "No valid data rows found. Check that the CSV has concentration values."
  }
 },
 "comma_number": {
  "input": "Sample Name\tNucleic Acid(ng/uL)\nA\t1,234.5\nB\t2,5\n",
  "output": {
   "samples": [
    {
     "name": "A",
     "conc": 1,
     "a260_280": null,
     "a260_230": null,
     "scale": -1
    },
    {
     "name": "B",
     "conc": 2,
     "a260_280": null,
     "a260_230": null,
     "scale": -1
    }
   ]
  }
 }
};

test('rtParseNanodrop matches v1 on the fixture (LF, CRLF, CR)', () => {
  assert.deepEqual(plain(rtParseNanodrop(FIXTURE.trim())), FIXTURE_GOLDEN);
  assert.deepEqual(plain(rtParseNanodrop(FIXTURE.replace(/\n/g, '\r\n').trim())), FIXTURE_GOLDEN);
  assert.deepEqual(plain(rtParseNanodrop(FIXTURE.replace(/\n/g, '\r').trim())), FIXTURE_GOLDEN);
  // the e2e snapshot (tests/snapshots/nanodrop-rt.json) pins the same names
  assert.deepEqual(FIXTURE_GOLDEN.samples.map((s) => s.name),
    ['CSF_01', 'CSF_02', 'CSF_03', 'CSF_04', 'CSF_05', 'CSF_06']);
});

test('rtParseNanodrop matches v1 on edge cases (corrected column, auto-names, errors, quirks)', () => {
  for (const [k, { input, output }] of Object.entries(PARSE_GOLDEN)) {
    assert.deepEqual(plain(rtParseNanodrop(input.trim())), output, k);
  }
});

// ── New behaviour (not in v1) ───────────────────────────────────────────────

test('rtCalcSample: null / 0 / NaN concentration → status missing, no NaN', () => {
  for (const conc of [null, undefined, 0, -5, NaN, Infinity, '12']) {
    const r = rtCalcSample(conc, -1, CFG.A_e3010_default);
    assert.equal(r.status, 'missing', String(conc));
    assert.equal(r.rnaVol, null);
    assert.equal(r.water, null);
    assert.equal(rtCdnaConc(r, CFG.A_e3010_default), null);
  }
  assert.equal(rtCalcSample(null, 1.5, CFG.A_e3010_default).scale, 1.5);
});

test('rtExportRows: missing concentration → empty result cells, never NaN', () => {
  const rows = rtExportRows([{ name: 'X', conc: null, a260_280: null, a260_230: null, scale: -1 }],
    CFG.A_e3010_default);
  assert.deepEqual(plain(rows[1]), ['X', '', '', '', 'Auto', '', '', '', '', 'No concentration', '', 1, 'Yes']);
  assert.ok(!/NaN|undefined/.test(labtoolsToCsv(rows)));
});

test('rtNormalizeSettings: empty → default, typed 0 stays 0 (v1 "|| 4" bug)', () => {
  const s = rtNormalizeSettings({ mode: 'super', baseVol: '', superMix: '0', masterMix: '',
    primer: '', targetRNA: '', reactions: '', maxRNAVol: '' });
  assert.equal(s.cfg.superMix, 0);
  assert.equal(s.cfg.baseVol, 20);
  assert.equal(s.cfg.masterMix, 4);
  assert.equal(s.cfg.primer, 0);
  assert.equal(s.cfg.targetRNA, 1000);
  assert.equal(s.cfg.maxRNAVol, 19);
  assert.equal(s.reactions, 1);
  assert.deepEqual(plain(s.errors), {});
  assert.deepEqual(plain(s.overage), { mode: 'percent', value: 10 });
  const t = rtNormalizeSettings({ mode: 'master', primer: '0', targetRNA: '0' });
  assert.equal(t.cfg.primer, 0);
  assert.equal(t.cfg.targetRNA, 0);
  assert.deepEqual(plain(t.errors), {});
});

test('rtNormalizeSettings: reports impossible values per field', () => {
  const s = rtNormalizeSettings({ mode: 'super', baseVol: '3', superMix: '-1', reactions: '2.5',
    maxRNAVol: '0', targetRNA: 'abc', overageMode: 'extra', overageValue: '-2' });
  assert.ok(s.errors.superMix);
  assert.ok(s.errors.reactions);
  assert.ok(s.errors.maxRNAVol);
  assert.ok(s.errors.targetRNA);
  assert.ok(s.errors.overageValue);
  assert.equal(s.overage.mode, 'extra');
  const b = rtNormalizeSettings({ mode: 'super', baseVol: '4', superMix: '4' });
  assert.match(b.errors.baseVol, /larger than the reagents/);
  // tolerant number parsing via labtoolsParseNumber
  assert.equal(rtNormalizeSettings({ targetRNA: '1,500' }).cfg.targetRNA, 1500);
});

test('rtMasterMix: uniform scale, +10 % overage', () => {
  const cfg = CFG.A_e3010_default;
  const samples = [839.6, 318, 1014.2].map((conc) => ({ conc, scale: -1 }));   // all auto → 2×
  const m = rtMasterMix(samples, cfg, { reactions: 1, overage: { mode: 'percent', value: 10 } });
  assert.equal(m.tubes, 3);
  assert.equal(m.scale, 2);
  assert.equal(m.perScale, 2);
  assert.equal(m.n, 3);
  assert.ok(Math.abs(m.multiplier - 3.3) < 1e-9);
  assert.equal(m.lines.length, 1);
  assert.equal(m.lines[0].name, 'Super Mix');
  assert.equal(m.lines[0].perRxn, 8);
  assert.ok(Math.abs(m.lines[0].total - 26.4) < 1e-9);
  assert.equal(m.perRxnTotal, 8);
  // water total equals the v1 batch water for the same samples
  const batch = rtBatchTotals(samples, cfg, 1);
  assert.ok(Math.abs(m.waterTotal - batch[batch.length - 1][1]) < 1e-9);
});

test('rtMasterMix: +1 reaction, reactions per sample, skipped and missing samples', () => {
  const cfg = CFG.B_e3025_rp;
  const samples = [
    { conc: 839.6, scale: 1 }, { conc: 318, scale: 1 },
    { conc: 500, scale: 1, include: false }, { conc: null, scale: -1 },
  ];
  const m = rtMasterMix(samples, cfg, { reactions: 2, overage: { mode: 'extra', value: 1 } });
  assert.equal(m.tubes, 4);
  assert.equal(m.samples, 2);
  assert.equal(m.skipped, 1);
  assert.equal(m.missing, 1);
  assert.equal(m.multiplier, 5);
  assert.deepEqual(plain(m.lines.map((l) => [l.name, l.perRxn, l.total])),
    [['Master Mix', 4, 20], ['Random Primer', 1, 5]]);
  assert.equal(m.perRxnTotal, 5);
  assert.equal(m.total, 25);
});

test('rtMasterMix: mixed scales are expressed per 1× reaction (1× equivalents)', () => {
  const cfg = CFG.A_e3010_default;
  const m = rtMasterMix([{ conc: 839.6, scale: 2 }, { conc: 839.6, scale: 1 }], cfg,
    { reactions: 1, overage: { mode: 'percent', value: 0 } });
  assert.equal(m.scale, null);
  assert.equal(m.perScale, 1);
  assert.equal(m.rxnEq, 3);
  assert.equal(m.multiplier, 3);
  assert.equal(m.lines[0].total, 12);
  const x = rtMasterMix([{ conc: 839.6, scale: 2 }, { conc: 839.6, scale: 1 }], cfg,
    { reactions: 1, overage: { mode: 'extra', value: 1 } });
  assert.equal(x.multiplier, 4.5);   // +1 average-size tube (1.5 × 1× equivalents)
  const empty = rtMasterMix([], cfg, {});
  assert.equal(empty.tubes, 0);
  assert.equal(empty.total, 0);
});

test('rtMatchConcResults: name first, then index for unmatched samples', () => {
  const samples = [{ name: 'A' }, { name: 'B' }, { name: 'zz' }, { name: 'C' }];
  const results = [
    { sample: 'b', conc: 20 },      // name match → sample 1
    { sample: 'Q', conc: 30 },      // index 1 → sample 1 already matched by name, so unused
    { sample: 'R', conc: 40 },      // index fallback → sample 2
    { sample: 'A', conc: null },    // name match for A, but null conc → ignored
  ];
  const m = plain(rtMatchConcResults(samples, results));
  // A: name → null result (ignored); B: name; zz: index 2; C: index 3 already claimed by A
  assert.deepEqual(m, [{ index: 1, conc: 20, by: 'name' }, { index: 2, conc: 40, by: 'index' }]);
  // pure index fill when no names match (what tests/e2e/transforms relies on)
  const idx = plain(rtMatchConcResults([{ name: 'x' }, { name: 'y' }], [{ sample: 'p', conc: 1 }, { sample: 'q', conc: 2 }]));
  assert.deepEqual(idx.map((r) => [r.index, r.conc, r.by]), [[0, 1, 'index'], [1, 2, 'index']]);
});

test('rtMatchConcResults converts units to ng/µL', () => {
  assert.equal(rtUnitFactor('µg/mL'), 1);
  assert.equal(rtUnitFactor('ng/µL'), 1);
  assert.equal(rtUnitFactor('mg/mL'), 1000);
  assert.equal(rtUnitFactor('µg/µL'), 1000);
  assert.equal(rtUnitFactor('ng/mL'), 0.001);
  assert.equal(rtUnitFactor('cells/mL'), 1);
  assert.equal(rtUnitFactor('weird'), 1);
  const m = plain(rtMatchConcResults([{ name: 'A' }], [{ sample: 'A', conc: 0.3625 }], 'mg/mL'));
  assert.deepEqual(m, [{ index: 0, conc: 362.5, by: 'name' }]);
});

test('rtScaleLabel and rtRatioFlag keep v1 wording', () => {
  assert.equal(rtScaleLabel(1), '1×');
  assert.equal(rtScaleLabel(1.5), '1.5×');
  assert.equal(rtScaleLabel(2), '2×');
  assert.equal(rtRatioFlag('280', 2.0), '');
  assert.match(rtRatioFlag('280', 1.7), /^Low A260\/A280 \(1\.70\)/);
  assert.match(rtRatioFlag('280', 2.3), /^High A260\/A280/);
  assert.match(rtRatioFlag('230', 1.2), /^Low A260\/A230/);
  assert.match(rtRatioFlag('230', 2.5), /^High A260\/A230/);
  assert.equal(rtRatioFlag('230', null), '');
});
