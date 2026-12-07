const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function main() {
  if (process.platform === 'win32') return;
  const entry = path.resolve(__dirname, process.env.YHWH_TEST_INTERFACE === 'three' ? '../../yhwh-three' : '..');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-window-close-'));
  const prompts = path.join(temp, 'prompts.jsonl');
  const config = path.join(temp, 'config');
  const bash = execFileSync('which', ['bash'], { encoding: 'utf8' }).trim();
  const env = {
    ...process.env,
    HOME: temp,
    YHWH_CONFIG_HOME: config,
    YHWH_USER_PREFIX: config,
    YHWH_SYSTEM_CONFIG: path.join(temp, 'system'),
    YHWH_DATA_DIR: path.join(temp, 'profile'),
    YHWH_THREE_DATA_DIR: path.join(temp, 'profile'),
    YHWH_NO_SHELL_RC: '1',
    YHWH_NODE: process.execPath,
    YHWH_SHELL: bash,
    SHELL: bash,
    HISTFILE: '/dev/null',
  };
  for (const key of [
    'BINNAMON_SESSION', 'QDE_MINIMAL', 'YHWH_BINNAMON_BRIDGE_DIR',
    'YHWH_NATIVE_TERMINAL_DIR', 'YHWH_INTERFACE', 'ELECTRON_RUN_AS_NODE',
  ]) delete env[key];

  let app, page;
  const run = command => page.evaluate(command => window.YHWH.run(command), command);
  const terminal = command => page.evaluate(command => {
    window.YHWH.active().terminal.input(command, true);
  }, command);
  const waitForOutput = line => page.waitForFunction(line => {
    const buffer = window.YHWH.active().terminal?.buffer.active;
    if (!buffer) return false;
    for (let index = 0; index < buffer.length; index++) {
      if (buffer.getLine(index)?.translateToString(true) === line) return true;
    }
    return false;
  }, line);
  const quitPrompts = async () => (await fs.readFile(prompts, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  async function terminalPrompt(command, output) {
    await page.evaluate(({ command, output }) => {
      const { terminal, terminalId } = window.YHWH.active();
      window.quitTestPrompt = false;
      let tail = '';
      const stop = window.yhwh.on('terminal', event => {
        if (event.id !== terminalId) return;
        if (event.type === 'data') tail = (tail + event.data).slice(-2048);
        if (event.type === 'prompt' && tail.split(/\r?\n/).includes(output)) {
          stop();
          window.quitTestPrompt = true;
        }
      });
      terminal.input(command, true);
    }, { command, output });
    await page.waitForFunction(() => window.quitTestPrompt);
  }

  async function launch(response) {
    app = await electron.launch({
      executablePath: require('../../lib/electron.cjs')(),
      args: [entry, '--disable-gpu', '--cwd', temp],
      env,
    });
    page = await app.firstWindow();
    await page.waitForFunction(() => window.YHWH?.active());
    await app.evaluate(({ BrowserWindow, dialog }, { prompts, response }) => {
      const fs = process.getBuiltinModule('node:fs');
      const window = BrowserWindow.getAllWindows()[0];
      globalThis.windowCalls = [];
      for (const method of ['minimize', 'show', 'focus']) {
        const original = window[method].bind(window);
        window[method] = () => {
          globalThis.windowCalls.push(method);
          return original();
        };
      }
      dialog.showMessageBox = async (...args) => {
        const { buttons, defaultId, cancelId } = args.at(-1);
        fs.appendFileSync(prompts, JSON.stringify({ buttons, defaultId, cancelId }) + '\n');
        return { response };
      };
    }, { prompts, response });
    await run('focus-terminal');
    await page.waitForFunction(() => Boolean(window.YHWH.active().terminalId));
  }

  async function expectExit(requestQuit, reason) {
    const exited = once(app.process(), 'exit', { signal: AbortSignal.timeout(10000) });
    const requested = requestQuit().catch(error => {
      if (!/closed|destroyed/i.test(error.message)) throw error;
    });
    const [[code]] = await Promise.all([exited, requested]).catch(async error => {
      error.message += ` (${reason}, prompts: ${(await quitPrompts()).length})`;
      throw error;
    });
    assert.equal(code, 0);
    app = null;
  }

  try {
    await fs.writeFile(prompts, '');
    await launch(0);
    const terminalId = await page.evaluate(() => window.YHWH.active().terminalId);
    await terminalPrompt("sleep 90 & job=$!; marker=preserved; printf 'BACKGROUND_%s\\n' WORK\r", 'BACKGROUND_WORK');

    await run('new-tab');
    await page.waitForFunction(() => window.YHWH.tabs.length === 2);
    const currentTab = await page.evaluate(() => window.YHWH.active().id);
    // This goes through the Electron close event even when Xvfb has no window manager.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    assert.equal(await app.evaluate(() => globalThis.windowCalls.filter(method => method === 'minimize').length), 1);
    assert.deepEqual(await quitPrompts(), []);
    await app.evaluate(({ app }, cwd) => {
      globalThis.windowCalls.length = 0;
      app.emit('second-instance', {}, ['yhwh', '--cwd', cwd], cwd);
    }, temp);
    await page.waitForFunction(() => window.YHWH.tabs.length === 3);
    const restoredWindowCalls = await app.evaluate(() => globalThis.windowCalls);
    assert.ok(restoredWindowCalls.includes('show') && restoredWindowCalls.includes('focus'));
    assert.equal(await page.evaluate(() => window.YHWH.tabs[1].id), currentTab);

    // The busy terminal lives in an inactive workspace tab.
    await run('quit');
    assert.deepEqual(await quitPrompts(), [{ buttons: ['Cancel', 'Quit YHWH'], defaultId: 0, cancelId: 0 }]);
    await run('tab-1');
    assert.equal(await page.evaluate(() => window.YHWH.active().terminalId), terminalId);
    await terminalPrompt("kill \"$job\"; wait \"$job\"; printf 'SAME_%s\\n' \"$marker\"\r", 'SAME_preserved');
    await expectExit(() => run('quit'), 'idle palette quit');
    assert.equal((await quitPrompts()).length, 1, 'idle shells should exit without a prompt');

    await launch(1);
    await terminal("bash -c 'printf \"FOREGROUND_%s\\n\" WORK; exec sleep 90'\r");
    await waitForOutput('FOREGROUND_WORK');
    await expectExit(() => app.evaluate(({ app }) => app.quit()), 'confirmed native quit');
    assert.equal((await quitPrompts()).length, 2, 'native quit also confirms foreground work');
  } finally {
    // Test profiles and their processes are isolated, including after a failed assertion.
    if (app && app.process().exitCode === null && app.process().signalCode === null) {
      const child = app.process();
      const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) });
      child.kill('SIGKILL');
      await exited;
    }
    await fs.rm(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
