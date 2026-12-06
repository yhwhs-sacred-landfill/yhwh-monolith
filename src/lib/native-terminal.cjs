const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const os = require('node:os');
const { promisify } = require('node:util');
const { linuxTerminal } = require('./linux-terminal.cjs');

const exec = promisify(execFile);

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
    const env = { ...process.env };
    if (env.QDE_USER_CONFIG_HOME) env.XDG_CONFIG_HOME = env.QDE_USER_CONFIG_HOME;
    const launch = await linuxTerminal(program, args, { env, desktopConfig: process.env.XDG_CONFIG_HOME });
    if (launch) {
      const [terminal, ...options] = launch;
      const child = spawn(terminal, options, { cwd, env, detached: true, stdio: 'ignore' });
      await once(child, 'spawn');
      child.unref();
      return;
    }
  }
  throw new Error(unavailable);
}

module.exports = { openTerminal };
