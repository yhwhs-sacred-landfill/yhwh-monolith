const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { search } = require('../yhwh-default/app/grep.cjs');
const { createGrepJobs } = require('../lib/grep-search.mjs');

test('grep handles PCRE and finds complete paths containing colons and newlines', { skip: process.platform === 'win32' }, async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-grep-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const folder = path.join(cwd, 'subfolder');
  const note = path.join(folder, '-e:odd\nname.md');
  const reference = path.join(cwd, 'reference.md');
  await fs.mkdir(folder);
  await fs.writeFile(note, 'first\ncode:123\n');
  await fs.utimes(note, new Date(100), new Date(100));
  await fs.writeFile(reference, 'code:456\n');
  await fs.writeFile(path.join(cwd, '.hidden.md'), 'code:789\n');
  const run = (mode, pattern, more) => search({ cwd }, { mode, pattern, ...more }, new AbortController().signal);
  let contents;
  try {
    contents = await run('contents', '(?<=code:)\\d+', { extension: 'md', time: { field: 'modified', comparison: 'older', reference } });
  } catch (error) {
    if (error.message.startsWith('Install ripgrep')) { t.skip('PCRE2 host tools unavailable'); return; }
    throw error;
  }
  assert.deepEqual(contents.matches, [{ path: note, directory: false, line: 2, text: 'code:123' }]);
  assert.deepEqual((await run('path', '\\nname\\.md$')).matches, [{ path: note, directory: false }]);
  assert.deepEqual((await run('path', '\\.md$', { recursive: false })).matches, [{ path: reference, directory: false }]);
  await assert.rejects(run('path', '('), /parenthesis/i);
});

test('replacing and cancelling a tab search keeps other tabs running', async () => {
  const jobs = createGrepJobs();
  const waitForAbort = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  const pending = jobs.start('a', 'tab-a', waitForAbort);
  const otherTab = jobs.start('b', 'tab-b', signal => Promise.resolve({ active: !signal.aborted }));
  const replacement = jobs.start('c', 'tab-a', waitForAbort);
  assert.deepEqual(await pending, { matches: [], cancelled: true });
  jobs.cancelTab('tab-a');
  assert.deepEqual(await replacement, { matches: [], cancelled: true });
  assert.deepEqual(await otherTab, { active: true });
});

test('find filters work without a regex and respect a tab’s folder boundary', { skip: process.platform === 'win32' }, async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-find-'));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const cwd = path.join(parent, 'folder');
  const visible = path.join(cwd, 'plain');
  const outside = path.join(parent, 'elsewhere');
  await fs.mkdir(cwd);
  await fs.writeFile(visible, '12');
  await fs.writeFile(outside, '34');
  await fs.symlink(outside, path.join(cwd, 'link'));
  const run = extra => search({ cwd, worldRoot: cwd, worldName: 'folder' }, { mode: 'path', pattern: '', ...extra }, new AbortController().signal);
  assert.deepEqual((await run({ minBytes: 2, maxBytes: 2, type: 'file' })).matches, [{ path: visible, directory: false }]);
  await assert.rejects(run({ paths: [outside] }), /inside the current folder view/);
});
