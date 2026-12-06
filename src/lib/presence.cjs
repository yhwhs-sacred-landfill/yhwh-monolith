// Shared by the desktop, Three and mobile inboxes. Times use the device's clock.
const letterInterval = 5 * 60 * 1000;
function canReceiveLetter(presence, id, { now = Date.now(), inbox = true, theme = 'yhwh', interval = letterInterval } = {}) {
  return inbox && theme !== 'dawkins' && (theme !== 'nietzsche' || id === 'inspect')
    && !presence.letters.some(letter => letter.id === id)
    && (interval === 0 || presence.lastLetter == null || now - presence.lastLetter >= interval);
}
module.exports = { letterInterval, canReceiveLetter };
