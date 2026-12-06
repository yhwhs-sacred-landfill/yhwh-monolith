const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session } = require('electron');
const { execFile, spawn } = require('node:child_process');
const { chmod, link, mkdir, mkdtemp, open, rm, stat } = require('node:fs/promises');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { promisify } = require('node:util');
const { desktopRecording } = require('../../lib/desktop-recording.cjs');
const run = promisify(execFile);

const shortcut = 'Control+Shift+Alt+R';
const chunkChannel = 'screen-capture:chunk';
const endedChannel = 'screen-capture:ended';

function monitorAudio(filename) {
  const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'pulse', '-fragment_size', '3840', '-i', '@DEFAULT_MONITOR@', '-c:a', 'libopus',
    '-stats_period', '0.1', '-progress', 'pipe:1', filename], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-4000); });
  const done = new Promise(resolve => {
    child.once('error', error => { stderr = error.message; });
    child.once('close', code => resolve(code));
  });
  const lines = createInterface({ input: child.stdout });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('System audio did not start.')), 6000);
    lines.on('line', line => {
      const samples = Number(line.match(/^out_time_us=(\d+)$/)?.[1]);
      if (samples > 0) {
        clearTimeout(timer);
        lines.close();
        child.stdout.resume();
        resolve(performance.now() - samples / 1000);
      }
    });
    done.then(() => reject(new Error(`System audio is unavailable. Linux recording needs FFmpeg and a PulseAudio or PipeWire output monitor. ${stderr}`.trim())));
    done.then(() => clearTimeout(timer));
  });
  async function stop() {
    child.kill('SIGINT');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await done; } finally { clearTimeout(timeout); }
  }
  return { ready, done, stop };
}

function createScreenRecorder(notify) {
  const captureSession = session.fromPartition('yhwh-screen-capture');
  let current;
  function report(error) { notify(error.message); }
  function finishFromCapture() {
    if (current?.active) stop().then(message => { if (message) notify(message); }, report);
  }

  captureSession.setDisplayMediaRequestHandler(async (request, respond) => {
    if (!current?.window || request.frame !== current.window.webContents.mainFrame || !request.userGesture) return respond(null);
    const recording = current;
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const display = screen.getPrimaryDisplay();
      const source = sources.find(item => item.display_id === String(display.id)) || sources[0];
      if (!source || recording !== current) return respond(null);
      respond({ video: source, ...(request.audioRequested && { audio: 'loopback' }) });
    } catch { respond(null); }
  });

  ipcMain.handle(chunkChannel, ({ senderFrame }, bytes) => {
    if (!current?.window || senderFrame !== current.window.webContents.mainFrame || !(bytes instanceof ArrayBuffer)) {
      throw new Error('Untrusted screen recording data.');
    }
    return current.file.writeFile(Buffer.from(bytes));
  });
  ipcMain.on(endedChannel, ({ senderFrame }) => {
    if (current?.window && senderFrame === current.window.webContents.mainFrame) {
      if (current.active) finishFromCapture();
      else current.ended = true;
    }
  });

  async function cleanup(recording) {
    if (recording.shortcut) globalShortcut.unregister(shortcut);
    if (recording.window && !recording.window.isDestroyed()) recording.window.destroy();
    try {
      await recording.audio?.stop();
      await recording.file?.close();
      if (recording.directory && !recording.keep) await rm(recording.directory, { recursive: true, force: true });
    } finally { current = undefined; }
  }

  async function start(recording) {
    try {
      const videos = app.getPath('videos');
      await mkdir(videos, { recursive: true });
      recording.directory = await mkdtemp(path.join(videos, '.yhwh-recording-'));
      recording.video = path.join(recording.directory, 'video.webm');
      recording.file = await open(recording.video, 'wx', 0o600);
      if (recording.cancelled) throw new Error('Screen recording cancelled.');
      const { x, y, height } = screen.getPrimaryDisplay().workArea;
      recording.window = new BrowserWindow({
        x: x + 12, y: y + height - 38, width: 24, height: 24, show: false,
        frame: false, resizable: false, transparent: true, focusable: false, skipTaskbar: true, alwaysOnTop: true,
        webPreferences: { session: captureSession, preload: path.join(__dirname, 'screen-capture-preload.cjs'),
          contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
      });
      recording.window.setIgnoreMouseEvents(true);
      recording.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      const web = recording.window.webContents;
      web.setWindowOpenHandler(() => ({ action: 'deny' }));
      web.on('will-navigate', event => event.preventDefault());
      web.on('render-process-gone', () => { if (recording.active) finishFromCapture(); });
      await recording.window.loadFile(path.join(__dirname, 'screen-indicator.html'));
      await web.executeJavaScript(`screenCapture.prepare(${process.platform !== 'linux'})`, true);
      if (process.platform === 'linux') {
        recording.audioFile = path.join(recording.directory, 'audio.ogg');
        recording.audio = monitorAudio(recording.audioFile);
        const audioStart = await recording.audio.ready;
        recording.offset = Math.max(0, (performance.now() - audioStart) / 1000);
        recording.audio.done.then(() => {
          if (recording.active) finishFromCapture();
          else recording.ended = true;
        });
      }
      if (recording.ended || recording.cancelled) throw new Error('Screen capture ended before recording could start.');
      await web.executeJavaScript('screenCapture.start()');
      if (recording.ended || recording.cancelled) throw new Error('Screen capture ended before recording could start.');
      recording.active = true;
      recording.window.showInactive();
      const started = performance.now();
      recording.shortcut = globalShortcut.register(shortcut, () => {
        if (performance.now() - started > 500) finishFromCapture();
      });
      return 'Screen recording started.';
    } catch (error) {
      await cleanup(recording);
      throw error;
    }
  }

  function stop() {
    const recording = current;
    if (!recording?.active) return recording?.saving || Promise.resolve();
    recording.active = false;
    recording.saving = save(recording);
    return recording.saving;
  }

  async function save(recording) {
    try {
      recording.window.hide();
      await recording.window.webContents.executeJavaScript('screenCapture.stop()');
      await recording.file.close();
      await recording.audio?.stop();
      if (!(await stat(recording.video)).size) throw new Error('The recording did not contain any video.');
      const tag = path.basename(recording.directory).split('-').at(-1);
      const date = new Date().toISOString().replaceAll(':', '-').slice(0, 19).replace('T', ' ');
      const filename = path.join(path.dirname(recording.directory), `Screen recording ${date}-${tag}.webm`);
      let video = recording.video;
      if (recording.audioFile) {
        video = path.join(recording.directory, 'screen.webm');
        await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', recording.video,
          '-ss', recording.offset.toFixed(3), '-i', recording.audioFile, '-map', '0:v:0', '-map', '1:a:0',
          '-c:v', 'copy', '-c:a', 'libopus', '-shortest', video]);
      }
      await chmod(video, 0o600);
      await link(video, filename);
      return `Screen recording saved to ${filename}`;
    } catch (error) {
      recording.keep = true;
      throw new Error(`${error.message}\nRecording files are in ${recording.directory}`);
    } finally { await cleanup(recording); }
  }

  return {
    toggle() {
      if (process.env.QDE_SCREEN_RECORDER || process.env.BINNAMON_SCREEN_RECORDER === '1') return desktopRecording();
      if (current?.active) return stop();
      if (current) return Promise.resolve(current.saving ? 'Saving screen recording…' : 'Starting screen recording…');
      current = {};
      current.starting = start(current);
      return current.starting;
    },
    async finish() {
      if (!current) return;
      if (!current.active && !current.saving) {
        current.cancelled = true;
        if (current.window && !current.window.isDestroyed()) current.window.destroy();
        await current.starting.catch(() => {});
      }
      return stop();
    },
    get busy() { return Boolean(current); },
  };
}

module.exports = { createScreenRecorder };
