const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const { Session } = require('../src/session.js');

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
const layer = (ordered, ...rules) => ({ id: 'l', ordered, longest: false, rules });
const project = (...layers) => ({ layers, tables: [], colors: {} });

function start(bytes, mode = 'bytes') {
  const got = [],
    s = new Session(m => got.push(m));
  s.open({ id: 1, bytes: Uint8Array.from(bytes), mode, encoding: 'utf-8' });
  let seq = 0;
  const ask = async state => {
    got.length = 0;
    s.state({
      seq: ++seq,
      file: 1,
      view: 0,
      cols: 30,
      content: false,
      chars: false,
      coreHeight: 0,
      edit: null,
      ...state
    });
    while (s.running) await new Promise(r => setImmediate(r));
    const last = t => got.filter(m => m.type === t).pop();
    assert.equal(last('crash'), undefined);
    return { scene: last('scene'), info: last('info'), test: last('test'), core: last('core') };
  };
  return { s, ask };
}
// Expands the blocks into lines [position, heading?]
function linesOf({ blocks, lines, S }) {
  const out = [],
    n = blocks.line.length;
  for (let b = 0; b < n; b++)
    for (let l = blocks.line[b], j = 0; l < (b + 1 < n ? blocks.line[b + 1] : lines); l++, j++)
      out.push([
        blocks.step[b] === E.BY_MARK ? S[blocks.mark[b] + j] : blocks.pos[b] + j * blocks.step[b],
        !blocks.step[b]
      ]);
  return out;
}

test('changing a translation keeps the matches already found', async () => {
  const { s, ask } = start([1, 2, 3, 1, 9, 1]),
    text = () => E.translate(s.doc, s.layers[1].layer, 0, 6);
  const of = (...rules) => ({ project: project({ ...layer(false, ...rules), chain: true, resume: '09' }) });
  const A = rule('A', '01', { output: 'one ' }),
    B = rule('B', 'x:(02) 03', { output: 'two ' });
  await ask(of(A, B));
  const first = s.layers[1].layer;
  assert.equal(text(), 'one two one 09 one ');
  const { info } = await ask(of(A, { ...B, output: '{x.le}!', breakAfter: true }));
  assert.equal(text(), 'one 2!\none 09 one ');
  assert.equal(s.layers[1].layer.S, first.S);
  assert.equal(info.layers[1].stops, 1);
  await ask(of(A, B));
  assert.equal(s.layers[1].layer, first);
  await ask(of(A, { ...B, content: '02', output: '{*.le}!' }));
  assert.notEqual(s.layers[1].layer.S, first.S);
  assert.equal(text(), 'one 2!03 01 09 one ');
});

test('an unchanged rule is not calculated again, and undoing is immediate', async () => {
  const { s, ask } = start([1, 2, 3, 4, 5, 6]);
  const A = rule('A', '01'),
    B = rule('B', '02', { before: '<A>' }),
    C = rule('C', '03', { before: '<B>' });
  await ask({ project: project(layer(true, A, B, C)) });
  const first = s.layers[1];
  assert.deepEqual(first.counts, [1, 1, 1]);
  await ask({ project: project(layer(true, A, B, { ...C, content: '03 04' })) });
  assert.equal(s.layers[1].steps[2], first.steps[2]);
  assert.notEqual(s.layers[1].layer, first.layer);
  await ask({ project: project(layer(true, A, B, C)) });
  assert.equal(s.layers[1].layer, first.layer);
});

test('the display follows the current rule, and the attempt gives a preview', async () => {
  const { ask } = start([0x50, 0x45, 0x64, 0x86, 7]);
  const p = project(layer(true, rule('Magic', '50 45'), rule('End', '07')));
  const edit = {
    k: 1,
    index: 1,
    id: 'x',
    key: 9,
    draft: rule('Machine', '. .', { before: '<Magic>', output: '{*.le :hex}' })
  };
  const r = await ask({ project: p, edit });
  assert.equal(r.scene.prefix, true);
  assert.deepEqual([...r.scene.S], [0]);
  assert.deepEqual([[...r.test.starts], [...r.test.ends], r.test.preview, r.test.editing], [[2], [4], '8664', 9]);
  assert.deepEqual(r.test.names, [{ name: 'Magic', group: false, count: 1, s: 0, e: 2 }]);
});

test('a name from the same layer is explained', async () => {
  const { ask } = start([1, 2]),
    two = [rule('B', '02', { before: '<A>' }), rule('A', '01')];
  assert.match((await ask({ project: project(layer(false, ...two)) })).info.errors.B, /one after the other/);
  assert.match((await ask({ project: project(layer(true, ...two)) })).info.errors.B, /Move its rule/);
  assert.match(
    (await ask({ project: project(layer(true, { ...two[1], off: true }, two[0])) })).info.errors.B,
    /turned off/
  );
});

test('a modified table changes the translation without calculating anything again', async () => {
  const { s, ask } = start([1]);
  const p = text => ({
    ...project(layer(false, rule('A', '.', { output: '{T[*]}' }))),
    tables: [{ id: 't', name: 'T', text }]
  });
  await ask({ view: 1, project: p('1 = uno') });
  const before = s.layers[1].layer;
  assert.equal((await s.ask({ what: 'inspect', p: 0 })).text, 'uno');
  await ask({ view: 1, project: p('1 = one') });
  assert.equal(s.layers[1].layer, before);
  assert.equal((await s.ask({ what: 'inspect', p: 0 })).text, 'one');
});

test('splitting into lines: same lines as when moving forward symbol by symbol', async () => {
  let x = 5;
  const rnd = n => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) % 1000003) % n;
  for (let round = 0; round < 300; round++) {
    const mode = rnd(2) ? 'bytes' : 'text',
      cols = 20 + rnd(30);
    const raw = Array.from({ length: 1 + rnd(400) }, () =>
      mode === 'text' ? [97, 98, 10, 99, 100, 101, 102][rnd(7)] : rnd(5)
    );
    const { s, ask } = start(raw, mode),
      one = mode === 'text' ? '"a"' : '01';
    const p = project(
      layer(
        true,
        rule('Zone', one + ' .{' + rnd(40) + '} .', { group: true }),
        rule('Sub', '^ .', { group: true, inside: 'Zone' }),
        rule('Name', one + ' .', { breakAfter: !rnd(2) }),
        rule('Long', (mode === 'text' ? '"b"' : '02') + ' .{' + (1 + rnd(60)) + '}')
      )
    );
    const { scene } = await ask({ view: 1, cols, project: p }),
      l = s.layers[1].layer;
    // Naive reference
    const zones = scene.zones,
      cuts = new Set(zones.flatMap(z => [z.a, z.b])),
      want = [];
    const open = q => {
      if (zones.some(z => z.a === q)) want.push([q, true]);
      want.push([q, false]);
    };
    let w = 0,
      brk = true;
    for (let q = 0; q < raw.length;) {
      const m = l.at(q),
        width = m ? E.nameOf(m.t).length + 3 : mode === 'text' ? 1 : 3;
      if (brk || cuts.has(q) || (w + width > cols && w > 0)) {
        open(q);
        w = 0;
      }
      w += width;
      brk = m ? p.layers[0].rules.find(r => r.name === E.nameOf(m.t)).breakAfter : mode === 'text' && raw[q] === 10;
      q = m ? m.e : q + 1;
    }
    assert.deepEqual(linesOf(scene), want, 'round ' + round);
  }
});

test('changing a translation, even by adding a piece to it, reads nothing again and redraws nothing', async () => {
  const posted = [],
    s = new Session(m => posted.push(m.type)),
    pieces = [{ id: 'm', name: 'M', text: '1 + 1' }];
  const ask = async output => {
    posted.length = 0;
    s.state({
      seq: 1,
      file: 1,
      view: 1,
      cols: 80,
      coreHeight: 0,
      edit: null,
      project: { tables: [], pieces, layers: [{ chain: true, resume: '', rules: [rule('A', '.', { output })] }] }
    });
    while (s.running) await new Promise(r => setTimeout(r, 1));
    return s.layers[1].layer;
  };
  s.open({ id: 1, bytes: new Uint8Array([1, 2, 3]), mode: 'bytes' });
  const first = await ask('a'),
    second = await ask('{#M}');
  assert.equal(second.S, first.S);
  assert.deepEqual(
    posted.filter(t => t === 'scene' || t === 'told'),
    ['told']
  );
  assert.equal((await s.ask({ what: 'inspect', p: 0 })).text, '2');
});

test('translation page by page, and export', async () => {
  const { s, ask } = start([1, 2, 3, 4, 5]);
  await ask({ view: 1, project: project(layer(false, rule('A', '02 03', { output: 'a' }))) });
  const one = await s.ask({ what: 'translate', p: 0, count: 2 });
  assert.deepEqual(one, { from: 0, to: 3, at: 0, text: '01 a' });
  assert.deepEqual(await s.ask({ what: 'translate', p: 5, count: 3, how: 'back' }), {
    from: 1,
    to: 5,
    at: 5,
    text: 'a04 05'
  });
  assert.equal((await s.ask({ what: 'export' })).join(''), '01 a04 05');
  assert.deepEqual([...(await s.ask({ what: 'find', content: '<A> .' })).ends], [4]);
  assert.match((await s.ask({ what: 'find', content: '<Z>' })).problem, /“Z”/);
});

test('a rule applied once per group links each match to its own', async () => {
  // Three entries "kind, position, size": the 2nd is empty, the 3rd points before the 1st
  const raw = [1, 14, 2, 7, 0, 0, 2, 11, 3, 0xee, 0xee, 0xa0, 0xa1, 0xa2, 0xb0, 0xb1];
  const { ask, s } = start(raw),
    each = { inside: 'Entry', each: true };
  const head = [
    rule('List', '^ .{9}', { group: true }),
    rule('Entry', '.{3}', { group: true, inside: 'List' }),
    rule('kind', '^ .', { inside: 'Entry' }),
    rule('where', '.', { before: '<kind>', inside: 'Entry' }),
    rule('size', '.', { before: '<where>', inside: 'Entry' })
  ];
  const p = project(
    layer(
      true,
      ...head,
      rule('Content', '@{<+where>} .{<+size>}', { group: true, ...each }),
      rule('First', '^ .', { inside: 'Content', condition: '<+kind> == 2', output: 'kind {<+kind>}' }),
      rule('Chosen', '@{<+where>} .', { ...each, condition: '<+kind> == 1' })
    )
  );
  const { scene, info } = await ask({ view: 1, project: p });
  assert.deepEqual(info.errors, {});
  const Z = scene.zones,
    data = Z.filter(z => z.name === 'Content');
  assert.deepEqual(
    data.map(z => [z.a, z.b, z.num, Z[z.link].name, Z[z.link].a]),
    [
      [11, 14, 1, 'Entry', 6],
      [14, 16, 2, 'Entry', 0]
    ]
  );
  assert.deepEqual(info.layers[1].counts.slice(5), [2, 1, 1]);
  const l = s.layers[1].layer;
  assert.equal(E.nameOf(l.at(11).t), 'First');
  assert.equal(E.nameOf(l.at(14).t), 'Chosen');
  assert.equal(E.translate(s.doc, l, 11, 12), 'kind 2');
});

test('a rule applied per group without a position searches the whole file, and can still be interrupted', async () => {
  const { ask } = start([5, 6, 0, 0, 6, 9, 5, 9]);
  const p = project(
    layer(
      true,
      rule('Keys', '^ ..', { group: true }),
      rule('Key', '.', { group: true, inside: 'Keys' }),
      rule('val', '.', { inside: 'Key' }),
      rule('Found', 'k:([00-08]) 09', { inside: 'Key', each: true, condition: 'k == <+val>' })
    )
  );
  const { info } = await ask({ view: 1, project: p });
  assert.deepEqual(info.errors, {});
  assert.equal(info.layers[1].counts[3], 2);
});

test('a size of several hundred million symbols is accepted', async () => {
  const raw = new Uint8Array(200e6);
  raw.set([0, 0xc2, 0xeb, 0x0b]); // 200,000,000
  const { ask } = start(raw);
  const t = performance.now(),
    { info } = await ask({
      view: 1,
      project: project(layer(true, rule('n', '^ .{4}'), rule('All', '@04 .{<n> - 4}', { group: true })))
    });
  assert.deepEqual(info.errors, {});
  assert.deepEqual(info.layers[1].counts, [1, 1]);
  assert.ok(performance.now() - t < 1500);
});

test('sequential reading limited to a group', async () => {
  const { s, ask } = start([5, 1, 1, 9, 1, 5, 1, 2, 1, 1]),
    G = rule('G', '05 .{3}', { group: true }),
    H = rule('H', '05 .', { group: true });
  const of = (inside, ...rules) => ({
    project: project(layer(true, G, H), { ...layer(false, ...rules), chain: true, resume: '', inside })
  });
  const A = rule('A', '[01 05]'),
    marks = () => s.layers[2].layer.marks().map(m => m.s);
  let { info } = await ask(of('G', A));
  assert.deepEqual([marks(), info.layers[2].stops], [[0, 1, 2, 5, 6], 2]);
  ({ info } = await ask(of('', A)));
  assert.deepEqual([marks(), info.layers[2].stops], [[0, 1, 2], 1]);
  // A rule restricted to another group does not lead out of the layer's own
  await ask(of('H', { ...A, inside: 'G' }));
  assert.deepEqual(marks(), [0, 1, 5, 6]);
  // Resuming does not leave the group either
  await ask({
    project: project(layer(true, G, H), { ...layer(false, A), chain: true, resume: '02 | 09', inside: 'G' })
  });
  assert.deepEqual(marks(), [0, 1, 2, 5, 6, 8]);
  // The rule being written is tried at the same place
  const { test: t } = await ask({ ...of('G', A), edit: { k: 2, id: null, key: 1, index: 1, draft: rule('B', '01') } });
  assert.deepEqual([...t.starts], [1, 2, 6, 8]);
  ({ info } = await ask(of('Absent', A)));
  assert.match(info.scope[2], /Absent/);
  assert.deepEqual([marks(), info.errors], [[], {}]);
});

test('grouped stops and masked rules, seen from the interface', async () => {
  const { s, ask } = start([1, 7, 8, 1, 7, 9, 1, 2]),
    got = [],
    post = s.post;
  s.post = m => {
    got.push(m);
    post(m);
  };
  const masks = () => got.filter(m => m.type === 'masks').pop().masks;
  const of = (...rules) => ({
    view: 1,
    project: project({ ...layer(false, ...rules), chain: true, resume: '[08 09]' })
  });
  const A = rule('A', '01'),
    B = rule('B', '01 02'),
    C = rule('C', 'FF');
  await ask(of(A, B, C));
  assert.deepEqual(masks(), { B: { by: 'A', p: 6 } });
  assert.deepEqual(await s.ask({ what: 'stop-groups', k: 1, n: 1 }), {
    total: 3,
    counted: 3,
    kinds: 2,
    groups: [
      ['07', 2, 1],
      ['02', 1, 7]
    ]
  });
  assert.deepEqual([...(await s.ask({ what: 'stops', k: 1, n: 2, key: '07 09' })).starts], [4]);
  assert.equal((await s.ask({ what: 'stops', k: 1 })).starts.length, 3);
  await ask(of(B, A, C));
  assert.deepEqual(masks(), {});
  await ask(of(A, { ...B, off: true }, C));
  assert.deepEqual(masks(), {});
});

test('":place": links, names and origins', async () => {
  // Two jumps to 5, one to 0, one outside the file
  const { s, ask } = start([0xe8, 3, 0xe8, 1, 9, 9, 0xe8, 0xf8, 0xe8, 0x70]);
  const call = more =>
    project({
      ...layer(false, rule('Call', 'E8 d:(.)', { output: 'call {*.end + d.sle :place}', breakAfter: true, ...more })),
      chain: false
    });
  const p = call(),
    state = { project: p, view: 1 },
    page = () => s.ask({ what: 'translate', p: 0, count: 100, links: true }).then(r => r.text);
  await ask(state);
  assert.equal(
    await page(),
    '\uE0030\uE001call \uE0005\uE0015\uE002\n\uE0032\uE001call \uE0005\uE0015\uE002\n\uE0034\uE00109 \uE0035\uE00109 \uE0036\uE001call \uE0000\uE0010\uE002\n\uE0038\uE001call 7A\n'
  );
  const refs = await s.ask({ what: 'refs', a: 5, b: 6, count: 1 });
  assert.deepEqual(refs, { total: 2, list: [{ p: 0, text: 'call 5' }] });
  const every = await s.ask({ what: 'refs', a: 0, b: 6, all: true });
  assert.deepEqual([[...every.starts], [...every.ends], every.truncated], [[0, 2, 6], [2, 4, 8], false]);
  assert.deepEqual(
    (await s.ask({ what: 'refs', a: 0, b: 6, count: 2 })).list.map(x => x.p),
    [0, 2]
  );
  assert.equal((await s.ask({ what: 'refs', a: 4, b: 5, count: 9 })).total, 0);
  // A name replaces the address and heads the place, without calculating anything again
  const before = s.layers[1].layer;
  await ask({
    ...state,
    project: {
      ...p,
      places: [
        { pos: 5, name: 'End' },
        { pos: 0, name: 'Start' }
      ]
    }
  });
  assert.equal(s.layers[1].layer, before);
  assert.equal(
    await s.ask({ what: 'export' }).then(x => x.join('')),
    'Start :\ncall End\ncall End\n09\nEnd :\n09 call Start\ncall 7A\n'
  );
  // A layer without a position has no origins to look for
  await ask({ ...state, project: call({ output: 'call {d.sle}' }) });
  assert.deepEqual(await s.ask({ what: 'refs', a: 5, b: 6, count: 9 }), { none: true });
});

test('rules name places, and the person has the last word', async () => {
  const { s, ask } = start([0xe8, 3, 0xe8, 1, 9, 9, 0xe8, 0xf8]),
    got = [];
  const post = s.post;
  s.post = m => {
    if (m.type === 'named') got.push(m);
    post(m);
  };
  const p = project(
    layer(
      true,
      rule('Call', 'E8 d:(.)', {
        output: 'call {*.end + d.sle :place}',
        breakAfter: true,
        place: '*.end + d.sle',
        placeName: 'f_{*.end + d.sle :hex}'
      })
    )
  );
  await ask({ project: p, view: 1 });
  const last = got.pop();
  assert.deepEqual([[...last.pos], last.names, last.total], [[0, 5], 'f_0\nf_5', 2]);
  assert.equal(
    await s.ask({ what: 'export' }).then(x => x.join('')),
    'f_0 :\ncall f_5\ncall f_5\n09\nf_5 :\n09 call f_0\n'
  );
  await ask({ project: { ...p, places: [{ pos: 5, name: 'End' }] }, view: 1 });
  assert.match(await s.ask({ what: 'export' }).then(x => x.join('')), /call End\ncall End\n09\nEnd :/);
  // Who named this place, even when the person chose another name
  assert.deepEqual(await s.ask({ what: 'named', p: 5 }), { name: 'f_5', rule: 'Call', from: 0 });
  assert.equal(await s.ask({ what: 'named', p: 4 }), null);
  // Without the rule, no name any more
  await ask({
    project: project(
      layer(true, rule('Call', 'E8 d:(.)', { output: 'call {*.end + d.sle :place}', breakAfter: true }))
    ),
    view: 1
  });
  assert.match(await s.ask({ what: 'export' }).then(x => x.join('')), /^call 5/);
});

test('writing a note or a tag reads nothing again', async () => {
  const { s, ask } = start([1, 2, 1]),
    of = note => ({
      project: project(layer(false, rule('A', '01', { note, tags: note ? ['x'] : [] }), rule('B', '02'))),
      view: 1
    });
  await ask(of(''));
  const { S } = s.layers[1].layer;
  await ask(of('The first one'));
  assert.equal(s.layers[1].layer.S, S);
});

test('the search for origins resumes where it was interrupted', async () => {
  const doc = E.makeDoc(
      new Uint8Array(1000000).map((_, i) => (i & 1 ? 0 : 0xe8)),
      'bytes'
    ),
    base = E.baseLayer(doc);
  const c = E.compileRule(
    rule('Jump', 'E8 .', { output: '{(*.pos * 7) % 65537 :place}{1 / 0 :place}' }),
    base,
    doc,
    new Set()
  );
  const l = await E.runLayer(base, [c]);
  let turns = 0;
  assert.equal(await E.findLinks(l, { cancelled: () => ++turns > 1 }), null);
  const at = l.linking.i;
  assert.ok(at > 0);
  const { from, to } = await E.findLinks(l);
  assert.equal(from.length, 500000);
  for (let i = 0; i < from.length; i++) {
    assert.equal(to[i], (from[i] * 7) % 65537);
    if (i) assert.ok(to[i - 1] < to[i] || (to[i - 1] === to[i] && from[i - 1] < from[i]));
  }
});

test('a rule can go to the next page', async () => {
  // Two functions, separated by padding: 1 2 C3 CC CC | 4 C3 | 5
  const { s, ask } = start([1, 2, 0xc3, 0xcc, 0xcc, 4, 0xc3, 5]);
  const of = (ret, fill) => ({
    view: 1,
    project: project(layer(false, rule('Return', 'C3', { pageAfter: ret }), rule('Empty', 'CC', { pageAfter: fill })))
  });
  const page = async (p, how, count = 100) => {
    const r = await s.ask({ what: 'translate', p, how, count });
    return [r.from, r.to];
  };
  await ask(of(false, false));
  assert.deepEqual(await page(0), [0, 8]);
  assert.deepEqual(await page(5, 'around'), [0, 8]);
  await ask(of(true, true));
  assert.deepEqual(
    [await page(0), await page(5), await page(7)],
    [
      [0, 5],
      [5, 7],
      [7, 8]
    ]
  );
  assert.deepEqual(
    [await page(8, 'back'), await page(7, 'back'), await page(5, 'back')],
    [
      [7, 8],
      [5, 7],
      [0, 5]
    ]
  );
  // The page that contains a place, including on one of the characters that close it
  assert.deepEqual(
    [await page(1, 'around'), await page(4, 'around'), await page(6, 'around')],
    [
      [0, 5],
      [0, 5],
      [5, 7]
    ]
  );
  await ask(of(true, false));
  assert.deepEqual(
    [await page(0), await page(3)],
    [
      [0, 3],
      [3, 7]
    ]
  );
  // A page that is too long is cut, and can still be reached
  assert.deepEqual(
    [await page(0, '', 2), await page(2, '', 2), await page(2, 'back', 2), await page(2, 'around', 2)],
    [
      [0, 2],
      [2, 3],
      [0, 2],
      [2, 3]
    ]
  );
});

test('a run in the calculation thread: start, long run interrupted, rules changed, file closed', async () => {
  const act = (name, content, action) => rule(name, content, { action });
  const rules = [act('INC', '01', 'A += 1'), act('LOOP', '02', 'go 0'), act('END', '03', 'stop')],
    { s, ask } = start([1, 2, 3]);
  await ask({ view: 1, project: project(layer(false, ...rules)) });
  assert.equal(await s.ask({ what: 'run', do: 'step' }), null);
  const more = { view: 1, at: 0, setup: 'A = 0', options: { word: 8, top: 'SP' } };
  let v = await s.ask({ what: 'run', do: 'start', ...more });
  assert.deepEqual([v.at, v.count, v.layer], [0, 0, 1]);
  v = await s.ask({ what: 'run', do: 'step' });
  assert.deepEqual([v.at, v.cells[0].val.v], [1, 1n]);
  // This loop never ends: the next request interrupts it
  const long = s.ask({ what: 'run', do: 'go' });
  await new Promise(r => setTimeout(r, 40));
  v = await s.ask({ what: 'run', do: 'show' });
  assert.equal((await long).why, 'cancelled');
  assert.ok(v.count > 100);
  // The loop is taken away: the run goes on from where it was, with the new rules
  await ask({ view: 0, project: project(layer(false, rules[0], act('LOOP', '02', 'nothing'), rules[2])) });
  v = await s.ask({ what: 'run', do: 'go' });
  assert.deepEqual([v.halt.why, v.at], ['stop', 2]);
  v = await s.ask({ what: 'run', do: 'go', back: true, stops: [0] });
  assert.deepEqual([v.halt, v.at, v.why], [null, 0, 'stop']);
  v = await s.ask({ what: 'run', do: 'edit', text: 'A = ' });
  assert.notEqual(v.error, '');
  s.open({ id: 2, bytes: Uint8Array.from([1]), mode: 'bytes', encoding: 'utf-8' });
  assert.equal(await s.ask({ what: 'run', do: 'show' }), null);
});

test('names given in a function show in its translation, its graph and the export, and nowhere else', async () => {
  // 0: calls 6, adds 2, ends; 6: adds 5, ends
  const { s, ask } = start([10, 6, 11, 2, 255, 0, 11, 5, 255]);
  const p = project(
      layer(
        true,
        rule('Go', '0A n:(.)', { output: 'go {n :call}\n' }),
        rule('Add', '0B n:(.)', { output: 'add R1, {n}\n' }),
        rule('End', 'FF', { output: 'end\n', ends: true })
      )
    ),
    named = locals => ask({ project: { ...p, places: [{ pos: 6, name: 'R1' }], locals }, view: 1 }),
    all = () => s.ask({ what: 'export' }).then(x => x.join(''));
  await named([{ pos: 6, text: 'R1', name: 'total' }]);
  // The place at 6 is called "R1" too: the name of a place is not a text of the function
  assert.equal(await all(), 'go R1\nadd R1, 02\nend\n00\nR1 :\nadd total, 05\nend\n');
  assert.deepEqual(await s.ask({ what: 'function', p: 8 }), { p: 6, name: 'R1' });
  assert.equal(await s.ask({ what: 'function', p: 2 }), null, 'nothing says that a function starts at 0');
  const graph = () => s.ask({ what: 'graph', show: 'flow', p: 6, cw: 8, lh: 18 }).then(g => g.blocks[0]);
  assert.match((await graph()).text, /\uE006R1\uE001total\uE007/);
  // The box is as wide as what is read, not as the signs around it
  const wide = (await graph()).w;
  await named([]);
  assert.equal(await all(), 'go R1\nadd R1, 02\nend\n00\nR1 :\nadd R1, 05\nend\n');
  assert.equal((await graph()).w, wide - 3 * 8);
  // A place where no function starts names nothing
  await named([{ pos: 2, text: 'R1', name: 'lost' }]);
  assert.ok(!(await all()).includes('lost'));
});

test('the text is studied, and hypotheses are compared without changing anything', async () => {
  const { s, ask } = start([1, 65, 2, 1, 66, 2, 1, 67, 3]);
  const made = project(layer(false, rule('One', '01 x:(.)', { output: '{x.txt}' })));
  await ask({ project: made, view: 1 });
  const study = q => s.ask({ what: 'study', ...q });
  assert.deepEqual(
    (await study({ do: 'symbols', by: 'often' })).rows.map(r => [r.key, r.count]),
    [
      ['<One>', 3],
      ['02', 2],
      ['03', 1]
    ]
  );
  const r = await study({ do: 'repeats', min: 2, by: 'covers' });
  assert.deepEqual([r.rows[0].key, r.rows[0].count], ['<One> 02', 2]);
  assert.equal(await study({ do: 'write', row: 0 }), '<One> 02');
  assert.equal(await study({ do: 'repeats', range: [0, 3], min: 2 }).then(x => x.rows.length), 0);
  const before = await s.ask({ what: 'translate', p: 0, count: 100 });
  const h = await study({ do: 'readings', rule: 'One', outputs: ['{x.txt}', '({x.le})', '{y}'] });
  assert.deepEqual(h.spots, [0, 3, 6], 'three passages, even if they are close');
  assert.deepEqual(h.rows[0].texts[1].slice(0, 2), ['A02', 'B']);
  assert.deepEqual(h.rows[1].texts[1].slice(0, 2), ['(65)02', '(66)']);
  assert.match(h.rows[2].problem, /y/);
  assert.deepEqual(await s.ask({ what: 'translate', p: 0, count: 100 }), before);
  // A note or a hypothesis does not make the layer be read again
  const was = s.shown;
  made.layers[0].rules[0] = { ...made.layers[0].rules[0], note: 'a remark', tries: ['({x.le})'] };
  await ask({ project: made, view: 1 });
  assert.equal(s.shown, was);
});

test('two files are compared by what the rules read, and places are carried over', async () => {
  const code = n => [...Array(60).keys()].flatMap(i => [1, i, n]),
    mine = [9, 9, 9, ...code(7)],
    other = code(7);
  other[61] = 200; // content of a character
  const { s, ask } = start(mine);
  const made = project(layer(false, rule('One', '01 x:(.)')));
  await ask({ project: made, view: 1 });
  const compare = q => s.ask({ what: 'rival', ...q });
  assert.equal(await compare({ do: 'rows', kinds: ['added'] }), null, 'nothing to compare with');
  await compare({ do: 'open', bytes: Uint8Array.from(other), mode: 'bytes' });
  const d = await compare({ do: 'rows', kinds: ['added', 'removed', 'changed', 'moved'] });
  assert.deepEqual(
    d.rows.map(x => [x.kind, x.p, x.e]),
    [['added', 0, 3]]
  );
  assert.equal(d.count.content, 1);
  const alike = await compare({ do: 'rows', kinds: ['content'] });
  assert.deepEqual([alike.rows[0].p, alike.rows[0].q], [63, 60]);
  const { mine: here, other: there } = await compare({ do: 'see', row: alike.rows[0].i });
  assert.deepEqual([here.s, there.s, here.parts[1]], [63, 60, '<One>']);
  assert.deepEqual(await compare({ do: 'carry', list: [90, 5000] }), [{ pos: 93, sure: true }, null]);
  // Another reading compares again
  await ask({ project: project(), view: 0 });
  assert.equal((await compare({ do: 'rows', kinds: ['changed'] })).rows.length, 1);
  await compare({ do: 'close' });
  assert.equal(await compare({ do: 'carry', list: [1] }), null);
});
