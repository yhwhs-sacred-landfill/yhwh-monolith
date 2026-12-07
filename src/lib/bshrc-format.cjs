const { canonical } = require('./key-names.cjs');

const bindingScopes = ['files', 'editor', 'terminal', 'video'];
const declaration = new RegExp(String.raw`^\s*(\S+)\s+([a-z0-9][a-z0-9-]*)(?:\s+(${bindingScopes.join('|')}))?\s*$`);
const directive = /^\s*#\s*yhwh-key\s+(.+)$/;
const arrayStart = /^\s*(?:export[ \t]+|declare[ \t]+-a[ \t]+)?yhwh_keys=\(\s*(?:#.*)?$/;
const arrayRow = /^\s*(?:'([^']*)'|"([^"`$\\]*)")\s*(?:#.*)?$/;
const commandSource = (command, when = '') => `// command: ${command}\n${when ? `// when: ${when}\n` : ''}export default api => api.run('${command}');\n`;

function readDeclaration(text) {
  const parts = declaration.exec(text);
  if (!parts) return null;
  try { return [canonical(parts[1].replaceAll('+', '/')), parts[2], parts[3] || '']; }
  catch { return null; }
}

function* bindingLines(text) {
  let inArray = false;
  for (const line of text.split(/(?<=\n)/)) {
    const part = line.trim();
    const comment = directive.exec(part);
    let fields = comment ? readDeclaration(comment[1]) : null;
    if (!comment) {
      if (inArray) {
        if (part.startsWith(')')) inArray = false;
        else {
          const row = arrayRow.exec(part);
          if (row) fields = readDeclaration(row[1] ?? row[2]);
        }
      } else if (arrayStart.test(part)) inArray = true;
    }
    yield [line, fields];
  }
}

function parseBindings(text, filename) {
  const bindings = new Map();
  for (const [, fields] of bindingLines(text)) {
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
  let output = [...bindingLines(text)].filter(([, fields]) => fields?.[0] !== combo).map(([line]) => line).join('');
  if (action === 'reset') return output;
  if (output && !output.endsWith('\n')) output += newline;
  const binding = [action === 'disable' ? 'off' : command, when].filter(Boolean).join(' ');
  return output + `# yhwh-key ${combo} ${binding}${newline}`;
}

module.exports = { bindingScopes, commandSource, parseBindings, updateBinding };
