const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createName } = require('../lib/names.cjs');
const { listPrefixes, setPrefix } = require('../lib/prefixes.cjs');

async function workspace(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-names-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('all refers to one Bash implementation, and a conflict rolls back new files', async t => {
  const directory = await workspace(t);
  const place = await createName(directory, { kind: 'place', type: 'civ', name: 'my place' });
  assert.deepEqual(await fs.readdir(place.path), ['bin', 'etc', 'lib']);
  const result = await createName(place.path, { kind: 'thing', type: 'all', name: 'hello-world' });
  assert.equal(result.path, path.join(place.path, 'lib/bash/hello-world.sh'));
  const command = path.join(place.path, 'bin/hello-world');
  const entry = path.join(place.path, 'etc/hello-world');
  assert.match(await fs.readFile(command, 'utf8'), /lib\/bash\/hello-world\.sh/);
  assert.match(await fs.readFile(entry, 'utf8'), /lib\/bash\/hello-world\.sh/);
  if (process.platform !== 'win32') {
    assert.ok((await fs.stat(command)).mode & 0o100);
    assert.equal((await fs.stat(result.path)).mode & 0o111, 0);
  }
  await fs.writeFile(path.join(place.path, 'etc/taken'), 'keep this');
  await assert.rejects(createName(place.path, { kind: 'thing', type: 'all', name: 'taken' }), { code: 'EEXIST' });
  await assert.rejects(fs.stat(path.join(place.path, 'bin/taken')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(place.path, 'lib/bash/taken.sh')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(place.path, 'etc/taken'), 'utf8'), 'keep this');
});

test('prefix profile preserves order, supports an empty selection, and requires a civilized place', async t => {
  const directory = await workspace(t);
  const env = { HOME: directory, PREFIXES: '' };
  const first = await createName(directory, { kind: 'place', type: 'civ', name: 'first' });
  const second = await createName(directory, { kind: 'place', type: 'civ', name: 'second' });
  await assert.rejects(setPrefix(directory, true, env), /civilized/);
  assert.deepEqual(await listPrefixes(env), []);
  assert.deepEqual(await setPrefix(second.path, true, env), [second.path]);
  assert.deepEqual(await setPrefix(first.path, true, env), [second.path, first.path]);
  assert.deepEqual(await setPrefix(second.path, true, env), [second.path, first.path]);
  await setPrefix(first.path, false, env);
  await setPrefix(second.path, false, env);
  assert.deepEqual(await listPrefixes({ HOME: directory }), []);
});

test('agent skill names create a discoverable starter without overwriting an existing skill', async t => {
  const directory = await workspace(t);
  const skill = { kind: 'thing', type: 'skill', name: 'check-output', description: 'Check paths: "src/".' };
  const codex = await createName(directory, skill);
  assert.equal(codex.path, path.join(directory, '.agents/skills/check-output/SKILL.md'));
  const original = await fs.readFile(codex.path, 'utf8');
  assert.match(original, /^---\nname: "check-output"\ndescription: /);
  await assert.rejects(createName(directory, { ...skill, description: 'A different description.' }), { code: 'EEXIST' });
  assert.equal(await fs.readFile(codex.path, 'utf8'), original);
  const claude = await createName(directory, { ...skill, agent: 'claude' });
  assert.equal(claude.path, path.join(directory, '.claude/skills/check-output/SKILL.md'));
  await assert.rejects(createName(directory, { ...skill, name: '../etc' }), /single file or folder name/);
});
