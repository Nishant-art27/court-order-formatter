// Order-sheet builder: parsed cases + options -> one sheet model per case.
// A sheet is a flat list of paragraph specs consumed identically by the
// docx generator, the odt generator, and the HTML preview — so all three
// outputs can never disagree.
//
// Sheet layout (mirrors the real order sheets):
//   L I R 2365/21                       <- case id      (left or right aligned)
//   Roshan Lal Vs. M/S Sabda Exports    <- title
//   CNR No: DLCT130047922021            <- only when a CNR lookup is loaded
//
//   13.08.2026                          <- cause list date (bold optional)
//
//   Present :⇥                          <- appearance block (tab after colon)
//   [blank appearance lines]
//   [blank order-text lines]            <- space where the order is written
//                              (Neeraj Gaur)                 <- classic stamp,
//                              Presiding Officer Labour Court-01   right side
//                              RADC, New Delhi
//                              13.08.2026

import {
  ORDER_SPACE_LINES, APPEARANCE_BLANK_LINES, STAMP_OFFSET_TRAILING,
} from './config.js';
import { formatDateDots } from './format.js';

// `role` names the part of the sheet a paragraph belongs to. The generators
// ignore it; the preview uses it to highlight what each control changes.
function para(text, { bold = false, align = 'left', spacing = '1.0', trailing = 0, breakBefore = false, role = '' } = {}) {
  return { text, bold, align, spacing, trailing, breakBefore, role };
}

export function buildStampLines(options) {
  const name = options.judgeName.trim();
  const designation = options.judgeDesignation.trim();
  const court = options.courtName.trim();
  const location = options.stampLocation.trim();

  let courtLine = court;
  if (location && !court.toLowerCase().includes(location.toLowerCase())) {
    courtLine = court ? `${court}, ${location}` : location;
  }

  let dateLine = formatDateDots(options.causeListDate);
  if (options.stenoInitials && options.stenoInitialsText.trim()) {
    dateLine += `/${options.stenoInitialsText.trim()}`;
  }

  return [name ? `(${name})` : '', designation, courtLine, dateLine].map((l) => l || '');
}

export function buildSheet(caseEntry, options, isFirst) {
  const paragraphs = [];
  const caseAlign = options.rightAlignCaseDetails ? 'right' : 'left';

  const caseIdText = `${options.includeIndices ? `${caseEntry.serial}. ` : ''}${caseEntry.caseId}`.trim();
  paragraphs.push(para(caseIdText, {
    bold: options.boldCaseDetails, align: caseAlign, breakBefore: !isFirst, role: 'case-id',
  }));
  paragraphs.push(para(caseEntry.title, { bold: options.boldCaseDetails, align: caseAlign, role: 'case-title' }));
  if (caseEntry.cnr) {
    paragraphs.push(para(`CNR No: ${caseEntry.cnr}`, { bold: true, align: caseAlign, role: 'cnr' }));
  }
  paragraphs.push(para(''));

  paragraphs.push(para(formatDateDots(options.causeListDate), { bold: options.boldDate, role: 'date' }));
  paragraphs.push(para(''));

  // "Present  :" (two spaces before the colon) then a tab, so the appearance
  // ("Mr. Vishal, AR for applicant.") is typed at the first tab stop,
  // matching the physical order sheets.
  // The appearance + body paragraphs use justified alignment so that any text
  // the user types later in the generated document is automatically justified.
  paragraphs.push(para('Present  :\t', { spacing: options.appearanceSpacing, align: 'both', role: 'appearance' }));
  // LibreOffice renders a line's extra spacing BELOW it, so the gap between
  // the appearance block and the first order line is set by the LAST
  // appearance blank — it takes the body spacing so that transition gap
  // matches the order-text gaps.
  for (let i = 0; i < APPEARANCE_BLANK_LINES; i++) {
    const isLast = i === APPEARANCE_BLANK_LINES - 1;
    paragraphs.push(para('', { spacing: isLast ? options.bodySpacing : options.appearanceSpacing, align: 'both', role: 'appearance' }));
  }

  for (let i = 0; i < ORDER_SPACE_LINES; i++) {
    paragraphs.push(para('', { spacing: options.bodySpacing, align: 'both', role: 'body' }));
  }

  const stampLines = buildStampLines(options);
  const offsets = options.stampAlignment === 'offset' ? STAMP_OFFSET_TRAILING : [0, 0, 0, 0];
  const stampRoles = ['stamp-name', 'stamp-designation', 'stamp-court', 'stamp-date'];
  stampLines.forEach((line, i) => {
    paragraphs.push(para(line, {
      bold: options.boldStamp, align: 'right', trailing: offsets[i] || 0, role: stampRoles[i],
    }));
  });

  return {
    serial: caseEntry.serial,
    caseId: caseEntry.caseId,
    title: caseEntry.title,
    stage: caseEntry.stage,
    paragraphs,
  };
}

export function buildSheets(cases, options) {
  return cases.map((c, i) => buildSheet(c, options, i === 0));
}
