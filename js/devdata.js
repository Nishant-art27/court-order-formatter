// Dev-only data switch for stress-testing the UI (break-ui). main.js loads
// this only on localhost with ?data=… in the URL, so it never runs for users.
// Fixtures enter through the real file inputs, exactly like an upload.
// Rebuild them with: node tests/make-ui-fixtures.mjs

const BASE = 'samples/';
const STATES = [
  { key: 'demo', label: 'Demo data', file: 'sample-cause-list.docx' },
  { key: 'worst', label: 'Worst case', file: 'fixtures/Cause List - Presiding Officer Labour Court-01, RADC - 13-08-2026 (final, revised).docx', cnr: 'fixtures/cnr-worst.docx' },
  { key: 'one', label: 'One', file: 'fixtures/one-case.docx' },
  { key: 'nostages', label: 'No stages', file: 'fixtures/no-stages.docx' },
  { key: 'many', label: '400 cases', file: 'fixtures/many-cases.docx' },
  { key: 'empty', label: 'Empty' },
];

async function feed(inputId, path) {
  const res = await fetch(BASE + path.split('/').map(encodeURIComponent).join('/'));
  const blob = await res.blob();
  const file = new File([blob], path.split('/').pop(), { type: blob.type });
  const dt = new DataTransfer();
  dt.items.add(file);
  const input = document.getElementById(inputId);
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
}

async function apply(state) {
  const removeCnr = document.getElementById('btn-remove-cnr');
  if (!document.getElementById('cnr-summary').hidden) removeCnr.click();
  if (state.key === 'empty') {
    if (!document.getElementById('file-summary').hidden) document.getElementById('btn-remove-file').click();
    return;
  }
  await feed('file-input', state.file);
  if (state.cnr) await feed('cnr-file-input', state.cnr);
}

export function mountDevData() {
  const bar = document.createElement('div');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Dev data');
  bar.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:999;display:flex;gap:2px;padding:3px;border-radius:10px;background:#e5e5e5;font:12px system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.2)';
  const current = new URLSearchParams(location.search).get('data');
  const paint = (key) => bar.querySelectorAll('button').forEach((b) => {
    const on = b.dataset.key === key;
    b.style.background = on ? '#fff' : 'transparent';
    b.style.boxShadow = on ? '0 1px 2px rgba(0,0,0,.15)' : 'none';
  });
  for (const state of STATES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.key = state.key;
    b.textContent = state.label;
    b.style.cssText = 'border:0;border-radius:7px;padding:5px 10px;cursor:pointer;color:#222;font:inherit';
    b.addEventListener('click', () => {
      const url = new URL(location.href);
      url.searchParams.set('data', state.key);
      history.replaceState(null, '', url);
      paint(state.key);
      apply(state);
    });
    bar.appendChild(b);
  }
  document.body.appendChild(bar);
  const initial = STATES.find((s) => s.key === current) || STATES[0];
  paint(initial.key);
  apply(initial);
}
