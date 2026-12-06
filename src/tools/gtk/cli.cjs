const path = require('node:path');
const { existsSync } = require('node:fs');
const { root, output } = require('../../lib/paths.cjs');
const { launchGUI } = require('../../lib/installation.cjs');

const help = `Sinammon — YHWH's GTK shell for Cinnamon

Usage: sinammon [PATH] [--theme THEME]
       sinammon --check-runtime
       yhwh open sinammon [PATH]

Without a path, open the calling shell's working directory.
The desktop menu opens the configured default directory.
`;

async function main(argv = process.argv.slice(2)) {
  if (['--help', '-h', 'help'].includes(argv[0])) { process.stdout.write(help); return; }
  const runtime = await require('./runtime.cjs').runtime();
  const { cjs, env, version } = runtime;
  if (argv.length === 1 && argv[0] === '--check-runtime') { console.log(version); return; }
  const { userDirectory } = require('../../yhwh-default/app/config.cjs');
  const profile = path.resolve(env.SINAMMON_DATA_DIR || path.join(userDirectory(), 'state-sinammon'));
  const prebuilt = output('sinammon/ui');
  const installed = existsSync(path.join(root, 'var/lib/yhwh/installed.json'));
  const cache = installed || existsSync(prebuilt) ? path.join(profile, 'cache') : output('sinammon');
  let ui = prebuilt;
  if (!existsSync(path.join(prebuilt, 'index.html'))) {
    try { require.resolve('esbuild'); } catch { throw new Error('Build dependencies are missing. Run make deps in the YHWH checkout.'); }
    ui = await require('./build.cjs').build(cache);
  }
  const args = [];
  let positional = false;
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i];
    if (!positional && value === '--') { positional = true; continue; }
    if (!positional && ['--desktop-launch', '--folder-root'].includes(value)) args.push(value);
    else if (!positional && /^--(?:theme|cwd|open|tab)(?:=|$)/.test(value)) {
      if (value.includes('=')) args.push(value);
      else {
        if (argv[i + 1] === undefined) throw new Error(value + ' needs a value.');
        args.push(value + '=' + argv[++i]);
      }
    } else {
      if (!positional && value.startsWith('-')) throw new Error('Unknown option: ' + value);
      if (args.some(arg => arg.startsWith('--open='))) throw new Error('Specify one path per launch.');
      args.push('--open=' + value);
    }
  }
  if (!args.includes('--desktop-launch') && env.YHWH_TAB && !args.some(arg => arg.startsWith('--tab='))) args.push('--tab=' + env.YHWH_TAB);
  const { buildSongExtension } = require('./song-embed.cjs');
  const { levels, songEmbedURL } = require('../../lib/levels.cjs');
  const songs = levels.filter(level => level.song).map(level => songEmbedURL(level.song).href);
  const songExtension = await buildSongExtension(runtime, path.join(cache, 'web-extensions')).catch(error => {
    console.error('Sinammon will open songs in your browser. ' + error.message);
    return '';
  });
  Object.assign(env, { SINAMMON_ROOT: root, SINAMMON_UI: ui, SINAMMON_PROFILE: profile, SINAMMON_NODE: process.execPath,
    SINAMMON_SONG_EXTENSION: songExtension, SINAMMON_SONG_URLS: JSON.stringify(songs),
    YHWH_NODE: process.execPath, YHWH_INTERFACE: 'sinammon' });
  delete env.ELECTRON_RUN_AS_NODE;
  process.exitCode = await launchGUI(cjs, ['-m', path.join(root, 'src/yhwh-sinammon/app/main.js'), ...args], { env });
}

module.exports = { main };
