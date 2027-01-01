/* Archeos: the copies of a group as a table.
 *
 * One row for each copy, one column for each character found in one of them. The characters, their names and their
 * texts are those of the rules: nothing is known about what a field means.
 */
(function (root) {
  'use strict';
  const E = root.Engine || require('./engine.js');

  const MOST_ROWS = 50000,
    MOST_COLUMNS = 80,
    MOST_TEXT = 300, // characters of a cell
    MOST_SAME = 8; // characters of the same name written in one cell

  // What a character says. Without a translation of its own, its content says more than its name
  function textOf(layer, m) {
    const { doc } = layer,
      end = Math.min(m.e, m.s + 64);
    const text = m.c.template
      ? E.translate(doc, layer, m.s, m.e)
      : (doc.mode === 'bytes' ? E.rawHex(doc, m.s, end) : E.rawText(doc, m.s, end)) + (end < m.e ? ' …' : '');
    return text.replace(/\s+/g, ' ').trim().slice(0, MOST_TEXT);
  }

  /* Reads the copies of a group in a layer. Returns { columns: [name], labels, rows: [{ a, b, cells }], total }, where a cell
   * is null or { a, b, text }: what the row holds under this name, from a to b. Null if it was interrupted. */
  async function read(layer, group, { cancelled, most = MOST_ROWS } = {}) {
    const zones = E.zonesOf(layer, group),
      columns = new Map(),
      rows = [];
    let i = 0,
      row = null,
      p = 0,
      end = 0;
    const more = () => {
      for (let n = 0; n < 64; n++) {
        if (!row || p >= end) {
          if (i >= Math.min(zones.length, most)) return false;
          const [a, b] = zones[i++];
          rows.push((row = { a, b, cells: [] }));
          p = layer.up(a);
          end = b;
          continue;
        }
        const m = layer.at(p);
        if (!m) {
          p = layer.advance(p, 1, end);
          continue;
        }
        p = m.e;
        const name = E.nameOf(m.t);
        let at = columns.get(name);
        if (at === undefined) {
          if (columns.size >= MOST_COLUMNS) continue;
          columns.set(name, (at = columns.size));
        }
        const cell = row.cells[at];
        if (!cell) row.cells[at] = { a: m.s, b: m.e, text: textOf(layer, m), n: 1 };
        else if (cell.n++ < MOST_SAME) cell.text = `${cell.text}, ${textOf(layer, m)}`.slice(0, MOST_TEXT);
        else if (cell.n === MOST_SAME + 2) cell.text += ' …';
      }
      return true;
    };
    if (!(await E.inSlices(more, cancelled))) return null;
    for (const r of rows) r.cells = Array.from({ length: columns.size }, (_, c) => r.cells[c] || null);
    const names = [...columns.keys()];
    return { columns: names, labels: names.map((_, c) => shorten(rows, c)), rows, total: zones.length };
  }
  /* The words that start every cell of a column are written once, in its header: "Size: 12" becomes "12", which can be
   * sorted as a number. Returns these words. */
  function shorten(rows, c) {
    const cells = rows.map(r => r.cells[c]).filter(Boolean);
    if (cells.length < 2 || cells.some(x => x.n > 1)) return '';
    let same = cells[0].text;
    for (const { text } of cells) while (!text.startsWith(same)) same = same.slice(0, -1);
    // Only whole words, and something always remains in the cell
    same = same.slice(0, same.lastIndexOf(' ') + 1);
    if (cells.some(x => x.text.length === same.length)) return '';
    for (const x of cells) x.text = x.text.slice(same.length);
    return same.trim();
  }

  // The number a text writes, in decimal or in hexadecimal after 0x, or null
  function numberIn(text) {
    const s = text.replace(/[\u00A0\u202F]/g, '');
    if (/^[+-]?\d+(\.\d+)?$/.test(s)) return Number(s);
    return /^0x[0-9a-f]+$/i.test(s) ? parseInt(s, 16) : null;
  }
  /* How to read the numbers of a column, or null if it holds something else. "1000" next to "12B0" is in hexadecimal:
   * only the whole column can tell. */
  function readerOf(rows, column) {
    const texts = rows.flatMap(r => (r.cells[column] && r.cells[column].text ? [r.cells[column].text] : []));
    if (!texts.length) return null;
    if (texts.every(t => numberIn(t) !== null)) return numberIn;
    return texts.every(t => /^[0-9a-f]+$/i.test(t)) ? t => parseInt(t, 16) : null;
  }
  // Sorted by a column, -1 for the position. Empty cells stay at the end
  function sort(rows, column, down) {
    const value = column < 0 ? null : readerOf(rows, column),
      key = r => {
        if (column < 0) return [0, r.a];
        const c = r.cells[column];
        return !c || !c.text ? [2, 0] : value ? [0, value(c.text)] : [1, c.text];
      },
      order = new Intl.Collator(undefined, { numeric: true }),
      keys = new Map(rows.map(r => [r, key(r)]));
    return [...rows].sort((x, y) => {
      const [i, u] = keys.get(x),
        [j, v] = keys.get(y);
      if (i !== j) return i - j;
      const d = i === 1 ? order.compare(u, v) : u - v;
      return (down ? -d : d) || x.a - y.a;
    });
  }
  // The rows that contain a text, whatever the case
  function filter(rows, text) {
    const t = text.trim().toLocaleLowerCase();
    return t ? rows.filter(r => r.cells.some(c => c && c.text.toLocaleLowerCase().includes(t))) : rows;
  }

  const hex = p => '0x' + p.toString(16).toUpperCase();
  /* The table for a spreadsheet. A text taken from an unknown file could be read as a formula, and run by the
   * spreadsheet: an apostrophe prevents it. */
  function toCsv({ columns, rows }, position, separator = ',') {
    const cell = s => {
      if (/^[=+\-@\t\r]/.test(s) && numberIn(s) === null) s = "'" + s;
      return s.includes(separator) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return (
      '\uFEFF' +
      [[position, ...columns], ...rows.map(r => [hex(r.a), ...r.cells.map(c => (c ? c.text : ''))])]
        .map(line => line.map(cell).join(separator) + '\r\n')
        .join('')
    );
  }
  // One object for each row. Texts stay as they are shown: "1000" may be a number in hexadecimal
  const toJson = ({ columns, rows }) =>
    JSON.stringify(
      rows.map(r => ({
        start: r.a,
        end: r.b,
        fields: Object.fromEntries(columns.flatMap((name, i) => (r.cells[i] ? [[name, r.cells[i].text]] : [])))
      })),
      null,
      2
    );

  const api = { read, sort, filter, toCsv, toJson, readerOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Records = api;
})(typeof self !== 'undefined' ? self : this);
