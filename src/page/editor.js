'use strict';
// The editor of a rule, simple or advanced

/* ---------- Rule editor ---------- */

const HELP = [
  ['4D 5A', tr('these bytes, in hexadecimal')],
  [tr('"text"'), tr('these characters; \\n \\t \\xHH accepted')],
  ['.', tr('any symbol')],
  ['[00-1F "a"-"z"]', tr('one symbol among these; [^ … ] for the opposite')],
  ['%01xx1000', tr('a byte, bit by bit; x = does not matter')],
  [
    tr('<Name>'),
    tr(
      'a character already created: in a layer below, or higher in the same layer if its rules apply one after the other; <> for any of them. If Name is a group, it is the whole group'
    )
  ],
  [tr('<Name="abc">  <Name=4D 5A>'), tr('this character, only if it contains that')],
  ['a | b   ( … )', tr('one or the other; grouping')],
  ['* + ? {3} {2,5}', tr('repeat; add ? for as few as possible')],
  ['n:( … )', tr('name a piece, to read it later')],
  ['.{n}', tr('repeat as many times as the value of n; {n.be} if the high byte comes first')],
  ['.{n - 4}', tr('repeat according to a calculation')],
  ['=n', tr('the same sequence as n, identical')],
  [
    '^  $  @3C',
    tr(
      'start of the file, end, position 3C (hex); in a rule limited to a group, ^ and $ are the start and end of the group'
    )
  ],
  [tr('#Name'), tr('a reusable piece, inserted in parentheses; they are written in the left column')],
  ['@+3C', tr('position 3C counted from the start of the group')],
  [
    tr('@{0x40 + <Name>}'),
    tr(
      'calculated position; <Name> is here the number held by the first character of that name, and <+Name> by the one in the current group; <Name[3]>, by the third of that name, or 0 if there are not that many'
    )
  ]
];
const ACTION = [
  ['A = {n}', tr('puts the value of n in the cell A. +=, -=, ^=… also work')],
  ['[A + 8].4 = B', tr('writes the 4 low bytes of B at the address A + 8; [A + 8].4 on the right reads them')],
  [tr('push {n}'), tr('puts a value on the stack; pop A takes it back, reserve and free move the top')],
  [tr('go {*.end + n.sle}'), tr('continues at that position; otherwise, the next character follows')],
  [tr('go {n} when Z == 0'), tr('any line can end with a condition: ==, !=, <, >, <=, >=, &&, ||, !')],
  [tr('stop'), tr('the run is over')],
  [tr('stop "why" when A > 9'), tr('the same, and the panel says why')],
  [tr('nothing'), tr('this character has no effect. Without an action, the run waits for you')],
  ['A = ?', tr('puts an unknown value there, different from all the others')],
  [tr('known(A)'), tr('1 if the value is known, otherwise 0; known(A) && A > 9 never waits for an answer')],
  [tr('position(A), address({*.end})'), tr('from an address in memory to a position in the file, and back')],
  [
    'A = float8(B * 2 + root(C))',
    tr(
      'reads cells as numbers with a point of 8 bytes, or 4 with float4. Inside: + - * /, comparisons, root, floor, ceil, trunc, nearest, int(B) for a whole number and bits(B >> 32) for a calculation on bits'
    )
  ],
  ['A = int(float8(B))', tr('the whole part of a number with a point')],
  ['A = 1 ; B = 2', tr('several orders on one line')]
];
const SETUP = [
  ['A = 0x1000', tr('a starting value; all the orders of an action work, except those that move')],
  [tr('part B = A.4 clear'), tr('B is the 4 low bytes of A; writing it sets the others to zero')],
  [
    tr('load 0x400, 0x200, 0x1000'),
    tr(
      'from the position 0x400, 512 bytes of the file are found in memory at the address 0x1000. A fourth number: the total size, completed with zeros'
    )
  ],
  [
    tr('each Name : A = {*}'),
    tr(
      'for each symbol with this name; between braces, the calculations of an action. Fields of the same group, if their rule is higher: {<+Other>}'
    )
  ],
  [
    tr('at Name : A = ? ; stop'),
    tr('what this named place does, instead of its symbol. “at * :” is for all those without an action')
  ]
];
const CALC = [
  ['{n + 1}', tr('the number n plus one; unless specified, n is read as {n.le} for bytes and {n.txt} for characters')],
  [
    tr('{*.end + n.sle :hex}'),
    tr('the position that follows the whole sequence, shifted by n (signed), in hexadecimal')
  ],
  ['{n.le :hex8}', tr('n in hexadecimal, with at least eight digits')],
  [tr('[RBP{n.sle :sign}]'), tr('n with its sign, to add it to what comes before: “+ 40”, “- 8”, or nothing for zero')],
  [tr('{<Name> + 1}'), tr('the number held by the first <Name>; <Name>.be, <Name>.pos… also work')],
  [
    '{n :date}',
    tr(
      'date and time (UTC), if n counts seconds since 1 January 1970; otherwise convert first: {n / 1000 :date} for milliseconds'
    )
  ],
  [
    tr('{*.end + n.sle :place}'),
    tr(
      'a position in the file that can be clicked. If that place has a name, the name is shown instead. Nothing if the calculation is impossible'
    )
  ],
  [
    tr('{*.end + n.sle :call}'),
    tr(
      'the same, saying what is found there: :call, a function that is called; :jump, reading goes on there; :if, it goes on there under a condition; :function, a function starts there. The graph relies on this'
    )
  ],
  [
    tr('{n.le :text}'),
    tr(
      'the text that starts at that position, up to a null byte; :text16 if each character takes two bytes; :text, 8 to read 8 characters'
    )
  ],
  [tr('{Table[n & 7]}'), tr('the text a table gives for this value; tables are created in the left column')],
  [tr('{Table[n] :flags}'), tr('each bit set in n, named by the table: 1 = read, 2 = write, 4 = …')],
  [
    tr('read(*.end, 4)'),
    tr('the number written on 4 bytes at that position in the file; read_be if the high byte comes first')
  ],
  [
    tr('map(n, <Start>, <Size>, <Target>)'),
    tr(
      'converts an address: if n is in the range that starts at the k-th <Start>, over <Size>, it becomes n - <Start> + <Target>. Impossible outside every range'
    )
  ],
  [tr('#Name   {#Name}'), tr('a reusable piece: its text, or the value of the calculation it contains')],
  ['{(n >> 3) & 7}', tr('three bits of n, starting from the fourth')],
  ['+ - * / %', tr('operations on integers; / rounds toward zero')],
  ['& | ^ ~ << >>', tr('bitwise operations')],
  ['0x1F', tr('a number in hexadecimal; without 0x, it is decimal')],
  ['?', tr('shown if the calculation is impossible')]
];
const COND = [
  [tr('<Name> == 0x20B'), tr('the value of the first <Name> is 20B; also !=, <, >, <=, >=')],
  [
    tr('<+Name> == 2'),
    tr('the same, with the first <Name> of the current group or, failing that, of the group it is linked to')
  ],
  [tr('<Name> == "abc"'), tr('its content is exactly this text')],
  ['n > 4', tr('the value of the piece n:( … ) of this rule')],
  [tr('(<Name> & 1) != 0'), tr('a given bit is set')],
  [tr('<Name>.count == 0'), tr('no <Name> exists; .count counts them')],
  ['… && …   … || …   !( … )', tr('and, or, not')]
];
const helpTable = list =>
  `<table>${list.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>`;

let editKey = 0;
function openRule(k, index, preset, form) {
  if (!doc) return;
  if (edit && edit.dirty) {
    toast(tr('Save or close the current rule first.'));
    return;
  }
  tableEdit = null;
  fieldsEdit = null;
  const L = layerOf(k),
    old = index != null && L ? L.rules[index] : null;
  const draft = old ? clone(old) : normalRule({ ...preset });
  edit = {
    k,
    back: edit ? edit.back : view,
    id: old ? old.id : null,
    key: ++editKey,
    draft,
    color: old ? colorOf(old.name) : nextColor(),
    form: old ? old.form : form === undefined ? { ...F.EMPTY } : form,
    dirty: !old && !!preset
  };
  if (edit.form) applyForm();
  tested = null;
  hits = null;
  mode = 'symbols';
  view = k - 1;
  send();
  save();
  render();
  renderEditor();
  showSide();
  $('#r-name').focus({ preventScroll: true });
}

function applyForm() {
  const { fields, errors } = F.toRule(edit.form, edit.draft);
  // An incomplete form is not tried
  Object.assign(edit.draft, fields, Object.keys(errors).length ? { content: '' } : {});
  edit.missing = errors;
}

const option = (v, label, now) => `<option value="${esc(v)}" ${v === now ? 'selected' : ''}>${esc(label)}</option>`;
function nameOptions(now, groups, local) {
  const i = editIndex(),
    chars = visibleNames(edit.k, false, i),
    zonesNames = groups ? visibleNames(edit.k, true, i) : [];
  const list =
    chars.map(n => option(n, n + hintOf(n), now)).join('') +
    zonesNames.map(n => option(n, `${n} (${tr('group')})`, now)).join('');
  // In a repeating group, each instance can read its own field
  const own =
    local && edit.draft.inside
      ? `<optgroup label="${tr('The one in the same {0}', esc(edit.draft.inside))}">${chars.map(n => option('+' + n, n, now)).join('')}</optgroup>`
      : '';
  const lost =
    now && ![...chars, ...zonesNames].includes(now.replace(/^\+/, ''))
      ? option(now, `${now} (${tr('not found')})`, now)
      : '';
  return (
    option('', tr('Choose…'), now) +
    lost +
    (own ? `<optgroup label="${tr('The first in the file')}">${list}</optgroup>${own}` : list)
  );
}
function hintOf(name) {
  const x = tested && tested.names && tested.names.find(n => n.name === name);
  if (!x) return '';
  if (x.s < 0) return ` (${tr('absent')})`;
  return doc.mode === 'bytes' && x.e - x.s <= 8
    ? ` = 0x${E.number(doc, x.s, x.e, 'le').toString(16).toUpperCase()}`
    : ` (${plural(x.e - x.s, 'symbol')})`;
}

function simpleBody() {
  const f = edit.form,
    d = edit.draft,
    whole = d.inside && !d.each ? tr('of the group') : tr('of the file');
  const line = (key, label, hint = '', extra = '') =>
    `<label class="ask"><span>${label}</span><input id="f-${key}" data-f="${key}" class="mono" value="${esc(f[key])}" spellcheck="false" autocomplete="off" placeholder="${esc(hint)}">${extra}<em class="error" data-e="${key}"></em></label>`;
  const names = (key, label, groups, local) =>
    `<label class="ask"><span>${label}</span><select id="f-${key}" data-f="${key}" data-groups="${groups ? 1 : ''}" data-local="${local ? 1 : ''}">${nameOptions(f[key], groups, local)}</select><em class="error" data-e="${key}"></em></label>`;
  const content = `<button class="quiet" data-ins="f-content">${tr('Insert selection')}</button>`;
  const where = {
    any: '',
    start: '',
    after: names('whereName', tr('Which one'), true) + line('skip', tr('Skipping'), tr('0 symbols')),
    pos: line('pos', tr('Position (hex)'), '3C'),
    value: names('whereName', tr('Which one'), false, true) + line('offset', tr('Plus'), '0')
  }[f.where];
  const what = {
    size: line(
      'size',
      tr('Number of symbols'),
      '4',
      `<button class="quiet" data-side="measure">${tr('Size of the selection')}</button>`
    ),
    valueSize:
      names('sizeName', tr('Which one'), false, true) +
      line('factor', tr('Multiplied by'), '1') +
      line('add', tr('Plus'), '0'),
    until: names('until', tr('Which one'), true),
    untilContent: line('content', tr('Content'), '00 00', content),
    end: '',
    content: line('content', tr('Content'), tr('4D 5A or "text"'), content),
    run: line('low', tr('From'), '20') + line('high', tr('To'), '7E') + line('least', tr('At least'), tr('1 symbol'))
  }[f.what];
  return `<fieldset><legend>${tr('Where does the sequence start?')}</legend>
      <select id="f-where" data-f="where" aria-label="${tr('Where the sequence starts')}">${option('any', tr('Wherever it appears'), f.where)}${option('start', tr('At the very start {0}', whole), f.where)}${option('after', tr('Right after a character or a group'), f.where)}${option('pos', tr('At a position {0}', whole), f.where)}${option('value', tr('At the position given by a character'), f.where)}</select>${where}</fieldset>
    <fieldset><legend>${tr('How far does it go?')}</legend>
      <select id="f-what" data-f="what" aria-label="${tr('How far the sequence goes')}">${option('size', tr('A fixed size'), f.what)}${option('valueSize', tr('The size given by a character'), f.what)}${option('content', tr('It is an exact content'), f.what)}${option('run', tr('While symbols stay between two bounds'), f.what)}${option('until', tr('Up to a character or a group'), f.what)}${option('untilContent', tr('Up to an exact content'), f.what)}${option('end', tr('To the end {0}', whole), f.what)}</select>${what}</fieldset>
    ${d.condition ? `<fieldset><legend>${tr('Condition')}</legend><div class="field"><textarea id="r-condition" class="mono" rows="1" spellcheck="false" aria-label="${tr('Condition')}">${esc(d.condition)}</textarea></div></fieldset>` : ''}
    <div id="test" role="status"></div>
    <fieldset ${d.group ? 'hidden' : ''}><legend>${tr('How should it be shown?')}</legend>
      <select id="f-show" data-f="show" aria-label="${tr('Display in the translation')}">${[
        ['name', tr('Its name only')],
        ['number', tr('A number')],
        ['hex', tr('A hexadecimal number')],
        ['date', tr('A date (seconds since 1970)')],
        ['place', tr('A clickable position')],
        ['text', tr('A text')],
        ['bytes', tr('Its bytes')],
        ['table', tr('The text from a table')],
        ['inner', tr('The translation of its content')]
      ]
        .map(([v, l]) => option(v, l, f.show))
        .join('')}</select>
      ${f.show === 'table' ? `<label class="ask"><span>${tr('Table')}</span><select id="f-table" data-f="table">${option('', tr('Choose…'), f.table)}${project.tables.map(t => option(t.name, t.name, f.table)).join('')}</select><em class="error" data-e="table"></em></label>` : ''}
      ${
        f.show === 'place'
          ? `<label class="ask"><span>${tr('What is found there')}</span><select id="f-link" data-f="link">${[
              ['', tr('A place')],
              ['function', tr('The start of a function')],
              ['call', tr('A function that is called')],
              ['jump', tr('What follows, after a jump')],
              ['if', tr('What follows, under a condition')]
            ]
              .map(([v, l]) => option(v, l, f.link))
              .join('')}</select></label>`
          : ''
      }
      ${['number', 'hex', 'date', 'place', 'table'].includes(f.show) ? `<label class="check"><input type="checkbox" id="f-big" data-f="big" ${f.big ? 'checked' : ''}> ${tr('The high byte comes first')}</label><label class="check"><input type="checkbox" id="f-signed" data-f="signed" ${f.signed ? 'checked' : ''}> ${tr('Can be negative')}</label>` : ''}
      ${f.show !== 'name' ? `<label class="check"><input type="checkbox" id="f-label" data-f="label" ${f.label ? 'checked' : ''}> ${tr('Write its name in front')}</label>` : ''}
      <label class="check"><input type="checkbox" id="r-breakAfter" ${d.breakAfter ? 'checked' : ''}> ${tr('Start a new line after')}</label>
      <label class="check"><input type="checkbox" id="r-pageAfter" ${d.pageAfter ? 'checked' : ''}> ${tr('Go to the next page')}</label>
      <label class="check" title="${tr('The graph stops there: a return, for example')}"><input type="checkbox" id="r-ends" ${d.ends ? 'checked' : ''}> ${tr('Nothing continues after')}</label></fieldset>
    ${actionField(d)}
    <p id="made" class="soft"></p>`;
}

// What the symbol does when it is run: the same in a simple rule and in an advanced one
function actionField(d) {
  return `<fieldset ${d.group ? 'hidden' : ''}><legend>${tr('Action')}</legend>
      <div class="field"><textarea id="r-action" class="mono" rows="2" spellcheck="false" aria-label="${tr('Action')}" placeholder="${tr('Optional')}">${esc(d.action)}</textarea></div>
      <p class="soft">${tr('What this character does to the memory when it is run, step by step. Between braces, the same calculations as in a translation.')}</p>
      <div id="action-test" role="status"></div>
      <details><summary>${tr('Write an action')}</summary>${helpTable(ACTION)}</details></fieldset>`;
}

function advancedBody() {
  const d = edit.draft,
    ctx = (key, title) => `<div class="field"><div class="top"><label for="r-${key}">${title}</label>
      <select id="r-${key}Not" aria-label="${tr('{0}: required or forbidden', title)}"><option value="">${tr('must be')}</option><option value="1" ${d[key + 'Not'] ? 'selected' : ''}>${tr('must not be')}</option></select>
      <button class="quiet" data-ins="r-${key}">${tr('Insert selection')}</button></div>
      <textarea id="r-${key}" class="mono" rows="1" spellcheck="false" placeholder="${tr('Anything')}">${esc(d[key])}</textarea></div>`;
  return `<fieldset><legend>${tr('Spelling')}</legend>
      <div class="field"><div class="top"><label for="r-content">${tr('The sequence of symbols')}</label><button class="quiet" data-ins="r-content">${tr('Insert selection')}</button></div>
      <textarea id="r-content" class="mono" rows="3" spellcheck="false">${esc(d.content)}</textarea></div></fieldset>
    <fieldset><legend>${tr('Grammar')}</legend>${ctx('before', tr('Right before'))}${ctx('after', tr('Right after'))}</fieldset>
    <fieldset><legend>${tr('Condition')}</legend>
      <div class="field"><textarea id="r-condition" class="mono" rows="1" spellcheck="false" aria-label="${tr('Condition')}" placeholder="${tr('Always')}">${esc(d.condition)}</textarea></div>
      <details><summary>${tr('Write a condition')}</summary>${helpTable(COND)}</details></fieldset>
    <div id="test" role="status"></div>
    <fieldset ${d.group ? 'hidden' : ''}><legend>${tr('Translation')}</legend>
      <div class="field"><textarea id="r-output" class="mono" rows="2" spellcheck="false" aria-label="${tr('Translation')}" placeholder="${tr('Optional')}">${esc(d.output)}</textarea></div>
      <p class="soft">${tr('Free text. {n} inserts the translation of piece n, {*} that of the whole sequence. Raw forms: {n.hex}, {n.txt}, {n.le}, {n.be}, {n.sle}, {n.sbe} (numbers, s = signed), {n.pos} and {n.end} (positions).')}</p>
      <details><summary>${tr('Write a calculation')}</summary>${helpTable(CALC)}</details>
      <details ${d.place || d.placeName ? 'open' : ''}><summary>${tr('Name a place')}</summary>
        <p class="soft">${tr('Each recognized sequence can name a place in the file. The name is then shown wherever a translation leads to it. A name you wrote yourself takes precedence.')}</p>
        <div class="field"><label for="r-place">${tr('Its position')}</label><textarea id="r-place" class="mono" rows="1" spellcheck="false" placeholder="${'*.pos'}">${esc(d.place)}</textarea></div>
        <div class="field"><label for="r-placeName">${tr('Its name')}</label><textarea id="r-placeName" class="mono" rows="1" spellcheck="false" placeholder="${tr('function_{*.pos}')}">${esc(d.placeName)}</textarea></div></details>
      <label class="check"><input type="checkbox" id="r-breakAfter" ${d.breakAfter ? 'checked' : ''}> ${tr('Start a new line after')}</label>
      <label class="check"><input type="checkbox" id="r-pageAfter" ${d.pageAfter ? 'checked' : ''}> ${tr('Go to the next page')}</label>
      <label class="check" title="${tr('The graph stops there: a return, for example')}"><input type="checkbox" id="r-ends" ${d.ends ? 'checked' : ''}> ${tr('Nothing continues after')}</label></fieldset>
    ${actionField(d)}`;
}

function renderEditor() {
  const d = edit.draft,
    scopes = [...new Set([...visibleNames(edit.k, true, editIndex()), d.inside].filter(Boolean))];
  $('#side').innerHTML = `<h2>${edit.id ? tr('Edit rule, layer {0}', edit.k) : tr('New rule, layer {0}', edit.k)}</h2>
    <div class="row"><div class="seg" role="group" aria-label="${tr('What the rule creates')}"><button data-kind="" aria-pressed="${!d.group}">${tr('A character')}</button><button data-kind="1" aria-pressed="${d.group}">${tr('A group')}</button></div>
    <div class="seg" role="group" aria-label="${tr('How to write it')}"><button data-way="simple" aria-pressed="${!!edit.form}">${tr('Simple rule')}</button><button data-way="advanced" aria-pressed="${!edit.form}">${tr('Advanced rule')}</button></div></div>
    <p class="soft">${d.group ? tr('A group marks out an area without replacing its symbols. Other rules can then be limited to it.') : tr('The recognized sequence is replaced with a new character.')}</p>
    <div class="field"><div class="top"><label for="r-name">${d.group ? tr('Group name') : tr('New character')}</label></div>
      <div class="namerow"><input id="r-name" class="mono" value="${esc(d.name)}" spellcheck="false" autocomplete="off" placeholder="${tr('Its name')}"><input type="color" id="r-color" value="${edit.color}" aria-label="${tr('Color')}"></div></div>
    <div class="field"><div class="top"><label for="r-inside">${tr('Applies')}</label></div>
      <select id="r-inside">${option('', tr('In the whole file'), d.inside)}${scopes.map(g => option(g, tr('Only in {0}', g), d.each ? '' : d.inside) + option('*' + g, tr('Once for each {0}', g), d.each ? '*' + d.inside : '')).join('')}</select>
      ${d.each ? `<p class="soft">${tr('The rule searches the whole file, once per {0}, and each match stays linked to it.', `<b>${esc(d.inside)}</b>`)} ${edit.form ? tr('Choose “The one in the same {0}”.', esc(d.inside)) : tr('{0} means the character of that very group.', `<code>&lt;+${tr('Name')}&gt;</code>`)}</p>` : ''}</div>
    ${edit.form ? simpleBody() : advancedBody()}
    <div class="field"><div class="top"><label for="r-note">${tr('Note')}</label></div>
      <textarea id="r-note" rows="4" maxlength="${MOST_NOTE}" placeholder="${tr('What it is, what it is for. Shown when the result is selected.')}">${esc(d.note)}</textarea></div>
    <div class="field"><div class="top"><label for="r-tags">${tr('Tags')}</label></div>
      <input id="r-tags" maxlength="900" value="${esc(d.tags.join(', '))}" placeholder="${tr('Optional, separated by commas')}" spellcheck="false" autocomplete="off"><div id="tag-offers" class="tag-offers"></div></div>
    <p id="r-error" class="error" role="alert"></p>
    <div class="row actions"><button class="primary" data-side="save" title="${tr('Ctrl+Enter')}">${tr('Save rule')}</button>${d.group ? '' : `<button data-side="save-next" title="${tr('Ctrl+Shift+Enter')}">${tr('Save, then next')}</button>`}<button data-side="cancel">${tr('Close')}</button>
      ${edit.id ? `<button class="quiet" data-side="delete">${tr('Delete')}</button>` : ''}</div>
    ${edit.form ? '' : `<details><summary>${tr('Write a pattern')}</summary>${helpTable(HELP)}</details>`}`;
  $('#study-open').setAttribute('aria-pressed', false);
  renderMade();
  renderTest();
  offerTags();
}
// Tags already in use are added with one click
function offerTags() {
  const { tags } = edit.draft;
  $('#tag-offers').innerHTML = allTags()
    .filter(([t]) => !tags.includes(t))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(
      ([t]) =>
        `<button data-side="tag" data-tag="${esc(t)}" aria-label="${tr('Add the tag {0}', esc(t))}">+ ${esc(t)}</button>`
    )
    .join('');
}
// The pattern produced by the form: seeing it take shape is a way to learn the syntax
function renderMade() {
  const box = $('#made');
  if (!box) return;
  const d = edit.draft,
    parts = d.content
      ? [
          [tr('Spelling'), d.content],
          [tr('Right before'), d.before],
          [tr('Right after'), d.after],
          [tr('Translation'), d.group ? '' : d.output]
        ].filter(x => x[1])
      : [];
  box.innerHTML = parts.length
    ? tr('Equivalent to: {0}', parts.map(([k, v]) => `${k} <code>${esc(v)}</code>`).join(', '))
    : '';
}

function readDraft() {
  const d = edit.draft,
    get = id => {
      const e = $(id);
      return e ? e.value : null;
    };
  d.name = get('#r-name').trim();
  const scope = get('#r-inside'),
    each = scope[0] === '*',
    moved = each && !d.each;
  d.inside = each ? scope.slice(1) : scope;
  d.each = each;
  edit.color = get('#r-color');
  d.breakAfter = $('#r-breakAfter').checked;
  d.pageAfter = $('#r-pageAfter').checked;
  d.ends = $('#r-ends').checked;
  d.note = get('#r-note');
  d.tags = readTags(get('#r-tags'));
  d.action = get('#r-action');
  if ($('#r-condition')) d.condition = get('#r-condition');
  if ($('#r-place')) {
    d.place = get('#r-place');
    d.placeName = get('#r-placeName');
  }
  if (edit.form) {
    document.querySelectorAll('#side [data-f]').forEach(e => {
      edit.form[e.dataset.f] = e.type === 'checkbox' ? e.checked : e.value;
    });
    // A field of the chosen group becomes the one of each instance
    if (moved)
      for (const k of ['whereName', 'sizeName'])
        if (
          (k === 'sizeName' || edit.form.where === 'value') &&
          allRules().some(r => r.name === edit.form[k] && r.inside === d.inside && !r.each)
        )
          edit.form[k] = '+' + edit.form[k];
    applyForm();
  } else {
    for (const k of ['content', 'before', 'after', 'output']) d[k] = get('#r-' + k);
    for (const k of ['before', 'after']) d[k + 'Not'] = !!get('#r-' + k + 'Not');
  }
  edit.dirty = true;
}
function draftChanged() {
  readDraft();
  $('#r-error').textContent = '';
  document.querySelectorAll('#side [data-e]').forEach(e => {
    e.textContent = '';
  });
  renderMade();
  offerTags();
  send();
  save(false, 250);
}

function onTest(data) {
  if (!edit || data.editing !== edit.key) return;
  if (data.type === 'test') {
    const names = !tested;
    tested = data;
    hits = edit.draft.content.trim() && !data.problem ? { view: edit.k - 1, cur: -1, ...data } : null;
    if (data.seq === seq) {
      renderTest();
      renderHits();
      draw(true);
    }
    if (names && edit.form)
      document.querySelectorAll('#side select[data-groups]').forEach(e => {
        if (document.activeElement !== e)
          e.innerHTML = nameOptions(edit.form[e.dataset.f], e.dataset.groups, e.dataset.local);
      });
  }
  if (edit.saving && data.seq >= edit.saving.seq) {
    const { next } = edit.saving;
    edit.saving = null;
    if (data.problem) $('#r-error').textContent = data.problem.text;
    else commitRule(next);
  }
}
function renderTest() {
  const box = $('#test');
  if (!box) return;
  const t = tested,
    act = $('#action-test');
  // The action of the first sequence recognized, with its values
  act.innerHTML =
    t && t.action !== undefined && !t.problem && edit.draft.content.trim()
      ? `<p class="mono pre preview">${esc(t.action)}</p>${t.actionProblem ? `<p class="error">${esc(t.actionProblem)}</p>` : ''}`
      : '';
  if (!t || !edit.draft.content.trim()) {
    box.textContent = '';
    return;
  }
  if (t.problem) {
    box.innerHTML = `<span class="error">${esc(t.problem.text)}</span>${t.problem.order ? `<br><button data-side="order">${tr('Apply one after the other')}</button>` : ''}`;
    return;
  }
  const n = t.starts.length,
    bad =
      t.error || (t.costly ? plural(t.costly, 'position too costly to try', 'positions too costly to try') + '.' : '');
  box.innerHTML = `${tr(t.truncated ? 'This rule recognizes {0} or more.' : edit.draft.each ? 'This rule recognizes {0} for {1} {2}.' : 'This rule recognizes {0}.', `<b>${plural(n, 'sequence')}</b>`, nf((t.names.find(x => x.name === edit.draft.inside) || { count: 0 }).count), esc(edit.draft.inside))}${n ? ` <button class="quiet" data-side="see">${tr('See the first')}</button>` : ''}${bad ? ` <span class="error">${esc(bad)}</span>` : ''}${n && layerOf(edit.k) && layerOf(edit.k).chain ? ' ' + tr('The layer will keep only those that fall in sequence.') : ''}
    ${t.preview !== undefined && n ? `<p class="mono pre preview">${esc(t.preview)}</p>` : ''}`;
}

function saveRule(next) {
  readDraft();
  const d = edit.draft,
    err = (m, at) => {
      $('#r-error').textContent = m;
      if (at) $(at).focus();
    };
  if (!d.name) return err(tr('Give the new character a name.'), '#r-name');
  if (!E.validName(d.name)) return err(tr('The name accepts letters, digits, and the signs _ - .'), '#r-name');
  if (allRules().some(r => r.id !== edit.id && r.name === d.name && r.group !== d.group))
    return err(
      d.group ? tr('This name already belongs to a character.') : tr('This name already belongs to a group.'),
      '#r-name'
    );
  if (edit.form) {
    const missing = Object.entries(edit.missing);
    for (const [key, m] of missing) {
      const e = $(`#side [data-e=${key}]`);
      if (e) e.textContent = m;
    }
    if (missing.length) {
      const e = $('#f-' + missing[0][0]);
      if (e) e.focus();
      return;
    }
  } else if (!d.content.trim()) return err(tr('Spelling: write at least one symbol.'), '#r-content');
  // The pattern is checked by the calculation thread, which answers before it has even gone through everything
  send();
  edit.saving = { next, seq };
}
function commitRule(next) {
  const { draft: d, color, id } = edit,
    k = edit.k,
    chain = !!(layerOf(k) && layerOf(k).chain);
  let unsure = [];
  change(() => {
    while (project.layers.length < k) project.layers.push(newLayer());
    const { rules } = layerOf(k),
      i = rules.findIndex(r => r.id === id),
      saved = { ...clone(d), form: edit.form && clone(edit.form) };
    if (i >= 0) {
      const old = rules[i].name;
      rules[i] = { ...saved, id };
      if (old !== d.name) unsure = F.renameRule(project, rules[i], old).map(name => ({ name, old }));
    } else rules.push({ ...saved, id: uid(), off: false });
    project.colors[d.name] = color;
    edit = null;
    hits = null;
    tested = null;
    view = k;
  });
  if (unsure.length)
    toast(
      tr(
        'Several rules are called “{0}”. The following ones kept that name and need checking: {1}.',
        unsure[0].old,
        unsure.map(x => x.name).join(', ')
      )
    );
  if (!next) return;
  // In a sequential reading, the place of a rule does not depend on the previous one
  if (chain) return openRule(k, null, { inside: d.inside, breakAfter: d.breakAfter, tags: d.tags }, null);
  const at = roomAfter(k);
  openRule(
    at,
    null,
    { inside: d.inside, breakAfter: d.breakAfter, tags: d.tags },
    { ...F.EMPTY, where: 'after', whereName: d.name }
  );
}
// Closing goes back to the layer that was displayed before the rule was opened
function closeEditor() {
  if (view === edit.k - 1) view = Math.min(edit.back === undefined ? edit.k : edit.back, project.layers.length);
  edit = null;
  hits = null;
  tested = null;
  send();
  save();
  render();
}

// Layer where a rule sees everything layer k creates: the same one if its rules are chained, otherwise the next one
function roomAfter(k) {
  const L = layerOf(k);
  if (k && L.ordered) return k;
  // With a single rule, the order changes nothing yet: rules can be chained in the same layer
  if (k && L.rules.length < 2 && !L.chain) {
    L.ordered = true;
    L.longest = false;
    return k;
  }
  return k + 1;
}

function freeHand() {
  if (edit || tableEdit) {
    toast(tr('A rule or a table is already open. Use “Insert selection”, or close it.'));
    return false;
  }
  return !!range();
}
function mark() {
  if (!freeHand()) return;
  const r = range();
  if (countSymbols(r.a, r.b) > 2000) return toast(LONG);
  const content = E.literal(doc, scene, r.a, r.b);
  openRule(roomAfter(view), null, { content }, { ...F.EMPTY, what: 'content', content });
}
// The place is counted from what precedes the selection: a neighbouring character, otherwise a group, otherwise the file
function markPlace() {
  if (!freeHand()) return;
  const r = range(),
    form = { ...F.EMPTY, size: String(countSymbols(r.a, r.b)) },
    z = zonesAround(r.a, r.b).pop(),
    left = r.a > 0 ? scene.at(r.a - 1) : null;
  if ((z && z.a === r.a) || r.a === 0) form.where = 'start';
  else if (left && (!z || left.s >= z.a)) {
    form.where = 'after';
    form.whereName = E.nameOf(left.t);
  } else {
    form.where = 'pos';
    form.pos = hexPos(r.a - (z ? z.a : 0));
  }
  openRule(roomAfter(view), null, { inside: z ? z.name : '' }, form);
}
// A group selected with the mouse is delimited by its place and size, not by its content
function markGroup() {
  if (!freeHand()) return;
  const r = range(),
    form = { ...F.EMPTY, size: String(countSymbols(r.a, r.b)) };
  if (r.a) {
    form.where = 'pos';
    form.pos = hexPos(r.a);
  } else form.where = 'start';
  if (r.b === size()) form.what = 'end';
  openRule(roomAfter(view), null, { group: true }, form);
}
