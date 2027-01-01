const test = require('node:test'),
  assert = require('node:assert');
const L = require('../src/locals.js');

test('names in a function: what is saved is checked when it is read', () => {
  assert.deepEqual(L.normalize(undefined), []);
  assert.deepEqual(
    L.normalize([
      { pos: 9, text: 'B', name: 'b' },
      null,
      { pos: 2, text: ' R\n+ 1 ', name: '\uE006count\uE007' },
      { pos: 2, text: 'R + 1', name: 'twice' },
      { pos: 2, text: 'same', name: 'same' },
      { pos: -1, text: 'a', name: 'b' },
      { pos: 3, text: '', name: 'b' },
      { pos: 3, text: 'a' }
    ]),
    [
      { pos: 2, text: 'R + 1', name: 'count' },
      { pos: 9, text: 'B', name: 'b' }
    ]
  );
});

test('names in a function: a text has one name in each function, and an empty name removes it', () => {
  const one = L.put(L.put([], 5, 'R1', 'size'), 9, 'R1', 'count');
  assert.deepEqual(
    L.put(one, 5, 'R1', 'length').map(x => x.name),
    ['length', 'count']
  );
  assert.deepEqual(L.put(one, 5, 'R1', ''), [{ pos: 9, text: 'R1', name: 'count' }]);
  assert.deepEqual(
    L.merge(one, [
      { pos: 5, text: 'R1', name: 'theirs' },
      { pos: 5, text: 'R2', name: 'kept' }
    ]).map(x => x.name),
    ['size', 'kept', 'count']
  );
});

test('names in a function: only whole texts are replaced, the longest first, and never inside a link', () => {
  const write = L.writer([
    { text: 'R1', name: 'size' },
    { text: 'S + 3', name: 'first' },
    { text: 'S + 32', name: 'second' },
    { text: '[S]', name: '$&' }
  ]);
  assert.equal(write('R1, R12, XR1, é.R1'), 'size, R12, XR1, é.size');
  assert.equal(write('[S + 32] [S  +  3] S + 321'), '[second] [first] S + 321');
  assert.equal(write('a[S]b'), 'a$&b');
  assert.equal(write('\uE00010\uE001R1\uE002 R1'), '\uE00010\uE001R1\uE002 size');
});
