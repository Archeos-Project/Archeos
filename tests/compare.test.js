const test = require('node:test'),
  assert = require('node:assert'),
  fs = require('fs'),
  path = require('path');
const C = require('../src/compare.js');
let n = 0;
const id = () => 'i' + ++n;
const R = (name, content, more) => ({
  id: id(),
  name,
  content,
  before: '',
  beforeNot: false,
  after: '',
  afterNot: false,
  output: '',
  place: '',
  placeName: '',
  note: '',
  condition: '',
  breakAfter: false,
  pageAfter: false,
  off: false,
  group: false,
  inside: '',
  each: false,
  form: null,
  ...more
});
const P = (...layers) => ({
  layers: layers.map(rules => ({
    id: id(),
    longest: false,
    ordered: true,
    chain: false,
    inside: '',
    resume: '',
    rules
  })),
  colors: {},
  tables: [],
  pieces: [],
  places: []
});
const kinds = d => d.items.map(x => [x.kind, (x.rule || x.item || { name: '' }).name, x.on]);
const names = p => p.layers.map(l => l.rules.map(r => r.name).join(' '));
const all = (a, b) => {
  const d = C.compare(a, b);
  return C.merge(a, d, d.items, id);
};

test('two similar sets have nothing to take from each other', () => {
  const make = () => P([R('A', '01'), R('A', '02')], [R('B', '<A>')]);
  const d = C.compare(make(), make());
  assert.deepEqual([d.items, d.same, d.extra], [[], 3, 0]);
});

test('a missing rule goes where it is in the other set, and nothing is removed', () => {
  const mine = P([R('A', '01'), R('Own', 'FF'), R('C', '03')]),
    theirs = P([R('Z', '00'), R('A', '01'), R('B', '02'), R('C', '03'), R('D', '04')]);
  const d = C.compare(mine, theirs);
  assert.deepEqual(kinds(d), [
    ['rule', 'Z', true],
    ['rule', 'B', true],
    ['rule', 'D', true]
  ]);
  assert.equal(d.extra, 1);
  assert.deepEqual(names(C.merge(mine, d, d.items, id)), ['Z A B Own C D']);
  assert.deepEqual(names(C.merge(mine, d, [d.items[1]], id)), ['A B Own C']);
  assert.deepEqual(names(mine), ['A Own C'], 'the original project does not change');
});

test('what would replace your work is never ticked from the start', () => {
  const mine = P([R('A', '01', { output: 'mine', note: 'my note', off: true }), R('B', '02')]),
    theirs = P([R('A', '01', { output: 'other', note: 'their note' }), R('B', '02', { note: 'new' })]);
  const d = C.compare(mine, theirs);
  assert.deepEqual(kinds(d), [
    ['edit', 'A', false],
    ['note', 'A', false],
    ['note', 'B', true]
  ]);
  assert.deepEqual(d.items[0].fields, ['output']);
  const some = C.merge(
    mine,
    d,
    d.items.filter(x => x.on),
    id
  ).layers[0].rules;
  assert.deepEqual(
    some.map(r => [r.output, r.note]),
    [
      ['mine', 'my note'],
      ['', 'new']
    ]
  );
  const [a] = C.merge(mine, d, d.items, id).layers[0].rules;
  assert.deepEqual([a.output, a.note, a.off, a.id], ['other', 'their note', true, mine.layers[0].rules[0].id]);
});

test('tags are added to yours, and none is removed', () => {
  const mine = P([R('A', '01', { tags: ['My own', 'Stack'] }), R('B', '02')]),
    theirs = P([
      R('A', '01', { tags: ['stack', 'Jump'] }),
      R('B', '02', { tags: [] }),
      R('C', '03', { tags: ['New'] })
    ]);
  const d = C.compare(mine, theirs);
  assert.deepEqual(kinds(d), [
    ['tags', 'A', true],
    ['rule', 'C', true]
  ]);
  assert.deepEqual(
    C.merge(mine, d, d.items, id).layers[0].rules.map(r => r.tags),
    [['My own', 'Stack', 'Jump'], undefined, ['New']]
  );
});

test('rules with the same name are not mistaken for one another', () => {
  const d = C.compare(P([R('MOV', '89'), R('MOV', '8B')]), P([R('MOV', '89'), R('MOV', '8B'), R('MOV', 'C7')]));
  assert.deepEqual(
    d.items.map(x => [x.kind, x.rule.content]),
    [['rule', 'C7']]
  );
});

test('a renamed rule is recognized, and the added rules follow that name', () => {
  const mine = P([R('MyByte', '01')], [R('Word', '<MyByte>{2}')]),
    theirs = P([R('Byte', '01')], [R('Word', '<Byte>{2}'), R('Long', '<Byte>{4}')]);
  const d = C.compare(mine, theirs);
  assert.deepEqual(kinds(d), [['rule', 'Long', true]]);
  assert.equal(C.merge(mine, d, d.items, id).layers[1].rules[1].content, '<MyByte>{4}');
  assert.equal(theirs.layers[0].rules[0].name, 'Byte', 'the preset does not change');
});

test('one more layer, on either side, does not shift the next ones', () => {
  const one = () => [R('A', '01')],
    two = () => [R('B', '<A>')],
    three = () => [R('C', '<B>')];
  assert.deepEqual(C.compare(P(one(), [R('Own', 'FF')], two()), P(one(), two())).items, []);
  assert.deepEqual(names(all(P(one(), three()), P(one(), two(), three()))), ['A', 'B', 'C']);
  assert.deepEqual(names(all(P(), P(one(), two()))), ['A', 'B']);
});

test('a rule moved to another layer is not added twice', () => {
  assert.deepEqual(
    C.compare(P([R('A', '01')], [R('B', '02'), R('X', '03')]), P([R('A', '01'), R('X', '03')], [R('B', '02')])).items,
    []
  );
});

test('two unrelated sets: nothing is ticked from the start', () => {
  const d = C.compare(P([R('X', 'FF')]), P([R('A', '01'), R('B', '02')]));
  assert.deepEqual(
    [d.far, kinds(d)],
    [
      true,
      [
        ['rule', 'A', false],
        ['rule', 'B', false]
      ]
    ]
  );
  assert.equal(C.compare(P(), P([R('A', '01')])).far, false);
});

test('tables, pieces and layer settings', () => {
  const mine = P([R('A', '01')]),
    theirs = P([R('A', '01')]);
  mine.tables = [{ id: 't', name: 'T', text: '0 = a' }];
  theirs.tables = [
    { id: 'u', name: 'T', text: '0 = b' },
    { id: 'v', name: 'U', text: '1 = c' }
  ];
  theirs.pieces = [{ id: 'w', name: 'M', text: 'xx' }];
  theirs.layers[0].resume = 'CC';
  const d = C.compare(mine, theirs);
  assert.deepEqual(kinds(d), [
    ['table', 'T', false],
    ['table', 'U', true],
    ['piece', 'M', true],
    ['layer', '', false]
  ]);
  const p = C.merge(mine, d, d.items, id);
  assert.deepEqual([p.tables.map(t => t.text), p.pieces[0].text, p.layers[0].resume], [['0 = b', '1 = c'], 'xx', 'CC']);
});

test('missing actions and the setup of a run are added without touching the rest', () => {
  const mine = P([R('A', '01', { output: 'my own' }), R('B', '02 03'), R('C', '04', { action: 'mine' })]),
    theirs = P([
      R('A', '01', { output: 'theirs', action: 'X = 1' }),
      R('B', '02', { action: 'X = 2' }),
      R('C', '04', { action: 'X = 3' })
    ]);
  mine.run = { setup: '' };
  theirs.run = { setup: 'X = 0', top: 'X', word: 4 };
  const d = C.compare(mine, theirs),
    p = C.merge(
      mine,
      d,
      d.items.filter(x => x.on),
      id
    );
  assert.deepEqual(
    d.items.filter(x => x.on).map(x => x.kind),
    ['setup', 'action']
  );
  assert.deepEqual(
    p.layers[0].rules.map(r => [r.output, r.action]),
    [
      ['my own', 'X = 1'],
      ['', undefined],
      ['', 'mine']
    ]
  );
  assert.deepEqual(p.run, theirs.run);
  // A setup written by hand is not replaced without asking
  mine.run = { setup: 'X = 9' };
  assert.equal(C.compare(mine, theirs).items.find(x => x.kind === 'setup').on, false);
});

test('taking everything makes the two sets similar, even after large gaps', () => {
  const full = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../presets/executable-windows-x64-complet.archeos.json'), 'utf8')
  );
  const mine = JSON.parse(JSON.stringify(full));
  mine.layers.forEach((l, k) => {
    l.rules = l.rules.filter((r, i) => (i + k) % 3);
    l.rules.forEach((r, i) => {
      r.note = '';
      if (i % 5 === 0) r.output += ' ';
    });
  });
  mine.places = [{ pos: 4, name: 'my own' }];
  const p = all(mine, full),
    again = C.compare(p, full);
  assert.deepEqual([again.items.length, again.extra], [0, 0]);
  assert.deepEqual(names(p), names(full));
  assert.deepEqual(p.places, mine.places);
});
