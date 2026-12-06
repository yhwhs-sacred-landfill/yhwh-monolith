const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { bshrcFile, readBshrc } = require('./bshrc.cjs');
const { readTerminalPrefix } = require('./terminal-settings.cjs');

const exec = promisify(execFile);

async function installPrefix(env = process.env) {
  const home = env.HOME || os.homedir();
  const resolve = (value, base = process.cwd()) => {
    if (value === '~') return home;
    if (value.startsWith('~/')) return path.resolve(home, value.slice(2).replace(/^\/+/, ''));
    return path.resolve(base, value);
  };
  if (env.PREFIX) return { prefix: resolve(env.PREFIX), source: 'environment' };
  const rc = bshrcFile(home);
  if (process.platform !== 'win32' && env.YHWH_NO_SHELL_RC !== '1' && !env.YHWH_RESOLVING_PREFIX) {
    const configured = await readTerminalPrefix({ env, home }).catch(() => null);
    if (configured) return configured;
    try {
      if (await readBshrc(rc) !== null) {
        const { BASH_ENV, ...clean } = env;
        // Sourcing can produce unrelated output or try to read from the terminal.
        const result = exec(env.YHWH_BASH || 'bash', ['--noprofile', '--norc', '-c',
          '. "$1" >/dev/null; printf "%s" "${PREFIX-}"', 'yhwh', rc], {
          cwd: home, env: { ...clean, YHWH_RESOLVING_PREFIX: '1' }, timeout: 2000, killSignal: 'SIGKILL',
        });
        result.child.stdin.end();
        const { stdout } = await result;
        if (stdout) return { prefix: resolve(stdout, home), source: '~/.bshrc' };
      }
    } catch {}
  }
  return { prefix: path.join(home, '.global'), source: 'default' };
}

async function installPaths(env) {
  const { prefix, source } = await installPrefix(env);
  const log = path.join(prefix, 'var/log/yhwh');
  const dirs = Object.fromEntries(Object.entries({ bin: 'bin', lib: 'lib', etc: 'etc', man: 'usr/share/man' })
    .map(([name, relative]) => [name, path.join(prefix, relative)]));
  const logExists = await fs.stat(log).then(entry => entry.isFile(), () => false);
  return { prefix, source, log, dirs, logExists };
}

// Redirect GUI process diagnostics while keeping command output and PTY traffic
// on their original streams.
async function launchGUI(executable, args, { env = process.env } = {}) {
  const { execute } = require('./cli.cjs');
  const { log } = await installPaths(env);
  let file;
  try {
    await fs.mkdir(path.dirname(log), { recursive: true, mode: 0o700 });
    file = await fs.open(log, constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NONBLOCK, 0o600);
    if (!(await file.stat()).isFile()) throw new Error('The app log must be a regular file.');
  } catch (error) {
    await file?.close();
    process.stderr.write(`yhwh: ${log}: ${error.message}\n`);
    return execute(executable, args, { env });
  }
  try {
    const status = await execute(executable, args, { env, stdio: ['inherit', file.fd, file.fd] });
    if (status && ![130, 143].includes(status)) process.stderr.write(`yhwh: application exited with status ${status}. See ${log}\n`);
    return status;
  } finally {
    await file.close();
  }
}

module.exports = { installPrefix, installPaths, launchGUI };
