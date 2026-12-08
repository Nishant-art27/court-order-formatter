// Application controller: upload handling, options UI, judge profiles,
// live preview, result summary, and file downloads. All processing logic
// lives in the pipeline modules (docread -> causelist -> sheets -> docxgen/odtgen).

import { readDocumentParagraphs } from './docread.js';
import { parseCauseList } from './causelist.js';
import { parseCnrLookup, attachCnrs } from './cnr.js';
import { buildSheets } from './sheets.js';
import { generateDocx } from './docxgen.js';
import { generateOdt } from './odtgen.js';
import { formatDateDots } from './format.js';
import {
  createDefaultOptions, DEFAULT_JUDGE_PROFILE, STAMP_LOCATIONS,
  MAX_FILE_BYTES, PDF_SPLITTER_URL,
} from './config.js';

const PROFILES_KEY = 'of.judgeProfiles';

// Shown on the desk before a cause list is read, so every setting can be
// tried on a real-looking sheet. Never downloadable.
const SAMPLE_CASE = { serial: 1, caseId: 'L I R 2365/21', title: 'Roshan Lal Vs. M/S Sabda Exports', stage: '' };

// Reading is usually instant; the "Reading…" state appears only if it isn't.
const READING_DELAY_MS = 140;

const state = {
  fileName: '',
  fileKind: '',
  fileSize: 0,
  parsed: null,          // { header, cases, stages, warnings }
  cnr: null,             // { fileName, fileSize, map, count }
  options: createDefaultOptions(),
  previewTab: 'paper',   // paper | cases
  dealIn: false,         // play the arrival choreography once, after a list is read
  reading: '',           // file name while a slow read is in progress
  caseQuery: '',
  currentSheet: 0,
};

const $ = (id) => document.getElementById(id);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sizeLabel = (bytes) => (bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const prefersReducedMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Long file names keep their ending (date and extension) visible.
function setFileName(node, name) {
  const keep = Math.min(name.length, 14);
  node.replaceChildren(
    el('span', 'fname-start', name.slice(0, name.length - keep)),
    el('span', 'fname-end', name.slice(name.length - keep)),
  );
  node.title = name;
}

// Stage colours follow the stage's position in the list (never its size),
// using the six validated categorical slots; the rest share "other".
function stageColor(stage) {
  const i = state.parsed ? state.parsed.stages.indexOf(stage) : -1;
  return i >= 0 && i < 6 ? `var(--s${i + 1})` : 'var(--s-other)';
}

// ---------------------------------------------------------------------------
// Toast — one message at a time; pauses while hovered or while the tab is hidden.

let toastTimer = null;
let toastRemaining = 0;
let toastStarted = 0;

function startToastTimer(ms) {
  clearTimeout(toastTimer);
  toastRemaining = ms;
  toastStarted = Date.now();
  toastTimer = setTimeout(hideToast, ms);
}
function pauseToastTimer() {
  if (!toastTimer) return;
  clearTimeout(toastTimer);
  toastTimer = null;
  toastRemaining = Math.max(1200, toastRemaining - (Date.now() - toastStarted));
}
function showToast(message, kind = 'ok') {
  const toast = $('toast');
  $('toast-text').textContent = message;
  toast.dataset.kind = kind;
  toast.querySelector('use').setAttribute('href', kind === 'error' ? '#i-alert' : '#i-check-circle');
  toast.dataset.state = 'open';
  startToastTimer(kind === 'error' ? 6000 : 3200);
}
function hideToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  $('toast').dataset.state = 'closed';
}
function initToast() {
  const toast = $('toast');
  toast.addEventListener('pointerenter', pauseToastTimer);
  toast.addEventListener('pointerleave', () => { if (toast.dataset.state === 'open') startToastTimer(toastRemaining); });
  document.addEventListener('visibilitychange', () => {
    if (toast.dataset.state !== 'open') return;
    if (document.hidden) pauseToastTimer();
    else startToastTimer(toastRemaining);
  });
}

function showUploadError(message) {
  const box = $('upload-error');
  box.textContent = message || '';
  box.hidden = !message;
  if (message) showToast('That file could not be used. See the note under step 1.', 'error');
}

// ---------------------------------------------------------------------------
// Upload

let readingTimer = null;
function startReading(name) {
  clearTimeout(readingTimer);
  readingTimer = setTimeout(() => {
    state.reading = name;
    renderPreview();
    renderGenerateStatus();
  }, READING_DELAY_MS);
}
function stopReading() {
  clearTimeout(readingTimer);
  if (!state.reading) return;
  state.reading = '';
  renderPreview();
  renderGenerateStatus();
}

function acceptFile(file) {
  showUploadError('');
  if (!file) return;
  if (!/\.(docx|odt)$/i.test(file.name)) {
    showUploadError(`"${file.name}" is not a .docx or .odt file. Upload the cause list as a Word (.docx) or OpenDocument (.odt) file.`);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showUploadError(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 10 MB.`);
    return;
  }
  startReading(file.name);
  file.arrayBuffer().then((buf) => {
    try {
      const { kind, paragraphs } = readDocumentParagraphs(new Uint8Array(buf));
      const parsed = parseCauseList(paragraphs);
      if (!parsed.cases.length) {
        stopReading();
        showUploadError(`No cases were found in "${file.name}". A cause list has numbered entries like "1 L I R 2365/21 A Vs. B".`);
        return;
      }
      state.fileName = file.name;
      state.fileKind = kind;
      state.fileSize = file.size;
      state.parsed = parsed;
      state.dealIn = true;
      state.currentSheet = 0;
      state.caseQuery = '';
      $('case-search').value = '';
      if (parsed.header.date) {
        state.options.causeListDate = parsed.header.date;
        $('opt-date').value = parsed.header.date;
      }
      $('parse-warnings').open = parsed.warnings.length > 0;
      clearTimeout(readingTimer);
      state.reading = '';
      renderFileSummary();
      renderAll();
      $('desk-scroll').scrollTop = 0;
      showToast(`Read ${plural(parsed.cases.length, 'case')} from ${file.name}`);
    } catch (err) {
      stopReading();
      showUploadError(err.message);
    }
  }).catch(() => {
    stopReading();
    showUploadError(`"${file.name}" could not be opened. Check that it is not open in another program, then try again.`);
  });
}

function removeFile() {
  state.fileName = '';
  state.fileKind = '';
  state.fileSize = 0;
  state.parsed = null;
  state.currentSheet = 0;
  renderFileSummary();
  $('file-input').value = '';
  showUploadError('');
  renderAll();
  showToast('Cause list removed');
}

function renderFileSummary() {
  const p = state.parsed;
  $('file-summary').hidden = !p;
  $('dropzone').hidden = !!p;
  if (!p) return;
  setFileName($('fs-name'), state.fileName);
  $('fs-meta').textContent = `${state.fileKind.toUpperCase()}, ${sizeLabel(state.fileSize)}, ${plural(p.cases.length, 'case')}`;
}

// ---------------------------------------------------------------------------
// CNR lookup upload (optional)

function showCnrError(message) {
  const box = $('cnr-error');
  box.textContent = message || '';
  box.hidden = !message;
}

function acceptCnrFile(file) {
  showCnrError('');
  if (!file) return;
  if (!/\.(docx|odt)$/i.test(file.name)) {
    showCnrError(`"${file.name}" is not a .docx or .odt file. Upload the CNR table as cnr.docx or cnr.odt.`);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showCnrError(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 10 MB.`);
    return;
  }
  file.arrayBuffer().then((buf) => {
    try {
      const { paragraphs } = readDocumentParagraphs(new Uint8Array(buf));
      const { map, count, warnings } = parseCnrLookup(paragraphs);
      if (!count) {
        showCnrError(warnings[0]);
        return;
      }
      state.cnr = { fileName: file.name, fileSize: file.size, map, count };
      renderAll();
      showToast(`Added ${plural(count, 'CNR number')} from ${file.name}`);
    } catch (err) {
      showCnrError(err.message);
    }
  }).catch(() => showCnrError(`"${file.name}" could not be opened. Check that it is not open in another program, then try again.`));
}

function removeCnrFile() {
  state.cnr = null;
  $('cnr-file-input').value = '';
  showCnrError('');
  renderAll();
  showToast('CNR table removed');
}

function setMeter(bar, fraction, short = false) {
  bar.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
  bar.classList.toggle('is-short', short);
}

// How many cases carry a CNR — from the lookup table or printed in the cause
// list itself. null when there are none from either source.
function cnrMatches() {
  if (!state.parsed) return null;
  const withCnr = currentCases().filter((c) => c.cnr).length;
  return state.cnr || withCnr ? withCnr : null;
}

function renderCnrSummary() {
  const c = state.cnr;
  $('cnr-summary').hidden = !c;
  $('cnr-dropzone').hidden = !!c;
  if (!c) return;
  setFileName($('cnr-name'), c.fileName);
  $('cnr-meta').textContent = `${sizeLabel(c.fileSize)}, ${plural(c.count, 'CNR number')}`;
  const info = $('cnr-match-info');
  const meter = $('fs-cnr-row');
  if (state.parsed) {
    const matched = cnrMatches();
    const n = state.parsed.cases.length;
    info.textContent = matched
      ? `${matched} of ${n} cases matched. Their sheets get the CNR No.`
      : `None of the ${n} cases matched. Check that this table is for the same court.`;
    meter.hidden = false;
    setMeter($('fs-cnr-bar'), n ? matched / n : 0);
  } else {
    info.textContent = 'Add the cause list to match CNR numbers to its cases.';
    meter.hidden = true;
  }
}

// ---------------------------------------------------------------------------
// Judge profiles (localStorage)

function loadProfiles() {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function storeProfiles(list) {
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

function profileMatches(profile) {
  const o = state.options;
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  return same(profile.name, o.judgeName) && same(profile.designation, o.judgeDesignation) && same(profile.court, o.courtName);
}

function applyProfile(profile) {
  state.options.judgeName = profile.name;
  state.options.judgeDesignation = profile.designation;
  state.options.courtName = profile.court;
  $('opt-judge-name').value = profile.name;
  $('opt-judge-designation').value = profile.designation;
  $('opt-court-name').value = profile.court;
  renderAll();
  showToast(`Loaded ${profile.name}`);
}

function saveCurrentProfile() {
  const profile = {
    name: state.options.judgeName.trim(),
    designation: state.options.judgeDesignation.trim(),
    court: state.options.courtName.trim(),
  };
  if (!profile.name || !profile.designation || !profile.court) {
    showToast('Fill in judge name, designation and court before saving', 'error');
    return;
  }
  const profiles = loadProfiles();
  const existing = profiles.findIndex((p) => p.name.toLowerCase() === profile.name.toLowerCase());
  if (existing !== -1) profiles[existing] = profile;
  else profiles.push(profile);
  storeProfiles(profiles);
  renderProfiles();
  showToast(existing !== -1 ? `Updated ${profile.name}` : `Saved ${profile.name}`);
}

function deleteProfile(index) {
  const profiles = loadProfiles();
  const [removed] = profiles.splice(index, 1);
  storeProfiles(profiles);
  renderProfiles();
  if (removed) showToast(`Deleted ${removed.name}`);
}

function renderProfiles() {
  const wrap = $('profile-list');
  const chips = [];

  const makeChip = (profile, { isDefault = false, index = -1 } = {}) => {
    const chip = el('span', `profile-chip${profileMatches(profile) ? ' is-active' : ''}`);
    const load = el('button', 'chip-load');
    load.type = 'button';
    if (isDefault) load.insertAdjacentHTML('beforeend', '<svg class="ic" aria-hidden="true"><use href="#i-star"/></svg>');
    load.append(el('span', 'chip-name', profile.name), el('em', 'chip-role', profile.designation));
    load.title = `Load ${profile.name}, ${profile.designation}, ${profile.court}`;
    load.setAttribute('aria-pressed', String(profileMatches(profile)));
    load.addEventListener('click', () => applyProfile(profile));
    chip.appendChild(load);
    if (!isDefault) {
      const del = el('button', 'chip-del');
      del.type = 'button';
      del.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-x"/></svg>';
      del.title = `Delete ${profile.name}`;
      del.setAttribute('aria-label', `Delete saved judge ${profile.name}`);
      del.addEventListener('click', () => deleteProfile(index));
      chip.appendChild(del);
    }
    chips.push(chip);
  };

  makeChip(DEFAULT_JUDGE_PROFILE, { isDefault: true });
  loadProfiles().forEach((p, i) => makeChip(p, { index: i }));

  const known = [DEFAULT_JUDGE_PROFILE, ...loadProfiles()].some(profileMatches);
  const add = el('button', 'chip-add');
  add.type = 'button';
  add.id = 'btn-save-profile';
  add.hidden = known;
  add.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg>';
  add.append('Save these details');
  add.addEventListener('click', saveCurrentProfile);
  chips.push(add);

  wrap.replaceChildren(...chips);
}

// ---------------------------------------------------------------------------
// Segmented controls: a thumb slides to the selected segment.

const segObserver = 'ResizeObserver' in window
  ? new ResizeObserver((entries) => entries.forEach((e) => syncSegment(e.target)))
  : null;

function syncSegment(container) {
  const thumb = container.querySelector('.seg-thumb');
  const selected = container.querySelector('button.is-selected');
  if (!thumb) return;
  if (!selected || !selected.offsetWidth) {
    thumb.style.opacity = '0';
    return;
  }
  thumb.style.opacity = '1';
  thumb.style.width = `${selected.offsetWidth}px`;
  thumb.style.transform = `translateX(${selected.offsetLeft}px)`;
}

function initSegment(container) {
  if (!container.querySelector('.seg-thumb')) {
    const thumb = el('span', 'seg-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    container.prepend(thumb);
  }
  syncSegment(container);
  // Enable the slide only after the first placement, so nothing animates on load.
  requestAnimationFrame(() => requestAnimationFrame(() => container.classList.add('is-ready')));
  if (segObserver) segObserver.observe(container);
}

function selectSegment(container, button, attr = 'aria-pressed') {
  container.querySelectorAll('button').forEach((b) => {
    const on = b === button;
    b.classList.toggle('is-selected', on);
    b.setAttribute(attr, String(on));
  });
  syncSegment(container);
}

function buildLocations() {
  const row = $('location-row');
  for (const loc of STAMP_LOCATIONS) {
    const btn = el('button', '', loc);
    btn.type = 'button';
    btn.dataset.value = loc;
    btn.addEventListener('click', () => {
      state.options.stampLocation = loc;
      selectSegment(row, btn);
      renderAll();
    });
    row.appendChild(btn);
  }
  const current = [...row.querySelectorAll('button')].find((b) => b.dataset.value === state.options.stampLocation);
  selectSegment(row, current);
  initSegment(row);
}

// ---------------------------------------------------------------------------
// Preview: sheets

function currentCases() {
  if (!state.parsed) return [];
  if (!state.cnr) return state.parsed.cases;
  return attachCnrs(state.parsed.cases, state.cnr.map).cases;
}

function currentSheets() {
  if (!state.parsed) return [];
  return buildSheets(currentCases(), state.options);
}

function sampleSheets() {
  const options = { ...state.options, causeListDate: state.options.causeListDate || todayIso() };
  return buildSheets([SAMPLE_CASE], options);
}

let dealTimer = null;

// Height of one sheet item = label row + an A4 page at the item's width.
function sizeSheetEstimate() {
  const wrap = $('preview-paper');
  const first = wrap.firstElementChild;
  if (!first || !first.clientWidth) return;
  wrap.style.setProperty('--item-h', `${Math.round(first.clientWidth * (297 / 210) + 27)}px`);
}

function renderSheets() {
  const wrap = $('preview-paper');
  const has = !!state.parsed;
  const sheets = has ? currentSheets() : sampleSheets();
  const total = sheets.length;
  const frag = document.createDocumentFragment();

  sheets.forEach((sheet, i) => {
    const item = el('article', 'sheet-item');
    item.setAttribute('aria-label', has ? `Sheet ${i + 1} of ${total}, ${sheet.caseId}` : 'Sample sheet');

    const label = el('div', 'sheet-label');
    if (has) {
      label.append(el('strong', '', `Sheet ${i + 1} of ${total}`));
      if (sheet.stage) {
        const stage = el('span');
        const dot = el('i');
        dot.style.setProperty('--c', stageColor(sheet.stage));
        stage.append(dot, el('b', '', sheet.stage));
        stage.title = sheet.stage;
        label.append(stage);
      }
    } else {
      label.append(el('strong', '', 'Sample sheet'), el('span', '', 'Follows your settings'));
    }

    const frame = el('div', 'sheet-frame');
    const page = el('div', 'sheet');
    for (const p of sheet.paragraphs) {
      const line = el('div', 'sheet-para'
        + (p.align === 'right' ? ' align-right' : p.align === 'both' ? ' align-justify' : '')
        + (p.bold ? ' bold' : '')
        + (p.spacing === '1.5' ? ' sp-15' : p.spacing === '2.0' ? ' sp-20' : ''));
      if (p.role) line.dataset.role = p.role;
      line.textContent = (p.text || '') + ' '.repeat(p.trailing || 0);
      page.appendChild(line);
    }
    frame.appendChild(page);
    item.append(label, frame);
    frag.appendChild(item);
  });

  wrap.replaceChildren(frag);
  wrap.classList.toggle('is-long', total > 6);
  sizeSheetEstimate();

  // Arrival: the summary rises, then the first sheets are dealt onto the desk.
  const view = $('paper-view');
  clearTimeout(dealTimer);
  wrap.classList.remove('is-dealing');
  view.classList.remove('is-arriving');
  if (state.dealIn && has) {
    void wrap.offsetWidth;
    wrap.classList.add('is-dealing');
    view.classList.add('is-arriving');
    dealTimer = setTimeout(() => {
      wrap.classList.remove('is-dealing');
      view.classList.remove('is-arriving');
    }, 900);
  }
}

// ---------------------------------------------------------------------------
// Preview: cases register (the table view of the result)

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

function highlight(text, query) {
  const frag = document.createDocumentFragment();
  const q = query.trim().toLowerCase();
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at === -1) {
    frag.append(text);
    return frag;
  }
  frag.append(text.slice(0, at), el('mark', '', text.slice(at, at + q.length)), text.slice(at + q.length));
  return frag;
}

function renderCases() {
  const list = $('cases-list');
  const count = $('case-search-count');
  if (!state.parsed) {
    list.replaceChildren(el('p', 'register-empty', 'The cases appear here once a cause list is read.'));
    count.textContent = '';
    return;
  }
  const all = currentCases();
  const q = norm(state.caseQuery);
  const shown = all
    .map((c, index) => ({ c, index }))
    .filter(({ c }) => !q || norm(c.caseId).includes(q) || norm(c.title).includes(q) || norm(c.cnr).includes(q));
  count.textContent = q ? `${shown.length} of ${all.length}` : plural(all.length, 'case');

  if (!shown.length) {
    list.replaceChildren(el('p', 'register-empty', `No case matches "${state.caseQuery.trim()}". Try part of the case number or a party's name.`));
    return;
  }

  const nodes = [];
  const anyStage = all.some((c) => c.stage);
  // Cause lists are grouped by stage, so show each stage once as a heading.
  shown.forEach(({ c, index }, i) => {
    const prev = shown[i - 1];
    if (anyStage && (!prev || prev.c.stage !== c.stage)) {
      let run = 0;
      for (let j = i; j < shown.length && shown[j].c.stage === c.stage; j++) run++;
      const head = el('div', 'reg-head');
      const dot = el('i');
      dot.style.setProperty('--c', stageColor(c.stage));
      head.append(dot, el('span', '', c.stage || 'No stage given'), el('b', '', plural(run, 'case')));
      nodes.push(head);
    }
    const row = el('button', 'case-row');
    row.type = 'button';
    row.title = `Show sheet ${index + 1}`;
    const main = el('span', 'case-main');
    const id = el('strong', 'case-id');
    id.append(highlight(c.caseId || '—', state.caseQuery));
    const title = el('span', 'case-title');
    title.append(highlight(c.title, state.caseQuery));
    main.append(id, title);
    if (c.cnr) {
      const cnr = el('span', 'case-cnr');
      cnr.append(el('b', '', 'CNR'), c.cnr);
      main.appendChild(cnr);
    }
    const go = el('span', 'case-go');
    go.innerHTML = 'Sheet <svg class="ic" aria-hidden="true"><use href="#i-chevron"/></svg>';
    row.append(el('span', 'case-no', String(c.serial)), main, go);
    row.addEventListener('click', () => goToSheet(index));
    nodes.push(row);
  });
  list.replaceChildren(...nodes);
}

// ---------------------------------------------------------------------------
// Result summary: what was read, the stage breakdown, notes, and a sheet navigator

function renderResult() {
  const p = state.parsed;
  if (!p) return;
  const n = p.cases.length;
  const date = state.options.causeListDate;
  const result = $('result');

  const notes = p.warnings.length;
  result.dataset.state = date && !notes ? 'ready' : 'warn';
  $('result-icon').querySelector('use').setAttribute('href', date && !notes ? '#i-check-circle' : '#i-alert');
  if (date) {
    $('result-title').textContent = `${plural(n, 'order sheet')} ready`;
    $('result-sub').textContent = notes
      ? `Dated ${formatDateDots(date)}. Check the ${plural(notes, 'note')} below against the cause list before printing.`
      : `Dated ${formatDateDots(date)}. One A4 page per case, ready to download.`;
  } else {
    $('result-title').textContent = 'Pick the date to finish';
    $('result-sub').textContent = `${plural(n, 'sheet')} are ready except the date. Set "Date on sheets" in step 2.`;
  }

  // Facts read from the file
  $('fs-date').textContent = date
    ? formatDateDots(date)
    : (p.header.dateRaw ? `${p.header.dateRaw} (not understood)` : 'Not found in the file');
  const declared = p.header.totalDeclared;
  const short = declared !== null && n < declared;
  $('fs-count').textContent = declared !== null ? `${n} of ${declared} declared` : `${n} read`;
  setMeter($('fs-count-bar'), declared ? n / declared : 1, short);
  const matched = cnrMatches();
  $('fs-cnr-fact').hidden = matched === null;
  if (matched !== null) {
    const fromList = !state.cnr;
    $('fs-cnr').textContent = fromList
      ? `${matched} of ${n} cases, read from the cause list`
      : `${matched} of ${n} cases matched`;
  }
  $('fs-court').replaceChildren(...(p.header.rawLines.length
    ? p.header.rawLines.map((l) => el('span', 'fact-line', l))
    : [document.createTextNode('—')]));
  $('fs-court').title = p.header.rawLines.join('\n');
  $('fs-judge').textContent = [p.header.judge, p.header.designation].filter(Boolean).join(', ') || '—';
  $('fs-judge').title = $('fs-judge').textContent;

  renderStages();

  // Notes to check (parse warnings)
  const notesBox = $('parse-warnings');
  notesBox.hidden = !p.warnings.length;
  if (p.warnings.length) {
    $('notes-title').textContent = `${plural(p.warnings.length, 'note')} to check`;
    $('notes-list').replaceChildren(...p.warnings.map((w) => el('li', '', w)));
  }

  renderPager();
}

function renderStages() {
  const p = state.parsed;
  const row = $('fs-stages-row');
  const groups = [];
  p.stages.forEach((stage, i) => {
    const count = p.cases.filter((c) => c.stage === stage).length;
    if (!count) return;
    if (i < 6) groups.push({ name: stage, count, color: `var(--s${i + 1})`, first: p.cases.findIndex((c) => c.stage === stage) });
    else {
      const other = groups.find((g) => g.other) || groups[groups.push({ name: 'Other stages', count: 0, color: 'var(--s-other)', other: true, first: p.cases.findIndex((c) => c.stage === stage) }) - 1];
      other.count += count;
    }
  });
  const unstaged = p.cases.filter((c) => !c.stage).length;
  if (unstaged && groups.length) groups.push({ name: 'No stage given', count: unstaged, color: 'var(--s-other)', first: p.cases.findIndex((c) => !c.stage) });

  row.hidden = !groups.length;
  if (!groups.length) return;
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const bar = $('stage-bar');
  bar.setAttribute('aria-label', `Stages: ${groups.map((g) => `${g.name}, ${plural(g.count, 'case')}`).join('; ')}`);
  bar.replaceChildren(...groups.map((g) => {
    const seg = el('span', 'stage-seg');
    seg.style.setProperty('--c', g.color);
    seg.style.flexGrow = String(g.count);
    seg.title = `${g.name}: ${plural(g.count, 'case')} (${Math.round((g.count / total) * 100)}%)`;
    return seg;
  }));
  $('fs-stages').replaceChildren(...groups.map((g) => {
    const li = el('li');
    const btn = el('button', 'stage-item');
    btn.type = 'button';
    btn.title = `Show the first ${g.name} sheet`;
    const dot = el('span', 'stage-dot');
    dot.style.setProperty('--c', g.color);
    btn.append(dot, el('span', 'stage-name', g.name), el('span', 'stage-count', String(g.count)));
    btn.addEventListener('click', () => goToSheet(g.first));
    li.appendChild(btn);
    return li;
  }));
}

function renderPager() {
  const p = state.parsed;
  if (!p) return;
  const n = p.cases.length;
  const i = Math.min(state.currentSheet, n - 1);
  $('pager-label').textContent = `Sheet ${i + 1} of ${n}`;
  const c = p.cases[i];
  $('pager-case').textContent = c ? `${c.caseId || '—'}  ${c.title}` : '';
  $('pager-prev').disabled = i <= 0;
  $('pager-next').disabled = i >= n - 1;
}

function goToSheet(index) {
  if (!state.parsed) return;
  if (state.previewTab !== 'paper') {
    state.previewTab = 'paper';
    renderPreview();
  }
  const items = $('preview-paper').querySelectorAll('.sheet-item');
  const item = items[Math.max(0, Math.min(index, items.length - 1))];
  if (!item) return;
  // Glide to a neighbouring sheet; jump straight to a far one. (Off-screen
  // sheets are only estimated in size, so a long smooth scroll would aim at a
  // moving target. The ring below shows where you landed.)
  const far = Math.abs(index - state.currentSheet) > 2;
  state.currentSheet = index;
  renderPager();
  item.scrollIntoView({ behavior: prefersReducedMotion() || far ? 'auto' : 'smooth', block: 'start' });
  item.classList.remove('is-target');
  void item.offsetWidth;
  item.classList.add('is-target');
  setTimeout(() => item.classList.remove('is-target'), 1500);
}

// Which sheet is in view: the last one whose top has passed a line just
// under the floating bar (binary search — sheets are in order).
function trackCurrentSheet() {
  if (!state.parsed || state.previewTab !== 'paper') return;
  const items = $('preview-paper').children;
  if (!items.length) return;
  const line = $('desk-bar').getBoundingClientRect().bottom + 60;
  let lo = 0;
  let hi = items.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].getBoundingClientRect().top <= line) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (found !== state.currentSheet) {
    state.currentSheet = found;
    renderPager();
  }
}

// ---------------------------------------------------------------------------
// Preview: switching views + status

function renderPreview() {
  const has = !!state.parsed;
  const reading = !!state.reading;
  const tab = state.previewTab;
  const view = $('paper-view');
  $('desk').dataset.tab = tab;
  view.hidden = tab !== 'paper';
  $('preview-cases').hidden = tab !== 'cases';
  view.classList.toggle('is-sample', !has && !reading);
  view.classList.toggle('is-reading', reading);
  $('processing').hidden = !reading;
  $('processing-file').textContent = reading ? state.reading : '';
  $('preview-empty').hidden = has || reading;
  $('result').hidden = !has || reading;
  $('dropzone').classList.toggle('is-busy', reading);

  const tabs = $('preview-tabs');
  selectSegment(tabs, $(tab === 'paper' ? 'tab-paper' : 'tab-cases'), 'aria-selected');
  const count = $('tab-cases-count');
  count.hidden = !has;
  if (has) count.textContent = String(state.parsed.cases.length);
  syncSegment(tabs);

  if (tab === 'paper') {
    renderSheets();
    if (has) renderResult();
  } else {
    renderCases();
  }
  state.dealIn = false;
}

function renderGenerateStatus() {
  const status = $('generate-status');
  const ready = !!(state.parsed && state.parsed.cases.length > 0 && state.options.causeListDate);
  $('btn-dl-docx').disabled = !ready;
  $('btn-dl-odt').disabled = !ready;
  const dot = $('status-dot');
  let text;
  if (state.reading) {
    dot.dataset.state = 'busy';
    text = `Reading ${state.reading}…`;
  } else if (!state.parsed) {
    dot.dataset.state = 'empty';
    text = 'No cause list yet';
  } else if (!state.options.causeListDate) {
    dot.dataset.state = 'warn';
    text = 'Pick the date on sheets to download';
  } else {
    dot.dataset.state = 'ready';
    const n = state.parsed.cases.length;
    text = `${plural(n, 'sheet')} ready, dated ${formatDateDots(state.options.causeListDate)}`;
    const matched = cnrMatches();
    if (matched !== null) text += `, CNR No. on ${matched}`;
  }
  status.textContent = text;
  status.title = text;
}

function renderDateHint() {
  const hint = $('date-hint');
  if (state.options.causeListDate) {
    hint.replaceChildren('Prints as ', el('strong', '', formatDateDots(state.options.causeListDate)));
  } else {
    hint.textContent = 'Filled in from the cause list when it is read.';
  }
}

function renderSteps() {
  $('sec-source').dataset.state = state.parsed ? 'done' : 'todo';
  const judgeDone = state.options.judgeName.trim() && state.options.causeListDate;
  $('sec-judge').dataset.state = judgeDone ? 'done' : 'todo';
}

function renderAll() {
  renderDateHint();
  renderCnrSummary();
  renderSteps();
  renderProfiles();
  renderPreview();
  renderGenerateStatus();
}

// Typing re-renders at most once per frame.
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderAll(); });
}

// ---------------------------------------------------------------------------
// Downloads

function confirmDownload(button) {
  clearTimeout(button._doneTimer);
  button.classList.add('is-done');
  button._doneTimer = setTimeout(() => button.classList.remove('is-done'), 1800);
}

function download(bytes, mime, fileName, button) {
  try {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    confirmDownload(button);
    showToast(`Downloaded ${fileName}`);
  } catch (err) {
    showToast(`Download failed: ${err.message}`, 'error');
  }
}

function outputFileName(ext) {
  const date = formatDateDots(state.options.causeListDate);
  return `Order Sheets ${date}.${ext}`;
}

function downloadDocx() {
  try {
    download(generateDocx(currentSheets()),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      outputFileName('docx'), $('btn-dl-docx'));
  } catch (err) {
    showToast(`Could not make the .docx: ${err.message}`, 'error');
  }
}

function downloadOdt() {
  try {
    download(generateOdt(currentSheets()),
      'application/vnd.oasis.opendocument.text',
      outputFileName('odt'), $('btn-dl-odt'));
  } catch (err) {
    showToast(`Could not make the .odt: ${err.message}`, 'error');
  }
}

// ---------------------------------------------------------------------------
// Wiring

function bindText(id, key) {
  const input = $(id);
  input.value = state.options[key];
  input.addEventListener('input', () => {
    state.options[key] = input.value;
    scheduleRender();
  });
}

function bindToggle(id, key) {
  const input = $(id);
  input.checked = state.options[key];
  input.addEventListener('change', () => {
    state.options[key] = input.checked;
    if (id === 'opt-steno') $('steno-initials-field').hidden = !input.checked;
    renderAll();
  });
}

function bindSegmented(containerId) {
  const container = $(containerId);
  const key = container.dataset.opt;
  const buttons = [...container.querySelectorAll('button')];
  selectSegment(container, buttons.find((b) => b.dataset.value === state.options[key]));
  buttons.forEach((btn) => btn.addEventListener('click', () => {
    state.options[key] = btn.dataset.value;
    selectSegment(container, btn);
    renderAll();
  }));
  initSegment(container);
}

function bindDropzone(zone, input, onFile) {
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('is-dragover');
    hideDropOverlay();
    onFile(e.dataTransfer.files[0]);
  });
  input.addEventListener('change', () => {
    onFile(input.files[0]);
    input.value = '';
  });
}

// A file dragged anywhere over the window is the cause list (unless it is
// dropped on the CNR zone, which handles its own drop).
let dragDepth = 0;
function hideDropOverlay() {
  dragDepth = 0;
  $('drop-overlay').classList.remove('is-visible');
}
function initWindowDrop() {
  const overlay = $('drop-overlay');
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.classList.add('is-visible');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove('is-visible');
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hideDropOverlay();
    acceptFile(e.dataTransfer.files[0]);
  });
}

// Hovering or focusing a control lights up the lines of the sheet it changes.
function initHighlights() {
  const desk = $('desk');
  const controls = $('workspace');
  let hoverRoles = '';
  let focusRoles = '';
  const rolesOf = (target) => (target && target.closest && target.closest('[data-highlight]')?.dataset.highlight) || '';
  const apply = () => {
    const roles = hoverRoles || focusRoles;
    if (roles) desk.dataset.lit = roles;
    else delete desk.dataset.lit;
  };
  controls.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    hoverRoles = rolesOf(e.target);
    apply();
  });
  controls.addEventListener('pointerleave', () => { hoverRoles = ''; apply(); });
  controls.addEventListener('focusin', (e) => { focusRoles = rolesOf(e.target); apply(); });
  controls.addEventListener('focusout', (e) => {
    if (!controls.contains(e.relatedTarget)) { focusRoles = ''; apply(); }
  });
}

function initDesk() {
  const scroller = $('desk-scroll');
  const desk = $('desk');
  const bar = $('desk-bar');

  let tracking = false;
  const onScroll = () => {
    desk.classList.toggle('is-scrolled', scroller.scrollTop > 4);
    if (tracking) return;
    tracking = true;
    requestAnimationFrame(() => { tracking = false; trackCurrentSheet(); });
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });

  // The translucent bar floats over the sheets; content and sticky headings
  // need its real height, which changes as the bar wraps on narrow screens.
  const measure = () => {
    const pageScrolls = getComputedStyle(scroller).overflowY === 'visible';
    const top = bar.offsetHeight + (pageScrolls ? document.querySelector('.appbar').offsetHeight : 0);
    desk.style.setProperty('--bar-h', `${Math.round(top)}px`);
    const cs = getComputedStyle(scroller);
    const content = scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    desk.classList.toggle('is-wide', !pageScrolls && content >= 760);
    sizeSheetEstimate();
  };
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    ro.observe(scroller);
  }
  window.addEventListener('resize', measure);
  measure();

  $('pager-prev').addEventListener('click', () => goToSheet(state.currentSheet - 1));
  $('pager-next').addEventListener('click', () => goToSheet(state.currentSheet + 1));
  $('case-search').addEventListener('input', (e) => {
    state.caseQuery = e.target.value;
    renderCases();
  });
}

function init() {
  initToast();

  const fileInput = $('file-input');
  bindDropzone($('dropzone'), fileInput, acceptFile);
  bindDropzone($('cnr-dropzone'), $('cnr-file-input'), acceptCnrFile);
  $('btn-remove-file').addEventListener('click', removeFile);
  $('btn-replace-file').addEventListener('click', () => fileInput.click());
  $('btn-choose-file').addEventListener('click', () => fileInput.click());
  $('btn-remove-cnr').addEventListener('click', removeCnrFile);

  // Judge & stamp
  bindText('opt-judge-name', 'judgeName');
  bindText('opt-judge-designation', 'judgeDesignation');
  bindText('opt-court-name', 'courtName');
  buildLocations();
  const dateInput = $('opt-date');
  dateInput.value = state.options.causeListDate;
  dateInput.addEventListener('change', () => {
    state.options.causeListDate = dateInput.value;
    renderAll();
  });

  // Formatting
  bindToggle('opt-right-align', 'rightAlignCaseDetails');
  bindToggle('opt-bold-case', 'boldCaseDetails');
  bindToggle('opt-bold-date', 'boldDate');
  bindToggle('opt-bold-stamp', 'boldStamp');
  bindToggle('opt-indices', 'includeIndices');
  bindSegmented('seg-appearance');
  bindSegmented('seg-body');
  bindSegmented('seg-stamp-align');
  bindToggle('opt-steno', 'stenoInitials');
  bindText('opt-steno-text', 'stenoInitialsText');
  $('steno-initials-field').hidden = !state.options.stenoInitials;

  // Desk
  $('btn-dl-docx').addEventListener('click', downloadDocx);
  $('btn-dl-odt').addEventListener('click', downloadOdt);
  $('tab-paper').addEventListener('click', () => { state.previewTab = 'paper'; renderPreview(); });
  $('tab-cases').addEventListener('click', () => { state.previewTab = 'cases'; renderPreview(); });
  initSegment($('preview-tabs'));
  $('pdf-splitter-link').href = PDF_SPLITTER_URL;

  initWindowDrop();
  initHighlights();
  initDesk();
  renderAll();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => document.querySelectorAll('.segmented').forEach(syncSegment));
  }

  // Dev-only worst-case data switch (break-ui): localhost + ?data=…
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('data')) {
    import('./devdata.js').then((m) => m.mountDevData()).catch(() => {});
  }
}

init();
