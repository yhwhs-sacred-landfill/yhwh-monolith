const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function checkMerch(page, { opened, screenshot, provider }) {
  const run = name => page.evaluate(name => window.YHWH.run(name), name);
  const dialog = page.locator('#dialog');
  const close = () => dialog.getByRole('button', { name: 'Close dialog' }).click();
  const button = name => dialog.getByRole('button', { name, exact: true });
  const guide = id => dialog.locator(`[data-merch-guide="${id}"]`).click();
  const shop = id => dialog.locator(`[data-merch-store="${id}"]`);
  const check = dialog.getByRole('checkbox', { name: 'Mark step complete' });
  const status = dialog.locator('[data-merch-status]');
  const url = dialog.getByLabel('Public storefront URL');
  const save = button('Save URL');
  const primary = 'https://yhwh-shop.example/';
  const secondary = 'https://yhwh-shirts.example/';
  async function openedBy(action, expected) {
    if (provider) {
      await action();
      await dialog.locator('.merch-site-slot').waitFor();
      let current;
      for (let attempt = 0; attempt < 80; attempt++) {
        current = await provider.url();
        if (current === expected) break;
        await delay(25);
      }
      assert.equal(current, expected);
      return;
    }
    const previous = await opened();
    await action();
    for (let attempt = 0; attempt < 40; attempt++) {
      if ((await opened()).length > previous.length) break;
      await delay(25);
    }
    assert.deepEqual((await opened()).slice(previous.length), [expected]);
  }

  await page.clock.setFixedTime(new Date(2027, 1, 10, 12));
  await run('about');
  assert.equal(await dialog.locator('.merch-links').textContent(), 'YHWH merch!');
  await close();
  const mobile = await page.locator('body').evaluate(body => body.classList.contains('is-mobile'));
  if (mobile) await page.getByRole('button', { name: 'Open menu' }).tap();
  const shortcut = page.locator(mobile ? '#mobile-dialog #merch-shortcut' : '.statusbar #merch-shortcut');
  assert.equal(await shortcut.isVisible(), true);
  assert.equal(await shortcut.textContent(), 'YHWH merch!');
  const fourthwall = shortcut.locator('[data-merch-store="fourthwall"]');
  assert.match(await fourthwall.getAttribute('title'), /Fourthwall/);
  if (mobile) await fourthwall.tap();
  else await fourthwall.press('Enter');
  await dialog.getByRole('heading', { name: 'Fourthwall setup' }).waitFor();
  if (provider) {
    await dialog.getByLabel('Shop account email').fill('abe@example.com');
    await dialog.getByLabel('First name').fill('Abe');
    await dialog.getByText('Verification mailbox', { exact: true }).click();
    await dialog.getByLabel('Mailbox email').fill('abe@example.com');
    await dialog.getByLabel('IMAP server').fill('imap.example.com');
    await dialog.getByLabel('Mail app password').fill('test-mail-key');
    await button('Connect mailbox').click();
    await dialog.getByText(/Connected to abe@example.com/).waitFor();
  }
  await openedBy(() => button('Start Fourthwall signup').click(), provider ? 'https://auth.fourthwall.com/signup' : 'https://fourthwall.com/get-started');
  if (provider) {
    await dialog.getByRole('status').filter({ hasText: /Filled 3 fields/ }).waitFor();
    assert.equal(await provider.read('document.querySelector("#email").value'), 'abe@example.com');
    assert.equal(await provider.read('document.querySelector("#shopName").value'), 'We — The Nameless');
    assert.equal(await provider.read('typeof window.yhwh'), 'undefined');
    assert.equal(await provider.read('typeof require'), 'undefined');
    await provider.read('document.querySelector("#untrusted").click()');
    await dialog.getByRole('status').filter({ hasText: /outside this merch session/ }).waitFor();
    assert.equal(await provider.url(), 'https://auth.fourthwall.com/signup');
    await provider.read('document.querySelector("#challenge").click()');
    await button('Use verification email').click();
    await dialog.getByRole('status').filter({ hasText: /Verification code filled/ }).waitFor();
    assert.equal(await provider.read('document.querySelector("#code").value'), '867530');
    assert.doesNotMatch(await dialog.innerText(), /867530|test-mail-key/);
    await button('Return to setup').click();
  } else {
    assert.match(await dialog.innerText(), /form filling and mailbox access use the desktop/);
  }
  assert.equal(await check.isChecked(), false);
  await check.check();
  await button('Next').click();
  await dialog.getByRole('heading', { name: 'Design your first shirt' }).waitFor();
  await close();
  await run('about');
  await shop('shopify').click();
  await dialog.getByRole('heading', { name: 'Printify + Shopify setup' }).waitFor();
  await openedBy(() => button('Start Shopify signup').click(), 'https://www.shopify.com/free-trial');
  if (provider) {
    await provider.read('document.querySelector("#shopify-challenge").click()');
    await openedBy(() => button('Use verification email').click(), 'https://accounts.shopify.com/verify-email?token=fictional-link');
    await dialog.getByRole('status').filter({ hasText: /Opened the verification link here/ }).waitFor();
    assert.doesNotMatch(await dialog.innerText(), /fictional-link/);
    await button('Return to setup').click();
  }
  await button('Next').click();
  await openedBy(() => button('Start Printify signup').click(), 'https://printify.com/app/auth/register');
  if (provider) await button('Return to setup').click();
  assert.equal(await dialog.locator('[data-merch-count]').textContent(), '0 complete');
  await button('Storefront URL').click();
  await url.fill(secondary);
  await save.click();
  await status.filter({ hasText: /URL saved/ }).waitFor();
  await close();

  await run('settings');
  await button('Presence').click();
  await button('Merch store setup').click();
  await guide('fourthwall');
  await dialog.getByRole('heading', { name: 'Design your first shirt' }).waitFor();
  await button('Back').click();
  assert.equal(await check.isChecked(), true);
  assert.equal(await dialog.locator('[data-merch-count]').textContent(), '1 complete');
  if (provider) {
    for (let count = 0; count < 4; count++) await button('Next').click();
    await dialog.getByRole('heading', { name: 'Set up payouts and billing' }).waitFor();
    await dialog.getByText('Address for this form', { exact: true }).click();
    await dialog.getByLabel('Street address').fill('12 Example Way');
    await dialog.getByLabel('City').fill('Austin');
    await dialog.getByLabel(/Country code/).fill('US');
    await openedBy(() => button('Open Fourthwall dashboard').click(), 'https://admin.fourthwall.com/');
    await button('Fill address').click();
    await dialog.getByRole('status').filter({ hasText: /Filled 3 fields/ }).waitFor();
    assert.equal(await provider.read('document.querySelector("#address1").value'), '12 Example Way');
    assert.equal(await provider.read('document.querySelector("#country").value'), 'US');
    await button('Return to setup').click();
  }
  await button('Storefront URL').click();
  for (const invalid of ['file:///tmp/shop', 'http://example.com/', 'https://login:secret@example.com/', 'https://admin.shopify.com/store/yhwh']) {
    await url.fill(invalid);
    await save.click();
    assert.equal(await url.getAttribute('aria-invalid'), 'true');
  }
  await url.fill(primary);
  await openedBy(() => button('Preview storefront').click(), primary);
  if (provider) await button('Return to setup').click();
  assert.equal(await page.evaluate(() => window.YHWH.active().config.values.merch_fourthwall_url || ''), '');
  await save.click();
  await status.filter({ hasText: /URL saved/ }).waitFor();
  if (screenshot) await page.screenshot({ path: screenshot });
  await close();

  // Earn store mail from a real workspace interaction after setup.
  await run('modes');
  await dialog.locator('[data-energy="100"]').click();
  await page.waitForFunction(() => document.body.dataset.level === 'genesis');
  await page.evaluate(() => localStorage.setItem('yhwh:presence:v1', JSON.stringify({
    letters: [{ id: 'covenant', at: Date.now(), read: true }], lastLetter: Date.now(),
  })));
  await page.reload();
  await page.waitForFunction(() => window.YHWH?.active());
  await run('about');
  await openedBy(() => shop('fourthwall').click(), primary);
  if (provider) { await close(); await run('about'); }
  await openedBy(() => shop('shopify').click(), secondary);
  await close();
  const inbox = () => page.locator('[data-command="inbox"]:visible').first().click();
  await inbox();
  const received = () => page.evaluate(() => JSON.parse(localStorage.getItem('yhwh:presence:v1')).letters.filter(letter => letter.id === 'merch').length);
  assert.equal(await received(), 0);
  await page.clock.setFixedTime(new Date(2027, 1, 10, 12, 5));
  await inbox();
  await page.locator('[data-mail="merch"]').click();
  assert.equal(await page.locator('.mail-body .merch-links').textContent(), 'YHWH merch!');
  await page.clock.setFixedTime(new Date(2027, 1, 10, 12, 10));
  await inbox();
  assert.equal(await received(), 1);

  await run('merch-setup');
  await guide('fourthwall');
  assert.equal(await url.inputValue(), primary);
  assert.equal(await dialog.locator('[data-merch-count]').textContent(), '1 complete');
  await button('Clear saved URL').click();
  await status.filter({ hasText: 'Storefront URL cleared.' }).waitFor();
  assert.equal(await page.evaluate(() => window.YHWH.active().config.values.merch_shopify_url), secondary);
  await close();
  await run('about');
  await shop('fourthwall').click();
  await dialog.getByRole('heading', { name: 'Fourthwall setup' }).waitFor();
  assert.equal(await url.inputValue(), '');
  await close();
};

module.exports.prepareDesktop = async (app, directory) => {
  const pythonFixture = path.join(directory, 'merch-mail-fixture');
  await fs.writeFile(pythonFixture, `#!${process.execPath}
const data = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
if (data.email !== 'abe@example.com' || data.server !== 'imap.example.com' || data.password !== 'test-mail-key') process.exit(1);
if (data.action === 'connect') console.log(JSON.stringify({ connected: true }));
else if (data.recipient === 'abe@example.com' && data.domains.includes('fourthwall.com'))
  console.log(JSON.stringify({ messages: [{ code: '867530', links: [] }] }));
else if (data.recipient === 'abe@example.com' && data.domains.includes('shopify.com'))
  console.log(JSON.stringify({ messages: [{ links: ['https://accounts.shopify.com/verify-email?token=fictional-link'] }] }));
else console.log(JSON.stringify({ messages: [] }));
`, { mode: 0o700 });
  await app.evaluate(({ session }, pythonFixture) => {
    process.env.YHWH_PYTHON = pythonFixture;
    const register = `<input id="email" type="email" autocomplete="email"><input name="firstName"><input id="shopName" name="shopName">
      <input type="password"><a href="https://not-a-provider.example/" id="untrusted">Other site</a><a href="/challenge" id="challenge">Challenge</a>`;
    const address = `<input id="address1" autocomplete="address-line1"><input id="city" autocomplete="address-level2">
      <select id="country" autocomplete="country"><option value="">Select</option><option value="US">United States</option></select>`;
    const html = {
      'https://auth.fourthwall.com/signup': register,
      'https://auth.fourthwall.com/challenge': '<input id="code" autocomplete="one-time-code">',
      'https://admin.fourthwall.com/': address,
      'https://www.shopify.com/free-trial': register + '<a href="https://accounts.shopify.com/challenge" id="shopify-challenge">Challenge</a>',
      'https://printify.com/app/auth/register': register,
    };
    for (const partition of ['persist:yhwh-merch-fourthwall', 'persist:yhwh-merch-shopify', 'yhwh-merch-preview']) {
      session.fromPartition(partition).protocol.handle('https', request => {
        if (request.url === 'https://fourthwall.com/get-started') return Response.redirect('https://auth.fourthwall.com/signup', 302);
        return new Response(`<html><body>${html[request.url] || 'Provider fixture'}</body></html>`, { headers: { 'content-type': 'text/html' } });
      });
    }
  }, pythonFixture);
  return {
    url: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.getURL()),
    read: source => app.evaluate(({ BrowserWindow }, source) => BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.executeJavaScript(source), source),
  };
};
