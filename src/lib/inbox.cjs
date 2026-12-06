// Local literary mail, shared by the desktop, Three and mobile renderers.
const { sender: primarySender, messages: emailLetters, profilePictures, astounding } = require('../../etc/default/yhwh-emails.json');
const { songOfTheSea, misdelivery, delivery, messages: modeLetters } = require('../../etc/default/mode-mail.json');
const actionLetters = require('../../etc/default/action-letters.json');
const alternateSenders = ['jewvacation@gmail.com', 'yhwvacation@gmail.com', 'admin@yahoo.com'];
const { canReceiveLetter, nightLetters } = require('./presence.cjs');
const minute = 60000;
const midnightLetter = {
  id: 'seedis', title: 'seedis', textKey: 'letterSeedis', sender: primarySender,
  to: 'ʾbe', cc: ['𐤀be', 'אbe', 'Abe', 'abe'], bcc: ['ew'], format: 'markdown',
  attachment: 'biblical-polygyny.png',
  note: 'Delivered locally; no email is sent.',
};
const letters = [
  midnightLetter,
  // Minutes after 21:00: a finite, sleepless night, crossing midnight.
  ...[
    ['night-intro', 17, 'a thought. call me', 'letterNightIntro', 'Genesis 12:2'],
    ['night-team', 68, 'team. very good people', 'letterNightTeam', 'Genesis 17:5'],
    ['night-deck', 131, 'Re: seed / confidential', 'letterNightDeck', 'Genesis 15:5'],
    ['night-moat', 183, 'abe are you awake', 'letterNightMoat', 'Genesis 15:18'],
    ['night-stars', 229, 'THE STARTS', 'letterNightStars', 'Genesis 15:5'],
    ['night-milk', 267, 'milky way. THAT way', 'letterNightMilk', 'Genesis 18:8'],
    ['night-names', 309, 'אבר / rebrand attached', 'letterNightNames', 'Genesis 17:5'],
    ['night-board', 348, 'board meeting happening NOW', 'letterNightBoard', 'Genesis 18:21'],
    ['night-pivot', 387, 'new idea new idea NEW IDEA', 'letterNightPivot', 'Genesis 13:16'],
    ['night-runway', 421, 'quick bridge round before the sun', 'letterNightRunway', 'Genesis 17:8'],
    ['night-forever', 466, 'forenbevf', 'letterNightForever', 'Genesis 17:7'],
    ['night-keyboard', 493, 'jst yue n me', 'letterNightKeyboard', 'Genesis 17:7'],
    ['night-dawn', 552, 'disregard previous cosmology', 'letterNightDawn', 'Genesis 18:4'],
  ].map(([id, afterMinutes, title, textKey, verse]) => ({ id, afterMinutes, title, textKey, verse })),
  ...[
    ['blocked-vacation', 5, 'out of office (still here)', 'letterBlockedVacation'],
    ['blocked-typo', 18, 'typo in the name of the lord', 'letterBlockedTypo'],
    ['blocked-yahoo', 37, 'ABE. acquisition closed', 'letterBlockedYahoo'],
  ].map(([id, afterBlockMinutes, title, textKey], index) => ({ id, afterBlockMinutes, title, textKey, sender: alternateSenders[index], verse: 'Genesis 17:5', note: 'Fictional local mail. New names, grand promises, and an entirely imaginary Yahoo acquisition.' })),
];
const workLetters = [...Object.entries(actionLetters).map(([id, letter]) => ({ id, ...letter })), ...emailLetters];
const profilePictureLetters = (profilePictures?.messages ?? []).map(message => ({ ...profilePictures.letter, ...message }));
const videoLetters = astounding?.letter ? [astounding.letter] : [];
const recurringLetters = [...profilePictureLetters, ...videoLetters];
const inboxLetters = [...workLetters, ...nightLetters, ...letters, ...modeLetters, ...recurringLetters];
const personalMailLevel = level => level === 'samuel' || level === 'exodus';
const canMisdeliver = level => misdelivery.levels.includes(level);

function inboxLetter(id) {
  const [templateId] = id.split(':', 1);
  return inboxLetters.find(letter => letter.id === templateId);
}

function nextMidnightLetter(state, options = {}) {
  const now = options.now ?? Date.now(), local = new Date(now);
  if (local.getHours() !== 0 || local.getMinutes() !== 0 || state.blockedYhwh) return;
  if (canReceiveLetter(state, midnightLetter.id, { ...options, now })) return midnightLetter;
}

function nextMidnight(now = Date.now()) {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(0, 0, 0, 0);
  return next.getTime();
}

function startNight(state, now) {
  if (Number.isFinite(state.nightStartedAt)) return false;
  const start = new Date(now);
  if (start.getHours() < 7) start.setDate(start.getDate() - 1);
  start.setHours(21, 0, 0, 0);
  state.nightStartedAt = start.getTime();
  return true;
}

function nextStartupLetter(state, options = {}) {
  const now = options.now ?? Date.now(), hour = new Date(now).getHours();
  const ready = letter => canReceiveLetter(state, letter.id, { ...options, now });
  // The address changes work during the day too, but require an actual block.
  const reply = letters.find(letter => letter.afterBlockMinutes !== undefined && state.blockedYhwh
    && Number.isFinite(state.blockedAt) && now >= state.blockedAt + letter.afterBlockMinutes * minute && ready(letter));
  if (reply) return reply;
  if (!Number.isFinite(state.nightStartedAt) || (hour >= 7 && hour < 21)) return;
  return letters.find(letter => letter.afterMinutes !== undefined
    && now >= state.nightStartedAt + letter.afterMinutes * minute && ready(letter));
}

function nextEmailLetter(state, options) {
  if (state.blockedYhwh) return;
  return emailLetters.find(letter => canReceiveLetter(state, letter.id, options));
}

function nextModeLetter(state, options) {
  if (state.blockedYhwh) return;
  return modeLetters.find(letter => letter.level === options.level && canReceiveLetter(state, letter.id, options));
}

function nextPokeLetter(state, options) {
  const requested = { ...options, interval: 0 };
  return personalMailLevel(options.level) ? nextModeLetter(state, requested) : nextEmailLetter(state, requested);
}

function nextMisdeliveredLetter(state, options) {
  if (state.blockedYhwh || !canMisdeliver(options.level)) return;
  const now = options.now ?? Date.now();
  const since = state.lastMisdelivery ?? state.letters[0]?.at;
  if (!Number.isFinite(since) || now - since < misdelivery.intervalMinutes * minute) return;
  return modeLetters.find(letter => letter.mayMisdeliver && canReceiveLetter(state, letter.id, { ...options, now }));
}

function dueRecurringLetter(state, options, config, templates) {
  if (!templates.length || state.blockedYhwh || options.level !== config.letter.level) return;
  const now = options.now ?? Date.now();
  const previous = state.letters.findLast(({ id }) => {
    const [template, sequence] = id.split(':');
    return /^\d+$/.test(sequence) && templates.some(letter => letter.id === template);
  });
  const due = (previous?.at ?? state.letters[0]?.at) + config.intervalMinutes * minute;
  if (!Number.isFinite(due) || now < due) return;
  const sequence = previous ? Number(previous.id.split(':')[1]) + 1 : 0;
  const letter = templates[sequence % templates.length];
  const id = `${letter.id}:${sequence}`;
  if (canReceiveLetter(state, id, { ...options, now })) return { due, letter: { ...letter, id } };
}

function nextRecurringLetter(state, options) {
  const picture = dueRecurringLetter(state, options, profilePictures, profilePictureLetters);
  const video = dueRecurringLetter(state, options, astounding, videoLetters);
  return video && (!picture || video.due < picture.due) ? video.letter : picture?.letter;
}

function attachmentsFor(letter) {
  return letter.attachments || (letter.attachment ? [{ name: letter.attachment, alt: letter.attachmentAlt }] : []);
}

function deliveryFor(letter, level, index) {
  const profile = delivery[level];
  if (!profile) return { to: letter.to || 'Abe', verse: letter.verse };
  const authoredVerse = profile.books.some(book => letter.verse?.startsWith(book + ' '));
  return {
    to: level === 'genesis' && letter.id === midnightLetter.id ? letter.to : profile.name,
    verse: authoredVerse ? letter.verse : profile.verses[index % profile.verses.length],
  };
}

function addressLetter(letter, receipt, text) {
  const original = (letter.level && letter.to) || 'Abe';
  if (!receipt.to || receipt.to === original || receipt.to === letter.to) return text;
  // Another inbox or a name he blurts out mid-story is part of the letter.
  const name = original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`\\b${name}\\b(?![’']s\\b| inbox\\b)`, 'gi'), () => receipt.to);
}

function senderFor(state, letter) {
  if (letter.sender) return letter.sender;
  if (!state.blockedYhwh) return primarySender;
  // Ordinary work mail is blocked. The timed night sequences migrate.
  if (letter.afterMinutes !== undefined || letter.id.startsWith('name-')) {
    const index = letters.findIndex(item => item.id === letter.id);
    return alternateSenders[(Math.max(0, index)) % alternateSenders.length];
  }
}

function previewMail(level) {
  const replies = letters.filter(letter => letter.afterBlockMinutes !== undefined);
  const personal = modeLetters.filter(letter => letter.level === level || (letter.mayMisdeliver && canMisdeliver(level)));
  const recurring = recurringLetters.filter(letter => letter.level === level);
  const candidates = personalMailLevel(level) ? [...personal, ...replies]
    : [...workLetters, ...nightLetters, ...letters, ...personal, ...recurring];
  return candidates.filter(letter => canReceiveLetter({ letters: [] }, letter.id, { theme: level })).map(letter => ({
    letter,
    ...deliveryFor(letter, level, 0),
    senders: [...new Set([senderFor({}, letter), senderFor({ blockedYhwh: true }, letter)].filter(Boolean))],
  }));
}

module.exports = { primarySender, alternateSenders, actionLetters, letters, inboxLetters, inboxLetter, emailLetters, modeLetters, recurringLetters, profilePictureLetters, songOfTheSea, midnightLetter, personalMailLevel, previewMail, nextMidnightLetter, nextMidnight, startNight, nextStartupLetter, nextEmailLetter, nextModeLetter, nextPokeLetter, nextMisdeliveredLetter, nextRecurringLetter, attachmentsFor, senderFor, deliveryFor, addressLetter };
