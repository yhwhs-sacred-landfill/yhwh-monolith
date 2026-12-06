const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const paths = require('./paths.cjs');
const { quote } = require('./shell.cjs');
const { readShellFile, changeShellFile } = require('./shell-file.cjs');

const begin = '# >>> YHWH shell setup >>>';
const end = '# <<< YHWH shell setup <<<';

function bshrcFile(home = os.homedir()) { return path.join(home, '.bshrc'); }

function readBshrc(filename = bshrcFile()) {
  return readShellFile(filename);
}

async function changeBshrc(filename, change) {
  const initial = () => fs.readFile(paths.etc('shell', 'bshrc'), 'utf8');
  return changeShellFile(filename, change, { initial });
}

function shellSetup(prefix, env) {
  const bin = path.join(prefix, 'bin');
  const launcher = env.YHWH_LAUNCHER_DIR || path.join(paths.root, 'bin');
  if ([bin, launcher].some(directory => !path.isAbsolute(directory) || /[:\r\n]/.test(directory))) {
    throw new Error('Choose an absolute shell prefix and launcher directory without colons or newlines.');
  }
  const bashCompletion = quote(path.join(paths.root, 'lib/bash/completions/yhwh.bash'));
  const zshCompletion = quote(path.join(paths.root, 'lib/zsh/completions/yhwh.zsh'));
  return [begin,
    'export PREFIX="${PREFIX:-$HOME/.global}"',
    `if [ -z "\${YHWH_USER_PREFIX-}" ]; then export YHWH_USER_PREFIX=${quote(prefix)}; fi`,
    '__yhwh_shell_path() (',
    '  next=$1',
    '  if [ "$1" != "$2" ]; then next="$next:$2"; fi',
    '  if [ "$3" != "$1" ] && [ "$3" != "$2" ]; then next="$next:$3"; fi',
    '  if [ "${PATH+x}" = x ]; then',
    '    remaining=$PATH',
    '    while :; do',
    '      entry=${remaining%%:*}',
    '      if [ "$entry" != "$1" ] && [ "$entry" != "$2" ] && [ "$entry" != "$3" ]; then next="$next:$entry"; fi',
    '      case $remaining in *:*) remaining=${remaining#*:} ;; *) break ;; esac',
    '    done',
    '  fi',
    '  printf "%s." "$next"',
    ')',
    `__yhwh_path=$(__yhwh_shell_path ${quote(launcher)} "$YHWH_USER_PREFIX/bin" "$PREFIX/bin")`,
    'export PATH="${__yhwh_path%.}"',
    'unset __yhwh_path',
    'unset -f __yhwh_shell_path',
    'case ":${MANPATH-}:" in *":$PREFIX/usr/share/man:"*) ;; *) export MANPATH="$PREFIX/usr/share/man:${MANPATH-}" ;; esac',
    'case ":${LD_LIBRARY_PATH-}:" in *":$PREFIX/lib:"*) ;; *) export LD_LIBRARY_PATH="$PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ;; esac',
    'if ! command -v getat >/dev/null 2>&1; then getat() { command yhwh get at "$@"; }; fi',
    'if ! command -v setat >/dev/null 2>&1; then setat() { command yhwh set at "$@"; }; fi',
    `if [ -n "\${BASH_VERSION-}" ] && command -v complete >/dev/null 2>&1 && [ -r ${bashCompletion} ]; then . ${bashCompletion}; fi`,
    `if [ -n "\${ZSH_VERSION-}" ] && [ -r ${zshCompletion} ]; then`,
    '  if ! command -v compdef >/dev/null 2>&1 && [[ -o interactive ]]; then autoload -Uz compinit && compinit; fi',
    `  if command -v compdef >/dev/null 2>&1; then . ${zshCompletion}; fi`,
    'fi', '__yhwh_bshrc_loaded=1', end, ''].join('\n');
}

async function installBshrc({ home = os.homedir(), prefix, env = process.env }) {
  const filename = bshrcFile(home);
  const managed = shellSetup(prefix, env);
  await changeBshrc(filename, source => {
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const lines = source.split(/\r?\n/);
    const start = lines.indexOf(begin), stop = lines.indexOf(end);
    if (start < 0 && stop < 0) return source + (source.endsWith('\n') || !source ? '' : newline) + managed.replaceAll('\n', newline);
    if (start < 0 || stop <= start || start !== lines.lastIndexOf(begin) || stop !== lines.lastIndexOf(end)) {
      throw new Error(`${filename} has an incomplete YHWH shell setup block. Open it in the editor to repair it.`);
    }
    lines.splice(start, stop - start + 1, ...managed.trimEnd().split('\n'));
    return lines.join(newline);
  });
  return filename;
}

async function bshrcStatus(filename = bshrcFile()) {
  const source = await readBshrc(filename);
  const lines = source?.split(/\r?\n/) || [];
  return { filename, exists: source !== null, installed: lines.includes(begin) && lines.includes(end) };
}

module.exports = { bshrcFile, readBshrc, changeBshrc, installBshrc, bshrcStatus };
