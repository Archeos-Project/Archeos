'use strict';
// The study panel: what can be said about symbols before knowing what they mean

/* study: { tab, scope, now, key }, plus the choices of each tab and its last answer in data.
 * The examples stay when the panel is closed. */
let examples = []; // [{ a, b }]
let studySeq = 0;
const STUDY_TABS = {
  symbols: () => tr('Symbols'),
  repeats: () => tr('Repeats'),
  common: () => tr('Examples'),
  readings: () => tr('Hypotheses'),
  unread: () => tr('Left to read'),
  rival: () => tr('Another file')
};

function openStudy(tab) {
  if (edit || tableEdit || fieldsEdit) return toast(tr('Save or close what is open on the right first.'));
  keepName();
  stopsView = null;
  placesView = null;
  const r = range(),
    m = r && scene.at(r.a);
  study = {
    by: 'often',
    least: 3,
    sort: 'covers',
    open: false,
    scope: '',
    ...study,
    tab: tab || (study && study.tab) || 'symbols',
    // A selected character is the one people wonder about
    rule: (m && m.e === r.b && allRules().find(x => x.name === E.nameOf(m.t))?.id) || (study && study.rule) || '',
    now: null,
    data: null
  };
  renderInspector();
  showSide();
  loadStudy();
}
// Asks again what the current tab shows
function refreshStudy() {
  Object.assign(study, { now: null, near: null, data: null });
  renderInspector();
  loadStudy();
}
function closeStudy() {
  study = null;
  renderInspector();
}

/* ---------- Questions to the calculation thread ---------- */

const studyScope = () => (study.scope === ' ' ? { range: study.range } : study.scope ? { group: study.scope } : {});
const askStudy = q => ask('study', { ...studyScope(), ...q });

async function loadStudy() {
  if (!study || !scene) return;
  const at = ++studySeq,
    s = study,
    names = studyGroups();
  // A group that no longer exists cannot be studied
  if (s.scope && s.scope !== ' ' && !names.includes(s.scope)) s.scope = '';
  let data = null;
  try {
    if (s.tab === 'symbols') data = await askStudy({ do: 'symbols', by: s.by });
    else if (s.tab === 'repeats') data = await askStudy({ do: 'repeats', min: s.least, by: s.sort });
    else if (s.tab === 'common') {
      examples = examples.filter(x => x.b <= size());
      data = await askStudy({ do: 'common', examples: examples.map(x => [snap(x.a), endOf(x.b - 1)]), open: s.open });
      if (data && data.pattern) data.found = await ask('find', { content: data.pattern });
    } else if (s.tab === 'unread') data = loadUnread();
    else if (s.tab === 'rival') data = await loadRival();
    else {
      const r = studiedRule();
      if (r) data = await askStudy({ do: 'readings', rule: r.id, outputs: [r.output, ...r.tries] });
    }
  } catch (e) {
    toast(e.message);
  }
  if (study !== s || at !== studySeq) return;
  s.data = data;
  s.near = null;
  if (s.tab === 'symbols' && s.now !== null) loadNear();
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
}
// What is found next to the chosen symbol
async function loadNear() {
  const s = study,
    t = s.now,
    near = await askStudy({ do: 'around', t }).catch(() => null);
  if (study !== s || s.now !== t) return;
  s.near = near;
  if (!edit && !tableEdit && !fieldsEdit) renderInspector();
}
const studying = () => !!study && !edit && !tableEdit && !fieldsEdit && !bench.open && !runner.open;
const studyGroups = () => [...new Set(zones.map(z => z.name))];
const studiedRule = () => allRules().find(r => r.id === study.rule && !r.group) || null;

/* ---------- The panel ---------- */

// n out of all, without ever writing 0% for what exists
function percent(n, all) {
  const v = (100 * n) / (all || 1);
  return v && v < 0.1 ? tr('under 0.1%') : nf(+v.toFixed(v < 10 ? 1 : 0)) + '%';
}
function renderStudy() {
  const { tab, scope } = study,
    where = tab === 'symbols' || tab === 'repeats';
  $('#side').innerHTML =
    `<div class="head"><h2>${tr('Study of layer {0}', view)}</h2><button class="quiet" data-study="close">${tr('Close')}</button></div>
    <div class="tabs" role="group" aria-label="${tr('What to study')}">${Object.entries(STUDY_TABS)
      .map(([k, name]) => `<button data-study="tab" data-tab="${k}" aria-pressed="${k === tab}">${name()}</button>`)
      .join('')}</div>
    ${
      where
        ? `<label class="ask"><span>${tr('Where')}</span><select id="study-scope">${option('', tr('In the whole file'), scope)}${option(' ', study.range ? tr('Only from {0} to {1}', hexPos(study.range[0]), hexPos(study.range[1] - 1)) : tr('Only in the selection'), scope)}${studyGroups()
            .map(g => option(g, tr('Only in {0}', g), scope))
            .join('')}</select></label>`
        : ''
    }
    ${{ symbols: symbolsBody, repeats: repeatsBody, common: commonBody, readings: readingsBody, rival: rivalBody, unread: unreadBody }[tab]()}`;
}
// Two raw bytes stay separated from one piece to the next
const gapIn = (a, b) => (doc.mode === 'bytes' && /\S$/.test(a) && /^\S/.test(b) ? ' ' : '');
const calculating = () => `<p role="status">${tr('Calculating.')}</p>`;
const cutNote = d => (d.cut ? `<p class="soft">${tr('Only the first {0} symbols are studied.', nf(d.total))}</p>` : '');
// A line of a list, with a bar as wide as its share
const studyLine = (x, i, { now, bar, count, act, more = '' }) =>
  `<li class="${now ? 'now' : ''}" style="--w:${(bar * 100).toFixed(1)}%"><button class="quiet see" data-study="see" data-i="${i}" aria-pressed="${now}" title="${tr('Go through them')}"><code>${esc(x.key)}</code><span>${count}</span></button>${act}</li>${more}`;

function symbolsBody() {
  const { data: d, by, now } = study;
  if (!d) return calculating();
  const some = by === 'first' || by === 'last',
    split = d.ranges > 1;
  return `<p>${tr('{0}, {1} of them different.', plural(d.total, 'symbol'), nf(d.kinds))} ${d.once ? plural(d.once, 'is there only once', 'are there only once') + '.' : ''} ${split ? tr('{0} read separately.', plural(d.ranges, 'group')) : ''}</p>${cutNote(d)}
    <label class="ask"><span>${tr('First')}</span><select id="study-by">${option('often', tr('The most frequent'), by)}${option('rare', tr('The rarest'), by)}${split || some ? option('first', tr('Those that start groups'), by) + option('last', tr('Those that end groups'), by) : ''}</select></label>
    <ul class="stops">${d.rows
      .map((x, i) =>
        studyLine(x, i, {
          now: x.t === now,
          bar: some ? x[by] / x.count : x.count / d.most,
          count: some ? tr('{0} of {1}', nf(x[by]), nf(x.count)) : `${nf(x.count)} <i>${percent(x.count, d.total)}</i>`,
          act: '',
          more: x.t === now ? nearBody() : ''
        })
      )
      .join('')}</ul>
    ${d.listed > d.rows.length ? `<p>${tr('{0} others are not listed.', nf(d.listed - d.rows.length))}</p>` : ''}`;
}
// The neighbours of a symbol. What chance alone would explain is not worth a remark
function nearBody() {
  const d = study.near;
  if (!d) return `<li class="near">${calculating()}</li>`;
  const side = (title, list, kinds) =>
    `<div><h3>${title}</h3>${
      list.length
        ? `<table>${list
            .map(
              x =>
                `<tr><td><code>${esc(x.key)}</code></td><td>${percent(x.count, d.total)}</td><td>${x.times >= 2 && x.count > 2 ? `<span title="${tr('How many times more often than if the symbols were shuffled')}">×${nf(+x.times.toFixed(x.times < 10 ? 1 : 0))}</span>` : ''}</td></tr>`
            )
            .join(
              ''
            )}</table>${kinds > list.length ? `<p class="soft">${tr('{0} others.', nf(kinds - list.length))}</p>` : ''}`
        : `<p class="soft">${tr('Nothing')}</p>`
    }</div>`;
  return `<li class="near">${side(tr('Right before'), d.before, d.kinds[0])}${side(tr('Right after'), d.after, d.kinds[1])}</li>`;
}

function repeatsBody() {
  const { data: d, least, sort, now } = study;
  const choices = `<label class="ask"><span>${tr('At least')}</span><select id="study-least">${[2, 3, 4, 5, 6, 8, 12, 16, 32].map(n => option(String(n), plural(n, 'symbol'), String(least))).join('')}</select></label>
    <label class="ask"><span>${tr('First')}</span><select id="study-sort">${option('covers', tr('Those that cover the most text'), sort)}${option('often', tr('The most frequent'), sort)}${option('long', tr('The longest'), sort)}</select></label>`;
  if (!d) return choices + calculating();
  const worth = x => (sort === 'often' ? x.count : sort === 'long' ? x.len : x.count * x.len),
    most = Math.max(1, ...d.rows.map(worth));
  return `${choices}${cutNote(d)}
    ${
      d.rows.length
        ? `<p class="soft">${tr('Number of times, then length.')}</p><ul class="stops">${d.rows
            .map((x, i) =>
              studyLine({ key: x.key + (x.whole ? '' : ' …') }, i, {
                now: i === now,
                bar: worth(x) / most,
                count: `${nf(x.count)} <i>× ${nf(x.len)}</i>`,
                act: `<button class="quiet" data-study="rule" data-i="${i}" aria-label="${tr('Write a rule for {0}', esc(x.key))}">${tr('Write a rule')}</button>`
              })
            )
            .join('')}</ul>`
        : `<p>${tr('Nothing that long is there twice.')}</p>`
    }`;
}

function commonBody() {
  const { data: d, open } = study,
    r = range();
  const list = examples
    .map(({ a, b }, i) => {
      const end = Math.min(b, a + 200),
        text = E.literal(doc, scene, snap(a), end) + (end < b ? ' …' : '');
      return `<li><button class="quiet see" data-study="go" data-i="${i}"><code>${esc(text)}</code><span>${hexPos(a)}</span></button><button class="quiet" data-study="drop" data-i="${i}" aria-label="${tr('Remove the example {0}', i + 1)}">×</button></li>`;
    })
    .join('');
  let result = '';
  if (examples.length < 2) result = `<p>${tr('Two examples at least are needed.')}</p>`;
  else if (!d) result = calculating();
  else if (d.problem) result = `<p class="error">${tr('An example can have {0} symbols at most.', nf(1000))}</p>`;
  else {
    const n = d.found && d.found.starts ? d.found.starts.length : 0;
    result = `<h3>${tr('What they have in common')}</h3><p class="mono pre" id="study-pattern">${esc(d.pattern)}</p>
      <p role="status">${tr('This pattern fits {0} in this layer. It describes your examples, and nothing more: it is up to you to say what they are.', `<b>${plural(n, 'sequence')}</b>`)}</p>
      <label class="check"><input type="checkbox" id="study-any" ${open ? 'checked' : ''}> ${tr('What changes can be any symbol')}</label>
      <div class="row"><button class="primary" data-study="common-rule">${tr('Write a rule')}</button><button data-study="common-see">${tr('Go through them')}</button></div>`;
  }
  return `<p class="soft">${tr('Gather sequences that seem to be of the same kind. Archeos writes the pattern that fits them all.')}</p>
    <ul class="stops">${list}</ul>
    <div class="row"><button data-study="example" ${r ? '' : 'disabled'}>${tr('Add the selection')}</button>${examples.length ? `<button class="quiet" data-study="clear">${tr('Remove all')}</button>` : ''}</div>${result}`;
}

function readingsBody() {
  const r = studiedRule(),
    d = study.data,
    names = allRules().filter(x => !x.group);
  const choice = `<p class="soft">${tr('Write several translations of the same character, compare them on passages of the file, then keep one.')}</p>
    <label class="ask"><span>${tr('Character')}</span><select id="study-rule">${option('', tr('Choose…'), r ? r.id : '')}${names.map(x => option(x.id, x.name, r ? r.id : '')).join('')}</select></label>`;
  if (!names.length) return `<p>${tr('Mark a symbol first: a hypothesis is about a character.')}</p>`;
  if (!r) return choice;
  const card = (text, i) => {
    const x = d && d.rows[i];
    return `<li class="reading"><div class="top"><code>${text ? esc(text) : tr('Its name only')}</code>${i ? `<button data-study="keep" data-i="${i - 1}">${tr('Keep this one')}</button><button class="quiet" data-study="untry" data-i="${i - 1}" aria-label="${tr('Remove the hypothesis {0}', esc(text))}">×</button>` : `<span class="soft">${tr('current')}</span>`}</div>
      ${!x ? '' : x.problem ? `<p class="error">${esc(x.problem)}</p>` : x.texts.map(([a, own, b]) => `<p class="mono pre">${esc(a)}${gapIn(a, own || b)}<mark>${esc(own)}</mark>${gapIn(own, b)}${esc(b)}</p>`).join('')}</li>`;
  };
  return `${choice}
    <ul class="readings">${[r.output, ...r.tries].map(card).join('')}</ul>
    ${d && !d.spots.length ? `<p>${tr('This character is not in this layer: there is no passage to show.')}</p>` : ''}
    <label class="stack">${tr('Another hypothesis')} <input id="study-try" class="mono" placeholder="${tr('A translation, then Enter')}" spellcheck="false" autocomplete="off"></label>`;
}

/* ---------- Gestures ---------- */

function addExample() {
  const r = range();
  if (!r) return toast(tr('Select some symbols first.'));
  if (countSymbols(r.a, r.b) > 1000) return toast(tr('An example can have {0} symbols at most.', nf(1000)));
  if (examples.some(x => x.a === r.a && x.b === r.b)) return toast(tr('This example is already there.'));
  if (examples.length >= 50) return toast(tr('{0} examples at most.', 50));
  examples.push({ a: r.a, b: r.b });
  if (study && study.tab === 'common') {
    study.data = null;
    renderInspector();
    loadStudy();
  } else toast(tr('Example {0} added. They are in “Study”, “Examples”.', examples.length));
}
// A pattern found here becomes a rule, limited to the group that is studied
function studyRule(content, simple) {
  if (!content) return toast(LONG);
  const group = study.tab === 'repeats' && study.scope.trim();
  openRule(
    roomAfter(view),
    null,
    { content, inside: group || '' },
    simple ? { ...F.EMPTY, what: 'content', content } : null
  );
}
async function seeStudied(q, now) {
  const at = view,
    s = study;
  s.now = now;
  s.near = null;
  renderInspector();
  if (mode !== 'symbols') {
    mode = 'symbols';
    render();
  }
  const f = await askStudy({ do: 'places', ...q }).catch(() => null);
  if (!f || view !== at || study !== s) return;
  hits = { view: at, cur: -1, ...f };
  goHit(1);
  if (s.tab === 'symbols') loadNear();
}
// Changes the translations of the studied character: tries are kept with its rule
function changeTries(fn) {
  const { id } = studiedRule();
  study.data = null;
  change(() => fn(allRules().find(r => r.id === id)));
  renderInspector();
  loadStudy();
}

$('#study-open').onclick = () => (studying() ? closeStudy() : openStudy());
side.addEventListener('click', async e => {
  const b = e.target.closest('[data-study]');
  if (!b) return;
  const i = +b.dataset.i,
    d = study && study.data;
  switch (b.dataset.study) {
    case 'example':
      return addExample();
    case 'close':
      return closeStudy();
    case 'tab':
      openStudy(b.dataset.tab);
      return void document.querySelector(`[data-tab=${b.dataset.tab}]`).focus();
    case 'see':
      return void seeStudied(
        study.tab === 'symbols' ? { t: d.rows[i].t } : { row: i },
        study.tab === 'symbols' ? d.rows[i].t : i
      );
    case 'rule':
      return studyRule(await askStudy({ do: 'write', row: i }), true);
    case 'go':
      sel = { a: examples[i].a, b: prevPos(examples[i].b) };
      scrollToPos(sel.a);
      return renderInspector();
    case 'drop':
    case 'clear':
      if (b.dataset.study === 'clear') examples = [];
      else examples.splice(i, 1);
      study.data = null;
      renderInspector();
      return void loadStudy();
    case 'common-rule':
      return studyRule(d.pattern, false);
    case 'common-see':
      hits = { view, cur: -1, ...d.found };
      return goHit(1);
    case 'untry':
      return changeTries(r => {
        r.tries.splice(i, 1);
      });
    case 'keep':
      changeTries(r => {
        const [kept] = r.tries.splice(i, 1, r.output);
        r.output = kept;
        r.tries = cleanTries(r.tries);
        // A simple rule may not know how to say it: it then becomes an advanced one
        r.form = r.form && F.fromRule(r);
      });
      toast(tr('Translation changed. The previous one stays among the hypotheses.'));
  }
});
side.addEventListener('change', e => {
  const { id, value, checked } = e.target;
  if (!study || !id.startsWith('study-') || id === 'study-try') return;
  if (id === 'study-scope') {
    study.range = null;
    if (value === ' ') {
      const r = range();
      if (!r) {
        renderInspector();
        return toast(tr('Select some symbols first.'));
      }
      study.range = [r.a, r.b];
    }
    study.scope = value;
  } else if (id === 'study-by') study.by = value;
  else if (id === 'study-least') study.least = +value;
  else if (id === 'study-sort') study.sort = value;
  else if (id === 'study-any') study.open = checked;
  else if (id === 'study-rule') study.rule = value;
  study.now = null;
  study.data = null;
  renderInspector();
  $('#' + id)?.focus();
  loadStudy();
});
side.addEventListener('keydown', e => {
  if (e.target.id !== 'study-try' || e.key !== 'Enter') return;
  const text = e.target.value,
    r = studiedRule();
  if (!text.trim() || !r) return;
  if (text === r.output || r.tries.includes(text)) return toast(tr('This hypothesis is already there.'));
  if (r.tries.length >= MOST_TRIES) return toast(tr('{0} hypotheses at most for a character.', MOST_TRIES));
  changeTries(x => {
    x.tries.push(text);
  });
  $('#study-try').focus();
});
