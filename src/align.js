/* Archeos: aligning two files.
 *
 * Both are read with the same rules, and what is compared is the result: two characters of the same name are read
 * alike even if their content differs, for example an instruction whose target moved. Parts that changed place are
 * recognized. Nothing is known about what the files are.
 *
 * A text is what Study.read returns: T the tokens, P where they start, n how many.
 */
(function (root) {
  'use strict';
  const E = root.Engine || require('./engine.js');

  const MOST_CELLS = 4e6, // size of a gap compared symbol by symbol
    NEAR = 8; // neighbours that must agree for a place to be sure

  // What each token contains, summed up in a number
  async function contents(text, cancelled) {
    const { T, P, n, layer } = text,
      { raw } = layer.doc,
      H = new Uint32Array(n);
    let i = 0;
    const more = () => {
      for (const to = Math.min(n, i + 4096); i < to; i++) {
        const e = i + 1 < n ? P[i + 1] : layer.up(P[i] + 1);
        let h = Math.imul(T[i] ^ 0x9e3779b9, 0x85ebca6b);
        if (E.isName(T[i])) for (let p = P[i]; p < e; p++) h = Math.imul(h ^ raw[p], 0x01000193);
        H[i] = h ^ (h >>> 15);
      }
      return i < n;
    };
    return (await E.inSlices(more, cancelled)) ? H : null;
  }

  /* For each token of a, the one of b it corresponds to, or -1.
   * The surest matches come first: long sequences found only once in each file. They then grow in both directions, and
   * shorter ones are looked for in what is left. */
  async function match(a, b, cancelled) {
    const to = new Int32Array(a.n).fill(-1),
      from = new Int32Array(b.n).fill(-1);
    const link = (i, j) => {
      to[i] = j;
      from[j] = i;
    };
    const stop = async () => {
      await E.pause();
      return !!cancelled && cancelled();
    };
    const grow = (i, j) => {
      for (let x = i, y = j; x < a.n && y < b.n && to[x] < 0 && from[y] < 0 && a.T[x] === b.T[y]; x++, y++) link(x, y);
      for (let x = i - 1, y = j - 1; x >= 0 && y >= 0 && to[x] < 0 && from[y] < 0 && a.T[x] === b.T[y]; x--, y--)
        link(x, y);
    };
    if (!a.n || !b.n) return { to, from };

    let bits = 10;
    while (1 << bits < 4 * Math.max(a.n, b.n) && bits < 25) bits++;
    const seenA = new Int32Array(1 << bits),
      seenB = new Int32Array(1 << bits);
    // Where each sequence of k tokens is: 0 nowhere, i + 1 only there, -1 in several places
    const index = (seen, K, taken, k) => {
      seen.fill(0);
      let h = 0,
        out = 1;
      for (let i = 1; i < k; i++) out = Math.imul(out, 0x01000193);
      for (let i = 0; i < K.length; i++) {
        if (i >= k) h = (h - Math.imul(K[i - k] + 1, out)) | 0;
        h = (Math.imul(h, 0x01000193) + K[i] + 1) | 0;
        const s = i - k + 1;
        if (s < 0 || taken[s] >= 0 || taken[i] >= 0) continue;
        const at = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> (32 - bits);
        seen[at] = seen[at] ? -1 : s + 1;
      }
    };
    for (const [key, k] of [
      ['H', 32],
      ['H', 12],
      ['T', 24],
      ['H', 6],
      ['T', 12]
    ]) {
      index(seenA, a[key], to, k);
      if (await stop()) return null;
      index(seenB, b[key], from, k);
      if (await stop()) return null;
      const found = [];
      for (let s = 0; s < seenA.length; s++) if (seenA[s] > 0 && seenB[s] > 0) found.push([seenA[s] - 1, seenB[s] - 1]);
      found.sort((x, y) => x[0] - y[0]);
      for (const [i, j] of found) {
        let same = to[i] < 0 && from[j] < 0;
        for (let d = 0; same && d < k; d++) same = a[key][i + d] === b[key][j + d];
        if (same) grow(i, j);
      }
      if (await stop()) return null;
    }
    // The start and the end of both files go together
    if (to[0] < 0 && from[0] < 0) grow(0, 0);
    if (to[a.n - 1] < 0 && from[b.n - 1] < 0) grow(a.n - 1, b.n - 1);

    // What is left between two matches that follow each other
    let i = 0;
    const more = () => {
      while (i < a.n && to[i] >= 0) i++;
      if (i >= a.n) return false;
      let end = i;
      while (end < a.n && to[end] < 0) end++;
      const lo = i ? to[i - 1] + 1 : 0,
        hi = end < a.n ? to[end] : b.n;
      let free = lo;
      while (free < hi && from[free] < 0) free++;
      if (free === hi && hi > lo) fill(i, end, lo, hi);
      i = end;
      return true;
    };
    // The longest list of tokens found in the same order in both, preferring those with the same content
    const fill = (a0, a1, b0, b1) => {
      const w = b1 - b0 + 1,
        h = a1 - a0;
      if (h * w > MOST_CELLS) return;
      const L = new Int32Array((h + 1) * w),
        value = (x, y) => (a.H[a0 + x] === b.H[b0 + y] ? 3 : a.T[a0 + x] === b.T[b0 + y] ? 2 : 0);
      for (let x = h - 1; x >= 0; x--)
        for (let y = w - 2; y >= 0; y--) {
          const v = value(x, y);
          L[x * w + y] = Math.max(L[(x + 1) * w + y], L[x * w + y + 1], v ? v + L[(x + 1) * w + y + 1] : 0);
        }
      const pairs = [];
      for (let x = 0, y = 0; x < h && y < w - 1;) {
        const v = value(x, y);
        if (v && L[x * w + y] === v + L[(x + 1) * w + y + 1]) pairs.push([x++, y++]);
        else if (L[(x + 1) * w + y] >= L[x * w + y + 1]) x++;
        else y++;
      }
      // A symbol alone in the middle of what changed is there by chance
      pairs.forEach(([x, y], p) => {
        const next = pairs[p + 1],
          last = pairs[p - 1],
          held =
            (next ? next[0] === x + 1 && next[1] === y + 1 : x === h - 1 && y === w - 2) ||
            (last ? last[0] === x - 1 && last[1] === y - 1 : x === 0 && y === 0);
        if (held || E.isName(a.T[a0 + x])) link(a0 + x, b0 + y);
      });
    };
    return (await E.inSlices(more, cancelled)) ? { to, from } : null;
  }

  // Matches that follow each other in both files: [start in a, start in b, length]
  function blocksOf({ to }) {
    const out = [];
    for (let i = 0; i < to.length;) {
      if (to[i] < 0) {
        i++;
        continue;
      }
      const s = i++;
      while (i < to.length && to[i] === to[i - 1] + 1) i++;
      out.push([s, to[s], i - s]);
    }
    return out;
  }
  // The blocks that stay in the same order in both files, choosing them so as to keep the most symbols
  function inOrder(blocks) {
    const rank = blocks.map((_, i) => i).sort((x, y) => blocks[x][1] - blocks[y][1]),
      best = new Array(blocks.length + 1).fill(-1), // the best chain that ends among the first ranks
      sum = new Float64Array(blocks.length),
      before = new Int32Array(blocks.length).fill(-1),
      at = new Int32Array(blocks.length);
    rank.forEach((x, r) => (at[x] = r + 1));
    let last = -1;
    blocks.forEach((block, x) => {
      let prev = -1;
      for (let r = at[x]; r > 0; r -= r & -r)
        if (best[r] >= 0 && (prev < 0 || sum[best[r]] > sum[prev])) prev = best[r];
      sum[x] = block[2] + (prev < 0 ? 0 : sum[prev]);
      before[x] = prev;
      for (let r = at[x]; r <= blocks.length; r += r & -r) if (best[r] < 0 || sum[best[r]] < sum[x]) best[r] = x;
      if (last < 0 || sum[x] > sum[last]) last = x;
    });
    const kept = new Set();
    for (let x = last; x >= 0; x = before[x]) kept.add(x);
    return kept;
  }

  /* Aligns two texts. Returns, in order, the differences of kinds:
   *   'added'    only in a          'removed'  only in b, seen from where it would be in a
   *   'changed'  one instead of the other
   *   'moved'    in both, elsewhere
   *   'content'  read alike, with another content
   * Each one is { kind, a, an, b, bn }: first token and number of tokens in each. */
  async function align(a, b, cancelled) {
    for (const x of [a, b]) if (!x.H) x.H = await contents(x, cancelled);
    if (!a.H || !b.H) return null;
    const m = await match(a, b, cancelled);
    if (!m) return null;
    const { to, from } = m,
      blocks = blocksOf(m),
      kept = inOrder(blocks),
      rows = [],
      count = { same: 0, content: 0, added: 0, removed: 0, moved: 0 };
    let i = 0,
      j = 0; // what precedes has been told
    const gap = (i1, j1) => {
      const mine = free(to, i, i1),
        other = free(from, j, j1);
      for (let x = 0; x < Math.max(mine.length, other.length); x++) {
        const [p, pn] = mine[x] || [i1, 0],
          [q, qn] = other[x] || [j1, 0];
        rows.push({ kind: pn && qn ? 'changed' : pn ? 'added' : 'removed', a: p, an: pn, b: q, bn: qn });
      }
    };
    blocks.forEach(([p, q, n], x) => {
      if (kept.has(x)) {
        gap(p, q);
        i = p + n;
        j = q + n;
      } else {
        rows.push({ kind: 'moved', a: p, an: n, b: q, bn: n });
        count.moved += n;
      }
      for (let d = 0; d < n; d++) {
        if (a.H[p + d] === b.H[q + d]) {
          count.same++;
          continue;
        }
        const s = d;
        while (d + 1 < n && a.H[p + d + 1] !== b.H[q + d + 1]) d++;
        rows.push({ kind: 'content', a: p + s, an: d - s + 1, b: q + s, bn: d - s + 1 });
        count.content += d - s + 1;
      }
    });
    gap(a.n, b.n);
    for (const v of to) if (v < 0) count.added++;
    for (const v of from) if (v < 0) count.removed++;
    rows.sort((x, y) => x.a - y.a || x.b - y.b);
    return { a, b, to, from, rows, count };
  }
  // The stretches of tokens without a match in [s, e[: [start, length]
  function free(list, s, e) {
    const out = [];
    for (let i = s; i < e; i++) {
      if (list[i] >= 0) continue;
      const p = i;
      while (i + 1 < e && list[i + 1] < 0) i++;
      out.push([p, i - p + 1]);
    }
    return out;
  }

  /* Where a position of b is found in a: { pos, sure }, or null if nothing corresponds.
   * It is sure if what surrounds it is the same in both files. */
  function carry({ a, b, from }, pos) {
    if (!b.n || pos >= b.layer.size) return null;
    let j = E.lowerBound(b.P, b.n, pos + 1) - 1;
    if (j < 0) j = 0;
    const i = from[j];
    if (i < 0) return null;
    let same = 0,
      seen = 0;
    for (let d = -NEAR; d <= NEAR; d++) {
      if (j + d < 0 || j + d >= b.n || !d) continue;
      seen++;
      if (from[j + d] === i + d && a.H[i + d] === b.H[j + d]) same++;
    }
    const inside = pos - b.P[j],
      next = i + 1 < a.n ? a.P[i + 1] : a.layer.size;
    return { pos: Math.min(a.P[i] + inside, next - 1), sure: same * 2 >= seen && a.T[i] === b.T[j] };
  }

  const api = { align, carry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Align = api;
})(typeof self !== 'undefined' ? self : this);
