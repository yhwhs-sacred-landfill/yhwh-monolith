// The Unix workspace services used by the native terminal renderer.
const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { resolveConfig, configLocations, saveSettings } = require('../yhwh-default/app/config.cjs');
const keys = require('../lib/keys.cjs');
const { effectiveKeys } = require('../lib/workspace-keys.cjs');

async function config(directory, globalOnly) {
  const options = { globalOnly };
  const config = await resolveConfig(directory, options);
  config.keys = await keys.load(config);
  const contexts = {
    files: ['files'], editor: ['editor'], markdown: ['editor', { markdown: true }],
    terminal: ['terminal'], document: ['document'], video: ['video'],
  };
  function portable({ source, spec, inherited, ...binding }) {
    return inherited ? { ...binding, inherited: portable(inherited) } : binding;
  }
  const dispatch = Object.fromEntries(Object.entries(contexts).map(([name, args]) => [name,
    effectiveKeys(config, ...args).map(portable),
  ]));
  return {
    ...config, keys: config.keys.bindings.map(portable), dispatch,
    locations: await configLocations(directory, options), environment: config.environment,
    warnings: [...config.warnings, ...config.keys.warnings],
  };
}

async function main([action, ...args]) {
  if (action === 'config') return config(path.resolve(args[0]), args[1] === '--global');
  if (action === 'settings:save') return (await saveSettings({ [args[1]]: args[2] }, args[0])) ?? null;
  if (action === 'shell:settings') {
    const { terminalSettings, saveTerminalSettings, editStartup, loginShellCommand } = require('../lib/terminal-settings.cjs');
    const [operation, shell] = args;
    const options = shell ? { shell } : undefined;
    const request = JSON.parse(readFileSync(0, 'utf8'));
    if (operation === 'read') return terminalSettings(options);
    if (operation === 'save') return saveTerminalSettings(request, options);
    if (operation === 'edit') return editStartup(request, options);
    if (operation === 'change') return loginShellCommand(request);
  }
  if (action === 'key:canonical') return require('../lib/key-names.cjs').canonical(args[0]);
  if (action === 'editor:keys') return (await import('../lib/terminal-editor.mjs')).editorKeys;
  if (action === 'editor:edit') return (await import('../lib/terminal-editor.mjs')).edit(JSON.parse(readFileSync(0, 'utf8')));
  if (action === 'editor:languages') {
    const editor = await import('../lib/editor-language.mjs');
    return Object.fromEntries(editor.languages.map(item => [editor.languageID(item), item.name]));
  }
  if (action === 'editor:detect') {
    const { ruleFile } = await import('../lib/editor-language.mjs');
    const { detect } = require('../lib/files.cjs');
    const filename = args[0], config = await resolveConfig(path.dirname(filename), { globalOnly: args[1] === '--global' });
    const rules = await Promise.all(config.prefixes.map(prefix => fs.readFile(path.join(prefix, ruleFile), 'utf8').catch(error => {
      if (!['ENOTDIR', 'ENOENT'].includes(error.code)) throw error;
      return '';
    })));
    return detect(filename, Buffer.from(readFileSync(0, 'utf8')), config.values, rules.join('\n'));
  }
  if (action === 'initial') return (await import('../lib/terminal-initial.mjs')).initial(JSON.parse(readFileSync(0, 'utf8')));
  if (action === 'eternal') {
    const { cwd, env, options } = JSON.parse(readFileSync(0, 'utf8'));
    return require('../lib/eternal.cjs').eternalCommand(cwd, env, options);
  }
  if (action === 'key:run') {
    const input = readFileSync(0, 'utf8');
    return keys.program(args[0], [], { cwd: process.cwd(), env: process.env, input });
  }
  throw new Error(`Unknown Shaddai service: ${action}`);
}

main(process.argv.slice(2)).then(result => process.stdout.write(JSON.stringify(result) + '\n'), error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
