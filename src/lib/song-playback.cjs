const songRepeatModes = ['all', 'one', 'shuffle'];

function shuffleSongs(playlist, currentId) {
  const current = playlist.find(track => track.id === currentId);
  const remaining = playlist.filter(track => track !== current);
  for (let index = remaining.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [remaining[index], remaining[other]] = [remaining[other], remaining[index]];
  }
  return current ? [current, ...remaining] : remaining;
}

module.exports = { songRepeatModes, shuffleSongs };
