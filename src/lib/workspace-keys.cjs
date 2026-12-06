const { match } = require('./key-names.cjs');
const { commandSource } = require('./bshrc-format.cjs');
const panels = require('../../etc/default/panel-keys.json');

// Portable key modules are ordinary ES modules as well. Exact matching keeps
// custom renderer JavaScript in the renderer and works without evaluating it.
function commandFor(binding, context, { commandsOnly = false } = {}) {
  if (binding?.kind !== 'js' || !binding.command) return;
  const { command, source, when } = binding;
  if ((!source && commandsOnly) || source === commandSource(command, when)) return command;
  const dispatch = /^\/\/ command: ([a-z0-9-]+)\nexport default api => api\.run\(api\.keyContext === 'files' \? '([a-z0-9-]+)' : '\1'\);\n$/.exec(source);
  if (dispatch) return context === 'files' ? dispatch[2] : dispatch[1];
}

const directions = ['left', 'down', 'up', 'right'];
const withinDirection = command => directions.find(direction => command === 'move-' + direction);
const isTabCommand = command => /^(tab-[1-9]|next-tab|previous-tab)$/.test(command);
const isWorkspaceNavigation = command => isTabCommand(command)
  || /^(focus-(left|down|up|right|editor|files|terminal|next|previous)|maximize)$/.test(command);

function bindingFor(config, combo, context, { markdown = false, terminal = true, commandsOnly = false,
  terminalInput = context === 'terminal' } = {}) {
  const binding = match(config.keys?.bindings || [], combo, context);
  const command = commandFor(binding, context, { commandsOnly });
  if (context === 'editor' && markdown && combo === 'ctrl/b' && !binding?.when
      && ['toggle-terminal', 'cycle-terminal'].includes(command)) return;
  if (combo && combo !== 'off') for (const [id, spec] of Object.entries(panels)) {
    if (!terminal && spec.panel === 'terminal') continue;
    const custom = config.values['key_' + id];
    if (!binding?.bshrc && combo === (custom || spec.key) && (custom || !binding)) return { combo, kind: 'panel', command: id.replaceAll('_', '-'), spec };
  }
  const panel = command && panels[command.replaceAll('-', '_')];
  if (panel) return terminal || panel.panel !== 'terminal' ? { ...binding, kind: 'panel', command, spec: panel } : undefined;
  if (terminalInput && (withinDirection(command) || (!binding?.bshrc && !binding?.when
      && ['location', 'back', 'forward', 'view-mode', 'markdown-source'].includes(command)))) return;
  if (context === 'editor' && command === 'markdown-link' && !markdown) return;
  return binding;
}

function effectiveKeys(config, context, options) {
  const combos = new Set((config.keys?.bindings || []).map(binding => binding.combo));
  for (const [id, spec] of Object.entries(panels)) {
    combos.add(config.values['key_' + id] || spec.key);
  }
  combos.delete('off');
  return [...combos].map(combo => bindingFor(config, combo, context, options)).filter(Boolean).map(binding => ({
    ...binding, action: binding.kind === 'panel' ? binding.command : commandFor(binding, context, options),
  }));
}

module.exports = { bindingFor, commandFor, directions, effectiveKeys, isTabCommand, isWorkspaceNavigation, withinDirection };
