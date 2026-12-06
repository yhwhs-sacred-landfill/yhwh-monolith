const { contextBridge, ipcRenderer } = require('electron');

let stream, recorder, finished;

contextBridge.exposeInMainWorld('screenCapture', {
  async prepare(audio) {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio });
    if (audio && !stream.getAudioTracks().some(track => track.readyState === 'live')) {
      throw new Error('System audio is unavailable. Check screen and system audio permissions.');
    }
    for (const track of stream.getTracks()) track.addEventListener('ended', () => ipcRenderer.send('screen-capture:ended'));
  },
  start() {
    recorder = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 8_000_000 });
    let writes = Promise.resolve();
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return;
      writes = writes.then(async () => ipcRenderer.invoke('screen-capture:chunk', await data.arrayBuffer()));
      writes.catch(() => ipcRenderer.send('screen-capture:ended'));
    };
    finished = new Promise((resolve, reject) => {
      recorder.onstop = () => writes.then(resolve, reject);
      recorder.onerror = event => reject(event.error);
    });
    finished.catch(() => ipcRenderer.send('screen-capture:ended'));
    recorder.start(1000);
  },
  async stop() {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach(track => track.stop());
    await finished;
  },
});
