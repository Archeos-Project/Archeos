/* Archeos: arrows in the margin.
 *
 * They connect a symbol to the positions its translation displays. Their look follows the kind of link announced by the
 * rule: a plain place, a call, a jump or a condition.
 */
(function (root) {
  'use strict';
  const { t: tr, plural } = root.I18n || require('./i18n.js');
  const STEP = 7,
    EDGE = 14; // gap between two lanes; room kept along the text for the arrowheads

  /* Arranges the arrows. row(p) returns the rank of the line that contains p, or -1 if it is not displayed.
   * Arrows with the same target share a lane. The shortest ones run closest to the text, and two arrows that would cross
   * take different lanes. Without a free lane, only a small hook remains, pointing up or down.
   * arrows: { to, row, lane, from: [[p, rank]] }   hooks: { p, to, row, up }   marks: { to, row, count } */
  function plan(out, into, row, most) {
    const groups = new Map(),
      hooks = [],
      hook = (p, r, to, kind) => hooks.push({ p, to, row: r, up: to < p, kind });
    for (const [p, to, kind = ''] of out) {
      const r = row(p),
        t = row(to);
      if (r < 0) continue;
      if (t < 0) hook(p, r, to, kind);
      else if (t !== r) {
        const key = to + kind;
        if (!groups.has(key)) groups.set(key, { to, row: t, lane: 0, kind, from: [] });
        groups.get(key).from.push([p, r]);
      }
    }
    const list = [...groups.values()],
      lanes = [],
      arrows = [];
    for (const g of list) {
      const all = g.from.map(x => x[1]).concat(g.row);
      g.top = Math.min(...all);
      g.end = Math.max(...all);
    }
    list.sort((x, y) => x.end - x.top - (y.end - y.top) || x.top - y.top);
    for (const g of list) {
      let k = 0;
      while (k < most && lanes[k] && lanes[k].some(o => o.top <= g.end && o.end >= g.top)) k++;
      if (k >= most) {
        for (const [p, r] of g.from) hook(p, r, g.to, g.kind);
        continue;
      }
      (lanes[k] = lanes[k] || []).push(g);
      g.lane = k;
      arrows.push(g);
    }
    const marks = into.map(([to, count]) => ({ to, count, row: row(to) })).filter(m => m.row >= 0);
    return { arrows, hooks, marks, lanes: lanes.length };
  }
  const LOOK = { i: ' if', c: ' call', f: ' call' };
  const said = (kind, s) =>
    kind === 'i'
      ? tr('Condition') + tr(': ') + s
      : kind === 'c'
        ? tr('Call') + tr(': ') + s
        : kind === 'j'
          ? tr('Jump') + tr(': ') + s
          : s;
  const width = lanes => EDGE + 6 + lanes * STEP;

  /* Draws what plan arranged. y(p, targeted): height of the symbol, in pixels. exact(p): is p the start of a symbol?
   * now: selected symbol, or -1. name(p): how to call a place */
  function draw({ arrows, hooks, marks }, w, height, { y, exact, now, name }) {
    const x0 = w - 3,
      title = s => `<title>${s}</title>`,
      head = (h, cls = '') => `<path class="head${cls}" d="M${w - 1} ${h}l-6 -4v8z"/>`;
    const group = (cls, go, lit, say, body, path) =>
      `<g class="${cls}${lit ? ' now' : ''}" data-go="${go}">${title(say)}<path class="wide" d="${path}"/>${body}</g>`;
    let h = '';
    for (const m of marks) {
      const t = y(m.to, true),
        d = `M${x0 - 4} ${t}h-7`;
      h += group(
        'into',
        m.to,
        m.to === now,
        tr('Targeted from {0} outside this page', plural(m.count, 'place')),
        `<path d="${d}"/>${head(t)}`,
        d
      );
    }
    for (const k of hooks) {
      const s = y(k.p, false),
        v = k.up ? -1 : 1,
        x = x0 - 8,
        d = `M${x0} ${s}H${x + 3}Q${x} ${s} ${x} ${s + 3 * v}v${3 * v}`;
      h += group(
        'hook' + (LOOK[k.kind] || ''),
        k.to,
        k.p === now,
        said(k.kind, tr(k.up ? 'Leads higher, to {0}' : 'Leads lower, to {0}', name(k.to))),
        `<path d="${d}"/><path class="head" d="M${x} ${s + 10 * v}l-3.5 ${-5 * v}h7z"/>`,
        d
      );
    }
    // The longest ones first: the short ones stay on top
    for (const g of arrows.slice().reverse()) {
      const t = y(g.to, true),
        x = x0 - EDGE - g.lane * STEP,
        good = exact(g.to),
        lit = g.to === now || g.from.some(f => f[0] === now);
      let d = '',
        back = true;
      for (const [p, r] of g.from) {
        const s = y(p, false),
          v = t < s ? -1 : 1,
          c = Math.min(4, Math.abs(t - s) / 2) * v;
        if (r < g.row) back = false;
        d += `M${x0} ${s}H${x + 4}Q${x} ${s} ${x} ${s + c}V${t - c}Q${x} ${t} ${x + 4} ${t}H${x0 - 4}`;
      }
      h += group(
        'arrow' + (back ? ' back' : '') + (good ? '' : ' amid') + (LOOK[g.kind] || ''),
        g.to,
        lit,
        said(g.kind, tr(good ? 'Leads to {0}' : 'Leads into the middle of a symbol, at {0}', name(g.to))),
        `<path d="${d}"/>${head(t)}`,
        d
      );
    }
    return `<svg class="arrows" width="${w}" height="${height}" aria-hidden="true">${h}</svg>`;
  }

  const api = { plan, width, draw };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Arrows = api;
})(typeof self !== 'undefined' ? self : this);
