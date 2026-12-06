const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { linuxTerminal } = require('../../lib/linux-terminal.cjs');
const { openTerminal } = require('../../lib/native-terminal.cjs');
const { root } = require('../../lib/paths.cjs');

module.exports = function nativeTerminals(directory, toHost, notify) {
  const entries = new Map();
  const stateFile = directory && path.join(directory, 'terminal.json');
  const windowsFile = directory && path.join(directory, 'windows.json');
  let active = null;

  function publish() {
    const temporary = `${stateFile}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify({
      windows: [...entries.values()].filter(entry => entry.embedded).map(entry => entry.title), active,
    }), { mode: 0o600 });
    fs.renameSync(temporary, stateFile);
  }

  function finish(entry, writeState = true) {
    entries.delete(entry.job.id);
    if (active?.title === entry.title) active = null;
    clearTimeout(entry.timeout);
    clearInterval(entry.waiting);
    entry.socket?.end();
    entry.server.close();
    if (!entry.connected) entry.child?.kill();
    fs.rmSync(entry.directory, { recursive: true, force: true });
    if (writeState && entry.embedded) publish();
  }

  function fail(entry, error) {
    if (entries.get(entry.job.id) !== entry) return;
    if (error) notify({ type: 'error', id: entry.job.id, message: error });
    if (entry.started) toHost({ type: 'close', id: entry.job.id });
    else {
      finish(entry);
      notify({ type: 'exit', id: entry.job.id, code: error ? 1 : 0 });
    }
  }

  function connected(entry, socket) {
    if (entry.connected) { socket.destroy(); return; }
    entry.connected = true;
    entry.socket = socket;
    const input = readline.createInterface({ input: socket, crlfDelay: Infinity });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => fail(entry));
    let terminal;
    function attach() {
      // Wait for the compositor to adopt the window before the shell can change its title.
      if (entry.embedded) {
        try { if (!JSON.parse(fs.readFileSync(windowsFile, 'utf8')).terminals?.includes(entry.title)) return; }
        catch { return; }
      }
      clearInterval(entry.waiting);
      clearTimeout(entry.timeout);
      entry.started = true;
      toHost({ ...entry.job, terminal });
      for (const message of entry.pending) toHost(message);
      entry.pending.length = 0;
    }
    input.on('line', line => {
      let message;
      try { message = JSON.parse(line); }
      catch { socket.destroy(); return; }
      if (!terminal) {
        terminal = message;
        if (entry.embedded) entry.waiting = setInterval(attach, 50);
        attach();
        return;
      }
      const { id } = entry.job;
      if (message.type === 'write' && typeof message.data === 'string') {
        const write = { type: 'write', id, data: message.data };
        if (entry.started) toHost(write);
        else entry.pending.push(write);
      } else if (message.type === 'resize') {
        const { cols, rows } = message;
        if (!Number.isInteger(cols) || !Number.isInteger(rows)) return;
        if (entry.started) toHost({ type: 'resize', id, cols, rows });
        else Object.assign(terminal, { cols, rows });
      }
    });
  }

  return {
    async start(job, stillOpen, embedded) {
      const title = embedded ? `yhwh-terminal-${randomUUID()}` : undefined;
      const local = fs.mkdtempSync(path.join(os.tmpdir(), 'yhwh-terminal-'));
      const socketPath = path.join(local, 'io');
      const entry = { job, title, embedded, directory: local, pending: [] };
      entry.server = net.createServer(socket => connected(entry, socket));
      try {
        const env = { ...process.env };
        if (env.QDE_USER_CONFIG_HOME) env.XDG_CONFIG_HOME = env.QDE_USER_CONFIG_HOME;
        delete env.YHWH_NATIVE_TERMINAL_DIR;
        delete env.GDK_BACKEND;
        if (env.XDG_SESSION_TYPE === 'x11') env.GDK_BACKEND = 'x11';
        const program = process.env.YHWH_NODE || 'node';
        const args = [path.join(root, 'src/tools/default/native-terminal-client.cjs'), socketPath];
        if (title) args.push(title);
        const launch = process.platform === 'linux'
          ? await linuxTerminal(program, args, { title, env, desktopConfig: process.env.XDG_CONFIG_HOME }) : null;
        if (process.platform === 'linux' && !launch) throw new Error('Choose an installed terminal in your desktop’s default application settings.');
        if (!stillOpen()) throw new Error('Closed tab.');
        entry.server.listen(socketPath);
        await once(entry.server, 'listening');
        if (!stillOpen()) throw new Error('Closed tab.');
        entries.set(job.id, entry);
        if (embedded) publish();
        entry.timeout = setTimeout(() => fail(entry, 'The system terminal did not connect to the workspace.'), 8000);
        if (!launch) return await openTerminal(program, args, 'Open the terminal from a supported desktop.');
        const [file, ...terminalArgs] = launch;
        entry.child = spawn(file, terminalArgs, { cwd: job.cwd, env, detached: true, stdio: 'ignore' });
        entry.child.on('exit', code => {
          if (code && !entry.connected) fail(entry, `The default terminal exited with status ${code}.`);
        });
        await once(entry.child, 'spawn');
        entry.child.unref();
      } catch (error) {
        if (entries.has(job.id)) finish(entry);
        else {
          entry.server.close();
          fs.rmSync(local, { recursive: true, force: true });
        }
        throw error;
      }
    },
    layout(id, bounds, focus) {
      const entry = entries.get(id);
      const fields = ['x', 'y', 'width', 'height', 'viewportWidth', 'viewportHeight'];
      const next = entry?.embedded && bounds && fields.every(key => Number.isFinite(bounds[key]) && bounds[key] >= (key === 'x' || key === 'y' ? 0 : 1))
        ? { ...Object.fromEntries(fields.map(key => [key, bounds[key]])), title: entry.title, focus }
        : null;
      if (!active && !next) return;
      active = next;
      publish();
    },
    send(message) {
      const entry = entries.get(message.id);
      if (!entry) return false;
      if (entry.started) toHost(message);
      else if (message.type === 'close') finish(entry);
      else entry.pending.push(message);
      return true;
    },
    receive(message) {
      const entry = entries.get(message.id);
      if (!entry) return false;
      if (message.type === 'data') {
        entry.socket.write(message.data);
        return true;
      }
      if (message.type === 'exit') finish(entry);
      return false;
    },
    stop() {
      for (const entry of entries.values()) finish(entry, false);
      if (stateFile) fs.rmSync(stateFile, { force: true });
    },
  };
};
