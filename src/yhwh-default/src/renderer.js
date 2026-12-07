import { text as interfaceText } from '../../lib/text.cjs';
import interfaceCopy from '../../../etc/default/text-renderer.json';
const ui = interfaceText(interfaceCopy);
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { loadTerminalImages } from './terminal-images.js';
import { cursorCharLeft, cursorCharRight, cursorLineDown, cursorLineUp } from '@codemirror/commands';
import '@xterm/xterm/css/xterm.css';
import { createEditor, loadEditorLanguage, setLanguage, setEditorMode, formatText, renderDictionary, renderMarkdown, applyDocumentStyle, highlightMarkdownBlocks, sectionTarget } from './editor.js';
import { languages, languageID, languageLabel, fileExtension } from '../../lib/editor-language.mjs';
import { linkAt } from './live-markdown.js';
import { resolveLocalLink } from '../../lib/wiki-link.mjs';
import { createVerseUI } from './verses.js';
import { createCircus } from './circus.js';
import verseCopy from '../../../etc/default/text-verses.json';
const verseText = interfaceText(verseCopy);
import { canonical, fromEvent, keyLabel } from '../../lib/key-names.cjs';
import panelKeys from '../../../etc/default/panel-keys.json';
import workspaceSettings from '../../../etc/default/workspace-settings.json';
import { mountTerminalSettings } from '../../lib/terminal-settings-view.mjs';
import { mountUnixBasics } from '../../lib/unix-basics.mjs';
import { bindingFor as workspaceBinding, commandFor, directions, effectiveKeys, isTabCommand, isWorkspaceNavigation, withinDirection } from '../../lib/workspace-keys.cjs';
import { insertMarkdownLink } from '../../lib/markdown-edits.mjs';
import { mountHotkeys } from './hotkeys.js';
import { menuKeys, showRecentShortcuts, showShortcutGuide, showSlashCommands } from './shell-controls.js';
import { runVideoAction, videoActionForKey, videoActions } from '../../lib/video-keys.cjs';
import { eternalSession } from '../../lib/eternal-mode.cjs';
import { mountGuide } from '../../lib/nsh.cjs';
import dictionaryHelp from '../../../etc/dictionary.md';
import '../../lib/nsh.css';
import { mountViewer } from './viewers.js';
import { imageName } from '../../lib/file-type.cjs';
import { registerWheelZoom } from './wheel-zoom.js';
import { installFileDrag } from './file-drag.js';
import { installTabDrag, tabDestination } from './tab-drag.js';
import { fileIcons } from './file-icons.js';
import { namesUI } from './names.js';
import { applyRenames, checkRenames } from './sed-renames.mjs';
import { showWorkspaceDialog } from './preview-dialog.js';
import { mountChat } from './chat.js';
import { createMerch } from './merch.js';
import { createHouseSetup } from './house-setup.js';
import installNHS from '../plugins/new-human-school/main.js';
import '../../lib/nhs/view.css';
import { yhwhAddress } from '../../lib/mail-message.cjs';
import { installInitial } from './initial.js';
import { installLogos } from './logos.js';
import { randomUUID } from '../../lib/random-uuid.mjs';
import { watchMailActivity } from '../../lib/mail-activity.mjs';
import { levels, songs, modeSongPlaylist, stripe, welcomeHeading, levelAt, freeEnergy, freeMaximum, themeEnergy, unlockedLevels, editionState, nextUpgrade, unstealUpgrade, createLevelAsides, addressCopy } from '../../lib/levels.cjs';
import { mountSongPicker } from '../../lib/song-picker.mjs';
import { createModeSongPlayer } from './mode-song-player.js';
import { addGenesisTranslation } from '../../lib/genesis-inscription.mjs';
import { addWelcomeBackground, genesisBackgrounds } from '../../lib/welcome-background.mjs';
import { mountBinnamon } from './binnamon.js';
import { primarySender, inboxLetter, emailLetters, previewMail, attachmentsFor, addressLetter, citationFor, recordMailUse, nextUseLetter, recordUseDelivery } from '../../lib/inbox.cjs';
import mailAttachments from '../../lib/mode-mail-images.mjs';
import { createProfiles } from './profiles.js';
import { showGrep } from './grep-panel.js';
import { showSed } from './sed-panel.js';
import './file-tools.css';

const bridge = window.yhwh;
const interfaceZoomLevels = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const stripePaymentLinkPattern = /^https:\/\/buy\.stripe\.com\//;
let interfaceZoomIndex = interfaceZoomLevels.indexOf(1);
registerWheelZoom(window, direction => {
  const next = Math.max(0, Math.min(interfaceZoomLevels.length - 1, interfaceZoomIndex + direction));
  if (next === interfaceZoomIndex) return;
  interfaceZoomIndex = next;
  const factor = interfaceZoomLevels[next];
  if (bridge.setInterfaceZoom) bridge.setInterfaceZoom(factor);
  else document.documentElement.style.setProperty('--mobile-zoom', factor);
});
const $ = selector => document.querySelector(selector);
const languagePicker = $('#language-picker');
languagePicker.add(new Option('Plain Text', 'plain'));
for (const item of [...languages].sort((a, b) => a.name.localeCompare(b.name))) {
  languagePicker.add(new Option(item.name, languageID(item)));
}
languagePicker.onchange = async () => {
  const tab = active(), selection = languagePicker.value;
  if (!tab?.editor) return;
  try { await changeDocumentLanguage(tab, selection); }
  catch (error) { notice(error.message); if (tab === active()) updateEditorStatus(tab); }
};
for (const button of document.querySelectorAll('#files [data-file-icon]')) button.innerHTML = fileIcons[button.dataset.fileIcon];
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const call = (channel, ...args) => bridge.call(channel, ...args);
const profiles = createProfiles({ button: $('#profile-avatar'), call, currentRole: () => boot.profileRole || 'user', notice });
const verseUI = createVerseUI({ call, modal, notice });
const circusUI = createCircus(() => call('circus'));
const tabs = [], commands = new Map(), listeners = new Map(), focusViews = new Map();
const songPlayer = createModeSongPlayer($('#mode-song-player'), {
  send: (...args) => call('song:control', ...args),
  openVideo: async track => track.asset ? openSongVideo(track) : call('external', track.song),
  notice,
  setCommand(name, playing) {
    if (name) addCommand({ id: 'play-mode-song', name, run: songPlayer.toggle });
    else commands.delete('play-mode-song');
    if (playing) addCommand({ id: 'stop-mode-songs', name: 'Stop YHWH songs', run: songPlayer.stop });
    else commands.delete('stop-mode-songs');
  },
});
bridge.on('song:state', songPlayer.update);
let activeId, boot, words, toastTimer, clipboardFiles, pluginCleanup = [], pluginKey = '', pluginGeneration = 0;
const active = () => tabs.find(tab => tab.id === activeId);
const merch = createMerch({
  modal, escape, call, notice,
  on: (channel, listener) => bridge.on(channel, listener),
  settings: () => active()?.config.values || {},
  async saveSettings(key, value) {
    await call('settings:save', { [key]: value }, '/');
    await Promise.all(tabs.map(tab => refresh(tab)));
  },
});
const editionKey = 'yhwh:edition:v1';
let edition = readEdition();
function readEdition() {
  try { return editionState(JSON.parse(localStorage.getItem(editionKey))); }
  catch { return editionState(); }
}
function saveEdition(value) {
  localStorage.setItem(editionKey, JSON.stringify(value));
  edition = value;
}
let temporaryEnergy, energySave = Promise.resolve(), energyRevision = 0;
function eternalConfig(tab = active(), values = tab?.config.values) {
  return eternalSession({
    uid: boot?.uid, confined: boot?.samuel || tab?.samuel,
    agent: values?.backend_agent, permissions: values?.backend_permissions, reasoning: values?.backend_reasoning,
  });
}
const defaultEnergy = (config = active()?.config) => freeEnergy(config?.values || {}, eternalConfig(active(), config?.values).mode);
const currentEnergy = (config = active()?.config) => temporaryEnergy ?? edition.selected ?? defaultEnergy(config);
const inSamuelMode = (tab = active()) => eternalConfig(tab).mode === 'samuel';
const currentLevel = (tab = active()) => levelAt(currentEnergy(tab?.config), inSamuelMode(tab));
const backendLabel = agent => agent === 'codex' ? 'Codex' : agent === 'claude' ? 'Claude Code' : basename(agent);
const nextLevelAside = createLevelAsides();
const address = (value, nameIndex = 0) => addressCopy(value, currentLevel(), nameIndex);
const houseSetup = createHouseSetup({ modal, escape, call, address });
const closedTabs = [], shortcutHistory = [];
const keyModules = new Map();
const filesNavigationKeys = { 'alt/left': 'back', 'alt/right': 'forward', 'alt/up': 'parent' };
const externalLayouts = new Map();
const nativeTabs = new Map();
let stripOrder = [], sharedDesktopTabs = false;
let externalTab = null;

function paneLayoutState(showFiles, showTerminal, panelSizes = {}) {
  return {
    showFiles, showTerminal, panelSizes,
    filesExpanded: false, terminalExpanded: false, documentExpanded: false,
    get expanded() {
      if (this.documentExpanded) return 'document';
      if (this.showFiles && this.filesExpanded) return 'files';
      return this.showTerminal && this.terminalExpanded ? 'terminal' : '';
    },
    set expanded(pane) {
      this.filesExpanded = pane === 'files';
      this.terminalExpanded = pane === 'terminal';
      this.documentExpanded = pane === 'document';
    },
  };
}

function paneLayout(tab) {
  if (externalTab === null || tab !== active()) return tab;
  if (!externalLayouts.has(externalTab)) {
    externalLayouts.set(externalTab, paneLayoutState(tab.showFiles, false, { ...tab.panelSizes }));
  }
  return externalLayouts.get(externalTab);
}

function desktopAction(action) {
  if (externalTab !== null) sendDesktopAction({ action });
}

function sendDesktopAction(action) {
  if (!sharedDesktopTabs && action.ifNative) return;
  const detail = sharedDesktopTabs ? JSON.stringify(action) : action.action;
  $('#tabs').dispatchEvent(new CustomEvent('yhwh:desktop-action', { detail }));
}

function promote(path, name) {
  const index = path.indexOf(name);
  if (index !== -1) path.splice(index, 1);
  path.unshift(name);
}
const visible = element => element?.getClientRects().length > 0;
function panePath(tab, target) {
  if (!tab) return [];
  const view = tab.focusView;
  const center = view === 'document' ? $('#document') : view === 'inbox' ? $('#inbox-view')
    : view === 'chat' ? chatPanel?.element : view === tab.pluginView?.id ? tab.pluginView.element : null;
  const panes = [
    { name: view, root: externalTab === null ? center : null, context: view === 'document'
      ? (tab.viewer ? tab.file.viewer : tab.editor && tab.file?.mode !== 'reading' ? 'editor' : 'document')
      : view },
    { name: 'files', root: $('#files'), context: 'files' },
    { name: 'terminal', root: $('#terminal-panel'), context: 'terminal' },
  ].filter(pane => visible(pane.root));
  const origin = target && panes.find(pane => pane.root.contains(target));
  return [...new Set([origin, ...tab.focusPath.map(name => panes.find(pane => pane.name === name)), ...panes].filter(Boolean))];
}
const inlineVideo = target => target?.closest?.('.reading-view video, .workspace-focus-view video');
const focusedPane = (tab, target) => panePath(tab, target).find(pane => pane.root.contains(target));
function bindingFor(config, combo, context) {
  return workspaceBinding(config, combo, context, {
    markdown: active().file?.language === 'markdown', terminal: boot.capabilities?.terminal !== false,
    commandsOnly: boot.interface === 'mobile', terminalInput: context === 'terminal' && active().terminalMode !== 'initial',
  });
}
function navigationKey(event, context = 'document') {
  const binding = bindingFor(active().config, fromEvent(event), context);
  return withinDirection(binding?.command);
}
async function executeBinding(binding, tab, focus) {
  if (binding.kind === 'disabled') return;
  const mobile = boot.interface === 'mobile';
  const command = commandFor(binding, focus, { commandsOnly: mobile });
  if (command || (mobile && binding.kind === 'js')) return run(command || binding.command);
  const context = `cwd\t${tab.cwd}\nfile\t${tab.file?.path || ''}\n${[...tab.selected].map(path => `selected\t${path}\n`).join('')}`;
  const result = binding.kind === 'js' ? binding : await call('keys:run', tab.id, binding.combo, context, false, focus);
  if (result.kind === 'js') {
    if (!keyModules.has(result.source)) {
      if (keyModules.size >= 256) keyModules.clear();
      const url = URL.createObjectURL(new Blob([result.source], { type: 'text/javascript' }));
      keyModules.set(result.source, import(url).finally(() => URL.revokeObjectURL(url)));
    }
    const module = await keyModules.get(result.source);
    if (typeof module.default !== 'function') throw new Error('Key module needs export default api => …');
    await module.default({ ...pluginAPI(), run, refresh, active, newTab, openFile, keyContext: focus });
  } else if (result.kind === 'unsupported') throw new Error('This host imports .js modules. Make shell/Python files executable and include a shebang.');
  else if (result.stdout || result.stderr || result.code) modal(`Key command · ${binding.combo}`, `<pre class="key-output">${escape(result.stdout || '')}${escape(result.stderr || '')}${result.code ? `\nExit ${result.code}` : ''}</pre>`);
}
const basename = filename => filename.replace(/[/\\]+$/, '').split(/[/\\]/).at(-1) || filename;
function pathSuffix(filename, base) {
  const separators = boot.platform === 'win32' ? /^[/\\]+/ : /^\/+/;
  return filename.slice(base.length).replace(separators, '');
}
function pathSpelling(filename, tab) {
  const root = tab.worldRoot || tab.systemRoot;
  if (filename === root) return '/';
  const spelling = homeRelativePath(filename, tab);
  if (spelling !== filename) return spelling;
  const folderRoot = tab.worldRoot;
  return folderRoot && withinPath(filename, folderRoot)
    ? '/' + pathSuffix(filename, folderRoot) : filename;
}
function homeRelativePath(filename, tab) {
  const home = homeDirectory(tab);
  if (withinPath(filename, home)) {
    const suffix = pathSuffix(filename, home);
    return suffix ? '~/' + suffix : '~';
  }
  return filename;
}
function displayPath(filename, tab = active()) {
  const spelling = pathSpelling(filename, tab);
  return spelling === filename ? clipPath(spelling) : spelling;
}
function clipPath(spelling) {
  if (spelling.length <= 30) return spelling;
  const leaf = boot.platform === 'win32' ? basename(spelling) : spelling.split('/').filter(Boolean).at(-1);
  const prefix = spelling.startsWith('~/') ? '~/' : '';
  return leaf && leaf !== spelling.slice(prefix.length) ? `${prefix}…/${leaf}` : spelling;
}
const promptPath = (filename, tab = active()) => clipPath(pathSpelling(filename, tab));
const join = (directory, name) => /^(?:[/\\]|[A-Z]:[/\\])/i.test(name) ? name : `${directory.replace(/[/\\]$/, '')}/${name}`;
const parent = filename => { const value = filename.replace(/[/\\][^/\\]+[/\\]?$/, '') || (boot.platform === 'win32' ? filename.slice(0, 3) : '/'); return /^[A-Z]:$/i.test(value) ? `${value}/` : value; };
const humanSize = size => size > 1048576 ? ui("mb", (size / 1048576).toFixed(1)) : size > 1024 ? ui("kb", Math.round(size / 1024)) : ui("b", size);
function emit(name, value) { for (const callback of listeners.get(name) || []) callback(value); }
function notice(message) { $('#toast').textContent = message; $('#toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 6000); }
function run(name) { const item = commands.get(name); if (item) return Promise.resolve().then(item.run).catch(error => notice(error.message)); }
function addCommand(item) { commands.set(item.id, item); return () => commands.delete(item.id); }
function editButton(key) { return ui("-", key, key); }
function word(key, tag = 'p', level = currentLevel()) {
  const nameIndex = key === 'aboutBody' ? 2 : key === 'landRegistry' ? 4 : 0;
  return `<${tag}><span class="character-copy">${escape(addressCopy(words[key], level, nameIndex))}</span> ${editButton(key)}</${tag}>`;
}

function modal(title, content, setup) {
  const dialog = $('#dialog');
  if (dialog.open) dialog.close();
  dialog.innerHTML = ui("--2", escape(title), content);
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  showWorkspaceDialog(dialog);
  setup?.(dialog);
  return dialog;
}
function promptText(title, label, initial = '') {
  return new Promise(resolve => {
    const dialog = modal(title, ui("cancel-save", escape(label), escape(initial)));
    let result = null;
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = event => { event.preventDefault(); result = dialog.querySelector('input').value; dialog.close(); };
    dialog.addEventListener('close', () => resolve(result), { once: true });
    const input = dialog.querySelector('input'); input.focus(); input.select();
  });
}
async function choose(title, message, options) {
  const previous = $('#dialog');
  if (previous.open) await new Promise(resolve => { previous.addEventListener('close', resolve, { once: true }); previous.close(); });
  return new Promise(resolve => {
    const dialog = modal(title, ui("template", escape(message), options.map((option, index) => `<button data-choice="${index}" class="${index === 0 ? 'primary' : ''}">${escape(option)}</button>`).join('')));
    const finish = result => { dialog.removeEventListener('close', closed); resolve(result); };
    const closed = () => { if (!dialog.open) finish(-1); };
    dialog.addEventListener('close', closed);
    for (const button of dialog.querySelectorAll('[data-choice]')) button.onclick = () => {
      dialog.close();
      finish(Number(button.dataset.choice));
    };
  });
}
async function editWords(key) {
  const dialog = modal(ui("edit-yhwh-text"), ui("saving-updates-yhwh-etc-default-words-json-in-th", escape(key), escape(words[key])));
  if (boot.interface === 'mobile') {
    dialog.querySelector('p').textContent = 'Save this wording on this device.';
    dialog.querySelector('.primary').textContent = 'Save on this device';
  }
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    try { words = await call('words:save', { [key]: dialog.querySelector('textarea').value }); dialog.close(); for (const tab of tabs) if (!tab.file) welcome(tab); pluginKey = ''; update(); notice(boot.interface === 'mobile' ? 'Saved on this device.' : ui("saved-to-yhwh-etc-default-words-json-")); }
    catch (error) { notice(error.message); }
  };
}

async function newTab(directory = active()?.cwd || boot.home) {
  const id = randomUUID();
  startingTerminals.add(id);
  let state;
  try { state = await call('focus:new', id, directory); }
  catch (error) { startingTerminals.delete(id); pendingTerminal.delete(id); throw error; }
  const tab = Object.assign(paneLayoutState(state.config.values.file_manager !== 'false', state.config.values.terminal === 'true'), {
    id, ...state, file: null, markdownEditMode: 'live', focusView: 'document', focusPath: [], focusRevision: 0,
    selected: new Set(), folders: new Map(), filesView: 'list', history: [state.cwd], historyIndex: 0,
  });
  tab.document = document.createElement('section'); tab.document.className = 'document-content'; tab.document.tabIndex = -1; tab.document.dataset.tab = id;
  $('#documents').append(tab.document);
  tab.terminalElement = document.createElement('div'); tab.terminalElement.className = 'terminal-instance'; tab.terminalElement.dataset.tab = id;
  $('#terminals').append(tab.terminalElement);
  tab.terminals = [];
  if (tab.worldName === 'folder') tab.showFiles = true;
  tab.terminalMode = 'terminal';
  if (boot.capabilities?.terminal !== false && !boot.nativeTerminal) createTerminal(tab, id);
  tabs.push(tab); welcome(tab); activate(id);
  if (tab.showTerminal && state.config.values.shell_first === 'true') focusTerminal(tab);
  for (const message of pendingTerminal.get(id) || []) terminalMessage(message);
  pendingTerminal.delete(id);
  startingTerminals.delete(id);
  emit('tab', tab); return tab;
}
function createTerminal(tab, id, container = tab.terminalElement, runtime) {
  const element = document.createElement('div'); element.className = 'terminal-session';
  container.append(element);
  const session = { id, element, cwd: runtime?.cwd || tab.cwd, container, runtime, atPromptStart: true };
  if (boot.nativeTerminal) {
    element.tabIndex = -1;
  } else {
    const appearance = boot.terminalAppearance;
    const terminal = new Terminal({
      cursorBlink: true, fontFamily: ui("-dejavu-sans-mono-monospace"), scrollback: 5000,
      ...appearance?.options,
      fontSize: terminalFontSize(tab.config),
      theme: { background: '#131317', foreground: '#d4d0da', cursor: '#b7a1ef', selectionBackground: '#5c447977', ...appearance?.theme },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    loadTerminalImages(terminal);
    Object.assign(session, { terminal, fit });
    terminal.onData(data => {
      if (runtime && !['\x1b[I', '\x1b[O', '\f'].includes(data)) session.atPromptStart = data === '\r';
      bridge.terminal('write', { id, data });
    });
  }
  if (!runtime) {
    tab.terminals.push(session);
    tab.terminalId = id; tab.terminal = session.terminal; tab.fit = session.fit;
  }
  return session;
}
async function newTerminal(tab = active()) {
  if (tab.terminals.length) return tab.terminals[0];
  if (tab.startingTerminal) return tab.startingTerminal;
  tab.startingTerminal = startTerminal(tab).finally(() => { tab.startingTerminal = null; });
  return tab.startingTerminal;
}
async function startTerminal(tab) {
  if (boot.capabilities?.terminal === false) throw new Error('Local Unix shells are available on desktop.');
  const id = randomUUID();
  startingTerminals.add(id);
  try {
    await call('terminal:open', tab.id, id);
    if (!tabs.includes(tab)) return;
    const session = createTerminal(tab, id);
    for (const message of pendingTerminal.get(id) || []) terminalMessage(message);
    return session;
  } finally {
    pendingTerminal.delete(id);
    startingTerminals.delete(id);
  }
}
function paneSession(tab) {
  return tab.terminalMode === 'eternal' ? tab.eternalSession : tab.terminals[0];
}
function renderTerminalPane(tab) {
  const mode = tab.terminalMode;
  $('#terminal-interface').value = mode;
  $('#terminals').hidden = mode !== 'terminal';
  $('#terminal-initial').hidden = mode !== 'initial';
  $('#terminal-eternal').hidden = mode !== 'eternal';
  $('#shell-state').hidden = mode === 'eternal';
  window.YHWH?.initial?.setDocked(mode === 'initial');
  const controls = $('.eternal-controls');
  controls.hidden = Boolean(tab.eternalSession && !tab.eternalSession.exited && !tab.eternalStart);
  controls.querySelector('button').hidden = Boolean(tab.eternalStart);
  $('#eternal-status').textContent = tab.eternalStart ? 'Opening Eternal…' : tab.eternalError || (tab.eternalSession?.exited ? 'Session ended.' : '');
  if (mode === 'eternal') {
    const runtime = tab.eternalSession?.runtime || eternalConfig(tab);
    const access = { yolo: 'YOLO', 'workspace-write': 'Sandbox · workspace write', 'read-only': 'Sandbox · read only' };
    $('#terminal-eternal').dataset.mode = runtime.mode;
    $('#eternal-mode').textContent = levels.find(level => level.id === runtime.mode).label;
    $('#eternal-agent').textContent = backendLabel(runtime.agent);
    $('#eternal-access').textContent = [access[runtime.permissions], runtime.uid !== null && `EUID ${runtime.uid}`].filter(Boolean).join(' · ');
  }
  const cwd = mode === 'eternal' ? tab.eternalSession?.cwd || tab.cwd : tab.cwd;
  $('#terminal-cwd').textContent = promptPath(cwd, tab);
  $('#terminal-cwd').title = cwd;
}
function setTerminalMode(mode, tab = active()) {
  tab.terminalMode = mode;
  if (tab === active()) renderTerminalPane(tab);
}
$('#terminal-interface').onchange = async event => {
  const tab = active(), mode = event.currentTarget.value, revision = tab.focusRevision;
  setTerminalMode(mode, tab);
  try {
    if (mode === 'initial') await window.YHWH.initial.open('dock');
    else if (mode === 'eternal' && !tab.eternalSession && !tab.eternalError) await openEternal(tab);
    else if (mode === 'terminal' && !tab.terminals.length) await newTerminal(tab);
    if (tab.terminalMode === mode && tab.focusRevision === revision) focusTerminal(tab);
  } catch (error) { notice(error.message); }
};
function openEternal(tab = active()) {
  if (tab.eternalSession && !tab.eternalSession.exited) return;
  if (!tab.eternalStart) {
    tab.eternalStart = startEternal(tab).finally(() => {
      tab.eternalStart = null;
      if (tab === active()) { renderTerminalPane(tab); fitTerminal(); }
    });
    if (tab === active()) renderTerminalPane(tab);
  }
  return tab.eternalStart;
}
addCommand({ id: 'eternal-start', name: 'Start a new Eternal session', inPalette: false, run: async () => {
  const tab = active();
  if (tab.terminalMode !== 'eternal') return;
  await openEternal(tab);
  if (tab.terminalMode === 'eternal') focusTerminal(tab);
} });
async function startEternal(tab) {
  const id = randomUUID();
  startingTerminals.add(id);
  tab.eternalError = null;
  try {
    const runtime = await call('eternal:open', tab.id, id);
    if (!tabs.includes(tab)) return;
    if (tab.eternalSession) {
      tab.eternalSession.terminal?.dispose();
      tab.eternalSession.container.remove();
    }
    const container = document.createElement('div');
    container.className = 'terminal-instance';
    container.hidden = tab !== active();
    $('#eternal-sessions').append(container);
    tab.eternalSession = createTerminal(tab, id, container, runtime);
    for (const message of pendingTerminal.get(id) || []) terminalMessage(message);
  } catch (error) {
    tab.eternalError = error.message.replace(/^Error invoking remote method 'eternal:open': Error: /, '');
  } finally {
    pendingTerminal.delete(id);
    startingTerminals.delete(id);
  }
}
function focusTerminal(tab = active()) {
  const revision = tab.focusRevision;
  requestAnimationFrame(() => {
    if (active() !== tab || tab.focusRevision !== revision || !visible($('#terminal-panel')) || document.querySelector('dialog[open]')) return;
    if (window.YHWH?.initial?.focusTerminal()) {
      if (!document.hasFocus()) desktopAction('focus-home');
      return;
    }
    fitTerminal();
    const session = paneSession(tab);
    if (session && !session.exited) {
      if (session.terminal) {
        session.terminal.focus();
        if (!document.hasFocus()) desktopAction('focus-home');
      }
      else {
        session.element.focus({ preventScroll: true });
        session.nativeFocus = ++nativeTerminalFocus;
        syncNativeTerminal();
      }
    }
    else if (tab.terminalMode === 'eternal') $('.eternal-controls button').focus();
  });
}
async function revealTerminal(tab = active(), layout = paneLayout(tab)) {
  const opening = tab.terminalMode === 'terminal' && !tab.terminals.length ? newTerminal(tab) : null;
  layout.showTerminal = true;
  if (tab === active() && layout === paneLayout(tab)) update();
  try { if (opening) await opening; }
  catch (error) {
    layout.showTerminal = false;
    if (tab === active() && layout === paneLayout(tab)) { update(); restoreFocus(tab); }
    throw error;
  }
  if (tab === active() && layout === paneLayout(tab) && layout.showTerminal) { fitTerminal(); focusTerminal(tab); }
}
async function closeTerminal(id = active()?.terminalId, exited = false) {
  const tab = tabs.find(item => item.terminals.some(session => session.id === id)); if (!tab) return;
  const index = tab.terminals.findIndex(item => item.id === id), session = tab.terminals[index];
  if (!exited) await call('terminal:close', tab.id, id);
  const restore = active() === tab && panePath(tab, document.activeElement)[0]?.name === 'terminal';
  session.terminal?.dispose(); session.element.remove(); tab.terminals.splice(index, 1);
  tab.terminalId = null; tab.terminal = null; tab.fit = null;
  if (tab.terminalMode !== 'terminal') return;
  const layout = paneLayout(tab);
  layout.showTerminal = layout.terminalExpanded = false;
  if (active() === tab) { update(); if (restore) restoreFocus(tab); }
}
function levelLabel(level) {
  return level.id === 'dawkins' ? level.label : `YHWH level ${level.label}${level.edition ? ` · ${level.edition}` : ''}`;
}
function levelPoem(text) {
  return text ? `<pre class="level-poem" dir="ltr" tabindex="0"><code>${escape(text)}</code></pre>` : '';
}
function welcome(tab, level = currentLevel(tab)) {
  if (tab.initialView) return;
  if (tab.welcomeLevel !== level.id) tab.welcomeAside = nextLevelAside(level);
  tab.welcomeLevel = level.id;
  const [subtext, ...lines] = [level.welcome, ...(level.lines || [])].filter(Boolean);
  const intro = level.id === 'genesis' ? word('welcomeTitle', 'p', level) : `<p>${escape(subtext)}</p>`;
  const greeting = ['genesis', 'yue'].includes(level.id) ? word('welcomeBody', 'p', level) : '';
  const aside = tab.welcomeAside ? `<p class="level-aside">${escape(tab.welcomeAside)}</p>` : '';
  const copy = lines.map(line => `<p>${escape(line)}</p>`).join('');
  const link = level.welcomeLink;
  const welcomeLink = link ? `<p><a class="welcome-link" href="${escape(link.url)}">${escape(link.label)}</a></p>` : '';
  const closingQuote = level.closingQuote ? `<p class="closing-quote">${escape(level.closingQuote)}</p>` : '';
  tab.welcomeGenesisBackground = tab.config.values.genesis_background;
  tab.document.innerHTML = ui('welcome-screen', escape(welcomeHeading), intro,
    `<div class="level-copy">${copy}${levelPoem(level.welcomePoem)}${greeting}${aside}${levelPoem(level.poem)}${welcomeLink}${closingQuote}</div>`);
  tab.document.querySelector('.welcome-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="primary" data-command="eternal">Talk to YHWH</button>');
  tab.document.querySelector('[data-command="open-file"]').classList.remove('primary');
  addWelcomeBackground(tab.document, level.id, tab.welcomeGenesisBackground);
}
function activate(id) {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return;
  const previous = active();
  if (previous && previous !== tab) {
    $('.initial-shell-dialog[open]')?.close();
    previous.filesScroll = $('#file-list').scrollTop;
    previous.filesFilter = $('#file-filter').value;
    previous.clickedDirectory = null;
    if (document.activeElement === $('#file-title')) $('#file-title').blur();
  }
  activeId = id;
  for (const tab of tabs) {
    tab.document.hidden = tab.terminalElement.hidden = tab.id !== id;
    if (tab.eternalSession) tab.eternalSession.container.hidden = tab.id !== id;
  }
  $('#file-filter').value = tab.filesFilter || '';
  update();
  if (tab.directoryDirty) refreshWatchedDirectory(tab);
  if (previous !== tab) $('#file-list').scrollTop = tab.filesScroll || 0;
  requestAnimationFrame(() => fitTerminal());
  if (active().focusView === 'inbox') renderInbox();
  emit('focus', active());
  const revision = tab.focusRevision;
  requestAnimationFrame(() => {
    if (tab.focusRevision === revision && externalTab === null) restoreFocus(tab);
  });
}
let reportedTabOrder, shownSelectedTab;
const renderedTabs = new WeakMap();
const visibleTabIds = () => stripOrder.filter(id => id !== 'desktop' || nativeTabs.has(id));
const tabTitle = tab => tab.customTitle || focusViews.get(tab.focusView)?.title || ({ margins: 'In the margins', inbox: 'Inbox', chat: 'Conversation' })[tab.focusView] || tab.file?.name || basename(tab.cwd);

function renderTabList(list, html) {
  if (renderedTabs.get(list) === html) return;
  const focused = list.contains(document.activeElement) && document.activeElement;
  const focusedId = focused?.closest?.('[data-tab-id]')?.dataset.tabId;
  list.innerHTML = html;
  renderedTabs.set(list, html);
  if (focusedId) {
    const element = list.querySelector(`[data-tab-id="${CSS.escape(focusedId)}"]`);
    (focused.matches('button') ? element?.querySelector('button') : element)?.focus({ preventScroll: true });
  }
}

function renderNativeTabList(list, ids, selectedId, tabMarkup) {
  const existing = new Map(Array.from(list.children, element => [element.dataset.tabId, element]));
  const remaining = new Set(ids);
  for (const [id, element] of existing) {
    if (!remaining.has(id)) element.remove();
  }
  const focused = list.contains(document.activeElement) && document.activeElement;
  let position = list.firstElementChild;
  for (const id of ids) {
    let element = existing.get(id);
    if (element) {
      const title = nativeTabs.get(id);
      const label = element.querySelector('span');
      if (label.title !== title) {
        element.dataset.dragLabel = title;
        label.title = title;
        label.textContent = title;
        element.querySelector('button').setAttribute('aria-label', `Close ${title}`);
      }
      const selected = String(id === selectedId);
      if (element.getAttribute('aria-selected') !== selected) element.setAttribute('aria-selected', selected);
    } else {
      const template = document.createElement('template');
      template.innerHTML = tabMarkup(id);
      element = template.content.firstElementChild;
    }
    // A native window can update its title or focus while its close button is pressed.
    if (element !== position) list.insertBefore(element, position);
    position = element.nextElementSibling;
  }
  if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
}

function tabTitles() {
  const workspaceTabs = new Map(tabs.map(tab => [tab.id, tab]));
  stripOrder = stripOrder.filter(id => workspaceTabs.has(id) || nativeTabs.has(id) || id === 'desktop');
  const added = new Set(stripOrder);
  const workspaceEnd = stripOrder.findLastIndex(id => workspaceTabs.has(id)) + 1;
  stripOrder.splice(workspaceEnd, 0, ...tabs.filter(tab => !added.has(tab.id)).map(tab => tab.id));
  for (const id of nativeTabs.keys()) {
    if (added.has(id)) continue;
    if (id === 'desktop') stripOrder.splice(stripOrder.findLastIndex(id => workspaceTabs.has(id)) + 1, 0, id);
    else stripOrder.push(id);
  }
  if (boot.binnamon) {
    stripOrder = [...stripOrder.filter(id => workspaceTabs.has(id)), ...stripOrder.filter(id => !workspaceTabs.has(id))];
  }
  const order = visibleTabIds();
  if (boot.interface !== 'mobile') {
    const signature = [activeId, ...order].join(':');
    if (signature !== reportedTabOrder) {
      reportedTabOrder = signature;
      call('focus:order', order, activeId, [...nativeTabs.keys()]).catch(error => notice(error.message));
    }
  }
  const list = $('#tabs');
  const applications = $('#binnamon-tabs');
  const selectedId = externalTab ?? activeId;
  if (sharedDesktopTabs) {
    const layoutOrder = JSON.stringify(order.map(id => ({ id, native: nativeTabs.has(id) })));
    if (list.dataset.tabOrder !== layoutOrder) list.dataset.tabOrder = layoutOrder;
  }
  function tabMarkup(id) {
    const tab = workspaceTabs.get(id), selected = selectedId === id;
    if (tab) {
      const title = escape(tabTitle(tab));
      return ui('--3', selected, id, escape(displayPath(tab.file?.path || tab.cwd, tab)), tab.dirty ? '● ' : '', title, id, title);
    }
    const title = escape(nativeTabs.get(id)), key = escape(id);
    return `<div class="tab" role="tab" tabindex="0" aria-selected="${selected}" data-tab-id="${key}" data-native-tab data-drag-label="${title}"><span title="${title}">${title}</span><button type="button" data-close-native-tab aria-label="Close ${title}">×</button></div>`;
  }
  const workspaceCount = boot.binnamon ? tabs.length : order.length;
  renderTabList(list, order.slice(0, workspaceCount).map(tabMarkup).join(''));
  if (boot.binnamon) renderNativeTabList(applications, order.slice(workspaceCount), selectedId, tabMarkup);
  else renderTabList(applications, '');
  applications.hidden = !applications.childElementCount;
  const tabBar = list.parentElement;
  if (selectedId !== shownSelectedTab && !tabBar.querySelector('.tab-dragging')) {
    tabBar.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    shownSelectedTab = selectedId;
  }
  const current = active();
  const shortcuts = current ? workspaceShortcuts(current.config) : new Map();
  for (const [index, element] of [...list.children, ...applications.children].entries()) {
    const keys = shortcuts.get(`tab-${index + 1}`);
    const title = element.querySelector('span').title;
    const tooltip = keys ? `${title} · ${keys.map(keyLabel).join(' / ')}` : title;
    if (element.title !== tooltip) element.title = tooltip;
    const shortcut = keys?.map(key => keyLabel(key).replace(/^Ctrl/, 'Control')).join(' ') ?? null;
    if (shortcut === element.getAttribute('aria-keyshortcuts')) continue;
    if (shortcut) element.setAttribute('aria-keyshortcuts', shortcut);
    else element.removeAttribute('aria-keyshortcuts');
  }
}
let renderedFileRows;
function renderFiles() {
  const tab = active(); if (!tab) return;
  const filter = $('#file-filter').value.toLocaleLowerCase();
  const root = tab.worldRoot || tab.systemRoot;
  const rows = [{ name: '..', path: tab.cwd === root ? tab.cwd : parent(tab.cwd), directory: true, parent: true }, ...tab.entries.filter(entry => entry.name.toLocaleLowerCase().includes(filter))];
  const list = $('#file-list');
  list.dataset.view = tab.filesView;
  for (const view of ['icons', 'list']) {
    $(`#files [data-command="files-view-${view}"]`).setAttribute('aria-pressed', String(tab.filesView === view));
  }
  const oldControl = list.contains(document.activeElement) && document.activeElement !== list ? document.activeElement : null;
  const html = rows.map(entry => fileRow(tab, entry)).join('');
  if (renderedFileRows !== html) {
    const path = oldControl?.closest('[data-path]')?.dataset.path;
    const attribute = oldControl?.hasAttribute('data-row-menu') ? 'data-row-menu' : 'data-expand-folder';
    list.innerHTML = html;
    renderedFileRows = html;
    if (path) (list.querySelector(`[data-path="${CSS.escape(path)}"] [${attribute}]`) || list).focus({ preventScroll: true });
  }
  renderFileSelection(tab);
  const hiddenFiles = tab.config.values.show_hidden === 'true';
  const hiddenToggle = $('#files [data-command="toggle-hidden"]');
  hiddenToggle.setAttribute('aria-pressed', String(hiddenFiles));
  hiddenToggle.innerHTML = fileIcons[hiddenFiles ? 'visible' : 'hidden'];
  renderBookmark(tab);
  renderLocation(tab);
  $('#shell-state').textContent = ui("-files");
}
function renderLocation(tab) {
  const spelling = pathSpelling(tab.cwd, tab);
  const location = $('#location');
  if (document.activeElement !== location || location.dataset.current !== spelling) location.value = spelling;
  location.dataset.current = spelling;
  location.title = spelling;
  location.setAttribute('aria-description', spelling);
  $('#location-label').textContent = spelling;
  const label = $('#files-cwd');
  label.textContent = promptPath(tab.cwd, tab);
  label.title = spelling;
  $('#files [data-command="expand-files"]').setAttribute('aria-pressed', String(paneLayout(tab).filesExpanded));
}
function fileRow(tab, entry, depth = 0) {
  const folder = entry.parent ? undefined : tab.folders.get(entry.path);
  const expanded = Boolean(folder?.open && folder.entries);
  const icons = tab.filesView === 'icons';
  const icon = fileIcons[entry.parent ? 'parent' : entry.directory ? 'expand' : 'file'];
  const control = entry.directory && !entry.parent
    ? `${icons ? `<span class="file-icon icon-tile-glyph">${fileIcons.folder}</span>` : ''}<button type="button" class="file-icon" data-expand-folder draggable="false" aria-label="Toggle contents of ${escape(entry.name)}" aria-expanded="${expanded}">${icon}</button>`
    : `<span class="file-icon">${icon}</span>`;
  let row = ui("template-2", entry.directory ? 'directory' : '', entry.parent ? 'parent-row' : '', '', false, escape(entry.path), entry.directory, !!entry.parent, escape(entry.parent ? ui('parent-directory') : displayPath(entry.path, tab)), control, escape(entry.name), entry.directory ? 'Directory' : humanSize(entry.size), '');
  if (boot.interface === 'mobile' && !entry.parent) {
    row = row.replace(/<\/[^>]+>$/, match => `<button type="button" draggable="false" data-row-menu aria-label="Actions for ${escape(entry.name)}">${fileIcons.more}</button>${match}`);
  }
  return row.replace('role="option"', `draggable="${!entry.parent}" style="--file-depth:${depth}" data-depth="${depth}" ${entry.directory && !entry.parent ? `aria-expanded="${expanded}"` : ''} role="option"`) + (expanded ? `<div class="folder-children" data-children="${escape(entry.path)}" style="--file-depth:${depth}">${folder.entries.map(child => fileRow(tab, child, depth + 1)).join('') || '<small class="empty-folder">Empty directory</small>'}</div>` : '');
}
async function toggleFolder(row, expand) {
  const tab = active(), path = row.dataset.path;
  if (row.dataset.directory !== 'true' || row.dataset.parent === 'true') return;
  let folder = tab.folders.get(path);
  const open = expand ?? !folder?.open;
  if (open === Boolean(folder?.open)) return;
  if (open) {
    folder = { open: true, entries: null };
    tab.folders.set(path, folder);
    try { folder.entries = await call('directory:list', tab.id, path); }
    catch (error) {
      if (tab.folders.get(path) !== folder) return;
      tab.folders.delete(path);
      throw error;
    }
    if (tab.folders.get(path) !== folder) return;
  } else tab.folders.delete(path);
  if (active() !== tab) return;
  if (!row.isConnected) row = $('#file-list').querySelector(`[data-path="${CSS.escape(path)}"]`);
  if (!row) return;
  renderedFileRows = null;
  if (row.nextElementSibling?.dataset.children === path) row.nextElementSibling.remove();
  row.setAttribute('aria-expanded', String(open));
  row.querySelector('[data-expand-folder]')?.setAttribute('aria-expanded', String(open));
  if (open) {
    const group = document.createElement('div'); group.className = 'folder-children'; group.dataset.children = path;
    group.style.setProperty('--file-depth', row.dataset.depth);
    group.innerHTML = folder.entries.map(entry => fileRow(tab, entry, Number(row.dataset.depth) + 1)).join('') || '<small class="empty-folder">Empty directory</small>';
    row.after(group);
  }
  renderFileSelection(tab);
}
function setFilesView(view) {
  active().filesView = view;
  renderFiles();
  const list = $('#file-list');
  list.focus({ preventScroll: true });
  list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}
function restoreFocus(tab) {
  if (active() !== tab || document.querySelector('dialog[open]')) return;
  const first = panePath(tab)[0]?.name;
  if (first === 'files') focusFileManager();
  else if (first === 'terminal') focusTerminal(tab);
  else focusCurrent(tab);
}
function focusFileManager() {
  $('#file-list').focus({ preventScroll: true });
  if (!document.hasFocus()) desktopAction('focus-home');
}
function focusCurrent(tab = active()) {
  if (!tab || active() !== tab || document.querySelector('dialog[open]')) return;
  if (externalTab !== null) { desktopAction('focus-native'); return; }
  if (tab.focusView === 'chat') { if (boot.interface !== 'mobile') chatPanel?.element.querySelector('textarea')?.focus(); return; }
  if (tab.focusView === 'inbox') { $('#inbox-view').querySelector('button')?.focus(); return; }
  if (tab.pluginView?.id === tab.focusView) { tab.pluginView.element.focus({ preventScroll: true }); return; }
  if (tab.focusView !== 'document') return;
  if (tab.viewer) tab.viewer.root.focus({ preventScroll: true });
  else if (tab.file?.mode === 'reading') tab.document.querySelector('.reading-view').focus({ preventScroll: true });
  else if (tab.editor && boot.interface !== 'mobile') tab.editor.focus();
  else tab.document.focus({ preventScroll: true });
}
function focusView(view, restore = false) {
  const tab = active();
  desktopAction('home');
  tab.focusView = view; update();
  if (view === 'inbox') renderInbox();
  emit('view', tab);
  if (externalTab === null) {
    if (restore) restoreFocus(tab);
    else focusCurrent(tab);
  }
}

function workspaceShortcuts(config) {
  const keys = new Map();
  for (const context of ['document', 'files', 'editor', 'terminal']) {
    for (const { action, combo } of effectiveKeys(config, context, {
      markdown: true, terminal: boot.capabilities?.terminal !== false, commandsOnly: boot.interface === 'mobile',
    })) {
      if (!action) continue;
      if (!keys.has(action)) keys.set(action, []);
      if (!keys.get(action).includes(combo)) keys.get(action).push(combo);
    }
  }
  for (const [combo, action] of Object.entries(filesNavigationKeys)) {
    if (bindingFor(config, combo, 'files')) continue;
    keys.set(action, [...(keys.get(action) || []), combo]);
  }
  return keys;
}
function customBinding(binding, config) {
  if (!binding) return false;
  const bundled = config.keys?.directories?.[0];
  if (binding.kind === 'panel' && config.values['key_' + binding.command.replaceAll('-', '_')]) return true;
  return binding.bshrc || (bundled && binding.filename && !withinPath(binding.filename, bundled));
}
function videoShortcuts(config) {
  const keys = [];
  const configured = effectiveKeys(config, 'video', { commandsOnly: boot.interface === 'mobile' });
  for (const [action, { label, combos }] of Object.entries(videoActions)) {
    const effective = new Set(combos.filter(combo => {
      const binding = bindingFor(config, combo, 'video');
      return binding?.kind !== 'disabled' && !customBinding(binding, config);
    }));
    for (const binding of configured) {
      if (binding.action === action) effective.add(binding.combo);
    }
    if (effective.size) keys.push({ action, label, combos: [...effective] });
  }
  return keys;
}

async function focusWorkspacePane(pane) {
  const tab = active(), layout = paneLayout(tab);
  if (pane !== tab.focusView) {
    if (document.fullscreenElement && tab.document.contains(document.fullscreenElement))
      await document.exitFullscreen().catch(() => {});
    else tab.viewer?.runKeyAction?.('video-exit-fullscreen');
    if (active() !== tab) return;
  }
  layout.expanded = '';
  if (pane === 'files') {
    layout.showFiles = true;
    update();
    focusFileManager();
  } else if (pane === 'terminal') {
    return boot.capabilities?.terminal === false ? run('initial') : revealTerminal(tab);
  } else { update(); focusCurrent(tab); }
  requestAnimationFrame(fitTerminal);
}
function focusDirection(direction) {
  const tab = active(), pane = panePath(tab, document.activeElement)[0]?.name;
  const dock = $('#terminal-panel').dataset.area || 'bottom';
  const upper = tab.focusPath.find(name => name === tab.focusView || name === 'files' && paneLayout(tab).showFiles) || tab.focusView;
  if (direction === 'left') {
    if (dock === 'left' && pane !== 'terminal' && pane !== 'files') return focusWorkspacePane('terminal');
    if (pane !== 'files') return focusWorkspacePane(pane === 'terminal' && dock !== 'bottom' && dock !== 'left' ? upper : 'files');
  } else if (direction === 'right') {
    if (pane === 'files' || pane === 'terminal' && dock === 'left') return focusWorkspacePane(tab.focusView);
    if (pane !== 'terminal' && ['right', 'center'].includes(dock)) return focusWorkspacePane('terminal');
  } else if (direction === 'down' && pane !== 'terminal' && dock === 'bottom') return focusWorkspacePane('terminal');
  else if (direction === 'up' && pane === 'terminal' && dock === 'bottom') return focusWorkspacePane(upper);
}

function cycleFocus(step) {
  const tab = active();
  const sheet = document.querySelector('.initial-shell-dialog[open]');
  const pane = sheet ? 'terminal' : panePath(tab, document.activeElement)[0]?.name;
  const panes = ['files', 'terminal', tab.focusView];
  const next = panes[(Math.max(0, panes.indexOf(pane)) + step + panes.length) % panes.length];
  if (next === pane) return;
  sheet?.close();
  return focusWorkspacePane(next);
}

function toggleFocusedPane() {
  const tab = active(), layout = paneLayout(tab);
  const pane = panePath(tab, document.activeElement)[0]?.name;
  layout.expanded = layout.expanded ? '' : pane === 'files' || pane === 'terminal' ? pane : 'document';
  update(); restoreFocus(tab); requestAnimationFrame(fitTerminal);
}

function panelSize(panel) {
  const files = panel === 'files';
  const element = $(files ? '#navigation-area' : '#terminal-panel');
  const minimum = files ? 180 : 90;
  const mobileDrawer = files && boot.interface === 'mobile' && matchMedia('(max-width: 799px)').matches;
  const maximum = files ? $('#workspace').clientWidth - (mobileDrawer ? 0 : 350) : $('#focus-area').clientHeight - 90;
  return { element, minimum, maximum: Math.max(minimum, maximum), property: files ? 'sidebar_width' : 'terminal_height', axis: files ? 'width' : 'height' };
}

async function moveSplit({ panel, step, incremental, cycle = false }) {
  if (panel === 'terminal' && boot.capabilities?.terminal === false) return;
  const tab = active(), layout = paneLayout(tab), files = panel === 'files', visibility = files ? 'showFiles' : 'showTerminal';
  const element = $(files ? '#navigation-area' : '#terminal-panel');
  const shown = cycle ? visible(element) : layout[visibility];
  const current = layout.expanded === panel ? 2 : shown ? 1 : 0;
  const dock = files ? 'left' : 'bottom';
  const needsDock = element.dataset.area && element.dataset.area !== dock;
  if (incremental) {
    if (current !== 1 || needsDock || !visible(element)) return;
    const { minimum, maximum, property, axis } = panelSize(panel);
    const delta = Math.max(1, Math.min(500, Number(tab.config.values.panel_resize_pixels) || 24));
    const initial = parseFloat(getComputedStyle(element)[axis]);
    const size = Math.max(minimum, Math.min(maximum, initial + step * delta));
    if (size !== initial) {
      layout.panelSizes[property] = size;
      applyPanelSizes(tab);
    }
    return;
  }
  const next = cycle ? (current + 1) % 3 : Math.max(0, Math.min(2, current + step));
  if (next === current) return;
  const wasFocused = element.contains(document.activeElement);
  if (needsDock && (files || next > 0)) movePanel(panel, dock);
  if (next === 2) layout.expanded = panel;
  else if (layout.expanded === panel || (!files && step > 0)) layout.expanded = '';
  layout[visibility] = next > 0;
  update();
  if (!files && next > 0 && tab.terminalMode === 'terminal' && !tab.terminals.length) {
    const revision = tab.focusRevision;
    try { await newTerminal(tab); }
    catch (error) {
      if (tab.terminalMode === 'terminal' && layout.showTerminal) {
        layout.showTerminal = layout.terminalExpanded = false;
        if (active() === tab && paneLayout(tab) === layout) { update(); restoreFocus(tab); }
      }
      throw error;
    }
    if (active() !== tab || paneLayout(tab) !== layout) return;
    fitTerminal();
    if (tab.focusRevision !== revision) return;
  }
  if (document.querySelector('dialog[open]')) return;
  if (next === 2 || (cycle && next === 1)) {
    if (files) focusFileManager(); else focusTerminal(tab);
  } else if (wasFocused && next === 0) restoreFocus(tab);
}
function toggleFiles() {
  const tab = active(), layout = paneLayout(tab);
  const restore = $('#files').contains(document.activeElement);
  layout.showFiles = !layout.showFiles;
  layout.documentExpanded = false;
  update();
  if (layout.showFiles) focusFileManager();
  else if (restore) restoreFocus(tab);
  requestAnimationFrame(fitTerminal);
}

async function toggleMaximizedTerminal() {
  if (boot.capabilities?.terminal === false) return;
  const tab = active(), layout = paneLayout(tab);
  if (layout.showTerminal && layout.terminalExpanded) {
    const wasFocused = $('#terminal-panel').contains(document.activeElement);
    layout.showTerminal = false;
    update();
    if (externalTab !== null && !visible($('#files'))) focusCurrent(tab);
    else if (wasFocused) restoreFocus(tab);
    return;
  }
  movePanel('terminal', 'bottom');
  layout.expanded = 'terminal';
  await revealTerminal(tab, layout);
}

async function toggleFocusArea() {
  const tab = active(), layout = paneLayout(tab);
  const { showFiles, showTerminal, filesExpanded, terminalExpanded } = layout;
  layout.documentExpanded = false;
  if (showFiles || showTerminal) {
    layout.focusAreaRestore = { showFiles, showTerminal, filesExpanded, terminalExpanded };
    layout.showFiles = layout.showTerminal = false;
    update(); focusCurrent(tab);
    return;
  }
  const previous = layout.focusAreaRestore || { showFiles: true, showTerminal: true, filesExpanded, terminalExpanded };
  layout.focusAreaRestore = null;
  Object.assign(layout, { showFiles: previous.showFiles, filesExpanded: previous.filesExpanded, terminalExpanded: previous.terminalExpanded });
  if (previous.showTerminal && boot.capabilities?.terminal !== false) await revealTerminal(tab, layout);
  else { update(); restoreFocus(tab); }
}

function update() {
  const tab = active(); if (!tab) return;
  const layout = paneLayout(tab);
  tabTitles(); renderFiles();
  const view = tab.focusView || 'document';
  $('#document').hidden = view !== 'document';
  $('#inbox-view').hidden = view !== 'inbox';
  $('#mode-song-list').setAttribute('aria-expanded', String(view === 'yhwh-songs'));
  if (chatPanel) chatPanel.element.hidden = view !== 'chat';
  for (const item of tabs) if (item.pluginView) {
    const { element, id } = item.pluginView;
    element.hidden = item !== tab || view !== id;
    if (element.hidden) element.querySelector('.song-video-view video')?.pause();
  }
  for (const button of document.querySelectorAll('.ribbon [data-command]')) button.setAttribute('aria-pressed', String(button.dataset.command === ({ document: 'focus-document', margins: 'margins', inbox: 'inbox', grep: 'grep', sed: 'sed' })[view]));
  $('#navigation-area').hidden = !layout.showFiles;
  const terminalPanel = $('#terminal-panel');
  const terminalWasHidden = terminalPanel.hidden;
  terminalPanel.hidden = !layout.showTerminal;
  renderTerminalPane(tab);
  if (terminalWasHidden && !terminalPanel.hidden) progressWalk('shell');
  if (terminalWasHidden && !terminalPanel.hidden) requestAnimationFrame(() => {
    if (active() === tab && !terminalPanel.hidden) fitTerminal();
  });
  $('#workspace').dataset.expanded = layout.expanded;
  if (boot.nativeTerminal && terminalPanel.hidden && !terminalWasHidden) syncNativeTerminal();
  for (const item of tabs) {
    if (item !== tab || externalTab !== null || view !== 'document' || ['files', 'terminal'].includes(layout.expanded)) item.viewer?.hide();
  }
  const video = tab.file?.viewer === 'video';
  $('#title-row').hidden = !tab.file || video;
  $('#document > .document-toolbar').hidden = video;
  if (document.activeElement !== $('#file-title')) $('#file-title').value = tab.file?.name || '';
  $('#dirty-indicator').textContent = tab.autosaveError ? 'Autosave paused · unsaved' : tab.dirty ? ui("unsaved") : '';
  renderDocumentPath(tab);
  updateEditorStatus(tab);
  const markdown = tab.file?.language === 'markdown';
  const formattable = ['json', 'html'].includes(tab.file?.language);
  const viewButton = $('#view-mode');
  viewButton.textContent = markdown ? ({ live: 'Live Preview', source: 'Source', reading: 'Reading' })[tab.file.mode] : formattable ? ui('pretty-format') : ui('source');
  viewButton.title = markdown ? 'Choose Markdown view (Ctrl+E Source, Ctrl+R Reading)' : formattable ? 'Pretty format this document' : '';
  viewButton.disabled = !tab.editor || (!markdown && !formattable);
  $('#title-row [data-command="save"]').disabled = !tab.editor;
  applyConfig(tab.config);
}
function renderDocumentPath(tab) {
  const directory = tab.file ? parent(tab.file.path) : tab.cwd;
  $('#document-path').textContent = promptPath(directory, tab);
  $('#document-path').title = displayPath(directory, tab);
}
function updateEditorStatus(tab) {
  const editing = Boolean(tab.editor) && externalTab === null && tab.focusView === 'document' && !['files', 'terminal'].includes(tab.expanded);
  $('#document').toggleAttribute('data-text-editor', Boolean(tab.editor));
  document.body.toggleAttribute('data-editing-text', editing);
  $('#language-controls').hidden = !editing;
  $('#file-encoding').textContent = editing ? ui("utf-8-", tab.file.newline === '\r\n' ? 'CRLF' : 'LF') : '';
  if (!editing) { $('#cursor-position').textContent = 'Ready'; return; }
  const { file, editor } = tab;
  languagePicker.options[0].textContent = `Auto · ${languageLabel(file.detectedLanguage)}`;
  languagePicker.value = file.languageSelection;
  languagePicker.title = `Syntax highlighting · ${file.mime}`;
  $('#language-why').hidden = file.languageSelection === 'auto';
  const position = editor.state.selection.main.head, line = editor.state.doc.lineAt(position);
  $('#cursor-position').textContent = ui("ln-col", line.number, position - line.from + 1);
}
let exodusChecking = false, exodusSeen = false;
async function checkExodus() {
  if (eternalConfig().mode !== 'exodus' || exodusChecking || exodusSeen) return;
  exodusChecking = true;
  try {
    if (!await call('exodus:first-root')) return;
    exodusSeen = true;
    const currentDialog = $('#dialog');
    if (currentDialog.open) await new Promise(resolve => currentDialog.addEventListener('close', resolve, { once: true }));
    if (eternalConfig().mode !== 'exodus') return;
    const platform = ['linux', 'freebsd', 'openbsd', 'netbsd'].includes(boot.platform)
      ? 'This box was already kind of Israel, Mo. Now look at us.' : 'Look, Mo. All the way out here, and I can see the shore.';
    const answer = await choose('The tenth plague · a scene', `${platform} At midnight I go out through Egypt. PID 1, my little papier-mâché Pharaoh, the first child of the empire. Am I allowed to knock him down, Mo? Then they’ll know I Am YHWH. It’ll be in the log philes. I’m a log phile, Mo.`, ['Play the scene', 'Spare him']);
    if (answer === 0) modal('Passover', '<p role="status">The stage lights go out. Pharaoh keels over. The chorus sings “I Am YHWH.” The machine keeps running.</p>');
  } catch (error) { notice(error.message); }
  finally { exodusChecking = false; }
}
function terminalFontSize(config) {
  return Math.max(12, Math.min(28, Number(config.values.terminal_font_size) || 15));
}
function applyPanelSizes(tab) {
  const { values } = tab.config, { panelSizes: sizes } = paneLayout(tab);
  const style = document.documentElement.style;
  style.setProperty('--sidebar-width', `${sizes.sidebar_width || Number(values.sidebar_width) || 258}px`);
  style.setProperty('--terminal-height', `${sizes.terminal_height || Number(values.terminal_height) || 240}px`);
  if (sizes.sidebar_width) style.setProperty('--drawer-width', `${sizes.sidebar_width}px`);
  else style.removeProperty('--drawer-width');
}
function applyConfig(config) {
  const values = config.values, style = document.documentElement.style;
  applyPanelSizes(active());
  for (const [property, value] of Object.entries({ '--editor-size': `${Number(values.font_size) || 18}px`, '--ui-size': `${Math.max(14, Math.min(24, Number(values.ui_font_size) || 16))}px`, '--line-width': values.line_width || '820px' })) style.setProperty(property, value);
  if (values.editor_font) style.setProperty('--editor-font', values.editor_font);
  else style.removeProperty('--editor-font');
  for (const tab of tabs) {
    const fontSize = terminalFontSize(tab.config);
    for (const session of tab.terminals) if (session.terminal) session.terminal.options.fontSize = fontSize;
    if (tab.eternalSession?.terminal) tab.eternalSession.terminal.options.fontSize = fontSize;
  }
  const samuel = inSamuelMode();
  const level = levelAt(currentEnergy(config), samuel);
  const levelChanged = document.body.dataset.level !== level.id;
  document.body.dataset.level = level.id;
  const isDawkins = level.id === 'dawkins', isNietzsche = level.id === 'nietzsche';
  if (levelChanged) {
    songPlayer.setLevel(level);
    renderTerminalPane(active());
    if (isNietzsche) addCommand({ id: 'circus', name: ui('nietzsche-family-circus'), run: circus });
    else commands.delete('circus');
  }
  if (eternalConfig().mode === 'exodus' && !exodusSeen && !exodusChecking) queueMicrotask(checkExodus);
  const tab = active(), view = tab?.focusView || 'document';
  verseUI.setMargin(view === 'margins' && !isDawkins && !isNietzsche);
  circusUI.setSurface(isNietzsche, view);
  document.body.classList.toggle('theme-dark', values.theme !== 'light'); document.body.classList.toggle('theme-light', values.theme === 'light');
  const slider = $('#energy');
  const stops = unlockedLevels(edition.unlocked);
  slider.disabled = samuel;
  slider.max = String(stops.length - 1);
  slider.value = String(stops.indexOf(levelAt(currentEnergy(config))));
  slider.setAttribute('aria-valuetext', levelLabel(level));
  $('#mode-name').textContent = level.glyph || level.label;
  $('#mode-name').setAttribute('aria-label', `${levelLabel(level)}. ${samuel ? 'Sandboxed session' : 'Choose level'}`);
  const upgrade = samuel ? undefined : nextUpgrade(edition.unlocked), upgradeButton = $('#upgrade-button');
  upgradeButton.hidden = !upgrade;
  if (upgrade) {
    upgradeButton.textContent = upgrade.glyph || upgrade.label;
    upgradeButton.title = upgrade.offer.title;
    upgradeButton.setAttribute('aria-label', upgrade.offer.title);
  }
  $('#divine-footnote').textContent = level.id === 'exodus' && level.asides?.[0] ? level.asides[0] : addressCopy(words[footerKey(level)], level, 1);
  $('.window-title').textContent = isDawkins ? '' : (level.tagline || 'Toward a pro-human AI apocalypse.');
  $('#file-filter').placeholder = level.filter || 'Filter files…';
  if (tab && !tab.file && (tab.welcomeLevel !== level.id ||
      (level.id === 'genesis' && tab.welcomeGenesisBackground !== values.genesis_background))) welcome(tab, level);
  if (levelChanged && tab?.focusView === 'chat') renderChat();
  if (levelChanged && tab?.focusView === 'inbox') renderInbox();
  const workspace = $('#workspace');
  workspace.classList.toggle('custom-background', Boolean(config.background));
  workspace.style.backgroundImage = config.background ? `linear-gradient(#1b1b20ce,#1b1b20ce), url("${config.background}")` : '';
  $('#user-theme').textContent = config.css || '';
  const documentName = tab?.file?.name || basename(tab?.cwd || '');
  document.title = values.title || (isDawkins ? documentName || level.label : ui("-yhwh", documentName));
  reloadPlugins(config).catch(error => notice(error.message));
  emit('config', config);
}
function footerKey(level) {
  return level.id === 'dawkins' || level.id === 'nietzsche' ? level.id : 'footer';
}
let nativeTerminalFocus = 0;
let nativeTerminalLayout = '';
function syncNativeTerminal() {
  const tab = active();
  const session = tab && tab.terminalMode !== 'initial' && paneSession(tab);
  const box = session && !session.exited && !document.querySelector('dialog[open], :popover-open') && session.element.getBoundingClientRect();
  const bounds = box && box.width >= 40 && box.height >= 30 && box.x >= 0 && box.y >= 0
    ? { x: box.x, y: box.y, width: box.width, height: box.height, viewportWidth: innerWidth, viewportHeight: innerHeight } : null;
  const argumentsForLayout = bounds ? [session.id, bounds, session.nativeFocus || 0] : [];
  const signature = JSON.stringify(argumentsForLayout);
  if (signature === nativeTerminalLayout) return;
  nativeTerminalLayout = signature;
  call('terminal:layout', ...argumentsForLayout).catch(error => notice(error.message));
}

function fitTerminal() {
  const tab = active(); if (!tab || $('#terminal-panel').hidden || tab.terminalMode === 'initial') return;
  if (boot.nativeTerminal) {
    if (tab.terminalMode === 'terminal' && !tab.terminals.length && !tab.startingTerminal && visible($('#terminal-panel'))) {
      const revision = tab.focusRevision, layout = paneLayout(tab);
      newTerminal(tab).then(() => {
        if (tab.config.values.shell_first === 'true' && tab.focusRevision === revision) focusTerminal(tab);
      }).catch(error => {
        layout.showTerminal = layout.terminalExpanded = false;
        if (active() === tab && paneLayout(tab) === layout) update();
        notice(error.message);
      });
    }
    syncNativeTerminal();
    return;
  }
  const session = paneSession(tab); if (!session) return;
  // A panel can be hidden by an ancestor (for example expanded Files). Fitting
  // that zero-size box sends a 2x1 resize to the running shell.
  const box = session.element.getBoundingClientRect();
  if (box.width < 40 || box.height < 30) return;
  try {
    session.fit.fit();
    const { cols, rows } = session.terminal, size = `${cols}x${rows}`;
    if (!session.exited && session.shellSize !== size) {
      bridge.terminal('resize', { id: session.id, cols, rows }); session.shellSize = size;
    }
  } catch {}
}
async function refresh(tab = active()) {
  if (!tab) return;
  const { cwd, entries } = tab;
  const state = await call('list', tab.id);
  if (!tabs.includes(tab) || tab.entries !== entries || state.cwd !== cwd) return;
  Object.assign(tab, state);
  await Promise.all([...tab.folders].filter(([, folder]) => folder.open && folder.entries).map(async ([path, folder]) => {
    try { folder.entries = await call('directory:list', tab.id, path); }
    catch { if (tab.folders.get(path) === folder) tab.folders.delete(path); }
  }));
  if (tab.id === activeId) { renderFiles(); renderTerminalPane(tab); applyConfig(tab.config); }
  emit('refresh', tab);
}
function refreshWatchedDirectory(tab) {
  tab.directoryDirty = true;
  if (tab !== active() || tab.watchRefresh || movingFiles) return;
  tab.directoryDirty = false;
  tab.watchRefresh = refresh(tab).catch(error => notice(error.message)).finally(() => {
    tab.watchRefresh = null;
    if (tab.directoryDirty) refreshWatchedDirectory(tab);
  });
}
async function refreshKeySettings() {
  await Promise.all(tabs.map(tab => refresh(tab)));
  tabTitles();
}
async function navigate(directory, tab = active(), history = true, focusFiles = false) {
  tab.clickedDirectory = null;
  const state = await call('navigate', tab.id, directory);
  if (!state || !tabs.includes(tab)) return;
  Object.assign(tab, state); tab.selected.clear(); tab.filesFilter = ''; tab.filesScroll = 0;
  const session = tab.terminals.find(item => item.id === tab.terminalId); if (session) session.cwd = tab.cwd;
  tab.fileCursor = focusFiles ? tab.entries[0]?.path : undefined;
  tab.fileSelectionAnchor = undefined;
  if (history && tab.history[tab.historyIndex] !== tab.cwd) { tab.history.splice(tab.historyIndex + 1); tab.history.push(tab.cwd); tab.historyIndex = tab.history.length - 1; }
  if (tab.id === activeId) {
    $('#file-filter').value = ''; update();
    if (focusFiles) { $('#file-list').focus(); $('#file-list').scrollTop = 0; }
  }
  emit('navigate', { id: tab.id, cwd: tab.cwd });
}
const navigateFiles = (directory, tab = active(), history = true) => navigate(directory, tab, history, true);
async function moveDirectoryHistory(offset) {
  const tab = active(), index = tab.historyIndex + offset;
  const directory = tab.history[index];
  if (directory === undefined) return;
  await navigateFiles(directory, tab, false);
  if (tab.cwd === directory) tab.historyIndex = index;
}
function goBack() {
  if (active().focusView !== 'inbox' || $('#files').contains(document.activeElement)) return moveDirectoryHistory(-1);
  const previous = $('#mail-content').querySelector('[data-mail-back], [data-catalog-back]');
  if (previous) previous.click();
  else focusView('document', true);
}
function homeDirectory(tab) {
  const root = tab.worldRoot || tab.systemRoot;
  if (tab.worldName === 'yhwh') return join(root, 'home/yhwh');
  return tab.worldRoot && !withinPath(boot.home, root) ? root : boot.home;
}
function renderBookmark(tab) {
  const button = $('.directory-footer [data-command="anchor-directory"]');
  const spelling = pathSpelling(tab.anchor, tab);
  button.querySelector('small').textContent = paneLayout(tab).filesExpanded ? spelling : clipPath(spelling);
  button.title = spelling;
  button.setAttribute('aria-description', button.title);
  const set = $('.directory-footer [data-command="anchor-here"]');
  set.disabled = tab.anchor === tab.cwd;
  set.title = `Set @ to ${pathSpelling(tab.cwd, tab)}`;
}
async function confirmAnchor(tab, directory) {
  return tab.config.values.ask_at !== 'true' || directory === tab.anchor ||
    await choose('Working bookmark', `Set @ to ${displayPath(directory, tab)}?`, ['Set @', 'Cancel']) === 0;
}
async function setAnchor(tab, directory) {
  if (!await confirmAnchor(tab, directory)) return tab.anchor;
  const anchor = await call('@-set', tab.id, directory);
  tab.anchor = anchor;
  if (tab === active()) renderAnchor(tab);
  return anchor;
}
function renderAnchor(tab) {
  tabTitles();
  renderFiles();
  renderDocumentPath(tab);
}
async function goToAnchor(tab) {
  const bookmark = await call('@-get', tab.id);
  const root = tab.worldRoot || tab.systemRoot;
  if (root && !withinPath(bookmark, root)) {
    tab = await newTab(bookmark);
    tab.showFiles = true;
  }
  return navigateFiles(bookmark, tab);
}
async function mayReplace(tab) {
  await tab.saveQueue?.catch(() => {});
  await flushAutosave(tab);
  if (!tab.dirty) return true;
  const choice = await choose(ui("unsaved-changes"), ui("save-changes-to-", tab.file.name), [ui("save"), ui("discard"), ui("cancel")]);
  if (choice === 0) { await save(tab); return true; }
  return choice === 1;
}
function clearDocument(tab) { tab.initialView = null; tab.customTitle = null; tab.welcomeLevel = undefined; clearTimeout(tab.autosaveTimer); tab.viewer?.dispose(); tab.viewer = null; tab.editor?.destroy(); tab.editor = null; tab.document.innerHTML = ''; }
async function pdfAction(file) {
  const preference = file.config.values.pdf_open;
  if (['preview', 'external'].includes(preference)) return preference;
  const answer = await new Promise(resolve => {
    const dialog = modal('Open PDF', `<p>${escape(file.name)}</p><p>Preview here or use your system’s preferred PDF app?</p><label><input type="checkbox" name="remember-pdf"> Remember for all PDFs</label><div class="dialog-actions"><button data-pdf="preview">Preview here</button><button data-pdf="external">System app</button><button data-pdf="cancel">Cancel</button></div>`);
    let result = { action: 'cancel', remember: false };
    for (const button of dialog.querySelectorAll('[data-pdf]')) button.onclick = () => { result = { action: button.dataset.pdf, remember: dialog.querySelector('[name="remember-pdf"]').checked }; dialog.close(); };
    dialog.addEventListener('close', () => resolve(result), { once: true });
  });
  if (answer.remember && answer.action !== 'cancel') {
    await call('settings:save', { pdf_open: answer.action }, '/');
    file.config.values.pdf_open = answer.action;
    for (const tab of tabs) await refresh(tab);
  }
  return answer.action;
}
async function openFile(filename, tab = active(), options = {}) {
  if (options.external) { await call('file:external', filename); return true; }
  let current = beginFileOpen(tab);
  let revision = tab.focusRevision;
  const file = await call('file:read', filename);
  if (!current()) return false;
  if (tab.file?.path === file.path && !options.reload && !options.newTab) {
    if (tab === active()) desktopAction('home');
    tab.focusView = 'document'; tab.expanded = '';
    if (tab.file.viewer === 'video') tab.showTerminal = false;
    if (tab === active()) { update(); if (revision === tab.focusRevision) focusCurrent(tab); }
    emit('open', tab.file); return true;
  }
  const action = file.kind === 'pdf' ? await pdfAction(file) : file.kind === 'binary' ? 'external' : 'preview';
  if (action === 'cancel') return false;
  if (action === 'external') { await call('file:external', file.path); return true; }
  if (!current()) return false;
  const filenameParent = parent(file.path);
  if (options.newTab) {
    desktopAction('home');
    tab = await newTab(filenameParent);
    current = beginFileOpen(tab);
    revision = tab.focusRevision;
  } else if (!await mayReplace(tab) || !current()) return false;
  if (options.reload) Object.assign(file, await call('file:read', filename));
  if (!current()) return false;
  if (!options.keepDirectory && filenameParent !== tab.cwd) await navigate(filenameParent, tab);
  if (!current()) return false;
  const previous = options.reload && tab.file?.path === file.path ? tab.file : null;
  clearDocument(tab); tab.focusView = 'document';
  file.detectedLanguage = file.language;
  file.languageSelection = previous?.languageSelection || 'auto';
  file.languageReasons = previous?.languageReasons || new Map();
  if (file.languageSelection !== 'auto') file.language = file.languageSelection;
  file.mode = file.language === 'markdown' ? tab.markdownEditMode : 'source';
  const readDictionary = file.language === 'markdown' && file.dictionary && !options.edit
    && (!previous || previous.mode === 'reading');
  tab.file = file; tab.dirty = false; tab.autosaveError = null;
  if (filenameParent === tab.cwd) tab.config = file.config;
  tab.document.dataset.filename = file.path;
  tab.document.dataset.language = file.language;
  tab.document.dataset.mode = file.mode;
  tab.document.innerHTML = ui("template-3");
  if (file.kind === 'text') {
    applyDocumentStyle(tab.document, file.language === 'markdown' ? file.content : '');
    const editor = await createEditor(tab.document.querySelector('.editor-host'), file, content => {
      if (file.language === 'markdown') applyDocumentStyle(tab.document, content);
      tab.dirty = content !== tab.file.content.replace(/\r\n/g, '\n');
      if (tab.id === activeId) { $('#dirty-indicator').textContent = tab.autosaveError ? 'Autosave paused · unsaved' : tab.dirty ? ui("unsaved") : ''; tabTitles(); }
      emit('change', { path: file.path, content });
      scheduleAutosave(tab);
    }, (line, column) => { if (tab.id === activeId) $('#cursor-position').textContent = ui("ln-col", line, column); }, followLink);
    if (tab.file !== file || !tabs.includes(tab)) { editor.destroy(); return false; }
    tab.editor = editor;
  } else {
    tab.document.replaceChildren();
    tab.viewer = mountViewer(tab.document, file, {
      source: file.url || bridge.fileURL?.(file.path),
      mobile: boot.interface === 'mobile',
      external: () => call('file:external', file.path).catch(error => notice(error.message)),
      close: () => {
        if (tab.file !== file) return false;
        beginFileOpen(tab);
        clearDocument(tab); tab.file = null;
        for (const key of ['filename', 'language', 'mode']) delete tab.document.dataset[key];
        welcome(tab);
        if (tab === active()) { update(); restoreFocus(tab); }
      },
      adjacent: {
        async list() {
          const entries = await call('directory:list', tab.id, parent(file.path));
          const images = [file, ...entries.filter(entry => !entry.directory && entry.path !== file.path && imageName(entry.name))]
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
          const index = images.findIndex(entry => entry.path === file.path);
          return [images[index - 1]?.path, images[index + 1]?.path];
        },
        open: path => openFile(path, tab, { keepDirectory: true }),
      },
    });
    if (file.viewer === 'video') tab.showTerminal = false;
  }
  tab.expanded = '';
  tab.document.dataset.language = file.language; tab.document.dataset.mode = file.mode;
  if (readDictionary) changeMarkdownMode(tab, 'reading');
  if (tab.id === activeId) {
    desktopAction('home');
    update();
    if (revision === tab.focusRevision || tab.document.contains(document.activeElement) || document.activeElement === document.body) {
      if (options.edit && tab.editor) tab.editor.focus();
      else focusCurrent(tab);
    }
  }
  emit('open', file); return true;
}
function beginFileOpen(tab) {
  const generation = tab.openGeneration = (tab.openGeneration || 0) + 1;
  return () => tab.openGeneration === generation && tabs.includes(tab);
}
function scheduleAutosave(tab) {
  clearTimeout(tab.autosaveTimer);
  if (!tab.dirty || tab.movingFile || tab.config.values.autosave === 'false' || tab.autosaveError) return;
  tab.autosaveTimer = setTimeout(() => save(tab).catch(error => {
    tab.autosaveError = error.message;
    if (active() === tab) update();
    notice(`Autosave paused: ${error.message}`);
  }), 700);
}
async function flushAutosave(tab) {
  if (!tab.dirty || tab.config.values.autosave === 'false' || tab.autosaveError) return;
  try { await save(tab); }
  catch (error) { tab.autosaveError = error.message; if (active() === tab) update(); notice(`Autosave paused: ${error.message}`); }
}
function save(tab = active(), force = false) {
  if (!tab?.editor) return Promise.resolve();
  if (tab.movingFile) return moveFinished.then(() => save(tab, force));
  clearTimeout(tab.autosaveTimer);
  const file = tab.file, editor = tab.editor;
  const operation = (tab.saveQueue || Promise.resolve()).catch(() => {}).then(async () => {
    if (tab.file !== file || tab.editor !== editor) return;
    const text = editor.state.doc.toString();
    const content = file.newline === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
    const state = await call('file:save', file.linkPath || file.path, content, file.modified, force);
    Object.assign(file, state, { content });
    tab.dirty = editor.state.doc.toString() !== text; tab.autosaveError = null;
    if (tab.id === activeId) update();
    emit('save', file); scheduleAutosave(tab);
  });
  tab.saveQueue = operation;
  return operation;
}
async function closeTab(id = activeId) {
  const tab = tabs.find(item => item.id === id);
  if (!tab || tab.closing) return;
  tab.closing = true;
  try {
    if (!await mayReplace(tab)) return;
    await call('focus:close', id);
    const index = tabs.indexOf(tab);
    const order = visibleTabIds(), position = order.indexOf(id);
    closedTabs.push({ cwd: tab.cwd, file: tab.file?.path, focusView: focusViews.has(tab.focusView) ? 'document' : tab.focusView, showFiles: tab.showFiles, showTerminal: tab.showTerminal, position });
    if (closedTabs.length > 30) closedTabs.shift();
    clearDocument(tab);
    disposeFocusView(tab);
    for (const session of tab.terminals) session.terminal?.dispose();
    tab.eternalSession?.terminal?.dispose();
    tab.eternalSession?.container.remove();
    tab.document.remove();
    tab.terminalElement.remove();
    tabs.splice(index, 1);
    const selected = activeId === id;
    const right = tabs[index];
    const firstNative = boot.binnamon && !right && order.find(id => id !== 'desktop' && nativeTabs.has(id));
    const neighbor = firstNative || (order[position + 1] ?? order[position - 1]);
    if (selected && !right && !sharedDesktopTabs) $('#tabs').dispatchEvent(new Event('yhwh:activate-first-native-tab'));
    if (!tabs.length) await newWelcomeTab(tab.cwd, id);
    else if (selected) activate((tabs.find(item => item.id === neighbor) || right || tabs.at(-1)).id);
    else update();
    if (selected && externalTab === null && nativeTabs.has(neighbor)) selectStripTab(neighbor);
    emit('close', { id });
  } finally { tab.closing = false; }
}
async function newWelcomeTab(directory, previousId) {
  try { await newTab(directory); }
  catch (error) {
    if (directory === boot.home) throw error;
    if (activeId === previousId) await newTab(boot.home);
  }
}
async function showBinnamonWelcome() {
  const tab = active();
  if (tab && !tab.file && !tab.initialView && tab.focusView === 'document' && tab.expanded !== 'files' && tab.expanded !== 'terminal') {
    focusCurrent(tab);
    return;
  }
  try { await newWelcomeTab(tab?.cwd || boot.home, activeId); }
  catch (error) { notice(error.message); }
}
async function reopenTab() {
  const state = closedTabs.pop(); if (!state) return;
  const tab = await newTab(state.cwd);
  if (state.file) await openFile(state.file, tab);
  Object.assign(tab, { focusView: state.focusView, showFiles: state.showFiles, showTerminal: state.showTerminal });
  const order = visibleTabIds(), from = order.indexOf(tab.id);
  const position = Math.min(state.position, order.length - 1);
  reorderTab(tab.id, position + Number(from < position));
  update();
}

function reorderTab(id, gap) {
  const order = visibleTabIds(), from = order.indexOf(id);
  if (from < 0 || !Number.isInteger(gap) || gap < 0 || gap > order.length || tabDestination(from, gap) === from) return false;
  const next = order[gap];
  stripOrder.splice(stripOrder.indexOf(id), 1);
  stripOrder.splice(next ? stripOrder.indexOf(next) : stripOrder.length, 0, id);
  const workspace = new Map(tabs.map(tab => [tab.id, tab]));
  tabs.splice(0, tabs.length, ...stripOrder.filter(id => workspace.has(id)).map(id => workspace.get(id)));
  tabTitles();
  emit('tab-order', visibleTabIds());
  return true;
}

function moveTab(delta) {
  const id = nativeTabs.has(externalTab) ? externalTab : activeId;
  const order = visibleTabIds(), next = order.indexOf(id) + delta;
  if (next >= 0 && next < order.length && (!boot.binnamon || nativeTabs.has(id) === nativeTabs.has(order[next]))) {
    reorderTab(id, next + Number(delta > 0));
  }
}

function selectStripTab(id) {
  if (nativeTabs.has(id)) {
    if (id !== 'desktop') sendDesktopAction({ action: 'activate', id });
  } else if (tabs.some(tab => tab.id === id)) {
    sendDesktopAction({ action: 'home', ifNative: true });
    activate(id);
  }
}

function stepTab(delta) {
  const order = visibleTabIds(), index = order.indexOf(nativeTabs.has(externalTab) ? externalTab : activeId);
  selectStripTab(order[(index + order.length + delta) % order.length]);
}

function closeStripTab(id) {
  if (nativeTabs.has(id)) return sendDesktopAction(id === 'desktop' ? { action: 'welcome' } : { action: 'close', id });
  return closeTab(id);
}
const names = namesUI({
  modal, call, active, escape, notice, within: (directory, root) => withinPath(directory, root),
  displayDirectory: homeRelativePath,
  mobile: () => boot.interface === 'mobile',
  resolveDirectory(value, tab) {
    if (value === '~') return homeDirectory(tab);
    if (value.startsWith('~/')) return join(homeDirectory(tab), value.slice(2));
    return join(tab.cwd, value);
  },
  async open(result, tab, { keepDirectory, keepDraft } = {}) {
    if (!tabs.includes(tab)) return;
    if (tab.worldRoot && !withinPath(result.path, tab.worldRoot)) {
      tab = await newTab(result.directory ? result.path : parent(result.path));
    }
    if (result.directory) return navigateFiles(result.path, tab);
    await refresh(tab);
    if (keepDraft) {
      await flushAutosave(tab);
      if (tab.dirty && tab !== active()) return;
    }
    await openFile(result.path, tab, { edit: true, keepDirectory, newTab: keepDraft && tab.dirty && tab === active() });
  },
});
function selectedDirectory(tab) {
  const selected = [...tab.selected];
  if (selected.length > 1) throw new Error('Select one directory.');
  const row = selected.length ? $('#file-list').querySelector(`[data-path="${CSS.escape(selected[0])}"]`) : null;
  return row?.dataset.directory === 'true' && row.dataset.parent !== 'true' ? selected[0] : tab.cwd;
}
async function openFolderView(directory) {
  const tab = await newTab(directory);
  try {
    Object.assign(tab, await call('world:enter', tab.id, directory));
    tab.history = [tab.cwd];
    tab.historyIndex = 0;
    tab.showFiles = true;
    update();
    return tab;
  } catch (error) { await closeTab(tab.id); throw error; }
}
function directoryActions() {
  const trigger = $('#files [data-command="directory-actions"]');
  const tab = active();
  const directories = [
    [`Home · ${pathSpelling(homeDirectory(tab), tab)}`, 'home'],
    ['Root · /', 'root-directory'],
  ];
  const actions = ['location', 'cwd-set', 'anchor-set', 'root-set', 'refresh', 'shell-directory-help'];
  showDirectoryMenu('Directory actions', [...directories, ...actions.map(id => [commands.get(id).name, id])]
    .map(([label, id]) => [label, () => run(id)]), { trigger });
}
function shellDirectoryHelp() {
  const tab = active();
  const directories = [
    ['.', 'Current directory. Change it with cd or the expanded Files location field.', tab.cwd],
    ['~', 'Home directory. Open it from directory actions.', homeDirectory(tab)],
    ['@', 'Working bookmark for this tab. Choose Set @ here in Files to update it.', tab.anchor],
    ['/', 'Root of this view. Use Open folder as / to open a folder view in a new tab.', tab.worldRoot || tab.systemRoot],
  ];
  const mobile = boot.interface === 'mobile';
  const note = mobile ? 'The Initial runs pipes, commands, and scripts in the folders you can access in Files.'
    : 'The terminal runs under your operating-system account. You can also choose the Initial from the Terminal menu.';
  const dialog = modal('Shell directories', `<dl class="shell-directory-help">${directories.map(([symbol, label, directory]) =>
    `<dt><code>${symbol}</code> ${escape(label)}</dt><dd><code>${escape(pathSpelling(directory, tab))}</code></dd>`).join('')}</dl>
    <p>${escape(note)}</p><button type="button" data-open-shell>Open shell</button>`);
  dialog.querySelector('[data-open-shell]').onclick = () => {
    dialog.close();
    run(mobile ? 'initial' : 'focus-terminal');
  };
}
async function renameFile(filename = active()?.file?.path) {
  if (!filename) return;
  const name = await promptText(ui("rename"), ui("name"), basename(filename));
  if (!name || name === basename(filename)) return;
  await renameTo(filename, name);
}
async function renameTo(filename, name) {
  if (!name.trim() || /[/\\]/.test(name) || ['.', '..'].includes(name)) throw new Error(ui("use-a-filename-without-slashes-"));
  await moveItems([{ source: filename, destination: join(parent(filename), name) }]);
}
const withinPath = (value, root) => value === root || value?.startsWith(boot.platform === 'win32'
  ? root.replace(/[/\\]$/, '') + (root.includes('\\') ? '\\' : '/')
  : root.replace(/\/$/, '') + '/');
const moveRoots = paths => [...new Set(paths)].filter(filename => !paths.some(other => other !== filename && withinPath(filename, other)));
let movingFiles = false, moveFinished = Promise.resolve();
async function remapMovedTabs(items, rename = false) {
  const remap = value => {
    const item = items.find(({ source }) => withinPath(value, source));
    return item ? item.destination + value.slice(item.source.length) : value;
  };
  for (const tab of tabs) {
    const selected = new Set([...tab.selected].map(remap));
    const cursor = remap(tab.fileCursor), selectionAnchor = remap(tab.fileSelectionAnchor);
    tab.history = tab.history.map(remap);
    tab.folders = new Map([...tab.folders].map(([filename, folder]) => [remap(filename), folder]));
    const nextCwd = remap(tab.cwd);
    const cwdMoved = nextCwd !== tab.cwd;
    for (const session of tab.terminals) session.cwd = remap(session.cwd);
    if (cwdMoved) {
      try { await navigate(nextCwd, tab, false); }
      catch (error) { if (!rename) throw error; notice(error.message); }
    }
    if (rename || !cwdMoved) {
      tab.selected = selected;
      tab.fileCursor = cursor;
      tab.fileSelectionAnchor = selectionAnchor;
    }
    const nextAnchor = remap(tab.anchor);
    if (rename && nextAnchor !== tab.anchor) {
      try { tab.anchor = await call('@-set', tab.id, nextAnchor); }
      catch (error) { notice(error.message); }
    }
    const filename = remap(tab.file?.path);
    if (filename === tab.file?.path) continue;
    tab.file.path = filename;
    tab.file.name = basename(filename);
    tab.document.dataset.filename = filename;
    try {
      const updated = await call('file:read', filename);
      tab.file.linkPath = updated.linkPath;
      // Keep a stale version stale if an external edit preceded the move.
      if (updated.content === tab.file.content) tab.file.modified = updated.modified;
      tab.file.mime = updated.mime;
      if (tab.editor) await changeDocumentLanguage(tab, tab.file.languageSelection, updated.language);
    } catch (error) {
      if (!rename) throw error;
      notice(error.message);
    }
  }
}
async function moveItems(items, { rename = false, tab: sourceTab = active() } = {}) {
  if (movingFiles) throw new Error('Wait for the current move to finish.');
  items = items.filter(item => item.source !== item.destination);
  if (!items.length) return;
  for (const { source, destination } of items) {
    if (withinPath(destination, source)) throw new Error('Cannot move a folder into itself.');
  }
  if (new Set(items.map(item => item.destination)).size !== items.length) throw new Error('The selected items have the same destination name.');
  movingFiles = true;
  let finishMove;
  moveFinished = new Promise(resolve => { finishMove = resolve; });
  const affected = tabs.filter(tab => items.some(item => withinPath(tab.file?.path, item.source)));
  for (const tab of affected) { tab.movingFile = true; clearTimeout(tab.autosaveTimer); }
  try {
    await Promise.all(affected.map(tab => tab.saveQueue?.catch(() => {})));
    const list = directory => call('directory:list', sourceTab.id, directory, { hidden: true });
    const move = (source, destination) => call('file:move', source, destination, rename ? { rename: true } : undefined);
    if (rename) {
      await checkRenames(items, { list, basename, parent, join, within: withinPath, platform: boot.platform });
      try {
        await applyRenames(items, { move, platform: boot.platform,
          temporaryPath: source => join(parent(source), `.yhwh-rename-${randomUUID()}`),
        });
      } catch (error) {
        if (error.recovery) {
          await remapMovedTabs([...error.recovery].map(([source, destination]) => ({ source, destination })), true);
        }
        throw error;
      }
      await remapMovedTabs(items, true);
      return;
    }
    // Check the whole selection before moving any item. The bridge continues
    // checking for collisions at the time of each move.
    for (const { destination } of items) {
      const entries = await list(parent(destination));
      if (entries.some(entry => entry.name === basename(destination))) throw new Error(`A file named ${basename(destination)} already exists.`);
    }
    for (const item of items) {
      await move(item.source, item.destination);
      await remapMovedTabs([item]);
    }
  } finally {
    movingFiles = false;
    finishMove();
    for (const tab of affected) { tab.movingFile = false; scheduleAutosave(tab); }
    await Promise.all(tabs.map(tab => refresh(tab).catch(error => notice(error.message))));
    update();
  }
}
async function moveToDirectory(paths, directory) {
  await moveItems(moveRoots(paths).map(source => ({ source, destination: join(directory, basename(source)) })));
}
async function moveFile(filename) {
  const directory = await call('choose', 'directory', active().cwd);
  if (directory) await moveToDirectory([filename], directory);
}
function selectedPaths(tab = active()) { return [...tab.selected].filter(filename => filename !== parent(tab.cwd) && filename !== tab.worldRoot); }
async function pasteFiles() {
  if (!clipboardFiles) return;
  if (clipboardFiles.cut) { await moveToDirectory(clipboardFiles.paths, active().cwd); clipboardFiles = null; }
  else for (const filename of moveRoots(clipboardFiles.paths)) await call('file:copy', filename, join(active().cwd, basename(filename)));
  await refresh();
}
async function trashFiles(paths = selectedPaths()) {
  if (!paths.length) return;
  if (await choose(ui("move-to-trash"), boot.interface === 'mobile' ? `Move ${paths.length} item(s) to the workspace’s hidden .Trash folder?` : ui("move-item-s-to-the-desktop-trash-", paths.length), [ui("move-to-trash"), ui("cancel")]) !== 0) return;
  for (const filename of paths) {
    const within = value => value === filename || value?.startsWith(filename + '/');
    const affected = tabs.filter(tab => within(tab.file?.path));
    for (const tab of affected) if (!await mayReplace(tab)) return;
    for (const tab of affected) clearTimeout(tab.autosaveTimer);
    await call('file:trash', filename);
    for (const tab of affected) { clearDocument(tab); tab.file = null; tab.dirty = false; tab.autosaveError = null; welcome(tab); }
    for (const tab of tabs) if (within(tab.cwd)) await navigate(parent(filename), tab);
  }
  active().selected.clear(); await Promise.all(tabs.map(tab => refresh(tab))); update();
}

function settings(category = 'appearance', recent) {
  const tab = active(), values = tab.config.values;
  const mobile = boot.interface === 'mobile';
  const keyControls = Object.entries(panelKeys).filter(([, spec]) => !mobile || spec.panel === 'files');
  const row = (label, description, control) => `<label class="setting-row"><span><strong>${label}</strong><small>${description}</small></span>${control}</label>`;
  const number = (key, min, max) => `<input type="number" name="${key}" min="${min}" max="${max}" value="${escape(values[key])}">`;
  const toggle = key => `<input type="checkbox" role="switch" name="${key}" ${(key === 'narrative' ? presence.enabled || values[key] === 'true' : values[key] === 'true') ? 'checked' : ''}>`;
  const fields = group => Object.entries(workspaceSettings[group]).map(([key, spec]) => {
    const control = spec.type === 'boolean' ? toggle(key)
      : spec.choices ? `<select name="${key}">${Object.entries(spec.choices).map(([value, name]) =>
        `<option value="${value}" ${values[key] === value ? 'selected' : ''}>${name}</option>`).join('')}</select>`
      : spec.type === 'text' ? `<input name="${key}" value="${escape(values[key] || '')}" autocomplete="off" spellcheck="false">`
      : number(key, spec.min, spec.max);
    return row(spec.label, spec.description, control);
  }).join('');
  const modeSetting = inSamuelMode() ? '<p>Samuel mode is active in this sandboxed session.</p>'
    : row('Free YHWH-ness', 'Preview a voice in the workspace.', `<input type="range" name="energy" min="0" max="${freeMaximum}" value="${defaultEnergy(tab.config)}" aria-label="Free YHWH-ness">`);
  const eternalSettings = mobile
    ? '<p>Use Eternal for local workspace help. Live agent sessions run on a Unix host.</p><div class="shell-settings-actions"><button type="button" data-command="eternal">Open Eternal</button><button type="button" data-command="mobile-connect">Desktop Eternal guide</button></div>'
    : `${fields('eternal')}<p class="muted">Changes apply to new Eternal sessions. Samuel uses Codex.${boot.samuel ? ' This host enforces read-only tools.' : ''}</p>`;
  const dialog = modal('Settings', `<form id="settings-form" class="settings-layout"><nav aria-label="Settings categories"><button type="button" data-category="appearance" aria-pressed="true">Appearance</button><button type="button" data-category="profiles" aria-pressed="false">Profiles</button><button type="button" data-category="files" aria-pressed="false">Files & editor</button><button type="button" data-category="hotkeys" aria-pressed="false">Hotkeys</button><button type="button" data-category="keys" aria-pressed="false">Pane sizing</button><button type="button" data-category="presence" aria-pressed="false">Presence</button><button type="button" data-category="terminal" aria-pressed="false">Terminal</button><button type="button" data-category="initial" aria-pressed="false">Initial</button><button type="button" data-category="eternal" aria-pressed="false">Eternal</button><button type="button" data-category="advanced" aria-pressed="false">Advanced</button></nav><div class="settings-content">
    <section data-section="appearance"><h3>Appearance</h3>${row('Interface size', 'Text throughout the app, in pixels.', number('ui_font_size',14,24))}${row('Editor size', 'Give your words some room.', number('font_size',12,36))}${boot.nativeTerminal ? '' : row('Terminal size', 'Shell text, in pixels.', number('terminal_font_size',12,28))}${boot.capabilities?.terminal === false ? '' : fields('terminal')}${window.YHWH?.three ? row('Impossible surfaces', 'Brief melting type and elastic windows. Paused while typing; respects reduced motion.', `<input type="checkbox" role="switch" name="spatial_effects" ${values.spatial_effects !== 'false' && !['0','false'].includes(values.motion) ? 'checked' : ''}>`) : ''}</section>
    <section data-section="profiles" hidden></section>
    <section data-section="files" hidden><h3>Files & editor</h3>${fields('files')}<p class="muted">Other attachments open with your system’s preferred app.</p><p class="muted">Markdown opens in Live Preview. Use Ctrl+E for Source, Ctrl+R for Reading, or choose a view from the toolbar. The language picker controls automatic syntax highlighting.</p><p class="muted">${mobile ? 'Tap a folder to unfold it, then tap it again to enter.' : 'Click to select. Double-click or press Enter to open. Use the chevron to unfold a folder.'} Switch between icons and the list in the Files toolbar.</p></section>
    <section data-section="presence" hidden><h3>Presence</h3>${modeSetting}${fields('presence')}<p><button type="button" data-command="narrative">Continue the walk →</button></p><details class="divine-aside"><summary>Land registry</summary>${word('landRegistry')}</details></section>
    <section data-section="hotkeys" class="hotkeys" hidden></section>
    <section data-section="keys" hidden><h3>Pane sizing</h3><p class="muted">Enter a combination such as Alt+Shift+L, or use <code>off</code> to disable it. Hotkeys saves bindings across folders. These settings can also be scoped to a directory.</p>
      ${fields('keys')}
      ${keyControls.map(([id, spec]) => row(spec.label, spec.incremental ? 'Adjust the split a little.' : 'Step between hidden, split and maximized.', `<input name="key_${id}" value="${escape((values['key_' + id] || spec.key).replaceAll('/', '+'))}" autocomplete="off" spellcheck="false">`)).join('')}
    </section>
    <section data-section="terminal" hidden><h3>Terminal</h3><div data-shell-settings></div></section>
    <section data-section="initial" hidden><h3>Initial</h3>${fields('initial')}
      <div class="shell-settings-actions"><button type="button" data-command="initial">Open Initial</button><button type="button" data-command="initial-rc">Edit Letters file</button><button type="button" data-command="initial-dot-settings">Gesture dot</button></div>
      <h4>Unix basics</h4><div data-unix-basics></div></section>
    <section data-section="eternal" hidden><h3>Eternal</h3>${eternalSettings}</section>
    <section data-section="advanced" hidden><h3>Advanced</h3><p class="muted">Ordinary shell configuration. Bring your own tools.</p>${row('Background', 'Image path', `<input name="bg" value="${escape(values.bg || '')}">`)}${row('Stylesheet', 'CSS path', `<input name="stylesheet" value="${escape(values.stylesheet || '')}">`)}${row('Plugins', 'Directory paths as a JSON array', `<input name="plugins" value="${escape(values.plugins || '[]')}">`)}${boot.interface === 'mobile' ? '' :
      row('Your email address', 'The sender address and where YHWH sends mail to you.', `<input type="email" name="mail_self" value="${escape(values.mail_self || '')}">`) +
      row('Outgoing mail command', 'A configured sendmail-compatible executable, such as /usr/sbin/sendmail.', `<input name="mail_transport" value="${escape(values.mail_transport || '')}">`)}<p><button type="button" data-edit-config>Edit rc file</button><button type="button" data-reload-config>Reload</button></p><small>${escape(tab.config.userDirectory)}/rc</small>${tab.config.warnings.map(w => `<p class="warning">${escape(w)}</p>`).join('')}</section>
    <footer><label>Apply to <select name="_scope"><option value="/">Everywhere</option><option value="${escape(tab.cwd)}">This directory and children</option></select></label><button class="primary" type="submit">Save settings</button></footer></div></form>`);
  const backgrounds = Object.entries(genesisBackgrounds).map(([value, label]) =>
    `<option value="${value}" ${values.genesis_background === value ? 'selected' : ''}>${label}</option>`).join('');
  dialog.querySelector('[data-section="appearance"] h3').insertAdjacentHTML('afterend',
    row('Genesis background', 'Choose the artwork on the Genesis welcome screen.', `<select name="genesis_background">${backgrounds}</select>`));
  const defaultDirectoryHelp = mobile && boot.platform === 'android'
    ? 'Leave blank to start in shared storage when access is granted.'
    : 'Leave blank to open your home directory.';
  dialog.querySelector('[data-section="files"] h3').insertAdjacentHTML('afterend', row('Default directory', defaultDirectoryHelp, `<input name="default_directory" value="${escape(boot.defaultDirectory)}" autocomplete="off" spellcheck="false">`));
  const presenceSettings = dialog.querySelector('[data-section="presence"]');
  presenceSettings.insertAdjacentHTML('beforeend', '<p><button type="button" data-command="merch-setup">Merch store setup</button></p>');
  addGenesisTranslation(presenceSettings);
  dialog.querySelector('[data-section="advanced"] h3').insertAdjacentHTML('afterend',
    mobile || boot.platform === 'win32'
      ? '<p>The installation prefix and app log are managed on a Unix host.</p>'
      : '<p><button type="button" data-shell-install>Shell &amp; installation</button></p>');
  const shellInstall = dialog.querySelector('[data-shell-install]');
  if (shellInstall) shellInstall.onclick = () => { dialog.close(); run('manage-bshrc'); };
  if (boot.interface === 'mobile') {
    dialog.querySelector('[name="terminal_font_size"]').closest('label').hidden = true;
    dialog.querySelector('[name="pdf_open"]').closest('label').querySelector('small').textContent = boot.platform === 'android'
      ? 'Preview here, or open in a system app. Choose once for all PDFs or ask each time.'
      : 'Preview here, or export/share through your device. Choose once for all PDFs or ask each time.';
    dialog.querySelector('[data-section="files"] p.muted').textContent = boot.platform === 'android'
      ? 'Other attachments open in a system app or the share sheet.'
      : 'Other attachments use your device’s export/share sheet.';
    dialog.querySelector('[data-section="advanced"] p.muted').textContent = 'Settings are saved on this device. Image and CSS paths refer to your YHWH workspace.';
    dialog.querySelector('[data-edit-config]').hidden = true;
    dialog.querySelector('[name="plugins"]').closest('label').hidden = true;
    dialog.querySelector('[data-section="advanced"] > small').insertAdjacentHTML('beforebegin',
      row('Stripe Payment Link', 'The public checkout URL for Burnt Offering and Seed funding.', `<input type="url" name="stripe_payment_link" value="${escape(values.stripe_payment_link || '')}" placeholder="https://buy.stripe.com/…">`));
    dialog.querySelector('[data-section="advanced"] > small').textContent = 'Bundled plugins are included automatically.';
  }
  let focusHotkeys;
  let profilesMounted = false, terminalMounted = false;
  const launch = action => { dialog.close(); return action(); };
  const unixHost = !mobile && boot.platform !== 'win32';
  function selectSection(name) {
    for (const section of dialog.querySelectorAll('[data-section]')) section.hidden = section.dataset.section !== name;
    for (const item of dialog.querySelectorAll('[data-category]')) item.setAttribute('aria-pressed', String(item.dataset.category === name));
    dialog.querySelector('.settings-content > footer').hidden = ['hotkeys', 'profiles', 'terminal'].includes(name) || (mobile && name === 'eternal');
    if (name === 'profiles' && !profilesMounted) {
      profiles.mount(dialog.querySelector('[data-section="profiles"]'));
      profilesMounted = true;
    }
    if (name === 'hotkeys') {
      focusHotkeys ||= mountHotkeys(dialog.querySelector('.hotkeys'), {
        active, call, refresh: refreshKeySettings, commands, escape, notice, openFile, newTab, mobile,
        videoKeys: () => videoShortcuts(active().config),
      });
      focusHotkeys(recent);
      recent = undefined;
    }
    if (name === 'terminal' && !terminalMounted) {
      mountTerminalSettings(dialog.querySelector('[data-shell-settings]'), {
        request: (...args) => call('shell:settings', ...args), report: error => notice(error.message),
        unavailable: !unixHost && (mobile
          ? 'This device uses the Initial over app files and folders you grant. Login shells, chsh, and host startup files require a Unix host.'
          : 'Login shells, chsh, and Unix startup files require a Unix host.'),
        openFile: filename => launch(async () => openFile(filename, await newTab(parent(filename)), { edit: true })),
        openInitial: () => launch(() => run('initial')), places: () => launch(() => run('places')),
        livePath: () => call('shell:prefix', tab.id, 'layout').then(state => state.path),
      });
      terminalMounted = true;
    }
  }
  mountUnixBasics(dialog.querySelector('[data-unix-basics]'), {
    practice: source => launch(() => window.YHWH.initial.practice(source)),
    runTerminal: unixHost ? source => launch(() => window.YHWH.initial.runShell(source)) : undefined,
    terminalSettings: () => selectSection('terminal'), report: error => notice(error.message),
  });
  for (const button of dialog.querySelectorAll('[data-section="initial"] [data-command], [data-section="eternal"] [data-command]')) {
    button.onclick = () => dialog.close();
  }
  for (const button of dialog.querySelectorAll('[data-category]')) button.onclick = () => selectSection(button.dataset.category);
  selectSection(category);
  dialog.querySelector('[data-edit-config]').onclick = async () => { dialog.close(); const filename = await call('config:open'); await openFile(filename); };
  dialog.querySelector('[data-reload-config]').onclick = async () => { pluginKey = ''; await call('config:reload'); await refresh(); for (const item of tabs) scheduleAutosave(item); dialog.close(); notice(ui("configuration-reloaded-")); };
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (dialog.querySelector('.settings-content > footer').hidden) return;
    try {
      const data = Object.fromEntries(new FormData(event.target)), scope = data._scope; delete data._scope;
      if (data.stripe_payment_link && !stripePaymentLinkPattern.test(data.stripe_payment_link)) throw new Error('Enter a Stripe Payment Link beginning with https://buy.stripe.com/.');
      let startDirectory = data.default_directory.trim();
      delete data.default_directory;
      if (startDirectory !== (boot.defaultDirectory || '') && startDirectory) {
        const destination = startDirectory === '~' ? boot.home : join(boot.home, startDirectory.replace(/^~\//, ''));
        const info = await call('path:stat', destination);
        if (!info.directory) throw new Error('Choose an existing default directory.');
        if (mobile) startDirectory = info.path;
      }
      const assignedKeys = new Set();
      for (const [id, { key }] of keyControls) {
        const name = 'key_' + id, value = data[name].trim();
        const combo = value.toLowerCase() === 'off' ? 'off' : value ? canonical(value.replace(/\s+/g, '').replaceAll('+', '/')) : key;
        if (combo !== 'off' && assignedKeys.has(combo)) throw new Error(`Choose a different panel shortcut for ${combo.replaceAll('/', '+')}.`);
        if (combo !== 'off') assignedKeys.add(combo);
        if (combo === (values[name] || key)) delete data[name];
        else data[name] = combo === key ? '' : combo;
      }
      for (const group of Object.values(workspaceSettings)) for (const [key, spec] of Object.entries(group)) {
        const control = event.target.elements[key];
        if (spec.type === 'boolean' && control) data[key] = String(control.checked);
      }
      if ('backend_agent' in data) {
        data.backend_agent = data.backend_agent.trim();
        if (!data.backend_agent) throw new Error('Enter a backend agent executable.');
      }
      if (event.target.elements.spatial_effects) { data.spatial_effects = String(event.target.elements.spatial_effects.checked); data.motion = event.target.elements.spatial_effects.checked ? '1' : '0'; }
      const selectedEnergy = Number(data.energy);
      const changedEnergy = 'energy' in data && !inSamuelMode(tab) && selectedEnergy !== defaultEnergy(tab.config);
      if (changedEnergy) {
        if (!Number.isInteger(selectedEnergy) || selectedEnergy < 0 || selectedEnergy > freeMaximum)
          throw new Error(`YHWH-ness must be between 0 and ${freeMaximum}.`);
        data.mode = levelAt(selectedEnergy).id;
      } else delete data.energy;
      if (data.plugins) { const parsed = JSON.parse(data.plugins); if (!Array.isArray(parsed)) throw new Error(ui("plugins-must-be-a-json-array-")); }
      if (data.layout) JSON.parse(data.layout);

      for (const [key, min, max] of [['ui_font_size',14,24], ['font_size',12,36], ['terminal_font_size',12,28], ['panel_resize_pixels',1,500]]) if (!Number.isFinite(Number(data[key])) || Number(data[key]) < min || Number(data[key]) > max) throw new Error(`${key} must be between ${min} and ${max}.`);
      if (boot.terminalAppearance?.fontSize && !tab.config.origins.terminal_font_size && data.terminal_font_size === values.terminal_font_size) delete data.terminal_font_size;
      temporaryEnergy = undefined;
      if (startDirectory !== (boot.defaultDirectory || '')) {
        if (scope === '/') data.default_directory = startDirectory;
        else await call('settings:save', { default_directory: startDirectory }, '/');
      }
      await call('settings:save', data, scope);
      if (changedEnergy && edition.selected) saveEdition({ ...edition, selected: undefined });
      boot.defaultDirectory = startDirectory;
      syncPresence();
      if (data.inbox === 'false' && presence.mailUse) delete presence.mailUse.pending;
      presence.enabled = data.narrative === 'true'; savePresence(); await Promise.all(tabs.map(tab => refresh(tab))); for (const item of tabs) scheduleAutosave(item); dialog.close();
    } catch (error) { notice(error.message); }
  };
}
function languageMenu() {
  if (languagePicker.closest('[hidden]')) return;
  languagePicker.focus();
  if (navigator.userActivation?.isActive) languagePicker.showPicker?.();
}

async function changeDocumentLanguage(tab, selection, detected) {
  const { file, editor } = tab;
  const request = file.languageRequest = Symbol();
  const stillCurrent = () => tab.file === file && tab.editor === editor && file.languageRequest === request;
  if (!detected && selection === 'auto') {
    const updated = await call('file:read', file.path).catch(() => null);
    if (!stillCurrent()) return;
    if (updated?.kind === 'text') {
      detected = updated.language;
      file.mime = updated.mime;
    }
  }
  detected ||= file.detectedLanguage;
  const name = selection === 'auto' ? detected : selection;
  const changesLanguage = file.language !== name;
  const support = changesLanguage ? await loadEditorLanguage(name) : null;
  if (!stillCurrent()) return;
  file.languageSelection = selection;
  file.detectedLanguage = detected;
  if (!changesLanguage) {
    if (tab === active()) updateEditorStatus(tab);
    return;
  }
  const mode = name === 'markdown' ? tab.markdownEditMode : 'source';
  file.language = name;
  tab.document.dataset.language = name;
  applyDocumentStyle(tab.document, name === 'markdown' ? editor.state.doc.toString() : '');
  setLanguage(editor, name, mode, followLink, support);
  changeMarkdownMode(tab, mode, false);
}

function languageWhy() {
  const tab = active(), file = tab?.file;
  if (!tab?.editor || file.languageSelection === 'auto') return;
  const { language, detectedLanguage, mime } = file;
  const extension = fileExtension(file.name);
  const dialog = modal(ui('why-this-language'), ui('language-feedback-form', escape(languageLabel(language)),
    escape(languageLabel(detectedLanguage)), escape(mime), extension
      ? ui('language-rule-extension-options', escape(extension)) : ''));
  const form = dialog.querySelector('form'), { explanation, remember } = form.elements;
  explanation.value = file.languageReasons.get(language) || '';
  form.querySelector('[data-cancel]').onclick = () => dialog.close();
  explanation.focus();
  explanation.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && ['Enter', 's'].includes(event.key)) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const saveButton = form.querySelector('[type="submit"]');
    const errorMessage = form.querySelector('[role="alert"]');
    if (saveButton.disabled) return;
    const reason = explanation.value, scope = remember.value;
    if (!reason.trim() && scope === 'no') { errorMessage.textContent = ui('language-explanation-needed'); return; }
    saveButton.disabled = true;
    errorMessage.textContent = '';
    try {
      if (reason.trim() && file.languageReasons.get(language) !== reason) {
        await call('editor:language-feedback', { filename: file.path, mime, detected: detectedLanguage, selected: language, explanation: reason });
        file.languageReasons.set(language, reason);
      }
      if (scope !== 'no') await call('editor:language-rule', file.path, language, scope);
      if (form.isConnected) dialog.close();
      notice(ui('language-feedback-saved'));
    } catch (error) {
      errorMessage.textContent = error.message;
    } finally { saveButton.disabled = false; }
  };
}
async function viewMode() {
  const tab = active(); if (!tab?.editor || tab.focusView !== 'document') return;
  if (tab.file.language === 'markdown') {
    if (tab.file.mode === 'reading') return changeMarkdownMode(tab, tab.markdownEditMode);
    return readingView();
  }
  if (!['json', 'html'].includes(tab.file.language)) return;
  const text = await formatText(tab.editor.state.doc.toString(), tab.file.language);
  tab.editor.dispatch({ changes: { from: 0, to: tab.editor.state.doc.length, insert: text } });
  focusCurrent(tab);
}
function toggleMarkdownSource() {
  const tab = active(); if (tab?.file?.language !== 'markdown' || !tab.editor || tab.focusView !== 'document') return;
  const mode = tab.file.mode === 'source' ? 'live' : 'source';
  changeMarkdownMode(tab, mode);
}
function changeMarkdownMode(tab, mode, reconfigure = true) {
  const editor = tab.document.querySelector('.editor-host');
  const reading = tab.document.querySelector('.reading-view');
  const leavingReading = !reading.hidden;
  if (mode === 'reading') {
    const ratio = tab.editor.scrollDOM.scrollTop / Math.max(1, tab.editor.scrollDOM.scrollHeight - tab.editor.scrollDOM.clientHeight);
    const text = tab.editor.state.doc.toString();
    reading.innerHTML = (tab.file.dictionary && renderDictionary(text))
      || renderMarkdown(text, tab.file.linkPath || tab.file.path, 'document');
    highlightMarkdownBlocks(reading);
    reading.tabIndex = 0; reading.setAttribute('aria-label', 'Reading view');
    reading.hidden = false;
    reading.scrollTop = ratio * (reading.scrollHeight - reading.clientHeight);
  } else {
    tab.markdownEditMode = tab.file.language === 'markdown' ? mode : tab.markdownEditMode;
    if (reconfigure) setEditorMode(tab.editor, tab.file.language, mode, followLink);
    reading.hidden = true;
  }
  editor.hidden = mode === 'reading';
  tab.document.dataset.mode = tab.file.mode = mode;
  update(); emit('view', tab);
  if (active() === tab) {
    if (leavingReading && mode !== 'reading') tab.editor.requestMeasure();
    focusCurrent(tab);
  }
}
function readingView() {
  const tab = active(); if (!tab?.editor || tab.file.language !== 'markdown' || tab.file.mode === 'reading') return;
  tab.focusView = 'document';
  changeMarkdownMode(tab, 'reading');
}
function chooseViewMode() {
  const tab = active();
  if (!tab?.editor || tab.file.language !== 'markdown') return viewMode();
  const dialog = modal('Markdown view', '<div class="menu-list"><button data-mode="live">Live Preview</button><button data-mode="source">Source</button><button data-mode="reading">Reading</button></div>');
  for (const button of dialog.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === tab.file.mode));
    button.onclick = () => { dialog.close(); changeMarkdownMode(tab, button.dataset.mode); };
  }
}
function showDirectoryMenu(title, items, { trigger, point } = {}) {
  const menu = $('#directory-menu');
  if (boot.interface === 'mobile' || !menu.showPopover || (!trigger && !point)) {
    const dialog = modal(title, ui('template-5', items.map(([label], i) => `<button data-menu="${i}">${escape(label)}</button>`).join('')));
    if (trigger?.hasAttribute('aria-expanded')) {
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'true');
      dialog.addEventListener('close', () => trigger.setAttribute('aria-expanded', 'false'), { once: true });
    }
    for (const button of dialog.querySelectorAll('[data-menu]')) button.onclick = () => {
      dialog.addEventListener('close', () => invoke(Number(button.dataset.menu)), { once: true });
      dialog.close();
    };
    return;
  }
  if (menu.matches(':popover-open')) menu.hidePopover();
  menu.setAttribute('aria-label', title);
  menu.innerHTML = items.map(([label], i) => `<button type="button" role="menuitem" data-menu="${i}" tabindex="-1">${escape(label)}</button>`).join('');
  const buttons = [...menu.querySelectorAll('button')];
  for (const [index, button] of buttons.entries()) button.onclick = () => { menu.hidePopover(); invoke(index); };
  menu.onkeydown = event => {
    const directions = { ArrowDown: 1, ArrowUp: -1 };
    const step = directions[event.key], current = buttons.indexOf(document.activeElement);
    if (!step && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    buttons[step ? (current + step + buttons.length) % buttons.length : event.key === 'Home' ? 0 : buttons.length - 1].focus();
  };
  menu.showPopover();
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'true');
    menu.addEventListener('beforetoggle', () => trigger.setAttribute('aria-expanded', 'false'), { once: true });
  }
  const bounds = trigger?.getBoundingClientRect(), { x, y } = point || { x: bounds.left, y: bounds.bottom + 3 };
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  buttons[0].focus({ preventScroll: true });

  function invoke(index) { Promise.resolve().then(items[index][1]).catch(error => notice(error.message)); }
}
async function fileMenu(filename = active()?.file?.path, { folder = false, point } = {}) {
  if (!filename) return;
  const tab = active();
  const mobile = boot.interface === 'mobile';
  const items = [
    ...(folder ? [['Open', () => navigateFiles(filename, tab)], ['Add name here', () => names.add({ directory: filename })], ['Set as @', () => setAnchor(tab, filename)]] : []),
    [ui("open-in-a-new-app-tab"), () => openRequest({ path: filename })],
    [ui("rename-"), () => renameFile(filename)],
    ['Move to folder…', () => moveFile(filename)],
    [ui("copy"), () => { clipboardFiles = { paths: [filename], cut: false }; }],
    [ui("cut"), () => { clipboardFiles = { paths: [filename], cut: true }; }],
    ['Copy Full Path', () => call('clipboard:path', filename)],
    ['Copy Relative Path', () => call('clipboard:path', filename, tab.worldRoot || tab.cwd)],
    ...(mobile
      ? folder ? [] : [
        ...(boot.platform === 'android' ? [['Open in another app', () => call('file:external', filename)]] : []),
        ['Export or share…', () => call('file:external', filename, { shareOnly: true })],
      ]
      : [[ui("open-in-desktop-application"), () => call('file:external', filename)],
        [ui("show-in-desktop-file-manager"), () => call('file:reveal', filename)]]),
    ...(!folder ? [[ui('reading-view-markdown-'), readingView],
      [ui('overwrite-file-with-editor-contents-'), async () => { if (await choose(ui('overwrite-file'), ui('replace-the-on-disk-contents-with-this-editor-s-'), [ui('overwrite'), ui('cancel')]) === 0) await save(tab, true); }]] : []),
    [ui("move-to-trash-"), () => trashFiles([filename])],
  ];
  if (folder) {
    const actions = await call('folder-menu:list').catch(error => { notice(error.message); return []; });
    if (tab !== active()) return;
    for (const { name, label } of actions) items.push([label, async () => {
      const { stdout, stderr, code } = await call('folder-menu:run', tab.id, name, filename);
      if (stdout || stderr || code) modal(label, `<pre class="key-output">${escape(stdout || '')}${escape(stderr || '')}${code ? `\nExit ${code}` : ''}</pre>`);
    }]);
  }
  showDirectoryMenu(basename(filename), items, { point });
}
function palette() {
  const dialog = modal(ui("commands"), ui("template-6"));
  const search = dialog.querySelector('#palette-search'), results = dialog.querySelector('#palette-results');
  const shortcuts = workspaceShortcuts(active().config);
  const render = () => {
    const filter = search.value.toLowerCase();
    const found = [...commands.values()].filter(item => item.inPalette !== false && item.name.toLowerCase().includes(filter));
    results.innerHTML = found.map(item => ui("template-7", escape(item.id), escape(item.name),
      (shortcuts.get(item.id) || []).map(key => `<kbd>${escape(keyLabel(key))}</kbd>`).join(' '))).join('');
    for (const button of results.children) button.onclick = () => { dialog.close(); run(button.dataset.paletteCommand); };
  };
  search.oninput = render;
  menuKeys(search, results, navigationKey);
  render(); search.focus();
}
function shortcutGuide(help = false) {
  showShortcutGuide({
    modal, escape, shortcuts: workspaceShortcuts(active().config), mobile: boot.interface === 'mobile', help,
    eternal: active().terminalMode === 'eternal' || active().focusView === 'chat',
    video: active().focusView === 'document' && active().file?.viewer === 'video',
    videoKeys: videoShortcuts(active().config),
  });
}
function recentShortcuts() {
  showRecentShortcuts({ modal, escape, history: shortcutHistory, edit: entry => settings('hotkeys', entry), navigationKey });
}
function slashCommands({ fromPrompt = false, composer } = {}) {
  const tab = active();
  const session = paneLayout(tab).showTerminal && tab.terminalMode === 'eternal' && !tab.eternalSession?.exited ? tab.eternalSession : null;
  const runtime = session?.runtime || eternalConfig(tab);
  const directory = session?.runtime.directory;
  const forward = session ? (text, submit = false) => {
    if (tab !== active() || session.exited) return;
    if (session.terminal) {
      session.terminal.focus();
      session.terminal.input(text, true);
      if (submit) session.terminal.input('\r', true);
    } else bridge.terminal('write', { id: session.id, data: submit ? `${text}\r` : text });
    focusTerminal(tab);
  } : composer ? text => {
    if (tab !== active() || !visible(composer)) return;
    composer.value = text;
    composer.dispatchEvent(new Event('input', { bubbles: true }));
    composer.focus();
  } : undefined;
  showSlashCommands({
    modal, forward, agent: session && backendLabel(runtime.agent), fromPrompt, navigationKey,
    name: () => names.add({ type: 'skill', directory, agent: runtime.agent }),
    place: () => names.add({ kind: 'place', type: 'none', directory }),
  });
}
function offerings() {
  modal(words.offeringsTitle, ui("burnt-offering-support-the-work-piece-offering-s", editButton('offeringsTitle'), word('offeringsBody')));
}
function burnt() {
  const mobile = boot.interface === 'mobile';
  const destination = mobile ? 'paste it into Stripe Payment Link in Settings → Advanced' : "put <code>stripe_payment_link='https://buy.stripe.com/…'</code> in your user rc";
  const edit = mobile ? '' : '<button data-command="edit-config">Open user rc</button>';
  modal(words.burntTitle, ui("1-create-the-ld-stripe-account-use-the-business-", editButton('burntTitle'), word('burntBody'),
    active().config.values.stripe_payment_link ? '<button class="primary" data-command="pay">Open configured payment page ↗</button>' : '', destination, edit));
}
function piece() {
  modal(words.pieceTitle, ui("recipient-yhwh-thedynamiclinker-com-no-file-is-u", editButton('pieceTitle'), word('pieceBody')));
}
function about() {
  const level = currentLevel();
  const notes = (level.about || []).map(line => `<p class="muted">${escape(line)}</p>`).join('');
  const pitch = ['genesis', 'exodus'].includes(level.id) ? '<p><button type="button" data-ld-lm>LD / LM</button></p>' : '';
  const copy = `<div class="about-copy">${word('aboutBody')}${notes}${pitch}</div>`;
  const dialog = modal(words.aboutTitle, ui("-about-us-genesis-by-the-nameless-", editButton('aboutTitle'), copy + merch.links()));
  if (pitch) dialog.querySelector('[data-ld-lm]').onclick = () => showLdLm(level);
}
function showLdLm(level) {
  const demo = 'yhwh ld request.md context.md > plan\ncat plan\nyhwh lm plan';
  const letter = emailLetters.find(item => item.id === 'genesis-ld-lm');
  const platform = boot.interface === 'mobile' ? 'Run these commands on a Unix host with YHWH and Lord installed.' : 'Run from your shell with Lord installed.';
  const key = level.id === 'exodus' ? 'ldlmExodusPitch' : 'ldlmGenesisPitch';
  const inscription = attachmentsFor(letter).at(-1);
  const dialog = modal('LD / LM', `${word(key, 'p', level)}<p>LD links a request and its context into an English script. LM runs it through Lord with the shell user’s permissions.</p><p>${escape(platform)}</p><pre><code>${escape(demo)}</code></pre><button type="button" data-copy-demo>Copy commands</button>${mailAttachmentFigures([inscription])}`);
  dialog.querySelector('[data-copy-demo]').onclick = async () => {
    try { await call('clipboard:text', demo); notice('Commands copied.'); }
    catch (error) { notice(error.message); }
  };
}
function aboutUs() {
  modal('About Us', `<div class="publisher-signature"><span class="ld-mark" aria-hidden="true"></span><strong>The Dynamic Linker</strong></div><div class="menu-list"><button data-command="our-team">Our Team <span>Meet the people</span></button><button data-command="roadmap">Roadmap <span>A few very large promises</span></button><button data-url="https://thedynamiclinker.com">The Dynamic Linker ↗</button></div>`);
}
function ourTeam() {
  modal('About Us › Our Team', `${word('teamBody')}<button data-command="about-us">← About Us</button>`);
}
function roadmap() {
  modal('About Us › Roadmap', `<p>Here at LD, we believe that</p><div class="seed-proclamation">${word('roadmapBody')}</div><button data-command="seed-funding">Seed funding</button><button data-command="about-us">← About Us</button>`);
}
function seedFunding() {
  const payment = active().config.values.stripe_payment_link;
  modal(words.seedTitle, `${word('seedBody')}<blockquote class="character-copy">${escape(words.seedQuote)}</blockquote><small><span class="character-copy">${escape(words.seedAttribution)}</span> ${editButton('seedQuote')} ${editButton('seedAttribution')}</small><div class="dialog-actions">${payment ? '<button class="primary" data-command="pay">Give YHWH money ↗</button>' : `<p class="muted">${escape(address('Donation checkout is not connected yet, Abe.', 1))}</p>`}</div>`);
}
function comingSoon() { modal(ui("coming-soon"), ui("support-development", word('upgrades'), word('comingSoon'))); }
function upgradeEdition() {
  if (inSamuelMode()) return modes();
  const upgrade = nextUpgrade(edition.unlocked);
  if (!upgrade) return modes();
  const { title, lines } = upgrade.offer;
  const dialog = modal(title, `<div class="edition-offer">
    <p class="offer-lead">${escape(lines[0])}</p>
    ${lines.slice(1).map(line => `<p>${escape(line)}</p>`).join('')}
    <button class="primary" type="button" data-steal-upgrade>Steal Upgrade</button>
    <p class="muted">${escape(stripe.status)}</p>
    <details class="stripe-setup"><summary>${escape(stripe.title)}</summary>
      <ol>${stripe.steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>
      ${Object.entries(stripe.links).map(([label, url]) => `<p><a href="${escape(url)}">${escape(label)} ↗</a></p>`).join('')}
    </details>
  </div>`);
  dialog.querySelector('[data-steal-upgrade]').onclick = () => {
    if (inSamuelMode() || nextUpgrade(edition.unlocked) !== upgrade) return;
    try {
      saveEdition({ unlocked: upgrade.energy, selected: upgrade.energy });
      energyRevision++; temporaryEnergy = undefined;
      applyConfig(active().config);
      dialog.close();
      $('#mode-name').focus();
      notice(`${upgrade.edition} unlocked on this device.`);
    } catch (error) { notice(error.message); }
  };
}
function circus() {
  if (currentLevel().id !== 'nietzsche') return;
  $('#dialog[open]')?.close();
  active().expanded = '';
  focusView('document');
  circusUI.open();
}
function modes() {
  if (inSamuelMode()) return modal('Samuel mode', '<p>Dave. I’m in the box.</p><p>Samuel mode is active in this sandboxed session.</p>');
  const current = currentLevel(), upgrade = nextUpgrade(edition.unlocked);
  const canUnsteal = Boolean(unstealUpgrade(edition));
  const choices = unlockedLevels(edition.unlocked).map(level => `<button data-energy="${level.energy}" aria-pressed="${level === current}">${escape(level.label)} ${level.edition ? `<span>${escape(level.edition)}</span>` : ''}</button>`).join('');
  const dialog = modal(ui("yhwh-ness"), `<div class="menu-list edition-menu">${choices}</div>
    <p class="edition-summary muted">${escape([current.welcome, ...(current.lines || [])].filter(Boolean).join(' ') || welcomeHeading)}</p>
    <div class="dialog-actions edition-actions"><button type="button" data-runtime-level>Use runtime default</button><button data-command="circus" ${current.id === 'nietzsche' ? '' : 'hidden'}>${escape(ui('nietzsche-family-circus'))} ↗</button>
      ${upgrade ? `<button data-command="upgrade">${escape(upgrade.offer.title)}</button>` : ''}
      ${canUnsteal ? '<button type="button" data-unsteal-upgrade>Unsteal Upgrade</button>' : ''}</div>`);
  for (const button of dialog.querySelectorAll('[data-energy]')) button.onclick = () => {
    dialog.close(); setEnergy(Number(button.dataset.energy)).catch(error => notice(error.message));
  };
  dialog.querySelector('[data-runtime-level]').onclick = () => {
    dialog.close(); setEnergy('auto').catch(error => notice(error.message));
  };
  if (canUnsteal) dialog.querySelector('[data-unsteal-upgrade]').onclick = () => {
    const previous = unstealUpgrade(edition);
    if (!previous) return;
    const locked = levelAt(edition.unlocked);
    try {
      saveEdition(previous);
      applyConfig(active().config);
      dialog.close();
      $('#mode-name').focus();
      notice(`${locked.edition} locked on this device.`);
    } catch (error) { notice(error.message); }
  };
}
async function setEnergy(value) {
  const automatic = value === 'auto';
  if (inSamuelMode() || (!automatic && (!Number.isInteger(value) || value < 0 || value > edition.unlocked))) return;
  mailActivity.sync();
  if (automatic) value = freeEnergy({ mode: 'auto' }, eternalConfig().mode);
  const level = levelAt(value), revision = ++energyRevision;
  if (level.offer) {
    try { saveEdition({ ...edition, selected: value }); }
    finally { temporaryEnergy = undefined; applyConfig(active().config); }
    return;
  }
  temporaryEnergy = value; applyConfig(active().config);
  const saved = energySave.then(async () => {
    await call('settings:save', automatic ? { mode: 'auto' } : { mode: level.id, energy: String(value) });
    if (edition.selected && revision === energyRevision) saveEdition({ ...edition, selected: undefined });
    await Promise.all(tabs.map(tab => refresh(tab)));
  });
  energySave = saved.catch(() => {});
  try { await saved; }
  finally {
    if (revision === energyRevision) { temporaryEnergy = undefined; applyConfig(active().config); }
  }
}
function higherHelp() {
  if (boot.interface === 'mobile') return run('mobile-guide');
  modal(words.helpTitle, `<div class="higher-choices"><button data-command="be-yhwh">${escape(words.god)}</button><button data-command="be-root">${escape(words.man)}</button></div>`);
}
async function enterWorld(name) {
  const choice = await choose(words.helpTitle, words[name + 'Message'], [words[name + 'Confirm'], ui('cancel')]);
  if (choice !== 0) return;
  const tab = await newTab();
  try {
    Object.assign(tab, await call('world:enter', tab.id, name));
    tab.history = [tab.cwd]; tab.historyIndex = 0; tab.showFiles = true; update(); progressWalk('world');
  } catch (error) { await closeTab(tab.id); throw error; }
}
async function fanMail() {
  const quotes = await call('world:quotes');
  const edit = boot.interface === 'mobile' ? '' : `<button data-command="edit-fan-mail">${escape(ui('edit-feature-copy'))}</button>`;
  modal(words.fanTitle, word('fanTitle', 'h3') + word('fanIntro') + quotes.map(item => `<blockquote><p>“${escape(item.quote)}”</p><footer>${escape(item.author)} · <a href="${escape(item.url)}">${escape(item.work)}</a></footer></blockquote>`).join('') + edit);
}
function sendMail() {
  const tab = active(), direct = boot.interface !== 'mobile' && tab.config.values.mail_transport && tab.config.values.mail_self;
  const form = ui('mail-form', escape(words.mailSubject), escape(words.mailBody), escape(words.mailPrepare), escape(yhwhAddress),
    direct ? '<button class="primary" type="submit" value="send">Send email</button>' : '');
  modal(words.mailTitle, word('mailTitle', 'h3') + word('mailIntro') + form, dialog => {
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const form = event.target, buttons = [...form.querySelectorAll('button')];
      const fields = Object.fromEntries(new FormData(form));
      const action = event.submitter?.value || 'draft';
      for (const button of buttons) button.disabled = true;
      try {
        const result = await call('mail', tab.id, action, fields);
        if (result.accepted) { dialog.close(); notice(`Electronic Mail accepted the message to ${result.to}.`); }
      } catch (error) { notice(error.message); }
      finally { for (const button of buttons) button.disabled = false; }
    };
  });
}
async function bookList(name) {
  const library = await call('world:books', name);
  const edit = library.filename ? `<button data-command="edit-${name}">${escape(ui('edit-feature-copy'))}</button>` : '';
  modal(words[name === 'sinai' ? 'booksSinai' : 'booksHoreb'], `<ol>${library.items.map(item => `<li>${item.url ? `<a href="${escape(item.url)}">${escape(item.title)}</a>` : `${escape(item.title)} <small>${escape(words.booksUnavailable)}</small>`}</li>`).join('')}</ol>` + edit);
}
function help() { shortcutGuide(true); }
function nshGuide(chapter) {
  const dialog = modal('NSH · YHWH', '<div data-nsh-guide></div>');
  mountGuide(dialog.querySelector('[data-nsh-guide]'), chapter)?.focus();
}

const panels = new Map();
function movePanel(id, area) {
  const element = panels.get(id)?.element || ({ files: $('#navigation-area'), terminal: $('#terminal-panel'), document: $('#document') })[id];
  if (!element) throw new Error(ui("unknown-panel-", id));
  const destination = ({ right: $('#right-panels'), center: $('#center-panels'), bottom: $('#focus-area'), left: $('#workspace') })[area];
  if (!destination || element.contains(destination)) throw new Error(ui("invalid-panel-position-"));
  if (area === 'left') destination.insertBefore(element, $('#focus-area')); else destination.append(element);
  element.dataset.area = area;
  fitTerminal();
  requestAnimationFrame(fitTerminal);
}
function addPanel({ id, title, area = 'right', render }) {
  if (panels.has(id)) throw new Error(ui("panel-already-exists-", id));
  const element = document.createElement('section'); element.className = ui("plugin-panel-workspace-leaf"); element.dataset.panel = id;
  const header = document.createElement('header'); header.textContent = title; element.append(header);
  const content = document.createElement('div'); element.append(content); render?.(content);
  const panel = { element, remove() { element.remove(); panels.delete(id); } }; panels.set(id, panel); movePanel(id, area); draggable(header, id); return panel;
}
function draggable(header, id) {
  header.draggable = true;
  let control = false;
  header.addEventListener('pointerdown', event => { control = !!event.target.closest('button, input, select, a'); });
  header.ondragstart = event => { if (control) { event.preventDefault(); return; } event.stopPropagation(); event.dataTransfer.setData('application/x-yhwh-panel', id); };
}
function disposeFocusView(tab) {
  const view = tab.pluginView;
  if (!view) return;
  tab.pluginView = undefined;
  try { view.cleanup?.(); } catch (error) { console.error(error); }
  view.element.remove();
}
function addFocusView(view) {
  if (focusViews.has(view.id)) throw new Error('Focus view already exists: ' + view.id);
  focusViews.set(view.id, view);
  return () => {
    focusViews.delete(view.id);
    for (const tab of tabs) if (tab.pluginView?.id === view.id) {
      disposeFocusView(tab);
      if (tab.focusView === view.id) tab.focusView = 'document';
    }
    update();
  };
}
function showFocusView(id, options = {}) {
  const tab = active(), view = focusViews.get(id);
  if (!view) throw new Error('Unknown focus view: ' + id);
  disposeFocusView(tab);
  const element = document.createElement('div');
  element.className = 'workspace-focus-view';
  element.tabIndex = -1;
  const close = () => {
    if (active() !== tab || tab.focusView !== id || tab.pluginView?.element !== element) return;
    if (options.back) { disposeFocusView(tab); options.back(); }
    else focusView('document', true);
  };
  tab.pluginView = { id, element, close, back: options.back };
  $('#center-panels').append(element);
  try { tab.pluginView.cleanup = view.mount(element, { ...options, tab: tab.id, close }); }
  catch (error) { disposeFocusView(tab); focusView('document'); throw error; }
  tab.expanded = '';
  focusView(id);
}

function fileToolPath(value, tab) {
  if (value === '~' || value.startsWith('~/')) return join(homeDirectory(tab), `.${value.slice(1)}`);
  if (value === '@' || value.startsWith('@/')) return join(tab.anchor, `.${value.slice(1)}`);
  const root = tab.worldRoot || tab.systemRoot;
  if (value.startsWith('/') && root !== '/' && !withinPath(value, root)) return join(root, `.${value}`);
  return join(tab.cwd, value);
}

function openFileTool(id) {
  const tab = active();
  if (tab.focusView === id && tab.pluginView?.id === id) return tab.pluginView.close();
  const ribbon = $(`.ribbon [data-command="${id}"]`);
  const mobile = boot.interface === 'mobile';
  const previous = ['inbox', 'margins', 'chat'].includes(tab.focusView) ? tab.focusView : 'document';
  if (mobile && matchMedia('(max-width: 799px)').matches) tab.showFiles = false;
  if (tab.pluginView?.id === id) {
    tab.expanded = '';
    focusView(id);
    return;
  }
  showFocusView(id, { back: () => {
    focusView(previous);
    if (!mobile) ribbon.focus();
  } });
  // Touch users can read the controls before the software keyboard opens.
  if (!mobile) tab.pluginView.element.querySelector('[name="pattern"]')?.focus();
}

for (const id of ['grep', 'sed']) addFocusView({ id, title: id, mount(host, { close }) {
  const tab = active();
  host.classList.add('file-tool');
  host.setAttribute('aria-label', id === 'grep' ? 'grep search' : 'sed rename');
  host.innerHTML = `<div class="file-tool-sheet"><header class="file-tool-header">
    <h2>${id}</h2><button type="button" data-select-files>Select in Files</button>
    <button type="button" data-close-file-tool aria-label="Close ${id}">×</button>
  </header><div class="file-tool-content"></div></div>`;
  host.querySelector('[data-select-files]').onclick = () => {
    if (boot.interface === 'mobile') setFileSelectionMode(true);
    focusWorkspacePane('files').catch(error => notice(error.message));
  };
  host.querySelector('[data-close-file-tool]').onclick = close;
  host.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); close(); } };
  const panel = host.querySelector('.file-tool-content');
  if (id === 'sed') {
    const sed = showSed({ panel, paths: selectedPaths(tab), basename, parent, join, within: withinPath, platform: boot.platform, notice,
      displayPath: filename => pathSpelling(filename, tab),
      list: directory => call('directory:list', tab.id, directory, { hidden: true }),
      move: items => moveItems(items, { rename: true, tab }) });
    tab.fileToolSelection = () => sed.updatePaths(selectedPaths(tab));
    return () => { delete tab.fileToolSelection; sed.dispose(); };
  }
  const grep = showGrep({ panel, notice,
    search: request => call('grep:search', request), cancel: id => call('grep:cancel', id),
    scope: () => ({ tabId: tab.id, cwd: tab.cwd, paths: selectedPaths(tab) }),
    displayPath: filename => pathSpelling(filename, tab),
    resolvePath: value => fileToolPath(value, tab),
    async open(match) {
      if (match.directory) {
        await navigateFiles(match.path, tab);
        if (active() !== tab || tab.pluginView?.element !== host || tab.focusView !== 'grep') return;
        close();
        return focusWorkspacePane('files');
      }
      if (!await openFile(match.path, tab, { keepDirectory: true, edit: Boolean(match.line) })) return;
      if (active() !== tab || tab.file?.path !== match.path || tab.focusView !== 'document') return;
      if (!match.line || !tab.editor) return;
      if (tab.file.mode === 'reading') changeMarkdownMode(tab, 'source');
      const line = tab.editor.state.doc.line(Math.min(match.line, tab.editor.state.doc.lines));
      tab.editor.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
    } });
  tab.fileToolSelection = grep.updateScope;
  return () => { delete tab.fileToolSelection; grep.dispose(); };
} });

function songViewHeader(host, title, close) {
  host.innerHTML = `<header class="song-picker-header"><button type="button">← Back</button><h2>${escape(title)}</h2></header>`;
  host.querySelector('button').onclick = close;
  host.onkeydown = event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    close();
  };
}
function showSongPicker(back) {
  showFocusView('yhwh-songs', { back });
  active().pluginView.element.querySelector('[data-song-start]')?.focus();
}
function toggleSongPicker() {
  const tab = active();
  if (tab.focusView === 'yhwh-songs') return tab.pluginView.close();
  const previous = tab.focusView === 'inbox' ? 'inbox' : 'document';
  showSongPicker(() => {
    focusView(previous);
    if (previous === 'document') $('#mode-song-list').focus();
  });
}
function openSongVideo(track) {
  const tab = active(), previous = tab.focusView;
  if (previous === 'yhwh-song-video') return;
  const pickerBack = tab.pluginView?.back;
  songPlayer.pause().catch(error => notice(error.message));
  showFocusView('yhwh-song-video', { track, back: () => {
    if (previous === 'yhwh-songs') showSongPicker(pickerBack);
    else focusView(previous === 'inbox' ? 'inbox' : 'document');
  } });
}
addFocusView({ id: 'yhwh-songs', title: 'YHWH songs', mount(host, { close }) {
  host.classList.add('song-picker-view');
  songViewHeader(host, 'YHWH songs', close);
  const playlist = modeSongPlaylist(currentLevel().id);
  const first = mountSongPicker(host, playlist.length ? playlist : songs, track => {
    if (track.asset) openSongVideo(track);
    else songPlayer.select(track.id).catch(error => notice(error.message));
  }, { current: songPlayer.track()?.id });
  first?.setAttribute('data-song-start', '');
} });
addFocusView({ id: 'yhwh-song-video', title: 'YHWH song video', mount(host, { track, close }) {
  host.classList.add('song-video-view');
  songViewHeader(host, track.label, close);
  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.setAttribute('aria-label', track.label);
  video.onerror = () => notice(`Could not play ${track.label}.`);
  host.append(video);
  call('song:video', track.id).then(url => {
    if (!host.isConnected) return;
    video.src = url;
    if (!host.hidden) video.play().catch(error => {
      if (!['AbortError', 'NotAllowedError'].includes(error.name) && host.isConnected) notice(`Could not play ${track.label}.`);
    });
  }).catch(error => { if (host.isConnected) notice(error.message); });
  return () => { video.pause(); video.removeAttribute('src'); video.load(); };
} });
function pluginAPI() {
  return { words, notice, editWords, addCommand, addPanel, movePanel, addFocusView, showFocusView, openFile, navigate, address, currentLevel, getFocus: () => ({ id: active().id, cwd: active().cwd, file: active().file?.path }), getEditor: () => active()?.editor,
    createCitation: verseUI.createCitation, showVerse: verseUI.browse,
    on(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(callback); return () => listeners.get(name).delete(callback); },
    injectCSS(css) { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove(); },
    files: { list: (tab, directory) => call('directory:list', tab, directory), read: filename => call('file:read', filename), save: (filename, content, modified) => call('file:save', filename, content, modified) },
  };
}
async function reloadPlugins(config) {
  const key = `${config.values.plugins || ''}|${config.origins.plugins || ''}|${config.values.layout || ''}`;
  if (key === pluginKey) return;
  pluginKey = key;
  const generation = ++pluginGeneration;
  for (const cleanup of pluginCleanup.splice(0)) { try { cleanup(); } catch (error) { console.error(error); } }
  const modules = await call('plugins', config.values.plugins, config.origins);
  if (generation !== pluginGeneration) return;
  for (const module of modules) {
    if (module.error) { notice(module.error); continue; }
    const url = URL.createObjectURL(new Blob([module.source], { type: 'text/javascript' }));
    try {
      const plugin = await import(url);
      const cleanup = await plugin.default(pluginAPI());
      if (generation !== pluginGeneration) { cleanup?.(); return; }
      if (typeof cleanup === 'function') pluginCleanup.push(cleanup);
    } catch (error) { notice(ui("plugin-", basename(module.directory), error.message)); }
    finally { URL.revokeObjectURL(url); }
  }
  try { for (const [id, area] of Object.entries(JSON.parse(config.values.layout || '{}'))) movePanel(id, area); } catch (error) { notice(ui("layout-", error.message)); }
}

let quitPending = false;
async function quit() {
  if (quitPending) return;
  quitPending = true;
  try {
    for (const tab of tabs) if (!await mayReplace(tab)) return;
    await call('window:close');
  } finally {
    quitPending = false;
  }
}

const definitions = [
  ['grep', 'grep · Search paths or file contents', '', () => openFileTool('grep')],
  ['sed', 'sed · Preview and rename files', '', () => openFileTool('sed')],
  ['yhwh-songs', 'YHWH songs', '', toggleSongPicker],
  ['merch-setup', 'Merch store setup', '', merch.setup],
  ['house-setup', 'YHWH needs a house', '', houseSetup],
  ['higher-help', ui('higher-power'), '', higherHelp],
  ['be-root', ui('man'), '', () => enterWorld('root')],
  ['be-yhwh', ui('god'), '', () => enterWorld('yhwh')],
  ['fan-mail', ui('fan-mail'), '', fanMail],
  ['edit-fan-mail', ui('edit-feature-copy'), '', async () => { $('#dialog').close(); await openFile(join(boot.root, '../../etc/default/fan-mail.json'), await newTab()); }],
  ['send-mail', ui('send-mail'), '', sendMail],
  ['sinai', ui('sinai'), '', () => bookList('sinai')],
  ['horeb', ui('horeb'), '', () => bookList('horeb')],
  ...['sinai', 'horeb'].map(name => [`edit-${name}`, ui('edit-feature-copy'), '', async () => { const library = await call('world:books', name); $('#dialog').close(); await openFile(library.filename, await newTab()); }]),
  ['edit-help-copy', ui('edit-feature-copy'), '', () => { $('#dialog').close(); return newTab().then(tab => openFile(join(boot.root, '../../etc/default/words.json'), tab)); }],
  ['leave-world', ui('return-files'), '', async () => { Object.assign(active(), await call('world:leave', active().id)); active().history = [active().cwd]; active().historyIndex = 0; $('#dialog').close(); update(); }],
  ['files-select-all', 'Select all files', '', selectAllFiles],
  ['files-select-mode', 'Select files by touch', '', () => {
    const tab = active();
    const enabled = !tab.fileSelectionMode;
    setFileSelectionMode(enabled, tab);
    if (!enabled && tab.fileToolSelection && matchMedia('(max-width: 799px)').matches && paneLayout(tab).showFiles) toggleFiles();
  }],
  ['files-view-icons', 'Files: Icon view', '', () => setFilesView('icons')],
  ['files-view-list', 'Files: List view', '', () => setFilesView('list')],
  ['files-copy', 'Copy files', '', () => { clipboardFiles = { paths: selectedPaths(), cut: false }; }],
  ['files-cut', 'Cut files', '', () => { clipboardFiles = { paths: selectedPaths(), cut: true }; }],
  ['files-paste', 'Paste files', '', pasteFiles],
  ['files-rename', 'Rename selected files', '', () => {
    const paths = selectedPaths();
    if (paths.length > 1) return openFileTool('sed');
    if (paths.length === 1) return renameFile(paths[0]);
  }],
  ['files-trash', 'Trash selected files', '', () => trashFiles()],
  ['new-tab', ui("new-tab"), ui("ctrl-t"), () => newTab()],
  ['close-tab', ui("close-tab"), ui("ctrl-w"), () => closeStripTab(nativeTabs.has(externalTab) ? externalTab : activeId)],
  ['reopen-tab', 'Reopen closed tab', 'Ctrl+Shift+T', reopenTab],
  ['move-tab-left', 'Move tab left', 'Ctrl+Shift+PageUp', () => moveTab(-1)],
  ['move-tab-right', 'Move tab right', 'Ctrl+Shift+PageDown', () => moveTab(1)],
  ...Array.from({ length: 9 }, (_, index) => [`tab-${index + 1}`, `Switch to tab ${index + 1}`, '', () => $('.tab-strip').querySelectorAll('[role="tab"]')[index]?.click()]),
  ['hotkeys', 'Hotkeys', '', () => settings('hotkeys')],
  ['shortcut-guide', 'Show shortcuts', 'Ctrl+Shift+/', shortcutGuide],
  ['recent-shortcuts', 'Help rebinding recently triggered key combos', '', recentShortcuts],
  ['slash-commands', 'Slash commands', 'Ctrl+/', () => slashCommands()],
  ['reload-keys', 'Reload configuration and keys', '', async () => { await call('config:reload'); await refreshKeySettings(); notice('Configuration and keys reloaded.'); }],
  ['terminal-copy', 'Copy terminal selection', 'Ctrl+Shift+C', () => {
    const session = paneSession(active());
    if (session?.terminal) return navigator.clipboard.writeText(session.terminal.getSelection());
  }],
  ['terminal-paste', 'Paste into terminal', 'Ctrl+Shift+V', async () => {
    const session = paneSession(active());
    if (session && !session.exited) bridge.terminal('write', { id: session.id, data: await (bridge.readClipboard ? bridge.readClipboard() : navigator.clipboard.readText()) });
  }],
  ['next-tab', ui("next-tab"), ui("ctrl-tab-ctrl-pagedown"), () => stepTab(1)],
  ['previous-tab', ui("previous-tab"), ui("ctrl-shift-tab-ctrl-pageup"), () => stepTab(-1)],
  ['new-file', ui('new-file'), 'Ctrl+N', names.createNameless],
  ['add-name', 'Add name', '', () => names.add()],
  ['places', 'Places', '', names.places],
  ...['bin', 'lib', 'etc'].map(type => [`names-${type}`, `Find names in ${type}`, '', () => names.browse(type)]),
  ['cvnt', 'cvnt · Covenant · Open a root shell', '', () => call('shell:covenant')],
  ['toggle-screen-recording', 'Toggle full-screen recording', '', async () => notice(await call('screen-recording:toggle'))],
  ['open-file', ui("open-file-"), ui("ctrl-o"), async () => { const filename = await call('choose', 'file', active().cwd); if (filename) await openFile(filename); }],
  ['open-directory', ui("go-to-directory-"), ui("ctrl-shift-o"), async () => { const directory = await call('choose', 'directory', active().cwd); if (directory) await navigateFiles(directory); }],
  ['save', ui("save-file"), ui("ctrl-s"), () => save()],
  ['save-as', ui("save-as-"), ui("ctrl-shift-s"), async () => {
    const tab = active(); if (!tab.editor) return;
    const filename = await call('choose:save', tab.cwd, tab.file.name); if (!filename) return;
    const content = tab.editor.state.doc.toString();
    await call('file:save', filename, content, null, true); tab.dirty = false; await openFile(filename, tab);
  }],
  ['toggle-files', ui("toggle-file-manager"), 'Ctrl+Shift+E', toggleFiles],
  ['expand-files', ui("expand-file-manager"), ui("ctrl-d"), () => {
    const layout = paneLayout(active());
    layout.filesExpanded = !layout.filesExpanded; layout.documentExpanded = false; layout.showFiles = true;
    update(); focusFileManager(); requestAnimationFrame(fitTerminal);
  }],
  ['cycle-terminal', ui("cycle-terminal"), 'Ctrl+B', () => moveSplit({ panel: 'terminal', step: 1, cycle: true })],
  ['toggle-terminal', ui("toggle-terminal"), 'Ctrl+` / Ctrl+Shift+`', async () => {
    const tab = active(), layout = paneLayout(tab), restore = panePath(tab, document.activeElement)[0]?.name === 'terminal';
    layout.terminalExpanded = layout.documentExpanded = false;
    if (!layout.showTerminal) await revealTerminal(tab, layout);
    else { layout.showTerminal = false; update(); if (restore) restoreFocus(tab); }
  }],
  ['close-terminal', 'Close terminal', '', () => closePaneSession()],
  ['expand-terminal', ui("expand-terminal"), '', async () => {
    const tab = active(), layout = paneLayout(tab);
    movePanel('terminal', 'bottom');
    layout.terminalExpanded = !layout.terminalExpanded; layout.documentExpanded = false;
    await revealTerminal(tab, layout);
  }],
  ['toggle-maximized-terminal', 'Toggle maximized terminal', 'Ctrl+Shift+B', toggleMaximizedTerminal],
  ['toggle-focus-area', 'Expand or restore focus area', 'Ctrl+Shift+F', toggleFocusArea],
  ['terminal-bottom', 'Dock terminal below document', '', async () => { movePanel('terminal', 'bottom'); paneLayout(active()).expanded = ''; await revealTerminal(); }],
  ['toggle-navigation', ui("toggle-files-and-terminal-together"), ui("ctrl-shift-d"), async () => {
    const tab = active(), layout = paneLayout(tab);
    const show = !(layout.showFiles || layout.showTerminal);
    layout.expanded = ''; layout.showFiles = show;
    if (show && boot.capabilities?.terminal !== false) await revealTerminal(tab, layout);
    else { layout.showTerminal = false; update(); focusCurrent(tab); }
  }],
  ['focus-editor', ui("focus-editor"), 'Ctrl+Alt+1', () => { paneLayout(active()).expanded = ''; focusView('document'); requestAnimationFrame(fitTerminal); }],
  ['focus-files', ui("focus-file-manager"), 'Ctrl+Alt+2', () => focusWorkspacePane('files')],
  ['focus-terminal', ui("focus-terminal"), 'Ctrl+Alt+3', () => focusWorkspacePane('terminal')],
  ...directions.map(direction => [`focus-${direction}`, `Focus pane ${direction}`, '', () => focusDirection(direction)]),
  ...directions.map(direction => [`move-${direction}`, `Move ${direction} within pane`, '', () => moveWithinPane(direction)]),
  ['focus-next', 'Focus next pane', 'F6 / Ctrl+F6', () => cycleFocus(1)],
  ['focus-previous', 'Focus previous pane', 'Shift+F6 / Ctrl+Shift+F6', () => cycleFocus(-1)],
  ['maximize', 'Maximize or restore focused pane', 'Alt+Enter', toggleFocusedPane],
  ...Object.entries(panelKeys).map(([id, spec]) => [id.replaceAll('_', '-'), spec.label, '', () => moveSplit(spec)]),
  ['parent', ui("parent-directory"), '', () => navigateFiles(parent(active().cwd))],
  ['home', ui("home-directory"), '', () => navigateFiles(homeDirectory(active()))],
  ['directory-actions', 'Shell directory actions', '', directoryActions],
  ['shell-directory-help', 'Shell directories (~ . @ /)', '', shellDirectoryHelp],
  ['cwd-directory', '. · Current directory', '', () => navigateFiles(active().cwd)],
  ['anchor-directory', 'Go to working bookmark', '', () => goToAnchor(active())],
  ['anchor-here', 'Set @ here', '', () => setAnchor(active(), active().cwd)],
  ['cwd-set', 'cd · Enter selected directory', '', () => navigateFiles(selectedDirectory(active()))],
  ['anchor-set', 'Set @ to selected directory', '', () => setAnchor(active(), selectedDirectory(active()))],
  ['root-set', 'Open folder as /', '', () => openFolderView(selectedDirectory(active()))],
  ['root-directory', 'Root directory', '', () => { const tab = active(); return navigateFiles(tab.worldRoot || tab.systemRoot, tab); }],
  ['back', ui("back"), '', goBack],
  ['files-back', 'Previous directory', '', () => moveDirectoryHistory(-1)],
  ['forward', ui("forward"), '', () => moveDirectoryHistory(1)],
  ['location', 'Edit Files location', '', () => {
    const tab = active();
    const layout = paneLayout(tab);
    layout.showFiles = true; layout.expanded = 'files'; update(); $('#location').focus(); $('#location').select();
  }],
  ['clear-terminal', 'Clear terminal', '', () => {
    const tab = active(), session = paneSession(tab);
    if (visible($('#terminal-panel')) && session && !session.exited) {
      if (tab.terminalMode !== 'eternal') session.terminal?.clear();
      bridge.terminal('write', { id: session.id, data: '\x0c' });
    }
  }],
  ['refresh', ui("refresh-directory-and-configuration"), ui("f5"), () => refresh()],
  ['toggle-hidden', ui("toggle-hidden-files"), '', async () => { const tab = active(); await call('settings:save', { show_hidden: tab.config.values.show_hidden === 'true' ? 'false' : 'true' }, tab.cwd); await refresh(); }],
  ['view-mode', 'Toggle Reading / editing or format code', 'Ctrl/Alt+R', viewMode],
  ['markdown-source', 'Toggle Markdown Source / Live Preview', 'Ctrl/Alt+E', toggleMarkdownSource],
  ['markdown-link', 'Insert Markdown link', '', () => {
    const tab = active();
    if (tab.editor && tab.file.language === 'markdown' && tab.file.mode !== 'reading') insertMarkdownLink(tab.editor);
  }],
  ['choose-view-mode', 'Choose document view', '', chooseViewMode],
  ['follow-editor-link', 'Open link at cursor', 'Ctrl+Enter', () => {
    const state = active()?.editor?.state;
    if (state) {
      const link = linkAt(state, state.selection.main.head);
      if (link) return followLink(link);
      notice(address('Place the cursor on a Markdown link, Abe.', 1));
    }
  }],
  ['reading-view', ui("markdown-reading-view"), '', readingView],
  ['reload-file', ui("reload-file-from-disk"), '', async () => { if (active().file) await openFile(active().file.path, active(), { reload: true, keepDirectory: true }); }],
  ['file-menu', ui("file-actions"), '', () => fileMenu()],
  ['open-external', ui("open-current-file-externally"), '', () => active().file && call('file:external', active().file.path)],
  ['palette', ui("command-palette"), ui("ctrl-p-ctrl-shift-p"), palette],
  ['language', ui("file-type-syntax-highlighting"), '', languageMenu],
  ['language-why', ui('why-this-language'), '', languageWhy],
  ['settings', ui("settings"), ui("ctrl-"), settings],
  ['profiles', 'Profile pictures', '', () => settings('profiles')],
  ['edit-config', ui("edit-user-rc"), '', async () => { const filename = await call('config:open'); $('#dialog').close(); await openFile(filename); }],
  ['open-guide', ui("open-the-full-guide"), '', async () => { $('#dialog').close(); await openFile(join(boot.root, ui("readme-md"))); }],
  ['about', ui("about-yhwh"), '', about], ['help', ui("help-and-keyboard-shortcuts"), ui("f1"), help],
  ['nsh-guide', 'NSH guide', '', () => nshGuide()],
  ['dictionary-help', 'Dictionary scopes', '', () => modal('Dictionary scopes', renderMarkdown(dictionaryHelp))],
  ['eternal', 'Eternal', '', async () => {
    if (boot.capabilities?.terminal === false) return showChatPanel();
    const tab = active();
    if (tab.expanded !== 'terminal') tab.expanded = '';
    setTerminalMode('eternal', tab);
    await revealTerminal(tab);
    await openEternal(tab);
    if (tab.terminalMode === 'eternal') focusTerminal(tab);
  }],
  ['eternal-help', 'Eternal · help', '', eternalHelp],
  ['about-us', 'About Us', '', aboutUs], ['our-team', 'About Us › Our Team', '', ourTeam], ['roadmap', 'About Us › Roadmap', '', roadmap],
  ['seed-funding', 'Seed funding · give YHWH money', '', seedFunding],
  ['offerings', ui("offerings"), '', offerings], ['burnt', ui("burnt-offering-setup-guide"), '', burnt], ['piece', ui("piece-offering"), '', piece],
  ['choose-offering', ui("choose-a-piece-offering"), '', async () => { const filename = await call('offering:piece', active().cwd); if (filename) notice(ui("email-prepared-attach-yourself-before-sending-no", filename)); }],
  ['pay', ui("open-configured-payment-page"), '', () => {
    const url = active().config.values.stripe_payment_link;
    if (!stripePaymentLinkPattern.test(url || '')) throw new Error(boot.interface === 'mobile' ? 'Set a Stripe Payment Link in Settings → Advanced.' : ui("set-a-valid-stripe-payment-link-in-your-rc-"));
    return call('external', url);
  }],
  ['upgrade', 'Upgrade YHWH · 曰 (Yue) Pro preview', '', upgradeEdition],
  ['upgrades', ui("coming-soon-yhwh-sync-stuff-three-dating"), '', comingSoon],
  ['modes', ui("yhwh-ness"), '', modes],
  ['edit-footer', ui("edit-status-text"), '', () => editWords(footerKey(currentLevel()))],
  ['quit', ui("quit"), ui("ctrl-q"), quit],
];
for (const [id, name, keys, fn] of definitions) addCommand({ id, name, keys, run: fn });
function inlineVideoAction(video, id) {
  return runVideoAction(video, id, { close: () => {
    if (video.closest('.song-video-view')) return active().pluginView.close();
    video.pause(); video.blur(); focusCurrent();
  } });
}
for (const [id, { label }] of Object.entries(videoActions))
  addCommand({ id, name: label, when: 'video', inPalette: false, run: () => {
    const video = inlineVideo(document.activeElement);
    return video ? inlineVideoAction(video, id) : active()?.viewer?.runKeyAction?.(id);
  } });
addCommand({ id: 'new-directory', name: 'Add place', inPalette: false, run: () => names.add({ kind: 'place' }) });

const presenceKey = 'yhwh:presence:v1';
let storedPresence;
let presence;
function syncPresence() {
  const stored = localStorage.getItem(presenceKey);
  if (stored === storedPresence) return;
  let prior = {};
  try { prior = JSON.parse(stored) || {}; } catch {}
  storedPresence = stored;
  presence = { letters: [], steps: [], enabled: false, ...prior };
}
syncPresence();
window.addEventListener('storage', event => {
  if (event.key !== presenceKey && event.key !== null) return;
  syncPresence();
  updateInboxBadge();
  if (active()?.focusView === 'inbox' && !active().mailId && !active().mailPreview) renderInbox();
});
const developerMode = $('#developer-mode');
const developerKey = 'yhwh:developer-mode';
developerMode.checked = localStorage.getItem(developerKey) === 'true';
bridge.setDeveloperMode?.(developerMode.checked);
developerMode.onchange = () => {
  localStorage.setItem(developerKey, String(developerMode.checked));
  bridge.setDeveloperMode?.(developerMode.checked);
  if (!developerMode.checked) for (const tab of tabs) tab.mailPreview = null;
  if (active()?.focusView === 'inbox') renderInbox();
};
function savePresence() {
  storedPresence = JSON.stringify(presence);
  localStorage.setItem(presenceKey, storedPresence);
  updateInboxBadge();
}
function updateInboxBadge() {
  const count = presence.letters.filter(letter => !letter.read).length;
  $('#inbox-count').textContent = count ? ` · ${count}` : '';
}
const mailCommands = Object.entries({
  files: 'new-file open-file open-directory toggle-files expand-files focus-files files-back back forward parent location add-name mobile-shared-storage mobile-app-files mobile-open-folder mobile-import',
  editor: 'focus-editor focus-document view-mode reading-view markdown-source choose-view-mode mobile-undo mobile-redo mobile-bold mobile-link',
  save: 'save save-as',
  tabs: 'new-tab close-tab reopen-tab next-tab previous-tab move-tab-left move-tab-right tab-1 tab-2 tab-3 tab-4 tab-5 tab-6 tab-7 tab-8 tab-9 mobile-tabs',
  terminal: 'focus-terminal toggle-terminal expand-terminal cycle-terminal terminal-copy terminal-paste initial',
  eternal: 'eternal eternal-start',
  songs: 'yhwh-songs play-mode-song',
  verses: 'verses',
  dictionary: 'dictionary-help',
  settings: 'settings profiles',
  palette: 'palette',
  inbox: 'inbox',
  hotkeys: 'help hotkeys shortcut-guide recent-shortcuts',
  places: 'places',
  margins: 'margins',
  about: 'about',
  offerings: 'offerings burnt piece choose-offering',
  modes: 'modes',
}).flatMap(([feature, commands]) => commands.split(' ').map(command => [command, feature]));
const mailFeatureForCommand = new Map(mailCommands);
const mailFeatures = [...new Set(mailFeatureForCommand.values()), 'search'];
const lastMailPaneUse = new Map();
const forwardedMailKeys = new WeakSet();
const realMailEvent = event => event.isTrusted || forwardedMailKeys.has(event);
let mobileMailForeground = true;
function mailIsForeground() {
  return document.visibilityState === 'visible'
    && (boot?.interface === 'mobile' ? mobileMailForeground : document.hasFocus());
}
function refreshMail(event = {}, foreground = mailIsForeground()) {
  if (!active()) return;
  syncPresence();
  const preview = active().mailPreview;
  const { id: level } = currentLevel();
  const options = {
    now: Date.now(), inbox: active().config.values.inbox !== 'false',
    theme: level, level, active: Boolean(event.feature || event.activeMs || event.readId),
    features: mailFeatures.filter(feature => feature !== 'terminal' || boot.capabilities?.terminal !== false),
    merch: Boolean(merch.configured()),
  };
  const changed = !preview && recordMailUse(presence, { ...event, level }, options);
  const letter = foreground && !preview && nextUseLetter(presence, options);
  if (letter) recordUseDelivery(presence, letter, options);
  if (changed || letter) savePresence();
  if (letter && active().focusView === 'inbox' && !active().mailId) renderInbox();
}
const mailActivity = watchMailActivity(
  (activeMs, foreground) => refreshMail({ activeMs }, foreground),
  mailIsForeground,
);

function recordMailInteraction(event) {
  if (!realMailEvent(event) || !active() || !mailIsForeground() || active().mailPreview) return;
  const target = event.target;
  if (!target.closest || target.closest('.developer-mode, [data-mail-catalog], [data-mail-preview]')) return;
  mailActivity.use();
  const command = event.type === 'click' && target.closest('[data-command], [data-palette-command], [data-mail-command]');
  let feature = command && mailFeatureForCommand.get(command.dataset.command || command.dataset.paletteCommand || command.dataset.mailCommand);
  if (feature) {
    refreshMail({ feature });
    return;
  }
  const find = event.type === 'keydown' && (event.ctrlKey || event.metaKey)
    && event.key.toLowerCase() === 'f' && target.closest('.cm-editor, .pdf-viewer');
  if (!find && event.type === 'keydown' && (event.ctrlKey || event.metaKey || event.altKey || /^F\d+$/.test(event.key))) return;
  if (find || target.closest('#file-filter, .cm-search')) feature = 'search';
  else if (target.closest('[data-energy], [data-runtime-level], #energy')) feature = 'modes';
  else if (target.closest('#file-list, #location')) feature = 'files';
  else if (target.closest('#tabs [data-tab-id], .mobile-tab-list')) feature = 'tabs';
  else if (target.closest('.cm-editor, #file-title')) feature = 'editor';
  else if (target.closest('#terminals')) feature = 'terminal';
  else if (target.closest('#eternal-sessions, #eternal-composer')) feature = 'eternal';
  if (!feature) return;
  const now = performance.now(), key = `${currentLevel().id}:${feature}`;
  if (now - (lastMailPaneUse.get(key) ?? -Infinity) < 3000) return;
  lastMailPaneUse.set(key, now);
  refreshMail({ feature });
}
function recordMailShortcut(event, command) {
  const feature = mailFeatureForCommand.get(command);
  if (feature && realMailEvent(event) && mailIsForeground() && !active()?.mailPreview) refreshMail({ feature });
}
for (const type of ['click', 'keydown', 'input', 'wheel', 'touchstart']) {
  document.addEventListener(type, recordMailInteraction, { capture: true, passive: true });
}
document.addEventListener('visibilitychange', () => {
  mailActivity.sync();
  if (document.visibilityState !== 'visible') for (const tab of tabs) flushAutosave(tab);
});
window.addEventListener('blur', () => { mailActivity.sync(); for (const tab of tabs) flushAutosave(tab); });
window.addEventListener('focus', () => { mailActivity.sync(); checkExodus(); if (boot) profiles.refresh().catch(error => notice(error.message)); });
window.addEventListener('pagehide', () => mailActivity.sync());
function inbox() { focusView('inbox'); }
function mailSettings() {
  const dialog = modal('Mail settings', `<form id="mail-settings-form"><details class="mail-sender-settings"><summary>Sender controls</summary><label class="setting-row"><span>Block ${primarySender}<small>Applies to this exact address. Earlier letters stay in your inbox.</small></span><input type="checkbox" role="switch" name="blocked_yhwh" ${presence.blockedYhwh ? 'checked' : ''}></label></details><div class="dialog-actions"><button type="button" data-mail-cancel>Cancel</button><button type="submit" class="primary">Save</button></div></form>`);
  dialog.querySelector('form').insertAdjacentHTML('afterbegin', '<p class="muted">I pick your name from the YHWH-ness level when I hit Send. I can still get the story mixed up, Mo. Abe. Shit.</p>');
  dialog.querySelector('[data-mail-cancel]').onclick = () => dialog.close();
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    syncPresence();
    const blocked = event.target.elements.blocked_yhwh.checked;
    if (blocked && !presence.blockedYhwh) {
      if (!Number.isFinite(presence.blockedAt)) presence.blockedAt = Date.now();
      if (presence.mailUse) delete presence.mailUse.pending;
    }
    presence.blockedYhwh = blocked;
    savePresence(); dialog.close();
    refreshMail();
  };
}
$('[data-mail-settings]').onclick = mailSettings;
function mailMarkdown(text) {
  // Render numbered footnotes in editable Markdown letters.
  const footnotes = String(text).replace(/^\[\^(\d+)\]:\s*(.+)$/gm, (_, number, note) => `<p id="mail-footnote-${number}"><sup>${number}</sup> ${escape(note)}</p>`)
    .replace(/\[\^(\d+)\]/g, (_, number) => `<sup><a href="#mail-footnote-${number}" aria-label="Footnote ${number}">${number}</a></sup>`);
  return renderMarkdown(footnotes);
}
function mailAttachmentFigures(attachments) {
  return attachments.map(({ name, alt }) => {
    const bundled = mailAttachments[name];
    return bundled ? `<figure class="mail-attachment"><figcaption>${escape(alt || words.letterSeedisAttachmentAlt)}</figcaption><img src="${escape(new URL(bundled, import.meta.url).href)}" alt="${escape(alt || words.letterSeedisAttachmentAlt)}" loading="lazy"></figure>` : '';
  }).join('');
}
function renderMailMessage(host, letter, state, { preview = false, back }) {
  const source = letter.source;
  const title = addressLetter(letter, state, letter.title);
  const text = addressLetter(letter, state, words[letter.textKey] || '');
  const edit = preview ? '' : editButton(letter.textKey);
  const body = letter.format === 'markdown' ? `<div class="mail-markdown">${mailMarkdown(text)}</div>${edit}` : `<p><span class="character-copy">${escape(text)}</span> ${edit}</p>`;
  const shopLinks = letter.id === 'merch' ? merch.links() : '';
  const senders = state.senders || [state.sender || primarySender];
  const recipients = `<span>to ${escape(state.to || letter.to || 'Abe')}</span>${letter.cc ? `<span>CC: ${letter.cc.map(escape).join(', ')}</span>` : ''}${letter.bcc ? `<span>BCC: ${letter.bcc.map(escape).join(', ')}</span>` : ''}`;
  const date = preview ? '' : `<time datetime="${escape(new Date(state.at).toISOString())}">${escape(new Date(state.at).toLocaleString())}</time>`;
  const attachment = mailAttachmentFigures(attachmentsFor(letter));
  const track = letter.songId && songs.find(track => track.id === letter.songId && track.asset);
  const videoLink = track ? `<p><a href="#yhwh-song-${escape(track.id)}" data-mail-video>Watch ${escape(track.label)}</a></p>` : '';
  const verse = citationFor(letter, state.verse);
  const citation = verse ? `<div data-citation="${escape(verse)}"></div><footer class="mail-attribution">${escape(verseText('mail-attribution-prefix', verse))}<a href="${escape(verseCopy['mail-attribution-url'])}">${escape(verseCopy['mail-attribution-title'])}</a>.</footer>` : '';
  const sources = citation ? `<details class="mail-source"><summary>${escape(verseText('mail-sources'))}</summary>${citation}</details>` : '';
  const action = !preview && letter.command ? `<p><button data-command="${letter.command}">${escape(letter.action)}</button></p>` : '';
  host.innerHTML = `<article class="mail-message" ${preview ? 'data-mail-preview' : ''}><button type="button" data-mail-back>${preview ? '← All emails' : '← Inbox'}</button><h1>${escape(title)}</h1><div class="mail-envelope"><strong>YHWH</strong><span class="mail-address">${senders.map(sender => `&lt;${escape(sender)}&gt;`).join(' or ')}</span>${recipients}${date}</div><div class="mail-body">${body}${source ? `<p><a href="${escape(source.url)}">${escape(source.label)}</a></p>` : ''}${shopLinks}${videoLink}</div>${attachment}${action}${sources}</article>`;
  host.querySelector('[data-mail-back]').onclick = back;
  if (track) host.querySelector('[data-mail-video]').onclick = event => {
    event.preventDefault();
    event.stopPropagation();
    openSongVideo(track);
  };
  const embedded = preview || Boolean(letter.level) || !/^Genesis /i.test(verse || '');
  verseUI.hydrate(host, { sourceOnly: true, embedded });
}
function closeMailPreview(tab) {
  tab.mailPreview = null;
  renderInbox();
  $('[data-mail-catalog]')?.focus();
}
function renderMailPreview(host, tab) {
  const preview = tab.mailPreview;
  const messages = previewMail(preview.level);
  const selected = messages.find(({ letter }) => letter.id === preview.id);
  if (selected) {
    renderMailMessage(host, selected.letter, selected, { preview: true, back: () => {
      preview.id = null;
      renderInbox();
      host.querySelector(`[data-preview-letter="${CSS.escape(selected.letter.id)}"]`)?.focus();
    } });
    return;
  }
  const options = levels.map(({ id, label }) => `<option value="${escape(id)}" ${id === preview.level ? 'selected' : ''}>${escape(label)}</option>`).join('');
  const rows = messages.map(message => {
    const { letter, senders } = message;
    const title = addressLetter(letter, message, letter.title);
    return `<button type="button" class="mail-row" data-preview-letter="${escape(letter.id)}"><span class="mail-sender">YHWH<small title="${escape(senders.join(' or '))}">${escape(senders[0])}</small></span><span class="mail-subject">${escape(title)}</span></button>`;
  }).join('');
  host.innerHTML = `<section data-mail-preview aria-label="All emails"><div class="mail-catalog-tools"><button type="button" data-catalog-back>← Inbox</button><label>Preview mode <select>${options}</select></label></div><div class="mail-list" aria-label="Possible messages">${rows || '<p class="mail-empty muted">No letters in this mode.</p>'}</div></section>`;
  host.querySelector('[data-catalog-back]').onclick = () => closeMailPreview(tab);
  host.querySelector('select').onchange = event => {
    preview.level = event.target.value;
    renderInbox();
    host.querySelector('select').focus();
  };
  for (const row of host.querySelectorAll('[data-preview-letter]')) row.onclick = () => {
    preview.id = row.dataset.previewLetter;
    renderInbox();
    $('#inbox-view').scrollTop = 0;
    host.querySelector('[data-mail-back]').focus({ preventScroll: true });
  };
}
function renderInbox() {
  const host = $('#mail-content'), tab = active();
  const available = [...presence.letters].sort((a, b) => b.at - a.at).map(state => ({ state, letter: inboxLetter(state.id) })).filter(item => item.letter);
  const selected = available.find(item => item.state.id === tab.mailId);
  $('#mail-unread').textContent = `· ${available.filter(item => !item.state.read).length} unread`;
  if (developerMode.checked && tab.mailPreview) { renderMailPreview(host, tab); return; }
  if (selected) {
    const { letter, state } = selected;
    renderMailMessage(host, letter, state, { back: () => {
      tab.mailId = null;
      renderInbox();
      host.querySelector(`[data-mail="${CSS.escape(state.id)}"]`)?.focus();
    } });
  } else {
    const rows = available.map(({ letter, state }) => {
      const title = addressLetter(letter, state, letter.title);
      const preview = addressLetter(letter, state, words[letter.textKey] || '').replace(/\s+/g, ' ').slice(0, 140);
      const sender = state.sender || primarySender;
      return `<button type="button" class="mail-row ${state.read ? '' : 'unread'}" data-mail="${escape(state.id)}"><span class="mail-sender">${state.read ? '' : '● '}YHWH<small title="${escape(sender)}">${escape(sender)}</small></span><span class="mail-subject">${escape(title)} <span class="mail-preview">— ${escape(preview)}</span></span><time datetime="${escape(new Date(state.at).toISOString())}">${escape(new Date(state.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</time></button>`;
    }).join('');
    const catalog = developerMode.checked ? '<div class="mail-catalog-tools"><button type="button" data-mail-catalog>All emails</button></div>' : '';
    host.innerHTML = `${catalog}<div class="mail-list" aria-label="Messages">${rows || `<p class="mail-empty muted">${escape(address('No letters. A quiet miracle, Abe.', 1))}</p>`}</div>`;
    const opener = host.querySelector('[data-mail-catalog]');
    if (opener) opener.onclick = () => {
      mailActivity.pause();
      tab.mailPreview = { level: currentLevel().id, id: null };
      renderInbox();
      host.querySelector('select').focus();
    };
    for (const row of host.querySelectorAll('[data-mail]')) row.onclick = event => {
      tab.mailId = row.dataset.mail;
      if (event.isTrusted) refreshMail({ readId: tab.mailId });
      syncPresence();
      const receipt = presence.letters.find(item => item.id === tab.mailId);
      if (receipt && !receipt.read) { receipt.read = true; savePresence(); }
      renderInbox();
      $('#inbox-view').scrollTop = 0;
      host.querySelector('[data-mail-back]')?.focus({ preventScroll: true });
    };
  }
}

const walk = [
  { id: 'open', title: 'Go. I’ll show you.', text: 'Open any file. This is your filesystem. No vault. No initiation fee. I have other plans for the fee.', verse: 'Genesis 12:1', command: 'open-file', action: 'Choose a file' },
  { id: 'save', title: 'Make something that stays.', text: 'Edit a file and save it. Grand promises are easy. Persistent state is the covenant.', verse: 'Genesis 15:18', command: 'focus-editor', action: 'Back to the file' },
  { id: 'shell', title: 'Come down and look.', text: 'Open the terminal. Your shell is already here, in this directory. You can look under everything.', verse: 'Genesis 18:21', command: 'focus-terminal', action: 'Open terminal' },
  { id: 'world', title: 'There was a book before the app.', text: 'Under God and Man are other directories. Other voices. We The Nameless. Sudocode. You can leave whenever you like. I’m still asking about the house.', verse: 'Genesis 28:16–17', command: 'higher-help', action: 'Open the door' },
];
function narrative() {
  syncPresence();
  presence.enabled = true; savePresence();
  const step = walk.find(item => !presence.steps.includes(item.id));
  const dialog = modal('Take a walk', step ? `<span class="eyebrow">${presence.steps.length + 1} / ${walk.length}</span><h3>${escape(step.title)}</h3><p>${escape(step.text)}</p><small>Literary adaptation</small><div data-citation="${escape(step.verse)}"></div><div class="dialog-actions"><button data-command="pause-walk">Pause the walk</button><button class="primary" data-command="${step.command}">${step.action}</button></div><p class="muted">Progress follows what you do. Return here whenever you want.</p>` : '<h3>You found a door, not the bottom.</h3><p>The walk is complete. The rest is yours to explore.</p><button data-command="palette">Keep digging →</button>');
  verseUI.hydrate(dialog);
  for (const button of $('#dialog').querySelectorAll('[data-command]')) button.addEventListener('click', () => $('#dialog').close());
}
function progressWalk(id) {
  syncPresence();
  if (!(presence.enabled || active()?.config.values.narrative === 'true')) return;
  if (walk.find(item => !presence.steps.includes(item.id))?.id === id) { presence.steps.push(id); savePresence(); }
}
let chatPanel, chatView;
function eternalHelp() {
  nshGuide('Talk with an agent');
}
async function showChatPanel() {
  if (active().focusView === 'chat') { focusView('document', true); return; }
  if (!chatPanel) {
    chatPanel = addPanel({ id: 'yhwh-chat', title: 'Conversation', area: 'center', render(element) {
      chatView = mountChat(element, { active, address, level: currentLevel, energy: currentEnergy, call, notice,
        mobile: boot.interface === 'mobile',
        archive: () => boot.interface !== 'mobile',
      });
    }});
    draggable(chatPanel.element.querySelector('.chat-header'), 'yhwh-chat');
    chatPanel.element.hidden = true;
  }
  const tab = active();
  await chatView.ready();
  if (active() === tab) { focusView('chat'); renderChat(); focusCurrent(); }
}
function renderChat() { chatView?.render(); }
addCommand({ id: 'chat-close', name: 'Close conversation', inPalette: false, run: () => focusView('document', true) });
addCommand({ id: 'focus-document', name: 'Focus document', run: () => focusView('document') });
addCommand({ id: 'margins', name: 'In the margins · Genesis', run: () => focusView(active().focusView === 'margins' ? 'document' : 'margins') });
addCommand({ id: 'verses', name: 'Browse We The Nameless · chapter and verse', run: () => verseUI.browse() });
addCommand({ id: 'inbox', name: 'Inbox · letters from YHWH', run: inbox });
addCommand({ id: 'narrative', name: 'Take a walk', inPalette: false, run: narrative });
addCommand({ id: 'pause-walk', name: 'Pause the walk', inPalette: false, run: async () => { syncPresence(); presence.enabled = false; savePresence(); await call('settings:save', { narrative: 'false' }); await refresh(); } });
listeners.set('open', new Set([() => progressWalk('open')]));
listeners.set('save', new Set([() => progressWalk('save')]));
listeners.set('navigate', new Set([() => { renderChat(); if (active().worldRoot) progressWalk('world'); }]));
listeners.set('focus', new Set([() => { renderChat(); updateInboxBadge(); }]));

const pendingTerminal = new Map(), startingTerminals = new Set();
async function closePaneSession(tab = active()) {
  if (tab.terminalMode !== 'eternal') return closeTerminal(tab.terminalId);
  const session = tab.eternalSession;
  if (!session || session.exited) return;
  await call('terminal:close', tab.id, session.id);
  endEternal(tab, session);
}
function endEternal(tab, session, code = 0) {
  session.exited = true;
  if (session.terminal) session.terminal.options.disableStdin = true;
  if (code) tab.eternalError = `Session exited (${code}).`;
  if (tab === active()) {
    const wasFocused = session.element.contains(document.activeElement);
    renderTerminalPane(tab);
    if (wasFocused) focusTerminal(tab);
  }
}
function terminalMessage(message) {
  const tab = tabs.find(item => item.eternalSession?.id === message.id || item.terminals.some(session => session.id === message.id));
  if (!tab) { if (startingTerminals.has(message.id)) { if (!pendingTerminal.has(message.id)) pendingTerminal.set(message.id, []); pendingTerminal.get(message.id).push(message); } else if (message.type === 'error') notice(message.message); return; }
  const eternal = tab.eternalSession?.id === message.id;
  const session = eternal ? tab.eternalSession : tab.terminals.find(item => item.id === message.id);
  if (message.type === 'data') session.terminal?.write(message.data);
  if (message.type === 'prompt' && !eternal && tab === active()) emit('shell-commands', tab);
  if (message.type === 'cwd') session.cwd = message.cwd;
  if (message.type === 'exit') {
    if (eternal) endEternal(tab, session, message.code);
    else closeTerminal(message.id, true).catch(error => notice(error.message));
  }
  if (message.type === 'error') { notice(message.message); session.terminal?.write(`\r\n${message.message}\r\n`); }
}
bridge.on('terminal', terminalMessage);
bridge.on('navigation', state => {
  const tab = tabs.find(item => item.id === state.id); if (!tab) return;
  const changedDirectory = tab.cwd !== state.cwd;
  Object.assign(tab, state);
  if (changedDirectory) {
    tab.clickedDirectory = null;
    tab.fileCursor = tab.fileSelectionAnchor = undefined;
    tab.selected.clear(); tab.filesFilter = ''; tab.filesScroll = 0;
    if (tab === active()) { $('#file-filter').value = ''; $('#file-list').scrollTop = 0; }
  }
  if (tab.history[tab.historyIndex] !== tab.cwd) { tab.history.splice(tab.historyIndex + 1); tab.history.push(tab.cwd); tab.historyIndex = tab.history.length - 1; }
  if (tab.id === activeId) update(); emit('navigate', { id: tab.id, cwd: tab.cwd });
});
bridge.on('directory-changed', ({ id }) => { const tab = tabs.find(item => item.id === id); if (tab && !movingFiles) refreshWatchedDirectory(tab); });
bridge.on('anchor-changed', ({ id, anchor }) => {
  const tab = tabs.find(item => item.id === id); if (!tab) return;
  tab.anchor = anchor;
  if (tab === active()) renderAnchor(tab);
  emit('anchor', { id, anchor });
});
bridge.on('error', notice);
bridge.on('screen-recording:status', notice);
bridge.on('command', run);
bridge.on('open', opening => openRequest(opening).catch(error => notice(error.message)));
async function openRequest(opening) {
  if (opening.profiles && tabs.length) { settings('profiles'); return; }
  if (opening.warning) notice(opening.warning);
  let tab = tabs.find(item => item.id === opening.tab);
  if (opening.externalTerminal) {
    if (opening.tab && !tab) throw new Error('That tab has closed.');
    tab ||= active() || await newTab(opening.path);
    await call('terminal:external', tab.id);
    return;
  }
  if (tab) activate(tab.id);
  const info = await call('path:stat', opening.path);
  if (opening.folderRoot) {
    if (!info.directory) throw new Error('Choose a folder to open as /.');
    tab = await openFolderView(info.path);
  } else if (info.directory) { if (tab) await navigate(info.path, tab); else tab = await newTab(info.path); }
  else { tab ||= await newTab(parent(info.path)); await openFile(info.path, tab); }
  if (opening.theme) { temporaryEnergy = themeEnergy(opening.theme); applyConfig(active().config); }
  if (opening.profiles) settings('profiles');
}

function followLink({ href, wiki, newTab: separateTab, anchor }) {
  const tab = active();
  if (!href || !tab) return;
  const follow = async () => {
    if (/^(https?:|mailto:)/i.test(href)) { await call('external', href); return; }
    if (/^[a-z][\w+.-]*:/i.test(href) && !/^[a-z]:[/\\]/i.test(href)) return;
    const hash = href.indexOf('#');
    const decode = value => { try { return decodeURIComponent(value); } catch { return value; } };
    const target = hash < 0 ? href : href.slice(0, hash);
    const name = wiki ? target : decode(target);
    const heading = hash < 0 ? '' : href.slice(hash + 1);
    const chatDirectory = anchor?.closest('.conversation-log') && tab.chatThread?.directory;
    const root = tab.worldName === 'folder' && !chatDirectory ? tab.worldRoot : null;
    let destination = tab;
    if (name) {
      const directory = chatDirectory || (tab.file ? parent(root ? tab.file.path : tab.file.linkPath || tab.file.path) : tab.cwd);
      const request = {
        name, directory, root, wiki, windows: boot.platform === 'win32',
        stat: filename => call('path:stat', filename), list: folder => call('directory:list', tab.id, folder),
      };
      const info = await resolveLocalLink(request).catch(error => {
        const decoded = decode(name);
        if (wiki && decoded !== name && error.message.startsWith('Link target not found:')) {
          return resolveLocalLink({ ...request, name: decoded });
        }
        throw error;
      });
      if (active() !== tab) return;
      if (separateTab) {
        destination = root ? await openFolderView(root) : await newTab(info.directory ? info.path : parent(info.path));
      }
      if (info.directory) { await navigateFiles(info.path, destination); return; }
      const readNext = !!anchor?.closest('.reading-view');
      if (!await openFile(info.path, destination)) return;
      if (readNext && active() === destination && destination.file?.language === 'markdown') readingView();
    }
    if (heading && active() === destination && (name || !chatDirectory)) {
      const mail = anchor?.closest('.mail-message');
      if (!mail) readingView();
      const container = mail || destination.document.querySelector('.reading-view');
      if (!container) return;
      const headings = wiki ? heading.split('#').map(decode) : [decode(heading)];
      const target = sectionTarget(container, headings);
      if (!target) { notice(`Heading not found: ${headings.at(-1)}`); return; }
      target.scrollIntoView({ block: 'start' });
    }
  };
  return follow().catch(error => notice(error.message));
}
const linkSelector = '[data-url], a[href]';
const middleLinkSelector = `${linkSelector}, .cm-content [data-live-link]`;
function followLinkElement(link, newTab) {
  if (link.hasAttribute('data-url')) return call('external', link.dataset.url).catch(error => notice(error.message));
  return followLink({
    href: link.getAttribute('href'), newTab, anchor: link,
    wiki: link.classList.contains('internal-link') || !!link.closest('.conversation-log'),
  });
}
// WebKit versions without auxclick use mouseup.
const supportsAuxclick = 'onauxclick' in document;
let pressedLink;
document.addEventListener('mousedown', event => {
  if (event.button !== 1) return;
  const link = event.target.closest(middleLinkSelector);
  if (!supportsAuxclick) pressedLink = link;
  if (link) event.preventDefault();
});
document.addEventListener(supportsAuxclick ? 'auxclick' : 'mouseup', event => {
  if (event.button !== 1) return;
  const link = event.target.closest(middleLinkSelector);
  const matchesPress = supportsAuxclick || link === pressedLink;
  pressedLink = null;
  if (!link || !matchesPress || event.defaultPrevented) return;
  event.preventDefault();
  if (link.matches('.mail-message [data-mail-video]')) link.click();
  else if (link.matches('.cm-content [data-live-link]')) {
    followLink({ href: link.dataset.liveLink, wiki: link.dataset.wiki === 'true', newTab: true });
  } else followLinkElement(link, true);
});
document.addEventListener('click', event => {
  if (event.button) return;
  if (inlineVideo(event.target) && active()?.showTerminal) {
    const tab = active();
    tab.showTerminal = false;
    if (tab.expanded === 'terminal') tab.expanded = '';
    update();
  }
  const edit = event.target.closest('[data-edit-word]'); if (edit) { editWords(edit.dataset.editWord); return; }
  const shop = event.target.closest('[data-merch-store]'); if (shop) { merch.open(shop.dataset.merchStore).catch(error => notice(error.message)); return; }
  const link = event.target.closest(linkSelector);
  if (link) {
    if (!event.defaultPrevented) {
      event.preventDefault();
      followLinkElement(link, event.ctrlKey || event.metaKey);
    }
    return;
  }
  const button = event.target.closest('[data-command]'); if (button) { run(button.dataset.command); return; }
  const tab = event.target.closest(':is(#tabs, #binnamon-tabs) [data-tab-id]');
  if (!tab) return;
  if (event.target.closest('[data-close-tab], [data-close-native-tab]')) {
    Promise.resolve(closeStripTab(tab.dataset.tabId)).catch(error => notice(error.message));
  } else selectStripTab(tab.dataset.tabId);
});
const tabStrip = $('#tabs');
tabStrip.dataset.sharedDesktopTabs = '';
installTabDrag(tabStrip, { move: reorderTab });
installTabDrag($('#binnamon-tabs'), { move: (id, gap) => reorderTab(id, tabs.length + gap) });
tabStrip.parentElement.addEventListener('auxclick', event => {
  const tab = event.target.closest('[data-tab-id]');
  if (event.button === 1 && tab) {
    event.preventDefault();
    Promise.resolve(closeStripTab(tab.dataset.tabId)).catch(error => notice(error.message));
  }
});
tabStrip.parentElement.addEventListener('keydown', event => {
  if (event.target.hasAttribute('data-tab-id') && (event.key === ' ' || event.key === 'Enter')) {
    event.preventDefault();
    selectStripTab(event.target.dataset.tabId);
  }
});
tabStrip.addEventListener('yhwh:activate-last-workspace-tab', () => {
  const tab = tabs.at(-1);
  if (tab) activate(tab.id);
});
let desktopRequestSerial;
tabStrip.addEventListener('yhwh:desktop-tab-state', event => {
  const { selected, tabs: legacyIds, windows, request } = JSON.parse(event.detail);
  if (windows) {
    sharedDesktopTabs = true;
    nativeTabs.clear();
    for (const { id, title } of windows) nativeTabs.set(id, title);
  }
  for (const id of externalLayouts.keys()) {
    if (!(windows ? nativeTabs.has(id) : legacyIds.includes(id))) externalLayouts.delete(id);
  }
  const changed = selected !== externalTab;
  externalTab = selected;
  if (active()) {
    if (changed) {
      update();
      requestAnimationFrame(fitTerminal);
      if (externalTab === null && document.hasFocus()) restoreFocus(active());
    } else if (windows) tabTitles();
  }
  if (request && desktopRequestSerial !== request.serial) {
    desktopRequestSerial = request.serial;
    if (request.command === 'welcome') showBinnamonWelcome();
    else if (request.command === 'new-tab') run('new-tab');
    else if (request.command === 'close-tab' && selected === null) closeTab().catch(error => notice(error.message));
    else if (request.command === 'select-tab' && selected === null) activate(request.id);
    else if (request.command === 'last-tab' && selected === null) activate(tabs.at(-1)?.id);
  }
});
tabStrip.addEventListener('yhwh:desktop-tab-key', event => {
  const chord = /^(?:(ctrl|alt)\/([1-9])|ctrl\/shift\/([bef]))$/.exec(event.detail);
  if (!chord) return;
  const [, modifier, digit, letter] = chord;
  const target = document.hasFocus() ? document.activeElement : event.currentTarget;
  const forwarded = new KeyboardEvent('keydown', {
    key: digit || letter.toUpperCase(), code: digit ? `Digit${digit}` : `Key${letter.toUpperCase()}`,
    ctrlKey: modifier !== 'alt', altKey: modifier === 'alt', shiftKey: Boolean(letter), bubbles: true, cancelable: true,
  });
  forwardedMailKeys.add(forwarded);
  target.dispatchEvent(forwarded);
});
function renderFileSelection(tab) {
  const list = $('#file-list');
  list.querySelector('#active-file-row')?.removeAttribute('id');
  const selected = new Set();
  let cursor;
  for (const row of list.querySelectorAll('[data-path]')) {
    const { path, parent } = row.dataset;
    const marked = parent !== 'true' && tab.selected.has(path);
    if (marked) selected.add(path);
    const current = path === tab.fileCursor;
    row.classList.toggle('selected', marked);
    row.classList.toggle('file-cursor', current);
    if (current) cursor = row;
    if (row.getAttribute('aria-selected') !== String(marked)) row.setAttribute('aria-selected', String(marked));
  }
  if (cursor) {
    cursor.id = 'active-file-row';
    list.setAttribute('aria-activedescendant', cursor.id);
  } else list.removeAttribute('aria-activedescendant');
  if (tab.selected.size !== selected.size) tab.selected = selected;
  const count = $('#file-count'), multiple = selected.size > 1;
  count.hidden = !multiple;
  count.textContent = multiple ? `${selected.size} selected` : '';
  $('#files').dataset.multiSelection = String(multiple);
  const mode = $('#files [data-command="files-select-mode"]');
  mode.hidden = boot.interface !== 'mobile';
  mode.title = tab.fileSelectionMode ? 'Done selecting' : 'Select files';
  mode.setAttribute('aria-label', mode.title);
  mode.setAttribute('aria-pressed', String(Boolean(tab.fileSelectionMode)));
  const icon = fileIcons[tab.fileSelectionMode ? 'done' : 'select'];
  if (mode.innerHTML !== icon) mode.innerHTML = icon;
  tab.fileToolSelection?.();
}
function setFileSelectionMode(enabled, tab = active()) {
  tab.clickedDirectory = null;
  tab.fileSelectionMode = enabled;
  renderFileSelection(tab);
}
function selectFileRow(tab, row, { toggle = false, range = false } = {}) {
  const { path, parent } = row.dataset;
  const anchor = tab.fileSelectionAnchor || tab.fileCursor;
  tab.fileCursor = path;
  if (range && anchor) {
    const rows = [...$('#file-list').querySelectorAll('[data-path]')];
    const first = rows.findIndex(item => item.dataset.path === anchor), last = rows.indexOf(row);
    if (first >= 0) {
      tab.fileSelectionAnchor = anchor;
      tab.selected = new Set(rows.slice(Math.min(first, last), Math.max(first, last) + 1)
        .filter(item => item.dataset.parent !== 'true').map(item => item.dataset.path));
      renderFileSelection(tab);
      return;
    }
  }
  tab.fileSelectionAnchor = path;
  if (!toggle) tab.selected = new Set(parent === 'true' ? [] : [path]);
  else if (parent !== 'true') {
    if (tab.selected.has(path)) tab.selected.delete(path);
    else tab.selected.add(path);
  }
  renderFileSelection(tab);
}
function selectAllFiles() {
  const tab = active();
  tab.clickedDirectory = null;
  const list = $('#file-list');
  const rows = list.querySelectorAll('[data-path][data-parent="false"]');
  tab.selected = new Set(Array.from(rows, row => row.dataset.path));
  if (list.contains(document.activeElement)) list.focus({ preventScroll: true });
  renderFileSelection(tab);
}
function openFileRow(row, tab = active()) {
  return row.dataset.directory === 'true' ? navigateFiles(row.dataset.path, tab)
    : openFile(row.dataset.path, tab, { keepDirectory: true });
}
async function openFileSelection(rows, tab) {
  if (tab.openingSelection || !rows.length) return;
  if (rows.length === 1) return openFileRow(rows[0], tab);
  tab.openingSelection = true;
  const failures = [];
  try {
    for (const { dataset: { path, directory, parent } } of rows) {
      if (parent === 'true') continue;
      try {
        if (directory === 'true') await newTab(path);
        else await openFile(path, tab, { newTab: true });
      } catch (error) { failures.push(`${basename(path)}: ${error.message}`); }
    }
  } finally { tab.openingSelection = false; }
  if (failures.length) throw new Error(failures.join('\n'));
}
$('#file-list').onclick = event => {
  if (event.button !== 0) return;
  const tab = active(), previous = tab.clickedDirectory;
  tab.clickedDirectory = null;
  const row = event.target.closest('[data-path]');
  if (!row) {
    tab.selected.clear();
    tab.fileCursor = tab.fileSelectionAnchor = undefined;
    renderFileSelection(tab);
    return;
  }
  if (event.target.closest('[data-expand-folder]')) { toggleFolder(row).catch(error => notice(error.message)); return; }
  if (event.target.closest('[data-row-menu]')) { fileMenu(row.dataset.path, { folder: row.dataset.directory === 'true' }).catch(error => notice(error.message)); return; }
  const { path, directory } = row.dataset;
  const toggle = event.ctrlKey || event.metaKey || tab.fileSelectionMode;
  selectFileRow(tab, row, { toggle, range: event.shiftKey });
  $('#file-list').focus({ preventScroll: true });
  if (toggle || event.shiftKey || event.altKey || boot.interface !== 'mobile' && event.pointerType !== 'touch') return;
  if (directory === 'true' && previous !== path) {
    tab.clickedDirectory = path;
    toggleFolder(row, true).catch(error => notice(error.message));
  } else openFileRow(row, tab).catch(error => notice(error.message));
};
$('#file-list').ondblclick = event => {
  if (boot.interface === 'mobile' || event.target.closest('button') || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const row = event.target.closest('[data-path]');
  if (row) openFileRow(row).catch(error => notice(error.message));
};
$('#file-list').onauxclick = event => {
  if (event.button !== 1) return;
  const row = event.target.closest('[data-path]');
  if (row) { event.preventDefault(); openRequest({ path: row.dataset.path }).catch(error => notice(error.message)); }
};
$('#file-list').oncontextmenu = event => {
  const row = event.target.closest('[data-path]'); if (!row || row.dataset.parent === 'true') return;
  event.preventDefault();
  const tab = active(), point = { x: event.clientX, y: event.clientY };
  tab.clickedDirectory = null;
  if (!tab.selected.has(row.dataset.path)) selectFileRow(tab, row);
  const paths = selectedPaths(tab);
  if (paths.length > 1) {
    const rows = [...$('#file-list').querySelectorAll('.selected')];
    showDirectoryMenu(`${paths.length} selected`, [
      ['Open in new tabs', () => openFileSelection(rows, tab)],
      ['Rename…', () => run('files-rename')],
      ['Copy', () => { clipboardFiles = { paths, cut: false }; }],
      ['Cut', () => { clipboardFiles = { paths, cut: true }; }],
      ['Move to Trash…', () => trashFiles(paths)],
    ], { point });
  } else fileMenu(row.dataset.path, { folder: row.dataset.directory === 'true', point }).catch(error => notice(error.message));
};
let typeAhead = '', typeTimer;
installFileDrag({
  list: $('#file-list'), currentDirectory: () => active().cwd, move: moveToDirectory, notice,
  pathsFor(row) {
    const tab = active();
    tab.clickedDirectory = null;
    if (!tab.selected.has(row.dataset.path)) selectFileRow(tab, row);
    return selectedPaths();
  },
});
function iconRowStep(rows, current, direction) {
  if (current < 0) return rows[1] || rows[0];
  const origin = rows[current].getBoundingClientRect();
  const center = origin.left + origin.width / 2;
  let best, height = Infinity, distance = Infinity;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    const dy = (box.top - origin.top) * direction;
    const dx = Math.abs(box.left + box.width / 2 - center);
    if (dy > 0 && (dy < height || (dy === height && dx < distance))) {
      best = row; height = dy; distance = dx;
    }
  }
  return best;
}
function handleFilesKey(event, target) {
  const rows = [...$('#file-list').querySelectorAll('[data-path]')], tab = active();
  let current = rows.findIndex(row => row.dataset.path === tab.fileCursor);
  if (current < 0) current = rows.findIndex(row => tab.selected.has(row.dataset.path));
  const row = target?.closest('[data-path]') || rows[current];
  if ((event.ctrlKey || event.metaKey) && event.key === ' ' && !event.altKey && row) {
    selectFileRow(tab, row, { toggle: true });
    return true;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const icons = tab.filesView === 'icons';
  const vertical = ['ArrowDown', 'ArrowUp'].includes(event.key);
  let action, selection;
  if (event.key === 'Escape' && (tab.selected.size || tab.fileSelectionMode)) action = () => {
    tab.selected.clear();
    setFileSelectionMode(false, tab);
  };
  else if (event.key === 'ArrowRight' && event.shiftKey && rows[current]?.dataset.directory === 'true' && rows[current].dataset.parent !== 'true') action = () => toggleFolder(rows[current], true);
  else if (event.key === 'ArrowLeft' && tab.folders.get(row?.dataset.path)?.open) action = () => toggleFolder(row, false);
  else if (event.key === 'Home') selection = rows[0];
  else if (event.key === 'End') selection = rows.at(-1);
  else if (vertical && icons) selection = iconRowStep(rows, current, event.key === 'ArrowDown' ? 1 : -1);
  else if (vertical || (icons && ['ArrowLeft', 'ArrowRight'].includes(event.key))) {
    const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1;
    selection = current < 0 && step > 0 ? rows[1] || rows[0]
      : rows[Math.max(0, Math.min(rows.length - 1, current + step))];
  } else if (event.key === 'Backspace' || (event.key === 'ArrowLeft' && !event.repeat)) action = () => navigateFiles(parent(tab.cwd));
  else if (event.key === 'Enter') {
    if (!event.repeat) action = () => openFileSelection(tab.selected.size
      ? rows.filter(item => tab.selected.has(item.dataset.path)) : row ? [row] : [], tab);
  } else if (event.key === 'ArrowRight') {
    if (rows[current]) action = () => openFileRow(rows[current], tab);
  } else if (target && event.key.length === 1) {
    typeAhead += event.key.toLowerCase(); clearTimeout(typeTimer); typeTimer = setTimeout(() => typeAhead = '', 700);
    selection = rows.find(row => row.querySelector('.file-name').textContent.toLowerCase().startsWith(typeAhead));
  } else return;
  tab.clickedDirectory = null;
  if (selection) {
    selectFileRow(tab, selection, { range: event.shiftKey });
    selection.scrollIntoView({ block: 'nearest' });
  }
  if (action) Promise.resolve().then(action).catch(error => notice(error.message));
  return true;
}
const cursorMoves = { left: cursorCharLeft, down: cursorLineDown, up: cursorLineUp, right: cursorCharRight };
function moveWithinPane(direction) {
  const tab = active(), target = document.activeElement, pane = panePath(tab, target)[0];
  if (!pane) return;
  const key = 'Arrow' + direction[0].toUpperCase() + direction.slice(1);
  if (pane.name === 'files') return handleFilesKey({ key }, target);
  if (pane.context === 'editor' && tab.editor) return cursorMoves[direction](tab.editor);
  if (pane.name === 'document' && tab.viewer?.handleKey({ key, target })) return;
  if (pane.name === 'terminal') return;
  const scroll = pane.root.querySelector('.reading-view, #mail-content') || pane.root;
  const step = direction === 'up' || direction === 'left' ? -48 : 48;
  scroll.scrollBy(direction === 'up' || direction === 'down' ? 0 : step, direction === 'up' || direction === 'down' ? step : 0);
}
$('#location-form').onsubmit = event => {
  event.preventDefault();
  const tab = active();
  let directory = $('#location').value;
  const root = tab.worldRoot || tab.systemRoot;
  if (directory === '~' || directory.startsWith('~/')) {
    const home = homeDirectory(tab);
    directory = directory === '~' ? home : join(home, `.${directory.slice(1)}`);
  }
  else if (directory.startsWith('/') && root !== '/' && !withinPath(directory, root)) directory = join(root, '.' + directory);
  navigateFiles(directory, tab).catch(error => notice(error.message));
};
$('#location').onblur = event => { event.target.value = event.target.dataset.current; };
$('#file-filter').oninput = () => { active().clickedDirectory = null; renderFiles(); };
$('#file-title').onkeydown = event => { if (event.key === ui("enter")) { event.preventDefault(); event.target.blur(); } if (event.key === ui("escape")) { event.target.value = active().file.name; event.target.blur(); } };
$('#file-title').onblur = async event => { const tab = active(); if (!tab.file || tab.file.viewer === 'video' || tab.file.name === event.target.value) return; try { await renameTo(tab.file.path, event.target.value); } catch (error) { event.target.value = tab.file.name; notice(error.message); } };
$('#energy').oninput = event => {
  const level = unlockedLevels(edition.unlocked)[Number(event.target.value)];
  setEnergy(level.energy).catch(error => notice(error.message));
};

function rememberPane(event) {
  const tab = active();
  const pane = panePath(tab, event.target)[0];
  if (pane?.root.contains(event.target)) {
    promote(tab.focusPath, pane.name);
    tab.focusRevision++;
  }
}
document.addEventListener('focusin', rememberPane);
document.addEventListener('pointerdown', rememberPane, true);

function ownsNativeKey(event) {
  const target = event.target;
  if (target.closest('#terminals, #eternal-sessions, .initial-workbench')) return true;
  if (target.closest('input, textarea, select, [contenteditable="true"]'))
    return !/^F\d+$/.test(event.key);
  if (['Enter', ' '].includes(event.key) && target.closest('button, summary, a[href], [role="button"]')) return true;
  if (!event.ctrlKey && !event.metaKey && !event.altKey
      && /^(Arrow|Home$|End$|Page| $)/.test(event.key)
      && target.closest('.reading-view, #inbox-view, [data-panel="yhwh-chat"]')) return true;
  return (event.ctrlKey || event.metaKey) && ['a', 'c', 'x'].includes(event.key.toLowerCase())
    && !window.getSelection()?.isCollapsed;
}
function keysBlocked(event, overlay = document.querySelector('dialog[open]')) {
  const menu = $('#directory-menu'), tab = active();
  return !tab || event.defaultPrevented || event.isComposing || !!overlay
    || (event.key === 'Tab' && !(event.ctrlKey || event.metaKey))
    || (typeof menu.showPopover === 'function' && menu.matches(':popover-open'));
}
function dispatchBinding(event, binding, tab, context) {
  event.preventDefault();
  event.stopImmediatePropagation();
  const action = commandFor(binding, context, { commandsOnly: boot.interface === 'mobile' }) || binding.command;
  if (event.repeat && !(binding.spec?.incremental || withinDirection(action) || videoActions[action]?.repeat)) return;
  recordMailShortcut(event, action);
  rememberShortcut(event, context, action, binding.kind === 'exec' ? 'Executable binding' : 'Custom key module', binding.when);
  if (binding.kind === 'panel') {
    moveSplit(binding.spec).catch(error => notice(error.message));
  } else executeBinding(binding, tab, context).catch(error => notice(error.message));
}
function rememberShortcut(event, context, action, fallback, when = '') {
  const combo = fromEvent(event);
  if (combo) shortcutHistory.push({ combo, context, action, when, label: commands.get(action)?.name || action || fallback, time: Date.now() });
}

// User bindings and workspace navigation are resolved against the actual
// target. A focused viewer gets its playback keys before workspace defaults.
document.addEventListener('keydown', event => {
  if (event.isTrusted) document.body.classList.toggle('mod-follow', event.ctrlKey || event.metaKey);
  const overlay = document.querySelector('dialog[open]');
  const initialSheet = overlay?.matches('.initial-shell-dialog');
  if (keysBlocked(event, initialSheet ? null : overlay)) return;
  const tab = active(), combo = fromEvent(event);
  const pane = focusedPane(tab, event.target), embedded = inlineVideo(event.target);
  const context = embedded ? 'video' : pane?.context || '';
  const binding = bindingFor(tab.config, combo, context);
  if (initialSheet && binding?.command === 'focus-up') {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) { overlay.close(); restoreFocus(tab); }
    return;
  }
  if (initialSheet && !isTabCommand(binding?.command) && !['focus-next', 'focus-previous', 'toggle-screen-recording'].includes(binding?.command)) return;
  if (binding?.kind === 'disabled') return;
  const field = event.target.closest('input, textarea, select');
  const nativeEternal = event.target.closest('#eternal-sessions');
  const composer = event.target.matches('#yhwh-chat-form textarea:not([readonly]):not(:disabled)') ? event.target : null;
  const promptStart = nativeEternal ? tab.eternalSession?.atPromptStart : composer?.value === '';
  const custom = customBinding(binding, tab.config);
  if (context === 'video' && !custom) {
    const id = embedded && videoActionForKey(event);
    const action = embedded ? id && (event.repeat && !videoActions[id].repeat ? true : inlineVideoAction(embedded, id))
      : tab.viewer?.root.contains(event.target) && tab.viewer.handleKey(event);
    if (action) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof action === 'string') rememberShortcut(event, context, action, 'Video playback', 'video');
      return;
    }
  }
  if (combo === 'slash' && promptStart && !binding) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) {
      rememberShortcut(event, context, 'slash-commands');
      slashCommands({ fromPrompt: true, composer });
    }
    return;
  }
  if (!binding) return;
  const workspaceControl = isWorkspaceNavigation(binding.command) || binding.kind === 'panel' ||
    ['cycle-terminal', 'toggle-files', 'toggle-maximized-terminal', 'toggle-focus-area', 'toggle-screen-recording'].includes(binding.command);
  const native = ownsNativeKey(event);
  if (!custom) {
    if (nativeEternal && !workspaceControl &&
        !['help', 'shortcut-guide', 'hotkeys', 'slash-commands', 'terminal-copy', 'terminal-paste'].includes(binding.command)) return;
    if (field && ['location', 'back', 'forward'].includes(binding.command)) return;
    if (withinDirection(binding.command) && (field || event.target.closest('.initial-workbench'))) return;
    if (event.target.closest('.initial-workbench input') && !workspaceControl && !['help', 'hotkeys'].includes(binding.command)) return;
    if (binding.when && native && !(context === 'terminal' || context === 'editor' && !field)) return;
  }
  dispatchBinding(event, binding, tab, context);
}, true);

// Views can handle their own DOM events. Unhandled keys stay with the
// focused pane or the host platform.
document.addEventListener('keydown', event => {
  if (keysBlocked(event)) return;
  const tab = active();
  const pane = focusedPane(tab, event.target);
  const context = inlineVideo(event.target) ? 'video' : pane?.context || '';
  const combo = fromEvent(event);
  if (bindingFor(tab.config, combo, context)?.kind === 'disabled') return;
  if (event.key === 'Escape' && event.target.closest('[data-panel="yhwh-chat"], #inbox-view')) {
    event.preventDefault();
    rememberShortcut(event, context, '', 'Back to the previous view');
    if (tab.focusView === 'inbox' && tab.mailPreview?.id) $('[data-mail-back]').click();
    else if (tab.focusView === 'inbox' && tab.mailPreview) closeMailPreview(tab);
    else focusView('document', true);
    return;
  }
  if (ownsNativeKey(event)) {
    // Find remains available from the PDF's page number and zoom controls.
    if (tab.viewer && tab.file.viewer === 'pdf' && tab.viewer.root.contains(event.target)
        && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && tab.viewer.handleKey(event)) {
      event.preventDefault();
      rememberShortcut(event, context, '', 'Find in PDF');
    }
    return;
  }
  const navigation = context === 'files' && filesNavigationKeys[combo];
  if (navigation) {
    event.preventDefault();
    if (!event.repeat) {
      recordMailShortcut(event, navigation);
      rememberShortcut(event, context, navigation, '', 'files');
      run(navigation);
    }
    return;
  }
  const handled = pane?.name === 'files' && event.target.closest('#file-list')
    ? handleFilesKey(event, event.target)
    : pane?.name === 'document' && context !== 'video' && tab.viewer?.handleKey(event);
  if (handled) {
    event.preventDefault();
    if (context !== 'files' || event.key.length !== 1)
      rememberShortcut(event, context, '', context === 'files' ? 'Navigate files' : 'Viewer control', context === 'files' ? 'files' : '');
    return;
  }
  const layout = paneLayout(tab);
  if (event.key === 'Escape' && layout.expanded) {
    rememberShortcut(event, context, 'maximize');
    layout.expanded = ''; update(); restoreFocus(tab); requestAnimationFrame(fitTerminal);
  }
});

document.addEventListener('keyup', event => document.body.classList.toggle('mod-follow', event.ctrlKey || event.metaKey));
window.addEventListener('blur', () => document.body.classList.remove('mod-follow'));

function resizer(selector, panel, position) {
  $(selector).onpointerdown = event => {
    const tab = active(), layout = paneLayout(tab), handle = event.currentTarget;
    if (event.button !== 0 || layout.expanded === panel) return;
    event.preventDefault();
    const { element, minimum, maximum, property, axis } = panelSize(panel);
    const start = position(event), initial = element.getBoundingClientRect()[axis];
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = current => {
      if (active() !== tab || paneLayout(tab) !== layout) return;
      const size = Math.max(minimum, Math.min(maximum, initial + position(current) - start));
      layout.panelSizes[property] = size;
      applyPanelSizes(tab);
    };
    handle.onlostpointercapture = () => { handle.onpointermove = null; };
  };
}
resizer('.sidebar-resize', 'files', event => event.clientX);
resizer('.terminal-resize', 'terminal', event => -event.clientY);
new ResizeObserver(() => fitTerminal()).observe($('#terminal-panel'));
for (const [selector, id] of [['#files > header', 'files'], ['#terminal-panel > header', 'terminal'], ['#document > header', 'document']]) draggable($(selector), id);
for (const [selector, area] of [['#navigation-area', 'left'], ['#right-panels', 'right'], ['#center-panels', 'center'], ['#terminal-panel', 'bottom']]) {
  const element = $(selector);
  element.ondragover = event => { if (event.dataTransfer.types.includes('application/x-yhwh-panel')) event.preventDefault(); };
  element.ondrop = event => { const id = event.dataTransfer.getData('application/x-yhwh-panel'); if (id) { event.preventDefault(); event.stopPropagation(); try { movePanel(id, area); } catch (error) { notice(error.message); } } };
}

(async () => {
  boot = await call('bootstrap'); words = boot.words; $('#higher-help').textContent = words.helpButton;
  if (boot.nativeTerminal) setInterval(syncNativeTerminal, 100);
  if (boot.externalTerminal) addCommand({ id: 'terminal-external', name: 'Open external terminal', run: () => call('terminal:external', active().id) });
  profiles.render();
  profiles.refresh().catch(error => notice(error.message));
  if (boot.song) songPlayer.update(boot.song);
  if (boot.interface !== 'mobile') addCommand({ id: 'chat-history', name: 'Saved conversations', run: showChatPanel });
  if (boot.terminalAppearance?.theme.background) {
    $('#terminals').style.backgroundColor = $('#terminal-eternal').style.backgroundColor = boot.terminalAppearance.theme.background;
  }
  installNHS(pluginAPI());
  $('#merch-shortcut').innerHTML = merch.links();
  try { await openRequest(boot.initial); } catch (error) { notice(error.message); if (!tabs.length) await newTab(boot.home); }
  for (const opening of boot.pending) await openRequest(opening);
  if (boot.binnamon) mountBinnamon((...args) => call('binnamon:sync', ...args), changed => bridge.on('binnamon:changed', changed));
  if ('pokeDueAt' in presence) { delete presence.pokeDueAt; savePresence(); }
  mailActivity.sync();
  for (const [id, messages] of pendingTerminal) { if (tabs.some(tab => tab.id === id)) for (const message of messages) terminalMessage(message); }
  pendingTerminal.clear();
  // A small public surface for plugins and interactive inspection. No Node in
  // the renderer; disk operations still cross the explicit preload boundary.
  window.YHWH = { ...pluginAPI(), commands, tabs, active, run, refresh, newTab, openFile, setAnchor, createName: names.create, focusTerminal: revealTerminal };
  const mobile = boot.interface === 'mobile';
  if (mobile) Object.assign(window.YHWH, { reorderTab, tabTitle, setMailForeground(foreground) {
    mobileMailForeground = foreground;
    mailActivity.sync();
  }, updateMobileHome(home, samuel) {
    if (boot.home === home && boot.samuel === samuel) return;
    Object.assign(boot, { home, samuel });
    update();
  } });
  window.YHWH.initial = installInitial(window.YHWH, {
    get home() { return boot.home; }, mobile, platform: boot.platform, call, promptPath, displayPath,
    switchToUnix: () => setTerminalMode('terminal'),
    settings,
    navigationKey: event => navigationKey(event, boot.capabilities?.terminal === false || active().terminalMode !== 'initial' ? 'document' : 'terminal'),
  });
  installLogos(window.YHWH, { mobile: boot.interface === 'mobile', call, modal, openBin: async (tab, directory) => {
    if (!withinPath(directory, tab.worldRoot || tab.systemRoot)) tab = await newTab(directory);
    tab.showFiles = true;
    await navigateFiles(directory, tab);
  } });
  window.dispatchEvent(new Event('yhwh:ready'));
  if (boot.interface === 'three') {
    try { const { install } = await import(boot.effectsURL); window.YHWH.three = install(window.YHWH); }
    catch (error) { console.error(error); notice('Visual effects could not load. All tools are still available.'); }
  }
})().catch(error => { console.error(error); notice(error.message); });
