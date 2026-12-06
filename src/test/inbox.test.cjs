const { test } = require('node:test');
const assert = require('node:assert/strict');
const { access } = require('node:fs/promises');
const {
  primarySender, letters, inboxLetters, inboxLetter, emailLetters, modeLetters, previewMail, citationFor,
  recordMailUse, nextUseLetter, recordUseDelivery, addressLetter, attachmentsFor, songOfTheSea,
} = require('../lib/inbox.cjs');
const { letterInterval } = require('../lib/presence.cjs');
const { createVerseStore } = require('../lib/verses.cjs');
const { share } = require('../lib/paths.cjs');
const words = require('../../etc/default/words.json');
const options = { level: 'genesis', now: new Date(2026, 10, 15, 12).getTime() };
const use = (state, signal, opts = options) => recordMailUse(state, { level: opts.level, ...signal }, opts);

test('first use delivers once, with at most one pending milestone and no clock-only mail', () => {
  let state = { letters: [] };
  assert.equal(nextUseLetter(state, options), undefined);
  use(state, { feature: 'files' });
  const first = nextUseLetter(state, options);
  assert.equal(first.id, 'house');
  const receipt = recordUseDelivery(state, first, options);
  assert.equal(receipt.sender, primarySender);
  assert.equal(receipt.read, false);

  const later = { ...options, now: options.now + letterInterval, features: ['places', 'songs'] };
  use(state, { feature: 'files' });
  assert.equal(nextUseLetter(state, later), undefined);
  use(state, { feature: 'tabs' });
  use(state, { feature: 'places' });
  assert.equal(nextUseLetter(state, { ...later, now: later.now - 1 }), undefined);
  state = JSON.parse(JSON.stringify(state));
  assert.equal(nextUseLetter(state, { ...later, active: false }), undefined);
  const note = nextUseLetter(state, later);
  assert.equal(note.id, 'try-songs');
  assert.match(words[note.textKey], /open Songs/);
  recordUseDelivery(state, note, later);
  assert.equal(nextUseLetter(state, { ...later, now: later.now + letterInterval }), undefined);
});

test('foreground time accumulates across sessions and modes without resetting at midnight', () => {
  const state = { letters: [] };
  use(state, { activeMs: 119000 });
  assert.equal(nextUseLetter(state, options), undefined);
  const resumed = JSON.parse(JSON.stringify(state));
  const tomorrow = { ...options, now: options.now + 86400000, level: 'samuel' };
  use(resumed, { activeMs: 1000 }, tomorrow);
  assert.equal(resumed.mailUse.activeMs, 120000);
  const letter = nextUseLetter(resumed, tomorrow);
  assert.equal(letter.id, 'samuel-first-knock');
  assert.equal(recordUseDelivery(resumed, letter, tomorrow).to, 'Dave');
  assert.equal(nextUseLetter(resumed, { ...tomorrow, now: tomorrow.now + 86400000 }), undefined);
});

test('several real actions in one mode earn mail even with no new feature', () => {
  const state = { letters: [] };
  use(state, { feature: 'editor' });
  recordUseDelivery(state, nextUseLetter(state, options), options);
  const next = { ...options, now: options.now + letterInterval };
  for (let i = 0; i < 6; i++) use(state, { feature: 'editor' }, next);
  assert.equal(nextUseLetter(state, next), undefined);
  use(state, { feature: 'editor' }, { ...next, level: 'samuel' });
  assert.equal(nextUseLetter(state, next), undefined);
  use(state, { feature: 'editor' }, next);
  assert.ok(nextUseLetter(state, next));
});

test('only distinct received letters count toward a reading milestone', () => {
  const state = { letters: ['house', 'bread', 'inspect'].map(id => ({ id, read: false })) };
  use(state, { readId: 'preview-only' });
  use(state, { readId: 'house' });
  use(state, { readId: 'house' });
  use(state, { readId: 'bread' });
  assert.equal(nextUseLetter(state, options), undefined);
  use(state, { readId: 'inspect' });
  assert.equal(state.mailUse.readIds.length, 3);
  assert.ok(nextUseLetter(state, options));
});

test('settings suppress ordinary mail and blocking starts the ordered alternate-sender replies', () => {
  const state = { letters: [], blockedYhwh: true, blockedAt: options.now };
  use(state, { feature: 'songs', activeMs: 120000 });
  assert.equal(state.mailUse.pending, undefined);
  const replies = letters.filter(letter => letter.afterBlockMinutes !== undefined);
  for (const letter of replies) {
    const now = options.now + letter.afterBlockMinutes * 60000;
    const choice = { ...options, now, active: false };
    assert.equal(nextUseLetter(state, { ...choice, now: now - 1 }), undefined);
    assert.equal(nextUseLetter(state, { ...choice, inbox: false }), undefined);
    assert.equal(nextUseLetter(state, { ...choice, level: 'dawkins' }), undefined);
    assert.equal(nextUseLetter(state, choice), letter);
    assert.equal(recordUseDelivery(state, letter, choice).sender, letter.sender);
  }
  assert.equal(nextUseLetter(state, { ...options, now: options.now + 86400000 }), undefined);
  const muted = { letters: [] };
  use(muted, { feature: 'tabs', activeMs: 120000 }, { ...options, inbox: false });
  assert.equal(nextUseLetter(muted, options), undefined);
});

test('the bundled catalog covers the Primary History and preserves authored bodies and attachments', async () => {
  const store = createVerseStore();
  const ids = level => previewMail(level).map(({ letter }) => letter.id);
  const levels = require('../../etc/default/levels.json').levels.map(level => level.id);
  assert.deepEqual(new Set(levels.flatMap(ids)), new Set(inboxLetters.map(letter => letter.id)));
  assert.deepEqual(ids('dawkins'), []);
  assert.deepEqual(ids('nietzsche'), ['inspect']);
  assert.equal(emailLetters.length, 30);
  assert.deepEqual(emailLetters.slice(-2).map(letter => letter.id), ['genesis-book-of-roots', 'genesis-ld-lm']);
  assert.equal(modeLetters.filter(letter => letter.level === 'samuel').length, 12);
  assert.equal(modeLetters.filter(letter => letter.level === 'exodus').length, 12);
  const books = new Set();
  for (const letter of inboxLetters) {
    assert.ok(words[letter.textKey]?.length, letter.textKey);
    const reference = citationFor(letter);
    const verses = await store.get(reference);
    assert.ok(verses.length, reference);
    books.add(verses[0].book);
    if (letter.source && letter.level) assert.equal(letter.source.url, songOfTheSea);
    for (const attachment of attachmentsFor(letter)) await access(share('assets', 'mail', attachment.name));
  }
  assert.deepEqual(books, new Set(['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges',
    '1 Samuel', '2 Samuel', '1 Kings', '2 Kings']));
  assert.match(words.letterNightKeyboard, /jst yue n me{30,}/);
  assert.match(words.letterBlockedYahoo, /nous, 二.*YAHWOOO!/s);
  assert.match(words.letterExodusMilkAndHoney, /Linux Mint[\s\S]*MILK AND HONEY SAUCE/);
  const { letter, to, verse } = previewMail('genesis').find(({ letter }) => letter.id === 'samuel-return-shipping');
  assert.equal(to, 'Abe');
  assert.equal(citationFor(letter, 'Genesis 15:5'), verse);
  assert.match(verse, /^1 Samuel /);
  assert.match(addressLetter(letter, { to }, words[letter.textKey]), /^Abe, the Philistines.*Dave inbox/s);
  assert.equal(inboxLetter('astounding:0').id, 'astounding');
});

test('the first-root song opens once after privilege detection and retries a failed handoff', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { firstRoot } = require('../yhwh-default/app/exodus.cjs');
  const { songOfTheSea } = require('../lib/inbox.cjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'exodus-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const urls = [];
  const open = url => urls.push(url);
  assert.equal(await firstRoot(directory, open, () => false), false);
  assert.deepEqual(urls, []);
  await assert.rejects(firstRoot(directory, () => { throw new Error('browser failed'); }, () => true), /browser failed/);
  const calls = await Promise.all([firstRoot(directory, open, () => true), firstRoot(directory, open, () => true)]);
  assert.equal(calls.filter(Boolean).length, 1);
  assert.deepEqual(urls, [songOfTheSea]);
  assert.equal(new URL(urls[0]).searchParams.get('t'), '142');
  assert.equal(await firstRoot(directory, open, () => true), false);
});
