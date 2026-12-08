// CNR lookup: parse the optional court "case status" table export
// (cnr.docx / cnr.odt) into a case-number -> CNR map, and attach CNRs to
// parsed cause-list cases.
//
// The table export lists each case as separate cell paragraphs, e.g.:
//   1
//   L I R/651/2016
//   DLCT130007092015          <- the 16-character CNR
//   UMESH KR.SHARMA ...
// while the cause list spells the same case "L I R ID342/2015 651/16".
// Both spellings normalize to the same key: TYPE|number|year4.

// A CNR is 16 characters: 4-letter court code + 12 digits (DLCT130007092015).
// Exports sometimes group it ("DLCT13-000709-2015", "DLCT 13 000709 2015").
const CNR_SCAN_RE = /\b([A-Z]{4})[\s-]?(\d{2})[\s-]?(\d{6})[\s-]?(\d{4})\b/gi;
// A paragraph that IS a case-number cell: letters, then number/year, nothing else.
const KEY_PARA_RE = /^[A-Za-z][A-Za-z\s./-]*\d+\s*\/\s*\d{2,4}$/;
// Dates sit in the same rows as case numbers ("22/08/2026") — never a case number.
const DATE_RE = /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g;
// "LIR No. 651/2016", "Case No 651/16": the word "No." is not part of the type.
const NO_WORD_RE = /\b(?:CASE\s+)?NOS?\b\.?/g;

// Every CNR in a piece of text, in order: [{ cnr, index, end }].
export function findCnrs(text) {
  const out = [];
  const s = String(text || '');
  CNR_SCAN_RE.lastIndex = 0;
  let m;
  while ((m = CNR_SCAN_RE.exec(s))) {
    out.push({ cnr: (m[1] + m[2] + m[3] + m[4]).toUpperCase(), index: m.index, end: m.index + m[0].length });
  }
  return out;
}

// Removes every CNR from a piece of text (for titles and case numbers).
export function stripCnrs(text) {
  return String(text || '')
    .replace(CNR_SCAN_RE, ' ')
    .replace(/\bCNR(?:\s*NO)?\.?\s*[:.-]?(?=\s|$)/gi, ' ')   // a leftover "CNR No:" label
    .replace(/\s+/g, ' ')
    .trim();
}

// Normalize any case-number spelling to "TYPE|number|year4":
//   "L I R 2365/21"           -> "LIR|2365|2021"
//   "L I R/651/2016"          -> "LIR|651|2016"
//   "L I R ID342/2015 651/16" -> "LIR|651|2016"  (old case no. is skipped —
//                                the LAST number/year token is the live one)
//   "LIR No. 651/2016"        -> "LIR|651|2016"
export function caseKey(text) {
  const s = String(text || '').toUpperCase().replace(DATE_RE, ' ').replace(NO_WORD_RE, ' ');
  const numRe = /([A-Z]{0,4})(\d+)\s*\/\s*(\d{2,4})\b/g;
  let first = null;
  let last = null;
  let m;
  while ((m = numRe.exec(s))) {
    if (!first) first = m;
    last = m;
  }
  if (!last) return '';
  // The case type is the letters just before the first number (a leading
  // serial number or column text before it is ignored).
  // Only look after the last digit, colon or bracket (a row's serial number,
  // "Order uploaded in CIS : 55", …), then keep the trailing run of short
  // letter groups ("L I R", "LC", "L.I.D."), stopping at a word like "LTD."
  // or "VS." that ends the previous cell.
  const before = s.slice(0, first.index).split(/[\d:;,()]/).pop();
  const words = before.trim().split(/\s+/).filter(Boolean);
  let type = '';
  for (let i = words.length - 1; i >= 0; i--) {
    const raw = words[i];
    const w = raw.replace(/[^A-Z]/g, '');
    if (!w) continue;
    if (type && (w.length > 4 || w === 'VS' || (w.length > 1 && /\.$/.test(raw) && !/\.[A-Z]/.test(raw)))) break;
    type = w + type;
    if (type.length >= 6) break;
  }
  if (!type) return '';
  const yr = +last[3];
  const year = last[3].length === 4 ? yr : (yr <= 49 ? 2000 + yr : 1900 + yr);
  return `${type}|${+last[2]}|${year}`;
}

// paragraphs: string[] from readDocumentParagraphs on the lookup file.
// Handles a case number and its CNR in adjacent cells (either order), in one
// merged paragraph, or many rows run together in one paragraph.
// Returns { map: Map<key, cnr>, count, warnings }.
export function parseCnrLookup(paragraphs) {
  const map = new Map();
  const warnings = [];
  let lastKey = '';
  let pendingCnr = '';      // a CNR seen before its case number (CNR column first)
  let cnrFirst = null;      // decided by which comes first in the file
  const put = (key, cnr) => { if (key && !map.has(key)) map.set(key, cnr); };

  for (const raw of paragraphs) {
    const line = String(raw).replace(/\s+/g, ' ').trim();
    if (!line) continue;

    const cnrs = findCnrs(line);
    if (cnrs.length) {
      let from = 0;
      cnrs.forEach(({ cnr, index, end }, i) => {
        const key = caseKey(line.slice(from, index));
        const after = i === cnrs.length - 1 ? caseKey(line.slice(end)) : '';
        if (key) put(key, cnr);
        else if (lastKey && i === 0) put(lastKey, cnr);
        else if (after && cnrs.length === 1) put(after, cnr);   // "DLCT… L I R/651/2016"
        else if (cnrFirst !== false) { pendingCnr = cnr; if (cnrFirst === null) cnrFirst = true; }
        else warnings.push(`CNR ${cnr} had no case number next to it and was skipped.`);
        if (key || lastKey) cnrFirst = cnrFirst === null ? false : cnrFirst;
        from = end;
      });
      lastKey = '';
      continue;
    }
    if (KEY_PARA_RE.test(line.replace(DATE_RE, '').trim()) || (pendingCnr && caseKey(line))) {
      const key = caseKey(line);
      if (!key) continue;
      if (pendingCnr) {
        put(key, pendingCnr);
        pendingCnr = '';
      } else {
        lastKey = key;
        if (cnrFirst === null) cnrFirst = false;
      }
    }
  }
  if (pendingCnr) warnings.push(`CNR ${pendingCnr} had no case number next to it and was skipped.`);
  if (!map.size) {
    warnings.push('No CNR numbers were found in this file. Expected a case-status table with 16-character CNR numbers like DLCT130007092015.');
  }
  return { map, count: map.size, warnings };
}

// Returns { cases: copies with a .cnr field, matched: how many got one }.
export function attachCnrs(cases, map) {
  let matched = 0;
  const out = cases.map((c) => {
    // The lookup table wins; otherwise keep a CNR printed in the cause list itself.
    const cnr = (map && map.get(caseKey(c.caseId))) || c.cnr || '';
    if (cnr) matched++;
    return { ...c, cnr };
  });
  return { cases: out, matched };
}
