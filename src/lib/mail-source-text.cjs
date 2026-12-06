const { readFile } = require('node:fs/promises');
const { share } = require('./paths.cjs');
const { createVerseLibrary } = require('./verse-library.cjs');
const { verseDisplay } = require('./verse-display.cjs');
const copy = require('../../etc/default/text-verses.json');

const library = createVerseLibrary({
  loadData: async () => JSON.parse(await readFile(share('verses', 'we-the-nameless.json'), 'utf8')),
});

async function mailSourceText(reference) {
  const verses = await library.get(reference);
  const passages = verses.flatMap(verse => [
    verse.english,
    verseDisplay(verse.id)?.originalText ?? verse.original.replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, ''),
    verse.sourceCommentary,
  ]);
  const credit = copy['mail-attribution-prefix'].replace('{{0}}', reference);
  return [...passages.filter(Boolean), `${credit}${copy['mail-attribution-title']}.`, copy['mail-attribution-url']].join('\n\n');
}

module.exports = { mailSourceText, mailSourcesLabel: copy['mail-sources'] };
