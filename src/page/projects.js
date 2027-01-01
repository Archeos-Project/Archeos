'use strict';
// Projects and files: opening, creating, importing, exporting

/* ---------- Projects and files ---------- */

async function showHome() {
  flushNow();
  const list = await Disk.list(),
    day = t => new Date(t).toLocaleString(I18n.format, { dateStyle: 'medium', timeStyle: 'short' });
  $('#home').innerHTML = `<div>${
    list.length
      ? `<h2>${tr('Your projects')}</h2>
    <p class="soft">${tr('Each project keeps its own copy of the studied file and saves itself.')}</p>`
      : `<div class="drop-here"><h2>${tr('Drop a file here')}</h2>
    <p class="soft">${tr('Text, binary or .exe. It is read on this computer, never run or sent anywhere.')}</p>
    <button class="primary" data-home="import">${tr('Import a file')}</button></div>
    <p class="learn">${tr('Never done this before?')} <button data-home="lesson">${tr('Learn with a small file')}</button></p>
    <ol class="first"><li><b>${tr('Select symbols')}</b><span>${tr('Bytes or characters, exactly as they are in the file.')}</span></li>
    <li><b>${tr('Mark them')}</b><span>${tr('A rule replaces them with a character of your own, wherever it recognizes them.')}</span></li>
    <li><b>${tr('Start again above')}</b><span>${tr('The next layer reads your characters, until the translation is readable.')}</span></li></ol>`
  }
    <ul>${list.map(p => `<li><button data-open="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.file)}, ${plural(p.rules, 'rule')}</span><time>${day(p.modified)}</time></button><button class="quiet" data-remove="${p.id}" data-name="${esc(p.name)}" aria-label="${tr('Delete project {0}', esc(p.name))}">${tr('Delete')}</button></li>`).join('')}</ul>
    ${list.length ? `<div class="row"><button class="primary" data-home="import">${tr('Import a file')}</button><button class="quiet" data-home="lesson">${tr('Learn with a small file')}</button>${current ? `<button data-home="close">${tr('Back to the project')}</button>` : ''}</div>` : ''}</div>`;
  $('#home').style.top = document.querySelector('header').offsetHeight + 'px';
  $('#home').hidden = false;
}
$('#home').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.open) {
    if (current && b.dataset.open === current.id) $('#home').hidden = true;
    else openStored(b.dataset.open);
  } else if (b.dataset.home === 'import') $('#file-input').click();
  else if (b.dataset.home === 'lesson') startLesson();
  else if (b.dataset.home === 'close') $('#home').hidden = true;
  else if (b.dataset.remove) {
    const { remove: id, name } = b.dataset,
      box = $('#remove-dialog');
    $('#remove-name').textContent = tr(
      Disk.onDisk
        ? '“{0}”: its rules and its copy of the file will go to the Windows recycle bin.'
        : '“{0}”: its rules and its copy of the file will be permanently erased from this browser.',
      name
    );
    box.returnValue = '';
    box.onclose = async () => {
      if (box.returnValue !== 'ok') return;
      if (current && current.id === id) closeProject();
      try {
        await Disk.remove(id);
      } catch {
        toast(tr('This project could not be deleted.'));
      }
      showHome();
    };
    box.showModal();
  }
});

function closeProject() {
  clearTimeout(saveTimer);
  auto = NO_NAMES;
  working('');
  current = null;
  doc = null;
  scene = null;
  columns = null;
  edit = null;
  tested = null;
  tableEdit = null;
  fieldsEdit = null;
  stopsView = null;
  study = null;
  examples = [];
  rival = null;
  sheet = null;
  placesView = null;
  sel = null;
  hits = null;
  busy = null;
  trail = [];
  ahead = [];
  linksAt = 0;
  bench = normalBench();
  runner = normalRunner();
  running = null;
  going = '';
  fillBench();
  showPanels();
  out = null;
  turning = null;
  graph = null;
  charting = null;
  project = { layers: [], colors: {}, tables: [], pieces: [], places: [], notes: [], locals: [] };
  info = { errors: {}, layers: [] };
  undoStack = [];
  redoStack = [];
  dirty = dirtyHistory = false;
  $('#lines').innerHTML = '';
  $('#output').innerHTML = '';
  $('#graph-world').innerHTML = $('#graph-bar').innerHTML = $('#graph-note').innerHTML = '';
  renderSaved('');
  render();
  drawCore();
}

// Opens a project: the page is ready as soon as the file is read, the layers follow
async function start(meta, bytes, data, history, ui = {}) {
  closeProject();
  current = meta;
  project = data;
  undoStack = history && Array.isArray(history.undo) ? history.undo : [];
  redoStack = history && Array.isArray(history.redo) ? history.redo : [];
  view = Math.min(ui.view || 0, project.layers.length);
  mode = ['output', 'graph', 'table'].includes(ui.mode) ? ui.mode : 'symbols';
  pendingTop = ui.top || 0;
  out = null;
  bench = normalBench(ui.bench);
  runner = normalRunner(ui.runner);
  openLesson(ui.lesson);
  if (runner.open) bench.open = false;
  if (!project.run) project.run = normalSetup();
  fillBench();
  fillRun();
  showPanels();
  folded = new Set(Array.isArray(ui.folded) ? ui.folded : []);
  filter = $('#rule-filter').value = '';
  picked.clear();
  $('#show-content').checked = !!ui.content;
  $('#show-chars').checked = !!ui.chars;
  $('#home').hidden = true;
  const opened = new Promise(done => {
    opening = { id: meta.id, done };
  });
  // In shared memory, the page and the calculation threads read the same copy of the file
  if (E.SHARED && meta.mode === 'bytes' && bytes.length > 1e6) {
    const own = E.alloc(Uint8Array, bytes.length);
    own.set(bytes);
    bytes = own;
  }
  worker.postMessage({ type: 'open', id: meta.id, bytes, mode: meta.mode, encoding: meta.encoding });
  doc = meta.mode === 'bytes' ? E.makeDoc(bytes, 'bytes') : null;
  const { raw } = await opened;
  if (current !== meta) return;
  if (raw) doc = E.makeDoc(raw, 'text');
  // The rule that was being written comes back as it was
  if (
    ui.edit &&
    ui.edit.draft &&
    ui.edit.k <= project.layers.length + 1 &&
    (!ui.edit.id || (layerOf(ui.edit.k) || { rules: [] }).rules.some(r => r.id === ui.edit.id))
  ) {
    edit = {
      ...ui.edit,
      key: ++editKey,
      draft: normalRule(ui.edit.draft, ui.edit.id),
      form: normalForm(ui.edit.form),
      dirty: true
    };
    if (edit.form) applyForm();
  }
  render();
  measure();
  coreHeight = Math.floor($('#core').clientHeight);
  send();
  if (edit) renderEditor();
  renderSaved(tr('Saved'));
}
async function openStored(id) {
  flushNow();
  try {
    const { state: s, history, bytes } = await Disk.load(id);
    const p = normalize(s.project);
    // Identifiers are kept: the current rule and the history refer to them
    p.layers.forEach((l, k) => {
      const src = s.project.layers[k];
      l.id = src.id || l.id;
    });
    const ids = s.project.layers.map(l => l.rules.filter(r => r && E.validName(text(r.name))).map(r => r.id));
    p.layers.forEach((l, k) =>
      l.rules.forEach((r, i) => {
        r.id = ids[k][i] || r.id;
      })
    );
    // The page crashed while calculating this rule: turn it off rather than crash again
    const bad = guilty && guilty[0] === id ? p.layers.flatMap(l => l.rules).find(r => r.id === guilty[1]) : null;
    if (bad) {
      bad.off = true;
      guilty.length = 0;
    }
    await start(
      { id, name: s.name, file: s.file, size: s.size, mode: s.mode, encoding: s.encoding, created: s.created },
      bytes,
      p,
      history,
      s.ui
    );
    if (bad) {
      save();
      toast(
        tr(
          'Archeos stopped while calculating “{0}”. That rule has been turned off: make it more specific before turning it back on.',
          bad.name
        )
      );
    }
  } catch (e) {
    console.error(e);
    toast(tr('This project could not be opened.'));
    if (!current) showHome();
  }
}
async function createProject({ name, bytes, mode: m, encoding }, data, ui) {
  flushNow();
  const meta = {
    name: name.replace(/\.[^.]+$/, '') || name,
    file: name,
    size: bytes.length,
    mode: m,
    encoding,
    created: Date.now()
  };
  const p = data || { layers: [], colors: {}, tables: [], pieces: [], places: [], notes: [], locals: [] };
  meta.id = await Disk.create(
    JSON.stringify({ format: 'archeos-2', ...meta, modified: Date.now(), project: p, ui: ui || {} }),
    bytes
  );
  await start(meta, bytes, p, null, ui);
}

let pending = null;
async function take(blob) {
  if (!blob) return;
  if (/\.archeos\.json$/i.test(blob.name)) return openRules(blob);
  if (!blob.size) return toast(tr('This file is empty.'));
  if (blob.size > MAX_SIZE) return toast(tr('This file is over 256 MB, the limit of Archeos.'));
  try {
    pending = { name: blob.name, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } catch {
    return toast(tr('This file cannot be read. Check that it is not open elsewhere, then try again.'));
  }
  $('#import-name').textContent = tr(
    '{0}, {1}. The project will keep a copy of it.',
    pending.name,
    plural(blob.size, 'byte')
  );
  // "No rules" is always the first choice: nothing is applied without having been requested
  presets = await listPresets();
  const own = allRules().length;
  $('#start-label').hidden = !own && !presets.length;
  $('#start-rules').innerHTML =
    `<option value="">${tr('No rules')}</option>` +
    (own ? `<option value="current">${tr('Those of the open project')}</option>` : '') +
    (presets.length
      ? `<optgroup label="${tr('Your presets')}">${presets.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</optgroup>`
      : '');
  $('#import-dialog').returnValue = '';
  $('#import-dialog').showModal();
}
$('#import-dialog').onclose = async () => {
  const f = pending;
  pending = null;
  if ($('#import-dialog').returnValue !== 'ok' || !f) return;
  try {
    await createProject({ ...f, mode: $('[name=mode]:checked').value, encoding: $('#encoding').value }, startRules());
  } catch (e) {
    console.error(e);
    toast(tr('The project could not be created. Check the free space on the disk.'));
  }
};
const startRules = () => {
  const id = $('#start-rules').value,
    x = presets.find(x => x.id === id);
  return id === 'current' ? { ...clone(project), places: [], notes: [], locals: [] } : x ? normalize(x.data) : null;
};
$('#start-rules').onchange = e => {
  const x = presets.find(x => x.id === e.target.value);
  // Rules written for characters say nothing about bytes, and the other way round
  if (x && x.mode) $(`[name=mode][value=${x.mode}]`).checked = true;
  if (x && x.encoding) $('#encoding').value = x.encoding;
};

async function openRules(blob) {
  // Without an open project, rules apply to nothing: they join the presets
  if (!current) return addPreset(blob);
  try {
    const data = JSON.parse(await blob.text()),
      p = normalize(data),
      mine = project.places,
      held = new Set(mine.map(x => x.pos));
    // Rules saved without a setup do not erase the one of this project
    if (!data.run) p.run = project.run;
    // The name of a place only holds for the file where it was given. Those of the open project are always kept
    p.places = mine
      .concat(data.size === current.size ? p.places.filter(x => !held.has(x.pos)) : [])
      .sort((a, b) => a.pos - b.pos);
    p.notes = Notes.merge(project.notes, data.size === current.size ? p.notes : []);
    p.locals = Locals.merge(project.locals, data.size === current.size ? p.locals : []);
    edit = null;
    tableEdit = null;
    fieldsEdit = null;
    change(() => {
      project = p;
    });
    toast(tr('Rules opened. Undo restores the previous ones.'));
  } catch (e) {
    toast(e instanceof SyntaxError ? tr('This file does not contain Archeos rules.') : e.message);
  }
}
async function exportOutput() {
  toast(tr('Translating'));
  try {
    const at = await Disk.exportFile(current.name + tr('.translation.txt'), await ask('export'));
    if (at) toast(tr('Translation exported.'));
  } catch (e) {
    console.error(e);
    toast(tr('The translation could not be exported.'));
  }
}
