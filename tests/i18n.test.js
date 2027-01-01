const test = require('node:test'),
  assert = require('node:assert'),
  fs = require('fs'),
  path = require('path');
const { parse } = require('espree');
const I18n = require('../src/i18n.js'),
  E = require('../src/engine.js'),
  F = require('../src/forms.js'),
  Bench = require('../src/memory.js');
const texts = require('../scripts/texts.js');
const root = path.join(__dirname, '..'),
  page = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
const marks = s => (s.match(/\{\d+\}/g) || []).sort();
const inFrench = fn => {
  I18n.set('fr');
  try {
    return fn();
  } finally {
    I18n.set(I18n.SOURCE);
  }
};

for (const lang of Object.keys(I18n.LANGUAGES).filter(l => l !== I18n.SOURCE)) {
  const { text } = require(`../src/locales/${lang}.js`),
    found = texts();
  test(`${lang}: each text is translated, with the same values`, () => {
    assert.deepEqual(
      [...found.keys()].filter(s => !Object.hasOwn(text, s)),
      []
    );
    for (const [k, v] of Object.entries(text)) assert.deepEqual(marks(v), marks(k), k);
  });
  test(`${lang}: no translation is unused`, () =>
    assert.deepEqual(
      Object.keys(text).filter(k => !found.has(k)),
      []
    ));
  test(`${lang}: the page loads its texts`, () => assert.match(page, new RegExp(`locales/${lang}\\.js`)));
}

test('the code is written in English: comments, texts and names of tests', () => {
  // Common French words that are neither English words nor words of the rule syntax
  const french =
    /(?<![\p{L}\d_])(les|des|une|est|sont|dans|pour|avec|sur|qui|que|cette|ces|mais|donc|aucune?|règles?|couches?)(?![\p{L}\d_])/iu;
  const files = ['src', 'src/page', 'desktop', 'scripts', 'tests', 'tests/ui'].flatMap(d =>
    fs
      .readdirSync(path.join(root, d))
      .filter(f => f.endsWith('.js') && f !== 'i18n.test.js')
      .map(f => d + '/' + f)
  );
  const bad = [],
    check = (s, where) => {
      const m = french.exec(s);
      if (m) bad.push(`${where}: ${m[0]}`);
    };
  for (const f of files) {
    const { comments, tokens } = parse(fs.readFileSync(path.join(root, f), 'utf8'), {
      ecmaVersion: 'latest',
      comment: true,
      tokens: true,
      loc: true
    });
    for (const c of comments) check(c.value, `${f}:${c.loc.start.line}`);
    for (const t of tokens)
      if (t.type === 'String' || t.type === 'Template') check(t.value, `${f}:${t.loc.start.line}`);
  }
  check(page, 'src/index.html');
  check(fs.readFileSync(path.join(root, 'src/style.css'), 'utf8'), 'src/style.css');
  assert.deepEqual(bad, []);
});

test('values, plurals and falling back on English', () => {
  assert.equal(I18n.plural(0, 'rule'), '0 rules');
  assert.equal(I18n.plural(1, 'rule'), '1 rule');
  assert.equal(I18n.plural(1200, 'rule'), '1,200 rules');
  assert.equal(I18n.pick(['de-DE', 'fr-CH']), 'fr');
  assert.equal(I18n.pick(['de']), 'en');
  assert.equal(I18n.t('Layer {0}', 3), 'Layer 3');
  inFrench(() => {
    assert.equal(I18n.plural(0, 'rule'), '0 r\u00e8gle');
    assert.equal(I18n.plural(2, 'rule'), '2 r\u00e8gles');
    assert.equal(I18n.t('Layer {0}', 3), 'Couche 3');
    assert.equal(I18n.t('An unknown text {0}', '{1}'), 'An unknown text {1}');
  });
});

test('the syntax can be written in both languages, with the same result', async () => {
  const doc = E.makeDoc(Uint8Array.from([5, 0, 0, 65, 66, 0, 9]), 'bytes'),
    tables = new Map([['T', E.parseTable('1 = a\n4 = c')]]);
  const say = async (output, condition = '') => {
    const base = E.baseLayer(doc),
      rule = E.compileRule(
        { id: 'a', name: 'A', content: '^ n:(.)', before: '', after: '', output, condition },
        base,
        doc,
        new Set(),
        new Set(),
        tables
      );
    return E.translate(doc, await E.runLayer(base, [rule], {}), 0, 1);
  };
  for (const [fr, en, out] of [
    ['{lire(*.fin + 2, 2) :hex}', '{read(*.end + 2, 2) :hex}', '4241'],
    ['{lire_be(*.fin + 2, 2) :hex}', '{read_be(*.end + 2, 2) :hex}', '4142'],
    ['{T[n] :drapeaux}', '{T[n] :flags}', 'a, c'],
    ['{n - 9 :signe}', '{n - 9 :sign}', ' - 4'],
    ['{3 :texte}', '{3 :text}', 'AB'],
    ['{n.fin}', '{n.end}', '1']
  ]) {
    assert.equal(await say(fr), out, fr);
    assert.equal(await say(en), out, en);
  }
  assert.equal(await say('yes', 'lire(0, 1) == 5'), await say('yes', 'read(0, 1) == 5'));
  assert.equal(await say('yes', 'lire(0, 1) == 5'), 'yes');
});

test('links, memory and fields accept both languages', () => {
  for (const [en, fr] of [
    ['push 5', 'poser 5'],
    ['pop A', 'reprendre A'],
    ['reserve 8', 'r\u00e9server 8'],
    ['free 8', 'liberer 8']
  ])
    assert.ok(Bench.acts(en) && Bench.acts(fr), fr);
  const link = word => F.fromRule({ name: 'X', content: '.{4}', output: `{*.le :${word}}` }).link;
  for (const [en, fr] of [
    ['place', 'lieu'],
    ['function', 'fonction'],
    ['call', 'appel'],
    ['jump', 'saut'],
    ['if', 'si']
  ])
    assert.equal(link(fr), link(en), fr);
  const show = s => F.parseFields('A 2 ' + s).fields[0].form;
  for (const [en, fr] of [
    ['number', 'nombre'],
    ['hex', 'hexa'],
    ['text', 'texte'],
    ['bytes', 'octets'],
    ['name', 'nom'],
    ['signed', 'sign\u00e9'],
    ['big', 'gros']
  ])
    assert.deepEqual(show(fr), show(en), fr);
  assert.match(F.shows(), /number/);
  inFrench(() => assert.match(F.shows(), /nombre/));
});

test('completion suggests the words of the chosen language', () => {
  const ctx = { names: [{ name: 'N' }], captures: ['x'], tables: [] };
  const at = (field, s) => F.complete(field, s, s.length, ctx).items.map(i => i.insert);
  assert.deepEqual(
    [at('condition', '<N>.en'), at('condition', 'rea'), at('output', '{x.he')],
    [['end'], ['read(', 'read_be('], ['hex']]
  );
  inFrench(() =>
    assert.deepEqual(
      [at('condition', '<N>.fi'), at('condition', 'lir'), at('output', '{x.he')],
      [['fin'], ['lire(', 'lire_be('], ['hex']]
    )
  );
});
