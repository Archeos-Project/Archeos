const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const S = require('../src/study.js');

const doc = text => E.baseLayer(E.makeDoc(Uint8Array.from(Buffer.from(text, 'latin1')), 'text'));
const bytes = list => E.baseLayer(E.makeDoc(Uint8Array.from(list), 'bytes'));
const read = (layer, ranges = [[0, layer.size]]) => S.read(layer, ranges);
const lines = rows => rows.map(r => `${r.count} ${r.key}`);

test('symbols are counted, with their place in each group', async () => {
  const layer = doc('abc abd xbc'),
    text = await read(layer, [
      [0, 3],
      [4, 7],
      [8, 11]
    ]),
    s = S.symbols(text);
  assert.deepEqual([s.total, s.kinds, s.once, s.ranges, s.cut], [9, 5, 2, 3, false]);
  assert.deepEqual(lines(s.rows), ['3 "b"', '2 "a"', '2 "c"', '1 "d"', '1 "x"']);
  assert.deepEqual(
    S.symbols(text, 'first').rows.map(r => [r.key, r.first]),
    [
      ['"a"', 2],
      ['"x"', 1]
    ]
  );
  assert.deepEqual(
    S.symbols(text, 'last').rows.map(r => [r.key, r.last]),
    [
      ['"c"', 2],
      ['"d"', 1]
    ]
  );
  const near = S.around(text, 'b'.charCodeAt(0));
  assert.deepEqual(lines(near.before), ['2 "a"', '1 "x"']);
  assert.deepEqual(lines(near.after), ['2 "c"', '1 "d"'], 'what is outside the group is not a neighbour');
  assert.equal(near.before[0].times, 3, 'twice out of three times, where chance would give it 2 times out of 9');
});

test('a sequence that repeats is listed once, in its longest form', async () => {
  const text = await read(doc('--hello..hello!!hello??'));
  const r = await S.repeats(text, { min: 2 });
  assert.deepEqual(lines(r.rows), ['3 "hello"']);
  const f = S.places(text, { row: 0 });
  assert.deepEqual(
    [Array.from(f.starts), Array.from(f.ends)],
    [
      [2, 9, 16],
      [7, 14, 21]
    ]
  );
  assert.deepEqual((await S.repeats(text, { min: 6 })).rows, []);
});

test('occurrences do not overlap, and what is in a row is one sequence several times', async () => {
  const text = await read(doc('aaaaaaaaaaaa ababab.abaXaba'));
  const r = await S.repeats(text, { min: 2 });
  assert.ok(!r.rows.some(x => /^"(aa+|(ab){2,}a?|(ba){2,}b?)"$/.test(x.key)), lines(r.rows).join());
  const aba = r.rows.find(x => x.key === '"aba"');
  assert.equal(aba.count, 3, 'once in ababab, and twice after it');
});

test('a sequence never goes from one group to the next', async () => {
  const layer = doc('xaybxayb');
  assert.deepEqual(lines((await S.repeats(await read(layer), { min: 2 })).rows), ['2 "xayb"']);
  const text = await read(layer, [
    [0, 2],
    [2, 6],
    [6, 8]
  ]);
  assert.deepEqual(lines((await S.repeats(text, { min: 2 })).rows), ['2 "xa"', '2 "yb"']);
});

// A slow and simple way to find the same thing
function slowly(s, min) {
  const out = new Map();
  for (let len = min; len <= s.length / 2; len++)
    for (let i = 0; i + len <= s.length; i++) {
      const w = s.slice(i, i + len);
      if (out.has(w)) continue;
      let n = 0;
      for (let p = s.indexOf(w); p >= 0; p = s.indexOf(w, p + len)) n++;
      out.set(w, n);
    }
  return out;
}
test('repetitions agree with a direct search, on texts drawn at random', async () => {
  let seed = 7;
  const draw = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 150; round++) {
    const s = Array.from({ length: 5 + draw(60) }, () => 'abcd'[draw(2 + draw(3))]).join(''),
      all = slowly(s, 2),
      text = await read(doc(s)),
      r = await S.repeats(text, { min: 2, by: ['covers', 'often', 'long'][round % 3] });
    r.rows.forEach((x, i) => {
      const w = JSON.parse(x.key);
      assert.equal(x.count, all.get(w), `${w} in ${s}`);
      const f = S.places(text, { row: i });
      for (let j = 0; j < f.starts.length; j++) assert.equal(s.slice(f.starts[j], f.ends[j]), w);
    });
    // The longest one is not forgotten, unless it is a shorter one in a row
    const longest = [...all]
      .filter(([w, n]) => n > 1 && !/^(.+?)\1+/.test(w))
      .sort((a, b) => b[0].length - a[0].length)[0];
    if (longest && round % 3 === 2)
      assert.ok(
        r.rows.some(x => x.len >= longest[0].length),
        `${longest[0]} in ${s}`
      );
  }
});

test('characters made by rules are studied like raw symbols', async () => {
  const base = bytes([1, 2, 3, 1, 2, 4, 1, 2, 3]),
    c = E.compileRule({ name: 'Pair', content: '01 02' }, base, base.doc, new Set()),
    layer = await E.runLayer(base, [c]),
    text = await read(layer);
  assert.deepEqual(lines(S.symbols(text).rows), ['3 <Pair>', '2 03', '1 04']);
  const r = await S.repeats(text, { min: 2 });
  assert.deepEqual(lines(r.rows), ['2 <Pair> 03']);
  assert.deepEqual(Array.from(S.places(text, { row: 0 }).ends), [3, 9]);
});

test('examples give the pattern that fits them all', async () => {
  const layer = doc('cat12. cot7. cut345.'),
    ask = (ranges, open) => S.pattern(layer, ranges, { open });
  const same = [
    [0, 3],
    [7, 10],
    [13, 16]
  ];
  assert.equal((await ask(same)).pattern, '"c" ["a" "o" "u"] "t"');
  assert.equal((await ask(same, true)).pattern, '"c" . "t"');
  const all = [
    [0, 6],
    [7, 12],
    [13, 20]
  ];
  assert.equal((await ask(all, true)).pattern, '"c" . "t" .{1,3} "."');
  assert.deepEqual(await ask([[0, 3]]), { problem: 'few' });
});

test('whatever the examples, their pattern recognizes each of them', async () => {
  let seed = 11;
  const draw = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const list = Array.from({ length: 2 + draw(3) }, () =>
        Array.from({ length: 1 + draw(12) }, () => 'ab"\\\n'[draw(5)]).join('')
      ),
      layer = doc(list.join('|'));
    let p = 0;
    const ranges = list.map(s => [p, (p += s.length + 1) - 1]);
    for (const open of [false, true]) {
      const { pattern } = await S.pattern(layer, ranges, { open });
      for (const s of list) {
        const alone = doc(s),
          c = E.compileRule({ name: 'x', content: `^ ${pattern} $` }, alone, alone.doc, new Set()),
          f = await E.findAll(alone, c);
        assert.equal(f.starts.length, 1, `${pattern} for ${JSON.stringify(s)}`);
      }
    }
  }
});
