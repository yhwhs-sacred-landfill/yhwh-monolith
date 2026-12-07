// Run under the launcher's Node, so node-pty uses the same ABI that npm built
// it for. Electron never loads a native addon built for a different runtime.
const pty = require('node-pty');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { quote, quoteFish } = require('../../lib/shell.cjs');
const { loginShell, terminalShell } = require('../../lib/terminal-settings.cjs');
const { hasTerminalTasks } = require('../../lib/terminal-activity.cjs');
const { root, etc, completion } = require('../../lib/paths.cjs');
const sessions = new Map();
const send = message => { if (process.connected) process.send(message); };
const localHosts = new Set(['', 'localhost', os.hostname().toLowerCase()]);

function reportDirectory(session, cwd) {
  if (!path.isAbsolute(cwd) || cwd.includes('\0') || cwd === session.cwd) return;
  const fromFiles = cwd === session.requestedDirectory;
  if (fromFiles) session.requestedDirectory = null;
  session.cwd = cwd;
  if (!session.pending || session.pending === cwd) send({ type: 'cwd', id: session.id, cwd, fromFiles });
}

function start({ id, cwd, env = {}, program, terminal: native }) {
  let terminal, temporary, navigationFile;
  const login = program ? null : loginShell();
  const file = program?.file || terminalShell({ ...process.env, ...env }, login);
  const name = program ? '' : path.basename(file);
  const environment = {
    ...process.env, ...env, PWD: cwd, TERM: 'xterm-256color', TERM_PROGRAM: 'yhwh-kitty-graphics',
    COLORTERM: 'truecolor', YHWH_TAB: env.YHWH_TAB || id,
  };
  if (login) environment.SHELL = login;
  // Drop the launcher's terminal identity before assigning the current one.
  for (const key of ['TERM_PROGRAM_VERSION', 'KITTY_WINDOW_ID', 'WEZTERM_EXECUTABLE', 'WEZTERM_VERSION',
    'TMUX', 'TMUX_PANE', 'ZELLIJ', 'ZELLIJ_SESSION_NAME', 'ZELLIJ_VERSION']) delete environment[key];
  if (native) {
    delete environment.TERM_PROGRAM;
    delete environment.COLORTERM;
    Object.assign(environment, native.environment);
  }
  if (program?.sandboxed) {
    for (const key of [
      'YHWH_APP_CONTROL', 'YHWH_APP_MAILBOX', 'YHWH_TTY_SOCKET', 'YHWH_MAILBOX',
      'YHWH_WINDOW', 'YHWH_TAB', 'YHWH_TAB_ANCHOR', 'YHWH_CWAT',
    ]) {
      delete environment[key];
    }
  }
  environment.YHWH_PREFIX_SHELL ||= path.join(__dirname, '../prefix-shell.cjs');
  environment.YHWH_BUNDLED_COMPLETION ||= completion(/zsh/.test(name) ? 'zsh' : 'bash');
  environment.YHWH_SHELL_LIB = path.join(root, 'lib/yhwh/session');
  let args = program?.args || [];
  try {
    if (/bash|zsh/.test(name)) {
      temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'yhwh-shell-'));
      navigationFile = path.join(temporary, 'cd');
      environment.YHWH_NAVIGATION_FILE = navigationFile;
    }
    if (/bash/.test(name)) args = ['--rcfile', etc('shell', 'bashrc'), '-i'];
    else if (/zsh/.test(name)) {
      environment.YHWH_ZDOTDIR = path.resolve(environment.HOME || os.homedir(), environment.ZDOTDIR || '.');
      fs.copyFileSync(etc('shell', 'zshrc'), path.join(temporary, '.zshrc'));
      environment.ZDOTDIR = temporary;
      args = ['-i'];
    } else if (name === 'fish') args = ['-i', '--init-command', 'source ' + quoteFish(etc('shell', 'fishrc'))];
    else if (/powershell|pwsh/.test(name)) args = ['-NoLogo', '-NoExit', '-Command', 'function global:prompt { [Console]::Write("`e]7;file://localhost" + $PWD.Path + "`a`e]133;A`a"); "PS $($PWD)> " }'];
    else if (/^(sh|dash|ash|ksh)$/.test(name)) {
      environment.YHWH_HOST_ENV = environment.ENV;
      environment.ENV = etc('shell', 'shrc');
      args = ['-i'];
    }
    terminal = pty.spawn(file, args, { cwd, env: environment, name: environment.TERM,
      cols: native?.cols || 100, rows: native?.rows || 25 });
  } catch (error) {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
  const session = { id, terminal, program, cwd, name, navigationFile, temporary, pending: null, ready: false, tail: '' };
  if (!program && process.platform === 'linux') {
    try { session.physicalCwd = fs.realpathSync(cwd); } catch {}
  }
  sessions.set(id, session);
  terminal.onData(data => {
    send({ type: 'data', id, data });
    if (program) return;
    session.tail = (session.tail + data).slice(-32768);
    // OSC can end with BEL or ST. Never consume a second OSC as part of cwd
    // when the user's normal prompt uses the other terminator (e.g. VTE).
    const expression = /\x1b\]7;file:\/\/([^/\x07\x1b]*)(\/[^\x07\x1b]*)(?:\x07|\x1b\\)/g;
    let match, latest;
    while ((match = expression.exec(session.tail))) {
      if (localHosts.has(match[1].toLowerCase())) latest = match[2];
    }
    if (latest) {
      try { latest = decodeURIComponent(latest); } catch {}
      if (process.platform === 'win32' && /^\/[A-Z]:/i.test(latest)) latest = latest.slice(1);
      if (latest !== session.cwd && process.platform === 'linux') {
        // Trust a logical path reported by the prompt when it describes the
        // shell's real cwd. A child program can emit its own OSC 7 reports.
        try {
          const physical = fs.readlinkSync(`/proc/${terminal.pid}/cwd`);
          if (latest === physical || fs.realpathSync(latest) === physical) {
            session.physicalCwd = physical;
            reportDirectory(session, latest);
          }
        } catch {}
      } else reportDirectory(session, latest);
    }
    const promptMarker = session.name === 'fish'
      ? /\x1b\]133;(?:A\x07|B(?:\x07|\x1b\\))/
      : /\x1b\]133;A\x07/;
    if (promptMarker.test(session.tail)) {
      session.promptSeen = true;
      session.ready = true;
      session.tail = '';
      session.requestedDirectory = null;
      send({ type: 'prompt', id });
      flush(session);
    }
  });
  terminal.onExit(({ exitCode, signal }) => {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    sessions.delete(id);
    send({ type: 'exit', id, code: exitCode || (signal ? 128 + signal : 0) });
  });
}

function changeDirectory(session, cwd) {
  if (!session.ready) { session.pending = cwd; return; }
  session.pending = null;
  if (cwd === session.cwd) return;
  if (session.navigationFile) {
    try { fs.writeFileSync(session.navigationFile, cwd + '\0', { mode: 0o600 }); }
    catch (error) { send({ type: 'error', id: session.id, message: error.message }); return; }
    session.ready = false;
    session.requestedDirectory = cwd;
    session.terminal.write(/bash/.test(session.name) ? '\x1b[278~\x1b[279~' : '\x1b[278~');
    return;
  }
  session.ready = false;
  session.requestedDirectory = cwd;
  let command = ` cd -- ${quote(cwd)}`;
  if (/powershell|pwsh/.test(session.name)) command = `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'`;
  // Clear a partially entered command before inserting navigation. A running
  // program never receives a cd command: it waits for the next shell prompt.
  session.terminal.write(`\x15${command}\r`);
}

function flush(session) {
  if (session.pending) changeDirectory(session, session.pending);
  if (session.ready && session.refresh) {
    session.refresh = false;
    session.terminal.write('\x1b[277~');
  }
  if (!session.ready || !session.commands?.length) return;
  const source = session.commands.shift();
  session.ready = false;
  const encoded = /[\x00-\x1f\x7f]/.test(source) &&
    Array.from(Buffer.from(source), byte => '\\0' + byte.toString(8).padStart(3, '0')).join('');
  const command = session.name === 'fish'
    ? encoded ? `eval (printf '%b' ${quoteFish(encoded)} | string collect -N)` : `eval ${quoteFish(source)}`
    : encoded ? `__yhwh_at; __yhwh_source=$(printf '%b.' ${quote(encoded)}); eval "\${__yhwh_source%.}"`
      : `__yhwh_at; eval ${quote(source)}`;
  session.terminal.write(`\x15 ${command}\r`);
}

process.on('message', async message => {
  try {
    if (message.type === 'start') return start(message);
    if (message.type === 'activity') {
      const terminals = [...sessions.values()].map(session => ({
        pid: session.terminal.pid,
        busy: Boolean(session.program) || (session.promptSeen && !session.ready),
      }));
      const active = await hasTerminalTasks(terminals);
      return send({ type: 'activity', requestId: message.requestId, active });
    }
    const session = sessions.get(message.id);
    if (!session) return;
    if (message.type === 'write') { if (/[\r\n]/.test(message.data)) session.ready = false; session.terminal.write(message.data); }
    if (message.type === 'resize') session.terminal.resize(Math.max(2, Math.min(500, message.cols)), Math.max(2, Math.min(200, message.rows)));
    if (message.type === 'close') session.terminal.kill();
    if (session.program) return;
    if (message.type === 'cd') changeDirectory(session, message.cwd);
    if (message.type === 'anchor') {
      if (/bash|zsh/.test(session.name)) session.refresh = true;
      flush(session);
    }
    if (message.type === 'run') {
      if (!/^(bash|zsh|fish|sh|dash|ash|ksh)$/.test(session.name || '')) throw new Error('Use sh, Bash, Zsh, or Fish for Initial → Run in shell.');
      (session.commands ||= []).push(message.source);
      flush(session);
    }
  } catch (error) {
    send({ type: 'error', id: message.id, message: error.message });
    if (message.type === 'start' && (message.program || message.terminal)) send({ type: 'exit', id: message.id, code: 1 });
  }
});

// Linux exposes the real shell cwd even with a custom prompt or unsupported
// shell. Hooks above cover macOS/Windows and avoid polling a remote command.
const timer = setInterval(() => {
  if (process.platform !== 'linux') return;
  for (const [id, session] of sessions) {
    if (session.program) continue;
    try {
      const cwd = fs.readlinkSync(`/proc/${session.terminal.pid}/cwd`);
      if (cwd !== session.physicalCwd) {
        session.physicalCwd = cwd;
        reportDirectory(session, cwd);
      }
    } catch {}
  }
}, 400);
process.on('disconnect', () => {
  clearInterval(timer);
  for (const session of sessions.values()) {
    session.terminal.kill();
    if (session.temporary) fs.rmSync(session.temporary, { recursive: true, force: true });
  }
  process.exit();
});
