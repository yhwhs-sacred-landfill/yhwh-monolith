const assert = require('node:assert/strict');
const { alternateSenders, citationFor, inboxLetter, primarySender } = require('../lib/inbox.cjs');
const { lifetimeMinutes, modeActions, readCounts } = require('../../etc/default/mail-use.json');
const { letterInterval } = require('../lib/presence.cjs');
const copy = require('../../etc/default/words.json');

// Exercise actual Inbox and workspace controls in the shared renderer.
module.exports = async function checkStartupInbox(page, screenshots) {
  const start = new Date(2027, 0, 16, 12).getTime();
  const key = 'yhwh:presence:v1';
  const readState = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const reset = async state => {
    await page.evaluate(({ key, state }) => localStorage.setItem(key, JSON.stringify(state)), { key, state });
    await page.reload();
    await page.waitForFunction(() => window.YHWH?.active()?.config);
  };
  const run = name => page.evaluate(name => window.YHWH.run(name), name);
  const open = id => page.locator(`[data-mail="${id}"]`).click({ position: { x: 32, y: 18 } });
  const back = () => page.locator('[data-mail-back]').click();
  const inbox = page.locator('[data-command="inbox"]:visible').first();
  const letters = ['house', 'night-deck', 'night-runway', 'night-keyboard'].map(id => ({ id, read: false, at: start - letterInterval }));
  letters[0].verse = 'Genesis 18:3';
  await page.clock.install({ time: start });
  await reset({ letters, lastLetter: start - letterInterval,
    mailUse: { activeMs: 0, features: ['inbox'], modeActions: {}, readIds: [], delivered: 0 } });
  await run('inbox');
  await page.clock.runFor(15000);
  assert.equal((await readState()).letters.length, letters.length);

  const sources = page.locator('details.mail-source');
  await open('house');
  assert.match(await page.locator('.mail-envelope').innerText(), new RegExp(primarySender));
  assert.equal(await sources.evaluate(element => element.open), false);
  await sources.locator('summary').click();
  await sources.locator('.verse-english').first().waitFor();
  assert.equal(await sources.locator('.mail-attribution').textContent(), `From ${citationFor(inboxLetter('house'))} -We the Nameless.`);
  await back();
  await open('night-deck'); await back();
  assert.equal((await readState()).letters.length, letters.length);
  await open('night-runway');
  assert.equal((await readState()).mailUse.readIds.length, readCounts[0]);
  assert.equal((await readState()).letters.length, letters.length + 1);
  assert.equal(await page.locator('.mail-body .character-copy').innerText(), copy.letterNightRunway);
  await page.screenshot({ path: screenshots.night });
  await back();

  await page.clock.setSystemTime(start + 2 * letterInterval);
  await open('house'); await back();
  assert.equal((await readState()).mailUse.readIds.length, readCounts[0]);
  assert.equal((await readState()).letters.length, letters.length + 1);

  const manageTabs = page.locator('[data-command="mobile-tabs"]:visible');
  if (await manageTabs.count()) {
    await manageTabs.click();
    await page.locator('#mobile-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  } else {
    await page.locator('[data-command="new-tab"]:visible').first().click();
  }
  let state = await readState();
  assert.ok(state.mailUse.features.includes('tabs'));
  assert.equal(state.letters.length, letters.length + 2);
  assert.match(state.letters.at(-1).id, /^try-/);
  const level = await page.locator('body').getAttribute('data-level');
  assert.equal(state.mailUse.modeActions[level], 1);

  await page.clock.setSystemTime(start + 4 * letterInterval);
  for (let index = 1; index < modeActions[0] - 1; index++) await inbox.click();
  assert.equal((await readState()).letters.length, letters.length + 2);
  await inbox.click();
  assert.equal((await readState()).letters.length, letters.length + 3);

  state = await readState();
  state.mailUse.activeMs = lifetimeMinutes[0] * 60_000 - 15_000;
  await page.clock.setSystemTime(start + 6 * letterInterval);
  await reset(state);
  const beforeIdle = await readState();
  await page.clock.runFor(15000);
  assert.equal((await readState()).mailUse.activeMs, beforeIdle.mailUse.activeMs);
  assert.equal((await readState()).letters.length, letters.length + 3);
  await inbox.click();
  await page.clock.runFor(30000);
  state = await readState();
  assert.ok(state.mailUse.activeMs >= lifetimeMinutes[0] * 60_000);
  assert.equal(state.letters.length, letters.length + 4);
  await open('night-keyboard');
  assert.equal(await page.locator('.mail-body .character-copy').innerText(), copy.letterNightKeyboard);
  await page.screenshot({ path: screenshots.keyboard });
  await back();

  await page.clock.setSystemTime(start + 8 * letterInterval);
  const toggleBlock = async () => {
    await page.locator('[data-mail-settings]').click();
    assert.equal(await page.locator('[name=blocked_yhwh]').isVisible(), false);
    await page.locator('.mail-sender-settings summary').click();
  };
  const submit = () => page.locator('#mail-settings-form [type=submit]').click();
  await toggleBlock();
  await page.locator('[name=blocked_yhwh]').check();
  await page.locator('[data-mail-cancel]').click();
  assert.ok(!(await readState()).blockedYhwh);
  await toggleBlock();
  await page.locator('[name=blocked_yhwh]').check();
  await page.screenshot({ path: screenshots.settings });
  await submit();
  state = await readState();
  assert.ok(Number.isFinite(state.blockedAt));
  assert.equal(state.letters.length, letters.length + 4);
  await page.reload(); await page.waitForFunction(() => window.YHWH?.active());
  await run('inbox');
  await toggleBlock();
  assert.equal(await page.locator('[name=blocked_yhwh]').isChecked(), true);
  await page.locator('[data-mail-cancel]').click();
  const { blockedAt } = state;
  for (const [index, minutes] of [5, 18, 37].entries()) {
    await page.clock.setSystemTime(blockedAt + minutes * 60000);
    await page.clock.runFor(15000);
    const received = (await readState()).letters.filter(letter => letter.id.startsWith('blocked-'));
    assert.deepEqual(received.map(letter => letter.sender), alternateSenders.slice(0, index + 1));
  }
  await open('blocked-yahoo');
  assert.equal(await page.locator('.mail-body .character-copy').innerText(), copy.letterBlockedYahoo);
  await page.screenshot({ path: screenshots.yahoo });
  await back();
  await toggleBlock(); await page.locator('[name=blocked_yhwh]').uncheck(); await submit();
  assert.ok((await readState()).letters.find(letter => letter.id === 'house').read);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
};
