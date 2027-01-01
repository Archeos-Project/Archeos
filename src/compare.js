/* Archeos: comparison of two sets of rules.
 *
 * Says what a preset has in addition or does differently, then only takes from it what is chosen.
 * Nothing is removed: a rule that the other set does not have stays in place.
 */
(function (root) {
  'use strict';
  const F = root.Forms || require('./forms.js');
  const TEXTS = ['content', 'before', 'after', 'condition', 'output', 'action', 'place', 'placeName', 'inside'];
  const FLAGS = ['beforeNot', 'afterNot', 'breakAfter', 'pageAfter', 'ends', 'group', 'each'];
  const RULE = [...TEXTS, ...FLAGS],
    LAYER = ['longest', 'ordered', 'chain', 'inside', 'resume'];
  const value = (o, f) => (FLAGS.includes(f) || LAYER.slice(0, 3).includes(f) ? !!o[f] : o[f] || '');
  const diff = (a, b, fields) => fields.filter(f => value(a, f) !== value(b, f));
  const body = r => JSON.stringify(RULE.map(f => value(r, f)));
  const copy = v => JSON.parse(JSON.stringify(v));

  /* Pairs the layers of the two sets, in the same order, so as to match as many similar rules as possible.
   * Returns, for each layer of b, the rank of the layer of a, or -1 if it is not there. */
  function pairLayers(a, b) {
    const counts = l => {
      const m = new Map();
      for (const r of l.rules) for (const k of ['n' + r.name, 'c' + r.content]) m.set(k, (m.get(k) || 0) + 1);
      return m;
    };
    const A = a.map(counts),
      B = b.map(counts);
    const score = (x, y) => {
      let n = 0;
      for (const [k, c] of y) n += Math.min(c, x.get(k) || 0);
      return n;
    };
    const best = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0)),
      near = A.map(x => B.map(y => score(x, y)));
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], near[i][j] + best[i + 1][j + 1]);
    const to = new Array(b.length).fill(-1);
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (near[i][j] && best[i][j] === near[i][j] + best[i + 1][j + 1]) to[j++] = i++;
      else if (best[i][j] === best[i + 1][j]) i++;
      else j++;
    }
    return to;
  }

  // Pairs the remaining rules that have the same key, in order. alone: only if there is a single one on each side
  function match(mine, theirs, pairs, key, alone) {
    const sort = list => {
      const m = new Map();
      for (const r of list) {
        const k = key(r);
        if (m.has(k)) m.get(k).push(r);
        else m.set(k, [r]);
      }
      return m;
    };
    const have = new Set(pairs.values()),
      left = sort(mine.filter(r => !have.has(r)));
    for (const [k, list] of sort(theirs.filter(r => !pairs.has(r)))) {
      const own = left.get(k) || [];
      if (alone && (own.length !== 1 || list.length !== 1)) continue;
      for (let i = 0; i < Math.min(own.length, list.length); i++) pairs.set(list[i], own[i]);
    }
  }

  // A renamed rule is still the same rule: the other set takes its name, wherever it uses it
  function followNames(mine, theirs, to) {
    const names = p => new Set(p.layers.flatMap(l => l.rules.map(r => r.name)));
    for (let turn = 0; turn < 8; turn++) {
      const here = names(mine),
        there = names(theirs),
        found = new Map();
      theirs.layers.forEach((l, j) => {
        if (to[j] < 0) return;
        const pairs = new Map();
        match(
          mine.layers[to[j]].rules.filter(r => !there.has(r.name)),
          l.rules.filter(r => !here.has(r.name)),
          pairs,
          body,
          true
        );
        for (const [r, own] of pairs) if (!found.has(r.name)) found.set(r.name, own.name);
      });
      if (!found.size) return;
      const taken = new Set();
      for (const l of theirs.layers)
        for (const r of l.rules) {
          const from = r.name,
            name = found.get(from);
          if (!name || taken.has(r)) continue;
          taken.add(r);
          r.name = name;
          F.renameRule(theirs, r, from);
          if (theirs.colors[from]) theirs.colors[name] = theirs.colors[from];
        }
    }
  }

  /* What theirs brings to mine. Each element of items:
   * { kind, on, ... } where on says whether it is ticked from the start: only if it overwrites nothing.
   *   'rule'  missing rule              { rule, layer }
   *   'note'  missing or other note     { rule, own, layer }
   *   'tags'  additional tags           { rule, own, layer, add }
   *   'action'  missing action          { rule, own, layer }
   *   'edit'  different rule            { rule, own, layer, fields }
   *   'layer' layer set up differently  { own, layer, fields }
   *   'table', 'piece'  missing or different { item, own }
   *   'setup' what memory holds before a run { theirs, own }
   * If the two sets have almost nothing in common, far is true and nothing is ticked from the start.
   * same: similar rules; extra: rules that theirs does not have */
  function compare(mine, source) {
    const theirs = { ...copy(source), colors: { ...source.colors } },
      to = pairLayers(mine.layers, theirs.layers);
    followNames(mine, theirs, to);
    const pairs = new Map(),
      items = [];
    theirs.layers.forEach((l, j) => {
      const own = to[j] < 0 ? [] : mine.layers[to[j]].rules;
      match(own, l.rules, pairs, r => r.name + '\n' + body(r));
      match(own, l.rules, pairs, r => r.name + '\n' + r.inside + '\n' + r.content);
      match(own, l.rules, pairs, r => r.name + '\n' + r.content);
      match(own, l.rules, pairs, r => r.name, true);
    });
    // A rule moved to another layer is not a missing rule
    match(
      mine.layers.flatMap(l => l.rules),
      theirs.layers.flatMap(l => l.rules),
      pairs,
      r => r.name + '\n' + body(r)
    );
    for (const kind of ['table', 'piece'])
      for (const item of theirs[kind + 's'] || []) {
        const own = (mine[kind + 's'] || []).find(x => x.name === item.name);
        if (!own || own.text !== item.text) items.push({ kind, item, own, on: !own });
      }
    const setup = p => ((p.run && p.run.setup) || '').trim();
    if (setup(theirs) && setup(theirs) !== setup(mine))
      items.push({ kind: 'setup', own: setup(mine), theirs: theirs.run, on: !setup(mine) });
    let same = 0;
    theirs.layers.forEach((l, j) => {
      const own = mine.layers[to[j]],
        fields = own ? diff(own, l, LAYER) : [];
      if (fields.length) items.push({ kind: 'layer', own, theirs: l, layer: j, fields, on: false });
      for (const rule of l.rules) {
        const own = pairs.get(rule);
        if (!own) {
          items.push({ kind: 'rule', rule, layer: j, on: true });
          continue;
        }
        // An action that is missing is added; the rest of the rule does not move
        const lacks = !!rule.action && !own.action,
          fields = diff(own, rule, RULE).filter(f => f !== 'action' || !lacks),
          note = (rule.note || '').trim(),
          mineNote = (own.note || '').trim();
        if (fields.length) items.push({ kind: 'edit', rule, own, layer: j, fields, on: false });
        else same++;
        // It reads the pieces of the sequence: with another sequence, it may not suit
        if (lacks) items.push({ kind: 'action', rule, own, layer: j, on: own.content === rule.content });
        const held = new Set((own.tags || []).map(t => t.toLowerCase())),
          add = (rule.tags || []).filter(t => !held.has(t.toLowerCase()));
        if (add.length) items.push({ kind: 'tags', rule, own, layer: j, add, on: true });
        if (note && note !== mineNote) items.push({ kind: 'note', rule, own, layer: j, on: !mineNote });
      }
    });
    const count = p => p.layers.reduce((n, l) => n + l.rules.length, 0),
      extra = count(mine) - pairs.size,
      far = pairs.size < Math.min(count(mine), count(theirs)) / 2;
    if (far) for (const x of items) x.on = false;
    return { items, same, extra, far, theirs, pairs, to };
  }

  // Returns a new project: mine, with the chosen elements. id() gives a new identifier
  function merge(mine, plan, chosen, id) {
    const out = copy(mine),
      at = new Map(),
      want = new Set(chosen),
      { theirs, pairs, to } = plan;
    out.layers.forEach((l, k) => l.rules.forEach((r, i) => at.set(mine.layers[k].rules[i], r)));
    for (const x of want) {
      if (x.kind === 'table' || x.kind === 'piece') {
        const list = out[x.kind + 's'],
          old = list.find(t => t.name === x.item.name);
        if (old) old.text = x.item.text;
        else list.push({ ...x.item, id: id() });
      } else if (x.kind === 'layer') for (const f of x.fields) out.layers[mine.layers.indexOf(x.own)][f] = x.theirs[f];
      else if (x.kind === 'setup') out.run = copy(x.theirs);
      else if (x.kind === 'action') at.get(x.own).action = x.rule.action;
      else if (x.kind === 'note') at.get(x.own).note = x.rule.note;
      else if (x.kind === 'tags') {
        const r = at.get(x.own);
        r.tags = [...(r.tags || []), ...x.add];
      } else if (x.kind === 'edit') {
        const r = at.get(x.own);
        for (const f of x.fields) r[f] = x.rule[f];
        r.form = copy(x.rule.form || null);
      }
    }
    const added = new Set([...want].filter(x => x.kind === 'rule').map(x => x.rule)),
      targets = out.layers.slice();
    let last = -1;
    theirs.layers.forEach((l, j) => {
      let layer = to[j] < 0 ? null : targets[to[j]];
      if (!layer) {
        if (!l.rules.some(r => added.has(r))) return;
        layer = { ...l, id: id(), rules: [] };
        out.layers.splice(last + 1, 0, layer);
      }
      last = out.layers.indexOf(layer);
      // Each rule goes right after the one that precedes it in the other set, otherwise right before the one that follows it
      const here = r => layer.rules.indexOf(at.get(pairs.get(r)));
      let i = l.rules.map(here).find(i => i >= 0);
      if (i === undefined) i = layer.rules.length;
      for (const r of l.rules) {
        const k = here(r);
        if (k >= 0) i = k + 1;
        else if (added.has(r)) {
          layer.rules.splice(i++, 0, { ...copy(r), id: id() });
          if (!out.colors[r.name] && theirs.colors[r.name]) out.colors[r.name] = theirs.colors[r.name];
        }
      }
    });
    return out;
  }

  const api = { compare, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Compare = api;
})(typeof self !== 'undefined' ? self : this);
