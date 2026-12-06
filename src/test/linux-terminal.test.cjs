const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { linuxTerminal } = require('../lib/linux-terminal.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-terminal-default-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const bin = path.join(home, 'bin');
  const config = path.join(home, 'config');
  const data = path.join(home, 'data');
  await Promise.all([fs.mkdir(bin), fs.mkdir(config), fs.mkdir(path.join(data, 'applications'), { recursive: true })]);
  const executable = async (name, source = 'exit 0') => {
    await fs.writeFile(path.join(bin, name), `#!/bin/sh\n${source}\n`, { mode: 0o700 });
  };
  const desktop = (id, configuration) => fs.writeFile(path.join(data, 'applications', id), `[Desktop Entry]\n${configuration}\n`);
  return { bin, config, executable, desktop, env: {
    HOME: home, PATH: bin, XDG_CONFIG_HOME: config, XDG_CONFIG_DIRS: config, XDG_DATA_HOME: data, XDG_DATA_DIRS: data,
  } };
}

test('an XDG desktop default supplies its own command, arguments and window title option', { skip: process.platform !== 'linux' }, async t => {
  const { bin, config, executable, desktop, env } = await fixture(t);
  await executable('console');
  await executable('ghostty');
  await desktop('console.desktop', 'Exec=console --profile="One two" %U\nX-TerminalArgExec=--run\nX-TerminalArgTitle=--caption=');
  await desktop('ghostty.desktop', 'Exec=ghostty --gtk-single-instance=true\nX-TerminalArgExec=-e');
  await fs.writeFile(path.join(config, 'xdg-terminals.list'), 'ghostty.desktop\n');
  await fs.writeFile(path.join(config, 'x-cinnamon-xdg-terminals.list'), 'missing.desktop\nconsole.desktop\n');
  const command = await linuxTerminal('/usr/bin/env', ['a b'], { env: { ...env, XDG_CURRENT_DESKTOP: 'X-Cinnamon' }, title: 'workspace-shell' });
  assert.deepEqual(command, [path.join(bin, 'console'), '--profile=One two', '--caption=workspace-shell', '--run', '/usr/bin/env', 'a b']);
  const global = await linuxTerminal('/usr/bin/env', [], { env, title: 'workspace-shell' });
  assert.equal(global[0], path.join(bin, 'ghostty'));
  assert.ok(global.includes('--gtk-single-instance=false'));
  assert.ok(!global.includes('--gtk-single-instance=true'));
});

test('QDE reads its Plasma choice while using terminal entries from the user profile', { skip: process.platform !== 'linux' }, async t => {
  const { bin, config, executable, desktop, env } = await fixture(t);
  await executable('kreadconfig6', 'if [ "$XDG_CONFIG_HOME" = "$QDE_TEST_CONFIG" ] && [ "$6" = TerminalService ]; then printf "%s\\n" choice.desktop; fi');
  await executable('qde-choice');
  await executable('xdg-choice');
  await desktop('choice.desktop', 'Exec=qde-choice');
  await desktop('xdg.desktop', 'Exec=xdg-choice');
  await fs.writeFile(path.join(config, 'xdg-terminals.list'), 'xdg.desktop\n');
  const desktopConfig = path.join(config, 'qde');
  const command = await linuxTerminal('/usr/bin/env', [], { desktopConfig, env: { ...env, XDG_CURRENT_DESKTOP: 'KDE', QDE_TEST_CONFIG: desktopConfig } });
  assert.deepEqual(command, [path.join(bin, 'qde-choice'), '-e', '/usr/bin/env']);
});

test('an explicit Cinnamon terminal takes precedence over the general XDG preference', { skip: process.platform !== 'linux' }, async t => {
  const { bin, config, executable, desktop, env } = await fixture(t);
  await executable('dconf', 'if [ "$2" = /org/cinnamon/desktop/applications/terminal/exec ]; then printf "\'%s\'\\n" cinnamon-terminal; fi');
  await executable('gsettings', 'if [ "$3" = exec-arg ]; then printf "\'%s\'\\n" --command; fi');
  await executable('cinnamon-terminal');
  await executable('xdg-choice');
  await desktop('xdg.desktop', 'Exec=xdg-choice');
  await fs.writeFile(path.join(config, 'xdg-terminals.list'), 'xdg.desktop\n');
  const command = await linuxTerminal('/usr/bin/env', [], { env: { ...env, XDG_CURRENT_DESKTOP: 'X-Cinnamon' } });
  assert.deepEqual(command, [path.join(bin, 'cinnamon-terminal'), '--command', '/usr/bin/env']);
});
