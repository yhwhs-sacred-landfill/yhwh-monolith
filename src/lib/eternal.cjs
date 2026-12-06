const fs = require('node:fs/promises');
const path = require('node:path');
const { executable } = require('./executable.cjs');
const paths = require('./paths.cjs');
const defaults = require('../../etc/default/defaults.json');

const codexPermissions = {
  'read-only': ['--sandbox', 'read-only', '--ask-for-approval', 'never'],
  'workspace-write': ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'],
  yolo: ['--dangerously-bypass-approvals-and-sandbox'],
};

async function eternalCommand(cwd, env, {
  agent = defaults.backend_agent,
  permissions = defaults.backend_permissions,
  reasoning = defaults.backend_reasoning,
  readOnly = false,
} = {}) {
  if (readOnly) {
    // Samuel needs a backend with an enforced read-only sandbox.
    agent = 'codex';
    permissions = 'read-only';
  }
  if (typeof agent !== 'string' || !agent.trim()) throw new Error('Enter a backend agent executable.');
  if (!Object.hasOwn(codexPermissions, permissions)) throw new Error('Invalid backend permissions.');
  if (!['low', 'medium', 'high', 'maximum'].includes(reasoning)) throw new Error('Invalid backend reasoning.');

  const codex = agent === 'codex';
  const name = codex ? env.YHWH_CODEX || (process.platform === 'win32' ? 'codex.exe' : 'codex') : agent;
  const search = (env.PATH || '').split(path.delimiter).map(directory => path.resolve(cwd, directory));
  const command = path.basename(name) === name ? name : path.resolve(cwd, name);
  const file = await executable(command, search).catch(() => {
    if (codex) throw new Error('Install Codex on PATH or set YHWH_CODEX to its executable.');
    throw new Error(`Install the Eternal backend ${name} on PATH or set Backend agent to its executable path.`);
  });
  const instructionFile = paths.etc('chat', 'AGENTS.md');
  if (!codex) return { file, args: [], env: {
    YHWH_BACKEND_PERMISSIONS: permissions,
    YHWH_BACKEND_REASONING: reasoning,
    YHWH_AGENT_INSTRUCTIONS: instructionFile,
  } };

  const instruction = await fs.readFile(instructionFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const args = instruction.trim() ? ['-c', 'developer_instructions=' + JSON.stringify(instruction)] : [];
  const effort = reasoning === 'maximum' ? 'max' : reasoning;
  args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort), ...codexPermissions[permissions]);
  return { file, args };
}

module.exports = { eternalCommand };
