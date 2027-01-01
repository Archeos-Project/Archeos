'use strict';
// The graph of a function, and the graph of calls

/* ---------- Graph ---------- */

const chart = { show: 'flow', depth: 1, zoom: 1 }; // what is shown: a function as blocks, or the calls around it
const ROW = 18; // height of a line of text in a block
let graph = null; // displayed graph, as returned by the calculation thread
let charting = null; // graph requested and not received yet, or waiting for the search for links: { p, how }
let glyph = 0; // width of a character
const inBlock = p => (graph && graph.blocks ? graph.blocks.findIndex(b => p >= b.a && p < b.b) : -1);
// Where the person currently is in this graph
const graphSpot = () => {
  const r = range();
  return !graph ? (charting ? charting.p : r ? r.a : 0) : r && inBlock(r.a) >= 0 ? r.a : graph.start;
};

function openGraph(what) {
  if (!scene) return;
  const p = standing().p;
  remember();
  chart.show = what;
  mode = 'graph';
  render();
  hidePeek();
  save(false, 400);
  loadGraph(p);
}
// how: 'same' keeps the view where it is; -1 and 1, the function before or after the one that starts at p
async function loadGraph(p, how) {
  const mine = (charting = { p, how });
  if (!glyph) {
    const c = document.createElement('canvas').getContext('2d');
    c.font = '13px ' + getComputedStyle(document.documentElement).getPropertyValue('--mono');
    glyph = c.measureText('0'.repeat(100)).width / 100;
  }
  const r = await ask('graph', {
    p,
    show: chart.show,
    depth: chart.depth,
    turn: typeof how === 'number' ? how : 0,
    cw: glyph,
    lh: ROW
  }).catch(() => null);
  if (charting !== mine || mode !== 'graph' || !r) return;
  if (r.none || !r.boxes) {
    graph = null;
    if (r.none) charting = null;
    $('#graph-world').innerHTML = '';
    sizeGraph();
    $('#graph-note').innerHTML = r.none
      ? `<p>${tr('No rule in this layer or the ones below says where it leads.')}</p><p class="soft">${tr("In a rule's translation, write a position followed by :call, :jump or :if, and check “Nothing continues after” for those that end a function.")}</p>`
      : `<p>${tr('Looking for functions: {0}%', Math.floor(Math.max(r.p, linksAt) * 100))}</p>`;
    renderGraphBar();
    return;
  }
  charting = null;
  const kept = graph && graph.start === r.start && graph.show === r.show;
  graph = r;
  graph.lit = -1;
  $('#graph-note').innerHTML = '';
  sizeGraph();
  renderGraphBar();
  if (!(how === 'same' && kept)) centerGraph(r.show === 'calls' || typeof how === 'number' ? r.start : p);
  $('#graph-world').innerHTML = '';
  paintGraph();
  save(false, 400);
  // Another function chosen with ◀ and ▶ also becomes the selection
  if (typeof how === 'number') {
    const s = snap(r.start);
    select(s, s);
    lightGraph();
  }
}
function sizeGraph() {
  const s = $('#graph-size').style,
    w = $('#graph-world').style,
    z = chart.zoom;
  s.width = graph ? Math.ceil(graph.w * z) + 'px' : 0;
  s.height = graph ? Math.ceil(graph.h * z) + 'px' : 0;
  w.transform = `scale(${z})`;
}
// Puts the box that contains p near the top of the view
function centerGraph(p) {
  const i = graph.blocks ? inBlock(p) : graph.nodes.findIndex(n => n.p === p),
    b = graph.boxes[Math.max(0, i)],
    area = $('#graph-area'),
    z = chart.zoom;
  if (!b) return;
  const line = graph.blocks && i >= 0 ? lineIn(i, snap(p)) * ROW : 0;
  area.scrollLeft = (b.x + b.w / 2) * z - area.clientWidth / 2;
  area.scrollTop = (b.y + line) * z - area.clientHeight / (graph.show === 'calls' ? 2 : 4);
}
// Line of a block where the symbol p is written
const lineIn = (i, p) => {
  const { text } = graph.blocks[i],
    at = text.indexOf('\uE003' + hexOf(p) + '\uE001');
  return at < 0 ? 0 : text.slice(0, at).split('\n').length - 1;
};
// Positions of the symbols written in a block
const writtenIn = i => [...graph.blocks[i].text.matchAll(/\uE003([0-9A-F]+)\uE001/g)].map(m => parseInt(m[1], 16));
// The arrow keys go from symbol to symbol, then from block to block along the edges. Left and right look for a neighbor
function walkGraph(key) {
  const now = sel ? Math.min(sel.a, sel.b) : -1,
    i = inBlock(now);
  if (i < 0) return chooseInGraph(graph.start);
  const all = writtenIn(i),
    k = all.indexOf(now),
    down = key === 'ArrowDown';
  if (down || key === 'ArrowUp') {
    const next = all[k + (down ? 1 : -1)];
    if (k >= 0 && next !== undefined) return chooseInGraph(next);
    // What simply follows comes first, then the jumps
    const ORDER = ['next', 'no', 'jump', 'yes'],
      ways = graph.edges
        .filter(e => (down ? e.from : e.to) === i && e.from !== e.to && e.to < graph.blocks.length)
        .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    if (!ways.length) return;
    const to = down ? ways[0].to : ways[0].from,
      there = writtenIn(to);
    return chooseInGraph(there.length ? there[down ? 0 : there.length - 1] : graph.blocks[to].a);
  }
  const side = key === 'ArrowRight' ? 1 : -1,
    center = b => [b.x + b.w / 2, b.y],
    [x, y] = center(graph.boxes[i]);
  let best = -1,
    least = Infinity;
  graph.blocks.forEach((b, j) => {
    const [bx, by] = center(graph.boxes[j]),
      away = (bx - x) * side;
    // A neighbor is beside: a block far above or below is not one
    if (j === i || away <= 0 || away + 4 * Math.abs(by - y) >= least) return;
    least = away + 4 * Math.abs(by - y);
    best = j;
  });
  if (best >= 0) chooseInGraph(graph.blocks[best].a);
}
function chooseInGraph(p) {
  const s = snap(p);
  select(s, s);
  const i = inBlock(s),
    b = graph.boxes[i],
    z = chart.zoom,
    area = $('#graph-area'),
    top = (b.y + 27 + lineIn(i, s) * ROW) * z,
    seen = top >= area.scrollTop && top + ROW * z <= area.scrollTop + area.clientHeight,
    beside = b.x * z >= area.scrollLeft && (b.x + Math.min(b.w, 200)) * z <= area.scrollLeft + area.clientWidth;
  if (!seen || !beside) centerGraph(s);
  lightGraph();
}
const hexOf = p => p.toString(16).toUpperCase();
function zoomGraph(z, x, y) {
  if (!graph) return;
  const area = $('#graph-area'),
    old = chart.zoom,
    box = area.getBoundingClientRect();
  x = x === undefined ? area.clientWidth / 2 : x - box.left;
  y = y === undefined ? area.clientHeight / 2 : y - box.top;
  chart.zoom = Math.max(0.05, Math.min(2, z));
  const left = ((area.scrollLeft + x) / old) * chart.zoom - x,
    top = ((area.scrollTop + y) / old) * chart.zoom - y;
  sizeGraph();
  area.scrollLeft = left;
  area.scrollTop = top;
  renderGraphBar();
  paintGraph();
}
const fitGraph = () => {
  if (!graph) return;
  const a = $('#graph-area');
  zoomGraph(Math.min(1, (a.clientWidth - 8) / graph.w, (a.clientHeight - 8) / graph.h));
  a.scrollLeft = a.scrollTop = 0;
};

function boxHtml(b, i) {
  const at = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`,
    title = (p, name) => `<b>${hexPos(p)}</b>${name ? ' ' + esc(name) : ''}`;
  if (graph.nodes)
    return `<button class="node${b.side ? '' : ' here'}" data-box="${i}" data-node="${b.p}" style="${at}" title="${b.known ? tr('Show the calls around this function') : tr('This place is not in any known function')}">${b.name ? `<b>${esc(b.name)}</b><span>${hexPos(b.p)}</span>` : `<b>${hexPos(b.p)}</b><span>${b.known ? tr('unnamed function') : tr('outside any function')}</span>`}</button>`;
  if (b.why)
    return `<button class="node out" data-box="${i}" data-node="${b.to}" style="${at}"><b>${b.name ? esc(b.name) : hexPos(b.to)}</b><span>${b.why === 'function' ? tr('another function') : b.why === 'amid' ? tr('inside a symbol') : tr('not read further')}</span></button>`;
  const more = [
    b.hidden && tr('… and {0}', plural(b.hidden, 'line')),
    b.unknown && tr('Unknown destination'),
    b.lost && tr('No rule reads what follows')
  ].filter(Boolean);
  return `<div class="block${b.a === graph.start ? ' start' : ''}" data-box="${i}" style="${at}"><h4>${title(b.a, b.name)}</h4>${graph.tiny ? '' : `<pre>${rich(b.text)}</pre>`}${more.map(s => `<p>${s}</p>`).join('')}</div>`;
}
// Only draws what touches the view: a function of a thousand blocks scrolls like a small one
function paintGraph() {
  if (mode !== 'graph' || !graph) return;
  const area = $('#graph-area'),
    world = $('#graph-world'),
    z = chart.zoom,
    far = 300;
  const x0 = area.scrollLeft / z - far,
    y0 = area.scrollTop / z - far,
    x1 = x0 + area.clientWidth / z + 2 * far,
    y1 = y0 + area.clientHeight / z + 2 * far;
  // From very far away, the text can no longer be read: only the boxes remain
  const tiny = z < 0.3;
  if (graph.tiny !== tiny) {
    graph.tiny = tiny;
    world.innerHTML = '';
  }
  const has = new Map([...world.children].filter(e => e.dataset.box).map(e => [+e.dataset.box, e]));
  let h = '';
  graph.boxes.forEach((b, i) => {
    const seen = b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0;
    if (seen && !has.has(i)) h += boxHtml(b, i);
    else if (!seen && has.has(i)) has.get(i).remove();
  });
  if (h) world.insertAdjacentHTML('beforeend', h);
  let lines = '';
  graph.edges.forEach((e, i) => {
    const l = e.line;
    if (!e.box) {
      e.box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < l.length; k += 2) {
        e.box = [
          Math.min(e.box[0], l[k]),
          Math.min(e.box[1], l[k + 1]),
          Math.max(e.box[2], l[k]),
          Math.max(e.box[3], l[k + 1])
        ];
      }
    }
    if (e.box[0] > x1 || e.box[2] < x0 || e.box[1] > y1 || e.box[3] < y0) return;
    const n = l.length,
      x = l[n - 2],
      y = l[n - 1];
    let d = `M${l[0]} ${l[1]}`;
    for (let k = 2; k < n; k += 2) d += l[k] === l[k - 2] ? `V${l[k + 1]}` : `H${l[k]}`;
    const from = graph.boxes[e.from],
      left = l[0] < from.x + from.w / 2,
      word = e.kind === 'yes' ? tr('yes') : e.kind === 'no' ? tr('no') : e.count > 1 ? '×' + nf(e.count) : '';
    lines += `<g class="${e.kind}" data-edge="${i}"><path class="wide" d="${d}"/><path d="${d}"/><path class="head" d="M${x} ${y}l-4.5 -8h9z"/>${word ? `<text x="${l[0] + (left ? -4 : 4)}" y="${l[1] + 11}"${left ? ' text-anchor="end"' : ''}>${word}</text>` : ''}</g>`;
  });
  const old = world.querySelector('svg');
  if (old) old.remove();
  world.insertAdjacentHTML(
    'afterbegin',
    `<svg width="${graph.w}" height="${graph.h}" aria-hidden="true">${lines}</svg>`
  );
  lightGraph();
  markRun();
}
// The selected symbol, and the edges of the hovered box
function lightGraph() {
  const s = sel ? Math.min(sel.a, sel.b) : -1;
  document.querySelectorAll('#graph-world .now').forEach(x => x.classList.remove('now'));
  const x = s >= 0 && $(`#graph-world [data-at="${s}"]`);
  if (x) x.classList.add('now');
  if (graph && graph.lit >= 0)
    document.querySelectorAll('#graph-world [data-edge]').forEach(g => {
      const e = graph.edges[g.dataset.edge];
      if (e.from === graph.lit || e.to === graph.lit) g.classList.add('now');
    });
}
function renderGraphBar() {
  const g = graph,
    on = (v, w) => `aria-pressed="${v === w}"`,
    sum = !g
      ? ''
      : g.nodes
        ? [
            plural(g.nodes.filter(n => n.side < 0).length, 'function leading here', 'functions leading here'),
            plural(g.nodes.filter(n => n.side > 0).length, 'function called', 'functions called')
          ].join(', ')
        : [
            plural(g.blocks.length, 'block'),
            plural(g.blocks.filter(b => b.asks).length, 'condition'),
            plural(
              g.blocks.reduce((n, b) => n + b.calls.length, 0),
              'call'
            )
          ].join(', ');
  const active =
    document.activeElement && document.activeElement.closest('#graph-bar')
      ? document.activeElement.dataset.g || document.activeElement.id
      : '';
  $('#graph-bar').innerHTML =
    `<div class="seg" role="group" aria-label="${tr('What the graph shows')}"><button data-g="flow" ${on(chart.show, 'flow')} title="${tr('The blocks of the function, joined by its jumps and conditions')}">${tr('Function')}</button><button data-g="calls" ${on(chart.show, 'calls')} title="${tr('The functions that call this one, and the ones it calls')}">${tr('Calls')}</button></div>
    ${chart.show === 'calls' ? `<label>${tr('Up to')} <select id="graph-depth">${[1, 2, 3].map(n => option(String(n), plural(n, 'call'), String(chart.depth))).join('')}</select></label>` : ''}
    <p>${g ? `<b>${g.name ? esc(g.name) : hexPos(g.start)}</b> <span>${g.name ? hexPos(g.start) + ', ' : ''}${sum}${g.known ? '' : tr(', read from the selection')}${g.cut ? tr(', incomplete graph: too large') : ''}</span>` : ''}</p>
    <div class="seg" role="group" aria-label="${tr('Nearby functions')}"><button data-g="before" ${g && g.before ? '' : 'disabled'} title="${tr('Previous function in the file')}" aria-label="${tr('Previous function in the file')}">◀</button><button data-g="after" ${g && g.after ? '' : 'disabled'} title="${tr('Next function in the file')}" aria-label="${tr('Next function in the file')}">▶</button></div>
    <div class="seg" role="group" aria-label="${tr('Size')}"><button data-g="out" title="${tr('Zoom out (Ctrl+wheel)')}" aria-label="${tr('Zoom out')}">−</button><button data-g="one" title="${tr('Actual size')}">${Math.round(chart.zoom * 100)} %</button><button data-g="in" title="${tr('Zoom in (Ctrl+wheel)')}" aria-label="${tr('Zoom in')}">+</button></div>
    <button data-g="fit">${tr('Show all')}</button>`;
  if (active) {
    const b = $(`#graph-bar [data-g="${active}"]`) || $('#' + active);
    if (b) b.focus({ preventScroll: true });
  }
}
$('#graph-bar').addEventListener('click', e => {
  const b = e.target.closest('[data-g]'),
    g = b && b.dataset.g;
  if (!g || !scene) return;
  if (g === 'flow' || g === 'calls') {
    if (chart.show === g) return;
    const p = graphSpot();
    chart.show = g;
    if (chart.zoom < 1) chart.zoom = 1;
    loadGraph(p);
  } else if (g === 'before' || g === 'after') {
    if (graph) {
      remember();
      loadGraph(graph.start, g === 'before' ? -1 : 1);
    }
  } else if (g === 'fit') fitGraph();
  else zoomGraph(g === 'one' ? 1 : chart.zoom * (g === 'in' ? 1.25 : 0.8));
});
$('#graph-bar').addEventListener('change', e => {
  if (e.target.id === 'graph-depth') {
    chart.depth = +e.target.value;
    loadGraph(graphSpot());
  }
});
{
  const area = $('#graph-area');
  let grab = null;
  area.addEventListener(
    'scroll',
    () => {
      if (graph) paintGraph();
    },
    { passive: true }
  );
  area.addEventListener(
    'wheel',
    e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomGraph(chart.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300), e.clientX, e.clientY);
    },
    { passive: false }
  );
  // The background is dragged with the mouse; inside a block, text is selected
  area.addEventListener('pointerdown', e => {
    if (
      e.button ||
      e.pointerType !== 'mouse' ||
      e.target.closest('.block, .node, [data-edge]') ||
      e.clientX > area.getBoundingClientRect().left + area.clientWidth ||
      e.clientY > area.getBoundingClientRect().top + area.clientHeight
    )
      return;
    grab = { x: e.clientX, y: e.clientY, left: area.scrollLeft, top: area.scrollTop };
    area.setPointerCapture(e.pointerId);
    area.classList.add('held');
  });
  area.addEventListener('pointermove', e => {
    if (!grab) return;
    area.scrollLeft = grab.left + grab.x - e.clientX;
    area.scrollTop = grab.top + grab.y - e.clientY;
  });
  const drop = () => {
    grab = null;
    area.classList.remove('held');
  };
  area.addEventListener('pointerup', drop);
  area.addEventListener('pointercancel', drop);
  area.addEventListener('pointerover', e => {
    const b = e.target.closest('[data-box]'),
      i = b ? +b.dataset.box : -1;
    if (graph && graph.lit !== i) {
      graph.lit = i;
      lightGraph();
    }
  });
  area.addEventListener('keydown', e => {
    if (e.target !== area || !e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey || !graph || charting)
      return;
    e.preventDefault();
    if (graph.blocks && !e.shiftKey) return walkGraph(e.key);
    const far = { ArrowUp: [0, -60], ArrowDown: [0, 60], ArrowLeft: [-60, 0], ArrowRight: [60, 0] }[e.key];
    area.scrollBy(...far);
  });
  area.addEventListener('focusin', e => {
    const b = e.target.closest('[data-box]');
    if (b && graph) {
      graph.lit = +b.dataset.box;
      lightGraph();
    }
  });
  area.addEventListener('click', e => {
    const go = e.target.closest('[data-go]'),
      node = e.target.closest('[data-node]'),
      at = e.target.closest('[data-at]');
    if (go) {
      e.preventDefault();
      goTo(+go.dataset.go);
      return;
    }
    if (node) {
      goTo(+node.dataset.node);
      return;
    }
    if (at) {
      if (getSelection().isCollapsed) {
        const s = snap(+at.dataset.at);
        select(s, s);
        lightGraph();
      }
      return;
    }
    // Clicking an edge shows its other end
    const g = e.target.closest('[data-edge]');
    if (!g) return;
    const x = graph.edges[g.dataset.edge],
      y = (e.clientY - area.getBoundingClientRect().top + area.scrollTop) / chart.zoom,
      end = y - x.line[1] < x.line[x.line.length - 1] - y ? x.to : x.from,
      b = graph.boxes[end];
    area.scrollTo({
      left: (b.x + b.w / 2) * chart.zoom - area.clientWidth / 2,
      top: b.y * chart.zoom - area.clientHeight / 4
    });
  });
}
