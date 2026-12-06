import { modeSongPlaylist } from '../../lib/levels.cjs';

export function createLocalModeSongs(storage, mediaURL, publish) {
  let current;

  function update(player) {
    if (current !== player) return;
    const { audio, index, playlist, repeat, paused } = player;
    publish({
      id: playlist[index].id, repeat, paused,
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
    const track = player.playlist[player.index];
    try {
      const url = mediaURL?.(track.file) || URL.createObjectURL(new Blob([await storage.read(track.file)], { type: 'audio/mpeg' }));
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
      if (error.name !== 'AbortError') finish(player, `Could not play ${track.file}.`);
    }
  }

  async function start(id, repeat) {
    const playlist = modeSongPlaylist(id);
    if (!playlist.length) return;
    const audio = new Audio();
    const player = current = { audio, playlist, repeat, paused: false, index: 0 };
    update(player);
    const local = await Promise.all(playlist.map(async ({ id }) => {
      const file = `/YHWH Songs/${id}.mp3`;
      const stat = await storage.stat(file);
      return { id, file, exists: stat && !stat.directory };
    })).catch(error => { finish(player, error.message); return []; });
    if (current !== player) return;
    if (!local[0].exists) {
      finish(player, `Add ${local[0].file} to your YHWH files to play this song here.`);
      return;
    }
    player.playlist = local.filter(track => track.exists);
    audio.loop = player.repeat === 'one';
    audio.ontimeupdate = audio.ondurationchange = () => update(player);
    audio.onpause = () => { if (!audio.ended) { player.paused = true; update(player); } };
    audio.onplay = () => { player.paused = false; update(player); };
    audio.onerror = () => finish(player, `Could not play ${player.playlist[player.index].file}.`);
    audio.onended = () => {
      if (player.index + 1 === player.playlist.length && player.repeat === 'once') return finish(player);
      player.index = (player.index + 1) % player.playlist.length;
      load(player);
    };
    await load(player);
  }

  return async (action, value, repeat) => {
    const player = current;
    if (!player) {
      if (action === 'start') await start(value, repeat);
      return;
    }
    const { audio } = player;
    if (action === 'start' || action === 'toggle') {
      player.paused = !player.paused;
      update(player);
      if (player.paused) audio.pause();
      else if (player.url) await audio.play().catch(error => {
        if (error.name !== 'AbortError') finish(player, error.message);
      });
    }
    if (action === 'repeat' && ['all', 'one', 'once'].includes(value)) {
      player.repeat = value;
      audio.loop = value === 'one';
      update(player);
    }
    if (action === 'seek' && Number.isFinite(value) && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.max(0, Math.min(value, audio.duration));
      update(player);
    }
  };
}
