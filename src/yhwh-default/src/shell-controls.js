import { keyLabel } from '../../lib/key-names.cjs';

const shortcutActions = [
  ['move', 'Move within a pane'], ['focus', 'Move between panes'], ['divider', 'Move a divider'],
  ['focus-next', 'Focus next pane'], ['focus-previous', 'Focus previous pane'],
  ['back', 'Go back in Files'], ['forward', 'Go forward in Files'], ['parent', 'Go up in Files'],
  ['tabs', 'Switch to a numbered tab'], ['next-tab', 'Next tab'], ['previous-tab', 'Previous tab'],
  ['palette', 'Find a command'], ['slash-commands', 'Open slash commands'],
  ['shortcut-guide', 'Show keyboard shortcuts'],
  ['cycle-terminal', 'Cycle terminal size'], ['toggle-files', 'Show or hide Files'],
  ['toggle-maximized-terminal', 'Show or hide the maximized terminal'], ['toggle-focus-area', 'Expand or restore focus area'],
  ['new-tab', 'New tab'], ['save', 'Save the file'],
  ['hotkeys', 'Open Hotkeys settings'],
];
const directions = ['left', 'down', 'up', 'right'];

export function showShortcutGuide({ modal, escape, shortcuts, mobile, eternal, video, videoKeys, help = false }) {
  const tabs = Array.from({ length: 9 }, (_, index) => shortcuts.get(`tab-${index + 1}`) || []);
  const tabKeys = tabs[0].filter(combo => combo.endsWith('/1') && tabs.every((keys, index) => keys.includes(combo.slice(0, -1) + (index + 1))));
  const groups = {
    move: directions.map(direction => 'move-' + direction),
    focus: directions.map(direction => 'focus-' + direction),
    divider: mobile ? ['files-shrink', 'files-grow'] : ['files-shrink', 'terminal-shrink', 'terminal-grow', 'files-grow'],
  };
  const rows = shortcutActions.map(([id, label]) => {
    const combinations = id === 'tabs'
      ? (tabKeys.length ? tabKeys.map(combo => keyLabel(combo) + '–9') : (tabs[0].map(keyLabel)))
      : (groups[id] || [id]).flatMap(command => (shortcuts.get(command) || []).map(keyLabel));
    if (!combinations.length) return '';
    const title = mobile && ['cycle-terminal', 'toggle-maximized-terminal'].includes(id) ? 'Open the Initial' : label;
    return `<div><dt>${title}</dt><dd>${combinations.map(key => `<kbd>${escape(key)}</kbd>`).join(' ')}</dd></div>`;
  }).join('');
  return modal(help ? 'Help and shortcuts' : 'Keyboard shortcuts', `
    ${help ? '<div class="key-toolbar"><button data-command="nsh-guide">NSH guide</button><button data-command="dictionary-help">Dictionary scopes</button><button data-command="shell-directory-help">Shell directories (~ . @ /)</button></div>' : ''}
    <dl class="shortcut-guide">${rows}</dl>
    ${video && videoKeys.length ? `<details><summary>Video shortcuts</summary><dl class="shortcut-guide">${videoKeys.map(({ label, combos }) =>
      `<div><dt>${escape(label)}</dt><dd>${combos.map(combo => `<kbd>${escape(keyLabel(combo))}</kbd>`).join(' ')}</dd></div>`).join('')}</dl></details>` : ''}
    ${eternal ? '<p class="muted">At an empty prompt, <kbd>/</kbd> opens YHWH commands. Other slash commands go to the agent.</p>' : ''}
    <div class="dialog-actions"><button data-command="recent-shortcuts">Help rebinding recently triggered key combos</button><button class="primary" data-command="hotkeys">Configure hotkeys</button></div>`);
}

export function showRecentShortcuts({ modal, escape, history, edit, navigationKey }) {
  const pageSize = 20, latest = history.length, seen = new Set(), recent = [];
  for (let index = latest - 1; index >= 0 && recent.length < pageSize; index--) {
    const entry = history[index], key = `${entry.context}:${entry.combo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push(entry);
  }
  const dialog = modal('Rebind recent shortcuts', latest ? `
    <p>Choose a shortcut to edit its binding.</p>
    <div class="slash-results" data-recent-list></div>
    <details data-shortcut-log><summary>Session shortcut history (${latest})</summary>
      <div class="slash-results" data-log-entries></div>
      <div class="key-toolbar"><button type="button" data-log-newer>Newer</button><span data-log-range></span><button type="button" data-log-older>Older</button></div>
    </details>` : '<p>Shortcuts will appear here after you use them.</p>');
  if (!latest) return;
  const render = (list, entries, numbered) => {
    list.innerHTML = entries.map(entry => `<button type="button"><kbd>${escape(keyLabel(entry.combo))}</kbd>
      <span>${escape(entry.label)} · ${escape(entry.context || 'Workspace')}${numbered ? ` · ${escape(new Date(entry.time).toLocaleTimeString())}` : ''}</span></button>`).join('');
    for (const [index, button] of [...list.children].entries()) button.onclick = () => edit(entries[index]);
    list.onkeydown = event => {
      if (!event.target.matches('button')) return;
      const direction = menuDirection(event, navigationKey);
      const next = direction === 'down' ? event.target.nextElementSibling : direction === 'up' ? event.target.previousElementSibling : null;
      if (next) { event.preventDefault(); next.focus(); }
    };
  };
  const list = dialog.querySelector('[data-recent-list]');
  render(list, recent, false);
  list.firstElementChild.focus();
  const log = dialog.querySelector('[data-shortcut-log]'), older = log.querySelector('[data-log-older]'), newer = log.querySelector('[data-log-newer]');
  let end = latest;
  function showPage() {
    const start = Math.max(0, end - pageSize);
    render(log.querySelector('[data-log-entries]'), history.slice(start, end).reverse(), true);
    log.querySelector('[data-log-range]').textContent = `${end}–${start + 1}`;
    older.disabled = start === 0;
    newer.disabled = end === latest;
  }
  log.ontoggle = () => { if (log.open) showPage(); };
  older.onclick = () => { end -= pageSize; showPage(); };
  newer.onclick = () => { end += pageSize; showPage(); };
}

function menuDirection(event, navigationKey) {
  if (!event.altKey && !event.ctrlKey && !event.metaKey) {
    if (event.key === 'ArrowUp') return 'up';
    if (event.key === 'ArrowDown') return 'down';
  }
  return navigationKey?.(event);
}

export function menuKeys(search, results, navigationKey) {
  search.addEventListener('keydown', event => {
    if (event.isComposing || !results.firstElementChild) return;
    if (event.key === 'Enter') { event.preventDefault(); results.firstElementChild.click(); }
    if (menuDirection(event, navigationKey) === 'down') { event.preventDefault(); results.firstElementChild.focus(); }
  });
  results.addEventListener('keydown', event => {
    const direction = menuDirection(event, navigationKey);
    if (event.isComposing || !event.target.matches('button') || !['up', 'down'].includes(direction)) return;
    event.preventDefault();
    if (direction === 'up') (event.target.previousElementSibling || search).focus();
    else event.target.nextElementSibling?.focus();
  });
}

export function showSlashCommands({ modal, name, place, forward, agent, fromPrompt, navigationKey }) {
  const commands = [
    { command: '/name', description: 'Add a skill or a named Unix thing', run: name },
    { command: '/place', description: 'Make a directory or a Unix prefix', run: place },
  ];
  const dialog = modal('Slash commands', `<input type="search" class="slash-search" aria-label="Filter slash commands" autocomplete="off" spellcheck="false" value="/">
    <div class="slash-results"></div>
    ${agent ? '<button type="button" data-agent-slash></button>' : ''}`);
  const search = dialog.querySelector('input'), results = dialog.querySelector('.slash-results');
  function pick(run) { dialog.close(); run(); }
  function render() {
    const prefix = search.value.trim().toLowerCase().replace(/^\//, '');
    const matches = commands.filter(item => item.command.startsWith('/' + prefix));
    if (!matches.length && fromPrompt && forward && search.value.startsWith('/')) {
      const command = search.value;
      matches.push({
        command, description: agent ? `Send to ${agent}` : 'Use as a message',
        run: () => forward(command, true),
      });
    }
    results.replaceChildren(...matches.map(({ command, description, run }) => {
      const button = document.createElement('button'), label = document.createElement('code'), hint = document.createElement('span');
      button.type = 'button';
      label.textContent = command;
      hint.textContent = description;
      button.append(label, hint);
      button.onclick = () => pick(run);
      return button;
    }));
  }
  if (agent) {
    const native = dialog.querySelector('[data-agent-slash]');
    native.textContent = `${agent} slash commands ↗`;
    native.onclick = () => pick(() => forward('/'));
  }
  search.oninput = render;
  menuKeys(search, results, navigationKey);
  render();
  search.focus();
  search.setSelectionRange(1, 1);
}
