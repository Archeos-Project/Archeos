const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/forms.js');
const E = require('../src/engine.js');

const form = more => ({ ...F.EMPTY, ...more });
const made = (more, rule = { name: 'X' }) => {
  const r = F.toRule(form(more), rule);
  assert.deepEqual(r.errors, {});
  return r.fields;
};

test('a form produces an advanced rule', () => {
  const f = made({ where: 'after', whereName: 'Magic', size: '2', show: 'hex' }, { name: 'Machine' });
  assert.deepEqual([f.before, f.content, f.output], ['<Magic>', '.{2}', 'Machine : {*.le :hex}']);
  assert.equal(made({ where: 'pos', pos: '0x3c', size: '4' }).content, '@3C .{4}');
  assert.equal(made({ where: 'pos', pos: '14', size: '1' }, { name: 'X', inside: 'G' }).content, '@+14 .');
  assert.equal(made({ where: 'value', whereName: 'Off', offset: '-4', size: '0x18' }).content, '@{<Off> - 4} .{24}');
  assert.equal(made({ what: 'valueSize', sizeName: '+N', factor: '40', add: '2' }).content, '.{<+N> * 40 + 2}');
  assert.deepEqual(
    [made({ where: 'start', what: 'until', until: 'PE' })].map(r => [r.content, r.after]),
    [['^ .+?', '<PE>']]
  );
  assert.equal(made({ where: 'start', what: 'content', content: '4D|5A' }).content, '^ (4D|5A)');
  assert.equal(made({ what: 'run', low: '20', high: '7E', least: '5' }).content, '[20-7E]{5,}');
  assert.equal(
    made({ size: '4', show: 'table', table: 'T', label: false, big: true, signed: true }).output,
    '{T[*.sbe]}'
  );
});

test('what is missing is reported field by field', () => {
  const e = more => Object.keys(F.toRule(form(more), { name: 'X' }).errors);
  assert.deepEqual(e({ where: 'after' }), ['whereName', 'size']);
  assert.deepEqual(e({ where: 'pos', pos: 'zz', size: '0' }), ['pos', 'size']);
  assert.deepEqual(e({ what: 'run', least: 'a' }), ['low', 'high', 'least']);
});

test('every simple rule can be found again from its advanced rule', () => {
  const wheres = [
    { where: 'any' },
    { where: 'start' },
    { where: 'after', whereName: 'A', skip: '3' },
    { where: 'after', whereName: 'A-b.c' },
    { where: 'pos', pos: '3C' },
    { where: 'value', whereName: '+A', offset: '-2' }
  ];
  const whats = [
    { size: '1' },
    { size: '24' },
    { what: 'valueSize', sizeName: 'N', factor: '40', add: '-2' },
    { what: 'until', until: 'B' },
    { what: 'untilContent', content: '00 00' },
    { what: 'end' },
    { what: 'content', content: '"ab" 4D' },
    { what: 'run', low: '"a"', high: '"z"', least: '3' }
  ];
  const shows = [
    {},
    { show: 'number', signed: true },
    { show: 'hex', big: true },
    { show: 'date' },
    { show: 'text' },
    { show: 'bytes', label: false },
    { show: 'inner' },
    { show: 'table', table: 'T' }
  ];
  const doc = E.makeDoc(new Uint8Array(9), 'bytes'),
    known = new Set(['A', 'A-b.c', 'N', 'B']),
    tables = new Map([['T', E.parseTable('')]]);
  for (const inside of ['', 'G'])
    for (const a of wheres)
      for (const b of whats)
        for (const c of shows) {
          const rule = { name: 'X', inside },
            f = form({ ...a, ...b, ...c }),
            { fields, errors } = F.toRule(f, rule);
          assert.deepEqual(errors, {});
          assert.deepEqual(F.fromRule({ ...rule, ...fields }), f);
          E.compileRule({ ...rule, ...fields }, E.baseLayer(doc), doc, known, new Set(['G']), tables);
        }
  for (const content of ['4D|5A', 'n:(.) .{n}', '.{n}', '@{<A> * 2} .', '<A>+'])
    assert.equal(F.fromRule({ name: 'X', content }), null);
  assert.equal(F.fromRule({ name: 'X', content: '.', output: '{* + 1}' }), null);
});

test('splitting into fields', () => {
  const r = F.parseFields('Magic 4\n\n Machine 2 T\nDate 0x4 date\nData Size*2 bytes\nD 1 signed', ['T']);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.fields.map(f => [f.name, f.form.size, f.form.show]),
    [
      ['Magic', '4', 'name'],
      ['Machine', '2', 'table'],
      ['Date', '4', 'date'],
      ['Data', '', 'bytes'],
      ['D', '1', 'number']
    ]
  );
  assert.equal(r.size, null);
  assert.equal(F.parseFields('A 4\nB 2').size, 6);
  assert.deepEqual(
    F.parseFields('A 4\nA 2\nB\nC 0\nD 2 oops\nE+ 2').errors.map(e => e.line),
    [2, 3, 4, 5, 6]
  );
});

test('completion', () => {
  const ctx = {
    names: [{ name: 'Machine' }, { name: 'Magic' }, { name: 'HeaderPE', group: true }],
    captures: ['most'],
    tables: ['Mode']
  };
  const at = (field, s) => {
    const c = s.indexOf('|'),
      t = s.slice(0, c) + s.slice(c + 1),
      r = F.complete(field, t, c, ctx);
    return r && r.items.map(i => t.slice(0, r.from) + i.insert + t.slice(r.to));
  };
  assert.deepEqual(at('before', '<Ma|'), ['<Machine>', '<Magic>']);
  assert.deepEqual(at('before', '<Mac|> 00'), ['<Machine> 00']);
  assert.deepEqual(at('content', '.{<head|}'), ['.{<HeaderPE>}']);
  assert.deepEqual(at('content', '.{<+Magi|}'), ['.{<+Magic>}']);
  assert.deepEqual(at('content', '4|'), null);
  assert.deepEqual(at('content', 'DE|'), null);
  assert.deepEqual(at('content', 'Mach|'), ['<Machine>']);
  assert.deepEqual(at('content', '"<Ma|"'), null);
  assert.deepEqual(at('condition', 'mo|'), ['most']);
  assert.deepEqual(at('condition', '<Magic>.po|'), ['<Magic>.pos']);
  assert.deepEqual(at('condition', '<Magic> <Ma|'), null);
  assert.deepEqual(at('output', 'Ma|'), null);
  assert.deepEqual(at('output', '{Mo|'), ['{most', '{Mode[']);
  assert.deepEqual(at('output', '"{Magi|'), ['"{<Magic>']);
  assert.deepEqual(at('output', '{most.he|}'), ['{most.hex}']);
});

const rule = (name, content, more = {}) => ({
  id: name,
  name,
  content,
  before: '',
  after: '',
  condition: '',
  output: '',
  inside: '',
  ...more
});
const renamed = (rules, i, to, ordered = true) => {
  const project = { layers: [{ ordered, rules }] },
    from = rules[i].name;
  rules[i].name = to;
  return F.renameRule(project, rules[i], from);
};

test('renaming a rule updates all those that use it', () => {
  const R = [
    rule('G', '^ .{9}', { group: true }),
    rule('a', '.', { inside: 'G' }),
    rule('b', '"<a>" .{<a> * 2} <a="x">', {
      before: '<a>',
      after: '<a> | <G>',
      condition: '<+a> == 2 && <a> < 3',
      output: 'a : {<a> + 1} <a>',
      inside: 'G',
      form: form({ where: 'after', whereName: 'a', sizeName: '+a', until: 'a', content: '<a> 00' })
    })
  ];
  assert.deepEqual(renamed(R, 1, 'n'), []);
  const b = R[2];
  assert.deepEqual(
    [b.content, b.before, b.after, b.condition, b.output],
    ['"<a>" .{<n> * 2} <n="x">', '<n>', '<n> | <G>', '<+n> == 2 && <n> < 3', 'a : {<n> + 1} <a>']
  );
  assert.deepEqual([b.form.whereName, b.form.sizeName, b.form.until, b.form.content], ['n', '+n', 'n', '<n> 00']);
  assert.deepEqual(renamed(R, 0, 'H'), []);
  assert.deepEqual([R[1].inside, b.inside, b.after], ['H', 'H', '<n> | <H>']);
});

test('with a duplicate name, only the references to the renamed rule change', () => {
  const list = () => [
    rule('Head', '^ .', { group: true }),
    rule('flag', '.', { inside: 'Head' }),
    rule('next', '.', { before: '<flag>', inside: 'Head' }),
    rule('Sect', '.', { group: true }),
    rule('flag', '.', { inside: 'Sect' }),
    rule('last', '.', { before: '<flag>', inside: 'Sect' }),
    rule('Code', '.', { group: true, inside: 'Sect', each: true, condition: '(<+flag> & 0x20) != 0' }),
    rule('most', '.', { inside: 'Code', condition: '<+flag> > 1' }),
    rule('vague', '.', { condition: '<flag> == 1' })
  ];
  let R = list();
  assert.deepEqual(renamed(R, 4, 'fresh'), ['vague']);
  assert.deepEqual(
    [R[2].before, R[5].before, R[6].condition, R[7].condition, R[8].condition],
    ['<flag>', '<fresh>', '(<+fresh> & 0x20) != 0', '<+fresh> > 1', '<flag> == 1']
  );
  R = list();
  assert.deepEqual(renamed(R, 1, 'fresh'), ['vague']);
  assert.deepEqual([R[2].before, R[5].before, R[6].condition], ['<fresh>', '<flag>', '(<+flag> & 0x20) != 0']);
  // A rule that is turned off creates nothing: it does not make the name ambiguous
  R = list();
  R[1].off = true;
  assert.deepEqual(renamed(R, 4, 'fresh'), []);
  assert.equal(R[8].condition, '<fresh> == 1');
});

test('renaming a rule or a piece also applies in reusable pieces', () => {
  const r = { id: 'a', name: 'New', content: '01', inside: '' },
    u = { id: 'b', name: 'U', content: '#P "#P" #PQ', output: '#P {#P} {#PQ}', inside: '', form: null };
  const project = {
    layers: [
      { ordered: true, rules: [r] },
      { chain: true, resume: '<Old>', rules: [u] }
    ],
    pieces: [{ name: 'P', text: '<Old> .' }]
  };
  assert.deepEqual(F.renameRule(project, r, 'Old'), []);
  assert.equal(project.pieces[0].text, '<New> .');
  assert.equal(project.layers[1].resume, '<New>');
  assert.ok(F.usesPiece(u, 'P') && !F.usesPiece(u, 'Z'));
  F.renamePieceIn(u, 'P', 'K');
  assert.equal(u.content, '#K "#P" #PQ');
  assert.equal(u.output, '#K {#K} {#PQ}');
  const ctx = { names: [], captures: [], tables: [], pieces: [{ name: 'MEM', hint: '' }] };
  assert.equal(F.complete('output', 'MOV #M', 6, ctx).items[0].insert, '#MEM');
  assert.equal(F.complete('content', '8B #', 4, ctx).items[0].insert, '#MEM');
});

test('renaming a group follows the reading limited to that group', () => {
  const g = { id: 'g', name: 'Code', group: true, content: '01', before: '', after: '' };
  const project = {
    layers: [
      { ordered: true, rules: [g] },
      { chain: true, inside: 'Zone', rules: [] }
    ],
    pieces: []
  };
  assert.deepEqual(F.renameRule(project, g, 'Zone'), []);
  assert.equal(project.layers[1].inside, 'Code');
  project.layers[0].rules.push({ ...g, id: 'h' });
  g.name = 'Other';
  assert.equal(F.renameRule(project, g, 'Code').length, 1);
  assert.equal(project.layers[1].inside, 'Code');
});

test('a simple rule can display a clickable position', () => {
  const r = { name: 'Address' },
    { fields } = F.toRule({ ...F.EMPTY, size: '4', show: 'place', label: false }, r);
  assert.equal(fields.output, '{*.le :place}');
  assert.equal(F.fromRule({ ...r, ...fields }).show, 'place');
});

test('renaming a rule also changes what is done before a run', () => {
  const rule = { id: 'a', name: 'Size', content: '.' },
    project = {
      layers: [{ rules: [rule, { id: 'b', name: 'Place', content: '.' }] }],
      run: { setup: 'Old = 1\neach Old : A = {<+Old>} ; Old = 2\nchaque Place : load {<Old>}, {n}, 0' }
    };
  assert.deepEqual(F.renameRule(project, rule, 'Old'), []);
  assert.equal(project.run.setup, 'Old = 1\neach Size : A = {<+Size>} ; Old = 2\nchaque Place : load {<Size>}, {n}, 0');
});
