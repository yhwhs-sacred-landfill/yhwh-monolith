import { createElement, GripVertical, Pause, Play, Repeat, Repeat1, SquarePlay } from 'lucide';
import { levels } from '../../lib/levels.cjs';

const repeatLabels = { all: 'Repeat all', one: 'Repeat one', once: 'Play playlist once' };
const nextRepeat = { all: 'one', one: 'once', once: 'all' };
const time = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function setIcon(control, [tag, attributes, paths]) {
  control.replaceChildren(createElement([tag, {
    ...attributes, width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false',
  }, paths]));
}

function installWidthGrip(grip, position) {
  function bounds() {
    const { minWidth, maxWidth } = getComputedStyle(position);
    return { min: parseFloat(minWidth), max: parseFloat(maxWidth) };
  }
  function resize(width, { min, max }) {
    position.style.width = `${Math.round(Math.max(min, Math.min(width, max)))}px`;
  }
  setIcon(grip, GripVertical);
  grip.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    grip.focus({ preventScroll: true });
    const initial = position.offsetWidth;
    const scale = initial / position.getBoundingClientRect().width;
    const limits = bounds();
    const { clientX: start, pointerId } = event;
    grip.setPointerCapture(pointerId);
    grip.onpointermove = event => {
      if (event.pointerId === pointerId) resize(initial + (start - event.clientX) * scale, limits);
    };
  };
  grip.onlostpointercapture = () => { grip.onpointermove = null; };
  grip.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const width = position.offsetWidth;
    const limits = bounds();
    const next = { ArrowLeft: width + 16, ArrowRight: width - 16, Home: limits.min, End: limits.max }[event.key];
    if (typeof next !== 'number') return;
    event.preventDefault();
    resize(next, limits);
  };
  new ResizeObserver(() => {
    const width = position.offsetWidth;
    if (!width) return;
    const { min, max } = bounds();
    grip.setAttribute('aria-valuemin', min);
    grip.setAttribute('aria-valuemax', max);
    grip.setAttribute('aria-valuenow', width);
    grip.setAttribute('aria-valuetext', `${width} pixels`);
  }).observe(position);
}

export function createModeSongPlayer(host, { send, openVideo, notice, setCommand }) {
  const play = host.querySelector('#mode-song');
  const controls = host.querySelector('#mode-song-controls');
  const repeatButton = host.querySelector('#mode-song-repeat');
  const position = host.querySelector('#mode-song-position');
  const video = host.querySelector('#mode-song-video');
  let level, state, command;
  let repeat = 'all';
  const playingTrack = () => levels.find(track => track.id === state?.id);

  installWidthGrip(host.querySelector('#mode-song-width'), position);
  setIcon(video, SquarePlay);
  video.onclick = () => {
    const url = playingTrack()?.song;
    if (url) openVideo(url).catch(error => notice(error.message));
  };

  function describePosition() {
    const duration = state?.duration;
    const progress = duration ? `${time(Number(position.value))} of ${time(duration)}` : 'Loading song…';
    position.title = progress;
    position.setAttribute('aria-valuetext', progress);
  }

  function render() {
    const track = state ? playingTrack() : level;
    const verb = state ? (state.paused ? 'Resume' : 'Pause') : 'Play';
    const label = track?.song ? `${verb} ${track.label} YHWH song` : '';
    if (command !== label) {
      command = label;
      play.hidden = !label;
      if (label) host.removeAttribute('aria-hidden');
      else host.setAttribute('aria-hidden', 'true');
      play.title = label;
      play.setAttribute('aria-label', label);
      setIcon(play, verb === 'Pause' ? Pause : Play);
      setCommand(label);
    }
    play.setAttribute('aria-expanded', String(Boolean(state)));
    controls.hidden = !state;
    if (!state) return;

    if (repeatButton.dataset.repeat !== repeat) {
      repeatButton.dataset.repeat = repeat;
      repeatButton.title = repeatLabels[repeat];
      repeatButton.setAttribute('aria-label', repeatLabels[repeat]);
      if (repeat === 'once') repeatButton.textContent = '1×';
      else setIcon(repeatButton, repeat === 'all' ? Repeat : Repeat1);
    }
    const { duration, position: elapsed } = state;
    position.disabled = duration === 0;
    position.max = String(duration || 1);
    if (!position.matches(':active')) position.value = String(elapsed);
    describePosition();
  }

  repeatButton.onclick = () => {
    repeat = nextRepeat[repeat];
    render();
    send('repeat', repeat).catch(error => notice(error.message));
  };
  position.oninput = describePosition;
  position.onchange = () => send('seek', Number(position.value)).catch(error => notice(error.message));

  return {
    toggle() {
      if (state) return send('toggle');
      if (level?.song) return send('start', level.id, repeat);
    },
    setLevel(value) { level = value; render(); },
    update(value) {
      state = value?.id ? value : null;
      if (state) repeat = state.repeat;
      if (value?.error) notice(value.error);
      render();
    },
  };
}
