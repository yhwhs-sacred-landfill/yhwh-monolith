const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { modeSongPlaylist, songStart } = require('../../lib/levels.cjs');

const loop = enabled => enabled ? 'inf' : 'no';

function createModeSongs(publish) {
  let current, state = null;

  function update(changes) {
    if (Object.keys(changes).every(key => state[key] === changes[key])) return;
    state = { ...state, ...changes };
    publish(state);
  }

  function start(id, repeat) {
    const playlist = modeSongPlaylist(id).map(({ id, song, label }) => ({ id, song, label, start: songStart(song) }));
    if (!playlist.length) return;
    if (!['all', 'one', 'once'].includes(repeat)) repeat = 'all';
    if (process.platform === 'win32') throw new Error('Mode-song streaming needs mpv with Unix playback controls.');
    const player = spawn('mpv', [
      '--no-config', '--no-load-scripts', '--no-autoload-files', '--no-terminal', '--vid=no',
      '--ytdl-format=bestaudio/best', '--script-opts=ytdl_hook-all_formats=no',
      '--input-ipc-client=fd://3', `--loop-playlist=${loop(repeat === 'all')}`, `--loop-file=${loop(repeat === 'one')}`,
      ...playlist.flatMap(({ song, start }) => start ? ['--{', `--start=${start}`, song, '--}'] : [song]),
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    // Only the child inherits this connection. Closing it also shuts down mpv.
    const connection = player.stdio[3];
    const playback = current = {
      player, connection, playlist,
      send: (...command) => connection?.write(JSON.stringify({ command }) + '\n'),
    };
    state = { id, repeat, paused: false, position: 0, duration: 0 };
    publish(state);

    function finish(error) {
      if (current !== playback) return;
      current = undefined;
      state = null;
      publish(error ? { error } : null);
    }
    player.once('error', error => finish(error.code === 'ENOENT'
      ? 'Install mpv and yt-dlp to play YHWH songs.'
      : `Could not start song playback. ${error.message}`));
    player.once('close', code => finish(code ? 'Playback stopped. Check your connection and yt-dlp.' : undefined));
    if (!connection) return;
    connection.on('error', () => connection.destroy());
    const reader = createInterface({ input: connection });
    reader.on('line', line => {
      if (current !== playback) return;
      const { event, name, data, reason } = JSON.parse(line);
      if (event === 'end-file' && reason === 'error') {
        const track = playlist.find(track => track.id === state.id);
        publish({ ...state, error: `Could not stream the ${track.label} YHWH song.` });
      }
      if (event !== 'property-change') return;
      if (name === 'playlist-pos') {
        const track = playlist[data];
        if (track && track.id !== state.id) update({ id: track.id, position: 0, duration: 0 });
      }
      if (name === 'pause' && typeof data === 'boolean') update({ paused: data });
      if (!Number.isFinite(data)) return;
      const { start } = playlist.find(track => track.id === state.id);
      if (name === 'duration') update({ duration: Math.max(0, data - start) });
      if (name === 'time-pos') update({ position: Math.max(0, Math.floor(data - start)) });
    });
    for (const [index, name] of ['playlist-pos', 'pause', 'duration', 'time-pos'].entries()) {
      playback.send('observe_property', index + 1, name);
    }
  }

  function control(action, value, repeat) {
    if (action === 'start' && !current) return start(value, repeat);
    if (!current) return;
    if (action === 'toggle' || action === 'start') current.send('cycle', 'pause');
    if (action === 'repeat' && ['all', 'one', 'once'].includes(value)) {
      current.send('set_property', 'loop-playlist', loop(value === 'all'));
      current.send('set_property', 'loop-file', loop(value === 'one'));
      update({ repeat: value });
    }
    if (action === 'seek' && Number.isFinite(value) && state.duration > 0) {
      const { start } = current.playlist.find(track => track.id === state.id);
      current.send('seek', start + Math.max(0, Math.min(value, state.duration)), 'absolute+exact');
    }
  }

  return {
    control, state: () => state,
    stop() {
      const playback = current;
      current = undefined;
      state = null;
      playback?.connection?.destroy();
      playback?.player.kill();
    },
  };
}

module.exports = { createModeSongs };
