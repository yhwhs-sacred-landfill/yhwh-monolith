const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { codexCommand } = require('../app/chat.cjs');
const paths = require('../../lib/paths.cjs');

test('Chat launches the installed Codex CLI with the bundled persona', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-codex-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const file = path.join(cwd, name);
  await fs.writeFile(file, '', { mode: 0o755 });

  const command = await codexCommand(cwd, { PATH: cwd }, false);
  const instructions = await fs.readFile(paths.etc('chat', 'AGENTS.md'), 'utf8');
  assert.match(instructions, /You are YHWH/);
  assert.deepEqual(command, {
    file,
    args: ['-c', 'developer_instructions=' + JSON.stringify(instructions)],
  });

  const readonly = await codexCommand(cwd, { YHWH_CODEX: './' + name }, true);
  assert.deepEqual(readonly, {
    file,
    args: [...command.args, '--sandbox', 'read-only', '--ask-for-approval', 'never'],
  });

  await assert.rejects(codexCommand(cwd, { YHWH_CODEX: 'missing-codex', PATH: cwd }), /Install Codex on PATH/);
});
