// npm run build: puts everything together in Archeos.html, a single standalone file
const fs = require('fs'),
  path = require('path'),
  { HOME, FILES } = require('../desktop/files.js');
const read = f => fs.readFileSync(path.join(HOME, f), 'utf8').replace(/\r\n/g, '\n');
let h = read('index.html')
  .replace(
    /<meta http-equiv="Content-Security-Policy"[^>]*>/,
    () =>
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data:">`
  )
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + read('style.css') + '</style>');
// The calculation thread is started from this text, since there is no separate file
const worker = [
  'i18n.js',
  ...[...FILES].filter(f => f.startsWith('locales/')),
  'engine.js',
  'graph.js',
  'memory.js',
  'locals.js',
  'run.js',
  'study.js',
  'align.js',
  'records.js',
  'session.js'
]
  .map(read)
  .join('');
h = h.replace(
  /<script src="([^"]+)"><\/script>/g,
  (m, f) =>
    (f === 'page/state.js' ? '<script type="text/plain" id="worker-source">\n' + worker + '</script>\n' : '') +
    '<script>\n' +
    read(f) +
    '</script>'
);
if (/<script src=|<link rel="stylesheet"/.test(h)) throw new Error('A file was not included');
const out = path.join(__dirname, '..', 'Archeos.html');
fs.writeFileSync(out, h);
console.log(`${out} (${Math.round(h.length / 1024)} KB)`);
