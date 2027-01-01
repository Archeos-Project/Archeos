'use strict';
// Tables, reusable pieces, and splitting a group into fields

/* ---------- Splitting a group into fields ---------- */

function openFields() {
  const r = range(),
    z = r && zonesAround(r.a, r.b).pop(),
    names = [...new Set(zones.map(g => g.name))];
  if (!names.length) return toast(tr('Create a group first: it is what gets split.'));
  if (edit) return toast(tr('Close the open rule first.'));
  tableEdit = null;
  fieldsEdit = { group: z ? z.name : names[0], text: '' };
  $('#side').innerHTML = `<h2>${tr('Split a group into fields')}</h2>
    <p class="soft">${tr('Write one field per line, in order. Each line becomes a simple rule, placed right after the previous one.')}</p>
    <label class="ask"><span>${tr('Group')}</span><select id="d-group">${names.map(n => option(n, n, fieldsEdit.group)).join('')}</select></label>
    <div class="field"><div class="top"><label for="d-text">${tr('Name, size, display')}</label></div>
      <textarea id="d-text" class="mono" rows="14" spellcheck="false" placeholder="${tr('Size 4 number\nData Size bytes')}"></textarea></div>
    <p class="soft">${tr('The size is a number of symbols, or the name of a field that holds it, such as {0} or {1}. Display is optional: {2} or the name of a table; add {3}, or {4} if the high byte comes first.', ...[tr('Size'), tr('Count*8')].map(x => `<code>${x}</code>`), F.shows(), ...['signed', 'big'].map(x => `<code>${term(x)}</code>`))}</p>
    <p id="d-info" role="status"></p><p id="d-error" class="error" role="alert"></p>
    <div class="row actions"><button class="primary" data-side="fields-save">${tr('Create the fields')}</button><button data-side="fields-close">${tr('Close')}</button></div>`;
  fieldsInfo();
  $('#d-text').focus();
}
function fieldsInfo() {
  const p = F.parseFields(
      $('#d-text').value,
      project.tables.map(t => t.name)
    ),
    z = zones.find(g => g.name === $('#d-group').value);
  for (const f of p.fields)
    if (allRules().some(r => r.name === f.name && r.group))
      p.errors.push({ line: 0, message: tr('“{0}” is already the name of a group', f.name) });
  const total = z ? z.b - z.a : 0,
    over = p.size !== null && p.size > total;
  $('#d-info').textContent =
    plural(p.fields.length, 'field') +
    (p.size === null
      ? tr(', of variable size.')
      : tr(', {0} of {1} in the group.', nf(p.size), plural(total, 'symbol'))) +
    (over ? ' ' + tr('The last fields would fall outside it.') : '');
  $('#d-error').textContent = p.errors.length
    ? `${p.errors[0].line ? `${tr('Line {0}:', p.errors[0].line)} ` : ''}${p.errors[0].message}.`
    : '';
  return p;
}
function saveFields() {
  const { fields, errors } = fieldsInfo(),
    group = $('#d-group').value;
  if (errors.length || !fields.length) {
    $('#d-text').focus();
    return;
  }
  const home = findRule(
    (
      allRules()
        .filter(r => r.group && r.name === group)
        .pop() || {}
    ).id
  );
  if (!home) return;
  fieldsEdit = null;
  change(() => {
    const k = roomAfter(home.k);
    // A layer already there, whose rules compete, must not change meaning
    if (k > project.layers.length || !layerOf(k).ordered) project.layers.splice(k - 1, 0, newLayer());
    const own = new Set(fields.map(f => f.name));
    fields.forEach(({ name, form }, i) => {
      const f = { ...form, where: i ? 'after' : 'start', whereName: i ? fields[i - 1].name : '' };
      // A size read from a field of the split is the one of the same group
      if (f.sizeName && own.has(f.sizeName)) f.sizeName = '+' + f.sizeName;
      const rule = normalRule({ name, inside: group, breakAfter: f.show !== 'name', form: f });
      project.colors[name] = project.colors[name] || nextColor(i);
      layerOf(k).rules.push(Object.assign(rule, F.toRule(f, rule).fields));
    });
    view = k;
  });
  toast(tr('{0}. Undo removes them all.', plural(fields.length, 'rule created', 'rules created')));
}

/* ---------- Tables ---------- */

const pieceMap = () => new Map(project.pieces.map(p => [p.name, p.text]));
const full = r => {
  try {
    return E.expandRule(r, pieceMap());
  } catch {
    return r;
  }
};
const tableUses = name =>
  allRules()
    .map(full)
    .filter(
      r =>
        E.renameTable(r.output, name, name + '_') !== r.output ||
        E.renameTable(r.action, name, name + '_') !== (r.action || '') ||
        E.renameTable(r.placeName, name, name + '_') !== (r.placeName || '')
    );

function openTable(index) {
  const t = index == null ? null : project.tables[index];
  let back = tableEdit ? tableEdit.back : null;
  if (edit) {
    readDraft();
    back = edit;
    edit = null;
    hits = null;
  }
  fieldsEdit = null;
  tableEdit = { id: t ? t.id : null, back };
  const uses = t ? tableUses(t.name).length : 0;
  $('#side').innerHTML = `<h2>${t ? tr('Edit table') : tr('New table')}</h2>
    <p class="soft">${tr('A table replaces a number with the text of your choice.')}</p>
    <div class="field"><div class="top"><label for="t-name">${tr('Name')}</label></div><input id="t-name" class="mono" value="${esc(t ? t.name : '')}" spellcheck="false" autocomplete="off"></div>
    <div class="field"><div class="top"><label for="t-text">${tr('Values, one per line')}</label></div>
      <textarea id="t-text" class="mono" rows="14" spellcheck="false" placeholder="${tr('number = text')}">${esc(t ? t.text : '')}</textarea></div>
    <p class="soft">${tr('The number is decimal, or hexadecimal with 0x. “* = text” covers every missing value.')}</p>
    <p id="t-info" role="status"></p>
    <p id="t-error" class="error" role="alert"></p>
    <div class="row actions"><button class="primary" data-side="table-save">${tr('Save table')}</button><button data-side="table-close">${back ? tr('Back to the rule') : tr('Close')}</button>
      ${t ? `<button class="quiet" data-side="table-delete">${tr('Delete')}</button>` : ''}</div>
    ${t ? `<p class="soft">${uses ? tr('Used by {0}', plural(uses, 'rule')) : tr('No rule uses it')}.</p>` : ''}`;
  renderLayers();
  tableInfo();
  showSide();
  $(t ? '#t-text' : '#t-name').focus({ preventScroll: true });
}
// A reusable piece is edited like a table, in the same panel
function openPiece(index) {
  const t = index == null ? null : project.pieces[index];
  let back = tableEdit ? tableEdit.back : null;
  if (edit) {
    readDraft();
    back = edit;
    edit = null;
    hits = null;
  }
  fieldsEdit = null;
  tableEdit = { id: t ? t.id : null, back, piece: true };
  const uses = t
    ? allRules().filter(r => F.usesPiece(r, t.name)).length +
      project.pieces.filter(p => F.usesPiece({ output: p.text }, t.name)).length
    : 0;
  $('#side').innerHTML = `<h2>${t ? tr('Edit piece') : tr('New reusable piece')}</h2>
    <p class="soft">${tr('Write once what several rules repeat, then insert it by name. Editing it here changes it everywhere.')}</p>
    <div class="field"><div class="top"><label for="t-name">${tr('Name')}</label></div><input id="t-name" class="mono" value="${esc(t ? t.name : '')}" spellcheck="false" autocomplete="off"></div>
    <div class="field"><div class="top"><label for="t-text">${tr('What it contains')}</label></div>
      <textarea id="t-text" class="mono" rows="8" spellcheck="false">${esc(t ? t.text : '')}</textarea></div>
    <p id="t-info" role="status"></p>
    <p id="t-error" class="error" role="alert"></p>
    <div class="row actions"><button class="primary" data-side="table-save">${tr('Save piece')}</button><button data-side="table-close">${back ? tr('Back to the rule') : tr('Close')}</button>
      ${t ? `<button class="quiet" data-side="table-delete">${tr('Delete')}</button>` : ''}</div>
    ${t ? `<p class="soft">${uses ? tr('Used in {0}', plural(uses, 'place')) : tr('No rule uses it')}.</p>` : ''}`;
  renderLayers();
  tableInfo();
  showSide();
  $(t ? '#t-text' : '#t-name').focus({ preventScroll: true });
}
function pieceInfo() {
  const typed = $('#t-name').value.trim(),
    name = typed || tr('Name'),
    src = $('#t-text').value,
    old = project.pieces.find(p => p.id === tableEdit.id),
    map = pieceMap();
  let bad = '';
  if (old) map.delete(old.name);
  map.set(name, src);
  try {
    E.insertPieces(src, map, src.includes('{') && !/:\(/.test(src), [name]);
  } catch (e) {
    bad = e.message[0].toUpperCase() + e.message.slice(1) + '.';
  }
  const caps = F.captures(src);
  $('#t-info').innerHTML =
    `${tr('In a pattern, a condition or a translation: {0}. To show the value of a calculation: {1}.', `<code>#${esc(name)}</code>`, `<code>{#${esc(name)}}</code>`)}${caps.length ? ' ' + tr('Rules will be able to read {0}.', caps.map(c => `<code>${esc(c)}</code>`).join(', ')) : ''}`;
  $('#t-error').textContent = bad;
  return !bad;
}
function savePiece() {
  const name = $('#t-name').value.trim(),
    src = $('#t-text').value.trim(),
    { id } = tableEdit;
  const err = (m, at) => {
    $('#t-error').textContent = m;
    $(at).focus();
  };
  if (!E.validTable(name))
    return err(tr('Give a name made of letters, digits or _, not starting with a digit.'), '#t-name');
  if (project.pieces.some(t => t.name === name && t.id !== id))
    return err(tr('Another piece already has this name.'), '#t-name');
  if (!src) return err(tr('Write what this piece contains.'), '#t-text');
  if (!pieceInfo()) {
    $('#t-text').focus();
    return;
  }
  leaveTable();
  change(() => {
    const t = project.pieces.find(x => x.id === id);
    if (!t) {
      project.pieces.push({ id: uid(), name, text: src });
      return;
    }
    const old = t.name;
    t.name = name;
    t.text = src;
    if (old === name) return;
    allRules().forEach(r => F.renamePieceIn(r, old, name));
    if (edit)
      (F.renamePieceIn(edit.draft, old, name),
        edit.form && edit.form.content && (edit.form.content = E.renamePiece(edit.form.content, old, name)));
    for (const p of project.pieces) p.text = E.renamePiece(p.text, old, name);
    for (const l of project.layers) l.resume = E.renamePiece(l.resume, old, name);
    project.run.setup = E.renamePiece(project.run.setup, old, name, true);
  });
  if (edit) renderEditor();
}
function tableInfo() {
  if (tableEdit.piece) return pieceInfo();
  const name = $('#t-name').value.trim() || tr('Name'),
    t = E.parseTable($('#t-text').value),
    e = t.errors;
  $('#t-info').innerHTML =
    `${plural(t.map.size, 'value')}. ${tr('In a translation: {0}', `<code>{${esc(name)}[n]}</code>`)}`;
  $('#t-error').textContent = e.length
    ? tr('Line {0}: {1}.', e[0].line, e[0].message) +
      (e.length > 1 ? ' ' + plural(e.length - 1, 'other line to fix.', 'other lines to fix.') : '')
    : '';
  return !e.length;
}
// Closes the table, and reopens the rule that was being edited if there was one
function leaveTable() {
  if (tableEdit.back) {
    edit = tableEdit.back;
    view = edit.k - 1;
  }
  tableEdit = null;
}
function saveTable() {
  if (tableEdit.piece) return savePiece();
  const name = $('#t-name').value.trim(),
    src = $('#t-text').value,
    { id } = tableEdit;
  const err = (m, at) => {
    $('#t-error').textContent = m;
    $(at).focus();
  };
  if (!E.validTable(name))
    return err(tr('Give a name made of letters, digits or _, not starting with a digit.'), '#t-name');
  if (project.tables.some(t => t.name === name && t.id !== id))
    return err(tr('Another table already has this name.'), '#t-name');
  if (!tableInfo()) {
    $('#t-text').focus();
    return;
  }
  leaveTable();
  change(() => {
    const t = project.tables.find(x => x.id === id);
    if (!t) {
      project.tables.push({ id: uid(), name, text: src });
      return;
    }
    const old = t.name,
      fix = r => {
        r.output = E.renameTable(r.output, old, name);
        r.action = E.renameTable(r.action, old, name);
        r.placeName = E.renameTable(r.placeName, old, name);
        if (r.form && r.form.table === old) r.form.table = name;
      };
    if (old !== name) {
      for (const p of project.pieces) p.text = E.renameTable(p.text, old, name, true);
      project.run.setup = E.renameTable(project.run.setup, old, name);
      allRules().forEach(fix);
      if (edit) {
        edit.draft.output = E.renameTable(edit.draft.output, old, name);
        edit.draft.action = E.renameTable(edit.draft.action, old, name);
        edit.draft.placeName = E.renameTable(edit.draft.placeName, old, name);
        if (edit.form && edit.form.table === old) edit.form.table = name;
      }
    }
    t.name = name;
    t.text = src;
  });
  if (edit) renderEditor();
}
