const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function hasTerminalTasks(terminals) {
  if (!terminals.length) return false;
  if (terminals.some(terminal => terminal.busy) || process.platform === 'win32') return true;

  try {
    // Detached children can still have the same controlling terminal. Children
    // that leave it are covered while they are still owned by the shell.
    const { stdout } = await run('ps', ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'tty=', '-o', 'stat='], {
      timeout: 1000, maxBuffer: 4 * 1024 * 1024,
    });
    const processes = new Map();
    for (const line of stdout.trim().split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s*$/.exec(line);
      if (!match) return true;
      const [, pid, parent, tty, state] = match;
      if (!/^[ZX]/.test(state)) processes.set(Number(pid), { parent: Number(parent), tty });
    }

    const shellPids = new Set(terminals.map(terminal => terminal.pid));
    const shellTtys = new Set();
    for (const pid of shellPids) {
      const shell = processes.get(pid);
      if (!shell) return true;
      if (!/^[?-]+$/.test(shell.tty)) shellTtys.add(shell.tty);
    }
    for (const [pid, { parent, tty }] of processes) {
      if (!shellPids.has(pid) && (shellPids.has(parent) || shellTtys.has(tty))) return true;
    }
    return false;
  } catch {
    // If terminal activity could not be checked, require confirmation.
    return true;
  }
}

module.exports = { hasTerminalTasks };
