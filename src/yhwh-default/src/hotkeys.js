import { filter, fromEvent, keyLabel, match } from '../../lib/key-names.cjs';
import { effectiveKeys } from '../../lib/workspace-keys.cjs';

export function mountHotkeys(root, { active, call, refresh, commands, escape, notice, openFile, newTab, mobile, videoKeys }) {
  const actions = [...commands.values()]
    .filter(command => !mobile || !/^(terminal-|clear-terminal$|close-terminal$)/.test(command.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(actions.map(({ id, name }) => [id, name]));
  const scopes = { '': 'Any pane', files: 'Files', editor: 'Editor', terminal: 'Terminal pane', video: 'Video player' };
  const title = binding => names.get(binding.command) || binding.command
    || ({ disabled: 'Disabled', exec: 'Executable', js: 'Custom module' })[binding.kind] || binding.kind;
  root.innerHTML = `
    <h3>Hotkeys</h3>
    ${mobile ? '<p class="muted">Hotkeys use a hardware keyboard. Changes are saved in <code>/.bshrc</code>.</p>' : ''}
    <div class="key-toolbar">
      <input type="search" data-hotkey-search aria-label="Search commands or shortcuts" placeholder="Search commands or shortcuts…" spellcheck="false">
      <button type="button" data-assigned aria-pressed="false">Assigned only</button>
      <button type="button" data-record>Capture key</button>
    </div>
    <p class="key-status" role="status"></p>
    <fieldset class="key-edit" hidden>
      <legend>Set hotkey</legend>
      <label class="field"><span>Keyboard combination</span><input data-capture readonly placeholder="Press a combination" aria-label="Press a keyboard combination"></label>
      <label class="field"><span>Command</span><select data-action><option value="">Choose a command</option>${actions.map(({ id, name }) => `<option value="${escape(id)}">${escape(name)}</option>`).join('')}</select></label>
      <label class="field"><span>When focused</span><select data-when>${Object.entries(scopes).filter(([id]) => !mobile || id !== 'terminal')
        .map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
      <p class="key-conflict" role="status"></p>
      <div class="key-toolbar">
        <button type="button" class="primary" data-bind>Save binding</button>
        <button type="button" data-disable>Disable</button>
        <button type="button" data-reset>Restore inherited</button>
        <button type="button" data-cancel-edit>Cancel</button>
      </div>
    </fieldset>
    <details class="key-advanced">
      <summary data-advanced>Advanced</summary>
      <div class="key-toolbar">
        <input data-query spellcheck="false" placeholder="ctrl · ctrl/*/k · /ctrl.*shift/" aria-label="Advanced key search">
        ${mobile ? '' : '<button type="button" data-shell>Run shell</button><code data-namespace>/</code>'}
        <button type="button" data-reload>Reload keys</button>
      </div>
      <p class="key-error" role="status"></p>
      <pre class="key-output" data-output hidden></pre>
      <div class="key-advanced-results"></div>
      <details><summary>Configuration prefixes</summary><pre data-prefixes></pre></details>
    </details>
    <div class="key-results"></div>`;
  const $ = selector => root.querySelector(selector);
  const search = $('[data-hotkey-search]'), query = $('[data-query]'), advanced = $('.key-advanced');
  const edit = $('.key-edit'), capture = $('[data-capture]'), command = $('[data-action]'), when = $('[data-when]');
  const status = $('.key-status'), output = $('[data-output]'), error = $('.key-error');
  let combo = '', directory = '', busy = false, assigned = false, inspecting = false, origin;
  const raw = () => active().config.keys?.bindings || [];
  const current = key => raw().find(binding => binding.combo === key);
  function bindings() {
    const result = new Map(raw().map(binding => [binding.combo, binding]));
    for (const binding of effectiveKeys(active().config, 'files', { terminal: !mobile, commandsOnly: mobile })) {
      if (binding.kind === 'panel') result.set(binding.combo, binding);
    }
    return [...result.values(), ...videoKeys().flatMap(({ action, combos }) => combos
      .filter(combo => !(result.get(combo)?.command === action && result.get(combo)?.when === 'video'))
      .map(combo => ({ combo, command: action, when: 'video', kind: 'js' })))];
  }
  const scopedBinding = (key, scope) => bindings().find(binding => binding.combo === key && binding.when === scope)
    || match(raw(), key, scope) || bindings().find(binding => binding.combo === key && !binding.when);
  const parts = key => key.split('/').map(part => `<kbd>${escape(keyLabel(part))}</kbd>`).join('');
  const button = (type, value, label, symbol, scope = '') => `<button type="button" class="key-icon" data-${type}="${escape(value)}" data-key-scope="${escape(scope)}" title="${escape(label)}" aria-label="${escape(label)}">${symbol}</button>`;
  const badge = binding => {
    const key = keyLabel(binding.combo), label = title(binding);
    return `<span class="key-badge"><button type="button" class="key-chord" data-edit-key="${escape(binding.combo)}" data-key-scope="${escape(binding.when || '')}" aria-label="Edit ${escape(key)} for ${escape(label)}">${parts(binding.combo)}</button>
      ${button('remove-key', binding.combo, `Disable ${key} for ${label}`, '×', binding.when)}
      ${binding.bshrc ? button('reset-key', binding.combo, `Restore inherited ${key}`, '↶') : ''}</span>`;
  };
  function otherRow(binding, showPath = false) {
    const key = keyLabel(binding.combo), label = title(binding);
    return `<div class="key-row"><span>${escape(label)}${showPath ? `<small>${escape(binding.filename || 'Bundled')} · ${scopes[binding.when || '']}</small>` : ''}</span>
      <div class="key-row-actions">
        <button type="button" class="key-chord" data-edit-key="${escape(binding.combo)}" data-key-scope="${escape(binding.when || '')}" aria-label="Edit ${escape(key)}">${parts(binding.combo)}</button>
        ${binding.bshrc ? button('reset-key', binding.combo, `Restore inherited ${key}`, '↶') : ''}
        ${binding.filename && (!mobile || binding.bshrc) && showPath ? `<button type="button" data-source="${escape(binding.filename)}">Open source</button>` : ''}
        ${binding.kind === 'exec' && !mobile && showPath ? `<button type="button" data-exec-help="${escape(binding.combo)}">--help</button>` : ''}
      </div></div>`;
  }
  function render() {
    const list = bindings(), byCommand = new Map();
    for (const binding of list) {
      if (binding.kind === 'disabled') continue;
      if (!byCommand.has(binding.command)) byCommand.set(binding.command, []);
      byCommand.get(binding.command).push(binding);
    }
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const searchable = (name, id, keys) => {
      const value = [name, id, ...keys.flatMap(binding => [binding.combo, keyLabel(binding.combo), scopes[binding.when || '']])].join(' ').toLowerCase();
      return words.every(word => value.includes(word));
    };
    const rows = actions.flatMap(({ id, name }) => {
      const keys = byCommand.get(id) || [];
      if ((assigned && !keys.length) || !searchable(name, id, keys)) return [];
      return `<div class="key-row" data-key-command="${escape(id)}">
        <span>${escape(name)}${keys.some(binding => binding.when) ? `<small>${escape([...new Set(keys.map(binding => scopes[binding.when || '']))].join(' · '))}</small>` : ''}</span>
        <div class="key-row-actions">${keys.map(badge).join('')}${button('add-key', id, `Add hotkey for ${name}`, '+')}</div>
      </div>`;
    });
    const other = list.filter(binding => (binding.kind === 'disabled' || !names.has(binding.command))
      && (!assigned || binding.kind !== 'disabled') && searchable(title(binding), binding.command, [binding]));
    if (other.length) rows.push('<h4>Other shortcuts</h4>', ...other.map(binding => otherRow(binding)));
    $('.key-results').innerHTML = rows.join('') || '<p>No matching commands.</p>';
    $('[data-prefixes]').textContent = [
      ...(active().config.keys?.directories || []), ...(active().config.keys?.warnings || []),
    ].join('\n');
    if (advanced.open) renderAdvanced();
  }
  function renderAdvanced() {
    try {
      const scope = directory.split('/').filter(Boolean);
      const rows = filter(bindings().filter(binding => scope.every(part => binding.combo.split('/').includes(part))), query.value);
      $('.key-advanced-results').innerHTML = rows.map(binding => otherRow(binding, true)).join('') || '<p>No matching shortcuts.</p>';
      error.textContent = '';
    } catch (failure) { error.textContent = failure.message; }
  }
  function updateEdit() {
    const prior = scopedBinding(combo, when.value);
    capture.value = keyLabel(combo);
    $('[data-bind]').disabled = !combo || !command.value;
    $('[data-disable]').disabled = !combo || prior?.kind === 'disabled';
    $('[data-reset]').disabled = !current(combo)?.bshrc;
    $('.key-conflict').textContent = prior?.kind === 'disabled' ? `${keyLabel(combo)} is disabled.` : prior && prior.command !== command.value
      ? `${keyLabel(combo)} is assigned to ${title(prior)}. Saving replaces that binding.` : '';
  }
  function start(trigger, key = '', action = '', scope) {
    origin = trigger;
    combo = key;
    inspecting = !key && !action;
    const prior = scopedBinding(key, scope || '');
    const chosen = action || prior?.command;
    command.value = names.has(chosen) ? chosen : '';
    when.value = scope ?? (commands.get(chosen)?.when || prior?.when || '');
    edit.hidden = false;
    status.textContent = '';
    updateEdit();
    capture.focus();
  }
  function finish() {
    edit.hidden = true;
    (origin?.isConnected ? origin : search).focus();
  }
  async function persist(action, key, scope = when.value) {
    if (!key || busy) return;
    busy = true;
    edit.disabled = true;
    try {
      await call('keys:save', active().id, key, action, command.value, current(key) || null, scope);
      await refresh();
      render();
      if (!edit.hidden) finish();
      else search.focus();
      status.textContent = `${keyLabel(key)} ${({ bind: 'saved', disable: 'disabled', reset: 'restored' })[action]}.`;
    } catch (failure) {
      status.textContent = failure.message;
      if (!edit.hidden) $('.key-conflict').textContent = failure.message;
    } finally { busy = false; edit.disabled = false; }
  }
  function showOutput(result) {
    output.hidden = false;
    output.textContent = (result.stdout || '') + (result.stderr || '') + (result.code ? `\nExit ${result.code}` : '');
  }
  search.oninput = () => { advanced.open = false; render(); };
  query.oninput = () => { output.hidden = true; renderAdvanced(); };
  for (const input of [search, query]) input.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
  advanced.ontoggle = () => { if (advanced.open) renderAdvanced(); };
  command.onchange = () => {
    if (commands.get(command.value)?.when) when.value = commands.get(command.value).when;
    updateEdit();
  };
  when.onchange = updateEdit;
  capture.onkeydown = event => {
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'Escape') return finish();
    const key = fromEvent(event);
    if (!key || event.isComposing) return;
    combo = key;
    if (inspecting) {
      const prior = scopedBinding(key, when.value);
      command.value = names.has(prior?.command) ? prior.command : '';
      when.value = prior?.when || '';
    }
    updateEdit();
  };
  $('[data-record]').onclick = event => start(event.currentTarget);
  $('[data-assigned]').onclick = event => {
    assigned = !assigned;
    advanced.open = false;
    event.currentTarget.setAttribute('aria-pressed', String(assigned));
    render();
  };
  $('[data-cancel-edit]').onclick = finish;
  for (const action of ['bind', 'disable', 'reset']) $("[data-" + action + "]").onclick = () => persist(action, combo);
  $('[data-reload]').onclick = async () => {
    try { await call('config:reload'); await refresh(); render(); updateEdit(); status.textContent = 'Hotkeys reloaded.'; }
    catch (failure) { error.textContent = failure.message; }
  };
  if (!mobile) $('[data-shell]').onclick = async () => {
    try {
      const result = await call('keys:shell', active().id, query.value, directory);
      if (result.directory !== undefined) {
        directory = result.directory;
        $('[data-namespace]').textContent = '/' + directory;
        renderAdvanced();
      }
      showOutput(result);
    } catch (failure) { error.textContent = failure.message; }
  };
  root.onclick = async event => {
    const control = event.target.closest('button');
    if (!control) return;
    const { addKey, editKey, keyScope, removeKey, resetKey, source, execHelp } = control.dataset;
    if (addKey || editKey) start(control, editKey, addKey, editKey ? keyScope : undefined);
    else if (removeKey || resetKey) await persist(removeKey ? 'disable' : 'reset', removeKey || resetKey, keyScope || '');
    else if (source) {
      root.closest('dialog').close();
      try { await openFile(source, await newTab()); } catch (failure) { notice(failure.message); }
    } else if (execHelp) {
      try { showOutput(await call('keys:run', active().id, execHelp, '', true)); }
      catch (failure) { error.textContent = failure.message; }
    }
  };
  render();
  return entry => entry ? start(search, entry.combo, entry.action, entry.when) : search.focus();
}
