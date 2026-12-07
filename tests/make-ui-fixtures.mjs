// Builds the UI stress-test cause lists in samples/fixtures/ (break-ui).
//
//   node tests/make-ui-fixtures.mjs
//
// They go through the same upload path as a real file. On localhost, open
// http://localhost:8420/?data=worst (or demo / one / many / nostages) for a
// switch that flips between them. Every value is something a real Delhi
// labour-court list can contain — no keyboard-mash strings.

import { mkdirSync, writeFileSync } from 'node:fs';
import { buildFixtureDocx, CAUSE_LINES } from './fixture.mjs';

const OUT = new URL('../samples/fixtures/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const write = (name, bytes) => writeFileSync(new URL(name, OUT), bytes);

// --- Worst case: long names, long stages, wrapped titles, a short count, notes
const worst = [
  'Presiding Officer Labour Court-cum-Industrial Tribunal, Rouse Avenue District Court Complex, Pt. Deen Dayal Upadhyay Marg, New Delhi-110002',
  'IN THE COURT OF Sh. Venkataraghavan Subramaniam Ramanathan Iyer',
  'Presiding Officer - Labour Court-cum-Industrial Tribunal (Additional Charge)',
  'CIVIL CAUSE LIST DATED 13-08-2026 Total Cases:44',
  'S.No. Case Type Old Case No. Case No. Title',
  '1/3',
  'Misc. cases',
  '1 L I R 2365/21 RAJESHWARI VENKATALAKSHMI SUBRAMANIAM ALIAS RAJI Vs. THE MANAGEMENT OF M/S',
  'DELHI TRANSPORT CORPORATION THROUGH ITS CHAIRMAN-CUM-MANAGING DIRECTOR AND',
  'GENERAL MANAGER (PERSONNEL AND INDUSTRIAL RELATIONS)',
  '2 LC 7/26 JO Vs. MCD',
  '3 L I R ID342/2015 651/16 UMESH KR.SHARMA & 147 ORS. Vs. FIIT JEE LTD.',
  '4 L I D 6/26 VIJAY KUMAR Vs. M/S S. V. INDUSTRIES',
  'Plaintiff/Petitioner Evidence (Cross-examination of WW-1 and WW-2 by the Management, Subject to Payment of Costs)',
  '5 LC 413/2014 1555/16 WAHED AHMED Vs. MS ALL INDIA CONGRESS COMMITTEE',
  '6 L I R 9402/16 ANIL KUMAR Vs. Delhi Jal Board',
  '9 L I R 9403/16 PARSA RAM Vs. Delhi Jal Board',
  '10 L I R 9405/16 SMT. MANJEET KAUR',
  'Final Arguments',
  ...Array.from({ length: 30 }, (_, i) => `${11 + i} L I R ${9406 + i}/16 SH. NARENDRA SINGH NEGI S/O LATE SH. DHARAM SINGH NEGI Vs. M/S NORTHWIND INDUSTRIES HOLDINGS PRIVATE LIMITED`),
];
write('Cause List - Presiding Officer Labour Court-01, RADC - 13-08-2026 (final, revised).docx', buildFixtureDocx(worst));

// --- One case: every count at exactly 1
write('one-case.docx', buildFixtureDocx([
  'POLC and POIT, Rouse Avenue, New Delhi',
  'IN THE COURT OF Sh. Neeraj Gaur',
  'CIVIL CAUSE LIST DATED 14-08-2026 Total Cases:1',
  'Misc. cases',
  '1 L I R 2365/21 ROSHAN LAL Vs. M/S SABDA EXPORTS',
]));

// --- No stage headings at all
write('no-stages.docx', buildFixtureDocx(CAUSE_LINES.filter((l) => /^\d|CAUSE LIST|COURT OF|POLC/.test(l))));

// --- Huge: an unpaginated 400-case list
const many = ['POLC and POIT, Rouse Avenue, New Delhi', 'IN THE COURT OF Sh. Neeraj Gaur', 'CIVIL CAUSE LIST DATED 15-08-2026 Total Cases:400'];
const stages = ['Misc. cases', 'Plaintiff/Petitioner Evidence', 'Defendant/Respondent Evidence', 'Final Arguments'];
for (let i = 1; i <= 400; i++) {
  if ((i - 1) % 100 === 0) many.push(stages[(i - 1) / 100]);
  many.push(`${i} L I R ${1000 + i}/2${i % 7} WORKMAN NUMBER ${i} Vs. M/S EMPLOYER ${i} PVT LTD`);
}
write('many-cases.docx', buildFixtureDocx(many));

// --- CNR table that matches only some cases of the worst-case list
write('cnr-worst.docx', buildFixtureDocx([
  '1', 'L I R/2365/2021', 'DLCT130047922021', 'RAJESHWARI', 'Vs.', 'DTC',
  '2', 'L I R/651/2016', 'DLCT130007092015', 'UMESH KR.SHARMA', 'Vs.', 'FIIT JEE LTD.',
  '3', 'L I D/6/2026 DLCT130011302026', 'VIJAY KUMAR', 'Vs.', 'M/S S. V. INDUSTRIES',
]));

console.log('UI fixtures written to samples/fixtures/');
