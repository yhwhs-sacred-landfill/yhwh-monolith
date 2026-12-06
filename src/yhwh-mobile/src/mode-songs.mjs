import { modeSongPlaylist } from '../../lib/levels.cjs';
import { shuffleSongs, songRepeatModes } from '../../lib/song-playback.cjs';

export const bundledSongURL = name => new URL(`assets/songs/${encodeURIComponent(name)}`, import.meta.url).href;

function setRepeat(player, repeat) {
  player.repeat = repeat;
  player.order = repeat === 'shuffle' ? shuffleSongs(player.playlist, player.track.id) : player.playlist;
  player.audio.loop = repeat === 'one';
}

export function createLocalModeSongs(storage, mediaURL, publish) {
  let current;

  function update(player) {
    if (current !== player) return;
    const { audio, track, repeat, paused } = player;
    publish({
      id: track.id, repeat, paused,
      position: Math.floor(audio.currentTime), duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    });
  }

  function finish(player, error) {
    if (current !== player) return;
    current = undefined;
    player.audio.pause();
    player.audio.removeAttribute('src');
    player.audio.load();
    if (player.url?.startsWith('blob:')) URL.revokeObjectURL(player.url);
    publish(error ? { error } : null);
  }

  async function load(player) {
    const { track } = player;
    try {
      const url = track.asset ? bundledSongURL(track.asset)
        : mediaURL?.(track.file) || URL.createObjectURL(new Blob([await storage.read(track.file)], { type: 'audio/mpeg' }));
      if (current !== player) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      if (player.url?.startsWith('blob:')) URL.revokeObjectURL(player.url);
      player.url = url;
      player.audio.src = url;
      update(player);
      if (!player.paused) await player.audio.play();
    } catch (error) {
      if (error.name !== 'AbortError') finish(player, `Could not play ${track.label}.`);
    }
  }

  async function start(level, repeat, selected) {
    const playlist = modeSongPlaylist(level, selected);
    if (!playlist.length) return;
    if (current) finish(current);
    const audio = new Audio();
    if (!songRepeatModes.includes(repeat)) repeat = 'all';
    const player = current = { audio, playlist, repeat, paused: false, track: playlist[0] };
    update(player);
    const local = await Promise.all(playlist.map(async track => {
      if (track.asset) return { ...track, exists: true };
      const file = `/YHWH Songs/${track.id}.mp3`;
      const stat = await storage.stat(file);
      return { ...track, file, exists: stat && !stat.directory };
    })).catch(error => { finish(player, error.message); return []; });
    if (current !== player) return;
    if (!local[0].exists) {
      finish(player, `Add ${local[0].file} to your YHWH files to play this song here.`);
      return;
    }
    player.playlist = local.filter(track => track.exists);
    player.track = player.playlist[0];
    setRepeat(player, player.repeat);
    audio.ontimeupdate = audio.ondurationchange = () => update(player);
    audio.onpause = () => { if (!audio.ended) { player.paused = true; update(player); } };
    audio.onplay = () => { player.paused = false; update(player); };
    audio.onerror = () => finish(player, `Could not play ${player.track.label}.`);
    audio.onended = () => {
      if (current !== player) return;
      const index = player.order.indexOf(player.track);
      player.track = player.order[(index + 1) % player.order.length];
      return load(player);
    };
    await load(player);
  }

  return async (action, value, repeat, selected) => {
    if (action === 'select' && typeof selected === 'string') return start(value, repeat, selected);
    const player = current;
    if (!player) {
      if (action === 'start') await start(value, repeat);
      return;
    }
    if (action === 'stop') return finish(player);
    const { audio } = player;
    if (action === 'pause') {
      player.paused = true;
      audio.pause();
      update(player);
    }
    if (action === 'start' || action === 'toggle') {
      player.paused = !player.paused;
      update(player);
      if (player.paused) audio.pause();
      else if (player.url) await audio.play().catch(error => {
        if (error.name !== 'AbortError') finish(player, error.message);
      });
    }
    if (action === 'repeat' && songRepeatModes.includes(value) && player.repeat !== value) {
      setRepeat(player, value);
      update(player);
    }
    if (action === 'seek' && Number.isFinite(value) && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.max(0, Math.min(value, audio.duration));
      update(player);
    }
  };
}
