/* Archeos: running symbols, step by step.
 *
 * Nothing of the studied file is ever run. Each symbol does what the action of its rule says, on a simulated memory.
 * No instruction is known: a symbol without an action stops the run, and so does a choice that depends on an unknown.
 *
 * An action is a text with one or several orders, on separate lines or separated by ";". They are those of the memory
 * (see memory.js), and three more:
 *   go POSITION   continue there, once this symbol is done
 *   stop          the run is over
 *   stop "WHY"    the same, and says why
 *   nothing       this symbol does nothing
 * Any order can end with "when CONDITION".
 *
 * Before the start, a line can also begin with one of these, followed by orders:
 *   each NAME :   does them for each symbol with this name; they can calculate between braces, like an action
 *   at PLACE :    what this named place does when the run reaches it, instead of what is written there.
 *                 "at * :" is for all the named places that have no action
 */
(function (root) {
  'use strict';
  const { t: tr, word: term } = root.I18n || require('./i18n.js');
  const E = root.Engine || require('./engine.js'),
    B = root.Bench || require('./memory.js');
  const MOST = 200000; // steps that can be undone
  const LINES = 100000; // orders one line of the setup can do
  const TEXTS = 100000; // symbols whose action stays ready
  const SLICE = 12; // milliseconds of work before letting the thread breathe
  const WHEN = /^(when|quand)$/i,
    LEAVE = /^(go|aller)(?![\p{L}\p{N}_])\s*(?![=.\s])/iu,
    WHY = /^(?:stop|arr[êe]ter)\s+"(\d+)"$/i,
    EACH = /^(?:each|chaque)\s+<?([^\s<>:]+)>?\s*:\s*(.*)$/iu,
    AT = /^(?:at|à)\s+(.+?)\s*:(?:\s+(.*))?$/iu,
    WORDS = [
      [/^(stop|arr[êe]ter)$/i, 'stop'],
      [/^(nothing|rien)$/i, 'nothing']
    ];

  /* Cuts an action into orders: [{ kind, text, list, when, source }]. kind: do, go, stop or nothing.
   * list and when: tokens, ready to be calculated. Throws a MemoryError if a word is not understood. */
  function orders(source) {
    const out = [];
    for (const whole of source.split('\n')) {
      // A quoted text can hold anything, even ";" or "when": a number stands for it while the line is cut
      const quoted = [],
        line = whole.replace(/"([^"]*)"/g, (_, s) => `"${quoted.push(s) - 1}"`),
        back = s => s.replace(/"(\d+)"/g, (_, k) => `"${quoted[k]}"`);
      const cut = line.indexOf('//'),
        note = cut < 0 ? '' : back(line.slice(cut));
      const pieces = (cut < 0 ? line : line.slice(0, cut)).split(';').map(s => s.trim());
      pieces.forEach((piece, i) => {
        if (!piece) return;
        const order = { kind: 'do', text: piece, list: null, when: null, source: back(piece) },
          m = /(?:^|\s)(when|quand)(?![\p{L}\p{N}_=.])/iu.exec(piece);
        if (m) {
          order.when = B.tokens(piece.slice(m.index + m[0].length));
          if (!order.when.length || order.when.some(t => WHEN.test(t)))
            throw new B.MemoryError(tr('Write a condition after “{0}”.', m[1]));
          order.text = piece.slice(0, m.index).trim();
          if (!order.text) throw new B.MemoryError(tr('Write what to do before “{0}”.', m[1]));
        }
        const word = WORDS.find(w => w[0].test(order.text)),
          go = LEAVE.exec(order.text),
          why = WHY.exec(order.text);
        order.text = back(order.text);
        if (why) {
          order.kind = 'stop';
          order.reason = quoted[why[1]].trim();
        } else if (word) order.kind = word[1];
        else if (go) {
          order.kind = 'go';
          order.list = B.tokens(order.text.slice(go[0].length));
        } else {
          B.tokens(order.text);
          // The note names what the last order of the line wrote
          if (note && i === pieces.length - 1) order.text += ' ' + note;
        }
        out.push(order);
      });
    }
    return out;
  }

  /* Conditions often only depend on the symbol itself: a rule that covers several instructions says "when {code == 5}".
   * They are known once and for all: the orders that do not apply here are left out. */
  function settled(list) {
    return list.filter(o => {
      while (o.when && /^\d/.test(o.when[0]) && !o.when.includes('||') && (o.when.length === 1 || o.when[1] === '&&')) {
        if (BigInt(o.when[0]) === 0n) return false;
        o.when = o.when.length === 1 ? null : o.when.slice(2);
        o.source = o.when ? `${o.text} ${term('when')} ${o.when.join(' ')}` : o.text;
      }
      return true;
    });
  }

  /* What is wrong in the way an action is written, or ''. It is tried on a memory where everything has a value,
   * so that only its writing counts, not what it finds. */
  function check(source, options) {
    const m = new B.Memory(options);
    m.cell = () => ({ v: 0x1000n, t: '' });
    m.setCell = () => {};
    const value = list => {
      m.open(list);
      m.expr(0);
      m.end();
    };
    try {
      for (const o of orders(source)) {
        if (o.when) value(o.when);
        if (o.kind === 'go') value(o.list);
        else if (o.kind === 'do') m.run(o.text, 1);
      }
      return '';
    } catch (e) {
      if (e instanceof B.MemoryError) return e.message;
      throw e;
    }
  }

  // What is wrong in a condition or a calculation written alone, or ''
  const checkValue = (text, options) =>
    /[;\n]|\/\//.test(text) ? tr('A single calculation is expected.') : check('nothing when ' + text, options);

  // Why a run is waiting. Its text is chosen by the interface
  class Halt extends Error {
    constructor(why, more) {
      super(why);
      this.info = { why, ...more };
    }
  }

  class Run {
    /* pieces: the reusable ones, by name. known: the names the rules can give.
     * layer: the layer whose symbols are run. at: the first position. setup: orders done before starting.
     * options: those of the memory. most: steps that can be undone. */
    constructor(layer, { at = 0, setup = '', options = {}, most = MOST, pieces = new Map(), known = new Set() } = {}) {
      Object.assign(this, { layer, most, setup, options, pieces, known });
      this.texts = new Map();
      this.start = at;
      this.restart();
    }
    restart() {
      this.memory = new B.Memory(this.options);
      this.at = this.start;
      this.count = 0; // steps done since the start
      this.past = []; // the steps that can be undone, the last one at the end
      this.halt = null; // why the run is waiting, or null
      this.caught = null; // the watched place that stopped the run: { text, from, n, wrote }
      this.doubt = null; // the condition of a breakpoint that could not be answered: { text, unknown, message }
      this.errors = []; // wrong lines of the setup: [line, message]
      this.effects = new Map(); // what named places do: name -> orders
      this.prepare(false);
    }
    /* Does the lines of the setup. only: only those that say what a place does, to learn them during a run */
    prepare(only) {
      const { memory } = this;
      const act = (text, line) => {
        for (const o of orders(text)) {
          if (o.kind !== 'do') throw new B.MemoryError(tr('“{0}” has no meaning before the start.', o.source));
          if (!o.when || this.truth(o.when, o.source)) memory.run(o.text, line);
        }
      };
      this.setup.split('\n').forEach((line, i) => {
        const s = line.trim(),
          at = AT.exec(s),
          each = at ? null : EACH.exec(s);
        try {
          if (at) {
            const list = orders(at[2] || '');
            if (!list.length) throw new B.MemoryError(tr('Write what this place does after “:”.'));
            this.effects.set(at[1], list);
          } else if (only) return;
          else if (each) {
            const text = E.insertPieces(each[2], this.pieces, true),
              ready = new Map(); // several rules can give the same name
            let n = 0;
            for (const m of E.symbolsNamed(this.layer, each[1])) {
              if (++n > LINES) break;
              if (!ready.has(m.c)) ready.set(m.c, m.c.orders(text));
              // Line -1: these are not shown first, there can be thousands of them
              act(E.actionText(this.layer.doc, m, ready.get(m.c)) || '', -1);
            }
            // A file may have no symbol of this kind: only a name no rule gives is a mistake
            if (!n && !this.known.has(each[1])) throw new B.MemoryError(tr('No symbol is named {0}.', each[1]));
          } else act(line, 0);
        } catch (e) {
          if (!(e instanceof B.MemoryError) && !(e instanceof E.PatternError) && !(e instanceof Halt)) throw e;
          this.errors.push([i + 1, e instanceof Halt ? tr('This condition is not known.') : e.message]);
        }
      });
    }
    // The setup changed during the run: only what named places do applies at once
    learn(setup) {
      if (setup === this.setup) return;
      this.setup = setup;
      this.effects.clear();
      this.errors = [];
      this.prepare(true);
      if (this.halt && this.halt.why !== 'stop') this.halt = null;
    }

    // The name of the place p, or ''
    place(p) {
      const { places } = this.layer.doc;
      return (places && places.get(p)) || '';
    }
    // The orders of the named place p, if it has some: they replace those of its symbol x
    effect(name, x) {
      if (!name || !this.effects.size) return null;
      return this.effects.get(name) || (!x || x.text === null ? this.effects.get('*') : null) || null;
    }

    // What the symbol at p has to do: { s, e, name, rule, text, orders, error }, or null for a raw symbol
    read(p) {
      let x = this.texts.get(p);
      if (x !== undefined) return x;
      const m = this.layer.at(p);
      if (m === null) x = null;
      else {
        x = { s: m.s, e: m.e, name: m.c.name, rule: m.c.rule.id, text: E.actionText(this.layer.doc, m), orders: null };
        if (x.text !== null)
          try {
            x.orders = settled(orders(x.text));
            x.text = x.orders.map(o => o.source).join(' ; ');
          } catch (e) {
            if (!(e instanceof B.MemoryError)) throw e;
            x.error = e.message;
          }
      }
      if (this.texts.size >= TEXTS) this.texts.clear();
      this.texts.set(p, x);
      return x;
    }

    value(list) {
      const m = this.memory;
      m.open(list);
      const v = m.expr(0);
      m.end();
      return v;
    }
    truth(list, source, choice) {
      const v = this.value(list);
      if (v.v !== null) return v.v !== 0n;
      if (!choice || !choice.length) throw new Halt('condition', { text: source, unknown: v.t });
      return choice.shift();
    }

    /* Runs the symbol at the current position. choice: the answers, true or false, for
     * the conditions that depend on an unknown, in the order they are met.
     * skip: go past this symbol without doing anything. Either everything is done, or nothing.
     * Returns true if the step was done; otherwise, halt says why. */
    step({ choice, skip = false } = {}) {
      if (this.halt && this.halt.why === 'stop') return false;
      const { memory } = this,
        from = this.at,
        log = [],
        seen = [],
        answers = choice ? [...choice] : null;
      let to,
        place = '',
        over = null;
      this.halt = null;
      memory.log = log;
      memory.seen = seen;
      memory.line = this.count + 1;
      try {
        if (!(from >= 0 && from < this.layer.size)) throw new Halt('outside', { to: from });
        const found = this.read(from),
          x = found && found.s === from ? found : null;
        place = this.place(from);
        const named = place ? { place } : {};
        const effect = this.effect(place, x);
        if (!x && !effect) throw found ? new Halt('middle', { start: found.s, ...named }) : new Halt('raw', named);
        to = x ? x.e : from + 1;
        if (!skip) {
          if (!effect && x.text === null) throw new Halt('missing', { name: x.name, rule: x.rule, ...named });
          if (!effect && x.error) throw new Halt('wrong', { name: x.name, rule: x.rule, message: x.error });
          memory.place = effect ? place : x.name;
          for (const o of effect || x.orders) {
            if (o.when && !this.truth(o.when, o.source, answers)) continue;
            if (o.kind === 'stop') {
              over = o.reason ? { why: 'stop', reason: o.reason } : { why: 'stop' };
              break;
            }
            if (o.kind === 'go') {
              const v = this.value(o.list);
              if (v.v === null) throw new Halt('target', { text: o.source, unknown: v.t });
              to = v.v > BigInt(Number.MAX_SAFE_INTEGER) ? -1 : Number(v.v);
              if (to < 0) throw new Halt('outside', { to: v.v });
            } else if (o.kind === 'do') memory.run(o.text, this.count + 1);
          }
        }
      } catch (e) {
        memory.undo(log);
        if (e instanceof Halt) this.halt = e.info;
        else if (e instanceof B.MemoryError) {
          const x = this.read(from);
          this.halt =
            this.effect(place, x && x.s === from ? x : null) || !x
              ? { why: 'wrong', name: place, rule: null, place, message: e.message }
              : { why: 'wrong', name: x.name, rule: x.rule, message: e.message };
        } else throw e;
        return false;
      } finally {
        memory.log = memory.seen = null;
        memory.place = '';
      }
      this.past.push({ from, log, seen, n: this.count + 1 });
      if (this.past.length > this.most * 1.25) this.past = this.past.slice(-this.most);
      this.count++;
      this.at = over ? from : to;
      if (over) this.halt = over;
      return true;
    }

    /* Changes the memory by hand, between two steps: this can be undone too. "go" moves the current position.
     * Returns the error, or '' */
    edit(source) {
      const { memory } = this,
        from = this.at,
        halt = this.halt,
        log = [];
      let to = from;
      memory.log = log;
      memory.line = this.count;
      try {
        for (const o of orders(source)) {
          if (o.kind !== 'do' && o.kind !== 'go') throw new B.MemoryError(tr('“{0}” has no meaning here.', o.source));
          if (o.when && !this.truth(o.when, o.source)) continue;
          if (o.kind === 'go') {
            const v = this.value(o.list);
            if (v.v === null || v.v >= BigInt(this.layer.size))
              throw new B.MemoryError(tr('This position is not in the file.'));
            to = Number(v.v);
          } else memory.run(o.text, this.count);
        }
      } catch (e) {
        memory.undo(log);
        if (e instanceof Halt) return tr('This condition is not known.');
        if (!(e instanceof B.MemoryError)) throw e;
        return e.message;
      } finally {
        memory.log = null;
      }
      this.past.push({ from, log, seen: [], edit: true, halt, n: this.count });
      this.at = to;
      this.halt = null;
      return '';
    }

    // Undoes the last step, or the last change made by hand. Returns false if there is none left
    back() {
      const last = this.past.pop();
      if (!last) return false;
      this.memory.undo(last.log);
      if (!last.edit) this.count--;
      this.at = last.from;
      this.halt = last.edit ? last.halt : null;
      this.memory.line = this.count;
      return true;
    }

    // The rules changed: the memory and the past stay, the actions are read again
    use(layer) {
      this.layer = layer;
      this.texts.clear();
      if (this.halt && this.halt.why !== 'stop') this.halt = null;
    }

    /* The value of a calculation written by the person, without changing anything: { v, t, error }.
     * v is null if it is not known, and t says why. */
    measure(text) {
      try {
        const x = this.value(B.tokens(text));
        return { v: x.v, t: x.t, real: x.real, error: '' };
      } catch (e) {
        if (!(e instanceof B.MemoryError)) throw e;
        return { v: null, t: '', error: e.message };
      }
    }
    /* The place a text writes: { cell, part } for a cell, { a, n } for n bytes in memory. Null if it is a calculation, or
     * if its address is not known. */
    locate(text) {
      const m = this.memory;
      try {
        m.open(B.tokens(text));
        const t = m.target();
        if (!t) return null;
        if (!t.name) {
          m.end();
          return t.a.v === null ? null : { a: t.a.v, n: t.n };
        }
        m.size();
        m.end();
        const part = m.parts.get(t.name.toUpperCase()) || null;
        return { cell: (part ? part.of : t.name).toUpperCase(), part };
      } catch (e) {
        if (!(e instanceof B.MemoryError)) throw e;
        return null;
      }
    }
    // What a step did to a place: 'write', 'read', or ''
    static met({ log, seen }, { cell, a, n }, memory) {
      for (let i = 0; i < log.length; i += 3) {
        const [map, key] = [log[i], log[i + 1]];
        if (cell ? map === memory.cells && key === cell : map === memory.bytes && key >= a && key < a + BigInt(n))
          return 'write';
      }
      for (let i = 0; i < seen.length; i++) {
        const x = seen[i];
        if (typeof x === 'string') {
          if (x === cell) return 'read';
        } else if (x === null) i += 2;
        else if (!cell && x < a + BigInt(n) && a < x + BigInt(seen[++i])) return 'read';
        else if (cell) i++;
      }
      return '';
    }
    /* Prepares the places that stop the run: [{ text, read }], where read also stops when it is only read. The address is
     * calculated now: "[SP + 8]" stays the same place when SP changes. */
    guard(list = []) {
      return list.flatMap(({ text, read }) => {
        const place = this.locate(text);
        return place ? [{ text, read, place }] : [];
      });
    }
    // Did this step touch one of them?
    trips(guards, step) {
      for (const { text, read, place } of guards) {
        const how = Run.met(step, place, this.memory);
        if (how !== 'write' && !(how && read)) continue;
        this.caught = { text, from: step.from, n: step.n, wrote: how === 'write' };
        return true;
      }
      return false;
    }
    /* The steps that wrote a place, the last one first: [{ n, from, edit, val }], where val is what they left there.
     * Null if the text is not a place. */
    history(text, most = 200) {
      const place = this.locate(text);
      if (!place) return null;
      const { memory } = this,
        { cell, part, a, n } = place,
        map = cell ? memory.cells : memory.bytes,
        keys = cell ? [cell] : Array.from({ length: n }, (_, i) => a + BigInt(i)),
        now = new Map(keys.map(k => [k, map.get(k)]));
      const value = () => {
        if (cell) {
          const c = now.get(cell);
          if (!c) return { v: null, t: text };
          const { v, t, real } = c.val;
          return part && v !== null ? { v: BigInt.asUintN(part.n * 8, v >> part.shift), t } : { v, t, real };
        }
        const got = keys.map(k => now.get(k));
        if (got.every(x => x && x.b !== null))
          return { v: got.reduceRight((v, x) => (v << 8n) | BigInt(x.b), 0n), t: '' };
        return { v: null, t: (got.find(x => x && x.b === null) || { w: { val: { t: '?' } } }).w.val.t };
      };
      const out = [];
      for (let i = this.past.length - 1; i >= 0 && out.length < most; i--) {
        const step = this.past[i],
          { log } = step;
        if (Run.met(step, place, memory) !== 'write') continue;
        out.push({ n: step.n, from: step.from, edit: !!step.edit, val: value() });
        for (let k = log.length - 3; k >= 0; k -= 3)
          if (log[k] === map && now.has(log[k + 1])) now.set(log[k + 1], log[k + 2]);
      }
      return out;
    }
    // Goes back to just before the step number n
    backTo(n) {
      this.doubt = this.caught = null;
      while (this.count >= n && this.back());
    }

    /* Should the run stop here? stops: positions, as a Set, or as a Map that gives for each one { when, pass }: only stop if
     * this condition holds, and only the pass-th time. A condition that is not known, or cannot be calculated, stops too:
     * going on would hide it. passes: how many times each one was met, since the run last left. */
    stopsAt(stops, passes) {
      if (!stops.has(this.at)) return false;
      const { when = '', pass = 1 } = (stops.get && stops.get(this.at)) || {};
      if (when) {
        const x = this.measure(when);
        if (x.v === null) {
          this.doubt = { text: when, unknown: x.t, message: x.error };
          return true;
        }
        if (x.v === 0n) return false;
      }
      const n = (passes.get(this.at) || 0) + 1;
      passes.set(this.at, n);
      return n >= pass;
    }

    /* Goes past the current symbol. If it calls a function, comes back once the function is done: at the symbol that
     * follows, with a stack at least as short as now. A call is a symbol whose translation says so (":call"), or one
     * that leads elsewhere after having put something on the stack. */
    async over(options = {}) {
      this.doubt = this.caught = null;
      const guards = this.guard(options.guards),
        passes = new Map(),
        m = this.at < this.layer.size ? this.layer.at(this.at) : null,
        { top } = this.memory,
        now = this.memory.cell(top).v;
      if (!this.step() || this.halt) return 'halt';
      if (this.trips(guards, this.past[this.past.length - 1])) return 'stop';
      if (!m || this.at === m.e) return 'count';
      if (options.stops && this.stopsAt(options.stops, passes)) return 'stop';
      const v = this.memory.cell(top).v,
        called = m.c.template && m.c.template.some(p => p.place === 'c');
      if (!called && !(now !== null && v !== null && v < now)) return 'count';
      const done = () => {
        const v = this.memory.cell(top).v;
        return this.at === m.e && (now === null || v === null || v >= now);
      };
      return this.go({ ...options, done, passes, ready: guards });
    }

    /* Steps until something stops it: a halt, a position of "stops" (see stopsAt), done() being true, "until" steps, or
     * "cancelled". guards: the places that stop it when they are written, or read (see guard).
     * back: the same, going back in time. Returns what stopped it: halt, stop, count, start or cancelled. */
    async go({
      stops = new Set(),
      until = Infinity,
      back = false,
      done,
      cancelled,
      passes = new Map(),
      guards = [],
      ready = this.guard(guards)
    } = {}) {
      this.doubt = this.caught = null;
      let clock = Date.now();
      for (let n = 0; n < until; n++) {
        const undone = this.past[this.past.length - 1];
        if (!(back ? this.back() : this.step())) return back ? 'start' : 'halt';
        if (ready.length && this.trips(ready, back ? undone : this.past[this.past.length - 1]))
          return this.halt ? 'halt' : 'stop';
        if (this.halt) return 'halt';
        if (this.stopsAt(stops, passes) || (done && done())) return 'stop';
        if ((n & 63) === 63 && Date.now() - clock > SLICE) {
          await new Promise(r => setTimeout(r, 0));
          if (cancelled && cancelled()) return 'cancelled';
          clock = Date.now();
        }
      }
      return 'count';
    }

    /* What the last step touched: { cells: { read, wrote }, bytes: { read, wrote }, file }.
     * Cells by name in capitals, bytes as a list of [address, count], places of the file the same way. */
    touched() {
      const last = this.past[this.past.length - 1],
        out = { cells: { read: new Set(), wrote: new Set() }, bytes: { read: [], wrote: [] }, file: [] };
      if (!last) return out;
      const { memory } = this;
      for (let i = 0; i < last.seen.length; i++) {
        const x = last.seen[i];
        if (typeof x === 'string') out.cells.read.add(x);
        else if (x === null) out.file.push([last.seen[++i], last.seen[++i]]);
        else out.bytes.read.push([x, last.seen[++i]]);
      }
      const wrote = new Set();
      for (let i = 0; i < last.log.length; i += 3) {
        const [map, key] = [last.log[i], last.log[i + 1]];
        if (map === memory.cells) out.cells.wrote.add(key);
        else if (map === memory.bytes) wrote.add(key);
      }
      for (const a of [...wrote].sort((x, y) => (x < y ? -1 : 1))) {
        const end = out.bytes.wrote[out.bytes.wrote.length - 1];
        if (end && end[0] + BigInt(end[1]) === a) end[1]++;
        else out.bytes.wrote.push([a, 1]);
      }
      return out;
    }
    // Where the step number n was done: its position, or -1 if it is forgotten or was not a step
    whereWas(n) {
      const { past } = this;
      let a = 0;
      for (let b = past.length; a < b;) {
        const m = (a + b) >> 1;
        if (past[m].n < n) a = m + 1;
        else b = m;
      }
      return a < past.length && past[a].n === n && !past[a].edit ? past[a].from : -1;
    }

    /* Everything there is to show, for the interface: the position, why it waits, what comes next, the cells, the stack
     * and the rest of the memory. A long memory is cut: what the last step touched comes first. */
    view({ stack = 64, other = 200, names = [] } = {}) {
      const { memory, layer } = this,
        { doc } = layer,
        w = BigInt(memory.word),
        hit = this.touched(),
        near = (list, a, n) => list.some(([p, m]) => p < a + BigInt(n) && a < p + BigInt(m)),
        plain = v => ({ v: v.v, t: v.t, real: v.real });
      const x = this.at < layer.size && this.at >= 0 ? this.read(this.at) : null;
      // The names given in the current function, at the places their texts write
      const called = names.flatMap(({ text, name }) => {
        const place = this.locate(text);
        return place ? [{ ...place, name }] : [];
      });
      const row = r => ({
        a: r.a,
        off: r.off,
        names: r.names.concat(
          called.filter(c => !c.cell && c.a >= r.a && c.a < r.a + w).map(c => ({ at: Number(c.a - r.a), name: c.name }))
        ),
        parts: r.parts.map(p => ({
          at: p.at,
          n: p.n,
          val: p.val ? plain(p.val) : null,
          by: p.w ? this.whereWas(p.w.line) : -1,
          file: p.file === undefined ? null : p.file, // where the file gives this value; -1 for zeros it does not hold
          step: p.w ? p.w.line : 0,
          read: near(hit.bytes.read, r.a + BigInt(p.at), p.n),
          wrote: near(hit.bytes.wrote, r.a + BigInt(p.at), p.n)
        }))
      });
      // The stack: from its top, up to where it started
      const top = memory.cell(memory.top).v,
        base = top === null ? 0n : top,
        { high } = memory,
        used = top !== null && high !== null && high > top ? (high - top + w - 1n) / w : 0n,
        shown = Number(used < BigInt(stack) ? used : BigInt(stack)),
        pile = [];
      for (let k = shown - 1; k >= 0; k--) pile.push(row(memory.row(top + BigInt(k) * w, top)));
      // The rest: what was just touched, then what was written
      const inPile = a => top !== null && a >= top && a < top + BigInt(shown) * w,
        rest = new Map(),
        add = a => {
          const d = (((a - base) % w) + w) % w,
            at = a - d;
          if (!inPile(at) && !rest.has(at)) rest.set(at, 0);
        };
      let more = 0;
      for (const [a, n] of hit.bytes.wrote.concat(hit.bytes.read)) for (let k = 0; k < n; k += 1) add(a + BigInt(k));
      const first = rest.size;
      for (const [a, x] of memory.bytes) {
        // What was prepared for each symbol is only shown once it is used
        if (x.w.line < 0) {
          more = 1;
          continue;
        }
        if (rest.size >= first + other) {
          more = memory.bytes.size;
          break;
        }
        add(a);
      }
      return {
        at: this.at,
        start: this.start,
        count: this.count,
        halt: this.halt,
        errors: this.errors,
        past: this.past.length,
        next: x && {
          s: x.s,
          e: x.e,
          name: x.name,
          rule: x.rule,
          action: x.text === null ? null : x.text.slice(0, 1000),
          text: E.translate(doc, layer, x.s, x.e).trim().slice(0, 300)
        },
        place: this.place(this.at),
        effect: !!this.effect(this.place(this.at), x && x.s === this.at ? x : null),
        file: hit.file.map(([p, n]) => [Number(p), n]),
        cells: [...memory.cells].map(([key, c]) => ({
          name: c.name,
          called: called.filter(x => x.cell === key).map(x => x.name),
          val: plain(c.val),
          note: c.note,
          step: c.line,
          by: this.whereWas(c.line),
          read: hit.cells.read.has(key),
          wrote: hit.cells.wrote.has(key)
        })),
        stack: pile,
        deeper: Number(used) - shown,
        other: [...rest.keys()].sort((p, q) => (p < q ? 1 : -1)).map(a => row(memory.row(a, top))),
        more: more > 0
      };
    }
  }

  const api = { Run, orders, check, checkValue, MOST };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Runner = api;
})(typeof self !== 'undefined' ? self : this);
