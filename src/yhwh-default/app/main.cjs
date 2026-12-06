const { app, BrowserWindow, ipcMain, dialog, Menu, shell, clipboard } = require('electron');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const paths = require('../../lib/paths.cjs');
const ui = require('../../lib/text.cjs').text(require('../../../etc/default/text-main.json'));
const { userDirectory } = require('./config.cjs');
const createSession = require('./session.cjs');
const { createMerchBrowser } = require('./merch-browser.cjs');
const { createScreenRecorder } = require('./screen-recorder.cjs');
const { binnamonWindowShape } = require('../../lib/binnamon-shape.mjs');

const three = process.env.YHWH_INTERFACE === 'three';
const development = process.env.YHWH_DESKTOP_FLAVOR === 'development';
const binnamon = !three && process.env.BINNAMON_SESSION === '1';
const qde = !three && process.env.QDE_MINIMAL === '1';
const dataDirectory = three ? process.env.YHWH_THREE_DATA_DIR : process.env.YHWH_DATA_DIR;
const profile = dataDirectory || path.join(userDirectory(), three ? 'state-three' : development ? 'state-development' : 'state');
const entry = pathToFileURL(paths.etc('default', 'index.html')).href;
let window, recorder;
const merch = createMerchBrowser({ window: () => window, profile });

const session = createSession({
  handle(name, callback) {
    ipcMain.handle(name, (event, ...args) => {
      if (event.sender !== window?.webContents || event.senderFrame?.url !== entry || event.senderFrame !== window.webContents.mainFrame) throw new Error(ui("untrusted-window-"));
      return callback(...args);
    });
  },
  send(channel, message) { if (window && !window.isDestroyed()) window.webContents.send(channel, message); },
  shell, clipboard, merch: merch.call,
  record: () => recorder.toggle(),
  async choose(kind, directory, title) {
    const result = await dialog.showOpenDialog(window, { title, defaultPath: directory, properties: [kind === 'directory' ? 'openDirectory' : 'openFile'] });
    return result.canceled ? null : result.filePaths[0];
  },
  async chooseSave(directory, name) {
    const result = await dialog.showSaveDialog(window, { defaultPath: path.join(directory, name) });
    return result.canceled ? null : result.filePath;
  },
  async close() {
    try { await recorder.finish(); }
    catch (error) { dialog.showErrorBox('Screen recording', error.message); }
    window.close();
  },
  setFocusShape(layout) {
    const [width, height] = window.getContentSize();
    window.setShape(binnamonWindowShape(layout, width, height));
  },
}, { profile, interfaceName: three ? 'three' : 'default' });

// Chromium locks its data directory to a display. Keep Binnamon's lock separate
// while the app continues to read and write the existing YHWH profile.
const userData = binnamon && !dataDirectory ? path.join(userDirectory(), 'state-binnamon') : profile;
mkdirSync(userData, { mode: 0o700, recursive: true });
app.setPath(ui("userdata"), userData);
app.setName(ui("yhwh"));
if (process.platform === 'linux') {
  app.setDesktopName(development ? 'yhwh-development.desktop' : 'yhwh.desktop');
  app.commandLine.appendSwitch('class', development ? 'yhwh-development' : 'yhwh');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv, cwd) => {
    session.request(argv, cwd).then(opening => {
      if (!opening.externalTerminal) { window?.show(); window?.focus(); }
      session.open(opening);
    }).catch(error => window?.webContents.send('error', error.message));
  });
  app.on('open-file', (event, filename) => { event.preventDefault(); session.open({ path: filename }); });
  app.whenReady().then(launch).catch(error => { dialog.showErrorBox(ui("yhwh-could-not-start"), error.stack || error.message); app.quit(); });
}
app.on('will-quit', session.stop);

async function launch() {
  recorder = createScreenRecorder(message => {
    if (window && !window.isDestroyed()) window.webContents.send('screen-recording:status', message);
  });
  await session.start(process.argv, process.cwd());
  for (const type of ['write', 'resize']) {
    ipcMain.on(`terminal:${type}`, (event, message) => { if (event.senderFrame.url === entry) session.terminal(type, message); });
  }
  Menu.setApplicationMenu(null);
  const icon = paths.share('assets', development ? 'icon-development.png' : 'icon.png');
  app.dock?.setIcon(icon);
  const { maximized, ...geometry } = require('../../../etc/default/window.json');
  window = new BrowserWindow({
    ...geometry,
    ...(qde && { frame: false }),
    title: ui("yhwh"), icon, autoHideMenuBar: true,
    webPreferences: { preload: paths.output('default/ui/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (maximized) window.maximize();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) {
      merch.close();
      session.resetBinnamon();
    }
  });
  window.webContents.on('render-process-gone', () => session.resetBinnamon());
  let quitting = false;
  window.on('close', event => { if (!session.quit(!quitting)) event.preventDefault(); });
  app.on('before-quit', event => {
    if (!session.quit()) return event.preventDefault();
    quitting = true;
    if (recorder.busy) {
      event.preventDefault();
      recorder.finish().catch(error => dialog.showErrorBox('Screen recording', error.message)).finally(() => app.quit());
    }
  });
  window.on('closed', () => { merch.close(); app.quit(); });
  await window.loadURL(entry);
}
