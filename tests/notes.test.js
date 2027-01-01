const test = require('node:test'),
  assert = require('node:assert');
const N = require('../src/notes.js'),
  E = require('../src/engine.js');

const bytes = Uint8Array.from([1, 2, 3, 4, 5, 6]);
const rule = (name, content, output) => ({
  id: name,
  name,
  content,
  before: '',
  after: '',
  output,
  condition: '',
  inside: ''
});
async function read(notes, ...rules) {
  const doc = E.makeDoc(bytes, 'bytes');
  let layer = E.baseLayer(doc);
  if (rules.length)
    layer = await E.runLayer(
      layer,
      rules.map(r => E.compileRule(r, layer, doc, new Set())),
      {}
    );
  const said = N.normalize(notes);
  doc.notes = { pos: said.map(x => x.pos), texts: said.map(x => x.text) };
  return { doc, layer, all: labels => E.translate(doc, layer, 0, bytes.length, labels) };
}

test('comments: what is saved is checked when it is read', () => {
  assert.deepEqual(N.normalize(undefined), []);
  assert.deepEqual(
    N.normalize([
      { pos: 9, text: ' b\r\nc ' },
      null,
      { pos: 2, text: '\uE000x\uE005', mark: 1 },
      { pos: 2, text: 'twice' },
      { pos: -1, text: 'before' },
      { pos: '3', text: 'text' },
      { pos: 4, text: '  ' }
    ]),
    [
      { pos: 2, text: 'x', mark: true },
      { pos: 9, text: 'b\nc', mark: false }
    ]
  );
  assert.equal(N.clean('a'.repeat(5000)).length, N.MOST_TEXT);
});

test('comments: the text and the bookmark change apart, and an empty entry disappears', () => {
  const one = N.put([], 5, { text: 'here' }),
    two = N.put(one, 5, { mark: true });
  assert.deepEqual(one, [{ pos: 5, text: 'here', mark: false }]);
  assert.deepEqual(two, [{ pos: 5, text: 'here', mark: true }]);
  assert.deepEqual(N.put(N.put(two, 5, { text: '' }), 5, { mark: false }), []);
  assert.deepEqual(
    N.put(two, 3, { mark: true }).map(x => x.pos),
    [3, 5]
  );
  assert.deepEqual(
    N.merge(two, [
      { pos: 5, text: 'other' },
      { pos: 6, text: 'new' }
    ]).map(x => x.text),
    ['here', 'new']
  );
});

test('comments: a symbol has those of what it was made from', () => {
  const list = N.normalize([{ pos: 3, text: 'a' }]);
  assert.equal(N.within(list, 2, 5).pos, 3);
  assert.equal(N.within(list, 0, 3), null);
  assert.equal(N.within(list, 4, 9), null);
});

test('bookmarks: the next one, the previous one, and round again', () => {
  const list = N.normalize([
    { pos: 1, mark: true },
    { pos: 4, text: 'no bookmark' },
    { pos: 7, mark: true }
  ]);
  assert.equal(N.next(list, 1).pos, 7);
  assert.equal(N.next(list, 7).pos, 1);
  assert.equal(N.next(list, 7, true).pos, 1);
  assert.equal(N.next(list, 1, true).pos, 7);
  assert.equal(N.next([{ pos: 4, text: 'a', mark: false }], 0), null);
});

test('translation: a comment ends the line of its symbol, or is closed in the middle of a line', async () => {
  const lines = [rule('A', '01 02', 'one\n'), rule('B', '03', 'two\n')];
  const t = await read(
    [
      { pos: 0, text: 'start' },
      { pos: 2, text: 'first\nsecond' }
    ],
    ...lines
  );
  assert.equal(t.all(true), 'one  // start\ntwo  // first\n// second\n04 05 06');
  // Without labels, for example in a preview or a calculation, nothing is added
  assert.equal(t.all(false), 'one\ntwo\n04 05 06');
  const raw = await read([{ pos: 4, text: 'five' }]);
  assert.match(raw.all(true), /^01 02 03 04 05 {2}\/\* five \*\/ +06$/);
});

test('translation: a comment inside a symbol, or on one that shows nothing, is not lost', async () => {
  const t = await read([{ pos: 1, text: 'inside' }], rule('A', '01 02 03', 'one\n'));
  assert.equal(t.all(true), 'one  // inside\n04 05 06');
  const silent = await read([{ pos: 0, text: 'quiet' }], rule('A', '01', '{0 :sign}'), rule('B', '02', 'two\n'));
  assert.equal(silent.all(false), 'two\n03 04 05 06');
  assert.equal(silent.all(true), '/* quiet */ two\n03 04 05 06');
  // A page that starts after the comment does not show it
  assert.equal(E.translate(silent.doc, silent.layer, 1, 2, true), 'two\n');
});

test('translation: with its links, a comment is told apart from the text', async () => {
  const { doc, layer } = await read([{ pos: 0, text: 'see' }], rule('A', '01', 'go {5 :place}\n'));
  assert.equal(E.translateLinked(doc, layer, 0, 1, true), '\uE0030\uE001go \uE0005\uE0015\uE002  \uE004// see\uE005\n');
});
