// Optional local server: npm run serve, then http://localhost:4173
const http = require('http'),
  fs = require('fs'),
  path = require('path'),
  { HOME, FILES, TYPES, ALONE } = require('../desktop/files.js');
http
  .createServer((q, r) => {
    const f = q.url.split('?')[0].slice(1) || 'index.html';
    if (!FILES.has(f)) {
      r.writeHead(404);
      return r.end();
    }
    r.writeHead(200, {
      'Content-Type': TYPES[path.extname(f)] + '; charset=utf-8',
      'Cache-Control': 'no-store',
      ...ALONE
    });
    fs.createReadStream(path.join(HOME, f)).pipe(r);
  })
  .listen(4173, '127.0.0.1', () => console.log('http://localhost:4173'));
