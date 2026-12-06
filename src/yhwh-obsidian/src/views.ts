import { themeEnergy } from '../../lib/levels.cjs';
import { text as interfaceText } from '../../lib/text.cjs';
import interfaceCopy from '../../../etc/obsidian/text-views.json';
const ui = interfaceText(interfaceCopy);
import { App, FileSystemAdapter, ItemView, MarkdownRenderer, Menu, Modal, Scope, setIcon, TextFileView, TFile, TFolder, WorkspaceLeaf } from 'obsidian';
import { ORIGIN as circusOrigin } from '../../lib/circus.cjs';
import mailImages from '../../lib/mode-mail-images.mjs';
import { addWelcomeBackground } from '../../lib/welcome-background.mjs';
import type YHWH from './main';
import { parent, resolvePath, words } from './core';
import { ATLAS } from './atlas';
import { seeds } from '../../lib/universe-seeds.cjs';
const exodusImage: string = require('../../../share/yhwh/assets/exodus-sinai.jpg');

export const NAV = 'yhwh-navigator', CONSOLE = 'yhwh-console', TEXT = 'yhwh-text';
function vaultPath(path: string, anchor: string) {
  if (!path) return '/';
  if (!anchor) return '@/' + path;
  if (path === anchor || path.startsWith(anchor + '/')) return '@' + path.slice(anchor.length);
  return '~/' + path;
}
export function button(el: HTMLElement, text: string, title: string, click: () => unknown): HTMLButtonElement {
  const b = el.createEl('button', { text, attr: { title, 'aria-label': title } });
  b.addEventListener('click', () => click());
  return b;
}
function fileButton(el: HTMLElement, text: string, title: string, icon: string, click: () => unknown) {
  const control = button(el, '', title, click);
  setIcon(control.createSpan({ cls: 'yhwh-file-icon', attr: { 'aria-hidden': 'true' } }), icon);
  if (text) control.createSpan({ text, cls: 'yhwh-file-name' });
  return control;
}
export function prompt(app: App, title: string, label: string, value = ''): Promise<string | null> {
  return new Promise(resolve => {
    const modal = new Modal(app);
    let result: string | null = null;
    modal.titleEl.setText(title);
    const form = modal.contentEl.createEl('form');
    const field = form.createEl('label', { text: label });
    const input = field.createEl('input', { type: 'text', value, cls: 'yhwh-prompt', attr: { 'aria-label': label } });
    form.createEl('button', { text: ui("save"), type: 'submit', cls: 'mod-cta' });
    button(form, ui("cancel"), ui("cancel"), () => modal.close()).type = 'button';
    form.addEventListener('submit', event => { event.preventDefault(); result = input.value; modal.close(); });
    modal.onClose = () => resolve(result);
    modal.open(); input.focus(); input.select();
  });
}

export class Navigator extends ItemView {
  private unsubscribe?: () => void;
  private filter = '';
  private index = 1;
  private visible: Array<TFile | TFolder | null> = [];
  private dragged?: TFile | TFolder;
  private directory?: string;
  private clickedFolder?: string;
  private expanded = new Set<string>();
  private icons = false;
  private circusOpen = false;
  constructor(leaf: WorkspaceLeaf, private plugin: YHWH) {
    super(leaf);
    this.scope = new Scope(this.app.scope);
    this.scope.register(null, null, event => this.plugin.navigatorKey(event, this));
  }
  getViewType() { return NAV; }
  getDisplayText() { return ui("yhwh-files"); }
  getIcon() { return 'folder-open'; }
  async onOpen() {
    this.unsubscribe = this.plugin.watch(() => this.render());
    this.registerDomEvent(this.contentEl, 'keydown', event => {
      const target = event.target as HTMLElement;
      if (event.key === '@' && !event.isComposing && !event.metaKey &&
        ((!event.ctrlKey && !event.altKey) || event.getModifierState('AltGraph')) &&
        !target.closest('input, select, textarea, [contenteditable]')) {
        event.preventDefault();
        if (!event.repeat) this.plugin.run(() => this.plugin.go(this.plugin.anchor));
        return;
      }
      if ((event.altKey || event.ctrlKey || event.metaKey) && event.key.startsWith('Arrow')) return;
      this.handleNavigation(event.key, target, event);
    });
    this.render();
  }
  move(direction: string, target: HTMLElement) {
    this.handleNavigation('Arrow' + direction[0].toUpperCase() + direction.slice(1), target);
  }
  private handleNavigation(key: string, target: HTMLElement, event?: KeyboardEvent) {
      if (key === 'Enter' && target.closest('button:not([data-index])')) return;
      const row = target.closest('.yhwh-file-row')?.querySelector<HTMLElement>('[data-index]');
      if (row?.dataset.index !== undefined) this.index = Number(row.dataset.index);
      const folder = this.visible[this.index];
      if (key === 'ArrowLeft' && target.closest('.yhwh-files') &&
          folder instanceof TFolder && this.expanded.delete(folder.path)) {
        event?.preventDefault(); this.clickedFolder = undefined; this.render(); return;
      }
      if ((!this.icons && key === 'ArrowLeft' && !event?.repeat && target.tagName !== 'INPUT') ||
        (key === 'Backspace' && target.tagName !== 'INPUT')) {
        event?.preventDefault(); this.plugin.run(() => this.plugin.go(parent(this.plugin.folder))); return;
      }
      if (target.tagName === ui("input")) return;
      if (target.dataset.index !== undefined) this.index = Number(target.dataset.index);
      this.clickedFolder = undefined;
      if (['ArrowDown', 'ArrowUp'].includes(key) || (this.icons && ['ArrowLeft', 'ArrowRight'].includes(key))) {
        const forward = ['ArrowDown', 'ArrowRight'].includes(key);
        event?.preventDefault(); this.index = Math.max(0, Math.min(this.visible.length - 1, this.index + (forward ? 1 : -1)));
        this.focusRow();
      } else if (key === 'Enter' || key === 'ArrowRight') {
        event?.preventDefault();
        const entry = this.visible[this.index];
        if (entry === null) this.plugin.run(() => this.plugin.go(parent(this.plugin.folder)));
        else if (entry) this.openEntry(entry, event?.ctrlKey || event?.metaKey);
      }
  }
  openEntry(entry: TFile | TFolder, newTab = false) {
    this.plugin.run(() => entry instanceof TFolder ? this.plugin.go(entry.path) : this.plugin.open(entry, newTab, true));
  }
  renameSelected() {
    const activeRow = this.contentEl.ownerDocument.activeElement?.closest<HTMLElement>('[data-index]');
    const entry = this.visible[Number(activeRow?.dataset.index ?? this.index)];
    if (entry) return this.plugin.rename(entry);
  }
  changeView(icons: boolean) {
    this.icons = icons;
    this.render();
    this.focusRow();
  }
  dropTarget(element: HTMLElement, directory: string) {
    const valid = () => this.dragged && directory !== this.dragged.path && !directory.startsWith(this.dragged.path + '/');
    element.addEventListener('dragover', event => {
      if (!valid() || !event.dataTransfer?.types.includes('application/x-yhwh-obsidian-file')) return;
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; element.addClass('yhwh-drop-target');
    });
    element.addEventListener('dragleave', () => element.removeClass('yhwh-drop-target'));
    element.addEventListener('drop', event => {
      if (!event.dataTransfer?.types.includes('application/x-yhwh-obsidian-file')) return;
      event.preventDefault(); event.stopPropagation(); element.removeClass('yhwh-drop-target');
      if (!valid()) return;
      const file = this.dragged!; this.dragged = undefined;
      this.plugin.run(async () => {
        const destination = resolvePath(directory, file.name);
        if (destination === file.path) return;
        if (this.app.vault.getAbstractFileByPath(destination)) throw new Error('A file with that name already exists.');
        await this.app.fileManager.renameFile(file, destination);
      });
    });
  }
  render() {
    const p = this.plugin, el = this.contentEl;
    if (p.folder !== this.directory) {
      this.directory = p.folder;
      this.clickedFolder = undefined;
      this.expanded.clear();
      this.index = 1;
    }
    const focused = el.ownerDocument.activeElement;
    const hadFocus = el.contains(focused);
    const hadDeveloperFocus = hadFocus && focused?.classList.contains('yhwh-developer-checkbox');
    el.empty();
    const controls = p.heading(el, ui("files"));
    const level = p.level();
    if (!el.style.getPropertyValue('--yhwh-background')) {
      addWelcomeBackground(el, level.id, p.current.genesisBackground, mailImages['getting-root-wadi-el-hol-inscription-tracings.jpg'], exodusImage);
    }
    const isNietzsche = level.id === 'nietzsche';
    const circusToggle = button(controls, 'Circus', 'Nietzsche Family Circus', () => {
      this.circusOpen = !this.circusOpen;
      circus.hidden = !this.circusOpen;
      circusToggle.setAttribute('aria-expanded', String(this.circusOpen));
    });
    circusToggle.addClass('yhwh-circus-toggle');
    circusToggle.hidden = !isNietzsche;
    circusToggle.setAttribute('aria-expanded', String(isNietzsche && this.circusOpen));
    const circus = controls.createEl('section', { cls: 'yhwh-circus-card', attr: { 'aria-label': 'Nietzsche Family Circus' } });
    circus.hidden = !isNietzsche || !this.circusOpen;
    if (isNietzsche) {
      p.prepareCircus();
      if (p.circus) {
        const pairing = circus.createDiv('yhwh-circus-pairing');
        pairing.createEl('img', { cls: 'yhwh-circus-image', attr: { src: p.circus.image, alt: ui("family-circus-cartoon-paired-with-a-nietzsche-qu") } });
        pairing.createEl('p', { text: p.circus.quote, cls: 'yhwh-circus-quote' });
      }
      if (p.circusError) circus.createEl('p', { text: p.circusError, cls: 'yhwh-errors', attr: { role: 'status' } });
      const actions = circus.createDiv('yhwh-circus-actions');
      if (p.circus?.permalink) p.external(actions, ui("share-this-pairing-"), p.circus.permalink);
      else p.external(actions, ui("nietzsche-family-circus-"), circusOrigin + '/');
      button(actions, '↻', ui("next-cartoon-"), () => p.nextCircus()).disabled = p.circusBusy;
    }
    const tools = el.createDiv('yhwh-tools');
    button(tools, 'Inbox', 'Read YHWH emails', () => p.emails());
    fileButton(tools, '', ui("new-file"), 'file-plus', () => p.run(() => p.newFile()));
    fileButton(tools, '', ui("new-folder"), 'folder-plus', () => p.run(() => p.newFolder()));
    fileButton(tools, '', ui("toggle-file-manager-in-the-workspace-ctrl-d"), 'maximize', () => p.run(() => p.toggleFilesFocus()));
    const views = el.createDiv({ cls: 'yhwh-tools yhwh-file-views', attr: { role: 'group', 'aria-label': 'Files view' } });
    for (const [icons, label, icon] of [[true, 'Icon view', 'grid-2x2'], [false, 'List view', 'list']] as const) {
      fileButton(views, '', label, icon, () => this.changeView(icons)).setAttribute('aria-pressed', String(this.icons === icons));
    }
    button(tools, '>_', ui("toggle-navigation-console-ctrl-b"), () => p.run(() => p.toggle(CONSOLE)));
    button(tools, ui("3d"), ui("open-3d-directory"), () => p.run(() => p.show(ATLAS)));
    const developer = tools.createEl('label', { cls: 'yhwh-developer-mode', attr: { title: 'χρ user mode / ιχ developer mode' } });
    const checkbox = developer.createEl('input', { type: 'checkbox', cls: 'yhwh-developer-checkbox', attr: { 'aria-label': 'Developer mode' } });
    checkbox.checked = p.settings.developerMode;
    const glyphs = developer.createSpan({ cls: 'yhwh-developer-glyphs', attr: { 'aria-hidden': 'true' } });
    glyphs.createSpan({ cls: 'xp', text: 'χρ' });
    glyphs.createSpan({ cls: 'ix', text: 'ιχ' });
    checkbox.onchange = () => p.run(() => p.setDeveloperMode(checkbox.checked));
    const universe = el.createDiv({ cls: 'yhwh-tools yhwh-universe-tools', attr: { role: 'group', 'aria-label': 'Universe controls' } });
    const target = () => { const selected = this.visible[this.index]; return selected instanceof TFolder ? selected.path : p.folder; };
    const un = fileButton(universe, 'un ▾', 'un · Universe commands', 'orbit', () => {
      const menu = new Menu();
      menu.addItem(item => item.setTitle('new · Create a universe').onClick(() => p.universeDialog()));
      menu.addItem(item => item.setTitle('cd · Enter a universe').onClick(() => p.run(() => p.enterUniverse(target()))));
      menu.addItem(item => item.setTitle('go · Open folder as / in YHWH').onClick(() => p.run(() => p.openFolderView(target()))));
      menu.addItem(item => item.setTitle('ls · List seed templates').onClick(() => {
        const modal = new Modal(this.app);
        modal.setTitle('un ls');
        modal.contentEl.createEl('pre', { text: seeds.map(seed => `${seed.id}\t${seed.image || seed.description}`).join('\n') });
        modal.open();
      }));
      const bounds = un.getBoundingClientRect();
      menu.showAtPosition({ x: bounds.left, y: bounds.bottom });
    });
    const shortcuts = el.createDiv({ cls: 'yhwh-directory-shortcuts', attr: { role: 'group', 'aria-label': 'Shell directories' } });
    for (const [symbol, title, directory] of [['~', 'Go to vault home', ''], ['@', 'Go to tab prefix', p.anchor], ['/', 'Go to vault root', '']]) {
      const shortcut = button(shortcuts, '', title, () => p.run(() => p.go(directory)));
      shortcut.title = `${title} (${symbol})`;
      shortcut.setAttribute('aria-description', symbol);
      if (symbol === '@') shortcut.setAttribute('aria-keyshortcuts', '@');
      shortcut.createSpan({ text: symbol, attr: { 'aria-hidden': 'true' } });
      shortcut.createEl('small', { text: directory.split('/').at(-1) || this.app.vault.getName(), attr: { dir: 'auto' } });
    }
    const more = button(shortcuts, '…', 'Shell directory actions', () => {
      const menu = new Menu();
      menu.addItem(item => item.setTitle('cd · Enter selected directory').onClick(() => p.run(() => p.go(target()))));
      menu.addItem(item => item.setTitle('cwat · Set @ to selected directory').onClick(() => p.run(() => p.setAnchor(target()))));
      menu.addItem(item => item.setTitle('Open folder as / in YHWH').onClick(() => p.run(() => p.openFolderView(target()))));
      const bounds = more.getBoundingClientRect();
      menu.showAtPosition({ x: bounds.left, y: bounds.bottom });
    });
    more.addClass('yhwh-directory-more');
    more.setAttribute('aria-haspopup', 'menu');
    const crumbs = el.createDiv('yhwh-breadcrumbs');
    this.dropTarget(button(crumbs, '/', ui("vault-root"), () => p.run(() => p.go(''))), '');
    let path = '';
    for (const part of p.folder.split('/').filter(Boolean)) {
      path = [path, part].filter(Boolean).join('/'); const target = path;
      this.dropTarget(button(crumbs, part, ui("go-to-", vaultPath(target, p.anchor)), () => p.run(() => p.go(target))), target);
    }
    const filter = el.createEl('input', { type: 'search', value: this.filter, cls: 'yhwh-filter', attr: { placeholder: ui("filter-this-folder-"), 'aria-label': ui("filter-this-folder") } });
    const list = el.createDiv({ cls: 'yhwh-files', attr: { role: 'list', 'aria-label': ui("files-and-folders"), tabindex: '0', 'data-view': this.icons ? 'icons' : 'list' } });
    this.dropTarget(list, p.folder);
    const fill = () => {
      list.empty();
      const entries = (directory: string) => p.entries(directory).filter(file => file.name.toLocaleLowerCase().includes(this.filter.toLocaleLowerCase()));
      const roots = entries(p.folder);
      this.visible = [];
      const draw = (file: TFile | TFolder | null, group: HTMLElement) => {
        const index = this.visible.push(file) - 1;
        const row = group.createDiv({ cls: 'yhwh-file-row', attr: { role: 'listitem' } });
        if (!file) {
          const target = parent(p.folder);
          const up = fileButton(row, '..', ui("parent-folder-alt-"), 'corner-left-up', () => {
            this.index = index;
            if (this.clickedFolder === target) { this.clickedFolder = undefined; p.run(() => p.go(target)); }
            else { this.clickedFolder = target; this.focusRow(); }
          });
          up.dataset.index = String(index); up.classList.toggle('is-selected', index === this.index);
          if (p.folder) this.dropTarget(row, target);
          return;
        }
        row.draggable = true;
        row.addEventListener('dragstart', event => { this.dragged = file; event.stopPropagation(); event.dataTransfer!.effectAllowed = 'move'; event.dataTransfer!.setData('application/x-yhwh-obsidian-file', file.path); });
        row.addEventListener('dragend', () => { this.dragged = undefined; this.contentEl.querySelectorAll('.yhwh-drop-target').forEach(el => el.removeClass('yhwh-drop-target')); });
        if (file instanceof TFolder) this.dropTarget(row, file.path);
        else row.addEventListener('dragover', event => event.stopPropagation());
        const folder = file instanceof TFolder;
        const isExpanded = folder && this.expanded.has(file.path);
        const toggle = () => {
          this.index = index; this.clickedFolder = undefined;
          if (isExpanded) this.expanded.delete(file.path); else this.expanded.add(file.path);
          fill(); this.focusRow();
        };
        if (folder) fileButton(row, '', `Toggle contents of ${file.name}`, 'chevron-right', toggle).setAttribute('aria-expanded', String(isExpanded));
        const b = fileButton(row, file.name, ui("open", file.name), folder ? 'folder' : 'file-text', () => {
          this.index = index;
          if (!folder || this.clickedFolder === file.path) {
            this.clickedFolder = undefined; this.openEntry(file);
          } else {
            this.clickedFolder = file.path;
            if (!isExpanded) { this.expanded.add(file.path); fill(); }
            this.focusRow();
          }
        });
        b.title = vaultPath(file.path, p.anchor);
        b.dataset.index = String(index); b.classList.toggle('is-selected', index === this.index);
        if (file instanceof TFile) row.createSpan({ text: file.extension || 'text', cls: 'yhwh-extension' });
        row.addEventListener('contextmenu', event => {
          event.preventDefault();
          const menu = new Menu();
          if (file instanceof TFile) menu.addItem(item => item.setTitle(ui("open-in-new-tab")).setIcon('file-plus').onClick(() => this.openEntry(file, true)));
          menu.addItem(item => item.setTitle(ui("rename-or-move")).setIcon('pencil').onClick(() => p.run(() => p.rename(file))));
          menu.addItem(item => item.setTitle('Copy Full Path').setIcon('copy').onClick(() => p.run(async () => {
            const adapter = p.app.vault.adapter;
            if (!(adapter instanceof FileSystemAdapter)) throw new Error('Full filesystem paths are unavailable in this Obsidian host. Use Copy Relative Path.');
            await navigator.clipboard.writeText(adapter.getFullPath(file.path));
          })));
          menu.addItem(item => item.setTitle('Copy Relative Path').setIcon('copy').onClick(() => p.run(() => navigator.clipboard.writeText(file.path))));
          menu.addItem(item => item.setTitle('Move to Trash').setIcon('trash').onClick(() => p.run(async () => {
            if (await prompt(p.app, 'Move to Trash', `Type TRASH to move ${file.name} to Trash.`) === 'TRASH') await p.app.fileManager.trashFile(file);
          })));
          menu.showAtMouseEvent(event);
        });
        if (isExpanded) {
          const children = group.createDiv({ cls: 'yhwh-folder-children', attr: { role: 'group', 'aria-label': file.name } });
          const files = entries(file.path);
          files.forEach(child => draw(child, children));
          if (!files.length) children.createEl('small', { text: ui("this-folder-is-empty-") });
        }
      };
      draw(null, list);
      roots.forEach(file => draw(file, list));
      this.index = Math.max(0, Math.min(this.index, this.visible.length - 1));
      list.querySelector(`[data-index="${this.index}"]`)?.classList.add('is-selected');
      if (!roots.length) list.createEl('p', { text: this.filter ? ui("no-matching-entries-") : ui("this-folder-is-empty-"), cls: 'yhwh-muted' });
    };
    filter.addEventListener('input', () => { this.filter = filter.value; this.clickedFolder = undefined; this.index = 1; fill(); });
    filter.addEventListener('keydown', event => { if (event.key === ui("arrowdown") || event.key === ui("enter")) { event.preventDefault(); this.focusRow(); } });
    fill();
    const footer = el.createDiv('yhwh-footer');
    const copy = footer.createDiv('yhwh-footer-copy');
    p.levelCopy(copy.createDiv('yhwh-level-copy'));
    if (isNietzsche) p.copyBlock(copy, 'obituary');
    else p.copyBlock(copy, this.visible.length > 1 ? 'welcome' : 'empty');
    button(footer, ui("offerings"), ui("open-offerings"), () => p.offerings());
    if (hadDeveloperFocus) checkbox.focus();
    else if (hadFocus) this.focusRow();
  }
  focusRow() {
    this.contentEl.querySelectorAll<HTMLButtonElement>('[data-index]').forEach(b => {
      b.classList.toggle('is-selected', Number(b.dataset.index) === this.index);
      if (Number(b.dataset.index) === this.index) b.focus();
    });
  }
  async onClose() { this.unsubscribe?.(); }
}

const HELP = ui("vault-commands-quote-paths-containing-spaces-hel") + '\ngetat · print @\nsetat [DIRECTORY] · set @\ncwat [DIRECTORY] · print or set @\nun [new | cd | go | ls]';

export class ConsoleView extends ItemView {
  private unsubscribe?: () => void;
  private output!: HTMLElement;
  private input!: HTMLInputElement;
  private cwd!: HTMLElement;
  private history: string[] = [];
  private cursor = 0;
  constructor(leaf: WorkspaceLeaf, private plugin: YHWH) { super(leaf); }
  getViewType() { return CONSOLE; }
  getDisplayText() { return ui("yhwh-console"); }
  getIcon() { return 'terminal'; }
  focusPrompt() { this.input?.focus(); }
  stage(source: string) { this.input.value = source; this.focusPrompt(); }
  async onOpen() {
    const el = this.contentEl; el.empty(); this.plugin.heading(el, ui("navigation-console"));
    const basics = button(el, 'Unix basics', 'Unix basics', () => this.plugin.showUnixBasics());
    this.output = el.createEl('div', { cls: 'yhwh-console-output', attr: { role: 'log', 'aria-label': ui("command-output"), 'aria-live': 'polite', tabindex: '0' } });
    this.write(ui("vault-command-line-type-help-navigation-stays-in"));
    const form = el.createEl('form', { cls: 'yhwh-console-prompt' });
    this.cwd = form.createEl('label');
    this.input = form.createEl('input', { type: 'text', attr: { 'aria-label': ui("vault-command"), spellcheck: 'false', autocomplete: 'off' } });
    form.createEl('button', { type: 'submit', text: ui("run") });
    const update = () => {
      basics.hidden = !this.plugin.settings.initialHints;
      this.plugin.decorate(el); this.cwd.setText(`${vaultPath(this.plugin.folder, this.plugin.anchor)} >`);
      this.plugin.updateLevelControls(el);
    };
    this.unsubscribe = this.plugin.watch(update); update();
    form.addEventListener('submit', event => {
      event.preventDefault(); const line = this.input.value.trim(); if (!line || this.input.disabled) return;
      this.input.value = ''; this.history.push(line); this.cursor = this.history.length;
      this.write(`/${this.plugin.folder} > ${line}`);
      this.input.disabled = true;
      this.execute(line).catch(error => this.write((error as Error).message, true)).finally(() => { this.input.disabled = false; this.input.focus(); });
    });
    this.input.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === ui("arrowup") || event.key === ui("arrowdown")) {
        event.preventDefault(); this.cursor = Math.max(0, Math.min(this.history.length, this.cursor + (event.key === ui("arrowup") ? -1 : 1)));
        this.input.value = this.history[this.cursor] ?? '';
      } else if (event.key === ui("tab")) { event.preventDefault(); this.complete(); }
    });
    this.input.focus();
  }
  write(text: string, error = false) {
    this.output.createEl('pre', { text, cls: error ? 'yhwh-errors' : '' });
    while (this.output.children.length > 200) this.output.firstElementChild?.remove();
    this.output.scrollTop = this.output.scrollHeight;
  }
  complete() {
    try {
      const tokens = words(this.input.value);
      if (/\s$/.test(this.input.value)) tokens.push('');
      if (tokens.length < 2) return;
      const value = tokens.at(-1)!;
      if (['get', 'set'].includes(tokens[0]) && tokens.length === 2 && 'at'.startsWith(value)) {
        this.input.value = `${tokens[0]} at `;
        return;
      }
      if (tokens[0] === 'un' && tokens.length === 2) {
        const matches = ['new', 'cd', 'go', 'ls'].filter(command => command.startsWith(value));
        if (matches.length === 1) this.input.value = `un ${matches[0]} `;
        else if (matches.length) this.write(matches.join('  '));
        return;
      }
      const slash = value.lastIndexOf('/');
      const prefix = slash < 0 ? '' : value.slice(0, slash + 1);
      const directory = resolvePath(this.plugin.folder, prefix);
      const folder = this.app.vault.getAbstractFileByPath(directory || '/');
      if (!(folder instanceof TFolder)) return;
      const matches = folder.children.filter(f => f.name.startsWith(value.slice(slash + 1)));
      if (matches.length === 1) {
        tokens[tokens.length - 1] = prefix + matches[0].name + (matches[0] instanceof TFolder ? '/' : '');
        this.input.value = tokens.map(token => JSON.stringify(token)).join(' ');
      } else if (matches.length) this.write(matches.map(f => f.name).join('  '));
    } catch { /* Incomplete quotes are still being typed. */ }
  }
  async execute(line: string) {
    const p = this.plugin;
    let [command, ...args] = words(line);
    if ((command === 'get' || command === 'set') && args[0] === 'at') {
      args.shift();
      command += 'at';
    }
    const at = (i = 0) => {
      const value = args[i] ?? '';
      return value === '@' || value.startsWith('@/') ? resolvePath(p.anchor, value.slice(2)) : resolvePath(p.folder, value);
    };
    const entry = (i = 0) => {
      if (!args[i]) throw new Error(ui("a-path-is-required-"));
      const file = this.app.vault.getAbstractFileByPath(at(i));
      if (!file) throw new Error(ui("not-found-", args[i]));
      return file;
    };
    const arity = (min: number, max = min) => { if (args.length < min || args.length > max) throw new Error(ui("wrong-number-of-arguments-for-type-help-", command)); };
    if (command === 'help') { arity(0); this.write(HELP + '\n/   Slash commands\n/name   Add a skill\n/place   Add a place'); }
    else if (command === '/') { arity(0); p.slashCommands(); }
    else if (command === '/name' || command === '/place') { arity(0); p.addShellName(command === '/place' ? 'place' : 'thing'); }
    else if (command === 'clear') { arity(0); this.output.empty(); }
    else if (command === 'pwd') { arity(0); this.write('/' + p.folder); }
    else if (command === 'getat') { arity(0); this.write('/' + p.anchor); }
    else if (command === 'setat') { arity(0, 1); p.setAnchor(at()); }
    else if (command === 'cwat') { arity(0, 1); if (args.length) p.setAnchor(at()); else this.write('/' + p.anchor); }
    else if (command === 'cd') { arity(0, 1); await p.go(args.length ? at() : ''); }
    else if (command === 'ls') {
      arity(0, 1); const folder = this.app.vault.getAbstractFileByPath(at() || '/');
      if (!(folder instanceof TFolder)) throw new Error(ui("not-a-folder-"));
      this.write(folder.children.map(f => f.name + (f instanceof TFolder ? '/' : '')).sort().join('\n') || '(empty)');
    } else if (command === 'open' || command === 'edit') {
      arity(1); const file = entry();
      if (file instanceof TFolder) await p.go(file.path);
      else if (file instanceof TFile) await p.open(file, true);
    } else if (command === 'new') {
      arity(1); const file = await this.app.vault.create(at(), ''); await p.open(file, true); this.write(ui("created") + file.path);
    } else if (command === 'mkdir') {
      arity(1); await this.app.vault.createFolder(at()); this.write(ui("created") + at());
    } else if (command === 'un') {
      const action = args.shift();
      if (action === 'new') {
        arity(0, 2);
        if (args.length) this.write(await p.makeUniverse(args[0], args[1]));
        else p.universeDialog();
      } else if (action === 'cd') {
        arity(0, 1); await p.enterUniverse(at());
      } else if (action === 'go') {
        arity(0, 1); await p.openFolderView(at());
      } else if (action === 'ls') {
        arity(0); this.write(seeds.map(seed => `${seed.id}\t${seed.image || seed.description}`).join('\n'));
      } else this.write('un new   un cd   un go   un ls');
    } else if (command === 'nu') {
      arity(1, 2); this.write(await p.makeUniverse(args[0], args[1]));
    } else if (command === 'go') {
      arity(0, 1); await p.openFolderView(at());
    } else if (command === 'mv') {
      arity(2); const destination = at(1); await this.app.fileManager.renameFile(entry(), destination); this.write(ui("moved-to") + destination);
    } else if (command === 'cat') {
      arity(1); const file = entry();
      if (!(file instanceof TFile) || file.stat.size > 64_000) throw new Error(ui("choose-a-text-file-smaller-than-64-kb-"));
      const bytes = await this.app.vault.readBinary(file);
      if (new Uint8Array(bytes).includes(0)) throw new Error(ui("this-looks-like-a-binary-file-"));
      this.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } else if (command === 'find') {
      arity(1); const prefix = p.folder ? p.folder + '/' : '';
      const files = this.app.vault.getAllLoadedFiles().filter(f => f.path.startsWith(prefix) && f.name.toLowerCase().includes(args[0].toLowerCase()));
      this.write(files.slice(0, 200).map(f => f.path).join('\n') || ui("no-matching-paths-"));
      if (files.length > 200) this.write(ui("matches-showing-the-first-200-", files.length));
    } else if (command === 'mode') {
      arity(1);
      const amount = themeEnergy(args[0]);
      if (amount === undefined) throw new Error('Choose Dawkins, Nietzsche, Genesis, or Exodus.');
      await p.selectLevel(amount);
      this.write(ui("current-mode-folder-configuration-may-override-t", p.level().id));
    } else if (command === 'three') { arity(0); await p.show(ATLAS); }
    else if (command === 'hello') { arity(0); this.write(p.current.energy ? p.settings.copy.hello : ui("hello-world-")); }
    else throw new Error(ui("unknown-vault-command-type-help-", command));
  }
  async onClose() { this.unsubscribe?.(); }
}

/** TextFileView owns loading, external changes and saving; this view owns only the editor. */
export class TextView extends TextFileView {
  private editor!: HTMLTextAreaElement;
  private preview!: HTMLElement;
  private language = '';
  private showingPreview = false;
  constructor(leaf: WorkspaceLeaf, private plugin: YHWH) { super(leaf); }
  getViewType() { return TEXT; }
  getDisplayText() { return this.file?.name ?? ui("yhwh-text"); }
  getIcon() { return 'file-code'; }
  async onOpen() {
    const el = this.contentEl; el.empty(); this.plugin.decorate(el); el.addClass('yhwh-text');
    const tools = el.createDiv('yhwh-tools');
    button(tools, ui("rename"), ui("rename-this-file"), () => this.plugin.run(() => this.file ? this.plugin.rename(this.file) : undefined));
    button(tools, ui("save"), ui("save-file"), () => { this.plugin.useMail('save'); this.plugin.run(() => this.save()); });
    button(tools, ui("format-json"), ui("format-json"), () => this.plugin.run(async () => {
      const text = JSON.stringify(JSON.parse(this.editor.value), null, 2) + '\n';
      this.editor.value = text; this.data = text; await this.save(); if (this.showingPreview) await this.renderPreview();
    }));
    const select = tools.createEl('select', { attr: { 'aria-label': ui("text-language") } });
    for (const language of ['', 'text', 'markdown', 'json', 'javascript', 'typescript', 'python', 'bash', 'css', 'html', 'xml', 'yaml', 'sql', 'latex'])
      select.createEl('option', { text: language || ui("detect-from-filename-shebang"), value: language });
    select.addEventListener('change', () => { this.language = select.value; if (this.showingPreview) this.plugin.run(() => this.renderPreview()); });
    button(tools, ui("source-preview"), ui("toggle-syntax-preview"), () => this.plugin.run(async () => {
      this.showingPreview = !this.showingPreview; this.editor.hidden = this.showingPreview; this.preview.hidden = !this.showingPreview;
      if (this.showingPreview) await this.renderPreview();
    }));
    this.editor = el.createEl('textarea', { cls: 'yhwh-source', attr: { 'aria-label': ui("file-contents"), spellcheck: 'false' } });
    this.preview = el.createDiv('yhwh-text-preview'); this.preview.hidden = true;
    this.editor.value = this.data ?? '';
    this.editor.addEventListener('input', () => { this.data = this.editor.value; this.requestSave(); });
    this.registerDomEvent(this.editor, 'keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); this.plugin.useMail('save'); this.plugin.run(() => this.save()); }
    });
  }
  getViewData() { return this.editor?.value ?? this.data; }
  setViewData(data: string, _clear: boolean) {
    this.data = data;
    if (this.editor && this.editor.value !== data) this.editor.value = data;
    if (this.showingPreview) this.plugin.run(() => this.renderPreview());
  }
  clear() { this.setViewData('', true); }
  async renderPreview() {
    this.preview.empty();
    const aliases: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', tex: 'latex', yml: 'yaml', md: 'markdown' };
    const extension = this.file?.extension ?? '';
    let language = this.language || aliases[extension] || extension;
    if (!language && this.editor.value.startsWith('#!')) language = /python/.test(this.editor.value.split('\n')[0]) ? 'python' : 'bash';
    if (language === 'markdown') await MarkdownRenderer.render(this.app, this.editor.value, this.preview, this.file?.path ?? '', this);
    else {
      const runs = this.editor.value.match(/`+/g) ?? [];
      const fence = '`'.repeat(Math.max(3, ...runs.map(run => run.length + 1)));
      await MarkdownRenderer.render(this.app, `${fence}${language.replace(/[^\w+-]/g, '')}\n${this.editor.value}\n${fence}`, this.preview, this.file?.path ?? '', this);
    }
  }
}
