const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { root, output } = require('../../lib/paths.cjs');

const interfaceDir = 'src/yhwh-sinammon';
const target = 'safari16';
async function fingerprint() {
  const hash = createHash('sha256');
  async function include(relative) {
    const filename = path.join(root, relative);
    if ((await fs.stat(filename)).isDirectory()) {
      for (const name of (await fs.readdir(filename)).sort()) await include(path.join(relative, name));
    } else {
      const stat = await fs.stat(filename, { bigint: true });
      hash.update(JSON.stringify([relative, String(stat.mtimeNs), String(stat.ctimeNs), String(stat.size)]));
    }
  }
  for (const relative of ['src/tools/gtk/build.cjs', 'src/tools/viewer-assets.cjs', 'src/tools/web-template.cjs', 'src/package-lock.json',
    'src/lib', 'etc/default', 'share/yhwh', 'src/yhwh-default/src', 'include/user.jpg', 'include/root.jpg',
    interfaceDir + '/src']) await include(relative);
  hash.update(require('esbuild').version);
  hash.update(require('pdfjs-dist/package.json').version);
  return hash.digest('hex').slice(0, 24);
}

async function build(cache = output('sinammon')) {
  const directory = path.join(cache, await fingerprint());
  if (await fs.stat(directory).then(stat => stat.isDirectory(), error => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  })) return directory;
  await fs.mkdir(cache, { recursive: true });
  const stage = await fs.mkdtemp(path.join(cache, '.build-'));
  const esbuild = require('esbuild');
  const common = { absWorkingDir: root, bundle: true, target };
  try {
    await esbuild.build({ ...common, entryPoints: ['src/yhwh-default/src/renderer.js'], outdir: stage, splitting: true,
      format: 'esm', sourcemap: true, loader: { '.md': 'text', '.ttf': 'file', '.png': 'file', '.jpg': 'file' } });
    await esbuild.build({ ...common, entryPoints: [interfaceDir + '/src/bridge.js'], format: 'iife',
      globalName: 'SinammonBridge', outfile: path.join(stage, 'bridge.js') });
    await require('../viewer-assets.cjs')(stage);
    await require('../web-template.cjs')(stage, 'renderer');
    // Concurrent launches can race to publish the same complete generation.
    await fs.rename(stage, directory).catch(error => { if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; });
    return directory;
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
module.exports = { build };
if (require.main === module) build().then(ui => console.log('Built Sinammon shared UI: ' + ui)).catch(error => {
  console.error(error.message); process.exitCode = 1;
});
