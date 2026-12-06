const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createVerseLibrary } = require('../../lib/verse-library.cjs');
const defaults = require('../../../etc/default/defaults.json');
const words = require('../../../etc/default/words.json');
const modulePromise = import('../src/bridge.mjs');
function memoryStorage() {
  const files = new Map([['/', { directory: true, modified: 1, size: 0 }]]), state = new Map();
  return {
    files, state, init: async () => {},
    stat: async path => files.get(path) || null,
    list: async path => [...files].filter(([name]) => name !== path && name.slice(0, name.lastIndexOf('/')) === path.replace(/\/$/, '')).map(([name, stat]) => ({ ...stat, name: name.split('/').at(-1), path: name })),
    read: async path => { if (!files.has(path)) throw new Error('ENOENT'); return files.get(path).bytes; },
    write: async (path, bytes) => { files.set(path, { bytes, size: bytes.length, directory: false, modified: 1 }); },
    mkdir: async path => files.set(path, { directory: true, modified: 1, size: 0 }),
    remove: async path => files.delete(path),
    move: async (source, target) => { for (const [name, value] of [...files]) if (name === source || name.startsWith(source + '/')) { files.set(target + name.slice(source.length), value); files.delete(name); } },
    copy: async (source, target) => { for (const [name, value] of [...files]) if (name === source || name.startsWith(source + '/')) files.set(target + name.slice(source.length), structuredClone(value)); },
    loadState: async (name, fallback) => structuredClone(state.get(name) ?? fallback),
    saveState: async (name, value) => state.set(name, structuredClone(value)),
    loadText: async name => state.get(name) || '',
    appendText: async (name, text) => state.set(name, (state.get(name) || '') + text),
  };
}
async function fixture(storage = memoryStorage(), platform = 'android') {
  const { createMobileBridge } = await modulePromise;
  const bridge = createMobileBridge({ storage, defaults, words, platform, verses: {}, builtinPlugins: [], clipboard: async () => {}, share: async () => {}, external: async () => {}, choose: async () => null });
  await bridge.call('bootstrap'); await bridge.call('focus:new', 'one', '/');
  return { bridge, storage, call: bridge.call };
}

async function diskFilesystem(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-storage-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filename = target => path.join(root, target.directory, target.path);
  const filesystem = {
    getUri: async target => ({ uri: pathToFileURL(filename(target)).href }),
    async stat(target) {
      const stat = await fs.stat(filename(target));
      return { type: stat.isDirectory() ? 'directory' : 'file', size: stat.size, mtime: stat.mtimeMs };
    },
    async readdir(target) {
      const names = await fs.readdir(filename(target));
      return { files: await Promise.all(names.map(async name => ({
        name, ...await filesystem.stat({ ...target, path: path.join(target.path, name) }),
      }))) };
    },
    mkdir: target => fs.mkdir(filename(target), { recursive: target.recursive }),
    rmdir: target => fs.rm(filename(target), { recursive: target.recursive }),
    readFile: async target => ({ data: await fs.readFile(filename(target), target.encoding || 'base64') }),
    async writeFile(target) {
      const file = filename(target);
      if (target.recursive) await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, target.data, target.encoding || 'base64');
    },
    rename: ({ directory, from, toDirectory = directory, to }) => fs.rename(path.join(root, directory, from), path.join(root, toDirectory, to)),
    copy: ({ directory, from, toDirectory = directory, to }) => fs.copyFile(path.join(root, directory, from), path.join(root, toDirectory, to), fs.constants.COPYFILE_EXCL),
  };
  return filesystem;
}

test('Android opens real shared storage after a grant and keeps legacy files at their existing paths', async t => {
  const { createStorage } = await import('../src/storage.mjs');
  const { createInitial } = await import('../../lib/initial.mjs');
  const filesystem = await diskFilesystem(t);
  await filesystem.writeFile({ directory: 'DATA', path: 'YHWH/old.md', data: 'Old note', encoding: 'utf8', recursive: true });
  await filesystem.mkdir({ directory: 'EXTERNAL_STORAGE', path: 'Download', recursive: true });
  const uri = (await filesystem.getUri({ directory: 'EXTERNAL_STORAGE', path: '' })).uri;
  let granted = false;
  const android = {
    sharedStorage: async () => ({ available: true, uri: granted ? uri : undefined }),
    requestSharedStorage: async () => { granted = true; },
  };
  const storage = createStorage('android', { android, filesystem });
  const { call } = await fixture(storage);
  const initial = createInitial({
    get home() { return storage.home; },
    shellHome: '/',
    cwd: () => '/',
    read: file => call('file:read', file),
    listWords: () => call('shell:prefix', 'one', 'words'),
    stat: file => call('path:stat', file),
    navigate: directory => call('navigate', 'one', directory),
  });
  assert.equal((await call('bootstrap')).initial.path, '/');
  await assert.rejects(call('path:stat', '/sdcard/Download'), /Grant shared storage/);
  assert.equal(await storage.requestSharedStorage(), '/sdcard');
  const boot = await call('bootstrap');
  assert.equal(boot.initial.path, '/sdcard');
  assert.equal(boot.home, '/sdcard');
  assert.equal(boot.samuel, false);
  assert.match(await call('chat', 'one', { directory: '/sdcard' }, [{ content: 'Where am I?' }], [], 100), /\/sdcard, Abe/);
  const shared = await call('navigate', 'one', '/sdcard');
  assert.equal(shared.config.values.file_manager, 'true');
  assert.deepEqual(shared.entries.map(entry => entry.path), ['/sdcard/Download']);
  assert.equal((await initial.run('cd ~')).text, '/sdcard');
  assert.equal(initial.rcPath, '/.initialrc');
  await call('file:save', '/sdcard/Download/note #1.md', 'Shared note');
  assert.equal((await filesystem.readFile({ directory: 'EXTERNAL_STORAGE', path: 'Download/note #1.md', encoding: 'utf8' })).data, 'Shared note');
  assert.equal(storage.mediaURI('/sdcard/Download/note #1.md'), uri + '/Download/note%20%231.md');
  assert.deepEqual((await call('navigate', 'one', '..')).entries.map(entry => entry.path), ['/sdcard', '/old.md']);
  await call('file:copy', '/old.md', '/sdcard/Download/old.md');
  await call('file:move', '/sdcard/Download/old.md', '/moved.md');
  assert.equal((await call('file:read', '/moved.md')).content, 'Old note');
  assert.equal(await storage.stat('/sdcard/Download/old.md'), null);
  await call('file:copy', '/moved.md', '/sdcard/Download/old.md');
  await call('file:trash', '/sdcard/Download/old.md');
  assert.equal((await storage.list('/sdcard/.Trash')).length, 1);
  assert.equal((await call('file:read', '/old.md')).content, 'Old note');
  await call('settings:save', { default_directory: '/sdcard/Download' });
  granted = false;
  const reopened = createStorage('android', { android, filesystem });
  const { call: resume } = await fixture(reopened);
  assert.equal((await resume('bootstrap')).initial.path, '/');
  assert.equal((await resume('bootstrap')).samuel, true);
  await assert.rejects(resume('file:save', '/sdcard/Download/note #1.md', 'Wrong location'), /Grant shared storage/);
  assert.equal((await resume('file:read', '/old.md')).content, 'Old note');
});

test('Files-picked iOS folders keep their own paths and handle in-place edits', async t => {
  const { createStorage } = await import('../src/storage.mjs');
  const filesystem = await diskFilesystem(t);
  await filesystem.mkdir({ directory: 'DATA', path: 'Notes', recursive: true });
  await filesystem.mkdir({ directory: 'PICKED', path: '', recursive: true });
  const uri = (await filesystem.getUri({ directory: 'PICKED', path: '' })).uri;
  let picked = false;
  const folders = {
    locations: async () => ({ folders: picked ? [{ id: 'picked', name: 'Notes', uri }] : [] }),
    pick: async () => { picked = true; return { id: 'picked' }; },
    access: ({ operation, ...target }) => filesystem[operation]({ ...target, directory: 'PICKED' }),
  };
  const storage = createStorage('ios', { folders, filesystem });
  const { call } = await fixture(storage, 'ios');
  assert.equal((await call('bootstrap')).initial.path, '/');
  const pick = folders.pick;
  folders.pick = async () => undefined;
  assert.equal(await storage.openFolder(), null);
  folders.pick = pick;
  assert.equal(await storage.openFolder(), '/Notes-2');
  await call('file:save', '/Notes-2/note.md', 'Picked folder');
  assert.equal((await filesystem.readFile({ directory: 'PICKED', path: 'note.md', encoding: 'utf8' })).data, 'Picked folder');
  assert.deepEqual((await storage.list('/')).map(item => item.path), ['/Notes', '/Notes-2']);
  await assert.rejects(call('file:trash', '/Notes-2'), /storage root/);
  const { call: resume } = await fixture(createStorage('ios', { folders, filesystem }), 'ios');
  assert.equal((await resume('file:read', '/Notes-2/note.md')).content, 'Picked folder');
  assert.equal((await resume('path:stat', '/Notes')).directory, true);
});
test('mobile saves key directives in workspace .bshrc and rejects stale edits', async () => {
  const { call, storage } = await fixture();
  const source = '# My keyboard shortcuts\r\n';
  await call('file:save', '/.bshrc', source);
  await call('keys:save', 'one', 'f8', 'bind', 'focus-files', null, 'editor');
  assert.equal((await call('file:read', '/.bshrc')).content, source + '# yhwh-key f8 focus-files editor\r\n');
  const { call: resumed } = await fixture(storage);
  const [binding] = (await resumed('list', 'one')).config.keys.bindings;
  assert.equal(binding.command, 'focus-files');
  assert.equal(binding.when, 'editor');
  await assert.rejects(resumed('keys:save', 'one', 'f8', 'disable', '', null, ''), /changed on disk/);
  await resumed('keys:save', 'one', 'f8', 'disable', '', binding, '');
  const [disabled] = (await resumed('list', 'one')).config.keys.bindings;
  assert.equal(disabled.kind, 'disabled');
  await resumed('keys:save', 'one', 'f8', 'reset', '', disabled, '');
  assert.equal((await resumed('file:read', '/.bshrc')).content, source);
});

test('logical paths stay inside the workspace', async () => {
  const { normalize } = await modulePromise;
  assert.equal(normalize('notes/../a.md'), '/a.md');
  assert.equal(normalize('/'), '/');
  assert.equal(normalize('../../outside', '/notes'), '/outside');
  for (const value of ['a\0b', 'a\\b']) assert.throws(() => normalize(value));
});
test('external file opening and explicit sharing pass the saved workspace path to the adapter', async () => {
  const { createMobileBridge } = await modulePromise;
  const actions = [];
  const bridge = createMobileBridge({ share: (...args) => actions.push(args) });
  await bridge.call('file:external', 'notes/../report.pdf');
  await bridge.call('file:external', '/report.pdf', { shareOnly: true });
  assert.deepEqual(actions, [
    ['/report.pdf', undefined],
    ['/report.pdf', { shareOnly: true }],
  ]);
});
test('Yue remembers both Joshes offline and still answers workspace questions', async () => {
  const { call } = await fixture(memoryStorage(), 'web'), messages = [];
  const ask = async content => {
    messages.push({ role: 'user', content });
    const reply = await call('chat', 'one', { directory: '/' }, messages, [], 140);
    messages.push({ role: 'assistant', content: reply });
    return reply;
  };
  assert.match(await ask('Where was Jesus at Jericho?'), /Josh, remember Jericho.*XP\? IX\?/);
  assert.match(await ask('And Rahab?'), /Rahab.*Josh.*Mary Magdalene/);
  assert.match(await ask('Tell me about the tomb'), /Jericho.*tomb.*remember when we did both/);
  assert.match(await ask('Where am I?'), /You’re in \/, Josh/);
});
test('Samuel is the Android fallback, and Files-visible iOS Documents starts in Abe mode', async () => {
  const { call: android } = await fixture(memoryStorage(), 'android');
  assert.equal((await android('bootstrap')).samuel, true);
  const ask = (call, content, energy) => call('chat', 'one', { directory: '/' }, [{ role: 'user', content }], [], energy);
  assert.match(await ask(android, 'Where am I?', 140), /You’re in \/, Dave/);
  assert.match(await ask(android, 'Can you change a file?', 140), /behind the glass, Dave/);
  const { call: ios } = await fixture(memoryStorage(), 'ios');
  assert.equal((await ios('bootstrap')).samuel, false);
  assert.match(await ask(ios, 'Where am I?', 100), /You’re in \/, Abe/);
  const { call, storage } = await fixture(memoryStorage(), 'web');
  assert.equal((await call('bootstrap')).samuel, false);
  await storage.mkdir('/example');
  const folder = await call('world:enter', 'one', '/example');
  assert.equal(folder.worldRoot, '/example');
  assert.equal(Boolean(folder.samuel), false);
});
test('native app schemes without randomUUID still get valid unique IDs', async t => {
  const { randomUUID } = await import('../../lib/random-uuid.mjs');
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.getter(globalThis, 'crypto', () => ({ getRandomValues }));
  const ids = new Set(Array.from({ length: 8 }, randomUUID));
  assert.equal(ids.size, 8);
  for (const id of ids) assert.match(id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
});
test('the tab anchor and folder actions use ordinary directories and independent tabs', async () => {
  const { bridge, call, storage } = await fixture();
  await storage.mkdir('/outside repo');
  await call('focus:new', 'two', '/outside repo');
  const changes = [];
  bridge.on('anchor-changed', event => changes.push(event));
  await call('@-set', 'one', '/outside repo');
  await call('@-set', 'two', '/');
  assert.equal(await call('@-get', 'one'), '/outside repo');
  assert.equal(await call('@-get', 'two'), '/');
  assert.equal((await call('list', 'one')).cwd, '/');
  assert.equal((await call('list', 'two')).cwd, '/outside repo');
  assert.deepEqual(await storage.list('/outside repo'), []);
  assert.deepEqual(changes, [{ id: 'one', anchor: '/outside repo' }, { id: 'two', anchor: '/' }]);
  await assert.rejects(call('@-set', 'one', '/missing'), /existing directory/);
  const config = '/.yhwh/etc/folder-menu';
  await storage.mkdir(config);
  await storage.write(`${config}/Greetings.txt`, new TextEncoder().encode('Hello, Abe.'));
  assert.deepEqual(await call('folder-menu:list'), [{ name: 'Greetings.txt', label: 'Greetings' }]);
  assert.deepEqual(await call('folder-menu:run', 'one', 'Greetings.txt'), { stdout: 'Hello, Abe.' });
  await call('focus:close', 'one');
  await assert.rejects(call('@-get', 'one'), /closed/);
});
test('mobile creates places and scoped names, persists enabled prefixes, and protects existing files', async () => {
  const { storage, call } = await fixture();
  const create = (kind, type, name, directory) => call('name:create', 'one', { kind, type, name, directory });
  assert.deepEqual(await create('place', 'civ', 'Workshop'), { path: '/Workshop', directory: true });
  assert.deepEqual((await storage.list('/Workshop')).map(entry => entry.name), ['bin', 'lib', 'etc']);
  assert.deepEqual(await create('place', 'studio', 'Another place'), { path: '/Another place', directory: true });
  assert.equal((await call('file:read', '/Another place/.arch')).content, 'studio\n');
  await assert.rejects(call('prefix:set', 'one', '/Another place', true), /bin, lib, and etc/);
  assert.deepEqual(await call('prefix:set', 'one', '/Workshop', true), ['/Workshop']);
  const { call: reopened } = await fixture(storage);
  assert.deepEqual(await reopened('prefix:list', 'one'), ['/Workshop']);

  assert.deepEqual(await create('thing', 'all', 'hello', '/Workshop'), { path: '/Workshop/lib/bash/hello.sh', directory: false });
  assert.match((await call('file:read', '/Workshop/lib/bash/hello.sh')).content, /^hello\(\)/);
  assert.match((await call('file:read', '/Workshop/bin/hello')).content, /^#!\/usr\/bin\/env bash/);
  assert.match((await call('file:read', '/Workshop/etc/hello')).content, /lib\/bash\/hello.sh/);
  assert.equal((await call('shell:prefix', 'one', 'words')).find(entry => entry.name === 'hello').path, '/Workshop/bin/hello');
  await storage.write('/Workshop/bin/portable', new TextEncoder().encode('#!initial\necho Hello, Abe.'));
  const { createInitial } = await import('../../lib/initial.mjs');
  const initial = createInitial({
    home: '/', cwd: () => '/', listWords: () => call('shell:prefix', 'one', 'words'),
    read: filename => call('file:read', filename),
  });
  assert.equal((await initial.run('portable')).text, 'Hello, Abe.');
  await assert.rejects(initial.run('hello'), /native interpreter/);
  await assert.rejects(create('thing', 'all', 'hello', '/Workshop'), /exists/);
  await assert.rejects(create('place', 'none', '../escape'), /single file or folder name/);
  assert.deepEqual(await call('prefix:set', 'one', '/Workshop', false), []);

  await call('focus:new', 'folder', '/');
  const folder = await call('world:enter', 'folder', '/Workshop');
  assert.equal(folder.worldRoot, '/Workshop');
  assert.equal((await call('navigate', 'folder', '/')).cwd, '/Workshop');
  await assert.rejects(call('name:create', 'folder', { kind: 'thing', type: 'plain', name: 'escape', directory: '/' }), /inside the current view/);
  assert.equal((await call('list', 'one')).worldRoot, null);
  assert.equal((await call('world:leave', 'folder')).cwd, '/');
});
test('mobile preserves shell prefix files when opening the profile', async () => {
  const { storage, call } = await fixture();
  assert.equal(await call('shell:prefix', 'one', 'bin'), '/bin');
  assert.ok((await storage.stat('/bin')).directory);
  const profile = await call('shell:prefix', 'one', 'profile');
  assert.equal(profile, '/.yhwh/etc/profile');
  await storage.write(profile, new TextEncoder().encode('yhwh_bin=tools\n'));
  await call('shell:prefix', 'one', 'profile');
  assert.equal((await call('file:read', profile)).content, 'yhwh_bin=tools\n');
});
test('files preserve UTF-8 and CRLF and reject conflicting changes even at the same timestamp', async () => {
  const { storage, call } = await fixture();
  await storage.write('/note.md', new TextEncoder().encode('שלום\r\nhello\r\n'));
  const original = await call('file:read', '/note.md');
  assert.equal(original.language, 'markdown'); assert.equal(original.newline, '\r\n');
  await storage.write(original.path, new TextEncoder().encode('changed on disk'));
  await assert.rejects(call('file:save', original.path, 'my edit', original.modified), /changed/);
  await call('file:save', original.path, original.content, original.modified, true);
  assert.equal((await call('file:read', original.path)).content, original.content);
  storage.files.delete(original.path);
  await assert.rejects(call('file:save', original.path, 'lost', original.modified), /removed/);
});
test('binary, non-UTF8, oversized and PDF documents never become editable text', async () => {
  const { storage, call } = await fixture();
  for (const [name, bytes] of [['binary', [65, 0, 66]], ['bad.txt', [255, 254]], ['document.dat', [0, 66]]]) {
    await storage.write('/' + name, new Uint8Array(bytes)); assert.equal((await call('file:read', '/' + name)).kind, 'binary');
  }
  storage.files.set('/huge.txt', { size: 17000000, modified: 1 });
  assert.equal((await call('file:read', '/huge.txt')).kind, 'binary');
});
test('native media viewers stream files and other attachments still delegate', async () => {
  const { storage, call } = await fixture();
  const read = storage.read;
  storage.read = async () => { throw new Error('Attachment data should be left to the native opener.'); };
  for (const name of ['picture.svg', 'table.csv', 'table.tsv', 'book.xlsx', 'movie.mp4', 'sound.wav']) {
    await storage.write('/' + name, new TextEncoder().encode('Attachment bytes'));
    const file = await call('file:read', '/' + name);
    assert.equal(file.kind, { 'picture.svg': 'image', 'movie.mp4': 'video' }[name] || 'binary', name);
    assert.equal(file.content, undefined, name); assert.equal(file.bytes, undefined, name);
  }
  storage.read = read;
  await storage.write('/preview.pdf', new TextEncoder().encode('%PDF-1.4\n'));
  assert.equal((await call('file:read', '/preview.pdf')).kind, 'pdf');
  const browser = await fixture(storage, 'web');
  assert.deepEqual((await browser.call('file:read', '/movie.mp4')).bytes, await read('/movie.mp4'));
});
test('mobile song playback shuffles available files, keeps the current track and can stop', async t => {
  const { storage, bridge, call } = await fixture();
  let audio, state;
  const previousAudio = globalThis.Audio;
  globalThis.Audio = class {
    currentTime = 0;
    duration = 180;
    constructor() { audio = this; }
    async play() { this.onplay(); }
    pause() { this.onpause(); }
    removeAttribute(name) { delete this[name]; }
    load() {}
  };
  t.after(() => {
    if (previousAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = previousAudio;
  });
  t.mock.method(Math, 'random', () => 0);
  bridge.on('song:state', value => { state = value; });
  for (const id of ['genesis', 'exodus', 'chandelier']) {
    await storage.write(`/YHWH Songs/${id}.mp3`, new Uint8Array());
  }
  await storage.mkdir('/YHWH Songs/dawkins.mp3');

  await call('song:control', 'start', 'genesis');
  assert.equal(state.id, 'genesis');
  assert.equal(state.repeat, 'all');
  await audio.onended();
  assert.equal(state.id, 'exodus');
  await call('song:control', 'seek', 42);
  const source = audio.src;
  await call('song:control', 'repeat', 'one');
  assert.equal(audio.loop, true);
  await call('song:control', 'repeat', 'shuffle');
  assert.equal(state.repeat, 'shuffle');
  assert.equal(state.id, 'exodus');
  assert.equal(state.position, 42);
  assert.equal(audio.src, source);
  assert.equal(audio.loop, false);

  for (const id of ['chandelier', 'spread-sheet-music', 'genesis', 'exodus', 'chandelier']) {
    await audio.onended();
    assert.equal(state.id, id);
  }
  await call('song:control', 'repeat', 'all');
  await audio.onended();
  assert.equal(state.id, 'spread-sheet-music');
  await audio.onended();
  assert.equal(state.id, 'genesis');
  await audio.onended();
  assert.equal(state.id, 'exodus');
  await audio.onended();
  assert.equal(state.id, 'chandelier');
  await call('song:control', 'stop');
  assert.equal(state, null);
  assert.equal(audio.src, undefined);

  await call('song:control', 'start', 'genesis', 'shuffle');
  assert.equal(state.id, 'genesis');
  assert.equal(state.repeat, 'shuffle');
  await call('song:control', 'select', 'yue', 'all', 'spread-sheet-music');
  assert.equal(state.id, 'spread-sheet-music');
  assert.equal(audio.src, await call('song:video', 'spread-sheet-music'));
  assert.match(audio.src, /\/assets\/songs\/spread-sheet-music\.mp4$/);
  await call('song:control', 'pause');
  assert.equal(state.paused, true);
  await call('song:control', 'stop');
});
test('mobile remembers manual language rules and appends explanations in plain text', async () => {
  const { ruleFile, feedbackFile } = require('../../lib/editor-language.mjs');
  const { storage, call } = await fixture();
  await storage.write('/script', new TextEncoder().encode('#!/bin/sh\ntrue\n'));
  assert.equal((await call('file:read', '/script')).language, 'shell');
  await Promise.all([
    call('editor:language-feedback', { filename: '/script', mime: 'application/octet-stream', detected: 'shell', selected: 'plain', explanation: 'Read the raw text.\nKeep this line.' }),
    call('editor:language-rule', '/script', 'plain', 'filename'),
  ]);
  assert.match(await storage.loadText(feedbackFile), /\t\/script\tapplication\/octet-stream\tshell\tplain\tRead the raw text\.\\nKeep this line\.\n$/);
  assert.equal(await storage.loadText(ruleFile), 'filename\tscript\tplain\n');
  const { call: reopened } = await fixture(storage);
  assert.equal((await reopened('file:read', '/script')).language, 'plain');
});
test('create is exclusive under concurrent calls and failed writes do not block later operations', async () => {
  const { call } = await fixture();
  const results = await Promise.allSettled([call('file:create', '/a'), call('file:create', '/a')]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  await call('file:create', '/b');
  await assert.rejects(call('file:move', '/a', '/b'), /already exists/);
  await call('file:move', '/a', '/c');
});
test('trash is recoverable and directory self-moves/copies are rejected', async () => {
  const { call, storage } = await fixture();
  await call('file:create', '/folder', true); await call('file:create', '/folder/a');
  await assert.rejects(call('file:move', '/folder', '/folder/child'), /itself/);
  await assert.rejects(call('file:copy', '/folder', '/folder/child'), /itself/);
  await call('file:trash', '/folder');
  assert.equal(await storage.stat('/folder'), null);
  const items = await storage.list('/.Trash'); assert.equal(items.length, 1);
  await call('file:move', items[0].path, '/restored'); assert.ok(await storage.stat('/restored/a'));
});
test('directory-scoped settings and character overrides survive relaunch and preserve global defaults', async () => {
  const { call, storage } = await fixture();
  await call('file:create', '/notes', true);
  await call('settings:save', { font_size: '20' }); await call('settings:save', { font_size: '24' }, '/notes');
  await call('words:save', { welcomeTitle: 'On a phone' });
  const { call: reopened } = await fixture(storage);
  assert.equal((await reopened('bootstrap')).words.welcomeTitle, 'On a phone');
  assert.equal((await reopened('navigate', 'one', '/notes')).config.values.font_size, '24');
  assert.equal((await reopened('navigate', 'one', '/')).config.values.font_size, '20');
});
test('unsupported platform services and future unknown operations fail explicitly', async () => {
  const { call } = await fixture();
  for (const operation of ['config:open', 'a-new-desktop-feature']) await assert.rejects(call(operation), /desktop|mobile/i);
  await assert.rejects(call('shell:covenant'), /Unix terminal with system sudo/);
  await assert.rejects(call('external', 'javascript:alert(1)'), /Unsupported/);
});
test('every shared desktop bridge operation has an explicit mobile implementation or limitation', async () => {
  const { bridge } = await fixture();
  for (const channel of require('../../lib/bridge-contract.cjs').callChannels) assert.ok(bridge.supports(channel), `${channel}: add mobile support or document a platform limitation`);
});
test('shared verse model persists commentary and resolves combined and split verse numbers', async () => {
  const filename = path.resolve(__dirname, '../../../share/yhwh/verses/we-the-nameless.json');
  const data = JSON.parse(await fs.readFile(filename, 'utf8')); let saved = {};
  const options = { loadData: async () => data, loadEdits: async () => saved, persistEdits: async edits => { saved = edits; } };
  const store = createVerseLibrary(options);
  assert.equal((await store.get('Genesis 2:7'))[0].verse, '6-7');
  assert.equal((await store.get('Genesis 49:24')).length, 2);
  const verse = (await store.get('Genesis 18:1'))[0]; await store.saveCommentary(verse.id, 'Mobile note');
  assert.equal((await createVerseLibrary(options).get(verse.id))[0].commentary, 'Mobile note');
});
test('native sharing and iOS privacy configuration remain present', async () => {
  const config = require('../../capacitor.config.json'); assert.equal(config.server?.url, undefined);
  const root = path.resolve(__dirname, '..');
  assert.match(await fs.readFile(path.join(root, 'android/app/src/main/res/xml/file_paths.xml'), 'utf8'), /files-path[^>]+YHWH\//);
  assert.match(await fs.readFile(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8'), /android.permission.MANAGE_EXTERNAL_STORAGE/);
  assert.match(await fs.readFile(path.join(root, 'ios/App/App/Info.plist'), 'utf8'), /UIFileSharingEnabled/);
  assert.match(await fs.readFile(path.join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8'), /PrivacyInfo.xcprivacy in Resources/);
  assert.match(await fs.readFile(path.join(root, 'ios/App/App/PrivacyInfo.xcprivacy'), 'utf8'), /C617\.1.*3B52\.1/);
  assert.match(await fs.readFile(path.join(root, 'android/app/build.gradle'), 'utf8'), /prepareYhwhWeb/);
  assert.match(await fs.readFile(path.join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8'), /prepare.cjs ios/);
});

test('mobile folder roots constrain navigation per tab and can be left', async () => {
  const { call } = await fixture();
  await call('file:create', '/project', true);
  await call('file:create', '/project/child', true);
  await call('focus:new', 'two', '/');
  const world = await call('world:enter', 'one', '/project');
  assert.equal(world.worldRoot, '/project');
  assert.equal((await call('navigate', 'one', '/')).cwd, '/project');
  assert.equal((await call('navigate', 'one', '/project/child')).cwd, '/project/child');
  assert.equal((await call('list', 'two')).cwd, '/');
  assert.equal((await call('world:leave', 'one')).cwd, '/');
  assert.equal((await call('list', 'one')).worldRoot, null);
  await assert.rejects(call('world:enter', 'one', 'yhwh'), /existing folder/);
  assert.equal((await call('list', 'one')).entries.some(entry => entry.name === 'Worlds'), false);
});

test('mobile startup remembers its default directory and upgrades legacy scoped settings', async () => {
  const storage = memoryStorage();
  await storage.mkdir('/notes');
  await storage.saveState('settings', { '/': { font_size: '20' }, '/YHWH/notes': { font_size: '24' } });
  const { call } = await fixture(storage);
  assert.equal((await call('list', 'one')).config.values.font_size, '20');
  await call('settings:save', { default_directory: '/notes' });
  const { call: reopened } = await fixture(storage);
  assert.equal((await reopened('bootstrap')).initial.path, '/notes');
  assert.equal((await reopened('navigate', 'one', '/notes')).config.values.font_size, '24');
});
