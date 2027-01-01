// All the shortcuts (decision tree, partial reading, shared reading and searches) must give
// exactly what the rules give when tried one by one.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const { Session } = require('../src/session.js');

let seed = 1;
const rnd = n => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  },
  pick = a => a[rnd(a.length)];
const hex = () => pick(['00', '01', '02', '40', '41', '90', 'C3', '0F', 'FF']);
const atom = () =>
  pick([
    hex,
    hex,
    hex,
    () => '.',
    () => `[${hex()} ${hex()}]`,
    () => '[00-0F]',
    () => '[40-4F]',
    () => `[^${hex()}]`,
    () => '[80-FF]',
    () => '<A>'
  ])();
const pattern = () =>
  pick([
    () => atom() + ' ' + atom(),
    atom,
    () => `x:(${atom()}) ${atom()}{${1 + rnd(3)}}`,
    () => 'x:([00-03]) .{x}',
    () => 'x:(.) y:(.) =x',
    () => `${atom()}{2,}`,
    () => `${atom()}{1,4}? ${hex()}`,
    () => `(${atom()} | ${atom()} ${atom()})`,
    () => `x:(${atom()}) y:(. .)`,
    () => 'x:(.) .{x.le & 3}',
    () => `${hex()} ${atom()}? ${hex()}`
  ])();
function randomRule(i) {
  const content = pattern(),
    x = /x:/.test(content),
    y = /y:/.test(content);
  return {
    id: 'r' + i,
    name: 'N' + i,
    content,
    before: rnd(8) ? '' : atom(),
    beforeNot: !rnd(2),
    after: rnd(6) ? '' : atom(),
    afterNot: !rnd(2),
    inside: rnd(5) ? '' : 'Z',
    condition:
      x && !rnd(2)
        ? pick([
            'x > 1',
            'x.le & 1 == 0',
            'x % 3 != 1',
            '(x.sle + 1) * 2 > 0',
            'x == 0 || *.pos % 2 == 0',
            y ? 'x + y.le > 300' : '!x',
            'x.le << 60 > 5',
            '7 / (x.le - 1) >= 0',
            '<B> + x > 3'
          ])
        : '',
    output: x
      ? pick([
          '{*.end + x.sle:place}',
          '{x} n',
          '{<B> + x:place}',
          '{*.pos - x.be * 3:place}',
          '{(*.end + x) / (x.le & 1):place}'
        ])
      : 't'
  };
}
const seen = l => ({
  n: l.n,
  covered: l.covered,
  S: [...l.S],
  E: [...l.E],
  K: l.K && [...l.K],
  stops: [...l.stops],
  count: l.stopCount,
  tally: [...l.tally].filter(x => x[1]).sort((a, b) => a[0] - b[0]),
  counts: l.counts
});

test('accelerated readings: same matches, same links and same masked rules as without shortcuts', async () => {
  let partial = 0,
    joined = 0;
  for (let round = 0; round < 60; round++) {
    const size = 700 + rnd(2500),
      few = [0, 1, 2, 3, 0x40, 0x41, 0x90, 0xc3, 0x0f, 0xff, 0x85],
      raw = Uint8Array.from({ length: size }, () => (rnd(12) ? pick(few) : rnd(256)));
    const doc = E.makeDoc(raw, 'bytes'),
      base = E.baseLayer(doc),
      a = rnd(200),
      names = new Set(['A', 'B']),
      groups = new Set(['Z']);
    const low = [
      { id: 'a', name: 'A', content: pick(['85 85 FF', '@60 .{3}', 'FF .', '^ .{3}']) },
      { id: 'b', name: 'B', content: '@' + rnd(20) + ' . .' },
      { id: 'z', name: 'Z', group: true, content: `@${a} .{${size - a - rnd(200)}}` }
    ];
    const input = await E.runLayer(
      base,
      low.map(r => E.compileRule(r, base, doc, new Set(), new Set())),
      {}
    );
    let n = 0,
      rules = Array.from({ length: 1 + rnd(9) }, () => randomRule(n++)),
      before = null;
    const scope = rnd(3) ? 'Z' : '',
      resume = rnd(2) ? E.compileRule({ name: '', content: pattern() }, input, doc, names, groups) : null,
      opts = { scope, resume };
    const compile = () =>
      rules.map(r => E.compileRule(scope && !r.inside ? { ...r, inside: scope } : r, input, doc, names, groups));
    for (let turn = 0; turn < 4; turn++) {
      const say = `round ${round}.${turn}`,
        plain = await E.runChain(input, compile(), { ...opts, plain: true }),
        want = seen(plain);
      assert.deepEqual(seen(await E.runChain(input, compile(), opts)), want, say + ', tree');
      // Parts read separately, each from an arbitrary position
      const split = await E.runChain(input, compile(), {
        ...opts,
        divide: async starts => {
          if (!starts.length) return null;
          const cuts = [...new Set([starts[0], rnd(size), rnd(size), rnd(size)].filter(x => x >= starts[0]))].sort(
              (x, y) => x - y
            ),
            out = [];
          for (let i = 0; i < cuts.length; i++) {
            const x = await E.runChain(input, compile(), {
              ...opts,
              part: { from: cuts[i], to: i + 1 < cuts.length ? cuts[i + 1] : size }
            });
            if (x.bad) return null;
            out.push(x);
          }
          joined++;
          return out;
        }
      });
      assert.deepEqual(seen(split), want, say + ', parts');
      const layer = before ? await E.runChain(input, compile(), { ...opts, from: before }) : split;
      assert.deepEqual(seen(layer), want, say + ', partial reading');
      if (layer.dirty) partial++;
      const links = [];
      for (let i = 0; i < plain.S.length; i++)
        for (const m of E.translateLinked(doc, plain, plain.S[i], plain.E[i]).matchAll(/\uE000([0-9A-F]+)\uE001/g))
          links.push([parseInt(m[1], 16), plain.S[i]]);
      links.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      await E.findLinks(layer);
      assert.deepEqual(
        [...layer.links.to].map((t, i) => [t, layer.links.from[i]]),
        links,
        say + ', links'
      );
      const fresh = compile(),
        idle = layer.counts.map((c, i) => (c ? null : fresh[i]));
      assert.deepEqual(
        await E.findMasked(layer, idle),
        await E.findMasked(plain, idle, { plain: true }),
        say + ', masked rules'
      );
      const w = rnd(rules.length),
        limit = rnd(3) ? Infinity : 1 + rnd(40),
        alone = await E.findAll(input, compile()[w], { limit });
      const shared = await E.findAll(input, compile()[w], {
        limit,
        patience: 0,
        divide: async p => {
          const cuts = [...new Set([p, rnd(size), rnd(size)].filter(x => x >= p))].sort((x, y) => x - y),
            out = [];
          for (let i = 0; i < cuts.length; i++)
            out.push(
              await E.findAll(input, compile()[w], {
                limit,
                range: [cuts[i], i + 1 < cuts.length ? cuts[i + 1] : size]
              })
            );
          return out.every(Boolean) ? out : null;
        }
      });
      assert.deepEqual(shared, alone, say + ', search');
      // An arbitrary change: remove, add, move, translate differently, rewrite
      before = layer;
      rules = rules.slice();
      const k = rnd(rules.length),
        how = rnd(5);
      if (how === 0 && rules.length > 1) rules.splice(k, 1);
      else if (how === 1) rules.splice(k, 0, randomRule(n++));
      else if (how === 2) rules.splice(rnd(rules.length), 0, rules.splice(k, 1)[0]);
      else if (how === 3) rules[k] = { ...rules[k], output: 'other {*.pos:place}' };
      else rules[k] = { ...randomRule(n++), id: rules[k].id };
    }
  }
  assert.ok(partial > 50 && joined > 50, 'the shortcuts were really used');
});

test('with helpers, the session gives the same thing as alone', async t => {
  const N = 5e6,
    raw = new Uint8Array(N),
    spawned = [];
  seed = 3;
  for (let i = 0; i < N; i++) raw[i] = rnd(4) ? pick([0x90, 0xc3, 0xe8, 0x74, 0x48]) : rnd(256);
  const rule = (name, content, more) => ({
    id: name,
    name,
    content,
    before: '',
    after: '',
    condition: '',
    output: '',
    inside: '',
    ...more
  });
  const project = {
    tables: [],
    pieces: [],
    layers: [
      { ordered: true, rules: [rule('Code', '@1000 .{4900000}', { group: true })] },
      {
        chain: true,
        inside: 'Code',
        resume: '90 90',
        rules: [
          rule('Call', 'E8 v:(.{4})', { output: '{*.end + v.sle:place}', breakAfter: true }),
          rule('Jump', '74 v:(.)', { output: '{*.end + v.sle:place}' }),
          rule('Rex', '48 m:([80-FF])', { condition: 'm & 7 != 4' }),
          rule('One', '[90 C3 48]'),
          rule('Hidden', '90 90 90'),
          rule('Rest', '[00-7F]')
        ]
      }
    ]
  };
  const run = async options => {
    const got = {},
      s = new Session(m => {
        if (!['busy', 'links'].includes(m.type)) got[m.type] = m;
      }, options),
      view = a => [...a.subarray(0, 50), a.length, a.reduce((x, v) => (Math.imul(x, 31) + v) | 0, 7)];
    const ask = async p => {
      s.state({ seq: 1, file: 1, project: p, view: 2, cols: 80, coreHeight: 100, top: 2000, edit: null });
      while (s.running) await new Promise(r => setTimeout(r, 2));
      assert.equal(got.crash, undefined);
      const { layer } = s.layers[2];
      return [
        layer.S,
        layer.E,
        layer.K,
        layer.stops,
        layer.links.from,
        layer.links.to,
        got.scene.S,
        got.scene.F,
        got.scene.T,
        ...Object.values(got.scene.blocks)
      ]
        .map(view)
        .concat([got.scene.lines, got.masks.masks, layer.stopCount]);
    };
    s.open({ id: 1, bytes: raw.slice(), mode: 'bytes' });
    const first = await ask(project),
      found = await s.ask({ what: 'find', content: '[00-7F] [80-FF] 48 E8' });
    const other = JSON.parse(JSON.stringify(project));
    other.layers[1].rules[1].content = '74 v:([00-7F])';
    return { first, second: await ask(other), found: view(found.starts), helped: s.helped };
  };
  const alone = await run(),
    spawn = () => {
      const w = require('./helper.js')();
      spawned.push(w);
      return w;
    };
  t.after(() => spawned.forEach(w => w.stop()));
  const together = await run({ spawn, helpers: 3 });
  assert.equal(together.helped, E.SHARED);
  assert.deepEqual({ ...together, helped: 0 }, { ...alone, helped: 0 });
});
