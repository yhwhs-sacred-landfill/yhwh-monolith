const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const { root, output, share } = require('../../lib/paths.cjs');
const ui = output('mobile/ui');

async function build(directory) {
  const keys = await require('../../lib/keys.cjs').scan(path.join(root, 'etc/keys'));
  const menu = path.join(root, 'etc/folder-menu');
  const names = (await fs.readdir(menu, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith('.txt') && !entry.name.startsWith('.')).map(entry => entry.name);
  const actions = await Promise.all(names.map(async name => [name, await fs.readFile(path.join(menu, name), 'utf8')]));
  // The PCRE2 loader imports node:module only when running outside a WebView.
  const result = await esbuild.build({ external: ['node:module'], absWorkingDir: root, define: {
    YHWH_BUILTIN_KEYS: JSON.stringify(keys.map(({ filename, ...binding }) => binding)),
    YHWH_BUILTIN_FOLDER_ACTIONS: JSON.stringify(Object.fromEntries(actions)),
  }, entryPoints: { mobile: 'src/yhwh-mobile/src/entry.js', 'grep-worker': 'src/yhwh-mobile/src/grep-worker.mjs' }, bundle: true, splitting: true,
    format: 'esm', outdir: ui, write: false, sourcemap: true, target: ['chrome110', 'safari16'], metafile: true, loader: { '.md': 'text', '.png': 'file', '.jpg': 'file', '.ttf': 'file' } });
  for (const file of result.outputFiles) {
    const stagedFile = path.join(directory, path.relative(ui, file.path));
    await fs.mkdir(path.dirname(stagedFile), { recursive: true });
    await fs.writeFile(stagedFile, file.contents);
  }
  await require('../viewer-assets.cjs')(directory);
  await require('../web-template.cjs')(directory, 'mobile', { mobile: true });
  await fs.copyFile(share('verses/we-the-nameless.json'), path.join(directory, 'verses.json'));
  await fs.copyFile(path.join(root, 'src/yhwh-default/plugins/hello-world/main.js'), path.join(directory, 'hello-world.js'));
  return result.metafile;
}

async function main() {
  await fs.mkdir(path.dirname(ui), { recursive: true });
  // Capacitor copies this entire tree, including assets that esbuild does not manage.
  const stage = await fs.mkdtemp(path.join(path.dirname(ui), '.ui-'));
  try {
    const metafile = await build(stage);
    await fs.rm(ui, { recursive: true, force: true });
    await fs.rename(stage, ui);
    await fs.writeFile(output('mobile/metafile.json'), JSON.stringify(metafile, null, 2) + '\n');
    console.log('Built Android/iOS shared UI: ' + ui);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
