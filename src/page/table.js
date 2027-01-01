'use strict';
// The table view: one row for each copy of a group, one column for each of its characters

let sheet = null; // { group, q, by, down, count, data, view }
let sheetSeq = 0;

// The group to show first: the one around the selection, otherwise the one with the most copies
function likelyGroup() {
  const r = range(),
    z = r && zonesAround(r.a, r.b).pop();
  if (z) return z.name;
  const count = new Map();
  for (const { name } of zones) count.set(name, (count.get(name) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0])[0] || '';
}
function openTableView(group) {
  if (!scene) return;
  sheet = { q: '', by: -1, down: false, count: SHOWN, data: null, ...sheet };
  sheet.group = group || sheet.group || likelyGroup();
  mode = 'table';
  render();
  hidePeek();
  save(false, 400);
  loadSheet();
}
async function loadSheet() {
  if (mode !== 'table' || !scene) return;
  if (!sheet) return openTableView();
  const at = ++sheetSeq,
    names = studyGroups();
  if (!names.includes(sheet.group)) sheet.group = likelyGroup();
  renderSheet();
  const { group } = sheet,
    data = group ? await ask('records', { group }).catch(() => null) : null;
  if (at !== sheetSeq || !sheet || (group && !data)) return;
  sheet.data = data;
  renderSheet();
  followLesson();
}
const sheetRows = () =>
  sheet.data
    ? Records.sort(
        Records.filter(sheet.data.rows, sheet.q),
        Math.min(sheet.by, sheet.data.columns.length - 1),
        sheet.down
      )
    : [];

function renderSheet() {
  const box = $('#table'),
    names = studyGroups();
  if (!names.length) {
    box.innerHTML = `<p class="soft">${tr('This view shows the copies of a group. Mark a group first, for example with “Make it a group”.')}</p>`;
    return;
  }
  box.innerHTML = `<div class="row" id="table-bar"><label>${tr('Group')} <select id="table-group">${names.map(n => option(n, n, sheet.group)).join('')}</select></label>
      <input id="table-q" type="search" value="${esc(sheet.q)}" placeholder="${tr('Filter')}" aria-label="${tr('Filter the rows by their content')}" spellcheck="false" autocomplete="off">
      <span id="table-count" class="soft" role="status"></span>
      <button data-table="csv">${tr('Export as CSV')}</button><button data-table="json">${tr('Export as JSON')}</button></div>
    <div id="table-rows" tabindex="0" role="group" aria-label="${tr('Copies of the group')}"></div>`;
  fillSheet();
}
// Draws the rows again: the filter keeps the cursor
function fillSheet() {
  const box = $('#table-rows'),
    { data: d, by, down, count } = sheet;
  if (!box) return;
  if (!d) {
    box.innerHTML = calculating();
    return;
  }
  const rows = sheetRows(),
    chosen = range(),
    numbers = d.columns.map((_, i) => !!Records.readerOf(d.rows, i)),
    head = (i, name, label = '') =>
      `<th title="${esc(label)}" aria-sort="${i !== by ? 'none' : down ? 'descending' : 'ascending'}"><button class="quiet" data-table="sort" data-i="${i}">${esc(name)}${i === by ? (down ? ' ▼' : ' ▲') : ''}</button></th>`;
  $('#table-count').textContent =
    (rows.length < d.rows.length
      ? tr('{0} of {1}', nf(rows.length), plural(d.rows.length, 'row'))
      : plural(rows.length, 'row')) + (d.total > d.rows.length ? ' ' + tr('(the first ones only)') : '');
  if (!d.columns.length)
    box.innerHTML = `<p class="soft">${tr('No character is in this group yet. “Split a group into fields” creates them all at once.')}</p>`;
  else
    box.innerHTML = `<table><thead><tr>${head(-1, tr('Position'))}${d.columns.map((n, i) => head(i, n, d.labels[i])).join('')}</tr></thead><tbody>${rows
      .slice(0, count)
      .map(
        r =>
          `<tr><td><button class="quiet link mono" data-table="go" data-a="${r.a}" title="${tr('Go there')}">${hexPos(r.a)}</button></td>${r.cells
            .map((c, i) =>
              c
                ? `<td class="${numbers[i] ? 'number' : ''} ${chosen && chosen.a === c.a && chosen.b === c.b ? 'now' : ''}" data-a="${c.a}" data-b="${c.b}">${esc(c.text)}</td>`
                : '<td></td>'
            )
            .join('')}</tr>`
      )
      .join('')}</tbody></table>${rows.length > count ? `<button data-table="more">${tr('Show more')}</button>` : ''}`;
}
async function exportSheet(kind) {
  if (!sheet.data) return;
  // Spreadsheets expect a semicolon where the comma separates decimals
  const comma = (1.5).toLocaleString(I18n.format).includes(','),
    table = { ...sheet.data, rows: sheetRows() },
    text = kind === 'csv' ? Records.toCsv(table, tr('Position'), comma ? ';' : ',') : Records.toJson(table);
  try {
    if (await Disk.exportFile(`${current.name}.${sheet.group}.${kind}`, text)) toast(tr('Table exported.'));
  } catch (e) {
    console.error(e);
    toast(tr('The table could not be exported.'));
  }
}

$('#table').addEventListener('click', e => {
  const b = e.target.closest('[data-table]'),
    c = e.target.closest('td[data-a]');
  if (c) {
    select(+c.dataset.a, prevPos(+c.dataset.b));
    fillSheet();
    return;
  }
  if (!b) return;
  switch (b.dataset.table) {
    case 'go':
      return goTo(+b.dataset.a);
    case 'more':
      sheet.count += SHOWN * 5;
      return fillSheet();
    case 'sort': {
      const i = +b.dataset.i;
      sheet.down = sheet.by === i && !sheet.down;
      sheet.by = i;
      fillSheet();
      return document.querySelector(`#table [data-table=sort][data-i="${i}"]`).focus();
    }
    default:
      return void exportSheet(b.dataset.table);
  }
});
$('#table').addEventListener('input', e => {
  if (e.target.id !== 'table-q') return;
  sheet.q = e.target.value;
  sheet.count = SHOWN;
  fillSheet();
});
$('#table').addEventListener('change', e => {
  if (e.target.id !== 'table-group') return;
  Object.assign(sheet, { group: e.target.value, by: -1, down: false, count: SHOWN, data: null });
  loadSheet().then(() => $('#table-group')?.focus());
});
