const fs = require('node:fs/promises');
const { readFileSync, rmSync, watch } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { parseArgs } = require('node:util');
const sessions = require('./tab-sessions.cjs');
const internals = new Map([['getat', 'get'], ['setat', 'set'], ['@-get', 'get'], ['@-set', 'set']]);
const read = filename => fs.readFile(filename, 'utf8');

async function readShell(filename) {
  if (!filename || !path.isAbsolute(filename) || path.basename(filename) !== '@') return [];
  const state = await read(path.join(path.dirname(filename), 'shell')).catch(() => '');
  return state ? state.split('\0') : [];
}

async function write(filename, anchor) {
  const temporary = path.join(path.dirname(filename), randomUUID());
  try {
    await fs.writeFile(temporary, anchor, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, filename);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function create(anchor, changed) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-tab-'));
  const filename = path.join(directory, '@');
  try {
    await write(filename, anchor);
    const watcher = watch(directory, (_event, name) => {
      if (name && name !== '@') return;
      let current;
      try { current = readFileSync(filename, 'utf8'); } catch { return; }
      if (current === anchor) return;
      anchor = current;
      changed(anchor);
    });
    watcher.on('error', () => watcher.close());
    return { filename, close() { watcher.close(); rmSync(directory, { recursive: true, force: true }); } };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

const numeric = value => /^\d+$/.test(value ?? '');
const validAnchor = filename => filename && path.isAbsolute(filename) && path.basename(filename) === '@';

function targetTabs(windows, windowNumber, tabNumber, all) {
  const invokingAnchor = process.env.YHWH_TAB_ANCHOR;
  if (all) return windows.flatMap(window => window.tabs);
  const window = windowNumber === undefined
    ? windows.find(item => item.tabs.some(tab => tab.anchor === invokingAnchor)) || windows.at(-1)
    : windows[Number(windowNumber) - 1];
  if (windowNumber !== undefined && !window) throw new Error(`No YHWH window ${windowNumber}. Run 'yhwh ps' to list open tabs.`);
  const tab = tabNumber === undefined
    ? window?.tabs.find(item => windowNumber === undefined && item.anchor === invokingAnchor) ||
      window?.tabs.find(item => item.id === window.active) || window?.tabs[0]
    : window?.tabs.find((item, index) => sessions.tabPosition(item, index) === Number(tabNumber));
  if (tabNumber !== undefined && !tab) throw new Error(`No tab ${tabNumber} in window ${windowNumber}. Run 'yhwh ps' to list open tabs.`);
  return tab ? [tab] : [];
}

async function readAnchor(filename) {
  if (!validAnchor(filename)) throw new Error("No YHWH tab is available. Run 'yhwh ps' to list open tabs.");
  try { return await read(filename); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('That YHWH tab has closed.'); throw error; }
}

async function validateTarget(tab, directory) {
  let physical = directory;
  if (tab.root) {
    const relative = path.relative(tab.root, directory);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      throw new Error(`Choose a directory inside the guest at ${tab.root}.`);
    physical = await require('./universes.cjs').guestPath(tab.root, relative);
  }
  if (!(await fs.stat(physical).catch(() => null))?.isDirectory())
    throw new Error(`Choose an existing directory for @. ${directory}`);
}

async function cli(action, args, internal = false) {
  const set = action === 'set';
  const usage = internal
    ? `Usage: yhwh internals ${set ? 'setat [DIRECTORY]' : 'getat'} (from a YHWH tab shell)`
    : set
      ? 'Usage: yhwh set at [DIRECTORY]\n       yhwh set at WINDOW [TAB [DIRECTORY]]\n       yhwh set at -a|--all [DIRECTORY]'
      : 'Usage: yhwh get at [WINDOW [TAB]]';
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, tokens: true, options: {
      help: { type: 'boolean', short: 'h' },
      ...(set && !internal ? { all: { type: 'boolean', short: 'a' } } : {}),
    } });
  } catch { throw new Error(usage); }
  if (parsed.values.help) { console.log(usage); return; }
  const positions = parsed.tokens.filter(token => token.kind === 'positional');
  const delimiter = parsed.tokens.find(token => token.kind === 'option-terminator')?.index ?? Infinity;
  const selector = token => token && token.index < delimiter && numeric(token.value);
  let windowNumber, tabNumber;
  if (!internal && !parsed.values.all && selector(positions[0])) {
    windowNumber = positions.shift().value;
    if (selector(positions[0])) tabNumber = positions.shift().value;
  }
  if (positions.length > Number(set) || positions[0]?.value === '') throw new Error(usage);
  const filename = process.env.YHWH_TAB_ANCHOR;
  const all = Boolean(parsed.values.all);
  const windows = internal ? [] : await sessions.windows();
  const tabs = internal || (!all && windowNumber === undefined && validAnchor(filename))
    ? [windows.flatMap(window => window.tabs).find(tab => tab.anchor === filename) || { anchor: filename }]
    : targetTabs(windows, windowNumber, tabNumber, all);
  if (!tabs.length) throw new Error("No YHWH tabs are open. Run 'yhwh ps' to list open tabs.");
  const previous = await Promise.all(tabs.map(tab => readAnchor(tab.anchor)));
  if (!set) { console.log(previous[0]); return; }
  const directory = path.resolve(positions[0]?.value ?? '.');
  await Promise.all(tabs.map(tab => validateTarget(tab, directory)));
  const results = await Promise.allSettled(tabs.map(tab => write(tab.anchor, directory)));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new Error(`Updated @ in ${tabs.length - failures.length} of ${tabs.length} tabs. ${failures[0].reason.message}`);
}

async function list(args) {
  const usage = 'Usage: yhwh ps\nList open windows and tabs with their anchors and working directories.';
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) { console.log(usage); return; }
  if (args.length) throw new Error(usage);
  const cell = value => JSON.stringify(value).slice(1, -1).replace(/[\x7f-\x9f]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const windows = await sessions.windows();
  const rows = await Promise.all(windows.flatMap((window, i) => window.tabs.map(async (tab, j) => {
    try { return [i + 1, sessions.tabPosition(tab, j), cell(await read(tab.anchor)), cell(tab.cwd)].join('\t'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  })));
  console.log(['window\ttab\t@\tcwd', ...rows.filter(Boolean)].join('\n'));
}

module.exports = { internals, create, read, readShell, write, cli, list };
