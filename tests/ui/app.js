/* Drives the real application, through the development protocol of Chromium: what a person sees and does, without
 * any library. Each application gets its own empty folder of projects, and its window stays hidden. */
const { spawn } = require('child_process'),
  fs = require('fs'),
  os = require('os'),
  path = require('path');
const ROOT = path.join(__dirname, '../..');
const LONGEST = 20000;

// Keys sent as such; the others are typed
const KEYS = {
  Enter: 13,
  Escape: 27,
  F2: 113,
  F10: 121,
  ArrowDown: 40,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowLeft: 37,
  Home: 36,
  End: 35,
  ';': 186
};

exports.temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'archeos-ui-'));

async function launch(env) {
  // ARCHEOS_APP: the path of a built application, to test what people install rather than the source code
  const built = process.env.ARCHEOS_APP,
    port0 = '--remote-debugging-port=0';
  const child = spawn(built || require('electron'), built ? [port0] : [port0, ROOT], {
    env,
    stdio: ['ignore', 'ignore', 'pipe']
  });
  const gone = new Promise(done => child.once('exit', done));
  let log = '';
  // The port is chosen by the system: several applications can run at once
  const port = await new Promise((done, no) => {
    const late = setTimeout(() => no(new Error('The application did not start.\n' + log)), LONGEST);
    child.once('error', no);
    child.once('exit', () => no(new Error('The application stopped.\n' + log)));
    child.stderr.on('data', d => {
      const m = /ws:\/\/127\.0\.0\.1:(\d+)/.exec((log += d));
      if (!m) return;
      clearTimeout(late);
      done(m[1]);
    });
  }).catch(e => {
    child.kill();
    throw e;
  });
  return { child, gone, port };
}
const refused = port =>
  fetch(`http://127.0.0.1:${port}/json`).then(
    () => false,
    e => e.cause?.message === 'bad port'
  );

exports.open = async (folder, { lang = 'en' } = {}) => {
  // ARCHEOS_VISIBLE=1 shows the window, to follow a test with your own eyes
  const env = {
    ...process.env,
    ARCHEOS_DATA: path.join(folder, 'data'),
    ARCHEOS_HIDDEN: process.env.ARCHEOS_VISIBLE ? '' : '1'
  };
  delete env.ELECTRON_RUN_AS_NODE;
  let { child, gone, port } = await launch(env);
  // Node refuses to talk to some ports, such as 6000, which the system may choose all the same
  while (await refused(port)) {
    child.kill();
    await gone;
    ({ child, gone, port } = await launch(env));
  }

  const errors = [],
    waiting = new Map();
  let last = 0;
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      waiting.set(++last, m => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  const until = async (what, fn) => {
    for (const end = Date.now() + LONGEST; Date.now() < end;) {
      const v = await fn();
      if (v) return v;
      await new Promise(done => setTimeout(done, 20));
    }
    throw new Error(`Waited too long: ${what}. ${errors.join('\n')}`);
  };
  const find = async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json().catch(() => []);
    return list.find(t => t.type === 'page' && t.url.startsWith('archeos:'));
  };
  const socket = new WebSocket((await until('the page', find)).webSocketDebuggerUrl);
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push((d.exception && d.exception.description) || d.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  };
  await new Promise((ok, no) => Object.assign(socket, { onopen: ok, onerror: no }));
  for (const domain of ['Runtime', 'Log', 'Page', 'DOM']) await send(domain + '.enable');

  const app = {
    errors,
    send,
    // Value of an expression in the page
    async get(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${expression}\n${r.exceptionDetails.exception.description}`);
      return r.result.value;
    },
    // Waits for an expression to become true
    wait: expression => until(expression, () => app.get(expression).catch(() => false)),
    // Everything is calculated, drawn and saved
    ready: () => app.wait('!!scene && !busy && !turning && !dirty && !saving && info.seq === seq'),
    text: selector => app.get(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`),
    // Clicks in the middle of an element, as a mouse does: a covered button would not receive it
    async click(selector, { shift = false } = {}) {
      await app.wait(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`);
      const [x, y] = await app.get(`(() => {
        const e = document.querySelector(${JSON.stringify(selector)});
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getClientRects()[0];
        return [r.left + r.width / 2, r.top + r.height / 2];
      })()`);
      const at = { x, y, button: 'left', clickCount: 1, modifiers: shift ? 8 : 0 };
      await send('Input.dispatchMouseEvent', { ...at, type: 'mouseMoved', button: 'none' });
      await send('Input.dispatchMouseEvent', { ...at, type: 'mousePressed' });
      await send('Input.dispatchMouseEvent', { ...at, type: 'mouseReleased' });
    },
    async key(key, { ctrl = false, shift = false, alt = false } = {}) {
      const text = key === 'Enter' ? '\r' : key.length === 1 && !ctrl && !alt ? key : undefined,
        press = {
          key,
          windowsVirtualKeyCode: KEYS[key] || key.toUpperCase().charCodeAt(0),
          modifiers: (alt ? 1 : 0) + (ctrl ? 2 : 0) + (shift ? 8 : 0)
        };
      await send('Input.dispatchKeyEvent', { ...press, type: text ? 'keyDown' : 'rawKeyDown', text });
      await send('Input.dispatchKeyEvent', { ...press, type: 'keyUp' });
    },
    type: text => send('Input.insertText', { text }),
    // What a screen reader would announce without a name: "role <element>"
    async nameless() {
      const { nodes } = await send('Accessibility.getFullAXTree'),
        roles = /^(button|textbox|searchbox|checkbox|radio|combobox|link|slider|spinbutton|listbox|dialog|image)$/;
      const found = [];
      for (const n of nodes) {
        if (n.ignored || !roles.test(n.role.value) || n.name?.value.trim()) continue;
        const { node } = await send('DOM.describeNode', { backendNodeId: n.backendDOMNodeId });
        found.push(`${n.role.value} <${node.nodeName.toLowerCase()} ${(node.attributes || []).join(' ')}>`);
      }
      return found;
    },
    // Replaces the content of a field
    async fill(selector, text) {
      await app.click(selector);
      await app.get(`document.querySelector(${JSON.stringify(selector)}).select()`);
      await app.type(text);
    },
    async file(selector, name, content) {
      const at = path.join(folder, name);
      fs.writeFileSync(at, content);
      const { root } = await send('DOM.getDocument'),
        { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await send('DOM.setFileInputFiles', { nodeId, files: [at] });
    },
    // Imports a file as bytes, without any rules
    async study(name, content) {
      await app.file('#file-input', name, content);
      await app.wait('document.querySelector("#import-dialog").open');
      await app.click('#import-dialog .primary');
      await app.wait(`current?.file === ${JSON.stringify(name)}`);
      await app.ready();
    },
    // Opens rules in the current project
    async rules(data) {
      await app.file('#project-input', 'rules.archeos.json', JSON.stringify(data));
      await app.wait(`allRules().length === ${data.layers.flatMap(l => l.rules).length}`);
      await app.ready();
    },
    size: (width, height) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    async close() {
      send('Browser.close').catch(() => {});
      await gone;
      socket.close();
    }
  };
  // The last project opens again by itself; without any, the home page is shown
  const loaded = () =>
    app.wait(
      'document.readyState === "complete" && typeof openSettings === "function" && (!!scene || !!document.querySelector("#home > div"))'
    );
  try {
    await loaded();
    await app.size(1400, 900);
    // The language of the system depends on the computer: always choose one
    if ((await app.get('I18n.lang')) !== lang || !(await app.get('localStorage.getItem("archeos-language")'))) {
      await app.get(`setTimeout(() => setLanguage(${JSON.stringify(lang)}), 0), window.leaving = true`);
      await app.wait('!window.leaving');
      await loaded();
      await app.size(1400, 900);
    }
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
};
