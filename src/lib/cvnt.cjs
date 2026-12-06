const { executable, systemDirs } = require('./executable.cjs');
const { openTerminal } = require('./native-terminal.cjs');

const sudoArgs = ['-i', '-u', 'root'];
const help = 'cvnt · Covenant\nUsage: cvnt | yhwh cvnt\nOpen a root login shell through system sudo. Type exit to return.';

async function sudo() {
  return executable('sudo', [...systemDirs, '/usr/local/bin'])
    .catch(() => { throw new Error('Covenant requires system sudo.'); });
}

async function main(args, execute) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) { console.log(help); return 0; }
  if (args.length) throw new Error('Usage: cvnt | yhwh cvnt');
  if (!process.getuid) throw new Error('Covenant requires a Unix host with system sudo.');
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run cvnt in an interactive terminal.');
  return execute(await sudo(), sudoArgs);
}

async function open() {
  if (!['linux', 'darwin'].includes(process.platform)) {
    throw new Error('Covenant opens a Unix root shell on Linux and macOS.');
  }
  return openTerminal(await sudo(), sudoArgs, 'Open a system terminal and run yhwh cvnt.');
}

module.exports = { main, open };
