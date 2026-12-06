const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { installPrefix } = require('../lib/installation.cjs');
const { executable } = require('../lib/executable.cjs');
const {
  loginShell, terminalShell, terminalSettings, saveTerminalSettings, loginShellCommand,
} = require('../lib/terminal-settings.cjs');

const exec = promisify(execFile);
const unix = { skip: process.platform === 'win32' };

async function homeDirectory(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-terminal-settings-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
}

test('new Unix terminals follow the account shell and retain explicit launcher overrides', unix, async () => {
  const login = loginShell();
  assert.equal(terminalShell({ SHELL: '/stale/environment/shell' }), login || 'bash');
  assert.equal(terminalShell({ YHWH_BASH: '/custom/bash' }), '/custom/bash');
  assert.equal(terminalShell({ YHWH_BASH: '/custom/bash', YHWH_SHELL: '/custom/zsh' }), '/custom/zsh');
  const { shells, changeable } = await terminalSettings();
  await assert.rejects(loginShellCommand('/a/shell/not/on/the/system/list'), /listed in \/etc\/shells/);
  if (changeable) {
    const [program, ...args] = await loginShellCommand(shells[0]);
    assert.ok(path.isAbsolute(program));
    assert.equal(path.basename(program), 'chsh');
    assert.deepEqual(args, ['-s', shells[0]]);
  }
});

test('Terminal settings edit a real bashrc and put the configured directories first', unix, async t => {
  const home = await homeDirectory(t);
  const filename = path.join(home, '.bashrc'), target = path.join(home, 'bashrc-under-version-control');
  const original = '# Keep my shell settings\nexport CUSTOM=yes\n';
  await fs.writeFile(target, original, { mode: 0o640 });
  await fs.symlink(target, filename);
  await fs.writeFile(path.join(home, '.bshrc'), 'export PREFIX=~/old-prefix\n', { mode: 0o600 });
  const env = { ...process.env, HOME: home, YHWH_SHELL: 'bash', YHWH_NO_SHELL_RC: '0',
    yhwh_home_rc: 'yes', HISTFILE: '/dev/null', YHWH_CONFIG_HOME: path.join(home, '.config/yhwh') };
  for (const key of ['PREFIX', 'PREFIXES', 'BASH_ENV', 'YHWH_PREFIX_SHELL', 'YHWH_SHADDAI_PROFILE']) delete env[key];
  const options = { env };
  const { startup } = await terminalSettings(options);
  assert.equal(startup.filename, filename);
  const special = "Abe's commands ($HOME)\\and space";
  const prefix = path.join(home, 'install');
  const paths = [path.join(home, special), '/custom/bin'];
  const prefixes = [path.join(home, 'work'), '/'];
  const saved = await saveTerminalSettings({ ...startup, prefix: '~/install', prefixes, paths }, options);
  assert.deepEqual(saved.values, { prefix, prefixes, paths });
  assert.ok((await fs.lstat(filename)).isSymbolicLink());
  assert.equal((await fs.stat(filename)).mode & 0o777, 0o640);
  assert.ok((await fs.readFile(filename, 'utf8')).startsWith(original));
  assert.deepEqual(await installPrefix(env), { prefix, source: filename });

  const args = ['-c', '. "$1"; . "$1"; printf "%s\n%s\n%s" "$PREFIX" "$PATH" "$CUSTOM"', 'bash', filename];
  const bash = await executable('bash');
  const manual = await exec(bash, args, { env: { ...env, PATH: '/existing:/custom/bin::/usr/bin' } });
  const expected = [...paths, path.join(prefix, 'bin'), path.join(home, 'work/bin'), '/bin'];
  assert.deepEqual(manual.stdout.split('\n'), [prefix, [...expected, '/existing', '', '/usr/bin'].join(':'), 'yes']);

  const root = path.resolve(__dirname, '../..');
  const embedded = await exec(bash, ['--rcfile', path.join(root, 'etc/shell/bashrc'), '-ic',
    'printf "%s\n%s\n" "$PREFIX" "$PATH"'], { env: { ...env, YHWH_SHELL_LIB: path.join(root, 'lib/yhwh/session') }, cwd: home });
  const [activePrefix, activePath] = embedded.stdout.trim().split('\n').slice(-2);
  assert.equal(activePrefix, prefix);
  assert.deepEqual(activePath.split(':').slice(0, expected.length), expected);

  await fs.appendFile(target, '# external edit\n');
  await assert.rejects(saveTerminalSettings({ ...saved, prefix: '', prefixes: [], paths: [] }, options), /changed on disk/);
  const refreshed = (await terminalSettings(options)).startup;
  await saveTerminalSettings({ ...refreshed, prefix: '', prefixes: [], paths: [] }, options);
  assert.equal(await fs.readFile(target, 'utf8'), original + '# external edit\n');
});

test('Terminal settings select ZDOTDIR, the Fish configuration directory, and a POSIX startup file', unix, async t => {
  const home = await homeDirectory(t);
  const env = { HOME: home, ZDOTDIR: path.join(home, 'zsh-config'), XDG_CONFIG_HOME: path.join(home, 'config') };
  for (const [shell, filename] of [
    ['zsh', path.join(env.ZDOTDIR, '.zshrc')],
    ['fish', path.join(env.XDG_CONFIG_HOME, 'fish/config.fish')],
    ['sh', path.join(home, '.profile')],
  ]) {
    const options = { env, shell };
    const { startup } = await terminalSettings(options);
    assert.equal(startup.filename, filename);
    await assert.rejects(fs.stat(filename), { code: 'ENOENT' });
    const empty = { ...startup, prefix: '', prefixes: [], paths: [] };
    await saveTerminalSettings(empty, options);
    await assert.rejects(fs.stat(filename), { code: 'ENOENT' });
    await assert.rejects(saveTerminalSettings({ ...empty, paths: ['relative'] }, options), /Start each directory/);
    await assert.rejects(saveTerminalSettings({ ...empty, filename: path.join(home, 'wrong-file') }, options), /changed on disk/);
    const prefix = path.join(home, 'install');
    const commandDirectory = path.join(home, "commands with '\\ and spaces");
    const saved = await saveTerminalSettings({ ...empty, prefix, paths: [commandDirectory] }, options);
    assert.deepEqual(saved.values, { prefix, prefixes: [], paths: [commandDirectory] });
    assert.match(await fs.readFile(filename, 'utf8'), shell === 'fish' ? /set -gx PREFIX / : /export PREFIX=/);
  }
  const options = { env: { ...env, ENV: path.join(home, 'custom-shrc') }, shell: 'sh' };
  assert.equal((await terminalSettings(options)).startup.filename, options.env.ENV);
});

test('Terminal settings preserve manually changed blocks and refuse lost updates', unix, async t => {
  const home = await homeDirectory(t);
  const options = { home, shell: 'bash' };
  const { startup } = await terminalSettings(options);
  const draft = { ...startup, prefix: '', prefixes: [], paths: ['/one'] };
  const saves = await Promise.allSettled([saveTerminalSettings(draft, options), saveTerminalSettings({ ...draft, paths: ['/two'] }, options)]);
  assert.equal(saves.filter(result => result.status === 'fulfilled').length, 1);
  const source = (await fs.readFile(startup.filename, 'utf8')).replace('printf "%s."', 'printf "%s?"');
  await fs.writeFile(startup.filename, source);
  const malformed = (await terminalSettings(options)).startup;
  assert.match(malformed.problem, /was edited or is incomplete/);
  await assert.rejects(saveTerminalSettings(draft, options), /changed on disk/);
  assert.equal(await fs.readFile(startup.filename, 'utf8'), source);
});
