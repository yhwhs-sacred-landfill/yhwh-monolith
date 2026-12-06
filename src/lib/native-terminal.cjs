const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const os = require('node:os');
const { promisify } = require('node:util');
const { executable } = require('./executable.cjs');

const exec = promisify(execFile);
const terminals = [
  ['xdg-terminal-exec', '--'],
  ['x-terminal-emulator', '-e'],
  ['gnome-terminal', '--'],
  ['konsole', '-e'],
  ['ghostty', '-e'],
  ['kitty'],
  ['alacritty', '-e'],
  ['foot'],
  ['xterm', '-e'],
];

async function openTerminal(program, args, unavailable) {
  const cwd = os.homedir();
  if (process.platform === 'darwin') {
    await exec('/usr/bin/osascript', [
      '-e', 'on run argv',
      '-e', 'set invocation to "exec"',
      '-e', 'repeat with arg in argv',
      '-e', 'set invocation to invocation & " " & quoted form of (contents of arg)',
      '-e', 'end repeat',
      '-e', 'tell application "Terminal"',
      '-e', 'activate',
      '-e', 'do script invocation',
      '-e', 'end tell',
      '-e', 'end run',
      program, ...args,
    ], { cwd });
    return;
  }
  if (process.platform === 'linux') {
    for (const [name, ...flags] of terminals) {
      const terminal = await executable(name).catch(() => null);
      if (!terminal) continue;
      const child = spawn(terminal, [...flags, program, ...args], { cwd, detached: true, stdio: 'ignore' });
      await once(child, 'spawn');
      child.unref();
      return;
    }
  }
  throw new Error(unavailable);
}

module.exports = { openTerminal };
