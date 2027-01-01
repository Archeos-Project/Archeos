'use strict';
// Menus, settings and width of the columns

/* ---------- Menus, settings, columns ---------- */

const pref = (key, value) => {
  try {
    if (value === undefined) return localStorage.getItem(key) || '';
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage refused */
  }
  return '';
};

for (const b of document.querySelectorAll('[data-menu]')) {
  const menu = $('#' + b.dataset.menu);
  b.popoverTargetElement = menu;
  menu.addEventListener('beforetoggle', e => {
    b.setAttribute('aria-expanded', e.newState === 'open');
    if (e.newState !== 'open') return;
    const r = b.getBoundingClientRect();
    menu.style.top = r.bottom + 4 + 'px';
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - 340)) + 'px';
  });
  // Once a choice is made, the menu closes; a checkbox leaves it open
  menu.addEventListener('click', e => {
    if (e.target.closest('button')) menu.hidePopover();
  });
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...menu.querySelectorAll('button:not(:disabled), input')].filter(x => x.offsetParent),
      i = list.indexOf(document.activeElement);
    if (list.length) list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
  });
}

const KEYS = () => [
  ['Ctrl+K', tr('Go to a rule, a layer, a place or an action')],
  ['Ctrl+F', tr('Search')],
  ['Ctrl+Z', tr('Undo')],
  ['Ctrl+Y', tr('Redo')],
  [tr('Enter'), tr('Mark the selected content')],
  [tr('Shift+Enter'), tr('Mark its location')],
  [tr('Ctrl+Enter'), tr('Save rule')],
  [tr('Ctrl+Shift+Enter'), tr('Save, then write the next one')],
  [tr('Alt+Enter'), tr('Go where the chosen symbol leads')],
  ['Alt+←', tr('Back')],
  ['Alt+→', tr('Forward')],
  [tr('Ctrl+Space'), tr('Suggest names')],
  [';', tr('Comment the selected symbol')],
  ['N', tr('Name a text in this function')],
  ['Ctrl+B', tr('Add or remove a bookmark')],
  ['F2, Shift+F2', tr('Next or previous bookmark')],
  ['F10, Shift+F10', tr('Run: one step, one step back')],
  ['F8, Shift+F8', tr('Run: continue, go back')],
  ['F9', tr('Run: breakpoint')]
];
function setTheme(v) {
  document.documentElement.style.colorScheme = ['light', 'dark'].includes(v) ? v : '';
  if (Disk.theme) Disk.theme(v);
  drawCore();
}
function openSettings() {
  $('#set-lang').innerHTML = Object.entries(I18n.LANGUAGES)
    .map(([v, name]) => option(v, name, I18n.lang))
    .join('');
  $('#set-theme').value = pref('archeos-theme');
  $('#keys').innerHTML = KEYS()
    .map(([k, say]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(say)}</dd>`)
    .join('');
  $('#version').textContent = VERSION;
  $('#open-folder').hidden = !Disk.openFolder;
  $('#settings').showModal();
}
$('#settings-open').onclick = openSettings;
$('#settings-close').onclick = () => $('#settings').close();
$('#open-folder').onclick = () => Disk.openFolder();
$('#set-theme').onchange = e => {
  pref('archeos-theme', e.target.value);
  setTheme(e.target.value);
};
// Everything is saved continuously: the page reloads in the other language, at the same place
function setLanguage(v) {
  pref('archeos-language', v);
  flushNow();
  location.reload();
}
$('#set-lang').onchange = e => setLanguage(e.target.value);

// Width of the columns: with the mouse, or with the arrow keys once the divider is focused
const WIDTHS = { left: [290, 200, 640], right: [380, 280, 760] };
function setWidth(which, px) {
  const [, least, most] = WIDTHS[which],
    w = Math.round(Math.max(least, Math.min(most, px)));
  document.documentElement.style.setProperty('--' + which, w + 'px');
  const s = $(`[data-split=${which}]`);
  s.setAttribute('aria-valuenow', w);
  s.setAttribute('aria-valuemin', least);
  s.setAttribute('aria-valuemax', most);
  return w;
}
for (const s of document.querySelectorAll('.split')) {
  const which = s.dataset.split,
    sign = which === 'left' ? 1 : -1,
    now = () => +s.getAttribute('aria-valuenow'),
    keep = () => pref('archeos-' + which, String(now()));
  // Without a choice from the person, the width follows that of the window
  const real = () =>
    (which === 'left' ? $('#left') : !$('#side').hidden ? $('#side') : runner.open ? $('#run') : $('#bench'))
      .offsetWidth;
  if (+pref('archeos-' + which)) setWidth(which, +pref('archeos-' + which));
  s.addEventListener('pointerdown', e => {
    e.preventDefault();
    s.setPointerCapture(e.pointerId);
    const from = real(),
      x = e.clientX;
    s.onpointermove = m => setWidth(which, from + sign * (m.clientX - x));
    s.onpointerup = s.onpointercancel = () => {
      s.onpointermove = s.onpointerup = null;
      keep();
    };
  });
  s.addEventListener('dblclick', () => {
    document.documentElement.style.removeProperty('--' + which);
    s.removeAttribute('aria-valuenow');
    pref('archeos-' + which, '');
  });
  s.addEventListener('keydown', e => {
    const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
    if (d && !e.altKey) {
      e.preventDefault();
      setWidth(which, real() + sign * d);
      keep();
    }
  });
}
