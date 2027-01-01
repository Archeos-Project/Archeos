// npm run bench -- file rules.archeos.json: time taken by each action, on a real file and real rules.
// Nothing is modified: the file and the rules are only read.
const fs = require('fs'),
  os = require('os'),
  { Session } = require('../src/session.js'),
  spawn = require('../tests/helper.js');
const [file, rules] = process.argv.slice(2);
if (!file || !rules) {
  console.error('Usage: npm run bench -- file rules.archeos.json');
  process.exit(1);
}
const read = () => JSON.parse(fs.readFileSync(rules, 'utf8')),
  project = read();
let id = 0;
for (const l of project.layers) for (const r of l.rules) r.id = 'r' + id++;
const copy = () => JSON.parse(JSON.stringify(project)),
  view = project.layers.length,
  last = p => p.layers[view - 1].rules;
let began = 0,
  marks = [];
const session = new Session(
  m => {
    if (m.type !== 'busy' && !(m.type === 'links' && m.p < 1)) marks.push([m.type, performance.now() - began]);
  },
  { spawn, helpers: Math.min(8, os.cpus().length >> 1) }
);
const NAMES = {
  scene: 'drawing',
  told: 'new text',
  info: 'counts',
  core: 'core',
  masks: 'masked rules',
  links: 'links'
};
async function go(label, p) {
  marks = [];
  began = performance.now();
  session.state({
    seq: 1,
    file: 1,
    project: p,
    view,
    cols: 80,
    coreHeight: 600,
    top: Math.floor(size / 2),
    edit: null
  });
  while (session.running) await new Promise(r => setTimeout(r, 1));
  console.log(
    label.padEnd(34) + marks.map(([t, ms]) => (NAMES[t] || t) + ' ' + ms.toFixed(ms < 10 ? 1 : 0)).join(', ') + ' (ms)'
  );
}
const bytes = new Uint8Array(fs.readFileSync(file)),
  size = bytes.length;
(async () => {
  console.log(`${size.toLocaleString('en-US')} bytes, ${id} rules, ${os.cpus()[0].model.trim()}`);
  session.open({ id: 1, bytes, mode: 'bytes' });
  await go('Opening', project);
  await go('Nothing changed', copy());
  const counts = session.layers[view].counts,
    used = counts.indexOf(Math.max(...counts)),
    text = copy();
  last(text)[used].output = 'test';
  await go('Translation of ' + last(project)[used].name, text);
  const some = counts
      .map((n, i) => [n, i])
      .filter(x => x[0])
      .sort((a, b) => a[0] - b[0]),
    rare = some[some.length >> 1][1],
    less = copy();
  last(less)[rare].off = true;
  await go('Turn off ' + last(project)[rare].name, less);
  await go('Turn on ' + last(project)[rare].name, copy());
  process.exit(0);
})();
