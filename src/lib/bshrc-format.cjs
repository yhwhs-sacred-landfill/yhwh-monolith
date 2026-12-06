const { canonical } = require('./key-names.cjs');

const bindingScopes = ['files', 'editor', 'terminal', 'video'];
const directive = new RegExp(String.raw`^\s*#\s*yhwh-key\s+(\S+)\s+([a-z0-9][a-z0-9-]*)(?:\s+(${bindingScopes.join('|')}))?\s*$`);
const commandSource = (command, when = '') => `// command: ${command}\n${when ? `// when: ${when}\n` : ''}export default api => api.run('${command}');\n`;

function readDirective(line) {
  const parts = directive.exec(line);
  if (!parts) return null;
  try { return [canonical(parts[1].replaceAll('+', '/')), parts[2], parts[3] || '']; }
  catch { return null; }
}

function parseBindings(text, filename) {
  const bindings = new Map();
  for (const line of text.split(/\r?\n/)) {
    const fields = readDirective(line);
    if (!fields) continue;
    const [combo, command, when] = fields;
    const disabled = command === 'off';
    bindings.set(combo, { combo, filename, kind: disabled ? 'disabled' : 'js',
      source: disabled ? '' : commandSource(command, when), command: disabled ? '' : command, when,
      prefix: filename.replace(/[/\\][^/\\]+$/, '') || '/', bshrc: true });
  }
  return [...bindings.values()];
}

function updateBinding(text, value, action, command, when = '') {
  const combo = canonical(value);
  if (!['bind', 'disable', 'reset'].includes(action) ||
      (action === 'bind' && (!/^[a-z0-9][a-z0-9-]*$/.test(command) || command === 'off')) ||
      (when !== '' && !bindingScopes.includes(when))) throw new Error('Invalid binding action.');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  let output = text.split(/(?<=\n)/).filter(line => readDirective(line)?.[0] !== combo).join('');
  if (action === 'reset') return output;
  if (output && !output.endsWith('\n')) output += newline;
  const binding = [action === 'disable' ? 'off' : command, when].filter(Boolean).join(' ');
  return output + `# yhwh-key ${combo} ${binding}${newline}`;
}

module.exports = { bindingScopes, commandSource, parseBindings, updateBinding };
