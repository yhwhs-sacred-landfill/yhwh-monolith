import { createElement, Pause, Play, Repeat, Repeat1 } from 'lucide';
import { levels } from '../../lib/levels.cjs';

const repeatLabels = { all: 'Repeat all', one: 'Repeat one', once: 'Play playlist once' };
const nextRepeat = { all: 'one', one: 'once', once: 'all' };
const time = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function setIcon(button, [tag, attributes, paths]) {
  button.replaceChildren(createElement([tag, {
    ...attributes, width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false',
  }, paths]));
}

export function createModeSongPlayer(host, { send, notice, setCommand }) {
  const play = host.querySelector('#mode-song');
  const controls = host.querySelector('#mode-song-controls');
  const repeatButton = host.querySelector('#mode-song-repeat');
  const position = host.querySelector('#mode-song-position');
  let level, state, command;
  let repeat = 'all';

  function describePosition() {
    const duration = state?.duration;
    const progress = duration ? `${time(Number(position.value))} of ${time(duration)}` : 'Loading song…';
    position.title = progress;
    position.setAttribute('aria-valuetext', progress);
  }

  function render() {
    const track = state ? levels.find(track => track.id === state.id) : level;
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
