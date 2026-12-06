const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readShellFile, changeShellFile } = require('./shell-file.cjs');
const { executable, systemDirs } = require('./executable.cjs');
const { quote, quoteFish } = require('./shell.cjs');

const start = '# >>> YHWH Terminal settings >>>';
const end = '# <<< YHWH Terminal settings <<<';
const changeError = 'The startup file changed on disk. Reload Terminal settings and try again.';
const posix = ['sh', 'dash', 'ash', 'ksh'];
const invalidPath = /[:\x00-\x1f\x7f]/;
const absent = error => { if (error.code !== 'ENOENT') throw error; return null; };

function loginShell() {
  if (!process.getuid) return null;
  try { return os.userInfo().shell || null; } catch { return null; }
}

function terminalShell(env = process.env, login = loginShell()) {
  return env.YHWH_SHELL || (process.platform === 'win32' ? 'powershell.exe' : env.YHWH_BASH || login || 'bash');
}

function shellStartup({ env = process.env, home = env.HOME || os.homedir(), shell = terminalShell(env) } = {}) {
  const name = path.basename(shell);
  if (name === 'bash') return { filename: path.join(home, '.bashrc'), fish: false, home };
  if (name === 'zsh') return { filename: path.resolve(home, env.ZDOTDIR || '.', '.zshrc'), fish: false, home };
  if (name === 'fish') return { filename: path.resolve(home, env.XDG_CONFIG_HOME || '.config', 'fish/config.fish'), fish: true, home };
  if (posix.includes(name)) return { filename: path.isAbsolute(env.ENV || '') ? env.ENV : path.join(home, '.profile'), fish: false, home };
  return null;
}

const posixPath = [
  '__yhwh_terminal_path_first() (',
  '    result=$1 rest=${PATH-}',
  '    if [ "${PATH+x}" = x ]; then',
  '        while :; do',
  '            entry=${rest%%:*}',
  '            if [ "$entry" != "$1" ]; then result=$result:$entry; fi',
  '            case $rest in *:*) rest=${rest#*:} ;; *) break ;; esac',
  '        done',
  '    fi',
  '    printf "%s." "$result"',
  ')',
  '__yhwh_terminal_prepend() {',
  '    PATH=$(__yhwh_terminal_path_first "$1")',
  '    export PATH="${PATH%.}"',
  '}',
];
const fishPath = [
  'function __yhwh_terminal_prepend',
  '    set -l rest',
  '    for entry in $PATH',
  '        if test "$entry" != "$argv[1]"',
  '            set -a rest "$entry"',
  '        end',
  '    end',
  '    set -gx PATH "$argv[1]" $rest',
  'end',
];

function printBlock({ prefix, prefixes, paths }, fish) {
  if (!prefix && !prefixes.length && !paths.length) return [];
  const literal = fish ? quoteFish : quote;
  const prepend = '    __yhwh_terminal_prepend ';
  return [start, ...(fish ? fishPath : posixPath),
    fish ? 'function __yhwh_terminal_environment' : '__yhwh_terminal_environment() {',
    ...prefixes.toReversed().map(directory => prepend + literal(directory === '/' ? '' : directory) + '/bin'),
    ...(prefix ? [
      (fish ? '    set -gx PREFIX ' : '    export PREFIX=') + literal(prefix),
      (fish ? `${prepend}(string replace -r '/?$' '/bin' -- "$PREFIX")`
        : prepend + '"${PREFIX%/}/bin"') + ' # PREFIX/bin',
    ] : []),
    ...paths.toReversed().map(directory => prepend + literal(directory)),
    fish ? 'end' : '}', ...(fish ? [] : ['__yhwh_terminal_rc_loaded=1']), '__yhwh_terminal_environment', end,
  ];
}

function readBlock(source, { fish, filename }) {
  const lines = (source ?? '').split('\n');
  const first = lines.indexOf(start), last = lines.indexOf(end);
  const values = { prefix: '', prefixes: [], paths: [] };
  if (first < 0 && last < 0) return { lines, first, last, values };
  const malformed = () => new Error(`The YHWH Terminal block in ${filename} was edited or is incomplete. Open the startup file to repair or remove the block.`);
  if (first < 0 || last <= first || first !== lines.lastIndexOf(start) || last !== lines.lastIndexOf(end)) throw malformed();
  const raw = lines.slice(first, last + 1);
  function unquote(value) {
    if (!(value.startsWith("'") && value.endsWith("'"))) throw malformed();
    return fish ? value.slice(1, -1).replace(/\\([\\'])/g, '$1') : value.slice(1, -1).replaceAll("'\\''", "'");
  }
  for (const line of raw) {
    if (line.startsWith(fish ? '    set -gx PREFIX ' : '    export PREFIX=')) {
      values.prefix = unquote(line.slice(line.indexOf('PREFIX') + 7));
    } else if (line.startsWith('    __yhwh_terminal_prepend ') && !line.endsWith('# PREFIX/bin')) {
      const value = line.trimStart().slice('__yhwh_terminal_prepend '.length);
      if (value.endsWith('/bin')) values.prefixes.unshift(unquote(value.slice(0, -4)) || '/');
      else values.paths.unshift(unquote(value));
    }
  }
  if (raw.join('\n') !== printBlock(values, fish).join('\n')) throw malformed();
  return { lines, first, last, values };
}

function normalize(value, home) {
  if (typeof value !== 'string' || value.length > 4096 || !value.isWellFormed()) {
    throw new Error('Enter a directory path without colons or control characters.');
  }
  const expanded = value === '~' || value.startsWith('~/') ? home + value.slice(1) : value;
  if (invalidPath.test(expanded)) throw new Error('Enter a directory path without colons or control characters.');
  if (!path.isAbsolute(expanded)) throw new Error('Start each directory with / or ~/.');
  return expanded.replace(/\/+$/, '') || '/';
}

function normalizeList(values, home) {
  if (!Array.isArray(values) || values.length > 64) throw new Error('Enter up to 64 directories.');
  return [...new Set(values.filter(value => value !== '').map(value => normalize(value, home)))];
}

function version(source, target, info) {
  if (source == null) return null;
  const digest = createHash('sha256').update(source).digest('hex');
  return `${target}:${info.dev}:${info.ino}:${info.ctimeMs}:${digest}`;
}

async function readStartup(startup) {
  const { filename } = startup;
  const target = await fs.realpath(filename).catch(absent);
  if (!target) return { filename, exists: false, version: null, values: readBlock(null, startup).values };
  const info = await fs.stat(target);
  const source = await readShellFile(target);
  return { filename, exists: true, version: version(source, target, info), values: readBlock(source, startup).values };
}

async function listedShells() {
  const source = await fs.readFile('/etc/shells', 'utf8').catch(absent);
  const listed = [...new Set((source || '').split('\n').map(line => line.trim())
    .filter(shell => path.isAbsolute(shell) && !invalidPath.test(shell)))];
  const checks = await Promise.all(listed.map(shell => executable(shell, ['/']).catch(() => null)));
  return listed.filter((_, index) => checks[index]);
}

async function terminalSettings(options = {}) {
  if (!process.getuid) throw new Error('Login shells and Unix startup files require a Unix host.');
  const login = loginShell(), shell = options.shell || terminalShell(options.env, login);
  const startup = shellStartup({ ...options, shell });
  const [shells, chsh, rc] = await Promise.all([
    listedShells(),
    executable('chsh', systemDirs).catch(() => null),
    startup && readStartup(startup).catch(error => ({ filename: startup.filename, problem: error.message })),
  ]);
  return { login, shell, shells, changeable: Boolean(chsh && shells.length), startup: rc };
}

async function saveTerminalSettings(request, options) {
  const startup = requireStartup(request, options);
  const { filename, home, fish } = startup;
  const values = {
    prefix: request.prefix === '' ? '' : normalize(request.prefix, home),
    prefixes: normalizeList(request.prefixes, home),
    paths: normalizeList(request.paths, home),
  };
  const block = printBlock(values, fish);
  if (!block.length && request.version === null) {
    const current = await readStartup(startup);
    if (current.exists) throw new Error(changeError);
    return current;
  }
  await changeShellFile(filename, (current, target, info) => {
    if (version(current, target, info) !== request.version) throw new Error(changeError);
    if (info?.nlink > 1) throw new Error('This startup file has hard links. Open it in the editor to make changes.');
    const { lines, first, last } = readBlock(current, startup);
    if (first >= 0) {
      lines.splice(first, last - first + 1, ...block);
      return lines.join('\n');
    }
    if (lines.at(-1) === '') lines.pop();
    return [...lines, ...block, ''].join('\n');
  }, { createParent: block.length > 0 });
  return readStartup(startup);
}

function requireStartup(request, options) {
  const startup = shellStartup(options);
  if (!startup || startup.filename !== request?.filename) throw new Error(changeError);
  return startup;
}

async function editStartup(request, options) {
  const { filename } = requireStartup(request, options);
  const info = await fs.stat(filename).catch(absent);
  if (info && !info.isFile()) throw new Error('Open a regular startup file.');
  if (!info) {
    await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
    await fs.writeFile(filename, '', { flag: 'wx', mode: 0o600 });
  }
  return filename;
}

async function loginShellCommand(shell) {
  if (typeof shell !== 'string' || !(await listedShells()).includes(shell)) {
    throw new Error('Choose an executable login shell listed in /etc/shells.');
  }
  return [await executable('chsh', systemDirs), '-s', shell];
}

async function changeLoginShell(shell) {
  if (shell === loginShell()) throw new Error('This is already your login shell.');
  const command = await loginShellCommand(shell);
  const { openTerminal } = require('./native-terminal.cjs');
  await openTerminal('/bin/sh', ['-c', [
    '"$@"', 'status=$?',
    'if [ "$status" -eq 0 ]; then printf "\\nLogin shell updated. New shells use this setting.\\n";',
    'else printf "\\nchsh exited with status %s.\\n" "$status"; fi',
    'printf "Press Enter to close. "; IFS= read -r reply',
    'exit "$status"',
  ].join('\n'), 'yhwh-chsh', ...command], `Open a Unix terminal and run ${command.map(quote).join(' ')}.`);
}

async function readTerminalPrefix(options) {
  const startup = shellStartup(options);
  if (!startup) return null;
  const { values, filename } = await readStartup(startup);
  return values.prefix ? { prefix: values.prefix, source: filename } : null;
}

module.exports = { loginShell, terminalShell, terminalSettings, saveTerminalSettings, editStartup, loginShellCommand, changeLoginShell, readTerminalPrefix };
