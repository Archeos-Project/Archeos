/* Archeos: studying symbols whose meaning is unknown.
 *
 * It counts, finds what repeats, and describes what a few examples have in common. It knows nothing about
 * languages or formats: whatever it finds is a remark about this file, and people decide what to make of it.
 *
 * A text is read as a list of tokens: a raw value, or the identifier of a character that rules created.
 */
(function (root) {
  'use strict';
  const E = root.Engine || require('./engine.js');

  const MOST = 4e6, // symbols counted
    MOST_REPEATS = 1e6, // symbols searched for repetitions
    SHOWN = 200, // lines of an answer
    TRIED = 400, // sequences examined closely for these lines
    MOST_EXAMPLES = 50,
    MOST_LONG = 1000; // symbols in an example

  /* ---------- Reading ---------- */

  /* The tokens of a layer in some ranges, [[start, end], …], sorted and without overlap.
   * T the tokens, P where they start, B the number of tokens before each range, then their total.
   * Returns null if it was interrupted. */
  async function read(layer, ranges, { most = MOST, cancelled } = {}) {
    const { raw } = layer.doc,
      room = Math.min(
        most,
        ranges.reduce((n, [a, b]) => n + b - a, 0)
      ),
      T = new Uint32Array(room),
      P = new Uint32Array(room),
      B = [0];
    let n = 0,
      r = 0,
      p = ranges.length ? layer.down(ranges[0][0]) : 0;
    const more = () => {
      for (let i = 0; i < 4096; i++) {
        if (r >= ranges.length || n >= room) return false;
        if (p >= ranges[r][1]) {
          B.push(n);
          if (++r < ranges.length) p = Math.max(p, layer.down(ranges[r][0]));
          continue;
        }
        const m = layer.at(p);
        T[n] = m ? m.t : raw[p];
        P[n++] = m ? m.s : p;
        p = m ? m.e : p + 1;
      }
      return true;
    };
    if (!(await E.inSlices(more, cancelled))) return null;
    const cut = r < ranges.length && p < ranges[ranges.length - 1][1];
    if (r < ranges.length && B[B.length - 1] < n) B.push(n);
    return { layer, T: T.subarray(0, n), P: P.subarray(0, n), B, n, cut };
  }
  const endOf = (text, i) => text.layer.up(text.P[i] + 1);
  // Tokens i to j, written as a pattern
  const write = ({ layer, P }, i, j) => E.literal(layer.doc, layer, P[i], layer.up(P[j - 1] + 1));

  /* ---------- Statistics ---------- */

  // How many times each token is there, and how many of them start or end a range
  function tally(text) {
    const { T, B, n } = text,
      all = new Map();
    for (let i = 0; i < n; i++) {
      const x = all.get(T[i]);
      if (x) x.count++;
      else all.set(T[i], { t: T[i], i, count: 1, first: 0, last: 0 });
    }
    for (let r = 0; r + 1 < B.length; r++)
      if (B[r] < B[r + 1]) {
        all.get(T[B[r]]).first++;
        all.get(T[B[r + 1] - 1]).last++;
      }
    return all;
  }
  const BY = {
    often: (a, b) => b.count - a.count || a.i - b.i,
    rare: (a, b) => a.count - b.count || a.i - b.i,
    // In proportion: a symbol always found at the start of its group comes before a frequent one that often is
    first: (a, b) => b.first / b.count - a.first / a.count || b.count - a.count,
    last: (a, b) => b.last / b.count - a.last / a.count || b.count - a.count
  };
  function symbols(text, by = 'often') {
    const all = [...(text.tally = text.tally || tally(text)).values()],
      list = by === 'first' || by === 'last' ? all.filter(x => x[by]) : all;
    return {
      total: text.n,
      kinds: all.length,
      once: all.filter(x => x.count === 1).length,
      ranges: text.B.length - 1,
      cut: text.cut,
      most: all.reduce((m, x) => Math.max(m, x.count), 0),
      listed: list.length,
      rows: list
        .sort(BY[by])
        .slice(0, SHOWN)
        .map(x => ({ ...x, key: write(text, x.i, x.i + 1) }))
    };
  }

  /* What comes just before and just after a token, inside a range.
   * times: how many times more often than if symbols were shuffled. */
  function around(text, t, most = 8) {
    const { T, B, n } = text,
      all = (text.tally = text.tally || tally(text)),
      sides = [new Map(), new Map()],
      total = all.has(t) ? all.get(t).count : 0;
    const add = (side, i) => {
      const x = side.get(T[i]);
      if (x) x.count++;
      else side.set(T[i], { i, count: 1 });
    };
    for (let r = 0; r + 1 < B.length; r++)
      for (let i = B[r]; i < B[r + 1]; i++)
        if (T[i] === t) {
          if (i > B[r]) add(sides[0], i - 1);
          if (i + 1 < B[r + 1]) add(sides[1], i + 1);
        }
    const [before, after] = sides.map(side =>
      [...side]
        .sort((a, b) => b[1].count - a[1].count || a[1].i - b[1].i)
        .slice(0, most)
        .map(([u, x]) => ({
          key: write(text, x.i, x.i + 1),
          count: x.count,
          times: (x.count * n) / (total * all.get(u).count)
        }))
    );
    return { total, before, after, kinds: sides.map(s => s.size) };
  }

  /* ---------- Sequences that repeat ---------- */

  /* The suffixes of s, sorted, and how many symbols each one shares with the previous one.
   * Suffixes are sorted by their first symbol, then by 2, 4, 8… symbols, from the order of their halves. */
  async function suffixes(s, kinds, cancelled) {
    const n = s.length,
      stop = async () => {
        await E.pause();
        return !!cancelled && cancelled();
      };
    const sa = new Int32Array(n);
    let rank = Int32Array.from(s),
      sa2 = new Int32Array(n),
      next = new Int32Array(n);
    const count = new Int32Array(Math.max(n, kinds) + 1);
    const sort = (from, most) => {
      count.fill(0, 0, most + 1);
      for (let i = 0; i < n; i++) count[rank[i] + 1]++;
      for (let i = 0; i < most; i++) count[i + 1] += count[i];
      for (let i = 0; i < n; i++) sa[count[rank[from[i]]]++] = from[i];
    };
    for (let i = 0; i < n; i++) sa2[i] = i;
    sort(sa2, kinds);
    let most = kinds;
    for (let h = 1; h <= n; h *= 2) {
      if (await stop()) return null;
      let k = 0;
      for (let i = Math.max(0, n - h); i < n; i++) sa2[k++] = i;
      for (let i = 0; i < n; i++) if (sa[i] >= h) sa2[k++] = sa[i] - h;
      sort(sa2, most);
      let r = 0;
      if (n) next[sa[0]] = 0;
      for (let i = 1; i < n; i++) {
        const a = sa[i - 1],
          b = sa[i];
        if (rank[a] !== rank[b] || (a + h < n ? rank[a + h] : -1) !== (b + h < n ? rank[b + h] : -1)) r++;
        next[b] = r;
      }
      [rank, next] = [next, rank];
      most = r + 1;
      if (most >= n) break;
    }
    if (await stop()) return null;
    sa2 = next = null;
    const lcp = new Int32Array(n);
    for (let i = 0, h = 0; i < n; i++) {
      if (!rank[i]) {
        h = 0;
        continue;
      }
      const j = sa[rank[i] - 1];
      while (i + h < n && j + h < n && s[i + h] === s[j + h]) h++;
      lcp[rank[i]] = h;
      if (h) h--;
    }
    return { sa, lcp };
  }

  /* Everything that is there at least twice and cannot be made longer without losing an occurrence:
   * from place a[x] to b[x] of the sorted suffixes, all start with the same l[x] symbols. */
  async function repetitions(text, cancelled) {
    const n = Math.min(text.n, MOST_REPEATS),
      { T, B } = text,
      kinds = new Map(),
      parts = B.length - 1;
    // Ranges are separated by symbols that are never found twice, so that no sequence goes across
    const s = new Int32Array(n + parts),
      at = new Int32Array(n + parts);
    let m = 0;
    for (let i = 0; i < n; i++) if (!kinds.has(T[i])) kinds.set(T[i], kinds.size);
    let last = kinds.size;
    for (let r = 0; r < parts; r++) {
      for (let i = B[r]; i < Math.min(n, B[r + 1]); i++) {
        s[m] = kinds.get(T[i]);
        at[m++] = i;
      }
      s[m] = last++;
      at[m++] = -1;
    }
    const seq = s.subarray(0, m),
      sorted = await suffixes(seq, last, cancelled);
    if (!sorted) return null;
    const { sa, lcp } = sorted,
      a = [],
      b = [],
      l = [],
      left = new Int32Array(m + 1), // changes of the previous symbol, from the first sorted suffix
      same = new Int32Array(m + 1); // identical symbols from here on
    for (let i = 1; i < m; i++)
      left[i] = left[i - 1] + (sa[i] && sa[i - 1] && seq[sa[i] - 1] === seq[sa[i - 1] - 1] ? 0 : 1);
    for (let i = m - 1; i >= 0; i--) same[i] = i + 1 < m && seq[i] === seq[i + 1] ? same[i + 1] + 1 : 1;
    const open = [[0, 0]]; // [start, shared symbols]
    for (let i = 1; i <= m; i++) {
      const v = i < m ? lcp[i] : 0;
      let from = i - 1;
      while (open[open.length - 1][1] > v) {
        const [x, len] = open.pop();
        if (left[i - 1] > left[x]) {
          a.push(x);
          b.push(i);
          l.push(len);
        }
        from = x;
      }
      if (open[open.length - 1][1] < v) open.push([from, v]);
      if ((i & 0xffff) === 0) {
        await E.pause();
        if (cancelled && cancelled()) return null;
      }
    }
    return { seq, at, sa, same, a, b, l, n };
  }

  // If this is a shorter sequence, several times in a row: the size of that one. Otherwise, its own size
  function unitOf({ seq, same }, p, len) {
    if (same[p] >= len) return 1;
    const short = Math.min(len, 64),
      back = [0];
    for (let i = 1, k = 0; i < short; i++) {
      while (k && seq[p + i] !== seq[p + k]) k = back[k - 1];
      if (seq[p + i] === seq[p + k]) k++;
      back.push(k);
    }
    const step = short - back[short - 1];
    if (step * 2 > short) return len;
    for (let i = short; i < len; i++) if (seq[p + i] !== seq[p + i - step]) return len;
    return step;
  }

  const WORTH = {
    covers: (count, len, n) => Math.min(count * len, n),
    often: count => count,
    long: (count, len) => len
  };
  /* The sequences that repeat, of at least min symbols. by: covers (the most symbols of the text), often, long.
   * What is repeated in a row counts as one sequence several times. A piece of a listed sequence that is hardly ever
   * found elsewhere is left out. */
  async function repeats(text, { min = 3, by = 'covers' } = {}, cancelled) {
    const all = (text.repeats = text.repeats || (await repetitions(text, cancelled)));
    if (!all) return null;
    const { seq, at, sa, a, b, l } = all,
      worth = WORTH[by],
      order = [];
    for (let x = 0; x < l.length; x++) if (l[x] >= min) order.push(x);
    const value = Float64Array.from(l, (len, x) => worth(b[x] - a[x], len, seq.length));
    order.sort((x, y) => value[y] - value[x] || l[y] - l[x] || x - y);
    const found = [],
      units = new Map(); // sequences seen in a row: longer rows only find them again
    let i = 0;
    const more = () => {
      if (i >= order.length || found.length >= TRIED) return false;
      const x = order[i++],
        p = sa[a[x]];
      let len = unitOf(all, p, l[x]);
      if (len < min) return true;
      const starts = sa.slice(a[x], b[x]).sort();
      // When all occurrences overlap, what repeats is what separates them
      if (starts[starts.length - 1] < starts[0] + len)
        for (let j = 1; j < starts.length; j++) len = Math.min(len, starts[j] - starts[j - 1]);
      if (len < min) return true;
      // Occurrences that overlap count once
      const kept = [];
      let end = -1;
      for (const q of starts)
        if (q >= end) {
          kept.push(q);
          end = q + len;
        }
      const one = { len, kept, value: worth(kept.length, len, seq.length) };
      if (len < l[x]) {
        const key = seq.subarray(p, p + Math.min(len, 256)).join() + '/' + len,
          old = units.get(key);
        if (old) {
          if (old.kept.length < kept.length) Object.assign(old, one);
          return true;
        }
        units.set(key, one);
      }
      found.push(one);
      return true;
    };
    if (!(await E.inSlices(more, cancelled))) return null;
    found.sort((x, y) => y.value - x.value || y.len - x.len || x.kept[0] - y.kept[0]);
    const rows = [];
    for (const f of found) {
      // Two units for each symbol, so that a piece is never found astride
      const shape = Array.from(seq.subarray(f.kept[0], f.kept[0] + Math.min(f.len, 256)), v =>
        String.fromCharCode(v >> 15, 0x8000 | (v & 0x7fff))
      ).join('');
      if (rows.some(r => r.kept.length >= f.kept.length * 0.8 && r.shape.includes(shape))) continue;
      rows.push({ ...f, shape });
      if (rows.length === SHOWN) break;
    }
    text.rows = rows.map(r => ({ len: r.len, kept: r.kept.map(q => at[q]) }));
    return {
      total: Math.min(text.n, all.n),
      cut: text.cut || text.n > all.n,
      rows: text.rows.map(({ len, kept }) => ({
        len,
        count: kept.length,
        key: write(text, kept[0], kept[0] + Math.min(len, 40)),
        whole: len <= 40
      }))
    };
  }

  // Where the occurrences of a token, or of a listed sequence, are
  function places(text, { t, row }) {
    const starts = [],
      ends = [];
    if (row !== undefined) {
      const x = text.rows && text.rows[row];
      if (!x) return null;
      for (const i of x.kept) {
        starts.push(text.P[i]);
        ends.push(endOf(text, i + x.len - 1));
      }
    } else
      for (let i = 0; i < text.n; i++)
        if (text.T[i] === t) {
          starts.push(text.P[i]);
          ends.push(endOf(text, i));
        }
    return { starts: Uint32Array.from(starts), ends: Uint32Array.from(ends) };
  }

  /* ---------- What examples have in common ---------- */

  // The longest list of tokens found in the same order in both
  function shared(a, b) {
    const w = b.length + 1,
      L = new Uint16Array((a.length + 1) * w),
      out = [];
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    for (let i = 0, j = 0; i < a.length && j < b.length;)
      if (a[i] === b[j]) {
        out.push(a[i++]);
        j++;
      } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
      else j++;
    return out;
  }

  /* Describes several lists of tokens by what they share. Returns pieces, in order:
   * { same: [tokens] }, or { min, max, seen: Set of tokens } for what changes. */
  function common(lists) {
    const out = [];
    const same = t => {
      const last = out[out.length - 1];
      if (last && last.same) last.same.push(t);
      else out.push({ same: [t] });
    };
    // What changes, one part for each list
    const change = parts => {
      const sizes = parts.map(p => p.length),
        [min, max] = [Math.min(...sizes), Math.max(...sizes)];
      if (!max) return;
      if (min < max) out.push({ min, max, seen: new Set(parts.flat()) });
      else
        for (let i = 0; i < max; i++) {
          const seen = new Set(parts.map(p => p[i]));
          if (seen.size === 1) same(parts[0][i]);
          else out.push({ min: 1, max: 1, seen });
        }
    };
    const least = Math.min(...lists.map(l => l.length)),
      agree = at => lists.every(l => l[at(l)] === lists[0][at(lists[0])]);
    // Lists of the same size are compared place by place
    if (lists.every(l => l.length === least)) {
      change(lists);
      return out;
    }
    let head = 0,
      tail = 0;
    while (head < least && agree(() => head)) head++;
    while (tail < least - head && agree(l => l.length - 1 - tail)) tail++;
    lists[0].slice(0, head).forEach(same);
    const middles = lists.map(l => l.slice(head, l.length - tail)),
      steps = middles.reduce(shared),
      at = middles.map(() => 0);
    for (const t of steps) {
      const parts = middles.map((l, x) => {
        const from = at[x],
          to = l.indexOf(t, from);
        at[x] = to + 1;
        return l.slice(from, to);
      });
      change(parts);
      same(t);
    }
    change(middles.map((l, x) => l.slice(at[x])));
    lists[0].slice(lists[0].length - tail).forEach(same);
    return out;
  }

  /* The pattern that fits every example, and nothing more is claimed about it.
   * open: what changes can be any symbol; otherwise, only the symbols seen there.
   * Returns { pattern, sizes }, or { problem: 'few' | 'long' }. */
  async function pattern(layer, ranges, { open = false } = {}) {
    const texts = [];
    for (const r of ranges.slice(0, MOST_EXAMPLES)) texts.push(await read(layer, [r], { most: MOST_LONG + 1 }));
    if (texts.length < 2) return { problem: 'few' };
    if (texts.some(t => t.n > MOST_LONG)) return { problem: 'long' };
    const where = new Map(); // an occurrence of each token, to write it
    for (const x of texts) for (let i = 0; i < x.n; i++) if (!where.has(x.T[i])) where.set(x.T[i], [x, i]);
    const one = t => write(where.get(t)[0], where.get(t)[1], where.get(t)[1] + 1),
      times = (min, max) => (min === max ? (min === 1 ? '' : `{${min}}`) : `{${min},${max}}`),
      out = [];
    for (const piece of common(texts.map(x => Array.from(x.T)))) {
      const last = out[out.length - 1];
      if (piece.same) out.push({ text: joined(piece.same.map(one)) });
      else {
        const body = open ? '.' : `[${[...piece.seen].map(one).sort().join(' ')}]`;
        if (last && last.body === body) {
          last.min += piece.min;
          last.max += piece.max;
        } else out.push({ body, min: piece.min, max: piece.max });
      }
    }
    return {
      pattern: out.map(x => x.text || x.body + times(x.min, x.max)).join(' '),
      sizes: texts.map(x => x.n)
    };
  }
  // Texts that follow each other are written in the same quotation marks
  const joined = list => list.join(' ').replace(/(?<!\\)((?:\\\\)*)" "/g, '$1');

  const api = { read, symbols, around, repeats, places, common, pattern, MOST_EXAMPLES, MOST_LONG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Study = api;
})(typeof self !== 'undefined' ? self : this);
