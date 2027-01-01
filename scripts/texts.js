// All the texts to translate, collected from the code: arguments of t('…') and plural(n, '…', '…'), and texts of index.html
// npm run texts -- fr: those missing from a language, ready to be filled in
const fs = require('fs'),
  path = require('path'),
  { parse } = require('espree');
const root = path.join(__dirname, '..');
// Constants translated when they are displayed
const LATER = new Set(['FIELDS', 'COSTLY_MESSAGE']);

function texts() {
  const found = new Map(),
    add = (s, where) => {
      if (!found.has(s)) found.set(s, where);
    };
  const strings = (n, out = []) => {
    if (n.type === 'Literal' && typeof n.value === 'string') out.push(n.value);
    else if (n.type === 'ConditionalExpression') {
      strings(n.consequent, out);
      strings(n.alternate, out);
    } else if (n.type === 'LogicalExpression') {
      strings(n.left, out);
      strings(n.right, out);
    }
    return out;
  };
  for (const f of [
    'app.js',
    ...fs.readdirSync(path.join(root, 'src/page')).map(f => 'page/' + f),
    'engine.js',
    'session.js',
    'forms.js',
    'compare.js',
    'memory.js',
    'run.js',
    'arrows.js',
    'storage.js',
    '../desktop/main.js',
    '../desktop/store.js'
  ]) {
    const at = path.join(root, 'src', f);
    const walk = n => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n.type !== 'string') return;
      const where = f + ':' + n.loc.start.line;
      if (n.type === 'CallExpression' && n.callee.name === 'tr') strings(n.arguments[0]).forEach(s => add(s, where));
      if (n.type === 'CallExpression' && n.callee.name === 'plural') {
        const one = strings(n.arguments[1]),
          many = n.arguments[2] ? strings(n.arguments[2]) : one.map(s => s + 's');
        [...one, ...many].forEach(s => add(s, where));
      }
      if (n.type === 'VariableDeclarator' && LATER.has(n.id.name)) {
        if (n.init.type === 'Literal') add(n.init.value, where);
        else n.init.elements.forEach(e => add(e.elements[1].value, where));
      }
      for (const k in n) if (k !== 'loc' && n[k] && typeof n[k] === 'object') walk(n[k]);
    };
    walk(parse(fs.readFileSync(at, 'utf8'), { ecmaVersion: 'latest', loc: true }).body);
  }
  const plain = s =>
    s
      .trim()
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  const html = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8').replace(/[^]*<body>/, '');
  for (const m of html
    .replace(/<script[^]*?<\/script>/g, '')
    .matchAll(/(?:title|placeholder|aria-label)="([^"]+)"|>([^<>]+)(?=<)/g)) {
    const s = plain(m[1] || m[2]);
    if (/[a-z]{2,}/i.test(s)) add(s, 'index.html');
  }
  return found;
}
module.exports = texts;

if (require.main === module) {
  const lang = process.argv[2] || 'fr',
    have = require(`../src/locales/${lang}.js`).text;
  const missing = [...texts()].filter(([s]) => !Object.hasOwn(have, s));
  for (const [s, where] of missing) console.log(`    ${JSON.stringify(s)}: '', // ${where}`);
  console.error(missing.length ? `${missing.length} texts to translate.` : 'Everything is translated.');
}
