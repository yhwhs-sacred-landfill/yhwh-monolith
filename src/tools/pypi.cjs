#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root, output } = require('../lib/paths.cjs');
const { version } = require('../package.json');
const lockfile = require('../package-lock.json');

const releaseFiles = [
  'bin', 'etc', 'lib', 'share', 'usr/share/man', 'src/lib', 'src/tools', 'src/package.json',
  'src/yhwh-default', 'src/yhwh-three', 'src/yhwh-sinammon', 'src/yhwh-mobile',
  'src/yhwh-obsidian', 'src/company', 'var/declarative', 'mnt/we',
  'mnt/roots/mnt/horeb', 'mnt/sinai/mnt/sinai', 'include/user.jpg', 'include/root.jpg',
];
const shellCompletions = ['lib/bash/completions/yhwh.bash', 'lib/zsh/completions/yhwh.zsh'];

function run(command, args, cwd = root, options = {}) {
  const result = spawnSync(command, args, {
    cwd, stdio: 'inherit', encoding: 'utf8', ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' exited with ' + (result.status ?? result.signal));
  return result.stdout;
}

async function copyFile(directory, filename) {
  const source = path.join(root, filename);
  const physical = await fs.realpath(source);
  if (!physical.startsWith(root + path.sep)) throw new Error('File points outside the checkout: ' + filename);
  const target = path.join(directory, filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  if ((await fs.stat(physical)).isDirectory()) await fs.cp(physical, target, { recursive: true });
  else await fs.copyFile(physical, target);
}

async function prepareNpm(directory, names) {
  const dependencies = Object.fromEntries(names.map(name => [name, lockfile.packages['node_modules/' + name].version]));
  const config = { name: 'yhwh-runtime', version, private: true, dependencies };
  if (names.includes('node-pty')) config.allowScripts = { 'node-pty': true };
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify(config, null, 2) + '\n');
  await fs.copyFile(path.join(root, 'src/package-lock.json'), path.join(directory, 'package-lock.json'));
  run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], directory);
}

async function stagePrefix(directory, prefix, build) {
  const capture = { stdio: ['ignore', 'pipe', 'inherit'] };
  const tracked = run('git', ['ls-files', '-z', '--', ...releaseFiles], root, capture);
  // Local builds can include new app source before it is staged in Git.
  const newSource = run('git', ['ls-files', '-z', '--others', '--exclude-standard', '--',
    ':(glob)etc/keys/**/*.js', ':(glob)src/lib/**/*.cjs', ':(glob)src/yhwh-obsidian/src/**/*.ts',
    'src/yhwh-default/app',
    ':(glob)src/lib/*.mjs', 'src/lib/welcome-background.d.mts', 'src/lib/terminal-settings-view.d.mts', 'src/lib/unix-basics.d.mts', 'src/lib/song-picker.d.mts',
    'src/tools/shaddai.cjs',
    'src/lib/nsh.css', 'src/lib/nsh.d.cts', 'lib/shaddai/shaddai', 'lib/shdi',
    'bin/yhwh-shdi', 'etc/shell/workspace-rc', 'etc/nsh.json',
    'etc/chat/AGENTS.md', 'etc/default/songs.json', 'etc/default/workspace-settings.json',
    'etc/default/unix-basics.json', 'etc/shell/fishrc', 'share/yhwh/assets/songs',
    'usr/share/man'], root, capture);
  const files = new Set([...tracked.split('\0').filter(Boolean), ...newSource.split('\0').filter(Boolean), ...shellCompletions]);
  for (const filename of files) await copyFile(prefix, filename);
  for (const asset of ['default/ui', 'three/renderer.js', 'obsidian/main.js', 'obsidian/styles.css', 'mobile/ui']) {
    const destination = path.join(prefix, 'var/tmp/yhwh', asset);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.cp(path.join(build, asset), destination, { recursive: true });
  }

  const gtk = await require('./gtk/build.cjs').build(path.join(directory, 'gtk'));
  await fs.cp(gtk, path.join(prefix, 'var/tmp/yhwh/sinammon/ui'), { recursive: true });

  const vendor = path.join(directory, 'vendor');
  await prepareNpm(vendor, ['@inquirer/prompts', '@codemirror/language-data', '@codemirror/language',
    '@codemirror/legacy-modes', '@codemirror/commands', '@codemirror/lang-markdown', '@lezer/highlight', 'prettier']);
  run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--bin-links=false'], vendor);
  const modules = path.join(vendor, 'node_modules');
  await fs.rm(path.join(modules, '.package-lock.json'), { force: true });
  await fs.cp(modules, path.join(prefix, 'src/node_modules'), { recursive: true });

  await prepareNpm(path.join(prefix, 'runtime'), ['electron', 'node-pty']);
}

async function main() {
  const [python = 'python3'] = process.argv.slice(2);
  try {
    run(python, ['-c', 'import build, twine']);
  } catch (error) {
    throw new Error('Install build and twine in the selected Python environment.', { cause: error });
  }
  await fs.mkdir(output(), { recursive: true });
  const directory = await fs.mkdtemp(output('.pypi-'));
  const project = path.join(directory, 'project');
  const source = 'src/python/yhwh';
  const artifacts = ['yhwh-' + version + '.tar.gz', 'yhwh-' + version + '-py3-none-any.whl'];
  try {
    for (const file of ['README.md', 'pyproject.toml',
      source + '/__init__.py', source + '/launch.py']) await copyFile(project, file);
    await fs.writeFile(path.join(project, source, '_version.py'), '__version__ = ' + JSON.stringify(version) + '\n');
    const build = path.join(directory, 'build');
    run(process.execPath, ['src/tools/build.cjs', 'three', 'obsidian', 'mobile'], root,
      { env: { ...process.env, YHWH_BUILD_DIR: build } });
    await stagePrefix(directory, path.join(project, source, 'prefix'), build);
    const staging = path.join(directory, 'dist');
    run(python, ['-m', 'build', '--quiet', '--outdir', staging], project);
    run(python, ['-m', 'twine', 'check', ...artifacts], staging);

    const dist = path.join(root, 'dist');
    await fs.mkdir(dist, { recursive: true });
    const release = artifacts.map(name => path.join(dist, name));
    for (const filename of release) await fs.rename(path.join(staging, path.basename(filename)), filename);
    console.log(release.join('\n'));
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

main().catch(error => { console.error('yhwh pypi: ' + error.message); process.exitCode = 1; });
