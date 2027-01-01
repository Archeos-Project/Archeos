'use strict';
// The open project, its history and its automatic saving, and the exchanges with the calculation thread

const { t: tr, word: term, nf, plural } = I18n;
const E = window.Engine,
  F = window.Forms,
  Disk = window.Store,
  $ = s => document.querySelector(s);
const MAX_SIZE = 256 * 1024 * 1024,
  LINE = 26,
  TALL = 15e6,
  SPARE = 12,
  PAGE = 2000;
const PIGMENTS = [
  '#2f5fc4',
  '#2f8f5b',
  '#c98a1b',
  '#b8402f',
  '#7d4aa8',
  '#1f93a3',
  '#8a6a3f',
  '#c2558a',
  '#6f8f1f',
  '#5a6b86'
];
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const hexPos = n => n.toString(16).toUpperCase();
const uid = () => Math.random().toString(36).slice(2, 10);
const LONG = tr('Selection too long for a literal pattern (2,000 symbols at most). Mark its location instead.');

let current = null; // open project: { id, name, file, size, mode, encoding, created }
let project = { layers: [], colors: {}, tables: [], pieces: [], places: [], notes: [], locals: [] };
let doc = null; // { raw, mode }
let scene = null; // what the calculation thread prepared for the displayed layer
let info = { errors: {}, layers: [] };
let columns = null; // columns of the core
let view = 0,
  mode = 'symbols',
  out = null;
let sel = null; // { a, b }: starts of the first and last selected symbols, in the order of the gesture
let hits = null; // { view, starts, ends, cur }
let edit = null; // { k, id, key, draft, color, form }  form: form of a simple rule, or null
let tested = null; // last answer about the current rule
let tableEdit = null; // { id, name, text, back }
let fieldsEdit = null; // { group, text }
let stopsView = null; // { k, n, now, data }  grouped stops, in the right panel
let study = null; // see study.js: what the study panel shows, or null
let placesView = null; // { what, q, sort, count, now }  list of names, comments and bookmarks, in the right panel
let ahead = []; // places left with "Back", to return to them
let trail = []; // places left by following a link: { p, view, mode }
let undoStack = [],
  redoStack = [];
let zones = [],
  cols = 80,
  charW = 8,
  gutter = 90;

/* ---------- Calculation thread ---------- */

const source = $('#worker-source');
const worker = new Worker(
  source ? URL.createObjectURL(new Blob([source.textContent], { type: 'text/javascript' })) : 'session.js'
);
worker.postMessage({ type: 'lang', lang: I18n.lang });
let seq = 0,
  asked = 0,
  busy = null,
  opening = null;
const waiting = new Map();
function ask(what, more) {
  return new Promise((ok, no) => {
    waiting.set(++asked, { ok, no });
    worker.postMessage({ type: 'ask', id: asked, what, ...more });
  });
}
// Describes the wanted state. Only the last request counts.
function send() {
  if (!doc) return;
  if (scene && mode === 'symbols' && !stream.hidden && leading() !== stream.classList.contains('leads')) measure();
  worker.postMessage({
    type: 'state',
    seq: ++seq,
    file: current.id,
    project: {
      layers: project.layers,
      tables: project.tables,
      pieces: project.pieces,
      places: project.places,
      notes: project.notes,
      locals: project.locals
    },
    view,
    cols,
    top: scene ? topPos() : pendingTop,
    content: $('#show-content').checked,
    chars: $('#show-chars').checked,
    coreHeight: Math.floor($('#core').clientHeight),
    edit: edit && { k: edit.k, id: edit.id, key: edit.key, index: editIndex(), draft: edit.draft }
  });
}
worker.onmessage = ({ data }) => {
  switch (data.type) {
    case 'opened':
      if (opening && opening.id === data.id) opening.done(data);
      break;
    case 'scene':
      if (current && data.file === current.id) setScene(data);
      break;
    case 'told':
      if (current && data.file === current.id && scene) {
        if (mode === 'output')
          loadOutput(turning ? turning.p : out ? out.from : topPos(), turning ? turning.how : undefined);
        else if (mode === 'graph') loadGraph(graphSpot(), charting ? charting.how : 'same');
        if (!edit && !tableEdit && !fieldsEdit) renderInspector();
      }
      break;
    case 'named':
      if (current && data.file === current.id) {
        auto = { pos: data.pos, names: data.pos.length ? data.names.split('\n') : [], total: data.total };
        draw(true);
        if (!edit) renderLayers();
        refreshArrows();
        fillPlaces();
      }
      break;
    case 'info':
      info = data;
      busy = null;
      linksAt = 0;
      refreshRun();
      working('');
      renderLayers();
      renderStatus();
      if (stopsView) loadStops();
      loadStudy();
      loadSheet();
      break;
    case 'masks':
      if (data.seq === info.seq) {
        info.masks = data.masks;
        renderLayers();
      }
      break;
    case 'core':
      if (current && data.file === current.id) {
        E.setNames(data.names);
        columns = data.columns;
        drawCore();
      }
      break;
    case 'links':
      linksAt = data.p;
      loadRefs();
      if (mode === 'graph' && charting) loadGraph(charting.p, charting.how);
      if (data.p === 1) refreshArrows();
      break;
    case 'run':
      if (going && running) {
        running.count = data.count;
        renderRun();
      }
      break;
    case 'busy':
      busy = data;
      working(data.rule);
      renderStatus();
      break;
    case 'checked':
    case 'test':
      onTest(data);
      break;
    case 'answer': {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) w.no(new Error(data.error));
      else w.ok(data.value);
      break;
    }
    case 'crash':
      toast(tr('An internal error stopped the calculation. Your work is saved.'));
      console.error(data.message);
  }
};
worker.onerror = e => {
  toast(tr('The calculation stopped. Your work is saved: reopen Archeos.'));
  console.error(e.message);
};

// Remembers the rule whose calculation takes long: if the page crashes meanwhile, we know which one to set aside
let workingOn = '';
function working(id) {
  id = id || '';
  if (id === workingOn) return;
  workingOn = id;
  try {
    if (id) localStorage.setItem('archeos-working', current.id + ' ' + id);
    else localStorage.removeItem('archeos-working');
  } catch {
    /* storage refused */
  }
}
function fallen() {
  try {
    const v = localStorage.getItem('archeos-working');
    localStorage.removeItem('archeos-working');
    return v ? v.split(' ') : null;
  } catch {
    return null;
  }
}
const guilty = Disk.onDisk ? fallen() : null;

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  // Reopened each time, the message goes in front of a window opened in the meantime
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover();
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      if (t.matches(':popover-open')) t.hidePopover();
    },
    Math.max(5000, msg.length * 70)
  );
}

/* ---------- Automatic saving ---------- */

let dirty = false,
  dirtyHistory = false,
  saving = false,
  saveTimer = 0;
const uiState = () => ({
  view,
  mode,
  top: !scene ? 0 : mode === 'graph' ? graphSpot() : topPos(),
  content: $('#show-content').checked,
  chars: $('#show-chars').checked,
  bench,
  runner,
  lesson: lesson ? lesson.step : -1,
  folded: project.layers.filter(l => folded.has(l.id)).map(l => l.id),
  edit: edit && { k: edit.k, back: edit.back, id: edit.id, draft: edit.draft, color: edit.color, form: edit.form }
});
const stateText = () =>
  JSON.stringify({ format: 'archeos-2', ...current, modified: Date.now(), project, ui: uiState() });
const historyText = () => JSON.stringify({ undo: undoStack, redo: redoStack });
// wait: simple moves are saved after a short pause
function save(history, wait = 0) {
  if (!current) return;
  dirty = true;
  dirtyHistory = dirtyHistory || !!history;
  if (!wait) renderSaved(tr('Saving'));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, wait);
}
async function flush() {
  if (saving || !dirty || !current) return;
  saving = true;
  const { id } = current,
    h = dirtyHistory;
  dirty = dirtyHistory = false;
  try {
    await Disk.save(id, 'state', stateText());
    if (h) await Disk.save(id, 'history', historyText());
    if (!dirty) renderSaved(tr('Saved'));
  } catch (e) {
    console.error(e);
    dirty = true;
    dirtyHistory = dirtyHistory || h;
    renderSaved(tr('Could not save, trying again in 3 s'), true);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 3000);
    saving = false;
    return;
  }
  saving = false;
  if (dirty) flush();
}
function flushNow() {
  // A comment being typed when the window closes is kept too
  if (current && scene) keepName();
  if (!current || !(dirty || saving)) return;
  Disk.saveSync(current.id, 'state', stateText());
  Disk.saveSync(current.id, 'history', historyText());
  dirty = dirtyHistory = false;
}
addEventListener('pagehide', () => {
  flushNow();
  working('');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushNow();
});
function renderSaved(text, bad) {
  const s = $('#saved');
  s.textContent = current ? text : '';
  s.className = bad ? 'error' : '';
}

/* ---------- Project ---------- */

const colorOf = name => (/^#[0-9a-f]{6}$/i.test(project.colors[name]) ? project.colors[name] : '#7a8a8e');
const chip = name => `<span class="chip" style="--c:${colorOf(name)}">${esc(name)}</span>`;
const groupChip = (name, num) =>
  `<span class="chip group" style="--c:${colorOf(name)}">${esc(name)}${num ? ' ' + nf(num) : ''}</span>`;
const allRules = () => project.layers.flatMap(l => l.rules);
const nextColor = (skip = 0) => PIGMENTS[(new Set(allRules().map(r => r.name)).size + skip) % PIGMENTS.length];
const layerTitle = k => tr('Layer {0}', k);
const layerOf = k => project.layers[k - 1];
// In a new layer, each rule sees the previous ones
const newLayer = () => ({ id: uid(), longest: false, ordered: true, chain: false, inside: '', resume: '', rules: [] });
const findRule = id => {
  for (let k = 1; k <= project.layers.length; k++) {
    const i = layerOf(k).rules.findIndex(r => r.id === id);
    if (i >= 0) return { k, i, rule: layerOf(k).rules[i] };
  }
  return null;
};
const clone = v => JSON.parse(JSON.stringify(v));

// named: only names of places or comments change, so there is nothing to calculate again
function change(fn, named) {
  undoStack.push(JSON.stringify(project));
  redoStack = [];
  // The history is saved with the project: it is bounded so that writing stays instantaneous
  let size = 0,
    i = undoStack.length;
  while (i > 0 && undoStack.length - i < 200 && (size += undoStack[i - 1].length) < 3e6) i--;
  undoStack = undoStack.slice(Math.min(i, undoStack.length - 1));
  project = clone(project);
  fn();
  changed(named);
}
function changed(named) {
  view = Math.min(view, project.layers.length);
  if (
    edit &&
    (edit.k > project.layers.length + 1 ||
      (edit.id && !(layerOf(edit.k) && layerOf(edit.k).rules.some(r => r.id === edit.id))))
  ) {
    edit = null;
    hits = null;
  }
  save(true);
  const { places: list, notes, locals } = project;
  if (named) worker.postMessage({ type: 'places', file: current.id, list, notes, locals });
  else send();
  render();
}
function undo() {
  step(undoStack, redoStack);
}
function redo() {
  step(redoStack, undoStack);
}
function step(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(project));
  project = JSON.parse(from.pop());
  project.pieces = project.pieces || [];
  project.places = project.places || [];
  project.notes = project.notes || [];
  project.locals = project.locals || [];
  project.run = project.run || normalSetup();
  // The history may come from a version where rules had neither notes nor tags
  for (const r of allRules()) {
    r.note = r.note || '';
    r.tags = r.tags || [];
    r.tries = r.tries || [];
  }
  tableEdit = null;
  fieldsEdit = null;
  changed();
  // Names and comments change the text without any calculation: nothing else would ask for it again
  retext();
  if (edit) renderEditor();
}

const text = v => (typeof v === 'string' ? v : '');
function normalForm(f) {
  if (!f || typeof f !== 'object') return null;
  const o = {};
  for (const [k, v] of Object.entries(F.EMPTY))
    o[k] = typeof v === 'boolean' ? !!f[k] : typeof f[k] === 'string' ? f[k] : v;
  return o;
}
const MOST_NOTE = 2000; // length of a rule's note
const MOST_TAGS = 20; // tags of a rule
const MOST_TRIES = 12; // hypotheses about a rule
// A tag fits in a few words, without a comma. Two that only differ by case are the same one
function cleanTags(list) {
  const seen = new Map();
  for (const t of Array.isArray(list) ? list : []) {
    const s = text(t)
      .replace(/[\s,]+/g, ' ')
      .trim()
      .slice(0, 40)
      .trim();
    if (s && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  }
  return [...seen.values()].slice(0, MOST_TAGS);
}
// Other translations of a rule, kept to be compared
const cleanTries = list =>
  [...new Set((Array.isArray(list) ? list : []).map(text).filter(Boolean))].slice(0, MOST_TRIES);
const normalRule = (r, id) => ({
  id: id || uid(),
  name: text(r.name),
  content: text(r.content),
  before: text(r.before),
  beforeNot: !!r.beforeNot,
  after: text(r.after),
  afterNot: !!r.afterNot,
  output: text(r.output),
  action: text(r.action),
  place: text(r.place),
  placeName: text(r.placeName),
  note: text(r.note).slice(0, MOST_NOTE),
  tags: cleanTags(r.tags),
  tries: cleanTries(r.tries),
  condition: text(r.condition),
  breakAfter: !!r.breakAfter,
  pageAfter: !!r.pageAfter,
  ends: !!r.ends,
  off: !!r.off,
  group: !!r.group,
  inside: text(r.inside),
  each: !!(r.each && r.inside),
  form: normalForm(r.form)
});
function normalize(data) {
  if (!data || !Array.isArray(data.layers)) throw new Error(tr('This file does not contain Archeos rules.'));
  const colors = {};
  const layers = data.layers.map(l => ({
    id: uid(),
    longest: !!l.longest && !l.ordered && !l.chain,
    ordered: !!l.ordered && !l.chain,
    chain: !!l.chain,
    inside: text(l.inside),
    resume: text(l.resume),
    rules: (Array.isArray(l.rules) ? l.rules : [])
      .filter(r => r && E.validName(text(r.name)))
      .map(r => {
        const c = data.colors && data.colors[r.name];
        if (/^#[0-9a-f]{6}$/i.test(c)) colors[r.name] = c;
        return normalRule(r);
      })
  }));
  const seen = new Set();
  const tables = (Array.isArray(data.tables) ? data.tables : [])
    .filter(t => t && E.validTable(text(t.name)) && !seen.has(t.name) && seen.add(t.name))
    .map(t => ({ id: uid(), name: t.name, text: text(t.text) }));
  const named = new Set();
  const pieces = (Array.isArray(data.pieces) ? data.pieces : [])
    .filter(t => t && E.validTable(text(t.name)) && !named.has(t.name) && named.add(t.name))
    .map(t => ({ id: uid(), name: t.name, text: text(t.text) }));
  const taken = new Set();
  const places = (Array.isArray(data.places) ? data.places : [])
    .map(x => ({ pos: x && x.pos, name: x ? placeName(x.name) : '' }))
    .filter(x => Number.isSafeInteger(x.pos) && x.pos >= 0 && x.name && !taken.has(x.pos) && taken.add(x.pos))
    .sort((a, b) => a.pos - b.pos);
  return {
    layers,
    colors,
    tables,
    pieces,
    places,
    notes: Notes.normalize(data.notes),
    locals: Locals.normalize(data.locals),
    run: normalSetup(data.run)
  };
}
// The name of a place fits on one line, without the signs used to mark links
const placeName = v =>
  text(v)
    .replace(/[\s\uE000-\uE007]+/g, ' ')
    .trim()
    .slice(0, 100);

// Names that rule number index of layer k can use
function visibleNames(k, group, index) {
  const s = new Set(),
    add = r => {
      if (!r.off && !!r.group === group) s.add(r.name);
    };
  for (const l of project.layers.slice(0, k - 1)) l.rules.forEach(add);
  const L = layerOf(k);
  if (L && L.ordered) L.rules.slice(0, index).forEach(add);
  return [...s];
}
function editIndex() {
  const L = layerOf(edit.k),
    i = L ? L.rules.findIndex(r => r.id === edit.id) : 0;
  return i < 0 ? L.rules.length : i;
}
