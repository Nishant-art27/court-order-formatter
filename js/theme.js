// Light / dark theme. Light is the default for everyone; dark is only used
// when a person switches to it, and that choice is remembered in their
// browser. The <head> script in index.html applies it before first paint,
// so there is no flash.

const KEY = 'of.theme';
const root = document.documentElement;
const CANVAS = { light: '#eef1f6', dark: '#0a0f1e' };

function paint(theme) {
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CANVAS[theme]);
  document.querySelectorAll('.theme-toggle').forEach((btn) => {
    btn.setAttribute('aria-checked', String(theme === 'dark'));
    btn.title = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  });
}

// The new theme spreads out in a circle from the switch (a rare, user-started
// moment, so it can take a little longer). Reduced motion: an instant swap.
function setTheme(theme, origin) {
  try { localStorage.setItem(KEY, theme); } catch { /* not remembered */ }
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce || !origin) {
    paint(theme);
    return;
  }
  const { x, y } = origin;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('is-theming');
  const transition = document.startViewTransition(() => paint(theme));
  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 560, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
  transition.finished.finally(() => root.classList.remove('is-theming'));
}

export function initTheme() {
  paint(root.dataset.theme === 'dark' ? 'dark' : 'light');
  document.querySelectorAll('.theme-toggle').forEach((btn) => btn.addEventListener('click', () => {
    const r = btn.getBoundingClientRect();
    setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark', { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }));
}
