const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/memory.js');

const opts = { top: 'RSP', word: 8, read: (p, n) => (p === 16n ? BigInt.asUintN(n * 8, 0x1122334455667788n) : null) };
const run = (text, line = 1e9, o = opts) => M.replay(text, line, o);
const cell = (r, n) => {
  const x = r.memory.cell(n);
  return x.v === null ? x.t + ' ?' : x.v;
};
const clean = r => {
  assert.deepEqual([...r.errors], []);
  return r;
};
const calc = s => {
  const r = clean(run(s));
  return r.result.v === null ? r.result.t + ' ?' : r.result.v;
};

test('the calculator: precedence, sizes, signs and overflows', () => {
  assert.equal(calc('1 + 2 * 3'), 7n);
  assert.equal(calc('(1 + 2) * 3 - 0x10'), BigInt.asUintN(64, -7n));
  assert.equal(calc('0xFF & 0x0F | 1 << 8'), 0x10fn);
  assert.equal(calc('0x3258F80 - 0x1000 + 0x600'), 0x3258580n);
  assert.equal(calc('(0x1FF).1'), 0xffn);
  assert.equal(M.signed(calc('(0x1FF).s1'), 8), -1n);
  assert.equal(calc('~0'), 2n ** 64n - 1n);
  assert.equal(calc('1 << 64'), 0n);
  assert.equal(calc('file[0x10].2'), 0x7788n);
  assert.equal(calc('file[0x99]'), 'file[0x99] ?');
});

test('push, pop, reserve and free', () => {
  const text =
    'RSP = 0x1000\npush r15 // r15 kept\npush 5\nreserve 80\n[RSP + 72] = 0xAB // marker\nfree 80\npop A\npop rsp';
  let r = clean(run(text, 5));
  assert.equal(cell(r, 'rsp'), 0x1000n - 96n);
  const rows = r.memory.rows();
  assert.equal(rows.length, 12);
  assert.deepEqual([rows[0].a, rows[0].off, rows[0].live, rows[0].names[0].name], [0xff8n, 88n, true, 'r15 kept']);
  assert.deepEqual([rows[0].parts[0].val.v, rows[0].parts[0].val.t], [null, 'r15']);
  assert.deepEqual([rows[2].off, rows[2].fresh, rows[2].parts[0].val.v], [72n, true, 0xabn]);
  // What is freed stays written, but loses its name
  r = clean(run(text, 7));
  assert.equal(cell(r, 'A'), 5n);
  const freed = r.memory.rows().find(x => x.a === 0x1000n - 24n);
  assert.deepEqual([freed.freed, freed.live, freed.names.length, freed.parts[0].val.v], [true, false, 0, 0xabn]);
});

test('an unknown stays unknown, except when it cancels out', () => {
  const r = clean(
    run(
      'RAX = RCX + 8\nB = RAX ^ RAX\npush RCX\n'.replace('push', 'RSP = 0x100\npush') +
        'C = [RSP]\nD = [RSP + 16]\nE = C - RCX'
    )
  );
  assert.equal(cell(r, 'RAX'), 'RCX + 0x8 ?');
  assert.equal(cell(r, 'B'), 0n);
  assert.equal(cell(r, 'C'), 'RCX ?');
  assert.equal(cell(r, 'D'), '[108] ?');
  assert.equal(cell(r, 'E'), 0n);
});

test('writing part of a cell, low byte first', () => {
  const r = clean(
    run(
      'RSP = 0x100\nreserve 8\n[RSP] = 0x1122334455667788\n[RSP + 4].4 = 0xAABBCCDD\nA = [RSP]\nB = [RSP + 1].2\n[RSP].1 = x\nC = [RSP]\nD = [RSP + 4].s4'
    )
  );
  assert.equal(cell(r, 'A'), 0xaabbccdd55667788n);
  assert.equal(cell(r, 'B'), 0x6677n);
  assert.equal(cell(r, 'C'), '[F8] ?');
  assert.equal(M.signed(cell(r, 'D'), 8), BigInt.asIntN(32, 0xaabbccddn));
  const { parts } = r.memory.rows()[0];
  assert.deepEqual(
    parts.map(p => [p.at, p.n, p.whole]),
    [
      [0, 1, true],
      [1, 3, false],
      [4, 4, true]
    ]
  );
  assert.equal(parts[1].val.v, 0x556677n);
});

test('short assignments and 4-byte cells', () => {
  const r = clean(
    run('RSP = 0x100\nRSP -= 8\nA = 5\nA += 3\n[RSP] = 1\n[RSP] |= 6\nB = 0 - 1', 99, { ...opts, word: 4 })
  );
  assert.deepEqual([cell(r, 'RSP'), cell(r, 'A'), cell(r, 'B')], [0xf8n, 8n, 0xffffffffn]);
  assert.equal(r.memory.load(0xf8n, 4).v, 7n);
  const s = clean(run('A = 0x300000 // size\nA >>= 21\nA <<= 4\nB = x\nB ^= x'));
  assert.deepEqual([cell(s, 'A'), cell(s, 'B'), s.memory.cells.get('A').note], [16n, 0n, 'size']);
  assert.equal(run('A = 1 // one\nA = 2').memory.cells.get('A').note, '');
});

test('a wrong line is reported and changes nothing', () => {
  const r = run('push 1\nRSP = 0x100\nreserve RCX\n1 / 0\nA = = 2\npush\n[RCX] = 1\nA = [1].3\n5 é5\npush 2', 2);
  assert.deepEqual(
    [...r.errors.keys()].sort((a, b) => a - b),
    [1, 3, 4, 5, 6, 7, 8, 9]
  );
  assert.equal(cell(r, 'RSP'), 0x100n);
  assert.equal(cell(run('RSP = 0x100\npush 1 +'), 'RSP'), 0x100n);
  assert.match(M.attempt('', 0, 'push 1', opts).error, /RSP = 0x1000/);
  assert.equal(M.attempt('A = 2', 1, 'A * 4', opts).result.v, 8n);
});

test('a large reservation stays light, and distant memory has its place', () => {
  const r = clean(run('RSP = 0x7FFF0000\nreserve 0x100000\n[0x10] = 1\nreserve 0'));
  const rows = r.memory.rows();
  assert.ok(rows.length < 10);
  assert.ok(rows.some(x => x.gap && x.inside) && rows.some(x => x.gap && !x.inside));
  assert.equal(rows[rows.length - 1].a, 0x10n);
});

test('renaming the top of the stack follows the text, not the notes', () => {
  assert.equal(M.rename('Top = 4 // Top\nA = top + Tops', 'Top', 'RSP'), 'RSP = 4 // Top\nA = RSP + Tops');
  assert.ok(M.validName('RSP') && !M.validName('push') && !M.validName('4a') && !M.validName(''));
});

test('comparisons and logic, with unknowns that do not matter', () => {
  assert.deepEqual(
    [
      '1 + 1 == 2',
      '3 < 2',
      '2 <= 2',
      '1 != 1',
      '-1 > 5',
      '1 && 2',
      '0 || 0',
      '!0',
      '!7',
      '1 << 2 == 4',
      '6 & 3 == 3'
    ].map(calc),
    [1n, 0n, 1n, 0n, 1n, 1n, 0n, 1n, 0n, 1n, 0n]
  );
  assert.equal(calc('0 && x'), 0n);
  assert.equal(calc('x || 1'), 1n);
  assert.equal(calc('x == x'), 1n);
  assert.equal(calc('x & 0'), 0n);
  assert.equal(calc('x == 1'), 'x == 0x1 ?');
  assert.equal(calc('1 && x'), '0x1 && x ?');
  assert.deepEqual(['A == 1', '[A] <= 2', 'A = 1', 'A += 1', 'A <<= 1', 'part B = A.1'].map(M.acts), [
    false,
    false,
    true,
    true,
    true,
    true
  ]);
});

test('parts of a cell', () => {
  const parts = 'part EAX = RAX.4 clear\npart AX = RAX.2\npart AH = (RAX >> 8).1\nmorceau AL = RAX.1\n';
  let r = clean(
    run(parts + 'RAX = 0x1122334455667788\nA = EAX\nB = AX\nC = AH\nAH = 0x1FF\nD = RAX\nEAX = 5\nE = RAX')
  );
  assert.deepEqual(
    ['A', 'B', 'C', 'D', 'E'].map(n => cell(r, n)),
    [0x55667788n, 0x7788n, 0x77n, 0x112233445566ff88n, 5n]
  );
  // An unknown part cancels out with itself, but not with what it was before
  r = clean(run(parts + 'A = EAX ^ EAX\nB = AX\nAL = 1\nC = AX - B\nD = AX - AX\nE = AL'));
  assert.equal(cell(r, 'A'), 0n);
  assert.equal(cell(r, 'D'), 0n);
  assert.match(String(cell(r, 'C')), /\?$/);
  for (const bad of ['part A = B.3', 'part A = (B >> 60).1', 'part A = A.1', 'part A = B', 'part B = EAX.1'])
    assert.equal(run(parts + bad).errors.size, 1, bad);
});

test('two unknowns written at the same place do not cancel out', () => {
  const r = clean(run('RSP = 0x100\n[RSP] = x\n[RSP].1 = y\nA = [RSP]\n[RSP].1 = z\nB = [RSP]\nC = A - B'));
  assert.match(String(cell(r, 'C')), /\?$/);
});

test('a part written into an unknown cell is known', () => {
  const m = new M.Memory();
  for (const l of ['part EAX = RAX.4 clear', 'part AX = RAX.2', 'part AL = RAX.1', 'part AH = (RAX >> 8).1'])
    m.run(l, 1);
  m.run('AX = 0x1234', 1);
  assert.equal(m.cell('RAX').v, null);
  assert.deepEqual([m.cell('AX').v, m.cell('AL').v, m.cell('AH').v], [0x1234n, 0x34n, 0x12n]);
  m.run('AL = 5', 1);
  assert.equal(m.cell('AL').v, 5n);
  assert.equal(m.cell('AX').v, null);
  m.run('AH = AL', 1);
  assert.deepEqual([m.cell('AL').v, m.cell('AH').v], [5n, 5n]);
  // The whole changes: nothing is left of it
  m.run('RAX = B', 1);
  assert.equal(m.cell('AL').v, null);
});

/* ---------- Numbers with a point ---------- */
const store = new DataView(new ArrayBuffer(8)),
  bits8 = x => (store.setFloat64(0, x), store.getBigUint64(0)),
  bits4 = x => (store.setFloat32(0, x), BigInt(store.getUint32(0)));
// The value of a calculation, after having given some cells
function worth(text, cells = {}) {
  const m = new M.Memory();
  for (const k in cells) m.run(`${k} = ${cells[k]}`, 1);
  m.open(text);
  const x = m.expr(0);
  m.end();
  return x;
}

test('numbers with a point are calculated like the machine does', () => {
  const list = [0, -0, 1, -1.5, 0.1, 1 / 3, 1e300, -1e-310, 5e-324, 16777217, 2 ** 53 + 2, Infinity, -Infinity];
  const does = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b };
  for (const a of list)
    for (const b of list) {
      for (const op in does) {
        const r = does[op](a, b),
          s = Math.fround(does[op](Math.fround(a), Math.fround(b))),
          x = worth(`float8(A ${op} B)`, { A: bits8(a), B: bits8(b) }),
          y = worth(`float4(A ${op} B)`, { A: bits4(a), B: bits4(b) });
        assert.equal(x.v, Number.isNaN(r) ? 0xfff8000000000000n : bits8(r), `${a} ${op} ${b}`);
        assert.ok(Object.is(x.real, r));
        assert.equal(y.v, Number.isNaN(s) ? 0xffc00000n : bits4(s), `${a} ${op} ${b}, 4 bytes`);
      }
      assert.equal(worth('float8(A < B)', { A: bits8(a), B: bits8(b) }).v, a < b ? 1n : 0n);
      assert.equal(worth('float8(A == B)', { A: bits8(a), B: bits8(b) }).v, a === b ? 1n : 0n);
    }
  const nan = { A: 0x7ff8000000000001n };
  assert.equal(worth('float8(A == A)', nan).v, 0n);
  assert.equal(worth('float8(A != A)', nan).v, 1n);
});

test('from a number to another: sizes, whole numbers, roundings', () => {
  const f = (text, cells) => worth(text, cells).real;
  assert.equal(f('float8(1 + 2 * 3 - 8 / 4)'), 5);
  assert.equal(f('float8(-(1 + 1))'), -2);
  assert.equal(f('float8(float4(A))', { A: bits4(0.1) }), Math.fround(0.1));
  assert.equal(f('float4(float8(A))', { A: bits8(0.1) }), Math.fround(0.1));
  assert.equal(f('float8(int(A))', { A: '-7' }), -7);
  assert.equal(f('float4(bits(A >> 32))', { A: bits4(2.5) << 32n }), 2.5);
  assert.equal(f('float8(root(A))', { A: bits8(2) }), Math.SQRT2);
  assert.equal(f('flottant8(racine(A))', { A: bits8(9) }), 3);
  for (const [x, r] of [
    [0.5, 0],
    [1.5, 2],
    [2.5, 2],
    [-2.5, -2],
    [-0.4, -0],
    [2.6, 3]
  ])
    assert.ok(Object.is(f('float8(nearest(A))', { A: bits8(x) }), r), `${x}`);
  assert.equal(worth('int(float8(A)) + 1', { A: bits8(-3.9) }).v, 2n ** 64n - 2n);
  assert.equal(worth('int(float8(A))', { A: bits8(1e30) }).v, null, 'no agreed value');
  assert.equal(worth('float8(A + 1)').v, null);
  assert.throws(() => worth('int(A)', { A: 1 }), M.MemoryError);
  assert.throws(() => worth('float8(1 < 2 < 3)'), M.MemoryError);
  // A cell can still have one of these names
  assert.equal(worth('floor + 1', { floor: 2 }).v, 3n);
});

test('a whole number becomes one of 4 bytes with a single rounding', () => {
  // The exact answer: the nearest multiple of the step, the even one when two are as near
  const exact = v => {
    const m = v < 0n ? -v : v,
      s = 2n ** BigInt(Math.max(0, m.toString(2).length - 24)),
      low = m / s,
      d = (m % s) * 2n,
      r = (d > s || (d === s && low % 2n === 1n) ? low + 1n : low) * s;
    return Number(v < 0n ? -r : r);
  };
  let seed = 7n;
  const list = [
    2n ** 62n + 2n ** 38n + 1n,
    2n ** 62n + 2n ** 38n,
    2n ** 62n + 2n ** 38n - 1n,
    16777217n,
    16777219n,
    0n
  ];
  for (let i = 0; i < 3000; i++) {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
    list.push(BigInt.asIntN(64, seed) >> BigInt(i % 50));
  }
  for (const v of list) assert.equal(worth('float4(int(A))', { A: String(v) }).real, exact(v), String(v));
});

test('a number with a point stays one when it is copied, not when its bits change', () => {
  const m = new M.Memory();
  for (const l of ['A = float8(1 / 4)', 'B = A', '[0x100] = B', 'C = [0x100]', 'D = C ^ 0', '[0x200].4 = A'])
    m.run(l, 1);
  assert.equal(m.cell('C').real, 0.25);
  assert.equal(m.cell('D').real, undefined);
  assert.equal(m.load(0x200n, 4).real, undefined);
});
