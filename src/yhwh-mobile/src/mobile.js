import { showWorkspaceDialog } from '../../yhwh-default/src/preview-dialog.js';
import { installTabDrag } from '../../yhwh-default/src/tab-drag.js';
import { fileIcons } from '../../yhwh-default/src/file-icons.js';
import { HOME, legacyPath, normalize } from './bridge.mjs';
import { mountGuide } from '../../lib/nsh.cjs';
import { undo, redo } from '@codemirror/commands';

const escape = value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
function sheet(title) {
  let dialog = document.querySelector('#mobile-dialog');
  if (!dialog) { dialog = document.createElement('dialog'); dialog.id = 'mobile-dialog'; document.body.append(dialog); }
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<header><h2>${escape(title)}</h2><button type="button" aria-label="Close">×</button></header><div class="mobile-sheet-content"></div>`;
  dialog.querySelector('header button').onclick = () => dialog.close();
  showWorkspaceDialog(dialog); return dialog;
}
export function pickPath(storage, kind, cwd = HOME, name = '') {
  return new Promise(resolve => {
    const dialog = sheet(kind === 'save' ? 'Save as' : kind === 'directory' ? 'Choose folder' : 'Open file');
    const content = dialog.querySelector('.mobile-sheet-content');
    let result = null, generation = 0;
    dialog.addEventListener('close', () => resolve(result), { once: true });
    async function render(path) {
      cwd = path; const token = ++generation;
      const entries = await storage.list(path); if (token !== generation || !dialog.open) return;
      content.innerHTML = `<p class="mobile-picker-path">${escape(path)}</p><div class="mobile-picker-list"></div><form><label>${kind === 'save' ? 'Filename' : 'Path'}<input name="path" aria-label="Path" value="${escape(kind === 'save' ? name : path)}" required></label><button class="primary">${kind === 'save' ? 'Save' : 'Open'}</button><p role="alert"></p></form>`;
      const list = content.querySelector('.mobile-picker-list');
      const row = (label, handler, icon) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = `${icon || ''}<span>${escape(label)}</span>`;
        button.onclick = () => Promise.resolve().then(handler).catch(error => { content.querySelector('[role=alert]').textContent = error.message; });
        list.append(button);
      };
      if (path !== HOME) row('Parent folder', () => render(normalize('..', path)), fileIcons.parent);
      if (kind === 'directory') row('Use this folder', () => { result = path; dialog.close(); });
      for (const item of entries.filter(item => !item.name.startsWith('.')).sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name))) {
        if (kind === 'directory' && !item.directory) continue;
        row(item.name, () => {
          if (item.directory) return render(item.path);
          if (kind === 'save') { content.querySelector('input').value = item.name; return; }
          result = item.path; dialog.close();
        }, item.directory ? fileIcons.folder : fileIcons.file);
      }
      content.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        try {
          const path = normalize(content.querySelector('input').value, cwd), stat = await storage.stat(path);
          if (stat?.directory) { if (kind === 'directory') { result = path; dialog.close(); } else await render(path); return; }
          if (kind !== 'save' && !stat) throw new Error('File not found.');
          if (kind === 'directory') throw new Error('Choose a folder.');
          if (kind === 'save' && stat && !content.querySelector('[data-overwrite]')) {
            content.querySelector('[role=alert]').textContent = 'This file already exists. Tap Overwrite to replace it.';
            const button = content.querySelector('form > button'); button.textContent = 'Overwrite'; button.dataset.overwrite = path; return;
          }
          if (kind === 'save' && stat && content.querySelector('[data-overwrite]').dataset.overwrite !== path) { delete content.querySelector('[data-overwrite]').dataset.overwrite; throw new Error('Filename changed. Tap Save again to review this destination.'); }
          result = path; dialog.close();
        } catch (error) { content.querySelector('[role=alert]').textContent = error.message; }
      };
    }
    render(cwd).catch(error => { content.textContent = error.message; });
  });
}

export function installMobile(app, storage) {
  const body = document.body;
  for (const id of ['be-root', 'be-yhwh']) app.commands.delete(id);
  const closeDrawer = () => { if (app.active()?.showFiles) app.run('toggle-files'); };
  const closeSheets = () => { for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close(); };
  const command = (id, name, run) => app.addCommand({ id, name, run });
  const android = storage.platform === 'android', ios = storage.platform === 'ios';
  const sharedLabel = () => storage.sharedPath ? 'Shared storage' : 'Grant shared storage access…';
  const storageButton = android || ios ? document.createElement('button') : null;
  if (storageButton) {
    storageButton.type = 'button';
    storageButton.className = 'mobile-storage-action';
    storageButton.dataset.command = android ? 'mobile-shared-storage' : 'mobile-open-folder';
    document.querySelector('#files .navigation-buttons').after(storageButton);
  }
  const updateStorageButton = () => {
    if (!storageButton) return;
    storageButton.textContent = android ? sharedLabel() : 'Open folder…';
    storageButton.hidden = android && !!storage.sharedPath;
  };
  updateStorageButton();
  const showFiles = async path => {
    if (app.active().worldRoot) await app.newTab(path);
    else await app.navigate(path);
    await app.run('focus-files');
  };
  const refreshFiles = async () => {
    await storage.refreshAccess();
    app.updateMobileHome(storage.home, storage.samuel);
    updateStorageButton();
    await app.refresh();
  };
  if (android) {
    command('mobile-app-files', 'App files', () => showFiles(HOME));
    command('mobile-shared-storage', 'Open shared storage', async () => {
      if (storage.sharedPath) return showFiles(storage.sharedPath);
      if (!storage.sharedAvailable) throw new Error('Android shared storage is unavailable right now.');
      if (storageButton.disabled) return;
      storageButton.disabled = true;
      try {
        const path = await storage.requestSharedStorage();
        app.updateMobileHome(storage.home, storage.samuel);
        updateStorageButton();
        if (path) await showFiles(path);
        else app.notice('Allow storage access for YHWH to browse shared storage.');
      } finally { storageButton.disabled = false; }
    });
  }
  if (ios) command('mobile-open-folder', 'Open folder from Files', async () => {
    const path = await storage.openFolder();
    if (path) await showFiles(path);
  });
  const nav = document.createElement('nav'); nav.id = 'mobile-nav'; nav.setAttribute('aria-label', 'Mobile navigation');
  nav.innerHTML = `
    <button data-command="toggle-files" aria-label="Files">
      <span class="mobile-nav-icon" aria-hidden="true">${fileIcons.folder}</span><small>Files</small>
    </button>
    <button data-command="mobile-back" aria-label="Back">
      <span class="mobile-nav-icon" aria-hidden="true">${fileIcons.back}</span><small>Back</small>
    </button>
    <button data-command="new-file" aria-label="New file">
      <span class="mobile-nav-icon" aria-hidden="true">${fileIcons.newFile}</span><small>New file</small>
    </button>
    <button data-command="logos">
      <span class="mobile-nav-icon shell-icon" aria-hidden="true">~ $</span><small>logos</small>
    </button>
    <button data-command="mobile-tabs" aria-label="Manage tabs">
      <span class="mobile-nav-icon" id="mobile-tab-count" aria-hidden="true">1</span><small>Tabs</small>
    </button>
    <button data-command="mobile-actions" aria-label="Open menu">
      <span class="mobile-nav-icon" aria-hidden="true">${fileIcons.more}</span><small>Menu</small>
    </button>`;
  const toolbar = document.createElement('nav'); toolbar.id = 'mobile-editor-toolbar'; toolbar.setAttribute('aria-label', 'Editing tools');
  toolbar.innerHTML = '<div class="mobile-editor-tools"><button data-command="mobile-undo" aria-label="Undo">↶</button><button data-command="mobile-redo" aria-label="Redo">↷</button><button data-command="mobile-bold" aria-label="Bold"><b>B</b></button><button data-command="mobile-link" aria-label="Insert link">[[ ]]</button><button data-command="follow-editor-link" aria-label="Open link at cursor">↗</button><button data-command="choose-view-mode" aria-label="Choose document view">◫</button><button data-command="save" aria-label="Save file">Save</button><button data-command="mobile-hide-keyboard" aria-label="Hide keyboard">⌄</button></div>';
  const languageControls = document.querySelector('#language-controls');
  toolbar.append(languageControls);
  // Retain the editor selection when tapping the toolbar.
  toolbar.onpointerdown = event => { if (!languageControls.contains(event.target)) event.preventDefault(); };
  body.append(toolbar, nav);
  const backdrop = document.createElement('button'); backdrop.id = 'mobile-drawer-backdrop'; backdrop.setAttribute('aria-label', 'Close file drawer'); backdrop.onclick = closeDrawer; body.append(backdrop);
  const sync = () => {
    document.querySelector('#mobile-tab-count').textContent = app.tabs.length;
    const visible = !document.querySelector('#navigation-area').hidden;
    backdrop.hidden = !visible; nav.querySelector('[data-command="toggle-files"]').setAttribute('aria-expanded', String(visible));
    const tab = app.active();
    const reading = tab?.file?.mode === 'reading';
    toolbar.hidden = !tab?.editor || tab.focusView !== 'document';
    for (const button of toolbar.querySelectorAll('.mobile-editor-tools > button')) button.hidden = reading && button.dataset.command !== 'choose-view-mode';
  };
  new MutationObserver(sync).observe(document.querySelector('#navigation-area'), { attributes: true, attributeFilter: ['hidden'] });
  for (const event of ['focus', 'tab', 'close', 'navigate', 'change', 'save', 'view']) app.on(event, sync);
  app.on('open', () => { closeDrawer(); closeSheets(); sync(); });
  let start;
  body.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    start = event.touches.length === 1 && !document.querySelector('dialog[open]')
      && !event.target.closest('#mode-song-width') && (touch.clientX < 24 || event.target.closest('#navigation-area'))
      ? { x: touch.clientX, y: touch.clientY } : null;
  }, { passive: true });
  body.addEventListener('touchend', event => {
    if (!start) return;
    const touch = event.changedTouches[0], dx = touch.clientX-start.x, dy = touch.clientY-start.y;
    if (Math.abs(dx) > 75 && Math.abs(dy) < 50) {
      if (dx > 0 && !app.active().showFiles) app.run('toggle-files');
      else if (dx < 0) closeDrawer();
    }
    start = null;
  }, { passive: true });
  command('mobile-back', 'Back', () => {
    const dialog = document.querySelector('dialog[open]'); if (dialog) { dialog.close(); return; }
    if (app.active().showFiles) { closeDrawer(); return; }
    if (app.active().pluginView?.id === app.active().focusView) return app.run('focus-document');
    if (document.activeElement?.isContentEditable) { document.activeElement.blur(); return; }
    return app.run('back');
  });
  command('mobile-tabs', 'Manage tabs', () => {
    const dialog = sheet('Tabs'), content = dialog.querySelector('.mobile-sheet-content');
    const list = document.createElement('div'), rows = new Map();
    const status = document.createElement('div');
    status.className = 'mobile-tab-status';
    status.setAttribute('role', 'status');
    list.className = 'mobile-tab-list';
    function reorder(id, gap) {
      if (!app.reorderTab(id, gap)) return;
      const index = app.tabs.findIndex(tab => tab.id === id);
      status.textContent = `${app.tabTitle(app.tabs[index])} moved to position ${index + 1} of ${app.tabs.length}`;
    }
    function makeRow(tab) {
      const row = document.createElement('div'); row.className = 'mobile-tab-row';
      const title = app.tabTitle(tab);
      row.dataset.tabId = tab.id;
      row.dataset.dragLabel = title;
      const button = document.createElement('button'); button.className = 'mobile-tab-title';
      button.textContent = `${tab.dirty ? '● ' : ''}${title}`; button.setAttribute('aria-current', String(tab.id === app.active().id));
      button.onclick = () => { document.querySelector(`#tabs [data-tab="${tab.id}"]`).click(); dialog.close(); };
      const close = document.createElement('button'); close.textContent = '×'; close.setAttribute('aria-label', `Close ${title}`);
      close.onclick = () => { dialog.close(); document.querySelector(`#tabs [data-close-tab="${tab.id}"]`).click(); };
      const grip = document.createElement('button'), controls = document.createElement('div');
      grip.className = 'tab-drag-handle'; grip.textContent = '⠿';
      grip.setAttribute('aria-label', `Reorder ${title}`);
      grip.setAttribute('aria-expanded', 'false');
      controls.className = 'mobile-tab-moves'; controls.hidden = true;
      grip.onclick = () => {
        const open = controls.hidden;
        for (const other of list.querySelectorAll('.mobile-tab-moves')) other.hidden = true;
        for (const other of list.querySelectorAll('.tab-drag-handle')) other.setAttribute('aria-expanded', 'false');
        controls.hidden = !open;
        grip.setAttribute('aria-expanded', String(open));
      };
      for (const [gapOffset, icon, label] of [[-1, '↑', 'Move up'], [2, '↓', 'Move down']]) {
        const move = document.createElement('button'); move.textContent = icon;
        move.setAttribute('aria-label', `${label}: ${title}`);
        move.onclick = () => reorder(tab.id, app.tabs.indexOf(tab) + gapOffset);
        controls.append(move);
      }
      row.append(grip, controls, button, close);
      rows.set(tab.id, row);
      return row;
    }
    function syncOrder() {
      const focused = list.contains(document.activeElement) && document.activeElement;
      for (const [id, row] of rows) {
        if (!app.tabs.some(tab => tab.id === id)) { row.remove(); rows.delete(id); }
      }
      for (const [index, tab] of app.tabs.entries()) {
        const row = rows.get(tab.id) || makeRow(tab), moves = row.querySelector('.mobile-tab-moves');
        row.querySelector('.tab-drag-handle').hidden = app.tabs.length < 2;
        row.querySelector('.mobile-tab-title').setAttribute('aria-current', String(tab === app.active()));
        moves.firstChild.disabled = index === 0;
        moves.lastChild.disabled = index === app.tabs.length - 1;
        if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      }
      if (focused && list.contains(focused)) {
        const next = focused.disabled ? focused.closest('.mobile-tab-row').querySelector('.tab-drag-handle') : focused;
        next.focus({ preventScroll: true });
      }
    }
    syncOrder();
    const unsubscribe = ['tab-order', 'focus', 'close'].map(event => app.on(event, syncOrder));
    dialog.addEventListener('close', () => unsubscribe.forEach(off => off()), { once: true });
    content.append(list, status);
    installTabDrag(list, { vertical: true, handle: '.tab-drag-handle', move: reorder });
    const add = document.createElement('button');
    add.textContent = '+ New tab'; add.dataset.mailCommand = 'new-tab';
    add.onclick = () => { dialog.close(); app.run('new-tab'); }; content.append(add);
  });
  const merchShortcut = document.querySelector('#merch-shortcut');
  merchShortcut.addEventListener('click', event => {
    if (event.target.closest('[data-merch-store]')) merchShortcut.closest('dialog').close();
  });
  const houseReminder = document.querySelector('#house-reminder');
  houseReminder.addEventListener('click', () => houseReminder.closest('dialog')?.close());
  function menu(title, entries) {
    const dialog = sheet(title), content = dialog.querySelector('.mobile-sheet-content');
    for (const [label, id] of entries) {
      if (id === 'eternal' && !app.commands.has(id)) continue;
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.mailCommand = id;
      button.onclick = () => { dialog.close(); app.run(id); };
      content.append(button);
    }
    return content;
  }
  command('mobile-actions', 'Mobile menu', () => {
    const locations = android ? [[sharedLabel(), 'mobile-shared-storage'], ['App files', 'mobile-app-files']]
      : ios ? [['Open folder…', 'mobile-open-folder']] : [];
    const leave = app.active().worldRoot ? [['Leave folder root', 'leave-world']] : [];
    menu('YHWH', [...locations, ['grep · Search files', 'grep'], ['sed · Rename files', 'sed'], ['Places', 'places'], ['Add name', 'add-name'], ['Eternal', 'eternal'], ['Shell directories (~ . @ /)', 'shell-directory-help'], ...leave, ['Commands', 'palette'], ['Settings', 'settings'], ['Help and shortcuts', 'help'], ['Hotkeys', 'hotkeys'], ['In the margins', 'margins'], ['Inbox', 'inbox'], ['Import files…', 'mobile-import'], ['Export or share file…', 'mobile-share'], ['Files and backups', 'mobile-guide']]).append(merchShortcut, houseReminder);
  });
  command('mobile-guide', 'Mobile files and backups', () => {
    const location = android
      ? 'Grant shared storage access to browse and edit the files on your phone. The <code>~</code> shortcut opens shared storage with access granted. Open <strong>App files</strong> from the menu for files saved in YHWH’s own storage.'
      : ios ? 'Find your notes in Files → On My iPhone/iPad → YHWH. In YHWH, tap <strong>Open folder…</strong> to edit a folder in place through Files.'
        : '<code>/</code> opens the browser’s local workspace.';
    const dialog = sheet('Files and backups');
    dialog.querySelector('.mobile-sheet-content').innerHTML = `<p>${location} Use Import files to copy files into the current folder, or Export or share file to send a saved file elsewhere.</p><p>Save edits before leaving. YHWH keeps a recovery draft if the operating system stops the app. Trash moves files to the hidden <code>.Trash</code> folder at the top of their storage location. Enable hidden files to recover them.</p><p>Keep exported backups of app files. Uninstalling removes app-owned files and settings. Use the Initial for programmable in-app commands, aliases and Words.</p>`;
  });
  command('open-guide', 'Open the mobile guide', () => app.run('mobile-guide'));
  for (const id of ['cycle-terminal', 'toggle-terminal', 'expand-terminal', 'toggle-maximized-terminal', 'focus-terminal', 'toggle-navigation']) {
    command(id, 'Open the Initial', () => app.run('initial'));
  }
  for (const id of ['edit-fan-mail', 'edit-sinai', 'edit-horeb', 'edit-help-copy']) {
    command(id, 'Edit application source copy (desktop)', () => app.notice('Edit the application source in the desktop checkout, then rebuild the apps.'));
  }
  command('mobile-connect', 'Desktop Eternal guide', () => {
    const dialog = sheet('Eternal on your computer');
    const content = dialog.querySelector('.mobile-sheet-content');
    const guide = document.createElement('div');
    content.append(guide);
    mountGuide(guide, 'Talk with an agent')?.focus();
    const share = document.createElement('button');
    share.type = 'button';
    share.textContent = 'Export or share current file';
    share.onclick = () => { dialog.close(); app.run('mobile-share'); };
    content.append(share);
  });
  command('eternal-help', 'Eternal · help', () => app.run('mobile-connect'));
  command('leave-world', 'Leave folder root', async () => {
    const tab = app.active(); Object.assign(tab, await window.yhwh.call('world:leave', tab.id));
    tab.history = [tab.cwd]; tab.historyIndex = 0; await app.navigate(tab.cwd);
  });
  command('mobile-share', 'Export or share file', () => app.active().file ? window.yhwh.call('file:external', app.active().file.path, { shareOnly: true }) : app.notice('Open and save a file first.'));
  command('mobile-import', 'Import files from device', () => {
    const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
    input.onchange = async () => {
      let count = 0;
      for (const file of input.files) {
        try {
          if (file.size > 64 * 1024 * 1024) throw new Error('Import files smaller than 64 MiB.');
          const path = normalize(file.name, app.active().cwd);
          if (await storage.stat(path)) throw new Error(`${file.name} already exists. Rename it before importing.`);
          await storage.write(path, new Uint8Array(await file.arrayBuffer())); count++;
        } catch (error) { app.notice(error.message); return; }
      }
      await app.refresh(); app.notice(`Imported ${count} file${count === 1 ? '' : 's'}.`);
    };
    input.click();
  });
  const wrap = (before, after = before) => {
    const editor = app.getEditor(); if (!editor) return;
    const selection = editor.state.selection.main, text = editor.state.sliceDoc(selection.from, selection.to);
    editor.dispatch({ changes: { from: selection.from, to: selection.to, insert: before + text + after }, selection: { anchor: selection.from + before.length, head: selection.to + before.length } }); editor.focus();
  };
  command('mobile-bold', 'Bold selection', () => wrap('**'));
  command('mobile-link', 'Insert wiki link', () => wrap('[[', ']]'));
  command('mobile-undo', 'Undo', () => { const editor = app.getEditor(); if (editor) { undo(editor); editor.focus(); } });
  command('mobile-redo', 'Redo', () => { const editor = app.getEditor(); if (editor) { redo(editor); editor.focus(); } });
  command('mobile-hide-keyboard', 'Hide keyboard', () => document.activeElement?.blur());

  // Recover unsaved work after the OS evicts the WebView. Recovery pauses
  // autosave until the draft has been reviewed and explicitly saved.
  let drafts;
  const draftKey = 'yhwh:mobile:drafts-v2';
  try {
    const saved = localStorage.getItem(draftKey);
    drafts = saved ? JSON.parse(saved) : JSON.parse(localStorage.getItem('yhwh:mobile:drafts') || '[]').map(draft => ({ ...draft, path: legacyPath(draft.path) }));
  } catch { drafts = []; }
  const pendingDrafts = new Map(drafts.map(draft => [draft.path, draft]));
  let draftTimer;
  const persistDraft = () => {
    clearTimeout(draftTimer);
    const current = new Map(pendingDrafts);
    for (const tab of app.tabs.filter(tab => tab.dirty && tab.editor)) current.set(tab.file.path, { path: tab.file.path, text: tab.editor.state.doc.toString(), modified: tab.file.modified });
    try { localStorage.setItem(draftKey, JSON.stringify([...current.values()])); } catch { app.notice('Recovery storage is full. Save your changes.'); }
  };
  app.on('change', () => { clearTimeout(draftTimer); draftTimer = setTimeout(persistDraft, 250); });
  for (const event of ['save', 'open', 'close']) app.on(event, persistDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persistDraft(); });
  if (drafts.length) {
    const dialog = sheet('Recover unsaved edits'), content = dialog.querySelector('.mobile-sheet-content');
    content.innerHTML = '<p>YHWH found unsaved edits from a previous session. Recovery opens an editor buffer for review.</p>';
    for (const draft of drafts) {
      const button = document.createElement('button'); button.textContent = `Recover ${draft.path}`;
      button.onclick = async () => {
        dialog.close(); const tab = await app.newTab(HOME);
        try {
          if (!await storage.stat(draft.path)) { app.notice('The original file is missing. Recreate it before recovering this draft.'); return; }
          if (!await app.openFile(draft.path, tab) || !tab.editor) return;
          tab.file.modified = draft.modified;
          tab.autosaveError = 'Recovered draft: review and Save to resume autosave.';
          pendingDrafts.delete(draft.path);
          tab.editor.dispatch({ changes: { from: 0, to: tab.editor.state.doc.length, insert: draft.text } }); tab.editor.focus();
        } catch (error) { app.notice(error.message); }
      }; content.append(button);
    }
  }
  const viewport = () => {
    const view = window.visualViewport;
    document.documentElement.style.setProperty('--mobile-height', `${view?.height || window.innerHeight}px`);
    body.classList.toggle('keyboard-open', window.innerHeight - (view?.height || window.innerHeight) > 120);
  };
  window.visualViewport?.addEventListener('resize', viewport); window.addEventListener('resize', viewport);
  viewport(); sync();
  return refreshFiles;
}
