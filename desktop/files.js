// The files the page is allowed to request: all those of src/, and only those
const fs = require('fs'),
  path = require('path');
const HOME = path.join(__dirname, '..', 'src');
const list = d =>
  fs
    .readdirSync(path.join(HOME, d), { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? list(d + e.name + '/') : [d + e.name]));
module.exports = {
  HOME,
  FILES: new Set(list('').filter(f => /\.(html|css|js)$/.test(f))),
  TYPES: { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' },
  // Page isolated from the others: this is required for several threads to read the same memory
  ALONE: {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin'
  }
};
