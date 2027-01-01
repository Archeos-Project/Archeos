'use strict';
// The symbols of a layer: which lines are drawn, scrolling, selecting with the mouse or the keyboard, arrows of the margin

/* ---------- Scene: lines and symbols ---------- */

function setScene(s) {
  E.setNames(s.names);
  const top = scene ? topPos() : pendingTop,
    first = !scene;
  scene = s;
  zones = s.zones;
  // Position of the marked character that covers p, or null
  s.at = p => {
    const i = firstMark(p);
    return i < s.S.length && s.S[i] <= p ? { s: s.S[i], e: s.F[i], t: s.T[i] } : null;
  };
  s.width = m => Math.min(s.cols, E.labelLen(E.markLabel(doc, m, s)) + 3);
  $('#spacer').style.height = Math.min(s.lines * LINE + 20, TALL) + 'px';
  if (sel) {
    sel = { a: snap(sel.a), b: snap(sel.b) };
  }
  scrollToPos(top, true);
  if (first) pendingTop = 0;
  renderStatus();
  renderHits();
  if (mode === 'output') {
    if (turning) loadOutput(turning.p, turning.how);
    else loadOutput(out ? out.from : top);
  }
  if (mode === 'graph')
    loadGraph(charting ? charting.p : graph ? graphSpot() : sel ? range().a : top, charting ? charting.how : 'same');
  if (later && s.view === later.k) {
    const { run } = later;
    later = null;
    run();
  }
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
  followLesson();
}
let pendingTop = 0,
  later = null; // later: { k, run }, to do when layer k is displayed
// First marked character that ends after p
function firstMark(p) {
  const { F: ends } = scene;
  let a = 0,
    b = ends.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (ends[m] <= p) a = m + 1;
    else b = m;
  }
  return a;
}
const size = () => doc.raw.length;
const snap = p => {
  p = Math.max(0, Math.min(size() - 1, p));
  const m = scene.at(p);
  return m ? m.s : p;
};
const endOf = p => {
  const m = scene.at(p);
  return m ? m.e : p + 1;
};
const nextPos = p => Math.min(snap(size() - 1), endOf(p));
const prevPos = p => (p > 0 ? snap(p - 1) : 0);

// Block that contains line l
function blockOf(l) {
  const { line } = scene.blocks;
  let a = 0,
    b = line.length - 1;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (line[m] <= l) a = m;
    else b = m - 1;
  }
  return a;
}
function lineStart(l, b = blockOf(l)) {
  const k = scene.blocks,
    j = l - k.line[b];
  return k.step[b] === E.BY_MARK ? scene.S[k.mark[b] + j] : k.pos[b] + j * k.step[b];
}
function lineOf(p) {
  const { line, pos, step, mark } = scene.blocks;
  let a = 0,
    b = pos.length - 1;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (pos[m] <= p) a = m;
    else b = m - 1;
  }
  const count = (a + 1 < line.length ? line[a + 1] : scene.lines) - line[a];
  if (step[a] === E.BY_MARK) return line[a] + Math.min(count - 1, Math.max(0, firstMark(p) - mark[a]));
  return line[a] + (step[a] ? Math.min(count - 1, Math.floor((p - pos[a]) / step[a])) : 0);
}

// Browsers cap the scrollable height: beyond that, scrolling is proportional
const stream = $('#stream');
let viewHeight = 0;
const tall = () => scene.lines * LINE + 20 > TALL;
/* A page cannot exceed a certain height: beyond that, the scroll bar represents the view at a smaller scale.
 * held then keeps the exact height. A small move counts as it is, a large one (the bar being dragged) in proportion. */
const NEAR = 2000;
let held = { top: 0, y: 0 },
  barHeld = false,
  glide = 0;
const deepest = () => Math.max(0, scene.lines * LINE + 20 - viewHeight);
const ratio = () => deepest() / Math.max(1, TALL - viewHeight);
function offset() {
  const top = stream.scrollTop;
  if (!tall()) return top;
  if (top !== held.top) {
    const d = top - held.top,
      end = top <= 0 || top >= TALL - viewHeight - 1;
    held = {
      top,
      y: Math.max(0, Math.min(deepest(), Math.abs(d) > NEAR || (barHeld && end) ? top * ratio() : held.y + d))
    };
  }
  return held.y;
}
function setOffset(y) {
  y = Math.max(0, Math.min(deepest(), y));
  stream.scrollTop = tall() ? y / ratio() : y;
  held = { top: stream.scrollTop, y };
}
const firstLine = () => offset() / LINE;
// The wheel in a compressed view: same step as everywhere else, smoothly
function wheel(e) {
  barHeld = false;
  if (!scene || !tall() || e.ctrlKey || !e.deltaY) return;
  e.preventDefault();
  const from = offset(),
    step = e.deltaY * (e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? viewHeight : 1),
    running = glide;
  goal = Math.max(0, Math.min(deepest(), (running ? goal : from) + step));
  if (!running) glide = requestAnimationFrame(slide);
}
let goal = 0;
const still = matchMedia('(prefers-reduced-motion: reduce)');
function slide() {
  glide = 0;
  if (!scene || mode !== 'symbols') return;
  const left = goal - offset(),
    done = still.matches || Math.abs(left) < 1;
  setOffset(done ? goal : offset() + left * 0.3);
  draw();
  if (done) save(false, 400);
  else glide = requestAnimationFrame(slide);
}
const stopSlide = () => {
  cancelAnimationFrame(glide);
  glide = 0;
};
const topPos = () => lineStart(Math.min(scene.lines - 1, Math.floor(firstLine())));
function scrollToPos(p, top) {
  const line = lineOf(p),
    first = firstLine(),
    rows = viewHeight / LINE;
  if (top || line < first || line > first + rows - 2) {
    stopSlide();
    setOffset((line - (top ? 0 : Math.floor(rows / 3))) * LINE);
  }
  draw(true);
}

const range = () => sel && scene && { a: Math.min(sel.a, sel.b), b: endOf(Math.max(sel.a, sel.b)) };
function countSymbols(a, b) {
  let n = b - a;
  for (let i = firstMark(a); i < scene.S.length && scene.S[i] < b; i++) n -= scene.F[i] - scene.S[i] - 1;
  return n;
}
// First match found that ends after p
function firstHit(p) {
  if (!hits || hits.view !== view) return Infinity;
  let a = 0,
    b = hits.ends.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (hits.ends[m] <= p) a = m + 1;
    else b = m;
  }
  return a;
}

let drawn = { from: 0, to: 0 };
function draw(force) {
  if (!scene || mode !== 'symbols') return;
  const f = firstLine(),
    count = Math.ceil(viewHeight / LINE) + 1,
    first = Math.floor(f),
    scaled = tall();
  // The lines already prepared beyond the screen are often enough
  if (force || first < drawn.from || Math.min(scene.lines, first + count) > drawn.to) {
    const from = Math.max(0, first - SPARE),
      to = Math.min(scene.lines, first + count + SPARE);
    let html = '';
    for (let l = from; l < to; l++) html += lineHtml(l);
    const lines = $('#lines');
    lines.innerHTML = html;
    drawn = { from, to };
    drawArrows();
  }
  $('#lines').style.transform = `translateY(${(scaled ? stream.scrollTop - f * LINE : 0) + drawn.from * LINE}px)`;
  moveLens();
}

function lineHtml(l) {
  const b = blockOf(l),
    a = lineStart(l, b),
    z = zones[scene.blocks.zone[b]];
  const style = z ? ` in" style="--c:${colorOf(z.name)}" title="${tr('Group {0}', esc(z.name))}` : '';
  if (!scene.blocks.step[b])
    return `<div class="line label${style}"><i></i>${zonesFrom(a)
      .map(g => groupChip(g.name, g.num))
      .join('')}</div>`;
  const end = l + 1 < scene.lines ? lineStart(l + 1) : size(),
    r = range(),
    { S, F: ends, T } = scene,
    { raw } = doc,
    bytes = doc.mode === 'bytes';
  let h = `<div class="line${style}"><i>${hexPos(a).padStart(6, '0')}</i>`,
    m = firstMark(a),
    x = firstHit(a);
  const places = allPlaces(),
    { notes } = project,
    now = runner.open && running ? running.at : -1,
    halts = runner.open ? runner.stops : [],
    looked = runner.open && running ? running.file : [];
  let o = firstPlace(a, places),
    w = Notes.first(notes, a);
  for (let p = a; p < end;) {
    const inSel = r && p >= r.a && p < r.b;
    while (x < Infinity && x < hits.ends.length && hits.ends[x] <= p) x++;
    const inHit = x < Infinity && x < hits.ends.length && hits.starts[x] <= p;
    while (o < places.length && places[o].pos < p) o++;
    while (w < notes.length && notes[w].pos < p) w++;
    // A symbol shows the comments of everything it was made from
    const here = o < places.length && places[o].pos === p ? places[o].name : '',
      stop = m < S.length && S[m] === p ? ends[m] : p + 1,
      said = [];
    let kept = false;
    for (let i = w; i < notes.length && notes[i].pos < stop; i++) {
      if (notes[i].text) said.push(notes[i].text);
      kept = kept || notes[i].mark;
    }
    const about = [here, ...said].filter(Boolean).join('\n'),
      title = about ? ` title="${esc(about)}"` : '';
    const cls =
      (inSel ? ' sel' : inHit ? ' hit' : '') +
      (here ? ' place' : '') +
      (said.length ? ' noted' : '') +
      (kept ? ' kept' : '') +
      (p === now ? ' run' : '') +
      (halts.includes(p) ? ' halt' : '') +
      (looked.length && inRead(p) ? ' read' : '');
    if (m < S.length && S[m] === p) {
      const mark = { s: S[m], e: ends[m], t: T[m] };
      h += `<b class="n${cls}"${title} style="width:${scene.width(mark) - 1}ch;--c:${colorOf(E.nameOf(mark.t))}">${esc(E.markLabel(doc, mark, scene))}</b>`;
      p = mark.e;
      m++;
      continue;
    }
    // A raw run with the same look fits in a single piece of text
    let q = m < S.length ? Math.min(end, S[m]) : end;
    if (r) {
      if (p < r.a) q = Math.min(q, r.a);
      else if (p < r.b) q = Math.min(q, r.b);
    }
    if (x < Infinity && x < hits.ends.length) q = Math.min(q, hits.starts[x] > p ? hits.starts[x] : hits.ends[x]);
    for (const c of [now, now + 1, ...halts, ...halts.map(x => x + 1), ...looked.flatMap(([x, n]) => [x, x + n])])
      if (c > p) q = Math.min(q, c);
    if (here || said.length || kept) q = p + 1;
    if (o < places.length && places[o].pos > p) q = Math.min(q, places[o].pos);
    if (w < notes.length && notes[w].pos > p) q = Math.min(q, notes[w].pos);
    if (bytes) {
      let s = '';
      if (scene.chars)
        for (; p < q; p++) {
          const v = E.rawLabel(doc, raw[p], true);
          s += v.length === 1 ? ' ' + v + ' ' : v + ' ';
        }
      else for (; p < q; p++) s += E.HEX[raw[p]] + ' ';
      h += cls ? `<b class="${cls}"${title}>${esc(s)}</b>` : `<b>${esc(s)}</b>`;
    } else
      for (; p < q;) {
        const v = raw[p],
          ctl = v < 33,
          wide = v > 0x2ff;
        // Outside common alphabets, the width of a character varies: each one gets its own cell
        if (wide) {
          h += `<b class="w${cls}"${title}>${esc(E.rawLabel(doc, v))}</b>`;
          p++;
          continue;
        }
        let s = '';
        while (p < q && raw[p] < 33 === ctl && raw[p] <= 0x2ff) s += E.rawLabel(doc, raw[p++]);
        h += `<b class="${ctl ? 'ctl' : ''}${cls}"${title}>${esc(s)}</b>`;
      }
  }
  return h + '</div>';
}
/* ---------- Arrows ---------- */

const ROOM = 5; // lanes of the margin, in the Symbols view
// Does a rule visible from here display a position?
function leading() {
  const link = /:\s*(lieu|place|fonction|function|appel|call|saut|jump|si|if)\s*\}/,
    inPieces = project.pieces.some(x => link.test(x.text)) || project.pieces.length > 0;
  return project.layers
    .slice(0, view)
    .some(l => l.rules.some(r => !r.off && r.output && (link.test(r.output) || (inPieces && r.output.includes('#')))));
}
const nameAt = p => {
  const x = placeAt(p) || placeAt(p, allPlaces());
  return x ? `${x.name} (${hexPos(p)})` : hexPos(p);
};
const chosenAt = () => (sel ? Math.min(sel.a, sel.b) : -1);
const arrowLook = y => ({ y, exact: p => snap(p) === p, now: chosenAt(), name: p => esc(nameAt(p)) });

// Symbols view: the arrows of the drawn lines. Those already known are shown without waiting
let known = { of: null, a: 0, b: 0, out: [], into: [] },
  asking = '';
function drawArrows() {
  if (!stream.classList.contains('leads') || !scene.view) return;
  const { from, to } = drawn,
    a = lineStart(from),
    b = to < scene.lines ? lineStart(to) : size();
  if (known.of === scene) paintArrows();
  if (known.of === scene && a >= known.a && b <= known.b) return;
  const key = a + ' ' + b,
    of = scene;
  if (asking === key) return;
  asking = key;
  ask('arrows', { a, b }).then(
    r => {
      if (asking !== key) return;
      asking = '';
      if (!r || scene !== of || mode !== 'symbols') return;
      known = { of, a, b, ...r };
      paintArrows();
    },
    () => {
      asking = '';
    }
  );
}
function paintArrows() {
  const { from, to } = drawn,
    row = p => {
      const l = p < size() ? lineOf(p) : -1;
      return l >= from && l < to ? l : -1;
    };
  const p = Arrows.plan(known.out, known.into, row, ROOM),
    old = $('#lines .arrows');
  if (old) old.remove();
  $('#lines').insertAdjacentHTML(
    'beforeend',
    Arrows.draw(
      p,
      Arrows.width(ROOM),
      (to - from) * LINE,
      arrowLook(p => (lineOf(p) - from) * LINE + LINE / 2)
    )
  );
}

// Translation view: the whole page, whatever the height of each symbol
function outputArrows() {
  const pre = $('#output pre');
  if (!pre || !out || !out.arrows) return;
  const old = pre.querySelector('.arrows');
  if (old) old.remove();
  const spans = [...pre.querySelectorAll('[data-at]')],
    at = spans.map(x => +x.dataset.at);
  // Rank of the symbol that contains p. A symbol without a translation has no line: the next one is shown then
  const row = p => {
    if (p < out.from || p >= out.to || !at.length) return -1;
    const s = snap(p),
      i = E.lowerBound(at, at.length, s);
    return Math.min(i, at.length - 1);
  };
  const p = Arrows.plan(out.arrows.out, out.arrows.into, row, 12);
  const w = p.arrows.length || p.hooks.length || p.marks.length ? Arrows.width(p.lanes) : 0;
  pre.style.paddingLeft = w ? w + 12 + 'px' : '';
  if (!w) return;
  const top = pre.getBoundingClientRect().top - pre.scrollTop,
    heights = new Map();
  const y = (q, target) => {
    const i = row(q),
      key = i * 2 + (target ? 1 : 0);
    if (!heights.has(key)) {
      const x = target ? spans[i] : spans[i].querySelector('[data-go]') || spans[i],
        b = [...x.getClientRects()].find(r => r.width > 0) || x.getBoundingClientRect();
      heights.set(key, Math.round(b.top + b.height / 2 - top));
    }
    return heights.get(key);
  };
  pre.insertAdjacentHTML('beforeend', Arrows.draw(p, w, pre.scrollHeight, arrowLook(y)));
}
// Distant origins are only known once the search for links is finished
function refreshArrows() {
  known.of = null;
  if (mode === 'graph') {
    if (charting) loadGraph(charting.p, charting.how);
    return;
  }
  if (mode === 'symbols') {
    if (scene) drawArrows();
    return;
  }
  const page = mode === 'output' && out;
  if (page)
    ask('arrows', { a: page.from, b: page.to }).then(
      r => {
        if (r && out === page && mode === 'output') {
          out.arrows = r;
          outputArrows();
        }
      },
      () => {}
    );
}

// Symbol under the pointer
function posAt(x, y) {
  const box = stream.getBoundingClientRect();
  const l = Math.max(
    0,
    Math.min(
      scene.lines - 1,
      Math.floor(firstLine() + (Math.min(box.bottom - 1, Math.max(box.top, y)) - box.top) / LINE)
    )
  );
  const b = blockOf(l);
  if (!scene.blocks.step[b]) return lineStart(l, b);
  const end = l + 1 < scene.lines ? lineStart(l + 1) : size();
  let left = (x - box.left - gutter) / charW,
    p = lineStart(l, b),
    m = firstMark(p);
  while (true) {
    const mark = m < scene.S.length && scene.S[m] === p,
      w = mark ? scene.width({ s: p, e: scene.F[m], t: scene.T[m] }) : doc.mode === 'bytes' ? 3 : 1;
    const e = mark ? scene.F[m] : p + 1;
    if (left < w || e >= end) return p;
    left -= w;
    p = e;
    if (mark) m++;
  }
}

function measure() {
  stream.classList.toggle('leads', leading());
  const probe = document.createElement('div');
  probe.className = 'line';
  probe.style.cssText = 'position:absolute;visibility:hidden';
  probe.innerHTML = `<i>000000</i><b>${'0'.repeat(100)}</b>`;
  $('#lines').append(probe);
  gutter = probe.firstChild.getBoundingClientRect().width;
  charW = probe.lastChild.getBoundingClientRect().width / 100 || 8;
  probe.remove();
  viewHeight = stream.clientHeight;
  const was = cols;
  cols = Math.max(20, Math.floor((stream.clientWidth - gutter - 6) / charW));
  return cols !== was;
}

let settling = 0;
stream.addEventListener(
  'scroll',
  () => {
    draw();
    save(false, 400);
    // Once the scrolling is over, the bar goes back to its exact place
    clearTimeout(settling);
    settling = setTimeout(() => {
      if (scene && mode === 'symbols' && tall() && !glide) {
        setOffset(offset());
        draw();
      }
    }, 200);
  },
  { passive: true }
);
stream.addEventListener('wheel', wheel, { passive: false });
stream.addEventListener(
  'pointerdown',
  e => {
    barHeld = e.clientX > stream.getBoundingClientRect().left + stream.clientWidth;
    stopSlide();
  },
  true
);
let dragging = false;
stream.addEventListener('pointerdown', e => {
  // An arrow leads to its target, without touching the selection
  if (e.target.closest('.arrows [data-go]')) return;
  if (
    e.button ||
    !scene ||
    (e.offsetX > stream.clientWidth && e.target === stream) ||
    e.clientX > stream.getBoundingClientRect().left + stream.clientWidth
  )
    return;
  dragging = true;
  // A text of the page left selected would start a drag and drop in Firefox
  getSelection().removeAllRanges();
  const p = posAt(e.clientX, e.clientY);
  select(e.shiftKey && sel ? sel.a : p, p);
});
stream.addEventListener('click', e => {
  const go = e.target.closest('.arrows [data-go]');
  if (go) goTo(+go.dataset.go);
});
stream.addEventListener('mousedown', e => {
  if (!dragging) return; // the scroll bar keeps its behaviour
  e.preventDefault();
  stream.focus({ preventScroll: true });
});
stream.addEventListener('dragstart', e => e.preventDefault());
addEventListener('pointermove', e => {
  if (!dragging || !scene) return;
  const box = stream.getBoundingClientRect();
  if (e.clientY > box.bottom - 10) stream.scrollTop += LINE;
  else if (e.clientY < box.top + 10) stream.scrollTop -= LINE;
  const p = posAt(e.clientX, e.clientY);
  if (p !== sel.b) select(sel.a, p);
});
addEventListener('pointerup', () => {
  dragging = false;
  barHeld = false;
});
addEventListener('pointercancel', () => {
  dragging = false;
});
stream.addEventListener('keydown', e => {
  if (!scene || e.altKey) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (e.shiftKey) markPlace();
    else mark();
    return;
  }
  if (e.key === 'Escape') {
    sel = null;
    draw(true);
    if (!edit && !tableEdit && !fieldsEdit) renderInspector();
    return;
  }
  const cur = sel ? sel.b : topPos(),
    l = lineOf(cur),
    rows = Math.floor(viewHeight / LINE) - 1;
  const lineEnd = k => (k + 1 < scene.lines ? lineStart(k + 1) : size()) - 1;
  // Keeps the same column, skipping the heading lines
  const vert = d => {
    let m = Math.max(0, Math.min(scene.lines - 1, l + d));
    while (!scene.blocks.step[blockOf(m)]) m += d < 0 && m > 0 ? -1 : 1;
    return Math.min(lineEnd(m), lineStart(m) + cur - lineStart(l));
  };
  const to = {
    ArrowLeft: () => prevPos(cur),
    ArrowRight: () => nextPos(cur),
    ArrowUp: () => vert(-1),
    ArrowDown: () => vert(1),
    PageUp: () => vert(-rows),
    PageDown: () => vert(rows),
    Home: () => (e.ctrlKey ? 0 : lineStart(l)),
    End: () => (e.ctrlKey ? size() - 1 : lineEnd(l))
  }[e.key];
  if (!to) return;
  e.preventDefault();
  const p = snap(to());
  select(e.shiftKey && sel ? sel.a : p, p);
  scrollToPos(p);
});
