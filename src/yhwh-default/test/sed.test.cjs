const assert = require('node:assert/strict');
const { posix: path } = require('node:path');
const test = require('node:test');
const { applyRenames, checkRenames, substituteNames } = require('../src/sed-renames.mjs');

function fixture(original) {
  const files = new Map(Object.entries(original));
  return {
    files,
    list: directory => [...files.keys()].filter(filename => path.dirname(filename) === directory)
      .map(filename => ({ name: path.basename(filename) })),
    async move(source, destination) {
      assert.ok(files.has(source));
      assert.ok(!files.has(destination));
      files.set(destination, files.get(source));
      files.delete(source);
    },
    temporaryPath: source => path.join(path.dirname(source), '.tmp'),
    basename: path.basename, join: path.join, parent: path.dirname,
    within: (filename, root) => filename === root || filename.startsWith(root === '/' ? '/' : root + '/'),
  };
}

const rename = (source, destination) => ({ source, destination });

test('sed substitutions repeat only with g and support Unix whole-match and capture syntax', () => {
  const names = ['draft-draft-a.md', 'Draft.txt'];
  assert.deepEqual(substituteNames(names, '(draft)', '[&]/\\1/\\&', 'i'), ['[draft]/draft/&-draft-a.md', '[Draft]/Draft/&.txt']);
  assert.deepEqual(substituteNames(names, 'draft-', '', 'g'), ['a.md', 'Draft.txt']);
  assert.throws(() => substituteNames(names, 'draft', '\\2', ''), /no capture group 2/);
});

test('rename preflight rejects hidden collisions, duplicate destinations and nested sources', async () => {
  const fs = fixture({ '/repo/a': 'A', '/repo/b': 'B', '/repo/.taken': 'hidden', '/repo/a/child': 'child' });
  await assert.rejects(checkRenames([rename('/repo/a', '/repo/.taken')], fs), /already exists/);
  await assert.rejects(checkRenames([rename('/repo/a', '/repo/c'), rename('/repo/b', '/repo/c')], fs), /More than one item/);
  await assert.rejects(checkRenames([rename('/repo/a', '/repo/c'), rename('/repo/a/child', '/repo/a/other')], fs), /either a folder or items inside it/);
});

test('rename moves chains and cycles without overwriting another item', async () => {
  const fs = fixture({ '/repo/a': 'A', '/repo/b': 'B', '/repo/x': 'X', '/repo/y': 'Y' });
  const items = [rename('/repo/a', '/repo/b'), rename('/repo/b', '/repo/c'), rename('/repo/x', '/repo/y'), rename('/repo/y', '/repo/x')];
  await checkRenames(items, fs);
  await applyRenames(items, fs);
  assert.deepEqual(Object.fromEntries(fs.files), { '/repo/b': 'A', '/repo/c': 'B', '/repo/x': 'Y', '/repo/y': 'X' });
});

test('a late collision rolls back earlier moves and reports a blocked recovery path', async () => {
  const items = [rename('/repo/a', '/repo/b'), rename('/repo/b', '/repo/c')];
  for (const blockRollback of [false, true]) {
    const fs = fixture({ '/repo/a': 'A', '/repo/b': 'B' });
    const move = async (source, destination) => {
      if (source === '/repo/a' || (blockRollback && source === '/repo/c')) throw new Error('Destination appeared during rename.');
      await fs.move(source, destination);
    };
    await assert.rejects(applyRenames(items, { ...fs, move }), error => {
      assert.match(error.message, /Destination appeared/);
      if (blockRollback) assert.match(error.message, /Current paths: \/repo\/c/);
      return true;
    });
    const second = blockRollback ? '/repo/c' : '/repo/b';
    assert.deepEqual(Object.fromEntries(fs.files), { '/repo/a': 'A', [second]: 'B' });
  }
});
