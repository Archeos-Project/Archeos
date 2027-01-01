'use strict';
// What no rule reads yet: where it is, how long it is, and what it looks like

const MOST_LOOKED = 65536; // symbols looked at to say what a stretch is made of

/* The stretches without any character in the displayed layer, cut where groups start and end:
 * { a, b, group: name of the smallest group around it }, from the longest to the shortest. */
function unreadParts() {
  const { S, F } = scene,
    cuts = [...new Set(zones.flatMap(z => [z.a, z.b]))].sort((x, y) => x - y),
    out = [];
  let c = 0;
  const add = (a, b) => {
    while (c < cuts.length && cuts[c] <= a) c++;
    while (c < cuts.length && cuts[c] < b) {
      out.push({ a, b: cuts[c] });
      a = cuts[c++];
    }
    if (a < b) out.push({ a, b });
  };
  let p = 0;
  for (let i = 0; i < S.length; i++) {
    if (S[i] > p) add(p, S[i]);
    p = F[i];
  }
  if (p < size()) add(p, size());
  return out.sort((x, y) => y.b - y.a - (x.b - x.a) || x.a - y.a);
}
/* What a stretch is made of: how many different symbols, and how many bits of information each one carries at most.
 * share: 0 if a single symbol is repeated, 1 if all those there could be are as frequent as one another. */
function lookOf({ a, b }) {
  const n = Math.min(b - a, MOST_LOOKED),
    count = new Map();
  for (let i = a; i < a + n; i++) count.set(doc.raw[i], (count.get(doc.raw[i]) || 0) + 1);
  let bits = 0;
  for (const x of count.values()) bits -= (x / n) * Math.log2(x / n);
  const most = Math.log2(Math.min(n, doc.mode === 'bytes' ? 256 : Math.max(2, count.size)));
  return { kinds: count.size, bits, share: most ? bits / most : 0, first: doc.raw[a] };
}

function loadUnread() {
  const every = unreadParts(),
    plain = p => {
      for (let i = p.a + 1; i < p.b; i++) if (doc.raw[i] !== doc.raw[p.a]) return false;
      return true;
    },
    rows = [];
  let i = 0,
    alone = 0;
  // Filling between two parts is not something left to understand
  for (; i < every.length && rows.length < SHOWN; i++) {
    if (plain(every[i])) alone++;
    else rows.push(every[i]);
  }
  for (const r of rows) {
    Object.assign(r, lookOf(r));
    r.group = (zonesAround(r.a, r.b).pop() || { name: '' }).name;
  }
  return { rows, left: every.length - i, alone, unread: every.reduce((n, r) => n + r.b - r.a, 0) };
}
function unreadBody() {
  const { data: d, now } = study;
  if (!d || !d.rows) return calculating();
  const look = r =>
    r.b - r.a < 64 || (doc.mode !== 'bytes' && r.kinds < 3)
      ? ''
      : r.share > 0.95
        ? tr('dense')
        : r.share < 0.5
          ? tr('repetitive')
          : tr('varied');
  return `<p>${tr('No rule reads {0} of the file in this layer. The longest stretches come first.', `<b>${percent(d.unread, size())}</b>`)}</p>
    ${d.alone ? `<p class="soft">${tr('Stretches made of a single repeated symbol are not listed: {0}.', nf(d.alone))}</p>` : ''}
    <ul class="stops">${d.rows
      .map(
        r =>
          `<li class="${r.a === now ? 'now' : ''}" style="--w:${(((r.b - r.a) / (d.rows[0].b - d.rows[0].a)) * 100).toFixed(1)}%"><button class="quiet see" data-unread="${r.a}" data-b="${r.b}" aria-pressed="${r.a === now}"><code>${hexPos(r.a)}${r.group ? ' ' + esc(r.group) : ''}</code><span><i title="${tr('{0} different symbols, {1} bits of information each', nf(r.kinds), nf(+r.bits.toFixed(1)))}">${look(r)}</i> ${nf(r.b - r.a)}</span></button></li>`
      )
      .join('')}</ul>
    ${d.left ? `<p>${tr('{0} others are not listed.', nf(d.left))}</p>` : ''}
    <p class="soft">${tr('Dense: nearly every symbol is as frequent as the others, as in compressed or encrypted data. Repetitive: a few symbols come back all the time.')}</p>`;
}
side.addEventListener('click', e => {
  const b = e.target.closest('[data-unread]');
  if (!b) return;
  const a = +b.dataset.unread;
  study.now = a;
  goTo(a);
  select(a, prevPos(+b.dataset.b));
});
