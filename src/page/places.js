'use strict';
// Named places, comments and bookmarks: their list, their preview, what leads to them, and going back

/* ---------- Preview of a place ---------- */

let peeking = null,
  peekTimer = 0; // peeking: the hovered element
function hidePeek() {
  clearTimeout(peekTimer);
  peeking = null;
  $('#peek').hidden = true;
}
// Readable text at a position: at least four ordinary characters in a row, of one or two bytes
function readable(p) {
  if (doc.mode !== 'bytes') return '';
  for (const step of [1, 2]) {
    let s = '';
    for (let q = p; q < size() && s.length < 120; q += step) {
      if (doc.raw[q] < 32 || doc.raw[q] > 126 || (step === 2 && doc.raw[q + 1] !== 0)) break;
      s += String.fromCharCode(doc.raw[q]);
    }
    if (s.length > 3) return s;
  }
  return '';
}
function peek(x) {
  hidePeek();
  peeking = x;
  const p = +x.dataset.go;
  peekTimer = setTimeout(async () => {
    const r = await ask('peek', { p }).catch(() => null),
      box = $('#peek');
    if (!r || peeking !== x || !x.isConnected) return;
    const lines = r.text.replace(/^\n+|\s+$/g, '').split('\n'),
      text = r.marked ? '' : readable(p),
      note = noteAt(r.at);
    box.innerHTML = `<b>${esc(nameAt(p))}</b>${note && note.text ? `<p class="note">${esc(note.text)}</p>` : ''}${r.at !== p ? `<p>${tr('Inside a symbol that starts at {0}', hexPos(r.at))}</p>` : ''}${text ? `<p class="mono">"${esc(text)}"</p>` : ''}<pre>${esc(lines.slice(0, 12).join('\n'))}${lines.length > 12 || r.to < size() ? '\n…' : ''}</pre>`;
    box.hidden = false;
    // Below the link, or above if there is no room. An arrow can extend past the screen: start from the mouse then
    const a = x.ownerSVGElement
        ? { left: mouse.x + 12, top: mouse.y - 8, bottom: mouse.y + 8 }
        : x.getBoundingClientRect(),
      b = box.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(a.left, innerWidth - b.width - 8)) + 'px';
    box.style.top = (a.bottom + 6 + b.height < innerHeight ? a.bottom + 6 : Math.max(8, a.top - 6 - b.height)) + 'px';
  }, 250);
}
const mouse = { x: 0, y: 0 };
document.addEventListener(
  'pointermove',
  e => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  },
  { passive: true }
);
document.addEventListener('pointerover', e => {
  const x = e.target.closest && e.target.closest('[data-go]');
  if (x === peeking) return;
  if (x && doc && scene && !dragging) peek(x);
  else hidePeek();
});
for (const type of ['pointerdown', 'keydown', 'wheel'])
  document.addEventListener(type, hidePeek, { capture: true, passive: true });
document.addEventListener('scroll', hidePeek, { capture: true, passive: true });

// First named place from p onwards
function firstPlace(p, places = project.places) {
  let a = 0,
    b = places.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (places[m].pos < p) a = m + 1;
    else b = m;
  }
  return a;
}
const placeAt = (p, places = project.places) => {
  const x = places[firstPlace(p, places)];
  return x && x.pos === p ? x : null;
};
// The places named by the rules, and the same ones with those the person named, which win
const NO_NAMES = { pos: [], names: [], total: 0 };
let auto = NO_NAMES,
  placed = { auto: null, mine: [], list: [] };
function allPlaces() {
  const mine = project.places;
  if (!auto.pos.length) return mine;
  if (
    placed.auto === auto &&
    (placed.mine === mine ||
      (placed.mine.length === mine.length &&
        mine.every((x, i) => x.pos === placed.mine[i].pos && x.name === placed.mine[i].name)))
  )
    return placed.list;
  const held = new Set(mine.map(x => x.pos)),
    list = mine.slice();
  for (let i = 0; i < auto.pos.length; i++)
    if (!held.has(auto.pos[i])) list.push({ pos: auto.pos[i], name: auto.names[i], auto: true });
  placed = { auto, mine, list: list.sort((a, b) => a.pos - b.pos) };
  return placed.list;
}
function zonesFrom(p) {
  let a = 0,
    b = zones.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (zones[m].a < p) a = m + 1;
    else b = m;
  }
  const list = [];
  while (a < zones.length && zones[a].a === p) list.push(zones[a++]);
  return list;
}
// Groups that contain the whole range, from the widest to the narrowest
function zonesAround(a, b) {
  const list = [];
  for (const z of zones) {
    if (z.a > a) break;
    if (b <= z.b) list.push(z);
  }
  return list.sort((p, q) => q.b - q.a - (p.b - p.a));
}

// Lists the places named by the person or by the rules, the comments and the bookmarks
const SHOWN = 200;
const STAR = () => `<i class="star" role="img" aria-label="${tr('Bookmark')}">★</i> `;
// The first line of a comment, or the name of the place it marks
const noteTitle = x => x.text.split('\n')[0] || (placeAt(x.pos, allPlaces()) || { name: '' }).name || tr('Bookmark');
function openPlaces(what = 'all') {
  if (edit || tableEdit || fieldsEdit) return toast(tr('Save or close what is open on the right first.'));
  keepName();
  stopsView = null;
  study = null;
  placesView = { what, q: '', sort: 'pos', count: SHOWN, now: -1 };
  renderInspector();
  showSide();
  $('#places-q').focus();
}
function renderPlaces() {
  $('#side').innerHTML =
    `<div class="head"><h2>${tr('Places')}</h2><button class="quiet" data-side="places-close">${tr('Close')}</button></div>
    <div class="row"><input id="places-q" type="search" value="${esc(placesView.q)}" placeholder="${tr('Filter')}" aria-label="${tr('Filter places by name, comment or position')}" spellcheck="false" autocomplete="off">
      <select id="places-what" aria-label="${tr('What the list shows')}">${option('all', tr('Everything'), placesView.what)}${option('names', tr('Names'), placesView.what)}${option('notes', tr('Comments'), placesView.what)}${option('marks', tr('Bookmarks'), placesView.what)}</select>
      <select id="places-sort" aria-label="${tr('List order')}">${option('pos', tr('By position'), placesView.sort)}${option('name', tr('By name'), placesView.sort)}</select></div>
    <p id="places-count" class="soft" role="status"></p><ul id="places-list" class="refs"></ul>
    <button id="places-more" data-side="places-more" hidden>${tr('Show more')}</button>`;
  fillPlaces();
}
// Names and comments at the same position share a line
function placesOf(what) {
  const names = allPlaces(),
    { notes } = project;
  if (what === 'names' || (what === 'all' && !notes.length)) return names;
  const line = x => {
    const n = placeAt(x.pos, names);
    return { name: '', ...n, ...x };
  };
  if (what !== 'all') return notes.filter(x => (what === 'marks' ? x.mark : x.text)).map(line);
  const held = new Set(notes.map(x => x.pos));
  return names
    .filter(x => !held.has(x.pos))
    .concat(notes.map(line))
    .sort((a, b) => a.pos - b.pos);
}
// Redraws the list alone: the filter keeps the cursor
function fillPlaces() {
  const box = $('#places-list');
  if (!placesView || !box) return;
  const { what, q, sort, count, now } = placesView,
    t = q.trim().toLocaleLowerCase(),
    at = t.replace(/^(0x|@)/, ''),
    every = placesOf(what);
  let list = t
    ? every.filter(
        x =>
          x.name.toLocaleLowerCase().includes(t) ||
          (x.text && x.text.toLocaleLowerCase().includes(t)) ||
          hexPos(x.pos).toLowerCase().startsWith(at)
      )
    : every;
  if (sort === 'name') {
    const c = new Intl.Collator(I18n.lang, { numeric: true });
    list = list.slice().sort((a, b) => c.compare(a.name || a.text, b.name || b.text) || a.pos - b.pos);
  }
  $('#places-count').textContent = !every.length
    ? what === 'names'
      ? tr('No place has a name. Select a symbol to name it, or let an advanced rule do it.')
      : tr('Nothing here yet. Select a symbol to name it, comment it or bookmark it.')
    : t
      ? tr('{0} of {1}', nf(list.length), nf(every.length))
      : plural(every.length, 'place');
  box.innerHTML = list
    .slice(0, count)
    .map(
      x =>
        `<li class="${x.pos === now ? 'now' : ''}"><button class="quiet" data-side="places-go" data-p="${x.pos}" title="${esc([x.name, x.text].filter(Boolean).join('\n'))}"><span>${hexPos(x.pos)}</span><b class="${x.auto || !x.name ? '' : 'own'}">${x.mark ? STAR() : ''}${esc(x.name || noteTitle(x))}</b>${x.name && x.text ? `<em>${esc(x.text.split('\n')[0])}</em>` : ''}</button></li>`
    )
    .join('');
  $('#places-more').hidden = list.length <= count;
}
// The list stays open while it is browsed
function goPlace(p) {
  const v = placesView,
    top = $('#side').scrollTop;
  goTo(p);
  if (!v || edit || tableEdit || fieldsEdit) return;
  placesView = { ...v, now: p };
  renderInspector();
  $('#side').scrollTop = top;
  const b = $(`#places-list [data-p="${p}"]`);
  if (b) b.focus({ preventScroll: true });
}

/* ---------- Places: links, names, origins ---------- */

let linksAt = 0; // progress of the search for links, from 0 to 1
async function loadRefs() {
  const r = range(),
    box = $('#refs');
  if (!r || !box) return;
  const a = r.a,
    d = await ask('refs', { a, b: endOf(a), count: 50 }).catch(() => null),
    now = range();
  if (!d || !now || now.a !== a || !$('#refs')) return;
  $('#refs').innerHTML = d.none
    ? ''
    : `<h3>${tr('What leads here?')}</h3>` +
      (!d.list
        ? `<p>${tr('Searching: {0}%', Math.floor(Math.max(d.p, linksAt) * 100))}</p>`
        : !d.total
          ? `<p>${tr('No displayed position leads here.')}</p>`
          : `<ul class="refs">${d.list.map(x => `<li><button class="quiet" data-side="goto" data-p="${x.p}" title="${tr('Go there')}"><span>${hexPos(x.p)}</span><b>${esc(x.text)}</b></button></li>`).join('')}</ul>
    ${d.total > 1 ? `<div class="row"><button data-side="refs">${tr('Go through the {0}', nf(d.total))}</button></div>` : ''}`);
}
const noteOf = r => (r && r.note.trim() ? `<p class="note">${esc(r.note.trim())}</p>` : '');
function groupNote(name) {
  const s = noteOf(allRules().find(r => r.group && !r.off && r.name === name));
  return s && `<dd class="wide">${s}</dd>`;
}
// Which rule names this place, and from which symbol
async function loadNamed() {
  const r = range();
  if (!r || !$('#named')) return;
  const a = r.a,
    d = await ask('named', { p: a }).catch(() => null),
    now = range(),
    box = $('#named');
  if (!now || now.a !== a || !box) return;
  const at = d && findRule(d.rule);
  if (!at) {
    box.innerHTML = '';
    return;
  }
  const rule = project.layers[at.k - 1].rules[at.i],
    open = `<button class="quiet link" data-side="rule" data-id="${rule.id}" title="${tr('Open the rule')}">${chip(rule.name)}</button>`;
  const from = `<button class="quiet link mono" data-side="goto" data-p="${d.from}" title="${tr('Go there')}">${hexPos(d.from)}</button>`;
  // The symbol that names itself already shows its note further down
  box.innerHTML = `<p class="soft">${placeAt(a) ? tr('You chose this name. Your rules would write {0}.', `<b>${esc(d.name)}</b>`) + ' ' : ''}${d.from === a ? tr('Named by the rule {0}, from its own content.', open) : tr('Named by the rule {0}, from the symbol at {1}.', open, from)}</p>${d.from === a ? '' : noteOf(rule)}`;
}
async function walkRefs() {
  const r = range(),
    at = view,
    d = await ask('refs', { a: r.a, b: endOf(r.a), all: true }).catch(() => null);
  if (!d || !d.starts || view !== at) return;
  remember();
  hits = { view, cur: -1, ...d };
  if (mode !== 'symbols') {
    mode = 'symbols';
    render();
    viewHeight = stream.clientHeight;
  }
  goHit(1);
}
function setPlace(pos, value) {
  const name = placeName(value),
    old = placeAt(pos);
  if (name === (old ? old.name : '')) return;
  retell(() => {
    project.places = project.places
      .filter(x => x.pos !== pos)
      .concat(name ? { pos, name } : [])
      .sort((a, b) => a.pos - b.pos);
  });
  loadNamed();
}
// Asks again for the displayed text, where names and comments are written
function retext() {
  if (mode === 'output' && out) loadOutput(out.from);
  if (mode === 'graph') loadGraph(graphSpot(), 'same');
}
/* Changes names or comments. The panel already shows what was typed there: drawing it again would remove the button
 * the person is clicking when the field loses the focus. */
let holding = false;
function retell(fn) {
  holding = true;
  try {
    change(fn, true);
  } finally {
    holding = false;
  }
  retext();
}

// The comment and bookmark of the symbol that starts at a
const noteAt = a => Notes.within(project.notes, a, endOf(a));
function setNote(pos, what) {
  const old = project.notes.find(x => x.pos === pos) || { text: '', mark: false },
    now = { ...old, ...what };
  if (Notes.clean(now.text) === old.text && now.mark === old.mark) return;
  retell(() => {
    project.notes = Notes.put(project.notes, pos, what);
  });
}
function openNote() {
  if (edit || tableEdit || fieldsEdit) return toast(tr('Save or close what is open on the right first.'));
  if (!range()) return toast(tr('Select some symbols first.'));
  stopsView = null;
  study = null;
  placesView = null;
  renderInspector();
  showSide();
  $('#p-note').focus();
}

/* ---------- Names that belong to a function ---------- */

// The function that contains the selected symbol, with the names given to its texts
async function loadLocals() {
  const r = range(),
    d = await ask('function', { p: r.a }).catch(() => null),
    now = range(),
    box = $('#locals');
  if (!now || now.a !== r.a || !box) return;
  box.innerHTML = d
    ? `<h3>${tr('Names in the function {0}', esc(d.name || hexPos(d.p)))}</h3>
      ${project.locals
        .filter(x => x.pos === d.p)
        .map(
          x =>
            `<button class="table" data-side="local" data-p="${d.p}" data-text="${esc(x.text)}" title="${tr('Change this name')}"><b class="cut">${esc(x.name)}</b><span class="mono">${esc(x.text)}</span></button>`
        )
        .join('')}
      <button data-side="local" data-p="${d.p}" title="N">${tr('Name a text')}</button>`
    : '';
}
let naming = -1; // start of the function whose text is being named
function openLocal(p, text) {
  naming = p;
  $('#local-where').textContent = tr('Function {0}', nameAt(p));
  $('#local-text').value = text;
  const fill = () => {
    const x = project.locals.find(x => x.pos === p && x.text === Locals.clean($('#local-text').value));
    $('#local-name').value = x ? x.name : '';
  };
  fill();
  $('#local-text').onchange = fill;
  $('#local-dialog').showModal();
  $(text ? '#local-name' : '#local-text').select();
}
// Names the text selected in the translation or in the graph, in the function where it is
async function nameLocal() {
  const s = getSelection(),
    from = s.isCollapsed || !s.anchorNode ? null : (s.anchorNode.parentElement || s.anchorNode).closest('[data-at]'),
    r = range(),
    p = from ? +from.dataset.at : r ? r.a : -1;
  if (p < 0) return toast(tr('Select a text of the translation first, for example with a double click.'));
  // A name already given stands for its text
  const old = from && s.anchorNode.parentElement.closest('.local'),
    text = old ? old.title : from ? Locals.clean(String(s)) : '';
  const d = await ask('function', { p }).catch(() => null);
  if (d) openLocal(d.p, text);
  else toast(tr('Your rules do not say in which function this symbol is.'));
}
$('#local-dialog form').onsubmit = e => {
  e.preventDefault();
  const text = Locals.clean($('#local-text').value);
  if (!text) return $('#local-text').focus();
  $('#local-dialog').close();
  const next = Locals.put(project.locals, naming, text, $('#local-name').value);
  if (JSON.stringify(next) === JSON.stringify(project.locals)) return;
  retell(() => {
    project.locals = next;
  });
  if (range()) loadLocals();
};
$('#local-close').onclick = () => $('#local-dialog').close();

function toggleBookmark() {
  const r = range();
  if (!r) return toast(tr('Select some symbols first.'));
  keepName();
  const x = noteAt(r.a) || { pos: r.a, mark: false };
  setNote(x.pos, { mark: !x.mark });
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
}
function nextBookmark(back) {
  const p = snap(standing().p),
    x = Notes.next(project.notes, back ? p : endOf(p) - 1, back);
  if (x) goTo(x.pos);
  else toast(tr('No bookmark yet. Select a symbol, then press Ctrl+B.'));
}
// A name or a comment being typed is kept when moving on to something else
function keepName() {
  const x = document.activeElement;
  if (x && x.id === 'p-name') setPlace(+x.dataset.p, x.value);
  else if (x && x.id === 'p-note') setNote(+x.dataset.p, { text: x.value });
}
// What is being looked at: the selected symbol, otherwise the top of the view
function standing() {
  const r = range();
  return {
    p:
      mode === 'graph'
        ? graphSpot()
        : mode === 'output'
          ? r && out && r.a >= out.from && r.a < out.to
            ? r.a
            : out
              ? out.from
              : 0
          : r
            ? r.a
            : topPos(),
    view,
    mode
  };
}
const sameSpot = (x, y) => x && x.p === y.p && x.view === y.view && x.mode === y.mode;
function remember() {
  if (!scene) return;
  const now = standing();
  if (!sameSpot(trail[trail.length - 1], now)) trail.push(now);
  if (trail.length > 200) trail.shift();
  ahead = [];
  $('#back').disabled = false;
  $('#forward').disabled = true;
}
// Goes to the last place of the list from, and notes in to the one being left
function travel(from, to) {
  const t = scene && from.pop();
  if (!t) return;
  to.push(standing());
  $('#back').disabled = !trail.length;
  $('#forward').disabled = !ahead.length;
  const run = () => {
      if (mode !== t.mode) {
        mode = t.mode;
        render();
      }
      show(t.p);
    },
    k = Math.min(t.view, project.layers.length);
  if (view === k) run();
  else {
    later = { k, run };
    setView(k);
  }
}
const goBack = () => travel(trail, ahead),
  goForward = () => travel(ahead, trail);
// Goes where the selected symbol leads
async function follow() {
  const r = range(),
    at = view;
  if (!r) return;
  const d = await ask('arrows', { a: r.a, b: endOf(r.a) }).catch(() => null),
    now = range();
  if (!d || view !== at || !now || now.a !== r.a) return;
  if (d.out.length) goTo(d.out[0][1]);
  else toast(tr('This symbol displays no position.'));
}
function show(p) {
  const s = snap(p);
  select(s, s);
  // The table shows no position: the place is shown among the symbols
  if (mode === 'table') {
    mode = 'symbols';
    render();
  }
  if (mode === 'graph') {
    if (graph && graph.show === 'flow' && !charting && inBlock(s) >= 0) {
      centerGraph(s);
      paintGraph();
    } else loadGraph(s);
  } else if (mode !== 'output') scrollToPos(s);
  // A place on the displayed page is reached without leaving it
  else if (out && !turning && s >= out.from && s < out.to) {
    showChosen();
    reveal(s);
  } else loadOutput(s, 'around');
}
function goTo(p) {
  if (scene) {
    remember();
    show(p);
  }
}

function select(a, b) {
  keepName();
  sel = { a, b };
  stopsView = null;
  placesView = null;
  draw(true);
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
  followLesson();
}
