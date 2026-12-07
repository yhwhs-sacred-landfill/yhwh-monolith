const ui = require('../../lib/text.cjs').text(require('../../../etc/default/text-main.json'));
const fs = require('node:fs/promises');
const { watch, constants } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const files = require('../../lib/files.cjs');
const { ruleFile, feedbackFile, languageRuleLine, languageFeedbackLine } = require('../../lib/editor-language.mjs');
const { resolveConfig, configLocations, userDirectory, saveSettings, ancestors, settingsFile } = require('./config.cjs');
const keys = require('../../lib/keys.cjs');
const { mail } = require('./mail.cjs');
const { pieceOfferingDraft } = require('../../lib/mail-message.cjs');
const { eternalCommand } = require('../../lib/eternal.cjs');
const { isSamuelRuntime } = require('../../lib/runtime-mode.cjs');
const { userPrefix, initPrefix, installPath } = require('../../lib/user-prefix.cjs');
const { installPaths } = require('../../lib/installation.cjs');
const { bshrcStatus, installBshrc } = require('../../lib/bshrc.cjs');
const paths = require('../../lib/paths.cjs');
const tabAnchor = require('../../lib/tab-anchor.cjs');
const { openWindow } = require('../../lib/tab-sessions.cjs');
const folderMenu = require('./folder-menu.cjs');
const { createName } = require('../../lib/names.cjs');
const { listPrefixes, setPrefix } = require('../../lib/prefixes.cjs');
const { terminalSettings, saveTerminalSettings, editStartup, changeLoginShell } = require('../../lib/terminal-settings.cjs');
const { elevated, firstRoot } = require('./exodus.cjs');
const { pictures, setPicture, resetPicture } = require('./avatars.cjs');
const { ghosttyAppearance } = require('./terminal-appearance.cjs');
const { createModeSongs } = require('./mode-songs.cjs');
const { createGrepJobs } = require('../../lib/grep-search.mjs');
const grep = require('./grep.cjs');
const { songs } = require('../../lib/levels.cjs');
const { desktopRecording } = require('../../lib/desktop-recording.cjs');
const { unavailableCredentials } = require('../../lib/house-setup.cjs');
const connectBinnamon = require('./binnamon.cjs');
const nativeTerminals = require('./native-terminals.cjs');

const root = path.join(__dirname, '..');
const worlds = require('./worlds.cjs');

async function executableNames(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
    throw error;
  });
  const names = await Promise.all(entries.map(async entry => {
    if (!entry.isFile() && !entry.isSymbolicLink()) return null;
    try {
      const filename = path.join(directory, entry.name);
      await fs.access(filename, constants.X_OK);
      if (entry.isFile() || (await fs.stat(filename)).isFile()) return entry.name;
    } catch {}
    return null;
  }));
  return names.filter(Boolean).sort((a, b) => a.localeCompare(b));
}

module.exports = function createSession(platform, { profile, interfaceName, mediaURL = filename => pathToFileURL(filename).href }) {
  const three = interfaceName === 'three';
  const { handle, send, shell, clipboard } = platform;
  const binnamonDirectory = !three && process.env.YHWH_BINNAMON_BRIDGE_DIR;
  const binnamon = binnamonDirectory && platform.setFocusShape
    ? connectBinnamon(binnamonDirectory, platform.setFocusShape, () => send('binnamon:changed')) : null;
  const qdeWallpaper = !three && process.env.QDE_MINIMAL === '1' ? process.env.QDE_WALLPAPER : undefined;
  // Older Binnamon launchers also set YHWH_NATIVE_TERMINAL_DIR.
  const nativeDirectory = !three && !binnamonDirectory && process.platform === 'linux' && process.env.YHWH_NATIVE_TERMINAL_DIR;
  const systemTerminals = ['linux', 'darwin'].includes(process.platform)
    ? nativeTerminals(nativeDirectory, message => host.send(message), terminalEvent) : null;
  const modeSongs = createModeSongs(state => send('song:state', state));
  const configOptions = three ? { variant: 'three' } : {};
  const verses = require('../../lib/verses.cjs').createVerseStore({ stateDirectory: profile });
  let host, samuel = false, loaded = false, quitting = false, quitAttempt;
  const focuses = new Map();
  const grepJobs = createGrepJobs();
  let windowSession, activeTab;
  let tabOrder = [];
  let nativeTabs = new Set();

  function publishTabs() {
    if (!windowSession) return;
    const order = new Set([...tabOrder.filter(id => focuses.has(id) || nativeTabs.has(id)), ...focuses.keys()]);
    const rows = [...order].flatMap((id, index) => {
      const focus = focuses.get(id);
      return focus?.anchor ? [{
        id, cwd: focus.cwd, anchor: focus.anchor.filename, position: index + 1,
      }] : [];
    });
    try { windowSession.update(rows, activeTab); }
    catch (error) { process.stderr.write(`yhwh: ${error.message}\n`); }
  }
  const terminals = new Map();
  const externalTerminals = new Set();
  function sendTerminal(message) {
    if (!systemTerminals?.send(message)) host.send(message);
  }
  function terminalEvent(message) {
    const external = externalTerminals.has(message.id);
    if (message.type === 'exit') forgetTerminal(message.id, focuses.get(terminals.get(message.id)));
    if (!external) send('terminal', message);
    else if (message.type === 'error') send('error', message.message);
  }
  function hasTerminalTasks() {
    if (!terminals.size) return false;
    if (!host?.connected) return true;
    const requestId = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => finish(true), 2000);
      function finish(active) {
        clearTimeout(timer);
        host.off('message', receive);
        resolve(active);
      }
      function receive(message) {
        if (message.type === 'activity' && message.requestId === requestId) finish(message.active !== false);
      }
      host.on('message', receive);
      host.send({ type: 'activity', requestId }, error => { if (error) finish(true); });
    });
  }
  function confirmAndQuit() {
    if (quitting) return true;
    quitAttempt ??= (async () => {
      if (await hasTerminalTasks() && !await platform.confirmQuit()) return false;
      await platform.prepareClose?.();
      quitting = true;
      platform.close();
      return true;
    })().finally(() => { quitAttempt = null; });
    return quitAttempt;
  }
  const pendingOpens = [];
  const configCache = new Map();
  function flag(argv, name) { const inline = argv.find(arg => arg.startsWith(`${name}=`)); if (inline) return inline.slice(name.length + 1); const index = argv.indexOf(name); return index < 0 ? null : argv[index + 1]; }
  const defaultDirectory = async () => (await resolveConfig(path.parse(os.homedir()).root, { ...configOptions, globalOnly: true })).values.default_directory;
  async function request(argv, cwd = process.cwd(), configured) {
    let filename = flag(argv, '--open') || flag(argv, '--cwd') || (three && (flag(argv, '--root') || process.env.YHWH_THREE_OPEN));
    let warning;
    if (!filename && argv.includes('--desktop-launch')) {
      const value = configured ?? await defaultDirectory();
      const home = os.homedir();
      filename = path.resolve(home, value === '~' ? '' : value.replace(/^~[\\/]/, ''));
      if (!await fs.stat(filename).then(stat => stat.isDirectory(), () => false)) {
        warning = `Default directory is unavailable: ${filename}`;
        filename = home;
      }
    }
    const profiles = flag(argv, '--settings') === 'profiles';
    return { path: path.resolve(cwd, filename || cwd), tab: flag(argv, '--tab'), theme: flag(argv, '--theme'), warning, profiles,
      ...(argv.includes('--folder-root') && { folderRoot: true }), ...(argv.includes('--external-terminal') && { externalTerminal: true }) };
  }

  async function configFor(target) {
    const previous = configCache.get(target);
    const locations = await configLocations(path.resolve(target), configOptions);
    async function stamp(values = {}) {
      const variants = three ? ['rc', 'rc.three'] : ['rc'];
      const scopes = ancestors(path.resolve(target));
      const tracked = locations.flatMap(({ directory }) => [directory, ...['etc/profile', ruleFile, ...variants].map(name => path.join(directory, name)),
        ...scopes.flatMap(scope => variants.map(name => settingsFile(directory, scope, name)))]);
      tracked.push(path.join(os.homedir(), '.bshrc'));
      tracked.push(...[values.stylesheet, values.bg || qdeWallpaper].filter(Boolean));
      return (await Promise.all(tracked.map(async filename => { try { const stat = await fs.stat(filename); return `${filename}:${stat.mtimeMs}:${stat.size}:${stat.mode}`; } catch { return filename; } }))).join('|');
    }
    const signature = await stamp(previous?.config.values);
    if (previous?.signature === signature) {
      previous.config.keys = await keys.load(previous.config);
      if (configCache.get(target) === previous) {
        configCache.delete(target);
        configCache.set(target, previous);
      }
      return previous.config;
    }
    const config = await resolveConfig(target, configOptions);
    config.keys = await keys.load(config);
    const rules = await Promise.all(config.prefixes.map(async prefix => {
      const filename = path.join(prefix, ruleFile);
      try { return await fs.readFile(filename, 'utf8'); }
      catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error.code)) config.warnings.push(`${filename}: ${error.message}`);
        return '';
      }
    }));
    Object.defineProperty(config, 'languageRules', { value: rules.join('\n') });
    if (config.values.stylesheet) {
      try {
        const filename = config.values.stylesheet.startsWith('file:') ? require('node:url').fileURLToPath(config.values.stylesheet) : config.values.stylesheet;
        config.css = await fs.readFile(filename, 'utf8');
      } catch (error) { config.warnings.push(ui("theme-", error.message)); }
    }
    const background = config.values.bg || qdeWallpaper;
    if (background) {
      try {
        const filename = background.startsWith('file:') ? require('node:url').fileURLToPath(background) : background;
        const bytes = await fs.readFile(filename);
        const mime = (await files.detect(filename, bytes)).mime;
        if (mime.startsWith('image/') && bytes.length < 16 * 1024 * 1024) config.background = `data:${mime};base64,${bytes.toString('base64')}`;
      } catch (error) { config.warnings.push(ui("background-", error.message)); }
    }
    const loaded = { signature: await stamp(config.values), config };
    configCache.delete(target);
    configCache.set(target, loaded);
    if (configCache.size > 32) configCache.delete(configCache.keys().next().value);
    return config;
  }

  async function appendEditorRecord(relative, line) {
    const filename = path.join(userDirectory(), relative);
    await fs.mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
    const handle = await fs.open(filename, 'a+', 0o600);
    try {
      const { size } = await handle.stat();
      const tail = Buffer.alloc(1);
      if (size) await handle.read(tail, 0, 1, size - 1);
      await handle.appendFile(size && tail[0] !== 10 ? '\n' + line : line, 'utf8');
    } finally { await handle.close(); }
  }

  function watchDirectory(focus, physical) {
    focus.watcher?.close();
    focus.watcher = null;
    clearTimeout(focus.watchTimer);
    try {
      const watcher = watch(physical, () => {
        if (focus.watcher !== watcher) return;
        clearTimeout(focus.watchTimer);
        focus.watchTimer = setTimeout(() => send('directory-changed', { id: focus.id }), 150);
      });
      focus.watcher = watcher;
      watcher.on('error', () => watcher.close());
    } catch {}
  }

  async function navigate(id, directory, fromShell = false) {
    const focus = focuses.get(id);
    if (!focus) throw new Error(ui("that-tab-has-closed-"));
    const view = { worldRoot: focus.worldRoot, worldName: focus.worldName, previousDirectory: focus.previousDirectory };
    const target = worlds.directory(focus, directory);
    if (fromShell && target !== directory && view.worldName === 'folder') {
      view.worldRoot = view.worldName = view.previousDirectory = null;
    } else directory = target;
    if (fromShell && focus.anchor && focus.cwd === directory && !focus.navigation?.fromShell) return null;
    const request = focus.navigation = { fromShell };
    const current = () => focuses.get(id) === focus && focus.navigation === request;
    try {
      const physical = await worlds.physical(view, directory);
      const stat = await fs.stat(physical);
      if (!current()) return null;
      if (!stat.isDirectory()) throw new Error(ui("choose-a-directory-"));
      const config = await configFor(directory);
      if (!current()) return null;
      const entries = await worlds.list({ ...view, cwd: directory }, config.values.show_hidden === 'true');
      if (!current()) return null;
      Object.assign(focus, view, { cwd: directory });
      publishTabs();
      watchDirectory(focus, physical);
      if (!fromShell && focus.terminalId) sendTerminal({ type: 'cd', id: focus.terminalId, cwd: physical });
      return { worldRoot: view.worldRoot || null, worldName: view.worldName || null,
        samuel, systemRoot: path.parse(directory).root, cwd: directory, entries, config };
    } catch (error) {
      if (current()) throw error;
      return null;
    } finally {
      if (current()) focus.navigation = null;
    }
  }

  async function accessAnchor(id, directory) {
    const focus = focuses.get(id);
    if (!focus?.anchor) throw new Error('That tab has closed.');
    if (directory === undefined) return tabAnchor.read(focus.anchor.filename);
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('Choose an existing directory for @.');
    const anchor = path.resolve(directory);
    const target = worlds.directory(focus, anchor) === anchor ? await worlds.physical(focus, anchor) : anchor;
    if (!(await fs.stat(target).catch(() => null))?.isDirectory()) throw new Error(`Choose an existing directory for @. ${anchor}`);
    if (focuses.get(id) !== focus) throw new Error('That tab has closed.');
    if (await tabAnchor.read(focus.anchor.filename) !== anchor) await tabAnchor.write(focus.anchor.filename, anchor);
    return anchor;
  }

  async function sourcePath(filename) {
    const focus = [...focuses.values()].find(item => {
      const root = item.worldName !== 'folder' && item.worldRoot;
      return root && (filename === root || filename.startsWith(root + path.sep));
    });
    return focus ? worlds.physical(focus, filename) : filename;
  }

  async function destination(filename) {
    const focus = [...focuses.values()].find(item => {
      const root = item.worldName !== 'folder' && item.worldRoot;
      return root && filename.startsWith(root + path.sep);
    });
    if (!focus) return filename;
    return path.join(await worlds.physical(focus, path.dirname(filename)), path.basename(filename));
  }

  async function startTerminal(focus, id, { eternal = false, external = false } = {}) {
    if (typeof id !== 'string' || !id || terminals.has(id)) throw new Error('Invalid terminal.');
    const { cwd: directory, worldRoot, worldName } = focus;
    const config = await configFor(directory);
    const cwd = await worlds.physical({ cwd: directory, worldRoot, worldName });
    const env = {
      ...config.environment, YHWH_USER_PREFIX: userPrefix(), YHWH_TAB: focus.id,
      YHWH_WINDOW: windowSession?.id, YHWH_TAB_ANCHOR: focus.anchor.filename,
      YHWH_CWAT: await tabAnchor.read(focus.anchor.filename), YHWH_ROOT: path.parse(cwd).root,
      YHWH_INTERFACE: interfaceName, YHWH_THREE_DATA_DIR: three ? profile : '',
      YHWH_EXTERNAL_TAB_ANCHOR: external ? focus.anchor.filename : '',
      PATH: [path.join(paths.root, 'bin'), config.environment.PATH || process.env.PATH].join(path.delimiter),
    };
    const { backend_agent: agent, backend_permissions: permissions, backend_reasoning: reasoning } = config.values;
    const program = eternal ? await eternalCommand(cwd, env, {
      agent, permissions, reasoning, confined: samuel,
    }) : undefined;
    if (focuses.get(focus.id) !== focus) throw new Error('Closed tab.');
    if (terminals.has(id)) throw new Error('Invalid terminal.');
    const slot = eternal ? 'eternalId' : 'terminalId';
    if (!external && focus[slot]) throw new Error(eternal ? 'This tab already has an Eternal session.' : 'This tab already has a shell.');
    terminals.set(id, focus.id);
    if (external) externalTerminals.add(id);
    else focus[slot] = id;
    const job = { type: 'start', id, cwd, env: program?.env ? { ...env, ...program.env } : env,
      program: program && { file: program.file, args: program.args, sandboxed: program.session.mode === 'samuel' } };
    try {
      if (nativeDirectory || external) await systemTerminals.start(job, () => terminals.get(id) === focus.id, Boolean(nativeDirectory && !external));
      else host.send(job);
    } catch (error) { forgetTerminal(id, focus); throw error; }
    if (program) return { ...program.session, directory, cwd };
  }

  function forgetTerminal(id, focus) {
    terminals.delete(id);
    externalTerminals.delete(id);
    if (focus?.terminalId === id) focus.terminalId = null;
    if (focus?.eternalId === id) focus.eternalId = null;
  }

  async function shellState(focus) {
    return focus?.terminalId ? tabAnchor.readShell(focus.anchor.filename) : [];
  }

  async function prefixEnvironment(focus) {
    const [cwd, ...runtime] = await shellState(focus);
    const environment = { ...process.env };
    for (const [key, name] of [['PREFIX', '__yhwh_prefix='], ['PREFIX_FILE', '__yhwh_prefix_file=']]) {
      const record = runtime.find(value => value.startsWith(name));
      if (record === undefined) continue;
      const value = record.slice(name.length);
      if (value) environment[key] = path.resolve(cwd, value);
      else delete environment[key];
    }
    return environment;
  }

  async function shellPrefix(focus, action) {
    if (!focus) throw new Error('Closed tab.');
    if (action === 'installation' || action === 'install-log') {
      if (process.platform === 'win32') throw new Error('Manage the installation prefix from a Unix host tab.');
      const layout = await installPaths();
      if (action === 'installation') return layout;
      if (!layout.logExists) throw new Error('The app log has not been created yet.');
      return layout.log;
    }
    const user = userPrefix();
    const config = await configFor(focus.cwd);
    const runtime = await shellState(focus);
    const live = runtime.length >= 6;
    const records = runtime.slice(6);
    const livePrefix = records.find(record => record.startsWith('__yhwh_prefix='))?.slice('__yhwh_prefix='.length);
    const installation = await installPaths(livePrefix
      ? { ...process.env, PREFIX: /^~(?:\/|$)/.test(livePrefix) ? livePrefix : path.resolve(runtime[0], livePrefix) } : process.env);
    const { dirs } = installation;
    const profileFile = path.join(user, 'etc/profile');
    const pathValue = live ? runtime[2] : [config.environment.PATH, dirs.bin].filter(Boolean).join(path.delimiter);
    const shellNames = kind => records.filter(record => record.startsWith(kind + '='))
      .map(record => record.slice(kind.length + 1)).filter(name => name && !/^__?yhwh_/.test(name));
    if (action === 'layout') return { prefix: installation?.prefix, dirs, profile: profileFile, path: pathValue };
    if (action === 'logos') {
      return { bin: dirs.bin, aliases: shellNames('alias'), functions: shellNames('function'), scripts: await executableNames(dirs.bin) };
    }
    if (action === 'bshrc-status' || action === 'bshrc-install') {
      if (action === 'bshrc-install') {
        await initPrefix(user);
        await installBshrc({ prefix: user });
      }
      return bshrcStatus();
    }
    if (action === 'install-path') {
      return installPath();
    }
    const ensure = directory => fs.mkdir(directory, { recursive: true }).then(() => directory);
    if (action === 'commands') {
      const names = new Set(['alias', 'function', 'builtin'].flatMap(shellNames));
      const folders = pathValue === '' && !live ? [] : [...new Set(pathValue.split(path.delimiter))];
      await Promise.all(folders.map(async folder => {
        const location = path.resolve(live ? runtime[0] : focus.cwd, folder);
        for (const name of await executableNames(location).catch(() => [])) names.add(name);
      }));
      return [...names].sort((a, b) => a.localeCompare(b)).slice(0, 6000);
    }
    if (['bin', 'lib', 'etc'].includes(action)) {
      const directory = dirs[action];
      await ensure(directory);
      return directory;
    }
    if (action === 'profile') {
      const source = await fs.readFile(paths.etc('profile'), 'utf8');
      const parent = await ensure(path.dirname(profileFile));
      await fs.writeFile(path.join(parent, path.basename(profileFile)), source, { mode: 0o600, flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      return profileFile;
    }
    if (action === 'home-rc') {
      const filename = path.join(os.homedir(), '.bshrc');
      const parent = await ensure(path.dirname(filename));
      const target = path.join(parent, path.basename(filename));
      const preserve = error => { if (error.code !== 'EEXIST') throw error; };
      if (await fs.lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; })) return filename;
      const source = await fs.readFile(paths.etc('shell', 'bshrc'));
      const staging = await fs.mkdtemp(path.join(parent, '.bshrc-'));
      try {
        const draft = path.join(staging, 'bshrc');
        await fs.writeFile(draft, source, { mode: 0o600 });
        await fs.link(draft, target).catch(preserve);
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
      return filename;
    }
    throw new Error('Unknown shell action.');
  }

  async function start(argv, cwd) {
    samuel = await isSamuelRuntime();
    await fs.mkdir(profile, { recursive: true });
    await Promise.all(['bin', 'lib', 'etc'].map(name => fs.mkdir(path.join(userDirectory(), name), { recursive: true })));
    if (process.platform !== 'win32') await initPrefix(userPrefix()).catch(error => process.stderr.write(`yhwh: ${error.message}\n`));
    const terminalAppearance = nativeDirectory ? null : await ghosttyAppearance();
    if (terminalAppearance?.fontSize) configOptions.terminalFontSize = String(terminalAppearance.fontSize);
    const configured = await defaultDirectory();
    const initial = await request(argv, cwd, configured);
    const initialConfig = await resolveConfig(initial.path, configOptions);
    await keys.seed(userDirectory(), initialConfig.values.keys_directory);
    host = spawn(process.env.YHWH_NODE || 'node', [path.join(paths.root, 'src/tools/default/terminal-host.cjs')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, YHWH_BINNAMON_BRIDGE_DIR: undefined, YHWH_NATIVE_TERMINAL_DIR: undefined },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    });
    host.stderr.on('data', data => process.stderr.write(data));
    host.stdout.on('data', () => {});
    host.on('error', error => send('terminal', { type: 'error', message: error.message }));
    host.on('exit', code => { if (!quitting) send('terminal', { type: 'error', message: ui("terminal-process-exited-restart-the-app-to-start", code) }); });
    host.on('message', async message => {
      if (message.type === 'activity') return;
      const focus = focuses.get(terminals.get(message.id));
      if (systemTerminals?.receive(message)) return;
      terminalEvent(message);
      if (message.type === 'cwd' && !message.fromFiles && focus && (focus.terminalId === message.id || externalTerminals.has(message.id))) {
        try {
          const state = await navigate(focus.id, message.cwd, true);
          if (state) send('navigation', { id: focus.id, ...state });
        }
        catch (error) { send('error', error.message); }
      }
    });
    try { windowSession = openWindow(); }
    catch (error) { process.stderr.write(`yhwh: ${error.message}\n`); }
    handle('bootstrap', async () => {
      loaded = true;
      return { root, interface: interfaceName, binnamon: Boolean(binnamon), nativeTerminal: Boolean(nativeDirectory), externalTerminal: Boolean(systemTerminals), samuel, uid: process.geteuid?.(), profileRole: await elevated() ? 'root' : 'user', effectsURL: three ? pathToFileURL(require('../../lib/paths.cjs').output('three/renderer.js')).href : null, initial, defaultDirectory: configured, pending: pendingOpens.splice(0), words: JSON.parse(await fs.readFile(require('../../lib/paths.cjs').etc('default', 'words.json'), 'utf8')), home: os.homedir(), platform: process.platform, terminalAppearance, song: modeSongs.state() };
    });
    handle('binnamon:sync', (layout, action) => binnamon ? binnamon.sync(layout, action) : null);
    handle('avatar:get', pictures);
    handle('avatar:set', setPicture);
    handle('avatar:reset', resetPicture);
    handle('song:control', modeSongs.control);
    handle('song:video', id => {
      const track = songs.find(track => track.id === id);
      if (!track?.asset) throw new Error('This song has no bundled video.');
      return mediaURL(paths.share('assets', 'songs', track.asset), 'video/mp4');
    });
    handle('exodus:first-root', () => !samuel && firstRoot(userDirectory(), url => shell.openExternal(url)));
    handle('shell:covenant', () => require('../../lib/cvnt.cjs').open());
    handle('screen-recording:toggle', platform.record || (async () => {
      const message = await desktopRecording();
      if (message) return message;
      throw new Error('Screen recording here requires a Binnamon or qde session. The Electron edition also has a standalone recorder.');
    }));
    async function newFocus(id, directory) {
      if (typeof id !== 'string' || focuses.has(id)) throw new Error(ui("invalid-tab-"));
      const focus = { id, cwd: path.resolve(directory) };
      focuses.set(id, focus);
      try {
        const result = await navigate(id, focus.cwd, true);
        focus.anchor = await tabAnchor.create(result.cwd, anchor => {
          if (focus.terminalId) sendTerminal({ type: 'anchor', id: focus.terminalId });
          send('anchor-changed', { id, anchor });
        });
        if (!nativeDirectory) await startTerminal(focus, id);
        publishTabs();
        return { ...result, anchor: result.cwd };
      } catch (error) { focus.anchor?.close(); focus.watcher?.close(); clearTimeout(focus.watchTimer); focuses.delete(id); publishTabs(); throw error; }
    }
    handle('focus:new', newFocus);
    handle('focus:order', (order, active, nativeIds = []) => {
      nativeTabs = new Set(nativeIds);
      tabOrder = order;
      activeTab = focuses.has(active) ? active : undefined;
      publishTabs();
    });
    handle('@-get', id => accessAnchor(id));
    handle('@-set', (id, directory) => accessAnchor(id, directory ?? focuses.get(id)?.cwd));
    handle('folder-menu:list', folderMenu.list);
    handle('folder-menu:run', async (id, name, directory) => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('That tab has closed.');
      if (worlds.directory(focus, directory) !== path.resolve(directory)) throw new Error('That folder is outside the current view.');
      const cwd = await worlds.physical(focus, path.resolve(directory));
      const { environment } = await configFor(focus.cwd);
      return folderMenu.run(name, cwd, { ...environment, YHWH_TAB: id, YHWH_TAB_ANCHOR: focus.anchor.filename, PATH: [path.join(paths.root, 'bin'), environment.PATH || process.env.PATH].join(path.delimiter) });
    });
    handle('name:create', async (id, request) => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('Closed tab.');
      if (typeof request?.directory !== 'string' || !path.isAbsolute(request.directory)) throw new Error('Choose a directory.');
      const directory = path.resolve(request.directory);
      const insideView = worlds.directory(focus, directory) === directory;
      const physical = insideView ? await worlds.physical(focus, directory) : directory;
      const created = await createName(physical, request);
      return { path: path.join(directory, path.relative(physical, created.path)), directory: created.directory };
    });
    handle('prefix:list', async id => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('Closed tab.');
      return listPrefixes(await prefixEnvironment(focus));
    });
    handle('prefix:set', async (id, directory, enabled) => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('Closed tab.');
      const prefixes = await setPrefix(directory, enabled, await prefixEnvironment(focus));
      for (const terminalId of terminals.keys()) sendTerminal({ type: 'anchor', id: terminalId });
      return prefixes;
    });
    handle('focus:close', id => {
      grepJobs.cancelTab(id);
      const focus = focuses.get(id); focus?.watcher?.close(); clearTimeout(focus?.watchTimer); focuses.delete(id);
      focus?.anchor?.close();
      publishTabs();
      for (const [terminalId, owner] of terminals) if (owner === id) {
        forgetTerminal(terminalId, focus);
        sendTerminal({ type: 'close', id: terminalId });
      }
    });
    handle('terminal:open', async (id, terminalId) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      await startTerminal(focus, terminalId);
    });
    handle('eternal:open', async (id, terminalId) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      return startTerminal(focus, terminalId, { eternal: true });
    });
    handle('terminal:external', async id => {
      if (!systemTerminals) throw new Error('Opening a tab shell in the system terminal requires Linux or macOS.');
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      await startTerminal(focus, randomUUID(), { external: true });
    });
    handle('terminal:layout', (id, bounds, focus) => systemTerminals?.layout(id, bounds, focus));
    handle('terminal:close', (id, terminalId) => {
      if (terminals.get(terminalId) !== id) return;
      forgetTerminal(terminalId, focuses.get(id));
      sendTerminal({ type: 'close', id: terminalId });
    });
    handle('shell:prefix', (id, action) => shellPrefix(focuses.get(id), action));
    handle('shell:settings', (action, request) => {
      if (process.platform === 'win32') throw new Error('Login shells and Unix startup files require a Unix host.');
      if (action === 'read') return terminalSettings();
      if (action === 'save') return saveTerminalSettings(request);
      if (action === 'edit') return editStartup(request);
      if (action === 'change') return changeLoginShell(request);
      throw new Error('Unknown Terminal setting.');
    });
    handle('terminal:run', async (id, source) => {
      const focus = focuses.get(id);
      if (!focus?.terminalId) throw new Error('Open this tab’s shell first.');
      if (typeof source !== 'string' || !source.trim() || source.includes('\0') || Buffer.byteLength(source) > 16000) throw new Error('Enter a shell command up to 16 KB.');
      sendTerminal({ type: 'run', id: focus.terminalId, source });
    });
    handle('world:enter', async (id, name) => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('Closed tab.');
      const folder = path.isAbsolute(name);
      const directory = folder ? worlds.directory(focus, name) : await worlds.enter(name);
      if (folder && !(await fs.stat(await worlds.physical(focus, directory))).isDirectory()) throw new Error('Choose a folder.');
      const previous = { worldRoot: focus.worldRoot, worldName: focus.worldName, previousDirectory: focus.previousDirectory };
      focus.previousDirectory ??= focus.cwd;
      focus.worldRoot = directory;
      focus.worldName = folder ? 'folder' : name;
      try { return await navigate(id, directory); }
      catch (error) { Object.assign(focus, previous); throw error; }
    });
    handle('world:leave', async id => {
      const focus = focuses.get(id);
      if (!focus) throw new Error('Closed tab.');
      let directory = focus.worldName === 'folder' ? focus.previousDirectory : null;
      focus.worldRoot = focus.worldName = focus.previousDirectory = null;
      if (directory && !await worlds.physical(focus, directory).then(path => fs.stat(path)).then(stat => stat.isDirectory(), () => false)) directory = null;
      return navigate(id, directory || os.homedir());
    });
    handle('world:books', name => worlds.books(name));
    handle('world:quotes', () => fs.readFile(require('../../lib/paths.cjs').etc('default', 'fan-mail.json'), 'utf8').then(JSON.parse));
    handle('verse:catalog', () => verses.catalog());
    handle('verse:chapter', (book, chapter) => verses.chapter(book, chapter));
    handle('verse:get', reference => verses.get(reference));
    handle('verse:random', () => verses.random('Genesis'));
    handle('verse:commentary', (id, text) => verses.saveCommentary(id, text));
    handle('navigate', navigate);
    handle('list', async id => {
      const focus = focuses.get(id);
      if (!focus) throw new Error(ui("closed-tab-"));
      const { cwd, worldName, worldRoot } = focus;
      const config = await configFor(cwd);
      const entries = await worlds.list({ cwd, worldName, worldRoot }, config.values.show_hidden === 'true');
      return { cwd, samuel, entries, config };
    });
    handle('directory:list', async (id, directory, { hidden } = {}) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      const cwd = worlds.directory(focus, directory);
      const config = await configFor(cwd);
      return worlds.list({ ...focus, cwd }, hidden === true || config.values.show_hidden === 'true');
    });
    handle('grep:search', request => {
      const focus = focuses.get(request?.tabId);
      if (!focus) throw new Error('That tab has closed.');
      const { id, cwd, worldRoot, worldName } = focus;
      return grepJobs.start(request.id, id, signal => grep.search({ cwd, worldRoot, worldName }, request, signal));
    });
    handle('grep:cancel', grepJobs.cancel);
    handle('chat', () => { throw new Error('Choose Eternal from the terminal pane menu to start a conversation.'); });
    handle('file:read', async filename => {
      const logical = path.resolve(filename);
      // The target supplies relative links and language detection; the tab keeps the path the user opened.
      const target = await fs.realpath(await sourcePath(logical));
      const config = await configFor(target);
      const file = await files.read(target, config.values, config.languageRules);
      if (file.kind === 'image' || file.kind === 'video') file.url = await mediaURL(target, file.mime);
      return { ...file, path: logical, name: path.basename(logical), linkPath: target === logical ? undefined : target, config };
    });
    handle('editor:language-rule', (filename, language, scope) => appendEditorRecord(ruleFile, languageRuleLine(path.resolve(filename), language, scope)));
    handle('editor:language-feedback', feedback => appendEditorRecord(feedbackFile, languageFeedbackLine(feedback)));
    handle('path:stat', async filename => { const absolute = path.resolve(filename); const stat = await fs.stat(await sourcePath(absolute)); return { path: absolute, directory: stat.isDirectory() }; });
    handle('file:save', async (filename, ...args) => files.save(await destination(filename), ...args));
    handle('file:create', async (filename, directory) => files.create(await destination(filename), directory));
    handle('file:move', async (source, target, { rename } = {}) => {
      const physical = await sourcePath(source);
      if (!rename) return files.move(physical, await destination(target));
      if (path.dirname(path.resolve(source)) !== path.dirname(path.resolve(target))) throw new Error('Each name must stay in its current folder.');
      return files.move(physical, path.join(path.dirname(physical), path.basename(target)), { rename: true });
    });
    handle('file:copy', async (source, target) => { target = await destination(target); await fs.cp(await sourcePath(source), target, { recursive: true, errorOnExist: true, force: false }); return target; });
    handle('file:trash', filename => sourcePath(filename).then(value => require('../../lib/trash.cjs').trash(value, target => shell.trashItem(target))));
    handle('file:external', async filename => {
      const error = await shell.openPath(await sourcePath(filename));
      if (error) throw new Error(error);
    });
    handle('file:reveal', filename => sourcePath(filename).then(value => shell.showItemInFolder(value)));
    handle('clipboard:path', (filename, relativeTo) => clipboard.writeText(relativeTo ? path.relative(relativeTo, filename) || '.' : path.resolve(filename)));
    handle('clipboard:text', text => clipboard.writeText(text));
    handle('choose', platform.choose);
    handle('choose:save', platform.chooseSave);
    handle('settings:save', async (values, scope) => { await saveSettings(values, scope, configOptions); configCache.clear(); });
    handle('config:reload', () => configCache.clear());
    handle('words:read', async () => JSON.parse(await fs.readFile(paths.etc('default', 'words.json'), 'utf8')));
    handle('mail', async (id, action, fields) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      return mail(action, fields, { config: await configFor(focus.cwd), directory: await worlds.physical(focus), openExternal: url => shell.openExternal(url) });
    });
    handle('keys:save', async (id, value, action, command, expected, when) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      await keys.saveHome(await configFor(focus.cwd), value, action, command, expected, when);
      configCache.clear();
    });
    handle('keys:run', async (id, combo, context = '', help = false, pane) => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      const config = await configFor(focus.cwd);
      const binding = pane === undefined ? config.keys.bindings.find(item => item.combo === combo)
        : require('../../lib/key-names.cjs').match(config.keys.bindings, combo, pane);
      if (!binding) throw new Error('Key binding no longer exists. Reload keys.');
      if (binding.kind !== 'exec') return binding;
      return keys.program(binding.filename, help === true ? ['--help'] : [], { cwd: await worlds.physical(focus), env: { ...config.environment, PATH: [path.join(paths.root, 'bin'), config.environment.PATH || process.env.PATH].join(path.delimiter), YHWH_KEY: combo, YHWH_PREFIX: binding.prefix, YHWH_TAB: id, YHWH_TAB_ANCHOR: focus.anchor.filename }, input: String(context) });
    });
    handle('keys:shell', async (id, command, directory = '') => {
      const focus = focuses.get(id); if (!focus) throw new Error('Closed tab.');
      const config = await configFor(focus.cwd);
      const view = keys.namespace(config.keys.bindings, `cd ${directory}`);
      if (/^cd(?:\s|$)/.test(command.trim())) { const next = keys.namespace(config.keys.bindings, command, directory); return { directory: next.directory, stdout: keys.listing(next.bindings), code: 0 }; }
      if (['ls', 'pwd'].includes(command.trim())) return { directory, stdout: command.trim() === 'pwd' ? `/${directory}\n` : keys.listing(view.bindings), code: 0 };
      return keys.program(process.env.YHWH_BASH || 'bash', ['--noprofile', '--norc', '-c', command], { cwd: await worlds.physical(focus), env: { ...config.environment, YHWH_KEYS_NAMESPACE: directory, YHWH_PREFIX: config.userDirectory }, input: keys.listing(view.bindings) });
    });
    handle('config:open', async () => {
      const filename = settingsFile(userDirectory(), path.parse(os.homedir()).root, three ? 'rc.three' : 'rc');
      await fs.mkdir(path.dirname(filename), { recursive: true });
      await fs.writeFile(filename, '', { mode: 0o600, flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      return filename;
    });
    handle('words:save', async words => {
      const filename = require('../../lib/paths.cjs').etc('default', 'words.json');
      const original = JSON.parse(await fs.readFile(filename, 'utf8'));
      for (const [key, value] of Object.entries(words)) { if (!(key in original) || typeof value !== 'string') throw new Error(ui("unknown-text-entry-")); original[key] = value; }
      await fs.writeFile(filename, `${JSON.stringify(original, null, 2)}\n`);
      return original;
    });
    handle('plugins', async (configuration, origins = {}) => {
      const directories = [path.join(root, 'plugins', 'hello-world')];
      let extra = [];
      try { extra = JSON.parse(configuration || '[]'); } catch { throw new Error(ui("plugins-must-be-a-json-array-of-plugin-directori")); }
      for (const value of extra) directories.push(path.resolve(origins.plugins || userDirectory(), value));
      const plugins = [];
      for (const directory of [...new Set(directories)]) {
        try { plugins.push({ directory, source: await fs.readFile(path.join(directory, 'main.js'), 'utf8') }); }
        catch (error) { plugins.push({ directory, error: error.message }); }
      }
      return plugins;
    });
    handle('circus', () => require('../../lib/circus.cjs').nextPair());
    handle('merch', platform.merch || (action => {
      if (action === 'mode') return 'unavailable';
      throw new Error('This interface needs an in-app service browser for merch. Use YHWH desktop or mobile.');
    }));
    handle('house:credentials', platform.houseCredentials || unavailableCredentials);
    handle('external', async url => {
      const parsed = new URL(url);
      if (!['https:', 'http:', 'mailto:'].includes(parsed.protocol)) throw new Error(ui("only-web-and-email-links-can-open-externally-"));
      await shell.openExternal(parsed.href);
    });
    handle('offering:piece', async directory => {
      const filename = await platform.choose('file', directory, ui("choose-a-piece-offering"));
      if (!filename) return null;
      // A mailto cannot attach files portably. State that explicitly; never claim
      // that choosing a file uploaded or emailed its contents.
      await shell.openExternal(pieceOfferingDraft(path.basename(filename)));
      return filename;
    });
    handle('window:close', confirmAndQuit);
  }

  function open(opening) {
    if (loaded) send('open', opening);
    else pendingOpens.push(opening);
  }

  function terminal(type, message) {
    if (['write', 'resize'].includes(type) && terminals.has(message?.id)) sendTerminal({ ...message, type });
  }

  function quit(closeFocus = false) {
    if (quitting || !loaded) return true;
    if (!quitAttempt) send('command', binnamon && closeFocus ? 'close-tab' : 'quit');
    return false;
  }

  function stop() {
    quitting = true;
    binnamon?.stop();
    systemTerminals?.stop();
    modeSongs.stop();
    grepJobs.cancelAll();
    windowSession?.close();
    windowSession = undefined;
    for (const focus of focuses.values()) {
      focus.anchor?.close();
      focus.watcher?.close(); clearTimeout(focus.watchTimer);
    }
    if (host?.connected) host.disconnect();
  }

  return { start, open, request, terminal, quit, stop, resetBinnamon() {
    grepJobs.cancelAll();
    systemTerminals?.layout();
    return binnamon?.reset();
  } };
};
