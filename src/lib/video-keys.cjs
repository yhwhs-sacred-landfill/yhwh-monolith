const { fromEvent } = require('./key-names.cjs');

const videoRates = Object.freeze([.25, .5, .75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]);
const clamp = (value, max) => Math.min(max, Math.max(0, value));

function seek(video, seconds) {
  if (Number.isFinite(video.duration)) {
    video.currentTime = clamp(video.currentTime + seconds, video.duration);
  }
}

function volume(video, delta) {
  video.volume = clamp(Math.round(video.volume * 100 + delta) / 100, 1);
  video.muted = false;
}

function stepSpeed(video, up) {
  const rates = up ? videoRates : [...videoRates].reverse();
  const next = rates.find(rate => up ? rate > video.playbackRate : rate < video.playbackRate);
  if (next !== undefined) video.playbackRate = next;
}

function playback(video) {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

function exitFullscreen(video) {
  if (video.ownerDocument.fullscreenElement === video) video.ownerDocument.exitFullscreen().catch(() => {});
  else if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
  else return false;
}

function fullscreen(video) {
  if (exitFullscreen(video) !== false) return;
  if (video.requestFullscreen) video.requestFullscreen().catch(() => {});
  else video.webkitEnterFullscreen?.();
}

const definitions = {
  'video-toggle-playback': ['Play or pause video', ['space'], false, (video, options) => (options.togglePlayback || playback)(video)],
  'video-volume-up': ['Turn up video volume', ['up', 'ctrl/up'], true, video => volume(video, 5)],
  'video-volume-down': ['Turn down video volume', ['down', 'ctrl/down'], true, video => volume(video, -5)],
  'video-toggle-mute': ['Mute or unmute video', ['m'], false, video => { video.muted = !video.muted; }],
  'video-toggle-fullscreen': ['Toggle video fullscreen', ['f'], false, (video, options) => (options.toggleFullscreen || fullscreen)(video)],
  'video-exit-fullscreen': ['Exit video fullscreen', ['escape'], false, (video, options) => (options.exitFullscreen || exitFullscreen)(video)],
  'video-close': ['Close video', ['q'], false, (video, options) => options.close ? options.close(video) : false],
  'video-speed-up': ['Speed up video', ['bracketright'], true, video => stepSpeed(video, true)],
  'video-speed-down': ['Slow down video', ['bracketleft'], true, video => stepSpeed(video, false)],
  'video-speed-reset': ['Reset video speed', ['backspace'], false, video => { video.playbackRate = 1; }],
};

for (const [length, prefixes] of [[3, ['shift/']], [10, ['', 'alt/']], [60, ['ctrl/']], [300, ['ctrl/alt/']]]) {
  for (const [direction, arrow, sign] of [['backward', 'left', -1], ['forward', 'right', 1]]) {
    definitions[`video-seek-${direction}-${length}`] = [
      `Seek ${direction} ${length} seconds`, prefixes.map(prefix => prefix + arrow), true,
      video => seek(video, sign * length),
    ];
  }
}

const videoActions = Object.freeze(Object.fromEntries(Object.entries(definitions).map(([id, [label, combos, repeat]]) =>
  [id, Object.freeze({ label, combos: Object.freeze(combos), repeat })])));
const keyActions = new Map(Object.entries(videoActions).flatMap(([id, { combos }]) => combos.map(combo => [combo, id])));

function videoActionForKey(event) {
  return keyActions.get(fromEvent(event));
}

function runVideoAction(video, id, options = {}) {
  if (!video || !Object.hasOwn(definitions, id)) return false;
  return definitions[id][3](video, options) === false ? false : id;
}

module.exports = { videoActions, videoActionForKey, runVideoAction, videoRates };
