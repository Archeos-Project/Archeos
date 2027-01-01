/* Archeos: memory scratchpad. A stack, registers and a calculator, filled in by hand.
 *
 * Everything fits in a text, one action per line. The state shown is the one after the chosen line.
 * No register and no instruction is known: even the name of the top of the stack is given by the person.
 * A value never given stays unknown, and so does what is calculated with it.
 */
(function (root) {
  'use strict';
  const { t: tr, word: term } = root.I18n || require('./i18n.js');
  // The actions, in English and in French: both are always accepted
  const ACTS = {
    push: 'push',
    pop: 'pop',
    reserve: 'reserve',
    free: 'free',
    poser: 'push',
    reprendre: 'pop',
    reserver: 'reserve',
    liberer: 'free',
    load: 'load',
    charger: 'load',
    part: 'part',
    morceau: 'part'
  };
  const VERBS = 'push|pop|reserve|free|load|charger|poser|reprendre|r[ée]server|lib[ée]rer';
  // Kept apart: a cell could already have one of these names
  const LINE = new RegExp('^(' + VERBS + '|part|morceau)(?![\\p{L}\\p{N}_])\\s*(?![=.\\s])(.*)$', 'iu');
  class MemoryError extends Error {}
  const fail = m => {
    throw new MemoryError(m);
  };
  const NAME = /^[\p{L}_][\p{L}\p{N}_]*/u,
    SIZES = [1, 2, 4, 8],
    MOST = 5000;
  const hex = v => v.toString(16).toUpperCase();
  const signed = (v, n) => BigInt.asIntN(n * 8, v);

  /* A value: { v, t, loose }. v is a number, or null if it is unknown; t then says where it comes from.
   * loose: two values with this same text may still differ, so they never cancel out. */
  const num = v => ({ v, t: '' }),
    unknown = (t, loose) =>
      t.length > 60
        ? { v: null, t: t.slice(0, 59) + '…', loose: true }
        : loose
          ? { v: null, t, loose }
          : { v: null, t };
  // The same unknown twice: their difference is known
  const same = (a, b) => a.v === null && b.v === null && (a === b || (a.t === b.t && !a.loose && !b.loose));
  const say = x => (x.v === null ? x.t : '0x' + hex(x.v));

  // A run does the same orders again and again: what they were cut into is kept
  const CUT = new Map();
  function tokens(s) {
    const known = CUT.get(s);
    if (known) return known;
    const out = [];
    for (let i = 0; i < s.length;) {
      const rest = s.slice(i),
        m =
          /^\s+/.exec(rest) ||
          /^0x[0-9a-f]+(?![\p{L}\p{N}_])/iu.exec(rest) ||
          /^\d+(?![\p{L}\p{N}_])/u.exec(rest) ||
          NAME.exec(rest) ||
          /^(<<|>>|==|!=|<=|>=|&&|\|\||[-+*/%&|^~!<>()[\].=,?])/.exec(rest);
      if (!m) fail(tr('“{0}” is not understood.', /^[\p{L}\p{N}_]+/u.exec(rest) || rest[0]));
      if (!/^\s/.test(m[0])) out.push(m[0]);
      i += m[0].length;
    }
    if (CUT.size >= 5000) CUT.clear();
    CUT.set(s, out);
    return out;
  }

  /* ---------- Floating-point numbers ----------
   * A cell only holds bits. float8(…) and float4(…) read theirs as numbers with a point, in the IEEE 754 formats that
   * nearly every machine has, calculate, and give back the bits of the result. */
  const FLOAT = /^(?:float|flottant)([48])$/i,
    WHOLE = /^(?:int|entier)$/i,
    RAW = /^bits$/i,
    ROUNDS = {
      root: Math.sqrt,
      racine: Math.sqrt,
      floor: Math.floor,
      plancher: Math.floor,
      ceil: Math.ceil,
      plafond: Math.ceil,
      trunc: Math.trunc,
      tronquer: Math.trunc,
      nearest: toEven,
      proche: toEven
    },
    REAL_LEVELS = [
      ['==', '!=', '<', '>', '<=', '>='],
      ['+', '-'],
      ['*', '/']
    ],
    REAL = {
      '+': (a, b) => a + b,
      '-': (a, b) => a - b,
      '*': (a, b) => a * b,
      '/': (a, b) => a / b,
      '==': (a, b) => a === b,
      '!=': (a, b) => a !== b,
      '<': (a, b) => a < b,
      '>': (a, b) => a > b,
      '<=': (a, b) => a <= b,
      '>=': (a, b) => a >= b
    },
    view = new DataView(new ArrayBuffer(8));
  // The nearest whole number, and the even one of the two when they are as near
  function toEven(x) {
    const low = Math.floor(x),
      d = x - low;
    if (d === 0) return x;
    const r = d < 0.5 || (d === 0.5 && low % 2 === 0) ? low : low + 1;
    return r === 0 && x < 0 ? -0 : r;
  }
  function toBits(x, n) {
    // What is not a number has many writings: the most common one is always given
    if (Number.isNaN(x)) return n === 4 ? 0xffc00000n : 0xfff8000000000000n;
    if (n === 4) {
      view.setFloat32(0, x);
      return BigInt(view.getUint32(0));
    }
    view.setFloat64(0, x);
    return view.getBigUint64(0);
  }
  function fromBits(v, n) {
    if (n === 4) {
      view.setUint32(0, Number(v & 0xffffffffn));
      return view.getFloat32(0);
    }
    view.setBigUint64(0, BigInt.asUintN(64, v));
    return view.getFloat64(0);
  }
  /* A whole number with a point, rounded only once: going through 8 bytes to reach 4 would round twice. The bits that
   * cannot matter are replaced by a single one that says if there were some. */
  function pointed(v, n) {
    if (n === 8) return Number(v);
    const m = v < 0n ? -v : v,
      extra = BigInt(Math.max(0, m.toString(2).length - 30)),
      kept = ((m >> extra) | (m & ((1n << extra) - 1n) ? 1n : 0n)) << extra;
    return Math.fround(Number(v < 0n ? -kept : kept));
  }

  const LEVELS = [
    ['||'],
    ['&&'],
    ['|'],
    ['^'],
    ['&'],
    ['==', '!=', '<', '>', '<=', '>='],
    ['<<', '>>'],
    ['+', '-'],
    ['*', '/', '%']
  ];
  // Comparisons give 1 or 0. Numbers are compared without a sign
  const TESTS = {
    '==': (a, b) => a === b,
    '!=': (a, b) => a !== b,
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b,
    '&&': (a, b) => a !== 0n && b !== 0n,
    '||': (a, b) => a !== 0n || b !== 0n
  };
  const OPS = {
    '|': (a, b) => a | b,
    '^': (a, b) => a ^ b,
    '&': (a, b) => a & b,
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '<<': (a, b, bits) => (b >= bits ? 0n : a << b),
    '>>': (a, b) => (b >= 64n ? 0n : a >> b),
    '/': (a, b) => (b ? a / b : fail(tr('Division by zero.'))),
    '%': (a, b) => (b ? a % b : fail(tr('Division by zero.')))
  };

  /* What a calculation gives. One side may be enough: "0 && x" is 0 even if x is unknown */
  function combine(op, a, b, bits) {
    if (a.v !== null && b.v !== null)
      return num(
        Object.hasOwn(TESTS, op)
          ? TESTS[op](a.v, b.v)
            ? 1n
            : 0n
          : BigInt.asUintN(Number(bits), OPS[op](a.v, b.v, bits))
      );
    if (op === '&&' || op === '||') {
      const known = a.v !== null ? a.v : b.v;
      if (known !== null && (known !== 0n) === (op === '||')) return num(op === '||' ? 1n : 0n);
    }
    if ((op === '&' || op === '*') && (a.v === 0n || b.v === 0n)) return num(0n);
    if (same(a, b)) {
      if (op === '&' || op === '|') return a;
      if (op === '-' || op === '^' || op === '!=' || op === '<' || op === '>') return num(0n);
      if (op === '==' || op === '<=' || op === '>=') return num(1n);
    }
    const side = x => (/ /.test(say(x)) ? `(${say(x)})` : say(x));
    return unknown(`${side(a)} ${op} ${side(b)}`, a.loose || b.loose);
  }

  class Memory {
    // word: bytes per cell. top: name of the top of the stack. read(p, n): number read from the file, or null
    constructor({ word = 8, top = 'Top', read = () => null } = {}) {
      Object.assign(this, { word, top, read, bits: BigInt(word * 8) });
      this.cells = new Map();
      this.bytes = new Map();
      this.names = new Map();
      this.parts = new Map();
      this.zones = []; // places of the file found in memory: { from, size, to, total }, the last ones first
      this.place = ''; // where a new unknown comes from, to name it
      this.log = null; // while a list: what to put back to undo
      this.seen = null; // while a list: what is read
      this.high = this.low = null; // zone the top of the stack went through
      this.line = 0;
      this.result = null;
    }
    wrap(v) {
      return BigInt.asUintN(this.word * 8, v);
    }
    // Every change goes through here, so that it can be undone
    keep(map, key, val) {
      if (this.log) this.log.push(map, key, map.get(key));
      if (val === undefined) map.delete(key);
      else map.set(key, val);
    }
    // Puts back what a log says, and forgets it
    undo(log) {
      for (let i = log.length - 3; i >= 0; i -= 3) {
        const map = log[i],
          old = log[i + 2];
        if (map === this) [this.high, this.low, this.zones] = old;
        else if (old === undefined) map.delete(log[i + 1]);
        else map.set(log[i + 1], old);
      }
    }
    cell(name) {
      const p = this.parts.get(name.toUpperCase());
      if (p) {
        const x = this.cell(p.of);
        return x.v === null
          ? this.piece(x, p, this.cells.has(p.of.toUpperCase()))
          : num(BigInt.asUintN(p.n * 8, x.v >> p.shift));
      }
      const key = name.toUpperCase(),
        c = this.cells.get(key);
      if (this.seen) this.seen.push(key);
      return c ? c.val : unknown(name);
    }
    // A part of an unknown: the same one each time it is read, until the cell changes
    piece(x, p, given) {
      if (!x.parts) x.parts = new Map();
      if (!x.parts.has(p)) {
        // Inside a part that was written and is known, it is known too
        for (const [q, val] of x.parts)
          if (val.v !== null && q.shift <= p.shift && q.shift + BigInt(q.n * 8) >= p.shift + BigInt(p.n * 8))
            return num(BigInt.asUintN(p.n * 8, val.v >> (p.shift - q.shift)));
        x.parts.set(p, unknown(p.name, x.loose || given));
      }
      return x.parts.get(p);
    }
    setCell(name, val, note) {
      const p = this.parts.get(name.toUpperCase());
      if (p) return this.setPart(p, val);
      const key = name.toUpperCase(),
        old = this.cells.get(key);
      this.keep(this.cells, key, {
        name: old ? old.name : name,
        val,
        line: this.line,
        note: note !== undefined ? note : old ? old.note : ''
      });
      if (key === this.top.toUpperCase() && val.v !== null) this.reach(val.v);
    }
    // A part is written into the cell it belongs to. What surrounds it stays, or becomes 0 if it was declared so
    setPart(p, val) {
      const old = p.clear ? num(0n) : this.cell(p.of),
        mask = ((1n << BigInt(p.n * 8)) - 1n) << p.shift;
      if (val.v !== null && old.v !== null)
        return this.setCell(p.of, num((old.v & ~mask) | ((val.v << p.shift) & mask)));
      // The whole is unknown, but this part is what was just written, and those it does not touch have not changed
      const whole = unknown(p.of, true),
        end = q => q.shift + BigInt(q.n * 8),
        now = val.v === null ? val : num(BigInt.asUintN(p.n * 8, val.v));
      whole.parts = new Map([[p, now]]);
      if (old.v === null)
        for (const [q, x] of old.parts || []) if (end(q) <= p.shift || q.shift >= end(p)) whole.parts.set(q, x);
      this.setCell(p.of, whole);
    }
    // part EAX = RAX.4 clear, or part AH = (RAX >> 8).1
    part(s) {
      const m =
        /^([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(?:([\p{L}_][\p{L}\p{N}_]*)|\(\s*([\p{L}_][\p{L}\p{N}_]*)\s*>>\s*(\d+)\s*\))\s*\.\s*(\d+)(\s+(?:clear|efface))?$/iu.exec(
          s
        );
      if (!m) fail(tr('Write, for example: {0}, or {1}', term('part') + ' B = A.4', term('part') + ' C = (A >> 8).1'));
      const of = m[2] || m[3],
        shift = +(m[4] || 0),
        n = +m[5];
      if (!SIZES.includes(n) || shift + n * 8 > this.word * 8) fail(tr('This part does not fit in {0}.', of));
      if (this.parts.has(of.toUpperCase()) || of.toUpperCase() === m[1].toUpperCase())
        fail(tr('{0} is already a part of another cell.', of));
      this.keep(this.parts, m[1].toUpperCase(), { name: m[1], of, shift: BigInt(shift), n, clear: !!m[6] });
    }
    keepLimits() {
      if (this.log) this.log.push(this, null, [this.high, this.low, this.zones]);
    }
    reach(v) {
      if (this.high !== null && v <= this.high && v >= this.low) return;
      this.keepLimits();
      if (this.high === null || v > this.high) this.high = v;
      if (this.low === null || v < this.low) this.low = v;
    }
    peak() {
      const x = this.cell(this.top);
      return x.v === null
        ? fail(tr('{0} has no value yet. First write, for example, {1} = 0x1000', this.top, this.top))
        : x.v;
    }
    /* load POSITION, SIZE, ADDRESS, TOTAL: this part of the file is found at this address. It is read only when needed,
     * and what is written there stays in memory. Beyond SIZE, up to TOTAL, memory holds zeros. */
    zone(s) {
      this.open(s);
      const list = [];
      do {
        const x = this.expr(0);
        if (x.v === null) fail(tr('This number is not known: {0}', x.t));
        list.push(x.v);
      } while (this.next(','));
      this.end();
      if (list.length < 3 || list.length > 4)
        fail(tr('Write, for example: {0}', term('load') + ' 0x400, 0x200, 0x1000'));
      const [from, size, to, total = size] = list;
      this.keepLimits();
      this.zones = [{ from, size, to, total: total > size ? total : size }, ...this.zones];
    }
    zoneAt(a) {
      return this.zones.find(z => a >= z.to && a - z.to < z.total) || null;
    }
    // The number the file gives to n bytes at the address a, or null
    fromFile(a, n) {
      const z = this.zoneAt(a);
      if (!z) return null;
      const d = a - z.to;
      if (d + BigInt(n) <= z.size) return this.read(z.from + d, n);
      if (d >= z.size && d + BigInt(n) <= z.total) return 0n;
      let v = 0n;
      for (let i = n - 1; i >= 0; i--) {
        const at = a + BigInt(i),
          y = this.zoneAt(at),
          b = !y ? null : at - y.to < y.size ? this.read(y.from + at - y.to, 1) : 0n;
        if (b === null) return null;
        v = (v << 8n) | b;
      }
      return v;
    }
    // The position in the file of an address, or the other way round. Without any "load", they are the same
    convert(x, back) {
      if (x.v === null) return unknown(`${term(back ? 'address' : 'position')}(${x.t})`, x.loose);
      if (!this.zones.length) return x;
      const start = z => (back ? z.from : z.to),
        z = this.zones.find(z => x.v >= start(z) && x.v - start(z) < z.size);
      if (!z)
        fail(
          back
            ? tr('The position {0} is not loaded in memory.', say(x))
            : tr('The address {0} is not in the file.', say(x))
        );
      return num(x.v - start(z) + (back ? z.to : z.from));
    }
    load(a, n) {
      if (this.seen) this.seen.push(a, n);
      const got = [];
      for (let i = 0; i < n; i++) got.push(this.bytes.get(this.wrap(a + BigInt(i))));
      if (this.zones.length && got.includes(undefined)) {
        if (got.every(x => !x)) {
          const v = this.fromFile(a, n);
          if (v !== null) {
            const z = this.zoneAt(a);
            if (this.seen && a - z.to < z.size) this.seen.push(null, z.from + a - z.to, n);
            return num(v);
          }
        } else
          got.forEach((x, i) => {
            const v = x ? null : this.fromFile(this.wrap(a + BigInt(i)), 1);
            if (v !== null) got[i] = { b: Number(v), w: null };
          });
      }
      // What was written at once is read as it was written
      const w = got[0] && got[0].w;
      if (w && w.a === a && w.n === n && got.every(x => x && x.w === w)) return w.val;
      if (got.every(x => x && x.b !== null)) return num(got.reduceRight((v, x) => (v << 8n) | BigInt(x.b), 0n));
      return unknown(
        `[${hex(a)}]${n === this.word ? '' : '.' + n}`,
        got.some(x => x)
      );
    }
    store(a, n, val, label) {
      const low = val.v === null ? null : BigInt.asUintN(n * 8, val.v),
        w = { a, n, val: low === val.v ? val : num(low), label, line: this.line };
      for (let i = 0; i < n; i++)
        this.keep(this.bytes, this.wrap(a + BigInt(i)), {
          b: val.v === null ? null : Number((val.v >> BigInt(8 * i)) & 255n),
          w
        });
    }

    /* ---------- Expressions ---------- */
    // Accepts a text, or its tokens if they are already known
    open(s) {
      this.list = typeof s === 'string' ? tokens(s) : s;
      this.at = 0;
    }
    next(x) {
      if (this.list[this.at] !== x) return false;
      this.at++;
      return true;
    }
    need(x) {
      if (!this.next(x))
        fail(
          this.list[this.at] === undefined
            ? tr('“{0}” is missing.', x)
            : tr('“{0}” expected before “{1}”.', x, this.list[this.at])
        );
    }
    end() {
      if (this.at < this.list.length) fail(tr('“{0}” is not expected here.', this.list[this.at]));
    }
    // Size written after a dot: .4, or .s4 to read a signed number
    size() {
      if (!this.next('.')) return null;
      const m = /^(s?)(\d+)$/i.exec(this.list[this.at++] || ''),
        n = m && +m[2];
      return SIZES.includes(n) && n <= this.word
        ? { n, s: !!m[1] }
        : fail(
            tr(
              'After the dot, a size in bytes: {0}; with an s in front for a signed number.',
              SIZES.filter(x => x <= this.word).join(', ')
            )
          );
    }
    cut(x, size) {
      if (!size) return x;
      if (x.v === null) return unknown(`(${x.t}).${size.s ? 's' : ''}${size.n}`, x.loose);
      return num(this.wrap(size.s ? signed(x.v, size.n) : BigInt.asUintN(size.n * 8, x.v)));
    }
    // A cell or a place in memory, which can be written to
    target() {
      const t = this.list[this.at];
      if (t === '[') {
        this.at++;
        const a = this.expr(0);
        this.need(']');
        const size = this.size();
        return { a, n: size ? size.n : this.word, size };
      }
      if (t !== undefined && NAME.test(t)) {
        this.at++;
        return { name: t };
      }
      return null;
    }
    fetch(t) {
      if (t.name) return this.cell(t.name);
      if (t.a.v === null) return unknown(`[${t.a.t}]`, true);
      const x = this.load(t.a.v, t.n);
      return t.size && t.size.s ? this.cut(x, t.size) : x;
    }
    primary() {
      const t = this.list[this.at];
      if (t === undefined) fail(tr('A value is missing.'));
      if (this.next('+')) return this.primary();
      if (this.next('-')) {
        const x = this.primary();
        return x.v === null ? unknown('-' + x.t, x.loose) : num(this.wrap(-x.v));
      }
      if (this.next('~')) {
        const x = this.primary();
        return x.v === null ? unknown('~' + x.t, x.loose) : num(this.wrap(~x.v));
      }
      if (this.next('!')) {
        const x = this.primary();
        return x.v === null ? unknown('!' + x.t, x.loose) : num(x.v ? 0n : 1n);
      }
      // A new unknown, different from all the others
      if (this.next('?')) return unknown(this.place || '?', true);
      const way = /^(?:(position)|address|adresse)$/i.exec(t);
      let x;
      if (way && this.list[this.at + 1] === '(') {
        this.at += 2;
        x = this.convert(this.expr(0), !way[1]);
        this.need(')');
      } else if (/^(?:known|connu)$/i.test(t) && this.list[this.at + 1] === '(') {
        // Says if the value is known: an action can then check it only when it can be checked
        this.at += 2;
        x = num(this.expr(0).v === null ? 0n : 1n);
        this.need(')');
      } else if (this.next('(')) {
        x = this.expr(0);
        this.need(')');
      } else if (this.list[this.at + 1] === '(' && FLOAT.test(t)) {
        // The value keeps the number it was made from, to show it
        const r = this.real();
        if (r.r === null) return unknown(r.t);
        return r.test ? num(r.r ? 1n : 0n) : { ...num(toBits(r.r, r.n)), real: r.r };
      } else if (this.list[this.at + 1] === '(' && WHOLE.test(t)) {
        this.at += 2;
        if (!FLOAT.test(this.list[this.at] || '')) fail(tr('Write what to read inside: {0}.', 'int(float8(A))'));
        const { r, t: why } = this.real();
        this.need(')');
        if (r === null) return unknown(`int(${why})`);
        // One that does not fit has no agreed value
        const v = Number.isFinite(r) ? BigInt(Math.trunc(r)) : null,
          half = 1n << (this.bits - 1n);
        x = v === null || v >= half || v < -half ? unknown(`int(${r})`) : num(this.wrap(v));
      } else if (/^\d/.test(t)) {
        this.at++;
        x = num(this.wrap(BigInt(t)));
      } else if (/^(fichier|file)$/i.test(t) && this.list[this.at + 1] === '[') {
        this.at++;
        const { a, n, size } = this.target(),
          v = a.v === null ? null : this.read(a.v, n);
        if (this.seen && a.v !== null) this.seen.push(null, a.v, n);
        x = v === null ? unknown(`${term('file')}[${say(a)}]`) : num(v);
        return size && size.s ? this.cut(x, size) : x;
      } else {
        const at = this.target();
        if (!at) fail(tr('“{0}” is not expected here.', t));
        x = this.fetch(at);
        if (!at.name) return x;
      }
      return this.cut(x, this.size());
    }
    /* A calculation on numbers with a point: float8(A * 2 + root(B)). Cells and places of the memory give their bits, and
     * each result is rounded to the size. Returns { r, t, n, test }: r is null if it is not known, true or false for a
     * comparison. */
    real() {
      const n = +FLOAT.exec(this.list[this.at++])[1];
      if (n > this.word) fail(tr('This number is wider than a slot.'));
      this.need('(');
      const x = this.realExpr(0, n);
      this.need(')');
      return x.r === null ? { ...x, n, t: `float${n}(${x.t})` } : { ...x, n };
    }
    realExpr(level, n) {
      if (level === REAL_LEVELS.length) return this.realPrimary(n);
      let a = this.realExpr(level + 1, n);
      while (REAL_LEVELS[level].includes(this.list[this.at])) {
        const op = this.list[this.at++],
          b = this.realExpr(level + 1, n);
        if (a.test || b.test) fail(tr('“{0}” is not expected here.', op));
        if (a.r === null || b.r === null) a = { r: null, t: `${a.t} ${op} ${b.t}` };
        else {
          const r = REAL[op](a.r, b.r);
          a = level ? { r: n === 4 ? Math.fround(r) : r, t: String(r) } : { r, t: '', test: true };
        }
      }
      return a;
    }
    realPrimary(n) {
      const t = this.list[this.at],
        opens = this.list[this.at + 1] === '(',
        of = (r, t) => (r === null ? { r, t } : { r: n === 4 ? Math.fround(r) : r, t: String(r) });
      if (t === undefined) fail(tr('A value is missing.'));
      if (this.next('-')) {
        const x = this.realPrimary(n);
        return of(x.r === null ? null : -x.r, '-' + x.t);
      }
      if (this.next('(')) {
        const x = this.realExpr(0, n);
        this.need(')');
        return x.r === null ? { ...x, t: `(${x.t})` } : x;
      }
      if (/^\d/.test(t)) {
        this.at++;
        return of(pointed(BigInt(t), n), t);
      }
      if (opens && FLOAT.test(t)) {
        const x = this.real();
        if (x.test) fail(tr('“{0}” is not expected here.', t));
        return of(x.r, x.t);
      }
      const round = opens && Object.hasOwn(ROUNDS, t.toLowerCase()) ? ROUNDS[t.toLowerCase()] : null;
      if (round || (opens && (WHOLE.test(t) || RAW.test(t)))) {
        this.at += 2;
        const x = round ? this.realExpr(0, n) : this.expr(0);
        this.need(')');
        if (round) return of(x.r === null ? null : round(Number(x.r)), `${t}(${x.t})`);
        if (x.v === null) return of(null, `${t}(${x.t})`);
        return of(WHOLE.test(t) ? pointed(signed(x.v, this.word), n) : fromBits(x.v, n), '');
      }
      const x = this.primary();
      return of(x.v === null ? null : fromBits(x.v, n), x.t);
    }
    expr(level) {
      if (level === LEVELS.length) return this.primary();
      let a = this.expr(level + 1);
      while (LEVELS[level].includes(this.list[this.at])) {
        const op = this.list[this.at++],
          b = this.expr(level + 1);
        a = combine(op, a, b, this.bits);
      }
      return a;
    }

    /* ---------- Actions ---------- */
    // Does what a line says. The state does not change if the line is wrong
    run(source, line) {
      this.line = line;
      this.result = null;
      const cut = source.indexOf('//'),
        note = cut < 0 ? '' : source.slice(cut + 2).trim(),
        s = (cut < 0 ? source : source.slice(0, cut)).trim();
      if (!s) return;
      const act = LINE.exec(s),
        w = BigInt(this.word);
      if (act) {
        const what = ACTS[act[1].toLowerCase().replace(/é/g, 'e')];
        if (what === 'part') return this.part(act[2].trim());
        if (what === 'load') return this.zone(act[2]);
        const top = this.peak();
        this.open(act[2]);
        if (what === 'push') {
          const val = this.expr(0);
          this.end();
          this.setCell(this.top, num(this.wrap(top - w)));
          this.store(this.wrap(top - w), this.word, val, act[2].trim());
          this.name(this.wrap(top - w), note);
          this.result = val;
        } else if (what === 'pop') {
          const to = this.list.length ? this.target() || fail(tr('Pop into what? For example: pop A')) : null;
          this.end();
          const val = this.load(top, this.word);
          this.free(top, this.wrap(top + w));
          if (to) this.put(to, val, `[${hex(top)}]`, note);
          this.result = val;
        } else {
          const n = this.expr(0);
          this.end();
          if (n.v === null) fail(tr('A known number of bytes is needed.'));
          const to = this.wrap(what === 'reserve' ? top - n.v : top + n.v);
          if (what === 'reserve') this.setCell(this.top, num(to));
          else this.free(top, to);
          this.result = num(to);
        }
        return;
      }
      this.open(s);
      const to = this.target(),
        op = to && this.list[this.at + 1] === '=' && Object.hasOwn(OPS, this.list[this.at]) ? this.list[this.at] : '';
      if (to && (op || this.list[this.at] === '=')) {
        this.at += op ? 2 : 1;
        const right = this.expr(0);
        this.end();
        let val = right;
        if (op) val = combine(op, this.fetch(to), right, this.bits);
        this.put(to, val, op ? '' : s.slice(s.indexOf('=') + 1).trim(), note);
        this.result = val;
        return;
      }
      // A plain expression: its result, and a name for this place if a note follows it
      this.at = 0;
      const val = this.expr(0);
      this.end();
      if (note && to && !to.name && to.a.v !== null) this.name(to.a.v, note);
      this.result = val;
    }
    put(to, val, label, note) {
      if (to.name) {
        this.setCell(to.name, val, note || label ? note : undefined);
        return;
      }
      if (to.a.v === null) fail(tr('The address {0} is not known.', to.a.t));
      this.store(to.a.v, to.n, val, label);
      this.name(to.a.v, note);
    }
    name(a, note) {
      if (note) this.keep(this.names, a, note);
    }
    // The names of the freed zone no longer hold; its content stays in place
    free(from, to) {
      for (const a of this.names.keys()) if (a >= from && a < to) this.keep(this.names, a);
      this.setCell(this.top, num(to));
    }

    /* ---------- What is shown ---------- */
    /* Cells of the memory, from high to low addresses: { a, off, live, freed, parts, names, fresh }.
     * off: distance to the top. A long run of cells never written becomes { gap }. */
    rows() {
      const w = BigInt(this.word),
        s = this.cell(this.top).v,
        base = s === null ? 0n : s;
      const row = a => {
          const d = a - base,
            m = ((d % w) + w) % w;
          return a - m;
        },
        keys = new Set();
      for (const a of this.bytes.keys()) {
        keys.add(row(a));
        if (keys.size > MOST) break;
      }
      for (const a of this.names.keys()) keys.add(row(a));
      const low = this.low === null ? null : row(this.low),
        high = this.high;
      if (low !== null && high > low) {
        keys.add(low);
        keys.add(row(high - 1n));
        if (s < high) keys.add(s);
      }
      const list = [...keys].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0)),
        out = [];
      list.forEach((a, i) => {
        if (i) {
          const n = (list[i - 1] - a) / w - 1n;
          if (n > 0n && n <= 12n && low !== null && a >= low && a < high)
            for (let k = n; k > 0n; k--) out.push(this.row(a + k * w, s));
          else if (n > 0n) out.push({ gap: n, inside: low !== null && a >= low && a < high });
        }
        out.push(this.row(a, s));
      });
      return out;
    }
    row(a, s) {
      const parts = [],
        names = [];
      for (let i = 0; i < this.word; i++) {
        const p = this.wrap(a + BigInt(i)),
          x = this.bytes.get(p),
          last = parts[parts.length - 1];
        if (this.names.has(p)) names.push({ at: i, name: this.names.get(p) });
        if (last && last.w === (x ? x.w : null)) {
          last.n++;
          last.bytes.push(x ? x.b : null);
        } else parts.push({ at: i, n: 1, w: x ? x.w : null, bytes: [x ? x.b : null], first: x ? p === x.w.a : false });
      }
      for (const p of parts)
        if (!p.w && this.zones.length) {
          // Never written, but the file says what is there
          const at = this.wrap(a + BigInt(p.at)),
            v = this.fromFile(at, p.n),
            z = v === null ? null : this.zoneAt(at);
          if (z) Object.assign(p, { val: num(v), file: at - z.to < z.size ? Number(z.from + at - z.to) : -1 });
        } else if (p.w) {
          p.whole = p.first && p.n === p.w.n;
          p.val = p.whole
            ? p.w.val
            : p.bytes.includes(null)
              ? unknown(p.w.val.t)
              : num(p.bytes.reduceRight((v, b) => (v << 8n) | BigInt(b), 0n));
          p.label = p.w.label;
        }
      const inside = s !== null && this.high !== null && a < this.high;
      return {
        a,
        off: s === null ? null : a - s,
        live: inside && a >= s,
        freed: inside && a < s && a >= this.low,
        parts,
        names,
        fresh: parts.some(p => p.w && p.w.line === this.line)
      };
    }
  }

  /* Replays the text up to the given line (counted from 1), and also checks what follows.
   * Returns { memory, errors: line -> message, result } */
  function replay(source, line, options) {
    const lines = source.split('\n'),
      memory = new Memory(options),
      errors = new Map();
    const go = (m, from, to) => {
      for (let i = from; i <= to; i++)
        try {
          m.run(lines[i - 1], i);
        } catch (e) {
          if (!(e instanceof MemoryError)) throw e;
          errors.set(i, e.message);
          m.result = null;
        }
    };
    line = Math.max(0, Math.min(lines.length, line));
    go(memory, 1, line);
    memory.line = line;
    if (line < lines.length) go(new Memory(options), 1, lines.length);
    return { memory, errors, result: memory.result };
  }
  // Tries a line without changing anything: { result } or { error }
  function attempt(source, line, text, options) {
    const { memory } = replay(source, line, options);
    try {
      memory.run(text, line + 1);
      return { result: memory.result };
    } catch (e) {
      if (e instanceof MemoryError) return { error: e.message };
      throw e;
    }
  }
  // Changes the name of the top everywhere in the text, except in notes
  const rename = (source, from, to) =>
    source
      .split('\n')
      .map(l => {
        const i = l.indexOf('//'),
          s = i < 0 ? l : l.slice(0, i);
        return (
          s.replace(/[\p{L}_][\p{L}\p{N}_]*/gu, x => (x.toUpperCase() === from.toUpperCase() ? to : x)) +
          (i < 0 ? '' : l.slice(i))
        );
      })
      .join('\n');
  const validName = s => {
    const m = NAME.exec(s);
    return !!m && m[0] === s && !new RegExp('^(' + VERBS + '|fichier|file)$', 'i').test(s);
  };

  // A line that changes the memory, as opposed to a plain calculation
  const acts = s =>
    new RegExp('^(' + VERBS + '|part|morceau)(?![\\p{L}\\p{N}_])|(^|[^=!<>])=(?!=)|(<<|>>)=|\\/\\/', 'iu').test(s);

  const api = { acts, tokens, Memory, MemoryError, replay, attempt, rename, validName, hex, signed };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Bench = api;
})(typeof self !== 'undefined' ? self : this);
