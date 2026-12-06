const fs = require('node:fs/promises');
const path = require('node:path');

async function createName(directory, request) {
  const { planName } = await import('./names.mjs');
  const plan = planName(request);
  const base = path.resolve(directory);
  const created = [];
  try {
    for (const relative of plan.directories) {
      const target = path.join(base, relative);
      try {
        await fs.mkdir(target);
        created.push(() => fs.rmdir(target));
      } catch (error) {
        if (plan.directory || error.code !== 'EEXIST' || !(await fs.stat(target)).isDirectory()) throw error;
      }
    }
    for (const file of plan.files) {
      const target = path.join(base, file.path);
      const handle = await fs.open(target, 'wx', file.executable ? 0o755 : 0o666);
      created.push(() => fs.unlink(target));
      try { await handle.writeFile(file.content); }
      finally { await handle.close(); }
    }
    return { path: path.join(base, plan.path), directory: plan.directory };
  } catch (error) {
    for (const remove of created.reverse()) await remove().catch(() => {});
    throw error;
  }
}

module.exports = { createName };
