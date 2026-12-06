const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { executable } = require('./executable.cjs');

const exec = promisify(execFile);
const terminalOptions = {
  ghostty: { title: '--title=', options: ['--gtk-single-instance=false', '--window-decoration=none', '--wait-after-command=false'] },
  'gnome-terminal': { run: '--', title: '--title=' },
  'kgx': { run: '--' },
  'ptyxis': { run: '--' },
  'mate-terminal': { run: '-x', title: '--title=' },
  'xfce4-terminal': { run: '-x', title: '--title=' },
  terminator: { run: '-x' },
  konsole: { options: ['--separate'] },
  kitty: { run: '', title: '--title=' },
  foot: { run: '', title: '--title=' },
  alacritty: { title: '--title=' },
  xterm: { title: '-T' },
};

function words(value = '') {
  return Array.from(value.matchAll(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\])+/g), ([word]) =>
    word.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g, (_, quoted, literal, escaped) =>
      literal ?? escaped ?? quoted.replace(/\\(.)/g, '$1')));
}

function entryGroup(source, name) {
  const lines = source.split(/\r?\n/);
  const start = lines.indexOf(`[${name}]`);
  const fields = new Map();
  if (start === -1) return fields;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('[')) break;
    const match = line.match(/^([\w-]+)=(.*)$/);
    if (match) fields.set(match[1], match[2]);
  }
  return fields;
}

function applyOptions(flags, overrides) {
  const keys = new Set(overrides.map(option => option.split('=')[0]));
  return [...flags.filter(flag => !keys.has(flag.split('=')[0])), ...overrides];
}

async function linuxTerminal(program, args, { title, env = process.env, desktopConfig = env.XDG_CONFIG_HOME } = {}) {
  const home = env.HOME || os.homedir();
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const desktops = (env.XDG_CURRENT_DESKTOP || '').toLowerCase().split(':').filter(name => /^[\w-]+$/.test(name));
  const configDirs = [config, ...(env.XDG_CONFIG_DIRS || '/etc/xdg').split(':')];
  const dataDirs = [env.XDG_DATA_HOME || path.join(home, '.local/share'), ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')];
  const find = name => name && executable(name, (env.PATH || '').split(path.delimiter)).catch(() => null);
  const read = filename => fs.readFile(filename, 'utf8').catch(() => '');
  function query(bin, options, environment = env) {
    return exec(bin, options, { env: environment, timeout: 1500 }).then(({ stdout }) => stdout, () => '');
  }

  async function command(argv, run, titleArg) {
    if (!argv.length) return null;
    const [name, ...flags] = argv;
    const file = await find(name);
    if (!file) return null;
    if (path.basename(name) === 'xdg-terminal-exec') {
      const output = await query(file, ['--print-cmd=\\0', ...(title ? [`--title=${title}`] : []), '--', program, ...args]);
      const [name, ...options] = output.split('\0');
      const terminal = await find(name);
      if (!terminal) return null;
      const execIndex = options.indexOf('-e');
      if (title && path.basename(name) === 'ghostty' && execIndex !== -1) {
        const before = applyOptions(options.slice(0, execIndex), terminalOptions.ghostty.options);
        return [terminal, ...before, ...options.slice(execIndex)];
      }
      return [terminal, ...options];
    }
    const spec = Object.hasOwn(terminalOptions, path.basename(name)) ? terminalOptions[path.basename(name)] : {};
    const flagsForWindow = applyOptions(flags, title ? spec.options || [] : []);
    const titleFlag = titleArg ?? spec.title;
    const titleArgs = !title || !titleFlag ? [] : (titleFlag.endsWith('=') ? [titleFlag + title] : [titleFlag, title]);
    const execArg = run ?? spec.run ?? '-e';
    return [file, ...flagsForWindow, ...titleArgs, ...(execArg ? [execArg] : []), program, ...args];
  }

  async function desktopEntry(value) {
    const [id, action] = value.split(':');
    if (!/^[\w.-]+\.desktop$/.test(id)) return null;
    for (const directory of dataDirs.filter(path.isAbsolute)) {
      const source = await read(path.join(directory, 'applications', id));
      if (!source) continue;
      const entry = entryGroup(source, 'Desktop Entry');
      if (entry.get('Hidden') === 'true') return null;
      const group = action ? entryGroup(source, `Desktop Action ${action}`) : entry;
      const argv = words(group.get('Exec')).filter(arg => !/^%[fFuUick]$/.test(arg));
      return command(argv, entry.get('X-TerminalArgExec') ?? entry.get('X-ExecArg'), entry.get('X-TerminalArgTitle'));
    }
    return null;
  }

  const settingsDesktops = ['cinnamon', 'gnome'].filter(name => desktops.some(desktop => desktop.endsWith(name)));
  async function gsettingsTerminal(desktop, explicit) {
    const schema = `org.${desktop}.desktop.default-applications.terminal`;
    const choice = words(await (explicit
      ? query('dconf', ['read', `/org/${desktop}/desktop/default-applications/terminal/exec`])
      : query('gsettings', ['get', schema, 'exec'])))[0];
    if (!choice) return null;
    const flag = words(await query('gsettings', ['get', schema, 'exec-arg']))[0];
    return command(words(choice), flag);
  }

  if (desktops.includes('kde')) {
    for (const directory of new Set([desktopConfig, config])) {
      const options = ['--file', 'kdeglobals', '--group', 'General', '--key'];
      const environment = { ...env, XDG_CONFIG_HOME: directory };
      const id = (await query('kreadconfig6', [...options, 'TerminalService'], environment)).trim();
      const launch = (id && await desktopEntry(id)) || await command(words(await query('kreadconfig6', [...options, 'TerminalApplication'], environment)));
      if (launch) return launch;
    }
  }
  for (const desktop of settingsDesktops) {
    const launch = await gsettingsTerminal(desktop, true);
    if (launch) return launch;
  }

  // Honor explicit XDG preferences on systems that do not yet ship the launcher.
  const excluded = new Set();
  const listNames = [...desktops.map(name => `${name}-xdg-terminals.list`), 'xdg-terminals.list'];
  for (const directory of configDirs.filter(path.isAbsolute)) {
    for (const name of listNames) {
      const entries = await read(path.join(directory, name));
      for (const line of entries.split(/\r?\n/).map(line => line.trim())) {
        if (line.startsWith('-')) { excluded.add(line.slice(1)); continue; }
        const id = line.replace(/^\+/, '');
        if (excluded.has(id)) continue;
        const launch = await desktopEntry(id);
        if (launch) return launch;
      }
    }
  }

  const environmentChoice = await command(words(env.TERMINAL));
  if (environmentChoice) return environmentChoice;
  for (const desktop of settingsDesktops) {
    const launch = await gsettingsTerminal(desktop, false);
    if (launch) return launch;
  }

  for (const choice of ['xdg-terminal-exec', 'x-terminal-emulator', ...(desktops.includes('kde') ? ['konsole'] : []),
    'gnome-terminal', 'konsole', 'ghostty', 'kitty', 'alacritty', 'foot', 'xterm']) {
    const launch = await command(words(choice));
    if (launch) return launch;
  }
  return null;
}

module.exports = { linuxTerminal };
