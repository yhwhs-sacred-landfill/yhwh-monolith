const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function waitForJSON(filename, predicate = Boolean) {
  for (let i = 0; i < 100; i++) {
    try {
      const value = JSON.parse(await fs.readFile(filename, 'utf8'));
      if (predicate(value)) return value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(50);
  }
  assert.fail(`Timed out waiting for ${path.basename(filename)}`);
}

async function main() {
  if (process.platform !== 'linux') return;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-desktop-tabs-'));
  const bridge = path.join(temp, 'bridge');
  const windowsFile = path.join(bridge, 'windows.json');
  const actionsFile = path.join(bridge, 'actions.json');
  const layoutFile = path.join(bridge, 'layout.json');
  const windows = [{ id: 'mpv', title: 'mpv' }, { id: 'vlc', title: 'VLC' }];
  async function publish(state) {
    await fs.writeFile(`${windowsFile}.tmp`, JSON.stringify({ active: null, windows, ...state }));
    await fs.rename(`${windowsFile}.tmp`, windowsFile);
  }
  async function nextAction() {
    const action = await waitForJSON(actionsFile);
    await fs.unlink(actionsFile);
    return action;
  }
  let app;
  try {
    await fs.mkdir(bridge);
    await publish({});
    const env = {
      ...process.env, HOME: temp, YHWH_CONFIG_HOME: path.join(temp, 'config'),
      YHWH_SYSTEM_CONFIG: path.join(temp, 'system'), YHWH_DATA_DIR: path.join(temp, 'profile'),
      YHWH_BINNAMON_BRIDGE_DIR: bridge, YHWH_NO_SHELL_RC: '1',
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.YHWH_NATIVE_TERMINAL_DIR;
    app = await electron.launch({ executablePath: require('../../lib/electron.cjs')(),
      args: [path.resolve(__dirname, '..'), '--disable-gpu', '--cwd', temp], env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.YHWH?.active());
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await window.YHWH.newTab();
      await window.YHWH.run('expand-files');
    });
    const mpv = page.locator('.binnamon-tabs [role="tab"]', { hasText: 'mpv' });
    await mpv.waitFor();
    assert.equal(await page.locator('#focus-area').isHidden(), true);
    await waitForJSON(layoutFile, layout => layout.width > 0 && layout.tabKeySerial === 0);
    await page.keyboard.press('Control+6');
    assert.deepEqual(await nextAction(), { action: 'activate', id: 'mpv' });

    await publish({ active: 'mpv', tabKeys: [{ serial: 1, combo: 'alt/7' }, { serial: 2, combo: 'ctrl/9' }] });
    await waitForJSON(layoutFile, layout => layout.tabKeySerial === 2);
    assert.deepEqual(await nextAction(), { action: 'activate', id: 'vlc' });
    await publish({ active: 'vlc', tabKeys: [{ serial: 2, combo: 'ctrl/9' }, { serial: 3, combo: 'alt/2' }] });
    await page.waitForFunction(() => window.YHWH.active() === window.YHWH.tabs[1]);
    assert.equal((await nextAction()).action, 'home');

    await publish({ desktop: true, tabKeys: [{ serial: 4, combo: 'ctrl/6' }, { serial: 5, combo: 'alt/7' }] });
    await waitForJSON(layoutFile, layout => layout.tabKeySerial === 5);
    assert.deepEqual(await nextAction(), { action: 'activate', id: 'mpv' });
    console.log('✓ numbered shortcuts select native and internal tabs in Binnamon strip order');
  } finally {
    if (app) await app.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
