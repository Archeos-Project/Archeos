'use strict';
// Comparing the open file with another one, and bringing over the work done on it

/* rival: { name, work, projects, carry }. work: the project of the other file, if it has one; carry: what can be
 * brought over, once asked. The file itself is in the calculation thread. */
let rival = null;
let rivals = null; // the projects one can compare with, listed when the tab opens
const DIFFERENCES = ['changed', 'added', 'removed', 'moved'];

async function loadRival() {
  if (!rival) {
    rivals = (await Disk.list()).filter(p => !current || p.id !== current.id);
    return { rows: [] };
  }
  return ask('rival', { do: 'rows', kinds: study.alike ? ['content'] : DIFFERENCES });
}
async function openRival({ name, bytes, mode, encoding, work }) {
  if (mode !== doc.mode)
    return toast(tr('This project does not read its file the same way: bytes on one side, characters on the other.'));
  const mine = current;
  await ask('rival', { do: 'open', bytes, mode, encoding });
  if (current !== mine || !study) return;
  rival = { name, work, carry: null };
  refreshStudy();
}
async function openRivalProject(id) {
  try {
    const { state: s, bytes } = await Disk.load(id);
    await openRival({ name: s.name, bytes, mode: s.mode, encoding: s.encoding, work: normalize(s.project) });
  } catch (e) {
    console.error(e);
    toast(tr('This project could not be opened.'));
  }
}
$('#rival-input').onchange = async e => {
  const [f] = e.target.files;
  e.target.value = '';
  if (!f) return;
  if (f.size > MAX_SIZE) return toast(tr('This file is over 256 MB, the limit of Archeos.'));
  try {
    const bytes = new Uint8Array(await f.arrayBuffer());
    await openRival({ name: f.name, bytes, mode: current.mode, encoding: current.encoding, work: null });
  } catch {
    toast(tr('This file cannot be read. Check that it is not open elsewhere, then try again.'));
  }
};

/* ---------- The panel ---------- */

function rivalBody() {
  const { data: d, now, alike } = study;
  if (!rival)
    return `<p class="soft">${tr('Your rules read both files, and what they read is compared: a function that moved is not a new function.')}</p>
      ${rivals && rivals.length ? `<label class="ask"><span>${tr('Project')}</span><select id="rival-project">${option('', tr('Choose…'), '')}${rivals.map(p => option(p.id, p.name, '')).join('')}</select></label>` : ''}
      <div class="row"><button data-rival="file">${tr('Choose a file')}</button></div>`;
  const head = `<div class="row"><p>${tr('Compared with {0}', `<b>${esc(rival.name)}</b>`)}</p><button class="quiet" data-rival="change">${tr('Change')}</button></div>`;
  if (rival.carry) return head + carryBody();
  if (!d || !d.count) return head + calculating();
  const { count } = d,
    kinds = {
      changed: tr('Changed'),
      added: tr('Only here'),
      removed: tr('Only there'),
      moved: tr('Moved'),
      content: tr('Content')
    },
    work = rival.work ? workOf(rival.work).length : 0;
  return `${head}
    <p>${tr('{0} of the symbols here are the same there.', `<b>${percent(count.same, d.total)}</b>`)} ${tr('Only here: {0}. Only there: {1}. Moved: {2}. Read alike with another content: {3}.', nf(count.added), nf(count.removed), nf(count.moved), nf(count.content))}</p>${cutNote(d)}
    ${work ? `<div class="row"><button class="primary" data-rival="carry">${tr('Bring its names and comments here')}</button></div>` : ''}
    <label class="ask"><span>${tr('Show')}</span><select id="rival-kinds">${option('', tr('The differences'), alike ? '1' : '')}${option('1', tr('What is read alike with another content'), alike ? '1' : '')}</select></label>
    ${d.rows.length ? '' : `<p>${tr('Nothing')}</p>`}
    <ul class="stops">${d.rows
      .map(
        x =>
          `<li class="rival-row ${x.i === now ? 'now' : ''}"><button class="quiet see" data-rival="see" data-i="${x.i}" aria-pressed="${x.i === now}"><b>${kinds[x.kind]}</b><span class="mono">${hexPos(x.p)}</span><span>${x.kind === 'removed' ? nf(x.bn) : x.kind === 'changed' && x.an !== x.bn ? `${nf(x.bn)} → ${nf(x.an)}` : nf(x.an)}</span></button></li>${x.i === now ? bothBody() : ''}`
      )
      .join('')}</ul>
    ${d.listed > d.rows.length ? `<p>${tr('{0} others are not listed.', nf(d.listed - d.rows.length))}</p>` : ''}`;
}
// The same passage in both files
function bothBody() {
  const d = study.near;
  if (!d) return `<li class="both">${calculating()}</li>`;
  const side = (title, { s, parts: [a, own, b] }) =>
    `<h3>${title} <span class="mono">${hexPos(s)}</span></h3><p class="mono pre">${esc(a)}${gapIn(a, own || b)}${own ? `<mark>${esc(own)}</mark>${gapIn(own, b)}` : ''}${esc(b)}</p>`;
  return `<li class="both">${side(tr('Here'), d.mine)}${side(esc(rival.name), d.other)}</li>`;
}
async function seeDifference(x) {
  const s = study;
  s.now = x.i;
  s.near = null;
  goTo(x.p);
  if (x.an) select(x.p, prevPos(x.e));
  renderInspector();
  const near = await ask('rival', { do: 'see', row: x.i }).catch(() => null);
  if (study !== s || s.now !== x.i) return;
  s.near = near;
  renderInspector();
}

/* ---------- Bringing work over ---------- */

// What a person wrote about a file, whatever its kind
const workOf = p => [
  ...p.places.map(x => ({ kind: 'place', from: x.pos, label: x.name, x })),
  ...p.notes.map(x => ({ kind: 'note', from: x.pos, label: x.text.split('\n')[0] || tr('Bookmark'), x })),
  ...p.locals.map(x => ({ kind: 'local', from: x.pos, label: `${x.text} → ${x.name}`, x }))
];
async function askCarry() {
  const list = workOf(rival.work),
    to = await ask('rival', { do: 'carry', list: list.map(x => x.from) }),
    held = {
      place: new Set(project.places.map(x => x.pos)),
      note: new Set(project.notes.map(x => x.pos)),
      local: new Set(project.locals.map(x => x.pos + ' ' + x.text))
    };
  if (!to || !rival) return;
  rival.carry = list.map((x, i) => {
    const at = to[i],
      key = at && (x.kind === 'local' ? at.pos + ' ' + x.x.text : at.pos),
      state = !at ? 'lost' : held[x.kind].has(key) ? 'held' : at.sure ? 'sure' : 'doubt';
    return { ...x, state, to: at && at.pos, on: state === 'sure' };
  });
  renderInspector();
}
function carryBody() {
  const of = s => rival.carry.filter(x => x.state === s),
    [sure, doubt, lost, held] = ['sure', 'doubt', 'lost', 'held'].map(of),
    n = rival.carry.filter(x => x.on).length;
  const list = (title, items, hint) =>
    items.length
      ? `<h3>${title} (${nf(items.length)})</h3>${hint ? `<p class="soft">${hint}</p>` : ''}<ul class="carried">${items
          .slice(0, 1000)
          .map(
            x =>
              `<li><label><input type="checkbox" data-carry="${rival.carry.indexOf(x)}" ${x.on ? 'checked' : ''}><code title="${esc(x.label)}">${esc(x.label)}</code><span class="mono soft">${hexPos(x.from)} → ${hexPos(x.to)}</span></label></li>`
          )
          .join('')}</ul>`
      : '';
  return `${list(tr('Found again'), sure)}
    ${list(tr('To be checked'), doubt, tr('Something corresponds, but what surrounds it changed.'))}
    ${
      lost.length
        ? `<p>${tr('Not found here: {0}.', plural(lost.length, 'item'))} <span class="soft">${lost
            .slice(0, 20)
            .map(x => esc(x.label))
            .join(', ')}${lost.length > 20 ? ' …' : ''}</span></p>`
        : ''
    }
    ${held.length ? `<p>${tr('Already filled in here, and kept as is: {0}.', plural(held.length, 'item'))}</p>` : ''}
    <div class="row actions"><button class="primary" data-rival="bring" ${n ? '' : 'disabled'}>${tr('Bring over ({0})', nf(n))}</button><button data-rival="back">${tr('Back')}</button></div>`;
}
function bringOver() {
  const list = rival.carry.filter(x => x.on);
  rival.carry = null;
  retell(() => {
    for (const { kind, to, x } of list) {
      if (kind === 'place') project.places.push({ ...x, pos: to });
      else if (kind === 'note') project.notes = Notes.put(project.notes, to, { text: x.text, mark: x.mark });
      else project.locals = Locals.put(project.locals, to, x.text, x.name);
    }
    project.places.sort((a, b) => a.pos - b.pos);
  });
  renderInspector();
  toast(tr('Brought over: {0}. Undo removes them.', plural(list.length, 'item')));
}

/* ---------- Gestures ---------- */

side.addEventListener('click', e => {
  const b = e.target.closest('[data-rival]');
  if (!b) return;
  switch (b.dataset.rival) {
    case 'file':
      return $('#rival-input').click();
    case 'change':
      rival = null;
      ask('rival', { do: 'close' });
      return refreshStudy();
    case 'see':
      return void seeDifference(study.data.rows.find(x => x.i === +b.dataset.i));
    case 'carry':
      return void askCarry();
    case 'back':
      rival.carry = null;
      return renderInspector();
    case 'bring':
      return bringOver();
  }
});
side.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'rival-project' && t.value) openRivalProject(t.value);
  else if (t.id === 'rival-kinds') {
    study.alike = !!t.value;
    refreshStudy();
  } else if (t.dataset.carry) {
    const x = rival.carry[+t.dataset.carry],
      n = rival.carry.filter(y => (y === x ? t.checked : y.on)).length,
      go = $('[data-rival=bring]');
    x.on = t.checked;
    go.disabled = !n;
    go.textContent = tr('Bring over ({0})', nf(n));
  }
});
