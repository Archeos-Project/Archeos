'use strict';
// Presets, and comparing them with the open project

/* ---------- Presets: rules kept for other files ---------- */

let presets = [];
async function listPresets() {
  let list = [];
  try {
    list = await Disk.presets();
  } catch (e) {
    console.error(e);
    toast(tr('The presets could not be read.'));
  }
  return list
    .map(({ id, text: t }) => {
      try {
        const data = JSON.parse(t);
        return {
          id,
          data,
          name: presetName(data.name) || tr('Untitled'),
          mode: ['bytes', 'text'].includes(data.mode) ? data.mode : '',
          encoding: ['utf-8', 'utf-16le', 'windows-1252'].includes(data.encoding) ? data.encoding : '',
          rules: normalize(data).layers.reduce((n, l) => n + l.rules.length, 0)
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, I18n.lang));
}
const presetName = v => text(v).replace(/\s+/g, ' ').trim().slice(0, 80);
// Neither the names of places and in functions, nor the comments, nor the size: they only hold for the studied file
const presetText = (name, p, mode, encoding) =>
  JSON.stringify(
    {
      format: 'archeos-1',
      name,
      mode,
      encoding,
      layers: p.layers,
      colors: p.colors,
      tables: p.tables,
      pieces: p.pieces,
      run: p.run && p.run.setup.trim() ? p.run : undefined
    },
    null,
    2
  );
async function renderPresets() {
  presets = await listPresets();
  $('#presets-list').innerHTML =
    presets
      .map(
        x => `<li><b>${esc(x.name)}</b><span>${plural(x.rules, 'rule')}${x.mode ? (x.mode === 'bytes' ? tr(', on bytes') : tr(', on characters')) : ''}</span>
    <div class="row">${current ? `<button data-preset="apply" data-id="${x.id}" title="${tr("Replaces the project's rules with these")}">${tr('Apply')}</button><button data-preset="compare" data-id="${x.id}" title="${tr('Shows what differs, and only takes what you choose')}">${tr('Compare')}</button>` : ''}<button class="quiet" data-preset="export" data-id="${x.id}">${tr('Export')}</button><button class="quiet" data-preset="remove" data-id="${x.id}">${tr('Delete')}</button></div></li>`
      )
      .join('') || `<li class="none">${tr('None yet.')}</li>`;
  $('#presets-save').hidden = !current || !allRules().length;
  namePreset();
}
// A name already taken replaces the old preset: the button says so
const samePreset = () => {
  const n = presetName($('#preset-name').value).toLowerCase();
  return presets.find(x => x.name.toLowerCase() === n);
};
function namePreset() {
  const b = $('#presets-save button');
  b.textContent = samePreset() ? tr('Replace') : tr('Keep');
  b.disabled = !presetName($('#preset-name').value);
}
async function openPresets() {
  $('#preset-name').value = '';
  await renderPresets();
  if (!$('#presets').open) $('#presets').showModal();
}
async function addPreset(blob) {
  try {
    const data = JSON.parse(await blob.text()),
      p = normalize(data);
    presets = await listPresets();
    const wanted = presetName(data.name) || presetName(blob.name.replace(/(\.archeos)?\.json$/i, '')) || tr('Untitled');
    let name = wanted;
    for (let i = 2; presets.some(x => x.name.toLowerCase() === name.toLowerCase()); i++) name = `${wanted} (${i})`;
    await Disk.savePreset(null, presetText(name, p, data.mode, data.encoding));
    toast(tr('“{0}” added to the presets. You can choose it when importing a file.', name));
  } catch (e) {
    toast(e instanceof SyntaxError ? tr('This file does not contain Archeos rules.') : e.message);
  }
}
$('#presets-open').onclick = openPresets;
$('#presets-close').onclick = () => $('#presets').close();
$('#preset-name').oninput = namePreset;
$('#presets-save').onsubmit = async e => {
  e.preventDefault();
  const name = presetName($('#preset-name').value),
    old = samePreset();
  if (!name || !current) return;
  try {
    await Disk.savePreset(old ? old.id : null, presetText(name, project, current.mode, current.encoding));
    toast(tr('“{0}” kept.', name));
    $('#preset-name').value = '';
  } catch (x) {
    console.error(x);
    toast(tr('The preset could not be saved.'));
  }
  renderPresets();
};
$('#preset-add').onclick = () => $('#preset-input').click();
$('#preset-input').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) {
    await addPreset(f);
    renderPresets();
  }
};
$('#presets-list').addEventListener('click', async e => {
  const b = e.target.closest('[data-preset]'),
    x = b && presets.find(x => x.id === b.dataset.id);
  if (!x) return;
  if (b.dataset.preset === 'export') {
    if (await Disk.exportFile(x.name + '.archeos.json', JSON.stringify(x.data, null, 2))) toast(tr('Preset exported.'));
    return;
  }
  if (b.dataset.preset === 'compare') return openCompare(x);
  if (b.dataset.preset === 'apply') {
    const p = normalize(x.data);
    p.places = project.places;
    p.notes = project.notes;
    p.locals = project.locals;
    edit = null;
    tableEdit = null;
    fieldsEdit = null;
    change(() => {
      project = p;
    });
    $('#presets').close();
    $('#home').hidden = true;
    toast(tr('“{0}” applied. Undo restores the previous rules.', x.name));
    return;
  }
  // A second click confirms: deletion cannot be undone everywhere
  if (!b.dataset.sure) {
    b.dataset.sure = '1';
    b.textContent = tr('Really delete?');
    return;
  }
  try {
    await Disk.removePreset(x.id);
  } catch (err) {
    console.error(err);
    toast(tr('This preset could not be deleted.'));
  }
  renderPresets();
});

/* ---------- Compare: take what is chosen from a preset, without losing one's own rules ---------- */

let comparing = null; // { plan, name, parts }
const PARTS = () => [
  ['new', tr('Missing from your project'), ''],
  ['note', tr('Notes your rules do not have'), ''],
  ['tags', tr('Tags your rules do not have'), ''],
  ['action', tr('Actions your rules do not have'), ''],
  ['other', tr('Different in your project'), tr('Your version is kept. Check what you want to replace.')]
];
const partOf = x =>
  x.kind === 'tags' || x.kind === 'action'
    ? x.kind
    : x.kind === 'note' && !x.own.note.trim()
      ? 'note'
      : x.kind === 'rule' || (['table', 'piece', 'setup'].includes(x.kind) && !x.own)
        ? 'new'
        : 'other';
const FIELD_NAMES = () => ({
  content: tr('The sequence of symbols'),
  before: tr('Right before'),
  after: tr('Right after'),
  condition: tr('Condition'),
  output: tr('Translation'),
  action: tr('Action'),
  place: tr('Its position'),
  placeName: tr('Its name'),
  inside: tr('Group'),
  resume: tr('Resume after a stop')
});
function openCompare(x) {
  if (edit || tableEdit || fieldsEdit) return toast(tr('Save or close what is open on the right first.'));
  const plan = Compare.compare(project, normalize(x.data)),
    names = FIELD_NAMES();
  const { items, same, extra, far } = plan,
    parts = PARTS()
      .map(([id, title, help]) => ({
        title,
        help,
        list: items.map((x, i) => [x, i]).filter(([x]) => partOf(x) === id)
      }))
      .filter(p => p.list.length);
  comparing = { plan, name: x.name };
  const place = j => (plan.to[j] < 0 ? j : plan.to[j]) + 1;
  const cut = s => esc(s.length > 400 ? s.slice(0, 400) + '…' : s),
    pair = (title, a, b) =>
      `<dt>${title}</dt><dd><del>${cut(a) || tr('empty')}</del><ins>${cut(b) || tr('empty')}</ins></dd>`;
  const text = x => {
    if (x.kind === 'rule')
      return `<code>${cut(x.rule.content)}</code>${x.rule.note ? `<p class="note">${esc(x.rule.note.trim())}</p>` : ''}`;
    if (x.kind === 'tags') return `<div>${tagsOf({ tags: x.add })}</div>`;
    if (x.kind === 'action') return `<code>${cut(x.rule.action)}</code>`;
    if (x.kind === 'setup')
      return x.own ? `<dl>${pair(tr('Content'), x.own, x.theirs.setup)}</dl>` : `<code>${cut(x.theirs.setup)}</code>`;
    if (x.kind === 'note')
      return x.own.note.trim()
        ? `<dl>${pair(tr('Note'), x.own.note, x.rule.note)}</dl>`
        : `<p class="note">${esc(x.rule.note.trim())}</p>`;
    if (x.kind === 'table' || x.kind === 'piece')
      return x.own ? `<dl>${pair(tr('Content'), x.own.text, x.item.text)}</dl>` : `<code>${cut(x.item.text)}</code>`;
    const theirs = x.rule || x.theirs,
      shown = x.fields.filter(f => names[f]);
    return `<dl>${shown.map(f => pair(names[f], x.own[f] || '', theirs[f] || '')).join('')}</dl>${shown.length < x.fields.length ? `<p>${tr('Its options change too.')}</p>` : ''}`;
  };
  const title = x =>
    x.rule
      ? `${(x.rule.group ? groupChip : chip)(x.rule.name)} <span>${layerTitle(place(x.layer))}</span>`
      : x.kind === 'layer'
        ? `<b>${layerTitle(place(x.layer))}</b> <span>${tr('settings')}</span>`
        : x.kind === 'setup'
          ? `<b>${tr('Before the start')}</b> <span>${tr('Run')}</span>`
          : `<b class="mono">${x.kind === 'piece' ? '#' : ''}${esc(x.item.name)}</b> <span>${tr(x.kind === 'piece' ? 'reusable piece' : 'table')}</span>`;
  $('#compare-title').textContent = tr('Compare with “{0}”', x.name);
  $('#compare-sum').textContent = [
    items.length ? '' : tr('There is nothing to take.'),
    far ? tr('These two sets of rules have little in common: nothing is checked in advance.') : '',
    tr('Matching rules: {0}.', nf(same)),
    extra ? tr('Rules only you have, always kept: {0}.', nf(extra)) : ''
  ]
    .filter(Boolean)
    .join(' ');
  $('#compare-list').innerHTML = parts
    .map(
      (
        p,
        j
      ) => `<details ${p.list.length <= 100 || parts.length === 1 ? 'open' : ''}><summary><input type="checkbox" data-part="${j}" aria-label="${tr('Check all: {0}', p.title)}"> <b>${p.title}</b> <span>${nf(p.list.length)}</span></summary>${p.help ? `<p>${p.help}</p>` : ''}
    <ul>${p.list.map(([x, i]) => `<li><input type="checkbox" id="c-${i}" data-item="${i}" ${x.on ? 'checked' : ''}><div><label for="c-${i}">${title(x)}</label>${text(x)}</div></li>`).join('')}</ul></details>`
    )
    .join('');
  countCompare();
  $('#presets').close();
  $('#compare').showModal();
  $('#compare').scrollTop = 0;
}
function countCompare() {
  const n = document.querySelectorAll('#compare [data-item]:checked').length;
  document.querySelectorAll('#compare details').forEach(d => {
    const all = d.querySelectorAll('[data-item]').length,
      on = d.querySelectorAll('[data-item]:checked').length,
      box = d.querySelector('[data-part]');
    box.checked = on === all;
    box.indeterminate = on > 0 && on < all;
  });
  $('#compare-take').disabled = !n;
  $('#compare-take').textContent = n ? tr('Take ({0})', nf(n)) : tr('Pop');
}
$('#compare-list').addEventListener('change', e => {
  if (e.target.dataset.part)
    e.target
      .closest('details')
      .querySelectorAll('[data-item]')
      .forEach(x => {
        x.checked = e.target.checked;
      });
  countCompare();
});
$('#compare-close').onclick = () => $('#compare').close();
$('#compare').addEventListener('close', () => {
  comparing = null;
  $('#compare-list').innerHTML = '';
});
$('#compare-take').onclick = () => {
  const { plan, name } = comparing,
    chosen = [...document.querySelectorAll('#compare [data-item]:checked')].map(x => plan.items[+x.dataset.item]);
  // Before change, which copies the project: the comparison refers to the rules of the current copy
  const merged = Compare.merge(project, plan, chosen, uid);
  change(() => {
    project = merged;
  });
  $('#compare').close();
  $('#home').hidden = true;
  toast(
    tr('{0} from “{1}”. Undo restores the previous state.', plural(chosen.length, 'item taken', 'items taken'), name)
  );
};
