import { createElement, ExternalLink, Maximize, Minimize, Pause, Play, Share, Volume2, VolumeX } from 'lucide';
import { runVideoAction, videoActionForKey, videoActions, videoRates } from '../../lib/video-keys.cjs';

function setIcon(button, label, [tag, attributes, paths]) {
  if (button.dataset.icon === label) return;
  button.dataset.icon = label;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.replaceChildren(createElement([tag, {
    ...attributes, width: 17, height: 17, 'aria-hidden': 'true', focusable: 'false',
  }, paths]));
}

function range(label, max, step) {
  const input = document.createElement('input');
  input.type = 'range';
  input.min = 0;
  input.max = max;
  input.step = step;
  input.setAttribute('aria-label', label);
  return input;
}

function time(value) {
  const seconds = Math.floor(value);
  const minutes = Math.floor(seconds / 60);
  const clock = `${minutes % 60}:${String(seconds % 60).padStart(2, '0')}`;
  return minutes < 60 ? clock : `${Math.floor(minutes / 60)}:${clock.padStart(5, '0')}`;
}

export function mountVideo(root, tools, heading, url, file, { button, close, error, external, mobile, signal, toggleFullscreen, exitFullscreen }) {
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'metadata';
  video.setAttribute('aria-label', file.name);
  root.prepend(video);
  tools.className = 'video-controls';
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'Video controls');

  const seek = range('Seek', 1, 'any');
  seek.className = 'video-seek';
  const transport = document.createElement('div');
  transport.className = 'video-transport';
  const display = document.createElement('span');
  display.className = 'video-time';
  const volume = range('Volume', 100, 1);
  volume.className = 'video-volume';
  const speed = document.createElement('select');
  speed.setAttribute('aria-label', 'Playback speed');
  speed.title = 'Playback speed';
  for (const rate of videoRates) speed.add(new Option(`${rate}×`, rate));

  const togglePlayback = () => {
    if (video.paused) video.play().catch(failure => {
      if (failure.name !== 'AbortError') error('Playback could not start.');
    });
    else video.pause();
  };
  const play = button('Play', togglePlayback);
  const mute = button('Mute', () => { video.muted = !video.muted; });
  const fullscreen = button('Fullscreen', toggleFullscreen);
  const systemLabel = mobile ? 'Open or share' : 'Open in system app';
  const system = button(systemLabel, external);
  setIcon(system, systemLabel, mobile ? Share : ExternalLink);
  transport.append(play, display, mute, volume, speed, fullscreen, system);
  tools.append(seek, transport);

  video.volume = .5;
  const softwareVolume = video.volume === .5;
  video.volume = 1;
  volume.hidden = !softwareVolume;

  function updatePosition() {
    const duration = video.duration;
    const seekable = Number.isFinite(duration) && duration > 0;
    seek.disabled = !seekable;
    seek.max = seekable ? duration : 1;
    if (!seek.matches(':active')) seek.value = seekable ? video.currentTime : 0;
    const elapsed = time(video.currentTime), total = seekable ? time(duration) : '—';
    display.textContent = `${elapsed} / ${total}`;
    seek.setAttribute('aria-valuetext', seekable ? `${elapsed} of ${total}` : elapsed);
  }
  function updateVolume() {
    setIcon(mute, video.muted ? 'Unmute' : 'Mute', video.muted ? VolumeX : Volume2);
    mute.setAttribute('aria-pressed', String(video.muted));
    volume.value = Math.round(video.volume * 100);
    volume.setAttribute('aria-valuetext', `${volume.value}%`);
  }
  function updateFullscreen() {
    const full = document.fullscreenElement === root || root.classList.contains('viewer-fullscreen') || video.webkitDisplayingFullscreen;
    setIcon(fullscreen, full ? 'Exit fullscreen' : 'Fullscreen', full ? Minimize : Maximize);
  }

  let controlsTimer;
  function showControls() {
    root.removeAttribute('data-controls-idle');
    clearTimeout(controlsTimer);
    if (!video.paused && !video.ended) controlsTimer = setTimeout(() => root.setAttribute('data-controls-idle', ''), 2200);
  }
  function updatePlayback() {
    setIcon(play, video.paused ? 'Play' : 'Pause', video.paused ? Play : Pause);
    showControls();
  }
  const on = (target, type, listener) => target.addEventListener(type, listener, { signal });
  for (const event of ['timeupdate', 'durationchange', 'seeked']) on(video, event, updatePosition);
  on(video, 'loadedmetadata', () => { heading.hidden = true; updatePosition(); });
  on(video, 'playing', () => { heading.hidden = true; updatePlayback(); });
  for (const event of ['play', 'pause', 'ended']) on(video, event, updatePlayback);
  on(video, 'ratechange', () => { speed.value = String(video.playbackRate); });
  on(video, 'volumechange', updateVolume);
  on(video, 'error', () => {
    play.disabled = true;
    showControls();
    error('This video could not be played here. Try opening it in another app.');
  });
  on(document, 'fullscreenchange', updateFullscreen);
  for (const event of ['webkitbeginfullscreen', 'webkitendfullscreen']) on(video, event, updateFullscreen);
  const classObserver = new MutationObserver(updateFullscreen);
  classObserver.observe(root, { attributes: true, attributeFilter: ['class'] });
  signal.addEventListener('abort', () => { clearTimeout(controlsTimer); classObserver.disconnect(); }, { once: true });

  video.onclick = () => { root.focus({ preventScroll: true }); togglePlayback(); };
  video.ondblclick = toggleFullscreen;
  seek.oninput = () => { if (!seek.disabled) video.currentTime = Number(seek.value); };
  volume.oninput = () => { video.volume = Number(volume.value) / 100; video.muted = false; };
  speed.onchange = () => { video.playbackRate = Number(speed.value); };
  for (const event of ['pointermove', 'pointerdown', 'focusin']) on(root, event, showControls);
  updatePosition(); updateVolume(); updateFullscreen(); updatePlayback();
  speed.value = String(video.playbackRate);
  video.src = url;

  function runKeyAction(id) {
    if (video.error && !['video-close', 'video-toggle-fullscreen', 'video-exit-fullscreen'].includes(id)) return false;
    if (!softwareVolume && ['video-volume-down', 'video-volume-up'].includes(id)) return false;
    const handled = runVideoAction(video, id, { close, togglePlayback, toggleFullscreen, exitFullscreen });
    if (handled && !signal.aborted) showControls();
    return handled;
  }
  video.addEventListener('wheel', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (runKeyAction(event.deltaY < 0 ? 'video-volume-up' : 'video-volume-down')) event.preventDefault();
  }, { passive: false, signal });
  return {
    video,
    runKeyAction,
    handleKey(event) {
      const id = videoActionForKey(event), target = event.target;
      if (!id || target?.closest?.('select')) return false;
      if (id === 'video-toggle-playback' && target?.closest?.('button')) return false;
      if (target?.matches?.('input[type=range]') && /^Arrow/.test(event.key)
          && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return false;
      return event.repeat && !videoActions[id].repeat ? true : runKeyAction(id);
    },
  };
}
