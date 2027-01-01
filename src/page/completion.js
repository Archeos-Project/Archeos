'use strict';
// Names suggested while typing

/* ---------- Completion ---------- */

const popup = $('#complete');
let offers = null; // { el, from, to, items, sure, cur, moved }
function context() {
  const names = edit
    ? [
        ...visibleNames(edit.k, false, editIndex()).map(name => ({ name, hint: hintOf(name).trim() })),
        ...visibleNames(edit.k, true, editIndex()).map(name => ({ name, hint: tr('group'), group: true }))
      ]
    : [...new Set(allRules().map(r => r.name))].map(name => ({ name, hint: '' }));
  return {
    names,
    captures: edit ? (r => F.captures(r.before, r.content, r.after))(full(edit.draft)) : [],
    pieces: project.pieces.map(p => ({ name: p.name, hint: p.text.replace(/\s+/g, ' ').slice(0, 40) })),
    tables: project.tables.map(t => t.name)
  };
}
const fieldOf = el =>
  el.id === 'search' || (el.dataset && el.dataset.act === 'resume')
    ? 'search'
    : el.id === 'f-content'
      ? 'content'
      : /^r-(content|before|after|condition|output|action|place|placeName)$/.test(el.id)
        ? el.id.slice(2)
        : null;
function offer(el) {
  const field = fieldOf(el),
    found =
      field && el.selectionStart === el.selectionEnd ? F.complete(field, el.value, el.selectionStart, context()) : null;
  if (!found) return closeOffers();
  offers = { el, ...found, cur: 0, moved: false };
  popup.innerHTML = found.items
    .map(
      (x, i) =>
        `<li role="option" id="offer-${i}" data-i="${i}" aria-selected="${!i}">${/^[<+]/.test(x.insert) ? (x.group ? groupChip : chip)(x.label) : `<code>${esc(x.label)}</code>`}<span>${esc(x.hint || '')}</span></li>`
    )
    .join('');
  popup.hidden = false;
  const at = caretBox(el, found.from),
    h = popup.offsetHeight,
    w = popup.offsetWidth;
  popup.style.left = Math.max(4, Math.min(innerWidth - w - 4, at.x)) + 'px';
  popup.style.top = (at.y + 22 + h > innerHeight ? Math.max(4, at.y - h - 2) : at.y + 22) + 'px';
}
// Tells screen readers which choice of a list is highlighted, while the cursor stays in the field
const point = (el, id) =>
  id ? el.setAttribute('aria-activedescendant', id) : el.removeAttribute('aria-activedescendant');
function closeOffers() {
  if (offers) point(offers.el, '');
  offers = null;
  popup.hidden = true;
}
// Position on screen of a character of the field, measured in an invisible copy
function caretBox(el, index) {
  const twin = document.createElement('div'),
    css = getComputedStyle(el),
    box = el.getBoundingClientRect();
  for (const k of ['font', 'padding', 'border', 'boxSizing', 'lineHeight', 'letterSpacing', 'tabSize'])
    twin.style[k] = css[k];
  twin.style.cssText += `;position:fixed;visibility:hidden;left:${box.left}px;top:${box.top}px;width:${box.width}px;white-space:${el.tagName === 'TEXTAREA' ? 'pre-wrap' : 'pre'};overflow-wrap:break-word`;
  twin.textContent = el.value.slice(0, index);
  const probe = document.createElement('span');
  probe.textContent = '​';
  twin.append(probe);
  document.body.append(twin);
  const p = probe.getBoundingClientRect();
  twin.remove();
  return { x: p.left - el.scrollLeft, y: p.top - el.scrollTop };
}
function accept(i) {
  const { el, from, to, items } = offers;
  closeOffers();
  el.focus();
  el.setRangeText(items[i].insert, from, to, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
document.addEventListener('input', e => {
  if (fieldOf(e.target)) offer(e.target);
});
document.addEventListener('focusout', e => {
  if (offers && e.target === offers.el) closeOffers();
});
document.addEventListener(
  'scroll',
  e => {
    if (offers && e.target !== popup) closeOffers();
  },
  true
);
popup.addEventListener('mousedown', e => {
  e.preventDefault();
  const li = e.target.closest('li');
  if (li) accept(+li.dataset.i);
});
document.addEventListener(
  'keydown',
  e => {
    if (e.key === ' ' && e.ctrlKey && fieldOf(e.target)) {
      e.preventDefault();
      offer(e.target);
      return;
    }
    if (!offers || e.target !== offers.el) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      offers.cur = (offers.cur + (e.key === 'ArrowDown' ? 1 : -1) + offers.items.length) % offers.items.length;
      offers.moved = true;
      [...popup.children].forEach((li, i) => li.setAttribute('aria-selected', i === offers.cur));
      point(offers.el, 'offer-' + offers.cur);
      popup.children[offers.cur].scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.ctrlKey && (offers.sure || offers.moved)))
      accept(offers.cur);
    else if (e.key === 'Escape') closeOffers();
    else {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) closeOffers();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  },
  true
);
