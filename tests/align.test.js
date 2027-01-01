const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const S = require('../src/study.js');
const A = require('../src/align.js');

const base = list => E.baseLayer(E.makeDoc(Uint8Array.from(list), 'bytes'));
const text = s => base(Buffer.from(s, 'latin1'));
const read = l => S.read(l, [[0, l.size]]);
const align = async (a, b) => A.align(await read(a), await read(b));
const told = (r, a, b) =>
  r.rows.map(({ kind, a: p, an, b: q, bn }) => [kind, a.slice(p, p + an), b.slice(q, q + bn)].join(' '));

let seed = 5;
const draw = n => (seed = (seed * 48271) % 2147483647) % n;
const random = n => Array.from({ length: n }, () => draw(256));

test('what was added, removed and replaced is found', async () => {
  const a = 'The quick brown fox jumps over the lazy dog.',
    b = 'The quick red fox jumps over the dog. Good!';
  const r = await align(text(a), text(b));
  assert.deepEqual(told(r, a, b), ['changed brown red', 'added lazy  ', 'removed   Good!']);
  assert.deepEqual((await align(text(a), text(a))).rows, []);
  assert.deepEqual(told(await align(text(''), text('ab')), '', 'ab'), ['removed  ab']);
});

test('a part that moved is not a new one', async () => {
  const [x, y, z] = [random(300), random(120), random(300)],
    a = base([...x, ...y, ...z]),
    b = base([...x, ...z, ...y]);
  const r = await align(a, b);
  assert.deepEqual(r.rows, [{ kind: 'moved', a: 300, an: 120, b: 600, bn: 120 }]);
  assert.deepEqual(r.count, { same: 720, content: 0, added: 0, removed: 0, moved: 120 });
  assert.deepEqual(A.carry(r, 610), { pos: 310, sure: true });
});

test('characters read alike are compared by their content', async () => {
  const make = async list => {
    const l = base(list),
      c = E.compileRule({ name: 'Go', content: '0A ..' }, l, l.doc, new Set());
    return E.runLayer(l, [c]);
  };
  const a = await make([1, 2, 10, 5, 0, 3, 4, 10, 9, 0, 6]),
    b = await make([1, 2, 10, 7, 0, 3, 4, 10, 9, 0, 6]),
    r = await align(a, b);
  assert.deepEqual(r.rows, [{ kind: 'content', a: 2, an: 1, b: 2, bn: 1 }]);
  assert.equal(A.carry(r, 3).pos, 3, 'a position inside a character stays inside it');
});

test('places are carried over, and doubtful ones say so', async () => {
  const [x, y] = [random(400), random(400)],
    r = await align(base([...x, 1, 2, 3, ...y]), base([...x, ...y]));
  assert.deepEqual(A.carry(r, 10), { pos: 10, sure: true });
  assert.deepEqual(A.carry(r, 450), { pos: 453, sure: true });
  const gone = await align(base(x), base([...x, ...y]));
  assert.equal(A.carry(gone, 500), null);
});

test('whatever the changes, both files are entirely told', async () => {
  for (let round = 0; round < 60; round++) {
    const small = 3 + draw(6),
      a = Array.from({ length: draw(400) }, () => draw(small)),
      b = [...a];
    for (let n = draw(6); n > 0; n--) {
      const p = draw(b.length + 1),
        cut = b.splice(p, draw(30));
      if (draw(2)) b.splice(draw(b.length + 1), 0, ...cut);
      if (draw(2)) b.splice(p, 0, ...Array.from({ length: draw(20) }, () => draw(small)));
    }
    const r = await align(base(a), base(b)),
      sum = (kinds, k) => r.rows.filter(x => kinds.includes(x.kind)).reduce((n, x) => n + x[k], 0);
    r.to.forEach((j, i) => {
      if (j < 0) return;
      assert.equal(a[i], b[j]);
      assert.equal(r.from[j], i);
    });
    assert.equal(r.count.same + r.count.content + r.count.added, a.length);
    assert.equal(r.count.same + r.count.content + r.count.removed, b.length);
    assert.equal(sum(['added', 'changed'], 'an'), r.count.added);
    assert.equal(sum(['removed', 'changed'], 'bn'), r.count.removed);
    assert.equal(sum(['moved'], 'an'), r.count.moved);
  }
});
