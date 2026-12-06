const fs = require('node:fs/promises');
const { isUtf8 } = require('node:buffer');
const path = require('node:path');

function missing(error) {
  if (error.code !== 'ENOENT') throw error;
  return null;
}

async function readShellFile(filename) {
  const info = await fs.stat(filename).catch(missing);
  if (!info) return null;
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error(`${filename} must be a regular text file under 1 MiB.`);
  if (process.getuid && ((info.uid !== process.getuid() && info.uid !== 0) || info.mode & 0o022)) {
    throw new Error(`${filename} must be owned by you or root and writable only by its owner.`);
  }
  const bytes = await fs.readFile(filename);
  if (bytes.includes(0) || !isUtf8(bytes)) throw new Error(`${filename} must be a UTF-8 text file.`);
  return bytes.toString('utf8');
}

async function changeShellFile(filename, change, { initial, createParent = false } = {}) {
  // Replace the file the startup symlink points to and preserve the link itself.
  const resolve = async () => await fs.realpath(filename).catch(missing) || filename;
  const target = await resolve();
  if (createParent) await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const lock = `${target}.yhwh-lock`;
  let guard, staging;
  try {
    guard = await fs.open(lock, 'wx', 0o600).catch(error => {
      if (error.code === 'EEXIST') throw new Error(`${filename} is already being updated. Reload it and try again.`);
      throw error;
    });
    const info = await fs.lstat(target).catch(missing);
    if (info && (!info.isFile() || (process.getuid && info.uid !== process.getuid()) || info.mode & 0o022)) {
      throw new Error(`${filename} is managed or shared. Open it in the editor to make changes.`);
    }
    const current = await readShellFile(target);
    const updated = change(current ?? await initial?.(), target, info);
    if (updated === current) return;
    staging = await fs.mkdtemp(path.join(path.dirname(target), '.yhwh-rc-'));
    const draft = path.join(staging, 'startup');
    await fs.writeFile(draft, updated, { mode: 0o600 });
    if (info) {
      await fs.chmod(draft, info.mode & 0o777);
      const after = await fs.lstat(target).catch(missing);
      if (await resolve() !== target || !after || after.ino !== info.ino || after.dev !== info.dev ||
          after.ctimeMs !== info.ctimeMs || await readShellFile(target) !== current) {
        throw new Error(`${filename} changed on disk. Reload it and try again.`);
      }
      await fs.rename(draft, target);
    } else await fs.link(draft, target);
  } finally {
    if (staging) await fs.rm(staging, { recursive: true, force: true });
    if (guard) { await guard.close(); await fs.unlink(lock); }
  }
}

module.exports = { readShellFile, changeShellFile };
