const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { output } = require('../../lib/paths.cjs');
const ui = output('mobile/ui'), artifacts = output('mobile/screenshots');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
const url = 'http://localhost';
async function serveAsset(route) {
  try {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    const filename = path.resolve(ui, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(ui + path.sep)) return route.fulfill({ status: 403 });
    const body = await fs.readFile(filename);
    return route.fulfill({ contentType: types[path.extname(filename)] || 'application/octet-stream', body });
  } catch { return route.fulfill({ status: 404 }); }
}
async function main() {
  await fs.mkdir(artifacts, { recursive: true });
  const metadata = JSON.parse(await fs.readFile(output('mobile/metafile.json'), 'utf8'));
  for (const name of [
    'src/yhwh-default/src/renderer.js', 'src/yhwh-default/src/editor.js', 'src/lib/verse-library.cjs', 'src/lib/file-type.cjs',
    'src/lib/inbox.cjs', 'src/lib/mail-activity.mjs', 'etc/default/mail-use.json', 'etc/default/words.json', 'etc/default/yhwh-emails.json', 'etc/default/mode-mail.json',
    'etc/nsh.json',
    'etc/default/fan-mail.json', 'mnt/sinai/mnt/sinai/README.md', 'mnt/roots/mnt/horeb/READWE.md',
    'share/yhwh/assets/mail/biblical-polygyny.png',
  ]) assert.ok(metadata.inputs[name], name);
  let executablePath = process.env.YHWH_CHROMIUM;
  if (!executablePath) {
    try { await fs.access(chromium.executablePath()); }
    catch { for (const name of ['google-chrome', 'chromium', 'chromium-browser']) { try { executablePath = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); break; } catch {} } }
  }
  let browser;
  try {
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    for (const device of [
      { name: 'android-phone', width: 412, height: 915 },
      { name: 'iphone', width: 390, height: 844 },
      { name: 'ipad', width: 1024, height: 1366 },
    ]) {
      const context = await browser.newContext({ viewport: { width: device.width, height: device.height }, isMobile: true, hasTouch: true });
      await context.route(`${url}/**`, serveAsset);
      if (device.name === 'iphone') await context.addInitScript(() => {
        // Capacitor's iOS scheme can expose getRandomValues without randomUUID.
        Object.defineProperty(crypto, 'randomUUID', { value: undefined });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(url);
      await page.waitForFunction(() => window.YHWH?.commands.has('mobile-tabs'));
      assert.equal(await page.locator('#mobile-nav').isVisible(), true);
      assert.equal(await page.locator('#navigation-area').isVisible(), false);
      const firstTab = await page.evaluate(() => window.YHWH.active().id);
      await page.evaluate(() => window.YHWH.run('new-tab'));
      const secondTab = await page.evaluate(() => window.YHWH.active().id);
      const thirdTab = await page.evaluate(async () => (await window.YHWH.newTab()).id);
      await page.keyboard.press('Control+1');
      await page.waitForFunction(id => window.YHWH.active().id === id, firstTab);
      await page.keyboard.press('Control+b');
      const initial = page.locator('.initial-shell-dialog[open]');
      await initial.getByRole('searchbox', { name: 'Find or type a command' }).focus();
      await page.keyboard.press('Alt+2');
      await page.waitForFunction(id => window.YHWH.active().id === id, secondTab);
      await initial.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Manage tabs' }).tap();
      const rows = page.locator('.mobile-tab-row');
      const tabOrder = () => rows.evaluateAll(rows => rows.map(row => row.dataset.tabId));
      const drag = await context.newCDPSession(page);
      const grip = await rows.nth(2).locator('.tab-drag-handle').boundingBox();
      const target = await rows.first().boundingBox();
      const pickup = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
      const drop = { x: target.x + target.width / 2, y: target.y + target.height * .25 };
      await drag.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pickup] });
      await drag.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [drop] });
      await rows.first().and(page.locator('[data-tab-drop="before"]')).waitFor();
      assert.deepEqual(await tabOrder(), [firstTab, secondTab, thirdTab]);
      await page.screenshot({ path: path.join(artifacts, `${device.name}-tab-drop.png`) });
      await drag.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await drag.detach();
      assert.equal(await page.locator('.tab-drag-preview, [data-tab-drop]').count(), 0);
      assert.equal(await page.evaluate(() => window.YHWH.active().id), secondTab);
      assert.deepEqual(await tabOrder(), [thirdTab, firstTab, secondTab]);
      const moved = rows.and(page.locator(`[data-tab-id="${thirdTab}"]`));
      await moved.locator('.tab-drag-handle').tap();
      const down = moved.getByRole('button', { name: /^Move down:/ });
      await down.tap();
      await down.tap();
      assert.deepEqual(await tabOrder(), [firstTab, secondTab, thirdTab]);
      assert.ok(await down.isDisabled());
      await page.locator('.mobile-tab-row').nth(1).getByRole('button', { name: /^Close / }).tap();
      await page.waitForFunction(id => window.YHWH.active().id === id, thirdTab);
      await page.evaluate(() => window.YHWH.run('close-tab'));
      await page.waitForFunction(id => window.YHWH.active().id === id, firstTab);
      await page.keyboard.press('F12');
      await page.locator('[data-record]').tap();
      await page.locator('[data-capture]').waitFor();
      await page.keyboard.press('F8');
      await page.locator('[data-action]').selectOption('inbox');
      await page.locator('[data-bind]').click();
      await page.getByRole('status').filter({ hasText: 'F8 saved.' }).waitFor();
      await page.getByRole('button', { name: 'Close dialog' }).tap();
      await page.keyboard.press('F8');
      await page.locator('#inbox-view').waitFor();
      await page.keyboard.press('Alt+BracketLeft');
      await page.locator('#inbox-view').waitFor({ state: 'hidden' });
      const play = page.locator('#mode-song');
      assert.ok((await play.boundingBox()).x < (await page.locator('label[for="energy"]').boundingBox()).x);
      await page.getByRole('button', { name: 'Play Genesis YHWH song' }).tap();
      await page.getByRole('status').filter({ hasText: 'Add /YHWH Songs/genesis.mp3' }).waitFor();
      const playlistButton = page.getByRole('button', { name: 'YHWH songs', exact: true });
      await playlistButton.tap();
      await page.locator('#center-panels').getByRole('list', { name: 'Playlist' }).getByRole('button', { name: 'Astounding' }).tap();
      await page.waitForFunction(() => document.querySelector('#center-panels video[aria-label=Astounding]')?.duration > 120);
      await page.locator('.song-video-view').getByRole('button', { name: '← Back' }).tap();
      await playlistButton.tap();
      assert.equal(context.pages().length, 1);
      assert.equal(await page.evaluate(() => window.YHWH.tabs.length), 1);
      await page.locator('#mobile-nav').getByRole('button', { name: 'logos', exact: true }).tap();
      const logos = page.locator('#dialog .logos');
      await logos.getByRole('searchbox', { name: 'Filter commands' }).fill('L');
      await logos.getByRole('button', { name: 'L', exact: true }).tap();
      const command = logos.getByRole('textbox', { name: 'Shell command' });
      assert.equal(await command.inputValue(), 'L');
      await command.fill('missing-test-command');
      await logos.getByRole('button', { name: 'Run', exact: true }).tap();
      await logos.getByRole('alert').getByText(/No command named/).waitFor();
      await command.fill('echo first; L');
      await logos.getByRole('button', { name: 'Run', exact: true }).tap();
      await logos.locator('.logos-output', { hasText: 'Logos Demos' }).waitFor();
      assert.equal(await logos.locator('.logos-output').textContent(), 'first\nLogos Demos');
      assert.equal(await logos.getByRole('alert').isVisible(), false);
      await logos.getByRole('button', { name: 'Open Initial' }).tap();
      await page.locator('.initial-shell-dialog[open]').getByRole('button', { name: 'Close Initial' }).tap();
      await page.getByRole('button', { name: 'Open menu' }).tap();
      await page.getByRole('button', { name: 'Help and shortcuts', exact: true }).tap();
      await page.getByRole('button', { name: 'Configure hotkeys' }).waitFor();
      await page.getByRole('button', { name: 'NSH guide', exact: true }).tap();
      const guide = page.locator('.nsh-guide');
      const yhwhWord = guide.getByRole('button', { name: 'YHWH', exact: true });
      await yhwhWord.tap();
      const definition = guide.getByRole('region', { name: 'Word meaning' });
      await definition.getByRole('heading', { name: 'YHWH', exact: true }).waitFor();
      await definition.getByRole('button', { name: 'NSH', exact: true }).tap();
      await definition.getByRole('heading', { name: 'NSH', exact: true }).waitFor();
      await definition.getByRole('button', { name: 'Back', exact: true }).tap();
      await definition.getByRole('heading', { name: 'YHWH', exact: true }).waitFor();
      await definition.getByRole('button', { name: 'Back', exact: true }).tap();
      assert.equal(await yhwhWord.evaluate(word => word === document.activeElement), true);
      await page.getByRole('button', { name: 'Close dialog' }).tap();
      await page.getByRole('button', { name: 'Open menu' }).tap();
      await page.getByRole('button', { name: 'Shell directories (~ . @ /)', exact: true }).tap();
      assert.match(await page.locator('#dialog').innerText(), /Working bookmark for this tab[\s\S]*Root of this view/);
      await page.getByRole('button', { name: 'Close dialog' }).tap();
      await page.screenshot({ path: path.join(artifacts, `${device.name}-welcome.png`) });
      const dot = page.locator('#initial-dot'), dotBox = await dot.boundingBox();
      const opacity = () => dot.evaluate(element => Number(getComputedStyle(element, '::after').opacity));
      assert.equal(await opacity(), 0);
      await page.touchscreen.tap(8, dotBox.y + 22);
      assert.equal(await opacity(), 0);
      const touch = await context.newCDPSession(page);
      const point = { x: dotBox.x + 34, y: dotBox.y + 22 };
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#initial-dot'), '::after').opacity) > 0.25);
      assert.ok(await opacity() <= 0.35);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 24 }] });
      assert.equal(await page.locator('#initial-trace').isVisible(), true);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      assert.equal(await page.locator('#initial-trace').isVisible(), false);
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#initial-dot'), '::after').opacity) === 0);
      await dot.tap();
      await page.locator('.initial-shell-dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      await touch.detach();
      await page.locator('#mobile-nav [data-command="new-file"]').tap();
      await page.waitForFunction(() => window.YHWH.active().file?.name === 'Nameless');
      await page.locator('#mobile-nav [data-command="mobile-actions"]').tap();
      await page.locator('#mobile-dialog').getByRole('button', { name: 'Add name', exact: true }).tap();
      const nameForm = page.locator('#dialog[open] .names-form');
      await nameForm.locator('[name="kind"]').selectOption('place');
      await nameForm.locator('[name="type"]').selectOption('civ');
      await nameForm.locator('[name="name"]').fill('Workshop');
      await nameForm.getByRole('button', { name: 'Create', exact: true }).tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/Workshop');
      assert.deepEqual(await page.evaluate(async () =>
        (await window.yhwh.call('list', window.YHWH.active().id)).entries.map(entry => entry.name)), ['bin', 'etc', 'lib']);
      await page.evaluate(() => window.YHWH.navigate('/'));
      // Drive the real system file input, then open with a touch tap.
      await page.locator('#mobile-nav [data-command="mobile-actions"]').tap();
      const chooser = page.waitForEvent('filechooser');
      await page.locator('#mobile-dialog button', { hasText: 'Import files' }).tap();
      await (await chooser).setFiles([{ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# A mobile note\n\nShared **Markdown**.\n\n[[other|Another note]]\n') }]);
      await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Imported 1'));
      await page.locator('#mobile-nav [data-command="toggle-files"]').tap();
      if (device.width < 800) assert.equal(await dot.isVisible(), false);
      assert.equal(await page.locator('#location').isVisible(), false);
      await page.getByRole('button', { name: 'Select files', exact: true }).tap();
      await page.locator('#file-list [data-path="/Nameless"] .file-name').tap();
      assert.equal(await page.locator('#file-count').isVisible(), false);
      await page.locator('#file-list [data-path="/notes.md"] .file-name').tap();
      assert.equal(await page.locator('#file-count').textContent(), '2 selected');
      await page.getByRole('button', { name: 'Done selecting', exact: true }).tap();
      const expandFiles = page.getByRole('button', { name: 'Expand file manager' });
      await expandFiles.tap();
      assert.equal(await page.locator('#workspace').getAttribute('data-expanded'), 'files');
      assert.equal(await page.locator('#location').isVisible(), true);
      if (device.width < 800) assert.equal(await page.locator('#file-list .file-row .file-size').first().isVisible(), false);
      await expandFiles.tap();
      assert.equal(await page.locator('#workspace').getAttribute('data-expanded'), '');
      assert.equal(await page.locator('#navigation-area').isVisible(), true);
      await page.evaluate(() => window.yhwh.call('file:create', '/Empty folder', true));
      const emptyFolder = page.locator('#file-list [data-path="/Empty folder"]');
      await emptyFolder.locator('.file-name').tap();
      await page.waitForFunction(() => !!document.querySelector('#file-list .selected[aria-expanded="true"]'));
      assert.equal(await page.evaluate(() => window.YHWH.active().cwd), '/');
      await page.getByRole('button', { name: 'Icon view', exact: true }).tap();
      assert.equal(await page.locator('#file-list').getAttribute('data-view'), 'icons');
      await page.getByRole('button', { name: 'List view', exact: true }).tap();
      assert.equal(await page.locator('#file-list').getAttribute('data-view'), 'list');
      await emptyFolder.locator('.file-name').tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/Empty folder');
      const parentRow = page.locator('#file-list > .file-row').first();
      assert.equal(await parentRow.locator('.file-name').textContent(), '..');
      assert.equal(await parentRow.locator('.file-control-icon').count(), 1);
      assert.equal(await page.locator('#files [data-command="parent"]').getAttribute('aria-label'), 'Parent directory');
      await parentRow.tap();
      await parentRow.tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/');
      const folderActions = page.getByRole('button', { name: 'Actions for Empty folder', exact: true });
      await folderActions.tap();
      await page.getByRole('button', { name: 'Set as @', exact: true }).tap();
      await page.waitForFunction(() => window.YHWH.active().anchor === '/Empty folder' && window.YHWH.active().cwd === '/');
      await folderActions.tap();
      await page.getByRole('button', { name: 'Hello world', exact: true }).tap();
      assert.equal((await page.locator('#dialog[open] pre').textContent()).trim(), 'Hello world!');
      await page.keyboard.press('Escape');
      const shortcuts = page.getByRole('group', { name: 'Shell directories', exact: true });
      const anchorButton = shortcuts.getByRole('button', { name: 'Go to working bookmark', exact: true });
      const homeButton = shortcuts.getByRole('button', { name: 'Go to home directory', exact: true });
      const rootButton = shortcuts.getByRole('button', { name: 'Go to root directory', exact: true });
      assert.deepEqual(await shortcuts.locator('button > span').allTextContents(), ['~', '@', '/']);
      assert.deepEqual(await shortcuts.locator('button > small').allTextContents(), ['/', 'Empty folder', '/']);
      for (const shortcut of [homeButton, anchorButton, rootButton]) assert.ok((await shortcut.boundingBox()).height >= 44);
      await anchorButton.tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/Empty folder');
      await shortcuts.getByRole('button', { name: 'Shell directory actions' }).tap();
      const directoryMenu = page.locator('#dialog[open]');
      assert.equal(await directoryMenu.getByRole('button', { name: 'Set @ to selected directory' }).isVisible(), true);
      assert.equal(await directoryMenu.getByRole('button', { name: 'Open folder as /' }).isVisible(), true);
      await page.keyboard.press('Escape');
      await homeButton.tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/');
      await anchorButton.tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/Empty folder');
      await rootButton.tap();
      await page.waitForFunction(() => window.YHWH.active().cwd === '/' && window.YHWH.active().anchor === '/Empty folder');
      await page.locator('#file-list').press('@');
      assert.equal(await page.evaluate(() => window.YHWH.active().cwd), '/');
      await page.locator('#file-list [data-path="/notes.md"]').tap();
      await page.waitForFunction(() => window.YHWH.active()?.file?.name === 'notes.md');
      assert.equal(await page.locator('#navigation-area').isVisible(), false);
      await page.evaluate(() => {
        const app = window.YHWH, editor = app.getEditor();
        editor.dispatch({ changes: { from: editor.state.doc.length, insert: '\nSaved from a phone.\n' } });
      });
      await page.locator('#mobile-editor-toolbar [data-command="save"]').tap();
      await page.waitForFunction(() => !window.YHWH.active().dirty);
      assert.match(await page.evaluate(async () => (await window.yhwh.call('file:read', '/notes.md')).content), /Saved from a phone/);
      await page.locator('#mobile-editor-toolbar [data-command="choose-view-mode"]').tap();
      await page.locator('#dialog [data-mode="reading"]').tap();
      await page.locator('.reading-view:visible').waitFor();
      await page.screenshot({ path: path.join(artifacts, `${device.name}-editor.png`) });
      await page.locator('#mobile-editor-toolbar [data-command="choose-view-mode"]').tap();
      await page.locator('#dialog [data-mode="live"]').tap();
      await page.locator('.cm-content:visible').waitFor();
      const picker = page.locator('#mobile-editor-toolbar #language-picker');
      assert.equal(await picker.locator(':checked').textContent(), 'Auto · Markdown');
      await picker.selectOption('plain');
      await page.locator('#language-why').tap();
      await page.locator('#dialog textarea').fill('Show the Markdown punctuation as plain text.');
      await page.locator('#dialog select[name=remember]').selectOption('filename');
      await page.locator('#dialog .primary').tap();
      await page.locator('#dialog').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(async () => (await window.yhwh.call('file:read', '/notes.md')).language), 'plain');
      await picker.selectOption('markdown');
      await page.waitForFunction(() => window.YHWH.active().file.language === 'markdown');
      if (device.name === 'android-phone') {
        const dialog = page.locator('#dialog[open]');
        await page.getByRole('button', { name: 'Open menu' }).tap();
        await page.getByRole('button', { name: 'Commands', exact: true }).tap();
        await dialog.locator('#palette-search').fill('Fan mail');
        await dialog.getByRole('button', { name: 'Fan mail', exact: true }).tap();
        assert.match(await dialog.locator('blockquote').first().innerText(), /Richard Dawkins/);
        assert.equal(await dialog.locator('[data-command="edit-fan-mail"]').count(), 0);
        await dialog.getByRole('button', { name: 'Close dialog' }).tap();
        for (const library of ['sinai', 'horeb']) {
          await page.evaluate(command => window.YHWH.run(command), library);
          assert.equal(await dialog.getByRole('link', { name: 'Genesis' }).getAttribute('href'), 'https://www.amazon.com/dp/B0HNQ23QKT');
          assert.equal(await dialog.locator('ol > li').count(), 10);
          await dialog.getByRole('button', { name: 'Close dialog' }).tap();
        }
        await page.evaluate(() => window.YHWH.run('settings'));
        await dialog.getByRole('button', { name: 'Advanced' }).tap();
        await dialog.locator('input[name=stripe_payment_link]').fill('https://buy.stripe.com/test_yhwh');
        await dialog.getByRole('button', { name: 'Save settings' }).tap();
        await dialog.waitFor({ state: 'hidden' });
        await page.evaluate(() => {
          const open = window.open;
          window.offeringLinks = [];
          window.open = url => {
            window.offeringLinks.push(url);
            if (window.offeringLinks.length === 2) window.open = open;
          };
        });
        await page.evaluate(() => window.YHWH.run('offerings'));
        await dialog.locator('[data-command="burnt"]').tap();
        assert.match(await dialog.innerText(), /Stripe Payment Link in Settings → Advanced/);
        await dialog.getByRole('button', { name: 'Open configured payment page' }).tap();
        assert.deepEqual(await page.evaluate(() => window.offeringLinks), ['https://buy.stripe.com/test_yhwh']);
        await dialog.getByRole('button', { name: 'Close dialog' }).tap();
        await page.evaluate(() => window.YHWH.run('piece'));
        await dialog.locator('[data-command="choose-offering"]').tap();
        await page.locator('#mobile-dialog[open]').getByRole('button', { name: 'notes.md', exact: true }).tap();
        await page.waitForFunction(() => window.offeringLinks.length === 2);
        const draft = new URL((await page.evaluate(() => window.offeringLinks))[1]);
        assert.equal(draft.href.split('?')[0], 'mailto:yhwh@thedynamiclinker.com');
        assert.equal(draft.searchParams.get('subject'), 'Piece Offering');
        assert.match(draft.searchParams.get('body'), /notes\.md[\s\S]*Attach the file/);
        await dialog.getByRole('button', { name: 'Close dialog' }).tap();
      }
      // New features registered in the shared command palette remain reachable.
      await page.locator('#mobile-nav [data-command="mobile-tabs"]').tap();
      await page.locator('#mobile-dialog button', { hasText: '+ New tab' }).tap();
      await page.waitForFunction(() => window.YHWH.tabs.length === 2);
      assert.equal(await page.locator('#mobile-tab-count').textContent(), '2');
      await page.locator('#mobile-nav [data-command="mobile-tabs"]').tap();
      await page.locator('#mobile-dialog .mobile-tab-row button', { hasText: 'notes.md' }).tap();
      await page.getByRole('button', { name: 'Inbox', exact: true }).tap();
      await page.locator('#mobile-nav').getByRole('button', { name: 'Back', exact: true }).tap();
      assert.equal(await page.locator('#document').isVisible(), true);
      assert.equal(await page.evaluate(() => window.YHWH.active().file.path), '/notes.md');
      await page.evaluate(() => window.YHWH.run('settings'));
      await page.locator('#settings-form input[name=font_size]').fill('21');
      await page.locator('#settings-form button[type=submit]').tap();
      await page.waitForFunction(() => !document.querySelector('#dialog').open);
      assert.equal(await page.evaluate(() => window.YHWH.active().config.values.font_size), '21');
      await page.evaluate(() => window.YHWH.showVerse());
      await page.waitForSelector('.verse-selection .verse-heading');
      assert.match(await page.locator('.verse-selection .verse-heading').textContent(), /Genesis/);
      await page.screenshot({ path: path.join(artifacts, `${device.name}-verses.png`) });
      await page.evaluate(() => document.querySelector('#dialog').close());
      // A changed file must not be overwritten, then reload must recover the
      // persisted note and settings from the actual IndexedDB filesystem.
      await page.evaluate(async () => {
        const app = window.YHWH, file = app.active().file;
        await window.yhwh.call('file:save', file.path, 'External edit', null, true);
        try { await window.yhwh.call('file:save', file.path, 'Stale edit', file.modified); throw new Error('Conflict was not detected'); }
        catch (error) { if (!/changed/.test(error.message)) throw error; }
        await window.yhwh.call('file:save', file.path, file.content, null, true);
      });
      await page.reload(); await page.waitForFunction(() => window.YHWH?.commands.has('mobile-tabs'));
      assert.equal(await page.evaluate(() => window.YHWH.active().config.values.font_size), '21');
      await page.evaluate(() => window.YHWH.openFile('/notes.md'));
      assert.match(await page.evaluate(() => window.YHWH.getEditor().state.doc.toString()), /Saved from a phone/);
      // Recovery keeps the original on-disk content intact.
      await page.evaluate(() => {
        window.YHWH.active().config.values.autosave = 'false';
        const editor = window.YHWH.getEditor(); editor.dispatch({ changes: { from: editor.state.doc.length, insert: 'Unsaved recovery draft' } });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('yhwh:mobile:drafts-v2') || '[]').length === 1);
      await page.reload(); await page.waitForSelector('#mobile-dialog[open]');
      await page.locator('#mobile-dialog button', { hasText: 'Recover /notes.md' }).tap();
      await page.waitForFunction(() => window.YHWH?.active().editor?.state.doc.toString().includes('Unsaved recovery draft'));
      assert.equal(await page.evaluate(() => window.YHWH.active().dirty), true);
      assert.doesNotMatch(await page.evaluate(async () => (await window.yhwh.call('file:read', '/notes.md')).content), /Unsaved recovery draft/);
      // Save the recovered test buffer before reloading during the Inbox checks.
      await page.evaluate(() => window.YHWH.run('save'));
      await page.evaluate(() => {
        window.openedMailLinks = [];
        window.open = url => { window.openedMailLinks.push(url); };
      });
      await require('../../test/mail-preview.cjs')(page, () => page.evaluate(() => window.openedMailLinks));
      await require('../../test/startup-inbox.cjs')(page, Object.fromEntries(['night', 'keyboard', 'settings', 'yahoo'].map(name => [name, path.join(artifacts, `${device.name}-startup-${name}.png`)])));
      const improvements = require('../../test/interface-improvements-2.cjs');
      const deviceArtifacts = path.join(artifacts, device.name); await fs.mkdir(deviceArtifacts, { recursive: true });
      await page.evaluate(async () => { await window.yhwh.call('file:create', '/table.csv'); await window.yhwh.call('file:save', '/table.csv', 'Name,Value\nAbe,42\n', null); });
      const activeDocument = await page.evaluate(() => window.YHWH.active().file?.path);
      const attachmentDownload = page.waitForEvent('download');
      await page.evaluate(() => window.YHWH.openFile('/table.csv'));
      const downloaded = await attachmentDownload; assert.equal(downloaded.suggestedFilename(), 'table.csv');
      assert.equal(await page.evaluate(() => window.YHWH.active().file?.path), activeDocument);
      const pdfChooser = page.waitForEvent('filechooser');
      await page.evaluate(() => window.YHWH.run('mobile-import'));
      const media = require('../../test/viewer-fixtures.cjs')();
      await (await pdfChooser).setFiles([
        { name: 'preview.svg', mimeType: 'image/svg+xml', buffer: media['preview.svg'] },
        { name: 'preview.webm', mimeType: 'video/webm', buffer: media['preview.webm'] },
        { name: 'scroll.pdf', mimeType: 'application/pdf', buffer: media['scroll.pdf'] },
      ]);
      await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Imported 3'));
      await page.evaluate(() => window.YHWH.openFile('/preview.svg'));
      await page.waitForFunction(() => document.querySelector('.viewer-image img')?.naturalWidth === 20);
      await page.evaluate(() => window.YHWH.openFile('/preview.webm'));
      await page.waitForFunction(() => document.querySelector('.viewer-video video')?.readyState >= 1);
      const player = page.locator('.viewer-video:visible');
      assert.equal(await page.locator('#title-row').isVisible(), false);
      await player.getByRole('button', { name: 'Mute', exact: true }).tap();
      assert.equal(await player.locator('video').evaluate(video => video.muted), true);
      await player.getByRole('slider', { name: 'Seek', exact: true }).fill('0.2');
      assert.ok(await player.locator('video').evaluate(video => video.currentTime > 0));
      await player.getByRole('button', { name: 'Play', exact: true }).tap();
      await page.waitForFunction(() => {
        const video = document.querySelector('.viewer-video video');
        return video && (!video.paused || video.ended);
      });
      await page.evaluate(() => window.YHWH.openFile('/scroll.pdf'));
      assert.equal(await page.evaluate(() => window.YHWH.active().config.values.pdf_open), 'preview');
      await improvements.pdf({ page, artifacts: deviceArtifacts });
      try { await improvements.moves({ page, directory: '/', artifacts: deviceArtifacts, touch: true }); }
      catch (error) {
        console.error('Move UI state:', await page.evaluate(async () => {
          const files = [];
          async function walk(directory) {
            for (const file of await window.yhwh.call('directory:list', window.YHWH.active().id, directory)) { files.push(file.path); if (file.directory) await walk(file.path); }
          }
          await walk('/');
          return { files, toast: document.querySelector('#toast').textContent, tabs: window.YHWH.tabs.map(tab => ({ cwd: tab.cwd, file: tab.file?.path })) };
        }));
        await page.screenshot({ path: path.join(deviceArtifacts, 'failure.png') }); throw error;
      }
      await page.evaluate(() => window.YHWH.run('settings'));
      const settingsDialog = page.locator('#dialog');
      await settingsDialog.locator('[data-category=terminal]').tap();
      await settingsDialog.getByText(/host startup files require a Unix host/).waitFor();
      assert.equal(await settingsDialog.locator('[data-shell-field=paths]').count(), 0);
      await settingsDialog.locator('[data-category=initial]').tap();
      const lesson = settingsDialog.locator('.unix-lesson').filter({ hasText: 'Terminal, shell, command' });
      await lesson.locator('summary').tap();
      await lesson.getByRole('button', { name: 'Try in Initial' }).tap();
      const practice = page.locator('#initial-dialog[open] [data-search]');
      assert.equal(await practice.inputValue(), 'pwd');
      await practice.press('Enter');
      await page.locator('#initial-dialog .initial-output', { hasText: '/' }).waitFor();
      await practice.fill('');
      await page.locator('#initial-dialog [data-close]').tap();
      await require('../../test/initial-ui.cjs')(page, deviceArtifacts);
      await page.evaluate(() => window.YHWH.run('settings'));
      await settingsDialog.locator('[data-category=eternal]').click();
      await settingsDialog.getByRole('button', { name: 'Open Eternal', exact: true }).click();
      const help = page.locator('[data-panel=yhwh-chat]');
      const composer = help.getByRole('textbox', { name: 'Message YHWH' });
      await composer.press('Shift+Slash');
      assert.equal(await composer.inputValue(), '?');
      await composer.press('Control+Shift+Slash');
      const shellDialog = page.locator('#dialog');
      await shellDialog.getByRole('heading', { name: 'Keyboard shortcuts' }).waitFor();
      await shellDialog.getByRole('button', { name: 'Close dialog' }).tap();
      assert.equal(await composer.inputValue(), '?');
      await help.getByRole('button', { name: /Commands/ }).tap();
      await shellDialog.getByRole('button', { name: /\/place/ }).tap();
      await shellDialog.getByRole('heading', { name: 'Add place' }).waitFor();
      await shellDialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
      await composer.fill('Where am I');
      await composer.press('Shift+Slash');
      assert.equal(await composer.inputValue(), 'Where am I?');
      await help.getByRole('button', { name: 'Send', exact: true }).click();
      await help.getByRole('log').getByText(/You’re in \/, Abe/).waitFor();
      await help.getByRole('button', { name: 'Close conversation' }).click();
      await require('../../test/levels-ui.cjs')(page, path.join(deviceArtifacts, 'yue.png'));
      await page.reload(); await page.waitForFunction(() => window.YHWH?.commands.has('mobile-tabs'));
      assert.equal(await page.locator('body').getAttribute('data-level'), 'yue');
      await page.evaluate(() => window.YHWH.run('eternal'));
      await help.getByRole('button', { name: 'History', exact: true }).click();
      await help.getByRole('navigation', { name: 'Chat history' }).getByRole('button', { name: 'Where am I?' }).click();
      await help.getByRole('log').getByText(/You’re in \/, Abe/).waitFor();
      await help.getByRole('button', { name: /New conversation/ }).click();
      await help.getByRole('log').getByText(/^Josh\. Ask where you are/).waitFor();
      await help.getByRole('textbox', { name: 'Message YHWH' }).fill('Do you remember Jericho?');
      await help.getByRole('button', { name: 'Send', exact: true }).click();
      await help.getByRole('log').getByText(/Josh, remember Jericho\?/).waitFor();
      await help.getByRole('button', { name: 'Close conversation' }).click();
      await page.evaluate(() => window.YHWH.run('settings'));
      await page.locator('[data-category=files]').tap();
      await page.locator('[name=default_directory]').fill('/Empty folder');
      await page.locator('[data-category=keys]').tap();
      await page.locator('[name=panel_resize_pixels]').fill('15');
      await page.getByRole('button', { name: 'Save settings' }).tap();
      await page.locator('#dialog').waitFor({ state: 'hidden' });
      await page.reload(); await page.waitForFunction(() => window.YHWH?.commands.has('mobile-tabs'));
      assert.equal(await page.evaluate(() => window.YHWH.active().cwd), '/Empty folder');
      await page.keyboard.press('Alt+h');
      const drawer = page.locator('#navigation-area');
      await drawer.waitFor();
      const drawerWidth = (await drawer.boundingBox()).width;
      await page.keyboard.press('Alt+Shift+h');
      assert.equal(Math.round((await drawer.boundingBox()).width - drawerWidth), -15);
      await page.keyboard.press('Alt+Shift+l');
      assert.ok(Math.abs((await drawer.boundingBox()).width - drawerWidth) < 0.5);
      await page.evaluate(() => window.YHWH.run('toggle-files')); await drawer.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      await page.addInitScript(() => { window.openedMerchLinks = []; window.open = url => { window.openedMerchLinks.push(url); }; });
      await page.reload(); await page.waitForFunction(() => window.YHWH?.commands.has('mobile-tabs'));
      await require('../../test/merch-ui.cjs')(page, {
        opened: () => page.evaluate(() => window.openedMerchLinks),
        screenshot: path.join(artifacts, `${device.name}-merch-setup.png`),
      });
      await require('../../test/house-ui.cjs')(page, {
        opened: () => page.evaluate(() => window.openedMerchLinks),
        screenshot: path.join(artifacts, `${device.name}-house-setup.png`),
      });
      await require('../../test/file-tools-ui.cjs')(page, { mobile: true, screenshot: path.join(artifacts, `${device.name}-sed-preview.png`) });
      assert.deepEqual(errors, []);
      await context.close(); console.log(`Passed ${device.name}: import, editor, tabs, settings, verses, persistence, recovery, touch file moves, PDF, all five YHWH levels, merch, and house setup.`);
    }
  } finally { await browser?.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
