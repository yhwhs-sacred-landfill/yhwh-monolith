const assert = require('node:assert/strict');

const sample = 'fake-test-token-for-yhwh-house';

module.exports = async function checkHouseSetup(page, { opened, screenshot, verifyCredential = false } = {}) {
  const mobile = await page.locator('body').evaluate(body => body.classList.contains('is-mobile'));
  const reminder = page.locator(mobile ? '#mobile-dialog #house-reminder' : '.statusbar #house-reminder');
  const dialog = page.locator('#dialog');
  const button = name => dialog.getByRole('button', { name, exact: true });
  const tier = title => dialog.getByRole('heading', { name: title, exact: true }).waitFor();
  async function open() {
    if (mobile) await page.getByRole('button', { name: 'Open menu' }).tap();
    assert.equal(await reminder.textContent(), 'YHWH needs a house');
    if (mobile) await reminder.tap();
    else await reminder.press('Enter');
    await tier('YHWH needs a house');
  }
  await open();
  await tier('Authorize GoDaddy');
  assert.match(await dialog.innerText(), /I need a house for my name to dwell in/);
  const check = dialog.getByRole('checkbox', { name: 'Mark step complete' });
  if (mobile) {
    await dialog.getByText(/Keep the token in your password manager/).waitFor();
    assert.equal(await dialog.locator('input[type="password"]').count(), 0);
  }
  if (verifyCredential) {
    const token = dialog.getByLabel('GoDaddy Personal Access Token');
    assert.equal(await token.getAttribute('type'), 'password');
    await token.fill(sample);
    await button('Verify and save').click();
    await dialog.getByRole('status').filter({ hasText: 'Verified and saved with your system’s keyring.' }).waitFor();
    assert.equal(await token.inputValue(), '');
    assert.equal(await check.isChecked(), true);
    assert.equal(await page.evaluate(token => JSON.stringify(localStorage).includes(token), sample), false);
    await button('Check access again').click();
    await dialog.getByRole('status').filter({ hasText: 'Verified access to both domains.' }).waitFor();
    await button('Remove saved credential').click();
    await dialog.getByRole('status').filter({ hasText: 'Removed from this installation.' }).waitFor();
    assert.equal(await check.isChecked(), false);
  }
  await check.check();
  await button('Next').click();
  await tier('Authorize Cloudflare');
  if (opened) {
    const before = (await opened()).length;
    await button('Open Cloudflare token settings').tap();
    assert.deepEqual((await opened()).slice(before), ['https://dash.cloudflare.com/profile/api-tokens']);
  }
  await button('Back').click();
  assert.equal(await check.isChecked(), true);
  await button('Next').click();
  await button('Next').click();
  await tier('Review thedynamiclinker.com');
  await button('Next').click();
  await tier('Review wethenameless.com');
  await button('Close dialog').click();
  await open();
  await tier('Review wethenameless.com');
  await button('Next').click();
  await tier('Pick a new home');
  assert.match(await dialog.innerText(), /Obsidian Publish\. Where should each site live\?/);
  const root = dialog.getByLabel('thedynamiclinker.com', { exact: true });
  const nameless = dialog.getByLabel('wethenameless.com', { exact: true });
  await root.selectOption('pages');
  await nameless.selectOption('github');
  await button('Save hosting plan').click();
  await dialog.getByRole('status').filter({ hasText: 'Hosting plan saved on this installation.' }).waitFor();
  if (screenshot) await page.screenshot({ path: screenshot });
  await button('Done').click();
  await open();
  assert.equal(await root.inputValue(), 'pages');
  assert.equal(await nameless.inputValue(), 'github');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('yhwh:house-setup:v1'))), {
    step: 'hosting', completed: ['godaddy', 'hosting'],
    hosting: { 'thedynamiclinker.com': 'pages', 'wethenameless.com': 'github' },
  });
  await button('Done').click();
};

module.exports.prepareDesktop = app => app.evaluate(({ ipcMain }, sample) => {
  ipcMain.removeHandler('house:credentials');
  let saved = false;
  ipcMain.handle('house:credentials', (_event, action, provider, token) => {
    if (action !== 'status' && provider !== 'godaddy') throw new Error('Unexpected test provider.');
    if (action === 'connect') {
      if (token !== sample) throw new Error('The masked field did not submit the test token.');
      saved = true;
    }
    if (action === 'check' && !saved) throw new Error('The test credential was not saved.');
    if (action === 'clear') saved = false;
    return { available: true, providers: { godaddy: saved, cloudflare: false } };
  });
}, sample);
