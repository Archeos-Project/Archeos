const { describe, test } = require('node:test'),
  assert = require('node:assert'),
  fs = require('fs');
const { open, temporary } = require('./app.js');

const rule = (name, content, output, more = {}) => ({ name, content, output, ...more });
const RULES = {
  layers: [
    {
      ordered: true,
      rules: [
        rule('Go', '0A n:(.)', 'go {n :call}\n', { action: 'A = {n}' }),
        rule('Add', '0B n:(.)', 'add {n}\n', { action: 'A = A + {n}' }),
        rule('End', 'FF', 'end\n', { ends: true, action: 'stop' })
      ]
    }
  ]
};
//             go 6    add 2   end   -  go 0    add 5   end
const CODE = Buffer.from([10, 6, 11, 2, 255, 0, 10, 0, 11, 5, 255]);

/* One application per test: they run at the same time, and what one does cannot change what another sees.
 * An error in the page fails the test, even if nothing shows it on the screen. */
const scene = (name, fn, options) =>
  test(name, { timeout: 90000 }, async () => {
    const folder = temporary();
    let app = await open(folder, options);
    const again = async () => {
      await app.close();
      assert.deepEqual(app.errors, []);
      return (app = await open(folder, options));
    };
    try {
      await fn(app, again);
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
      // The system can hold the files for a moment after the application is closed
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  });

const at = p => `#output [data-at="${p}"]`,
  shown = app => app.text('#output pre');
// The code with its rules, in the layer they make
async function prepare(app, mode) {
  await app.study('code.bin', CODE);
  await app.rules(RULES);
  await app.get('setView(1)');
  await app.wait('scene.view === 1');
  await app.ready();
  if (mode) await app.click(`[data-mode=${mode}]`);
  if (mode === 'output') await app.wait('!!document.querySelector("#output pre")');
}

describe('interface', { concurrency: 3 }, () => {
  scene('a rule written by hand marks the file, and can be undone', async app => {
    await app.study('code.bin', CODE);
    assert.equal(await app.get('allRules().length'), 0, 'nothing is there at the start');
    await app.get('stream.focus()');
    await app.key('Home', { ctrl: true });
    await app.key('ArrowRight', { shift: true });
    await app.key('Enter');
    await app.fill('#r-name', 'Start');
    await app.key('Enter', { ctrl: true });
    await app.wait('allRules().length === 1 && !edit');
    assert.equal(await app.get('allRules()[0].content'), '0A 06');
    await app.get('setView(1)');
    await app.wait('scene.view === 1 && scene.n === 10');
    assert.match(await app.text('#lines'), /Start/);
    await app.key('z', { ctrl: true });
    await app.wait('allRules().length === 0');
    await app.key('y', { ctrl: true });
    await app.wait('allRules().length === 1');
  });

  scene('a comment is written, read in the translation, found again and kept', async (app, again) => {
    await prepare(app, 'output');
    await app.click(at(2));
    await app.key(';');
    assert.equal(await app.get('document.activeElement.id'), 'p-note');
    await app.type('adds <two>');
    // The click ends the comment and reaches the box, without the panel changing under the mouse
    await app.click('#p-mark');
    await app.wait('project.notes.length === 1 && project.notes[0].mark');
    await app.wait('document.querySelector("#output .remark")');
    assert.equal(await shown(app), 'go 6\nadd 02  // adds <two>\nend\n00 go 0\nadd 05\nend\n');
    assert.ok(await app.get(`document.querySelector('${at(2)}').classList.contains('kept')`));
    await app.click(at(8));
    await app.key('F2');
    assert.equal(await app.get('sel.a'), 2, 'back to the first bookmark after the last one');

    await app.key('k', { ctrl: true });
    await app.type('<two>');
    await app.wait('choices.length === 1');
    await app.key('Escape');
    await app.click('[data-act=places][data-what=all]');
    assert.match(await app.text('#places-list'), /2\s*★\s*adds <two>/);

    // In a field, Ctrl+Z would only undo what is typed there
    await app.click(at(0));
    await app.key('z', { ctrl: true });
    await app.wait('!project.notes[0].mark');
    await app.key('z', { ctrl: true });
    await app.wait('!document.querySelector("#output .remark")');
    await app.key('y', { ctrl: true });
    await app.wait('!!document.querySelector("#output .remark")');
    await app.ready();

    app = await again();
    await app.wait('!!document.querySelector("#output .remark")');
    assert.equal(await app.text('#output .remark'), '// adds <two>');
  });

  scene('a comment being typed is kept when choosing something else', async app => {
    await prepare(app, 'output');
    await app.click(at(0));
    await app.fill('#p-note', 'first');
    await app.click(at(4));
    await app.wait('project.notes.length === 1');
    assert.equal(await app.get('document.querySelector("#p-note").value'), '');
    await app.click(at(0));
    assert.equal(await app.get('document.querySelector("#p-note").value'), 'first');
    await app.fill('#p-note', ' ');
    await app.key('Enter', { ctrl: true });
    await app.wait('project.notes.length === 0');
  });

  scene('a comment being typed is kept when the window closes', async (app, again) => {
    await prepare(app, 'output');
    await app.click(at(0));
    await app.key(';');
    await app.type('not finished');
    app = await again();
    await app.wait('!!document.querySelector("#output .remark")');
    assert.equal(await app.text('#output .remark'), '// not finished');
  });

  scene('comments and bookmarks show on the symbols of every layer', async app => {
    await prepare(app);
    await app.get('goTo(3), setNote(3, { text: "inside" }), setNote(4, { mark: true })');
    await app.wait('document.querySelectorAll("#lines .noted").length === 1');
    assert.match(await app.text('#lines .noted'), /Add/);
    assert.equal(await app.get('document.querySelector("#lines .noted").title'), 'inside');
    assert.match(await app.text('#lines .kept'), /End/);
    await app.get('setView(0)');
    await app.wait('scene.view === 0 && !!document.querySelector("#lines .noted")');
    assert.equal(await app.text('#lines .noted'), '02 ');
    assert.equal(await app.text('#lines .kept'), 'FF ');
  });

  scene('comments stay with their file, not with its rules', async app => {
    await prepare(app);
    await app.get('setNote(2, { text: "mine" })');
    // The same rules for a file of another size say nothing about this one
    await app.rules({ ...RULES, size: 99, notes: [{ pos: 5, text: 'elsewhere' }] });
    assert.equal(await app.get('project.notes.map(x => x.text).join()'), 'mine');
    await app.rules({
      ...RULES,
      size: CODE.length,
      notes: [
        { pos: 5, text: 'theirs' },
        { pos: 2, text: 'lost' }
      ]
    });
    await app.wait('project.notes.length === 2');
    assert.equal(await app.get('project.notes.map(x => x.text).join()'), 'mine,theirs');
    assert.ok(!(await app.get('presetText("p", project, "bytes", "").includes("mine")')));
  });

  scene('links lead somewhere, and Back returns', async app => {
    await prepare(app, 'output');
    await app.click('#output [data-go="6"]');
    assert.equal(await app.get('sel.a'), 6);
    await app.wait('(document.querySelector("#refs")?.innerText || "").includes("go 6")');
    await app.key('ArrowLeft', { alt: true });
    await app.wait('sel.a !== 6');
  });

  scene('the translation is read with the arrow keys', async app => {
    await prepare(app, 'output');
    await app.get('document.querySelector("#output pre").focus()');
    const visited = [];
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
      await app.key(key);
      await app.ready();
      visited.push(await app.get('sel.a'));
    }
    assert.deepEqual(visited, [0, 2, 4, 2, 0, 0, 0]);
    assert.equal(await app.get('document.activeElement.tagName'), 'PRE');
    assert.equal(await app.get('document.querySelector("#output .now").dataset.at'), '0');
  });

  scene('the arrow keys go from one page of the translation to the next', async app => {
    await app.study('long.bin', Buffer.alloc(5000, 65));
    await app.click('[data-mode=output]');
    await app.wait('!!out');
    await app.get('goTo(1999), document.querySelector("#output pre").focus()');
    await app.key('ArrowRight');
    await app.wait('sel.a === 2000 && out.from === 2000');
    assert.equal(await app.get('document.activeElement.tagName'), 'PRE');
    await app.key('ArrowLeft');
    await app.wait('sel.a === 1999 && out.from === 0');
  });

  scene('every control has a name for screen readers', async app => {
    assert.deepEqual(await app.nameless(), [], 'home');
    await prepare(app, 'output');
    await app.get('setNote(2, { text: "a comment", mark: true }), goTo(2)');
    for (const [where, open] of [
      ['selection', ''],
      ['places', 'openPlaces()'],
      ['rule', 'openRule(1, 0)'],
      ['simple rule', 'openRule(1)'],
      ['tables', 'closeEditor(), openTable()'],
      ['pieces', 'openPiece()'],
      ['run', 'openRun(true), toggleStop()'],
      ['memory', 'openBench(true)'],
      ['palette', 'openPalette()'],
      ['name in a function', 'palette.close(), openLocal(0, "add")'],
      ['settings', 'document.querySelector("#local-dialog").close(), openSettings()'],
      ['presets', 'settings.close(), openPresets()']
    ]) {
      await app.get(`void (${open || 0})`);
      await app.ready();
      assert.deepEqual(await app.nameless(), [], where);
    }
  });

  scene('a text is named in one function only, then found again', async app => {
    await prepare(app, 'output');
    await app.wait('document.querySelector("#refs")?.innerText !== undefined || sel === null');
    await app.click(at(2));
    await app.wait('!!document.querySelector("[data-side=local]")');
    // The word "add" of the symbol at 2, chosen with the mouse
    await app.get(`(() => {
      const word = document.querySelector('${at(2)}').firstChild, r = document.createRange();
      r.setStart(word, 0);
      r.setEnd(word, 3);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      document.querySelector('#output pre').focus();
    })()`);
    await app.key('n');
    await app.wait('document.querySelector("#local-dialog").open');
    assert.equal(await app.get('document.querySelector("#local-text").value'), 'add');
    await app.type('increase');
    await app.key('Enter');
    await app.wait('!!document.querySelector("#output .local")');
    assert.equal(await shown(app), 'go 6\nincrease 02\nend\n00 go 0\nadd 05\nend\n');
    assert.match(await app.text('#locals'), /increase\s*add/);
    await app.get('document.activeElement.blur()');
    await app.key('z', { ctrl: true });
    await app.wait('!document.querySelector("#output .local")');
    await app.key('y', { ctrl: true });
    await app.wait('!!document.querySelector("#output .local")');
    await app.click('[data-mode=graph]');
    await app.wait('!!document.querySelector("#graph-world .local")');
  });

  scene('the arrow keys go through the graph, symbol by symbol, then block by block', async app => {
    // 0: if to 6; 2: add; 4: jump to 8; 6: add; 8: end
    await app.study('code.bin', Buffer.from([12, 6, 11, 2, 10, 8, 11, 7, 255]));
    const rules = structuredClone(RULES);
    rules.layers[0].rules[0].output = 'go {n :jump}\n';
    rules.layers[0].rules.push(rule('If', '0C n:(.)', 'if {n :if}\n'));
    await app.rules(rules);
    await app.get('setView(1)');
    await app.wait('scene.view === 1');
    await app.ready();
    await app.click('[data-mode=graph]');
    await app.wait('graph?.blocks?.length === 4');
    await app.get('sel = null, $("#graph-area").focus()');
    const seen = [];
    for (const key of ['Down', 'Down', 'Down', 'Down', 'Down', 'Up', 'Up', 'Up']) {
      await app.key('Arrow' + key);
      seen.push(await app.get('sel.a'));
      assert.equal(await app.get(`+$('#graph-world .now').dataset.at`), seen.at(-1));
    }
    assert.deepEqual(seen, [0, 2, 4, 8, 8, 6, 0, 0]);
    await app.get('select(2, 2)');
    const other = await app.get('graph.boxes[inBlock(6)].x > graph.boxes[inBlock(2)].x');
    await app.key(other ? 'ArrowRight' : 'ArrowLeft');
    assert.equal(await app.get('sel.a'), 6);
  });

  scene('the graph shows the function and its comments', async app => {
    await prepare(app);
    await app.get('setNote(2, { text: "seen in the graph" })');
    await app.click('[data-mode=graph]');
    await app.wait('!!document.querySelector("#graph-world .remark")');
    assert.match(await app.text('#graph-world .block'), /go 6\s+add 02\s+\/\/ seen in the graph\s+end/);
  });

  scene('a run follows the actions, forwards and backwards', async app => {
    await prepare(app, 'output');
    await app.click(at(0));
    await app.click('#run-open');
    await app.key('F10');
    await app.wait('!!running && !going');
    await app.key('F10');
    await app.wait('running.count === 1 && !going');
    await app.key('F10');
    await app.wait('running.count === 2 && !going');
    assert.match(await app.text('#run-cells'), /A\s+0x8/);
    await app.key('F10', { shift: true });
    await app.wait('running.count === 1 && !going');
    assert.match(await app.text('#run-cells'), /A\s+0x6/);
    assert.ok(await app.get(`document.querySelector('${at(2)}').classList.contains('run')`));
  });

  scene('a breakpoint has a condition, and a value is watched', async app => {
    await prepare(app, 'output');
    await app.click(at(2));
    await app.click('#run-open');
    await app.key('F9');
    await app.fill('#run-stops [data-only=when]', 'A == 7');
    await app.key('Enter');
    await app.click(at(0));
    await app.click('[data-run=start]');
    await app.wait('!!running && !going');
    await app.fill('#run-watch', 'A + 1');
    await app.key('Enter');
    await app.wait('running.watches.length === 1');
    // go to 6 with A = 6: the condition does not hold at 2, the run goes on to the end
    await app.key('F8');
    await app.wait('!going && running.halt?.why === "stop"');
    assert.match(await app.text('#run-watches'), /A \+ 1\s+0x9/);
    await app.fill('#run-stops [data-only=when]', 'A == 6');
    await app.click('[data-run=restart]');
    await app.wait('!going && running.count === 0');
    await app.key('F8');
    await app.wait('!going && running.at === 2 && !running.halt');
    // A badly written condition is refused, and the last good one stays
    await app.fill('#run-stops [data-only=when]', 'A ==');
    await app.key('Enter');
    await app.wait('!!document.querySelector("#run-stops [aria-invalid]")');
    assert.equal(await app.get('runner.only[2].when'), 'A == 6');
    await app.click('[data-unwatch]');
    await app.wait('running.watches.length === 0');
    await app.click('[data-unstop]');
    assert.equal(await app.get('runner.stops.length + Object.keys(runner.only).length'), 0);
  });

  scene('a watched place stops the run, and tells its history', async app => {
    await prepare(app, 'output');
    await app.click(at(0));
    await app.click('#run-open');
    await app.click('[data-run=start]');
    await app.wait('!!running && !going');
    await app.fill('#run-watch', 'A');
    await app.key('Enter');
    await app.wait('running.watches.length === 1');
    await app.get(`{
      const x = document.querySelector('#run-watches [data-guard]');
      x.value = 'write';
      x.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    await app.key('F8');
    await app.wait('!going && !!running.caught');
    assert.match(await app.text('#run-state'), /Step 1 writes A, at 0/);
    await app.click('#run-watches [data-history]');
    await app.wait('!!document.querySelector("#run-history")');
    assert.equal(await app.get('document.querySelectorAll("#run-history tr").length'), 1);
    await app.click('#run-history [data-return]');
    await app.wait('!going && running.count === 0');
    assert.match(await app.text('#run-watches'), /No step wrote it yet/);
    await app.click('[data-unwatch]');
    await app.wait('running.watches.length === 0');
    assert.equal(await app.get('Object.keys(runner.guards).length'), 0);
  });

  scene('unknown symbols are counted, gathered as examples, and read in several ways', async app => {
    await prepare(app);
    await app.click('#study-open');
    await app.wait('!!study.data');
    assert.match(await app.text('#side .stops'), /<Go>\s*2/);
    await app.click('#side .stops .see');
    await app.wait('!!study.near && hits?.starts.length > 0');
    // Two examples, then the pattern that fits both
    await app.click('[data-tab=common]');
    for (const [a, b] of [
      [0, 2],
      [6, 8]
    ]) {
      await app.get(`select(${a}, ${b})`);
      await app.click('#side [data-study=example]');
    }
    await app.wait('!!study.data?.found');
    assert.equal(await app.text('#study-pattern'), '<Go> <Add>');
    await app.click('[data-study=common-rule]');
    await app.wait('!!edit');
    assert.equal(await app.get('edit.draft.content'), '<Go> <Add>');
    await app.click('[data-side=cancel]');
    // Hypotheses about a character: the one that is kept changes the translation
    await app.wait('!edit && scene.view === 1');
    await app.get('select(0, 0), openStudy("readings")');
    await app.wait('!!study.data');
    await app.fill('#study-try', 'jump to {n}');
    await app.key('Enter');
    await app.wait('study.data?.rows.length === 2');
    assert.match(await app.text('.readings'), /jump to 06/);
    await app.click('[data-study=keep]');
    await app.wait('study.data?.rows.length === 2');
    assert.deepEqual(await app.get('[allRules()[0].output, allRules()[0].tries]'), ['jump to {n}', ['go {n :call}\n']]);
    await app.get('undo()');
    await app.wait('allRules()[0].output.startsWith("go")');
    await app.click('[data-study=close]');
    assert.equal(await app.get('study'), null);
  });

  scene('another version of a file is compared, and the work done on it is brought over', async app => {
    const old = Buffer.concat(Array.from({ length: 30 }, (_, i) => Buffer.from([10, i, 11, i + 40, 255]))),
      now = Buffer.concat([old.subarray(0, 50), Buffer.from([0, 0, 0]), old.subarray(50)]);
    await app.study('old.bin', old);
    await app.rules(RULES);
    await app.get('setPlace(20, "early"), setPlace(100, "late"), setNote(105, { text: "seen" })');
    await app.wait('project.notes.length === 1');
    await app.study('new.bin', now);
    await app.rules(RULES);
    assert.equal(await app.get('project.places.length'), 0);
    await app.get('setView(1)');
    await app.wait('scene.view === 1');
    await app.ready();
    await app.get('openStudy("rival")');
    await app.wait('rivals?.length === 1 && !!document.querySelector("#rival-project")');
    await app.get('openRivalProject(rivals[0].id)');
    await app.wait('!!study.data?.count');
    assert.deepEqual(await app.get('study.data.rows.map(x => [x.kind, x.p, x.e])'), [['added', 50, 53]]);
    await app.click('[data-rival=see]');
    await app.wait('!!study.near');
    await app.click('[data-rival=carry]');
    await app.wait('!!rival.carry');
    await app.click('[data-rival=bring]');
    assert.deepEqual(await app.get('project.places.map(x => [x.pos, x.name])'), [
      [20, 'early'],
      [103, 'late']
    ]);
    assert.deepEqual(await app.get('project.notes.map(x => [x.pos, x.text])'), [[108, 'seen']]);
    await app.get('undo()');
    assert.equal(await app.get('project.places.length + project.notes.length'), 0);
  });

  scene('the copies of a group are shown as a table', async app => {
    await app.study('items.bin', Buffer.from([12, 65, 0, 0, 3, 66, 0, 0, 200, 67, 0, 0]));
    await app.rules({
      layers: [
        { rules: [rule('Item', '.{4}', '', { group: true })] },
        {
          rules: [
            rule('Size', '^ s:(.)', '{s.le}', { inside: 'Item' }),
            rule('Kind', '[41-5A]', '{*.txt}', { inside: 'Item' })
          ]
        }
      ]
    });
    await app.get('setView(2)');
    await app.wait('scene.view === 2');
    await app.ready();
    await app.click('[data-mode=table]');
    await app.wait('!!sheet?.data');
    const cells = () =>
      app.get('[...document.querySelectorAll("#table tbody tr")].map(r => r.innerText.trim().split(/\\s+/))');
    assert.deepEqual(await cells(), [
      ['0', '12', 'A'],
      ['4', '3', 'B'],
      ['8', '200', 'C']
    ]);
    await app.click('#table [data-table=sort][data-i="0"]');
    assert.deepEqual(
      (await cells()).map(r => r[1]),
      ['3', '12', '200']
    );
    await app.fill('#table-q', 'c');
    assert.deepEqual(await cells(), [['8', '200', 'C']]);
    // A cell selects its symbols, and a position leads to them
    await app.click('#table td[data-a="9"]');
    assert.deepEqual(await app.get('range()'), { a: 9, b: 10 });
    await app.click('#table [data-table=go]');
    assert.equal(await app.get('mode'), 'symbols');
  });

  scene('what no rule reads yet is listed, the longest first', async app => {
    // 40 varied bytes, a marked pair, 9 bytes, then filling
    const start = Array.from({ length: 40 }, (_, i) => i + 60);
    await app.study('left.bin', Buffer.from([...start, 10, 1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 10, 2, 0, 0, 0, 0]));
    await app.rules({ layers: [{ rules: [rule('Go', '0A .', 'go')] }] });
    await app.get('setView(1)');
    await app.wait('scene.view === 1');
    await app.ready();
    await app.get('openStudy("unread")');
    await app.wait('!!study.data?.rows');
    assert.deepEqual(await app.get('[study.data.rows.map(r => [r.a, r.b]), study.data.alone, study.data.unread]'), [
      [
        [0, 40],
        [42, 51]
      ],
      1,
      53
    ]);
    await app.click('[data-unread="42"]');
    assert.deepEqual(await app.get('range()'), { a: 42, b: 51 });
  });

  for (const lang of ['en', 'fr'])
    scene(
      `the first lesson can be followed to its end, doing only what it says (${lang})`,
      async app => {
        const say = text => app.get(`tr(${JSON.stringify(text)})`);
        const press = async text =>
          app.get(
            `[...document.querySelectorAll('#side button')].find(b => b.textContent === tr(${JSON.stringify(text)})).click()`
          );
        const step = async n => {
          await app.wait(`lesson?.step === ${n - 1} && lesson.done`);
          if (n < 6) await app.click('#lesson [data-lesson=next]');
        };
        await app.get('showHome()');
        await app.wait('!$("#home").hidden');
        await app.click('[data-home=lesson]');
        await app.wait('$("#home").hidden && scene?.view === 0 && lesson?.step === 0');
        assert.match(await app.text('#lesson'), lang === 'fr' ? /Étape 1 sur 6/ : /Step 1 of 6/);
        assert.equal(await app.get('lesson.done'), false);
        await app.get('select(0, 3)');
        await step(1);
        await app.click('[data-side=mark]');
        await app.fill('#r-name', await say('Signature'));
        await app.click('[data-side=save]');
        await step(2);
        await app.get('select(5, 12)');
        await app.click('[data-side=group]');
        await app.fill('#r-name', await say('Item'));
        await press('Advanced rule');
        await app.fill('#r-content', '23 .{7}');
        await app.click('[data-side=save]');
        await step(3);
        await app.ready();
        await app.get('select(6, 6)');
        await press('Split a group into fields');
        await app.fill('#d-text', await app.text('#lesson .lines'));
        await app.click('[data-side=fields-save]');
        await step(4);
        await app.click('[data-mode=table]');
        await step(5);
        assert.match(await app.text('#table'), lang === 'fr' ? /250\s+pain/ : /250\s+bread/);
        await step(6);
        await app.click('#lesson [data-lesson=end]');
        assert.equal(await app.get('$("#lesson").hidden'), true);
      },
      { lang }
    );

  scene('a preset is kept, then compared with the project', async app => {
    await prepare(app);
    await app.get('openPresets()');
    await app.fill('#preset-name', 'Mine');
    await app.click('#presets-save button');
    await app.wait('presets.length === 1');
    await app.click('[data-preset=compare]');
    await app.wait('document.querySelector("#compare").open');
    assert.equal(await app.get('document.querySelectorAll("#compare [data-item]").length'), 0);
  });

  for (const lang of ['en', 'fr'])
    scene(
      `nothing overflows, in light and dark, wide and narrow (${lang})`,
      async app => {
        await prepare(app, 'output');
        await app.get('setNote(2, { text: "word ".repeat(60), mark: true }), goTo(2)');
        for (const [width, height] of [
          [1500, 950],
          [900, 560]
        ])
          for (const theme of ['light', 'dark']) {
            await app.size(width, height);
            await app.get(`setTheme('${theme}')`);
            for (const show of [
              'renderInspector()',
              'openPlaces()',
              'openBench(true)',
              'openRun(true)',
              'openLesson(3)',
              'openSettings()'
            ]) {
              await app.get(show);
              const wide =
                await app.get(`[document.documentElement, ...document.querySelectorAll('#layers, #side, #bench, #run, #lesson, dialog')]
                .filter(e => e.checkVisibility({ visibilityProperty: true }) && e.scrollWidth > e.clientWidth + 1 && e.clientWidth).map(e => e.id || e.tagName).join()`);
              assert.equal(wide, '', `${show} ${width} ${theme}`);
            }
            await app.get('document.querySelector("#settings").close(), openRun(false), placesView = null');
          }
        assert.equal(await app.text('[data-mode=output]'), lang === 'fr' ? 'Traduction' : 'Translation');
      },
      { lang }
    );
});
