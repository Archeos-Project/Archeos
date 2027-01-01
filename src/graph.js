/* Archeos: graphs.
 *
 * Follows the links that rules declare, to show a function block by block, or which function calls which.
 * Nothing is assumed about instructions: ":function" and ":call" lead to the start of a function, ":jump" goes away,
 * ":if" goes away or continues, and a rule can end the path. The rest is deduced from that.
 */
(function (root) {
  'use strict';
  const E = root.Engine || require('./engine.js');
  const MOST = 40000; // symbols followed for one function
  const RAW = 16; // consecutive symbols without a rule before giving up
  const TRIES = 12; // starts tried to find the function that contains a position
  const NODES = 250,
    SITES = 3000; // functions shown, and places read for each one, in the call graph

  /* ---------- Starts of functions ---------- */

  // The starts targeted by a layer, sorted. Its links must be ready
  async function startsIn(layer, cancelled) {
    if (layer.starts) return layer.starts;
    const { from, to } = layer.links,
      { S, K, k0, table, doc } = layer,
      out = new E.Grow(),
      opens = p => p.place === 'f' || p.place === 'c';
    // For each rule: 0, none of its links opens a function; 1, all of them do; 2, each one has to be looked at
    const kind = table.map(c => {
      const l = c && c.template ? c.template.filter(p => p.place) : [],
        n = l.filter(opens).length;
      return !n ? 0 : n === l.length ? 1 : 2;
    });
    let i = 0,
      last = -1;
    const more = () => {
      for (const stop = Math.min(to.length, i + 20000); i < stop; i++) {
        if (to[i] === last) continue;
        const r = K === null ? k0 : k0 + K[E.lowerBound(S, S.length, from[i])];
        if (
          kind[r] === 1 ||
          (kind[r] === 2 &&
            E.describe(doc, layer, from[i]).values.some(
              (v, j) => v !== null && opens(table[r].template[j]) && v === BigInt(to[i])
            ))
        )
          out.push((last = to[i]));
      }
      return i < to.length;
    };
    if (kind.some(Boolean) && !(await E.inSlices(more, cancelled))) return null;
    return (layer.starts = out.done());
  }
  async function findStarts(layers, cancelled) {
    const lists = [];
    for (const l of layers) {
      const s = await startsIn(l, cancelled);
      if (!s) return null;
      if (s.length) lists.push(s);
    }
    if (lists.length < 2) return lists[0] || new Uint32Array(0);
    const all = new Uint32Array(lists.reduce((n, l) => n + l.length, 0));
    let n = 0;
    for (const l of lists) {
      all.set(l, n);
      n += l.length;
    }
    return all.sort().filter((p, i) => !i || p !== all[i - 1]);
  }
  const has = (list, p) => {
    const i = E.lowerBound(list, list.length, p);
    return i < list.length && list[i] === p;
  };

  /* ---------- Walking through a function ---------- */

  // What the symbol at p does: { e, out: [[kind, target]], ends, unknown, raw }
  function read(layer, p) {
    const m = layer.at(p);
    if (m === null) return { e: p + 1, out: [], ends: false, unknown: false, raw: true };
    const { c } = m,
      step = { e: m.e, out: [], ends: !!c.rule.ends, unknown: false, raw: false };
    if (!c.template || !c.template.some(x => x.place)) return step;
    const { values } = E.describe(layer.doc, layer, p),
      size = BigInt(layer.doc.raw.length);
    c.template.forEach((x, i) => {
      if (!x.place) return;
      const v = values[i],
        known = v !== null && v >= 0n && v < size;
      if (x.place === 'j') step.ends = true;
      if (known) step.out.push([x.place, Number(v)]);
      else if (x.place === 'j' || x.place === 'i') step.unknown = true;
    });
    return step;
  }
  const leaves = k => k === 'j' || k === 'i';

  /* Follows a function from its start. It stops where another one begins: jumping there means leaving it.
   * Returns { start, blocks, exits, edges, has(p), cut }. An edge goes from a block to the rank of a block, or to the rank
   * of an exit, counted after the blocks. Kinds: yes and no for a condition, jump, and next. */
  function trace(layer, start, starts, most = MOST) {
    const seen = new Map(),
      heads = new Set([start]),
      work = [start],
      size = layer.size,
      foreign = p => p !== start && has(starts, p);
    let cut = false;
    while (work.length) {
      let raw = 0;
      for (let p = work.pop(); p < size && !seen.has(p) && !foreign(p);) {
        if (seen.size >= most) {
          cut = true;
          break;
        }
        const s = read(layer, p);
        raw = s.raw ? raw + 1 : 0;
        s.lost = raw >= RAW;
        seen.set(p, s);
        const goes = s.out.some(o => leaves(o[0]));
        for (const [k, to] of s.out)
          if (leaves(k) && !foreign(to) && layer.down(to) === to) {
            heads.add(to);
            work.push(to);
          }
        if (goes || s.unknown) heads.add(s.e);
        if (s.ends || s.lost) break;
        p = s.e;
      }
    }
    const at = [...seen.keys()].sort((a, b) => a - b),
      blocks = [],
      rank = new Map();
    let b = null;
    for (const p of at) {
      const s = seen.get(p);
      if (!b || b.b !== p || heads.has(p) || b.last.ends) {
        b = { a: p, b: p, n: 0, calls: [], last: null };
        rank.set(p, blocks.length);
        blocks.push(b);
      }
      b.b = s.e;
      b.n++;
      b.last = s;
      for (const [k, to] of s.out) if (k === 'c') b.calls.push([p, to]);
    }
    const exits = [],
      gone = new Map(),
      edges = [];
    const goal = to => {
      if (rank.has(to)) return rank.get(to);
      if (!gone.has(to)) {
        gone.set(to, blocks.length + exits.length);
        exits.push({ to, why: foreign(to) ? 'function' : layer.down(to) !== to ? 'amid' : 'cut' });
      }
      return gone.get(to);
    };
    blocks.forEach((x, i) => {
      const { out, ends, unknown, lost } = x.last;
      let asks = false;
      for (const [k, to] of out)
        if (leaves(k)) {
          if (k === 'i') asks = true;
          edges.push({ from: i, to: goal(to), kind: k === 'i' ? 'yes' : 'jump' });
        }
      x.unknown = unknown;
      x.lost = lost;
      x.asks = asks || (unknown && !ends);
      x.ends = ends && !unknown && !out.some(o => leaves(o[0]));
      if (!ends && !lost && x.b < size) edges.push({ from: i, to: goal(x.b), kind: x.asks ? 'no' : 'next' });
      delete x.last;
    });
    return { start, blocks, exits, edges, cut, has: p => seen.has(p) };
  }

  /* The function that contains p. The nearest start before p is not always the right one: its path must go through p.
   * Without a known start, the reading begins at p. */
  function around(layer, p, starts, follow = s => trace(layer, s, starts)) {
    p = layer.down(p);
    for (let i = E.lowerBound(starts, starts.length, p + 1) - 1, n = 0; i >= 0 && n < TRIES; i--, n++) {
      if (layer.down(starts[i]) !== starts[i]) continue;
      const f = follow(starts[i]);
      if (f.has(p)) return { ...f, known: true };
    }
    return { ...trace(layer, p, starts), known: false };
  }

  /* ---------- Who calls whom ---------- */

  /* Functions less than depth calls away from the one that contains p, both ways. sites(p): where p is targeted from.
   * nodes: { p, known, side }; side is -1 for those that call, 1 for those that are called, 0 for the function itself. */
  function calls(layer, p, starts, sites, depth) {
    const memo = new Map(),
      follow = s => {
        let f = memo.get(s);
        if (!f) memo.set(s, (f = trace(layer, s, starts)));
        return f;
      };
    const center = around(layer, p, starts, follow),
      nodes = [{ p: center.start, known: center.known, side: 0 }],
      rank = new Map([[center.start, 0]]),
      edges = new Map();
    const told = new Set(); // functions whose calls have all been read
    let cut = false;
    memo.set(center.start, center);
    const node = (p, known, side) => {
      if (rank.has(p)) return rank.get(p);
      if (nodes.length >= NODES) {
        cut = true;
        return -1;
      }
      rank.set(p, nodes.length);
      return nodes.push({ p, known, side }) - 1;
    };
    const join = (a, b, kind) => {
      if (a < 0 || b < 0) return;
      const key = a + ' ' + b,
        e = edges.get(key);
      if (!e) edges.set(key, { from: a, to: b, kind, count: 1 });
      else {
        e.count++;
        if (kind === 'call') e.kind = kind;
      }
    };
    const below = i => {
      const f = follow(nodes[i].p);
      for (const b of f.blocks) for (const [, to] of b.calls) join(i, node(to, true, 1), 'call');
      for (const e of f.edges)
        if (e.to >= f.blocks.length && f.exits[e.to - f.blocks.length].why === 'function')
          join(i, node(f.exits[e.to - f.blocks.length].to, true, 1), 'jump');
    };
    const above = i => {
      const from = sites(nodes[i].p),
        said = new Set();
      if (from.length > SITES) cut = true;
      for (const s of from.slice(0, SITES)) {
        const q = layer.down(s);
        if (said.has(q)) continue;
        said.add(q);
        const out = read(layer, q).out.filter(o => o[1] === nodes[i].p && (o[0] === 'c' || leaves(o[0])));
        if (!out.length) continue;
        const f = around(layer, q, starts, follow);
        if (f.start === nodes[i].p && !out.some(o => o[0] === 'c')) continue; // a loop, not a call
        // What was already read the other way is already counted
        const known = told.has(f.start),
          a = node(f.start, f.known, -1);
        if (!known) join(a, i, out.some(o => o[0] === 'c') ? 'call' : 'jump');
      }
    };
    // Downwards first: these functions name all the ones they call themselves
    let ring = [0];
    const spread = (run, side) => {
      const next = nodes.length;
      for (const i of ring) run(i);
      ring = [];
      for (let i = next; i < nodes.length; i++) if (nodes[i].side === side) ring.push(i);
    };
    for (let d = 0; d < depth; d++) {
      for (const i of ring) told.add(nodes[i].p);
      spread(below, 1);
    }
    ring = [0];
    for (let d = 0; d < depth; d++) spread(above, -1);
    return { start: center.start, known: center.known, nodes, edges: [...edges.values()], cut };
  }

  /* ---------- Layout ---------- */

  const GAP = 26,
    BEND = 12,
    LANE = 8,
    PORT = 12; // margins, in pixels

  /* Arranges boxes { w, h } in levels, and draws their edges { from, to } at right angles, without crossing a box.
   * An edge that goes back up uses a lane beside the boxes. Returns { boxes: [{ x, y }], lines: [[x, y, x, y…]], w, h }. */
  function layout(boxes, edges) {
    const n = boxes.length,
      outs = boxes.map(() => []),
      back = new Uint8Array(edges.length),
      state = new Uint8Array(n),
      order = [];
    if (!n) return { boxes: [], lines: [], w: 0, h: 0 };
    edges.forEach((e, i) => outs[e.from].push(i));
    // Edges that come back onto the current path are loops
    for (let r = 0; r < n; r++) {
      if (state[r]) continue;
      const path = [[r, 0]];
      state[r] = 1;
      while (path.length) {
        const top = path[path.length - 1],
          [v, k] = top;
        if (k === outs[v].length) {
          state[v] = 2;
          order.push(v);
          path.pop();
          continue;
        }
        top[1]++;
        const i = outs[v][k],
          t = edges[i].to;
        if (state[t] === 1) back[i] = 1;
        else if (!state[t]) {
          state[t] = 1;
          path.push([t, 0]);
        }
      }
    }
    const level = new Int32Array(n),
      into = new Int32Array(n);
    for (const v of order.reverse())
      for (const i of outs[v])
        if (!back[i]) {
          const t = edges[i].to;
          into[t]++;
          if (level[t] <= level[v]) level[t] = level[v] + 1;
        }
    // A box that nothing targets moves closer to what it targets
    for (let v = 0; v < n; v++)
      if (!into[v]) {
        let low = Infinity;
        for (const i of outs[v]) if (!back[i]) low = Math.min(low, level[edges[i].to]);
        if (low < Infinity) level[v] = low - 1;
      }

    // A long edge is cut into lanes, one per level crossed
    const rows = [],
      items = [],
      add = (l, w, box, anchor) => {
        const it = { l, w, box, anchor, up: [], down: [], x: 0, i: 0 };
        items.push(it);
        (rows[l] = rows[l] || []).push(it);
        return it;
      };
    const place = [];
    for (const v of order) place[v] = add(level[v], boxes[v].w, v, null);
    const link = (a, b) => {
      a.down.push(b);
      b.up.push(a);
    };
    const chains = edges.map((e, i) => {
      const a = place[e.from],
        b = place[e.to],
        c = [];
      if (back[i]) {
        for (let l = b.l; l <= a.l; l++) c.push(add(l, 6, -1, l === b.l ? b : l === a.l ? a : null));
        for (let k = 1; k < c.length; k++) link(c[k - 1], c[k]);
      } else {
        for (let l = a.l + 1; l < b.l; l++) c.push(add(l, 6, -1, null));
        const all = [a, ...c, b];
        for (let k = 1; k < all.length; k++) link(all[k - 1], all[k]);
      }
      return c;
    });
    for (let l = 0; l < rows.length; l++) rows[l] = rows[l] || [];

    /* Order within each level: each one goes to the average of its neighbours, over a few passes, and the best is kept */
    const number = r =>
      r.forEach((it, i) => {
        it.i = i;
      });
    rows.forEach(number);
    const crossings = () => {
      let c = 0;
      for (const r of rows) {
        const ends = r.flatMap(it => it.down.map(d => d.i).sort((x, y) => x - y)),
          tree = new Int32Array((ends.length ? Math.max(...ends) : 0) + 2);
        ends.forEach((v, k) => {
          let less = 0;
          for (let j = v + 1; j > 0; j -= j & -j) less += tree[j];
          c += k - less;
          for (let j = v + 1; j < tree.length; j += j & -j) tree[j]++;
        });
      }
      return c;
    };
    const small = items.length < 20000;
    let best = small ? crossings() : 0,
      kept = rows.map(r => r.slice());
    for (let pass = 0; pass < (small ? 12 : 3) && (best || !small); pass++) {
      const key = pass % 2 ? 'down' : 'up',
        list = pass % 2 ? rows.slice().reverse() : rows;
      for (const r of list) {
        for (const it of r) {
          let s = 0,
            m = it[key].length;
          for (const o of it[key]) s += o.i;
          if (it.anchor) {
            s += it.anchor.i + 0.5;
            m++;
          }
          it.want = m ? s / m : it.i;
        }
        r.sort((a, b) => a.want - b.want || a.i - b.i);
        number(r);
      }
      const c = small ? crossings() : 0;
      if (small && c < best) {
        best = c;
        kept = rows.map(r => r.slice());
      }
    }
    if (small)
      kept.forEach((r, l) => {
        rows[l] = r;
        number(r);
      });

    /* Horizontal positions: each one aims at the average of its neighbours, and those that would collide move as little as possible */
    const apart = (a, b) => (a.w + b.w) / 2 + (a.box < 0 && b.box < 0 ? 8 : a.box < 0 || b.box < 0 ? 16 : 30);
    const settle = r => {
      const runs = [];
      let shift = 0;
      r.forEach((it, i) => {
        if (i) shift += apart(r[i - 1], it);
        const weight = it.box < 0 ? 4 : 1;
        let run = { sum: (it.want - shift) * weight, weight, n: 1 };
        it.shift = shift;
        while (runs.length && runs[runs.length - 1].sum / runs[runs.length - 1].weight >= run.sum / run.weight) {
          const p = runs.pop();
          run = { sum: p.sum + run.sum, weight: p.weight + run.weight, n: p.n + run.n };
        }
        runs.push(run);
      });
      let i = 0;
      for (const run of runs) for (let k = 0; k < run.n; k++, i++) r[i].x = run.sum / run.weight + r[i].shift;
    };
    for (const r of rows) {
      for (const it of r) it.want = 0;
      settle(r);
    }
    for (let pass = 0; pass < 14; pass++)
      for (const r of pass % 2 ? rows.slice().reverse() : rows) {
        for (const it of r) {
          const near = pass < 12 ? it[pass % 2 ? 'down' : 'up'] : it.up.concat(it.down);
          let s = 0,
            m = near.length;
          for (const o of near) s += o.x;
          if (it.anchor) {
            s += it.anchor.x + it.anchor.w / 2 + 19;
            m++;
          }
          it.want = m ? s / m : it.x;
        }
        settle(r);
      }

    /* Departures and arrivals spread along the side of the boxes, in the order of the edges */
    const leave = new Float64Array(edges.length),
      reach = new Float64Array(edges.length),
      ports = boxes.map(() => ({ out: [], in: [] }));
    edges.forEach((e, i) => {
      const c = chains[i],
        a = place[e.from],
        b = place[e.to];
      ports[e.from].out.push([i, back[i] ? c[c.length - 1].x : (c[0] || b).x]);
      ports[e.to].in.push([i, back[i] ? c[0].x : (c[c.length - 1] || a).x]);
    });
    ports.forEach((p, v) => {
      for (const [list, to] of [
        [p.out, leave],
        [p.in, reach]
      ]) {
        const step = Math.min(PORT * 2, (boxes[v].w - 16) / list.length);
        list
          .sort((x, y) => x[1] - y[1] || x[0] - y[0])
          .forEach(([i], k) => {
            to[i] = place[v].x + (k - (list.length - 1) / 2) * step;
          });
      }
    });

    // Between two levels, each bend takes a free track
    const gaps = Array.from({ length: rows.length + 1 }, () => []),
      turns = edges.map(() => []);
    edges.forEach((e, i) => {
      const c = chains[i],
        a = place[e.from],
        b = place[e.to],
        turn = (g, x1, x2) => {
          const t = { g, x1, x2, lane: 0 };
          turns[i].push(t);
          if (Math.abs(x1 - x2) >= 1) gaps[g].push(t);
        };
      if (back[i]) {
        turn(a.l + 1, leave[i], c[c.length - 1].x);
        for (let k = c.length - 1; k > 0; k--) turn(c[k].l, c[k].x, c[k - 1].x);
        turn(b.l, c[0].x, reach[i]);
      } else {
        let x = leave[i];
        for (const d of c) {
          turn(d.l, x, d.x);
          x = d.x;
        }
        turn(b.l, x, reach[i]);
      }
    });
    const tall = gaps.map(list => {
      const lanes = [];
      list.sort((p, q) => Math.min(p.x1, p.x2) - Math.min(q.x1, q.x2) || Math.max(p.x1, p.x2) - Math.max(q.x1, q.x2));
      for (const t of list) {
        const lo = Math.min(t.x1, t.x2),
          hi = Math.max(t.x1, t.x2);
        let k = lanes.findIndex(end => end < lo - 4);
        if (k < 0) k = lanes.length;
        lanes[k] = hi;
        t.lane = k;
      }
      return GAP + lanes.length * LANE;
    });
    let left = Infinity,
      right = -Infinity,
      y = 0;
    for (const it of items) {
      left = Math.min(left, it.x - it.w / 2);
      right = Math.max(right, it.x + it.w / 2);
    }
    left -= 20;
    const gapAt = [],
      rowAt = [];
    rows.forEach((r, l) => {
      gapAt[l] = y;
      y += tall[l];
      rowAt[l] = y;
      y += Math.max(0, ...r.map(it => (it.box < 0 ? 0 : boxes[it.box].h)));
    });
    gapAt[rows.length] = y;
    y += tall[rows.length];
    const X = x => Math.round(x - left);
    const lines = edges.map((e, i) => {
      const a = place[e.from],
        b = place[e.to],
        out = [X(leave[i]), rowAt[a.l] + boxes[e.from].h];
      for (const t of turns[i])
        if (X(t.x1) !== X(t.x2)) {
          const h = gapAt[t.g] + BEND + t.lane * LANE;
          out.push(X(t.x1), h, X(t.x2), h);
        }
      out.push(X(reach[i]), rowAt[b.l]);
      return out;
    });
    return {
      boxes: boxes.map((b, v) => ({ x: X(place[v].x - b.w / 2), y: rowAt[level[v]] })),
      lines,
      w: Math.ceil(right - left + 20),
      h: y
    };
  }

  const api = { findStarts, trace, around, calls, layout, has };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Graph = api;
})(typeof self !== 'undefined' ? self : this);
