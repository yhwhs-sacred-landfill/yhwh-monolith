import { Filesystem, Directory } from '@capacitor/filesystem';
import { HOME, normalize } from './bridge.mjs';

const encode = bytes => { let result = ''; for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(result); };
const missing = error => ['ENOENT', 'OS-PLUG-FILE-0008'].includes(error.code) || /(?:does not exist|not found|ENOENT)/i.test(error.message);
const sharedStorage = 'android-shared-storage';
const statResult = result => ({ directory: result.type === 'directory', size: result.size, modified: result.mtime, created: result.ctime || undefined, accessed: result.atime || undefined });
const child = (root, name) => (root === '/' ? '' : root) + '/' + name;

export function createStorage(platform, { android, folders, filesystem = Filesystem } = {}) {
  let directory, prefix, localURI, initializing, aliases;
  let refreshing = Promise.resolve();
  const mounts = new Map();
  const local = path => ({ directory, path: [prefix, path.slice(1)].filter(Boolean).join('/') });
  const mounted = path => mounts.get(path.split('/')[1]);
  const root = path => mounted(path)?.path || HOME;
  function location(path, edit = false) {
    const absolute = normalize(path), mount = mounted(absolute);
    if (edit && absolute === root(absolute)) throw new Error('Choose a file or subfolder inside this storage location.');
    if (!mount) return local(absolute);
    if (!mount.uri) throw new Error(mount.id === sharedStorage ? 'Grant shared storage access from Files.' : 'Open this folder again in Files to restore access.');
    const relative = absolute.slice(mount.path.length + 1);
    return mount.id === sharedStorage ? { directory: Directory.ExternalStorage, path: relative } : { folder: mount.id, path: relative };
  }

  const fileOperation = (operation, target) => target.folder ? folders.access({ operation, ...target }) : filesystem[operation](target);
  const stat = target => fileOperation('stat', target).then(statResult, error => { if (missing(error)) return null; throw error; });

  // The old workspace keeps all its paths. Reserve a mount name once so that
  // even if a grant is revoked, a saved path cannot refer to a different file.
  async function mountLocations(locations) {
    const next = { ...aliases };
    for (const { id, name } of locations) {
      if (Object.hasOwn(next, id)) continue;
      const basename = name && !name.startsWith('.') && !/[\\/\0]/.test(name) ? name : 'Folder';
      let alias = basename;
      for (let i = 2; Object.values(next).some(value => value.toLowerCase() === alias.toLowerCase()) || await stat(local('/' + alias)); i++) {
        alias = basename + '-' + i;
      }
      next[id] = alias;
    }
    if (Object.keys(next).length !== Object.keys(aliases).length) await api.saveState('storage-mounts', next);
    aliases = next;
    mounts.clear();
    for (const [id, name] of Object.entries(aliases)) {
      const match = locations.find(item => item.id === id);
      mounts.set(name, { id, name, path: '/' + name, uri: match?.uri, available: match?.available });
    }
  }

  function transfer(operation, from, to) {
    const source = location(from), target = location(to, true);
    if (source.folder || target.folder) return folders.access({ operation, ...source, to: target.path, toFolder: target.folder });
    return filesystem[operation]({ directory: source.directory, from: source.path, toDirectory: target.directory, to: target.path });
  }
  async function copyLocal(from, to) {
    if (!(await api.stat(from))?.directory) return transfer('copy', from, to);
    await api.mkdir(to);
    try {
      for (const entry of await api.list(from)) await copyLocal(entry.path, child(to, entry.name));
    } catch (error) {
      await api.remove(to).catch(() => {});
      throw error;
    }
  }
  const state = name => ({ directory: Directory.Library, path: `yhwh/${name}.json` });
  const textFile = name => ({ directory: Directory.Library, path: `yhwh/${name}`, encoding: 'utf8' });
  const api = {
    platform,
    get sharedPath() {
      const mount = mounts.get(aliases?.[sharedStorage]);
      return mount?.uri ? mount.path : null;
    },
    get sharedAvailable() { return mounts.get(aliases?.[sharedStorage])?.available; },
    get home() { return api.sharedPath || HOME; },
    get samuel() { return platform === 'android' && !api.sharedPath; },
    mountRoot: path => root(normalize(path)),
    async stat(path) {
      const target = location(path);
      if (!target.path && platform === 'web') return { directory: true, size: 0, modified: 0 };
      return stat(target);
    },
    init() {
      return initializing ??= (async () => {
        let layout = await api.loadState('storage-root', null);
        if (!layout) {
          const legacy = (await stat({ directory: Directory.Data, path: 'YHWH' }))?.directory;
          layout = legacy ? 'legacy' : 'documents';
          await api.saveState('storage-root', layout);
        }
        directory = layout === 'documents' && platform === 'android' ? Directory.External : Directory.Data;
        prefix = layout === 'legacy' ? 'YHWH' : '';
        if (platform !== 'web') {
          localURI = (await filesystem.getUri(local(HOME))).uri;
          aliases = await api.loadState('storage-mounts', {});
          await api.refreshAccess();
        }
      })();
    },
    refreshAccess() {
      const operation = refreshing.then(async () => {
        if (android) await mountLocations([{ id: sharedStorage, name: 'sdcard', ...await android.sharedStorage() }]);
        if (folders) await mountLocations((await folders.locations()).folders);
      });
      refreshing = operation.catch(() => {});
      return operation;
    },
    async requestSharedStorage() { await android.requestSharedStorage(); await api.refreshAccess(); return api.sharedPath; },
    async openFolder() {
      const result = await folders.pick();
      if (!result?.id) return null;
      await api.refreshAccess();
      return '/' + aliases[result.id];
    },
    async list(path) {
      const absolute = normalize(path), target = location(absolute);
      const entries = (await fileOperation('readdir', target)).files.map(item => ({ name: item.name, path: child(absolute, item.name), ...statResult(item) }));
      if (absolute !== HOME) return entries;
      return [
        ...entries.filter(entry => !mounts.has(entry.name)),
        ...[...mounts.values()].filter(mount => mount.uri).map(({ name, path }) => ({ name, path, directory: true, size: 0, modified: 0 })),
      ];
    },
    async read(path) {
      const { data } = await fileOperation('readFile', location(path));
      if (typeof data !== 'string') return new Uint8Array(await data.arrayBuffer());
      return Uint8Array.from(atob(data), char => char.charCodeAt(0));
    },
    write(path, bytes) {
      return fileOperation('writeFile', { ...location(path, true), data: encode(bytes) });
    },
    mkdir(path) {
      return fileOperation('mkdir', location(path, true));
    },
    remove(path, { file = false, recursive = true } = {}) {
      const target = location(path, true);
      if (file && !target.folder) return fileOperation('deleteFile', target);
      return fileOperation('rmdir', { ...target, recursive });
    },
    async move(from, to) {
      location(from, true);
      if (platform === 'android' && root(from) !== root(to)) {
        await api.copy(from, to);
        await api.remove(from);
      } else await transfer('rename', from, to);
    },
    async copy(from, to) {
      const source = location(from, true), target = location(to, true);
      if (source.folder || target.folder) return transfer('copy', from, to);
      if (platform === 'android' && source.directory !== target.directory) {
        const [sourceURI, targetURI] = await Promise.all([api.uri(from), api.uri(to)]);
        if (targetURI === sourceURI || targetURI.startsWith(sourceURI.replace(/\/$/, '') + '/')) {
          throw new Error('Choose a destination outside the source folder.');
        }
      }
      await copyLocal(from, to);
    },
    async uri(path) {
      return (await fileOperation('getUri', location(path))).uri;
    },
    mediaURI(path) {
      const absolute = normalize(path), mount = mounted(absolute);
      const base = mount ? mount.uri : localURI;
      const relative = absolute.slice(mount ? mount.path.length : 0);
      return base && base.replace(/\/$/, '') + relative.split('/').map(encodeURIComponent).join('/');
    },
    async loadText(name) {
      try { return (await filesystem.readFile(textFile(name))).data; }
      catch (error) { if (missing(error)) return ''; throw error; }
    },
    appendText: (name, data) => filesystem.appendFile({ ...textFile(name), data, recursive: true }),
    async loadState(name, fallback) {
      try { const { data } = await filesystem.readFile({ ...state(name), encoding: 'utf8' }); return JSON.parse(data); }
      catch (error) { if (missing(error)) return fallback; throw error; }
    },
    async saveState(name, value) {
      const target = state(name), temporary = `${target.path}.tmp`;
      await filesystem.writeFile({ ...target, path: temporary, data: JSON.stringify(value), encoding: 'utf8', recursive: true });
      await filesystem.rename({ directory: target.directory, from: temporary, to: target.path });
    },
  };
  return api;
}
