// Local literary mail, shared by the desktop, Three, mobile and Obsidian.
const { sender: primarySender, messages: emailLetters, profilePictures, astounding } = require('../../etc/default/yhwh-emails.json');
const { songOfTheSea, misdelivery, delivery, messages: modeLetters } = require('../../etc/default/mode-mail.json');
const actionLetters = require('../../etc/default/action-letters.json');
const mailSources = require('../../etc/default/mail-sources.json');
const policy = require('../../etc/default/mail-use.json');
const { canReceiveLetter } = require('./presence.cjs');

const minute = 60000;
const letters = policy.special;
const replies = letters.filter(letter => letter.afterBlockMinutes !== undefined);
const specialLetters = letters.filter(letter => letter.afterBlockMinutes === undefined);
const alternateSenders = replies.map(letter => letter.sender);
const midnightLetter = specialLetters.find(letter => letter.id === 'seedis');
const workLetters = Object.entries(actionLetters).map(([id, letter]) => ({ id, ...letter }));
const profilePictureLetters = (profilePictures?.messages ?? []).map(message => ({ ...profilePictures.letter, ...message }));
const recurringLetters = [...profilePictureLetters, ...(astounding?.letter ? [astounding.letter] : [])];
const inboxLetters = [...workLetters, ...emailLetters, ...letters, ...modeLetters, ...recurringLetters, ...policy.invitations];
const featureLetters = { files: 'house', save: 'bread', terminal: 'inspect', tabs: 'covenant', places: 'seed' };
const personalMailLevel = level => level === 'samuel' || level === 'exodus';
const canMisdeliver = level => misdelivery.levels.includes(level);
const templateId = id => id.split(':', 1)[0];

function inboxLetter(id) {
  return inboxLetters.find(letter => letter.id === templateId(id));
}

function crossed(previous, current, milestones, repeat, unit = 1) {
  const last = milestones.at(-1);
  return milestones.some(point => previous < point * unit && current >= point * unit)
    || Math.floor(Math.max(0, current / unit - last) / repeat)
      > Math.floor(Math.max(0, previous / unit - last) / repeat);
}

function recordMailUse(state, { feature, activeMs = 0, readId, level }, { inbox = true, theme = level } = {}) {
  const read = state.letters.some(letter => letter.id === readId);
  if (!feature && !activeMs && !read) return false;
  const use = state.mailUse ??= {
    activeMs: 0, features: [], modeActions: {},
    readIds: state.letters.filter(letter => letter.read && letter.id !== readId).map(letter => letter.id),
    delivered: 0,
  };
  let changed = false, earned = false;
  if (Number.isFinite(activeMs) && activeMs > 0) {
    const total = use.activeMs + activeMs;
    earned = crossed(use.activeMs, total, policy.lifetimeMinutes, policy.laterLifetimeMinutes, minute);
    use.activeMs = total;
    changed = true;
  }
  if (feature) {
    if (!use.features.includes(feature)) {
      use.features.push(feature);
      earned = true;
    }
    const count = use.modeActions[level] || 0;
    use.modeActions[level] = count + 1;
    if (crossed(count, count + 1, policy.modeActions, policy.laterModeActions)) earned = true;
    changed = true;
  }
  if (read && !use.readIds.includes(readId)) {
    const count = use.readIds.length;
    use.readIds.push(readId);
    if (crossed(count, count + 1, policy.readCounts, policy.laterReadCount)) earned = true;
    changed = true;
  }
  if (!inbox || state.blockedYhwh || theme === 'dawkins') {
    if (use.pending) {
      delete use.pending;
      changed = true;
    }
  } else if (earned && (theme !== 'nietzsche' || feature === 'terminal')) {
    // Coalesce discoveries during the cooldown into one earned delivery.
    if (!use.pending || use.pending.level !== level) use.pending = { level, feature };
  }
  return changed;
}

function extraLetters(level, now) {
  const local = new Date(now);
  const hour = local.getHours();
  const available = level !== 'genesis' ? [] : recurringLetters;
  const wayward = !canMisdeliver(level) ? [] : modeLetters.filter(letter => letter.mayMisdeliver);
  const night = personalMailLevel(level) ? [] : specialLetters.filter(letter =>
    letter.series === 'name' ? hour < 6 || hour >= 22
      : letter.series === 'overnight' && (hour < 7 || hour >= 21));
  if (!personalMailLevel(level) && hour === 0 && local.getMinutes() === 0) night.unshift(midnightLetter);
  return [...night, ...available, ...wayward];
}

function nextUseLetter(state, { now = Date.now(), level, theme = level, inbox = true, features = [], merch = false, active = true, interval } = {}) {
  const options = { now, inbox, theme, interval };
  const received = new Set(state.letters.map(letter => templateId(letter.id)));
  const ready = letter => !received.has(letter.id) && canReceiveLetter(state, letter.id, options);

  if (state.blockedYhwh) {
    return replies.find(letter => now >= state.blockedAt + letter.afterBlockMinutes * minute && ready(letter));
  }
  const use = state.mailUse;
  if (!active || !use?.pending || use.pending.level !== level) return;
  const invitation = policy.invitations.find(letter =>
    features.includes(letter.feature) && !use.features.includes(letter.feature) && ready(letter));
  const extra = extraLetters(level, now).find(ready);
  if (use.delivered % 3 === 1 && invitation) return invitation;
  if (use.delivered % 3 === 2 && extra) return extra;

  const relevant = featureLetters[use.pending.feature];
  const normal = personalMailLevel(level)
    ? modeLetters.filter(letter => letter.level === level)
    : [
        ...workLetters.filter(letter => letter.id === relevant || (letter.id === 'merch' && merch)),
        ...emailLetters,
        ...workLetters.filter(letter => letter.id !== 'merch' && letter.id !== relevant),
      ];
  return normal.find(ready) || invitation || extra;
}

function recordUseDelivery(state, letter, { now, level }) {
  const receipt = { id: letter.id, sender: senderFor(state, letter), ...deliveryFor(letter, level), read: false, at: now };
  state.letters.push(receipt);
  state.lastLetter = now;
  if (state.mailUse && letter.afterBlockMinutes === undefined) {
    state.mailUse.delivered += 1;
    delete state.mailUse.pending;
  }
  return receipt;
}

function attachmentsFor(letter) {
  return letter.attachments || (letter.attachment ? [{ name: letter.attachment, alt: letter.attachmentAlt }] : []);
}

function citationFor(letter, fallback) {
  return mailSources[templateId(letter.id)] || letter.verse || fallback;
}

function deliveryFor(letter, level) {
  const profile = delivery[level];
  return {
    to: level === 'genesis' && letter.id === midnightLetter.id ? letter.to : profile?.name || letter.to || 'Abe',
    verse: citationFor(letter, profile?.verses[0]),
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
  return letter.sender || (state.blockedYhwh ? undefined : primarySender);
}

function previewMail(level) {
  const personal = modeLetters.filter(letter => letter.level === level || (letter.mayMisdeliver && canMisdeliver(level)));
  const recurring = recurringLetters.filter(letter => letter.level === level);
  const candidates = personalMailLevel(level) ? [...personal, ...replies, ...policy.invitations]
    : [...workLetters, ...emailLetters, ...letters, ...personal, ...recurring, ...policy.invitations];
  return candidates.filter(letter => canReceiveLetter({ letters: [] }, letter.id, { theme: level })).map(letter => ({
    letter,
    ...deliveryFor(letter, level),
    senders: [letter.sender || primarySender],
  }));
}

module.exports = {
  primarySender, alternateSenders, actionLetters, letters, inboxLetters, inboxLetter, emailLetters, modeLetters,
  recurringLetters, profilePictureLetters, songOfTheSea, midnightLetter, personalMailLevel, previewMail,
  recordMailUse, nextUseLetter, recordUseDelivery, attachmentsFor, senderFor, citationFor, deliveryFor, addressLetter,
};
