const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/engine.js');
const B = require('../src/memory.js');
const { Run, orders, check, checkValue } = require('../src/run.js');

/* A tiny made-up machine, one letter per instruction:
 * S n: A = n.  D: A = A - 1, Z says if it is 0.  P: push A.  J d: jump by d if Z is 0.  X: stop.  U: no action. */
const rules = [
  { name: 'SET', content: '53 n:(.)', action: 'A = {n}' },
  { name: 'DEC', content: '44', action: 'A -= 1 ; Z = A == 0' },
  { name: 'PUSH', content: '50', action: 'push A' },
  { name: 'JUMP', content: '4A d:(.)', output: 'J {*.end + d.sle :if}', action: 'go {*.end + d.sle :if} when !Z' },
  { name: 'STOP', content: '58', action: 'stop' },
  { name: 'NONE', content: '55', output: 'U' },
  { name: 'NOP', content: '4E', action: 'nothing', breakAfter: true },
  { name: 'BAD', content: '42', action: 'C = 1 ; {* + 1} = 2' }
];
async function layerOf(bytes, list = rules) {
  const doc = E.makeDoc(Uint8Array.from(bytes), 'bytes'),
    base = E.baseLayer(doc);
  const all = list.map((r, i) => E.compileRule({ id: 'r' + i, ...r }, base, doc, new Set(), new Set(), new Map()));
  return E.runChain(base, all);
}
const options = { word: 8, top: 'SP' };
const start = async (data, more) => new Run(await layerOf(data), { setup: 'SP = 0x1000', options, ...more });
const cell = (r, n) => r.memory.cell(n).v;
// Everything that can be seen of a memory
const state = r =>
  JSON.stringify(
    [r.at, r.count, r.memory.high, r.memory.low, [...r.memory.cells], [...r.memory.bytes], [...r.memory.names]],
    (k, v) => (typeof v === 'bigint' ? v + 'n' : v)
  );

const LOOP = [0x53, 3, 0x50, 0x44, 0x4a, 0xfc, 0x58]; // A = 3 ; loop: push A, A -= 1, again while not 0 ; stop

test('a loop runs to its end, on a simulated memory', async () => {
  const r = await start(LOOP);
  assert.equal(await r.go(), 'halt');
  assert.deepEqual(r.halt, { why: 'stop' });
  assert.equal(r.count, 1 + 3 * 3 + 1);
  assert.equal(cell(r, 'A'), 0n);
  assert.equal(cell(r, 'SP'), 0x1000n - 24n);
  assert.deepEqual(
    [8n, 16n, 24n].map(d => r.memory.load(0x1000n - d, 8).v),
    [3n, 2n, 1n]
  );
  assert.equal(r.step(), false);
});

test('going back restores every state exactly', async () => {
  const r = await start(LOOP),
    seen = [state(r)];
  while (r.step() && seen.push(state(r)));
  assert.equal(r.halt.why, 'stop');
  for (let i = seen.length - 2; i >= 0; i--) {
    assert.ok(r.back());
    assert.equal(state(r), seen[i], 'step ' + i);
  }
  assert.equal(r.back(), false);
  // And the same path is found again
  assert.equal(await r.go(), 'halt');
  assert.equal(state(r), seen[seen.length - 1]);
});

test('stops, a number of steps, and going back to a stop', async () => {
  const r = await start(LOOP);
  assert.equal(await r.go({ stops: new Set([3]) }), 'stop');
  assert.deepEqual([r.at, r.count, cell(r, 'A')], [3, 2, 3n]);
  assert.equal(await r.go({ stops: new Set([3]) }), 'stop');
  assert.deepEqual([r.count, cell(r, 'A')], [5, 2n]);
  assert.equal(await r.go({ until: 2 }), 'count');
  assert.equal(r.count, 7);
  assert.equal(await r.go({ stops: new Set([3]), back: true }), 'stop');
  assert.deepEqual([r.count, cell(r, 'A')], [5, 2n]);
  assert.equal(await r.go({ back: true }), 'start');
  assert.equal(r.count, 0);
});

test('an unknown condition waits for an answer, and changes nothing meanwhile', async () => {
  const r = await start([0x44, 0x4a, 0x01, 0x58, 0x58]);
  r.step();
  const before = state(r);
  assert.equal(r.step(), false);
  assert.equal(r.halt.why, 'condition');
  assert.equal(state(r), before);
  assert.ok(r.step({ choice: [true] }));
  assert.equal(r.at, 4);
  r.back();
  assert.ok(r.step({ choice: [false] }));
  assert.equal(r.at, 3);
});

test('what cannot be run is said, and can be skipped', async () => {
  const r = await start([0x4e, 0x55, 0x42, 0x01]);
  assert.ok(r.step());
  assert.equal(r.step(), false);
  assert.deepEqual([r.halt.why, r.halt.name, r.halt.rule], ['missing', 'NONE', 'r5']);
  assert.ok(r.step({ skip: true }));
  // A wrong order cancels the ones before it
  const before = state(r);
  assert.equal(r.step(), false);
  assert.equal(r.halt.why, 'wrong');
  assert.equal(state(r), before);
  assert.ok(r.step({ skip: true }));
  assert.equal(r.step(), false);
  assert.equal(r.halt.why, 'raw');
  r.at = 4;
  r.step();
  assert.equal(r.halt.why, 'outside');
});

test('landing in the middle of a symbol, outside the file, or on an unknown', async () => {
  const list = [
    { name: 'GO', content: '47 n:(.)', action: 'go {n}' },
    { name: 'FAR', content: '46', action: 'go 0 - 1' },
    { name: 'LOST', content: '4C', action: 'go B + 1' }
  ];
  const run = async data => {
    const r = new Run(await layerOf(data, list), { options });
    await r.go();
    return r.halt;
  };
  assert.deepEqual(await run([0x47, 1]), { why: 'middle', start: 0 });
  assert.deepEqual(await run([0x47, 9]), { why: 'outside', to: 9 });
  assert.equal((await run([0x46])).why, 'outside');
  assert.deepEqual(await run([0x4c]), { why: 'target', text: 'go B + 1', unknown: 'B + 0x1' });
});

test('changes made by hand are undone like steps', async () => {
  const r = await start(LOOP);
  r.step();
  const before = state(r);
  assert.equal(r.edit('A = 1 ; go 3'), '');
  assert.deepEqual([r.at, cell(r, 'A'), r.count], [3, 1n, 1]);
  assert.notEqual(r.edit('A = 7 ; B = /'), '');
  assert.equal(cell(r, 'A'), 1n);
  assert.notEqual(r.edit('go 99'), '');
  assert.notEqual(r.edit('stop'), '');
  r.back();
  assert.equal(state(r), before);
});

test('what a step reads and writes, and who wrote it', async () => {
  const r = await start(LOOP);
  r.step();
  r.step();
  let t = r.touched();
  assert.deepEqual([...t.cells.read].sort(), ['A', 'SP']);
  assert.deepEqual([...t.cells.wrote], ['SP']);
  assert.deepEqual(t.bytes.wrote, [[0xff8n, 8]]);
  assert.equal(r.whereWas(r.memory.cells.get('A').line), 0);
  r.edit('B = [SP].2');
  t = r.touched();
  assert.deepEqual([...t.cells.wrote], ['B']);
  assert.equal(r.whereWas(2), 2);
  assert.equal(r.whereWas(9), -1);
});

test('only a limited number of steps is kept, and the loop goes on', async () => {
  const r = await start([0x4e, 0x4e, 0x53, 0, 0x44, 0x4a, 0xfd], { most: 100 });
  assert.equal(await r.go({ until: 1000 }), 'count');
  assert.equal(r.count, 1000);
  assert.ok(r.past.length >= 100 && r.past.length <= 125);
  let n = 0;
  assert.equal(await r.go({ until: 5000, cancelled: () => ++n > 0 }), n ? 'cancelled' : 'count');
});

test('the orders of an action, in both languages', () => {
  const kinds = s => orders(s).map(o => o.kind + (o.when ? '?' : ''));
  assert.deepEqual(kinds('A = 1 ; go 5 when Z\nstop\nnothing // note'), ['do', 'go?', 'stop', 'nothing']);
  assert.deepEqual(kinds('A = 1 ; aller 5 quand (Z)\narrêter\nrien'), ['do', 'go?', 'stop', 'nothing']);
  assert.equal(orders('A = 1 ; B = 2 // counter')[1].text, 'B = 2 // counter');
  // These words can still name a cell
  assert.deepEqual(kinds('go = 1\nstop = 2'), ['do', 'do']);
  assert.equal(check('A = B ; push A'), '');
  assert.notEqual(check('go 5 when'), '');
  assert.notEqual(check('when A'), '');
  for (const bad of ['A = @', 'A =', 'go', 'go 1 2', '[A = 1', 'push', 'A = 1 when (Z'])
    assert.notEqual(check(bad), '', bad);
  for (const good of ['[B + C] = A', 'pop A', 'go [SP] when !Z', '[SP].4 += 1 // n'])
    assert.equal(check(good), '', good);
});

test('the setup is done before the start, and its mistakes are reported', async () => {
  const r = await start(LOOP, { setup: 'SP = 0x1000 ; part L = A.1\nstop\nA = \nB = 0x1FF' });
  assert.deepEqual(
    r.errors.map(e => e[0]),
    [2, 3]
  );
  assert.equal(cell(r, 'B'), 0x1ffn);
  r.step();
  assert.equal(cell(r, 'L'), 3n);
  r.restart();
  assert.deepEqual([r.count, cell(r, 'A'), cell(r, 'B')], [0, null, 0x1ffn]);
});

test('in an action, raw bytes are a number, and a symbol is its translation', async () => {
  const text = async (data, action) => {
    const doc = E.makeDoc(Uint8Array.from(data), 'bytes'),
      base = E.baseLayer(doc),
      reg = E.compileRule({ name: 'REG', content: '01', output: 'RCX' }, base, doc, new Set(), new Set(), new Map()),
      low = await E.runChain(base, [reg]),
      c = E.compileRule(
        { name: 'X', content: 'r:(<REG>) n:(..)', action },
        low,
        doc,
        new Set(['REG']),
        new Set(),
        new Map()
      );
    c.match(0);
    return E.actionText(doc, { s: 0, e: 3, c });
  };
  assert.equal(await text([1, 0x10, 0x02], '{r} = {n}'), 'RCX = 528');
  assert.equal(await text([1, 0x10, 0x02], 'go {*.end + n :jump}'), 'go 0x213');
  assert.equal(await text([1, 0xff, 0xff], '{r} = {n.sle} + {n :hex}'), 'RCX = -1 + FFFF');
});

test('the action of a rule reports its own mistakes', async () => {
  const bad = a => () => layerOf([1], [{ name: 'X', content: '01', action: a }]);
  await assert.rejects(bad('A = {zz}'), /Action: the capture “zz” does not exist/);
  await assert.rejects(bad('A = {T[1]}'), /Action: no table “T”/);
  assert.equal(B.replay('go 5', 1).errors.size, 1);
});

test('stepping over a call comes back after it, even if the function calls itself', async () => {
  const list = [
    { name: 'CALL', content: '43 n:(.)', output: '{n :call}', action: 'push {*.end :call} ; go {n}' },
    { name: 'RET', content: '52', action: 'pop T ; go T' },
    { name: 'DEC', content: '44', action: 'A -= 1 ; Z = A == 0' },
    { name: 'IF', content: '4A n:(.)', action: 'go {n} when Z' },
    { name: 'STOP', content: '58', action: 'stop' }
  ];
  // 0: call 3 ; stop.  3: A -= 1 ; if 0, go 8 ; call 3 ; 8: return
  const layer = await layerOf([0x43, 3, 0x58, 0x44, 0x4a, 8, 0x43, 3, 0x52], list);
  const r = new Run(layer, { setup: 'SP = 0x1000 ; A = 3', options });
  assert.equal(await r.over(), 'stop');
  assert.deepEqual([r.at, cell(r, 'A'), cell(r, 'SP'), r.count], [2, 0n, 0x1000n, 1 + 3 * 2 + 2 + 3]);
  while (r.back());
  // Inside, the inner call comes back to its own level; a breakpoint still stops it
  for (let i = 0; i < 3; i++) r.step();
  assert.equal(r.at, 6);
  assert.equal(await r.over(), 'stop');
  assert.deepEqual([r.at, cell(r, 'SP')], [8, 0x1000n - 8n]);
  while (r.back());
  assert.equal(await r.over({ stops: new Set([3]) }), 'stop');
  assert.equal(r.at, 3);
  assert.equal(await r.over(), 'count');
});

test('what is shown: cells, stack, and the rest of the memory', async () => {
  const r = await start(LOOP, { setup: 'SP = 0x1000 ; [0x50].2 = 7' });
  r.step();
  r.step();
  let v = r.view();
  assert.deepEqual([v.at, v.count, v.next.name, v.next.action], [3, 2, 'DEC', 'A -= 1 ; Z = A == 0']);
  assert.deepEqual(
    v.cells.map(c => [c.name, c.val.v, c.read, c.wrote, c.by]),
    [
      ['SP', 0xff8n, true, true, 2],
      ['A', 3n, true, false, 0]
    ]
  );
  assert.deepEqual(
    v.stack.map(x => [x.a, x.parts[0].val.v, x.parts[0].wrote, x.parts[0].by]),
    [[0xff8n, 3n, true, 2]]
  );
  assert.deepEqual(
    v.other.map(x => x.a),
    [0x50n]
  );
  r.edit('B = file[2].2 ; reserve 2000');
  v = r.view({ stack: 4 });
  assert.deepEqual([v.stack.length, v.deeper], [4, 247]);
  // It goes from one thread to the other
  assert.deepEqual(structuredClone(v), v);
});

test('rules changed during a run: the memory stays, the new actions are used', async () => {
  const r = await start(LOOP);
  r.step();
  r.use(await layerOf(LOOP, rules.with(2, { ...rules[2], action: 'A = 9' })));
  r.step();
  assert.equal(cell(r, 'A'), 9n);
  r.back();
  assert.equal(cell(r, 'A'), 3n);
});

/* ---------- The file in memory, and what is outside it ---------- */

test('a part of the file is found at its address, without being copied', async () => {
  const r = await start(LOOP, {
    setup: 'SP = 0x1000\nload 0, 4, 0x4000, 0x10',
    options: {
      ...options,
      read: (p, n) => E.number({ mode: 'bytes', raw: Uint8Array.from(LOOP) }, Number(p), Number(p) + n, 'le')
    }
  });
  assert.deepEqual(r.errors, []);
  const m = r.memory,
    val = s => {
      m.run(s, 1);
      return m.result.v;
    };
  assert.equal(val('[0x4000].4'), 0x44500353n);
  assert.equal(val('[0x4008]'), 0n); // beyond what the file gives
  assert.equal(val('[0x4002].4'), 0x4450n); // across both
  assert.equal(val('[0x3FFF].1'), null);
  assert.equal(m.bytes.size, 0);
  // What is written hides the file, byte by byte
  m.run('[0x4001].1 = 0xFF', 1);
  assert.equal(val('[0x4000].4'), 0x4450ff53n);
  assert.equal(val('position(0x4003)'), 3n);
  assert.equal(val('address(3)'), 0x4003n);
  assert.throws(() => m.run('position(0x4004)', 1), B.MemoryError); // zeros are not in the file
  assert.throws(() => m.run('address(4)', 1), B.MemoryError);
  m.run('A = position(B)', 1);
  assert.equal(m.cell('A').v, null);
  // Without anything loaded, an address is a position
  const flat = new B.Memory();
  flat.run('position(5) + address(6)', 1);
  assert.equal(flat.result.v, 11n);
});

test('each new unknown is different', () => {
  const m = new B.Memory();
  m.run('A = ?', 1);
  m.run('B = ?', 1);
  m.run('C = A == B', 1);
  m.run('D = A - A', 1);
  assert.equal(m.cell('C').v, null);
});

test('the setup can speak about each symbol of the file', async () => {
  const r = await start([0x53, 3, 0x53, 9, 0x58], {
    setup: 'N = 0\neach SET : N += {n} ; [0x100 + {*.pos}].1 = {n + 1}\nchaque <SET> : N += 100\neach Nothing : N = 0'
  });
  assert.equal(cell(r, 'N'), 212n);
  assert.equal(r.memory.load(0x102n, 1).v, 10n);
  assert.deepEqual(
    r.errors.map(e => e[0]),
    [4]
  );
});

test('a named place does what the setup says, and this can be learned during the run', async () => {
  const layer = await layerOf([0x50, 0x55, 0x58, 0x00]),
    names = new Map([[1, 'Beep']]);
  layer.doc.places = { get: p => names.get(p) || '' };
  const r = new Run(layer, { setup: 'SP = 0x1000 ; A = 2', options });
  await r.go();
  assert.deepEqual(r.halt, { why: 'missing', name: 'NONE', rule: 'r5', place: 'Beep' });
  const setup = r.setup + '\nat Beep : pop A ; A = ? ; go 2';
  r.learn(setup);
  assert.equal(r.halt, null);
  assert.equal(r.view().effect, true);
  await r.go();
  assert.equal(r.halt.why, 'stop');
  assert.equal(r.memory.cell('A').t, 'Beep');
  // The same for all the places without an action, even where no rule reads
  names.set(3, 'Boop');
  const all = new Run(layer, { at: 3, setup: 'à * : B = 1 ; stop', options });
  assert.ok(all.step());
  assert.equal(cell(all, 'B'), 1n);
  // An error belongs to the place, not to its symbol
  const wrong = new Run(layer, { at: 3, setup: 'at Boop : pop A', options });
  assert.equal(wrong.step(), false);
  assert.deepEqual([wrong.halt.why, wrong.halt.name, wrong.halt.rule], ['wrong', 'Boop', null]);
});

test('stepping over a call that its translation does not announce', async () => {
  // C d: push the position that follows, jump by d.  R: return
  const layer = await layerOf(
    [0x43, 1, 0x58, 0x53, 5, 0x52],
    [
      ...rules,
      { name: 'CALL', content: '43 d:(.)', action: 'push {*.end} ; go {*.end + d.sle}' },
      { name: 'RET', content: '52', action: 'pop T ; go T' }
    ]
  );
  const r = new Run(layer, { setup: 'SP = 0x1000', options });
  assert.equal(await r.over(), 'stop');
  assert.deepEqual([r.at, r.count, cell(r, 'A')], [2, 3, 5n]);
});

test('a breakpoint waits for its condition, or for a later pass', async () => {
  const stops = more => new Map([[3, more]]); // the start of the loop, at DEC
  const r = await start(LOOP);
  assert.equal(await r.go({ stops: stops({ when: 'A == 1' }) }), 'stop');
  assert.deepEqual([r.at, cell(r, 'A'), r.doubt], [3, 1n, null]);
  assert.equal(await r.go({ stops: stops({ when: 'A == 1' }) }), 'halt', 'it does not hold again');
  r.restart();
  assert.equal(await r.go({ stops: stops({ pass: 2 }) }), 'stop');
  assert.equal(cell(r, 'A'), 2n);
  r.restart();
  assert.equal(await r.go({ stops: stops({ when: 'A < 3', pass: 2 }) }), 'stop');
  assert.equal(cell(r, 'A'), 1n, 'only the passes where the condition holds count');
  // Going back in time obeys the same conditions
  assert.equal(await r.go({ back: true, stops: stops({ when: 'A == 3' }) }), 'stop');
  assert.equal(cell(r, 'A'), 3n);
  assert.equal(await r.go({ back: true, stops: stops({ when: 'A == 9' }) }), 'start');
});

test('a condition that cannot be answered stops the run, and says why', async () => {
  const r = await start(LOOP),
    before = () => new Map([[3, { when: 'Q > 2' }]]);
  assert.equal(await r.go({ stops: before() }), 'stop');
  assert.deepEqual(r.doubt, { text: 'Q > 2', unknown: 'Q > 0x2', message: '' });
  await r.go();
  assert.equal(r.doubt, null);
  r.restart();
  await r.go({ stops: new Map([[3, { when: 'A ==' }]]) });
  assert.notEqual(r.doubt.message, '');
});

test('watched values are read without leaving a trace', async () => {
  const r = await start(LOOP);
  r.step();
  const now = state(r),
    seen = r.touched();
  assert.deepEqual(r.measure('A * 2 + 1'), { v: 7n, t: '', real: undefined, error: '' });
  assert.equal(r.measure('[SP + 8]').v, null);
  assert.notEqual(r.measure('A +').error, '');
  assert.notEqual(r.measure('A = 5').error, '', 'a calculation cannot write');
  assert.equal(state(r), now);
  assert.deepEqual(r.touched(), seen);
  assert.equal(checkValue('A == 0 && [SP].4 > 2', options), '');
  for (const s of ['A = 1', 'A ; B', 'A //', '+', 'A when B']) assert.notEqual(checkValue(s, options), '', s);
});

test('a watched place stops the run when it is written or read, forwards and backwards', async () => {
  const r = await start(LOOP);
  // A is set at 0, then pushed and decreased by the loop
  assert.equal(await r.go({ guards: [{ text: 'Z' }] }), 'stop');
  assert.deepEqual(r.caught, { text: 'Z', from: 3, n: 3, wrote: true });
  assert.equal(await r.go({ guards: [{ text: 'A', read: true }] }), 'stop');
  assert.deepEqual([r.caught.from, r.caught.wrote], [2, false], 'the jump only reads Z');
  // Backwards, it stops where the place was written, before the step was done
  assert.equal(await r.go({ back: true, guards: [{ text: 'A' }] }), 'stop');
  assert.deepEqual([r.caught.from, r.at, cell(r, 'A')], [3, 3, 3n]);
  // The address is the one of the start: SP then changes
  const s = await start(LOOP);
  assert.equal(await s.go({ guards: [{ text: '[SP - 16]' }] }), 'stop');
  assert.deepEqual([s.caught.n, cell(s, 'SP')], [5, 0xff0n]);
  assert.equal(await s.go({ guards: [{ text: 'A + 1' }, { text: '[NOWHERE]' }] }), 'halt', 'these are not places');
  assert.equal(s.caught, null);
});

test('stepping over a call also stops at a watched place', async () => {
  const r = await start(LOOP);
  assert.equal(await r.over({ guards: [{ text: 'A' }] }), 'stop');
  assert.equal(r.caught.from, 0);
});

test('the history of a place says which steps wrote it, and what', async () => {
  const r = await start(LOOP);
  await r.go();
  const before = state(r),
    short = t => r.history(t).map(x => [x.n, x.from, x.val.v]);
  assert.deepEqual(short('A'), [
    [9, 3, 0n],
    [6, 3, 1n],
    [3, 3, 2n],
    [1, 0, 3n]
  ]);
  assert.deepEqual(short('[0xFF8]'), [[2, 2, 3n]]);
  assert.deepEqual(short('[0xFF0].1'), [[5, 2, 2n]]);
  assert.deepEqual(short('[0x5000]'), []);
  assert.equal(r.history('A + 1'), null);
  assert.equal(state(r), before, 'nothing changed');
  r.edit('A = 77');
  assert.deepEqual([r.history('A')[0].edit, r.history('A')[0].val.v], [true, 77n]);
  r.backTo(6);
  assert.deepEqual([r.count, r.at, cell(r, 'A')], [5, 3, 2n]);
});

test('the part of a cell has the history of the cell', async () => {
  const r = await start(LOOP, { setup: 'part LOW = A.1\nSP = 0x1000' });
  r.step();
  r.edit('A = 0x1234');
  assert.deepEqual(
    r.history('LOW').map(x => x.val.v),
    [0x34n, 3n]
  );
});

test('the names given in a function are shown at their places', async () => {
  const r = await start(LOOP);
  r.step();
  r.step();
  const v = r.view({
    names: [
      { text: '[SP]', name: 'saved' },
      { text: 'A', name: 'counter' },
      { text: 'not a place', name: 'x' }
    ]
  });
  assert.deepEqual(v.cells.find(c => c.name === 'A').called, ['counter']);
  assert.deepEqual(
    v.stack.map(x => x.names),
    [[{ at: 0, name: 'saved' }]]
  );
});

test('a stop can say why, and known() tells if a value is', async () => {
  const why = async (action, setup) => {
    const r = new Run(await layerOf([1], [{ name: 'A', content: '.', action }]), { setup, options });
    r.step();
    return [r.halt, cell(r, 'B')];
  };
  const big = 'stop "too large; not done // when it is" when A > 9 ; B = 1';
  assert.deepEqual(await why(big, 'A = 10 ; B = 0'), [
    { why: 'stop', reason: 'too large; not done // when it is' },
    0n
  ]);
  assert.deepEqual(await why(big, 'A = 9 ; B = 0'), [null, 1n]);
  assert.equal((await why(big, 'B = 0'))[0].why, 'condition');
  assert.equal(orders('arrêter "trop grand" quand A')[0].reason, 'trop grand');
  // A condition that is not known is not met, instead of waiting for an answer
  for (const word of ['known', 'connu']) {
    const sure = `stop "no" when ${word}(A + 1) && A > 9 ; B = ${word}(A)`;
    assert.deepEqual(await why(sure, 'B = 7'), [null, 0n]);
    assert.deepEqual(await why(sure, 'A = 9'), [null, 1n]);
    assert.equal((await why(sure, 'A = 10 ; B = 0'))[0].reason, 'no');
  }
  // Only a stop has a reason, and a note keeps its quotes
  assert.notEqual(check('go "a"'), '');
  assert.notEqual(check('B = "a"'), '');
  assert.notEqual(check('stop "a" "b"'), '');
  assert.equal(orders('A = 1 // the "first" one')[0].text, 'A = 1 // the "first" one');
});
