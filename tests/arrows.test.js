const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/arrows.js');
const { Session } = require('../src/session.js');

const row = p => (p >= 0 && p < 100 ? p : -1);
const shape = r => r.arrows.map(g => [g.to, g.lane, g.from.map(f => f[0])]);

test('arrows that cross take different lanes, the shortest one close to the text', () => {
  assert.deepEqual(
    shape(
      A.plan(
        [
          [0, 20],
          [5, 8],
          [30, 25]
        ],
        [],
        row,
        9
      )
    ),
    [
      [8, 0, [5]],
      [25, 0, [30]],
      [20, 1, [0]]
    ]
  );
});

test('arrows with the same target share a lane', () => {
  const r = A.plan(
    [
      [1, 9],
      [4, 9],
      [12, 9]
    ],
    [],
    row,
    9
  );
  assert.deepEqual(shape(r), [[9, 0, [1, 4, 12]]]);
  assert.equal(r.lanes, 1);
});

test('a target out of view, or without a free lane, leaves a hook', () => {
  const r = A.plan(
    [
      [3, 500],
      [4, -7],
      [200, 5],
      [6, 6],
      [10, 13],
      [9, 20]
    ],
    [
      [7, 2],
      [300, 1]
    ],
    row,
    1
  );
  assert.deepEqual(
    r.hooks.map(h => [h.p, h.to, h.up]),
    [
      [3, 500, false],
      [4, -7, true],
      [9, 20, false]
    ]
  );
  assert.deepEqual(shape(r), [[13, 0, [10]]]);
  assert.deepEqual(r.marks, [{ to: 7, count: 2, row: 7 }]);
});

test('the drawing tells apart the way back, the middle of a symbol and the selected symbol', () => {
  const p = A.plan(
    [
      [1, 5],
      [9, 7]
    ],
    [],
    row,
    9
  );
  const h = A.draw(p, A.width(p.lanes), 100, { y: q => q * 10, exact: q => q !== 5, now: 9, name: q => 'N' + q });
  assert.match(h, /class="arrow amid" data-go="5"/);
  assert.match(h, /class="arrow back now" data-go="7"/);
  assert.match(h, /into the middle of a symbol, at N5/);
  assert.ok(!/NaN|undefined/.test(h));
});

test('the session gives the arrows of a page and the preview of a place', async () => {
  const got = [],
    s = new Session(m => got.push(m));
  // 0 leads to 5, 2 leads to 0, 5 leads to 7
  s.open({ id: 1, bytes: Uint8Array.from([0xe8, 3, 0xe8, 0xfc, 9, 0xe8, 0, 9]), mode: 'bytes', encoding: 'utf-8' });
  const call = {
    id: 'a',
    name: 'Call',
    content: 'E8 d:(.)',
    before: '',
    after: '',
    condition: '',
    inside: '',
    output: 'call {*.end + d.sle :place}',
    breakAfter: true
  };
  const project = rules => ({
    layers: [{ id: 'l', ordered: false, longest: false, chain: false, rules }],
    tables: [],
    colors: {}
  });
  const state = async rules => {
    s.state({
      seq: 1,
      file: 1,
      view: 1,
      cols: 30,
      content: false,
      chars: false,
      coreHeight: 0,
      edit: null,
      project: project(rules)
    });
    while (s.running) await new Promise(r => setImmediate(r));
  };
  await state([call]);
  await s.ask({ what: 'refs', a: 0, b: 8, all: true });
  assert.deepEqual(await s.ask({ what: 'arrows', a: 0, b: 8 }), {
    out: [
      [0, 5],
      [2, 0],
      [5, 7]
    ],
    into: []
  });
  assert.deepEqual(await s.ask({ what: 'arrows', a: 0, b: 2 }), { out: [[0, 5]], into: [[0, 1]] });
  const page = await s.ask({ what: 'translate', p: 0, count: 100, links: true });
  assert.deepEqual(page.arrows.out, [
    [0, 5],
    [2, 0],
    [5, 7]
  ]);
  const at = await s.ask({ what: 'peek', p: 6 });
  assert.equal(at.at, 5);
  assert.equal(at.marked, true);
  assert.match(at.text, /^call 7/);
  assert.equal((await s.ask({ what: 'peek', p: 4 })).marked, false);
  await state([{ ...call, output: 'call' }]);
  assert.deepEqual(await s.ask({ what: 'arrows', a: 0, b: 8 }), { out: [], into: [] });
});
