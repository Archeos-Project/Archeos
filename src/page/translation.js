'use strict';
// The translation, one page at a time

// Translation received with its links: each position becomes clickable, each symbol can be selected
function rich(s) {
  let h = '',
    open = false,
    noted = false,
    i = 0;
  for (const m of s.matchAll(
    /\uE000([a-z]?)([0-9A-F]+)\uE001([^\uE000-\uE007]*)\uE002|\uE003([0-9A-F]+)\uE001|[\uE004\uE005]|\uE006([^\uE001]*)\uE001([^\uE007]*)\uE007/g
  )) {
    h += esc(s.slice(i, m.index));
    i = m.index + m[0].length;
    if (m[0] === '\uE004') {
      h += '<i class="remark">';
      noted = true;
    } else if (m[0] === '\uE005') {
      h += '</i>';
      noted = false;
    } else if (m[6]) h += `<b class="local" title="${esc(m[5])}">${esc(m[6])}</b>`;
    else if (m[2])
      h += `<a href="#" data-go="${parseInt(m[2], 16)}"${m[1] ? ` data-kind="${m[1]}"` : ''}>${esc(m[3])}</a>`;
    else {
      h += (open ? '</span>' : '') + `<span data-at="${parseInt(m[4], 16)}">`;
      open = true;
    }
  }
  // A text cut to fit can end inside a comment
  return h + esc(s.slice(i)) + (noted ? '</i>' : '') + (open ? '</span>' : '');
}
function showChosen() {
  document.querySelectorAll('#output .now').forEach(x => x.classList.remove('now'));
  const x = sel && $(`#output [data-at="${Math.min(sel.a, sel.b)}"]`);
  if (x) x.classList.add('now');
  document.querySelectorAll('#output .arrows .now').forEach(g => g.classList.remove('now'));
  if (sel && out && out.arrows)
    for (const [p, to] of out.arrows.out)
      if (p === chosenAt() || to === chosenAt())
        document.querySelectorAll(`#output .arrows [data-go="${to}"]`).forEach(g => g.classList.add('now'));
}
// how: 'back' for the page before p, 'around' for the one that contains p; otherwise the page starts at p
let turning = null; // page requested and not received yet: { p, how }
async function loadOutput(p, how) {
  const mine = (turning = { p, how }),
    r = await ask('translate', { p, how, count: PAGE, links: true });
  // Only the last requested page counts
  if (turning !== mine) return;
  turning = null;
  if (!r || mode !== 'output') return;
  const same = out && out.from === r.from,
    top = same ? $('#output pre').scrollTop : 0,
    focused = document.activeElement === $('#output pre');
  out = r;
  $('#output').innerHTML =
    `<pre tabindex="0" role="group" aria-label="${tr('Translation. Arrow keys to go from one symbol to another.')}">${rich(r.text)}</pre>
    <div class="row"><button data-page="-1" ${r.from ? '' : 'disabled'}>${tr('Previous page')}</button><span>${tr('From {0} to {1}', hexPos(r.from), hexPos(Math.max(r.from, r.to - 1)))}</span>
    <button data-page="1" ${r.to < size() ? '' : 'disabled'}>${tr('Next page')}</button><button data-page="export">${tr('Export everything as text')}</button></div>`;
  outputArrows();
  $('#output pre').scrollTop = top;
  if (focused) $('#output pre').focus({ preventScroll: true });
  showChosen();
  markRun();
  if (how === 'around' && r.at !== r.from) reveal(r.at);
  else if (running && runner.open && !same) reveal(running.at);
}
// The arrow keys in the translation: the symbol before or after, or the start of the line above or below
async function walkOutput(key) {
  const back = key === 'ArrowLeft' || key === 'ArrowUp',
    byLine = key === 'ArrowUp' || key === 'ArrowDown',
    list = () => [...document.querySelectorAll('#output [data-at]')].filter(x => x.textContent.trim());
  let all = list(),
    i = all.findIndex(x => x.classList.contains('now'));
  if (i < 0) {
    // Nothing is selected on this page: start with what is on the screen
    const top = $('#output pre').getBoundingClientRect().top;
    i = all.findIndex(x => x.getBoundingClientRect().bottom > top);
  } else {
    const line = k => Math.round(all[k].getClientRects()[0].top),
      from = line(i),
      d = back ? -1 : 1;
    i += d;
    if (byLine) {
      while (all[i] && line(i) === from) i += d;
      while (back && all[i] && all[i - 1] && line(i - 1) === line(i)) i--;
    }
  }
  if (!all[i]) {
    if (back ? !out.from : out.to >= size()) return;
    await loadOutput(back ? out.from : out.to, back ? 'back' : '');
    all = list();
    i = back ? all.length - 1 : 0;
    if (mode !== 'output' || !all[i]) return;
  }
  const p = snap(+all[i].dataset.at);
  select(p, p);
  showChosen();
  all[i].scrollIntoView({ block: 'nearest' });
}
// Brings a symbol of the page onto the screen, if it is not there already
function reveal(p) {
  const x = $(`#output [data-at="${p}"]`),
    box = $('#output pre').getBoundingClientRect();
  if (!x) return;
  const y = x.getBoundingClientRect();
  if (y.top < box.top || y.bottom > box.bottom) $('#output pre').scrollTop += y.top - box.top - box.height / 3;
}

$('#output').addEventListener('click', e => {
  const go = e.target.closest('[data-go]'),
    at = e.target.closest('[data-at]');
  if (go) {
    e.preventDefault();
    goTo(+go.dataset.go);
    return;
  }
  // A click selects the symbol; a drag keeps the text selected so it can be copied
  if (at && getSelection().isCollapsed) {
    const s = snap(+at.dataset.at);
    select(s, s);
    showChosen();
    return;
  }
  const p = e.target.dataset.page;
  if (p === 'export') exportOutput();
  else if (p) loadOutput(+p > 0 ? out.to : out.from, +p < 0 ? 'back' : '');
});

$('#output').addEventListener('keydown', e => {
  if (!e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.shiftKey || !out || turning) return;
  if (!e.target.matches('pre')) return;
  e.preventDefault();
  walkOutput(e.key);
});
