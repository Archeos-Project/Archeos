// Starts a helper in Node, as a browser does
const { Worker, parentPort, isMainThread } = require('node:worker_threads');
if (isMainThread)
  module.exports = () => {
    const w = new Worker(__filename),
      out = { postMessage: m => w.postMessage(m), stop: () => w.terminate() };
    w.on('message', data => out.onmessage({ data }));
    w.on('error', e => out.onerror(e));
    w.unref();
    return out;
  };
else {
  const help = require('../src/session.js').helper(m => parentPort.postMessage(m));
  parentPort.on('message', help);
}
