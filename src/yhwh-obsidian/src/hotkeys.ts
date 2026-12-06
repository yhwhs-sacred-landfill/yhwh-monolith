import { FileView, MarkdownView, Modal, Platform, Setting } from 'obsidian';
import type YHWH from './main';
import { parent } from './core';
import { CONSOLE, NAV, Navigator } from './views';
import { runVideoAction, videoActionForKey, videoActions } from '../../lib/video-keys.cjs';

type Pane = '' | 'files' | 'editor' | 'terminal';
type Scope = Pane | 'video';
type Edit = 'bind' | 'disable' | 'reset';
type Binding = { combo: string; filename: string; command: string; kind: 'disabled' | 'js'; when: Scope };
type Location = { pane: Pane; navigator?: Navigator; mailBack?: () => void; target?: HTMLElement; video?: HTMLVideoElement };
type Trigger = { combo: string; command: string; context: Scope; scope: Scope; user: boolean; time: number };

const { fromEvent, keyLabel } = require('../../lib/key-names.cjs') as { fromEvent(event: KeyboardEvent): string; keyLabel(combo: string): string };
const { parseBindings, updateBinding } = require('../../lib/bshrc-format.cjs') as {
  parseBindings(source: string, filename: string): Binding[];
  updateBinding(source: string, combo: string, action: Edit, command: string, when: Scope): string;
};

const inherited = new Map<string, [string, Pane]>([
  ['f12', ['hotkeys', '']],
  ['alt/shift/slash', ['hotkeys', '']],
  ['ctrl/alt/shift/k', ['hotkeys', '']],
  ['shift/slash', ['shortcut-guide', '']],
  ['ctrl/slash', ['slash-commands', 'files']],
  ['f6', ['focus-next', '']],
  ['shift/f6', ['focus-previous', '']],
  ['ctrl/f6', ['focus-next', '']],
  ['ctrl/shift/f6', ['focus-previous', '']],
  ['ctrl/alt/1', ['focus-editor', '']],
  ['ctrl/alt/2', ['focus-files', '']],
  ['ctrl/alt/3', ['focus-terminal', '']],
  ['alt/left', ['back', 'files']],
  ['alt/right', ['forward', 'files']],
  ['alt/bracketleft', ['back', 'files']],
  ['alt/bracketright', ['forward', 'files']],
  ['alt/backspace', ['parent', 'files']],
  ['alt/up', ['parent', 'files']],
  ['alt/home', ['home', 'files']],
  ['ctrl/shift/n', ['new-directory', 'files']],
  ['f2', ['files-rename', 'files']],
]);
const moves = [['h', 'left', 'goLeft'], ['j', 'down', 'goDown'], ['k', 'up', 'goUp'], ['l', 'right', 'goRight']] as const;
for (const [key, direction] of moves) {
  inherited.set('alt/' + key, ['focus-' + direction, '']);
  inherited.set('ctrl/' + key, ['move-' + direction, '']);
}
for (let index = 1; index <= 9; index++) {
  inherited.set('alt/' + index, ['tab-' + index, '']);
  inherited.set('ctrl/' + index, ['tab-' + index, '']);
}

export function installHotkeys(plugin: YHWH) {
  const { app } = plugin;
  const host = Platform.isDesktopApp && ['linux', 'darwin'].includes(process.platform);
  const filename = host ? '~/.bshrc' : '.bshrc';
  const mailViews = new WeakMap<Element, () => void>();
  const history: Trigger[] = [];
  let bindings: Binding[] = [], dialog: Modal | undefined, loadGeneration = 0;

  function cli(args: string[]) {
    const { execFile } = require('node:child_process') as typeof import('node:child_process');
    return new Promise<string>((resolve, reject) => {
      execFile('yhwh', ['keys', 'bshrc', ...args], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (!error) resolve(stdout);
        else reject(new Error(error.code === 'ENOENT' ? 'Install yhwh on PATH to edit ~/.bshrc.' : stderr.trim() || error.message));
      });
    });
  }

  async function vaultSource() {
    const adapter = app.vault.adapter;
    const stat = await adapter.stat(filename);
    if (!stat) return '';
    if (stat.type !== 'file' || stat.size > 1024 * 1024) throw new Error('.bshrc must be a text file of up to 1 MiB.');
    return adapter.read(filename);
  }

  async function reload() {
    const generation = ++loadGeneration;
    const found = host ? JSON.parse(await cli(['list'])) as Binding[] : parseBindings(await vaultSource(), filename);
    if (generation === loadGeneration) bindings = found;
  }

  async function save(combo: string, action: Edit, command: string, pane: Scope, expected: Binding | null) {
    if (host) {
      const args = [action, combo];
      if (action === 'bind') args.push(command);
      if ((action === 'bind' || action === 'disable') && pane) args.push(pane);
      await cli([...args, '--expect=' + JSON.stringify(expected)]);
    } else {
      const adapter = app.vault.adapter;
      const edit = (source: string) => {
        if (source.length > 1024 * 1024) throw new Error('.bshrc exceeds 1 MiB.');
        const current = parseBindings(source, filename).find(binding => binding.combo === combo) || null;
        if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('This binding changed on disk. Reload keys before editing.');
        return updateBinding(source, combo, action, command, pane);
      };
      if (typeof adapter.process === 'function' && await adapter.exists(filename)) await adapter.process(filename, edit);
      else {
        const source = await vaultSource();
        const next = edit(source);
        if (next !== source) await adapter.write(filename, next);
      }
    }
    await reload();
  }

  function runPlayback(video: HTMLVideoElement, command: string) {
    const view = app.workspace.getActiveViewOfType(FileView);
    const close = view?.getViewType() === 'video' && view.containerEl.contains(video) ? () => view.leaf.detach() : undefined;
    return runVideoAction(video, command, { close });
  }

  const actions: Record<string, [string, (location: Location) => unknown]> = {
    hotkeys: ['Hotkeys', location => open(location)],
    'shortcut-guide': ['Help and shortcuts', location => open(location)],
    'slash-commands': ['Slash commands', () => plugin.slashCommands()],
    inbox: ['Inbox', () => plugin.emails()],
    back: ['Back', ({ mailBack }) => mailBack ? mailBack() : plugin.goHistory(-1)],
    forward: ['Forward', () => plugin.goHistory(1)],
    home: ['Vault root', () => plugin.go('')],
    parent: ['Parent directory', () => plugin.go(parent(plugin.folder))],
    'anchor-directory': ['Go to @', () => plugin.go(plugin.anchor)],
    refresh: ['Reload folder configuration', () => plugin.go(plugin.folder)],
    'new-file': ['New file', () => plugin.newFile()],
    'new-directory': ['New folder', () => plugin.newFolder()],
    'expand-files': ['Maximize or restore Files', () => plugin.toggleFilesFocus()],
    'focus-files': ['Focus Files', async () => app.workspace.setActiveLeaf(await plugin.show(NAV), { focus: true })],
    'focus-terminal': ['Focus vault console', async () => app.workspace.setActiveLeaf(await plugin.show(CONSOLE), { focus: true })],
    'focus-editor': ['Focus document', () => plugin.focusDocument()],
    'focus-next': ['Focus next pane', ({ pane }) => plugin.focusNextPane(pane, 1)],
    'focus-previous': ['Focus previous pane', ({ pane }) => plugin.focusNextPane(pane, -1)],
    'files-view-icons': ['Icon view', ({ navigator }) => navigator?.changeView(true)],
    'files-view-list': ['List view', ({ navigator }) => navigator?.changeView(false)],
    'files-rename': ['Rename selected file', ({ navigator }) => navigator?.renameSelected()],
  };
  for (const [id, { label }] of Object.entries(videoActions)) {
    actions[id] = [label, ({ video }) => video && runPlayback(video, id)];
  }
  for (let index = 1; index <= 9; index++) actions['tab-' + index] = [`Switch to tab ${index}`, () => plugin.focusTab(index)];
  actions['focus-left'] = ['Focus pane left', location => location.pane !== 'files' && actions['focus-files'][1](location)];
  actions['focus-right'] = ['Focus pane right', location => location.pane === 'files' && plugin.focusDocument()];
  actions['focus-up'] = ['Focus pane up', location => location.pane === 'terminal' && plugin.focusDocument()];
  actions['focus-down'] = ['Focus pane down', location => location.pane !== 'terminal' && actions['focus-terminal'][1](location)];
  for (const [, direction, editorCommand] of moves) {
    actions['move-' + direction] = [`Move ${direction} within pane`, ({ navigator, target }) => {
      if (navigator && target) return navigator.move(direction, target);
      const view = app.workspace.getActiveViewOfType(MarkdownView);
      if (view && view.getMode() === 'source') return view.editor.exec(editorCommand);
      const step = direction === 'up' || direction === 'left' ? -48 : 48;
      view?.contentEl.querySelector('.markdown-preview-view')?.scrollBy(
        direction === 'left' || direction === 'right' ? step : 0,
        direction === 'up' || direction === 'down' ? step : 0,
      );
    }];
  }

  const overrideFor = (combo: string, { pane, video }: Location) => bindings.find(binding =>
    binding.combo === combo && (!binding.when || binding.when === (video ? 'video' : pane)));

  function resolve(combo: string, location: Location, videoAction?: string) {
    const override = overrideFor(combo, location);
    if (override) return override.command;
    if (videoAction) return videoAction;
    if (['alt/left', 'alt/bracketleft'].includes(combo) && location.mailBack) return 'back';
    const fallback = inherited.get(combo);
    return fallback && (!fallback[1] || fallback[1] === location.pane) ? fallback[0] : '';
  }

  async function open(location: Location = { pane: '' }) {
    if (dialog) return;
    const modal = dialog = new Modal(app);
    modal.setTitle('YHWH Hotkeys');
    modal.onClose = () => { dialog = undefined; };
    const el = modal.contentEl;
    el.createEl('p', { text: host ? 'Bindings are saved in ~/.bshrc.' : 'Bindings are saved in .bshrc at the vault root.' });
    let combo = '', expected: Binding | null = null, loading = true, editing = false, preferred = '';
    const search = el.createEl('input', { type: 'search', attr: { 'aria-label': 'Search YHWH hotkeys', placeholder: 'Search commands or keys…' } });
    new Setting(el)
      .addButton(button => button.setButtonText('Capture key').onClick(() => start('')))
      .addButton(button => button.setButtonText('Reload keys').onClick(refresh));
    const recent = el.createEl('details');
    recent.createEl('summary', { text: 'Help rebinding recently triggered key combos' });
    const seen = new Set<string>();
    for (let index = history.length - 1; index >= 0 && seen.size < 16; index--) {
      const trigger = history[index];
      if (trigger.command === 'shortcut-guide' || trigger.command === 'hotkeys') continue;
      const key = `${trigger.context}:${trigger.combo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = `${trigger.context || 'workspace'} · ${trigger.user ? 'User binding' : 'Default binding'} · ${new Date(trigger.time).toLocaleTimeString()}`;
      new Setting(recent).setName(`${keyLabel(trigger.combo)} · ${actions[trigger.command][0]}`).setDesc(label)
        .addButton(button => button.setButtonText('Rebind').onClick(() => start(trigger.command, trigger.combo, trigger.scope)));
    }
    if (!seen.size) recent.createEl('p', { text: 'No shortcuts have been triggered in this session.' });
    const status = el.createEl('p', { attr: { role: 'status' } });
    const controls = el.createDiv();
    const capture = controls.createEl('input', { attr: { 'aria-label': 'Press a keyboard combination', placeholder: 'Press a keyboard combination', readonly: '' } });
    const actionSelect = controls.createEl('select', { attr: { 'aria-label': 'Interface command' } });
    const orderedActions = Object.entries(actions).sort(([, a], [, b]) => a[0].localeCompare(b[0]));
    for (const [id, [name]] of orderedActions) actionSelect.add(new Option(name, id));
    const paneSelect = controls.createEl('select', { attr: { 'aria-label': 'When focused' } });
    for (const [pane, label] of [['', 'Any pane'], ['files', 'Files'], ['editor', 'Editor'], ['terminal', 'Vault console'], ['video', 'Video']]) paneSelect.add(new Option(label, pane));
    const row = new Setting(controls);
    async function edit(action: Edit) {
      if (!combo) return;
      controls.hidden = true;
      try {
        await save(combo, action, actionSelect.value, paneSelect.value as Scope, expected);
        render();
        status.textContent = ({ bind: 'Binding saved.', disable: 'Binding disabled.', reset: 'Override removed.' })[action];
      } catch (error) { status.textContent = (error as Error).message; }
      finally { controls.hidden = false; }
    }
    row.addButton(button => button.setButtonText('Save binding').setCta().onClick(() => edit('bind')));
    row.addButton(button => button.setButtonText('Disable binding').onClick(() => edit('disable')));
    row.addButton(button => button.setButtonText('Remove override').onClick(() => edit('reset')));
    const results = el.createDiv();
    function renderResults() {
      results.empty();
      const defaults = [...inherited].map(([combo, [command, when]]) => ({ combo, command, when: when as Scope }));
      for (const [command, { combos }] of Object.entries(videoActions)) {
        for (const combo of combos) defaults.push({ combo, command, when: 'video' });
      }
      const effective = [...bindings, ...defaults.filter(({ combo, when }) => !bindings.some(binding =>
        binding.combo === combo && (!binding.when || binding.when === when)))];
      const query = search.value.trim().toLowerCase();
      for (const [id, [name]] of orderedActions) {
        const keys = effective.filter(binding => binding.command === id);
        if (![name, id, ...keys.flatMap(({ combo }) => [combo, keyLabel(combo)])].some(value => value.toLowerCase().includes(query))) continue;
        const setting = new Setting(results).setName(name);
        for (const { combo, when } of keys) setting.addButton(button => button.setButtonText(keyLabel(combo)).onClick(() => start(id, combo, when)));
        setting.addExtraButton(button => button.setIcon('plus').setTooltip('Add hotkey for ' + name).onClick(() => start(id)));
      }
    }
    let scope: Scope | undefined;
    function start(action: string, key = '', when: Scope | undefined = videoActions[action] ? 'video' : undefined) {
      editing = true;
      preferred = action; combo = key;
      scope = when;
      capture.value = keyLabel(combo);
      render();
      capture.focus();
    }

    function render() {
      expected = bindings.find(binding => binding.combo === combo) || null;
      const videoAction = Object.keys(videoActions).find(id => videoActions[id].combos.includes(combo));
      const command = resolve(combo, location, videoAction);
      const prior = expected?.command || (scope === 'video' ? videoAction : inherited.get(combo)?.[0]) || command;
      status.textContent = !combo ? '' : expected?.kind === 'disabled' ? 'Disabled'
        : prior ? actions[prior]?.[0] || prior : 'No binding';
      if (prior && preferred && prior !== preferred) status.append(' · Saving replaces this binding.');
      if (expected) status.append(' · ' + expected.filename);
      actionSelect.value = preferred || (Object.hasOwn(actions, prior) ? prior : 'focus-files');
      paneSelect.value = expected?.when ?? scope ?? inherited.get(combo)?.[1] ?? '';
      controls.hidden = loading || !editing;
      renderResults();
    }
    async function refresh() {
      loading = true;
      controls.hidden = true;
      try {
        await reload();
        loading = false;
        render();
        if (editing) (combo ? actionSelect : capture).focus();
      } catch (error) { status.textContent = (error as Error).message; }
    }
    search.addEventListener('input', renderResults);
    capture.addEventListener('keydown', event => {
      if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === 'Escape') { editing = false; controls.hidden = true; search.focus(); return; }
      const key = fromEvent(event);
      if (key) {
        combo = key;
        capture.value = keyLabel(key);
        render();
        if (!loading) actionSelect.focus();
      }
    });
    controls.hidden = true;
    modal.open();
    search.focus();
    await refresh();
  }

  function dispatch(event: KeyboardEvent, location: Location) {
    const target = event.target as HTMLElement | null;
    if (!target?.closest || event.defaultPrevented || event.isComposing) return true;
    const combo = fromEvent(event);
    if (combo === 'shift/slash' && target.closest('input, textarea, select, [contenteditable]')) return true;
    const command = resolve(combo, location, location.video ? videoActionForKey(event) : undefined);
    if (!Object.hasOwn(actions, command)) return true;
    const media = videoActions[command];
    if (media && !location.video) return true;
    const moving = moves.some(([, direction]) => command === 'move-' + direction);
    if (moving && (location.pane !== 'files' && location.pane !== 'editor'
      || target.closest('input, textarea, select') || location.pane === 'editor' && !app.workspace.getActiveViewOfType(MarkdownView))) return true;
    if (!event.repeat || moving || media?.repeat) {
      if (media && !runPlayback(location.video!, command)) return true;
      const override = overrideFor(combo, location);
      history.push({ combo, command, context: location.video ? 'video' : location.pane,
        scope: override?.when ?? (media ? 'video' : inherited.get(combo)?.[1] ?? ''), user: Boolean(override), time: Date.now() });
      if (!media) plugin.run(() => actions[command][1]({ ...location, target }));
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    return false;
  }

  plugin.registerDomEvent(document, 'keydown', event => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest) return;
    const modal = target.closest('.modal');
    const mailBack = modal ? mailViews.get(modal) : undefined;
    if (modal && !mailBack) return;
    const workspaceLeaf = target.closest('.workspace-leaf');
    const files = app.workspace.getLeavesOfType(NAV)
      .find(leaf => leaf.view instanceof Navigator && leaf.view.containerEl.contains(target));
    const navigator = files?.view instanceof Navigator ? files.view : undefined;
    const type = workspaceLeaf?.querySelector('.workspace-leaf-content')?.getAttribute('data-type');
    const active = type === 'video' ? workspaceLeaf : !workspaceLeaf && !modal
      ? app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view.containerEl.closest('.workspace-leaf') : null;
    const playback = target.closest<HTMLVideoElement>('video') ?? active?.querySelector<HTMLVideoElement>('[data-type="video"] video');
    const video = target.closest('input, textarea, select, [contenteditable]') ? undefined : playback ?? undefined;
    const pane = navigator ? 'files' : type === CONSOLE ? 'terminal' : workspaceLeaf || video ? 'editor' : '';
    dispatch(event, { pane, navigator, mailBack, video });
  }, true);
  plugin.registerDomEvent(window, 'focus', () => void reload().catch(() => {}));
  void reload().catch(() => {});
  return { open, dispatch, registerMail: (modal: Modal, back: () => void) => mailViews.set(modal.modalEl, back) };
}
