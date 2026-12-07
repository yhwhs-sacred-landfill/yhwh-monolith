const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { root, output } = require('../lib/paths.cjs');
const { installPrefix } = require('../lib/installation.cjs');
const { name, version } = require('../package.json');

const layout = ['bin', 'etc', 'lib', 'share', 'src', 'usr'];
const profilePictures = ['include/user.jpg', 'include/root.jpg'];
const ownership = 'var/lib/yhwh/installed.json';
const world = path.join(os.homedir(), 'world');
const sinai = 'mnt/sinai';

async function stat(filename) {
  return fs.lstat(filename).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

async function checkAncestors(target) {
  let current = target;
  while (current !== path.dirname(current)) {
    const entry = await stat(current);
    if (entry && !entry.isDirectory()) throw new Error('Prefix path is not a real directory: ' + current);
    current = path.dirname(current);
  }
}

async function tree(prefix, nested = false) {
  const entries = Object.create(null);
  async function visit(directory) {
    for (const item of await fs.readdir(directory, { withFileTypes: true })) {
      const filename = path.join(directory, item.name);
      const relative = path.relative(prefix, filename);
      if (relative === ownership || (nested && relative === 'mnt')) continue;
      if (item.isSymbolicLink()) entries[relative] = { link: await fs.readlink(filename) };
      else if (item.isDirectory()) {
        entries[relative] = { directory: true };
        await visit(filename);
      } else if (item.isFile()) {
        entries[relative] = { hash: createHash('sha256').update(await fs.readFile(filename)).digest('hex') };
      } else throw new Error('Unexpected entry in prefix: ' + filename);
    }
  }
  if (await stat(prefix)) await visit(prefix);
  return entries;
}

async function record(prefix) {
  const filename = path.join(prefix, ownership);
  const entry = await stat(filename);
  if (!entry) return null;
  if (!entry.isFile()) throw new Error('Invalid ownership file: ' + filename);
  const data = JSON.parse(await fs.readFile(filename, 'utf8'));
  if (data.owner !== name || !data.entries || typeof data.entries !== 'object')
    throw new Error('Unrecognized prefix ownership record: ' + filename);
  return data;
}

function verify(actual, saved, nested = false) {
  const changed = Object.keys(actual).filter(file =>
    !Object.hasOwn(saved.entries, file) || JSON.stringify(actual[file]) !== JSON.stringify(saved.entries[file]));
  for (const file of Object.keys(saved.entries)) {
    if (nested && (file === 'mnt' || file.startsWith('mnt/'))) continue;
    if (!Object.hasOwn(actual, file)) changed.push(file + ' (missing)');
  }
  if (changed.length) throw new Error('Prefix contains unrelated or modified data; preserved: ' + changed.slice(0, 15).join(', '));
}

async function checkMounts() {
  const mounts = path.join(world, 'mnt');
  if (!await stat(mounts)) return false;
  await checkAncestors(mounts);
  if ((await fs.readdir(mounts)).some(entry => entry !== 'sinai'))
    throw new Error('Unrelated mount directories; preserved: ' + mounts);
  const prefix = path.join(world, sinai);
  if (await stat(prefix)) {
    await checkAncestors(prefix);
    const saved = await record(prefix);
    if (!saved) throw new Error('Sinai contains unowned data: ' + prefix);
    verify(await tree(prefix), saved);
  }
  return true;
}

function tar(...args) {
  const result = spawnSync('tar', args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('tar failed (' + (result.status ?? result.signal) + ')');
}

async function pack() {
  const archive = output('packages', name + '-' + version + '.tar.gz');
  await fs.mkdir(path.dirname(archive), { recursive: true });
  const stage = await fs.mkdtemp(output('packages', '.pack-'));
  const temporary = path.join(stage, 'prefix.tar.gz');
  try {
    const ignored = ['.DS_Store', '__pycache__', '.pytest_cache', '.venv', '*.egg-info', 'screenshots',
      'lib/shaddai/build', 'lib/shaddai/dist', 'src/yhwh-mobile/android/.gradle', 'src/yhwh-mobile/android/.kotlin',
      'src/yhwh-mobile/android/build', 'src/yhwh-mobile/android/app/build', 'src/yhwh-mobile/android/app/src/main/assets',
      'src/yhwh-mobile/android/capacitor-cordova-android-plugins', 'src/yhwh-mobile/ios/App/App/public',
      'src/yhwh-mobile/ios/capacitor-cordova-ios-plugins'];
    const built = ['default/ui', 'three', 'obsidian/main.js', 'obsidian/styles.css'];
    tar('-czf', temporary, ...ignored.map(file => '--exclude=' + file), ...layout,
      'Makefile', 'README.md', ...profilePictures, ...built.map(file => path.relative(root, output(file))));
    await fs.rename(temporary, archive);
    return archive;
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

async function install(mode, prefix, launchers = []) {
  const nested = prefix === world;
  const actual = await tree(prefix, nested);
  const saved = await record(prefix);
  if (saved) verify(actual, saved, nested);
  else {
    const empty = new Set([...layout, 'var', 'var/lib', 'var/lib/yhwh', 'var/tmp', 'var/tmp/yhwh']);
    if (Object.entries(actual).some(([file, entry]) => !entry.directory || !empty.has(file)))
      throw new Error('Prefix contains unrelated data; choose a dedicated prefix.');
  }
  const keepMounts = nested && await checkMounts();
  const stage = await fs.mkdtemp(path.join(path.dirname(prefix), '.yhwh-install-'));
  const incoming = path.join(stage, 'prefix');
  const backup = path.join(stage, 'previous');
  let backedUp = false;
  try {
    await fs.mkdir(incoming);
    if (mode === 'develop') {
      for (const name of layout) await fs.symlink(path.join(root, name), path.join(incoming, name));
      await fs.mkdir(path.join(incoming, 'include'));
      for (const filename of profilePictures) await fs.symlink(path.join(root, filename), path.join(incoming, filename));
    } else tar('-xzf', await pack(), '-C', incoming);

    const metadata = path.join(incoming, 'var/lib/yhwh');
    await fs.mkdir(metadata, { recursive: true });
    await fs.writeFile(path.join(metadata, 'world'), [name, version, mode].join('\t') + '\n');
    const entries = await tree(incoming, nested);
    await fs.writeFile(path.join(incoming, ownership), JSON.stringify({ owner: name, version, mode, entries, launchers }, null, 2) + '\n');

    // Recheck the existing prefix after preparing the replacement.
    const current = await tree(prefix, nested);
    verify(current, { entries: actual });
    if (await stat(prefix)) {
      await fs.rename(prefix, backup);
      backedUp = true;
    }
    try {
      if (keepMounts) await fs.rename(path.join(backup, 'mnt'), path.join(incoming, 'mnt'));
      await fs.rename(incoming, prefix);
    } catch (error) {
      if (await stat(path.join(incoming, 'mnt'))) await fs.rename(path.join(incoming, 'mnt'), path.join(backup, 'mnt'));
      if (backedUp) {
        await fs.rename(backup, prefix);
        backedUp = false;
      }
      throw error;
    }
    if (backedUp) {
      await fs.rm(backup, { recursive: true });
      backedUp = false;
    }
    console.log(mode + ': ' + prefix + '\nPATH: ' + path.join(prefix, 'bin'));
  } finally {
    if (!backedUp) await fs.rm(stage, { recursive: true, force: true });
    else console.error('Previous installation files are at ' + backup);
  }
}

async function uninstall() {
  if (!await stat(world)) return;
  const saved = await record(world);
  const actual = await tree(world, true);
  if (saved) verify(actual, saved, true);
  else if (Object.keys(actual).length) throw new Error('Unowned data in ~/world; preserved.');
  await checkMounts();
  await fs.rm(world, { recursive: true });
  console.log('Removed ' + world);
}

async function withLock(scope, action) {
  await checkAncestors(scope);
  await fs.mkdir(path.dirname(scope), { recursive: true });
  const lock = path.join(path.dirname(scope), '.' + path.basename(scope) + '.yhwh-lock');
  await fs.mkdir(lock).catch(error => {
    if (error.code === 'EEXIST') throw new Error('Installation already in progress: ' + scope);
    throw error;
  });
  try { await action(); }
  finally { await fs.rmdir(lock); }
}

const sharedRecord = 'var/lib/yhwh/prefix-install.json';
const ttyFiles = /^(?:bin\/(?:el-shaddai|shaddai(?:-console|-fonts)?|shdi|yhwh-(?:tty|shdi))|lib\/yhwh\/(?:path|session)|usr\/share\/man\/man1\/shaddai\.1|etc\/(?:nsh\.json|dictionary\.md))$|^(?:etc\/(?:chat|default|shaddai|shell|keys)|lib\/(?:bash|zsh|shdi)|lib\/shaddai\/shaddai|share\/yhwh)\//;
const excluded = new Set(['.DS_Store', '.venv', '__pycache__', '.pytest_cache', '.gradle', '.kotlin']);

function include(source) {
  return !excluded.has(path.basename(source)) && !source.endsWith('.egg-info') &&
    !/(?:\/lib\/shaddai\/(?:build|dist)|\/yhwh-mobile\/(?:android\/(?:app\/)?build|android\/app\/src\/main\/assets|ios\/App\/App\/public)|\/capacitor-cordova-(?:android|ios)-plugins)$/.test('/' + source);
}

async function sharedSources(ttyOnly) {
  const files = new Map();
  async function leaves(relative) {
    if (!include(relative)) return;
    const source = path.join(root, relative);
    if ((await fs.lstat(source)).isDirectory()) {
      for (const entry of await fs.readdir(source)) await leaves(path.join(relative, entry));
    } else if (!ttyOnly || ttyFiles.test(relative)) files.set(relative, source);
  }
  for (const directory of ['bin', 'etc', 'lib', 'share', 'usr/share/man']) await leaves(directory);
  const workspace = spawnSync(path.join(root, 'lib/shdi/launch'), ['shdi', '--build-native'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8',
  });
  if (workspace.error) throw workspace.error;
  if (workspace.status !== 0) throw new Error('Native terminal workspace build failed.');
  files.set('lib/shdi/workspace', workspace.stdout.trim());
  if (!ttyOnly) {
    // Keep the source layout that the launchers and the shared renderer use.
    for (const filename of profilePictures) files.set(filename, path.join(root, filename));
    for (const name of await fs.readdir(path.join(root, 'src'))) files.set(path.join('src', name), path.join(root, 'src', name));
    for (const asset of ['default/ui', 'three', 'obsidian/main.js', 'obsidian/styles.css', 'mobile/ui']) {
      files.set(path.join('var/tmp/yhwh', asset), output(asset));
    }
    files.set('var/tmp/yhwh/sinammon/ui', await require('./gtk/build.cjs').build());
  }
  return files;
}

async function fingerprint(filename) {
  const entry = await stat(filename);
  if (!entry) return null;
  if (entry.isSymbolicLink()) return 'link:' + await fs.readlink(filename);
  if (entry.isFile()) return (entry.mode & 0o777) + ':' + createHash('sha256').update(await fs.readFile(filename)).digest('hex');
  if (entry.isDirectory()) {
    const entries = Object.entries(await tree(filename)).sort(([a], [b]) => a.localeCompare(b));
    return 'tree:' + createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  }
  return 'special';
}

async function sharedPrefix(command, destination, ttyOnly = false) {
  const selected = destination || (await installPrefix()).prefix;
  const prefix = path.resolve(!destination && process.env.DESTDIR ? process.env.DESTDIR + selected : selected);
  checkDestination(path.join(prefix, sharedRecord));
  if (prefix === path.parse(prefix).root) throw new Error('Choose an installation directory below the filesystem root.');
  if (command === 'uninstall' && !await stat(prefix)) return;
  const manifest = path.join(prefix, sharedRecord);
  await withLock(path.join(path.dirname(manifest), 'prefix-install'), async () => {
    const manifestEntry = await stat(manifest);
    if (manifestEntry && !manifestEntry.isFile()) throw new Error('Invalid installation record: ' + manifest);
    const saved = manifestEntry && JSON.parse(await fs.readFile(manifest, 'utf8'));
    if (saved && (saved.owner !== name || !saved.files || Object.keys(saved.files).some(file =>
      !file || path.isAbsolute(file) || file.split(path.sep).some(part => !part || part === '.' || part === '..') || file === sharedRecord))) {
      throw new Error('Unrecognized installation record: ' + manifest);
    }
    const previous = new Map(Object.entries(saved?.files || {}));
    const sources = command === 'uninstall' ? new Map() : await sharedSources(ttyOnly);
    const legacyRoot = path.join(prefix, 'lib/yhwh');
    await checkAncestors(legacyRoot);
    const legacy = !saved && !ttyOnly && await record(legacyRoot);
    if (legacy) {
      for (const filename of legacy.launchers || []) {
        if (filename === '.' || filename === '..' || path.basename(filename) !== filename) throw new Error('Invalid legacy launcher record.');
        previous.set(path.join('bin', filename), 'link:' + path.join('../lib/yhwh/bin', filename));
      }
    }
    const paths = new Set([...previous.keys(), ...sources.keys()]);
    const next = Object.create(null);
    for (const relative of paths) {
      if (ttyOnly && !ttyFiles.test(relative)) {
        if (previous.has(relative)) next[relative] = previous.get(relative);
        continue;
      }
      checkDestination(path.join(prefix, relative));
    }

    const stage = await fs.mkdtemp(path.join(path.dirname(manifest), '.prefix-'));
    const incoming = path.join(stage, 'incoming');
    const changes = [];
    let restore = false;
    async function replace(target, draft) {
      const backup = path.join(stage, 'previous-' + changes.length);
      const change = { target, backup: null, installed: false };
      changes.push(change);
      if (await stat(target)) {
        await fs.rename(target, backup);
        change.backup = backup;
      }
      if (draft) {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.rename(draft, target);
        change.installed = true;
      }
    }
    try {
      for (const [relative, source] of sources) {
        const draft = path.join(incoming, relative);
        await fs.mkdir(path.dirname(draft), { recursive: true });
        if (command === 'develop') await fs.symlink(source, draft);
        else await fs.cp(source, draft, { recursive: true, verbatimSymlinks: true, filter: include });
        next[relative] = await fingerprint(draft);
      }
      for (const relative of paths) {
        if (ttyOnly && !ttyFiles.test(relative)) continue;
        const target = path.join(prefix, relative);
        await checkAncestors(path.dirname(target));
        const original = await fingerprint(target);
        if (original !== null && original !== previous.get(relative)) {
          throw new Error('Unrelated or modified file was preserved: ' + target);
        }
      }
      if (legacy) {
        verify(await tree(legacyRoot), legacy);
        await replace(legacyRoot);
      }
      for (const relative of paths) {
        if (ttyOnly && !ttyFiles.test(relative)) continue;
        await replace(path.join(prefix, relative), sources.has(relative) ? path.join(incoming, relative) : null);
      }
      if (Object.keys(next).length) {
        const draft = path.join(stage, 'manifest');
        await fs.writeFile(draft, JSON.stringify({ owner: name, version, files: next }, null, 2) + '\n');
        await replace(manifest, draft);
      } else await replace(manifest);
    } catch (error) {
      restore = true;
      for (const { target, backup, installed } of changes.reverse()) {
        if (installed) await fs.rm(target, { recursive: true });
        if (backup) await fs.rename(backup, target);
      }
      restore = false;
      throw error;
    } finally {
      if (restore) console.error('Previous installation files are at ' + stage);
      else await fs.rm(stage, { recursive: true, force: true });
    }
    console.log(`${command}: ${prefix}`);
  });
}

function checkDestination(prefix) {
  if (prefix === path.parse(prefix).root || prefix === root || prefix.startsWith(root + path.sep) || root.startsWith(prefix + path.sep))
    throw new Error('Installation prefix must be outside the checkout.');
}

async function main([command, destination, layout]) {
  if (command === 'package') { console.log(await pack()); return; }
  if (!['develop', 'install', 'uninstall'].includes(command)) throw new Error('Use make develop, install, uninstall or package.');
  if (layout === 'shared' || layout === 'tty') return sharedPrefix(command, destination, layout === 'tty');
  if (command === 'uninstall' && destination) throw new Error('Legacy uninstall targets exactly ~/world.');
  const prefix = path.resolve(destination || (command === 'install' ? path.join(world, sinai) : world));
  checkDestination(prefix);
  const scope = prefix.startsWith(world + path.sep) ? world : prefix;
  await checkAncestors(prefix);
  await withLock(scope, async () => {
    await checkAncestors(prefix);
    if (command === 'uninstall') await uninstall();
    else {
      await fs.mkdir(path.dirname(prefix), { recursive: true });
      await install(command, prefix);
    }
  });
}

main(process.argv.slice(2)).catch(error => { console.error('yhwh install: ' + error.message); process.exitCode = 1; });
