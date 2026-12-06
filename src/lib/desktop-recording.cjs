const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

async function desktopRecording() {
  if (process.env.QDE_SCREEN_RECORDER) {
    await run(process.env.QDE_SCREEN_RECORDER, [], { timeout: 15000 });
    return 'Toggled qde screen recording.';
  }
  if (process.env.BINNAMON_SCREEN_RECORDER === '1') {
    const { stdout } = await run('gdbus', ['call', '--session', '--dest', 'org.Cinnamon',
      '--object-path', '/org/Cinnamon', '--method', 'org.Cinnamon.ToggleScreenRecording'], { timeout: 15000 });
    return stdout.includes('true') ? 'Screen recording started.' : 'Screen recording saved.';
  }
  return null;
}

module.exports = { desktopRecording };
