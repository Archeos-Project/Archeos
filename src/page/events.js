'use strict';
// Buttons of the top bar, files dropped on the page, and shortcuts

/* ---------- Events ---------- */

$('#projects').onclick = () => {
  if ($('#home').hidden) showHome();
  else if (current) $('#home').hidden = true;
};
$('#project-name').onchange = e => {
  current.name = e.target.value.trim() || current.file;
  e.target.value = current.name;
  save();
};
$('#project-name').onkeydown = e => {
  if (e.key === 'Enter') e.target.blur();
};
$('#import').onclick = () => $('#file-input').click();
$('#file-input').onchange = e => {
  take(e.target.files[0]);
  e.target.value = '';
};
$('#project-input').onchange = e => {
  if (e.target.files[0]) openRules(e.target.files[0]);
  e.target.value = '';
};
$('#open-project').onclick = () => $('#project-input').click();
$('#save-project').onclick = async () => {
  if (
    await Disk.exportFile(
      current.name + '.archeos.json',
      JSON.stringify({ format: 'archeos-1', size: current.size, ...project }, null, 2)
    )
  )
    toast(tr('Rules exported.'));
};
$('#undo').onclick = undo;
$('#redo').onclick = redo;
$('#back').onclick = goBack;
$('#forward').onclick = goForward;
$('#palette-open').onclick = openPalette;
$('#encoding').onfocus = () => {
  $('[name=mode][value=text]').checked = true;
};

addEventListener('dragover', e => {
  e.preventDefault();
  document.body.classList.add('dragging');
});
addEventListener('dragleave', e => {
  if (!e.relatedTarget) document.body.classList.remove('dragging');
});
addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  take(e.dataTransfer.files[0]);
});

$('#toolbar').addEventListener('click', e => {
  const m = e.target.dataset.mode;
  if (!m || !scene || m === mode) return;
  const p =
    m === 'graph' || ['graph', 'table'].includes(mode)
      ? standing().p
      : mode === 'symbols'
        ? topPos()
        : out
          ? out.from
          : 0;
  if (m === 'table') return openTableView();
  mode = m;
  render();
  hidePeek();
  save(false, 400);
  if (m === 'graph') loadGraph(p);
  else if (m === 'output') loadOutput(p, 'around');
  else {
    viewHeight = stream.clientHeight;
    scrollToPos(p, true);
  }
});
$('#show-content').onchange = $('#show-chars').onchange = () => {
  send();
  save(false, 400);
};
$('#goto').onkeydown = e => {
  if (e.key !== 'Enter' || !scene) return;
  const v = e.target.value.trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]+$/i.test(v) || parseInt(v, 16) >= size())
    return toast(tr('Hexadecimal position expected, from 0 to {0}.', hexPos(size() - 1)));
  goTo(parseInt(v, 16));
};
addEventListener('keydown', e => {
  if (!e.target.closest('dialog') && runKey(e)) return;
  if (e.altKey && e.key === 'ArrowLeft' && current) {
    e.preventDefault();
    goBack();
    return;
  }
  if (e.altKey && e.key === 'ArrowRight' && current) {
    e.preventDefault();
    goForward();
    return;
  }
  if (e.altKey && e.key === 'Enter' && current && !e.target.closest('input:not([type=checkbox]), textarea, dialog')) {
    e.preventDefault();
    follow();
    return;
  }
  const typing = e.target.closest('input:not([type=checkbox]), textarea, select, dialog');
  if (e.key === 'F2' && scene && !e.target.closest('dialog')) {
    e.preventDefault();
    nextBookmark(e.shiftKey);
    return;
  }
  if (e.key === ';' && scene && !typing && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    openNote();
    return;
  }
  if (e.key.toLowerCase() === 'n' && scene && !typing && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    nameLocal();
    return;
  }
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (key === 'k') {
    e.preventDefault();
    openPalette();
    return;
  }
  if (key === 'f' && current) {
    e.preventDefault();
    $('#search').select();
    return;
  }
  if (key === 'b' && scene && !e.target.closest('dialog')) {
    e.preventDefault();
    toggleBookmark();
    return;
  }
  if (e.target.closest('input:not([type=checkbox]), textarea, dialog')) return;
  if (key === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (key === 'y' || key === 'z') {
    e.preventDefault();
    redo();
  }
});
new ResizeObserver(() => {
  const h = Math.floor($('#core').clientHeight),
    taller = h !== coreHeight;
  coreHeight = h;
  if (!doc) return;
  const p = scene ? topPos() : 0,
    wider = mode === 'symbols' && measure();
  if (wider || taller) send();
  if (taller) drawCore();
  if (scene && !wider) {
    if (mode === 'symbols') scrollToPos(p, true);
    else if (mode === 'graph') paintGraph();
    else outputArrows();
  }
}).observe($('#center'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawCore);
