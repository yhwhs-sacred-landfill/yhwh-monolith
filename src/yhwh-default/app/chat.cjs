const fs = require('node:fs/promises');
const path = require('node:path');
const { executable } = require('../../lib/executable.cjs');
const paths = require('../../lib/paths.cjs');

async function codexCommand(cwd, env, readOnly) {
  const name = env.YHWH_CODEX || (process.platform === 'win32' ? 'codex.exe' : 'codex');
  const search = (env.PATH || '').split(path.delimiter).map(directory => path.resolve(cwd, directory));
  const command = path.basename(name) === name ? name : path.resolve(cwd, name);
  const file = await executable(command, search).catch(() => {
    throw new Error('Install Codex on PATH or set YHWH_CODEX to its executable.');
  });
  const instruction = await fs.readFile(paths.etc('chat', 'AGENTS.md'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const args = instruction.trim() ? ['-c', 'developer_instructions=' + JSON.stringify(instruction)] : [];
  if (readOnly) args.push('--sandbox', 'read-only', '--ask-for-approval', 'never');
  return { file, args };
}

module.exports = { codexCommand };
