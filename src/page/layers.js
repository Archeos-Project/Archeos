'use strict';
// The left column: layers, rules and tags

let drawing = false;
let folded = new Set(); // collapsed layers
let filter = ''; // what is searched in the names and patterns of the rules
const picked = new Set(); // required tags; '': rules without a tag
const filtering = () => !!filter || picked.size > 0;
const fits = r =>
  (!picked.size || (picked.has('') ? !r.tags.length : [...picked].every(t => r.tags.includes(t)))) &&
  (!filter ||
    [r.name, r.content, r.output, r.action, r.inside, r.note, ...r.tags].some(
      s => s && s.toLowerCase().includes(filter)
    ));
// Tags of the project and number of rules for each, in alphabetical order
function allTags() {
  const m = new Map();
  for (const r of allRules()) for (const t of r.tags) m.set(t, (m.get(t) || 0) + 1);
  return [...m].sort((a, b) => a[0].localeCompare(b[0], I18n.lang, { numeric: true }));
}
// What is written in a field, with the case already in use in the project
function readTags(s) {
  const used = new Map(allTags().map(([t]) => [t.toLowerCase(), t]));
  return cleanTags(s.split(',')).map(t => used.get(t.toLowerCase()) || t);
}
const tagsOf = r => r.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('');
function renderTags() {
  const box = $('#tags'),
    list = allTags(),
    on = box.contains(document.activeElement) ? document.activeElement.dataset.tag : null,
    top = box.scrollTop;
  box.hidden = !list.length;
  const bare = allRules().filter(r => !r.tags.length).length;
  box.innerHTML = [...list, ...(bare ? [['', bare]] : [])]
    .map(
      ([t, n]) =>
        `<button data-tag="${esc(t)}" aria-pressed="${picked.has(t)}">${t ? esc(t) : tr('No tag')} <span>${nf(n)}</span></button>`
    )
    .join('');
  box.scrollTop = top;
  if (on !== null) {
    const again = [...box.children].find(b => b.dataset.tag === on);
    if (again) again.focus({ preventScroll: true });
  }
  const some = filtering() ? allRules().filter(fits) : [],
    batch = $('#batch');
  batch.hidden = !some.length;
  batch.innerHTML = some.length
    ? `<span class="soft">${tr('{0}: act on all of them', plural(some.length, 'rule'))}</span><div class="row"><button data-batch="tag">${tr('Tag')}</button><button data-batch="on" ${some.some(r => r.off) ? '' : 'disabled'}>${tr('Turn on')}</button><button data-batch="off" ${some.some(r => !r.off) ? '' : 'disabled'}>${tr('Turn off')}</button></div>`
    : '';
}
function pickTag(t, only) {
  if (picked.has(t) && !only) picked.delete(t);
  else {
    if (only || !t) picked.clear();
    else picked.delete('');
    picked.add(t);
  }
  renderLayers();
  $('#layers').scrollTop = 0;
}
$('#tags').onclick = e => {
  const b = e.target.closest('[data-tag]');
  if (b) pickTag(b.dataset.tag);
};
$('#batch').onclick = e => {
  const act = e.target.dataset.batch,
    ids = new Set(
      allRules()
        .filter(fits)
        .map(r => r.id)
    );
  if (!act || !ids.size) return;
  if (act === 'tag') {
    $('#tag-title').textContent = tr('Tag {0}', plural(ids.size, 'rule'));
    $('#tag-list').innerHTML = allTags()
      .map(([t]) => `<option value="${esc(t)}"></option>`)
      .join('');
    $('#tag-input').value = '';
    $('#tag-dialog').showModal();
    $('#tag-input').focus();
    return;
  }
  const off = act === 'off',
    n = allRules().filter(r => ids.has(r.id) && r.off !== off).length;
  if (edit && ids.has(edit.id)) edit.draft.off = off;
  change(() => {
    for (const r of allRules()) if (ids.has(r.id)) r.off = off;
  });
  toast(
    off
      ? tr('{0}. Undo turns them back on.', plural(n, 'rule turned off', 'rules turned off'))
      : tr('{0}. Undo turns them off again.', plural(n, 'rule turned on', 'rules turned on'))
  );
};
function tagAll(add) {
  const tags = readTags($('#tag-input').value),
    ids = new Set(
      allRules()
        .filter(fits)
        .map(r => r.id)
    ),
    low = new Set(tags.map(t => t.toLowerCase()));
  if (!tags.length) return $('#tag-input').focus();
  const next = r => (add ? cleanTags([...r.tags, ...tags]) : r.tags.filter(t => !low.has(t.toLowerCase())));
  const n = allRules().filter(r => ids.has(r.id) && next(r).join() !== r.tags.join()).length;
  $('#tag-dialog').close();
  // A tag changes nothing in the reading: nothing is calculated again
  if (n)
    change(() => {
      for (const r of allRules()) if (ids.has(r.id)) r.tags = next(r);
    }, true);
  // The rule open on the right follows, otherwise saving it would undo what was just done
  if (edit && ids.has(edit.id)) {
    edit.draft.tags = next(edit.draft);
    $('#r-tags').value = edit.draft.tags.join(', ');
    offerTags();
  }
  toast(plural(n, 'rule changed', 'rules changed') + '.');
}
$('#tag-dialog form').onsubmit = e => {
  e.preventDefault();
  tagAll(true);
};
$('#tag-drop').onclick = () => tagAll(false);
$('#tag-close').onclick = () => $('#tag-dialog').close();
function renderLayers() {
  const box = $('#layers'),
    on = document.activeElement,
    typed =
      box.contains(on) && on.dataset.act === 'resume'
        ? { v: on.value, a: on.selectionStart, b: on.selectionEnd }
        : null,
    keep =
      box.contains(on) && on.dataset.act
        ? `[data-act="${on.dataset.act}"]${on.dataset.k ? `[data-k="${on.dataset.k}"]` : ''}${on.dataset.r ? `[data-r="${on.dataset.r}"]` : ''}`
        : '';
  // A tag that no rule carries any more no longer filters
  const used = new Set(allRules().flatMap(r => (r.tags.length ? r.tags : [''])));
  for (const t of picked) if (!used.has(t)) picked.delete(t);
  renderTags();
  const filter = filtering();
  let h = `<div class="layer ${view === 0 ? 'current' : ''}"><button class="head" data-act="view" data-k="0"><b>${tr('Layer 0')}</b><span>${tr('raw symbols')}</span></button></div>`;
  project.layers.forEach((L, j) => {
    const k = j + 1,
      c = info.layers[k];
    const found = filter ? L.rules.filter(fits).length : 0,
      open = filter ? found > 0 : !folded.has(L.id);
    h += `<div class="layer ${view === k ? 'current' : ''}"><div class="top"><button class="icon quiet fold" data-act="fold" data-k="${k}" aria-expanded="${open}" aria-label="${tr('Rules of layer {0}', k)}" ${filter ? 'disabled' : ''}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg></button><button class="head" data-act="view" data-k="${k}"><b>${layerTitle(k)}</b><span>${filter ? tr('{0} of {1}', nf(found), nf(L.rules.length)) : open ? (c ? plural(c.n, 'symbol') : '') : plural(L.rules.length, 'rule')}</span></button></div>`;
    if (!open) {
      h += '</div>';
      return;
    }
    L.rules.forEach((r, i) => {
      if (!fits(r)) return;
      const err = info.errors[r.id],
        mask = !err && !r.off && info.masks && info.masks[r.id],
        over = mask && L.rules.findIndex(x => x.id === mask.by);
      h += `<div class="rule ${r.off ? 'off' : ''} ${edit && edit.id === r.id ? 'editing' : ''}">
        <input type="checkbox" data-act="toggle" data-k="${k}" data-r="${i}" ${r.off ? '' : 'checked'} aria-label="${tr('Apply rule {0}', esc(r.name))}">
        <button class="open" data-act="edit" data-k="${k}" data-r="${i}">${(r.group ? groupChip : chip)(r.name)}<code>${esc(r.content)}</code>${r.inside ? `<span class="scope">${tr(r.each ? 'once per {0}' : 'in {0}', esc(r.inside))}</span>` : ''}${r.before ? `<span class="scope">${tr(r.beforeNot ? 'not after {0}' : 'after {0}', esc(r.before))}</span>` : ''}${r.condition ? `<span class="scope">${tr('if {0}', esc(r.condition))}</span>` : ''}${r.tags.length ? `<span class="tags">${tagsOf(r)}</span>` : ''}</button>
        <div class="meta">${c && !r.off && c.counts[i] !== undefined ? nf(c.counts[i]) : ''}
          <button class="quiet" data-act="up" data-k="${k}" data-r="${i}" ${i ? '' : 'disabled'} aria-label="${tr('Move rule {0} up', esc(r.name))}">↑</button>
          <button class="quiet" data-act="down" data-k="${k}" data-r="${i}" ${i < L.rules.length - 1 ? '' : 'disabled'} aria-label="${tr('Move rule {0} down', esc(r.name))}">↓</button></div>
        ${err ? `<div class="error">${esc(err)}</div>` : ''}${
          mask && over >= 0 && over < i
            ? `<div class="masked">${tr('Never used: {0}, placed higher, fits the same places.', chip(L.rules[over].name))}
          <button class="quiet" data-act="see-mask" data-k="${k}" data-p="${mask.p}">${tr('See at {0}', hexPos(mask.p))}</button><button class="quiet" data-act="before" data-k="${k}" data-r="${i}" data-to="${over}">${tr('Place it before')}</button></div>`
            : ''
        }</div>`;
    });
    if (filter) {
      h += '</div>';
      return;
    }
    h += `<div class="foot"><button class="quiet" data-act="add" data-k="${k}">${tr('Add a rule')}</button>
      <select data-act="order" data-k="${k}" aria-label="${tr('How rules are applied')}"><option value="ordered" ${L.ordered ? 'selected' : ''}>${tr('One after the other')}</option><option value="chain" ${L.chain ? 'selected' : ''}>${tr('In sequence, skipping nothing')}</option><option value="" ${L.ordered || L.longest || L.chain ? '' : 'selected'}>${tr('First rule wins')}</option><option value="longest" ${L.longest ? 'selected' : ''}>${tr('Longest match wins')}</option></select>
      <button class="quiet" data-act="del-layer" data-k="${k}" aria-label="${tr('Delete layer {0}', k)}">✕</button>
      ${
        L.chain
          ? `<div class="chain"><label for="l-inside-${k}">${tr('Read')}</label><select id="l-inside-${k}" data-act="inside" data-k="${k}">${option('', tr('The whole file'), L.inside)}${[...new Set([...visibleNames(k, true, 0), L.inside].filter(Boolean))].map(g => option(g, tr('Only in {0}', g), L.inside)).join('')}</select>
        ${info.scope && info.scope[k] ? `<p class="error">${esc(info.scope[k])}</p>` : ''}
        <label for="l-resume-${k}">${tr('After a stop, resume after')}</label><input id="l-resume-${k}" class="mono" data-act="resume" data-k="${k}" value="${esc(L.resume)}" placeholder="${tr('Nothing: wait for the next group')}" spellcheck="false" autocomplete="off">
        ${info.resume && info.resume[k] ? `<p class="error">${esc(info.resume[k])}</p>` : ''}
        ${c && c.stops ? `<button data-act="stops" data-k="${k}">${c.stops > 1 ? tr('See the {0} stops', nf(c.stops)) : tr('See the stop')}</button>` : ''}</div>`
          : ''
      }</div></div>`;
  });
  $('#left-bar').hidden = !allRules().length;
  if (!filter)
    h += `<button data-act="add-layer">${tr('Add a layer')}</button>
    <div class="tables"><h2>${tr('Tables')}</h2>${project.tables.map((t, i) => `<button class="table ${tableEdit && tableEdit.id === t.id ? 'editing' : ''}" data-act="table" data-r="${i}"><b class="mono">${esc(t.name)}</b><span>${plural(E.parseTable(t.text).map.size, 'value')}</span></button>`).join('')}
    <button data-act="add-table">${tr('Add a table')}</button></div>
    <div class="tables"><h2>${tr('Reusable pieces')}</h2>${project.pieces.map((t, i) => `<button class="table ${tableEdit && tableEdit.id === t.id ? 'editing' : ''}" data-act="piece" data-r="${i}"><b class="mono">#${esc(t.name)}</b><span class="cut">${esc(t.text)}</span></button>`).join('')}
    <button data-act="add-piece">${tr('Add a piece')}</button></div>
    ${
      project.places.length || auto.total
        ? `<div class="tables"><h2>${tr('Named places')}</h2>${auto.total ? `<p class="soft">${plural(auto.total, 'place named by your rules', 'places named by your rules')}</p>` : ''}<button data-act="places" data-what="names">${tr('Browse the list')}</button>${project.places
            .slice(0, 200)
            .map(
              x =>
                `<button class="table" data-act="goto" data-p="${x.pos}"><b class="cut">${esc(x.name)}</b><span class="mono">${hexPos(x.pos)}</span></button>`
            )
            .join(
              ''
            )}${project.places.length > 200 ? `<p class="soft">${plural(project.places.length - 200, 'other place')}</p>` : ''}</div>`
        : ''
    }
    ${
      project.notes.length
        ? `<div class="tables"><h2>${tr('Comments and bookmarks')}</h2>${project.notes
            .slice(0, 200)
            .map(
              x =>
                `<button class="table" data-act="goto" data-p="${x.pos}"><b class="cut">${x.mark ? STAR() : ''}${esc(noteTitle(x))}</b><span class="mono">${hexPos(x.pos)}</span></button>`
            )
            .join('')}<button data-act="places" data-what="all">${tr('Browse the list')}</button></div>`
        : ''
    }`;
  drawing = true;
  box.innerHTML = h;
  if (keep) {
    const again = box.querySelector(keep);
    if (again) {
      again.focus({ preventScroll: true });
      if (typed) {
        again.value = typed.v;
        again.setSelectionRange(typed.a, typed.b);
      }
    }
  }
  drawing = false;
}

$('#layers').addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b || !current) return;
  const k = +b.dataset.k,
    i = +b.dataset.r,
    act = b.dataset.act;
  if (act === 'goto') goTo(+b.dataset.p);
  else if (act === 'places') openPlaces(b.dataset.what);
  else if (act === 'table') openTable(i);
  else if (act === 'add-table') openTable(null);
  else if (act === 'piece') openPiece(i);
  else if (act === 'add-piece') openPiece(null);
  else if (act === 'stops') openStops(k);
  else if (act === 'see-mask') {
    const p = +b.dataset.p,
      run = () => goTo(p);
    if (view === k && scene && scene.view === k) run();
    else {
      later = { k, run };
      setView(k);
    }
  } else if (act === 'before')
    change(() => {
      const { rules } = layerOf(k);
      rules.splice(+b.dataset.to, 0, ...rules.splice(i, 1));
    });
  else if (act === 'fold') {
    const { id } = layerOf(k);
    if (!folded.delete(id)) folded.add(id);
    renderLayers();
    save(false, 400);
  } else if (act === 'view') setView(k);
  else if (act === 'edit') openRule(k, i);
  else if (act === 'add') openRule(k);
  else if (act === 'add-layer') change(() => project.layers.push(newLayer()));
  else if (act === 'del-layer') {
    if (edit && edit.k >= k) edit = null;
    change(() => project.layers.splice(k - 1, 1));
    toast(tr('Layer {0} deleted. Undo restores it.', k));
  } else if (act === 'up' || act === 'down')
    change(() => {
      const r = layerOf(k).rules,
        j = act === 'up' ? i - 1 : i + 1;
      [r[i], r[j]] = [r[j], r[i]];
    });
});
$('#layers').addEventListener('change', e => {
  const k = +e.target.dataset.k,
    v = e.target.value;
  if (e.target.dataset.act === 'toggle')
    change(() => {
      layerOf(k).rules[+e.target.dataset.r].off = !e.target.checked;
    });
  if (e.target.dataset.act === 'order')
    change(() => {
      const L = layerOf(k);
      L.longest = v === 'longest';
      L.ordered = v === 'ordered';
      L.chain = v === 'chain';
    });
  if (e.target.dataset.act === 'inside')
    change(() => {
      layerOf(k).inside = v;
    });
});
$('#rule-filter').oninput = e => {
  filter = e.target.value.trim().toLowerCase();
  renderLayers();
  $('#layers').scrollTop = 0;
};
// The resume pattern is applied when leaving the field, or with Enter
function saveResume(e) {
  const k = +e.target.dataset.k,
    v = e.target.value.trim();
  if (drawing || e.target.dataset.act !== 'resume' || !layerOf(k) || (layerOf(k).resume || '') === v) return;
  change(() => {
    layerOf(k).resume = v;
  });
}
$('#layers').addEventListener('focusout', saveResume);
$('#layers').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset.act === 'resume') {
    e.preventDefault();
    saveResume(e);
  }
});
