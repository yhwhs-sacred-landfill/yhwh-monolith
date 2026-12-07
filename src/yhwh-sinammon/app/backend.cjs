const readline = require('node:readline');
const createSession = require('../../yhwh-default/app/session.cjs');
const { callChannels } = require('../../lib/bridge-contract.cjs');

const handlers = new Map();
const pending = new Map();
let nextID = 0;
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const event = (channel, value) => send({ type: 'event', channel, value });
function native(operation, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++nextID;
    pending.set(id, { resolve, reject });
    send({ type: 'native', id, operation, args });
  });
}

const session = createSession({
  handle: (name, callback) => handlers.set(name, callback),
  send: event,
  shell: {
    openExternal: url => native('openURI', url),
    openPath: filename => native('openPath', filename).then(() => '', error => error.message),
    showItemInFolder: filename => native('reveal', filename),
    trashItem: filename => native('trash', filename),
  },
  clipboard: { writeText: text => native('copy', text) },
  choose: (...args) => native('choose', ...args),
  chooseSave: (...args) => native('save', ...args),
  setFocusShape: layout => native('focusShape', layout),
  confirmQuit: () => native('confirmQuit'),
  close: () => send({ type: 'close' }),
}, { interfaceName: 'sinammon', profile: process.env.SINAMMON_PROFILE, mediaURL: (...args) => native('media', ...args) });

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('close', () => {
  session.stop();
  for (const { reject } of pending.values()) reject(new Error('Sinammon closed.'));
  pending.clear();
});
process.stdout.on('error', () => input.close());

async function receive(message) {
  if (message.type === 'call') {
    const [channel, ...args] = message.args;
    if (!callChannels.includes(channel) || !handlers.has(channel)) throw new Error('Unknown operation.');
    const value = await handlers.get(channel)(...args);
    if (value?.kind === 'pdf' && value.bytes instanceof Uint8Array) {
      const { bytes, ...file } = value;
      send({ type: 'reply', id: message.id, value: file, pdfBytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') });
    } else send({ type: 'reply', id: message.id, value });
  } else if (message.type === 'terminal') {
    session.terminal(...message.args);
  } else if (message.type === 'open') {
    session.open(await session.request(message.args, message.cwd));
  } else if (message.type === 'quit') {
    if (session.quit(true)) send({ type: 'close' });
  } else if (message.type === 'nativeReply') {
    const reply = pending.get(message.id);
    if (!reply) return;
    pending.delete(message.id);
    if (message.error) reply.reject(new Error(message.error));
    else reply.resolve(message.value);
  }
}

async function start() {
  await session.start(process.argv.slice(2), process.cwd());
  const missing = callChannels.filter(name => !handlers.has(name));
  if (missing.length) throw new Error('Missing desktop operations: ' + missing.join(', '));
  input.on('line', line => {
    const message = JSON.parse(line);
    receive(message).catch(error => {
      if (message.type === 'call') send({ type: 'reply', id: message.id, error: error.message });
      else event('error', error.message);
    });
  });
  send({ type: 'ready' });
}
start().catch(error => { send({ type: 'fatal', error: error.message }); input.close(); process.stdin.destroy(); process.exitCode = 1; });
