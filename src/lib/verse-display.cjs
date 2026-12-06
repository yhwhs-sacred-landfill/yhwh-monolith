const genesis = require('../../share/yhwh/verses/genesis-display.json');
const mail = require('../../share/yhwh/verses/mail-display.json');
const { verseNumbers } = require('./verse-reference.cjs');

function verseDisplay(id) {
  return genesis[id] || mail[id];
}

// The Obsidian plugin can read bundled quotes without loading the full verse
// library (whose records also contain the original TeX and commentary).
function citedVerseDisplay(reference) {
  const match = /^(.+?) (\d+):(\d+(?:[a-z]|[-–]\d+)?)$/i.exec(reference);
  if (!match) return [];
  const [, book, chapter, label] = match;
  const slug = book.toLowerCase().replaceAll(' ', '-');
  const prefix = `${slug}:${chapter}:`;
  const candidates = [];
  for (const [id, style] of Object.entries(slug === 'genesis' ? genesis : mail)) {
    if (!id.startsWith(prefix)) continue;
    const [verse, file] = id.slice(prefix.length).split('@');
    if (!/\/(?:[12]-)?\d+\.tex(?:#\d+)?$/.test(file)) continue;
    candidates.push({ ...style, commentary: mail[id]?.commentary, verse, reference: `${book} ${chapter}:${verse}`, samuel: file.startsWith('08-samuel/') });
  }
  const exact = candidates.filter(item => item.verse === label);
  const requested = verseNumbers(label);
  return exact.length ? exact : candidates.filter(item => verseNumbers(item.verse).some(number => requested.includes(number)));
}

module.exports = { verseDisplay, citedVerseDisplay };
