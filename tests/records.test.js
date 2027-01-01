const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const R = require('../src/records.js');

// Records of 4 bytes: a size, a kind, then two raw bytes
async function make(bytes, rules) {
  const doc = E.makeDoc(Uint8Array.from(bytes), 'bytes');
  let layer = E.baseLayer(doc);
  const groups = new Set(['Item']),
    names = new Set();
  layer = await E.runLayer(layer, [E.compileRule({ name: 'Item', content: '.{4}', group: true }, layer, doc, names)]);
  const compiled = rules.map(r => E.compileRule({ inside: 'Item', ...r }, layer, doc, names, groups));
  return E.runLayer(layer, compiled);
}
const RULES = [
  { name: 'Size', content: '^ s:(.)', output: '{s.le}' },
  { name: 'Kind', content: '[41-5A]', output: '{*.txt}' }
];
const texts = r => r.cells.map(c => c && c.text);

test('each copy of a group is a row, and each character a column', async () => {
  const t = await R.read(await make([12, 65, 0, 0, 3, 0, 66, 67, 200, 0, 0, 0], RULES), 'Item');
  assert.deepEqual(t.columns, ['Size', 'Kind']);
  assert.equal(t.total, 3);
  assert.deepEqual(t.rows.map(texts), [
    ['12', 'A'],
    ['3', 'B, C'],
    ['200', null]
  ]);
  assert.deepEqual([t.rows[1].a, t.rows[1].b, t.rows[1].cells[0].a], [4, 8, 4]);
});

test('a character without a translation shows its content', async () => {
  const t = await R.read(await make([1, 2, 3, 4], [{ name: 'Pair', content: '^ ..' }]), 'Item');
  assert.deepEqual(texts(t.rows[0]), ['01 02']);
});

test('words that start every cell are only written once', async () => {
  const said = async (bytes, output) =>
    R.read(await make(bytes, [{ name: 'Size', content: '^ s:(.)', output }]), 'Item').then(t => [
      t.labels[0],
      t.rows.map(r => r.cells[0].text)
    ]);
  const bytes = [120, 0, 0, 0, 121, 0, 0, 0];
  assert.deepEqual(await said(bytes, 'Size in bytes: {s.le}'), ['Size in bytes:', ['120', '121']]);
  assert.deepEqual(await said(bytes, '{s.le}'), ['', ['120', '121']], 'the start of a number is not a word');
  assert.deepEqual(await said(bytes, 'an item'), ['an', ['item', 'item']]);
  assert.deepEqual(await said(bytes.slice(0, 4), 'Size: {s.le}'), ['', ['Size: 120']], 'one cell says nothing');
});

test('rows are sorted by value and filtered by content', async () => {
  const t = await R.read(await make([12, 65, 0, 0, 3, 0, 66, 67, 200, 0, 0, 0], RULES), 'Item'),
    by = (c, down) => R.sort(t.rows, c, down).map(r => r.a);
  assert.deepEqual(by(0), [4, 0, 8], 'numbers are not sorted as texts');
  assert.deepEqual(by(0, true), [8, 0, 4]);
  assert.deepEqual(by(1), [0, 4, 8]);
  assert.deepEqual(by(1, true), [4, 0, 8], 'empty cells stay at the end');
  assert.deepEqual(by(-1, true), [8, 4, 0]);
  assert.deepEqual(
    R.filter(t.rows, ' c').map(r => r.a),
    [4]
  );
  assert.equal(R.filter(t.rows, '').length, 3);
  const of = list =>
    R.sort(
      list.map((text, a) => ({ a, cells: [{ text }] })),
      0
    ).map(r => r.cells[0].text);
  assert.deepEqual(of(['1000', '12B0', '8A0']), ['8A0', '1000', '12B0'], 'a column in hexadecimal');
  assert.deepEqual(of(['b10', 'b9', 'x']), ['b9', 'b10', 'x']);
});

test('the table is exported without letting a spreadsheet run what the file contains', () => {
  const cell = text => ({ a: 0, b: 1, text }),
    t = {
      columns: ['A', 'B;C'],
      rows: [
        { a: 16, b: 20, cells: [cell('=1+1'), cell('-5')] },
        { a: 32, b: 36, cells: [cell('say "hi"; bye'), null] }
      ]
    };
  assert.equal(R.toCsv(t, 'Position', ';'), '\uFEFFPosition;A;"B;C"\r\n0x10;\'=1+1;-5\r\n0x20;"say ""hi""; bye";\r\n');
  assert.deepEqual(JSON.parse(R.toJson(t)), [
    { start: 16, end: 20, fields: { A: '=1+1', 'B;C': '-5' } },
    { start: 32, end: 36, fields: { A: 'say "hi"; bye' } }
  ]);
});
