/* The actions of the x64 preset, checked against a second description of the processor, written here in another way:
 * exact numbers without a size limit, instead of the 64-bit cells the actions have. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../src/engine.js');
const { Run, check } = require('../src/run.js');

const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, `../presets/${f}.archeos.json`), 'utf8'));
const PRESETS = { en: 'windows-x64-executable-complete', fr: 'executable-windows-x64-complet' };

// The rules of the instructions, for bytes that are only instructions
function machine(preset) {
  const pieces = new Map(preset.pieces.map(p => [p.name, p.text])),
    tables = new Map(preset.tables.map(t => [t.name, E.parseTable(t.text)])),
    [head, code] = preset.layers,
    of = group => new Set(head.rules.filter(r => !!r.group === group).map(r => r.name)),
    names = of(false),
    groups = of(true),
    rules = code.rules
      .filter(r => r.action)
      .map((r, i) => ({ ...E.expandRule(r, pieces), id: 'r' + i, inside: '', group: false }));
  const parts = preset.run.setup
    .split('\n')
    .filter(l => /^(part|morceau) /.test(l))
    .join('\n');
  const options = { word: 8, top: 'RSP' },
    known = new Map(),
    compile = (list, doc, base) => list.map(r => E.compileRule(r, base, doc, names, groups, tables)),
    empty = E.makeDoc(new Uint8Array(1), 'bytes'),
    // The bytes each rule can begin with: only those that can read an instruction are prepared for it
    openings = compile(rules, empty, E.baseLayer(empty)).map(c => c.openings),
    fits = (o, bytes, at) => o.every((set, k) => at + k >= bytes.length || set[bytes[at + k]] === 1);
  let first = null;
  async function read(bytes) {
    const doc = E.makeDoc(Uint8Array.from(bytes), 'bytes'),
      base = E.baseLayer(doc),
      some = rules.filter((_, i) => bytes.some((_, at) => openings[i].some(o => fits(o, bytes, at)))),
      layer = await E.runChain(base, compile(some, doc, base));
    // The parts of the registers are the same each time: they are not read again
    first = first || new Run(layer, { setup: parts, options });
    assert.deepEqual(first.errors, []);
    return setup => {
      const r = new Run(layer, { options });
      r.memory.parts = first.memory.parts;
      assert.equal(r.edit(setup), '');
      return r;
    };
  }
  return bytes => {
    const key = bytes.join(' ');
    if (!known.has(key)) known.set(key, read(bytes));
    return known.get(key);
  };
}
const en = machine(load(PRESETS.en)),
  fr = machine(load(PRESETS.fr));

const bits = n => BigInt(n * 8),
  cut = (v, n) => BigInt.asUintN(n * 8, v),
  sig = (v, n) => BigInt.asIntN(n * 8, v),
  REGS = { 1: ['CL', 'DL', 'AL'], 2: ['CX', 'DX', 'AX'], 4: ['ECX', 'EDX', 'EAX'], 8: ['RCX', 'RDX', 'RAX'] },
  // Prefixes and opcode of an instruction for operands of n bytes
  code = (n, op, two) => [...(n === 2 ? [0x66] : []), ...(n === 8 ? [0x48] : []), ...(two ? [0x0f] : []), op];
const EDGES = n => {
  const top = 1n << (bits(n) - 1n);
  return [
    0n,
    1n,
    2n,
    7n,
    top - 1n,
    top,
    top + 1n,
    2n * top - 1n,
    cut(0x9e3779b97f4a7c15n, n),
    cut(0x123456789abcdef1n, n)
  ];
};
// Runs one instruction, and gives what it leaves
async function run(make, setup) {
  const r = (await make)(setup);
  assert.ok(r.step(), JSON.stringify(r.halt, (k, v) => (typeof v === 'bigint' ? String(v) : v)) + ' ' + setup);
  return { r, at: r.at, get: x => r.memory.cell(x).v, mem: (a, n) => r.memory.load(a, n).v };
}
// The run must stop on this instruction, say why, and leave the registers as they were
async function refuses(make, setup, why) {
  const r = (await make)(setup),
    registers = () => ['RAX', 'RCX', 'RDX', 'RBX', 'XMM1'].map(x => r.memory.cell(x).v),
    before = registers(),
    at = r.at;
  r.step();
  assert.equal(r.halt && r.halt.why, 'stop', setup);
  assert.ok(r.halt.reason.includes(why), `${r.halt.reason} ${setup}`);
  assert.deepEqual([r.at, ...registers()], [at, ...before], setup);
}
function flags(o, want, about) {
  for (const f in want) assert.equal(o.get(f), want[f] === null ? null : BigInt(want[f]), f + ' ' + about);
}
// The parity flag says if the lowest byte has an even number of bits at 1
const even = r => [...(r & 0xffn).toString(2)].filter(b => b === '1').length % 2 === 0;
const zs = (r, n) => ({ ZF: r === 0n, SF: sig(r, n) < 0n, PF: even(r) });

test('every action of the preset is written properly, in both languages', async () => {
  for (const f of Object.values(PRESETS)) {
    const p = load(f),
      pieces = new Map(p.pieces.map(x => [x.name, x.text]));
    assert.ok(p.layers[1].rules.filter(r => r.action).length > 150);
    for (const t of p.tables)
      if (/Actions|^Tests$|Changements|BitChanges/.test(t.name))
        for (const [k, text] of E.parseTable(t.text).map)
          if (!/^(Tests|LoopTests|TestsBoucle)$/.test(t.name)) assert.equal(check(text), '', `${t.name} ${k}`);
          else assert.equal(check('A = ' + text), '', `${t.name} ${k}`);
    for (const r of p.layers[1].rules) if (r.action) E.expandRule(r, pieces);
  }
});

test('calculations and their flags', async () => {
  const OPS = {
    0: (a, b) => a + b,
    1: (a, b) => a | b,
    2: (a, b, c) => a + b + c,
    3: (a, b, c) => a - b - c,
    4: (a, b) => a & b,
    5: (a, b) => a - b,
    6: (a, b) => a ^ b,
    7: (a, b) => a - b
  };
  for (const n of [1, 2, 4, 8])
    for (let op = 0; op < 8; op++) {
      const [d, s] = REGS[n],
        full = REGS[8][0],
        wide = n === 1 ? 0 : 1,
        forms = [
          [en([...code(n, op * 8 + wide), 0xd1]), 'register'], // op rcx, rdx
          [en([...code(n, op * 8 + 2 + wide), 0x0a]), 'load'], // op rcx, [rdx]
          [en([...code(n, op * 8 + wide), 0x0a]), 'store'] // op [rdx], rcx
        ];
      for (const a of EDGES(n))
        for (const b of EDGES(n))
          for (const c of op === 2 || op === 3 ? [0n, 1n] : [0n]) {
            const logic = [1, 4, 6].includes(op),
              exact = OPS[op](a, b, c),
              r = cut(exact, n),
              s1 = OPS[op](sig(a, n), sig(b, n), c),
              want = {
                CF: !logic && (exact < 0n || exact >> bits(n) !== 0n),
                OF: !logic && s1 !== sig(s1, n),
                ...zs(r, n)
              },
              about = `op ${op}, ${n} bytes, ${a} ${b} ${c}`;
            for (const [make, form] of forms) {
              if (form !== 'register' && (a + b) % 3n) continue;
              const mem = form === 'register' ? '' : `RDX = 0x5000 ; [0x5000].${n} = ${form === 'load' ? b : a}`,
                o = await run(
                  make,
                  `RCX = 0x1122334455667788 ; ${d} = ${form === 'store' ? b : a} ; CF = ${c}\n${mem || `${s} = ${b}`}`
                );
              flags(o, want, about + ' ' + form);
              const left = op === 7 ? a : r;
              assert.equal(form === 'store' ? o.mem(0x5000n, n) : o.get(d), left, about + ' ' + form);
              // A 32-bit result clears the top of the register, the smaller ones keep it
              if (form === 'register' && op !== 7)
                assert.equal(
                  o.get(full),
                  n >= 4 ? left : (0x1122334455667788n & ~((1n << bits(n)) - 1n)) | left,
                  about
                );
            }
          }
    }
});

test('shifts and rotations', async () => {
  for (const n of [1, 2, 4, 8]) {
    const w = bits(n),
      mask = (1n << w) - 1n;
    for (let op = 0; op < 8; op++) {
      const make = en([...code(n, n === 1 ? 0xd2 : 0xd3), 0xc2 + op * 8]), // op edx, cl
        fixed = en([...code(n, n === 1 ? 0xc0 : 0xc1), 0xc2 + op * 8, 3]);
      for (const a of EDGES(n))
        for (const raw of [0, 1, 2, 3, 7, 8, 9, 15, 17, 31, 32, 33, 63, 64])
          for (const cf of [0n, 1n]) {
            const count = raw & (n === 8 ? 63 : 31);
            // One bit at a time, as the processor describes it
            let r = a,
              c = cf;
            for (let i = 0; i < count; i++) {
              const hi = (r >> (w - 1n)) & 1n,
                lo = r & 1n;
              if (op === 0) [r, c] = [((r << 1n) & mask) | hi, hi];
              else if (op === 1) [r, c] = [(r >> 1n) | (lo << (w - 1n)), lo];
              else if (op === 2) [r, c] = [((r << 1n) & mask) | c, hi];
              else if (op === 3) [r, c] = [(r >> 1n) | (c << (w - 1n)), lo];
              else if (op === 5) [r, c] = [r >> 1n, lo];
              else if (op === 7) [r, c] = [(r >> 1n) | (hi << (w - 1n)), lo];
              else [r, c] = [(r << 1n) & mask, hi];
            }
            const top = v => (v >> (w - 1n)) & 1n,
              about = `shift ${op}, ${n} bytes, ${a} by ${raw}, CF ${cf}`,
              set = `RCX = ${raw} ; RDX = ${a} ; CF = ${cf} ; OF = 5 ; ZF = 6 ; SF = 7 ; PF = 8`,
              o = await run(make, set);
            assert.equal(o.get(REGS[n][1]), r, about);
            const over =
              count === 0
                ? 5n
                : count > 1
                  ? null
                  : {
                      0: top(r) ^ c,
                      1: top(r) ^ ((r >> (w - 2n)) & 1n),
                      2: top(r) ^ c,
                      3: top(r) ^ ((r >> (w - 2n)) & 1n),
                      4: top(r) ^ c,
                      5: top(a),
                      6: top(r) ^ c,
                      7: 0n
                    }[op];
            // Beyond the size, the carry of a shift is not defined
            const want = { OF: over };
            if (op < 4 || op === 7 || count <= n * 8) want.CF = c;
            if (op < 4 || !count) Object.assign(want, { ZF: 6n, SF: 7n, PF: 8n });
            else Object.assign(want, zs(r, n));
            flags(o, want, about);
            if (raw === 3) assert.equal((await run(fixed, set)).get(REGS[n][1]), r, about);
          }
    }
  }
});

test('multiplications and divisions', async () => {
  const HI = { 1: 'AH', 2: 'DX', 4: 'EDX', 8: 'RDX' };
  for (const n of [1, 2, 4, 8]) {
    const w = bits(n),
      acc = REGS[n][2],
      hi = HI[n],
      form = op => en([...code(n, n === 1 ? 0xf6 : 0xf7), 0xc3 + op * 8]), // op rbx
      [not, neg, mul, imul, div, idiv] = [2, 3, 4, 5, 6, 7].map(form),
      b0 = { 1: 'BL', 2: 'BX', 4: 'EBX', 8: 'RBX' }[n],
      two = n > 1 && en([...code(n, 0xaf, true), 0xcb]), // imul rcx, rbx
      three = n > 2 && en([...code(n, 0x6b), 0xcb, 0xf9]); // imul rcx, rbx, -7
    for (const a of EDGES(n)) {
      let o = await run(not, `RBX = ${a} ; CF = 9`);
      assert.equal(o.get(b0), cut(~a, n));
      assert.equal(o.get('CF'), 9n);
      o = await run(neg, `RBX = ${a}`);
      assert.equal(o.get(b0), cut(-a, n));
      flags(o, { CF: a !== 0n, OF: a === 1n << (w - 1n), ...zs(cut(-a, n), n) }, 'neg ' + a);
      if (three) {
        o = await run(three, `RBX = ${a}`);
        const p = sig(a, n) * -7n;
        assert.equal(o.get(REGS[n][0]), cut(p, n), `imul3 ${n} ${a}`);
        flags(o, { CF: p !== sig(p, n), OF: p !== sig(p, n) }, `imul3 ${n} ${a}`);
      }
      for (const b of EDGES(n)) {
        const about = `${n} bytes, ${a} ${b}`,
          set = `RDX = 0 ; RAX = ${a} ; RBX = ${b} ; RCX = ${a}`;
        for (const [make, p] of [
          [mul, a * b],
          [imul, sig(a, n) * sig(b, n)]
        ]) {
          o = await run(make, set);
          assert.deepEqual([o.get(acc), o.get(hi)], [cut(p, n), cut(p >> w, n)], about);
          const out = make === mul ? p >> w !== 0n : p !== sig(p, n);
          flags(o, { CF: out, OF: out, ZF: null }, about);
        }
        if (two) {
          o = await run(two, set);
          const p = sig(a, n) * sig(b, n);
          assert.equal(o.get(REGS[n][0]), cut(p, n), 'imul2 ' + about);
          flags(o, { CF: p !== sig(p, n), OF: p !== sig(p, n) }, 'imul2 ' + about);
        }
        if (!b) continue;
        // The high half: zero, then the sign, then (except for 64 bits) something else
        const half = hi === 'AH' ? v => `RAX = ${a | (v << 8n)}` : v => `RAX = ${a} ; RDX = ${v}`;
        for (const h of n === 8 ? [0n] : [0n, 1n, b - 1n]) {
          const x = (h << w) | a,
            q = x / b;
          if (q >> w) {
            await refuses(div, `RBX = ${b} ; ${half(h)}`, 'large');
            continue;
          }
          o = await run(div, `RBX = ${b} ; ${half(h)}`);
          assert.equal(o.get(acc), q, `div ${about} ${h}`);
          assert.equal(o.get(hi), x % b, `div ${about} ${h}`);
        }
        for (const h of n === 8 ? [cut(sig(a, n) >> 63n, n)] : [0n, cut(-1n, n), 1n]) {
          const x = BigInt.asIntN(n * 16, (h << w) | a),
            y = sig(b, n),
            q = x / y,
            fits = q === sig(q, n);
          if (!fits) {
            await refuses(idiv, `RBX = ${b} ; ${half(h)}`, 'large');
            continue;
          }
          o = await run(idiv, `RBX = ${b} ; ${half(h)}`);
          assert.equal(o.get(acc), cut(q, n), `idiv ${about} ${h}`);
          assert.equal(o.get(hi), cut(x % y, n), `idiv ${about} ${h}`);
        }
      }
    }
    if (n === 8) {
      // On 128 bits, the result is not calculated, but one that does not fit is known
      assert.equal((await run(div, 'RDX = 1 ; RAX = 5 ; RBX = 9')).get('RAX'), null);
      await refuses(div, 'RDX = 9 ; RAX = 5 ; RBX = 9', 'large');
      for (const b of EDGES(8).filter(b => b))
        for (const h of EDGES(8))
          for (const a of EDGES(8)) {
            const q = sig((h << 64n) | a, 16) / sig(b, 8),
              set = `RBX = ${b} ; RDX = ${h} ; RAX = ${a}`;
            if (q === sig(q, 8)) await run(idiv, set);
            else await refuses(idiv, set, 'large');
          }
    }
  }
});

test('bits: search, count, test and change', async () => {
  const low = (v, w) => {
      for (let i = 0; i < w; i++) if ((v >> BigInt(i)) & 1n) return BigInt(i);
      return null;
    },
    high = (v, w) => {
      for (let i = w; i--;) if ((v >> BigInt(i)) & 1n) return BigInt(i);
      return null;
    };
  for (const n of [2, 4, 8]) {
    const w = n * 8,
      c = REGS[n][0],
      make = (op, rep) => en([...(rep ? [0xf3] : []), ...code(n, op, true), 0xca]), // op ecx, edx
      rep = op => (n === 2 ? en([0x66, 0xf3, 0x0f, op, 0xca]) : make(op, true)),
      [bsf, bsr] = [make(0xbc), make(0xbd)],
      [popcnt, tzcnt, lzcnt] = [0xb8, 0xbc, 0xbd].map(rep);
    for (const v of [...EDGES(n), 0x80n, 0x100n, cut(0xf0f0000000000000n, n), cut(0x5a5a5a5a5a5a5a5an, n)]) {
      const set = `RCX = 77 ; RDX = ${v}`,
        about = `${n} bytes, ${v}`;
      assert.equal((await run(bsf, set)).get(c), low(v, w) ?? 77n, 'bsf ' + about);
      assert.equal((await run(bsr, set)).get(c), high(v, w) ?? 77n, 'bsr ' + about);
      flags(await run(bsr, set), { ZF: v === 0n }, about);
      const ones = BigInt([...v.toString(2)].filter(x => x === '1').length);
      assert.equal((await run(popcnt, set)).get(c), ones, 'popcnt ' + about);
      assert.equal((await run(tzcnt, set)).get(c), low(v, w) ?? BigInt(w), 'tzcnt ' + about);
      const lz = v ? BigInt(w - 1) - high(v, w) : BigInt(w);
      assert.equal((await run(lzcnt, set)).get(c), lz, 'lzcnt ' + about);
      flags(await run(lzcnt, set), { CF: v === 0n, ZF: lz === 0n }, 'lzcnt ' + about);
      for (const [op, ext, change] of [
        [0xa3, 4, x => x],
        [0xab, 5, (x, b) => x | b],
        [0xb3, 6, (x, b) => x & ~b],
        [0xbb, 7, (x, b) => x ^ b]
      ])
        for (const i of [0, 1, 7, w - 1, w + 2, -3]) {
          const at = BigInt(((i % w) + w) % w),
            b = 1n << at,
            want = change(v, b),
            index = cut(BigInt(i), n),
            carry = { CF: (v >> at) & 1n };
          let o = await run(en([...code(n, op, true), 0xca]), `RDX = ${v} ; RCX = ${index}`);
          assert.equal(o.get(REGS[n][1]), want, `bt ${op} ${i} ${about}`);
          flags(o, carry, about);
          o = await run(en([...code(n, 0xba, true), 0xc2 + ext * 8, i & 255]), `RDX = ${v}`);
          assert.equal(o.get(REGS[n][1]), want, `bt constant ${ext} ${i} ${about}`);
          // In memory, a register can point to a bit far from the address
          const place = 0x5000n + BigInt(Math.floor(i / w) * n);
          o = await run(en([...code(n, op, true), 0x0b]), `RBX = 0x5000 ; RCX = ${index} ; [${place}].${n} = ${v}`);
          assert.equal(o.mem(place, n), want, `bt memory ${op} ${i} ${about}`);
          flags(o, carry, about);
        }
    }
  }
});

test('moves, extensions, exchanges and conditions', async () => {
  const v = 0x8899aabbccddeeffn,
    set = `RCX = 0x1111111111111111 ; RDX = ${v} ; [0x5000] = ${v} ; RBX = 0x5000`,
    left = async (bytes, x = 'RCX', more = '') => (await run(en(bytes), set + more)).get(x);
  assert.equal(await left([0x48, 0x89, 0xd1]), v);
  assert.equal(await left([0x89, 0xd1]), 0xccddeeffn);
  assert.equal(await left([0x66, 0x89, 0xd1]), 0x111111111111eeffn);
  assert.equal(await left([0x88, 0xf5]), 0x111111111111ee11n); // mov ch, dh
  assert.equal(await left([0x48, 0x8b, 0x0b]), v);
  assert.equal(await left([0x48, 0x87, 0xd1]), v);
  assert.equal(await left([0x48, 0x87, 0xd1], 'RDX'), 0x1111111111111111n);
  assert.equal(await left([0x48, 0x63, 0xca]), 0xffffffffccddeeffn);
  assert.equal(await left([0x0f, 0xb6, 0xca]), 0xffn);
  assert.equal(await left([0x0f, 0xbe, 0xca]), 0xffffffffn);
  assert.equal(await left([0x48, 0x0f, 0xbe, 0xca]), cut(-1n, 8));
  assert.equal(await left([0x0f, 0xb7, 0x0b]), 0xeeffn);
  assert.equal(await left([0x48, 0x0f, 0xbf, 0x0b]), 0xffffffffffffeeffn);
  assert.equal(await left([0x0f, 0xc9]), 0x11111111n);
  assert.equal(await left([0x48, 0x0f, 0xca], 'RDX'), 0xffeeddccbbaa9988n);
  assert.equal(await left([0x0f, 0xca], 'RDX'), 0xffeeddccn);
  assert.equal(await left([0x48, 0xc7, 0xc1, 0xfe, 0xff, 0xff, 0xff]), cut(-2n, 8));
  assert.equal(await left([0xb9, 0xfe, 0xff, 0xff, 0xff]), 0xfffffffen);
  assert.equal(await left([0x49, 0xb8, 1, 2, 3, 4, 5, 6, 7, 0x88], 'R8'), 0x8807060504030201n);
  assert.equal(await left([0x48, 0x8d, 0x4c, 0xd3, 0xf8], 'RCX'), cut(0x5000n + v * 8n - 8n, 8)); // lea rcx, [rbx+rdx*8-8]
  assert.equal(await left([0x48, 0x8b, 0x0c, 0x25, 0, 0x50, 0, 0]), v); // no register in the address
  assert.equal(await left([0x48, 0x98], 'RAX', ' ; EAX = 0x80000000'), 0xffffffff80000000n);
  assert.equal(await left([0x48, 0x99], 'RDX', ' ; RAX = 5'), 0n);
  assert.equal(await left([0x99], 'RDX', ' ; EAX = 0x80000000'), 0xffffffffn);
  // Conditions, for all the flags
  const holds = (o, s, z, c) => [o, c, z, c || z, s, null, s !== o, z || s !== o];
  for (let f = 0; f < 16; f++) {
    const [o, s, z, c] = [1, 2, 4, 8].map(k => !!(f & k)),
      now = ` ; OF = ${+o} ; SF = ${+s} ; ZF = ${+z} ; CF = ${+c}`;
    for (const [k, yes] of holds(o, s, z, c).entries()) {
      if (yes === null) continue;
      for (const not of [0, 1]) {
        const t = yes !== !!not,
          i = 2 * k + not;
        assert.equal((await run(en([0x70 + i, 5]), set + now)).at, t ? 7 : 2, `jump ${i} ${now}`);
        assert.equal(await left([0x0f, 0x90 + i, 0xc1], 'CL', now), BigInt(t), `set ${i}`);
        assert.equal(await left([0x0f, 0x40 + i, 0xca], 'RCX', now), t ? 0xccddeeffn : 0x11111111n, `cmov ${i}`);
      }
    }
  }
  // cmpxchg [rbx], rcx and xadd [rbx], rcx
  let o = await run(en([0x48, 0x0f, 0xb1, 0x0b]), set + ` ; RAX = ${v}`);
  assert.deepEqual([o.mem(0x5000n, 8), o.get('ZF'), o.get('RAX')], [0x1111111111111111n, 1n, v]);
  o = await run(en([0x48, 0x0f, 0xb1, 0x0b]), set + ' ; RAX = 3');
  assert.deepEqual([o.mem(0x5000n, 8), o.get('ZF'), o.get('RAX')], [v, 0n, v]);
  o = await run(en([0x48, 0x0f, 0xc1, 0x0b]), set);
  assert.deepEqual([o.mem(0x5000n, 8), o.get('RCX')], [cut(v + 0x1111111111111111n, 8), v]);
});

test('a register cleared with itself is known, even if it was not', async () => {
  for (const [bytes, x] of [
    [[0x33, 0xc9], 'RCX'],
    [[0x48, 0x2b, 0xc9], 'RCX'],
    [[0x0f, 0x57, 0xc0], 'XMM0H']
  ])
    assert.equal((await run(en(bytes), '')).get(x), 0n);
  flags(await run(en([0x33, 0xc9]), ''), { ZF: 1, CF: 0, SF: 0, OF: 0 }, 'xor');
});

test('repeated strings, the stack and calls', async () => {
  // rep movsb, repne scasb (length of a text), rep stosq
  let r = (await en([0xf3, 0xa4, 0xf4]))(
    'RCX = 3 ; RSI = 0x100 ; RDI = 0x200 ; DF = 0 ; REP = 0 ; [0x100].4 = 0x44332211'
  );
  await r.go();
  assert.deepEqual(
    [r.at, r.memory.load(0x200n, 2).v, r.memory.load(0x202n, 1).v, r.memory.load(0x203n, 1).v, r.memory.cell('RCX').v],
    [2, 0x2211n, 0x33n, null, 0n]
  );
  r = (await en([0xf2, 0xae, 0xf4]))('RCX = ~0 ; RDI = 0x100 ; AL = 0 ; DF = 0 ; REP = 0 ; [0x100].4 = 0x00434241');
  await r.go();
  assert.deepEqual([r.at, r.memory.cell('RCX').v, r.memory.cell('RDI').v], [2, cut(-5n, 8), 0x104n]);
  r = (await en([0xf3, 0x48, 0xab, 0xf4]))('RCX = 0 ; RDI = 0x100 ; RAX = 1 ; DF = 0 ; REP = 0');
  await r.go();
  assert.deepEqual([r.at, r.count, r.memory.bytes.size], [3, 1, 0]);
  // push rbx ; sub rsp, 8 ; call rax ; … leave the function
  r = (await en([0x53, 0xff, 0xd0, 0x5b, 0xc3, 0x90, 0xc3]))('RSP = 0x1000 ; push 0 ; RBX = 7 ; RAX = 5');
  assert.equal(await r.go(), 'halt');
  assert.deepEqual([r.halt.why, r.at, r.memory.cell('RSP').v, r.memory.cell('RBX').v], ['stop', 4, 0x1000n, 7n]);
});

test('vectors: copies and logic', async () => {
  const set =
      'RBX = 0x100 ; [0x100] = 0x1111222233334444 ; [0x108] = 0x5555666677778888 ; XMM0 = 1 ; XMM0H = 2 ; XMM1 = 0xF0F0F0F0F0F0F0F0 ; XMM1H = 0xFF',
    both = async bytes => {
      const o = await run(en(bytes), set);
      return [o.get('XMM0'), o.get('XMM0H')];
    },
    saved = async bytes => {
      const o = await run(en(bytes), set + ' ; [0x100] = 0 ; [0x108] = 0');
      return [o.mem(0x100n, 8), o.mem(0x108n, 8)];
    },
    [L, H, X, Y] = [0x1111222233334444n, 0x5555666677778888n, 0xf0f0f0f0f0f0f0f0n, 0xffn];
  assert.deepEqual(await both([0x0f, 0x10, 0x03]), [L, H]);
  assert.deepEqual(await both([0xf3, 0x0f, 0x6f, 0x03]), [L, H]);
  assert.deepEqual(await both([0xf3, 0x0f, 0x10, 0x03]), [0x33334444n, 0n]);
  assert.deepEqual(await both([0xf2, 0x0f, 0x10, 0x03]), [L, 0n]);
  assert.deepEqual(await both([0x0f, 0x12, 0x03]), [L, 2n]);
  assert.deepEqual(await both([0x0f, 0x16, 0x03]), [1n, L]);
  assert.deepEqual(await both([0x0f, 0x28, 0xc1]), [X, Y]);
  assert.deepEqual(await both([0xf3, 0x0f, 0x10, 0xc1]), [0xf0f0f0f0n, 2n]);
  assert.deepEqual(await both([0xf2, 0x0f, 0x10, 0xc1]), [X, 2n]);
  assert.deepEqual(await both([0x0f, 0x12, 0xc1]), [Y, 2n]);
  assert.deepEqual(await both([0x0f, 0x16, 0xc1]), [1n, X]);
  assert.deepEqual(await both([0x0f, 0x57, 0xc1]), [X ^ 1n, Y ^ 2n]);
  assert.deepEqual(await both([0x66, 0x0f, 0xdf, 0xc1]), [X & ~1n, Y & ~2n]);
  assert.deepEqual(await both([0x66, 0x0f, 0xfe, 0xc1]), [X + 1n, Y + 2n]);
  assert.deepEqual(await both([0x66, 0x48, 0x0f, 0x6e, 0xc3]), [0x100n, 0n]);
  assert.deepEqual(await both([0xf3, 0x0f, 0x7e, 0xc1]), [X, 0n]);
  assert.deepEqual(await both([0x66, 0x0f, 0xd6, 0xc8]), [X, 0n]);
  assert.deepEqual(await both([0x0f, 0x29, 0xc8]), [X, Y]);
  assert.deepEqual(await both([0x66, 0x0f, 0x7f, 0xc8]), [X, Y]);
  assert.deepEqual(await both([0xf3, 0x0f, 0x11, 0xc8]), [0xf0f0f0f0n, 2n]);
  assert.deepEqual(await saved([0x0f, 0x11, 0x0b]), [X, Y]);
  assert.deepEqual(await saved([0x0f, 0x17, 0x0b]), [Y, 0n]);
  assert.deepEqual(await saved([0xf3, 0x0f, 0x11, 0x0b]), [0xf0f0f0f0n, 0n]);
  assert.deepEqual(await saved([0xf2, 0x0f, 0x11, 0x0b]), [X, 0n]);
  assert.deepEqual(await saved([0x66, 0x0f, 0xd6, 0x0b]), [X, 0n]);
  assert.deepEqual(await saved([0x66, 0x0f, 0x7f, 0x0b]), [X, Y]);
  // Shifts by whole bytes: 0, 3, 8, 11 and 20
  const whole = (Y << 64n) | X,
    two = v => [cut(v, 8), cut(v >> 64n, 8)];
  for (const n of [0, 3, 8, 11, 20]) {
    const o = await run(en([0x66, 0x0f, 0x73, 0xd9, n]), set),
      l = await run(en([0x66, 0x0f, 0x73, 0xf9, n]), set);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], two(whole >> BigInt(8 * n)), 'right ' + n);
    assert.deepEqual([l.get('XMM1'), l.get('XMM1H')], two(whole << BigInt(8 * n)), 'left ' + n);
  }
  // The upper halves this one clears are not followed
  assert.deepEqual(await both([0xc5, 0xf8, 0x77]), [1n, 2n]);
  // Nothing is said about approximate calculations: the run waits
  const add = (await en([0x0f, 0x52, 0xc1]))(set);
  assert.equal(add.step(), false);
  assert.equal(add.halt.why, 'missing');
});

/* ---------- Floating-point numbers and vectors ----------
 * 16 bytes are described here as typed arrays, which have their own way to cut them and to convert numbers. */
const F64 = [1.5, -2.25, 0, -0, 1 / 3, 1e300, -1e300, 5e-324, 2147483647.5, -2147483648.5, Infinity, NaN, 2.5, 9.3e18],
  F32 = [1.5, -2.25, 0, -0, 1 / 3, 1e30, -1e30, 1e-44, 2147483648, -2147483648, Infinity, NaN, 2.5, 16777215],
  even2 = x => (Math.abs(x % 1) === 0.5 ? 2 * Math.round(x / 2) : Math.round(x)),
  toWhole = (x, n) => {
    const b = 2 ** (8 * n - 1);
    return cut(x >= -b && x < b ? BigInt(x) : -BigInt(b), n); // NaN fails both comparisons
  },
  // Every value of the list, with others after it that change from one time to the next
  vectors = (Kind, list) =>
    list.map((_, i) =>
      Kind.from({ length: 16 / Kind.BYTES_PER_ELEMENT }, (_, k) => list[(i * (k + 1) + 5 * k) % list.length])
    ),
  words = v => [...new BigUint64Array(v.buffer)],
  // What is not a number is only compared as such
  same = (Kind, got, want, about) => {
    const g = new Kind(BigUint64Array.from(got).buffer);
    assert.deepEqual(
      Kind.name.startsWith('Float') ? [...g].map(x => (Object.is(x, -0) ? '-0' : String(x))) : [...g],
      Kind.name.startsWith('Float') ? [...want].map(x => (Object.is(x, -0) ? '-0' : String(x))) : [...want],
      about
    );
  };
// Runs an instruction on two registers, then on a register and the memory. wide: bytes read in memory
async function vector(bytes, a, b, wide = 16) {
  const [A, B] = words(a),
    [C, D] = words(b),
    out = [],
    set = `RBX = 0x100 ; XMM0 = ${A} ; XMM0H = ${B} ; `,
    // Only the bytes the instruction reads are known: reading more would give an unknown
    memory =
      wide === 4 ? `[0x100].4 = ${C & 0xffffffffn}` : `[0x100] = ${C}` + (wide === 16 ? ` ; [0x108] = ${D}` : ''),
    at = bytes.indexOf(-1),
    put = m => bytes.map((x, i) => (i === at ? m : x));
  for (const make of [en, fr]) {
    out.push(await run(make(put(0xc1)), `${set}XMM1 = ${C} ; XMM1H = ${D}`));
    out.push(await run(make(put(0x03)), set + memory));
  }
  return out;
}

test('floating-point calculations, on one number or several', async () => {
  const does = {
    0x58: (x, y) => x + y,
    0x59: (x, y) => x * y,
    0x5c: (x, y) => x - y,
    0x5e: (x, y) => x / y,
    0x51: (x, y) => Math.sqrt(y),
    0x5d: (x, y) => (x < y ? x : y),
    0x5f: (x, y) => (x > y ? x : y)
  };
  for (const [prefix, Kind, list, one] of [
    [[], Float32Array, F32, false],
    [[0x66], Float64Array, F64, false],
    [[0xf3], Float32Array, F32, true],
    [[0xf2], Float64Array, F64, true]
  ])
    for (const op in does)
      for (const a of vectors(Kind, list))
        for (const b of vectors(Kind, [...list].reverse()).slice(0, 7)) {
          const want = a.map((x, i) => (one && i ? x : does[op](x, b[i])));
          for (const o of await vector([...prefix, 0x0f, +op, -1], a, b, one ? Kind.BYTES_PER_ELEMENT : 16))
            same(Kind, [o.get('XMM0'), o.get('XMM0H')], want, `${prefix} ${op} ${a} / ${b}`);
        }
});

test('floating-point comparisons set the flags', async () => {
  for (const [prefix, Kind, list] of [
    [[], Float32Array, F32],
    [[0x66], Float64Array, F64]
  ])
    for (const op of [0x2e, 0x2f])
      for (const a of vectors(Kind, list))
        for (const b of vectors(Kind, [...list].reverse())) {
          const [x, y] = [a[0], b[0]],
            none = Number.isNaN(x) || Number.isNaN(y);
          for (const o of await vector([...prefix, 0x0f, op, -1], a, b, Kind.BYTES_PER_ELEMENT))
            flags(o, { ZF: none || x === y, PF: none, CF: none || x < y, OF: 0, SF: 0 }, `${x} ${y}`);
        }
  const holds = [(x, y) => x === y, (x, y) => x < y, (x, y) => x <= y, (x, y) => x !== x || y !== y];
  for (const [prefix, Kind, list, one] of [
    [[], Float32Array, F32, false],
    [[0x66], Float64Array, F64, false],
    [[0xf3], Float32Array, F32, true],
    [[0xf2], Float64Array, F64, true]
  ]) {
    const Whole = Kind === Float32Array ? Uint32Array : BigUint64Array,
      [no, yes] = Kind === Float32Array ? [0, 0xffffffff] : [0n, 2n ** 64n - 1n];
    for (let c = 0; c < 8; c++)
      for (const a of vectors(Kind, list)) {
        const b = vectors(Kind, [...list].reverse())[(c * 3) % 7],
          want = new Whole(a.buffer.slice(0));
        for (let i = 0; i < (one ? 1 : a.length); i++) want[i] = holds[c & 3](a[i], b[i]) !== c > 3 ? yes : no;
        for (const o of await vector([...prefix, 0x0f, 0xc2, -1, c], a, b, one ? Kind.BYTES_PER_ELEMENT : 16))
          same(Whole, [o.get('XMM0'), o.get('XMM0H')], want, `cmp ${prefix} ${c} ${a} / ${b}`);
      }
  }
});

test('conversions between whole and floating-point numbers', async () => {
  const zero = new Uint32Array(4),
    xmm = o => [o.get('XMM0'), o.get('XMM0H')];
  for (const b of vectors(Float32Array, F32)) {
    const about = String(b);
    for (const o of await vector([0x0f, 0x5a, -1], zero, b, 8)) same(Float64Array, xmm(o), [b[0], b[1]], about);
    for (const o of await vector([0xf3, 0x0f, 0x5a, -1], zero, b, 4)) same(Float64Array, xmm(o), [b[0], 0], about);
    for (const o of await vector([0x66, 0x0f, 0x5b, -1], zero, b))
      same(
        Uint32Array,
        xmm(o),
        [...b].map(x => Number(toWhole(even2(x), 4))),
        'nearest ' + about
      );
    for (const o of await vector([0xf3, 0x0f, 0x5b, -1], zero, b))
      same(
        Uint32Array,
        xmm(o),
        [...b].map(x => Number(toWhole(Math.trunc(x), 4))),
        'cut ' + about
      );
    for (const [op, round] of [
      [0x2c, Math.trunc],
      [0x2d, even2]
    ])
      for (const n of [4, 8])
        for (const o of await vector([0xf3, ...(n === 8 ? [0x48] : []), 0x0f, op, -1], zero, b, 4))
          assert.equal(o.get('RAX'), toWhole(round(b[0]), n), `${op} ${n} ${about}`);
  }
  for (const b of vectors(Float64Array, F64)) {
    const about = String(b),
      whole = f => [...[...b].map(x => Number(toWhole(f(x), 4))), 0, 0];
    for (const o of await vector([0x66, 0x0f, 0x5a, -1], zero, b))
      same(Float32Array, xmm(o), [Math.fround(b[0]), Math.fround(b[1]), 0, 0], about);
    for (const o of await vector([0xf2, 0x0f, 0x5a, -1], zero, b, 8))
      same(Float32Array, xmm(o), [Math.fround(b[0]), 0, 0, 0], about);
    for (const o of await vector([0x66, 0x0f, 0xe6, -1], zero, b)) same(Uint32Array, xmm(o), whole(Math.trunc), about);
    for (const o of await vector([0xf2, 0x0f, 0xe6, -1], zero, b)) same(Uint32Array, xmm(o), whole(even2), about);
    for (const [op, round] of [
      [0x2c, Math.trunc],
      [0x2d, even2]
    ])
      for (const n of [4, 8])
        for (const o of await vector([0xf2, ...(n === 8 ? [0x48] : []), 0x0f, op, -1], zero, b, 8))
          assert.equal(o.get('RAX'), toWhole(round(b[0]), n), `${op} ${n} ${about}`);
  }
  for (const b of vectors(Int32Array, [0, 1, -1, 7, 2147483647, -2147483648, 16777217, -16777219])) {
    for (const o of await vector([0x0f, 0x5b, -1], zero, b))
      same(Float32Array, xmm(o), [...b].map(Math.fround), String(b));
    for (const o of await vector([0xf3, 0x0f, 0xe6, -1], zero, b, 8))
      same(Float64Array, xmm(o), [b[0], b[1]], String(b));
  }
  for (const v of [0n, 1n, -1n, 2n ** 31n, -(2n ** 63n), 2n ** 53n + 1n, 123456789012345n])
    for (const n of [4, 8])
      for (const make of [en, fr]) {
        const rex = n === 8 ? [0x48] : [],
          set = `XMM0 = 0 ; XMM0H = 0 ; RCX = ${cut(v, 8)}`;
        let o = await run(make([0xf2, ...rex, 0x0f, 0x2a, 0xc1]), set);
        same(Float64Array, xmm(o), [Number(sig(v, n)), 0], `${v} ${n}`);
        o = await run(make([0xf3, ...rex, 0x0f, 0x2a, 0xc1]), set);
        same(Float32Array, xmm(o), [Math.fround(Number(sig(v, n))), 0, 0, 0], `${v} ${n}`);
      }
});

test('vectors: mixing, comparing and gathering bytes', async () => {
  const seeds = [1, 77, 255, 128, 0, 3],
    list = seeds.map(s => Uint8Array.from({ length: 16 }, (_, i) => (s ? (s * (i * i + 7 * i + s)) >> (i % 3) : 0))),
    xmm = o => [o.get('XMM0'), o.get('XMM0H')];
  list.push(Uint8Array.from(list[1], (x, i) => (i % 4 === 1 ? x : x ^ 0x80)));
  const of = (Kind, x) => new Kind(x.buffer.slice(0)),
    mix = (Kind, a, b, high) => {
      const [x, y] = [of(Kind, a), of(Kind, b)],
        n = x.length / 2;
      return x.map((_, i) => (i & 1 ? y : x)[(i >> 1) + (high ? n : 0)]);
    };
  for (const a of list)
    for (const b of list) {
      const check = async (bytes, Kind, want) => {
        for (const o of await vector(bytes, a, b)) same(Kind, xmm(o), want, `${bytes} ${a} / ${b}`);
      };
      for (const [k, Kind] of [Uint8Array, Uint16Array, Uint32Array].entries()) {
        const [x, y] = [of(Kind, a), of(Kind, b)];
        await check([0x66, 0x0f, 0x60 + k, -1], Kind, mix(Kind, a, b, false));
        await check([0x66, 0x0f, 0x68 + k, -1], Kind, mix(Kind, a, b, true));
        await check(
          [0x66, 0x0f, 0x74 + k, -1],
          Kind,
          x.map((v, i) => (v === y[i] ? -1 : 0))
        );
        await check(
          [0x66, 0x0f, 0xfc + k, -1],
          Kind,
          x.map((v, i) => v + y[i])
        );
        await check(
          [0x66, 0x0f, 0xf8 + k, -1],
          Kind,
          x.map((v, i) => v - y[i])
        );
      }
      await check([0x0f, 0x15, -1], Uint32Array, mix(Uint32Array, a, b, true));
      for (const c of [0, 0x1b, 0xe4, 0x4e, 0x93]) {
        const x = of(Uint32Array, a),
          y = of(Uint32Array, b),
          h = of(Uint16Array, b),
          at = i => (c >> (2 * i)) & 3;
        await check(
          [0x66, 0x0f, 0x70, -1, c],
          Uint32Array,
          y.map((_, i) => y[at(i)])
        );
        await check(
          [0x0f, 0xc6, -1, c],
          Uint32Array,
          y.map((_, i) => (i < 2 ? x : y)[at(i)])
        );
        await check(
          [0xf2, 0x0f, 0x70, -1, c],
          Uint16Array,
          h.map((v, i) => (i < 4 ? h[at(i)] : v))
        );
        await check(
          [0xf3, 0x0f, 0x70, -1, c],
          Uint16Array,
          h.map((v, i) => (i < 4 ? v : h[4 + at(i - 4)]))
        );
        const [p, q] = [of(BigUint64Array, a), of(BigUint64Array, b)];
        await check([0x66, 0x0f, 0xc6, -1, c], BigUint64Array, [p[c & 1], q[(c >> 1) & 1]]);
      }
      // The signs of each byte, or of each number
      const [C, D] = words(b);
      for (const [bytes, Kind] of [
        [[0x66, 0x0f, 0xd7, 0xc1], Int8Array],
        [[0x0f, 0x50, 0xc1], Int32Array],
        [[0x66, 0x0f, 0x50, 0xc1], BigInt64Array]
      ])
        for (const make of [en, fr])
          assert.equal(
            (await run(make(bytes), `XMM1 = ${C} ; XMM1H = ${D}`)).get('RAX'),
            [...of(Kind, b)].reduce((n, v, i) => n | (v < 0 ? 1n << BigInt(i) : 0n), 0n),
            `${bytes} ${b}`
          );
    }
});

test('floating-point numbers are rounded in the four ways', async () => {
  const ways = [even2, Math.floor, Math.ceil, Math.trunc, even2];
  for (const [op, Kind, list, one] of [
    [0x08, Float32Array, F32, false],
    [0x09, Float64Array, F64, false],
    [0x0a, Float32Array, F32, true],
    [0x0b, Float64Array, F64, true]
  ])
    for (const b of vectors(Kind, list))
      for (const [c, f] of ways.entries()) {
        const a = Kind.from(b, (_, i) => i + 1);
        for (const o of await vector([0x66, 0x0f, 0x3a, op, -1, c], a, b, one ? Kind.BYTES_PER_ELEMENT : 16))
          same(
            Kind,
            [o.get('XMM0'), o.get('XMM0H')],
            a.map((x, i) => (one && i ? x : f(b[i]))),
            `${op} ${c} ${b}`
          );
      }
});

test('addresses calculated on 32 bits', async () => {
  const top = 0xffffffff00000000n;
  for (const make of [en, fr]) {
    // lea rax, [ecx+edx-8]: the upper halves do not count, and the sum is cut to 32 bits
    let o = await run(make([0x67, 0x48, 0x8d, 0x44, 0x11, 0xf8]), `RCX = ${top + 0xfffffff0n} ; RDX = ${top + 0x40n}`);
    assert.equal(o.get('RAX'), 0x28n);
    // add eax, [ecx+4]
    o = await run(make([0x67, 0x03, 0x41, 0x04]), `RCX = ${top + 0x5000n} ; RAX = 1 ; [0x5004].4 = 41`);
    assert.equal(o.get('RAX'), 42n);
    // movups xmm1, [edx]: the second half is read right after the first
    o = await run(make([0x67, 0x0f, 0x10, 0x0a]), `RDX = ${top + 0x5000n} ; [0x5000] = 7 ; [0x5008] = 9`);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], [7n, 9n]);
    // jecxz only looks at ECX, jrcxz at RCX
    assert.equal((await run(make([0x67, 0xe3, 0x01, 0x90, 0x90]), `RCX = ${top}`)).r.at, 4);
    assert.equal((await run(make([0xe3, 0x01, 0x90, 0x90]), `RCX = ${top}`)).r.at, 2);
    // cmovno rbx, r13: the whole register is copied
    o = await run(make([0x49, 0x0f, 0x41, 0xdd]), 'OF = 0 ; RBX = 1 ; R13 = 0x1122334455667788');
    assert.equal(o.get('RBX'), 0x1122334455667788n);
    // The same without the prefix
    o = await run(make([0x48, 0x8d, 0x44, 0x11, 0xf8]), 'RCX = 0x100000000 ; RDX = 0x40');
    assert.equal(o.get('RAX'), 0x100000038n);
  }
});

// These five were found by running the same instructions on a real processor
test('what a processor does in less common cases', async () => {
  const R8 = 0x1122334455667788n;
  for (const make of [en, fr]) {
    // psrlq and psllq count bits, psrldq and pslldq bytes
    const halves = 'XMM1 = 0x8000000000000100 ; XMM1H = 0x0123456789ABCDEF';
    let o = await run(make([0x66, 0x0f, 0x73, 0xd1, 4]), halves);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], [0x0800000000000010n, 0x00123456789abcden]);
    o = await run(make([0x66, 0x0f, 0x73, 0xf1, 4]), halves);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], [0x1000n, 0x123456789abcdef0n]);
    o = await run(make([0x66, 0x0f, 0x73, 0xd1, 64]), halves);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], [0n, 0n]);
    o = await run(make([0x66, 0x0f, 0x73, 0xd9, 4]), halves);
    assert.deepEqual([o.get('XMM1'), o.get('XMM1H')], [0x89abcdef80000000n, 0x01234567n]);
    // xchg rax, r8 ; xchg eax, r8d ; xchg eax, ecx ; xchg ax, cx ; and the code 90 alone does nothing
    const two = `RAX = 0xAAAAAAAABBBBBBBB ; R8 = ${R8} ; RCX = ${R8}`;
    o = await run(make([0x49, 0x90]), two);
    assert.deepEqual([o.get('RAX'), o.get('R8')], [R8, 0xaaaaaaaabbbbbbbbn]);
    o = await run(make([0x41, 0x90]), two);
    assert.deepEqual([o.get('RAX'), o.get('R8')], [0x55667788n, 0xbbbbbbbbn]);
    o = await run(make([0x91]), two);
    assert.deepEqual([o.get('RAX'), o.get('RCX')], [0x55667788n, 0xbbbbbbbbn]);
    o = await run(make([0x66, 0x91]), two);
    assert.deepEqual([o.get('RAX'), o.get('RCX')], [0xaaaaaaaabbbb7788n, 0x112233445566bbbbn]);
    for (const nop of [[0x90], [0x48, 0x90]]) assert.equal((await run(make(nop), two)).get('RAX'), 0xaaaaaaaabbbbbbbbn);
    // xadd [rdi], edi: the address is the one from before
    o = await run(make([0x0f, 0xc1, 0x3f]), 'RDI = 0x5000 ; [0x5000].4 = 7');
    assert.deepEqual([o.mem(0x5000n, 4), o.get('RDI')], [0x5007n, 7n]);
    // shr dl, 33 with REX.W: the count still has 5 bits
    o = await run(make([0x48, 0xc0, 0xea, 33]), 'RDX = 0xFF');
    assert.deepEqual([o.get('DL'), o.get('CF')], [0x7fn, 1n]);
    o = await run(make([0x48, 0xc1, 0xea, 33]), 'RDX = 0x1200000000');
    assert.equal(o.get('RDX'), 9n);
    // bsf ecx, edx and bsr ecx, edx: nothing to find, nothing changes, not even the upper half
    for (const op of [0xbc, 0xbd]) {
      o = await run(make([0x0f, op, 0xca]), `RCX = ${R8} ; EDX = 0`);
      assert.deepEqual([o.get('RCX'), o.get('ZF')], [R8, 1n]);
      o = await run(make([0x0f, op, 0xca]), `RCX = ${R8} ; EDX = 0x10`);
      assert.deepEqual([o.get('RCX'), o.get('ZF')], [4n, 0n]);
    }
  }
});

test('what a processor refuses stops the run, and the panel says why', async () => {
  for (const [make, sixteen, lock] of [
    [en, '16', 'LOCK'],
    [fr, '16', 'LOCK']
  ]) {
    // movaps, movdqa, addps, pshufd, movntdqa: the address must be a multiple of 16; movups and movdqu take any
    const data = 'RBX = 0x5008 ; XMM1 = 1 ; XMM1H = 2 ; [0x5008] = 3 ; [0x5010] = 4';
    for (const code of [
      [0x0f, 0x28, 0x0b],
      [0x0f, 0x29, 0x0b],
      [0x66, 0x0f, 0x6f, 0x0b],
      [0x66, 0x0f, 0x7f, 0x0b],
      [0x0f, 0x58, 0x0b],
      [0x66, 0x0f, 0x70, 0x0b, 0],
      [0x66, 0x0f, 0x38, 0x2a, 0x0b]
    ]) {
      await refuses(make(code), data, sixteen);
      await run(make(code), data.replace('0x5008 ;', '0x5010 ;') + ' ; [0x5018] = 5');
    }
    for (const code of [
      [0x0f, 0x10, 0x0b],
      [0xf3, 0x0f, 0x6f, 0x0b],
      [0xf3, 0x0f, 0x58, 0x0b]
    ])
      await run(make(code), data);
    // An address that is not known is not a reason to wait
    assert.equal((await run(make([0x0f, 0x28, 0x0b]), 'XMM1 = 1')).get('XMM1'), null);
    // lock on a register, and with an instruction that only reads; then where it is allowed
    await refuses(make([0xf0, 0x0f, 0xc1, 0xd9]), 'RBX = 1 ; RCX = 2', lock);
    await refuses(make([0xf0, 0x39, 0x0b]), 'RBX = 0x5000', lock);
    for (const code of [
      [0xf0, 0x0f, 0xc1, 0x0b],
      [0xf0, 0x48, 0xff, 0x03],
      [0xf0, 0x83, 0x03, 1]
    ])
      await run(make(code), 'RBX = 0x5000');
  }
});
