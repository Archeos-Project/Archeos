// Run with: node --test
// The rules below only exist in the tests; the application starts without any rule.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const E = require('../src/engine.js');

const bytes = (...b) => E.makeDoc(Uint8Array.from(b), 'bytes');
const text = s => E.makeDoc(Uint32Array.from(Array.from(s, c => c.codePointAt(0))), 'text');

async function run(doc, layerRules, opts = {}) {
  const layers = [E.baseLayer(doc)];
  const known = new Set(),
    groups = new Set();
  for (const rules of layerRules) {
    const input = layers[layers.length - 1];
    const compiled = rules.map(r => E.compileRule(r, input, doc, known, groups));
    layers.push(await E.runLayer(input, compiled, opts));
    rules.forEach(r => (r.group ? groups : known).add(r.name));
  }
  return layers;
}
// The symbols of a layer: { s, e, name } or { s, e, v }
function symbols(l) {
  const out = [],
    raw = l.doc.raw;
  for (let p = 0; p < raw.length;) {
    const m = l.at(p);
    out.push(m ? { s: m.s, e: m.e, name: E.nameOf(m.t) } : { s: p, e: p + 1, v: raw[p] });
    p = out[out.length - 1].e;
  }
  return out;
}
const show = l =>
  symbols(l)
    .map(x => x.name || String.fromCodePoint(x.v))
    .join(' ');
const showB = l =>
  symbols(l)
    .map(x => x.name || E.hex2(x.v))
    .join(' ');
const all = (doc, l) => E.translate(doc, l, 0, doc.raw.length);
// Translates symbols number i to j - 1
const part = (doc, l, i, j) => {
  const x = symbols(l);
  return E.translate(doc, l, x[i].s, x[j - 1].e);
};
const R = (name, content, more = {}) => ({ name, content, ...more });

test('without rules, a layer is identical to the one below', async () => {
  const l = await run(text('abc'), [[]]);
  assert.equal(show(l[1]), 'a b c');
});

test('spelling: texts, sets, repetitions, alternatives', async () => {
  const l = await run(text('ab12 cd'), [[R('Word', '["a"-"z"]+'), R('Num', '["0"-"9"]{1,}'), R('Space', '" "|"\\t"')]]);
  assert.equal(show(l[1]), 'Word Num Space Word');
});

test('grammar: context required or forbidden on both sides', async () => {
  assert.equal(show((await run(text('xa ya'), [[R('A', '"a"', { before: '"x"' })]]))[1]), 'x A   y a');
  assert.equal(show((await run(text('xa ya'), [[R('A', '"a"', { before: '"x"', beforeNot: true })]]))[1]), 'x a   y A');
  assert.equal(show((await run(text('ab ac'), [[R('A', '"a"', { after: '"b"' })]]))[1]), 'A b   a c');
  assert.equal(show((await run(text('ab ac'), [[R('A', '"a"', { after: '"b"', afterNot: true })]]))[1]), 'a b   A c');
});

test('left context of variable length, read in the right order', async () => {
  const l = await run(text('k12=v 12=v'), [[R('V', '"v"', { before: '"k" ["0"-"9"]+ "="' })]]);
  assert.equal(show(l[1]), 'k 1 2 = V   1 2 = v');
});

test('grammar makes spelling step back', async () => {
  const l = await run(text('aaab'), [[R('X', '"a"+', { after: '"a"' })]]);
  assert.equal(show(l[1]), 'X a b');
});

test('layers: names, content of names, meaning from context', async () => {
  const l = await run(text('if x end'), [
    [R('Word', '["a"-"z"]+'), R('Space', '" "')],
    [R('Key', '<Word="if">|<Word="end">')],
    [R('Block', '<Key> .*? <Key>')]
  ]);
  assert.equal(show(l[2]), 'Key Space Word Space Key');
  assert.equal(show(l[3]), 'Block');
});

test('length given by the content, low or high byte first, from the context', async () => {
  assert.equal(showB((await run(bytes(2, 0xaa, 0xbb, 0xcc), [[R('P', 'n:(.) .{n}')]]))[1]), 'P CC');
  assert.equal(showB((await run(bytes(0, 2, 0xaa, 0xbb, 0xcc), [[R('P', '^ n:(. .) .{n.be}')]]))[1]), 'P CC');
  assert.equal(showB((await run(bytes(2, 0xaa, 0xbb, 0xcc), [[R('P', '.{n}', { before: '^ n:(.)' })]]))[1]), '02 P CC');
  assert.equal(show((await run(text('3:abcd'), [[R('S', 'n:(["0"-"9"]+) ":" .{n}')]]))[1]), 'S d');
});

test('capture reference, repeated groups, position, bits', async () => {
  assert.equal(
    show((await run(text('<b>x</b><b>x</i>'), [[R('T', '"<" t:(["a"-"z"]+) ">" .*? "</" =t ">"')]]))[1]),
    'T < b > x < / i >'
  );
  assert.equal(show((await run(text('abababc'), [[R('G', '("a" "b"){2}')]]))[1]), 'G a b c');
  assert.equal(show((await run(text('aac'), [[R('G', '("a"?){3} "c"')]]))[1]), 'G');
  assert.equal(showB((await run(bytes(1, 1, 1), [[R('H', '@1 01')]]))[1]), '01 H 01');
  assert.equal(showB((await run(bytes(0x50, 0x57, 0x58), [[R('B', '%01010xxx')]]))[1]), 'B B 58');
});

test('priority to the order of the rules, or to the longest match', async () => {
  const rules = [[R('One', '"a"'), R('Two', '"aa"')]];
  assert.equal(show((await run(text('aa'), rules))[1]), 'One One');
  assert.equal(show((await run(text('aa'), rules, { longest: true }))[1]), 'Two');
});

test('nested translation and numeric forms', async () => {
  const doc = bytes(0xb8, 0xfe, 0xff, 0xff, 0xff, 0x90, 0xb8, 1, 0, 0, 0);
  const l = await run(doc, [
    [R('Mov', 'B8 n:(.{4})', { output: 'a = {n.sle}', breakAfter: true })],
    [R('Pair', 'x:(<Mov>) . y:(<Mov>)', { output: '{x}[{y}] {*.pos} {y.hex}' })]
  ]);
  assert.equal(all(doc, l[1]), 'a = -2\n90 a = 1\n');
  assert.equal(all(doc, l[2]), 'a = -2\n[a = 1\n] 0 B8 01 00 00 00');
});

async function out(doc, content, output) {
  const l = await run(doc, [[R('X', content, { output })]]);
  return all(doc, l[1]);
}

test('calculations in the translation', async () => {
  const jump = bytes(0x90, 0xeb, 0xfd); // jump of -3 from position 3
  assert.equal(await out(jump, '^ . EB d:(.)', '{*.end + d.sle :hex}'), '0');
  assert.equal(await out(jump, '^ . EB d:(.)', '{*.end + d.sle + 0x401000 :hex8} {d.pos} {d.end}'), '00401000 2 3');
  const b = bytes(0xd9); // 11 011 001
  assert.equal(await out(b, 'n:(.)', '{(n >> 3) & 7},{n & 7},{n >> 6}'), '3,1,3');
  assert.equal(
    await out(b, 'n:(.)', '{2 + 3 * 4} {(2+3)*4} {10-3-2} {-7/2} {-7 :hex} {~0} {1|6^2} {* * 2} {n%10}'),
    '14 20 5 -3 -7 -1 5 434 7'
  );
  assert.equal(await out(b, 'n:(.)', '{n / 0} {1 << 9999} {n.le :hex4}'), '? ? 00D9');
  assert.equal(await out(b, 'n:(.) z:(.)?|n2:(.)', '{z + 1}'), '?');
  assert.equal(await out(text('n=41'), '"n=" n:(["0"-"9"]+)', '{n + 1}'), '42');
});

test('calculations in lengths', async () => {
  assert.equal(showB((await run(bytes(4, 0, 0xaa, 0xbb, 0xcc), [[R('P', 'n:(. .) .{n - 2}')]]))[1]), 'P CC');
  assert.equal(showB((await run(bytes(1, 0xaa, 0xbb, 0xcc), [[R('P', '^ n:(.) .{n * 2}')]]))[1]), 'P CC');
  assert.equal(showB((await run(bytes(1, 0xaa), [[R('P', '^ n:(.) .{n - 2}')]]))[1]), '01 AA');
});

test('position calculated from the value of a marked character', async () => {
  const doc = bytes(9, 2, 0, 7, 7, 8, 8),
    D = R('Off', '. .', { before: '^ .' });
  assert.equal(showB((await run(doc, [[D], [R('T', '@{3 + <Off>} . .')]]))[2]), '09 Off 07 07 T');
  assert.equal(showB((await run(doc, [[D], [R('T', '. .', { before: '@{<Off> + 3}' })]]))[2]), '09 Off 07 07 T');
  assert.equal(showB((await run(doc, [[D], [R('T', '@{<Off>.be} .')]]))[2]), '09 Off 07 07 08 08');
  // absorbed by a group in layer 2, still readable in layer 3
  const l = await run(doc, [
    [D],
    [R('Head', '^ . <Off>')],
    [R('T', '@{3 + <Off>} .{<Off>}', { output: '{<Off> * 2}' })]
  ]);
  assert.equal(showB(l[3]), 'Head 07 07 T');
  assert.equal(part(doc, l[3], 3, 4), '4');
  assert.equal(showB((await run(bytes(3, 1, 5, 6), [[R('T', '^ n:(.) . . @{n} .')]]))[1]), 'T');
  // the name exists but does not appear: no match, no error
  assert.equal(showB((await run(bytes(1), [[R('Off', 'FF')], [R('T', '@{<Off>} .')]]))[2]), '01');
  assert.throws(() => E.compileRule(R('T', '@{<Nothing>} .'), E.baseLayer(doc), doc, new Set()), /“Nothing”/);
});

test('a group delimits without replacing, and limits the rules restricted to it', async () => {
  const G = R('Head', '"[" .+? "]"', { group: true });
  let l = await run(text('a[aa]a[a]'), [[G], [R('X', '"a"', { inside: 'Head' })]]);
  assert.equal(show(l[1]), 'a [ a a ] a [ a ]');
  assert.deepEqual(l[1].counts, [2]);
  assert.equal(show(l[2]), 'a [ X X ] a [ X ]');
  // ^ $ @+ are relative to the group, and neither the match nor the context leaves it
  l = await run(text('zabcabcz'), [
    [R('G', '"abc"', { group: true })],
    [R('D', '^ .', { inside: 'G' }), R('F', '. $', { inside: 'G' }), R('M', '@+1 .', { inside: 'G' })]
  ]);
  assert.equal(show(l[2]), 'z D M F D M F z');
  l = await run(text('zabz'), [[R('G', '"ab"', { group: true })], [R('T', '.+', { inside: 'G' })]]);
  assert.equal(show(l[2]), 'z T z');
  l = await run(text('zab'), [[R('G', '"ab"', { group: true })], [R('T', '"a"', { inside: 'G', before: '"z"' })]]);
  assert.equal(show(l[2]), 'z a b');
});

test('nested groups, kept in the layers above, usable in calculations', async () => {
  const doc = bytes(9, 9, 1, 2, 3, 4, 9);
  const l = await run(doc, [
    [R('G', '@2 .{4}', { group: true })],
    [R('H', '@+1 .{2}', { group: true, inside: 'G' }), R('P', '^ .', { inside: 'G' })],
    [R('Q', '.+', { inside: 'H', output: '{<G>.pos}|{<G>.end + 0}|{*}' }), R('R', '@{<G>.end} .')]
  ]);
  assert.equal(showB(l[3]), '09 09 P Q 04 R');
  assert.equal(part(doc, l[3], 3, 4), '2|6|02 03');
  // a symbol across the boundary of the group is not part of it
  const m = await run(bytes(1, 2, 3, 4), [
    [R('G', '@1 .{2}', { group: true })],
    [R('C', '03 04')],
    [R('Z', '.', { inside: 'G' }), R('Y', '. $', { inside: 'G' })]
  ]);
  assert.equal(showB(m[3]), '01 Z C');
  const base = E.baseLayer(doc);
  assert.throws(() => E.compileRule(R('X', '.', { inside: 'G' }), base, doc, new Set()), /group/);
  assert.throws(() => E.compileRule(R('X', '[<G> 00]'), base, doc, new Set(), new Set(['G'])), /is a group/);
});

test('dates', async () => {
  assert.equal(await out(bytes(0, 0, 0, 0), 'n:(.{4})', '{n :date}'), '1970-01-01 00:00:00 UTC');
  assert.equal(await out(bytes(0xff, 0xff, 0xff, 0x7f), 'n:(.{4})', '{n.le:date}'), '2038-01-19 03:14:07 UTC');
  assert.equal(await out(bytes(0xff), 'n:(.)', '{n.sle :date}'), '1969-12-31 23:59:59 UTC');
  assert.equal(
    await out(bytes(1), 'n:(.)', '{116444736000000000 / 10000000 - 11644473600 :date}'),
    '1970-01-01 00:00:00 UTC'
  );
  assert.equal(await out(bytes(1), 'n:(.)', '{n << 200 :date} {n / 0 :date}'), '? ?');
});

test('conditions on the value of a marked character', async () => {
  const T = R('Type', '^ .'),
    n = async (first, condition, more) =>
      (await run(bytes(first, 7, 8), [[T], [R('X', '08', { condition, ...more })]]))[2].counts[0];
  assert.equal(await n(2, '<Type> == 2'), 1);
  assert.equal(await n(3, '<Type> == 2'), 0);
  assert.equal(await n(3, '<Type> = 3'), 1);
  assert.equal(await n(3, '<Type> != 3'), 0);
  assert.equal(await n(5, '<Type> >= 2 && <Type> < 6'), 1);
  assert.equal(await n(5, '<Type> < 2 || <Type> > 6'), 0);
  assert.equal(await n(5, '<Type> & 4 == 4'), 1);
  assert.equal(await n(5, '!(<Type> & 2)'), 1);
  assert.equal(await n(5, '3 < <Type>'), 1);
  assert.equal(await n(5, '<Type>.count == 1 && <Type>.pos == 0'), 1);
  assert.equal(await n(0x41, '<Type> == "A"'), 1);
  assert.equal(await n(0x41, '<Type> != "\\x41"'), 0);
  assert.equal(await n(0x41, '<Type> != "AB"'), 1);
});

test('condition and missing value', async () => {
  const c = async condition => (await run(bytes(1, 8), [[R('Abs', 'FF')], [R('X', '08', { condition })]]))[2].counts[0];
  assert.deepEqual(
    [
      await c('<Abs> == 1'),
      await c('<Abs> != 1'),
      await c('<Abs> == "a"'),
      await c('<Abs> != "a"'),
      await c('<Abs>.count == 0')
    ],
    [0, 0, 0, 0, 1]
  );
});

test('condition on the pieces of the rule, with backtracking', async () => {
  assert.equal(showB((await run(bytes(1, 9, 5, 9), [[R('X', 'n:(.) .', { condition: 'n > 3' })]]))[1]), '01 X 09');
  assert.equal(show((await run(text('aaaa'), [[R('X', 'n:("a"+)', { condition: '*.end - *.pos == 2' })]]))[1]), 'X X');
  assert.equal(
    showB((await run(bytes(1, 2, 1, 3), [[R('X', '01', { after: 's:(.)', condition: 's == 3' })]]))[1]),
    '01 02 X 03'
  );
});

test('condition specific to each group', async () => {
  // Three blocks: a type, then two bytes. Only blocks of type 2 contain a Field.
  const doc = bytes(2, 7, 7, 1, 7, 7, 2, 7, 7);
  const rules = c => [
    [R('Block', '. 07 07', { group: true })],
    [R('Type', '^ .', { inside: 'Block' })],
    [R('Field', '07 07', { inside: 'Block', condition: c, output: '{<+Type>}!' })]
  ];
  let l = await run(doc, rules('<+Type> == 2'));
  assert.equal(showB(l[3]), 'Type Field Type 07 07 Type Field');
  assert.equal(part(doc, l[3], 6, 7), '2!');
  assert.equal(showB((await run(doc, rules('<Type> == 2')))[3]), 'Type Field Type Field Type Field');
  l = await run(bytes(9, 1, 0, 9, 2, 0, 0), [
    [R('B', '09 .{2}', { group: true })],
    [R('L', '@+1 .', { inside: 'B' })],
    [R('V', '@+{<+L> + 1} .', { inside: 'B' })]
  ]);
  assert.equal(showB(l[3]), '09 L V 09 L 00 00');
});

test('condition errors are explained', () => {
  const doc = bytes(1),
    base = E.baseLayer(doc);
  const bad = (condition, re) =>
    assert.throws(() => E.compileRule(R('X', '.', { condition }), base, doc, new Set(['T'])), re);
  bad('T == 2', /write <T>/);
  bad('<Z> == 2', /“Z”/);
  bad('<T> ==', /value expected/);
  bad('1 < <T> < 5', /&&/);
  bad('<T>.le == "a"', /text is compared/);
  bad('<T> < "a"', /text is compared/);
  bad('*.count == 1', /counts/);
  assert.equal(E.renameIn('<+T> == 1 && <T> == "<T>"', 'T', 'U'), '<+U> == 1 && <U> == "<T>"');
});

async function ordered(doc, input, rules, opts = {}, below = [new Set(), new Set()]) {
  const seen = i => {
    const s = new Set(below[0]),
      g = new Set(below[1]);
    rules.slice(0, i).forEach(r => (r.group ? g : s).add(r.name));
    return [s, g];
  };
  const r = await E.runOrdered(input, rules, (r, l, i) => E.compileRule(r, l, doc, ...seen(i)), opts);
  r.layer.total = r.counts;
  return r.layer;
}

test('rules one after the other: before, after, content, condition, position', async () => {
  const doc = bytes(0x50, 0x45, 0x64, 0x86, 7, 0, 9);
  const l = await ordered(doc, E.baseLayer(doc), [
    R('Magic', '^ 50 45'),
    R('Machine', '. .', { before: '<Magic>', output: 'm={*.le :hex};' }),
    R('Num', '. .', {
      before: '<Machine>',
      condition: '<Machine> == 0x8664',
      output: 'n={*.le} after {<Machine> :hex};'
    }),
    R('End', '@{<Num>.end} .')
  ]);
  assert.equal(showB(l), 'Magic Machine Num End');
  assert.equal(all(doc, l), '<Magic>m=8664;n=7 after 8664;<End>');
  assert.deepEqual(l.total, [1, 1, 1, 1]);
  assert.equal(l.covered, 7);
});

test('a group can be used by the next rules of the same layer', async () => {
  const doc = text('z[aa]a');
  const l = await ordered(doc, E.baseLayer(doc), [
    R('G', '"[" .+? "]"', { group: true }),
    R('X', '"a"', { inside: 'G' })
  ]);
  assert.equal(all(doc, l), 'z[<X><X>]a');
});

test('a group in a pattern means its whole zone', async () => {
  // A zone between a character and a group, in the same layer
  const doc = bytes(1, 1, 7, 8, 9, 0x50, 0x45, 3);
  const l = await ordered(doc, E.baseLayer(doc), [
    R('Off', '^ . .'),
    R('PE', '50 45 .', { group: true }),
    R('MSDOS', '.+?', { group: true, before: '<Off>', after: '<PE>' }),
    R('End', '.', { inside: 'PE', after: '$' }),
    R('M', '.+', { inside: 'MSDOS' })
  ]);
  assert.equal(all(doc, l), '<Off><M>50 45 <End>');
  assert.deepEqual([E.zonesOf(l, 'PE'), E.zonesOf(l, 'MSDOS')], [[[5, 8]], [[2, 5]]]);
  const t = text('[a][bb]c[a]'),
    G = R('G', '"[" .+? "]"', { group: true });
  const go = async (content, more) => {
    const x = await run(t, [[G], [R('X', content, more)]]);
    return show(x[2]);
  };
  assert.equal(await go('<G>+'), 'X c X');
  assert.equal(await go('<G> "c" <G>'), '[ a ] X');
  assert.equal(await go('"c"', { before: '<G> <G>' }), '[ a ] [ b b ] X [ a ]');
  assert.equal(await go('"["', { before: '<G>', beforeNot: true }), 'X a ] [ b b ] c X a ]');
  assert.equal(await go('<G="[a]">'), 'X [ b b ] c X');
  assert.equal(await go('n:(<G>) .*? =n'), 'X');
  assert.equal(await go('.', { after: '<G>' }), '[ a X [ b b ] X [ a ]');
  // without leaving the group the rule applies in
  assert.equal(await go('"]"', { inside: 'G', after: '<G>' }), '[ a ] [ b b ] c [ a ]');
});

test('a character absorbed in the same layer can still be translated, and read from above', async () => {
  const doc = bytes(1, 2, 3, 4, 5);
  const l = await ordered(doc, E.baseLayer(doc), [
    R('Z', '05', { output: 'z' }),
    R('A', '01', { output: 'a' }),
    R('B', 'x:(<A>) y:(02)', { output: 'b({x},{y})' }),
    R('C', '<B> 03', { output: 'c[{*}]' }),
    R('D', '04', { before: 'q:(<C>)', output: 'd<{q}>' })
  ]);
  assert.equal(all(doc, l), 'c[b(a,02)03]d<c[b(a,02)03]>z');
  const up = await E.runLayer(l, [
    E.compileRule(
      R('U', '<D>', { condition: '<A> == 1 && <A>.count == 1 && <B>.end == 2', output: '{<A>.pos + 0}{*}' }),
      l,
      doc,
      new Set(['A', 'B', 'D'])
    )
  ]);
  assert.equal(all(doc, up), 'c[b(a,02)03]0d<c[b(a,02)03]>z');
  const d = E.describe(doc, l, 0);
  assert.deepEqual([d.c.name, d.kids.at(0).e, d.start, d.end], ['C', 2, 0, 3]);
});

test('a layer knows how many symbols it has and how much is marked', async () => {
  let x = 42;
  const rnd = n => (x = (x * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 60; round++) {
    const doc = bytes(...Array.from({ length: 1 + rnd(1500) }, () => rnd(4)));
    const l = await ordered(doc, E.baseLayer(doc), [
      R('A', '00 .{' + (1 + rnd(400)) + '}'),
      R('B', '01 01+'),
      R('C', '. <A>'),
      R('D', '(<A>|<B>|02)+'),
      R('E', '@' + rnd(9) + ' .{' + rnd(600) + '} .')
    ]);
    const seen = symbols(l),
      marks = seen.filter(m => m.name);
    assert.equal(l.n, seen.length);
    assert.equal(
      l.covered,
      marks.reduce((n, m) => n + m.e - m.s, 0)
    );
    assert.deepEqual(
      l.marks().map(m => m.s),
      marks.map(m => m.s)
    );
  }
});

test('repeated left context at the edge of the file or the group', async () => {
  assert.equal(show((await run(text('aab'), [[R('X', '"b"', { before: '^ "a"+' })]]))[1]), 'a a X');
  assert.equal(
    show(
      (
        await run(text('aaab'), [
          [R('G', '@1 .{3}', { group: true })],
          [R('X', '"b"', { inside: 'G', before: '"a"{3}' })]
        ])
      )[2]
    ),
    'a a a b'
  );
});

test('"until" reaches a distant landmark', async () => {
  const doc = E.makeDoc(new Uint8Array(3e6), 'bytes');
  doc.raw[2.5e6] = 7;
  const l = await run(doc, [[R('F', '07')], [R('G', '^ .+?', { after: '<F>' })]]);
  assert.deepEqual([l[2].at(0).e, l[2].n], [2.5e6, 5e5 + 1]);
});

test('lookup tables', () => {
  const t = E.parseTable('0 = eax\n0x1 = ecx = 1\r\n\n -2 =  minus two ');
  assert.deepEqual(
    [t.errors.length, t.map.get(0n), t.map.get(1n), t.map.get(-2n), t.other],
    [0, 'eax', 'ecx = 1', 'minus two', null]
  );
  assert.deepEqual(
    E.parseTable('0 = a\n0x0 = b\noops\n1F = c\n* = d\n* = e').errors.map(e => e.line),
    [2, 3, 4, 6]
  );
  const doc = bytes(0xc8, 0xfe, 0x05),
    base = E.baseLayer(doc);
  const tables = new Map([
    ['Reg', t],
    ['All', E.parseTable('5 = five\n* = {other}')]
  ]);
  const tr = async output => {
    const c = E.compileRule(R('X', 'n:(.)', { output }), base, doc, new Set(), new Set(), tables);
    const l = await E.runLayer(base, [c]);
    return all(doc, l);
  };
  return Promise.all([
    tr('{Reg[(n >> 3) & 7]};').then(s => assert.equal(s, 'ecx = 1;Reg[7];eax;')),
    tr('{ Reg[n.sle] };').then(s => assert.equal(s, 'Reg[-56];minus two;Reg[5];')),
    tr('{All[n]}{All[1/0]};').then(s => assert.equal(s, '{other}?;{other}?;five?;'))
  ]).then(() => {
    const bad = (output, re) =>
      assert.throws(() => E.compileRule(R('X', 'n:(.)', { output }), base, doc, new Set(), new Set(), tables), re);
    bad('{Nothing[n]}', /no table “Nothing”/);
    bad('{Reg[]}', /value expected/);
    bad('{Reg[z]}', /capture “z”/);
    assert.equal(E.renameTable('Reg[n] {Reg[n]} { Reg[1]} {Regs[n]}', 'Reg', 'R'), 'Reg[n] {R[n]} { R[1]} {Regs[n]}');
  });
});

test('calculation errors are explained', () => {
  const doc = bytes(1),
    base = E.baseLayer(doc);
  const bad = (content, output, re) =>
    assert.throws(() => E.compileRule(R('X', content, { output }), base, doc, new Set()), re);
  bad('n:(.)', '{n +}', /value expected/);
  bad('n:(.)', '{(n}', /parenthesis/);
  bad('n:(.)', '{n.hex + 1}', /not a number/);
  bad('n:(.)', '{z + 1}', /capture “z”/);
  bad('n:(.)', '{n + 1 :oct}', /hex, dec/);
  bad('n:(.)', '{n + 1F}', /0x/);
  bad('n:(.)', '{}', /value expected/);
  bad('n:(.) .{z - 1}', '', /capture “z”/);
  bad('n:(.) .{* - 1}', '', /translation/);
  bad('n:(.) .{n -}', '', /value expected/);
});

test('errors are explained', () => {
  const doc = text('a'),
    base = E.baseLayer(doc),
    none = new Set();
  const bad = (content, re, more) => assert.throws(() => E.compileRule(R('X', content, more), base, doc, none), re);
  bad('', /at least one symbol/);
  bad('"a', /Quotation mark/);
  bad('("a"', /Parenthesis/);
  bad('"a")', /Extra/);
  bad('*', /Nothing to repeat/);
  bad('<Nothing>', /“Nothing”/);
  bad('.{n}', /capture/);
  bad('"a"', /Translation/, { output: '{z}' });
  bad('oops', /Unexpected/);
});

test('an explosive pattern is given up instead of blocking', async () => {
  const l = await run(text('a'.repeat(60)), [[R('X', '(("a"+)+)+ "b"')]]);
  assert.ok(l[1].compiled[0].dead);
});

test('the literal pattern of a selection matches itself', async () => {
  const s = 'é"\\\n\t\x01',
    doc = text(s),
    l = await run(doc, [[R('X', E.literal(doc, E.baseLayer(doc), 0, s.length))]]);
  assert.equal(show(l[1]), 'X');
});

test('renaming does not touch texts', () => {
  assert.equal(E.renameIn('<A> "<A>" <A="x"> <AB>', 'A', 'Z'), '<Z> "<A>" <Z="x"> <AB>');
});

const exe = 'C:/Windows/System32/notepad.exe';
test('on a real .exe: rules written by hand, no byte lost', { skip: !fs.existsSync(exe) }, async () => {
  const doc = E.makeDoc(new Uint8Array(fs.readFileSync(exe)), 'bytes');
  const t0 = Date.now();
  const l = await run(doc, [
    [
      R('Signature', '^ 4D 5A'),
      R('Text', '[20-7E]{5,} 00', { output: '"{*.txt}"' }),
      R('Empty', '00{8,}'),
      R('Call', 'E8 d:(.{4})', { output: 'call {d.sle}', breakAfter: true })
    ],
    [R('Header', '<Signature> .*? <Text>')]
  ]);
  for (const x of l.slice(1)) {
    const seen = symbols(x);
    assert.equal(seen[seen.length - 1].e, doc.raw.length);
    assert.equal(seen.length, x.n);
  }
  assert.equal(E.nameOf(l[2].at(0).t), 'Header');
  const target = await run(doc, [
    [R('Off', '@3C .{4}')],
    [R('Target', '@{<Off>} .{4}'), R('Target40', '@{0x40 + <Off>} .{4}')]
  ]);
  const where = r => {
    const { s } = target[2].marks().find(m => m.c === target[2].compiled[r]);
    return s.toString(16) + ': ' + E.rawHex(doc, s, s + 4);
  };
  console.log('<Off> -> ' + where(0) + '; 0x40 + <Off> -> ' + where(1));
  const dated = await run(doc, [[R('Off', '@3C .{4}')], [R('Date', '@{<Off> + 8} n:(.{4})', { output: '{n :date}' })]]);
  const at = dated[2].marks().find(m => E.nameOf(m.t) === 'Date');
  console.log('<Off> + 8 -> ' + E.translate(doc, dated[2], at.s, at.e));
  // A call decoded correctly targets the inside of the file: the target displayed must be end + offset
  const calls = await run(doc, [[R('Call', 'E8 d:(.{4})', { output: '{*.end + d.sle :hex}' })]]);
  const view = new DataView(doc.raw.buffer, doc.raw.byteOffset);
  let checked = 0;
  for (const m of calls[1].marks()) {
    const want = m.s + 5 + view.getInt32(m.s + 1, true);
    assert.equal(
      E.translate(doc, calls[1], m.s, m.e),
      (want < 0 ? '-' : '') + Math.abs(want).toString(16).toUpperCase()
    );
    checked++;
  }
  assert.ok(checked > 100);
  console.log(doc.raw.length + ' bytes, 2 layers, ' + (Date.now() - t0) + ' ms, matches: ' + l[1].counts);
});

test('millions of matches fit in memory, and a rule that is too broad is set aside cleanly', async () => {
  const raw = new Uint8Array(6e6).fill(0x48);
  for (let i = 1; i < raw.length; i += 3) raw[i] = 0x50 + (i & 7);
  const doc = E.makeDoc(raw, 'bytes'),
    before = process.memoryUsage().heapUsed;
  const l = await run(doc, [[R('REX', '[40-4F]')], [R('PUSH', '[50-57]')], [R('PR', '<REX> <PUSH>')]]);
  assert.deepEqual(
    l.map(x => x.count),
    [0, 4e6, 6e6, 4e6]
  );
  assert.ok(process.memoryUsage().heapUsed - before < 60e6);
  assert.equal(E.nameOf(l[3].at(1).t), 'PR');
  const c = E.compileRule(R('All', '.'), l[0], doc, new Set());
  l[0].total = 159e6;
  const full = await E.runLayer(l[0], [c]);
  assert.ok(c.flooded);
  assert.equal(full.count, 0);
});

const chainOf = async (doc, rules, resume, groups = []) => {
  const base = E.baseLayer(doc),
    g = groups.length
      ? await E.runLayer(
          base,
          groups.map(r => E.compileRule(r, base, doc, new Set()))
        )
      : base,
    names = new Set(groups.map(r => r.name));
  return E.runChain(
    g,
    rules.map(r => E.compileRule(r, g, doc, new Set(), names)),
    { resume: resume ? E.compileRule(R('', resume), g, doc, new Set(), names) : null }
  );
};
test('in sequence: a rule never starts in the middle of another one, and the unknown stops the reading', async () => {
  const doc = bytes(0x50, 0x48, 0x8d, 0x74, 0x24, 0x48, 0x8b, 0x4e, 0xcc, 0x50, 0x51);
  const push = R('PUSH', '[50-57]'),
    mov = R('MOV', '48 8B .');
  assert.equal(showB(await chainOf(doc, [push, mov])), 'PUSH 48 8D 74 24 48 8B 4E CC 50 51');
  const l = await chainOf(doc, [push, mov], 'CC');
  assert.equal(showB(l), 'PUSH 48 8D 74 24 48 8B 4E CC PUSH PUSH');
  assert.deepEqual([...l.stops], [1]);
  assert.equal(l.stopCount, 1);
  assert.equal(showB(await chainOf(doc, [push, mov, R('LEA', '48 8D .{3}')], 'CC')), 'PUSH LEA 8B 4E CC PUSH PUSH');
});
test('in sequence: the reading starts at each group and does not leave it', async () => {
  const doc = bytes(9, 1, 1, 2, 1, 9, 1, 1, 1, 1),
    G = { ...R('G', '09 .{4}'), group: true };
  const l = await chainOf(
    doc,
    [
      { ...R('A', '01'), inside: 'G' },
      { ...R('H', '09'), inside: 'G' }
    ],
    '',
    [G]
  );
  assert.equal(showB(l), 'H A A 02 01 H A A A A');
  assert.deepEqual([...l.stops], [3]);
});
test('in sequence: identical to a naive reading on random bytes', async () => {
  const rules = [R('A', '00 .'), R('B', '[01 02] n:(.) .{n & 3}'), R('C', '%000001xx')];
  const naive = (b, resume) => {
    const out = [],
      stops = [];
    for (let p = 0; p < b.length;) {
      let e = -1;
      if (b[p] === 0) e = p + 2;
      else if (b[p] === 1 || b[p] === 2) e = p + 2 + (b[p + 1] & 3);
      else if (b[p] >> 2 === 1) e = p + 1;
      if (e > 0 && e <= b.length) {
        out.push(p + '-' + e);
        p = e;
        continue;
      }
      stops.push(p);
      const q = resume ? b.indexOf(3, p) : -1;
      if (q < 0) break;
      p = q + 1;
    }
    return [out, stops];
  };
  for (let i = 0; i < 300; i++) {
    const b = Uint8Array.from({ length: 200 }, () => Math.random() * 9),
      l = await chainOf(E.makeDoc(b, 'bytes'), rules, i & 1 ? '03' : '');
    assert.deepEqual([l.marks().map(m => m.s + '-' + m.e), [...l.stops]], naive(b, i & 1));
  }
});
test('reusable pieces can be inserted everywhere, and errors name them', () => {
  const pieces = new Map([
    ['MEM', 'm:(.) d:(.{m & 1})'],
    ['N', 'm | 8'],
    ['REG', 'Regs[#N]'],
    ['TXT', '{Regs[#N]} !'],
    ['X', '#Y'],
    ['Y', '#X']
  ]);
  const f = r => E.expandRule({ content: '', output: '', ...r }, pieces);
  assert.equal(f({ content: '8B #MEM "#MEM"' }).content, '8B (m:(.) d:(.{m & 1})) "#MEM"');
  assert.equal(
    f({ output: '#1 #unknown {#REG} {#N + 1} {#TXT} #TXT \\#N' }).output,
    '#1 #unknown {Regs[(m | 8)]} {(m | 8) + 1} {Regs[(m | 8)]} ! {Regs[(m | 8)]} ! \\#N'
  );
  assert.equal(f({ condition: '#N == 9' }).condition, '(m | 8) == 9');
  assert.throws(() => f({ content: '#Z' }), /Spelling: no reusable piece “Z”/);
  assert.throws(() => f({ content: '#X' }), /contains itself/);
  const doc = bytes(0x8b, 1, 7),
    l = E.baseLayer(doc),
    c = E.compileRule(
      f({ name: 'M', content: '8B #MEM', output: 'r {#REG}' }),
      l,
      doc,
      new Set(),
      new Set(),
      new Map([['Regs', E.parseTable('9=nine')]])
    );
  assert.equal(E.preview(doc, c, 0, c.match(0)), 'r nine');
});

test('in sequence: ruling out rules by their first bytes changes nothing', async () => {
  const content = [
    '[40-41]? 42 .',
    '(40 | 41 42) 43',
    'n:(.) 42 .{n & 1}',
    '[^40] 41+',
    '42{2} 40*',
    '(41 40?){1,2} 43',
    '<M> 42',
    '40 . 41 [42 43]',
    'a:(43) =a',
    '%0100001x 40',
    '40',
    '[41-43]'
  ];
  for (let i = 0; i < 400; i++) {
    const b = Uint8Array.from({ length: 80 }, () => 0x40 + Math.random() * 4),
      doc = E.makeDoc(b, 'bytes'),
      base = E.baseLayer(doc);
    const l = await E.runLayer(base, [E.compileRule(R('M', '43 40 41'), base, doc, new Set())]),
      names = new Set(['M']);
    const rules = content
      .map((c, k) => ({ ...R('R' + k, c), after: k === 10 ? '41 [42 <M>]' : '' }))
      .sort(() => Math.random() - 0.5);
    const make = blind =>
      E.runChain(
        l,
        rules.map(r => {
          const c = E.compileRule(r, l, doc, names);
          if (blind) c.openings = [[]];
          return c;
        }),
        {}
      );
    const [x, y] = [await make(false), await make(true)];
    assert.deepEqual([[...x.S], [...x.E], x.counts, [...x.stops]], [[...y.S], [...y.E], y.counts, [...y.stops]]);
  }
});
test('short and long numbers, both ways, signed or not', () => {
  const raw = Uint8Array.from([0xff, 0x80, 0x01, 0x7f, 0xfe, 0x90, 0x12, 0x88]),
    doc = E.makeDoc(raw, 'bytes'),
    v = Buffer.from(raw);
  for (let n = 1; n <= 6; n++)
    assert.deepEqual(
      ['le', 'be', 'sle', 'sbe'].map(m => E.number(doc, 0, n, m)),
      [v.readUIntLE(0, n), v.readUIntBE(0, n), v.readIntLE(0, n), v.readIntBE(0, n)].map(BigInt)
    );
  assert.deepEqual(
    ['le', 'be', 'sle', 'sbe'].map(m => E.number(doc, 0, 8, m)),
    [v.readBigUInt64LE(), v.readBigUInt64BE(), v.readBigInt64LE(), v.readBigInt64BE()]
  );
});

test('masked rules: the first rule chosen at the same place is named, as when trying everything', async () => {
  const content = ['40', '40 41', '[40-41]? 42', '41', '41 .', '42 43', '43+', '<M> 41', '43 40 .'];
  for (let i = 0; i < 300; i++) {
    const doc = E.makeDoc(
        Uint8Array.from({ length: 60 }, () => 0x40 + Math.random() * 4),
        'bytes'
      ),
      base = E.baseLayer(doc),
      names = new Set(['M']);
    const l = await E.runLayer(base, [E.compileRule(R('M', '43 40 41'), base, doc, new Set())]);
    const rules = content.map((c, k) => R('R' + k, c)).sort(() => Math.random() - 0.5),
      make = () => rules.map(r => E.compileRule(r, l, doc, names));
    const x = i & 1 ? await E.runChain(l, make()) : await E.runLayer(l, make()),
      idle = make().map((c, r) => (x.counts[r] ? null : c));
    const naive = idle.flatMap((c, r) => {
      const j = c ? [...x.S].findIndex(p => c.match(p) >= 0) : -1;
      return j < 0 ? [] : [[r, x.K[j], x.S[j]]];
    });
    assert.deepEqual(
      (await E.findMasked(x, idle)).map(m => [m.r, m.by, m.p]).sort((a, b) => a[0] - b[0]),
      naive
    );
  }
});
test('stops grouped by their first symbols', async () => {
  const l = await chainOf(bytes(1, 2, 0xcc, 1, 3, 0xcc, 7, 0xcc, 1, 2, 0xcc, 1), [R('A', '07')], 'CC');
  assert.deepEqual(await E.groupStops(l, 1), [
    ['01', 4, 0],
    ['CC', 1, 7]
  ]);
  assert.deepEqual(await E.groupStops(l, 2), [
    ['01 02', 2, 0],
    ['01 03', 1, 3],
    ['CC 01', 1, 7],
    ['01', 1, 11]
  ]);
  const t = await chainOf(
    E.makeDoc(
      Uint32Array.from([97, 34, 98], c => c),
      'text'
    ),
    [R('A', '"z"')]
  );
  assert.deepEqual(await E.groupStops(t, 2), [['"a\\""', 1, 0]]);
});
test('rules that start with anything do not fill the memory', async () => {
  const b = new Uint8Array(4e6);
  let x = 7;
  for (let i = 0; i < b.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    b[i] = x >> 16;
  }
  global.gc && gc();
  const rules = ['. . . 00 {3}'.replace(' {', '{'), '. . . 01{3}', '. . . 02{3}', '.'].map((c, k) => R('R' + k, c)),
    from = process.memoryUsage().heapUsed;
  const l = await chainOf(E.makeDoc(b, 'bytes'), rules);
  assert.equal(l.stopCount, 0);
  assert.ok(process.memoryUsage().heapUsed - from < 150e6);
});

test('<Name[3]>: the value of the third of this name', async () => {
  const doc = E.makeDoc(Uint8Array.from([1, 10, 1, 20, 1, 30, 9, 9]), 'bytes'),
    base = E.baseLayer(doc),
    r = (name, content, more) => ({
      id: name,
      name,
      content,
      before: '',
      after: '',
      output: '',
      condition: '',
      inside: '',
      ...more
    });
  const one = await E.runLayer(base, [E.compileRule(r('V', '.', { before: '01' }), base, doc, new Set())]);
  const text = async output => {
    const l = await E.runLayer(one, [E.compileRule(r('F', '09', { output }), one, doc, new Set(['V']))]);
    return E.translate(doc, l, 6, 7);
  };
  assert.equal(await text('{<V[1]>} {<V[3]>} {<V[4]> + 5} {<V>} {<V[2]>.pos}'), '10 30 5 10 3');
  for (const bad of ['{<V[0]>}', '{<V[2]>.count}']) await assert.rejects(() => text(bad), /calculation/);
  assert.equal(E.renameIn('<V[2]> + <V> + <VV[2]>', 'V', 'W'), '<W[2]> + <W> + <VV[2]>');
});

test('a repeated sub-calculation gives the same result at each evaluation', () => {
  const v = '(a.sle * 3 - b.le)',
    long =
      [1, 2, 3, 4].map(k => `(${v} >= ${k * 10} && ${v} < ${k * 10 + 7}) * (${v} - ${k})`).join(' + ') +
      ` + ${v} / (b.le % 3)`;
  const x = E.parseExpr(long);
  assert.ok(x.refs.length <= 3 + 1);
  for (let a = -9; a < 30; a++)
    for (let b = 0; b < 9; b++) {
      const t = a * 3 - b;
      const want =
        b % 3 === 0
          ? null
          : BigInt(
              [1, 2, 3, 4].reduce((n, k) => n + (t >= k * 10 && t < k * 10 + 7 ? t - k : 0), 0) +
                Math.trunc(t / (b % 3))
            );
      assert.equal(
        x.eval(r => BigInt(r.name === 'a' ? a : b)),
        want
      );
      const n = x.eval.n(r => (r.name === 'a' ? a : b));
      assert.equal(Number.isNaN(n) ? null : BigInt(n), want);
    }
});

const rule = (name, content, more = {}) => ({
  id: name,
  name,
  content,
  before: '',
  after: '',
  output: '',
  condition: '',
  inside: '',
  ...more
});
// A small format: 2 ranges (start, size, position), then texts
const mapped = () => {
  const raw = new Uint8Array(64);
  raw.set([0x10, 8, 32, 0x20, 8, 40, 0x21, 0x11]);
  raw.set(new TextEncoder().encode('hello\0'), 33);
  raw.set(new TextEncoder().encode('éxé\0'), 41);
  const d = E.makeDoc(raw, 'bytes');
  const names = new Set(['Start', 'Size', 'Place']);
  const at = (p, name) => rule(name, '@' + p.toString(16) + ' .');
  return {
    d,
    names,
    rules: [at(0, 'Start'), at(1, 'Size'), at(2, 'Place'), at(3, 'Start'), at(4, 'Size'), at(5, 'Place')]
  };
};

test('map, read and :text follow an address', async () => {
  const { d, names, rules } = mapped();
  const l = await E.runLayer(
    E.baseLayer(d),
    rules.map(r => E.compileRule(r, E.baseLayer(d), d, new Set(), new Set(), new Map()))
  );
  const tables = new Map([['Rights', E.parseTable('1 = read\n2 = write\n0 = nothing')]]);
  const show = (content, output) => {
    const c = E.compileRule(rule('X', content, { output }), l, d, names, new Set(), tables),
      s = c.next(0);
    return E.preview(d, c, s, c.match(s));
  };
  const map = 'map(v, <Start>, <Size>, <Place>)';
  assert.equal(
    show('@6 v:(.)', `{${map}} {${map} :text} {read(${map}, 2) :hex} {read_be(${map}, 2) :hex}`),
    '41 éxé A9C3 C3A9'
  );
  assert.equal(show('@7 v:(.)', `{${map} :text} {${map} :text, 2 + 1} {${map} :texte16, 1}`), 'hello hel 敨');
  assert.equal(show('@7 v:(.)', '{map((v), (<Start>, <Size>, <Place>))} {read(((1 + 1)), 1)}'), '33 32');
  assert.equal(show('@1 v:(.)', 'a{v :sign}b{v - 8 :sign}c{v - 9 :sign}'), 'a + 8bc - 1');
  // Outside any range, or outside the file: impossible
  assert.equal(show('@2 v:(.)', `{${map} + 8}|{read(64, 1)}|{read(60, 8)}|{read(0, 9)}`), '48|?|?|?');
  assert.equal(show('@1 v:(.)', `{${map}}|{${map} :text}|{${map} :place}`), '?||');
  assert.equal(
    show('@1 v:(.)', '{v - 5 :hex} {Rights[v - 5] :flags} {Rights[v - 8] :flags} {Rights[v + 1] :flags}'),
    '3 read, write nothing read, 0x8'
  );
  assert.throws(() => show('v:(.)', '{map(v, <Start>)}'), /expects 4 values/);
  assert.throws(() => show('v:(.)', '{map(v, <Start>, <Size>, 3)}'), /three character names/);
  assert.throws(() => show('v:(.)', '{map(v, <Start>, <Size>, <Nothing>)}'), /Nothing/);
  // In a pattern and a condition, and in the same way for the fast search of links
  const lead = E.compileRule(
    rule('Y', '@+0 v:([20 21 11])', { output: `{${map} :place}`, condition: `read(${map}, 1) != 0` }),
    l,
    d,
    names,
    new Set(),
    tables
  );
  assert.equal(lead.match(6), -1);
  const some = E.compileRule(
    rule('Y', 'v:([21 11])', { output: `{${map} :place}`, condition: `read(${map}, 1) != 0` }),
    l,
    d,
    names,
    new Set(),
    tables
  );
  const links = await E.findLinks(await E.runLayer(l, [some]));
  assert.deepEqual(
    [[...links.from], [...links.to]],
    [
      [7, 6],
      [33, 41]
    ]
  );
  const chain = await E.runChain(
    l,
    [E.compileRule(rule('Z', 'v:(.)', { output: `{${map} :place}` }), l, d, names, new Set(), tables)],
    {}
  );
  const all = await E.findLinks(chain);
  for (let i = 0; i < all.from.length; i++) {
    const v = d.raw[all.from[i]];
    assert.equal(all.to[i], v < 0x18 ? v + 16 : v + 8);
  }
  assert.ok(all.from.length >= 2);
});

test('a rule gives a name to a place', async () => {
  const { d, names, rules } = mapped();
  const l = await E.runLayer(
    E.baseLayer(d),
    rules.map(r => E.compileRule(r, E.baseLayer(d), d, new Set(), new Set(), new Map()))
  );
  const map = 'map(v, <Start>, <Size>, <Place>)',
    make = more => E.compileRule(rule('Name', 'v:([21 11])', more), l, d, names, new Set(), new Map());
  const two = await E.runLayer(l, [
    E.compileRule(
      rule('Name', 'v:([21 11])', { output: `{${map} :place}`, place: map, placeName: `word {${map} :text}` }),
      l,
      d,
      names,
      new Set(),
      new Map()
    )
  ]);
  const lists = await E.findPlaces(two);
  d.places = new E.Places(new Map(), lists);
  assert.deepEqual(
    [d.places.get(41), d.places.get(33), d.places.get(34), d.places.size],
    ['word éxé', 'word hello', '', 2]
  );
  assert.equal(E.translate(d, two, 6, 8), 'word éxéword hello');
  assert.match(E.translate(d, two, 32, 35, true), /^00\nword hello :\n68 65/);
  // The person's own name wins
  d.places = new E.Places(new Map([[33, 'my own']]), lists);
  assert.equal(E.translate(d, two, 6, 8), 'word éxémy own');
  assert.throws(() => make({ place: '*.pos' }), /the name to give it/);
  assert.throws(() => make({ place: 'w', placeName: 'x' }), /“w” does not exist/);
});

test('a rule given up along the way does not disturb the fast reading', async () => {
  const raw = new Uint8Array(200000);
  let x = 12345;
  for (let i = 0; i < raw.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = i > 90000 && i < 92000 ? 0x10 : [0x10, 0x11, 0x20, 0x33, 0x41, 0x7f, 0x90, 0xc3][(x >> 16) & 7];
  }
  const d = E.makeDoc(raw, 'bytes'),
    base = E.baseLayer(d),
    of = () =>
      [
        rule('Costly', '10 ([10 11] | 10 [10 11]){2,60} FE'),
        rule('Calc', '[33 41] v:(...)', { condition: '(v * v + 3) % 5 == 4' }),
        rule('Aligned', '20 a:(.)', { condition: '*.pos % 4 == 0 && a < 0x40' }),
        rule('Two', '[10 20 33] .'),
        rule('One', '.')
      ].map(r => E.compileRule(r, base, d, new Set(), new Set(), new Map()));
  const rules = of(),
    fast = await E.runChain(base, rules, {}),
    slow = await E.runChain(base, of(), { plain: true });
  assert.ok(rules[0].dead);
  assert.ok(fast.counts[1] > 2000 && fast.counts[2] > 100);
  assert.deepEqual([...fast.counts], [...slow.counts]);
  assert.deepEqual(fast.S, slow.S);
  assert.deepEqual(fast.E, slow.E);
  assert.deepEqual(fast.K, slow.K);
});

test('a position in a condition is checked without changing the result', () => {
  const d = E.makeDoc(
      Uint8Array.from({ length: 64 }, (_, i) => i % 7),
      'bytes'
    ),
    base = E.baseLayer(d);
  const at = condition => {
    const c = E.compileRule(rule('X', 'a:(.) .', { condition }), base, d, new Set(), new Set(), new Map());
    return raw64.filter(p => c.match(p) >= 0);
  };
  const raw64 = Array.from({ length: 64 }, (_, i) => i),
    keep = f => raw64.filter(p => p < 63 && f(p, p % 7));
  assert.deepEqual(
    at('*.pos % 4 == 0 && a > 2'),
    keep((p, a) => p % 4 === 0 && a > 2)
  );
  assert.deepEqual(
    at('*.pos % 4 == 0 || a > 2'),
    keep((p, a) => p % 4 === 0 || a > 2)
  );
  assert.deepEqual(
    at('*.pos < 8 && (a > 2 || *.pos == 1) && *.pos != 5'),
    keep((p, a) => p < 8 && (a > 2 || p === 1) && p !== 5)
  );
  assert.deepEqual(
    at('a == 1 || *.pos > 8 && *.pos < 20'),
    keep((p, a) => a === 1 || (p > 8 && p < 20))
  );
});

test('a long repetition of several bytes is read in one go, like the general case', async () => {
  const raw = new Uint8Array(60000);
  for (let i = 0; i < 50000; i += 2) raw[i] = 0x41 + (i % 26);
  const d = E.makeDoc(raw, 'bytes'),
    base = E.baseLayer(d),
    of = (l, content, more) => E.compileRule(rule('T', content, more), l, d, new Set(['Mark']), new Set(), new Map());
  const c = of(base, 't:(([20-7E] 00){4,}) 00 00');
  assert.equal(c.match(0), 50002);
  assert.equal(c.exhausted, 0);
  assert.equal(c.match(49994), -1);
  const l = await E.runLayer(base, [E.compileRule(rule('Mark', '@21 .'), base, d, new Set(), new Set(), new Map())]);
  // The same repetition, written so as to go through the general case
  const texts = [
    '([20-7E] 00){2,5}',
    '([20-7E] 00){3}',
    '([20-7E] 00){0,40}',
    '([20-7E] 00){2,300} 47',
    '([41-50] 00 [41-50]){0,2} 00'
  ];
  for (const layer of [base, l])
    for (const t of texts) {
      const a = of(layer, t),
        b = of(layer, t.replace(/^\((.*?)\)/, '($1|FE FE)'));
      for (let p = 0; p < 60; p++) assert.equal(a.match(p), b.match(p), t + ' at ' + p);
    }
});

test('joining the layers gives what the pages show', async () => {
  const raw = Uint8Array.from({ length: 30000 }, (_, i) => ((i * 7919) >> 3) & 15),
    d = E.makeDoc(raw, 'bytes'),
    names = new Set();
  let l = E.baseLayer(d);
  for (const n of 'ABCDEFGHI') names.add(n);
  const rules = ['00 01 .', '[00-03]{2}', '. 07', '@100 .{300}', '<B> <B>', '04 .{0,3} 05', '0F', '<>{3}', '[08-0A]'];
  for (const [i, content] of rules.entries()) {
    l = await E.runLayer(l, [E.compileRule(rule('ABCDEFGHI'[i], content), l, d, names, new Set(), new Map())]);
    const f = l.flat(),
      g = l.flattenPages();
    while (g.more());
    assert.equal(f.n, g.n, content);
    assert.equal(f.n, l.count);
    for (const k of ['S', 'F', 'T']) assert.deepEqual(f[k].subarray(0, f.n), g[k].subarray(0, g.n), content + ' ' + k);
  }
  assert.ok(l.count > 1000);
});
