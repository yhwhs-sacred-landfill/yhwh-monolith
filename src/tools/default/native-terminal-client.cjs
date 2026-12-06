const net = require('node:net');
const [filename, title] = process.argv.slice(2);
const input = process.stdin;
const output = process.stdout;

// The emulator renders the workspace PTY and owns the real tty's input.
// Keeping this side raw lets the workspace shell retain job control and cwd sync.
const socket = net.createConnection(filename);
const send = message => socket.write(JSON.stringify(message) + '\n');
const size = () => ({ cols: output.columns, rows: output.rows });
socket.pipe(output, { end: false });
socket.once('connect', () => {
  if (!input.isTTY || !output.isTTY) { socket.destroy(); return; }
  input.setRawMode(true);
  input.setEncoding('utf8');
  if (title) output.write(`\x1b]2;${title}\x07`);
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:TERM(?:$|_)|COLORTERM$|TERMINFO(?:$|_)|KITTY_|GHOSTTY_|VTE_VERSION$|WEZTERM_|KONSOLE_|WINDOWID$)/.test(key)));
  send({ ...size(), environment });
  input.on('data', data => send({ type: 'write', data }));
  output.on('resize', () => send({ type: 'resize', ...size() }));
});
socket.on('error', () => socket.destroy());
socket.on('close', () => {
  input.setRawMode?.(false);
  input.pause();
  output.removeAllListeners('resize');
});
