/* Archeos: calculation thread.
 *
 * The interface describes what it wants to show ("state"), and this thread answers with what to draw.
 * Only the last request counts: a newer one interrupts the previous one.
 * An unchanged rule that reads an unchanged layer is never calculated again.
 */
(function (root) {
  'use strict';
  if (typeof importScripts === 'function' && !root.Engine) {
    importScripts('i18n.js');
    importScripts(
      ...Object.keys(root.I18n.LANGUAGES)
        .filter(x => x !== root.I18n.SOURCE)
        .map(x => 'locales/' + x + '.js'),
      'engine.js',
      'graph.js',
      'memory.js',
      'locals.js',
      'run.js',
      'study.js',
      'align.js',
      'records.js'
    );
  }
  const I18n = root.I18n || require('./i18n.js'),
    { t: tr, nf, plural } = I18n;
  const E = root.Engine || require('./engine.js'),
    G = root.Graph || require('./graph.js'),
    R = root.Runner || require('./run.js'),
    L = root.Locals || require('./locals.js'),
    T = root.Study || require('./study.js'),
    A = root.Align || require('./align.js'),
    O = root.Records || require('./records.js');
  const KEPT = 6; // variants kept per layer: undoing or turning a rule back on is immediate
  const KEPT_MARKS = 100e6; // characters kept in total for these variants
  const SHOWN_NAMES = 200000; // names of places sent to the interface
  const MAX_HITS = 1000000;
  const MOST_COMPARED = 8e6; // symbols of each file, when two files are compared
  const MOST_LINES = 300,
    MOST_WIDE = 90; // lines of a block in the graph, and characters per line

  const layerOf = (project, k) => project.layers[k - 1];
  const bare = ({ note: _note, tags: _tags, tries: _tries, form: _form, ...rule }) => rule;

  // Names that rule number index of layer k can use
  function visibleNames(project, k, index) {
    const chars = new Set(),
      groups = new Set();
    const add = r => {
      if (!r.off) (r.group ? groups : chars).add(r.name);
    };
    for (const l of project.layers.slice(0, k - 1)) l.rules.forEach(add);
    const L = layerOf(project, k);
    if (L && L.ordered) L.rules.slice(0, index).forEach(add);
    return { chars, groups };
  }

  // A name that cannot be found may exist in the same layer: say what to do then
  function explain(e, project, k, id) {
    if (!(e instanceof E.PatternError)) throw e;
    const L = layerOf(project, k),
      other = e.missing && L && L.rules.find(r => r.name === e.missing && r.id !== id);
    if (!other) return { text: e.message };
    if (other.off) return { text: tr('“{0}” is created by a rule that is turned off.', e.missing) };
    if (L.ordered)
      return { text: tr('“{0}” is created lower in this layer. Move its rule above this one with ↑.', e.missing) };
    return {
      text: tr(
        '“{0}” is created in the same layer. To use it, the rules of the layer must apply one after the other.',
        e.missing
      ),
      order: true
    };
  }

  // A pattern written elsewhere than in a rule: the error names that place
  const relabel = (s, name) => {
    const from = tr('Spelling');
    return s.startsWith(from) ? name + s.slice(from.length) : s;
  };

  /* ---------- Splitting into lines ---------- */

  /* Lines are described by blocks { line, pos, step, zone }: line line + j starts at pos + j * step.
   * A long raw range thus fits in a single block. step = 0: heading line of the groups opened at pos.
   * step = E.BY_MARK: each line contains a single marked character, and mark is the rank of the first one. */
  async function layout(layer, { cols, content, chars, breaks }, { n, S, F, T }, cancelled) {
    const { doc } = layer,
      raw = doc.raw,
      size = raw.length,
      bytes = doc.mode === 'bytes';
    const zones = [];
    for (let l = layer; l; l = l.below)
      for (const z of l.zones)
        for (let i = 0; i < z.starts.length; i++) {
          const a = layer.up(z.starts[i]),
            b = layer.up(z.ends[i]);
          if (a < b)
            zones.push({
              name: z.name,
              a,
              b,
              of: z.owners && z.owners[i] ? z.of + ' ' + layer.up(z.owners[i][0]) : ''
            });
        }
    zones.sort((p, q) => p.a - q.a || q.b - p.b);
    // num: rank among the zones of the same name, 0 if it is alone. link: zone it is linked to, or -1
    const places = new Map(),
      ranks = new Map();
    zones.forEach((z, i) => {
      places.set(z.name + ' ' + z.a, i);
      ranks.set(z.name, (z.num = (ranks.get(z.name) || 0) + 1));
    });
    for (const z of zones) {
      if (ranks.get(z.name) === 1) z.num = 0;
      z.link = z.of && places.has(z.of) ? places.get(z.of) : -1;
      delete z.of;
    }
    const cuts = [...new Set(zones.flatMap(z => [z.a, z.b]))].sort((a, b) => a - b);
    const line = new E.Grow(),
      pos = new E.Grow(),
      step = new E.Grow(),
      zone = new E.Grow(Int32Array),
      mark = new E.Grow();
    const w = bytes ? 3 : 1,
      per = Math.max(1, Math.floor(cols / w));
    let lines = 0,
      x = 0,
      cut = 0,
      nextZone = 0,
      active = [],
      inside = -1;
    const block = (p, s, count, m = 0) => {
      line.push(lines);
      pos.push(p);
      step.push(s);
      zone.push(inside);
      mark.push(m);
      lines += count;
    };
    const startLine = p => {
      while (cut < cuts.length && cuts[cut] < p) cut++;
      if (cuts[cut] === p) {
        cut++;
        const before = nextZone;
        while (nextZone < zones.length && zones[nextZone].a === p) active.push(nextZone++);
        active = active.filter(z => zones[z].b > p);
        inside = active.reduce((m, z) => (m < 0 || zones[z].b - zones[z].a <= zones[m].b - zones[m].a ? z : m), -1);
        if (nextZone > before) block(p, 0, 1);
      }
      block(p, per, 1);
      x = 0;
    };
    startLine(0);
    const run = (p, q) => {
      // raw range without a break
      const room = Math.floor((cols - x) / w);
      if (q - p <= room) {
        x += (q - p) * w;
        return;
      }
      if (x > 0) p += Math.max(0, room);
      if (x > 0) startLine(p);
      const full = Math.ceil((q - p) / per);
      if (full > 1) lines += full - 1;
      x = (q - p - (full - 1) * per) * w;
    };
    const widths = E.allNames().map(name => Math.min(cols, E.labelLen(name) + 3)),
      ends = E.allNames().map((name, i) => breaks.has(E.NAMED + i));
    let p = 0,
      i = 0;
    const wide = Int32Array.from(widths),
      last = Uint8Array.from(ends),
      named = E.NAMED;
    // Characters that follow each other with nothing between them and no group start: by far the most frequent case
    const chain = () => {
      const stop = cut < cuts.length ? cuts[cut] : size,
        most = Math.min(n, i + 200000);
      let q = p,
        j = i,
        y = x;
      // When each character ends its line, the current line and the following ones fit in one block
      if (y === 0 && line.a[line.n - 1] === lines - 1 && pos.a[pos.n - 1] === q) {
        const from = j;
        for (; j < most && S[j] === q && last[T[j] - named] === 1 && F[j] < stop; j++) q = F[j];
        if (j - from > 1) {
          step.a[step.n - 1] = E.BY_MARK;
          mark.a[mark.n - 1] = from;
          lines += j - from - 1;
          block(q, per, 1);
        } else {
          q = p;
          j = from;
        }
      }
      for (const until = j; j < most && S[j] === q; j++) {
        if (j - until > 64 && y === 0) break;
        const t = T[j] - named,
          v = wide[t],
          e = F[j];
        if (e >= stop) break;
        if (y + v > cols && y > 0) {
          block(q, per, 1);
          y = 0;
        }
        y += v;
        q = e;
        if (last[t] === 1) {
          block(q, per, 1);
          y = 0;
        }
      }
      p = q;
      i = j;
      x = y;
    };
    const more = () => {
      for (let k = 0; p < size && k < 40000; k++) {
        while (cut < cuts.length && cuts[cut] < p) cut++;
        if (!content && cuts[cut] !== p && i < n && S[i] === p) {
          const from = i;
          chain();
          if (i - from > 1000) k += 10000;
          if (p >= size) break;
        }
        if (cut < cuts.length && cuts[cut] === p) startLine(p);
        if (i < n && S[i] === p) {
          const t = T[i],
            v = content
              ? Math.min(cols, E.labelLen(E.markLabel(doc, { s: p, e: F[i], t }, { content, chars })) + 3)
              : widths[t - E.NAMED];
          if (x + v > cols && x > 0) startLine(p);
          x += v;
          p = F[i++];
          if (ends[t - E.NAMED] && p < size) startLine(p);
          continue;
        }
        let q = i < n ? S[i] : size,
          nl = false;
        if (cut < cuts.length && cuts[cut] < q) q = cuts[cut];
        if (!bytes) {
          const n = raw.indexOf(10, p);
          if (n >= 0 && n < q) {
            q = n + 1;
            nl = true;
          }
        }
        run(p, q);
        p = q;
        if (nl && p < size) startLine(p);
      }
      return p < size;
    };
    if (!(await E.inSlices(more, cancelled))) return null;
    return {
      zones,
      lines,
      per,
      blocks: { line: line.done(), pos: pos.done(), step: step.done(), zone: zone.done(), mark: mark.done() }
    };
  }

  // For each slice of the file: the character present, and the marked share
  async function core(layer, h, cancelled, flat) {
    if (layer.core && layer.core.rows.length === h) return layer.core;
    const per = layer.doc.raw.length / h,
      rows = new Int32Array(h),
      fill = new Float64Array(h),
      f = flat || layer.flatten();
    if (!flat && !(await E.inSlices(f.more, cancelled))) return null;
    const { n, S, F, T } = f;
    let i = 0,
      row = 0,
      low = 0,
      high = -1,
      sum = 0;
    const close = () => {
      fill[row] += sum / per;
      sum = 0;
      high = -1;
    };
    const more = () => {
      for (const stop = Math.min(n, i + 100000); i < stop; i++) {
        const a = S[i],
          b = F[i];
        // As long as we stay in the same slice, all there is to do is add
        if (a >= low && b <= high) {
          sum += b - a;
          continue;
        }
        close();
        const y0 = Math.floor(a / per),
          y1 = b <= (y0 + 1) * per ? y0 : Math.min(h - 1, Math.ceil(b / per) - 1);
        if (y0 === y1) {
          if (!rows[y0]) rows[y0] = T[i];
          row = y0;
          low = y0 * per;
          high = low + per;
          sum = b - a;
          continue;
        }
        for (let y = y0; y <= y1; y++) {
          if (!rows[y]) rows[y] = T[i];
          fill[y] += Math.max(0, Math.min(b, (y + 1) * per) - Math.max(a, y * per)) / per;
        }
      }
      if (i >= n) close();
      return i < n;
    };
    if (!(await E.inSlices(more, cancelled))) return null;
    return (layer.core = { rows, fill });
  }

  /* ---------- Pages of the translation ---------- */

  /* A page ends after a character whose rule asks to go to the next page.
   * Several of these characters in a row only close a single page. */
  const turns = m => m !== null && !!m.c.rule.pageAfter;
  function pageEnd(layer, p, count) {
    let closing = false;
    for (let n = 0; p < layer.size && n < count; n++) {
      const m = layer.at(p),
        t = turns(m);
      if (closing && !t) break;
      closing = t;
      p = m === null ? p + 1 : m.e;
    }
    return p;
  }
  // Start of the page that contains the symbol at p, or null if it is more than count symbols away
  function pageStart(layer, p, count) {
    let after = turns(layer.at(p));
    for (let n = 1; p > 0 && n < count; n++) {
      const m = layer.at(p - 1),
        t = turns(m);
      if (t && !after) return p;
      after = t;
      p = m === null ? p - 1 : m.s;
    }
    return p > 0 ? null : 0;
  }

  /* ---------- Helpers ---------- */

  /* On a large file, other threads each take a share of the long jobs. They read the file and the layers in the same
   * memory, without copying. Without shared memory (page opened from the disk), the calculation thread does everything alone. */
  const HELP_FROM = 4e6; // bytes below which a single thread is faster
  class Helpers {
    constructor(spawn, count) {
      this.waiting = new Map();
      this.asked = 0;
      this.broken = false;
      this.list = Array.from({ length: count }, () => {
        const w = spawn();
        w.onmessage = ({ data }) => {
          const f = this.waiting.get(data.id);
          this.waiting.delete(data.id);
          f(data.value);
        };
        w.onerror = () => {
          this.broken = true;
          for (const f of this.waiting.values()) f(null);
          this.waiting.clear();
        };
        return w;
      });
    }
    open(raw) {
      for (const w of this.list) w.postMessage({ type: 'help', what: 'open', raw });
    }
    // Gives everyone a share. Returns their answers in order, or null if one of them could not finish
    async share(job, parts, { cancelled, progress } = {}) {
      if (this.broken) return null;
      // Specific to this job: a flag to interrupt it, and how far each one has got
      const stop = new Int32Array(new SharedArrayBuffer(4)),
        done = new Float64Array(new SharedArrayBuffer(8 * parts.length));
      const all = Promise.all(
        parts.map(
          (part, i) =>
            new Promise(ok => {
              this.waiting.set(++this.asked, ok);
              this.list[i].postMessage({ type: 'help', id: this.asked, slot: i, stop, done, ...job, part });
            })
        )
      );
      let over = false;
      all.then(() => {
        over = true;
      });
      while (!over) {
        await Promise.race([all, new Promise(r => setTimeout(r, 30))]);
        if (cancelled && cancelled()) {
          Atomics.store(stop, 0, 1);
          await all;
          return null;
        }
        if (progress && !over) progress(done.reduce((a, b) => a + b, 0) / parts.length);
      }
      const out = await all;
      return out.every(Boolean) ? out : null;
    }
  }
  // The helper's side
  function helper(post) {
    let doc = null;
    return async m => {
      if (m.what === 'open') {
        doc = E.makeDoc(m.raw, 'bytes');
        return;
      }
      const cancelled = () => Atomics.load(m.stop, 0) !== 0,
        { part, done } = m;
      let value = null;
      try {
        const tables = new Map(m.tables),
          layer = E.unpack(m.layers, doc, tables);
        if (m.what === 'read') {
          const progress = p => {
            done[m.slot] = Math.max(0, Math.min(1, (p * doc.raw.length - part.from) / (part.to - part.from)));
          };
          const resume = m.resume ? E.unpackRules([m.resume], layer, tables)[0] : null;
          value = await E.runChain(layer, E.unpackRules(m.rules, layer, tables), {
            cancelled,
            progress,
            resume,
            scope: m.scope,
            part
          });
          if (value && value.bad) value = null;
        } else if (m.what === 'links') {
          const n = layer.S.length,
            progress = p => {
              done[m.slot] = (p * n - part[0]) / (part[1] - part[0]);
            };
          value = await E.findLinks(layer, { cancelled, progress, range: part });
        } else if (m.what === 'find')
          value = await E.findAll(layer, E.unpackRules([m.rule], layer, tables)[0], {
            cancelled,
            limit: m.limit,
            range: part
          });
        else value = await E.findMasked(layer, E.unpackRules(m.rules, layer.below, tables), { cancelled, range: part });
      } catch (e) {
        value = null;
      }
      post({ id: m.id, value });
    };
  }

  /* ---------- Session ---------- */

  class Session {
    // spawn, if given, starts another calculation thread; helpers: how many to start
    // quiet: only reads the layers, for a file that is compared and not displayed
    constructor(post, { spawn = null, helpers = 0, quiet = false } = {}) {
      this.quiet = quiet;
      this.rival = null; // the session of the file this one is compared with
      this.spawn = E.SHARED && helpers > 1 ? spawn : null;
      this.count = helpers;
      this.helpers = null;
      this.post = post;
      this.doc = null;
      this.locals = [];
      this.want = null;
      this.running = false;
      this.layers = [];
      this.shown = null;
      this.tables = new Map();
      this.drawings = [];
      this.machine = null; // the run in progress: { run, view, busy }
    }

    open({ bytes, mode, encoding, id }) {
      if (this.machine && this.machine.busy) this.machine.busy.stop = true;
      this.machine = null;
      let raw = bytes;
      if (mode === 'text') {
        const s = new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes);
        raw = new Uint32Array(s.length);
        let n = 0;
        for (let i = 0; i < s.length; n++) {
          const c = s.codePointAt(i);
          raw[n] = c;
          i += c > 0xffff ? 2 : 1;
        }
        raw = raw.slice(0, n);
      }
      // The helpers read the file in the same memory
      this.helped = false;
      if (this.spawn && mode === 'bytes' && raw.length > HELP_FROM) {
        if (raw.buffer instanceof ArrayBuffer) {
          const own = E.alloc(Uint8Array, raw.length);
          own.set(raw);
          raw = own;
        }
        try {
          if (!this.helpers) this.helpers = new Helpers(this.spawn, this.count);
          this.helpers.open(raw);
          this.helped = true;
        } catch {
          this.spawn = null;
        }
      }
      this.namesSent = null;
      this.rival = this.aligned = this.studied = null;
      this.doc = E.makeDoc(raw, mode);
      this.base = E.baseLayer(this.doc);
      this.id = id;
      this.layers = [];
      this.shown = null;
      this.sent = {};
      this.coreSent = null;
      this.drawings = [];
      this.post({ type: 'opened', id, raw: mode === 'text' ? raw : null });
    }

    state(s) {
      // What changes nothing to the reading must not start it again
      const layers = s.project.layers.map(L => ({ ...L, rules: L.rules.map(bare) }));
      s = { ...s, project: { ...s.project, layers } };
      this.want = this.told = s;
      this.places({
        file: s.file,
        list: s.project.places || [],
        notes: s.project.notes || [],
        locals: s.project.locals || []
      });
      if (!this.running) this.loop();
    }

    // Names and comments only change the text of translations: they apply right away
    places({ file, list, notes, locals = [] }) {
      if (!this.doc || file !== this.id) return;
      this.doc.places = new E.Places(
        new Map(list.map(x => [x.pos, x.name])),
        this.doc.places ? this.doc.places.lists : []
      );
      const said = notes.filter(x => x.text);
      this.doc.notes = { pos: said.map(x => x.pos), texts: said.map(x => x.text) };
      this.locals = locals;
      this.doc.locals = null;
    }

    /* Prepares the names that belong to functions, for the translations of this layer. A function is made of the pieces the
     * graph finds, which are only known once the search for links is finished: until then, nothing is renamed. */
    async localize(layer) {
      const { doc, locals } = this;
      if (!locals.length || (doc.locals && doc.locals.layer === layer)) return;
      const list = this.linked();
      if (!list.length || list.some(l => !l.links)) return;
      const starts = await G.findStarts(list);
      if (!this.traced || this.traced.layer !== layer || this.traced.starts.length !== starts.length)
        this.traced = { layer, starts, pieces: new Map() };
      const { pieces } = this.traced,
        spans = [];
      let since = performance.now();
      for (let i = 0; i < locals.length;) {
        const { pos } = locals[i],
          own = [];
        for (; i < locals.length && locals[i].pos === pos; i++) own.push(locals[i]);
        if (!G.has(starts, pos) || layer.down(pos) !== pos) continue;
        if (!pieces.has(pos))
          pieces.set(
            pos,
            G.trace(layer, pos, starts).blocks.map(b => [b.a, b.b])
          );
        const write = L.writer(own, E.dress);
        for (const [a, b] of pieces.get(pos)) spans.push({ a, b, write, own });
        if (performance.now() - since > 20) {
          await E.pause();
          since = performance.now();
        }
      }
      if (this.locals !== locals || this.shown !== layer) return;
      spans.sort((x, y) => x.a - y.a);
      // Two functions can share an ending: the first one names it
      const from = spans.map(x => x.a),
        around = p => {
          const x = spans[E.lowerBound(from, from.length, p + 1) - 1];
          return x && p < x.b ? x : null;
        };
      doc.locals = {
        layer,
        at: p => (around(p) || { write: null }).write,
        names: p => (around(p) || { own: [] }).own
      };
    }

    /* The places named by the rules. Translations use them at once; the interface then receives the first ones,
     * in the order of the rules, to show them without having to ask. */
    async nameplaces(cancelled) {
      const lists = [];
      // Applied one after the other, the rules of a layer form several stacked ones
      const stack = [];
      for (let l = this.layers[this.layers.length - 1].layer; l && l.below; l = l.below) stack.unshift(l);
      for (const l of stack) {
        const own = await E.findPlaces(l, cancelled);
        if (!own) return;
        lists.push(...own);
      }
      const { doc } = this,
        old = doc.places ? doc.places.lists : [];
      const same = old.length === lists.length && lists.every((x, i) => x === old[i]);
      if (same && this.namesSent === this.id) return;
      doc.places = new E.Places(doc.places ? doc.places.mine : new Map(), lists);
      if (!same) this.post({ type: 'told', file: this.id });
      const places = doc.places,
        at = new Set(),
        pos = [],
        names = [];
      const total = lists.reduce((n, x) => n + x.pos.length, 0);
      let l = 0,
        i = 0;
      const more = () => {
        for (let n = 0; n < 1000 && l < lists.length && pos.length < SHOWN_NAMES; n++) {
          if (i >= lists[l].pos.length) {
            l++;
            i = 0;
            continue;
          }
          const p = lists[l].pos[i++];
          if (at.has(p)) continue;
          at.add(p);
          const name = places.own(p);
          if (name) {
            pos.push(p);
            names.push(name);
          }
        }
        return l < lists.length && pos.length < SHOWN_NAMES;
      };
      if (!(await E.inSlices(more, cancelled))) return;
      this.namesSent = this.id;
      this.post({
        type: 'named',
        file: this.id,
        pos,
        names: names.join('\n'),
        total: l < lists.length ? total : pos.length
      });
    }

    async loop() {
      this.running = true;
      let s;
      while ((s = this.want)) {
        const cancelled = () => this.want !== s;
        try {
          await this.process(s, cancelled);
        } catch (e) {
          this.post({ type: 'crash', message: String((e && e.stack) || e) });
        }
        if (!cancelled()) this.want = null;
      }
      this.running = false;
    }

    // Splits the reading of a layer. Returns a function for runChain, or null if it is not worth it
    divideRead(input, compiled, resume, scope, opts) {
      if (!this.helped || compiled.some(c => c && c.each)) return null;
      return async starts => {
        // Equal shares of what there is to read
        const spans = scope
          ? E.zonesOf(input, scope)
              .map(z => [input.up(z[0]), input.down(z[1])])
              .filter(z => z[0] < z[1])
          : [[0, input.size]];
        const total = spans.reduce((n, z) => n + z[1] - z[0], 0),
          per = Math.ceil(total / this.count),
          cuts = [];
        if (total < HELP_FROM || !starts.length) return null;
        let n = 0;
        for (const [a, b] of spans) {
          for (; cuts.length * per < n + b - a;) cuts.push(a + cuts.length * per - n);
          n += b - a;
        }
        cuts[0] = starts[0];
        const parts = cuts
          .map((from, i) => ({ from, to: i + 1 < cuts.length ? cuts[i + 1] : input.size }))
          .filter(x => x.from < x.to);
        return this.helpers.share(
          {
            what: 'read',
            layers: E.pack(input),
            tables: [...this.tables],
            rules: E.packRules(compiled),
            resume: resume && E.packRules([resume])[0],
            scope
          },
          parts,
          opts
        );
      };
    }
    // Splits the search for the matches of a single rule, from p
    divideFind(input, c, limit, cancelled) {
      if (!this.helped || c.each) return undefined;
      return p => {
        // More shares than threads would be useless: each one reads its own from end to end
        const per = Math.ceil((input.size - p) / this.count);
        if (per < HELP_FROM / 8) return null;
        return this.helpers.share(
          { what: 'find', layers: E.pack(input), tables: [...this.tables], rule: E.packRules([c])[0], limit },
          Array.from({ length: this.count }, (_, i) => [p + i * per, Math.min(input.size, p + (i + 1) * per)]),
          { cancelled }
        );
      };
    }
    // Splits a job over the characters of a layer
    divideMarks(layer, what, opts) {
      const n = layer.S.length;
      if (!this.helped || n < 200000) return null;
      return (job, progress) =>
        this.helpers.share(
          { what, layers: E.pack(layer), tables: [...this.tables], ...job },
          Array.from({ length: this.count }, (_, i) => [
            Math.floor((n * i) / this.count),
            Math.floor((n * (i + 1)) / this.count)
          ]),
          { ...opts, progress }
        );
    }

    // A modified table is seen at once by the rules already calculated
    setTables(list) {
      this.tables.clear();
      for (const t of list) this.tables.set(t.name, E.parseTable(t.text));
      this.tableNames = this.short([...this.tables.keys()].join('\n'));
    }

    // Inserts the reusable pieces. A rule that asks for an unknown one keeps its error for display
    expand(s) {
      const pieces = (this.pieces = new Map((s.project.pieces || []).map(p => [p.name, p.text])));
      this.given = new Set(s.project.layers.flatMap(l => l.rules.map(r => r.name)));
      const full = r => {
        try {
          return E.expandRule(r, pieces);
        } catch (e) {
          if (!(e instanceof E.PatternError)) throw e;
          return { ...r, broken: e.message };
        }
      };
      return {
        ...s,
        project: { ...s.project, layers: s.project.layers.map(l => ({ ...l, rules: l.rules.map(full) })) },
        edit: s.edit && { ...s.edit, draft: full(s.edit.draft) }
      };
    }

    // Pattern after which a sequential reading resumes, or null
    resume(project, k, input, info) {
      const L = layerOf(project, k);
      if (!(L.resume || '').trim()) return null;
      try {
        return this.compile(project, E.expandRule({ name: '', content: L.resume }, this.pieces), k, 0, input);
      } catch (e) {
        info.resume[k] = relabel(explain(e, project, k).text, tr('Resume after'));
        return null;
      }
    }

    // Group the sequential reading of layer k is limited to, or ''
    scope(project, k) {
      const L = layerOf(project, k);
      return (L && L.chain && L.inside) || '';
    }

    compile(project, rule, k, index, input) {
      if (rule.broken) throw new E.PatternError(rule.broken);
      const names = this.names(project, k, index),
        { chars, groups } = names,
        inside = this.scope(project, k);
      // In a reading limited to a group, a free rule is read as if it were restricted to it
      if (inside && !rule.inside && !rule.group) rule = { ...rule, inside };
      // An unchanged rule that reads the same layer is already prepared
      const made = input.made || (input.made = new Map()),
        key = JSON.stringify(rule) + names.key + this.tableNames,
        old = made.get(key);
      if (old && !old.exhausted && !old.flooded) return old;
      const c = E.compileRule(rule, input, this.doc, chars, groups, this.tables);
      if (made.size > 5000) made.clear();
      made.set(key, c);
      return c;
    }

    // A short text that stands for a long one, which is part of the key of every rule
    short(text) {
      const all = this.shorts || (this.shorts = new Map());
      if (!all.has(text)) all.set(text, ' ' + (this.shortCount = (this.shortCount || 0) + 1));
      const v = all.get(text);
      // Numbers are never used twice: forgetting one only means preparing the rules again
      if (all.size > 2000) all.clear();
      return v;
    }

    // Usable names, with what is needed to compare them from one request to the next
    names(project, k, index) {
      if (this.named !== project) {
        this.named = project;
        this.nameSets = new Map();
      }
      const L = layerOf(project, k),
        id = k + ' ' + (L && L.ordered ? index : 0);
      let v = this.nameSets.get(id);
      if (!v) {
        v = visibleNames(project, k, index);
        v.key = this.short(JSON.stringify([[...v.chars], [...v.groups]]));
        this.nameSets.set(id, v);
      }
      return v;
    }

    async runLayer(project, k, input, info, opts) {
      const L = layerOf(project, k),
        signature = (r, index) => JSON.stringify(r) + this.names(project, k, index).key + this.tableNames;
      const cache = from => from.next || (from.next = new Map());
      const known = (from, key) => {
        const m = cache(from),
          v = m.get(key);
        if (v) {
          m.delete(key);
          m.set(key, v);
        }
        return v;
      };
      const keep = (from, key, v) => {
        const m = cache(from);
        m.set(key, v);
        if (m.size > KEPT) m.delete(m.keys().next().value);
      };
      const one = (r, from, i) => {
        if (r.off) return null;
        this.working = r.id;
        try {
          return this.compile(project, r, k, i, from);
        } catch (e) {
          info.errors[r.id] = explain(e, project, k, r.id).text;
          return null;
        }
      };
      let out;
      if (L.ordered) {
        const keys = L.rules.map(signature);
        out = await E.runOrdered(input, L.rules, one, {
          ...opts,
          known: (from, i) => known(from, keys[i]),
          keep: (from, i, v) => keep(from, keys[i], v)
        });
      } else {
        const scope = this.scope(project, k),
          lost = scope && !visibleNames(project, k, 0).groups.has(scope);
        if (lost) info.scope[k] = tr('The group “{0}” does not exist in the layers below. Nothing is read.', scope);
        const compiled = L.rules.map(r => (lost && !r.group ? null : one(r, input, 0))),
          resume = L.chain && !lost ? this.resume(project, k, input, info) : null;
        const names = signature(null, 0),
          key =
            'C' +
            scope +
            '\n' +
            (L.chain ? 'S' + JSON.stringify(resume ? resume.rule : null) : L.longest) +
            names +
            L.rules.map((r, i) => (compiled[i] ? JSON.stringify(r) : '-'));
        let layer = known(input, key);
        // Only translations changed: the matches already found stay valid
        const shape = JSON.stringify([
          L.chain,
          scope,
          L.longest,
          resume && resume.rule,
          names,
          L.rules.map((r, i) => compiled[i] && E.shapeOf(r))
        ]);
        if (!layer) {
          const twin = [...cache(input).values()].find(v => v.shape === shape);
          layer = twin ? E.retell(twin, compiled) : null;
          if (layer) {
            layer.shape = shape;
            layer.frame = twin.frame;
            keep(input, key, layer);
          }
        }
        if (!layer) {
          if (opts.preview && L.chain && !lost) await opts.preview(k, input, compiled, resume, scope);
          // From one reading to the next, almost everything stays the same: start from the last one that has the same starting points
          const frame = JSON.stringify([scope, resume && resume.rule, names]),
            from = L.chain && [...cache(input).values()].reverse().find(v => v.frame === frame);
          layer = L.chain
            ? await E.runChain(input, compiled, {
                ...opts,
                resume,
                from,
                scope: lost ? '' : scope,
                divide: this.divideRead(input, compiled, resume, lost ? '' : scope, opts)
              })
            : await E.runLayer(input, compiled, { ...opts, longest: L.longest });
          if (!layer) return null;
          layer.shape = shape;
          layer.frame = L.chain ? frame : null;
          keep(input, key, layer);
        }
        out = { layer, used: layer.compiled, counts: layer.counts };
      }
      if (!out) return null;
      out.used.forEach((c, i) => {
        if (!c) return;
        if (c.flooded)
          info.errors[L.rules[i].id] = tr(
            'Rule not applied: it recognizes more than {0} sequences, or the memory set aside for all rules is full. Make it more specific, for example by limiting it to a group.',
            nf(c.rule.group ? E.MAX_ZONES : E.MAX_MARKS)
          );
        else if (c.dead) info.errors[L.rules[i].id] = tr(E.COSTLY_MESSAGE);
        else if (c.exhausted)
          info.errors[L.rules[i].id] =
            plural(c.exhausted, 'position too costly to try', 'positions too costly to try') +
            tr(': some sequences may be missing. Limit the repetitions.');
      });
      return out;
    }

    async process(s, cancelled) {
      s = this.expand(s);
      const { project, edit } = s,
        { doc } = this;
      if (!doc || s.file !== this.id) return;
      this.setTables(project.tables);
      const began = performance.now(),
        info = { errors: {}, resume: {}, scope: {}, layers: [] };
      let told = 0;
      const opts = {
        cancelled,
        progress: p => {
          const t = performance.now();
          if (t - began > 120 && t - told > 50) {
            told = t;
            this.post({ type: 'busy', k: this.layers.length, p, rule: this.working });
          }
        }
      };
      this.layers = [{ layer: this.base, counts: [] }];
      // When a file opens, what is being looked at is read first; the rest follows
      if (!this.sent.layer && doc.raw.length > HELP_FROM && s.top >= 0)
        opts.preview = async (k, input, compiled, resume, scope) => {
          if (k !== s.view) return;
          const layer = await E.glimpse(input, compiled, {
            from: Math.max(0, s.top - 1024),
            to: Math.min(doc.raw.length, s.top + 65536),
            resume,
            scope,
            cancelled
          });
          if (layer && !cancelled()) await this.scene(s, layer, cancelled, true);
        };
      // With nothing on screen, show the raw file first: the rest may take time
      if (!this.sent.layer && this.doc.raw.length > 1e6) await this.scene(s, this.base, cancelled, true);
      let shown = false;
      const show = async last => {
        const layer = this.sceneLayer(s, last);
        if (shown || !layer) return;
        shown = true;
        await this.scene(s, layer, cancelled);
      };
      await show(false);
      for (let k = 1; k <= project.layers.length; k++) {
        const out = await this.runLayer(project, k, this.layers[k - 1].layer, info, opts);
        if (!out || cancelled()) return;
        this.layers[k] = out;
        await show(false);
        if (cancelled()) return;
      }
      await show(true);
      if (cancelled()) return;
      info.layers = this.layers.map(l => ({
        n: l.layer.n,
        covered: l.layer.covered,
        counts: l.counts,
        stops: l.layer.stopCount || 0
      }));
      this.post({ type: 'info', seq: s.seq, ...info });
      if (edit) await this.test(s, cancelled);
      if (cancelled()) return;
      this.prune();
      if (s.coreHeight > 0) await this.sendCore(s.coreHeight, cancelled);
      if (!cancelled()) await this.nameplaces(cancelled);
      if (this.quiet) return;
      if (!cancelled()) await this.masks(s, cancelled);
      if (!cancelled()) await this.links(cancelled);
    }

    // Layers searched by "What leads here?": the displayed one, and all those below
    linked() {
      const list = [];
      for (let l = this.shown; l && l.below; l = l.below) if (l.compiled.some(E.leads)) list.push(l);
      return list;
    }

    /* Arrows of the range [a, b[: out, the links that leave from it; into, the positions targeted from elsewhere, and how many
     * times. text: the translation of the range, with its links. into stays empty until the search for links is finished. */
    arrows(a, b, text) {
      const list = this.linked(),
        into = new Map();
      if (!list.length) return { out: [], into: [] };
      const out = [],
        seen = new Set();
      let at = -1;
      for (const m of text.matchAll(/\uE003([0-9A-F]+)\uE001|\uE000([a-z]?)([0-9A-F]+)\uE001/g)) {
        if (m[1]) {
          at = parseInt(m[1], 16);
          seen.clear();
          continue;
        }
        const to = parseInt(m[3], 16);
        if (at >= 0 && !seen.has(to)) {
          seen.add(to);
          out.push(m[2] ? [at, to, m[2]] : [at, to]);
        }
      }
      for (const { links } of list)
        if (links) {
          const { to, from } = links;
          for (let i = E.lowerBound(to, to.length, a); i < to.length && to[i] < b;) {
            const t = to[i],
              j = E.lowerBound(to, to.length, t + 1, i);
            // The origins of a same target are in the order of the file
            const own = from.subarray(i, j),
              n = j - i - (E.lowerBound(own, own.length, b) - E.lowerBound(own, own.length, a));
            if (n) into.set(t, (into.get(t) || 0) + n);
            i = j;
          }
        }
      return { out, into: [...into] };
    }

    /* The function that contains p, as blocks (show: 'flow'), or the functions around it (show: 'calls', depth calls away).
     * turn: -1 or 1 for the previous or next function. cw and lh: width and height of a character, in pixels.
     * Returns { p } until the search for links is finished: without it, where functions start is unknown. */
    async graph(layer, { show, p, depth, turn, cw, lh }) {
      const { doc } = this,
        list = this.linked();
      if (!list.length) return { none: true };
      if (list.some(l => !l.links)) return { p: this.linkedAt || 0 };
      const starts = await G.findStarts(list);
      if (turn) {
        let i = E.lowerBound(starts, starts.length, turn < 0 ? p : p + 1) + (turn < 0 ? -1 : 0);
        while (i >= 0 && i < starts.length && layer.down(starts[i]) !== starts[i]) i += turn;
        if (i >= 0 && i < starts.length) p = starts[i];
      }
      const name = p => (doc.places && doc.places.get(p)) || '',
        hex = p => p.toString(16).toUpperCase(),
        wide = (lines, head) => Math.ceil(Math.min(MOST_WIDE, Math.max(head, ...lines.map(s => s.length))) * cw) + 22;
      const i = E.lowerBound(starts, starts.length, p + 1);
      let r;
      if (show === 'calls') {
        const sites = p => {
          const all = list.map(({ links: { from, to } }) => {
            const i = E.lowerBound(to, to.length, p);
            return from.subarray(i, E.lowerBound(to, to.length, p + 1, i));
          });
          return all.length === 1 ? all[0] : Uint32Array.from(all.flatMap(x => Array.from(x))).sort();
        };
        r = G.calls(layer, p, starts, sites, depth);
        for (const n of r.nodes) {
          n.name = name(n.p);
          n.w = wide([n.name], n.name ? 10 : 18);
          n.h = 2 * lh + 14;
        }
        r.boxes = r.nodes;
      } else {
        r = G.around(layer, p, starts);
        delete r.has;
        for (const b of r.blocks) {
          const s = E.translateLinked(doc, layer, b.a, b.b, true);
          // The name of the start is already in the title of the block
          let text = s.slice(Math.max(0, s.indexOf('\uE003'))).replace(/\s+$/, ''),
            lines = text.split('\n');
          if (lines.length > MOST_LINES) {
            b.hidden = lines.length - MOST_LINES;
            lines = lines.slice(0, MOST_LINES);
            text = lines.join('\n');
          }
          b.text = text;
          b.name = name(b.a);
          const more = (b.hidden ? 1 : 0) + (b.lost ? 1 : 0) + (b.unknown ? 1 : 0);
          b.w = wide(
            lines.map(s =>
              s.replace(
                /\uE000[^\uE001]*\uE001|\uE003[^\uE001]*\uE001|\uE006[^\uE001]*\uE001|[\uE002\uE004\uE005\uE007]/g,
                ''
              )
            ),
            Math.max(more ? 34 : 0, hex(b.a).length + b.name.length + 3)
          );
          b.h = (lines.length + more) * lh + lh + 18;
        }
        for (const x of r.exits) {
          x.name = name(x.to);
          x.w = wide([x.name], x.why === 'function' ? 15 : 24);
          x.h = 2 * lh + 14;
        }
        r.boxes = r.blocks.concat(r.exits);
      }
      const at = G.layout(r.boxes, r.edges);
      at.boxes.forEach((b, i) => Object.assign(r.boxes[i], b));
      at.lines.forEach((l, i) => {
        r.edges[i].line = l;
      });
      return {
        ...r,
        show,
        w: at.w,
        h: at.h,
        name: name(r.start),
        before: i > 0 && starts[0] < r.start,
        after: starts.length > 0 && starts[starts.length - 1] > r.start,
        starts: starts.length
      };
    }

    /* ---------- Run ---------- */

    /* One request about the run: do says what. Any request interrupts a long one, then waits for it to end.
     * Returns what there is to show, or null if nothing is running. */
    async run(q) {
      const before = this.machine;
      if (before && before.busy) {
        before.busy.stop = true;
        await before.busy.over;
      }
      if (q.do === 'close') {
        this.machine = null;
        return null;
      }
      const layerAt = k => (this.layers[k] ? this.layers[k].layer : null),
        { doc } = this;
      if (q.do === 'start') {
        const layer = layerAt(q.view);
        if (!layer) return null;
        const options = {
          ...q.options,
          read: (p, n) =>
            doc.mode === 'bytes' && p + BigInt(n) <= BigInt(doc.raw.length)
              ? E.number(doc, Number(p), Number(p) + n, 'le')
              : null
        };
        this.machine = {
          view: q.view,
          busy: null,
          run: new R.Run(layer, { at: q.at, setup: q.setup, options, pieces: this.pieces, known: this.given })
        };
      }
      const { machine } = this;
      if (!machine) return null;
      const { run } = machine,
        now = layerAt(machine.view);
      if (!now) return null;
      if (now !== run.layer) run.use(now);
      if (q.setup !== undefined) run.learn(q.setup);
      // Each one is a position, or [position, { when, pass }]
      const stops = new Map((q.stops || []).map(x => (Array.isArray(x) ? x : [x, {}])));
      let error = '',
        why = '';
      if (q.do !== 'show') run.doubt = run.caught = null;
      if (q.do === 'step') run.step({ choice: q.choice, skip: q.skip });
      else if (q.do === 'back') run.back();
      else if (q.do === 'back-to') run.backTo(q.n);
      else if (q.do === 'edit') error = run.edit(q.text);
      else if (q.do === 'go' || q.do === 'over') {
        const busy = (machine.busy = { stop: false });
        let told = performance.now();
        const cancelled = () => {
          const t = performance.now();
          if (t - told > 200) {
            told = t;
            this.post({ type: 'run', count: run.count });
          }
          return busy.stop;
        };
        if (q.to !== undefined) stops.set(q.to, {});
        const { guards } = q;
        busy.over =
          q.do === 'over' ? run.over({ stops, guards, cancelled }) : run.go({ stops, guards, back: q.back, cancelled });
        try {
          why = await busy.over;
        } finally {
          machine.busy = null;
        }
      }
      if (this.machine !== machine) return null;
      const watches = (q.watches || []).map(text => ({ text, ...run.measure(text), place: !!run.locate(text) })),
        history = q.history ? { text: q.history, steps: run.history(q.history) } : null,
        names = doc.locals && doc.locals.layer === run.layer ? doc.locals.names(run.at) : [];
      const { doubt, caught } = run;
      return { ...run.view({ names }), layer: machine.view, error, why, doubt, caught, watches, history };
    }

    // Prepares "What leads here?" once everything else is displayed
    async links(cancelled) {
      const list = this.linked().filter(l => !l.links);
      if (!list.length) return;
      let told = 0;
      this.linkedAt = 0;
      for (const l of list) {
        const progress = p => {
          this.linkedAt = p;
          const t = performance.now();
          if (t - told > 250) {
            told = t;
            this.post({ type: 'links', p });
          }
        };
        const share = this.divideMarks(l, 'links', { cancelled });
        if (!(await E.findLinks(l, { cancelled, progress, divide: share && (p => share({}, p)) }))) return;
      }
      this.post({ type: 'links', p: 1 });
      if (this.locals.length) this.post({ type: 'told', file: this.id });
    }

    // Rules that were never used because another one, placed higher in the layer, matches at the same places
    async masks({ project, seq }, cancelled) {
      const masks = {};
      for (let k = 1; k <= project.layers.length; k++) {
        const L = layerOf(project, k),
          { layer, counts } = this.layers[k];
        if (L.ordered || L.longest) continue;
        if (!layer.masked) {
          const idle = L.rules.map((r, i) => {
            if (r.off || r.group || counts[i] || !layer.compiled[i]) return null;
            try {
              return this.compile(project, r, k, 0, layer.below);
            } catch {
              return null;
            }
          });
          const share = this.divideMarks(layer, 'masks', { cancelled });
          const found = await E.findMasked(layer, idle, {
            cancelled,
            divide: share && (left => share({ rules: E.packRules(idle.map((c, i) => (left.includes(i) ? c : null))) }))
          });
          if (!found) return;
          layer.masked = found;
        }
        for (const { r, by, p } of layer.masked) masks[L.rules[r].id] = { by: L.rules[by].id, p };
      }
      this.post({ type: 'masks', seq, masks });
    }

    // Forgets the oldest variants when they weigh too much
    prune() {
      const now = new Set(this.layers.flatMap(l => l.steps || [l.layer])),
        spare = [];
      let weight = 0;
      const visit = from => {
        if (from.next)
          for (const [key, l] of from.next) {
            weight += l.S.length;
            if (!now.has(l)) spare.push({ from, key, l });
            visit(l);
          }
      };
      visit(this.base);
      const size = l => {
        let n = l.S.length;
        if (l.next) for (const x of l.next.values()) n += size(x);
        return n;
      };
      for (const { from, key, l } of spare) {
        if (weight <= KEPT_MARKS) return;
        if (from.next.get(key) !== l) continue;
        weight -= size(l);
        from.next.delete(key);
      }
    }

    // What the current rule reads: the layer below, plus the rules placed before it
    editInput({ project, edit }) {
      const L = layerOf(project, edit.k),
        out = this.layers[edit.k];
      if (!L || !L.ordered) return this.layers[edit.k - 1] && this.layers[edit.k - 1].layer;
      return out && out.steps[edit.index];
    }
    sceneLayer(s, last) {
      if (s.edit && s.view === s.edit.k - 1) return this.editInput(s);
      const v = this.layers[s.view];
      return v ? v.layer : last ? this.layers[this.layers.length - 1].layer : null;
    }

    async scene(s, layer, cancelled, glimpse) {
      const breaks = new Set(s.project.layers.flatMap(l => l.rules.filter(r => r.breakAfter).map(r => E.idOf(r.name))));
      const key = [s.cols, s.content, s.chars, [...breaks]].join('|');
      const prefix =
        !!s.edit && s.view === s.edit.k - 1 && !(this.layers[s.view] && layer === this.layers[s.view].layer);
      const look = layer.look || layer;
      if (
        this.sent.look === look &&
        this.sent.key === key &&
        this.sent.view === s.view &&
        this.sent.prefix === prefix
      ) {
        // Same drawing, other translations: the interface keeps its lines and only asks for the text again
        if (this.sent.layer !== layer) {
          this.sent.layer = this.shown = layer;
          this.post({ type: 'told', file: this.id, view: s.view });
        }
        return;
      }
      // Back to a layer already drawn, for example when closing a rule: its lines are still there
      const old = this.drawings.find(d => d.look === look && d.key === key);
      if (old) {
        this.sent = { layer, look, key, view: s.view, prefix, flat: old.flat };
        this.shown = layer;
        this.post({ ...old.scene, view: s.view, prefix, names: E.allNames().slice() });
        return;
      }
      const flat = layer.flatten(),
        { S, F, T } = flat;
      if (!(await E.inSlices(flat.more, cancelled))) return;
      const l = await layout(layer, { cols: s.cols, content: s.content, chars: s.chars, breaks }, flat, cancelled);
      if (!l) return;
      this.sent = { layer, look, key, view: s.view, prefix, flat: E.SHARED ? flat : null };
      this.shown = layer;
      const scene = {
        type: 'scene',
        file: this.id,
        view: s.view,
        prefix,
        n: layer.n,
        covered: layer.covered,
        S,
        F,
        T,
        ...l,
        content: s.content,
        chars: s.chars,
        cols: s.cols,
        names: E.allNames().slice()
      };
      // In shared memory, keeping a drawing only has a cost once the interface no longer shows it: two are enough
      if (E.SHARED && !glimpse) this.drawings = [{ look, key, flat, scene }, ...this.drawings].slice(0, 2);
      // Without shared memory, the arrays are handed over to the interface instead of being copied
      this.post(scene, E.SHARED ? [] : [S, F, T, ...Object.values(l.blocks)].map(a => a.buffer));
    }

    async sendCore(h, cancelled) {
      const layers = this.layers.map(l => l.layer),
        last = this.coreSent;
      if (
        last &&
        last.h === h &&
        last.layers.length === layers.length &&
        last.layers.every((l, i) => (l.look || l) === (layers[i].look || layers[i]))
      )
        return;
      const columns = [];
      for (const l of layers) {
        const c = await core(l, h, cancelled, this.sent.layer === l ? this.sent.flat : null);
        if (!c) return;
        columns.push(c);
      }
      this.coreSent = { h, layers };
      this.post({ type: 'core', file: this.id, columns, names: E.allNames().slice() });
    }

    // Tries the rule being written, alone
    async test(s, cancelled) {
      const { project, edit } = s,
        input = this.editInput(s),
        { draft } = edit;
      if (!input) return;
      const { chars, groups } = visibleNames(project, edit.k, edit.index);
      const names = [];
      for (const [set, group] of [
        [chars, false],
        [groups, true]
      ])
        for (const name of set) {
          const list = group ? E.zonesOf(input, name) : null,
            id = E.idOf(name),
            m = group ? list[0] && { s: list[0][0], e: list[0][1] } : input.first(id, 0, input.size);
          names.push({
            name,
            group,
            count: group ? list.length : input.tally.get(id) || 0,
            s: m ? m.s : -1,
            e: m ? m.e : -1
          });
        }
      const reply = { type: 'test', seq: s.seq, editing: edit.key, names, starts: [], ends: [] };
      if (draft.content.trim()) {
        try {
          const c = this.compile(project, draft, edit.k, edit.index, input);
          this.post({ type: 'checked', seq: s.seq, editing: edit.key });
          const f = await E.findAll(input, c, {
            cancelled,
            limit: MAX_HITS,
            divide: this.divideFind(input, c, MAX_HITS, cancelled)
          });
          if (!f || cancelled()) return;
          Object.assign(reply, f, { starts: Uint32Array.from(f.starts), ends: Uint32Array.from(f.ends) });
          if (f.starts.length && !draft.group) {
            const [s, e] = [f.starts[0], f.ends[0]];
            reply.preview = E.preview(this.doc, c, s, e).slice(0, 400);
            const action = E.actionText(this.doc, { s, e, c });
            if (action !== null) {
              reply.action = action.slice(0, 1000);
              reply.actionProblem = R.check(action);
            }
          }
        } catch (e) {
          Object.assign(reply, { problem: explain(e, project, edit.k, edit.id) });
        }
      }
      this.post(reply);
    }

    /* ---------- Studying unknown symbols ---------- */

    /* do: symbols, around, repeats, places, write, common or readings.
     * group or range: where to look, otherwise in the whole file. */
    async study(layer, q) {
      this.studying = q;
      const cancelled = () => this.studying !== q || this.shown !== layer;
      if (q.do === 'common') return T.pattern(layer, q.examples, q);
      if (q.do === 'readings') return this.readings(layer, q);
      const where = JSON.stringify([q.group, q.range]);
      let text = this.studied;
      if (!text || text.layer !== layer || text.where !== where) {
        const ranges = q.range ? [q.range] : q.group ? E.zonesOf(layer, q.group) : [[0, layer.size]];
        text = await T.read(layer, ranges, { cancelled });
        if (!text || cancelled()) return null;
        text.where = where;
        this.studied = text;
      }
      switch (q.do) {
        case 'symbols':
          return T.symbols(text, q.by);
        case 'around':
          return T.around(text, q.t);
        case 'repeats':
          return T.repeats(text, q, cancelled);
        case 'places':
          return T.places(text, q);
        // The whole pattern of a listed sequence, which the list may shorten
        case 'write': {
          const f = T.places(text, q);
          return f && text.rows[q.row].len <= 2000 ? E.literal(this.doc, layer, f.starts[0], f.ends[0]) : null;
        }
      }
    }

    // A few passages of the text, with each of the translations proposed for a rule
    readings(layer, { rule, outputs, most = 3 }) {
      const c = layer.table.find(x => x && x.rule.id === rule),
        { project } = this.told,
        k = project.layers.findIndex(L => L.rules.some(r => r.id === rule)) + 1;
      if (!c || !k || c.rule.group) return null;
      // The highest layer where the character can still be seen
      let seen = layer;
      while (seen && !seen.tally.get(c.id)) seen = seen.below;
      const spots = [];
      let after = 0;
      // The first one, then others further in the file, or the next ones if there are none
      for (let i = 0; seen && i < most; i++) {
        const from = spots.length ? spots[0].p + Math.floor(((layer.size - spots[0].p) * i) / most) : 0,
          m = seen.first(c.id, Math.max(from, after), layer.size) || seen.first(c.id, after, layer.size);
        if (!m) break;
        const s = layer.down(m.s),
          e = (after = layer.up(m.s + 1));
        spots.push({ p: m.s, s, e, a: layer.back(s, 3, 0), b: layer.advance(e, 4, layer.size) });
      }
      // What comes before, the character itself, and what comes after
      const parts = ({ a, s, e, b }) =>
        [
          [a, s],
          [s, e],
          [e, b]
        ].map(([x, y]) => E.translate(this.doc, layer, x, y).slice(0, 300));
      const index = project.layers[k - 1].rules.findIndex(r => r.id === rule),
        own = c.template;
      return {
        spots: spots.map(s => s.p),
        rows: outputs.map(output => {
          try {
            const r = E.expandRule({ ...project.layers[k - 1].rules[index], output }, this.pieces || new Map());
            // Same matches: only the translation differs, for as long as the passages are written
            c.template = this.compile(project, r, k, index, this.layers[k - 1].layer).template;
            return { texts: spots.map(parts) };
          } catch (e) {
            return { problem: relabel(e.message, tr('Translation')) };
          } finally {
            c.template = own;
          }
        })
      };
    }

    /* ---------- Comparing with another file ---------- */

    /* do: 'open' the other file, 'close' it, 'rows' the differences of some kinds, 'see' both sides of one,
     * 'carry' positions of the other file to this one. */
    async compare(layer, q) {
      if (q.do === 'close' || q.do === 'open') this.rival = this.aligned = null;
      if (q.do === 'open') {
        this.rival = new Session(() => {}, { quiet: true });
        this.rival.open({ ...q, id: 'rival' });
      }
      if (!this.rival || q.do === 'open') return null;
      const r = q.do === 'see' ? this.aligned : await this.alignment(layer, q);
      if (!r) return null;
      if (q.do === 'carry') return q.list.map(p => A.carry(r, p));
      if (q.do === 'see') {
        const x = r.rows[q.row],
          side = (text, i, n) => {
            const l = text.layer,
              at = j => (j < text.n ? text.P[j] : l.size),
              write = (a, b) => E.translate(l.doc, l, a, b).slice(0, 1500),
              [s, e] = [at(i), at(Math.min(i + n, i + 60))];
            return {
              s,
              parts: [write(l.back(s, 3, 0), s), write(s, e) + (n > 60 ? ' …' : ''), write(e, l.advance(e, 3, l.size))]
            };
          };
        return { mine: side(r.a, x.a, x.an), other: side(r.b, x.b, x.bn) };
      }
      const rows = [];
      let listed = 0;
      r.rows.forEach((x, i) => {
        if (!q.kinds.includes(x.kind) || listed++ >= 300) return;
        const at = (t, j) => (j < t.n ? t.P[j] : t.layer.size);
        rows.push({ ...x, i, p: at(r.a, x.a), e: at(r.a, x.a + x.an), q: at(r.b, x.b), f: at(r.b, x.b + x.bn) });
      });
      return { rows, listed, count: r.count, total: r.a.n, other: r.b.n, cut: r.a.cut || r.b.cut };
    }

    // Both files are read by the same rules, up to the displayed layer
    async alignment(layer, q) {
      this.comparing = q;
      const { rival } = this,
        cancelled = () => this.comparing !== q || this.shown !== layer || this.rival !== rival;
      if (this.aligned && this.aligned.a.layer === layer) return this.aligned;
      const none = { places: [], notes: [], locals: [] };
      rival.state({
        ...this.told,
        project: { ...this.told.project, ...none },
        file: 'rival',
        top: 0,
        coreHeight: 0,
        edit: null
      });
      while (rival.running) {
        await E.pause();
        if (cancelled()) return null;
      }
      const texts = [];
      for (const l of [layer, rival.shown]) {
        const text = l && (await T.read(l, [[0, l.size]], { most: MOST_COMPARED, cancelled }));
        if (!text) return null;
        texts.push(text);
      }
      const r = await A.align(...texts, cancelled);
      return !r || cancelled() ? null : (this.aligned = r);
    }

    /* ---------- One-off questions, about the displayed layer ---------- */

    async ask({ what, ...q }) {
      const layer = this.shown,
        { doc } = this;
      if (!layer) return null;
      if (['translate', 'arrows', 'graph', 'export'].includes(what)) await this.localize(layer);
      switch (what) {
        case 'inspect': {
          const d = E.describe(doc, layer, q.p);
          if (!d) return null;
          const kids = [];
          let p = d.start;
          for (; p < d.end && kids.length < 60;) {
            const m = d.kids.at(p);
            kids.push(m ? { name: E.nameOf(m.t) } : { v: doc.raw[p] });
            p = m ? m.e : p + 1;
          }
          return {
            name: d.c.name,
            rule: d.c.rule.id,
            kids,
            more: p < d.end,
            caps: d.c.capNames.map((name, i) => ({ name, span: d.raw(i) })),
            text: E.translateLinked(doc, layer, d.start, d.end)
              .slice(0, 2000)
              .replace(/\uE000[^\uE002]*$/, '')
          };
        }
        // Places where the sequential reading of a layer stopped
        case 'stops': {
          const l = this.layers[q.k] && this.layers[q.k].layer;
          if (!l || !l.stops) return null;
          const starts = q.key ? l.stops.filter(p => E.stopKey(l, p, q.n) === q.key) : l.stops.slice();
          return { starts, ends: starts.map(p => l.up(p + 1)), truncated: l.stopCount > l.stops.length };
        }
        // The same ones, grouped by their first n symbols
        case 'stop-groups': {
          const l = this.layers[q.k] && this.layers[q.k].layer;
          if (!l || !l.stops) return null;
          const all = await E.groupStops(l, q.n);
          return { total: l.stopCount, counted: l.stops.length, kinds: all.length, groups: all.slice(0, 200) };
        }
        // The copies of a group, as a table
        case 'records':
          this.listing = q;
          return O.read(layer, q.group, { cancelled: () => this.listing !== q || this.shown !== layer });
        case 'rival':
          return this.compare(layer, q);
        case 'study':
          return this.study(layer, q);
        // What is wrong in a condition or a calculation, before keeping it
        case 'check-value':
          return R.checkValue(q.text, q.options);
        // The function that contains a symbol, if the rules say where it starts
        case 'function': {
          const list = this.linked();
          if (!list.length || list.some(l => !l.links)) return null;
          const f = G.around(layer, q.p, await G.findStarts(list));
          return f.known ? { p: f.start, name: (doc.places && doc.places.get(f.start)) || '' } : null;
        }
        // The rule that names this place, and the character from which it does so
        case 'named': {
          const { places } = doc,
            found = places && places.source(q.p),
            name = found ? places.own(q.p) : '';
          return name ? { name, rule: found.x.c.rule.id, from: found.from } : null;
        }
        // What leads into [a, b[: how many, and the first count of them with their translation. all: the places, all of them
        case 'refs': {
          const list = this.linked();
          if (!list.length) return { none: true };
          if (list.some(l => !l.links)) return { p: this.linkedAt || 0 };
          const parts = list.map(l => {
            const { from, to } = l.links,
              i = E.lowerBound(to, to.length, q.a);
            return { l, from: from.subarray(i, E.lowerBound(to, to.length, q.b, i)) };
          });
          const total = parts.reduce((n, x) => n + x.from.length, 0);
          if (q.all) {
            const from = new Uint32Array(total),
              starts = new E.Grow();
            let n = 0;
            for (const x of parts) {
              from.set(x.from, n);
              n += x.from.length;
            }
            from.sort();
            for (const s of from) {
              const p = layer.down(s);
              if (starts.n < MAX_HITS && (!starts.n || starts.a[starts.n - 1] !== p)) starts.push(p);
            }
            const at = starts.done();
            return { starts: at, ends: at.map(p => layer.up(p + 1)), truncated: starts.n === MAX_HITS };
          }
          // A range covers several places, each sorted on its own: everything must then be put back in order
          const first = parts
            .flatMap(({ l, from }) =>
              Array.from(q.b - q.a > 1 ? from.slice().sort().subarray(0, q.count) : from.subarray(0, q.count), s => ({
                s,
                l
              }))
            )
            .sort((x, y) => x.s - y.s);
          return {
            total,
            list: first.slice(0, q.count).map(({ s, l }) => ({
              p: s,
              text: E.translate(doc, l, s, l.up(s + 1))
                .trim()
                .slice(0, 200)
            }))
          };
        }
        case 'text':
          return E.translate(doc, layer, layer.up(q.a), Math.min(q.b, q.a + 256)).slice(0, 1000);
        case 'translate': {
          const at = layer.down(q.p),
            before = layer.down(Math.max(0, q.p - 1));
          const from =
            q.how === 'back'
              ? (pageStart(layer, before, q.count) ?? layer.back(q.p, q.count, 0))
              : q.how === 'around'
                ? (pageStart(layer, at, q.count) ?? at)
                : at;
          const to = pageEnd(layer, from, q.count);
          if (!q.links) return { from, to, at, text: E.translate(doc, layer, from, to) };
          const text = E.translateLinked(doc, layer, from, to, true);
          return { from, to, at, text, arrows: this.arrows(from, to, text) };
        }
        case 'arrows': {
          if (!this.linked().length) return { out: [], into: [] };
          const a = layer.down(q.a),
            b = layer.up(Math.min(q.b, doc.raw.length));
          return this.arrows(a, b, E.translateLinked(doc, layer, a, b, true));
        }
        case 'graph':
          return this.graph(layer, q);
        case 'run':
          return this.run(q);
        // The first lines of a place, to see them without going there
        case 'peek': {
          const at = layer.down(q.p),
            marked = layer.at(at) !== null,
            to = marked ? pageEnd(layer, at, 12) : layer.advance(at, 32, doc.raw.length);
          return { at, to, marked, text: E.translate(doc, layer, at, to).slice(0, 1500) };
        }
        case 'export': {
          const parts = [];
          for (let p = 0; p < doc.raw.length;) {
            const to = layer.advance(p, 4096, doc.raw.length);
            const s = E.translate(doc, layer, p, to, true);
            // Two raw bytes stay separated from one slice to the next
            parts.push(p && doc.mode === 'bytes' && !layer.at(p - 1) && s && !/^\s/.test(s) ? ' ' + s : s);
            p = to;
            await E.pause();
          }
          return parts;
        }
        case 'find': {
          const chars = new Set(),
            groups = new Set();
          for (let l = layer; l; l = l.below) {
            for (const z of l.zones) groups.add(z.name);
          }
          for (const id of layer.created()) chars.add(E.nameOf(id));
          this.finding = q;
          try {
            const c = E.compileRule(
              E.expandRule({ name: '', content: q.content }, this.pieces || new Map()),
              layer,
              doc,
              chars,
              groups,
              this.tables
            );
            const cancelled = () => this.finding !== q,
              f = await E.findAll(layer, c, {
                limit: MAX_HITS,
                cancelled,
                divide: this.divideFind(layer, c, MAX_HITS, cancelled)
              });
            return f && { ...f, starts: Uint32Array.from(f.starts), ends: Uint32Array.from(f.ends) };
          } catch (e) {
            return { problem: relabel(e.message, tr('Search pattern')) };
          }
        }
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { Session, layout, visibleNames, helper };
  else if (typeof importScripts === 'function') {
    const cores = (root.navigator && root.navigator.hardwareConcurrency) || 1;
    const session = new Session((m, move) => root.postMessage(m, move || []), {
      spawn: () => new Worker(root.location.href),
      helpers: Math.min(8, cores >> 1)
    });
    const help = helper(m => root.postMessage(m));
    root.onmessage = async ({ data }) => {
      if (data.type === 'help') {
        help(data);
        return;
      }
      if (data.type === 'lang') I18n.set(data.lang);
      else if (data.type === 'open') session.open(data);
      else if (data.type === 'state') session.state(data);
      else if (data.type === 'places') session.places(data);
      else {
        let value = null,
          error = null;
        try {
          value = await session.ask(data);
        } catch (e) {
          error = String((e && e.message) || e);
        }
        root.postMessage({ type: 'answer', id: data.id, value, error });
      }
    };
  }
})(typeof self !== 'undefined' ? self : this);
