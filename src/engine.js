/* Archeos: rule engine.
 *
 * A document is a sequence of raw symbols (bytes or characters): layer 0.
 * Each following layer reads the one below again and replaces sequences of symbols
 * with new characters, following the rules written by the user.
 * No format, field encoding or instruction set is known here in advance.
 *
 * All positions are positions in the raw file. A layer only keeps its marked characters;
 * everything else is read directly from the file. The cost of a rule therefore follows
 * what it marks, not the size of the file.
 */
(function (root) {
  'use strict';
  const { t: tr, word: term } = root.I18n || require('./i18n.js');

  const NAMED = 0x200000; // above any Unicode code point
  const BUDGET = 1000000; // most steps for one attempt of a rule at one position
  const MAX_EXHAUSTED = 10; // attempts too costly that are tolerated before giving up on a rule

  class PatternError extends Error {
    constructor(message, pos) {
      super(message);
      this.name = 'PatternError';
      this.pos = pos;
    }
  }
  const TOO_COSTLY = { costly: true };

  /* ---------- Names ---------- */

  const ids = new Map(),
    names = [];
  function idOf(name) {
    let id = ids.get(name);
    if (id === undefined) {
      id = NAMED + names.length;
      names.push(name);
      ids.set(name, id);
    }
    return id;
  }
  const nameOf = id => names[id - NAMED];
  const validName = s => /^[\p{L}\p{N}_.\-]+$/u.test(s);

  /* ---------- Calculations ---------- */

  /* The words of the syntax exist in English and in French. Both are always accepted: a rules file reads the same way
   * whatever the language of the application. The engine only keeps the English form. */
  const SAME = { lire: 'read', lire_be: 'read_be', carte: 'map', fin: 'end', nb: 'count' };
  const plain = w => (w !== undefined && Object.hasOwn(SAME, w) ? SAME[w] : w);
  const NUMERIC = ['le', 'be', 'sle', 'sbe', 'txt', 'pos', 'end', 'count'];
  // From lowest to highest precedence
  const LEVELS = [
    /\|\|/y,
    /&&/y,
    /==|!=|<=|>=|=|<(?!<)|>(?!>)/y,
    /\|(?!\|)/y,
    /\^/y,
    /&(?!&)/y,
    /<<|>>/y,
    /[+-]/y,
    /[*\/%]/y
  ];
  const COMPARE = 2;
  const bool = x => (x ? 1n : 0n);
  const isTrue = v => v !== null && v !== 0n;
  const TESTS = {
    '==': (a, b) => a === b,
    '=': (a, b) => a === b,
    '!=': (a, b) => a !== b,
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b
  };
  const OPS = {
    '|': (a, b) => a | b,
    '^': (a, b) => a ^ b,
    '&': (a, b) => a & b,
    '<<': (a, b) => (b < 0n || b > 256n ? null : a << b),
    '>>': (a, b) => (b < 0n || b > 256n ? null : a >> b),
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '/': (a, b) => (b === 0n ? null : a / b),
    '%': (a, b) => (b === 0n ? null : a % b)
  };

  /* A calculation exists in two versions: one on unbounded integers, the other, .n, on ordinary numbers, much faster.
   * There, NaN stands for null. As soon as a value leaves the range it can represent exactly, the second one throws
   * "wide", and the first one is authoritative. */
  const LIM = 2 ** 50;
  let wide = false;
  const small = x => {
    if (x > LIM || x < -LIM) wide = true;
    return x;
  };
  const yesN = x => x === x && x !== 0;
  const int = x => {
    if (x !== (x | 0) && x === x) wide = true;
    return x | 0;
  };
  const both = f => (x, y) => (x !== x || y !== y ? NaN : f(x, y));
  const OPS_N = {
    '|': both((x, y) => int(x) | int(y)),
    '^': both((x, y) => int(x) ^ int(y)),
    '&': both((x, y) => int(x) & int(y)),
    '<<': both((x, y) => (y < 0 || y > 256 ? NaN : small(x * 2 ** y))),
    '>>': both((x, y) => (y < 0 || y > 256 ? NaN : int(x) >> Math.min(31, y))),
    '+': (x, y) => small(x + y),
    '-': (x, y) => small(x - y),
    '*': (x, y) => small(x * y),
    '/': (x, y) => (y === 0 ? NaN : Math.trunc(x / y)),
    '%': (x, y) => (y === 0 ? NaN : x % y)
  };
  const TESTS_N = {
    '==': (a, b) => a === b,
    '=': (a, b) => a === b,
    '!=': (a, b) => a !== b,
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b
  };
  const twin = (f, n) => {
    f.n = n;
    return f;
  };

  // Parentheses written several times identically, as a reused piece does: their start, and their text
  function repeated(src) {
    const seen = new Map(),
      at = new Map(),
      open = [];
    for (const m of src.matchAll(/"(?:\\.|[^"\\])*"|[()]/g)) {
      if (m[0] === '(') open.push(m.index);
      else if (m[0] === ')' && open.length) {
        const a = open.pop(),
          s = src.slice(a, m.index + 1);
        if (s.length < 8) continue;
        if (seen.has(s)) {
          at.set(a, s);
          at.set(seen.get(s), s);
        } else seen.set(s, a);
      }
    }
    return at;
  }

  // Parses a calculation on integers. eval(read) returns a BigInt, or null if it is impossible.
  // "*" means the whole sequence where a value is expected, and multiplication elsewhere.
  // The parts of a calculation joined by "&&" outside any parentheses, or nothing if a "||" or a "?" is involved
  function andParts(src) {
    const out = [];
    let depth = 0,
      from = 0;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (depth === 0 && (c === '?' || (c === '|' && src[i + 1] === '|'))) return [];
      else if (depth === 0 && c === '&' && src[i + 1] === '&') {
        out.push(src.slice(from, i));
        from = i + 2;
        i++;
      }
    }
    return out.concat(src.slice(from));
  }
  function parseExpr(src) {
    const refs = [];
    let p = 0;
    // A repeated sub-calculation is only done once per evaluation: turn changes with each one
    const again = src.length > 60 ? repeated(src) : new Map(),
      shared = new Map();
    let turn = 0;
    const once = f => {
      let t = -1,
        v = null;
      return g => {
        if (t !== turn) {
          v = f(g);
          t = turn;
        }
        return v;
      };
    };
    const eat = re => {
      re.lastIndex = p;
      const m = re.exec(src);
      if (m) p = re.lastIndex;
      return m;
    };
    const ws = () => eat(/\s*/y);
    let peeks = false;
    // What can be read between parentheses, separated by commas
    function args(name, n) {
      const list = [];
      do {
        ws();
        // A reusable piece can provide several values at once: it is inserted between parentheses
        const from = p,
          had = refs.length;
        if (eat(/\(/y)) {
          const some = [];
          do some.push(level(0));
          while ((ws(), eat(/,/y)));
          if (some.length > 1 && eat(/\)/y)) {
            list.push(...some);
            continue;
          }
          p = from;
          refs.length = had;
        }
        list.push(level(0));
      } while ((ws(), eat(/,/y)));
      if (!eat(/\)/y)) throw new PatternError(tr('calculation: parenthesis not closed after “{0}”', name));
      if (list.length !== n)
        throw new PatternError(tr('calculation: “{0}” expects {1} values separated by commas', name, n));
      return list;
    }
    /* read(position, n): the number written on n bytes at this place in the file. read_be: high byte first.
     * Readers receive a request { peek, at, n, be } instead of a name. */
    function peek(name) {
      const [at, n] = args(name, 2),
        own = { peek: true, at: 0, n: 0, be: plain(name) === 'read_be' },
        ownN = { ...own };
      peeks = true;
      return twin(
        g => {
          const a = at(g),
            k = n(g);
          if (a === null || k === null) return null;
          own.at = Number(a);
          own.n = Number(k);
          return g(own);
        },
        at.n &&
          n.n &&
          (g => {
            const a = at.n(g),
              k = n.n(g);
            if (a !== a || k !== k) return NaN;
            ownN.at = a;
            ownN.n = k;
            return g(ownN);
          })
      );
    }
    /* map(v, <Start>, <Size>, <Target>): v falls in range number k if <Start[k]> <= v < <Start[k]> + <Size[k]>,
     * and becomes v - <Start[k]> + <Target[k]>. Impossible if v is in none of them. */
    function chart(name) {
      const [v, ...names] = args(name, 4);
      if (names.some(x => !x.ref || !x.ref.symbol || x.ref.local || x.ref.nth || x.ref.mod === 'count'))
        throw new PatternError(
          tr('calculation: write map(value, <Start>, <Size>, <Target>), with three character names')
        );
      const ref = { map: names.map(x => x.ref) };
      return twin(
        g => {
          const x = v(g);
          if (x === null) return null;
          const y = moved(g(ref), Number(x));
          return y === y ? BigInt(y) : null;
        },
        v.n &&
          (g => {
            const x = v.n(g);
            return x === x ? small(moved(g(ref), x)) : NaN;
          })
      );
    }
    function value() {
      ws();
      let m;
      if ((m = eat(/(carte|map|lire_be|lire|read_be|read)\s*\(/y)))
        return plain(m[1]) === 'map' ? chart(m[1]) : peek(m[1]);
      if (eat(/\(/y)) {
        const text = again.get(p - 1);
        if (text !== undefined && shared.has(text)) {
          p += text.length - 1;
          return shared.get(text);
        }
        const e = level(0);
        ws();
        if (!eat(/\)/y)) throw new PatternError(tr('calculation: parenthesis not closed'));
        if (text === undefined || e.ref) return e;
        const own = twin(once(e), e.n && once(e.n));
        shared.set(text, own);
        return own;
      }
      if (eat(/!/y)) {
        const e = value();
        return twin(g => bool(!isTrue(e(g))), e.n && (g => (yesN(e.n(g)) ? 0 : 1)));
      }
      if ((m = eat(/[-~]/y))) {
        const e = value(),
          neg = m[0] === '-';
        return twin(
          g => {
            const v = e(g);
            return v === null ? null : neg ? -v : ~v;
          },
          e.n && (neg ? g => -e.n(g) : g => -e.n(g) - 1)
        );
      }
      if ((m = eat(/0x[0-9a-f]+|\d+/iy))) {
        if (/^[\p{L}\p{N}_.]/u.test(src.slice(p)))
          throw new PatternError(tr('calculation: badly written number. For hexadecimal, start with 0x'));
        const v = BigInt(m[0]);
        const n = Number(v);
        return twin(
          () => v,
          () => small(n)
        );
      }
      // <Name>: value of the first character of this name in the layers below; <+Name>: the first one of the current group.
      // <Name[3]>: the third of this name, or 0 if there are not that many
      if (
        (m = eat(
          /<(\+?[^\s<>="+[\]]+)(?:\[(\d+)\])?>(?:\.([\p{L}\p{N}]+))?|(\*|[\p{L}_][\p{L}\p{N}_]*)(?:\.([\p{L}\p{N}]+))?/uy
        ))
      ) {
        const mod = plain(m[3] || m[5]),
          nth = m[2] === undefined ? 0 : +m[2];
        if (m[2] !== undefined && (nth < 1 || nth > 1000))
          throw new PatternError(
            tr('calculation: <Name[1]> is the first of that name, and you can go up to <Name[1000]>')
          );
        if (nth && mod === 'count')
          throw new PatternError(tr('calculation: “.count” counts every <Name>, with no number in brackets'));
        if (mod && !NUMERIC.includes(mod))
          throw new PatternError(
            tr('calculation: “.{0}” is not a number. Possible: {1}', mod, NUMERIC.map(term).join(', '))
          );
        if (mod === 'count' && !m[1])
          throw new PatternError(tr('calculation: “.count” counts <Name> characters, not named pieces'));
        const local = !!m[1] && m[1][0] === '+';
        const ref = m[1] ? { symbol: local ? m[1].slice(1) : m[1], local, mod, nth } : { name: m[4], mod };
        refs.push(ref);
        const get = twin(
          g => g(ref),
          g => g(ref)
        );
        get.ref = ref;
        return get;
      }
      throw new PatternError(
        p < src.length
          ? tr('calculation: value expected instead of “{0}”', src[p])
          : tr('calculation: value expected at the end')
      );
    }
    // Compares the exact content of a piece or a character with a quoted text
    function textTest(left, op) {
      const m = eat(/"((?:\\.|[^"\\])*)"/y);
      if (!m) throw new PatternError(tr('calculation: quotation mark not closed'));
      if (!left.ref || left.ref.mod || (!'=='.startsWith(op) && op !== '!='))
        throw new PatternError(
          tr('calculation: a text is compared with == or !=, to a name without .le or any other form')
        );
      const same = c => {
        const want = textValues(m[1], c.mode);
        return want.length === c.values.length && want.every((v, i) => v === c.values[i]);
      };
      return g => {
        const c = g({ ...left.ref, mod: 'raw' });
        return bool(c !== null && same(c) === (op !== '!='));
      };
    }
    function level(l) {
      if (l === LEVELS.length) return value();
      let left = level(l + 1),
        compared = false;
      while (true) {
        ws();
        const m = eat(LEVELS[l]);
        if (!m) return left;
        const op = m[0],
          a = left;
        if (l === COMPARE) {
          if (compared) throw new PatternError(tr('calculation: to make two comparisons, join them with &&'));
          compared = true;
          ws();
          if (src[p] === '"') {
            left = textTest(a, op);
            continue;
          }
        }
        const b = level(l + 1),
          an = a.n,
          bn = b.n,
          fast = an && bn;
        if (op === '||')
          left = twin(g => bool(isTrue(a(g)) || isTrue(b(g))), fast && (g => (yesN(an(g)) || yesN(bn(g)) ? 1 : 0)));
        else if (op === '&&')
          left = twin(g => bool(isTrue(a(g)) && isTrue(b(g))), fast && (g => (yesN(an(g)) && yesN(bn(g)) ? 1 : 0)));
        // A missing value makes any comparison false
        else if (l === COMPARE)
          left = g => {
            const x = a(g),
              y = b(g);
            return bool(x !== null && y !== null && TESTS[op](x, y));
          };
        else
          left = g => {
            const x = a(g),
              y = b(g);
            return x === null || y === null ? null : OPS[op](x, y);
          };
        if (l >= COMPARE && fast) {
          const t = TESTS_N[op],
            o = OPS_N[op];
          left.n =
            l === COMPARE
              ? g => {
                  const x = an(g),
                    y = bn(g);
                  return x === x && y === y && t(x, y) ? 1 : 0;
                }
              : g => o(an(g), bn(g));
          // A zero divisor makes the whole calculation impossible: this can be known without reading the rest
          if (op === '/' || op === '%') left.n.divisor = bn;
        }
      }
    }
    const run = level(0);
    if (p < src.length) throw new PatternError(tr('calculation: “{0}” unexpected', src[p]));
    if (!shared.size) return { refs, eval: run, src, peeks };
    const fresh = f =>
        f &&
        (g => {
          turn++;
          return f(g);
        }),
      whole = twin(fresh(run), fresh(run.n));
    if (run.n && run.n.divisor) whole.n.divisor = fresh(run.n.divisor);
    return { refs, eval: whole, src, peeks };
  }

  // Where v falls, given ranges { from, size, to } sorted by start
  function moved({ from, size, to }, v) {
    let a = 0,
      b = from.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (from[m] <= v) a = m + 1;
      else b = m;
    }
    return a > 0 && v < from[a - 1] + size[a - 1] ? v - from[a - 1] + to[a - 1] : NaN;
  }
  // Answers read(…). Returns null outside the file
  function peekAt({ raw, mode }, { at, n, be }) {
    if (!(at >= 0 && n >= 1 && n <= 8 && at + n <= raw.length)) return null;
    if (mode !== 'bytes') return n === 1 ? BigInt(raw[at]) : null;
    let v = 0n;
    for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(raw[be ? at + i : at + n - 1 - i]);
    return v;
  }
  function peekN({ raw, mode }, { at, n, be }) {
    if (!(at >= 0 && n >= 1 && n <= 8 && at + n <= raw.length) || (mode !== 'bytes' && n !== 1)) return NaN;
    if (mode !== 'bytes') return raw[at];
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + raw[be ? at + i : at + n - 1 - i];
    return small(v);
  }

  function textValues(src, mode) {
    const out = [];
    for (const m of src.matchAll(/\\x([0-9a-f]{2})|\\(.)|([^\\])/giu)) {
      if (m[1]) out.push(parseInt(m[1], 16));
      else out.push(...encode(m[2] ? { n: '\n', r: '\r', t: '\t' }[m[2]] || m[2] : m[3], mode));
    }
    return out;
  }

  /* ---------- Lookup tables ---------- */

  const validTable = s => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(s);

  // One line per value: "0 = eax", "0x1F = end", and "* = other" for everything else
  function parseTable(src) {
    const map = new Map(),
      errors = [];
    let other = null;
    src.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const m = /^\s*(\*|-?(?:0x[0-9a-f]+|\d+))\s*=\s*(.*?)\s*$/i.exec(line);
      const bad = message => errors.push({ line: i + 1, message });
      if (!m) return bad(tr('write “number = text”. In hexadecimal, the number starts with 0x'));
      if (m[1] === '*') {
        if (other !== null) return bad(tr('“*” is already defined'));
        other = m[2];
        return;
      }
      const v = m[1][0] === '-' ? -BigInt(m[1].slice(1)) : BigInt(m[1]);
      if (map.has(v)) return bad(tr('the value {0} is already defined', m[1]));
      map.set(v, m[2]);
    });
    return { map, other, errors };
  }

  // Renames a table in a translation: {Old[…]} becomes {New[…]}. In a piece, the braces may be missing
  function renameTable(src, from, to, piece) {
    return (src || '').replace(
      piece ? /(^|[^\p{L}\p{N}_])([\p{L}_][\p{L}\p{N}_]*)(?=\[)/gu : /(\{\s*)([\p{L}_][\p{L}\p{N}_]*)(?=\[)/gu,
      (m, a, name) => (name === from ? a + to : m)
    );
  }

  /* ---------- Reusable pieces ---------- */

  /* A piece is a text written once by the user, and inserted wherever #Name is written.
   * In a pattern or a calculation, it is inserted between parentheses: it counts there as a single element. */
  const PIECE = /"(?:\\.|[^"\\])*"|#([\p{L}_][\p{L}\p{N}_]*)/gu;
  const MAX_TEXT = 200000;
  function insertPieces(src, pieces, output, path = []) {
    const open = (name, asOutput) => {
      if (!pieces.has(name)) throw new PatternError(tr('no reusable piece “{0}”', name));
      if (path.includes(name)) throw new PatternError(tr('the piece “{0}” contains itself', name));
      return insertPieces(pieces.get(name), pieces, asOutput, [...path, name]);
    };
    const inner = s => s.replace(PIECE, (m, name) => (name ? '(' + open(name, false) + ')' : m));
    const out = !output
      ? inner(src)
      : src.replace(/\\[\s\S]|\{([^{}]*)\}|#([\p{L}_][\p{L}\p{N}_]*)/gu, (m, body, name) => {
          // Outside braces, a # that matches no piece stays ordinary text
          if (name) return pieces.has(name) ? open(name, true) : m;
          if (body === undefined) return m;
          const lone = /^\s*#([\p{L}_][\p{L}\p{N}_]*)\s*$/u.exec(body);
          if (!lone) return '{' + inner(body) + '}';
          return pieces.has(lone[1]) && pieces.get(lone[1]).includes('{')
            ? open(lone[1], true)
            : '{' + open(lone[1], false) + '}';
        });
    if (out.length > MAX_TEXT) throw new PatternError(tr('the reusable pieces produce a text that is too long'));
    return out;
  }
  // Kinds of links: a plain place, the start of a function, a call, a jump, a conditional jump
  const LINKS = {
    place: 'p',
    function: 'f',
    call: 'c',
    jump: 'j',
    if: 'i',
    lieu: 'p',
    fonction: 'f',
    appel: 'c',
    saut: 'j',
    si: 'i'
  };
  const FIELDS = [
    ['content', 'Spelling'],
    ['before', 'Before'],
    ['after', 'After'],
    ['condition', 'Condition'],
    ['output', 'Translation'],
    ['action', 'Action'],
    ['place', 'Place to name'],
    ['placeName', 'Name of the place']
  ];
  const asText = key => key === 'output' || key === 'placeName' || key === 'action';
  // The rule as it is applied, with its pieces inserted
  function expandRule(rule, pieces) {
    if (!FIELDS.some(([k]) => (rule[k] || '').includes('#'))) return rule;
    const r = { ...rule };
    for (const [k, label] of FIELDS)
      if (rule[k]) {
        try {
          r[k] = insertPieces(rule[k], pieces, asText(k));
        } catch (e) {
          e.message = tr(label) + tr(': ') + e.message;
          throw e;
        }
        if (r[k] !== rule[k]) r.expanded = true;
      }
    return r;
  }
  const renamePiece = (src, from, to, output) =>
    (src || '').replace(output ? /\\[\s\S]|#([\p{L}_][\p{L}\p{N}_]*)/gu : PIECE, (m, name) =>
      name === from ? '#' + to : m
    );

  /* ---------- Parsing a pattern ---------- */

  function encode(text, mode) {
    return mode === 'bytes' ? Array.from(new TextEncoder().encode(text)) : Array.from(text, c => c.codePointAt(0));
  }

  function parse(src, mode) {
    let p = 0;
    const captures = [];
    const fail = (m, at = p) => {
      throw new PatternError(m, at);
    };
    const ws = () => {
      while (p < src.length && /\s/.test(src[p])) p++;
    };
    const eat = re => {
      re.lastIndex = p;
      const m = re.exec(src);
      if (m) p = re.lastIndex;
      return m;
    };

    function string() {
      const at = p++;
      const out = [];
      while (true) {
        if (p >= src.length) fail(tr('Quotation mark not closed'), at);
        const c = String.fromCodePoint(src.codePointAt(p));
        p += c.length;
        if (c === '"') return out;
        if (c !== '\\') {
          out.push(...encode(c, mode));
          continue;
        }
        const e = src[p++];
        if (e === 'n') out.push(10);
        else if (e === 'r') out.push(13);
        else if (e === 't') out.push(9);
        else if (e === '"' || e === '\\') out.push(e.charCodeAt(0));
        else if (e === 'x') {
          const m = eat(/[0-9a-f]{2}/iy);
          if (!m) fail(tr('\\x expects two hexadecimal digits'));
          out.push(parseInt(m[0], 16));
        } else if (e === 'u') {
          const m = eat(/\{([0-9a-f]{1,6})\}/iy);
          if (!m || parseInt(m[1], 16) > 0x10ffff) fail(tr('\\u expects a code, for example \\u{E9}'));
          out.push(...encode(String.fromCodePoint(parseInt(m[1], 16)), mode));
        } else fail(tr('Unknown escape: \\{0}', e || ''), p - 1);
      }
    }

    function named() {
      const at = p;
      p++;
      const n = eat(/[^\s<>="]*/y)[0];
      let content = null;
      if (src[p] === '=') {
        if (!n) fail(tr('Give a name before “=”'));
        p++;
        content = [];
        ws();
        while (p < src.length && src[p] !== '>') {
          if (src[p] === '"') content.push(...string());
          else {
            const m = eat(/[0-9a-f]{2}/iy);
            if (!m) fail(tr('Content expected: a text in quotation marks or bytes'));
            content.push(parseInt(m[0], 16));
          }
          ws();
        }
      }
      if (src[p] !== '>') fail(tr('“<” not closed'), at);
      p++;
      return n ? { k: 'name', name: n, content, at } : { k: 'anyname' };
    }

    function set() {
      const at = p++;
      const node = { k: 'set', neg: false, ranges: [], names: [], at };
      if (src[p] === '^') {
        node.neg = true;
        p++;
      }
      const value = () => {
        if (src[p] === '"') return string();
        const m = eat(/U\+([0-9a-f]{1,6})|([0-9a-f]{2})/iy);
        if (!m) fail(tr('In [ ], expected: a byte, a text or a <Name>'));
        return [parseInt(m[1] || m[2], 16)];
      };
      while (true) {
        ws();
        if (p >= src.length) fail(tr('“[” not closed'), at);
        if (src[p] === ']') {
          p++;
          break;
        }
        if (src[p] === '<') {
          node.names.push(named());
          continue;
        }
        const from = p,
          lo = value();
        ws();
        if (src[p] === '-') {
          p++;
          ws();
          const hi = value();
          if (lo.length !== 1 || hi.length !== 1) fail(tr('A range joins two single symbols'), from);
          if (hi[0] < lo[0]) fail(tr('Range is backwards'), from);
          node.ranges.push([lo[0], hi[0]]);
        } else for (const v of lo) node.ranges.push([v, v]);
      }
      if (!node.ranges.length && !node.names.length) fail(tr('Empty set'), at);
      return node;
    }

    function calc(text, at) {
      let e;
      try {
        e = parseExpr(text);
      } catch (x) {
        fail(x.message, at);
      }
      if (e.refs.some(x => x.name === '*')) fail(tr('“*” means the whole sequence only in the translation'), at);
      return e;
    }

    const seqOf = values =>
      values.length === 1 ? { k: 'val', v: values[0] } : { k: 'seq', items: values.map(v => ({ k: 'val', v })) };

    function atom() {
      const at = p,
        c = src[p];
      let m;
      if (c === '"') {
        const v = string();
        if (!v.length) fail(tr('Empty text'), at);
        return seqOf(v);
      }
      if (c === '<') return named();
      if (c === '[') return set();
      if (c === '.') {
        p++;
        return { k: 'any' };
      }
      if (c === '^') {
        p++;
        return { k: 'start' };
      }
      if (c === '$') {
        p++;
        return { k: 'end' };
      }
      if (c === '(') {
        p++;
        const body = alt();
        if (src[p] !== ')') fail(tr('Parenthesis not closed'), at);
        p++;
        return body;
      }
      if ((m = eat(/([\p{L}_][\p{L}\p{N}_]*):\(/uy))) {
        if (captures.includes(m[1])) fail(tr('The name “{0}” is already used in this pattern', m[1]), at);
        captures.push(m[1]);
        const body = alt();
        if (src[p] !== ')') fail(tr('Parenthesis not closed'), at);
        p++;
        return { k: 'cap', name: m[1], body };
      }
      if ((m = eat(/=([\p{L}_][\p{L}\p{N}_]*)/uy))) return { k: 'back', name: m[1], at };
      if ((m = eat(/@(\+?)\{([^{}]*)\}/y))) return { k: 'at', rel: !!m[1], ref: calc(m[2], at) };
      if ((m = eat(/@(\+?)([0-9a-f]+)/iy))) return { k: 'at', rel: !!m[1], pos: parseInt(m[2], 16) };
      if ((m = eat(/%([01x]{8})/iy))) {
        let mask = 0,
          bits = 0;
        for (const b of m[1].toLowerCase()) {
          mask = mask * 2 + (b === 'x' ? 0 : 1);
          bits = bits * 2 + (b === '1' ? 1 : 0);
        }
        return { k: 'bits', mask, bits };
      }
      if ((m = eat(/U\+([0-9a-f]{1,6})/iy))) return { k: 'val', v: parseInt(m[1], 16) };
      if ((m = eat(/[0-9a-f]{2}/iy))) return { k: 'val', v: parseInt(m[0], 16) };
      if ('*+?{'.includes(c)) fail(tr('Nothing to repeat before “{0}”', c));
      if (c === ')') fail(tr('Extra closing parenthesis'));
      fail(tr('Unexpected symbol: “{0}”. Text goes in quotation marks.', c));
    }

    function item() {
      let node = atom();
      while (true) {
        ws();
        const at = p,
          c = src[p];
        let min,
          max,
          ref = null;
        if (c === '*') {
          p++;
          min = 0;
          max = Infinity;
        } else if (c === '+') {
          p++;
          min = 1;
          max = Infinity;
        } else if (c === '?') {
          p++;
          min = 0;
          max = 1;
        } else if (c === '{') {
          const m = eat(/\{\s*(\d+)\s*(,?)\s*(\d*)\s*\}/y);
          if (m) {
            if (!m[2] && m[3]) fail(tr('Badly written repetition'), at);
            min = +m[1];
            max = m[2] ? (m[3] ? +m[3] : Infinity) : min;
            if (max < min) fail(tr('The maximum is smaller than the minimum'), at);
          } else {
            const r = eat(/\{([^{}]*)\}/y);
            if (!r || !r[1].trim() || r[1].replace(/\([^{}]*\)/g, '').includes(','))
              fail(tr('Badly written repetition: {3}, {2,5}, {2,}, {name} or a calculation such as {name - 4}'), at);
            ref = calc(r[1], at);
          }
        } else return node;
        let lazy = false;
        if (src[p] === '?') {
          p++;
          lazy = true;
        }
        node = { k: 'rep', body: node, min, max, ref, lazy };
      }
    }

    function alt() {
      const branches = [];
      let items = [];
      while (true) {
        ws();
        if (p >= src.length || src[p] === ')') break;
        if (src[p] === '|') {
          p++;
          branches.push({ k: 'seq', items });
          items = [];
          continue;
        }
        items.push(item());
      }
      branches.push(items.length === 1 ? items[0] : { k: 'seq', items });
      return branches.length === 1 ? branches[0] : { k: 'alt', branches };
    }

    const ast = alt();
    if (p < src.length) fail(tr('Extra closing parenthesis'));
    return { ast, captures };
  }

  function walk(node, fn) {
    fn(node);
    if (node.items) node.items.forEach(n => walk(n, fn));
    if (node.branches) node.branches.forEach(n => walk(n, fn));
    if (node.body) walk(node.body, fn);
  }

  /* ---------- Values ---------- */

  // Integer value of a raw range. mod: le | be | sle | sbe | txt | pos | end
  function number(doc, a, b, mod) {
    const raw = doc.raw;
    if (doc.trace && (mod === 'pos' || mod === 'end')) doc.trace.give();
    if (mod === 'pos') return BigInt(a);
    if (mod === 'end') return BigInt(b);
    if (mod === 'raw') return { values: raw.subarray(a, b), mode: doc.mode };
    if (!mod) mod = doc.mode === 'bytes' ? 'le' : 'txt';
    if (mod === 'txt') {
      let s = '';
      for (let i = a; i < b && s.length < 40; i++) s += String.fromCodePoint(raw[i]);
      s = s.trim();
      return /^[+-]?\d+$/.test(s) ? BigInt(s.replace('+', '')) : null;
    }
    if (doc.mode !== 'bytes' || b <= a) return null;
    const big = mod.endsWith('be');
    if (b - a <= 6) {
      // short enough for an ordinary number, much faster
      let n = 0;
      for (let i = 0; i < b - a; i++) n = n * 256 + raw[big ? a + i : b - 1 - i];
      return BigInt(mod[0] === 's' && raw[big ? a : b - 1] > 127 ? n - 2 ** (8 * (b - a)) : n);
    }
    let h = '0x';
    for (let i = 0; i < b - a; i++) h += raw[big ? a + i : b - 1 - i].toString(16).padStart(2, '0');
    const v = BigInt(h);
    return mod[0] === 's' ? BigInt.asIntN((b - a) * 8, v) : v;
  }

  // The same value as an ordinary number. NaN stands for null, and "wide" says that an unbounded integer is needed
  function numberN(doc, a, b, mod) {
    if (mod === 'pos') return a;
    if (mod === 'end') return b;
    const len = b - a;
    if (len <= 0) return NaN;
    if (len > 6 || doc.mode !== 'bytes' || mod === 'txt' || mod === 'raw') {
      wide = true;
      return NaN;
    }
    const { raw } = doc,
      big = mod === 'be' || mod === 'sbe';
    let n = 0;
    if (big) for (let i = a; i < b; i++) n = n * 256 + raw[i];
    else for (let i = b - 1; i >= a; i--) n = n * 256 + raw[i];
    return (mod === 'sle' || mod === 'sbe') && raw[big ? a : b - 1] > 127 ? n - 2 ** (8 * len) : n;
  }

  /* ---------- Layers ---------- */

  function makeDoc(raw, mode) {
    return { raw, mode };
  }

  /* A marked character: { s, e, t, c } = start, end, name number, compiled rule that created it.
   * A file can hold tens of millions of them. A layer therefore only keeps the ones it adds, in compact arrays
   * (S starts, E ends, K rules), and never copies those below. What is seen of a page of SIZE positions is rebuilt on
   * demand; the last pages seen are kept. A layer is never modified: previous ones can be kept, and only what changes
   * is calculated again. */
  const SHIFT = 8,
    SIZE = 1 << SHIFT,
    MASK = SIZE - 1,
    SLOTS = 8,
    KEPT = 32;
  const MAX_MARKS = 80e6,
    MAX_TOTAL = 160e6; // matches per rule, and for all layers read
  const MAX_ZONES = 1e6;
  const NONE = new Uint32Array(0);

  // Memory that several threads can read without copying it, when the environment allows it
  const SHARED =
    typeof SharedArrayBuffer !== 'undefined' && (typeof crossOriginIsolated === 'undefined' || crossOriginIsolated);
  const alloc = (Type, n) => (SHARED ? new Type(new SharedArrayBuffer(n * Type.BYTES_PER_ELEMENT)) : new Type(n));

  // Compact array whose size is not known in advance
  class Grow {
    constructor(Type = Uint32Array, room = 256) {
      this.a = room < 65536 ? new Type(Math.max(256, room)) : alloc(Type, room);
      this.n = 0;
    }
    push(v) {
      if (this.n === this.a.length) this.widen(Math.max(256, this.n * 2));
      this.a[this.n++] = v;
    }
    widen(n) {
      const b = n < 65536 ? new this.a.constructor(n) : alloc(this.a.constructor, n);
      b.set(this.a.subarray(0, this.n));
      this.a = b;
    }
    append(part) {
      if (this.n + part.length > this.a.length) this.widen(Math.max(this.a.length * 2, this.n + part.length));
      this.a.set(part, this.n);
      this.n += part.length;
    }
    // A small unused reserve is not worth a copy
    done() {
      return this.a.length - this.n <= this.a.length >> 5 ? this.a.subarray(0, this.n) : (this.widen(this.n), this.a);
    }
  }

  // First index i >= 0 such that A[i] >= v, searched around hint
  function lowerBound(A, n, v, hint = 0) {
    let a = 0,
      b = n;
    if (hint > 0 && hint <= n && A[hint - 1] < v) a = hint;
    for (let d = 1; a + d < b; d *= 2) {
      if (A[a + d - 1] >= v) {
        b = a + d - 1;
        break;
      }
      a += d;
    }
    while (a < b) {
      const m = (a + b) >>> 1;
      if (A[m] < v) a = m + 1;
      else b = m;
    }
    return a;
  }

  class Page {
    constructor() {
      this.g = -1;
      this.n = 0;
      this.S = new Uint32Array(SIZE);
      this.E = new Uint32Array(SIZE);
      this.K = new Uint16Array(SIZE);
    }
  }
  // In a page: index of the first character that ends after p
  function indexIn(page, p) {
    const { E } = page;
    let a = 0,
      b = page.n;
    while (a < b) {
      const m = (a + b) >> 1;
      if (E[m] <= p) a = m + 1;
      else b = m;
    }
    return a;
  }

  class Layer {
    constructor(doc, below) {
      this.doc = doc;
      this.below = below;
      this.size = doc.raw.length;
      this.n = below ? below.n : this.size; // symbols
      this.covered = below ? below.covered : 0; // marked positions
      this.total = below ? below.total : 0; // characters created so far, visible or not
      this.table = below ? below.table : []; // compiled rules, referred to by K
      this.tally = below ? below.tally : new Map(); // visible characters, by name
      this.S = this.E = NONE;
      this.K = null;
      this.k0 = 0;
      this.ids = new Map();
      this.zones = [];
      this.counts = [];
      this.compiled = [];
      this.zoneCache = new Map();
      this.firsts = new Map();
      this.hint = 0;
      this.slots = null;
      this.pg = -1;
      this.pv = null;
      this.pgs = null;
      this.pvs = null;
      this.moved = 0;
      this.work = 0;
      // Filled later. All layers thus have the same shape, which matters a lot for the speed of page()
      this.sums = null;
      this.look = null;
      this.dirty = null;
      this.stops = null;
      this.stopCount = 0;
      this.next = null;
      this.made = null;
      this.shape = null;
      this.frame = null;
      this.core = null;
      this.masked = null;
      this.links = null;
      this.linking = null;
      this.named = null;
      this.starts = null;
    }
    // The characters that touch page g, or null if it stayed raw.
    // The returned page may be reused as soon as others are requested.
    page(g) {
      const { pv } = this;
      if (this.pg === g && (pv === null || pv.g === g)) return pv;
      // A rule that tries many lengths keeps moving from one page to another: without this memory, all the layers
      // would have to be walked down each time to find out which one wrote in the page
      const { pgs, pvs } = this,
        at = g % KEPT;
      if (pgs === null) {
        this.pgs = new Int32Array(KEPT).fill(-1);
        this.pvs = new Array(KEPT).fill(null);
      } else if (pgs[at] === g && (pvs[at] === null || pvs[at].g === g)) {
        this.pg = g;
        return (this.pv = pvs[at]);
      }
      let l = this;
      while (l !== null && !l.touches(g)) l = l.below;
      let v = null;
      if (l !== null) {
        const slots = l.slots || (l.slots = new Array(SLOTS).fill(null)),
          i = g % SLOTS;
        v = slots[i];
        if (v === null) v = slots[i] = new Page();
        if (v.g !== g) l.fill(v, g);
      }
      this.pg = g;
      this.pv = v;
      this.pgs[at] = g;
      this.pvs[at] = v;
      return v;
    }
    // Does this layer add a character in page g?
    touches(g) {
      const { S, E } = this,
        n = S.length,
        a = g << SHIFT;
      if (n === 0 || E[n - 1] <= a || S[0] >= a + SIZE) return false;
      const i = (this.hint = lowerBound(E, n, a + 1, this.hint));
      return S[i] < a + SIZE;
    }
    fill(v, g) {
      const { S, E, K, k0 } = this,
        u = this.below.page(g),
        end = (g + 1) << SHIFT,
        n = S.length;
      const vs = v.S,
        ve = v.E,
        vk = v.K,
        un = u === null ? 0 : u.n;
      let c = 0,
        j = 0;
      for (let i = this.hint; i < n && S[i] < end; i++) {
        const s = S[i],
          e = E[i];
        while (j < un && u.S[j] < s) {
          vs[c] = u.S[j];
          ve[c] = u.E[j];
          vk[c++] = u.K[j++];
        }
        vs[c] = s;
        ve[c] = e;
        vk[c++] = K === null ? k0 : k0 + K[i];
        while (j < un && u.S[j] < e) j++; // replaced
      }
      while (j < un) {
        vs[c] = u.S[j];
        ve[c] = u.E[j];
        vk[c++] = u.K[j++];
      }
      v.n = c;
      v.g = g;
    }
    mark(v, i) {
      const c = this.table[v.K[i]];
      return { s: v.S[i], e: v.E[i], t: c.id, c };
    }
    // The marked character that covers p, or null
    at(p) {
      const v = this.page(p >> SHIFT);
      if (v === null) return null;
      const i = indexIn(v, p);
      return i < v.n && v.S[i] <= p ? this.mark(v, i) : null;
    }
    // Nearest symbol boundary, to the right or to the left
    up(p) {
      if (p >= this.size) return this.size;
      const v = this.page(p >> SHIFT);
      if (v === null) return p;
      const i = indexIn(v, p);
      return i < v.n && v.S[i] < p ? v.E[i] : p;
    }
    down(p) {
      if (p >= this.size) return this.size;
      const v = this.page(p >> SHIFT);
      if (v === null) return p;
      const i = indexIn(v, p);
      return i < v.n && v.S[i] <= p ? v.S[i] : p;
    }
    // Moves forward by count symbols without passing the limit. moved says how many were crossed, and work in
    // how many steps: a raw page is skipped at once.
    advance(p, count, limit) {
      let c = 0,
        work = 0;
      while (c < count && p < limit) {
        work++;
        const v = this.page(p >> SHIFT);
        if (v === null) {
          const d = Math.min(count - c, limit - p, SIZE - (p & MASK));
          p += d;
          c += d;
          continue;
        }
        const end = Math.min(limit, (p | MASK) + 1),
          { S, E, n } = v;
        for (let i = indexIn(v, p); c < count && p < end;) {
          work++;
          if (i < n && S[i] <= p) {
            p = E[i++];
            c++;
            continue;
          }
          const d = Math.min(count - c, (i < n ? Math.min(end, S[i]) : end) - p);
          p += d;
          c += d;
        }
      }
      this.moved = c;
      this.work = work;
      return p;
    }
    back(p, count, limit) {
      let c = 0,
        work = 0;
      while (c < count && p > limit) {
        work++;
        const v = this.page((p - 1) >> SHIFT);
        if (v === null) {
          const d = Math.min(count - c, p - limit, ((p - 1) & MASK) + 1);
          p -= d;
          c += d;
          continue;
        }
        const end = Math.max(limit, (p - 1) & ~MASK),
          { S, E, n } = v;
        let i = indexIn(v, p - 1);
        if (i >= n || S[i] >= p) i--;
        while (c < count && p > end) {
          work++;
          if (i >= 0 && E[i] >= p) {
            p = S[i--];
            c++;
            continue;
          }
          const d = Math.min(count - c, p - (i < 0 ? end : Math.max(end, E[i])));
          p -= d;
          c += d;
        }
      }
      this.moved = c;
      this.work = work;
      return p;
    }
    // Number of visible characters
    get count() {
      let n = 0;
      for (const v of this.tally.values()) n += v;
      return n;
    }
    // The visible characters, in order, in compact arrays: S starts, F ends, T names.
    // The work is done in slices: more() does one, and returns false when everything is ready.
    flatten() {
      const { below } = this;
      if (below !== null && this.S.length === 0) return below.flatten();
      if (below === null || below.count > 4e6) return this.flattenPages();
      const ids = Int32Array.from(this.table, c => (c ? c.id : -1)),
        list = [];
      for (let l = below; l !== null; l = l.below) if (l.S.length) list.push(l);
      // Hundreds of rules applied one after the other make as many layers. By joining them two by two,
      // each character is only copied a few times, instead of once per layer placed above it
      const join = (a, b) => (b - a === 1 ? list[a].own(ids) : over(join((a + b) >> 1, b), join(a, (a + b) >> 1)));
      return list.length ? over(join(0, list.length), this.own(ids), this.count) : this.own(ids);
    }
    // The characters of this layer alone
    own(ids) {
      const { S, E: F, K, k0 } = this,
        n = S.length,
        T = alloc(Int32Array, n);
      let c = 0;
      const more = () => {
        const to = Math.min(n, c + (1 << 18));
        if (K === null) T.fill(ids[k0], c, to);
        else for (let i = c; i < to; i++) T[i] = ids[k0 + K[i]];
        return (c = to) < n;
      };
      return { n, S, F, T, more };
    }
    flattenPages() {
      const n = this.count,
        S = alloc(Uint32Array, n),
        F = alloc(Uint32Array, n),
        T = alloc(Int32Array, n),
        ids = this.table.map(c => (c ? c.id : -1));
      let c = 0,
        g = 0;
      const more = () => {
        for (let k = 0; k < 4096 && c < n; k++) {
          const v = this.page(g);
          let next = g + 1;
          if (v !== null)
            for (let i = 0; i < v.n; i++) {
              if (v.S[i] >> SHIFT !== g) continue; // already returned by a previous page
              S[c] = v.S[i];
              F[c] = v.E[i];
              T[c++] = ids[v.K[i]];
              if (v.E[i] >> SHIFT > g) next = v.E[i] >> SHIFT;
            }
          g = next;
        }
        return c < n;
      };
      return { n, S, F, T, more };
    }
    flat() {
      const f = this.flatten();
      while (f.more());
      return f;
    }
    marks() {
      const f = this.flat();
      return Array.from(f.S, s => this.at(s));
    }
    // All the names created so far
    created() {
      const s = new Set();
      for (let l = this; l; l = l.below) for (const id of l.ids.keys()) s.add(id);
      return s;
    }
    // Ranks, in S, of the characters that carry this name; null if all of them do
    ranks(id) {
      let r = this.ids.get(id);
      if (r === undefined) {
        const own = this.compiled.map(c => !!c && c.id === id),
          g = new Grow();
        for (let i = 0; i < this.K.length; i++) if (own[this.K[i]]) g.push(i);
        this.ids.set(id, (r = g.done()));
      }
      return r;
    }
    // Layers that create this name, with what is needed to look up a position in them
    makers(id) {
      const list = [];
      for (let l = this; l; l = l.below)
        if (l.ids.has(id)) {
          const r = l.ranks(id);
          if (r === null || r.length) list.push({ l, r, n: r === null ? l.S.length : r.length, i: 0 });
        }
      return list;
    }
    // First visible character of this name that starts at a or later and ends at b or earlier, or null
    first(id, a, b) {
      if (!this.tally.get(id)) return null;
      const whole = a === 0 && b === this.size;
      if (whole && this.firsts.has(id)) return this.firsts.get(id);
      let best = null;
      for (const m of this.makers(id))
        for (let i = seek(m, m.l.S, a); i < m.n; i++) {
          const j = m.r === null ? i : m.r[i],
            s = m.l.S[j],
            e = m.l.E[j];
          if (s >= b || (best && s >= best.s)) break;
          if (!this.shows(id, s, e)) continue;
          if (e <= b) best = { s, e };
          break;
        }
      if (whole) this.firsts.set(id, best);
      return best;
    }
    shows(id, s, e) {
      const m = this.at(s);
      return m !== null && m.s === s && m.e === e && m.t === id;
    }
    // How many visible characters of this name in [a, b[
    countIn(id, a, b) {
      const total = this.tally.get(id) || 0;
      if (!total || (a === 0 && b === this.size)) return total;
      let n = 0;
      for (const m of this.makers(id))
        for (let i = seek(m, m.l.S, a); i < m.n; i++) {
          const j = m.r === null ? i : m.r[i],
            s = m.l.S[j],
            e = m.l.E[j];
          if (e > b) break;
          if (this.shows(id, s, e)) n++;
        }
      return n;
    }
  }

  // First rank whose position (in A) is at least v
  function seek(m, A, v) {
    if (m.r === null) return (m.i = lowerBound(A, m.n, v, m.i));
    let a = 0,
      b = m.n;
    while (a < b) {
      const k = (a + b) >>> 1;
      if (A[m.r[k]] < v) a = k + 1;
      else b = k;
    }
    return a;
  }

  const baseLayer = doc => new Layer(doc, null);

  // A new layer: the one below, plus these characters (sorted) and these groups
  function stack(below, made, zones, compiled, counts) {
    const l = new Layer(below.doc, below);
    l.zones = zones;
    l.compiled = compiled;
    l.counts = counts;
    const n = made.S.length;
    if (!n) return l;
    const { S, E, K } = made,
      base = below.table.length;
    l.S = S;
    l.E = E;
    l.total += n;
    l.table = below.table.concat(compiled);
    if (K === null) {
      l.k0 = base + made.rule;
      l.ids.set(compiled[made.rule].id, null);
    } else {
      l.K = K;
      l.k0 = base;
      compiled.forEach((c, r) => {
        if (c && !c.rule.group && counts[r]) l.ids.set(c.id, undefined);
      });
    }
    // What these characters replace
    const sums = (l.sums = made.sums || { symbols: 0, covered: 0, lost: new Int32Array(base) }),
      { lost } = sums;
    if (!made.sums) replaced(below, S, E, 0, n, 1, sums);
    const { symbols, covered } = sums;
    l.n -= symbols - n;
    l.covered += covered;
    const tally = (l.tally = new Map(below.tally)),
      add = (id, d) => tally.set(id, (tally.get(id) || 0) + d);
    lost.forEach((d, k) => {
      if (d) add(below.table[k].id, -d);
    });
    compiled.forEach((c, r) => {
      if (c && !c.rule.group && counts[r]) add(c.id, counts[r]);
    });
    return l;
  }

  // Adds to sums (or removes from it, if sign is -1) what the characters of rank i0 to i1 replace
  function replaced(below, S, E, i0, i1, sign, sums) {
    const { lost } = sums;
    let symbols = 0,
      covered = 0,
      clear = 0; // nothing is marked below until clear
    for (let i = i0; i < i1; i++) {
      const e = E[i];
      if (e <= clear) {
        symbols += e - S[i];
        covered += e - S[i];
        continue;
      }
      let p = S[i];
      covered += e - p;
      while (p < e) {
        const v = below.page(p >> SHIFT),
          end = Math.min(e, (p | MASK) + 1);
        if (v === null) {
          symbols += end - p;
          p = end;
          clear = ((p - 1) | MASK) + 1;
          continue;
        }
        for (let j = indexIn(v, p); p < end;) {
          if (j < v.n && v.S[j] <= p) {
            covered -= v.E[j] - v.S[j];
            lost[v.K[j]] += sign;
            symbols++;
            p = v.E[j++];
            continue;
          }
          const d = (j < v.n ? Math.min(end, v.S[j]) : end) - p;
          symbols += d;
          p += d;
        }
      }
    }
    sums.symbols += sign * symbols;
    sums.covered += sign * covered;
  }

  // Two sequences of characters joined: those of v hide those of u they cover. n: how many there are, if known
  function over(u, v, n = u.n + v.n) {
    const S = alloc(Uint32Array, n),
      F = alloc(Uint32Array, n),
      T = alloc(Int32Array, n),
      out = { n, S, F, T, more };
    let c = 0,
      i = 0,
      j = 0,
      late = u.n > 0,
      own = v.n > 0;
    function more() {
      if (late) {
        late = u.more();
        return true;
      }
      if (own) {
        own = v.more();
        return true;
      }
      for (let turn = 0; turn < 1 << 16 && (i < v.n || j < u.n); turn++) {
        while (j < u.n && i > 0 && u.S[j] < v.F[i - 1]) j++; // replaced
        // A long range of v is copied at once
        const next = j < u.n ? lowerBound(v.S, v.n, u.S[j] + 1, i) : v.n,
          to = Math.min(next, i + (1 << 18));
        if (to - i > 32) {
          S.set(v.S.subarray(i, to), c);
          F.set(v.F.subarray(i, to), c);
          T.set(v.T.subarray(i, to), c);
          c += to - i;
          i = to;
        } else
          for (; i < to; i++) {
            S[c] = v.S[i];
            F[c] = v.F[i];
            T[c++] = v.T[i];
          }
        if (i < next) return true;
        // The same for those of u that come before the next one of v
        if (j < u.n && !(i > 0 && u.S[j] < v.F[i - 1])) {
          const stop =
            i < v.n ? Math.min(lowerBound(u.S, u.n, v.S[i], j), j + (1 << 18)) : Math.min(u.n, j + (1 << 18));
          if (stop - j > 32) {
            S.set(u.S.subarray(j, stop), c);
            F.set(u.F.subarray(j, stop), c);
            T.set(u.T.subarray(j, stop), c);
            c += stop - j;
            j = stop;
          } else
            for (; j < stop; j++) {
              S[c] = u.S[j];
              F[c] = u.F[j];
              T[c++] = u.T[j];
            }
        }
      }
      out.n = c;
      return i < v.n || j < u.n;
    }
    return out;
  }

  /* The same layer, with the same matches, told by other translations: only the displayed text changes.
   * Returns null if it must be read again: a rule applied once per group keeps links found during the reading. */
  function retell(layer, compiled) {
    if (compiled.some(c => c && c.rule.each)) return null;
    const l = new Layer(layer.doc, layer.below);
    for (const k of [
      'n',
      'covered',
      'total',
      'tally',
      'S',
      'E',
      'K',
      'k0',
      'ids',
      'zones',
      'counts',
      'zoneCache',
      'firsts',
      'stops',
      'stopCount',
      'core',
      'masked',
      'sums',
      'dirty'
    ])
      l[k] = layer[k];
    l.compiled = compiled;
    if (l.S.length) l.table = layer.below.table.concat(compiled);
    l.look = layer.look || layer; // same drawing: only the text of the translations changes
    // The targeted places only change if their calculation changed
    if (compiled.every((c, i) => leadsKey(c) === leadsKey(layer.compiled[i])))
      for (const k of ['links', 'linking']) if (layer[k]) l[k] = layer[k];
    compiled.forEach((c, i) => {
      if (c && c !== layer.compiled[i]) {
        c.exhausted = layer.compiled[i].exhausted;
        c.flooded = layer.compiled[i].flooded;
      }
    });
    return l;
  }

  /* ---------- Compiling a rule ---------- */

  // Zones of a group, in raw positions, sorted and without overlap: [start, end, zone it is linked to]
  function zonesOf(input, name) {
    let out = input.zoneCache.get(name);
    if (out) return out;
    const all = [];
    for (let l = input; l; l = l.below)
      for (const z of l.zones)
        if (z.name === name)
          for (let i = 0; i < z.starts.length; i++)
            all.push(z.owners ? [z.starts[i], z.ends[i], z.owners[i]] : [z.starts[i], z.ends[i]]);
    all.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    out = [];
    for (const z of all) if (!out.length || z[0] >= out[out.length - 1][1]) out.push(z);
    input.zoneCache.set(name, out);
    return out;
  }

  // First element whose key is at least v
  function firstFrom(list, key, v) {
    let a = 0,
      b = list.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (list[m][key] < v) a = m + 1;
      else b = m;
    }
    return a;
  }

  /* A "watch" returns the first position >= p where a pattern has a chance to match, or -1.
   * It avoids trying a rule at every position of the file. */
  const watchAt = pos => p => (p <= pos ? pos : -1);
  function watchList(list, key) {
    let i = 0;
    return p => {
      if (i >= list.length || list[i][key] < p || (i && list[i - 1][key] >= p)) i = firstFrom(list, key, p);
      return i < list.length ? list[i][key] : -1;
    };
  }
  // The same for the characters of a name. Some may be hidden: the rule will check that
  function watchNamed(input, id, dir) {
    const makers = input.makers(id);
    return p => {
      let best = -1;
      for (const m of makers) {
        const A = dir > 0 ? m.l.S : m.l.E,
          i = seek(m, A, p);
        if (i < m.n) {
          const q = A[m.r === null ? i : m.r[i]];
          if (best < 0 || q < best) best = q;
        }
      }
      return best;
    };
  }
  // Keeps the last answer: without it, looking for several bytes would read the same passage again at each step
  function watchOnce(seek) {
    let from = 1,
      to = 0;
    return p => {
      if (p >= from && (to < 0 || p <= to)) return to;
      from = p;
      return (to = seek(p));
    };
  }
  function watchAny(list) {
    if (list.some(w => !w)) return null;
    return list.length === 1
      ? list[0]
      : p => {
          let best = -1;
          for (const w of list) {
            const q = w(p);
            if (q >= 0 && (best < 0 || q < best)) best = q;
          }
          return best;
        };
  }

  /* A rule restricted to a group (rule.inside) reads each zone of this group as a separate file.
   * With rule.each, it reads the whole file, but once for each zone: <+Name> is then the one of that zone,
   * and the match stays linked to it. */
  function unknown(where, name, what = tr('character')) {
    const e = new PatternError(tr('{0}: no {1} “{2}” in the layers below', where, what, name));
    e.missing = name;
    return e;
  }

  /* Possible starts of a pattern, to rule out a rule without trying it: a list of sequences of byte sets.
   * A sequence shorter than DEPTH says that the pattern may stop there. When in doubt, too many are accepted, never too few.
   * They only hold for bytes that no character marks. */
  const DEPTH = 4,
    MAX_OPENINGS = 256;
  const ANY_BYTE = new Uint8Array(256).fill(1);
  const UNKNOWN = Array.from({ length: DEPTH + 1 }, (_, n) => new Array(n).fill(ANY_BYTE));
  function openings(node, isSimple, lowTable) {
    const join = (A, B) => {
      const out = [];
      for (const a of A)
        if (a.length === DEPTH) out.push(a);
        else
          for (const b of B) {
            out.push(a.concat(b).slice(0, DEPTH));
            if (out.length > MAX_OPENINGS) return UNKNOWN;
          }
      return out;
    };
    const of = n => {
      if (isSimple(n) || n.k === 'set') return [[lowTable(n)]];
      switch (n.k) {
        case 'any':
          return [[ANY_BYTE]];
        case 'start':
        case 'end':
        case 'at':
          return [[]];
        case 'cap':
          return of(n.body);
        case 'seq':
          return n.items.reduce((A, it) => (A.every(a => a.length === DEPTH) ? A : join(A, of(it))), [[]]);
        case 'alt': {
          const all = n.branches.flatMap(of);
          return all.length > MAX_OPENINGS ? UNKNOWN : all;
        }
        case 'rep': {
          const body = of(n.body),
            min = n.ref ? 0 : n.min,
            max = Math.min(n.ref ? DEPTH : n.max, Math.max(min, DEPTH)),
            out = [];
          for (let c = 0, A = [[]]; c <= max; c++) {
            if (c >= min || A.every(a => a.length === DEPTH)) out.push(...A);
            if (out.length > MAX_OPENINGS) return UNKNOWN;
            if (A.every(a => a.length === DEPTH)) break;
            A = join(A, body);
          }
          return out;
        }
      }
      return UNKNOWN; // <Name>, reference to a capture
    };
    return of(node);
  }

  function compileRule(rule, input, doc, knownNames, knownGroups = new Set(), tables = new Map()) {
    const raw = doc.raw,
      size = raw.length,
      trace = doc.trace || null; // trace: see "Decision tree"
    const at = p => input.at(p);
    if (rule.inside && !knownGroups.has(rule.inside)) throw unknown(tr('Applies'), rule.inside, tr('group'));
    // Current zone: its limits, then the same ones brought to whole symbols
    let zoneStart = 0,
      zoneEnd = size,
      lo = 0,
      hi = size;
    const each = !!(rule.each && rule.inside);
    const zones =
      rule.inside && !each
        ? zonesOf(input, rule.inside)
            .map(z => ({ lo: input.up(z[0]), hi: input.down(z[1]), a: z[0], b: z[1], z }))
            .filter(z => z.lo < z.hi)
        : null;
    let scope = null; // zone where <+Name> references are read
    let zone = 0;
    const findZone = pos => {
      // first zone that ends after pos
      if (zone < zones.length && zones[zone].hi > pos && (!zone || zones[zone - 1].hi <= pos)) return zone;
      let a = 0,
        b = zones.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (zones[m].hi <= pos) a = m + 1;
        else b = m;
      }
      return (zone = a);
    };
    function enterZone(pos) {
      const z = zones[findZone(pos)];
      if (!z || pos < z.lo) return false;
      lo = z.lo;
      hi = z.hi;
      zoneStart = z.a;
      zoneEnd = z.b;
      scope = z.z;
      return true;
    }
    const parts = {};
    const capNames = [];
    const label = { before: tr('Before'), content: tr('Spelling'), after: tr('After') };

    for (const key of ['before', 'content', 'after']) {
      const src = (rule[key] || '').trim();
      if (!src) {
        if (key === 'content') throw new PatternError(tr('Spelling: write at least one symbol'));
        continue;
      }
      let r;
      try {
        r = parse(rule[key], doc.mode);
      } catch (e) {
        if (e instanceof PatternError) {
          e.message =
            label[key] +
            (e.pos != null && !rule.expanded ? tr(' (character {0})', e.pos + 1) : '') +
            tr(': ') +
            e.message;
          e.field = key;
        }
        throw e;
      }
      for (const c of r.captures) {
        if (capNames.includes(c)) throw new PatternError(tr('The name “{0}” is used twice in the rule', c));
        capNames.push(c);
      }
      parts[key] = r.ast;
    }
    const checkSymbol = (ref, where) => {
      if (!knownNames.has(ref.symbol) && !knownGroups.has(ref.symbol)) throw unknown(where, ref.symbol);
    };
    for (const key of Object.keys(parts))
      walk(parts[key], node => {
        for (const ref of node.k === 'back' ? [node] : node.ref ? node.ref.refs : []) {
          if (ref.symbol) {
            checkSymbol(ref, label[key]);
            continue;
          }
          if (key === 'before') throw new PatternError(tr('Before: a capture cannot be read back in the left context'));
          if (!capNames.includes(ref.name))
            throw new PatternError(tr('{0}: the capture “{1}” does not exist', label[key], ref.name));
        }
        const list = node.k === 'name' ? [node] : node.names || [];
        for (const x of list)
          if (x.k === 'name' && !knownNames.has(x.name))
            if (!knownGroups.has(x.name)) throw unknown(label[key], x.name);
            else if (node.names)
              throw new PatternError(
                tr(
                  '{0}: “{1}” is a group. It is written outside the brackets: <{2}> | [ … ]',
                  label[key],
                  x.name,
                  x.name
                )
              );
      });

    const caps = new Int32Array(capNames.length * 2).fill(-1);
    const opened = new Int32Array(capNames.length);
    const symbols = new Map();
    // The character may have been absorbed by a group: go down to the layer where it is visible
    function symbolValue(ref) {
      if (trace) {
        if (ref.local && !(zones && zones.length === 1)) trace.give();
        trace.paused++;
        try {
          return symbolIn(ref);
        } finally {
          trace.paused--;
        }
      }
      return symbolIn(ref);
    }
    function symbolIn(ref) {
      const own = ref.local ? scope : null,
        key = ref.symbol + '.' + (ref.mod || '') + (ref.nth ? '[' + ref.nth + ']' : '') + (own ? '+' + own[0] : '');
      if (!symbols.has(key)) {
        let v;
        if (!own) v = findSymbol(ref, 0, size);
        // Absent from the zone: look for it in the one it is linked to
        else for (let z = own; z && v === undefined; z = z[2]) v = findSymbol(ref, z[0], z[1]);
        symbols.set(key, v !== undefined ? v : ref.mod === 'count' || ref.nth ? 0n : null);
      }
      return symbols.get(key);
    }
    function findSymbol(ref, a, b) {
      const count = ref.mod === 'count',
        id = idOf(ref.symbol);
      if (knownGroups.has(ref.symbol) && !knownNames.has(ref.symbol)) {
        const list = zonesOf(input, ref.symbol);
        let i = firstFrom(list, 0, a) + (ref.nth ? ref.nth - 1 : 0);
        if (!count)
          return i < list.length && list[i][1] <= b ? number(doc, list[i][0], list[i][1], ref.mod) : undefined;
        let found = 0;
        for (; i < list.length && list[i][1] <= b; i++) found++;
        return found ? BigInt(found) : undefined;
      }
      for (let l = input; l; l = l.below) {
        if (count) {
          const n = l.countIn(id, a, b);
          if (n) return BigInt(n);
        } else {
          let m = l.first(id, a, b);
          if (m && ref.nth) {
            for (let k = 1; m && k < ref.nth; k++) m = l.first(id, m.e, b);
            if (!m) return undefined;
          }
          if (m) return number(doc, m.s, m.e, ref.mod);
        }
        // Nothing more to find below the first layer that creates this name
        while (l && l.S.length === 0) l = l.below;
        if (!l) break;
      }
      return undefined;
    }
    // The ranges of map(…), read once and for all
    const charts = new Map();
    function symbolMap({ map }) {
      let v = charts.get(map);
      if (v) return v;
      if (trace) trace.paused++;
      try {
        const [from, size, to] = map.map(ref => {
          const n = Number(symbolIn({ symbol: ref.symbol, mod: 'count' })),
            list = [];
          if (knownGroups.has(ref.symbol) && !knownNames.has(ref.symbol))
            for (const z of zonesOf(input, ref.symbol)) list.push(number(input.doc, z[0], z[1], ref.mod));
          else
            for (let l = input; l && !list.length; l = l.below)
              for (
                let m = l.first(idOf(ref.symbol), 0, input.size);
                m && list.length < n;
                m = l.first(idOf(ref.symbol), m.e, input.size)
              )
                list.push(number(input.doc, m.s, m.e, ref.mod));
          return list.map(x => (x === null ? NaN : Number(x)));
        });
        const order = from
          .map((_, i) => i)
          .filter(i => size[i] > 0 && from[i] === from[i] && to[i] === to[i])
          .sort((a, b) => from[a] - from[b] || a - b);
        v = { from: order.map(i => from[i]), size: order.map(i => size[i]), to: order.map(i => to[i]) };
      } finally {
        if (trace) trace.paused--;
      }
      charts.set(map, v);
      return v;
    }
    const compute = expr =>
      expr.eval(x => {
        if (x.peek) return peekAt(input.doc, x);
        if (x.map) return symbolMap(x);
        if (x.symbol) return symbolValue(x);
        if (x.name === '*') return number(doc, from, end, x.mod);
        const c = capNames.indexOf(x.name);
        return caps[2 * c] < 0 ? null : number(doc, caps[2 * c], caps[2 * c + 1], x.mod);
      });
    /* The same calculation, keeping its results: the size of a field often depends on only one or two bytes
     * already read, and is requested millions of times. use puts the result in the wanted form. */
    function remember(expr, use, useN) {
      const exact = () => use(compute(expr)),
        quick = expr.eval.n;
      const read = x => {
        if (x.peek) return peekN(input.doc, x);
        if (x.map) return symbolMap(x);
        if (x.symbol) {
          const v = symbolValue(x);
          return v === null ? NaN : small(Number(v));
        }
        if (x.name === '*') return numberN(doc, from, end, x.mod || 'le');
        const c = capNames.indexOf(x.name);
        return caps[2 * c] < 0 ? NaN : numberN(doc, caps[2 * c], caps[2 * c + 1], x.mod || 'le');
      };
      const plain =
        !quick || trace
          ? exact
          : () => {
              wide = false;
              const v = quick(read);
              return wide ? exact() : useN(v);
            };
      if (trace) return () => trace.calc(expr, use, caps, capNames, plain);
      if (!expr.refs.length || expr.refs.some(r => r.symbol || r.name === '*' || r.mod === 'pos' || r.mod === 'end'))
        return plain;
      const list = [...new Set(expr.refs.map(r => capNames.indexOf(r.name)))];
      if (list.length > 3 || list.includes(-1)) return plain;
      const known = new Map();
      return () => {
        let key = 0,
          room = 4; // at most 4 bytes in all
        for (const c of list) {
          const a = caps[2 * c],
            b = a < 0 ? a : caps[2 * c + 1];
          if ((room -= b - a) < 0) return plain();
          key = key * 8 + (a < 0 ? 7 : b - a);
          for (let i = a; i < b; i++) {
            if (raw[i] > 255) return plain();
            key = key * 256 + raw[i];
          }
        }
        let v = known.get(key);
        if (v === undefined) {
          v = plain();
          if (known.size < 65536) known.set(key, v);
        }
        return v;
      };
    }
    let steps = 0;
    const tick = c => {
      if ((steps += c) > BUDGET) throw TOO_COSTLY;
    };

    // In a pattern, <Group> matches a whole zone: from its first to its last symbol
    const isGroup = node => node.k === 'name' && !knownNames.has(node.name) && knownGroups.has(node.name);
    const spans = new Map();
    function groupSpans(name) {
      if (!spans.has(name)) {
        const s = { ends: new Map(), starts: new Map(), list: [] };
        for (const [a, b] of zonesOf(input, name))
          if (a < b && input.up(a) === a && input.up(b) === b) {
            s.ends.set(a, b);
            s.starts.set(b, a);
            s.list.push([a, b]);
          }
        spans.set(name, s);
      }
      return spans.get(name);
    }

    const sameBytes = (p, c) => {
      for (let j = 0; j < c.length; j++) if (raw[p + j] !== c[j]) return false;
      return true;
    };

    // Tests the symbol that starts at p, m being the marked character found there, or null.
    // Returns null if the node is not a single symbol.
    function tester(node) {
      if (isGroup(node)) return null;
      if (trace) {
        if (node.k === 'any') return () => true;
        const plain = testerOf(node);
        if (plain === null) return null;
        const low = isSimple(node) || node.k === 'set' ? trace.set(lowTable(node)) : null;
        return (p, m) => {
          if (m !== null || low === null) {
            trace.near(p);
            return plain(p, m);
          }
          return trace.test(p, low);
        };
      }
      return testerOf(node);
    }
    function testerOf(node) {
      switch (node.k) {
        case 'any':
          return () => true;
        case 'val': {
          const v = node.v;
          return (p, m) => m === null && raw[p] === v;
        }
        case 'bits': {
          const k = node.mask,
            b = node.bits;
          return (p, m) => m === null && raw[p] < 256 && (raw[p] & k) === b;
        }
        case 'anyname':
          return (p, m) => m !== null;
        case 'name': {
          const id = idOf(node.name),
            c = node.content;
          if (!c) return (p, m) => m !== null && m.t === id;
          return (p, m) => m !== null && m.t === id && m.e - p === c.length && sameBytes(p, c);
        }
        case 'set': {
          const low = new Uint8Array(256),
            high = [];
          for (const [a, b] of node.ranges) {
            for (let v = a; v <= b && v < 256; v++) low[v] = 1;
            if (b > 255) high.push([a, b]);
          }
          const tests = node.names.map(tester),
            neg = node.neg;
          return (p, m) => {
            let ok = false;
            if (m === null) {
              const t = raw[p];
              ok = t < 256 ? low[t] === 1 : high.some(r => t >= r[0] && t <= r[1]);
            } else
              for (const f of tests)
                if (f(p, m)) {
                  ok = true;
                  break;
                }
            return ok !== neg;
          };
        }
      }
      return null;
    }

    // Single symbol that only accepts raw symbols
    const isSimple = n => n.k === 'val' || n.k === 'bits' || (n.k === 'set' && !n.neg && !n.names.length);
    // Bytes accepted by a single symbol
    function lowTable(node) {
      const low = new Uint8Array(256);
      for (let v = 0; v < 256; v++)
        low[v] =
          node.k === 'val'
            ? v === node.v
            : node.k === 'bits'
              ? (v & node.mask) === node.bits
              : node.ranges.some(r => v >= r[0] && v <= r[1]) !== node.neg;
      return low;
    }

    // Watch of a single symbol. dir < 0: the end of the symbol is watched.
    function watch(node, test, dir) {
      if (node.k === 'any') return null;
      if (node.k === 'name') return watchNamed(input, idOf(node.name), dir);
      const d = dir > 0 ? 0 : 1;
      if (node.k === 'val')
        return watchOnce(p => {
          for (let q = raw.indexOf(node.v, Math.max(0, p - d)); q >= 0; q = raw.indexOf(node.v, q)) {
            const m = at(q);
            if (m === null) return q + d;
            q = m.e;
          }
          return -1;
        });
      const low = node.k === 'anyname' ? null : lowTable(node);
      const bytes = doc.mode === 'bytes';
      // Only <>, a negated set or one containing <Name> accept a marked character
      const special = node.k === 'anyname' || (node.k === 'set' && (node.neg || node.names.length > 0));
      return watchOnce(p => {
        let q = d && p > 0 ? input.down(p - 1) : p;
        while (q < size) {
          const g = input.page(q >> SHIFT),
            i = g === null ? 0 : indexIn(g, q),
            m = g !== null && i < g.n ? g.S[i] : size;
          if (m <= q) {
            const e = g.E[i];
            if (m === q && special && test(q, input.mark(g, i))) return d ? e : q;
            q = e;
            continue;
          }
          const stop = Math.min(size, (q | MASK) + 1, m);
          if (low === null) q = stop;
          else if (bytes) {
            while (q < stop && low[raw[q]] === 0) q++;
            if (q < stop) return q + d;
          } else {
            while (q < stop && !test(q, null)) q++;
            if (q < stop) return q + d;
          }
        }
        return -1;
      });
    }

    // Watch of a sequence of fixed values: the rarest of them is searched
    function watchText(values) {
      let k = -1;
      return watchOnce(p => {
        if (k < 0) {
          const freq = doc.freq || (doc.freq = countValues(raw));
          k = 0;
          values.forEach((v, i) => {
            if (freq[v & 0xffff] < freq[values[k] & 0xffff]) k = i;
          });
        }
        for (let q = raw.indexOf(values[k], p + k); q >= 0; q = raw.indexOf(values[k], q + 1))
          if (sameBytes(q - k, values)) return q - k;
        return -1;
      });
    }

    // Watch of a sequence of single symbols: the rarest <Name> is watched, then we step back to the start
    const bare = node => {
      while (node.k === 'cap') node = node.body;
      return node;
    };
    function watchRarest(list) {
      const items = list.map(bare);
      const seen = it => (it.k === 'name' && !isGroup(it) ? input.tally.get(idOf(it.name)) || 0 : size >> 5);
      let k = 0;
      for (let i = 1; i < items.length && tester(items[i - 1]); i++)
        if (items[i].k === 'name' && !isGroup(items[i]) && seen(items[i]) * 2 < seen(items[k])) k = i;
      if (!k) return null;
      const w = watchNamed(input, idOf(items[k].name), 1);
      return watchOnce(p => {
        p = input.up(p);
        for (let q = w(input.advance(p, k, size)); q >= 0; q = w(q + 1)) {
          if (input.up(q) !== q) continue;
          const start = input.back(q, k, 0);
          if (input.moved === k && start >= p) return start;
        }
        return -1;
      });
    }

    // Watch of several bytes in a row, each taken from a set: they are all checked at once
    function watchBytes(list) {
      if (doc.mode !== 'bytes') return null;
      const lows = [];
      for (const it of list) {
        const n = bare(it);
        if (!isSimple(n) || lows.length === 4) break;
        lows.push(lowTable(n));
      }
      const k = lows.length,
        [a, b, c, d] = lows;
      if (k < 2) return null;
      return watchOnce(p => {
        for (const last = size - k; p <= last; p++)
          if (
            a[raw[p]] === 1 &&
            b[raw[p + 1]] === 1 &&
            (k < 3 || c[raw[p + 2]] === 1) &&
            (k < 4 || d[raw[p + 3]] === 1)
          )
            return p;
        return -1;
      });
    }

    // Compiles with a continuation: f(p) says whether the rest of the pattern matches from position p.
    // f.watch, if it exists, is its watch.
    const withWatch = (f, w) => {
      f.watch = w || null;
      return f;
    };

    function comp(node, dir, next) {
      const f = compNode(node, dir, next);
      // The ground of the tree touches neither the start nor the end of the zone
      if (trace && (node.k === 'start' || node.k === 'end'))
        return withWatch(p => {
          trace.near(p);
          return false;
        }, f.watch);
      // A precise position or a whole group cannot be guessed from the bytes
      if (trace && (node.k === 'at' || isGroup(node))) return withWatch(() => trace.give(), f.watch);
      return f;
    }
    function compNode(node, dir, next) {
      const test = tester(node);
      if (test)
        return withWatch(
          dir > 0
            ? p => {
                tick(1);
                if (trace) trace.near(p);
                if (p >= hi) return false;
                const m = at(p);
                return test(p, m) && next(m === null ? p + 1 : m.e);
              }
            : p => {
                tick(1);
                if (trace) trace.near(p - 1);
                if (p <= lo) return false;
                const m = at(p - 1),
                  s = m === null ? p - 1 : m.s;
                return test(s, m) && next(s);
              },
          watch(node, test, dir)
        );
      switch (node.k) {
        case 'name': {
          const s = groupSpans(node.name),
            c = node.content;
          const same = (a, b) => !c || (b - a === c.length && sameBytes(a, c));
          return withWatch(
            dir > 0
              ? p => {
                  tick(1);
                  const q = s.ends.get(p);
                  return q !== undefined && q <= hi && same(p, q) && next(q);
                }
              : p => {
                  tick(1);
                  const q = s.starts.get(p);
                  return q !== undefined && q >= lo && same(q, p) && next(q);
                },
            watchList(s.list, dir > 0 ? 0 : 1)
          );
        }
        case 'start':
          return withWatch(p => p === lo && p === zoneStart && next(p), zones ? watchList(zones, 'a') : watchAt(0));
        case 'end':
          return withWatch(p => p === hi && p === zoneEnd && next(p), zones ? watchList(zones, 'b') : watchAt(size));
        case 'at': {
          const place = () => {
            if (!node.ref) return node.pos;
            const v = compute(node.ref);
            return v === null || v < 0n || v > BigInt(size) ? -1 : Number(v);
          };
          const own = node.ref && node.ref.refs.some(r => r.name);
          if (each && !own) {
            // The position changes with the zone being read, and is known without going through the file
            let of = null,
              target = -1;
            const aim = () => {
              if (of !== scope) {
                of = scope;
                target = place();
                if (target >= 0 && node.rel) target += scope[0];
              }
              return target;
            };
            return withWatch(
              p => p === aim() && next(p),
              p => (p <= aim() ? target : -1)
            );
          }
          if (own || (node.ref && node.ref.refs.some(r => r.local)))
            return withWatch(
              p => compute(node.ref) === BigInt(p - (node.rel ? (each ? scope[0] : zoneStart) : 0)) && next(p)
            );
          const pos = place();
          return withWatch(
            p => p - (node.rel ? zoneStart : 0) === pos && next(p),
            pos < 0
              ? () => -1
              : node.rel && zones
                ? watchList(
                    zones.map(z => [z.a + pos]),
                    0
                  )
                : watchAt(pos)
          );
        }
        case 'seq': {
          const items = node.items.flatMap(function flat(it) {
            return it.k === 'seq' ? it.items.flatMap(flat) : [it];
          });
          const f = (dir > 0 ? items.slice().reverse() : items).reduce((k, it) => comp(it, dir, k), next);
          let k = 0;
          while (k < items.length && items[k].k === 'val') k++;
          if (dir > 0 && k > 1) return withWatch(p => f(p), watchText(items.slice(0, k).map(it => it.v)));
          const rare = dir > 0 ? watchRarest(items) || watchBytes(items) : null;
          return rare ? withWatch(p => f(p), rare) : f;
        }
        case 'alt': {
          const fs = node.branches.map(b => comp(b, dir, next));
          return withWatch(
            p => {
              for (const f of fs) if (f(p)) return true;
              return false;
            },
            watchAny(fs.map(f => f.watch))
          );
        }
        case 'cap': {
          const c = capNames.indexOf(node.name);
          const body = comp(
            node.body,
            dir,
            withWatch(q => {
              const a = caps[2 * c],
                b = caps[2 * c + 1],
                from = opened[c];
              caps[2 * c] = Math.min(from, q);
              caps[2 * c + 1] = Math.max(from, q);
              if (next(q)) return true;
              caps[2 * c] = a;
              caps[2 * c + 1] = b;
              opened[c] = from;
              return false;
            }, next.watch)
          );
          return withWatch(p => {
            const old = opened[c];
            opened[c] = p;
            const r = body(p);
            opened[c] = old;
            return r;
          }, body.watch);
        }
        case 'back': {
          const c = capNames.indexOf(node.name);
          return withWatch(p => {
            const a = caps[2 * c],
              b = caps[2 * c + 1];
            if (trace) trace.near(p + b - a);
            if (a < 0 || p + b - a > hi) return false;
            tick(b - a + 1);
            // Same symbols, and same content
            for (let q = a, d = p - a; q < b;) {
              const m = at(q),
                k = at(q + d);
              if (m === null ? k !== null : k === null || k.t !== m.t || k.s !== q + d || k.e - k.s !== m.e - m.s)
                return false;
              const e = m === null ? q + 1 : m.e;
              for (; q < e; q++) if (trace ? !trace.same(q, q + d) : raw[q] !== raw[q + d]) return false;
            }
            return next(p + b - a);
          });
        }
        case 'rep':
          return repeat(node, dir, next);
      }
      throw new Error(tr('Unknown node: {0}', node.k));
    }

    function repeat(node, dir, next) {
      let { min, max } = node;
      const { lazy, ref } = node;
      const times =
        ref &&
        remember(
          ref,
          v => (v === null || v < 0n || v > BigInt(size) ? -1 : Number(v)),
          v => (v >= 0 && v <= size ? v : -1)
        );
      const bounds =
        ref &&
        (() => {
          const n = times();
          if (n < 0) return false;
          min = max = n;
          return true;
        });
      const one = tester(node.body);
      if (one) {
        const all = node.body.k === 'any',
          first = all ? null : watch(node.body, one, dir),
          next2 = next.watch;
        const w = min > 0 && !ref ? first : first && next2 ? watchAny([first, next2]) : null;
        // One more step in the repetition, or -1
        const step =
          dir > 0
            ? p => {
                if (trace) trace.near(p);
                if (p >= hi) return -1;
                const m = at(p);
                return all || one(p, m) ? (m === null ? p + 1 : m.e) : -1;
              }
            : p => {
                if (trace) trace.near(p - 1);
                if (p <= lo) return -1;
                const m = at(p - 1),
                  s = m === null ? p - 1 : m.s;
                return all || one(s, m) ? s : -1;
              };
        return withWatch(i => {
          if (bounds && !bounds()) return false;
          const least = min,
            most = max;
          let p = i;
          if (all) {
            p = dir > 0 ? input.advance(i, least, hi) : input.back(i, least, lo);
            tick(1 + (input.work >> 8));
            if (trace) trace.near(p);
            if (input.moved < least) return false;
          } else
            for (let c = 0; c < least; c++) {
              tick(1);
              if ((p = step(p)) < 0) return false;
            }
          if (most === least) return next(p);
          if (lazy) {
            // "Until": jump straight to the places where the rest of the pattern may match
            if (all && dir > 0 && most === Infinity && next2) {
              if (trace) trace.give();
              for (let q = next2(p); q >= 0 && q <= hi; q = next2(q + 1)) {
                tick(1);
                if (input.up(q) === q && next(q)) return true;
              }
              return false;
            }
            for (let c = least; ; c++) {
              if (next(p)) return true;
              if (c >= most) return false;
              tick(1);
              if ((p = step(p)) < 0) return false;
            }
          }
          const from = p;
          if (all)
            p =
              most === Infinity
                ? dir > 0
                  ? hi
                  : lo
                : dir > 0
                  ? input.advance(p, most - least, hi)
                  : input.back(p, most - least, lo);
          else
            for (let c = least; c < most; c++) {
              const q = step(p);
              if (q < 0) break;
              tick(1);
              p = q;
            }
          while (true) {
            tick(1);
            if (next(p)) return true;
            if (p === from) return false;
            const m = at(dir > 0 ? p - 1 : p);
            p = dir > 0 ? (m === null ? p - 1 : m.s) : m === null ? p + 1 : m.e;
          }
        }, w);
      }
      // A repetition of several known bytes, such as ([20-7E] 00){4,}: always the same width, so a plain loop.
      // In the general case, each turn would pile up on the previous one, and a long text would overflow
      const unit =
        node.body.k === 'seq' &&
        dir > 0 &&
        !lazy &&
        !trace &&
        doc.mode === 'bytes' &&
        node.body.items.length > 1 &&
        node.body.items.every(isSimple)
          ? node.body.items.map(lowTable)
          : null;
      if (unit !== null) {
        const wide = unit.length,
          w = comp(node.body, dir, yes).watch;
        return withWatch(
          i => {
            if (bounds && !bounds()) return false;
            let p = i,
              c = 0;
            turns: for (; c < max && p + wide <= hi; c++, p += wide) {
              tick(1);
              for (let j = 0; j < wide; j++) if (unit[j][raw[p + j]] !== 1 || at(p + j) !== null) break turns;
            }
            for (; c >= min; c--, p -= wide) {
              tick(1);
              if (next(p)) return true;
            }
            return false;
          },
          min > 0 && !ref ? w : w && next.watch ? watchAny([w, next.watch]) : null
        );
      }
      let count = 0,
        last = -1;
      const body = comp(
        node.body,
        dir,
        withWatch(q => (q === last ? next(q) : enter(q, count + 1)))
      );
      const again = (p, c) => {
        const sc = count,
          sl = last;
        count = c;
        last = p;
        const r = body(p);
        count = sc;
        last = sl;
        return r;
      };
      function enter(p, c) {
        tick(1);
        if (bounds && !bounds()) return false;
        const least = min,
          most = max;
        if (c < least) return again(p, c);
        if (lazy) return next(p) || (c < most && again(p, c));
        return (c < most && again(p, c)) || next(p);
      }
      return withWatch(
        p => enter(p, 0),
        min > 0 && !ref ? body.watch : body.watch && next.watch ? watchAny([body.watch, next.watch]) : null
      );
    }

    const yes = () => true;
    let from = 0,
      end = -1;
    // The condition is checked last, when the match and the named pieces are known
    let allowed = yes,
      never = null,
      soon = null;
    if ((rule.condition || '').trim()) {
      let expr;
      try {
        expr = parseExpr(rule.condition);
      } catch (e) {
        e.message = tr('Condition') + ', ' + e.message;
        throw e;
      }
      for (const r of expr.refs) {
        if (r.symbol) checkSymbol(r, tr('Condition'));
        else if (r.name !== '*' && !capNames.includes(r.name))
          throw new PatternError(
            tr('Condition: the capture “{0}” does not exist. For a character, write <{1}>', r.name, r.name)
          );
      }
      allowed = remember(expr, isTrue, yesN);
      // What only concerns the place, in a chain of "and", is known before any attempt
      if (!trace)
        for (const part of andParts(rule.condition)) {
          let own;
          try {
            own = parseExpr(part);
          } catch (e) {
            continue;
          }
          if (own.refs.length && !own.peeks && own.refs.every(r => r.name === '*' && r.mod === 'pos')) {
            const ok = remember(own, isTrue, yesN),
              before = soon;
            soon = before ? () => before() && ok() : ok;
          }
        }
      if (expr.refs.every(r => r.symbol && !r.local)) {
        let known;
        never = () => (known === undefined ? (known = !allowed()) : known);
      }
    }
    const notBefore = parts.before && rule.beforeNot ? comp(parts.before, -1, yes) : null;
    const notAfter = parts.after && rule.afterNot ? comp(parts.after, 1, yes) : null;
    const after = parts.after && !rule.afterNot ? comp(parts.after, 1, allowed) : allowed;
    const content = comp(
      parts.content,
      1,
      withWatch(p => {
        if (p === from || (notAfter && notAfter(p))) return false;
        end = p;
        return after(p);
      }, after.watch)
    );
    const whole = parts.before && !rule.beforeNot ? comp(parts.before, -1, () => content(from)) : content;
    const watches = [...new Set([content.watch, whole.watch])].filter(Boolean);
    if (zones)
      watches.push(p => {
        const z = zones[findZone(p)];
        return z ? Math.max(p, z.lo) : -1;
      });

    // Rule applied once per zone: its matches, sorted, each with its zone
    let links = null;
    const linkAt = pos => {
      const i = firstFrom(links, 's', pos);
      return i < links.length && links[i].s === pos ? links[i] : null;
    };
    function search(p) {
      if (never && never()) return -1;
      while (p < size) {
        let q = input.up(p);
        for (const w of watches) {
          q = w(q);
          if (q < 0) return -1;
        }
        if (q >= size) return -1;
        if (q === p && input.up(q) === q) return q;
        p = q;
      }
      return -1;
    }

    const self = {
      each,
      rule,
      input,
      name: rule.name,
      id: rule.name ? idOf(rule.name) : -1,
      capNames,
      caps,
      symbolValue,
      symbolMap,
      exhausted: 0,
      flooded: false,
      // Returns the end of the sequence matched from pos, or -1
      match(pos) {
        if (zones && !enterZone(pos)) return -1;
        if (links) {
          const k = linkAt(pos);
          if (!k) return -1;
          scope = k.zone;
        }
        if (never && never()) return -1;
        steps = 0;
        from = pos;
        end = -1;
        if (soon !== null && !soon()) return -1;
        if (capNames.length) caps.fill(-1);
        try {
          if (notBefore && notBefore(pos)) return -1;
          return whole(pos) ? end : -1;
        } catch (e) {
          if (e !== TOO_COSTLY && !(e instanceof RangeError)) throw e;
          self.exhausted++;
          return -1;
        }
      },
      // First position >= p worth trying, or -1
      next(p) {
        if (!links) return search(p);
        const i = firstFrom(links, 's', p);
        return i < links.length ? links[i].s : -1;
      },
      // To be called before next and match. Returns false if the calculation was interrupted
      async prepare(opts) {
        if (!each || links) return true;
        const found = [],
          list = zonesOf(input, rule.inside);
        let clock = Date.now(),
          loops = 0;
        for (let i = 0; i < list.length && !self.dead; i++) {
          scope = list[i];
          for (let p = search(0); ; p = search(p + 1)) {
            if ((++loops & 127) === 0 && Date.now() - clock > SLICE) {
              if (opts.progress) opts.progress(i / list.length);
              await pause();
              if (opts.cancelled && opts.cancelled()) return false;
              clock = Date.now();
            }
            if (p < 0 || self.dead) break;
            const e = self.match(p);
            if (e >= 0) {
              found.push({ s: p, e, zone: scope });
              break;
            }
          }
        }
        found.sort((a, b) => a.s - b.s);
        let end = 0;
        links = found.filter(f => f.s >= end && (end = f.e));
        return true;
      },
      zoneAt: pos => {
        const k = links && linkAt(pos);
        return k ? k.zone : null;
      },
      get dead() {
        return self.exhausted >= MAX_EXHAUSTED;
      }
    };
    // A rule that only says "one byte among these" needs no attempts: the file is swept.
    // sweep(p, S, E, most) adds the matches found and returns the position where to resume, or -1.
    const lone = parts.content;
    if (isSimple(lone) && doc.mode === 'bytes' && !parts.before && !parts.after && !each && allowed === yes) {
      const low = lowTable(lone);
      self.sweep = (p, S, E, most) => {
        for (const stopAt = p + (1 << 20); p < size && S.n < most;) {
          let end = size;
          if (zones) {
            const z = zones[findZone(p)];
            if (!z) return -1;
            if (p < z.lo) p = z.lo;
            end = z.hi;
          }
          const v = input.page(p >> SHIFT),
            last = Math.min(end, (p | MASK) + 1);
          for (let i = v === null ? 0 : indexIn(v, p); p < last;) {
            const marked = v !== null && i < v.n,
              stop = marked ? Math.min(last, v.S[i]) : last;
            for (; p < stop; p++)
              if (low[raw[p]] === 1) {
                S.push(p);
                E.push(p + 1);
              }
            if (p < last && marked) p = v.E[i++];
          }
          if (p >= stopAt) return p < size ? p : -1;
        }
        return p < size ? p : -1;
      };
    }
    // To read in sequence: where a reading may start, whether the rule holds at p, and its possible starts
    self.starts = () => (each ? links.map(l => l.s) : zones ? zones.map(z => z.lo) : [0]);
    self.covers = p => {
      if (each) return false;
      if (!zones) return true;
      const z = zones[findZone(p)];
      return !!z && z.lo <= p;
    };
    self.openings =
      doc.mode === 'bytes'
        ? openings(
            parts.after && !rule.afterNot ? { k: 'seq', items: [parts.content, parts.after] } : parts.content,
            isSimple,
            lowTable
          )
        : null;
    // Same rule, with each of its reads observed; and what changes for it from one place to another
    self.observe = d => compileRule(rule, input, d, knownNames, knownGroups, tables);
    self.zones = zones;
    self.known = { names: knownNames, groups: knownGroups };
    self.template = parseTemplate(rule.output || '', capNames, ref => checkSymbol(ref, tr('Translation')), tables);
    // What the symbol does, when it is run
    self.action = rule.group
      ? null
      : parseTemplate(rule.action || '', capNames, ref => checkSymbol(ref, tr('Action')), tables, tr('Action'));
    // The same for orders written elsewhere, about each symbol of this rule
    self.orders = text =>
      parseTemplate(text, capNames, ref => checkSymbol(ref, tr('Before the start')), tables, tr('Before the start'));
    // A rule can name a place: the one it calculates, from what it matched
    self.naming = null;
    if ((rule.place || '').trim() && !rule.group) {
      const where = tr('Name a place');
      let at;
      try {
        at = parseExpr(rule.place);
      } catch (e) {
        e.message = where + ', ' + e.message;
        throw e;
      }
      for (const r of at.refs) {
        if (r.symbol) checkSymbol(r, where);
        else if (r.name !== '*' && !capNames.includes(r.name))
          throw new PatternError(tr('{0}: the capture “{1}” does not exist', where, r.name));
        else r.cap = r.name === '*' ? -1 : capNames.indexOf(r.name);
      }
      if (!(rule.placeName || '').trim()) throw new PatternError(tr('{0}: also write the name to give it', where));
      self.naming = {
        at,
        name: parseTemplate(rule.placeName, capNames, ref => checkSymbol(ref, where), tables, where)
      };
    }
    return self;
  }

  /* ---------- Translation ---------- */

  const MODS = ['hex', 'le', 'be', 'sle', 'sbe', 'txt', 'pos', 'end'];

  // Seconds elapsed since January 1, 1970, in universal time
  function dateText(v) {
    const limit = 8640000000000n;
    if (v > limit || v < -limit) return '?';
    return new Date(Number(v) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
  }

  function parseTemplate(src, capNames, checkSymbol, tables, where = tr('Translation')) {
    if (!src) return null;
    const out = [];
    const re = /\\([nt\\{}#])|\{([^{}]*)\}|([^\\{}]+|[\s\S])/g;
    for (let m; (m = re.exec(src));) {
      if (m[1]) out.push({ n: '\n', t: '\t' }[m[1]] || m[1]);
      else if (m[2] !== undefined) {
        const index = name => {
          if (name !== '*' && !capNames.includes(name))
            throw new PatternError(tr('{0}: the capture “{1}” does not exist', where, name));
          return name === '*' ? -1 : capNames.indexOf(name);
        };
        const simple = /^(\*|[\p{L}_][\p{L}\p{N}_]*)(?:\.([\p{L}\p{N}]+))?$/u.exec(m[2].trim());
        if (simple) {
          const [, name] = simple,
            mod = plain(simple[2]);
          if (mod !== undefined && !MODS.includes(mod))
            throw new PatternError(
              tr('{0}: unknown form “.{1}”. Possible: {2}', where, mod, MODS.map(term).join(', '))
            );
          out.push({ cap: index(name), mod });
          continue;
        }
        const look = /^\s*([\p{L}_][\p{L}\p{N}_]*)\[(.*)\]\s*(?::\s*(drapeaux|flags)\s*)?$/u.exec(m[2]);
        if (look && !tables.has(look[1])) throw new PatternError(tr('{0}: no table “{1}”', where, look[1]));
        const [body, format, extra] = look ? [look[2]] : m[2].split(':');
        const f =
          format === undefined
            ? ['', 'dec', '']
            : /^\s*(?:(hex|dec)(\d{0,2})|(date)|(lieu|place|fonction|function|appel|call|saut|jump|si|if)|(texte|text)(16)?(?:\s*,(.+))?|(signe|sign))\s*$/.exec(
                format
              );
        if (!f || extra !== undefined)
          throw new PatternError(
            tr(
              '{0}: after “:”, write hex, dec, sign, date, place, function, call, jump, if, text, or hex8 for eight digits',
              where
            )
          );
        let expr;
        try {
          expr = parseExpr(body);
        } catch (e) {
          e.message = where + ', ' + e.message;
          throw e;
        }
        let count = null;
        if (f[7])
          try {
            count = parseExpr(f[7]);
          } catch (e) {
            e.message = where + ', ' + e.message;
            throw e;
          }
        for (const r of count ? expr.refs.concat(count.refs) : expr.refs)
          if (r.symbol) checkSymbol(r);
          else r.cap = index(r.name);
        out.push({
          expr,
          tables: look && tables,
          tableName: look && look[1],
          flags: !!look && !!look[3],
          text: f[5] ? (f[6] ? 2 : 1) : 0,
          count,
          base: f[1] === 'hex' ? 16 : 10,
          digits: +(f[2] || 0),
          date: !!f[3],
          place: f[4] ? LINKS[f[4]] : '',
          sign: !!f[8]
        });
      } else out.push(m[3]);
    }
    return out;
  }

  const hex2 = v => v.toString(16).toUpperCase().padStart(2, '0');
  function rawText(doc, a, b) {
    let s = '';
    for (let i = a; i < b; i++) {
      const v = doc.raw[i];
      s += doc.mode === 'text' || (v > 31 && v < 127) ? String.fromCodePoint(v) : '\\x' + hex2(v);
    }
    return s;
  }
  function rawHex(doc, a, b) {
    const s = [];
    for (let i = a; i < b; i++) s.push(hex2(doc.raw[i]));
    return s.join(' ');
  }

  /* The text that starts at v, up to a null symbol or, in characters, up to the end of the line.
   * width: bytes per character, 1 for UTF-8 and 2 for UTF-16. count: length, if known. */
  function textAt({ raw, mode }, v, width, count) {
    if (v < 0n || v >= BigInt(raw.length)) return '';
    const from = Number(v),
      most = Math.min(raw.length, from + (count >= 0 ? Math.min(count, 400) : 400) * width);
    let to = from,
      s = '';
    if (mode === 'text') {
      while (to < most && raw[to] > 13) s += String.fromCodePoint(raw[to++]);
      return s;
    }
    while (to + width <= most && (raw[to] !== 0 || (width === 2 && raw[to + 1] !== 0))) to += width;
    s = new TextDecoder(width === 2 ? 'utf-16le' : 'utf-8').decode(Uint8Array.from(raw.subarray(from, to)));
    return s.replace(/[\x00-\x1F\x7F\uE000-\uE007]/g, ' ');
  }
  // The bits of v, told one by one by a table: "0x20 = code". Those it does not know stay in hexadecimal
  function flagText(table, v) {
    const out = [];
    let rest = v;
    for (const [k, name] of table.map)
      if (k > 0n && (v & k) === k) {
        out.push(name);
        rest &= ~k;
      }
    if (rest !== 0n && v > 0n) out.push('0x' + rest.toString(16).toUpperCase());
    return out.length
      ? out.join(', ')
      : table.map.has(0n)
        ? table.map.get(0n)
        : table.other !== null
          ? table.other
          : '0';
  }

  // Where the symbol at p comes from: the rule that created it, what it read, its named pieces.
  // Returns null for a raw symbol.
  function describe(doc, layer, p) {
    const m = layer.at(p);
    return m === null ? null : explain(doc, m);
  }
  function explain(doc, m, template = m.c.template) {
    const c = m.c;
    c.match(m.s);
    const caps = Array.from(c.caps);
    const raw = cap => (cap < 0 ? [m.s, m.e] : caps[2 * cap] < 0 ? null : [caps[2 * cap], caps[2 * cap + 1]]);
    // Calculated right away: <+Name> depends on the group where the rule was just replayed
    const read = r => {
      if (r.peek) return peekAt(doc, r);
      if (r.map) return c.symbolMap(r);
      if (r.symbol) return c.symbolValue(r);
      const s = raw(r.cap);
      return s && number(doc, s[0], s[1], r.mod);
    };
    const values = (template || []).map(part => (part.expr ? part.expr.eval(read) : null));
    const counts = (template || []).map(part => (part.count ? part.count.eval(read) : null));
    return {
      c,
      kids: c.input,
      template,
      start: m.s,
      end: m.e,
      values,
      counts,
      raw,
      inner: cap => {
        const s = raw(cap);
        return s ? translate(doc, c.input, s[0], s[1]) : '';
      }
    };
  }

  function render(doc, node) {
    const c = node.c;
    let s = '';
    if (!node.template) s = '<' + c.name + '>';
    else
      node.template.forEach((part, k) => {
        if (typeof part === 'string') {
          s += part;
          return;
        }
        if (part.expr) {
          const v = node.values[k];
          // A value missing from a table stays visible, to show what to add
          if (part.flags && v !== null) s += flagText(part.tables.get(part.tableName), v);
          else if (part.tables && v !== null) {
            const t = part.tables.get(part.tableName);
            s += t && t.map.has(v) ? t.map.get(v) : t && t.other !== null ? t.other : part.tableName + '[' + v + ']';
          }
          // A position: it carries the name the person gave to this place, and leads to it
          else if (part.place) s += v === null ? '' : placeText(doc, v, part.place);
          else if (part.text)
            s +=
              v === null
                ? ''
                : part.count && node.counts[k] === null
                  ? ''
                  : textAt(doc, v, part.text, part.count ? Number(node.counts[k]) : -1);
          else if (v === null) s += '?';
          else if (part.date) s += dateText(v);
          else if (part.sign) s += v === 0n ? '' : v < 0n ? ' - ' + -v : ' + ' + v;
          else
            s += (v < 0n ? '-' : '') + (v < 0n ? -v : v).toString(part.base).toUpperCase().padStart(part.digits, '0');
          return;
        }
        const span = node.raw(part.cap);
        if (!span) return;
        const [ra, rb] = span;
        if (!part.mod) s += node.inner(part.cap);
        else if (part.mod === 'hex') s += rawHex(doc, ra, rb);
        else if (part.mod === 'txt') s += rawText(doc, ra, rb);
        else if (part.mod === 'pos') s += ra.toString(16).toUpperCase();
        else if (part.mod === 'end') s += rb.toString(16).toUpperCase();
        else {
          const v = number(doc, ra, rb, part.mod);
          s += v === null ? '?' : v;
        }
      });
    return s + (c.rule.breakAfter ? '\n' : '');
  }

  // A table without anything for this value
  const lacks = (p, v) => {
    const t = p.tables.get(p.tableName);
    return v !== null && !!t && !t.map.has(v) && t.other === null;
  };
  /* The action of the symbol m, with what it matched: a text for the memory. Positions are plain numbers, in hexadecimal,
   * and {n} is one too if n only holds raw bytes: their digits in hexadecimal would be read as something else.
   * Returns null if its rule has no action, or if a table it uses says nothing about this value. */
  function actionText(doc, m, action = m.c.action) {
    if (!action) return null;
    const node = explain(doc, m, action),
      { inner, raw } = node;
    node.inner = cap => {
      const span = raw(cap);
      if (!span || span[0] === span[1] || doc.mode !== 'bytes') return inner(cap);
      for (let p = span[0]; p < span[1]; p++) if (node.kids.at(p) !== null) return inner(cap);
      return String(number(doc, span[0], span[1], 'le') ?? '?');
    };
    if (action.some((p, k) => p.tables && !p.flags && lacks(p, node.values[k]))) return null;
    const plain = v => (v === null ? '?' : v < 0n ? String(v) : '0x' + v.toString(16).toUpperCase());
    node.template = action.map((p, k) => {
      if (p.place) return plain(node.values[k]);
      const span = p.mod === 'pos' || p.mod === 'end' ? raw(p.cap) : null;
      return span ? plain(BigInt(span[p.mod === 'pos' ? 0 : 1])) : p;
    });
    const s = render(doc, node);
    return m.c.rule.breakAfter ? s.slice(0, -1) : s;
  }

  // The visible symbols with this name, in the order of the file: { s, e, c }
  function* symbolsNamed(layer, name) {
    const id = idOf(name);
    for (let l = layer, some = false; l && !some; l = l.below)
      for (let m = l.first(id, 0, l.size); m; m = l.first(id, m.e, l.size)) {
        some = true;
        yield l.at(m.s);
      }
  }

  /* In a translation requested with its links, a position is written "GO kind position TO text END", the kind being
   * a letter of LINKS, absent for a plain place,
   * and each symbol is preceded by "AT position TO". A comment is between NOTE and OVER. A name given to a text in a
   * function is written "FOR text TO name DONE".
   * Unicode reserves these signs for private use. */
  const GO = '\uE000',
    TO = '\uE001',
    END = '\uE002',
    AT = '\uE003',
    NOTE = '\uE004',
    OVER = '\uE005',
    FOR = '\uE006',
    DONE = '\uE007';
  const dress = (text, name) => (linking ? FOR + text + TO + name + DONE : name);
  let linking = false;
  function placeText(doc, v, kind) {
    const inside = v >= 0n && v < BigInt(doc.raw.length),
      p = inside ? Number(v) : -1;
    const hex = (v < 0n ? '-' : '') + (v < 0n ? -v : v).toString(16).toUpperCase(),
      s = (inside && doc.places && doc.places.get(p)) || hex;
    return inside && linking ? GO + (kind === 'p' ? '' : kind) + hex + TO + s + END : s;
  }
  function translateLinked(doc, layer, a, b, labels) {
    linking = true;
    try {
      return translate(doc, layer, a, b, labels);
    } finally {
      linking = false;
    }
  }

  // What a compiled rule would display for the sequence [s, e[
  const preview = (doc, c, s, e) => render(doc, explain(doc, { s, e, c }));

  /* The comments of a symbol, as added to its translation s. They end its last line; in the middle of a line, they are
   * closed so as not to be mistaken for what follows. */
  function withNotes(s, texts) {
    const end = /\s*$/.exec(s).index,
      after = s.slice(end),
      full = texts.join('\n'),
      note = after.includes('\n') ? full.replace(/^/gm, '// ') : `/* ${full} */`;
    return s.slice(0, end) + (end ? '  ' : '') + (linking ? NOTE + note + OVER : note) + (after || ' ');
  }

  // Translates the range [a, b[ of a layer. labels: write, before each named place, a line with its name, the comments,
  // and the names given to texts in each function
  function translate(doc, layer, a, b, labels) {
    const out = [],
      named = labels && doc.places && doc.places.size ? doc.places : null,
      marked = labels && linking,
      notes = labels && doc.notes && doc.notes.pos.length ? doc.notes : null,
      locals = labels && doc.locals && doc.locals.layer === layer ? doc.locals : null;
    let hexBefore = false,
      o = notes !== null ? lowerBound(notes.pos, notes.pos.length, a) : 0;
    for (let p = a; p < b;) {
      const m = layer.at(p),
        isHex = m === null && doc.mode === 'bytes';
      let s =
        m !== null
          ? render(doc, describe(doc, layer, p))
          : isHex
            ? hex2(raw1(doc, p))
            : String.fromCodePoint(raw1(doc, p));
      const at = p;
      if (locals !== null && m !== null && s) {
        const write = locals.at(p);
        if (write !== null) s = write(s);
      }
      if (named !== null && (named.titled ? named.titled(p) : named.has(p))) {
        const last = out.length ? out[out.length - 1] : '\n';
        out.push((last.endsWith('\n') ? '' : '\n') + named.get(p) + ' :\n');
        hexBefore = false;
      }
      p = m !== null ? m.e : p + 1;
      if (notes !== null && notes.pos[o] < p) {
        const from = o;
        while (notes.pos[o] < p) o++;
        s = withNotes(s, notes.texts.slice(from, o));
      }
      if (!s) continue;
      if (hexBefore && !/^\s/.test(s)) out.push(' ');
      out.push(marked ? AT + at.toString(16).toUpperCase() + TO + s : s);
      hexBefore = isHex;
    }
    return out.join('');
  }
  const raw1 = (doc, p) => doc.raw[p];

  /* ---------- What leads where ---------- */

  const leads = c => !!c && !!c.template && c.template.some(part => part.place);

  // What refers to places in a translation: two rules that agree on it lead to the same ones
  const leadsKey = c =>
    c && c.template
      ? c.template
          .filter(part => part.place)
          .map(part => part.expr.src)
          .join('\n')
      : '';

  /* The places a match leads to, without reading its pattern again: one tree per rule remembers where its named pieces
   * fall. Returns visit(s, e, k), which says whether it could answer. */
  function leadReader(layer, from, to) {
    const { below: input, compiled, doc } = layer,
      { raw } = doc,
      size = raw.length;
    // A tree only pays off over many characters
    if (doc.mode !== 'bytes' || layer.S.length < 20000) return () => false;
    const trace = new Trace(doc),
      seen = [];
    const plans = compiled.map(c => {
      if (!leads(c) || c.each || c.rule.group) return null;
      const parts = c.template.filter(part => part.place),
        refs = parts.flatMap(part => part.expr.refs),
        one = c.zones && c.zones.length === 1;
      if (parts.some(part => !part.expr.eval.n) || refs.some(r => r.symbol && r.local && !one)) return null;
      return { c, parts: parts.map(part => part.expr.eval.n), refs, values: null };
    });
    const terrain = new Terrain(input, compiled.filter(Boolean), () => {
      const tree = new Tree(raw, compiled.length, (p, k) => {
        trace.begin(p);
        try {
          const c = seen[k] || (seen[k] = compiled[k].observe(trace.doc)),
            e = c.match(p);
          if (e < 0 || c.exhausted || e - p > REACH) return { events: trace.events, leaf: () => -1 };
          const caps = Int32Array.from(c.caps, x => (x < 0 ? NaN : x - p)),
            known = Array.from(c.caps, x => x >= 0);
          return { events: trace.events, leaf: () => tree.result(k, e - p, { caps, known }) };
        } catch (x) {
          if (x !== GIVE_UP) throw x;
          return { events: trace.events, leaf: () => -1 };
        }
      });
      return tree;
    });
    let span = null,
      s = 0,
      e = 0,
      spot = null,
      plan = null;
    const read = r => {
      if (r.peek) return peekN(doc, r);
      if (r.map) return plan.c.symbolMap(r);
      if (r.symbol) return plan.values.get(r);
      if (r.cap < 0) return numberN(doc, s, e, r.mod);
      return spot.known[2 * r.cap] ? numberN(doc, s + spot.caps[2 * r.cap], s + spot.caps[2 * r.cap + 1], r.mod) : NaN;
    };
    return (a, b, k) => {
      plan = plans[k];
      if (plan === null) return false;
      if (span === null || a >= span.stop || a < span.from - GUARD) span = terrain.at(a);
      if (a < span.from || a >= span.end) return false;
      const { tree } = span,
        n = tree.find(a, k);
      if (n < 2 || tree.len[n] !== b - a) return false;
      if (plan.values === null) {
        // The characters below keep the same value everywhere: reading them once is enough
        const c = compiled[k];
        c.match(a);
        plan.values = new Map(
          plan.refs
            .filter(r => r.symbol)
            .map(r => {
              const v = c.symbolValue(r);
              return [r, v === null ? NaN : Number(v)];
            })
        );
        if ([...plan.values.values()].some(v => Math.abs(v) > LIM)) {
          plans[k] = null;
          return false;
        }
      }
      s = a;
      e = b;
      spot = tree.extra[n];
      const kept = to.n;
      for (const part of plan.parts) {
        wide = false;
        // A division by zero leads nowhere: no need to calculate the rest
        if (part.divisor !== undefined && part.divisor(read) === 0 && !wide) continue;
        wide = false;
        const v = part(read);
        if (wide) {
          from.n = to.n = kept;
          return false;
        }
        if (v >= 0 && v < size) {
          from.push(a);
          to.push(v);
        }
      }
      return true;
    };
  }

  /* All the positions displayed by the rules of a layer, sorted by targeted place: to[i] is targeted from from[i].
   * The work moves forward in slices. If interrupted, it resumes later where it was: the layer keeps its progress. */
  // range: only search among the characters of rank [a, b[, without sorting. divide: hands these searches to several threads
  async function findLinks(layer, { cancelled, progress, range, divide } = {}) {
    if (layer.links) return layer.links;
    if (layer.dirty && !range && !layer.linking) {
      const links = await patchLinks(layer, cancelled);
      if (cancelled && cancelled()) return null;
      layer.dirty = null; // does not keep the old layer in memory
      if (links) return (layer.links = links);
    }
    if (divide && !layer.linking) {
      const found = await divide(progress);
      if (cancelled && cancelled()) return null;
      if (found) {
        const n = found.reduce((n, x) => n + x.from.length, 0),
          join = key => {
            const a = alloc(Uint32Array, n);
            let i = 0;
            for (const x of found) {
              a.set(x[key], i);
              i += x[key].length;
            }
            return a;
          };
        return (layer.links = await sortLinks(join('from'), join('to'), cancelled));
      }
    }
    const { S, k0, table } = layer;
    const w =
      layer.linking ||
      (layer.linking = {
        i: range ? range[0] : 0,
        from: new Grow(),
        to: new Grow(),
        wanted: table.map(leads),
        quick: null
      });
    if (w.quick === null) w.quick = leadReader(layer, w.from, w.to);
    const last = range ? range[1] : S.length;
    if (S.length && w.wanted.slice(k0).some(Boolean)) {
      const more = () => {
        for (const stop = Math.min(last, w.i + 4000); w.i < stop; w.i++) follow(layer, w, w.i);
        if (progress) progress(w.i / S.length);
        return w.i < last;
      };
      if (!(await inSlices(more, cancelled))) return null;
    }
    layer.linking = range ? null : w;
    if (range) return { from: w.from.done(), to: w.to.done() };
    const links = await sortLinks(w.from.done(), w.to.done(), cancelled);
    if (links === null) return null;
    layer.linking = null;
    return (layer.links = links);
  }

  // Gives their value to the names of a calculation, after rule c matched [s, e[
  const readerOf = (doc, c, s, e) => r => {
    if (r.peek) return peekAt(doc, r);
    if (r.map) return c.symbolMap(r);
    if (r.symbol) return c.symbolValue(r);
    if (r.cap < 0) return number(doc, s, e, r.mod);
    const a = c.caps[2 * r.cap];
    return a < 0 ? null : number(doc, a, c.caps[2 * r.cap + 1], r.mod);
  };

  /* The places named by the rules of a layer. Returns a list { c, pos, from } per rule: pos, sorted, says where,
   * and from says from which character. The name itself is only written when requested. */
  const MAX_NAMED = 4e6;
  async function findPlaces(layer, cancelled) {
    if (layer.named) return layer.named;
    const { doc, S, K, k0, table } = layer,
      own = table.map((c, k) =>
        k >= k0 && c && c.naming ? { c, pos: new Grow(), from: new Grow(), sorted: true } : null
      );
    if (S.length && own.some(Boolean)) {
      let i = 0,
        n = 0;
      const more = () => {
        for (const stop = Math.min(S.length, i + 4000); i < stop && n < MAX_NAMED; i++) {
          const x = own[K === null ? k0 : k0 + K[i]];
          if (!x) continue;
          const s = S[i],
            e = x.c.match(s);
          if (e < 0) continue;
          const v = x.c.naming.at.eval(readerOf(doc, x.c, s, e));
          if (v === null || v < 0n || v >= BigInt(doc.raw.length)) continue;
          const p = Number(v);
          if (x.pos.n && x.pos.a[x.pos.n - 1] > p) x.sorted = false;
          x.pos.push(p);
          x.from.push(s);
          n++;
        }
        return i < S.length && n < MAX_NAMED;
      };
      if (!(await inSlices(more, cancelled))) return null;
    }
    return (layer.named = own
      .filter(x => x && x.pos.n)
      .map(({ c, pos, from, sorted }) => {
        const p = pos.done(),
          f = from.done();
        if (sorted) return { c, layer, pos: p, from: f };
        const order = Uint32Array.from(p, (_, i) => i).sort((a, b) => p[a] - p[b] || a - b);
        return { c, layer, pos: order.map(i => p[i]), from: order.map(i => f[i]) };
      }));
  }
  // The name of a place fits on one line, without the signs used to mark links
  const placeName = s =>
    s
      .replace(/[\s\uE000-\uE007]+/g, ' ')
      .trim()
      .slice(0, 100);

  /* All the names of places: those the person gave, then those of the rules. The first one found wins. */
  class Places {
    constructor(mine, lists) {
      this.mine = mine;
      this.lists = lists;
      this.known = new Map();
      this.size = mine.size + lists.reduce((n, x) => n + x.pos.length, 0);
    }
    // The rule that names p, and the character from which it does so
    source(p) {
      for (const x of this.lists) {
        const i = lowerBound(x.pos, x.pos.length, p);
        if (i < x.pos.length && x.pos[i] === p) return { x, from: x.from[i] };
      }
      return null;
    }
    get(p) {
      return this.mine.has(p) ? this.mine.get(p) : this.own(p);
    }
    // The name given by the rules, or ''
    own(p) {
      let s = this.known.get(p);
      if (s !== undefined) return s;
      const found = this.source(p);
      s = '';
      if (found) {
        // A name contains no other name: in it, the translation of a place stays a position
        const { x, from } = found,
          doc = { ...x.layer.doc, places: null },
          was = linking;
        linking = false;
        try {
          s = placeName(
            render(
              doc,
              explain(
                doc,
                {
                  s: from,
                  e: x.layer.up(from + 1),
                  c: { ...x.c, match: x.c.match, rule: { ...x.c.rule, breakAfter: false } }
                },
                x.c.naming.name
              )
            )
          );
        } finally {
          linking = was;
        }
      }
      if (this.known.size > 200000) this.known.clear();
      this.known.set(p, s);
      return s;
    }
    has(p) {
      return this.mine.has(p) || !!this.get(p);
    }
    // Should its name be written before this place? Not if it names itself: its translation already says it
    titled(p) {
      if (this.mine.has(p)) return true;
      const f = this.source(p);
      return !!f && f.from !== p && !!this.get(p);
    }
  }

  // Adds to w the places the character of rank i leads to
  function follow(layer, w, i) {
    const { doc, S, K, k0, table } = layer,
      { from, to, wanted } = w,
      k = K === null ? k0 : k0 + K[i];
    if (!wanted[k] || w.quick(S[i], layer.E[i], k - k0)) return;
    const c = table[k],
      s = S[i],
      e = c.match(s);
    if (e < 0) return;
    const read = readerOf(doc, c, s, e);
    for (const part of c.template)
      if (part.place) {
        const v = part.expr.eval(read);
        if (v !== null && v >= 0n && v < doc.raw.length) {
          from.push(s);
          to.push(Number(v));
        }
      }
  }

  /* After a partial reading, the links of the old layer stay valid outside the places read again.
   * Returns null if most have changed: it is then better to redo everything. */
  async function patchLinks(layer, cancelled) {
    const { from: old, ranges } = layer.dirty,
      { S } = layer,
      n = ranges.length / 2;
    const diff = compareRules(old.compiled, layer.compiled);
    if (
      !old.links ||
      diff === null ||
      diff.to.some((v, o) => v >= 0 && leadsKey(old.compiled[o]) !== leadsKey(layer.compiled[v]))
    )
      return null;
    // Pages that contain a place read again: elsewhere, there is no need to look any closer
    const pages = new Uint8Array((layer.size >> SHIFT) + 2),
      a = new Uint32Array(n),
      b = new Uint32Array(n),
      spans = [];
    let marks = 0;
    if (n > 200000) return null;
    for (let i = 0, k = 0; i < n; i++) {
      a[i] = ranges[2 * i];
      b[i] = ranges[2 * i + 1];
      pages.fill(1, a[i] >> SHIFT, (b[i] >> SHIFT) + 1);
      const j = lowerBound(S, S.length, a[i], k);
      k = lowerBound(S, S.length, b[i], j);
      marks += k - j;
      spans.push([j, k]);
    }
    if (marks > S.length / 10) return null;
    const f = new Grow(),
      t = new Grow(),
      w = { i: 0, from: f, to: t, wanted: layer.table.map(leads), quick: leadReader(layer, f, t) };
    let span = 0;
    const read = () => {
      for (const most = Math.min(spans.length, span + 1000); span < most; span++)
        for (let i = spans[span][0]; i < spans[span][1]; i++) follow(layer, w, i);
      return span < spans.length;
    };
    if (!(await inSlices(read, cancelled))) return null;
    const fresh = await sortLinks(f.done(), t.done(), cancelled);
    if (!fresh) return null;
    const { from, to } = old.links,
      room = from.length + fresh.from.length,
      F = alloc(Uint32Array, room),
      T = alloc(Uint32Array, room);
    let c = 0,
      i = 0,
      j = 0;
    const more = () => {
      for (const stop = Math.min(from.length, i + 200000); i < stop; i++) {
        const s = from[i],
          d = to[i];
        if (pages[s >> SHIFT] === 1) {
          const r = lowerBound(b, n, s + 1);
          if (r < n && a[r] <= s) continue;
        }
        while (j < fresh.to.length && (fresh.to[j] < d || (fresh.to[j] === d && fresh.from[j] < s))) {
          F[c] = fresh.from[j];
          T[c++] = fresh.to[j++];
        }
        F[c] = s;
        T[c++] = d;
      }
      if (i >= from.length)
        while (j < fresh.to.length) {
          F[c] = fresh.from[j];
          T[c++] = fresh.to[j++];
        }
      return i < from.length;
    };
    if (!(await inSlices(more, cancelled))) return null;
    return { from: F.subarray(0, c), to: T.subarray(0, c) };
  }

  // Stable sort by targeted place, in two passes of 16 bits: origins stay in the order of the file
  async function sortLinks(from, to, cancelled) {
    const n = to.length;
    for (const shift of [0, 16]) {
      const at = new Uint32Array(65537),
        f = alloc(Uint32Array, n),
        t = alloc(Uint32Array, n);
      let i = 0;
      const count = () => {
        for (const stop = Math.min(n, i + 200000); i < stop; i++) at[((to[i] >>> shift) & 0xffff) + 1]++;
        return i < n;
      };
      if (!(await inSlices(count, cancelled))) return null;
      for (let k = 1; k < at.length; k++) at[k] += at[k - 1];
      i = 0;
      const move = () => {
        for (const stop = Math.min(n, i + 100000); i < stop; i++) {
          const d = at[(to[i] >>> shift) & 0xffff]++;
          f[d] = from[i];
          t[d] = to[i];
        }
        return i < n;
      };
      if (!(await inSlices(move, cancelled))) return null;
      from = f;
      to = t;
    }
    return { from, to };
  }

  /* ---------- Applying the rules ---------- */

  function countValues(raw) {
    // A few million values, taken from everywhere, are enough to know which ones are rare
    const f = new Uint32Array(65536),
      step = Math.max(1, Math.floor(raw.length / 2e6));
    for (let i = 0; i < raw.length; i += step) f[raw[i] & 0xffff]++;
    return f;
  }

  /* ---------- Labels ---------- */

  const HEX = Array.from({ length: 256 }, (_, v) => hex2(v));
  const CTL = { 10: '␊', 13: '␍', 9: '␉', 32: '·', 0: '␀' };
  function rawLabel(doc, v, chars) {
    if (doc.mode === 'bytes') return chars && v > 32 && v < 127 ? String.fromCharCode(v) : HEX[v];
    return CTL[v] || (v < 32 ? '�' : String.fromCodePoint(v));
  }
  // The name of a character, followed by its content if requested
  function markLabel(doc, m, { content, chars }) {
    const name = nameOf(m.t);
    if (!content) return name;
    const hex = doc.mode === 'bytes' && !chars,
      end = Math.min(m.e, m.s + (hex ? 8 : 24));
    let s = '';
    for (let j = m.s; j < end; j++) s += (hex && j > m.s ? ' ' : '') + rawLabel(doc, doc.raw[j], chars);
    return name + ' ' + s + (m.e > end ? '…' : '');
  }
  const labelLen = s => {
    let n = 0;
    for (const _ of s) n++;
    return n;
  };

  // Yields to the browser. setTimeout would impose a 4 ms wait each time.
  const pause = (() => {
    if (
      typeof MessageChannel === 'undefined' ||
      (typeof window === 'undefined' && typeof WorkerGlobalScope === 'undefined')
    )
      return () => new Promise(r => setImmediate(r));
    const ch = new MessageChannel(),
      queue = [];
    ch.port1.onmessage = () => queue.shift()();
    return () =>
      new Promise(r => {
        queue.push(r);
        ch.port2.postMessage(0);
      });
  })();
  const SLICE = 6; // milliseconds of calculation before yielding
  // Does a job cut into slices. Returns false if it was interrupted
  async function inSlices(more, cancelled) {
    let clock = Date.now();
    while (more())
      if (Date.now() - clock > SLICE) {
        await pause();
        if (cancelled && cancelled()) return false;
        clock = Date.now();
      }
    return true;
  }
  const COSTLY_MESSAGE = 'Rule abandoned: too costly to try. Limit its repetitions, for example {1,64}.';

  // Searches the matches of a single rule from p, in small slices. Returns the position where to resume, or -1
  function burst(c, p, S, E, most) {
    for (let i = 0; i < 2000; i++) {
      p = c.next(p);
      if (p < 0 || S.n >= most || c.dead) return -1;
      const e = c.match(p);
      if (e < 0) {
        p++;
        continue;
      }
      S.push(p);
      E.push(e);
      p = e;
    }
    return p;
  }

  // Applies competing rules together: the first one wins, or the longest match
  async function runLayer(input, compiled, opts = {}) {
    const size = input.doc.raw.length,
      counts = new Array(compiled.length).fill(0);
    const S = new Grow(),
      E = new Grow();
    let single = 0;
    const rules = compiled.map((c, r) => ({ c, r, p: 0, e: -1 })).filter(x => x.c && !x.c.rule.group && !x.c.flooded);
    const K = rules.length > 1 ? new Grow(Uint16Array) : null,
      most = Math.min(MAX_MARKS, MAX_TOTAL - input.total);
    for (const x of rules) if (!(await x.c.prepare(opts))) return null;
    let clock = Date.now();
    if (rules.length === 1) {
      const { c, r } = rules[0];
      for (let p = 0; p >= 0;) {
        p = c.sweep ? c.sweep(p, S, E, most) : burst(c, p, S, E, most);
        if (S.n >= most) {
          c.flooded = true;
          return stack(input, { S: NONE, E: NONE, K: null, rule: r }, [], compiled, counts);
        }
        if (Date.now() - clock > SLICE) {
          if (opts.progress) opts.progress(Math.max(0, p) / size);
          await pause();
          if (opts.cancelled && opts.cancelled()) return null;
          clock = Date.now();
        }
      }
      counts[r] = S.n;
      rules.length = 0;
      single = r;
    }
    for (let loops = 0; ;) {
      if ((++loops & 127) === 0 && Date.now() - clock > SLICE) {
        await pause();
        if (opts.cancelled && opts.cancelled()) return null;
        clock = Date.now();
      }
      // Each rule keeps its next match, or the position up to which it surely has none
      let p = size,
        best = null,
        todo = null;
      for (const x of rules) if (x.p < p) p = x.p;
      if (p >= size) break;
      for (const x of rules)
        if (x.p === p) {
          if (x.e < 0) {
            todo = x;
            break;
          }
          if (!best || (opts.longest && x.e > best.e)) best = x;
          if (!opts.longest) break;
        }
      if (todo) {
        if (todo.c.dead) {
          todo.p = size;
          continue;
        }
        const q = todo.c.next(p);
        if (q !== p) {
          todo.p = q < 0 ? size : q;
          continue;
        }
        const e = todo.c.match(p);
        if (e < 0) todo.p = p + 1;
        else todo.e = e;
        continue;
      }
      S.push(p);
      E.push(best.e);
      if (K) K.push(best.r);
      if (++counts[best.r] > MAX_MARKS || S.n > most) {
        // Too many matches for the memory: do without the rule that makes the most
        const r = counts.indexOf(Math.max(...counts));
        compiled[r].flooded = true;
        return runLayer(input, compiled, opts);
      }
      const end = best.e;
      if (opts.progress && (S.n & 4095) === 0) opts.progress(p / size);
      for (const x of rules)
        if (x.p < end) {
          x.p = end;
          x.e = -1;
        }
    }
    const zones = await regions(input, compiled, counts, opts);
    return zones && stack(input, { S: S.done(), E: E.done(), K: K && K.done(), rule: single }, zones, compiled, counts);
  }

  // A group delimits zones of the layer being read, without replacing anything in it
  async function regions(input, compiled, counts, opts) {
    const zones = [];
    for (let r = 0; r < compiled.length; r++) {
      const c = compiled[r];
      if (!c || !c.rule.group) continue;
      const f = await findAll(input, c, { ...opts, limit: MAX_ZONES });
      if (!f) return null;
      if (f.truncated) {
        c.flooded = true;
        continue;
      }
      counts[r] = f.starts.length;
      zones.push({
        name: c.name,
        starts: f.starts,
        ends: f.ends,
        of: c.rule.inside,
        owners: c.each ? f.starts.map(c.zoneAt) : null
      });
    }
    return zones;
  }

  // Returns a function that gives, for a position, the rules worth trying there
  function chooser(input, rules) {
    // Rules to try depending on the bytes present, in order. The tree is built as these bytes are met
    const { raw } = input.doc,
      size = raw.length,
      bytes = input.doc.mode === 'bytes',
      FEW = 2;
    if (!bytes) return () => rules;
    const root = { rules, open: rules.map(x => x.c.openings), next: null };
    // Two paths that leave the same rules possible share the same continuation: the tree stays small,
    // even when many rules start with any byte
    const shared = new Map(),
      ids = new Map();
    for (const x of root.open) for (const o of x) ids.set(o, ids.size);
    const grow = (node, d, v) => {
      const kept = [],
        open = [];
      node.rules.forEach((x, i) => {
        const o = node.open[i].filter(o => d >= o.length || o[d][v] === 1);
        if (o.length) {
          kept.push(x);
          open.push(o);
        }
      });
      if (node.next === null) node.next = new Array(256).fill(null);
      const key = d + open.map((o, i) => kept[i].r + ':' + o.map(x => ids.get(x))).join(';');
      let to = shared.get(key);
      if (!to) shared.set(key, (to = { rules: kept, open, next: null }));
      return (node.next[v] = to);
    };
    return p => {
      let node = root;
      const free = (p & MASK) <= SIZE - DEPTH && input.page(p >> SHIFT) === null;
      for (let d = 0; d < DEPTH && node.rules.length > FEW && p + d < size; d++) {
        if (!free && input.at(p + d) !== null) break; // a character already marked does not allow a rule to be ruled out
        const v = raw[p + d],
          next = node.next === null ? null : node.next[v];
        node = next === null ? grow(node, d, v) : next;
      }
      return node.rules;
    };
  }

  /* ---------- Decision tree ---------- */

  /* A file keeps repeating the same starts of sequences. The first time, the rules are tried normally, and each question
   * asked about the bytes is noted: "which one is it?", "is it in this set?", "what is this calculation worth?". These
   * questions and their answers form a path in a tree, ending with the chosen rule and the length read. The same answers
   * always lead to the same result: next time, walking down the tree is enough.
   *
   * If the decision depends on anything other than the REACH bytes before and after (a position, a character from below,
   * a calculation that is too large…), the observation gives up: that place is then always read with the rules themselves.
   *
   * T holds the nodes. A node: which byte to look at, then 256 branches. A branch: 0 = path never seen, > 0 = node,
   * < 0 = result number ~n. Result 0 means "to be read with the rules". */
  const REACH = 64,
    GUARD = 4 * REACH,
    NODE = 257,
    MAX_TREE = 24e6;
  const GIVE_UP = { giveUp: true };
  const SINGLE = Array.from({ length: 256 }, (_, v) => v);
  // Bytes of the same class as v in a table, as 256 bits
  const classes = new WeakMap();
  function classOf(table, v) {
    let all = classes.get(table);
    if (!all) classes.set(table, (all = new Map()));
    const want = table[v];
    let c = all.get(want);
    if (!c) {
      c = new Int32Array(8);
      for (let i = 0; i < 256; i++) if (table[i] === want) c[i >> 5] |= 1 << (i & 31);
      all.set(want, c);
    }
    return c;
  }

  class Trace {
    constructor(doc) {
      this.real = doc.raw;
      this.paused = 0;
      this.base = 0;
      this.events = [];
      this.may = new Map();
      this.tables = new Map();
      this.sums = new Map();
      this.tries = new Map();
      const t = this,
        raw = new Proxy(doc.raw, {
          get(real, key) {
            if (key === 'length') return real.length;
            const i = typeof key === 'string' ? Number(key) : NaN;
            if (i !== i) {
              if (!t.paused) t.give();
              const v = real[key];
              return typeof v === 'function' ? v.bind(real) : v;
            }
            if (!t.paused) t.read(i);
            return real[i];
          }
        });
      this.doc = { raw, mode: doc.mode, trace: this };
    }
    begin(p) {
      this.base = p;
      this.events = [];
      this.may.clear();
      this.paused = 0;
    }
    give() {
      throw GIVE_UP;
    }
    // Rank of a byte relative to the place being read, counted from REACH bytes before it
    near(p) {
      const d = p - this.base + REACH;
      if (d < 0 || d >= 2 * REACH) throw GIVE_UP;
      return d;
    }
    // Is only one byte still possible at d, given the answers already obtained?
    known(d) {
      return this.may.get(d) === true;
    }
    read(p) {
      const d = this.near(p);
      if (!this.known(d)) this.ask(d, SINGLE, this.real[p]);
    }
    // Asks "which class is byte d in?", unless the answer is already certain
    ask(d, table, v) {
      const may = this.may.get(d);
      if (may === true) return;
      if (table === SINGLE) {
        this.may.set(d, true);
        this.events.push({ off: d, table, v });
        return;
      }
      const same = classOf(table, v),
        next = new Int32Array(8);
      let sure = true,
        some = 0,
        many = false;
      for (let i = 0; i < 8; i++) {
        const had = may === undefined ? -1 : may[i],
          x = (next[i] = had & same[i]);
        if (x !== had) sure = false;
        if (x !== 0) {
          if (some !== 0 || (x & (x - 1)) !== 0) many = true;
          some = 1;
        }
      }
      if (sure) return;
      this.may.set(d, many ? next : true);
      this.events.push({ off: d, table, v });
    }
    // Two rules that refer to the same set must ask the same question
    set(low) {
      const key = low.join('');
      if (!this.tables.has(key)) this.tables.set(key, low);
      return this.tables.get(key);
    }
    test(p, low) {
      const v = this.real[p];
      this.ask(this.near(p), low, v);
      return low[v] === 1;
    }
    same(a, b) {
      const x = this.near(a),
        y = this.near(b),
        ok = this.real[a] === this.real[b];
      if (!this.known(x) || !this.known(y))
        this.events.push({ off: -1 - ((x << 8) | y), table: SINGLE, v: ok ? 1 : 0 });
      return ok;
    }
    /* A calculation on named pieces. Instead of asking for each byte, ask which class it is in, two bytes being
     * of the same class if they lead to the same result whatever the rest is. */
    calc(expr, use, caps, capNames, plain) {
      if (this.paused || expr.peeks) return plain();
      const spans = new Map(),
        list = [];
      for (const r of expr.refs) {
        if (r.symbol || r.name === '*' || r.mod === 'pos' || r.mod === 'end' || r.mod === 'raw') return plain();
        const c = r.cap !== undefined ? r.cap : capNames.indexOf(r.name),
          a = caps[2 * c],
          b = caps[2 * c + 1];
        if (a < 0) {
          spans.set(r, null);
          continue;
        }
        const own = [];
        for (let p = a; p < b; p++) {
          const d = this.near(p);
          let i = list.indexOf(d);
          if (i < 0) i = list.push(d) - 1;
          own.push(i);
        }
        spans.set(r, own);
      }
      const open = list.filter(d => !this.known(d));
      // Preparing all cases is only worth it if they repeat. A value of several bytes changes every time
      const done = this.tries.get(expr) || 0,
        most = done < 64 ? 2 : done < 2000 ? 1 : 0;
      while (open.length > most) this.read(this.base - REACH + open.shift());
      const bytes = list.map(d => this.real[this.base - REACH + d]),
        hidden = open.map(d => list.indexOf(d));
      const key =
        expr.src +
        '\n' +
        use.name +
        expr.refs.map(r => spans.get(r)).join(';') +
        '\n' +
        bytes.map((v, i) => (hidden.includes(i) ? 'x' : v));
      let sum = this.sums.get(key);
      if (!sum) {
        this.tries.set(expr, done + 1);
        const part = new Map(
          expr.refs.map(r => {
            const own = spans.get(r);
            return [r, own && { own, tmp: { raw: new Uint8Array(own.length), mode: 'bytes' } }];
          })
        );
        const work = bytes.slice(),
          value = r => {
            const x = part.get(r);
            if (!x) return null;
            x.own.forEach((i, j) => {
              x.tmp.raw[j] = work[i];
            });
            return number(x.tmp, 0, x.own.length, r.mod);
          };
        const quick = r => {
          const v = value(r);
          return v === null ? NaN : small(Number(v));
        };
        const run = () => {
          if (expr.eval.n) {
            wide = false;
            const n = expr.eval.n(quick);
            if (!wide) return use(n === n ? BigInt(n) : null);
          }
          return use(expr.eval(value));
        };
        // Numbers the results, then the bytes according to what they lead to
        const seen = new Map(),
          out = [],
          num = k => {
            let i = seen.get(k);
            if (i === undefined) seen.set(k, (i = seen.size));
            return i;
          };
        const line = i =>
          SINGLE.map(v => {
            work[i] = v;
            const x = run(),
              n = num(x);
            out[n] = x;
            return n;
          });
        if (!hidden.length) sum = { value: run() };
        else if (hidden.length === 1) sum = { out, table: Uint16Array.from(line(hidden[0])) };
        else {
          const rows = SINGLE.map(v => {
              work[hidden[0]] = v;
              return line(hidden[1]);
            }),
            ids = new Map();
          const first = Uint16Array.from(rows, r => {
            const k = r.join();
            if (!ids.has(k)) ids.set(k, ids.size);
            return ids.get(k);
          });
          sum = { out, first, rows: rows.map(r => Uint16Array.from(r)) };
          for (let v = 0; v < 256; v++) sum.rows[v] = sum.rows[first.indexOf(first[v])]; // a single table per class
        }
        if (this.sums.size > 200000) this.sums.clear();
        this.sums.set(key, sum);
      }
      if (!hidden.length) return sum.value;
      const v = bytes[hidden[0]];
      if (hidden.length === 1) {
        this.ask(open[0], sum.table, v);
        return sum.out[sum.table[v]];
      }
      const w = bytes[hidden[1]],
        row = sum.rows[v];
      this.ask(open[0], sum.first, v);
      this.ask(open[1], row, w);
      return sum.out[row[w]];
    }
  }

  // A tree, and what it already knows. roots: number of starting points. learn(p, root) returns the result found at p
  class Tree {
    constructor(raw, roots, learn) {
      this.raw = raw;
      this.T = new Int32Array(1 << 16);
      this.n = roots;
      this.learn = learn;
      this.full = false;
      this.tables = new Map();
      this.rule = [-1, -1];
      this.len = [0, 0];
      this.extra = [null, null]; // 0: to be read with the rules, 1: no rule
    }
    result(rule, len, extra = null) {
      this.rule.push(rule);
      this.len.push(len);
      this.extra.push(extra);
      return ~(this.rule.length - 1);
    }
    // Adds the path that leads from root to the result found at p
    grow(p, root) {
      if (this.full) return -1;
      const { events, leaf } = this.learn(p, root),
        { raw } = this,
        q = p - REACH,
        asked = new Map();
      let slots = [root];
      // The answer holds for all bytes of the same class
      const answer = (node, table, v) => {
        slots = [node + 1 + v];
        for (let w = 0; w < 256; w++) if (w !== v && table[w] === table[v]) slots.push(node + 1 + w);
      };
      // The path already drawn may have asked other questions, if a rule was given up in the meantime or if its calculations
      // are no longer prepared: follow it as it is, and only add after it the questions it did not ask
      let last = null;
      for (let node = this.T[root]; node > 0;) {
        const d = this.T[node],
          v = d >= 0 ? raw[q + d] : raw[q + ((-1 - d) >> 8)] === raw[q + ((-1 - d) & 255)] ? 1 : 0,
          table = this.tables.get(node);
        if (asked.has(d)) asked.get(d).push(table);
        else asked.set(d, [table]);
        last = { node, table, v };
        node = this.T[node + 1 + v];
        if (node < 0) return node;
      }
      if (last !== null) answer(last.node, last.table, last.v);
      for (const ev of events) {
        const had = asked.get(ev.off);
        if (had && (had.includes(ev.table) || had.includes(SINGLE))) continue;
        const node = this.n;
        if ((this.n += NODE) > MAX_TREE) {
          this.full = true;
          this.n = node;
          return -1;
        }
        if (this.n > this.T.length) {
          const t = new Int32Array(Math.min(MAX_TREE, this.T.length * 2));
          t.set(this.T);
          this.T = t;
        }
        this.T[node] = ev.off;
        this.tables.set(node, ev.table);
        for (const s of slots) this.T[s] = node;
        answer(node, ev.table, ev.v);
      }
      const id = leaf();
      for (const s of slots) this.T[s] = id;
      return id;
    }
    find(p, root) {
      const { T, raw } = this,
        q = p - REACH;
      let n = T[root];
      while (n > 0) {
        const d = T[n];
        n = T[n + 1 + (d >= 0 ? raw[q + d] : raw[q + ((-1 - d) >> 8)] === raw[q + ((-1 - d) & 255)] ? 1 : 0)];
      }
      return n < 0 ? ~n : ~this.grow(p, root);
    }
  }

  /* Cuts the file into spans where the tree is valid: no character from below, and no start or end of the groups
   * the rules are restricted to. Each set of open groups has its own tree. */
  class Terrain {
    constructor(input, rules, make) {
      this.input = input;
      this.make = make;
      this.trees = new Map();
      this.size = input.doc.raw.length;
      this.groups = [...new Set(rules.map(c => c.zones))].filter(Boolean);
    }
    // Returns { from, end, stop, tree }: around p, the ground goes up to stop, and the tree holds in [from, end[
    at(p) {
      let end = this.size,
        from = 0,
        key = '';
      for (let l = this.input; l.below; l = l.below) {
        const i = lowerBound(l.E, l.S.length, p + 1);
        if (i < l.S.length) end = Math.min(end, l.S[i]);
        if (i > 0) from = Math.max(from, l.E[i - 1]);
      }
      for (const zones of this.groups) {
        let i = 0;
        for (let b = zones.length; i < b;) {
          const m = (i + b) >> 1;
          if (zones[m].hi <= p) i = m + 1;
          else b = m;
        }
        const z = i < zones.length ? zones[i] : null;
        if (z && z.lo <= p) from = Math.max(from, z.lo);
        else if (i > 0) from = Math.max(from, zones[i - 1].hi);
        key += z && z.lo <= p ? '1' : '0';
        if (z) end = Math.min(end, z.lo > p ? z.lo : z.hi);
      }
      let tree = this.trees.get(key);
      if (!tree) this.trees.set(key, (tree = this.make()));
      return { from: from + GUARD, end: end - GUARD, stop: end, tree };
    }
  }

  /* The trees of the rules of a reading, to find the first one that matches. A rule that can start with many different
   * bytes would multiply the paths of all the others: the rules are split into runs, in their order, and each run has
   * its own starting point. They are consulted one after the other. */
  function firstRule(input, rules) {
    const { raw } = input.doc,
      trace = new Trace(input.doc),
      seen = new Map(),
      runs = [];
    const broad = x => {
      let n = 0;
      for (let v = 0; v < 256; v++) if (x.c.openings.some(o => !o.length || o[0][v] === 1)) n++;
      return n >= 48;
    };
    if (input.doc.mode !== 'bytes') return null;
    for (const x of rules) {
      const b = broad(x),
        last = runs[runs.length - 1];
      if (last && last.broad === b) last.rules.push(x);
      else runs.push({ broad: b, rules: [x], lists: new Map() });
    }
    // Possible rules given the first bytes
    const possible = (p, { rules, lists }) => {
      let list = rules,
        key = 1;
      for (let d = 0; d < DEPTH && list.length > (d ? 8 : 0); d++) {
        trace.read(p + d);
        key = key * 256 + raw[p + d];
        let next = lists.get(key);
        if (!next)
          lists.set(
            key,
            (next = list.filter(x =>
              x.c.openings.some(o => {
                for (let i = 0; i <= d && i < o.length; i++) if (o[i][raw[p + i]] !== 1) return false;
                return true;
              })
            ))
          );
        list = next;
      }
      return list;
    };
    const make = () => {
      const tree = new Tree(raw, runs.length, (p, root) => {
        trace.begin(p);
        const slow = () => -1;
        try {
          for (const x of possible(p, runs[root])) {
            if (x.c.each || x.c.dead) return { events: trace.events, leaf: slow };
            let c = seen.get(x);
            if (!c) seen.set(x, (c = x.c.observe(trace.doc)));
            const e = c.match(p);
            if (c.exhausted) return { events: trace.events, leaf: slow };
            if (e < 0) continue;
            return { events: trace.events, leaf: () => (e - p > REACH ? -1 : tree.result(x.r, e - p)) };
          }
          return { events: trace.events, leaf: () => ~1 };
        } catch (e) {
          if (e !== GIVE_UP) throw e;
          return { events: trace.events, leaf: slow };
        }
      });
      return tree;
    };
    const ground = new Terrain(
      input,
      rules.map(x => x.c),
      make
    );
    ground.roots = runs.length;
    return ground;
  }

  /* Compares two lists of rules. to[o]: new rank of old rule o, or -1 if it changed; fresh: new or modified rules.
   * Those that remain keep their order: moving a rule means removing it, then adding it.
   * Returns null if the two readings do not start at the same places, or if a rule depends on what was read. */
  const sameShape = c => (c === null ? '' : c.shape || (c.shape = JSON.stringify(shapeOf(c.rule))));
  // What decides, in a rule, what it matches. The fields always keep the same order
  const TOLD = {
    id: 0,
    place: '',
    placeName: '',
    note: '',
    tags: null,
    output: '',
    action: '',
    breakAfter: false,
    pageAfter: false,
    ends: false,
    expanded: false,
    form: null
  };
  const shapeOf = rule => ({ ...TOLD, ...rule, ...TOLD });
  function compareRules(old, now) {
    const plain = list => list.every(c => !c || (!c.each && !c.exhausted && !c.flooded)),
      places = list => [...new Set(list.map(c => (c && !c.rule.group ? c.rule.inside || '' : null)))].sort().join('\n');
    if (!plain(old) || !plain(now) || places(old) !== places(now)) return null;
    const free = new Map();
    old.forEach((c, o) => {
      if (c) {
        const k = sameShape(c);
        if (free.has(k)) free.get(k).push(o);
        else free.set(k, [o]);
      }
    });
    const pairs = [];
    now.forEach((c, n) => {
      const list = c && free.get(sameShape(c));
      if (list && list.length) pairs.push([list.shift(), n]);
    });
    // Longest run of rules that stayed in the same order
    const best = [],
      prev = [];
    let end = -1;
    pairs.forEach(([o], i) => {
      best[i] = 1;
      prev[i] = -1;
      for (let j = 0; j < i; j++)
        if (pairs[j][0] < o && best[j] + 1 > best[i]) {
          best[i] = best[j] + 1;
          prev[i] = j;
        }
      if (end < 0 || best[i] > best[end]) end = i;
    });
    const to = new Int32Array(old.length).fill(-1),
      kept = new Set();
    for (; end >= 0; end = prev[end]) {
      to[pairs[end][0]] = pairs[end][1];
      kept.add(pairs[end][1]);
    }
    return { to, fresh: now.map((c, r) => ({ c, r })).filter(x => x.c && !x.c.rule.group && !kept.has(x.r)) };
  }

  /* Reads again using a previous reading of the same layer. A match already read stays right as long as its rule did not
   * change and no new rule, placed before it, matches at the same place. As soon as the new reading lands on a position
   * of the old one, everything that follows is therefore known: it is copied without being read again.
   * jump(p, write…) returns the next position that really has to be read. */
  function replay(input, old, compiled, out) {
    const diff =
      old.stops && old.stopCount === old.stops.length && old.S.length && old.K
        ? compareRules(old.compiled, compiled)
        : null;
    if (diff === null) return null;
    const { to, fresh } = diff,
      { S, E, K, stops } = old,
      n = S.length,
      raw = input.doc.raw,
      bytes = input.doc.mode === 'bytes';
    const same = to.every((v, o) => v === o || old.counts[o] === 0 || !old.compiled[o]);
    // For each old rule: 0 still valid, 1 to read again, 2 to read again if a new rule matches
    const care = Uint8Array.from(to, v => (v < 0 ? 1 : fresh.some(x => x.r < v) ? 2 : 0)),
      low = new Uint8Array(65536).fill(bytes ? 0 : 1);
    if (bytes)
      for (const x of fresh)
        for (const o of x.c.openings) for (let v = 0; v < 256; v++) if (!o.length || o[0][v] === 1) low[v] = 1;
    const choose = chooser(input, fresh),
      ground = firstRule(input, fresh);
    let span = null,
      clearFrom = 0,
      clearTo = 0; // nothing is marked below between these two positions: low is enough there
    // Rank of the first new rule that matches at p, or Infinity
    const probe = p => {
      if (ground !== null) {
        if (span === null || p >= span.stop || p < span.from - GUARD) {
          span = ground.at(p);
          clearFrom = span.from - GUARD;
          clearTo = span.stop;
        }
        if (low[raw[p]] === 0 && p < clearTo) return Infinity;
        if (p >= span.from && p < span.end) {
          let id = 1;
          for (let root = 0; root < ground.roots && id === 1; root++) id = span.tree.find(p, root);
          if (id === 1) return Infinity;
          if (id > 1) return span.tree.rule[id];
        }
      }
      for (const x of choose(p)) if (x.c.match(p) >= 0) return x.r;
      return Infinity;
    };
    const counts = compiled.map(() => 0),
      sums = { symbols: old.sums.symbols, covered: old.sums.covered, lost: old.sums.lost.slice() },
      dirty = new Grow();
    to.forEach((v, o) => {
      if (v >= 0) counts[v] = old.counts[o];
    });
    let i = 0,
      stop = 0,
      wrote = 0,
      last = 0; // next old character and stop; rank where the last copy ends
    // What was read again since the last copy replaces the old characters of rank i to j
    const settle = (j, p) => {
      if (out.S.n > wrote || j > i) {
        for (let k = i; k < j; k++) {
          const v = to[K[k]];
          if (v >= 0) counts[v]--;
        }
        for (let k = wrote; k < out.S.n; k++) counts[out.K.a[k]]++;
        replaced(input, S, E, i, j, -1, sums);
        replaced(input, out.S.a, out.E.a, wrote, out.S.n, 1, sums);
        dirty.push(last);
        dirty.push(p);
      }
    };
    const copy = (a, b) => {
      if (b <= a) return;
      out.S.append(S.subarray(a, b));
      out.E.append(E.subarray(a, b));
      if (same) out.K.append(K.subarray(a, b));
      else {
        const at = out.K.n;
        out.K.append(K.subarray(a, b));
        const k = out.K.a;
        for (let x = at; x < out.K.n; x++) k[x] = to[k[x]];
      }
    };
    return {
      counts,
      sums,
      dirty,
      finish() {
        settle(n, input.size);
      },
      jump(p) {
        const j = lowerBound(S, n, p, i),
          s = lowerBound(stops, stops.length, p, stop);
        const onMark = j < n && S[j] === p,
          onStop = s < stops.length && stops[s] === p;
        if (!onMark && !onStop) return p;
        settle(j, p);
        i = j;
        stop = s;
        let k = j;
        for (const most = Math.min(n, j + 4000000); ;) {
          const next = stop < stops.length ? stops[stop] : Infinity,
            until = next === Infinity ? most : lowerBound(S, most, next, k);
          for (; k < until; k++) {
            const c = care[K[k]];
            if (c === 0) continue;
            if (c === 1) break;
            const q = S[k];
            if (low[raw[q] & 0xffff] === 0 && q < clearTo && q >= clearFrom) continue;
            if (probe(q) < to[K[k]]) break;
          }
          if (k < until || (k >= most && (k < n || next === Infinity))) break;
          if (probe(next) < Infinity) break;
          out.stops.push(next);
          stop++;
        }
        copy(j, k);
        i = k;
        wrote = out.S.n;
        const next = stop < stops.length ? stops[stop] : input.size;
        last = Math.min(next, k < n ? S[k] : input.size);
        this.done = last === input.size;
        this.stuck = last === p;
        return last;
      }
    };
  }

  /* Reads in sequence: each character starts where the previous one ends. At each point, the first rule that matches wins.
   * Where none does, the reading stops: the place is noted in layer.stops, and nothing is assumed about what follows.
   * It resumes after the next match of opts.resume, or at the start of the next group.
   * opts.scope, if given, is the name of the group outside of which nothing is read. */
  async function runChain(input, compiled, opts = {}) {
    const size = input.doc.raw.length,
      counts = new Array(compiled.length).fill(0),
      { resume } = opts;
    const hope = opts.from ? opts.from.S.length + 65536 : 0;
    const S = new Grow(Uint32Array, hope),
      E = new Grow(Uint32Array, hope),
      K = new Grow(Uint16Array, hope),
      stops = new Grow(),
      room = Math.min(MAX_MARKS, MAX_TOTAL - input.total);
    const rules = compiled.map((c, r) => ({ c, r })).filter(x => x.c && !x.c.rule.group && !x.c.flooded);
    for (const x of rules) if (!(await x.c.prepare(opts))) return null;
    const first = new Set();
    for (const x of rules) for (const p of x.c.starts()) first.add(p);
    const only = opts.scope
      ? zonesOf(input, opts.scope)
          .map(z => [input.up(z[0]), input.down(z[1])])
          .filter(z => z[0] < z[1])
      : null;
    let near = 0;
    const limit = p => {
      // end of the allowed zone that contains p, or -1
      if (only === null) return size;
      if (near && only[near - 1][1] > p) near = 0;
      while (near < only.length && only[near][1] <= p) near++;
      return near < only.length && only[near][0] <= p ? only[near][1] : -1;
    };
    const starts = Uint32Array.from(first)
      .sort()
      .filter(p => limit(p) >= 0);
    // Several threads may each have read a part of the file, guessing where to start. A match only depends on the place
    // where it starts: as soon as the reading reaches a position read by one of them, its part is right to the end.
    const parts = opts.divide && !opts.from ? await opts.divide(starts) : null,
      joint = { symbols: 0, covered: 0, lost: new Int32Array(input.table.length) };
    if (opts.cancelled && opts.cancelled()) return null;
    const join = p => {
      const x = parts.find(x => p >= x.from && p < x.to);
      if (!x) return p;
      const j = lowerBound(x.S, x.S.length, p),
        t = lowerBound(x.stops, x.stops.length, p);
      if (!(j < x.S.length && x.S[j] === p) && !(t < x.stops.length && x.stops[t] === p)) return p;
      S.append(x.S.subarray(j));
      E.append(x.E.subarray(j));
      K.append(x.K.subarray(j));
      x.counts.forEach((n, r) => {
        counts[r] += n;
      });
      for (let i = 0; i < j; i++) counts[x.K[i]]--;
      replaced(input, x.S, x.E, 0, j, -1, x.sums);
      joint.symbols += x.sums.symbols;
      joint.covered += x.sums.covered;
      joint.lost.forEach((_, i) => {
        joint.lost[i] += x.sums.lost[i];
      });
      joints.push([S.n - (x.S.length - j), S.n]);
      stopCount += x.stops.length - t;
      if (stops.n + x.stops.length - t <= MAX_ZONES) stops.append(x.stops.subarray(t));
      else for (let i = t; i < x.stops.length && stops.n < MAX_ZONES; i++) stops.push(x.stops[i]);
      return x.next;
    };
    const joints = [];
    const choose = chooser(input, rules);
    // As long as the tree is enough, the reading does not go through the rules
    const ground = opts.plain ? null : firstRule(input, rules);
    const past = opts.from ? replay(input, opts.from, compiled, { S, E, K, stops }) : null;
    let span = null;
    const glide = p => {
      if (span === null || p >= span.stop || p < span.from - GUARD) span = ground.at(p);
      if (p < span.from || p >= span.end || limit(p) < 0) return p;
      const { tree } = span,
        { raw } = tree,
        end = Math.min(span.end, limit(p) - GUARD, p + (past === null && parts === null ? 1 << 18 : 1)),
        { rule, len } = tree,
        { roots } = ground;
      let { T } = tree;
      while (p < end && S.n <= room) {
        const q = p - REACH;
        let n = 0;
        for (let root = 0; root < roots; root++) {
          n = T[root];
          while (n > 0) {
            const d = T[n];
            n = T[n + 1 + (d >= 0 ? raw[q + d] : raw[q + ((-1 - d) >> 8)] === raw[q + ((-1 - d) & 255)] ? 1 : 0)];
          }
          if (n === 0) {
            n = tree.grow(p, root);
            T = tree.T;
          }
          if (n !== -2) break;
        }
        const l = len[~n];
        if (l === 0) return p;
        const r = rule[~n];
        S.push(p);
        E.push((p += l));
        K.push(r);
        counts[r]++;
      }
      return p;
    };
    let stopCount = 0,
      clock = Date.now(),
      at = 0,
      seek = -1; // seek: where to look for the resume point from, or -1 while reading
    let p = starts.length ? starts[0] : size;
    if (opts.part) {
      // This thread only reads [from, to[. A bad start shows because it stops at once: try further on then
      p = opts.part.from;
      at = lowerBound(starts, starts.length, p + 1);
    }
    let tries = 0;
    for (let loops = 0; p < size;) {
      if (opts.part && seek < 0 && p >= opts.part.to) break;
      if (opts.part && stopCount && S.n < 200 && tries < 200) {
        S.n = E.n = K.n = stops.n = stopCount = 0;
        counts.fill(0);
        seek = -1;
        p = opts.part.from + ++tries;
        at = lowerBound(starts, starts.length, p + 1);
      }
      if (seek < 0 && parts !== null) {
        const from = p;
        p = join(p);
        if (p !== from) {
          while (at < starts.length && starts[at] <= p) at++;
          continue;
        }
      }
      if (seek < 0 && past !== null) {
        const from = p;
        p = past.jump(p);
        if (p >= size) break;
        if (p - from > 1000000) loops |= 255; // a long jump deserves a look at the clock
      }
      if (seek < 0 && ground !== null) {
        const from = p;
        p = glide(p);
        if ((past !== null || parts !== null) && p > from) continue;
      }
      if (p >= size) break;
      if ((++loops & 255) === 0 && Date.now() - clock > SLICE) {
        if (opts.progress) opts.progress(p / size);
        await pause();
        if (opts.cancelled && opts.cancelled()) return null;
        clock = Date.now();
      }
      if (seek < 0) {
        const most = limit(p);
        let e = -1;
        if (most >= 0)
          for (const x of choose(p)) {
            if (x.c.dead || (e = x.c.match(p)) < 0) continue;
            if (e > most) {
              e = -1;
              continue;
            }
            S.push(p);
            E.push(e);
            K.push(x.r);
            counts[x.r]++;
            break;
          }
        if (S.n > room) {
          compiled[counts.indexOf(Math.max(...counts))].flooded = true;
          return runChain(input, compiled, opts);
        }
        if (e >= 0) {
          p = e;
          continue;
        }
        const known = most < 0 || !rules.some(x => x.c.covers(p));
        if (!known) {
          if (past === null) stopCount++;
          if (stops.n < MAX_ZONES) stops.push(p);
        }
        at = lowerBound(starts, starts.length, p + 1, at);
        if (known || !resume) {
          p = at < starts.length ? starts[at] : size;
          continue;
        }
        seek = p;
      }
      const next = at < starts.length ? starts[at] : size,
        q = resume.dead ? -1 : resume.next(seek);
      if (q < 0 || q >= next) {
        p = next;
        seek = -1;
        continue;
      }
      const e = resume.match(q);
      if (e < 0) {
        seek = q + 1;
        continue;
      }
      p = Math.min(e, next);
      seek = -1;
    }
    if (opts.part) {
      const sums = { symbols: 0, covered: 0, lost: new Int32Array(input.table.length) };
      replaced(input, S.a, E.a, 0, S.n, 1, sums);
      return {
        ...opts.part,
        next: p,
        S: S.done(),
        E: E.done(),
        K: K.done(),
        stops: stops.done(),
        counts,
        sums,
        bad: stopCount > stops.n || rules.some(x => x.c.exhausted)
      };
    }
    if (parts !== null) {
      let i = 0;
      for (const [a, b] of joints.concat([[S.n, S.n]])) {
        replaced(input, S.a, E.a, i, a, 1, joint);
        i = b;
      }
    }
    if (past !== null) {
      past.finish();
      // A rule that became too costly, or too many stops: the partial reading no longer holds, read everything
      if (rules.some(x => x.c.exhausted) || stops.n >= MAX_ZONES)
        return runChain(input, compiled, { ...opts, from: null });
      stopCount = stops.n;
      past.counts.forEach((n, r) => {
        counts[r] = n;
      });
    }
    const zones = await regions(input, compiled, counts, opts);
    if (!zones) return null;
    const l = stack(
      input,
      {
        S: S.done(),
        E: E.done(),
        K: K.done(),
        rule: 0,
        sums: past !== null ? past.sums : parts !== null ? joint : null
      },
      zones,
      compiled,
      counts
    );
    if (past !== null) l.dirty = { from: opts.from, ranges: past.dirty.done() };
    l.stops = stops.done();
    l.stopCount = stopCount;
    return l;
  }

  /* A glimpse of what runChain will give between two positions, while waiting for the rest. The reading guesses where to
   * start: the first matches may be wrong, then it falls back on the real one. Returns null if there is nothing to show. */
  async function glimpse(input, compiled, { from, to, ...opts }) {
    if (compiled.some(c => c && c.each)) return null;
    const r = await runChain(input, compiled, { ...opts, plain: true, part: { from, to } });
    if (!r || !r.S.length) return null;
    return stack(input, { S: r.S, E: r.E, K: r.K, rule: 0 }, [], compiled, r.counts);
  }

  /* Finds out why some rules were never used: a place where one of them matches, but where another one, placed higher,
   * was chosen. compiled: the rules to examine, null for the others. Returns a list { r, by, p }
   * (indices in the layer, position), or null if the calculation was interrupted. */
  async function findMasked(layer, compiled, opts = {}) {
    const input = layer.below,
      { S, K } = layer,
      out = [];
    let rules = compiled.map((c, r) => ({ c, r })).filter(x => x.c);
    for (const x of rules) if (!(await x.c.prepare(opts))) return null;
    if (K === null) return out;
    // The tree says at once whether one of them matches. It cannot point to a rule placed before the one that was used:
    // that rule would have been used itself
    let choose = chooser(input, rules),
      clock = Date.now(),
      ground = opts.plain ? null : firstRule(input, rules),
      span = null,
      low = null;
    const sieve = () => {
      low = new Uint8Array(256);
      for (const x of rules)
        for (const o of x.c.openings) for (let v = 0; v < 256; v++) if (!o.length || o[0][v] === 1) low[v] = 1;
    };
    if (ground !== null) sieve();
    const { raw } = input.doc,
      last = opts.range ? opts.range[1] : S.length;
    if (opts.divide && rules.length) {
      const found = await opts.divide(rules.map(x => x.r));
      if (opts.cancelled && opts.cancelled()) return null;
      // Each rule has its first place; the slices follow each other in the order of the file
      if (found) {
        const seen = new Set();
        return found.flat().filter(x => !seen.has(x.r) && seen.add(x.r));
      }
    }
    for (let i = opts.range ? opts.range[0] : 0; i < last && rules.length; i++) {
      if ((i & 1023) === 0 && Date.now() - clock > SLICE) {
        await pause();
        if (opts.cancelled && opts.cancelled()) return null;
        clock = Date.now();
      }
      if (ground !== null) {
        const p = S[i];
        if (span === null || p >= span.stop || p < span.from - GUARD) span = ground.at(p);
        if (p < span.stop && low[raw[p]] === 0) continue;
        if (p >= span.from && p < span.end) {
          let id = 1;
          for (let root = 0; root < ground.roots && id === 1; root++) id = span.tree.find(p, root);
          if (id === 1) continue;
        }
      }
      for (const x of choose(S[i])) {
        if (x.r <= K[i] || x.c.dead || x.c.match(S[i]) < 0) continue;
        out.push({ r: x.r, by: K[i], p: S[i] });
        rules = rules.filter(y => y !== x);
        choose = chooser(input, rules);
        if (ground !== null) {
          ground = firstRule(input, rules);
          span = null;
          sieve();
        }
        i--; // another rule may match at the same place
        break;
      }
    }
    return out;
  }

  /* Groups the stops of a sequential reading by their first n symbols, written as a pattern.
   * Returns [pattern, number of stops, first stop], from the most frequent to the rarest. */
  async function groupStops(layer, n) {
    const { stops } = layer,
      all = new Map();
    let clock = Date.now();
    for (let i = 0; i < stops.length; i++) {
      if ((i & 1023) === 0 && Date.now() - clock > SLICE) {
        await pause();
        clock = Date.now();
      }
      const key = stopKey(layer, stops[i], n),
        g = all.get(key);
      if (g) g[1]++;
      else all.set(key, [key, 1, stops[i]]);
    }
    return [...all.values()].sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  }
  const stopKey = (layer, p, n) => literal(layer.doc, layer.below, p, layer.below.advance(p, n, layer.doc.raw.length));

  /* Applies the rules one after the other: each one reads what the previous ones created.
   * steps[i] is the layer as rule i sees it; steps[rules.length] is the result.
   * compile(rule, layer, index) returns a compiled rule, or null to skip it.
   * opts.known(layer, i) can return a step already calculated, opts.keep(layer, i, next) can keep it. */
  async function runOrdered(input, rules, compile, opts = {}) {
    const steps = [input],
      used = [],
      counts = [];
    for (let r = 0; r < rules.length; r++) {
      const from = steps[r],
        c = compile(rules[r], from, r);
      let to = from;
      if (c) {
        to = opts.known && opts.known(from, r);
        if (!to) {
          to = await runLayer(from, [c], opts);
          if (!to) return null;
          if (opts.keep) opts.keep(from, r, to);
        }
      }
      steps.push(to);
      used.push(c ? to.compiled[0] : null);
      counts.push(c ? to.counts[0] : 0);
    }
    return { layer: steps[rules.length], steps, used, counts };
  }

  // Sequences matched by a single rule, without overlap
  async function findAll(input, c, opts = {}) {
    const starts = [],
      ends = [],
      limit = opts.limit || Infinity;
    if (!(await c.prepare(opts))) return null;
    const { range } = opts,
      size = input.doc.raw.length,
      until = range ? range[1] : size,
      began = Date.now();
    let clock = began,
      loops = 0,
      parts = range || !opts.divide ? null : undefined; // undefined: not requested yet
    for (let p = c.next(range ? range[0] : 0); p >= 0 && p < until;) {
      // A search that takes time is shared. In another thread's part, all that follows a place where it was still searching is right
      if (parts === undefined && clock - began >= (opts.patience ?? 30)) {
        parts = await opts.divide(p);
        if (opts.cancelled && opts.cancelled()) return null;
      }
      const x = parts ? parts.find(x => p >= x.from && p < x.to) : null;
      if (x) {
        const k = lowerBound(x.starts, x.starts.length, p);
        if (k === 0 || x.ends[k - 1] <= p) {
          for (let i = k; i < x.starts.length; i++) {
            starts.push(x.starts[i]);
            ends.push(x.ends[i]);
            if (starts.length >= limit) return { starts, ends, truncated: true };
          }
          p = c.next(Math.max(x.truncated ? p : x.to, x.ends.length ? x.ends[x.ends.length - 1] : 0));
          if (x.truncated) parts = null;
          continue;
        }
      }
      if ((++loops & 127) === 0 && Date.now() - clock > SLICE) {
        await pause();
        if (opts.cancelled && opts.cancelled()) return null;
        clock = Date.now();
      }
      if (c.dead) return range ? null : { starts, ends, error: tr(COSTLY_MESSAGE) };
      const e = c.match(p);
      if (e >= 0) {
        starts.push(p);
        ends.push(e);
        if (starts.length >= limit)
          return range
            ? {
                from: range[0],
                to: range[1],
                starts: Uint32Array.from(starts),
                ends: Uint32Array.from(ends),
                truncated: true
              }
            : { starts, ends, truncated: true };
      }
      p = c.next(e < 0 ? p + 1 : e);
    }
    if (range)
      return c.exhausted
        ? null
        : { from: range[0], to: range[1], starts: Uint32Array.from(starts), ends: Uint32Array.from(ends) };
    return c.exhausted ? { starts, ends, costly: c.exhausted } : { starts, ends };
  }

  // Writes the literal pattern of a range. layer.at(p) returns the character marked at p, or null
  function literal(doc, layer, a, b) {
    const out = [];
    let text = '';
    const flush = () => {
      if (text) {
        out.push('"' + text + '"');
        text = '';
      }
    };
    for (let p = a; p < b;) {
      const m = layer.at(p),
        t = doc.raw[p];
      if (m) {
        flush();
        out.push('<' + nameOf(m.t) + '>');
        p = m.e;
        continue;
      }
      p++;
      if (doc.mode === 'bytes') out.push(hex2(t));
      else
        text +=
          t === 10
            ? '\\n'
            : t === 13
              ? '\\r'
              : t === 9
                ? '\\t'
                : t === 34
                  ? '\\"'
                  : t === 92
                    ? '\\\\'
                    : t < 32
                      ? '\\x' + hex2(t)
                      : String.fromCodePoint(t);
    }
    flush();
    return out.join(' ');
  }

  // Renames <Old> to <New> in a pattern, without touching quoted texts.
  // accept(local), if given, chooses the references to rename; local: written <+Old>
  function renameIn(src, from, to, accept) {
    return (src || '').replace(/"(?:\\.|[^"\\])*"|<(\+?)([^\s<>="+[\]]+)(?=\[\d+\]>|[>=])/g, (m, plus, name) =>
      name === from && (!accept || accept(plus === '+')) ? '<' + plus + to : m
    );
  }

  /* A layer and all those below it, described for another thread: its arrays, and what is needed to compile its rules again. */
  function pack(layer) {
    const list = [];
    for (let l = layer; l.below; l = l.below)
      list.unshift({
        S: l.S,
        E: l.E,
        K: l.K,
        rule: l.k0 - l.below.table.length,
        zones: l.zones,
        counts: l.counts,
        sums: l.sums,
        rules: packRules(l.compiled)
      });
    return list;
  }
  const packRules = compiled => compiled.map(c => c && { rule: c.rule, known: c.known });
  const unpackRules = (list, input, tables) =>
    list.map(x => x && compileRule(x.rule, input, input.doc, x.known.names, x.known.groups, tables));
  function unpack(list, doc, tables) {
    let l = baseLayer(doc);
    for (const x of list) l = stack(l, x, x.zones, unpackRules(x.rules, l, tables), x.counts);
    return l;
  }

  const allNames = () => names;
  function setNames(list) {
    for (let i = names.length; i < list.length; i++) idOf(list[i]);
  }

  const BY_MARK = 0xffffffff; // see layout, in session.js
  const api = {
    actionText,
    symbolsNamed,
    insertPieces,
    findPlaces,
    Places,
    MAX_NAMED,
    shapeOf,
    glimpse,
    BY_MARK,
    pack,
    packRules,
    unpack,
    unpackRules,
    SHARED,
    alloc,
    NAMED,
    PatternError,
    COSTLY_MESSAGE,
    MAX_MARKS,
    MAX_ZONES,
    Grow,
    inSlices,
    isName: id => id >= NAMED,
    parse,
    parseExpr,
    parseTable,
    renameTable,
    validTable,
    compileRule,
    expandRule,
    renamePiece,
    runChain,
    retell,
    findMasked,
    groupStops,
    stopKey,
    leads,
    findLinks,
    translateLinked,
    dress,
    lowerBound,
    zonesOf,
    firstFrom,
    makeDoc,
    baseLayer,
    runLayer,
    runOrdered,
    findAll,
    translate,
    describe,
    preview,
    HEX,
    rawLabel,
    markLabel,
    labelLen,
    literal,
    renameIn,
    rawHex,
    rawText,
    number,
    dateText,
    nameOf,
    idOf,
    allNames,
    setNames,
    validName,
    hex2,
    pause
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
