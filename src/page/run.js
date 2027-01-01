'use strict';
// The run: the actions of the rules, followed step by step

/* ---------- Run: the actions of the rules, followed step by step ---------- */

/* What the setup says belongs to the rules, and is kept with them. The breakpoints are positions of this file.
 * The calculation thread does the steps; "running" is what it last answered, or null if nothing has started. */
const normalSetup = r => {
  r = r && typeof r === 'object' ? r : {};
  return {
    setup: text(r.setup).slice(0, 50000),
    top: Bench.validName(text(r.top)) ? r.top : term('Top'),
    word: [8, 4, 2].includes(r.word) ? r.word : 8
  };
};
const setupOf = () => project.run || normalSetup();
const oneLine = v => text(v).replace(/\s+/g, ' ').trim().slice(0, 200);
const normalOnly = x => ({
  when: oneLine(x && x.when),
  pass: Number.isSafeInteger(x && x.pass) && x.pass > 1 ? Math.min(x.pass, 1e9) : 1
});
const normalRunner = r => ({
  open: !!(r && r.open),
  stops: (r && Array.isArray(r.stops) ? r.stops : []).filter(p => Number.isSafeInteger(p) && p >= 0).slice(0, 1000),
  // For some breakpoints: only stop when a condition holds, or on a later pass. By position: { when, pass }
  only: Object.fromEntries(
    Object.entries((r && r.only) || {})
      .map(([p, x]) => [p, normalOnly(x)])
      .filter(([p, x]) => /^\d+$/.test(p) && (x.when || x.pass > 1))
  ),
  // Calculations whose value stays displayed
  watches: (r && Array.isArray(r.watches) ? r.watches : []).map(oneLine).filter(Boolean).slice(0, 50),
  // Those that stop the run: 'write' when they are written, 'touch' when they are read too
  guards: Object.fromEntries(
    Object.entries((r && r.guards) || {})
      .map(([t, how]) => [oneLine(t), how])
      .filter(([t, how]) => t && ['write', 'touch'].includes(how))
      .slice(0, 50)
  )
});
let runner = normalRunner();
let running = null;
let told = ''; // the watched place whose history is displayed
let going = ''; // the request in progress
let answers = []; // for the conditions of the current symbol that depend on an unknown

function openRun(on) {
  runner.open = on;
  if (on) bench.open = false;
  showPanels();
  save(false, 400);
}
async function runDo(what, more = {}) {
  if (!scene || (going && what !== 'show')) return;
  const file = current;
  going = what;
  // A long run can be interrupted; a short one is over before the button would change
  const slow = setTimeout(renderRun, 150);
  let r = null;
  try {
    const stops = runner.stops.map(p => (runner.only[p] ? [p, runner.only[p]] : p));
    r = await ask('run', {
      do: what,
      stops,
      guards: runner.watches.flatMap(t => (runner.guards[t] ? [{ text: t, read: runner.guards[t] === 'touch' }] : [])),
      watches: runner.watches,
      history: told,
      setup: setupOf().setup,
      ...more
    });
  } catch (e) {
    toast(e.message);
  }
  clearTimeout(slow);
  if (current !== file) return;
  going = '';
  if (!r || !(r.halt && r.halt.why === 'condition') || what !== 'step') answers = [];
  const moved = !running || !r || running.at !== r.at || running.count !== r.count;
  // A watched value that is no longer what it was stands out, until the next step
  if (r && running) {
    const old = new Map(running.watches.map(x => [x.text, x]));
    for (const x of r.watches) {
      const o = old.get(x.text);
      x.wrote = !!o && (moved ? o.v !== x.v || o.t !== x.t : o.wrote);
    }
  }
  running = r;
  renderRun();
  if (!r) {
    markRun();
    return;
  }
  if (r.error) return;
  if (what === 'edit') $('#run-line').value = '';
  if (moved && what !== 'show') followRun();
  else markRun();
}
// Rules changed: what is shown must follow, and so must the next steps
function refreshRun() {
  if (running && !going) runDo('show');
}
function startRun() {
  const k = view || project.layers.length;
  if (!k) return toast(tr('Create rules with actions first: a run follows what they say.'));
  const at = snap(Math.max(0, chosenAt()));
  const { setup, top, word } = setupOf();
  answers = [];
  runDo('start', { view: k, at, setup, options: { top, word } });
}
const restartRun = () => {
  const { setup, top, word } = setupOf();
  runDo('start', { view: running.layer, at: running.start, setup, options: { top, word } });
};
const pauseRun = () => ask('run', { do: 'show' });
function answerRun(yes) {
  answers.push(yes);
  runDo('step', { choice: answers });
}
function toggleStop() {
  if (!scene || !sel) return toast(tr('Select a symbol first.'));
  const p = snap(chosenAt());
  delete runner.only[p];
  runner.stops = runner.stops.includes(p)
    ? runner.stops.filter(x => x !== p)
    : [...runner.stops, p].sort((a, b) => a - b);
  save(false, 400);
  renderRun();
  markRun();
}
function dropStop(p) {
  delete runner.only[p];
  runner.stops = runner.stops.filter(x => x !== p);
  save(false, 400);
  renderRun();
  markRun();
}
// Is this calculation well written? If not, says why
async function checkValue(s) {
  const { top, word } = setupOf(),
    wrong = s && (await ask('check-value', { text: s, options: { top, word } }).catch(e => e.message));
  if (wrong) toast(wrong);
  return !wrong;
}
// What a breakpoint waits for. The list is not drawn again: the person may be going from one of its fields to the next
async function changeOnly(p, field) {
  const box = field.closest('li'),
    x = normalOnly({
      when: box.querySelector('[data-only=when]').value,
      pass: +box.querySelector('[data-only=pass]').value
    });
  if (field.dataset.only === 'pass') field.value = x.pass;
  const good = await checkValue(x.when);
  field.toggleAttribute('aria-invalid', !good && field.dataset.only === 'when');
  if (!good) return;
  if (x.when || x.pass > 1) runner.only[p] = x;
  else delete runner.only[p];
  save(false, 400);
}
async function addWatch(field) {
  const s = oneLine(field.value);
  if (!s || !(await checkValue(s))) return;
  field.value = '';
  if (!runner.watches.includes(s)) runner.watches = [...runner.watches, s].slice(-50);
  save(false, 400);
  runDo('show');
}
function dropWatch(i) {
  const gone = runner.watches[i];
  delete runner.guards[gone];
  if (told === gone) told = '';
  runner.watches = runner.watches.filter((x, k) => k !== i);
  running.watches = running.watches.filter((x, k) => k !== i);
  save(false, 400);
  renderRun();
}
// Shows every step that wrote a watched place, or hides them
function tellHistory(text) {
  told = told === text ? '' : text;
  runDo('show');
}
const RUN_ACTS = {
  start: startRun,
  restart: restartRun,
  back: () => runDo('back'),
  step: () => {
    answers = [];
    runDo('step');
  },
  over: () => runDo('over'),
  go: () => runDo('go'),
  rewind: () => runDo('go', { back: true }),
  here: () => runDo('go', { to: snap(chosenAt()) }),
  pause: pauseRun,
  skip: () => runDo('step', { skip: true }),
  yes: () => answerRun(true),
  no: () => answerRun(false),
  halt: toggleStop,
  effect: saveEffect,
  see: () => goTo(running.at),
  rule: () => {
    const at = findRule(running.halt.rule);
    if (at) openRule(at.k, at.i);
  }
};

// Shows where the run is, without changing the selection
function followRun() {
  const p = running.at;
  if (p >= size()) return markRun();
  if (mode === 'output') {
    if (out && !turning && p >= out.from && p < out.to) reveal(p);
    else return loadOutput(p, 'around');
  } else if (mode === 'graph') {
    if (graph && graph.show === 'flow' && inBlock(p) >= 0) {
      const x = $(`#graph-world [data-at="${p}"]`),
        area = $('#graph-area').getBoundingClientRect(),
        y = x && x.getBoundingClientRect();
      if (!y || y.top < area.top || y.bottom > area.bottom || y.left < area.left || y.left > area.right) {
        centerGraph(p);
        paintGraph();
      }
    } else if (chart.show === 'flow') return loadGraph(p);
  } else return scrollToPos(p);
  markRun();
}
const inRead = p => !!running && running.file.some(([a, n]) => p >= a && p < a + n);
// The current symbol, the breakpoints and the bookmarks, in the translation and the graph. The symbols are drawn with theirs
function markRun() {
  if (mode === 'symbols') return draw(true);
  const box = $(mode === 'output' ? '#output' : '#graph-world');
  box.querySelectorAll('.run, .halt, .read, .kept').forEach(x => x.classList.remove('run', 'halt', 'read', 'kept'));
  const mark = (p, name) => {
    const x = box.querySelector(`[data-at="${p}"]`);
    if (x) x.classList.add(name);
  };
  if (scene) for (const x of project.notes) if (x.mark) mark(snap(x.pos), 'kept');
  if (!runner.open) return;
  for (const p of runner.stops) mark(p, 'halt');
  if (!running) return;
  for (const [a, n] of running.file) for (let p = snap(a); p < a + n && p < size(); p = endOf(p)) mark(p, 'read');
  mark(running.at, 'run');
}

const runButton = (act, name, title, off, main) =>
  `<button data-run="${act}" title="${title}" ${off ? 'disabled' : ''} ${main ? 'class="primary"' : ''}>${name}</button>`;
/* What a named place does is a line of the setup, "at NAME : ORDERS". The program calls functions that are not in this
 * file: the person says what they give back, once for all their calls. */
const EFFECT = /^\s*(?:at|à)\s+(.+?)\s*:\s+(.*)$/i;
const effectLines = () =>
  setupOf()
    .setup.split('\n')
    .map(l => EFFECT.exec(l));
// The orders of this place, or those written for the last one: functions often end the same way
function effectOf(name) {
  const list = effectLines().filter(Boolean),
    own = list.find(m => m[1] === name) || list[list.length - 1];
  return own ? own[2] : '';
}
function saveEffect() {
  const orders = $('#run-effect').value.trim(),
    name = running.halt.place;
  if (!orders) return $('#run-effect').focus();
  const { setup } = setupOf(),
    lines = setup.trim() ? setup.replace(/\s+$/, '').split('\n') : [],
    at = lines.findIndex(l => (EFFECT.exec(l) || [])[1] === name),
    line = `${term('at')} ${name} : ${orders}`;
  if (at < 0) lines.push(line);
  else lines[at] = line;
  change(() => {
    project.run = normalSetup({ ...setupOf(), setup: lines.join('\n') });
  });
  fillRun();
  runDo('step');
}
const effectHtml = h =>
  `<label>${tr('What does {0} do, each time the run gets there?', `<b>${esc(h.place)}</b>`)}
    <input id="run-effect" class="mono" value="${esc(effectOf(h.place))}" placeholder="${tr('For example: A = ? ; pop B ; go position(B)')}" spellcheck="false" autocomplete="off"></label>`;
function haltHtml(h) {
  const rule = runButton('rule', tr('Open the rule'), ''),
    skip = runButton('skip', tr('Skip it'), tr('Go to the next symbol without doing anything'));
  const say = (s, ...buttons) => {
    if (h.place)
      buttons.unshift(
        runButton('effect', tr('Save and go on'), tr('Kept before the start, with the rules'), false, true)
      );
    return `<p>${s}</p>${h.place ? effectHtml(h) : ''}${buttons.length ? `<div class="row">${buttons.join('')}</div>` : ''}`;
  };
  const name = `<b>${esc(h.name || '')}</b>`;
  switch (h.why) {
    case 'stop':
      return say(h.reason ? tr('The run stops here: {0}', esc(h.reason)) : tr('The run is over.'));
    case 'missing':
      return say(tr('{0} has no action: Archeos does not know what it does.', name), rule, skip);
    case 'wrong':
      return say(`${tr('The action of {0} cannot be done.', name)} ${esc(h.message)}`, ...(h.rule ? [rule] : []), skip);
    case 'condition':
      return say(
        tr(
          '{0} depends on a value that is not known: {1}',
          `<code>${esc(h.text)}</code>`,
          `<code>${esc(h.unknown)}</code>`
        ),
        runButton('yes', tr('It is true'), ''),
        runButton('no', tr('It is false'), '')
      );
    case 'target':
      return say(
        tr(
          '{0} leads to a position that is not known: {1}. Give a value below, or write {2} and a position.',
          `<code>${esc(h.text)}</code>`,
          `<code>${esc(h.unknown)}</code>`,
          `<code>${term('go')}</code>`
        )
      );
    case 'middle':
      return say(tr('This position is in the middle of the symbol that starts at {0}.', hexPos(h.start)));
    case 'raw':
      return say(tr('No rule reads this place.'));
    default:
      return say(tr('This leads outside the file.'));
  }
}
const stepLink = x =>
  x.file >= 0 && x.file !== null && x.file !== undefined
    ? `<button class="quiet from" data-go="${x.file}" title="${tr('Given by the file. Click to see where')}">${hexPos(x.file)}</button>`
    : x.by >= 0
      ? `<button class="quiet" data-go="${x.by}" title="${tr('Written at step {0}. Click to see where', nf(x.step))}">${hexPos(x.by)}</button>`
      : '';
const touch = x => (x.wrote ? ' wrote' : '') + (x.read ? ' read' : '');
const touchTitle = x =>
  x.wrote && x.read
    ? tr('Read and written by this step')
    : x.wrote
      ? tr('Written by this step')
      : x.read
        ? tr('Read by this step')
        : '';
function runRows(rows, top) {
  const { word } = setupOf();
  return rows
    .map(r => {
      const near = r.off !== null && r.off < 65536n && r.off > -4096n;
      return r.parts
        .map((p, k) => {
          const a = r.a + BigInt(p.at),
            off = near ? r.off + BigInt(p.at) : 0n,
            where = near ? `${top}${off < 0n ? ' - ' : ' + '}${nf0(off)}` : '0x' + Bench.hex(a),
            whole = p.n === word,
            names = r.names.filter(x => x.at >= p.at && x.at < p.at + p.n).map(x => x.name);
          return `<tr class="${touch(p)}${off === 0n && near && !k ? ' top' : ''}${k ? ' part' : ''}" data-put="[${where}]${whole || ![1, 2, 4, 8].includes(p.n) ? '' : '.' + p.n} = " title="${touchTitle(p)}">
        <th>${Bench.hex(a)}</th><td>${near ? (off < 0n ? '−' : '+') + nf0(off) : ''}</td><td>${p.val ? valueHtml(p.val, p.n) : `<i>${tr('never written')}</i>`}${whole ? '' : ` <small>${plural(p.n, 'byte')}</small>`}${names.length ? ` <small>${esc(names.join(', '))}</small>` : ''}</td><td>${stepLink(p)}</td></tr>`;
        })
        .join('');
    })
    .join('');
}
const placeLink = p => `<button class="quiet" data-go="${p}" title="${tr('Go there')}">${hexPos(p)}</button>`;
// The steps that wrote a watched place, the last one first
function historyHtml({ history: h }) {
  if (!h || h.text !== told) return '';
  const { word } = setupOf();
  return `<h4>${tr('History of {0}', `<code>${esc(h.text)}</code>`)}</h4>${
    !h.steps
      ? `<p class="soft">${tr('The address of this place is not known here.')}</p>`
      : h.steps.length
        ? `<table id="run-history">${h.steps
            .map(
              x =>
                `<tr><th>${x.edit ? tr('by hand') : nf(x.n)}</th><td>${valueHtml(x.val, word)}</td><td>${placeLink(x.from)}${x.edit ? '' : ` <button class="quiet" data-return="${x.n}" title="${tr('Go back to just before this step')}" aria-label="${tr('Go back to just before step {0}', nf(x.n))}">↶</button>`}</td></tr>`
            )
            .join('')}</table>`
        : `<p class="soft">${tr('No step wrote it yet.')}</p>`
  }`;
}
const guardHtml = (x, i) => {
  const now = runner.guards[x.text] || '',
    t = esc(x.text);
  return x.place || now
    ? `<tr class="${x.wrote ? 'wrote' : ''} guard"><td colspan="3"><select data-guard="${i}" aria-label="${tr('Stop the run at {0}', t)}" title="${tr('Stop the run when this place is used')}">${option('', tr('does not stop'), now)}${option('write', tr('stops if written'), now)}${option('touch', tr('stops if read or written'), now)}</select><button class="quiet" data-history="${i}" aria-pressed="${told === x.text}">${tr('History')}</button></td></tr>`
    : '';
};
let stopsOpen = true; // is the list of breakpoints unfolded?
function renderRun() {
  if (!runner.open) return;
  const r = running,
    busy = !!going,
    { top, word } = setupOf(),
    over = !!r && !!r.halt && r.halt.why === 'stop';
  $('#run-bar').innerHTML = !r
    ? runButton('start', tr('Start here'), tr('Run from the selected symbol'), busy, true) +
      runButton('halt', tr('Breakpoint'), tr('Stop each time the run reaches the selected symbol ({0})', 'F9'))
    : busy
      ? runButton('pause', tr('Pause'), '', false, true)
      : [
          ['back', tr('Step back'), 'Shift+F10', !r.past],
          ['step', tr('Step'), 'F10', over, true],
          ['over', tr('Step over'), tr('{0}: a called function is run in one go', 'Ctrl+F10'), over],
          ['go', tr('Continue'), tr('{0}: up to a breakpoint, or to what stops the run', 'F8'), over],
          ['rewind', tr('Go back'), tr('{0}: back to a breakpoint, or to the start', 'Shift+F8'), !r.past],
          ['here', tr('Run to selection'), tr('Continue until the selected symbol'), over || !sel],
          ['halt', tr('Breakpoint'), tr('Stop each time the run reaches the selected symbol ({0})', 'F9'), !sel],
          ['restart', tr('Restart'), tr('Back to the first step, with the setup below')],
          ['start', tr('Start here'), tr('Run from the selected symbol'), !sel]
        ]
          .map(x => runButton(...x))
          .join('');
  const line = $('#run-line');
  line.hidden = $('#run-watch').hidden = !r;
  $('#run-stops').innerHTML = runner.stops.length
    ? `<details ${stopsOpen ? 'open' : ''}><summary>${tr('Breakpoints')} (${nf(runner.stops.length)})</summary><ul>${runner.stops
        .map(p => {
          const { when, pass } = runner.only[p] || normalOnly(),
            where = esc(nameAt(p));
          return `<li data-stop="${p}"><button class="quiet" data-go="${p}" title="${tr('Go there')}">${where}</button>
            <input class="mono" data-only="when" value="${esc(when)}" placeholder="${tr('always, or a condition: A == 0')}" aria-label="${tr('Condition of the breakpoint {0}', where)}" spellcheck="false" autocomplete="off">
            <label title="${tr('Stop the nth time, counted from the last “Continue”')}">${tr('pass')} <input type="number" min="1" data-only="pass" value="${pass}"></label>
            <button class="quiet" data-unstop title="${tr('Remove')}" aria-label="${tr('Remove the breakpoint {0}', where)}">×</button></li>`;
        })
        .join('')}</ul><button class="quiet" data-clear>${tr('Remove all')}</button></details>`
    : '';
  $('#run-error').textContent = r ? r.error : '';
  if (!r) {
    $('#run-state').innerHTML =
      `<p class="soft">${tr('A run follows the actions written in your rules, one symbol at a time, on a simulated memory. The file itself is never run.')}</p>
       <p class="soft">${tr('Select a symbol, then “Start here”. Without an action, a symbol stops the run and waits for you.')}</p>`;
    for (const id of ['#run-watches', '#run-cells', '#run-stack', '#run-other']) $(id).innerHTML = '';
    return;
  }
  const { next } = r;
  $('#run-state').innerHTML =
    `<p>${tr('Step {0}, at {1}', `<b>${nf(r.count)}</b>`, `<button class="quiet" data-run="see" title="${tr('Show it')}">${hexPos(r.at)}</button>`)}${busy ? ` <span class="soft">${tr('Running')}…</span>` : ''}${!r.past && r.count ? ` <span class="soft">${tr('Earlier steps are forgotten.')}</span>` : ''}</p>
    ${next && !over ? `<p class="mono next">${esc(next.text)}</p>${next.action !== null ? `<p class="mono soft next">${esc(next.action)}</p>` : ''}` : ''}
    ${r.halt ? `<div class="wait">${haltHtml(r.halt)}</div>` : ''}
    ${r.doubt ? `<div class="wait"><p>${tr('The condition of this breakpoint cannot be answered: {0}', `<code>${esc(r.doubt.text)}</code>`)} ${esc(r.doubt.message || r.doubt.unknown)}</p></div>` : ''}
    ${
      r.caught
        ? `<div class="wait"><p>${r.caught.wrote ? tr('Step {0} writes {1}, at {2}.', nf(r.caught.n), `<code>${esc(r.caught.text)}</code>`, placeLink(r.caught.from)) : tr('Step {0} reads {1}, at {2}.', nf(r.caught.n), `<code>${esc(r.caught.text)}</code>`, placeLink(r.caught.from))}</p></div>`
        : ''
    }
    ${r.errors.map(([l, m]) => `<p class="error">${tr('Setup, line {0}', l)}${tr(': ')}${esc(m)}</p>`).join('')}`;
  $('#run-watches').innerHTML = r.watches.length
    ? `<h3>${tr('Watched')}</h3><table>${r.watches
        .map(
          (x, i) =>
            `<tr class="${x.wrote ? 'wrote' : ''}" title="${x.wrote ? tr('Changed since the previous display') : ''}"><th>${esc(x.text)}</th><td>${x.error ? `<i>${esc(x.error)}</i>` : valueHtml(x, word)}</td><td><button class="quiet" data-unwatch="${i}" title="${tr('Remove')}" aria-label="${tr('Stop watching {0}', esc(x.text))}">×</button></td></tr>${guardHtml(x, i)}`
        )
        .join('')}</table>${historyHtml(r)}`
    : '';
  $('#run-cells').innerHTML = r.cells.length
    ? `<h3>${tr('Registers')}</h3><table>${r.cells
        .map(
          c =>
            `<tr class="${touch(c)}" data-put="${esc(c.name)} = " title="${touchTitle(c)}"><th>${esc(c.name)}${c.called.length ? ` <small>${esc(c.called.join(', '))}</small>` : ''}</th><td>${valueHtml(c.val, word)}</td><td>${stepLink(c)}</td></tr>`
        )
        .join('')}</table>`
    : '';
  $('#run-stack').innerHTML = r.stack.length
    ? `<h3>${tr('Stack')}</h3>${r.deeper ? `<p class="soft">${plural(r.deeper, 'slot further up', 'slots further up')}</p>` : ''}<table>${runRows(r.stack, top)}</table>`
    : '';
  $('#run-other').innerHTML = r.other.length
    ? `<h3>${tr('Other memory')}</h3><table>${runRows(r.other, top)}</table>${r.more ? `<p class="soft">${tr('The rest is not shown.')}</p>` : ''}`
    : '';
}
function fillRun() {
  const { setup, top, word } = setupOf();
  if (document.activeElement !== $('#run-setup')) $('#run-setup').value = setup;
  $('#run-top').value = top;
  $('#run-word').value = word;
  if (!$('#run-help').innerHTML) $('#run-help').innerHTML = helpTable(SETUP);
}
function changeSetup(more) {
  const now = setupOf(),
    next = normalSetup({ ...now, ...more });
  if (JSON.stringify(now) === JSON.stringify(next)) return fillRun();
  change(() => {
    project.run = next;
  });
  const start = t =>
    t
      .split('\n')
      .filter(l => !EFFECT.test(l))
      .join('\n')
      .trim();
  if (running && (now.top !== next.top || now.word !== next.word || start(now.setup) !== start(next.setup)))
    toast(tr('This applies when the run restarts.'));
}
$('#run-setup').onchange = e => changeSetup({ setup: e.target.value });
$('#run-word').onchange = e => changeSetup({ word: +e.target.value });
$('#run-top').onchange = e => {
  const name = e.target.value.trim();
  if (Bench.validName(name))
    return changeSetup({ top: name, setup: Bench.rename(setupOf().setup, setupOf().top, name) });
  fillRun();
  toast(tr('A name made of letters and digits, starting with a letter.'));
};
$('#run-line').onkeydown = e => {
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  e.preventDefault();
  runDo('edit', { text: e.target.value });
};
$('#run-watch').onkeydown = e => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  addWatch(e.target);
};
$('#run-watches').addEventListener('change', e => {
  const { guard } = e.target.dataset;
  if (guard === undefined) return;
  const text = runner.watches[+guard];
  if (e.target.value) runner.guards[text] = e.target.value;
  else delete runner.guards[text];
  save(false, 400);
});
$('#run-stops').addEventListener('change', e => {
  if (e.target.dataset.only) changeOnly(+e.target.closest('li').dataset.stop, e.target);
});
$('#run-stops').addEventListener(
  'toggle',
  e => {
    stopsOpen = e.target.open;
  },
  true
);
$('#run').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.id !== 'run-effect') return;
  e.preventDefault();
  saveEffect();
});
$('#run').addEventListener('click', e => {
  const t = e.target.closest(
    '[data-run], [data-go], [data-clear], [data-put], [data-unstop], [data-unwatch], [data-history], [data-return]'
  );
  if (!t || (t.dataset.put && !getSelection().isCollapsed)) return;
  if (t.dataset.run) RUN_ACTS[t.dataset.run]();
  else if (t.dataset.go) goTo(+t.dataset.go);
  else if (t.dataset.unwatch) dropWatch(+t.dataset.unwatch);
  else if (t.dataset.history) tellHistory(runner.watches[+t.dataset.history]);
  else if (t.dataset.return) runDo('back-to', { n: +t.dataset.return });
  else if (t.dataset.unstop !== undefined) dropStop(+t.closest('li').dataset.stop);
  else if (t.dataset.put) {
    const x = $('#run-line');
    x.value = t.dataset.put;
    x.focus();
  } else {
    runner.stops = [];
    runner.only = {};
    save(false, 400);
    renderRun();
    markRun();
  }
});
$('#run-open').onclick = () => openRun(!runner.open);
$('#run-close').onclick = () => openRun(false);
// The keys of a run, while its panel is open. Returns true if this one was for it
function runKey(e) {
  if (!runner.open || !current || e.altKey || e.metaKey) return false;
  const act = {
    F8: e.shiftKey ? 'rewind' : 'go',
    F9: 'halt',
    F10: e.shiftKey ? 'back' : e.ctrlKey ? 'over' : 'step'
  }[e.key];
  if (!act) return false;
  e.preventDefault();
  if (act === 'halt') toggleStop();
  else if (!running) startRun();
  else {
    const b = $(`#run-bar [data-run="${act}"]`);
    if (b && !b.disabled) RUN_ACTS[act]();
  }
  return true;
}
