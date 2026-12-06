const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { root } = require('../../lib/paths.cjs');
const { avatarRole, avatarRoles, avatarLimit, avatarMime, decodeAvatar } = require('../../lib/avatar-format.mjs');
const { userDirectory } = require('./config.cjs');

const defaultPath = role => path.join(root, 'include', `${avatarRole(role)}.jpg`);
const customPath = role => path.join(userDirectory(), 'etc', 'avatars', avatarRole(role));

async function readAvatar(filename) {
  const handle = await fs.open(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Choose a regular image file.');
    if (stat.size > avatarLimit) throw new Error('Choose a profile picture of up to 1 MiB.');
    const bytes = await handle.readFile();
    return { bytes, mime: avatarMime(bytes) };
  } finally {
    await handle.close();
  }
}

async function picturePath(role) {
  const custom = customPath(role);
  try {
    await fs.access(custom, constants.R_OK);
    return custom;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return defaultPath(role);
  }
}

async function pictures() {
  const entries = await Promise.all(avatarRoles.map(async role => {
    try {
      const { bytes, mime } = await readAvatar(customPath(role));
      return [role, `data:${mime};base64,${bytes.toString('base64')}`];
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(`YHWH ${role} profile picture:`, error.message);
      return [role, null];
    }
  }));
  return Object.fromEntries(entries);
}

async function save(role, bytes) {
  const filename = customPath(role);
  const directory = path.dirname(filename);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${role}-${randomUUID()}`);
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, filename);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return filename;
}

async function setPicture(role, data) {
  return save(role, decodeAvatar(data));
}

async function importPicture(role, filename) {
  avatarRole(role);
  const { bytes } = await readAvatar(filename);
  return save(role, bytes);
}

async function resetPicture(role) {
  await fs.rm(customPath(role), { force: true });
  return defaultPath(role);
}

module.exports = { picturePath, pictures, setPicture, importPicture, resetPicture };
