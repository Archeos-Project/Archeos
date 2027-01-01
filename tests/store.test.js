const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const openStore = require('../desktop/store.js');

const state = n =>
  JSON.stringify({ name: 'P' + n, file: 'f', size: 3, modified: n, project: { layers: [{ rules: [1, 2] }] } });

test('projects on disk: create, save, read again', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archeos-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const s = openStore(root),
    id = await s.create(state(1), Uint8Array.of(7, 8, 9));
  const all = [];
  for (let i = 2; i < 200; i++) all.push(s.save(id, 'state', state(i)));
  await Promise.all(all);
  const p = await openStore(root).load(id);
  assert.equal(p.state.modified, 199);
  assert.deepEqual([...p.bytes], [7, 8, 9]);
  assert.deepEqual(
    openStore(root)
      .list()
      .map(x => [x.name, x.rules]),
    [['P199', 2]]
  );
  // a write made while closing wins over those that were waiting or in progress
  const late = s.save(id, 'state', state(300));
  await new Promise(r => setImmediate(r));
  s.saveSync(id, 'state', state(301));
  await late;
  assert.equal((await s.load(id)).state.modified, 301);
  assert.deepEqual(
    fs.readdirSync(path.join(root, id)).filter(f => f.endsWith('.tmp')),
    []
  );
  // a damaged state is replaced by the one from the previous opening
  fs.writeFileSync(path.join(root, id, 'state.json'), '{"nam');
  assert.equal((await openStore(root).load(id)).state.modified, 1);
});

test('no path leaves the projects folder', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archeos-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const s = openStore(root);
  await assert.rejects(s.load('../../secret'), /Unknown/);
  assert.throws(() => s.saveSync('0123456789abcdef', '../x', ''), /refused/);
  assert.throws(() => s.dir('..'), /Unknown/);
});

test('presets: empty at first, keep, replace', t => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'archeos-')), 'presets');
  t.after(() => fs.rmSync(path.dirname(root), { recursive: true }));
  const p = openStore.openPresets(root);
  assert.deepEqual(p.list(), []);
  const id = p.save(null, 'one'),
    other = p.save(null, 'two');
  assert.equal(p.save(id, 'three'), id);
  assert.deepEqual(
    p
      .list()
      .map(x => x.text)
      .sort(),
    ['three', 'two']
  );
  assert.notEqual(id, other);
  assert.throws(() => p.save('../x', 'a'));
  assert.throws(() => p.file('..'));
});
