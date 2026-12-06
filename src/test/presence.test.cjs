const { test } = require('node:test');
const assert = require('node:assert/strict');
const { letterInterval, nightLetters, canReceiveLetter, nextNightLetter } = require('../lib/presence.cjs');
const { levels, editionState, nextUpgrade, unstealUpgrade, unlockedLevels, freeEnergy, levelAt, songs, modeSongPlaylist, songStart } = require('../lib/levels.cjs');
const at = (hour, minute = 0) => new Date(2026, 10, 15, hour, minute).getTime();

test('name letters use local night boundaries, including after midnight', () => {
  const presence = { letters: [] };
  for (const hour of [6, 12, 21]) assert.equal(nextNightLetter(presence, { now: at(hour) }), undefined);
  for (const hour of [22, 23, 0, 5]) assert.equal(nextNightLetter(presence, { now: at(hour) }).id, 'name-icon');
});

test('name joke advances once per letter with global spacing and survives serialization', () => {
  let presence = { letters: [{ id: 'house', at: at(21, 59), read: true }], lastLetter: at(21, 59) };
  assert.equal(nextNightLetter(presence, { now: at(22) }), undefined);
  let now = at(22, 4);
  for (const expected of nightLetters) {
    assert.equal(nextNightLetter(presence, { now }).id, expected.id);
    presence.letters.push({ id: expected.id, at: now, read: false });
    presence.lastLetter = now;
    presence = JSON.parse(JSON.stringify(presence));
    assert.equal(nextNightLetter(presence, { now: now + letterInterval - 1 }), undefined);
    assert.equal(canReceiveLetter(presence, 'bread', { now }), false);
    now += letterInterval;
  }
  assert.equal(nextNightLetter(presence, { now }), undefined);
  assert.equal(nextNightLetter(presence, { now: at(23, 59) }), undefined);
  assert.equal(presence.letters.length, 5);
});

test('inbox switch and modes suppress night mail without consuming the sequence', () => {
  const presence = { letters: [] }, now = at(23);
  for (const options of [{ inbox: false }, { theme: 'dawkins' }, { theme: 'nietzsche' }]) {
    assert.equal(nextNightLetter(presence, { now, ...options }), undefined);
  }
  assert.equal(nextNightLetter(presence, { now }).id, 'name-icon');
  assert.equal(canReceiveLetter(presence, 'inspect', { now, theme: 'nietzsche' }), true);
  assert.equal(canReceiveLetter(presence, 'house', { now, theme: 'nietzsche' }), false);
  assert.equal(canReceiveLetter({ letters: [], lastLetter: now + 1 }, 'house', { now }), false);
});

test('Exodus is free and older preview unlocks and selections migrate', () => {
  const free = editionState();
  assert.deepEqual(unlockedLevels(free.unlocked).map(level => level.id), ['dawkins', 'nietzsche', 'genesis', 'exodus']);
  assert.equal(nextUpgrade(free.unlocked).id, 'yue');
  assert.equal(nextUpgrade(free.unlocked).label, '曰');
  assert.deepEqual(editionState({ unlocked: 140, selected: 140 }), { unlocked: 140, selected: 140 });
  assert.deepEqual(editionState({ unlocked: 120, selected: 140 }), { unlocked: 120, selected: undefined });
  assert.equal(levelAt(freeEnergy({})).id, 'genesis');
  assert.equal(levelAt(freeEnergy({ theme: 'yhwh', energy: '100' }, 'exodus')).id, 'exodus');
  assert.equal(levelAt(freeEnergy({ mode: 'genesis' }, 'exodus')).id, 'genesis');
  assert.equal(levelAt(freeEnergy({ mode: 'auto' }, 'exodus')).id, 'exodus');
  assert.equal(levelAt(freeEnergy({ theme: 'nietzsche', energy: 90 })).id, 'nietzsche');
  assert.equal(levelAt(freeEnergy({ theme: 'samuel' })).id, 'genesis');
  assert.equal(freeEnergy({ theme: 'dawkins', mode: 'samuel', energy: '84' }), 100);
  assert.equal(levelAt(80).id, 'genesis');
  for (const energy of [0, 80, 120, 140]) assert.equal(levelAt(energy, true).id, 'samuel');
  assert.equal(freeEnergy({ theme: 'light', mode: 'nietzsche' }), 50);
  assert.deepEqual(editionState({ unlocked: 120, selected: 120 }), { unlocked: 120, selected: 120 });
  for (const [selected, expected] of [[140, 120], [120, 120], [undefined, undefined]]) {
    const result = unstealUpgrade({ unlocked: 140, selected });
    assert.deepEqual(result, { unlocked: 120, selected: expected });
    assert.equal(unstealUpgrade(result), undefined);
  }
});

test('each mode starts with its song and plays the whole catalog', () => {
  const videos = ['tH2w6Oxx0kQ', 'GXFSK0ogeg4', 'vEOZLQ3d1FI', 'PVjiKRfKpPI', 'NieC8KA0EvI'];
  const modes = levels.filter(level => level.song);
  const additional = songs.slice(modes.length);
  assert.deepEqual(additional.map(track => track.id), [
    'chandelier', 'alive', 'bird-set-free', 'footprints', 'unstoppable', 'cheap-thrills', 'sunrise-sunset',
    'turn-turn-turn', 'father-and-son', 'o-caritas', 'where-do-the-children-play',
    'the-boy-with-a-moon-and-star-on-his-head', 'trouble', 'dont-be-shy', 'for-the-damaged-coda', 'spread-sheet-music',
  ]);
  assert.equal(new Set(songs.map(track => track.id)).size, songs.length);
  const streams = songs.filter(track => track.song);
  assert.equal(new Set(streams.map(track => new URL(track.song).searchParams.get('v'))).size, streams.length);
  assert.deepEqual(additional.at(-1), { id: 'spread-sheet-music', label: 'Astounding', asset: 'spread-sheet-music.mp4' });
  for (const [index, level] of modes.entries()) {
    const playlist = modeSongPlaylist(level.id);
    assert.deepEqual(playlist.slice(0, modes.length).map(track => new URL(track.song).searchParams.get('v')),
      [...videos.slice(index), ...videos.slice(0, index)]);
    assert.deepEqual(playlist.slice(modes.length), additional);
  }
  assert.equal(songStart(levelAt(120).song), 140);
  assert.deepEqual(modeSongPlaylist('yue'), []);
  const selected = modeSongPlaylist('genesis', 'spread-sheet-music');
  assert.deepEqual(selected, [additional.at(-1), ...modeSongPlaylist('genesis').slice(0, -1)]);
  assert.equal(modeSongPlaylist('yue', 'spread-sheet-music')[0], additional.at(-1));
  assert.deepEqual(modeSongPlaylist('genesis', 'missing-song'), []);
});
