/* Archeos: simple rules and completion.
 *
 * A simple rule is a form: where the sequence starts, how far it goes, how to display it.
 * It produces exactly the fields of an advanced rule; the engine only knows those.
 */
(function (root) {
  'use strict';
  const { t: tr, word: term } = root.I18n || require('./i18n.js');
  const E = root.Engine || require('./engine.js');
  const NAME = '[^\\s<>="+]+';

  const EMPTY = {
    where: 'any',
    whereName: '',
    skip: '',
    pos: '',
    offset: '',
    what: 'size',
    size: '',
    sizeName: '',
    factor: '',
    add: '',
    until: '',
    content: '',
    low: '',
    high: '',
    least: '',
    show: 'name',
    link: '',
    big: false,
    signed: false,
    table: '',
    label: true
  };

  const integer = s => {
    const t = String(s).trim();
    return /^(0x[0-9a-f]+|\d+)$/i.test(t) ? Number(t) : NaN;
  };
  const signed = s => {
    const t = String(s).trim(),
      n = integer(t.replace(/^[+-]\s*/, ''));
    return t[0] === '-' ? -n : n;
  };
  const plus = n => (n > 0 ? ' + ' + n : n < 0 ? ' - ' + -n : '');
  const ref = name => '<' + name + '>';

  // Returns { fields, errors }: the fields of the advanced rule, or what is missing
  function toRule(f, rule) {
    const errors = {},
      need = (key, ok, message) => {
        if (!ok) errors[key] = message;
      };
    let start = '',
      before = '',
      body = '',
      after = '';
    const skip = f.skip ? integer(f.skip) : 0;
    switch (f.where) {
      case 'start':
        start = '^ ';
        break;
      case 'after':
        need('whereName', f.whereName, tr('Choose a name.'));
        need('skip', skip >= 0, tr('A number of symbols is expected.'));
        before = ref(f.whereName) + (skip > 0 ? ' .{' + skip + '}' : '');
        break;
      case 'pos': {
        const p = f.pos.trim().replace(/^0x/i, '');
        need('pos', /^[0-9a-f]+$/i.test(p), tr('A hexadecimal position is expected.'));
        start = '@' + (rule.inside && !rule.each ? '+' : '') + p.toUpperCase() + ' ';
        break;
      }
      case 'value': {
        const d = f.offset ? signed(f.offset) : 0;
        need('whereName', f.whereName, tr('Choose a name.'));
        need('offset', !Number.isNaN(d), tr('A number is expected.'));
        start = '@{' + ref(f.whereName) + plus(d) + '} ';
      }
    }
    switch (f.what) {
      case 'size': {
        const n = integer(f.size);
        need('size', n > 0, tr('A size of at least 1 is expected.'));
        body = n === 1 ? '.' : '.{' + n + '}';
        break;
      }
      case 'valueSize': {
        const k = f.factor ? integer(f.factor) : 1,
          d = f.add ? signed(f.add) : 0;
        need('sizeName', f.sizeName, tr('Choose a name.'));
        need('factor', k > 0, tr('A number of at least 1 is expected.'));
        need('add', !Number.isNaN(d), tr('A number is expected.'));
        body = '.{' + ref(f.sizeName) + (k !== 1 ? ' * ' + k : '') + plus(d) + '}';
        break;
      }
      case 'until':
        need('until', f.until, tr('Choose a name.'));
        body = '.+?';
        after = ref(f.until);
        break;
      case 'untilContent':
        need('content', f.content.trim(), tr('Write bytes or a text in quotation marks.'));
        body = '.+?';
        after = f.content.trim();
        break;
      case 'end':
        body = '.+';
        after = '$';
        break;
      case 'content':
        need('content', f.content.trim(), tr('Write bytes or a text in quotation marks.'));
        body = f.content.trim();
        break;
      case 'run': {
        const n = f.least ? integer(f.least) : 1;
        need('low', f.low.trim(), tr('Give the first accepted symbol.'));
        need('high', f.high.trim(), tr('Give the last accepted symbol.'));
        need('least', n > 0, tr('A number of at least 1 is expected.'));
        body = '[' + f.low.trim() + '-' + f.high.trim() + ']' + (n === 1 ? '+' : '{' + n + ',}');
      }
    }
    // An alternative written by hand must not swallow the position
    if (start && f.what === 'content' && body.includes('|')) body = '(' + body + ')';
    let output = '';
    if (!rule.group && f.show !== 'name') {
      const num = '*.' + (f.signed ? 's' : '') + (f.big ? 'be' : 'le');
      if (f.show === 'table') need('table', f.table, tr('Choose a table.'));
      output =
        (f.label ? (rule.name || '') + ' : ' : '') +
        {
          number: '{' + num + '}',
          hex: '{' + num + ' :hex}',
          date: '{' + num + ' :date}',
          place: '{' + num + ' :' + term(f.link || 'place') + '}',
          table: '{' + f.table + '[' + num + ']}',
          text: '{*.txt}',
          bytes: '{*.hex}',
          inner: '{*}'
        }[f.show];
    }
    return {
      errors,
      fields: {
        content: start + body,
        before,
        beforeNot: false,
        after,
        afterNot: false,
        condition: rule.condition || '',
        output
      }
    };
  }

  const LINK = {
    place: '',
    function: 'function',
    call: 'call',
    jump: 'jump',
    if: 'if',
    lieu: '',
    fonction: 'function',
    appel: 'call',
    saut: 'jump',
    si: 'if'
  };
  // Finds the form of an advanced rule, or null if it says more than a form can
  function fromRule(rule) {
    const f = { ...EMPTY },
      name = '<(' + NAME + ')>';
    let m,
      c = (rule.content || '').trim();
    const before = (rule.before || '').trim(),
      after = (rule.after || '').trim();
    if ((rule.beforeNot && before) || (rule.afterNot && after)) return null;
    if ((m = new RegExp('^' + name + '(?:\\s*\\.\\{(\\d+)\\})?$', 'u').exec(before))) {
      f.where = 'after';
      f.whereName = m[1];
      f.skip = m[2] || '';
    } else if (before) return null;
    else if ((m = /^\^\s*/.exec(c))) f.where = 'start';
    else if ((m = /^@(\+?)([0-9a-f]+)\s*/i.exec(c))) {
      if (!!m[1] !== !!(rule.inside && !rule.each)) return null;
      f.where = 'pos';
      f.pos = m[2].toUpperCase();
    } else if (
      (m = new RegExp('^@\\{\\s*<(\\+?' + NAME + ')>\\s*(?:([+-])\\s*(0x[0-9a-f]+|\\d+)\\s*)?\\}\\s*', 'iu').exec(c))
    ) {
      f.where = 'value';
      f.whereName = m[1];
      f.offset = m[3] ? (m[2] === '-' ? '-' : '') + m[3] : '';
    }
    if (f.where !== 'after' && m) c = c.slice(m[0].length);
    if (after === '$' && c === '.+') f.what = 'end';
    else if (after && c === '.+?') {
      if ((m = new RegExp('^' + name + '$', 'u').exec(after))) {
        f.what = 'until';
        f.until = m[1];
      } else {
        f.what = 'untilContent';
        f.content = after;
      }
    } else if (after) return null;
    else if (c === '.') {
      f.what = 'size';
      f.size = '1';
    } else if ((m = /^\.\{(\d+)\}$/.exec(c))) {
      f.what = 'size';
      f.size = m[1];
    } else if (
      (m = new RegExp(
        '^\\.\\{\\s*<(\\+?' + NAME + ')>\\s*(?:\\*\\s*(\\d+))?\\s*(?:([+-])\\s*(\\d+))?\\s*\\}$',
        'u'
      ).exec(c))
    ) {
      f.what = 'valueSize';
      f.sizeName = m[1];
      f.factor = m[2] || '';
      f.add = m[4] ? (m[3] === '-' ? '-' : '') + m[4] : '';
    } else if (
      (m =
        /^\[\s*("(?:\\.|[^"\\])"|U\+[0-9a-f]+|[0-9a-f]{2})\s*-\s*("(?:\\.|[^"\\])"|U\+[0-9a-f]+|[0-9a-f]{2})\s*\](?:\+|\{(\d+),\})$/i.exec(
          c
        ))
    ) {
      f.what = 'run';
      f.low = m[1];
      f.high = m[2];
      f.least = m[3] || '';
    } else if (/^(?:"(?:\\.|[^"\\])*"|[0-9a-f]{2}|<[^\s<>="+]+>|\s)+$/i.test(c)) {
      f.what = 'content';
      f.content = c;
    } else return null;
    const out = rule.output || '',
      prefix = rule.name + ' : ';
    f.label = !out || out.startsWith(prefix);
    const o = f.label ? out.slice(prefix.length) : out;
    if (out) {
      if (o === '{*.txt}') f.show = 'text';
      else if (o === '{*.hex}') f.show = 'bytes';
      else if (o === '{*}') f.show = 'inner';
      else if (
        (m =
          /^\{(?:([\p{L}_][\p{L}\p{N}_]*)\[)?\*\.(s?)(le|be)(?:\s*:\s*(hex|date|lieu|place|fonction|function|appel|call|saut|jump|si|if))?(\])?\}$/u.exec(
            o
          )) &&
        !!m[1] === !!m[5] &&
        !(m[1] && m[4])
      ) {
        const link = Object.hasOwn(LINK, m[4]) ? LINK[m[4]] : null;
        f.show = m[1] ? 'table' : link !== null ? 'place' : m[4] || 'number';
        f.link = link || '';
        f.table = m[1] || '';
        f.signed = !!m[2];
        f.big = m[3] === 'be';
      } else return null;
    }
    return f;
  }

  /* Applies the new name of a rule (already renamed) to the ones that use it.
   * If other rules still have the old name, only the references that point to it change.
   * Returns the names of the rules left as they are, because which one they point to is unknown. */
  function renameRule(project, target, from) {
    const to = target.name,
      places = [],
      unsure = new Set();
    project.layers.forEach((l, k) => l.rules.forEach((rule, i) => places.push({ rule, k, i, ordered: l.ordered })));
    const goal = places.find(x => x.rule === target);
    for (const at of places) {
      const r = at.rule;
      if (r === target || at.k < goal.k) continue;
      const sees = x => x.k < at.k || (x.k === at.k && at.ordered && x.i < at.i);
      const twins = places
        .filter(x => x.rule !== target && x.rule.name === from && !x.rule.off && sees(x))
        .map(x => x.rule);
      // Groups where this rule looks for a name first: its own, then the one it is linked to
      const scopes = [],
        groupOf = name =>
          places.find(x => x.rule.group && (x.rule.name === name || (x.rule === target && name === from)));
      for (let g = r.inside; g && !scopes.includes(g);) {
        scopes.push(g);
        const x = groupOf(g);
        g = x && x.rule.each ? x.rule.inside : '';
      }
      const decide = (local, calc) => {
        if (!twins.length) return true;
        if (!sees(goal)) return false;
        const all = [target, ...twins],
          look = local ? scopes : !calc && !r.each ? scopes.slice(0, 1) : [];
        for (const g of look) {
          const here = all.filter(x => x.inside === g && !x.each);
          if (!here.length) continue;
          if (!here.includes(target)) return false;
          if (here.length === 1) return true;
          break;
        }
        unsure.add(r.name);
        return false;
      };
      const calcs = src => E.renameIn(src, from, to, local => decide(local, true));
      // Between braces, a name means a value; elsewhere, the character itself
      const pattern = src =>
        (src || '').replace(/"(?:\\.|[^"\\])*"|\{[^{}]*\}|<[^\s<>="]+(?=[>=])/g, m =>
          m[0] === '{'
            ? calcs(m)
            : m[0] === '<'
              ? E.renameIn(m + '>', from, to, local => decide(local, false)).slice(0, -1)
              : m
        );
      for (const key of ['content', 'before', 'after']) r[key] = pattern(r[key]);
      r.condition = calcs(r.condition);
      r.output = (r.output || '').replace(/\{[^{}]*\}/g, calcs);
      if (r.action) r.action = r.action.replace(/\{[^{}]*\}/g, calcs);
      if (r.place) r.place = calcs(r.place);
      if (r.placeName) r.placeName = r.placeName.replace(/\{[^{}]*\}/g, calcs);
      if (r.form) {
        const f = (r.form = { ...r.form }),
          one = (v, calc) =>
            v === from && decide(false, calc) ? to : v === '+' + from && decide(true, calc) ? '+' + to : v;
        f.whereName = one(f.whereName, f.where === 'value');
        f.sizeName = one(f.sizeName, true);
        f.until = one(f.until, false);
        f.content = pattern(f.content);
      }
      if (r.inside === from && decide(false, true)) r.inside = to;
    }
    project.layers.forEach((l, k) => {
      if (l.inside === from && k > goal.k) {
        if (places.some(x => x.rule !== target && x.rule.name === from && !x.rule.off && x.k < k))
          unsure.add(tr('Read in, layer {0}', k + 1));
        else l.inside = to;
      }
    });
    // A reusable piece and a resume pattern serve several rules: they are only changed when there is no ambiguity
    const twin = places.some(x => x.rule !== target && x.rule.name === from && !x.rule.off);
    const shared = (o, key, name) => {
      const v = E.renameIn(o[key], from, to);
      if (v === (o[key] || '')) return;
      if (twin) unsure.add(name);
      else o[key] = v;
    };
    for (const p of project.pieces || []) shared(p, 'text', '#' + p.name);
    project.layers.forEach((l, k) => shared(l, 'resume', tr('Resume after, layer {0}', k + 1)));
    // What is done before a run can speak about these symbols too: "each Name : … {<Name>} …"
    if (project.run && !places.some(x => x.rule !== target && x.rule.name === from))
      project.run.setup = project.run.setup.replace(
        /^(\s*(?:each|chaque)\s+<?)([^\s<>:]+)(.*)$/gimu,
        (m, a, name, rest) =>
          [a, name === from ? to : name, rest.replace(/\{[^{}]*\}/g, x => E.renameIn(x, from, to, () => true))].join('')
      );
    return [...unsure];
  }

  const PLAIN = ['content', 'before', 'after', 'condition', 'place'],
    TEXTS = ['output', 'action', 'placeName'];
  // Applies the new name of a reusable piece in a rule
  function renamePieceIn(r, from, to) {
    for (const k of PLAIN) r[k] = E.renamePiece(r[k], from, to);
    for (const k of TEXTS) r[k] = E.renamePiece(r[k], from, to, true);
    if (r.form && r.form.content) r.form = { ...r.form, content: E.renamePiece(r.form.content, from, to) };
  }
  const usesPiece = (r, name) =>
    PLAIN.some(k => E.renamePiece(r[k], name, name + '_') !== (r[k] || '')) ||
    TEXTS.some(k => E.renamePiece(r[k], name, name + '_', true) !== (r[k] || ''));

  /* ---------- Splitting into fields ---------- */

  const SHOWS = ['number', 'hex', 'date', 'place', 'text', 'bytes', 'name'];
  const SAME = {
    nombre: 'number',
    hexa: 'hex',
    lieu: 'place',
    texte: 'text',
    octets: 'bytes',
    nom: 'name',
    signe: 'signed',
    signé: 'signed',
    gros: 'big'
  };
  const shows = () => SHOWS.map(term).join(', ');

  // One line per field: "Name size display". Returns { fields: [{ name, form }], errors, size }
  function parseFields(src, tables = []) {
    const fields = [],
      errors = [],
      seen = new Set();
    let size = 0;
    src.split(/\r?\n/).forEach((text, i) => {
      if (!text.trim()) return;
      const bad = message => errors.push({ line: i + 1, message });
      const [name, amount, ...rest] = text.trim().split(/\s+/);
      if (!E.validName(name)) return bad(tr('“{0}” is not a possible name', name));
      if (seen.has(name)) return bad(tr('“{0}” is already used above', name));
      if (!amount) return bad(tr('add a size after the name'));
      const form = { ...EMPTY },
        n = integer(amount);
      if (n > 0) {
        form.size = String(n);
        if (size !== null) size += n;
      } else {
        const m = /^([\p{L}\p{N}_.\-]+?)(?:\*(\d+))?$/u.exec(amount);
        if (!m || !Number.isNaN(n))
          return bad(tr('the size is a number of at least 1, or the name of a field that holds it'));
        form.what = 'valueSize';
        form.sizeName = m[1];
        form.factor = m[2] || '';
        size = null;
      }
      for (const w of rest) {
        const low = w.toLowerCase(),
          key = Object.hasOwn(SAME, low) ? SAME[low] : low;
        if (SHOWS.includes(key)) form.show = key;
        else if (key === 'signed') form.signed = true;
        else if (key === 'big') form.big = true;
        else if (tables.includes(w)) {
          form.show = 'table';
          form.table = w;
        } else return bad(tr('“{0}” is unknown. Possible: {1}, signed, big, or the name of a table', w, shows()));
      }
      if ((form.signed || form.big) && form.show === 'name') form.show = 'number';
      seen.add(name);
      fields.push({ name, form });
    });
    return { fields, errors, size };
  }

  /* ---------- Completion ---------- */

  const MODS = [
    ['le', tr('number, low byte first')],
    ['be', tr('number, high byte first')],
    ['sle', tr('signed number, low byte first')],
    ['sbe', tr('signed number, high byte first')],
    ['txt', tr('number written in characters')],
    ['pos', tr('start position')],
    ['end', tr('end position')],
    ['count', tr('how many exist')]
  ];
  const CALLS = [
    ['read', tr('(position, bytes): the number written at that place')],
    ['read_be', tr('(position, bytes): same, high byte first')],
    ['map', tr('(value, <Start>, <Size>, <Target>): converts an address')]
  ];
  const ORDERS = [
    ['go', tr('continue at a position')],
    ['stop', tr('the run is over')],
    ['nothing', tr('this symbol does nothing')],
    ['push', tr('put a value on the stack')],
    ['pop', tr('take the top of the stack')],
    ['reserve', tr('make room on the stack')],
    ['free', tr('give room back')],
    ['when', tr('only if this is true')]
  ];
  const TEXT_MODS = [
    ['hex', tr('bytes in hexadecimal')],
    ['txt', tr('text')]
  ];

  /* field: content, before, after, condition, output, action, search. ctx: { names, captures, tables, local }
   * Returns null, or { from, to, sure, items: [{ insert, label, hint, group }] }. sure: Enter accepts without an arrow key. */
  function complete(field, text, caret, ctx) {
    const head = text.slice(0, caret),
      tail = text.slice(caret);
    const free = ['output', 'action', 'placeName'].includes(field); // a text, with calculations between braces
    // Nothing is suggested inside a quoted text
    let quoted = false,
      depth = 0;
    for (let i = 0; i < head.length; i++) {
      const c = head[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === '"' && (!free || depth)) quoted = !quoted;
      else if (!quoted && c === '{') depth++;
      else if (!quoted && c === '}') depth = Math.max(0, depth - 1);
    }
    if (quoted) return null;
    if (field === 'place') field = 'condition';
    const orders = field === 'action' && !depth;
    if (free) field = 'output';
    const calc = field === 'condition' || depth > 0;
    const pick = (list, typed) => {
      const t = typed.toLocaleLowerCase();
      const rank = x => {
        const n = x.label.toLocaleLowerCase();
        return n === t ? 0 : n.startsWith(t) ? 1 : n.includes(t) ? 2 : 3;
      };
      return list
        .map(x => [rank(x), x])
        .filter(x => x[0] < 3)
        .sort((a, b) => a[0] - b[0])
        .map(x => x[1])
        .slice(0, 12);
    };
    const done = (from, to, items, sure) => (items.length ? { from, to, items, sure } : null);
    let m;
    if ((m = /#([\p{L}\p{N}_]*)$/u.exec(head)))
      return done(
        m.index,
        caret + /^[\p{L}\p{N}_]*/u.exec(tail)[0].length,
        pick(
          (ctx.pieces || []).map(p => ({ insert: '#' + p.name, label: '#' + p.name, hint: p.hint })),
          m[1] ? '#' + m[1] : '#'
        ),
        true
      );
    if (orders) {
      // Nor in the reason given by "stop"
      if (/^[^"]*"(?:[^"]*"[^"]*")*[^"]*$/.test(head.slice(head.lastIndexOf('\n') + 1))) return null;
      // The words of an action: an order where one can start, then the condition it may depend on
      if (!(m = /(?:^|[\n;])\s*(\p{L}+)$/u.exec(head)) && !(m = /[^\s;]\s+(\p{L}+)$/u.exec(head))) return null;
      const first = /(?:^|[\n;])\s*\p{L}+$/u.test(head),
        items = pick(
          ORDERS.filter(x => (x[0] === 'when') !== first).map(([k, hint]) => ({
            insert: term(k) + ' ',
            label: term(k),
            hint
          })),
          m[1]
        ).filter(x => x.label !== m[1]);
      return done(caret - m[1].length, caret, items, false);
    }
    if (field === 'output' && !depth) return null;
    if ((m = /<(\+?)([^\s<>="+]*)$/.exec(head)) && !(calc && /[\p{L}\p{N}>)]\s*$/u.test(head.slice(0, m.index)))) {
      const end = /^(?:[^\s<>="+{}]*>)?/.exec(tail)[0].length;
      const list = ctx.names.map(n => ({
        insert: '<' + m[1] + n.name + '>',
        label: n.name,
        hint: n.hint,
        group: n.group
      }));
      return done(m.index, caret + end, pick(list, m[2]), true);
    }
    if (calc && (m = /(>|(?:^|[^\p{L}\p{N}_])(?:\*|[\p{L}_][\p{L}\p{N}_]*))\.([a-z]*)$/u.exec(head))) {
      const mods =
        m[1] === '>'
          ? MODS
          : MODS.filter(x => x[0] !== 'count').concat(
              field === 'output' && /\{\s*[^{}\s]*$/.test(head) ? TEXT_MODS.slice(0, 1) : []
            );
      const at = caret - m[2].length;
      const own = k => (k === 'hex' ? k : term(k)); // as a modifier, hex is written the same way in every language
      const items = pick(
        mods.map(([k, hint]) => ({ insert: own(k), label: own(k), hint })),
        m[2]
      );
      return items.length === 1 && items[0].label === m[2]
        ? null
        : done(at, caret + /^[a-z]*/.exec(tail)[0].length, items, true);
    }
    if ((m = /(?:^|[^\p{L}\p{N}_.<+\\])([\p{L}_][\p{L}\p{N}_.\-]*)$/u.exec(head))) {
      const word = m[1],
        at = caret - word.length;
      if (!calc && (word.length < 2 || /^([0-9a-f]{2})+$/i.test(word))) return null;
      if (calc && /0x$/i.test(head.slice(0, at))) return null;
      const list = [];
      if (calc) for (const [f, hint] of CALLS) list.push({ insert: term(f) + '(', label: term(f), hint });
      if (calc) for (const c of ctx.captures) list.push({ insert: c, label: c, hint: tr('piece of this rule') });
      if (field === 'output') for (const t of ctx.tables) list.push({ insert: t + '[', label: t, hint: 'table' });
      for (const n of ctx.names) list.push({ insert: '<' + n.name + '>', label: n.name, hint: n.hint, group: n.group });
      const items = pick(list, word).filter(x => x.insert !== word);
      return done(at, caret, items, false);
    }
    return null;
  }

  const captures = (...sources) =>
    sources.flatMap(s =>
      [...(s || '').replace(/"(?:\\.|[^"\\])*"/g, '').matchAll(/([\p{L}_][\p{L}\p{N}_]*):\(/gu)].map(m => m[1])
    );

  const api = { EMPTY, toRule, fromRule, renameRule, renamePieceIn, usesPiece, parseFields, shows, complete, captures };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Forms = api;
})(typeof self !== 'undefined' ? self : this);
