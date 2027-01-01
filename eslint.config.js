const fs = require('fs'),
  path = require('path'),
  { parse } = require('espree'),
  js = require('@eslint/js'),
  globals = require('globals');
const shared = {
  I18n: 'readonly',
  Engine: 'readonly',
  Forms: 'readonly',
  Compare: 'readonly',
  Bench: 'readonly',
  Arrows: 'readonly',
  Notes: 'readonly',
  Locals: 'readonly',
  Records: 'readonly'
};

// The files of the page share their names: each one may use those of the others
const PAGE = path.join(__dirname, 'src/page'),
  pages = fs.readdirSync(PAGE).map(f => {
    const names = n =>
      n.type === 'ObjectPattern' ? n.properties.flatMap(p => names(p.value)) : n.type === 'Identifier' ? [n.name] : [];
    const { body } = parse(fs.readFileSync(path.join(PAGE, f), 'utf8'), { ecmaVersion: 'latest' });
    return {
      f,
      names: body.flatMap(n =>
        n.type === 'VariableDeclaration' ? n.declarations.flatMap(d => names(d.id)) : n.id ? [n.id.name] : []
      )
    };
  });
const namesBut = f => Object.fromEntries(pages.filter(p => p.f !== f).flatMap(p => p.names.map(n => [n, 'writable'])));

module.exports = [
  { ignores: ['node_modules/', 'release/', 'Archeos.html'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node, gc: 'readonly' } },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_$', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-useless-escape': 'off',
      'no-useless-assignment': 'off',
      'no-control-regex': 'off',
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }]
    }
  },
  {
    files: ['src/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.worker, module: 'readonly', require: 'readonly', ...shared }
    }
  },
  ...pages.map(({ f }) => ({
    files: ['src/page/' + f],
    languageOptions: { globals: { ...namesBut(f), VERSION: 'readonly' } },
    // A name may only be used, or changed, by another file; tests/app.test.js looks for those nobody uses
    rules: { 'no-unused-vars': ['error', { vars: 'local', caughtErrors: 'none' }], 'prefer-const': 'off' }
  })),
  {
    files: ['src/app.js'],
    languageOptions: { globals: namesBut('') },
    rules: { 'no-unused-vars': ['error', { vars: 'local' }] }
  }
];
