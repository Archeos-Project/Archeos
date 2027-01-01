'use strict';
// The right column: what is selected, and its buttons

/* ---------- Selection ---------- */

// The same sequence read in several ways, for the person to choose from
function readings(a, b) {
  const n = b - a,
    rows = [];
  if (doc.mode !== 'bytes' || n > 8) return '';
  const v = m => E.number(doc, a, b, m),
    le = v('le'),
    be = v('be'),
    show = x => `${nf(x)} (${x < 0n ? '-' : ''}0x${(x < 0n ? -x : x).toString(16).toUpperCase()})`;
  rows.push([n > 1 ? tr('Low byte first') : tr('Number'), show(le)]);
  if (n > 1) rows.push([tr('High byte first'), show(be)]);
  if (v('sle') !== le) rows.push([tr('Signed'), nf(v('sle'))]);
  if (n === 4 || n === 8) {
    const d = E.dateText(le);
    if (d !== '?' && !/^[+-]/.test(d)) rows.push([tr('Unix date'), d]);
  }
  return rows.map(([k, x]) => `<dt>${k}</dt><dd class="mono">${esc(x)}</dd>`).join('');
}

// Links of a zone: the one it depends on, and those that depend on it
function linksOf(z) {
  const i = zones.indexOf(z),
    list = zones.filter(x => x.link === i).slice(0, 8);
  if (z.link >= 0) list.unshift(zones[z.link]);
  return list.length
    ? `<dt>${tr('Linked to')}</dt><dd>${list.map(x => `<button class="quiet link" data-side="goto" data-p="${x.a}" title="${tr('Go there')}">${groupChip(x.name, x.num)}</button>`).join(' ')}</dd>`
    : '';
}

let looked = 0;
function renderInspector() {
  const side = $('#side'),
    r = range(),
    id = ++looked,
    on = document.activeElement;
  // A name being typed survives a new drawing of the panel
  const typed =
    on && ['p-name', 'p-note'].includes(on.id) && r && +on.dataset.p === r.a
      ? { id: on.id, v: on.value, a: on.selectionStart, b: on.selectionEnd }
      : null;
  if (!doc || !scene) {
    side.innerHTML = '';
    return;
  }
  $('#study-open').setAttribute('aria-pressed', studying());
  if (study) return renderStudy();
  if (stopsView) return renderStops();
  if (placesView) return renderPlaces();
  if (!r) {
    side.innerHTML = `<h2>${tr('Nothing selected')}</h2><p>${tr('Drag the mouse over symbols, or use Shift and the arrow keys. You can then turn them into a character or a group.')}</p>
      ${zones.length ? `<button data-side="fields">${tr('Split a group into fields')}</button>` : ''}`;
    return;
  }
  const n = countSymbols(r.a, r.b),
    cut = Math.min(r.b, r.a + 256),
    more = r.b > cut ? ' …' : '',
    around = zonesAround(r.a, r.b),
    note = noteAt(r.a) || { pos: r.a, text: '', mark: false };
  side.innerHTML = `<h2>${plural(n, 'symbol selected', 'symbols selected')}</h2>
    <dl><dt>${tr('Position')}</dt><dd class="mono">${tr('{0} to {1}', hexPos(r.a), hexPos(r.b - 1))}</dd>
    ${around
      .slice(-6)
      .map(
        z =>
          `<dt>${tr('Group')}</dt><dd>${tr('{0}, at {1}', groupChip(z.name, z.num), `<span class="mono">+${hexPos(r.a - z.a)}</span>`)}</dd>${z === around[around.length - 1] ? groupNote(z.name) : ''}${linksOf(z)}`
      )
      .join('')}
    <dt>${tr('Length')}</dt><dd>${plural(r.b - r.a, doc.mode === 'bytes' ? 'byte' : 'character')}</dd>
    ${doc.mode === 'bytes' ? `<dt>${tr('Bytes')}</dt><dd class="mono">${esc(E.rawHex(doc, r.a, cut) + more)}</dd>` : ''}
    <dt>${tr('Text')}</dt><dd class="mono">${esc(E.rawText(doc, r.a, cut) + more)}</dd>${readings(r.a, r.b)}</dl>
    <div class="row"><button class="primary" data-side="mark" title="${tr('Enter')}">${tr('Mark this content')}</button><button data-side="place" title="${tr('Shift+Enter')}">${tr('Mark this location')}</button><button data-side="group">${tr('Make it a group')}</button><button data-side="count">${tr('Find its occurrences')}</button><button data-study="example" title="${tr('To see what several sequences have in common')}">${tr('Add to the examples')}</button>
    ${around.length ? `<button data-side="fields">${tr('Split a group into fields')}</button>` : ''}</div>
    <div class="field"><div class="top"><label for="p-name">${tr('Name of this place')}</label></div><input id="p-name" data-p="${r.a}" value="${esc((placeAt(r.a) || { name: '' }).name)}" placeholder="${esc((placeAt(r.a, allPlaces()) || { name: tr('None') }).name)}" spellcheck="false" autocomplete="off"><div id="named"></div></div>
    <div class="field"><div class="top"><label for="p-note">${tr('Comment')}</label><label class="check" title="Ctrl+B"><input type="checkbox" id="p-mark" data-p="${note.pos}" ${note.mark ? 'checked' : ''}> ${tr('Bookmark')}</label></div><textarea id="p-note" data-p="${note.pos}" rows="${Math.min(8, Math.max(2, note.text.split('\n').length))}" maxlength="${Notes.MOST_TEXT}" placeholder="${tr('What you understood here. Shown in the translation.')}" title=";">${esc(note.text)}</textarea></div>
    <div id="locals"></div><div id="refs"></div><div id="linked"></div><div id="origin"></div>`;
  if (typed) {
    const x = $('#' + typed.id);
    x.focus({ preventScroll: true });
    x.value = typed.v;
    x.setSelectionRange(typed.a, typed.b);
  }
  loadLocals();
  loadRefs();
  loadNamed();
  // What the linked zone says, for example the header that gave the place of this content
  const linked = around
    .filter(z => z.link >= 0)
    .map(z => zones[z.link])
    .pop();
  if (linked)
    ask('text', { a: linked.a, b: linked.b }).then(t => {
      if (id === looked && t && $('#linked'))
        $('#linked').innerHTML = `<h3>${groupChip(linked.name, linked.num)}</h3><p class="mono pre">${esc(t)}</p>`;
    });
  if (n === 1 && scene.at(r.a))
    ask('inspect', { p: r.a }).then(d => {
      if (id !== looked || !d || !$('#origin')) return;
      const at = findRule(d.rule);
      $('#origin').innerHTML =
        `<h3>${chip(d.name)}${at ? ` ${tr('created in layer {0}', at.k)}` : ''}</h3><p>${d.kids.map(x => (x.name ? chip(x.name) : `<code>${esc(E.rawLabel(doc, x.v))}</code>`)).join(' ')}${d.more ? ' …' : ''}</p>${at ? noteOf(at.rule) + tagsOf(at.rule) : ''}
      ${d.caps.length ? '<dl>' + d.caps.map(c => `<dt>${esc(c.name)}</dt><dd class="mono">${c.span ? esc(E.rawHex(doc, c.span[0], Math.min(c.span[1], c.span[0] + 64))) : tr('empty')}</dd>`).join('') + '</dl>' : ''}
      <h3>${tr('Translation')}</h3><p class="mono pre">${rich(d.text)}</p>${at ? `<button data-side="rule" data-id="${d.rule}">${tr('Open the rule')}</button>` : ''}`;
    });
}

const side = $('#side');
side.addEventListener('change', e => {
  if (e.target.id === 'p-name') setPlace(+e.target.dataset.p, e.target.value);
  else if (e.target.id === 'p-note') setNote(+e.target.dataset.p, { text: e.target.value });
  else if (e.target.id === 'p-mark') setNote(+e.target.dataset.p, { mark: e.target.checked });
});
side.addEventListener('click', e => {
  const a = e.target.closest('[data-go]');
  if (a) {
    e.preventDefault();
    goTo(+a.dataset.go);
  }
});
side.addEventListener('mousedown', e => {
  if (e.target.dataset.ins) e.preventDefault();
});
side.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.kind !== undefined) {
    readDraft();
    edit.draft.group = !!b.dataset.kind;
    if (edit.form) applyForm();
    send();
    save();
    renderEditor();
    return;
  }
  if (b.dataset.way) {
    if ((b.dataset.way === 'simple') === !!edit.form) return;
    readDraft();
    if (edit.form) edit.form = null;
    else {
      const f = edit.draft.content.trim() ? F.fromRule(edit.draft) : { ...F.EMPTY };
      if (!f) return toast(tr('This pattern says more than the form can describe. It stays an advanced rule.'));
      edit.form = f;
      applyForm();
    }
    send();
    save();
    renderEditor();
    return;
  }
  if (b.dataset.ins) {
    const r = range(),
      t = $('#' + b.dataset.ins);
    if (!r) return toast(tr('Select some symbols first.'));
    if (view !== edit.k - 1) return toast(tr('Select in layer {0}, the one this rule reads.', edit.k - 1));
    if (countSymbols(r.a, r.b) > 2000) return toast(tr('Selection too long (2,000 symbols at most).'));
    t.setRangeText(E.literal(doc, scene, r.a, r.b), t.selectionStart, t.selectionEnd, 'end');
    t.focus();
    draftChanged();
    return;
  }
  switch (b.dataset.side) {
    case 'local':
      openLocal(+b.dataset.p, b.dataset.text || '');
      break;
    case 'measure': {
      const r = range();
      if (!r) return toast(tr('Select some symbols first.'));
      $('#f-size').value = countSymbols(r.a, r.b);
      draftChanged();
      break;
    }
    case 'stops-see': {
      const { key } = b.dataset;
      stopsView.now = key;
      showStops(stopsView.k, { key, n: stopsView.n });
      renderStops();
      break;
    }
    case 'stops-rule':
      openRule(stopsView.k, null, { content: b.dataset.key }, null);
      break;
    case 'stops-all':
      stopsView.now = '';
      showStops(stopsView.k);
      renderStops();
      break;
    case 'stops-close':
      stopsView = null;
      renderInspector();
      break;
    case 'places-go':
      goPlace(+b.dataset.p);
      break;
    case 'places-more':
      placesView.count += SHOWN * 5;
      fillPlaces();
      break;
    case 'places-close':
      placesView = null;
      renderInspector();
      break;
    case 'see':
      if (hits && hits.starts.length) {
        hits.cur = -1;
        goHit(1);
      }
      break;
    case 'fields':
      openFields();
      break;
    case 'tag':
      readDraft();
      $('#r-tags').value = cleanTags([...edit.draft.tags, b.dataset.tag]).join(', ');
      draftChanged();
      $('#r-tags').focus();
      break;
    case 'fields-save':
      saveFields();
      break;
    case 'fields-close':
      fieldsEdit = null;
      render();
      break;
    case 'table-save':
      saveTable();
      break;
    case 'table-close':
      leaveTable();
      send();
      render();
      if (edit) renderEditor();
      break;
    case 'table-delete': {
      const { id, piece } = tableEdit,
        list = piece ? 'pieces' : 'tables';
      leaveTable();
      change(() => {
        project[list] = project[list].filter(t => t.id !== id);
      });
      if (edit) renderEditor();
      toast(piece ? tr('Piece deleted. Undo restores it.') : tr('Table deleted. Undo restores it.'));
      break;
    }
    case 'goto':
      goTo(+b.dataset.p);
      break;
    case 'refs':
      walkRefs();
      break;
    case 'mark':
      mark();
      break;
    case 'place':
      markPlace();
      break;
    case 'group':
      markGroup();
      break;
    case 'count': {
      const r = range();
      if (countSymbols(r.a, r.b) > 2000) toast(tr('Selection too long (2,000 symbols at most).'));
      else searchPattern(E.literal(doc, scene, r.a, r.b));
      break;
    }
    case 'rule': {
      const at = findRule(b.dataset.id);
      if (at) openRule(at.k, at.i);
      break;
    }
    case 'save':
      saveRule();
      break;
    case 'save-next':
      saveRule(true);
      break;
    case 'cancel':
      closeEditor();
      break;
    case 'order': {
      readDraft();
      const { k } = edit;
      change(() => {
        Object.assign(layerOf(k), { ordered: true, longest: false, chain: false });
      });
      break;
    }
    case 'delete': {
      const { k, id } = edit;
      edit = null;
      hits = null;
      tested = null;
      change(() => {
        const L = layerOf(k);
        L.rules = L.rules.filter(r => r.id !== id);
      });
      toast(tr('Rule deleted. Undo restores it.'));
    }
  }
});
side.addEventListener('input', e => {
  if (e.target.id === 's-n' && stopsView) {
    Object.assign(stopsView, { n: +e.target.value, now: '', data: null });
    renderStops();
    $('#s-n').focus();
    loadStops();
    return;
  }
  if (placesView && ['places-q', 'places-sort', 'places-what'].includes(e.target.id)) {
    placesView[e.target.id.slice(7)] = e.target.value;
    placesView.count = SHOWN;
    fillPlaces();
    return;
  }
  if (tableEdit) return void tableInfo();
  if (fieldsEdit) return void fieldsInfo();
  if (!edit) return;
  draftChanged();
  // A choice that changes the following questions redraws the form
  if (e.target.id === 'r-inside' || (['f-where', 'f-what', 'f-show'].includes(e.target.id) && edit.form)) {
    const { id } = e.target;
    renderEditor();
    $('#' + id).focus({ preventScroll: true });
  }
});
side.addEventListener('keydown', e => {
  if (
    placesView &&
    (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
    (e.target.id === 'places-q' || e.target.closest('#places-list'))
  ) {
    const list = [...document.querySelectorAll('#places-list button')],
      next = list[list.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
    e.preventDefault();
    if (next) next.focus();
    else if (e.key === 'ArrowUp') $('#places-q').focus();
    return;
  }
  if (e.key !== 'Enter') return;
  if (e.target.id === 'p-note') {
    if (e.ctrlKey) {
      e.preventDefault();
      e.target.blur();
      if (mode === 'symbols') stream.focus({ preventScroll: true });
    }
    return;
  }
  if (tableEdit) {
    if (e.ctrlKey) {
      e.preventDefault();
      saveTable();
    }
    return;
  }
  if (fieldsEdit) {
    if (e.ctrlKey) {
      e.preventDefault();
      saveFields();
    }
    return;
  }
  if (edit && (e.ctrlKey || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox'))) {
    e.preventDefault();
    saveRule(e.shiftKey && !edit.draft.group);
  }
});
