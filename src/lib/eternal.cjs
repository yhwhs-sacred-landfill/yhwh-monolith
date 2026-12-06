const fs = require('node:fs/promises');
const path = require('node:path');
const { executable } = require('./executable.cjs');
const paths = require('./paths.cjs');
const { eternalSession } = require('./eternal-mode.cjs');

const codexPermissions = {
  'read-only': ['--sandbox', 'read-only', '--ask-for-approval', 'never'],
  'workspace-write': ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'],
  yolo: ['--dangerously-bypass-approvals-and-sandbox'],
};

async function eternalCommand(cwd, env, options = {}) {
  const session = eternalSession({ uid: process.geteuid?.(), ...options });
  const { agent, permissions, reasoning, mode } = session;
  if (typeof agent !== 'string' || !agent.trim()) throw new Error('Enter a backend agent executable.');
  if (!Object.hasOwn(codexPermissions, permissions)) throw new Error('Invalid backend permissions.');
  if (!['low', 'medium', 'high', 'maximum'].includes(reasoning)) throw new Error('Invalid backend reasoning.');

  const codex = agent === 'codex';
  const claude = agent === 'claude';
  if (claude && mode === 'exodus') throw new Error('Claude Code requires a non-root account for YOLO. Choose Codex for Exodus.');
  const binary = name => process.platform === 'win32' ? name + '.exe' : name;
  const name = codex ? env.YHWH_CODEX || binary(agent) : claude ? env.YHWH_CLAUDE || binary(agent) : agent;
  const search = (env.PATH || '').split(path.delimiter).map(directory => path.resolve(cwd, directory));
  const command = path.basename(name) === name ? name : path.resolve(cwd, name);
  const file = await executable(command, search).catch(() => {
    if (codex) throw new Error('Install Codex on PATH or set YHWH_CODEX to its executable.');
    if (claude) throw new Error('Install Claude Code on PATH or set YHWH_CLAUDE to its executable.');
    throw new Error(`Install the Eternal backend ${name} on PATH or set Backend agent to its executable path.`);
  });
  const instructionFile = paths.etc('chat', 'AGENTS.md');
  const modeFile = paths.etc('chat', `${mode}.md`);
  if (!codex && !claude) return { file, args: [], session, env: {
    YHWH_MODE: mode,
    YHWH_BACKEND_PERMISSIONS: permissions,
    YHWH_BACKEND_REASONING: reasoning,
    YHWH_AGENT_INSTRUCTIONS: instructionFile,
    YHWH_MODE_INSTRUCTIONS: modeFile,
  } };

  const [base, persona] = await Promise.all([instructionFile, modeFile].map(filename => fs.readFile(filename, 'utf8')));
  const instructions = base.trimEnd() + '\n\n' + persona;
  const effort = reasoning === 'maximum' ? 'max' : reasoning;
  const args = codex
    ? ['-c', 'developer_instructions=' + JSON.stringify(instructions), '-c', 'model_reasoning_effort=' + JSON.stringify(effort), ...codexPermissions[permissions]]
    : ['--append-system-prompt', instructions, '--effort', effort, '--permission-mode', 'bypassPermissions',
      '--settings', JSON.stringify({ sandbox: { enabled: false } })];
  return { file, args, session };
}

module.exports = { eternalCommand };
