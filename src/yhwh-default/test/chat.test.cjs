const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { eternalCommand } = require('../../lib/eternal.cjs');
const paths = require('../../lib/paths.cjs');

test('Eternal defaults to Codex with the bundled persona, YOLO mode and maximum reasoning', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-codex-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const file = path.join(cwd, name);
  await fs.writeFile(file, '', { mode: 0o755 });

  const command = await eternalCommand(cwd, { PATH: cwd });
  const instructions = await fs.readFile(paths.etc('chat', 'AGENTS.md'), 'utf8');
  assert.match(instructions, /You are YHWH/);
  assert.deepEqual(command, {
    file,
    args: [
      '-c', 'developer_instructions=' + JSON.stringify(instructions),
      '-c', 'model_reasoning_effort="max"', '--dangerously-bypass-approvals-and-sandbox',
    ],
  });

  const env = { YHWH_CODEX: './' + name };
  const workspace = await eternalCommand(cwd, env, { permissions: 'workspace-write', reasoning: 'medium' });
  assert.deepEqual(workspace, {
    file,
    args: [
      ...command.args.slice(0, 2), '-c', 'model_reasoning_effort="medium"',
      '--sandbox', 'workspace-write', '--ask-for-approval', 'on-request',
    ],
  });

  const samuel = await eternalCommand(cwd, env, { agent: 'other', permissions: 'yolo', readOnly: true });
  assert.deepEqual(samuel, {
    file,
    args: [...command.args.slice(0, -1), '--sandbox', 'read-only', '--ask-for-approval', 'never'],
  });

  await assert.rejects(eternalCommand(cwd, { YHWH_CODEX: 'missing-codex', PATH: cwd }), /Install Codex on PATH/);
});

test('Eternal passes backend-independent settings to a launcher on PATH', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-backend-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const agent = 'custom-backend';
  const file = path.join(cwd, agent);
  await fs.writeFile(file, '', { mode: 0o755 });

  const options = { agent, permissions: 'read-only', reasoning: 'high' };
  const command = await eternalCommand(cwd, { PATH: cwd }, options);
  assert.deepEqual(command, {
    file,
    args: [],
    env: {
      YHWH_BACKEND_PERMISSIONS: 'read-only',
      YHWH_BACKEND_REASONING: 'high',
      YHWH_AGENT_INSTRUCTIONS: paths.etc('chat', 'AGENTS.md'),
    },
  });
  assert.deepEqual(await eternalCommand(cwd, {}, { ...options, agent: file }), command);
  await assert.rejects(
    eternalCommand(cwd, { PATH: cwd }, { agent: 'missing-backend' }),
    /Install the Eternal backend missing-backend on PATH/,
  );
});
