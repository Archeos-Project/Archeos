'use strict';
// Results of a search, and the places where a reading in sequence stopped

function renderHits() {
  const box = $('#hits'),
    was = box.hidden;
  // While a rule is being written, the count is in the editor: the bar only appears to navigate
  box.hidden = !hits || hits.view !== view || mode !== 'symbols' || (edit && hits.cur < 0);
  if (!box.hidden) {
    const n = hits.starts.length;
    box.innerHTML = `<span>${n ? `${hits.cur >= 0 ? tr('{0} of {1}', nf(hits.cur + 1), plural(n, 'match', 'matches')) : plural(n, 'match', 'matches')}${hits.truncated ? ' ' + tr('(search stopped there)') : ''}` : tr('No match')}${hits.error ? ' <span class="error">' + esc(hits.error) + '</span>' : ''}</span>
      <button data-hit="-1" ${n ? '' : 'disabled'}>${tr('Previous')}</button><button data-hit="1" ${n ? '' : 'disabled'}>${tr('Next')}</button><button class="quiet" data-hit="0" aria-label="${tr('Close')}">✕</button>`;
  }
  if (box.hidden !== was) viewHeight = stream.clientHeight;
}
function goHit(d) {
  if (!d) {
    hits = null;
    renderHits();
    draw(true);
    return;
  }
  const n = hits.starts.length;
  if (!n) return;
  hits.cur = hits.cur < 0 ? (d > 0 ? 0 : n - 1) : (hits.cur + d + n) % n;
  sel = { a: hits.starts[hits.cur], b: prevPos(hits.ends[hits.cur]) };
  scrollToPos(sel.a);
  renderHits();
  if (!edit) renderInspector();
}

/* ---------- Search ---------- */

async function searchPattern(content) {
  if (!content.trim()) {
    hits = null;
    renderHits();
    draw(true);
    return;
  }
  const at = view,
    f = await ask('find', { content });
  if (!f || view !== at) return;
  if (f.problem) return toast(f.problem);
  hits = { view: at, cur: -1, ...f };
  if (mode !== 'symbols') {
    mode = 'symbols';
    render();
  }
  if (f.starts.length) goHit(1);
  else {
    renderHits();
    draw(true);
  }
}

$('#search').onkeydown = e => {
  if (e.key === 'Enter' && scene) searchPattern(e.target.value);
};
$('#hits').addEventListener('click', e => {
  if (e.target.dataset.hit) goHit(+e.target.dataset.hit);
});

// Goes through the places where the sequential reading of layer k stopped
// of: { key, n } to only keep those that start this way
async function showStops(k, of) {
  if (view !== k || !scene || scene.view !== k) {
    later = { k, run: () => showStops(k, of) };
    setView(k);
    return;
  }
  if (mode !== 'symbols') {
    mode = 'symbols';
    render();
  }
  const f = await ask('stops', { k, ...of });
  if (!f || view !== k) return;
  hits = { view: k, cur: -1, ...f };
  goHit(1);
}

// Lists the stops of layer k by their first symbols, from the most frequent to the rarest
function openStops(k) {
  if (edit || tableEdit || fieldsEdit) return toast(tr('Save or close what is open on the right first.'));
  placesView = null;
  study = null;
  stopsView = { k, n: stopsView ? stopsView.n : 2, now: '', data: null };
  renderInspector();
  showSide();
  loadStops();
  if (view !== k) setView(k);
}
async function loadStops() {
  const s = stopsView,
    { k, n } = s,
    L = layerOf(k),
    data = L && L.chain ? await ask('stop-groups', { k, n }).catch(() => null) : null;
  if (stopsView !== s || s.n !== n) return;
  // Without an answer, the reading is in progress: the list will come with its result
  if (!L || !L.chain) stopsView = null;
  else if (data) s.data = data;
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
}
function renderStops() {
  const { k, n, now, data: d } = stopsView,
    most = d && d.groups.length ? d.groups[0][1] : 1;
  $('#side').innerHTML = `<h2>${tr('Stops of layer {0}', k)}${d ? ` (${nf(d.total)})` : ''}</h2>
    <p>${tr('No rule fits these places. The most frequent beginnings come first.')}</p>
    <p class="row"><label for="s-n">${tr('Group by')}</label><select id="s-n">${[1, 2, 3, 4].map(x => option(String(x), doc.mode === 'bytes' ? (x < 2 ? tr('the first byte') : tr('the first {0} bytes', x)) : x < 2 ? tr('the first character') : tr('the first {0} characters', x), String(n))).join('')}</select></p>
    ${
      !d
        ? `<p>${tr('Calculating.')}</p>`
        : !d.groups.length
          ? `<p>${tr('Reading no longer stops anywhere.')}</p>`
          : `<ul class="stops">${d.groups
              .map(
                ([
                  key,
                  count
                ]) => `<li class="${key === now ? 'now' : ''}" style="--w:${((count / most) * 100).toFixed(1)}%">
      <button class="quiet see" data-side="stops-see" data-key="${esc(key)}" title="${tr('See these stops')}"><code>${esc(key)}</code><span>${nf(count)}</span></button><button class="quiet" data-side="stops-rule" data-key="${esc(key)}" aria-label="${tr('Write a rule for {0}', esc(key))}">${tr('Write a rule')}</button></li>`
              )
              .join('')}</ul>
      ${d.kinds > d.groups.length ? `<p>${plural(d.kinds - d.groups.length, 'other, rarer beginning')}.</p>` : ''}${d.total > d.counted ? `<p>${tr('Only the first {0} stops are counted here.', nf(d.counted))}</p>` : ''}`
    }
    <div class="row"><button data-side="stops-all">${tr('Go through them all')}</button><button data-side="stops-close">${tr('Close')}</button></div>`;
}
