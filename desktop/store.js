/* Projects on the disk: one folder per project, with a copy of the studied file.
 * Each write goes through a temporary file, then a rename: a power cut leaves
 * the old version or the new one, never a half-written file. */
const fs = require('fs'),
  path = require('path'),
  { randomBytes } = require('crypto');

const FILES = { state: 'state.json', history: 'history.json' };

/* Presets: rules the person chose to keep for other files. One file per preset.
 * The folder is empty at first: the application provides none. */
function openPresets(root) {
  const file = id => {
    if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) throw new Error('Unknown preset');
    return path.join(root, id + '.json');
  };
  return {
    file,
    list() {
      if (!fs.existsSync(root)) return [];
      return fs
        .readdirSync(root)
        .filter(f => /^[a-f0-9]{16}\.json$/.test(f))
        .map(f => {
          try {
            return { id: f.slice(0, 16), text: fs.readFileSync(path.join(root, f), 'utf8') };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    },
    // Without an id, creates a new one. Returns the id
    save(id, text) {
      fs.mkdirSync(root, { recursive: true });
      const to = id || randomBytes(8).toString('hex'),
        tmp = file(to) + '.tmp';
      fs.writeFileSync(tmp, String(text), { flush: true });
      fs.renameSync(tmp, file(to));
      return to;
    }
  };
}

module.exports = function openStore(root) {
  fs.mkdirSync(root, { recursive: true });
  const queues = new Map(),
    kept = new Set();
  const dir = id => {
    if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) throw new Error('Unknown project');
    return path.join(root, id);
  };
  const target = (id, what) => {
    if (!Object.hasOwn(FILES, what)) throw new Error('Write refused');
    return path.join(dir(id), FILES[what]);
  };
  function writeSync(file, data) {
    const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp',
      fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  }
  async function write(file, data, still = () => true) {
    const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp',
      h = await fs.promises.open(tmp, 'w');
    try {
      await h.writeFile(data);
      await h.sync();
    } finally {
      await h.close();
    }
    // A more recent write, made while closing, may have gone first
    if (still()) fs.renameSync(tmp, file);
    else fs.unlinkSync(tmp);
  }
  const readJson = file => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  };
  const readState = id => readJson(target(id, 'state')) || readJson(target(id, 'state') + '.bak');

  return {
    root,
    dir,
    list() {
      return fs
        .readdirSync(root)
        .filter(id => /^[a-f0-9]{16}$/.test(id))
        .map(id => {
          const s = readState(id);
          return (
            s && {
              id,
              name: s.name,
              file: s.file,
              size: s.size,
              modified: s.modified,
              rules: s.project.layers.reduce((n, l) => n + l.rules.length, 0)
            }
          );
        })
        .filter(Boolean)
        .sort((a, b) => b.modified - a.modified);
    },
    async create(state, bytes) {
      const id = randomBytes(8).toString('hex');
      fs.mkdirSync(dir(id));
      await write(path.join(dir(id), 'file.bin'), bytes);
      await write(target(id, 'state'), state);
      return id;
    },
    async load(id) {
      const state = readState(id);
      if (!state) throw new Error('This project cannot be read.');
      const bytes = await fs.promises.readFile(path.join(dir(id), 'file.bin'));
      return {
        state,
        history: readJson(target(id, 'history')),
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length)
      };
    },
    // Writes to the same file follow each other; if several are waiting, only the last one counts
    save(id, what, text) {
      const file = target(id, what),
        q = queues.get(file) || { last: Promise.resolve(), text: null, turn: 0 };
      queues.set(file, q);
      const idle = q.text === null;
      q.text = text;
      if (idle)
        q.last = q.last
          .catch(() => {})
          .then(async () => {
            const data = q.text,
              turn = q.turn;
            q.text = null;
            if (data === null) return;
            // The version found when opening is kept aside
            if (!kept.has(file)) {
              kept.add(file);
              if (readJson(file)) await fs.promises.copyFile(file, file + '.bak');
            }
            await write(file, data, () => q.turn === turn);
          });
      return q.last;
    },
    saveSync(id, what, text) {
      const file = target(id, what),
        q = queues.get(file);
      if (q) {
        q.text = null;
        q.turn++;
      }
      writeSync(file, text);
    }
  };
};
module.exports.openPresets = openPresets;
