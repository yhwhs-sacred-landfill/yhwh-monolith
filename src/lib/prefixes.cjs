const fs = require('node:fs/promises');
const { realpathSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { root: checkout } = require('./paths.cjs');

function rootBashrc(env) {
  const sources = [
    env.YHWH_ROOT_BASHRC,
    env.ROOT && path.join(env.ROOT, 'etc/bashrc'),
    path.resolve(checkout, '../../../etc/bashrc'),
    path.join(env.HOME || os.homedir(), 'src/root/etc/bashrc'),
  ];
  for (const source of sources.filter(Boolean)) {
    try {
      const filename = realpathSync(source);
      realpathSync(path.resolve(filename, '../../lib/bash/prefix.sh'));
      return filename;
    } catch {}
  }
}

function valid(directory) {
  if (!path.isAbsolute(directory) || /[:\r\n\0]/.test(directory)) {
    throw new Error('Use an absolute directory path without colons or line breaks.');
  }
  return path.normalize(directory).replace(/\/$/, '') || '/';
}

function profile(env) {
  return path.resolve(env.PREFIX_FILE || path.join(env.HOME || os.homedir(), '.config/root/prefixes'));
}

async function listPrefixes(env = process.env) {
  try {
    const text = await fs.readFile(profile(env), 'utf8');
    return [...new Set(text.split('\n').filter(line => line && !line.startsWith('#')).map(valid))];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (env.PREFIXES !== undefined) return [...new Set(env.PREFIXES.split(':').filter(Boolean).map(valid))];
    const startup = rootBashrc(env);
    return [...new Set([
      startup && path.resolve(startup, '../..'),
      env.PREFIX || path.join(env.HOME || os.homedir(), '.global'),
    ].filter(Boolean).map(value => valid(path.resolve(value))))];
  }
}

async function setPrefix(directory, enabled, env = process.env) {
  const target = valid(path.resolve(directory));
  if (enabled) {
    for (const part of ['bin', 'lib', 'etc']) {
      if (!await fs.stat(path.join(target, part)).then(stat => stat.isDirectory(), () => false)) {
        throw new Error('Enable a civilized place with bin, lib, and etc directories.');
      }
    }
  }
  const filename = profile(env);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  let lock;
  try {
    lock = await fs.open(`${filename}.lock`, 'wx', 0o600);
    const existing = await listPrefixes(env);
    const next = enabled ? [...new Set([...existing, target])] : existing.filter(entry => entry !== target);
    const temporary = await fs.mkdtemp(path.join(path.dirname(filename), '.prefixes-'));
    try {
      const contents = await fs.readFile(filename, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      const comments = contents.split('\n').filter(line => line.startsWith('#'));
      const draft = path.join(temporary, 'prefixes');
      await fs.writeFile(draft, [...comments, ...next, ''].join('\n'), { mode: 0o600 });
      await fs.rename(draft, filename);
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
    return next;
  } finally {
    if (lock) {
      await lock.close();
      await fs.unlink(`${filename}.lock`);
    }
  }
}

module.exports = { listPrefixes, setPrefix };
