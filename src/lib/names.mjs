const component = value => typeof value === 'string' && value.trim() &&
  value !== '.' && value !== '..' && !/[\\/:\x00-\x1f\x7f]/.test(value);
const label = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/.test(value);
const shellName = value => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value);
const extensions = { bash: 'sh', python: 'py', javascript: 'js', typescript: 'ts', ruby: 'rb' };

export function planName({ kind, type, name, language = 'bash', agent = 'codex', description }) {
  if (!component(name)) throw new Error('Enter a single file or folder name.');
  if (!label(type)) throw new Error('Enter a type using lowercase letters, numbers, hyphens, or underscores.');
  const directories = [];
  const files = [];
  const addFile = (path, content = '', executable = false) => files.push({ path, content, executable });
  if (kind === 'place') {
    directories.push(name);
    if (type === 'civ') directories.push(...['bin', 'lib', 'etc'].map(part => `${name}/${part}`));
    else if (type !== 'none') addFile(`${name}/.arch`, `${type}\n`);
    return { directories, files, path: name, directory: true };
  }
  if (kind !== 'thing') throw new Error('Choose Place or Thing.');
  if (type === 'skill') {
    if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
      throw new Error('Use up to 64 lowercase letters, digits, and single hyphens for a skill name.');
    if (!['codex', 'claude'].includes(agent)) throw new Error('Choose Codex or Claude Code.');
    const summary = description?.trim() || `Use for tasks covered by ${name}.`;
    if (summary.length > 1024) throw new Error('Keep the description within 1,024 characters.');
    const provider = agent === 'claude' ? '.claude' : '.agents';
    const location = `${provider}/skills/${name}`, path = `${location}/SKILL.md`;
    directories.push(provider, `${provider}/skills`, location);
    addFile(path, `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(summary)}\n---\n\n# ${name}\n\n<!-- Describe the steps the agent should follow. -->\n`);
    return { directories, files, path, directory: false };
  }
  if (type === 'all' && (language !== 'bash' || !shellName(name))) {
    throw new Error('A shell name starts with a letter or underscore and uses letters, numbers, hyphens, or underscores.');
  }
  if ((type === 'lib' || type === 'all') && !label(language)) throw new Error('Enter a language such as bash or python.');
  if (type === 'lib' && language === 'bash' && name === '.sh') {
    throw new Error('Enter a name before the .sh suffix.');
  }
  if (type === 'bin' && name.endsWith('.sh')) throw new Error('Use Lib for a Bash .sh import.');
  let path = name;
  if (type === 'lib' || type === 'all') {
    const extension = Object.hasOwn(extensions, language) ? extensions[language] : language;
    const filename = name.endsWith(`.${extension}`) ? name : `${name}.${extension}`;
    directories.push('lib', `lib/${language}`);
    path = `lib/${language}/${filename}`;
    addFile(path, type === 'all' ? `${name}() {\n    :\n}\n` : '');
    if (type === 'all') {
      directories.push('bin', 'etc');
      const source = `builtin source "\${BASH_SOURCE[0]%/*}/../${path}"\n`;
      addFile(`bin/${name}`, `#!/usr/bin/env bash\n${source}${name} "$@"\n`, true);
      addFile(`etc/${name}`, source);
    }
  } else {
    if (type !== 'plain') {
      directories.push(type);
      path = `${type}/${name}`;
    }
    addFile(path, type === 'bin' ? '#!/usr/bin/env bash\n' : '', type === 'bin');
  }
  return { directories, files, path, directory: false };
}
