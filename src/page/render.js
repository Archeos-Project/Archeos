'use strict';
// Draws the whole page, and the core sample

/* ---------- Core ---------- */

function drawCore() {
  const box = $('#core'),
    c = box.querySelector('canvas'),
    w = box.clientWidth,
    h = Math.floor(box.clientHeight),
    d = devicePixelRatio || 1;
  c.width = w * d;
  c.height = h * d;
  c.style.width = w + 'px';
  c.style.height = h + 'px';
  if (!columns || !doc || !w) return;
  const g = c.getContext('2d'),
    n = columns.length,
    cw = (w - 12) / n;
  g.scale(d, d);
  g.fillStyle = getComputedStyle($('#center')).backgroundColor;
  columns.forEach((_, k) => g.fillRect(6 + k * cw, 0, Math.max(1, cw - (n > 12 ? 0 : 2)), h));
  // The intensity follows the share really marked in each slice of the file
  columns.forEach(({ rows, fill }, k) => {
    for (let y = 0; y < rows.length; y++)
      if (rows[y]) {
        g.globalAlpha = 0.12 + 0.88 * Math.min(1, fill[y]);
        g.fillStyle = colorOf(E.nameOf(rows[y]));
        g.fillRect(6 + k * cw, y, Math.max(1, cw - (n > 12 ? 0 : 2)), 1);
      }
  });
  moveLens();
}
let coreHeight = 0;
function moveLens() {
  const lens = $('#lens');
  if (!scene || mode !== 'symbols') {
    lens.hidden = true;
    return;
  }
  const l = Math.min(scene.lines - 1, Math.floor(firstLine())),
    last = Math.min(scene.lines - 1, l + Math.ceil(viewHeight / LINE));
  const y0 = (lineStart(l) / size()) * coreHeight,
    y1 = last === scene.lines - 1 ? coreHeight : (lineStart(last) / size()) * coreHeight;
  lens.hidden = false;
  lens.style.transform = `translateY(${Math.min(coreHeight - 6, y0)}px)`;
  lens.style.height = Math.max(5, y1 - y0) + 'px';
}

/* ---------- General rendering ---------- */

function render() {
  $('#project-name').hidden = !current;
  if (current && document.activeElement !== $('#project-name')) $('#project-name').value = current.name;
  $('#undo').disabled = !undoStack.length;
  $('#redo').disabled = !redoStack.length;
  $('#back').disabled = !trail.length;
  $('#forward').disabled = !ahead.length;
  $('#save-project').disabled = $('#open-project').disabled = $('#palette-open').disabled = !current;
  $('#chars-label').hidden = !doc || doc.mode !== 'bytes';
  const shown = stream.hidden && mode === 'symbols';
  stream.hidden = mode !== 'symbols';
  // A hidden view has no width: it is measured when it appears
  if (shown && scene && measure()) send();
  $('#output').hidden = mode !== 'output';
  $('#graph').hidden = mode !== 'graph';
  $('#table').hidden = mode !== 'table';
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  renderLayers();
  renderHits();
  renderStatus();
  fillRun();
  if (scene && mode === 'symbols') draw(true);
  else moveLens();
  if (!edit && !tableEdit && !fieldsEdit && !holding) renderInspector();
  followLesson();
}

function renderStatus() {
  const s = $('#status');
  if (busy) {
    s.textContent = tr('Reading layer {0}: {1}%', busy.k, Math.round(busy.p * 100));
    return;
  }
  s.textContent = !doc
    ? ''
    : !scene
      ? tr('Reading the file')
      : `${layerTitle(scene.view)}${scene.prefix ? tr(', with the earlier rules of layer {0}', scene.view + 1) : ''}${tr(': ')}${plural(scene.n, 'symbol')}` +
        (scene.view || scene.prefix
          ? tr(
              ', {0}% of the file marked',
              nf((scene.covered / Math.max(1, size())) * 100, { maximumFractionDigits: 1 })
            )
          : tr(', as read from the file')) +
        `. ${current.file}, ${plural(size(), doc.mode === 'bytes' ? 'byte' : 'character')}`;
}

function setView(k) {
  if (k === view && mode === 'symbols') return;
  view = k;
  out = null;
  turning = null;
  graph = null;
  charting = null;
  if (hits && hits.view !== k) hits = null;
  send();
  save(false, 400);
  render();
}

$('#core').addEventListener('pointerdown', e => {
  if (!scene) return;
  const box = $('#core'),
    go = y => {
      const p = snap(Math.floor(Math.max(0, Math.min(1, y / coreHeight)) * size()));
      if (mode === 'symbols') scrollToPos(p, true);
      else if (mode === 'table') goTo(p);
      else if (mode === 'graph') loadGraph(p);
      else loadOutput(p, 'around');
    };
  const top = box.getBoundingClientRect().top;
  go(e.clientY - top);
  if (mode !== 'symbols') return;
  box.setPointerCapture(e.pointerId);
  box.onpointermove = m => go(m.clientY - top);
  box.onpointerup = box.onpointercancel = () => {
    box.onpointermove = null;
  };
});
