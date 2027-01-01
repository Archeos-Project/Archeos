'use strict';
// The "Go to" window

/* ---------- Palette ---------- */

let choices = [],
  chosen = 0;
function paletteChoices(q) {
  const t = q.trim().toLocaleLowerCase(),
    list = [],
    add = (label, hint, run, html) => list.push({ label, hint, run, html });
  const p = /^(?:0x|@)?([0-9a-f]+)$/i.exec(t);
  if (p && doc && parseInt(p[1], 16) < size())
    add(tr('Position {0}', p[1].toUpperCase()), tr('go to this place'), () => goTo(parseInt(p[1], 16)));
  project.layers.forEach((L, j) =>
    L.rules.forEach((r, i) =>
      add(r.name, tr('rule, layer {0}', j + 1), () => openRule(j + 1, i), (r.group ? groupChip : chip)(r.name))
    )
  );
  // Thousands of places can have a name: only keep those that match
  let room = t ? 200 : 60;
  for (const part of [project.places, t && auto.pos.length ? allPlaces().filter(x => x.auto) : []])
    for (const x of part) {
      if (!room) break;
      if (t && !x.name.toLowerCase().includes(t)) continue;
      add(x.name, tr('named place, {0}', hexPos(x.pos)), () => goTo(x.pos));
      room--;
    }
  for (const x of project.notes) {
    const title = noteTitle(x);
    if (t && !x.text.toLocaleLowerCase().includes(t) && !title.toLocaleLowerCase().includes(t)) continue;
    add(
      // The line that contains what was typed
      x.text.split('\n').find(l => t && l.toLocaleLowerCase().includes(t)) || title,
      x.text ? tr('comment, {0}', hexPos(x.pos)) : tr('bookmark, {0}', hexPos(x.pos)),
      () => goTo(x.pos)
    );
  }
  if (t)
    for (const x of project.locals)
      if (x.name.toLocaleLowerCase().includes(t) || x.text.toLocaleLowerCase().includes(t))
        add(x.name, tr('{0}, in the function {1}', x.text, nameAt(x.pos)), () => goTo(x.pos));
  for (const [t, n] of allTags())
    add(
      t,
      tr('tag, {0}', plural(n, 'rule')),
      () => {
        if (bench.open) openBench(false);
        if (runner.open) openRun(false);
        pickTag(t, true);
      },
      `<span class="tag">${esc(t)}</span>`
    );
  for (let k = 0; k <= project.layers.length; k++) add(layerTitle(k), tr('show'), () => setView(k));
  project.tables.forEach((x, i) => add(x.name, tr('table'), () => openTable(i)));
  project.pieces.forEach((x, i) => add('#' + x.name, tr('reusable piece'), () => openPiece(i)));
  add(tr('Add a layer'), tr('action'), () => change(() => project.layers.push(newLayer())));
  add(tr('Add a table'), tr('action'), () => openTable(null));
  add(tr('Add a reusable piece'), tr('action'), () => openPiece(null));
  add(tr('Split a group into fields'), tr('action'), openFields);
  add(tr('Import a file'), tr('action'), () => $('#file-input').click());
  add(tr('See all projects'), tr('action'), showHome);
  add(tr('Function graph'), tr('action'), () => openGraph('flow'));
  add(tr('Call graph'), tr('action'), () => openGraph('calls'));
  add(tr('Learn with a small file'), tr('action'), startLesson);
  add(tr('Data of a group'), tr('action'), () => openTableView());
  add(tr('Study'), tr('action'), () => openStudy('symbols'));
  add(tr('Sequences that repeat'), tr('action'), () => openStudy('repeats'));
  add(tr('Left to read'), tr('action'), () => openStudy('unread'));
  add(tr('Compare with another file'), tr('action'), () => openStudy('rival'));
  add(tr('Run'), tr('action'), () => openRun(true));
  add(tr('Named places'), tr('action'), () => openPlaces('names'));
  add(tr('Comments and bookmarks'), tr('action'), () => openPlaces());
  add(tr('Comment the selected symbol'), tr('action'), openNote);
  add(tr('Add or remove a bookmark'), tr('action'), toggleBookmark);
  add(tr('Name a text in this function'), tr('action'), nameLocal);
  add(tr('Presets'), tr('action'), openPresets);
  add(tr('Export the translation'), tr('action'), exportOutput);
  add(tr('Settings'), tr('action'), openSettings);
  const rank = x => {
    const l = x.label.toLocaleLowerCase();
    return !t || l.startsWith(t) ? 0 : l.includes(t) ? 1 : 2;
  };
  return list
    .map(x => [rank(x), x])
    .filter(x => x[0] < 2)
    .sort((a, b) => a[0] - b[0])
    .map(x => x[1])
    .slice(0, 60);
}
function renderPalette() {
  choices = paletteChoices($('#palette-input').value);
  chosen = 0;
  $('#palette-list').innerHTML =
    choices
      .map(
        (x, i) =>
          `<li role="option" id="choice-${i}" data-i="${i}" aria-selected="${!i}">${x.html || esc(x.label)}<span>${esc(x.hint)}</span></li>`
      )
      .join('') || `<li class="soft">${tr('Nothing by that name')}</li>`;
  point($('#palette-input'), choices.length ? 'choice-0' : '');
}
function openPalette() {
  if (!current || $('#palette').open) return;
  $('#palette-input').value = '';
  renderPalette();
  $('#palette').showModal();
}
function choose(i) {
  const x = choices[i];
  $('#palette').close();
  if (x) x.run();
}
$('#palette-input').oninput = renderPalette;
$('#palette-list').onclick = e => {
  const li = e.target.closest('li[data-i]');
  if (li) choose(+li.dataset.i);
};
$('#palette').addEventListener('click', e => {
  if (e.target === $('#palette')) $('#palette').close();
});
$('#palette').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    choose(chosen);
  }
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !choices.length) return;
  e.preventDefault();
  chosen = (chosen + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
  [...$('#palette-list').children].forEach((li, i) => li.setAttribute('aria-selected', i === chosen));
  point($('#palette-input'), 'choice-' + chosen);
  $('#palette-list').children[chosen].scrollIntoView({ block: 'nearest' });
});
