'use strict';
// A first lesson, on a small invented file. The person does everything: a step only looks at what is on screen

let lesson = null; // { step, done }: the current step, and whether what it asks was done

// A made-up shop: a signature, a count, then for each item 23, a price in 2 bytes, and a name in 5
function lessonFile() {
  const items = [
    [250, tr('bread')],
    [1200, tr('wine')],
    [85, tr('salt')],
    [430, tr('honey')]
  ];
  return Uint8Array.from([
    ...[...'SHOP'].map(c => c.charCodeAt(0)),
    items.length,
    ...items.flatMap(([price, name]) => [
      0x23,
      price & 255,
      price >> 8,
      ...[...name.padEnd(5).slice(0, 5)].map(c => c.charCodeAt(0) & 127)
    ])
  ]);
}
const ITEM = 5, // position of the first item
  marked = (a, b) => {
    if (!scene || !scene.view) return false;
    const i = E.lowerBound(scene.S, scene.S.length, a);
    return scene.S[i] === a && scene.F[i] === b;
  };
/* do: what to do. shown: is it done? why: what it means, once it is */
const lessonSteps = () => [
  {
    title: tr('Find what stands out'),
    do: tr(
      'This invented file holds the prices of a small shop, but nothing says so yet. Drag the mouse over its first 4 symbols, {0}, and look at “Text” in the right panel.',
      '<code>53 48 4F 50</code>'
    ),
    shown: () => {
      const r = range();
      return !!r && r.a === 0 && r.b === 4;
    },
    why: tr('They write SHOP. Many files start with a few symbols that never change: a signature.')
  },
  {
    title: tr('Give them a name'),
    do: tr(
      'Click “Mark this content”, write a name, for example {0}, then save the rule.',
      `<code>${tr('Signature')}</code>`
    ),
    shown: () => marked(0, 4),
    why: tr('The 4 symbols are now one character, and it is yours. Layer 0, on the left, still shows the raw symbols.')
  },
  {
    title: tr('Notice what comes back'),
    do: tr(
      'The symbol {0} comes back every 8 symbols: an item starts there each time. Select the first one, at the position 5, and click “Make it a group”. Name it {1}, choose “Advanced rule”, and replace its spelling with {2}. Then save.',
      '<code>23</code>',
      `<code>${tr('Item')}</code>`,
      '<code>23 .{7}</code>'
    ),
    shown: () => zones.filter(z => z.b - z.a === 8 && (z.a - ITEM) % 8 === 0).length >= 4,
    why: tr('In a spelling, 23 is the symbol itself, and .{7} is any 7 symbols. One rule found the four items.')
  },
  {
    title: tr('Read what is inside'),
    do: `${tr('Click a symbol of an item, then “Split a group into fields”. Write these three lines, and create the fields.')}<code class="lines">${[
      `${tr('Mark')} 1`,
      `${tr('Price')} 2 ${term('number')}`,
      `${tr('Label')} 5 ${term('text')}`
    ].join('\n')}</code>`,
    shown: () => marked(ITEM + 1, ITEM + 3) && marked(ITEM + 3, ITEM + 8),
    why: tr('A price takes 2 symbols, the lowest first: FA 00 is 250. This order is very common.')
  },
  {
    title: tr('Look at the result'),
    do: tr('Open “Data”, above the symbols. If needed, choose your group.'),
    shown: () =>
      mode === 'table' && !!sheet && !!sheet.data && sheet.data.rows.length === 4 && sheet.data.columns.length > 2,
    why: tr('Symbols have become data. Click a header to sort, a cell to find its symbols, or export the table.')
  },
  {
    title: tr('That is the whole method'),
    do: tr(
      'Look, suppose, name, check, and start again on the layer above. Archeos never says what a file is: you do. Now import one of your own files, or change the rules of this one as much as you like.'
    ),
    shown: () => true,
    why: ''
  }
];

async function startLesson() {
  try {
    await createProject({ name: tr('shop') + '.bin', bytes: lessonFile(), mode: 'bytes', encoding: 'utf-8' }, null, {
      lesson: 0
    });
  } catch (e) {
    console.error(e);
    toast(tr('The project could not be created. Check the free space on the disk.'));
  }
}
const openLesson = step => {
  lesson = Number.isSafeInteger(step) && step >= 0 && step < lessonSteps().length ? { step, done: false } : null;
  renderLesson();
};
function renderLesson() {
  const box = $('#lesson');
  box.hidden = !lesson;
  if (!lesson) return;
  const steps = lessonSteps(),
    { step, done } = lesson,
    x = steps[step],
    last = step === steps.length - 1;
  box.innerHTML = `<div class="top"><h2>${x.title}</h2><span class="soft">${tr('Step {0} of {1}', nf(step + 1), nf(steps.length))}</span></div>
    <p>${x.do}</p><p class="why" role="status">${done && x.why ? `<b>${tr('Done.')}</b> ${x.why}` : ''}</p>
    <div class="row">${step ? `<button data-lesson="back">${tr('Previous')}</button>` : ''}${last ? '' : `<button data-lesson="next" ${done ? 'class="primary"' : ''}>${done ? tr('Next step') : tr('Skip this step')}</button>`}<button class="${last ? 'primary' : 'quiet'}" data-lesson="end">${last ? tr('Finish') : tr('Leave the lesson')}</button></div>`;
}
// Called each time something changes on screen
function followLesson() {
  if (!lesson || lesson.done || !scene || !lessonSteps()[lesson.step].shown()) return;
  lesson.done = true;
  renderLesson();
}
$('#lesson').addEventListener('click', e => {
  const b = e.target.closest('[data-lesson]');
  if (!b) return;
  const act = b.dataset.lesson;
  openLesson(act === 'end' ? -1 : lesson.step + (act === 'next' ? 1 : -1));
  save(false, 400);
  followLesson();
  $(lesson ? '#lesson .row button.primary, #lesson [data-lesson=next]' : '#stream').focus();
});
