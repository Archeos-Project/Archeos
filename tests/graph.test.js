const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/graph.js');
const F = require('../src/forms.js');
const { Session } = require('../src/session.js');

const rule = (name, content, output, more = {}) => ({
  id: name,
  name,
  content,
  before: '',
  after: '',
  output,
  condition: '',
  inside: '',
  breakAfter: true,
  ...more
});
// An invented language: A calls, B jumps, C jumps on a condition, D returns, E is announced by a table, 0 does nothing
const RULES = [
  rule('call', 'AA d:(.)', 'calls {d.le :call}'),
  rule('jump', 'BB d:(.)', 'goes to {d.le :jump}'),
  rule('if', 'CC d:(.)', 'if, {d.le :if}'),
  rule('return', 'DD', 'returns', { ends: true }),
  rule('announce', 'EE d:(.)', 'function {d.le :function}'),
  rule('nothing', '00', 'nothing'),
  rule('link', 'FF d:(.)', 'see {d.le :place}')
];
async function open(bytes, rules = RULES) {
  const got = [],
    s = new Session(m => got.push(m));
  s.open({ id: 1, bytes: Uint8Array.from(bytes), mode: 'bytes', encoding: 'utf-8' });
  s.state({
    seq: 1,
    file: 1,
    view: 1,
    cols: 30,
    content: false,
    chars: false,
    coreHeight: 0,
    edit: null,
    project: { layers: [{ id: 'l', ordered: false, longest: false, chain: false, rules }], tables: [], colors: {} }
  });
  while (s.running) await new Promise(r => setImmediate(r));
  assert.equal(
    got.find(m => m.type === 'crash'),
    undefined
  );
  assert.deepEqual(got.filter(m => m.type === 'info').pop().errors, {});
  return (show, p, more) => s.ask({ what: 'graph', show, p, depth: 1, cw: 8, lh: 18, ...more });
}
const arcs = r => r.edges.map(e => [e.from, e.to, e.kind]);

test('a condition splits a block, a call does not', async () => {
  //                          0      2     3      5     6      8     9
  const ask = await open([0xaa, 9, 0x00, 0xcc, 8, 0x00, 0xbb, 8, 0xdd, 0x00, 0xdd]);
  const r = await ask('flow', 0);
  assert.deepEqual(
    r.blocks.map(b => [b.a, b.b, b.asks, b.calls.length]),
    [
      [0, 5, true, 1],
      [5, 8, false, 0],
      [8, 9, false, 0]
    ]
  );
  assert.deepEqual(arcs(r), [
    [0, 2, 'yes'],
    [0, 1, 'no'],
    [1, 2, 'jump']
  ]);
  assert.equal(r.known, false); // nothing announces a start here
  const f = await ask('flow', 10);
  assert.deepEqual([f.start, f.known], [9, true]); // 9 is called: it is the start of the function that contains 10
});

test('jumping to the start of another function means leaving this one', async () => {
  //                          0      2      4      6     7      9
  const ask = await open([0xee, 4, 0xee, 9, 0xcc, 4, 0x00, 0xbb, 9, 0x00, 0xdd]);
  const r = await ask('flow', 6);
  assert.deepEqual([r.start, r.blocks.length], [4, 2]);
  assert.deepEqual(arcs(r), [
    [0, 0, 'yes'],
    [0, 1, 'no'],
    [1, 2, 'jump']
  ]);
  assert.deepEqual(
    r.exits.map(x => [x.to, x.why]),
    [[9, 'function']]
  );
  assert.equal((await ask('flow', 4, { turn: 1 })).start, 9);
  assert.equal((await ask('flow', 9, { turn: -1 })).start, 4);
  assert.deepEqual([r.before, r.after], [false, true]);
});

test('the path stops where nothing is read, and does not follow a plain place', async () => {
  const lost = await (await open([0xff, 3, ...new Array(40).fill(1)]))('flow', 0);
  assert.equal(lost.blocks.length, 1);
  assert.ok(lost.blocks[0].lost && lost.blocks[0].b === 18);
  const amid = await (await open([0xcc, 4, 0xdd, 0xaa, 0]))('flow', 0);
  assert.deepEqual(
    amid.exits.map(x => x.why),
    ['amid']
  );
  // A jump whose target cannot be calculated ends the block, and says so
  const away = await (await open([0xbb, 200, 0x00]))('flow', 0);
  assert.deepEqual([away.blocks.length, away.blocks[0].unknown, away.edges.length], [1, true, 0]);
  assert.deepEqual(await (await open([1, 2], [rule('x', '01', 'x')]))('flow', 0), { none: true });
});

test('the call graph goes both ways and counts the calls', async () => {
  //                          0      2      4     5      7      9     10     12    13
  const ask = await open([0xaa, 5, 0xaa, 5, 0xdd, 0xaa, 10, 0xcc, 5, 0xdd, 0xbb, 13, 0xdd, 0xdd, 0xee, 0]);
  const r = await ask('calls', 7),
    at = p => r.nodes.findIndex(n => n.p === p);
  assert.deepEqual(
    r.nodes.map(n => [n.p, n.side]).sort((a, b) => a[0] - b[0]),
    [
      [0, -1],
      [5, 0],
      [10, 1]
    ]
  );
  assert.deepEqual(
    r.edges.map(e => [e.from, e.to, e.kind, e.count]).sort(),
    [
      [at(5), at(10), 'call', 1],
      [at(0), at(5), 'call', 2]
    ].sort()
  );
  // A function that calls itself, and an announcement that is not a call
  const self = await (await open([0xee, 2, 0xaa, 2, 0xdd]))('calls', 2);
  assert.deepEqual([self.nodes.length, self.edges.map(e => [e.from, e.to, e.count])], [1, [[0, 0, 1]]]);
});

test('no box covers another one, and no edge crosses one', () => {
  let s = 5;
  const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  for (const n of [1, 2, 9, 60])
    for (let round = 0; round < 8; round++) {
      const boxes = Array.from({ length: n }, () => ({
          w: 60 + Math.floor(rnd() * 200),
          h: 30 + Math.floor(rnd() * 90)
        })),
        edges = [];
      for (let i = 0; i < n * 1.6; i++) edges.push({ from: Math.floor(rnd() * n), to: Math.floor(rnd() * n) });
      const r = G.layout(boxes, edges),
        box = r.boxes.map((b, i) => ({ ...boxes[i], ...b }));
      for (let i = 0; i < n; i++)
        for (let j = 0; j < i; j++) {
          const p = box[i],
            q = box[j];
          assert.ok(p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h);
        }
      r.lines.forEach((l, k) => {
        for (let i = 2; i < l.length; i += 2) {
          assert.ok(l[i] === l[i - 2] || l[i + 1] === l[i - 1], 'a slanted line');
          for (const q of box)
            assert.ok(
              Math.max(l[i - 2], l[i]) <= q.x + 1 ||
                Math.min(l[i - 2], l[i]) >= q.x + q.w - 1 ||
                Math.max(l[i - 1], l[i + 1]) <= q.y ||
                Math.min(l[i - 1], l[i + 1]) >= q.y + q.h
            );
        }
        const a = box[edges[k].from],
          b = box[edges[k].to],
          m = l.length;
        assert.ok(
          l[1] === a.y + a.h &&
            l[0] > a.x &&
            l[0] < a.x + a.w &&
            l[m - 1] === b.y &&
            l[m - 2] > b.x &&
            l[m - 2] < b.x + b.w
        );
      });
    }
});

test('the form says what is found at a position, and reads it back', () => {
  for (const link of ['', 'function', 'call', 'jump', 'if']) {
    const f = { ...F.EMPTY, size: '4', show: 'place', link, label: false },
      r = { name: 'x', content: '' };
    const { fields, errors } = F.toRule(f, r);
    assert.deepEqual(errors, {});
    assert.equal(fields.output, `{*.le :${link || 'place'}}`);
    assert.deepEqual([F.fromRule({ ...r, ...fields }).show, F.fromRule({ ...r, ...fields }).link], ['place', link]);
  }
});
