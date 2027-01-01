const test = require('node:test'),
  assert = require('node:assert'),
  fs = require('fs'),
  path = require('path'),
  { parse } = require('espree');
const { FILES } = require('../desktop/files.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the displayed version is that of the project', () => {
  assert.equal(/const VERSION = '([^']+)'/.exec(read('src/app.js'))[1], JSON.parse(read('package.json')).version);
});

test('the page only asks for files that are served, and none is missing', () => {
  const html = read('src/index.html');
  const asked = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m => m[1]);
  for (const f of asked) assert.ok(FILES.has(f), f);
  assert.deepEqual(
    // Those of the calculation thread are loaded by the thread itself
    [...FILES].filter(
      f => !['index.html', 'session.js', 'graph.js', 'run.js', 'study.js', 'align.js'].includes(f) && !asked.includes(f)
    ),
    []
  );
});

test('the files of the page share their names without conflict, and each name is used', () => {
  const files = ['app.js', ...fs.readdirSync(path.join(__dirname, '../src/page')).map(f => 'page/' + f)],
    owner = new Map(),
    uses = new Map();
  for (const f of files) {
    const { body, tokens } = parse(read('src/' + f), { ecmaVersion: 'latest', tokens: true });
    for (const n of body)
      for (const d of n.type === 'VariableDeclaration' ? n.declarations : [n]) {
        if (!d.id || !d.id.name) continue;
        assert.ok(!owner.has(d.id.name), `${d.id.name} is in ${owner.get(d.id.name)} and in ${f}`);
        owner.set(d.id.name, f);
      }
    for (const t of tokens)
      if (t.type === 'Identifier' || t.type === 'Template')
        for (const w of t.value.match(/[$\w]+/g) || []) uses.set(w, (uses.get(w) || 0) + 1);
  }
  assert.deepEqual(
    [...owner].filter(([name]) => uses.get(name) < 2),
    []
  );
});

test('the complete preset is the same in both languages', () => {
  // Without the names, the bytes, numbers and signs remain: they must be the same
  const bare = s =>
    (s || '').replace(/[\p{L}_][\p{L}\p{N}_]*/gu, w => (/^([0-9A-F]{2}|x[01x]+|x[0-9A-F]+)$/.test(w) ? w : 'n'));
  const [fr, en] = ['executable-windows-x64-complet', 'windows-x64-executable-complete'].map(f =>
    JSON.parse(read(`presets/${f}.archeos.json`))
  );
  // The reason a stop gives is a sentence: only its place counts
  const told = (r, k) => (k === 'action' ? (r[k] || '').replace(/"[^"]*"/g, '""') : r[k]);
  const rules = p =>
    p.layers
      .flatMap(l => l.rules)
      .map(r => ({
        ...Object.fromEntries(
          ['content', 'before', 'after', 'condition', 'place', 'action'].map(k => [k, bare(told(r, k))])
        ),
        noted: !!r.note,
        inside: !!r.inside,
        calculations: (r.output.match(/\{[^{}]*\}/g) || []).map(bare),
        flags: ['beforeNot', 'afterNot', 'breakAfter', 'pageAfter', 'ends', 'group', 'each', 'off'].map(k => !!r[k])
      }));
  assert.deepEqual(rules(en), rules(fr));
  assert.deepEqual(
    en.pieces.map(x => bare(x.text)),
    fr.pieces.map(x => bare(x.text))
  );
  // Each rule has its tags, and each tag has a single translation
  const tags = p => p.layers.flatMap(l => l.rules).map(r => r.tags),
    pairs = new Set(),
    words = [tags(fr), tags(en)];
  words[0].forEach((list, i) => {
    assert.ok(list.length);
    assert.equal(words[1][i].length, list.length);
    list.forEach((t, j) => pairs.add(t + '=' + words[1][i][j]));
  });
  for (const w of words) assert.equal(new Set(w.flat()).size, pairs.size);
  const keys = p => p.tables.map(t => t.text.split('\n').map(l => l.split('=')[0].trim()));
  assert.deepEqual(keys(en), keys(fr));
  const setup = p => ({ ...p.run, setup: p.run.setup.split('\n').map(l => (l.startsWith('//') ? '//' : bare(l))) });
  assert.deepEqual(setup(en), setup(fr));
});

test('the presets provided compile without errors', () => {
  const E = require('../src/engine.js');
  for (const f of fs.readdirSync(path.join(__dirname, '../presets')).filter(f => f.endsWith('.json'))) {
    const p = JSON.parse(read('presets/' + f));
    assert.equal(p.format, 'archeos-1', f);
    const pieces = new Map((p.pieces || []).map(x => [x.name, x.text])),
      tables = new Map((p.tables || []).map(x => [x.name, E.parseTable(x.text)]));
    const doc = E.makeDoc(new Uint8Array(16), 'bytes'),
      base = E.baseLayer(doc),
      all = p.layers.flatMap(l => l.rules);
    const chars = new Set(all.filter(r => !r.group).map(r => r.name)),
      groups = new Set(all.filter(r => r.group).map(r => r.name));
    for (const r of all)
      assert.doesNotThrow(
        () => E.compileRule(E.expandRule(r, pieces), base, doc, chars, groups, tables),
        `${f}: ${r.name}`
      );
  }
});
