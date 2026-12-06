const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('profile picture CLI preserves both defaults and independent overrides', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-profiles-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.resolve(__dirname, '../../..');
  const defaults = Object.fromEntries(['user', 'root'].map(role => [role, path.join(root, 'include', role + '.jpg')]));
  const commands = path.join(root, 'src/tools/yhwh-default.cjs');
  function avatar(...args) {
    return execFileSync(process.execPath, [commands, 'avatar', ...args], {
      env: { ...process.env, YHWH_CONFIG_HOME: directory },
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  assert.equal(avatar('get', 'user'), defaults.user);
  assert.equal(avatar('get', 'root'), defaults.root);
  await Promise.all(Object.values(defaults).map(filename => fs.access(filename)));
  const replacement = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII=',
    'base64',
  );
  const source = path.join(directory, 'selected image.png');
  await fs.writeFile(source, replacement);
  const override = avatar('set', 'user', source);
  await fs.unlink(source);
  assert.equal(avatar('get', 'user'), override);
  assert.deepEqual(await fs.readFile(override), replacement);
  assert.equal(avatar('get', 'root'), defaults.root);

  await fs.writeFile(source, 'not image data');
  assert.throws(() => avatar('set', 'user', source), /Choose a JPEG, PNG, GIF, or WebP profile picture/);
  assert.deepEqual(await fs.readFile(override), replacement);
  assert.equal(avatar('reset', 'user'), defaults.user);
  assert.equal(avatar('get', 'user'), defaults.user);
  assert.equal(avatar('get', 'root'), defaults.root);
});
