'use strict';
// The memory scratchpad, filled in by hand

/* ---------- Memory: a stack, registers and a calculator, to be filled in by hand ---------- */

const normalBench = b => {
  b = b && typeof b === 'object' ? b : {};
  const lines = text(b.text).split('\n').length;
  return {
    open: !!b.open,
    text: text(b.text),
    line: Number.isInteger(b.line) ? Math.max(1, Math.min(lines, b.line)) : 1,
    top: Bench.validName(text(b.top)) ? b.top : term('Top'),
    word: [8, 4, 2].includes(b.word) ? b.word : 8
  };
};
let bench = normalBench();
const benchOptions = () => ({
  top: bench.top,
  word: bench.word,
  read: (p, n) =>
    doc && doc.mode === 'bytes' && p + BigInt(n) <= BigInt(size())
      ? E.number(doc, Number(p), Number(p) + n, 'le')
      : null
});
// The suggested actions: the button prepares the line, the person completes it
const benchActs = () => [
  [tr('Start'), `${bench.top} = 0x1000`, tr('Give the top of the stack its first address')],
  [tr('Push'), term('push') + ' ', tr('Add a value to the stack')],
  [tr('Pop'), term('pop') + ' ', tr('Remove the top value, into the given register')],
  [tr('Reserve'), term('reserve') + ' ', tr('Reserve bytes without writing to them')],
  [tr('Free'), term('free') + ' ', tr('Give bytes back')],
  [tr('Write'), `[${bench.top} + 0] = `, tr('Write to memory')]
];

// Value in hexadecimal and in decimal, signed if its first bit is 1
function valueHtml(x, n) {
  if (x.v === null) return `<i>${esc(x.t)} ?</i>`;
  const s = Bench.signed(x.v, n);
  // Written by a calculation with a point: its number says more than its bits
  if (x.real !== undefined)
    return `<b>${esc(Number.isNaN(x.real) ? tr('not a number') : String(x.real))}</b> <span>0x${Bench.hex(x.v)}</span>`;
  return `<b>0x${Bench.hex(x.v)}</b> <span>${x.v > 9n ? nf(x.v) : ''}${s < 0n ? ` (${nf(s)})` : ''}</span>`;
}
function fillBench() {
  $('#bench-top').value = bench.top;
  $('#bench-word').value = bench.word;
  $('#bench-text').value = bench.text;
  $('#bench-line').value = '';
}
// The right column holds a single panel: the selection or a rule, the memory, or a run
function showPanels() {
  const wide = bench.open || runner.open;
  $('#side').hidden = wide;
  $('#bench').hidden = !bench.open;
  $('#run').hidden = !runner.open;
  $('main').classList.toggle('benched', wide);
  $('#bench-open').setAttribute('aria-pressed', bench.open);
  $('#run-open').setAttribute('aria-pressed', runner.open);
  $('#study-open').setAttribute('aria-pressed', studying());
  if (bench.open) renderBench();
  renderRun();
  if (scene) markRun();
}
function openBench(on) {
  bench.open = on;
  if (on) runner.open = false;
  showPanels();
  save(false, 400);
  if (on) $('#bench-line').focus();
}
// An editor opens in the right column: the memory or the run makes room for it, without losing anything
function showSide() {
  if (bench.open) openBench(false);
  if (runner.open) openRun(false);
  $('#side').scrollTop = 0;
}

function renderBench() {
  const { memory, errors, result } = Bench.replay(bench.text, bench.line, benchOptions()),
    count = bench.text.split('\n').length,
    top = memory.cell(bench.top).v;
  const area = $('#bench-text'),
    at = [...errors].find(([l]) => l === bench.line) || [...errors][0];
  area.style.setProperty('--at', bench.line - 1);
  $('#bench .steps span').textContent = tr('Step {0} of {1}', nf(bench.line), nf(count));
  $('#bench [data-step="-1"]').disabled = bench.line <= 1;
  $('#bench [data-step="1"]').disabled = bench.line >= count;
  $('#bench-acts').innerHTML = benchActs()
    .map(([name, , say], i) => `<button data-do="${i}" title="${esc(say)}">${name}</button>`)
    .join('');
  $('#bench-error').innerHTML = at
    ? `<button class="quiet" data-line="${at[0]}">${tr('Line {0}', at[0])}</button> ${esc(at[1])}`
    : '';
  if (!$('#bench-line').value.trim()) showResult(result && { result });
  const cells = [...memory.cells.values()];
  $('#bench-cells').innerHTML = cells.length
    ? `<h3>${tr('Registers')}</h3><table>${cells.map(c => `<tr data-put="${esc(c.name)} = " class="${c.line === bench.line ? 'fresh' : ''}" title="${tr('Change its value')}"><th>${esc(c.name)}</th><td>${valueHtml(c.val, bench.word)}</td>${cells.some(x => x.note) ? `<td>${esc(c.note)}</td>` : ''}</tr>`).join('')}</table>`
    : '';
  const rows = memory.rows();
  $('#bench-stack').innerHTML = rows.length
    ? `<h3>${tr('Memory, from high to low addresses')}</h3><table>${rows
        .slice(0, 600)
        .map(r =>
          r.gap
            ? `<tr class="gap"><td colspan="4">${r.inside ? plural(Number(r.gap), 'slot never written', 'slots never written') : plural(Number(r.gap), 'slot further on', 'slots further on')}</td></tr>`
            : rowHtml(r, top)
        )
        .join('')}</table>${rows.length > 600 ? `<p class="soft">${plural(rows.length - 600, 'other line')}</p>` : ''}`
    : `<p class="soft">${tr('Give the top of the stack a first address with “Start”, then push values, reserve room, write into it. Each line is a step: choose one to see memory as it was at that point.')}</p>
    <p class="soft">${tr('Registers take the name you give them: {0}. A value never given stays unknown and is shown with a “?”. {1} reads 4 bytes, {2} a signed number, {3} reads from the open file, and {4} names the place.', ...['A = 5', tr('[address].4'), '.s4', term('file') + '[0x3C].4', '// note'].map(x => `<code>${x}</code>`))}</p>`;
}
function rowHtml(r, top) {
  const near = r.off !== null && r.off < 1048576n && r.off > -1048576n,
    where = i =>
      near
        ? `${bench.top}${r.off + BigInt(i) < 0n ? ' - ' : ' + '}${nf0(r.off + BigInt(i))}`
        : `0x${Bench.hex(r.a + BigInt(i))}`;
  return r.parts
    .map((p, k) => {
      const at = r.a + BigInt(p.at),
        whole = p.n === bench.word,
        note = r.names
          .filter(x => x.at >= p.at && x.at < p.at + p.n)
          .map(x => x.name)
          .join(', ');
      const bytes = p.bytes.map(b => (b === null ? '??' : E.hex2(b))).join(' ');
      return `<tr class="${r.live ? 'live' : r.freed ? 'freed' : ''}${top !== null && at === top ? ' top' : ''}${p.w && p.w.line === bench.line ? ' fresh' : ''}${k ? ' part' : ''}" data-put="[${where(p.at)}]${whole || ![1, 2, 4, 8].includes(p.n) ? '' : '.' + p.n} = " title="${bytes}${r.freed ? ' ' + tr('; given back, but still written') : ''}">
      <th>${Bench.hex(at)}</th><td>${!near ? '' : (r.off + BigInt(p.at) < 0n ? '−' : '+') + nf0(r.off + BigInt(p.at))}</td><td>${p.w ? valueHtml(p.val, p.n) : `<i>${tr('never written')}</i>`}${whole ? '' : ` <small>${plural(p.n, 'byte')}</small>`}</td><td>${esc(note || (p.w && p.val.v !== null && /[\p{L}_]/u.test(p.label.replace(/0x[0-9a-f]+/gi, '')) ? p.label : ''))}</td></tr>`;
    })
    .join('');
}
const nf0 = v => String(v < 0n ? -v : v);
function showResult(r) {
  const p = $('#bench-result');
  p.className = 'mono' + (r && r.error ? ' error' : '');
  p.innerHTML = !r ? '' : r.error ? esc(r.error) : r.result ? '= ' + valueHtml(r.result, bench.word) : '';
}
function setBench(text, line) {
  bench.text = text;
  bench.line = Math.max(1, Math.min(text.split('\n').length, line));
  renderBench();
  save(false, 400);
}
// Goes to a step, and puts the text cursor at the end of its line
function goStep(line) {
  setBench(bench.text, line);
  const area = $('#bench-text'),
    end = bench.text.split('\n').slice(0, bench.line).join('\n').length;
  area.setSelectionRange(end, end);
  const y = (bench.line - 1) * 20;
  if (y < area.scrollTop || y > area.scrollTop + area.clientHeight - 32) area.scrollTop = y - area.clientHeight / 2;
}
function prepare(s) {
  const x = $('#bench-line');
  x.value = s;
  x.focus();
  x.setSelectionRange(s.length, s.length);
  x.oninput();
}
$('#bench-line').oninput = () => {
  const s = $('#bench-line').value;
  // An action not complete yet is not an error
  const r = s.trim() ? Bench.attempt(bench.text, bench.line, s, benchOptions()) : null;
  if (!s.trim()) renderBench();
  else showResult(r && !r.error ? r : null);
};
$('#bench-line').onkeydown = e => {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    goStep(bench.line + (e.key === 'ArrowUp' ? -1 : 1));
    return;
  }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const s = e.target.value.trim();
  if (!s) return;
  const r = Bench.attempt(bench.text, bench.line, s, benchOptions());
  showResult(r);
  // A plain calculation is read without becoming a step
  if (r.error || !Bench.acts(s)) {
    e.target.select();
    return;
  }
  const lines = bench.text.split('\n'),
    empty = !lines[bench.line - 1].trim();
  lines.splice(empty ? bench.line - 1 : bench.line, empty ? 1 : 0, s);
  e.target.value = '';
  $('#bench-text').value = bench.text = lines.join('\n');
  goStep(bench.line + (empty ? 0 : 1));
};
const readText = () => {
  const area = $('#bench-text'),
    line = area.value.slice(0, area.selectionStart).split('\n').length;
  if (area.value !== bench.text || line !== bench.line) setBench(area.value, line);
};
$('#bench-text').oninput = readText;
document.addEventListener('selectionchange', () => {
  if (document.activeElement === $('#bench-text')) readText();
});
$('#bench-top').onchange = e => {
  const name = e.target.value.trim();
  if (!Bench.validName(name)) {
    e.target.value = bench.top;
    toast(tr('A name made of letters and digits, starting with a letter.'));
    return;
  }
  bench.text = Bench.rename(bench.text, bench.top, name);
  bench.top = name;
  $('#bench-text').value = bench.text;
  setBench(bench.text, bench.line);
};
$('#bench-word').onchange = e => {
  bench.word = +e.target.value;
  setBench(bench.text, bench.line);
};
$('#bench').addEventListener('click', e => {
  const t = e.target.closest('[data-do], [data-step], [data-line], [data-put]');
  if (!t || (!getSelection().isCollapsed && t.dataset.put)) return;
  const { do: act, step: by, line, put } = t.dataset;
  if (act) prepare(benchActs()[act][1]);
  else if (by) goStep(bench.line + +by);
  else if (line) goStep(+line);
  else prepare(put);
});
$('#bench-open').onclick = () => openBench(!bench.open);
$('#bench-close').onclick = () => openBench(false);
