import { text as interfaceText } from '../../lib/text.cjs';
import interfaceCopy from '../../../etc/obsidian/text-main.json';
const ui = interfaceText(interfaceCopy);
const mailFeatures = ['files', 'editor', 'save', 'search', 'settings', 'songs', 'hotkeys', 'about', 'offerings', 'inbox', 'modes'];
const commandMailFeatures: Record<string, string> = {
  'open-navigator': 'files', 'toggle-navigator': 'files', 'focus-files': 'files', 'open-atlas': 'files',
  'new-file': 'files', 'new-folder': 'files', up: 'files',
};
import { Component, FileSystemAdapter, FileView, MarkdownRenderer, Modal, Notice, Platform, Plugin, PluginSettingTab, requestUrl, setIcon, Setting, TFile, TFolder, WorkspaceLeaf } from 'obsidian';
import { ancestors, config, COPY, CopyKey, isText, parent, resolvePath, Settings, settings } from './core';
import email from '../../../etc/default/yhwh-emails.json';
import modeMail from '../../../etc/default/mode-mail.json';
import mailImages from '../../lib/mode-mail-images.mjs';
import { addressLetter, attachmentsFor, citationFor, inboxLetter, previewMail, recurringLetters,
  recordMailUse, nextUseLetter, recordUseDelivery, type InboxLetter, type MailPresence, type MailReceipt } from '../../lib/inbox.cjs';
import { watchMailActivity } from '../../lib/mail-activity.mjs';
import { citedVerseDisplay } from '../../lib/verse-display.cjs';
import letterCopy from '../../../etc/default/words.json';
import verseCopy from '../../../etc/default/text-verses.json';
import { ORIGIN as circusOrigin, parsePair, type CircusPair } from '../../lib/circus.cjs';
import { addressCopy, createLevelAsides, freeMaximum, levelAt, levels, nextUpgrade, songs, stripe, unlockedLevels, unstealUpgrade, welcomeHeading, type EditionState } from '../../lib/levels.cjs';
import { addGenesisTranslation } from '../../lib/genesis-inscription.mjs';
import { genesisBackgrounds } from '../../lib/welcome-background.mjs';
import { Navigator, ConsoleView, TextView, NAV, CONSOLE, TEXT, button, prompt } from './views';
import { Atlas, ATLAS } from './atlas';
import { installHotkeys } from './hotkeys';
import { NHS, NHSView } from './nhs';
import { createSeed, hostOnly, seeds, universeName } from '../../lib/universe-seeds.cjs';
import { mountGuide } from '../../lib/nsh.cjs';
import { mountTerminalSettings } from '../../lib/terminal-settings-view.mjs';
import { mountUnixBasics } from '../../lib/unix-basics.mjs';
import { SongLibrary, SONGS } from './song-library';
const { planName } = require('../../lib/names.mjs') as {
  planName(request: { kind: string; type: string; name: string; agent: string; description: string }): {
    directories: string[]; files: { path: string; content: string }[]; path: string; directory: boolean;
  };
};

export default class YHWH extends Plugin {
  settings!: Settings;
  current!: Settings;
  folder = '';
  anchor = '';
  circus?: CircusPair;
  private circusRequest?: Promise<CircusPair>;
  private preparedCircus?: CircusPair;
  circusError = '';
  get circusBusy() { return Boolean(this.circusRequest); }
  private nextLevelAside = createLevelAsides();
  private welcomeLevel?: string;
  private welcomeAside?: string | null;
  configErrors: string[] = [];
  listeners = new Set<() => void>();
  private navigation = 0;
  private openingInPlace = new Set<TFile>();
  private saving: Promise<void> = Promise.resolve();
  private savingUpgrade = false;
  samuelMode = false;
  private status!: HTMLElement;
  private editor?: WorkspaceLeaf;
  private videoHidesConsole?: WorkspaceLeaf;
  private hiddenConsoleGroups = new Set<HTMLElement>();
  private hotkeys?: ReturnType<typeof installHotkeys>;
  private folderHistory: string[] = [];
  private folderHistoryIndex = -1;
  private closed = false;
  private mailPresence: MailPresence = { letters: [] };
  private inboxEnabled = true;
  private mailActivity?: ReturnType<typeof watchMailActivity>;
  private mailPreview = false;
  private refreshMailList?: () => void;
  private lastMailPaneUse = new Map<string, number>();

  async onload() {
    this.closed = false;
    this.samuelMode = Platform.isMobileApp;
    if (Platform.isDesktopApp) {
      const { isSamuelRuntime } = require('../../lib/runtime-mode.cjs') as { isSamuelRuntime(): Promise<boolean> };
      this.samuelMode = await isSamuelRuntime();
    }
    const stored = await this.loadData();
    this.settings = settings(stored);
    this.mailPresence = Array.isArray(stored?.mailPresence?.letters) ? stored.mailPresence : { letters: [] };
    this.inboxEnabled = stored?.inboxEnabled !== false;
    this.trackMail();
    this.current = { ...this.settings };
    this.folder = this.app.vault.getAbstractFileByPath(this.settings.folder) instanceof TFolder ? this.settings.folder : '';
    this.anchor = this.folder;
    this.hotkeys = installHotkeys(this);
    this.registerView(NAV, leaf => new Navigator(leaf, this));
    this.registerView(CONSOLE, leaf => new ConsoleView(leaf, this));
    this.registerView(TEXT, leaf => new TextView(leaf, this));
    this.registerView(ATLAS, leaf => new Atlas(leaf, this));
    this.registerView(NHS, leaf => new NHSView(leaf));
    this.registerView(SONGS, leaf => new SongLibrary(leaf, () => this.level().id));
    this.addRibbonIcon('flame', ui("yhwh-open-navigator"), () => {
      this.useMail('files');
      this.run(() => this.show(NAV));
    });
    this.status = this.addStatusBarItem();
    this.status.addClass('yhwh-status');
    this.registerDomEvent(this.status, 'click', () => this.help());
    const commands: Array<[string, string, () => unknown, string?]> = [
      ['open-navigator', ui("open-navigator"), () => this.show(NAV)],
      ['toggle-navigator', ui("toggle-navigator"), () => this.toggle(NAV), 'e'],
      ['focus-files', ui("toggle-file-manager-in-the-workspace"), () => this.toggleFilesFocus(), 'd'],
      ['toggle-console', ui("toggle-navigation-console"), () => this.toggle(CONSOLE), 'b'],
      ['open-atlas', ui("open-3d-directory"), () => this.show(ATLAS)],
      ['new-human-school', 'New Human School', () => this.school(null)],
      ['new-human-school-folder', 'New Human School · Practice this folder', () => this.school(this.folder)],
      ['emails', 'Read YHWH emails', () => this.emails()],
      ['songs', 'Songs', () => this.songLinks()],
      ['manage-bshrc', 'Manage ~/.bshrc', () => this.manageBshrc()],
      ['up', ui("go-to-parent-folder"), () => this.go(parent(this.folder))],
      ['new-file', ui("new-file-in-current-folder"), () => this.newFile()],
      ['new-folder', ui("new-folder-in-current-folder"), () => this.newFolder()],
      ['slash-commands', 'Slash commands', () => this.slashCommands()],
      ['universe-new', 'Nu · Make new universe', () => this.universeDialog()],
      ['universe-enter', 'Cd · Enter universe', () => this.enterUniverse(this.folder)],
      ['universe-go', 'Open folder as / in YHWH', () => this.openFolderView(this.folder)],
      ['cvnt', 'cvnt · Covenant · Open a root shell', () => {
        if (!Platform.isDesktopApp) throw new Error('Covenant needs a Unix terminal with system sudo.');
        const covenant = require('../../lib/cvnt.cjs') as { open(): Promise<void> };
        return covenant.open();
      }],
      ['reload-config', ui("reload-folder-configuration"), () => this.go(this.folder)],
      ['hello-world', ui("hello-world"), () => new Notice(this.current.energy ? this.settings.copy.hello : ui("hello-world-"))],
      ['offerings', ui("offerings"), () => this.offerings()],
      ['upgrades', 'Upgrade YHWH', () => this.upgrades()],
      ['hotkeys', 'Hotkeys', () => this.openHotkeys()],
      ['help', ui("help-and-about"), () => this.help()],
      ['nsh-guide', 'NSH guide', () => this.nshGuide()],
    ];
    for (const [id, name, callback, key] of commands) this.addCommand({ id, name,
      ...(key ? { hotkeys: [{ modifiers: ["Ctrl" as const], key }] } : {}),
      callback: () => {
        const feature = commandMailFeatures[id];
        if (feature) this.useMail(feature);
        this.run(callback);
      },
    });
    this.addSettingTab(new YHWHSettings(this));
    this.registerEvent(this.app.workspace.on('file-open', file => {
      const view = this.app.workspace.getActiveViewOfType(FileView);
      if (view) this.editor = view.leaf;
      if (view?.getViewType() === 'video') this.videoHidesConsole = view.leaf;
      this.updateConsoleVisibility();
      if (file && this.current.followActive && !this.openingInPlace.has(file)) this.run(() => this.go(file.parent?.path ?? ''));
    }));
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf?.view.getViewType() === 'video') this.videoHidesConsole = leaf;
      this.updateConsoleVisibility(leaf ?? undefined);
    }));
    const filesChanged = () => {
      if (this.folder && !(this.app.vault.getAbstractFileByPath(this.folder) instanceof TFolder)) this.run(() => this.go(''));
      else this.changed();
    };
    this.registerEvent(this.app.vault.on('create', filesChanged));
    this.registerEvent(this.app.vault.on('delete', filesChanged));
    this.registerEvent(this.app.vault.on('rename', filesChanged));
    this.registerObsidianProtocolHandler('yhwh', params => this.run(async () => {
      if (params.folder !== undefined) await this.go(resolvePath('', params.folder));
      if (params.file) {
        const file = this.app.vault.getAbstractFileByPath(resolvePath('', params.file));
        if (!(file instanceof TFile)) throw new Error(ui("file-not-found-"));
        await this.open(file);
      } else await this.show(params.view === 'three' ? ATLAS : params.view === 'console' ? CONSOLE : NAV);
    }));
    this.app.workspace.onLayoutReady(() => this.run(async () => {
      await this.go(this.folder);
      if (this.settings.autoOpen && !this.app.workspace.getLeavesOfType(NAV).length) await this.show(NAV);
    }));
  }

  run(action: () => unknown) {
    Promise.resolve().then(action).catch(error => { console.error(ui("yhwh-"), error); new Notice((error as Error).message); });
  }
  navigatorKey(event: KeyboardEvent, navigator: Navigator) {
    return this.hotkeys?.dispatch(event, { pane: 'files', navigator }) ?? true;
  }
  openHotkeys() {
    this.useMail('hotkeys');
    return this.hotkeys?.open();
  }
  watch(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
  changed() {
    const level = this.level();
    if (level.id !== 'nietzsche') this.clearCircus();
    this.status?.setText(`𐤉𐤄𐤅𐤄 · /${this.folder} · ${level.label}`);
    this.listeners.forEach(callback => callback());
  }
  async save() {
    // Navigation and settings edits can overlap; preserve their write order.
    const snapshot = JSON.parse(JSON.stringify({ ...this.settings, mailPresence: this.mailPresence, inboxEnabled: this.inboxEnabled }));
    this.saving = this.saving.catch(() => {}).then(() => this.saveData(snapshot));
    await this.saving;
  }
  async setDeveloperMode(enabled: boolean) {
    this.settings.developerMode = this.current.developerMode = enabled;
    this.changed();
    await this.save();
  }
  async go(path: string, historyIndex?: number) {
    path = resolvePath('', path);
    const folder = this.app.vault.getAbstractFileByPath(path || '/');
    if (!(folder instanceof TFolder)) throw new Error(ui("folder-not-found-", path));
    const serial = ++this.navigation;
    const current = { ...this.settings };
    const errors: string[] = [];
    for (const directory of ancestors(path)) {
      for (const filename of ['rc', 'rc.obsidian']) {
        const file = [directory, '.yhwh', filename].filter(Boolean).join('/');
        try {
          if (!await this.app.vault.adapter.exists(file)) continue;
          const result = config(await this.app.vault.adapter.read(file), directory, path);
          Object.assign(current, result.values);
          errors.push(...result.errors.map(error => `${file}: ${error}`));
        } catch (error) { errors.push(`${file}: ${(error as Error).message}`); }
      }
    }
    if (serial !== this.navigation || this.closed) return;
    if (historyIndex !== undefined) this.folderHistoryIndex = historyIndex;
    else if (this.folderHistory[this.folderHistoryIndex] !== path) {
      this.folderHistory.splice(this.folderHistoryIndex + 1, Infinity, path);
      this.folderHistoryIndex = this.folderHistory.length - 1;
    }
    this.folder = path;
    this.current = current;
    this.configErrors = errors;
    this.settings.folder = path;
    this.changed();
    await this.save();
  }
  async goHistory(step: number) {
    for (let index = this.folderHistoryIndex + step; index >= 0 && index < this.folderHistory.length; index += step) {
      const path = this.folderHistory[index];
      if (this.app.vault.getAbstractFileByPath(path || '/') instanceof TFolder) {
        await this.go(path, index);
        return;
      }
    }
  }
  entries(directory = this.folder): Array<TFile | TFolder> {
    const folder = this.app.vault.getAbstractFileByPath(directory || '/');
    if (!(folder instanceof TFolder)) return [];
    return folder.children.filter((file): file is TFile | TFolder => file instanceof TFile || file instanceof TFolder).sort((a, b) =>
      Number(b instanceof TFolder) - Number(a instanceof TFolder) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  async show(type: string, center = false) {
    if (type === CONSOLE) this.restoreConsole();
    let leaf = center ? undefined : this.app.workspace.getLeavesOfType(type)[0];
    if (!leaf) {
      leaf = type === CONSOLE ? this.app.workspace.getLeaf('split', 'horizontal') :
        type === NAV && !center ? this.app.workspace.getLeftLeaf(false) ?? this.app.workspace.getLeaf('tab') : this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    return leaf;
  }
  async openInitial(source?: string) {
    const { setting } = this.app as typeof this.app & { setting?: { close(): void } };
    setting?.close();
    const leaf = await this.show(CONSOLE);
    await this.focusPane(leaf);
    if (source && leaf.view instanceof ConsoleView) leaf.view.stage(source);
  }
  unixBasics(container: HTMLElement, close?: () => void) {
    mountUnixBasics(container, {
      canPractice: topic => topic.vault === true,
      practice: source => { close?.(); return this.openInitial(source); },
      report: error => new Notice(error.message),
    });
  }
  showUnixBasics() {
    const modal = new Modal(this.app);
    modal.titleEl.setText('Unix basics');
    this.unixBasics(modal.contentEl, () => modal.close());
    modal.open();
  }
  async toggle(type: string) {
    if (type === CONSOLE && this.hiddenConsoleGroups.size) return this.show(CONSOLE);
    const leaves = this.app.workspace.getLeavesOfType(type);
    if (leaves.length) leaves.forEach(leaf => leaf.detach());
    else await this.show(type);
  }
  async school(folder: string | null) {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(NHS)[0] ?? workspace.getLeaf('tab');
    await leaf.setViewState({ type: NHS, state: { folder }, active: true });
    await workspace.revealLeaf(leaf);
  }
  async toggleFilesFocus() {
    const center = this.app.workspace.getLeavesOfType(NAV).filter(leaf => leaf.getRoot() === this.app.workspace.rootSplit);
    if (center.length) {
      center.forEach(leaf => leaf.detach());
      await this.show(NAV);
    } else await this.show(NAV, true);
  }
  private restoreConsole() {
    for (const group of this.hiddenConsoleGroups) group.classList.remove('yhwh-console-hidden-for-video');
    this.hiddenConsoleGroups.clear();
  }
  private updateConsoleVisibility(leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit) ?? undefined) {
    // Obsidian shares the split between document tabs. Change its visibility
    // without detaching its live console view or hiding other host views.
    if (leaf && ![NAV, CONSOLE, 'video'].includes(leaf.view.getViewType())) this.videoHidesConsole = undefined;
    if (!this.videoHidesConsole?.view.containerEl.isConnected) this.videoHidesConsole = undefined;
    this.restoreConsole();
    if (!this.videoHidesConsole || leaf?.view.getViewType() === CONSOLE) return;
    for (const consoleLeaf of this.app.workspace.getLeavesOfType(CONSOLE)) {
      const group = consoleLeaf.view.containerEl.closest<HTMLElement>('.workspace-tabs');
      if (!group || group.querySelector('.workspace-leaf-content:not([data-type="yhwh-console"])')) continue;
      group.classList.add('yhwh-console-hidden-for-video');
      this.hiddenConsoleGroups.add(group);
    }
  }
  private documentLeaf() {
    const leaves = this.documentLeaves();
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    return (recent && leaves.includes(recent) ? recent : leaves.find(leaf => leaf === this.editor)) ?? leaves[0];
  }
  private async focusPane(leaf: WorkspaceLeaf) {
    const { workspace } = this.app;
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
    if (leaf.view instanceof Navigator) leaf.view.focusRow();
    else if (leaf.view instanceof ConsoleView) leaf.view.focusPrompt();
    else leaf.view.containerEl.querySelector('video')?.focus();
  }
  focusDocument() {
    const leaf = this.documentLeaf();
    if (leaf) return this.focusPane(leaf);
  }
  focusNextPane(pane: string, direction: number) {
    const { workspace } = this.app;
    const panes = new Map([
      ['files', workspace.getLeavesOfType(NAV).find(leaf => leaf.view.containerEl.getClientRects().length)],
      ['terminal', workspace.getLeavesOfType(CONSOLE).find(leaf => leaf.view.containerEl.getClientRects().length)],
      ['editor', this.documentLeaf()],
    ]);
    const enabled = [...panes].filter(([, leaf]) => leaf);
    if (enabled.length < 2) return;
    const from = enabled.findIndex(([name]) => pane === name);
    const index = from < 0 ? (direction > 0 ? 0 : enabled.length - 1) : (from + direction + enabled.length) % enabled.length;
    return this.focusPane(enabled[index][1]!);
  }
  private documentLeaves() {
    const leaves: WorkspaceLeaf[] = [];
    this.app.workspace.iterateRootLeaves(leaf => {
      if (![NAV, CONSOLE].includes(leaf.view.getViewType())) leaves.push(leaf);
    });
    return leaves;
  }
  async focusTab(position: number) {
    const { workspace } = this.app;
    const leaves = this.documentLeaves();
    const recent = workspace.getMostRecentLeaf(workspace.rootSplit);
    const current = (recent && leaves.includes(recent) ? recent : leaves.find(leaf => leaf === this.editor)) ?? leaves[0];
    const tab = leaves.filter(leaf => leaf.parent === current?.parent)[position - 1];
    if (!tab) return;
    await workspace.revealLeaf(tab);
    workspace.setActiveLeaf(tab, { focus: true });
  }
  async open(file: TFile, newTab = false, keepFolder = false) {
    // Obsidian owns its supported formats and the editor the user already knows.
    const native = new Set(ui("md-canvas-base-pdf-png-jpg-jpeg-gif-webp-avif-bm").split(' '));
    if (!native.has(file.extension.toLowerCase()) &&
      (file.stat.size > 2_000_000 || !isText(file.name, await this.app.vault.readBinary(file))))
      throw new Error(ui("this-file-is-binary-unsupported-or-larger-than-2"));
    const workspace = this.app.workspace;
    // Console commands should open files in the editor's tab group, preserving
    // the console split. Obsidian otherwise targets the currently active group.
    const editors: WorkspaceLeaf[] = [];
    workspace.iterateRootLeaves(leaf => {
      if (leaf.view instanceof FileView || leaf.view.getViewType() === 'empty') editors.push(leaf);
    });
    const editor = editors.includes(this.editor!) ? this.editor : editors[0];
    if (editor) workspace.setActiveLeaf(editor, { focus: false });
    const leaf = workspace.getLeaf(newTab ? 'tab' : false);
    if (keepFolder) this.openingInPlace.add(file);
    try {
      if (native.has(file.extension.toLowerCase())) await leaf.openFile(file);
      else await leaf.setViewState({ type: TEXT, state: { file: file.path }, active: true });
      this.editor = leaf;
      await workspace.revealLeaf(leaf);
      if (leaf.view.getViewType() === 'video') {
        this.videoHidesConsole = leaf;
        this.updateConsoleVisibility(leaf);
        leaf.view.containerEl.querySelector('video')?.focus();
      }
    } finally {
      if (keepFolder) this.openingInPlace.delete(file);
    }
  }
  async newFile() {
    const { vault } = this.app, folder = this.folder;
    for (let suffix = 0; ; suffix++) {
      const path = resolvePath(folder, suffix ? `Nameless ${suffix}.md` : 'Nameless.md');
      if (vault.getAbstractFileByPath(path)) continue;
      let file: TFile;
      try { file = await vault.create(path, ''); }
      catch (error) {
        if (await vault.adapter.exists(path)) continue;
        throw error;
      }
      await this.open(file, true);
      return;
    }
  }
  async newFolder() {
    const name = await prompt(this.app, ui("new-folder"), ui("folder-name"));
    if (name === null) return;
    if (!name.trim()) throw new Error(ui("enter-a-folder-name-"));
    await this.app.vault.createFolder(resolvePath(this.folder, name));
  }
  slashCommands() {
    const modal = new Modal(this.app);
    modal.setTitle('Slash commands');
    for (const [kind, name, title] of [['thing', '/name', 'Add a skill'], ['place', '/place', 'Add a place']] as const)
      new Setting(modal.contentEl).setName(title).addButton(button => button.setButtonText(name).onClick(() => {
        modal.close(); this.addShellName(kind);
      }));
    modal.open();
  }
  addShellName(kind: 'thing' | 'place') {
    const directory = this.folder, place = kind === 'place';
    const modal = new Modal(this.app).setTitle(place ? 'Add place' : 'Add name');
    const form = modal.contentEl.createEl('form', { cls: 'yhwh-universe-form' });
    const input = (label: string, value = '') => form.createEl('label', { text: label })
      .createEl('input', { type: 'text', value, attr: { required: '' } });
    const name = input('Name');
    const architecture = place ? input('Architecture (none, civ, or custom)', 'none') : null;
    const agent = place ? null : input('Agent (codex or claude)', 'codex');
    const description = place ? null : input('When to use this skill');
    const error = form.createEl('p', { attr: { role: 'alert' } });
    const submit = form.createEl('button', { type: 'submit', text: 'Create', cls: 'mod-cta' });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      const { vault } = this.app, created: string[] = [];
      const target = (file: string) => resolvePath(directory, file);
      let file: TFile | undefined;
      try {
        const plan = planName({ kind, name: name.value, type: architecture?.value.trim() || 'skill',
          agent: agent?.value.trim() || 'codex', description: description?.value || '' });
        for (const folder of plan.directories) {
          const path = target(folder);
          if (!place && (await vault.adapter.stat(path))?.type === 'folder') continue;
          await vault.createFolder(path);
          created.push(path);
        }
        for (const item of plan.files) file = await vault.create(target(item.path), item.content);
        modal.close();
        this.run(async () => {
          if (place) await this.go(target(plan.path));
          else if (file) await this.open(file, true);
        });
      } catch (cause) {
        for (const folder of created.reverse()) await vault.adapter.rmdir(folder, false).catch(() => {});
        error.textContent = (cause as Error).message;
      } finally { submit.disabled = false; }
    });
    modal.open(); name.focus();
  }
  private get linuxAdapter() {
    const { adapter } = this.app.vault;
    return Platform.isDesktopApp && process.platform === 'linux' && adapter instanceof FileSystemAdapter ? adapter : null;
  }
  openDesktop(filename?: string) {
    if (!Platform.isDesktopApp) throw new Error('Open YHWH on a Unix computer.');
    const { adapter } = this.app.vault;
    const directory = adapter instanceof FileSystemAdapter ? adapter.getFullPath(this.folder) : undefined;
    const { execFile } = require('node:child_process') as typeof import('node:child_process');
    return new Promise<void>((resolve, reject) => {
      const target = filename || directory;
      execFile('yhwh', ['open', 'default', ...(target ? [target] : [])], (error, _stdout, stderr) => {
        if (error) reject(new Error(error.code === 'ENOENT' ? 'Install the yhwh command on PATH to open the desktop workspace.' : stderr.trim() || error.message));
        else resolve();
      });
    });
  }
  private hostCommand(args: string[]) {
    if (!this.linuxAdapter) throw new Error(hostOnly);
    const { execFile } = require('node:child_process') as typeof import('node:child_process');
    return new Promise<void>((resolve, reject) => {
      execFile('yhwh', args, (error, _stdout, stderr) => {
        if (error) reject(new Error(error.code === 'ENOENT' ? 'Install the desktop yhwh command on PATH to use OCI images and Chroot here.' : stderr.trim() || error.message));
        else resolve();
      });
    });
  }
  async manageBshrc() {
    if (!Platform.isDesktopApp || !['linux', 'darwin'].includes(process.platform))
      throw new Error('Host shell setup is available in Obsidian on Linux and macOS. Use the vault console on this device.');
    const { execFile } = require('node:child_process') as typeof import('node:child_process');
    const run = (args: string[]) => new Promise<string>((resolve, reject) => {
      execFile('yhwh', args, (error, stdout, stderr) => {
        if (error) reject(new Error(error.code === 'ENOENT' ? 'Install yhwh on PATH to manage the host shell.' : stderr.trim() || error.message));
        else resolve(stdout);
      });
    });
    const read = async () => JSON.parse(await run(['rc', '--status'])) as { filename: string; installed: boolean; exists: boolean };
    const modal = new Modal(this.app);
    const refresh = async () => {
      const [status, layout] = await Promise.all([read(), run(['prefix', '--json']).then(source => JSON.parse(source) as {
        prefix: string; source: string; dirs: Record<string, string>; log: string; logExists: boolean;
      })]);
      modal.contentEl.empty();
      const el = modal.contentEl;
      const directories = el.createEl('dl');
      for (const [label, value] of [[`PREFIX · ${layout.source}`, layout.prefix], ...Object.entries(layout.dirs), ['App log', layout.log]]) {
        directories.createEl('dt', { text: label });
        directories.createEl('dd', { text: value });
      }
      el.createEl('p', { text: 'Set PREFIX in Terminal settings for new launches. make install copies files. make develop links to the checkout.' });
      el.createEl('p', { text: status.installed ? 'YHWH shell setup is installed.' : 'Install PATH, completion, getat, and setat.' });
      const setup = status.installed ? 'Refresh setup' : 'Install setup';
      button(el, setup, setup, () => this.run(async () => {
        await run(['rc', '--bshrc-only']);
        await refresh();
      }));
      button(el, 'Connect shell startup', 'Connect shell startup', () => this.run(async () => {
        await run(['rc']);
        await refresh();
      }));
      if (status.exists) button(el, 'Edit ~/.bshrc', 'Edit ~/.bshrc', () => this.run(() => run(['open', 'default', status.filename])));
      if (layout.logExists) button(el, 'Open app log', 'Open app log', () => this.run(() => run(['open', 'default', layout.log])));
      el.createEl('p', { text: 'You can also source ~/.bshrc from Bash or Zsh.' });
    };
    modal.titleEl.setText('Shell & installation');
    await refresh();
    modal.open();
  }
  async makeUniverse(name: string, template = 'plain', image?: string) {
    const { vault } = this.app, directory = resolvePath(this.folder, universeName(name));
    const seed = seeds.find(seed => seed.id === template);
    if (!seed) throw new Error('Choose a listed template.');
    if (seed.image || seed.id === 'oci') {
      const adapter = this.linuxAdapter;
      if (!adapter) throw new Error(hostOnly);
      await this.hostCommand(['nu', adapter.getFullPath(directory), ...(seed.id === 'oci' ? ['--from', image || ''] : ['--template', template])]);
    } else {
      await createSeed(directory, template, {
        mkdir: file => vault.createFolder(file),
        write: (file, content) => vault.adapter.write(file, content),
        remove: file => vault.adapter.rmdir(file, true),
      }, resolvePath);
    }
    return directory;
  }
  async enterUniverse(directory: string) {
    if (!(this.app.vault.getAbstractFileByPath(directory || '/') instanceof TFolder)) throw new Error('Choose a directory.');
    await this.go(directory);
    this.setAnchor(directory);
  }
  setAnchor(directory: string) {
    if (!(this.app.vault.getAbstractFileByPath(directory || '/') instanceof TFolder)) throw new Error('Choose an existing directory for @.');
    this.anchor = directory;
    this.changed();
  }
  async openFolderView(directory: string) {
    const adapter = this.linuxAdapter;
    if (!adapter) throw new Error(hostOnly);
    await this.hostCommand(['open', 'default', '--open', adapter.getFullPath(directory), '--folder-root']);
  }
  universeDialog() {
    const modal = new Modal(this.app), form = modal.contentEl.createEl('form', { cls: 'yhwh-universe-form' });
    modal.setTitle('un new · Make new universe');
    const name = form.createEl('label', { text: 'Directory name' }).createEl('input', { type: 'text', attr: { required: '' } });
    const template = form.createEl('label', { text: 'Template' }).createEl('select');
    const description = form.createEl('p'), imageLabel = form.createEl('label', { text: 'OCI image' });
    const image = imageLabel.createEl('input', { type: 'text', placeholder: 'alpine:latest' });
    const available = Boolean(this.linuxAdapter);
    for (const seed of seeds) {
      const option = template.createEl('option', { text: seed.label, value: seed.id });
      option.disabled = !available && Boolean(seed.image || seed.id === 'oci');
    }
    const update = () => {
      const seed = seeds.find(seed => seed.id === template.value)!;
      description.setText(seed.description || `Downloads ${seed.image}.`);
      imageLabel.hidden = seed.id !== 'oci'; image.required = seed.id === 'oci';
    };
    template.onchange = update; update();
    if (!available) form.createEl('p', { text: hostOnly });
    const status = form.createEl('p', { attr: { role: 'status' } });
    const submit = form.createEl('button', { text: 'Make new universe', type: 'submit', cls: 'mod-cta' });
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true; status.setText('Preparing the universe…');
      try {
        await this.makeUniverse(name.value, template.value, image.value.trim() || undefined);
        modal.close();
        this.changed();
      } catch (error) { status.setText((error as Error).message); }
      finally { submit.disabled = false; }
    };
    modal.open(); name.focus();
  }
  async rename(file: TFile | TFolder) {
    const name = await prompt(this.app, ui("rename-or-move"), ui("path-relative-to-the-current-parent-folder"), file.name);
    if (name === null) return;
    if (!name.trim()) throw new Error(ui("enter-a-name-"));
    await this.app.fileManager.renameFile(file, resolvePath(file.parent?.path ?? '', name));
  }
  decorate(el: HTMLElement) {
    el.addClass('yhwh');
    const level = this.level();
    el.dataset.mode = level.id;
    el.style.setProperty('--yhwh-accent', this.current.accent);
    el.style.removeProperty('--yhwh-background');
    if (this.current.bg) {
      const file = this.app.vault.getAbstractFileByPath(this.current.bg);
      if (file instanceof TFile && /^(png|jpg|jpeg|webp|avif|gif)$/.test(file.extension))
        el.style.setProperty('--yhwh-background', `url("${this.app.vault.getResourcePath(file).replace(/["\\\n\r]/g, encodeURIComponent)}")`);
    }
  }
  level() { return levelAt(this.settings.edition.selected ?? this.current.energy, this.samuelMode); }
  async selectLevel(value: number) {
    if (this.samuelMode || value > this.settings.edition.unlocked) return;
    this.mailActivity?.sync();
    this.useMail('modes');
    this.settings.edition = { ...this.settings.edition, selected: value > freeMaximum ? value : undefined };
    if (value <= freeMaximum) this.settings.energy = value;
    await this.go(this.folder);
  }
  updateLevelControls(el: HTMLElement) {
    const level = this.level(), choices = unlockedLevels(this.settings.edition.unlocked);
    const slider = el.querySelector<HTMLInputElement>('.yhwh-energy input');
    if (slider) {
      slider.disabled = this.samuelMode;
      slider.max = String(choices.length - 1);
      const preference = levelAt(this.settings.edition.selected ?? this.current.energy);
      slider.value = String(choices.indexOf(preference));
      slider.setAttribute('aria-valuetext', level.label);
    }
    el.querySelector('.yhwh-level-name')?.setText(level.glyph || level.label);
    const play = el.querySelector<HTMLAnchorElement>('.yhwh-mode-song');
    if (play) {
      play.hidden = !level.song;
      if (level.song) {
        play.href = level.song;
        play.title = `Play ${level.label} YHWH song`;
        play.setAttribute('aria-label', play.title);
      }
    }
    const target = nextUpgrade(this.settings.edition.unlocked);
    const upgrade = el.querySelector<HTMLButtonElement>('.yhwh-upgrade');
    if (upgrade) {
      upgrade.hidden = this.samuelMode;
      const shown = target ?? choices.at(-1);
      upgrade.textContent = shown?.glyph || shown?.label || '';
      upgrade.title = target?.offer.title ?? 'Manage preview upgrades';
      upgrade.setAttribute('aria-label', upgrade.title);
    }
  }
  heading(el: HTMLElement, title: string) {
    this.decorate(el);
    const head = el.createDiv('yhwh-heading');
    head.createEl('bdi', { text: '𐤉𐤄𐤅𐤄', cls: 'yhwh-wordmark', attr: { dir: 'ltr' } });
    head.createEl('span', { text: this.current.title || title, cls: 'yhwh-title' });
    button(head, '?', ui("help-and-about"), () => this.help());
    button(head, '', 'Upgrade YHWH', () => this.upgrades()).addClass('yhwh-upgrade');
    const controls = el.createDiv('yhwh-mode-controls');
    const label = controls.createEl('label', { cls: 'yhwh-energy' });
    const modeLabel = 'YHWH-ness';
    label.createSpan({ text: modeLabel });
    const slider = label.createEl('input', { type: 'range', attr: { min: '0', step: '1', 'aria-label': modeLabel } });
    label.createSpan({ cls: 'yhwh-level-name' });
    slider.addEventListener('change', () => this.run(() => this.selectLevel(unlockedLevels(this.settings.edition.unlocked)[Number(slider.value)].energy)));
    const play = controls.createEl('a', { cls: 'yhwh-mode-song', attr: { target: '_blank', rel: 'noopener noreferrer' } });
    setIcon(play.createSpan({ attr: { 'aria-hidden': 'true' } }), 'play');
    const playlist = button(controls, '', 'YHWH songs', () => this.songLinks());
    playlist.addClass('clickable-icon');
    setIcon(playlist.createSpan({ attr: { 'aria-hidden': 'true' } }), 'list-music');
    this.updateLevelControls(el);
    if (this.configErrors.length) button(el, ui("configuration-issue-s-", this.configErrors.length), ui("show-configuration-errors"), () => this.help());
    return controls;
  }
  async songLinks() {
    this.useMail('songs');
    const { view } = await this.show(SONGS);
    if (view instanceof SongLibrary) view.list()?.focus();
  }
  levelCopy(el: HTMLElement) {
    const level = this.level();
    if (this.welcomeLevel !== level.id) {
      this.welcomeLevel = level.id;
      this.welcomeAside = this.nextLevelAside(level);
    }
    el.createEl('h2', { text: welcomeHeading });
    const lines = [level.welcome, ...(level.lines || []), this.welcomeAside];
    for (const line of lines) if (line) el.createEl('p', { text: line });
    if (level.names) el.createEl('p', { text: addressCopy('Hey Abe, take a look around.', level) });
    for (const text of [level.welcomePoem, level.poem]) {
      if (text) el.createEl('pre', { cls: 'yhwh-level-poem', attr: { dir: 'ltr', tabindex: '0' } }).createEl('code', { text });
    }
    if (level.welcomeLink) this.external(el.createEl('small', { cls: 'yhwh-welcome-link' }), level.welcomeLink.label, level.welcomeLink.url);
    if (level.closingQuote) el.createEl('p', { text: level.closingQuote, cls: 'yhwh-muted' });
  }
  upgrades() {
    if (this.samuelMode) {
      const modal = new Modal(this.app);
      modal.titleEl.setText('Samuel mode');
      modal.contentEl.setText('Samuel mode is active in this sandboxed session.');
      modal.open();
      return;
    }
    const unlocked = this.settings.edition.unlocked;
    const target = nextUpgrade(unlocked);
    const modal = new Modal(this.app);
    modal.titleEl.setText(target?.offer.title ?? 'Manage preview upgrades');
    const el = modal.contentEl; this.decorate(el);
    const changeEdition = (transition: (edition: EditionState) => EditionState | undefined) => this.run(async () => {
      const previous = this.settings.edition;
      if (this.savingUpgrade || previous.unlocked !== unlocked) return;
      const next = transition(previous);
      if (!next) return;
      this.savingUpgrade = true;
      this.settings.edition = next;
      try { await this.save(); }
      catch (error) {
        if (this.settings.edition === next) this.settings.edition = previous;
        throw error;
      } finally { this.savingUpgrade = false; }
      this.changed(); modal.close();
    });
    if (target) {
      for (const text of target.offer.lines) el.createEl('p', { text });
      button(el, 'Steal Upgrade', 'Steal Upgrade', () => changeEdition(() => ({ unlocked: target.energy, selected: target.energy }))).addClass('mod-cta');
    }
    if (unstealUpgrade(this.settings.edition)) {
      button(el, 'Unsteal Upgrade', 'Unsteal Upgrade', () => changeEdition(unstealUpgrade));
    }
    if (target) {
      el.createEl('p', { text: stripe.status });
      const setup = el.createEl('details');
      setup.createEl('summary', { text: stripe.title });
      const steps = setup.createEl('ol');
      for (const text of stripe.steps) steps.createEl('li', { text });
      for (const [label, url] of Object.entries(stripe.links)) this.external(setup.createEl('p'), label, url);
    }
    modal.open();
  }
  copyBlock(el: HTMLElement, key: CopyKey) {
    const level = this.level();
    if (level.id === 'dawkins') return;
    const block = el.createDiv('yhwh-copy');
    const render = () => addressCopy(this.settings.copy[key], this.level(), 2);
    const text = block.createEl('p', { text: render() });
    button(block, ui("edit"), ui("edit-text", key), () => this.editCopy(key, () => text.setText(render())));
  }
  editCopy(key: CopyKey, updated?: () => void) {
    const modal = new Modal(this.app);
    modal.titleEl.setText(ui("edit-yhwh-", key));
    const text = modal.contentEl.createEl('textarea', { cls: 'yhwh-copy-editor' });
    text.value = this.settings.copy[key];
    button(modal.contentEl, ui("save"), ui("save-wording"), () => this.run(async () => {
      this.settings.copy[key] = text.value;
      await this.save(); this.changed(); updated?.(); modal.close();
    }));
    button(modal.contentEl, ui("restore-default"), ui("restore-default-wording"), () => { text.value = COPY[key]; });
    modal.open(); text.focus();
  }
  external(el: HTMLElement, text: string, href: string) {
    el.createEl('a', { text, href, cls: 'yhwh-link', attr: { target: '_blank', rel: ui("noopener-noreferrer") } });
  }
  private async fetchCircus(): Promise<CircusPair> {
    const page = await requestUrl({ url: circusOrigin + '/', headers: { 'Cache-Control': 'no-cache' }, throw: false });
    if (page.status !== 200) throw new Error(ui("circus-unavailable-", page.status));
    const pair = parsePair(page.text);
    const image = await requestUrl({ url: circusOrigin + pair.image, throw: false });
    if (image.status !== 200 || !image.arrayBuffer.byteLength || image.arrayBuffer.byteLength > 3_000_000) throw new Error(ui("the-cartoon-could-not-be-loaded-"));
    const suffix = pair.image.toLowerCase();
    const mime = suffix.endsWith('.gif') ? 'image/gif' : suffix.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const url = URL.createObjectURL(new Blob([image.arrayBuffer], { type: mime }));
    try {
      const decoded = new Image();
      decoded.src = url;
      await decoded.decode();
      return { ...pair, image: url };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
  prepareCircus() {
    if (this.closed || this.circusRequest || this.preparedCircus || this.circusError) return;
    const request = this.fetchCircus();
    this.circusRequest = request;
    request.then(pair => {
      if (this.circusRequest !== request) { URL.revokeObjectURL(pair.image); return; }
      this.circusRequest = undefined;
      if (!this.circus) this.circus = pair;
      else this.preparedCircus = pair;
      this.changed();
    }, error => {
      if (this.circusRequest !== request) return;
      this.circusRequest = undefined;
      this.circusError = (error as Error).message;
      this.changed();
    });
  }
  nextCircus() {
    if (this.circusBusy || this.level().id !== 'nietzsche') return;
    if (this.preparedCircus) {
      if (this.circus) URL.revokeObjectURL(this.circus.image);
      this.circus = this.preparedCircus;
      this.preparedCircus = undefined;
    }
    this.circusError = '';
    this.changed();
  }
  private clearCircus() {
    if (this.circus) URL.revokeObjectURL(this.circus.image);
    if (this.preparedCircus) URL.revokeObjectURL(this.preparedCircus.image);
    this.circus = this.preparedCircus = this.circusRequest = undefined;
    this.circusError = '';
  }
  help() {
    this.useMail('about');
    const modal = new Modal(this.app);
    modal.titleEl.setText(ui("yhwh-help-and-about"));
    const el = modal.contentEl; this.decorate(el);
    button(el, 'NSH guide', 'Open the NSH guide', () => { modal.close(); this.nshGuide(); });
    el.createEl('p', { text: ui("navigate-with-the-left-pane-use-alt-to-go-up-and") });
    el.createEl('p', { text: ui("the-console-understands-help-pwd-ls-cd-open-new-") });
    this.copyBlock(el, 'about');
    for (const line of this.level().about || []) el.createEl('p', { text: line });
    this.external(el, ui("about-us-"), 'https://thedynamiclinker.com');
    this.external(el, ui("about-yhwh-genesis-by-the-nameless-"), ui("https-www-amazon-com-dp-b0hnq23qkt"));
    button(el, 'YHWH emails', 'Read YHWH emails', () => { modal.close(); this.emails(); });
    button(el, ui("offerings"), ui("open-offerings"), () => { modal.close(); this.offerings(); });
    const future = el.createEl('details');
    future.createEl('summary', { text: ui("coming-soon") });
    this.copyBlock(future, 'upgrades');
    future.createEl('p', { text: ui("sync-stuff-and-dating-are-concepts-with-no-payme") });
    button(future, ui("open-3d-directory"), ui("open-local-3d-directory"), () => { modal.close(); this.run(() => this.show(ATLAS)); });
    if (this.configErrors.length) el.createEl('pre', { text: this.configErrors.join('\n'), cls: 'yhwh-errors' });
    modal.open();
  }
  nshGuide() {
    const modal = new Modal(this.app).setTitle('NSH · YHWH');
    const heading = mountGuide(modal.contentEl);
    modal.open();
    heading?.focus();
  }
  private mailIsForeground() { return document.visibilityState === 'visible' && document.hasFocus(); }

  private trackMail() {
    this.mailActivity = watchMailActivity(
      (activeMs, foreground) => this.updateMail({ activeMs }, foreground),
      () => this.mailIsForeground(),
    );
    this.registerDomEvent(document, 'visibilitychange', () => this.mailActivity?.sync());
    this.registerDomEvent(window, 'focus', () => this.mailActivity?.sync());
    this.registerDomEvent(window, 'blur', () => this.mailActivity?.sync());
    const use = (event: Event) => {
      if (!event.isTrusted || this.mailPreview || !(event.target instanceof HTMLElement)) return;
      const target = event.target;
      if (!target.closest('.yhwh, .yhwh-mail, [data-type^="yhwh-"], .yhwh-plugin-settings')) return;
      this.mailActivity?.use();
      const feature = target.closest('.yhwh-filter') ? 'search' : target.closest('.yhwh-source') ? 'editor'
        : target.closest('.yhwh-files') ? 'files' : undefined;
      if (feature && this.mailIsForeground()) {
        const key = `${this.level().id}:${feature}`, now = performance.now();
        if (now - (this.lastMailPaneUse.get(key) ?? -Infinity) < 3000) return;
        this.lastMailPaneUse.set(key, now);
        this.updateMail({ feature }, true);
      }
    };
    for (const type of ['click', 'keydown', 'input', 'wheel', 'touchstart'] as const) {
      this.registerDomEvent(document, type, use, { capture: true, passive: true });
    }
  }

  useMail(feature: string) {
    if (this.mailPreview || !this.mailIsForeground()) return;
    this.mailActivity?.use();
    this.updateMail({ feature }, true);
  }

  private updateMail(event: { feature?: string; activeMs?: number; readId?: string }, foreground: boolean) {
    if (this.mailPreview || this.closed) return;
    const level = this.level().id;
    const options = {
      level, theme: level, now: Date.now(), features: mailFeatures, inbox: this.inboxEnabled,
      active: Boolean(event.feature || event.activeMs || event.readId),
    };
    const changed = recordMailUse(this.mailPresence, { ...event, level }, options);
    const letter = foreground && nextUseLetter(this.mailPresence, options);
    if (letter) recordUseDelivery(this.mailPresence, letter, options);
    if (changed || letter) this.run(() => this.save());
    if (letter) this.refreshMailList?.();
  }

  emails() {
    this.useMail('inbox');
    const modal = new Modal(this.app);
    const el = modal.contentEl;
    el.addClass('yhwh-mail');
    let reading: Component | undefined;
    let goBack: () => void;
    const messages: InboxLetter[] = [...email.messages, ...modeMail.messages, ...recurringLetters];
    let level = this.level().id;
    type Preview = ReturnType<typeof previewMail>[number];
    const clear = (previewing = false) => {
      if (previewing && !this.mailPreview) this.mailActivity?.pause();
      this.mailPreview = previewing;
      this.refreshMailList = undefined;
      reading?.unload();
      reading = undefined;
      el.empty();
    };
    const list = (returnTo?: string) => {
      clear();
      goBack = () => modal.close();
      modal.setTitle('YHWH emails');
      button(el, 'Mail settings', 'Mail settings', mailSettings);
      button(el, 'Bundled correspondence', 'Bundled correspondence', () => bundled());
      if (this.settings.developerMode) button(el, 'All emails', 'All emails', () => catalog(true));
      const subjects = el.createEl('ul');
      const receipts = [...this.mailPresence.letters].sort((a, b) => b.at - a.at);
      for (const receipt of receipts) {
        const message = inboxLetter(receipt.id);
        if (!message) continue;
        const title = addressLetter(message, receipt, message.title);
        const control = button(subjects.createEl('li'), (receipt.read ? '' : '● ') + title, title,
          () => this.run(() => read(message, undefined, receipt)));
        control.dataset.mailId = receipt.id;
        if (receipt.id === returnTo) control.focus();
      }
      if (!subjects.childElementCount) el.createEl('p', { text: 'No letters yet.' });
      this.refreshMailList = () => list(el.querySelector<HTMLButtonElement>('[data-mail-id]:focus')?.dataset.mailId);
    };
    const mailSettings = () => {
      clear();
      goBack = () => list();
      modal.setTitle('Mail settings');
      button(el, '← YHWH emails', 'Back to YHWH emails', goBack);
      new Setting(el).setName('Inbox messages')
        .setDesc('New letters from YHWH.')
        .addToggle(toggle => toggle.setValue(this.inboxEnabled).onChange(enabled => {
          this.inboxEnabled = enabled;
          if (!enabled && this.mailPresence.mailUse) delete this.mailPresence.mailUse.pending;
          this.run(() => this.save());
        }));
      const senders = el.createEl('details');
      senders.createEl('summary', { text: 'Sender controls' });
      new Setting(senders).setName('Block ' + email.sender)
        .setDesc('Applies to this exact address. Earlier letters stay in your inbox.')
        .addToggle(toggle => toggle.setValue(Boolean(this.mailPresence.blockedYhwh)).onChange(blocked => {
          if (blocked && !Number.isFinite(this.mailPresence.blockedAt)) this.mailPresence.blockedAt = Date.now();
          this.mailPresence.blockedYhwh = blocked;
          if (blocked && this.mailPresence.mailUse) delete this.mailPresence.mailUse.pending;
          this.run(() => this.save());
        }));
    };
    const bundled = (returnTo?: string) => {
      clear(true);
      goBack = () => list();
      modal.setTitle('Bundled correspondence');
      button(el, '← YHWH emails', 'Back to YHWH emails', goBack);
      const subjects = el.createEl('ul');
      for (const message of messages) {
        const control = button(subjects.createEl('li'), message.title, message.title, () => this.run(() => read(message)));
        if (message.id === returnTo) control.focus();
      }
    };
    const catalog = (focusLevel: boolean, returnTo?: string) => {
      clear(true);
      modal.setTitle('All emails');
      goBack = () => {
        list();
        el.querySelector<HTMLButtonElement>('button')?.focus();
      };
      button(el, '← YHWH emails', 'Back to YHWH emails', goBack);
      const picker = el.createEl('label', { text: 'Preview mode ' }).createEl('select');
      for (const mode of levels) picker.add(new Option(mode.label, mode.id));
      picker.value = level;
      picker.onchange = () => { level = picker.value as typeof level; catalog(true); };
      const possible = previewMail(level);
      if (!possible.length) el.createEl('p', { text: 'No letters in this mode.' });
      else {
        const subjects = el.createEl('ul');
        for (const preview of possible) {
          const title = addressLetter(preview.letter, preview, preview.letter.title);
          const control = button(subjects.createEl('li'), title, title, () => this.run(() => read(preview.letter, preview)));
          if (preview.letter.id === returnTo) control.focus();
        }
      }
      if (focusLevel) picker.focus();
    };
    const read = async (message: InboxLetter, preview?: Preview, receipt?: MailReceipt) => {
      clear(!receipt);
      if (receipt) {
        this.updateMail({ readId: receipt.id }, this.mailIsForeground());
        receipt.read = true;
        this.run(() => this.save());
      }
      const envelope = receipt || preview;
      modal.setTitle(envelope ? addressLetter(message, envelope, message.title) : message.title);
      goBack = preview ? () => catalog(false, message.id) : receipt ? () => list(receipt.id) : () => bundled(message.id);
      if (preview) button(el, '← All emails', 'Back to all emails', goBack).focus();
      else if (receipt) button(el, '← YHWH emails', 'Back to YHWH emails', goBack).focus();
      else button(el, '← Bundled correspondence', 'Back to bundled correspondence', goBack).focus();
      const senders = (preview?.senders || [receipt?.sender || email.sender]).map(sender => `<${sender}>`).join(' or ');
      el.createEl('p', { text: `From: YHWH ${senders}` });
      const to = envelope?.to || message.to;
      if (to) el.createEl('p', { text: `To: ${to}` });
      if (message.cc) el.createEl('p', { text: `CC: ${message.cc.join(', ')}` });
      if (message.bcc) el.createEl('p', { text: `BCC: ${message.bcc.join(', ')}` });
      reading = new Component();
      const component = reading;
      component.load();
      const original = letterCopy[message.textKey as keyof typeof letterCopy];
      const body = envelope ? addressLetter(message, envelope, original) : original;
      await MarkdownRenderer.render(this.app, body.replace(/^(https?:\/\/\S+)$/gm, '<$1>'), el.createDiv('markdown-rendered'), '', component);
      if (component !== reading) return;
      for (const { name, alt } of attachmentsFor(message)) {
        const src = mailImages[name];
        if (src) el.createEl('img', { cls: 'yhwh-mail-attachment', attr: { src, alt: alt || (name === 'biblical-polygyny.png' ? letterCopy.letterSeedisAttachmentAlt : '') } });
      }
      if (message.source) this.external(el, message.source.label, message.source.url);
      const track = message.songId && songs.find(track => track.id === message.songId && track.asset);
      if (track) {
        const link = el.createEl('a', { text: `Watch ${track.label}`, href: `#yhwh-song-${track.id}` });
        link.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          modal.close();
          this.run(async () => {
            const { view } = await this.show(SONGS);
            if (view instanceof SongLibrary) view.watch(track);
          });
        };
      }
      const verse = citationFor(message, envelope?.verse);
      if (verse) {
        const sources = el.createEl('details', { cls: 'yhwh-mail-sources' });
        sources.createEl('summary', { text: verseCopy['mail-sources'] });
        for (const quote of citedVerseDisplay(verse)) {
          const block = sources.createDiv({ cls: quote.samuel ? 'verse-block verse-samuel' : 'verse-block' });
          block.createEl('header', { cls: 'verse-heading', text: quote.reference });
          const english = block.createDiv({ attr: { lang: 'en' } });
          const hebrew = block.createDiv({ cls: 'verse-original', attr: { lang: 'he', dir: 'rtl' } });
          await MarkdownRenderer.render(this.app, quote.english, english, '', component);
          if (component !== reading) return;
          await MarkdownRenderer.render(this.app, quote.original, hebrew, '', component);
          if (component !== reading) return;
          if (quote.commentary) block.createEl('p', { cls: 'verse-commentary-text', text: quote.commentary });
        }
        const credit = sources.createEl('footer', { cls: 'yhwh-mail-attribution', text: verseCopy['mail-attribution-prefix'].replace('{{0}}', verse) });
        credit.createEl('a', { text: verseCopy['mail-attribution-title'], href: verseCopy['mail-attribution-url'], attr: { target: '_blank', rel: 'noopener noreferrer' } });
        credit.append('.');
      }
    };
    this.hotkeys?.registerMail(modal, () => goBack());
    modal.onClose = () => clear();
    list();
    modal.open();
  }
  offerings() {
    this.useMail('offerings');
    const modal = new Modal(this.app); modal.titleEl.setText(ui("offerings"));
    const el = modal.contentEl; this.decorate(el); this.copyBlock(el, 'offerings');
    el.createEl('h3', { text: ui("burnt-offering") }); this.copyBlock(el, 'burnt');
    el.createEl('p', { text: ui("developer-setup-create-a-stripe-account-complete") });
    this.external(el, ui("create-a-stripe-account-"), 'https://dashboard.stripe.com/register');
    this.external(el, ui("payment-links-setup-"), 'https://docs.stripe.com/payment-links');
    el.createEl('h3', { text: ui("piece-offering") }); this.copyBlock(el, 'piece');
    const picker = el.createEl('input', { type: 'file', attr: { 'aria-label': ui("choose-a-piece-offering") } });
    const receipt = el.createEl('p', { text: ui("choose-a-file-to-preview-its-name-nothing-is-upl") });
    picker.addEventListener('change', () => { receipt.setText(picker.files?.[0] ? ui("selected-no-upload-has-occurred-to-share-it-atta", picker.files[0].name) : ui("no-file-selected-")); });
    this.external(el, ui("email-yhwh-thedynamiclinker-com-"), 'mailto:yhwh@thedynamiclinker.com');
    this.external(el, ui("the-dynamic-linker-"), 'https://thedynamiclinker.com');
    modal.open();
  }
  onunload() { this.mailActivity?.stop(); this.closed = true; this.navigation++; this.listeners.clear(); this.clearCircus(); this.restoreConsole(); }
}

class YHWHSettings extends PluginSettingTab {
  constructor(private plugin: YHWH) { super(plugin.app, plugin); }
  display() {
    const { containerEl: el, plugin: p } = this; el.empty();
    el.addClass('yhwh-plugin-settings');
    p.useMail('settings');
    el.createEl('h2', { text: ui("yhwh") });
    new Setting(el).setName('Hotkeys').setDesc('Find and edit YHWH shortcuts.')
      .addButton(button => button.setButtonText('Open Hotkeys').onClick(() => p.run(() => p.openHotkeys())));
    const update = () => p.run(async () => { await p.save(); await p.go(p.folder); });
    const terminal = el.createEl('details', { cls: 'yhwh-shell-settings' });
    terminal.createEl('summary', { text: 'Terminal' });
    terminal.addEventListener('toggle', () => {
      if (!terminal.open || terminal.querySelector('[data-host-settings]')) return;
      const container = terminal.createDiv({ attr: { 'data-host-settings': '' } });
      const available = Platform.isDesktopApp && ['linux', 'darwin'].includes(process.platform);
      mountTerminalSettings(container, {
        unavailable: !available && 'Login shells, chsh, and startup files require a Unix desktop. The vault console is available here.',
        openInitial: () => p.openInitial(), openFile: filename => p.openDesktop(filename),
        request: (action, value) => {
          const host = require('../../lib/terminal-settings.cjs') as {
            terminalSettings(): Promise<unknown>;
            saveTerminalSettings(request: unknown): Promise<unknown>;
            editStartup(request: unknown): Promise<unknown>;
            changeLoginShell(shell: unknown): Promise<unknown>;
          };
          if (action === 'read') return host.terminalSettings();
          if (action === 'save') return host.saveTerminalSettings(value);
          if (action === 'edit') return host.editStartup(value);
          return host.changeLoginShell(value);
        },
        report: error => new Notice(error.message),
      });
    });
    const initial = el.createEl('details', { cls: 'yhwh-shell-settings' });
    initial.createEl('summary', { text: 'Initial' });
    new Setting(initial).setName('Vault console').setDesc('Practice file and directory commands in this vault.')
      .addButton(control => control.setButtonText('Open Initial').onClick(() => p.run(() => p.openInitial())));
    new Setting(initial).setName('Show Unix basics in Initial')
      .addToggle(control => control.setValue(p.settings.initialHints).onChange(value => { p.settings.initialHints = value; update(); }));
    p.unixBasics(initial);
    const eternal = el.createEl('details', { cls: 'yhwh-shell-settings' });
    eternal.createEl('summary', { text: 'Eternal' });
    eternal.createEl('p', { text: 'Live agent sessions use the Terminal pane in the YHWH app or Shaddai on a Unix host.' });
    if (Platform.isDesktopApp) button(eternal, 'Open YHWH', 'Open YHWH', () => p.run(() => p.openDesktop()));
    const mode = new Setting(el).setName('YHWH-ness');
    if (p.samuelMode) mode.setDesc('Samuel mode is active in this sandboxed session.');
    else mode.setDesc(ui("dawkins-plain-nietzsche-existential-yhwh-full-de"))
      .addDropdown(d => d.addOptions(Object.fromEntries(unlockedLevels(p.settings.edition.unlocked).map(level =>
        [level.energy, level.edition ? `${level.label} · ${level.edition}` : level.label])))
        .setValue(String(p.level().energy)).onChange(v => p.run(() => p.selectLevel(Number(v)))));
    const backgroundLabel = 'Genesis background';
    new Setting(el).setName(backgroundLabel)
      .addDropdown(dropdown => {
        dropdown.selectEl.setAttribute('aria-label', backgroundLabel);
        dropdown.addOptions(genesisBackgrounds).setValue(p.settings.genesisBackground)
          .onChange(value => { p.settings.genesisBackground = value; update(); });
      });
    new Setting(el).setName(ui("follow-active-file")).setDesc(ui("keep-the-navigator-console-and-3d-directory-in-t"))
      .addToggle(t => t.setValue(p.settings.followActive).onChange(v => { p.settings.followActive = v; update(); }));
    new Setting(el).setName(ui("open-navigator-at-startup")).addToggle(t => t.setValue(p.settings.autoOpen).onChange(v => { p.settings.autoOpen = v; update(); }));
    new Setting(el).setName(ui("accent-color")).addColorPicker(c => c.setValue(p.settings.accent).onChange(v => { p.settings.accent = v; update(); }));
    el.createEl('h3', { text: ui("words") });
    el.createEl('p', { text: ui("edit-the-character-s-words-here-or-beside-each-m") });
    for (const key of Object.keys(COPY) as CopyKey[]) new Setting(el).setName(key).addButton(b => b.setButtonText(ui("edit")).onClick(() => p.editCopy(key)));
    el.createEl('h3', { text: ui("folder-configuration") });
    el.createEl('p', { text: ui("settings-above-are-defaults-optional-yhwh-rc-and") });
    el.createEl('pre', { text: '/\n    mode=yhwh\n    accent="#b7a1ef"\n\n"/Writing a book"\n    title="Let there be words"\n    follow_active=false' });
    if (p.configErrors.length) el.createEl('pre', { text: p.configErrors.join('\n'), cls: 'yhwh-errors' });
    addGenesisTranslation(el);
  }
}
