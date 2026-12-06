const assert = require('node:assert/strict');
const { previewMail } = require('../lib/inbox.cjs');

module.exports = async function checkMailPreview(page) {
  const checkbox = page.getByRole('checkbox', { name: 'Developer mode' });
  const label = page.locator('label.developer-mode');
  const catalog = page.getByRole('button', { name: 'All emails', exact: true });
  const picker = page.getByRole('combobox', { name: 'Preview mode' });
  const state = () => page.evaluate(() => localStorage.getItem('yhwh:presence:v1'));
  const headerLayout = () => page.locator('.titlebar, .titlebar > *').evaluateAll(elements =>
    elements.map(element => element.getBoundingClientRect().toJSON()));
  await page.evaluate(() => window.YHWH.run('inbox'));
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await checkbox.isChecked(), false);
  assert.equal(await label.evaluate(element => element.getBoundingClientRect().right <= innerWidth), true);
  assert.equal(await label.innerText(), 'χρ');
  assert.equal(await catalog.count(), 0);
  const initialLayout = await headerLayout();
  await page.clock.setFixedTime(new Date(2027, 0, 15, 22, 10));
  const before = await state();
  await label.click();
  assert.equal(await checkbox.isChecked(), true);
  assert.equal(await label.innerText(), 'ιχ');
  assert.deepEqual(await headerLayout(), initialLayout);
  await catalog.click();
  for (const level of ['dawkins', 'nietzsche', 'samuel', 'genesis', 'exodus', 'yue']) {
    await picker.selectOption(level);
    assert.equal(await page.locator('[data-preview-letter]').count(), previewMail(level).length, level);
  }
  await page.locator('[data-preview-letter="seedis"]').click();
  assert.match(await page.locator('.mail-envelope').innerText(), /to Josh[\s\S]+CC:[\s\S]+BCC:/);
  await page.locator('.mail-attachment img').waitFor();
  assert.equal(await page.locator('.mail-message time').count(), 0);
  assert.equal(await page.locator('.mail-message [data-edit-word], .mail-message [data-edit-commentary]').count(), 0);
  await page.keyboard.press('Alt+BracketLeft');
  assert.equal(await picker.inputValue(), 'yue');
  await page.locator('[data-preview-letter="name-yue"]').click();
  assert.match(await page.locator('.mail-address').innerText(), /yhwh@thedynamiclinker\.com.*jewvacation@gmail\.com/);
  await page.locator('[data-mail-back]').click();

  const marks = /[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/;
  const open = async (level, id) => {
    await picker.selectOption(level);
    await page.locator(`[data-preview-letter="${id}"]`).click();
    await page.locator('.mail-source .verse-original').first().waitFor();
    assert.doesNotMatch(await page.locator('.mail-message').innerText(), /Original fictional correspondence from YHWH\./);
  };
  const checkFace = async (selector, face, color) => {
    const run = page.locator(`.mail-source .verse-original ${selector}`).first();
    const typography = await run.evaluate(async (element, font) => {
      const style = getComputedStyle(element);
      const loaded = await document.fonts.load(`16px "${font}"`, element.textContent);
      return { family: style.fontFamily, color: style.color, direction: style.direction, loaded: loaded.length > 0 };
    }, face);
    assert.ok(typography.family.includes(face), typography.family);
    assert.equal(typography.color, color);
    assert.equal(typography.direction, 'rtl');
    assert.equal(typography.loaded, true);
    return run;
  };
  await open('samuel', 'samuel-uzzah');
  await checkFace('.source-j', 'WTN Hebrew David', 'rgb(148, 192, 145)');
  assert.doesNotMatch((await page.locator('.mail-source .verse-original').allTextContents()).join(''), marks);
  await page.locator('[data-mail-back]').click();
  await open('exodus', 'exodus-a-door-in-the-sea');
  const song = await checkFace('bdo.source-protoa', 'WTN Proto-Sinaitic', 'rgb(181, 188, 176)');
  assert.match(await song.textContent(), /afyrh lyhwh/);
  await page.locator('[data-mail-back]').click();
  await open('exodus', 'exodus-on-the-mountain');
  assert.match(await page.locator('.mail-source .verse-original .source-p').first().textContent(), marks);
  assert.doesNotMatch(await page.locator('.mail-source .verse-original .source-e').first().textContent(), marks);
  await page.locator('[data-mail-back]').click();
  await open('genesis', 'dwvd');
  await checkFace('bdo.source-proto', 'WTN Paleo Tel Zayit', 'rgb(181, 188, 176)');
  assert.match(await page.locator('.mail-source .verse-heading').first().innerText(), /Genesis 49:8/);
  assert.equal(await page.locator('.mail-attribution').textContent(), 'From Genesis 49:8–10 -We the Nameless.');
  await page.locator('[data-mail-back]').click();
  await page.locator('[data-preview-letter="profile-picture-carlin"]').click();
  assert.match(await page.locator('.mail-envelope').innerText(), /to Abe/);
  const portrait = page.getByRole('img', { name: /AI-generated illustration of George Carlin/ });
  await portrait.scrollIntoViewIfNeeded();
  await portrait.evaluate(element => element.decode());
  assert.equal(await state(), before);
  await label.click();
  assert.equal(await label.innerText(), 'χρ');
  assert.deepEqual(await headerLayout(), initialLayout);
  assert.equal(await page.locator('[data-mail-preview]').count(), 0);
  assert.equal(await catalog.count(), 0);
  await label.click();
  await page.reload();
  await page.waitForFunction(() => window.YHWH?.active());
  assert.equal(await checkbox.isChecked(), true);
  await label.click();
};
