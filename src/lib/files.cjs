const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify, TextDecoder } = require('node:util');
const exec = promisify(execFile);
const { fileType, mediaViewer } = require('./file-type.cjs');
const { createHash } = require('node:crypto');
const version = (stat, bytes) => `${stat.mtimeMs}:${stat.size}:${createHash('sha256').update(bytes).digest('hex')}`;
const compareNames = new Intl.Collator(undefined, { numeric: true }).compare;

async function list(directory, hidden = false, resolve = filename => filename) {
  const entries = (await fs.readdir(directory, { withFileTypes: true })).filter(item => hidden || !item.name.startsWith('.'));
  async function describe(item) {
    const filename = path.join(directory, item.name);
    try { const stat = await fs.stat(await resolve(filename)); return { name: item.name, path: filename, directory: stat.isDirectory(), symlink: item.isSymbolicLink(), size: stat.size, modified: stat.mtimeMs }; }
    catch { return { name: item.name, path: filename, directory: false, broken: true, size: 0, modified: 0 }; }
  }
  // Keep other tabs' filesystem requests moving during large directory scans.
  const rows = [];
  for (let first = 0; first < entries.length; first += 64) {
    rows.push(...await Promise.all(entries.slice(first, first + 64).map(describe)));
  }
  return rows.sort((a, b) => Number(b.directory) - Number(a.directory) || compareNames(a.name, b.name));
}

async function detect(filename, buffer, config = {}, languageRules = '') {
  let mime = '', type;
  // This is the shared-mime-info database used by Linux desktop file managers.
  // libmagic is the fallback on machines without xdg-mime (including macOS).
  for (const [command, args] of [['xdg-mime', ['query', 'filetype', filename]], ['file', ['--brief', '--mime-type', '--', filename]]]) {
    try {
      const candidate = (await exec(command, args, { timeout: 2000, maxBuffer: 8192 })).stdout.trim();
      if (!candidate) continue;
      const guess = fileType(filename, buffer, config, candidate, languageRules);
      mime = candidate;
      type = guess;
      if (!['text/plain', 'application/octet-stream'].includes(guess.mime) || guess.language !== 'plain') break;
    } catch {}
  }
  return type || fileType(filename, buffer, config, mime, languageRules);
}

async function read(filename, config, languageRules) {
  filename = path.resolve(filename);
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw new Error('Open a regular file.');
  const handle = await fs.open(filename, 'r');
  let prefix;
  try { const buffer = Buffer.alloc(Math.min(stat.size, 8192)); const { bytesRead } = await handle.read(buffer); prefix = buffer.subarray(0, bytesRead); } finally { await handle.close(); }
  const type = await detect(filename, prefix, config, languageRules);
  const result = { path: filename, name: path.basename(filename), size: stat.size, modified: stat.mtimeMs, ...type };
  if (mediaViewer(type.viewer)) return { ...result, kind: type.viewer };
  if (type.external || (type.viewer === 'pdf' && config?.pdf_open === 'external')) return { ...result, kind: 'binary' };
  if (type.viewer === 'pdf' && stat.size <= 64 * 1024 * 1024) return { ...result, kind: 'pdf', bytes: new Uint8Array(await fs.readFile(filename)) };
  if (prefix.includes(0) || stat.size > 16 * 1024 * 1024 || type.viewer === 'pdf') return { ...result, kind: 'binary' };
  try {
    const bytes = await fs.readFile(filename);
    if (bytes.includes(0)) return { ...result, kind: 'binary' };
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ...result, modified: version(stat, bytes), kind: 'text', content, newline: content.includes('\r\n') ? '\r\n' : '\n' };
  } catch (error) { if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') return { ...result, kind: 'binary' }; throw error; }
}

async function save(filename, content, modified, force = false) {
  const stat = await fs.stat(filename).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!force && !stat && modified != null) throw new Error('This file was removed from disk. Use Save as to keep your edits, or explicitly overwrite from the file menu.');
  if (!force && stat && modified != null && (typeof modified === 'number' ? stat.mtimeMs !== modified : version(stat, await fs.readFile(filename)) !== modified)) throw new Error('This file changed on disk. Reload it or explicitly overwrite from the file menu.');
  // Write through the existing file so symbolic links, permissions, and hard
  // links keep their normal Unix meaning. No per-directory metadata is created.
  await fs.writeFile(filename, content, 'utf8');
  return { modified: version(await fs.stat(filename), Buffer.from(content, 'utf8')) };
}

async function create(filename, directory = false) {
  if (directory) await fs.mkdir(filename);
  else await fs.writeFile(filename, '', { flag: 'wx' });
  return path.resolve(filename);
}

async function move(source, destination, { rename = false } = {}) {
  // rename() overwrites on Unix. The GUI and CLI must not silently destroy a
  // different file when a title is edited.
  await fs.lstat(destination).then(() => { throw new Error('A file with that name already exists.'); }, error => { if (error.code !== 'ENOENT') throw error; });
  if (rename && process.platform === 'linux') {
    // GNU mv uses RENAME_NOREPLACE on Linux. -T keeps a concurrently created
    // directory from turning the destination into a move inside that directory.
    const before = await fs.lstat(source, { bigint: true });
    await exec('mv', ['-nT', '--', source, destination]);
    const old = await fs.lstat(source, { bigint: true }).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (old?.dev === before.dev && old?.ino === before.ino) throw new Error('A file with that name already exists.');
    return destination;
  }
  try { await fs.rename(source, destination); }
  catch (error) {
    if (error.code !== 'EXDEV') throw error;
    await fs.cp(source, destination, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
    await fs.rm(source, { recursive: true });
  }
  return destination;
}

module.exports = { list, read, detect, save, create, move };
