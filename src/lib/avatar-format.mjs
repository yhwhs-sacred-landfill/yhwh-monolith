export const avatarRoles = ['user', 'root'];
export const avatarLimit = 1024 * 1024;
export const avatarAccept = 'image/jpeg,image/png,image/gif,image/webp';

export function avatarRole(role) {
  if (!avatarRoles.includes(role)) throw new Error('Choose the user or root profile.');
  return role;
}

function startsWith(bytes, signature, offset = 0) {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

export function avatarMime(bytes) {
  if (bytes.length > avatarLimit) throw new Error('Choose a profile picture of up to 1 MiB.');
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
      startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  throw new Error('Choose a JPEG, PNG, GIF, or WebP profile picture.');
}

export function decodeAvatar(data) {
  if (typeof data !== 'string') throw new Error('Choose an image file.');
  if (data.length > Math.ceil(avatarLimit / 3) * 4 + 32)
    throw new Error('Choose a profile picture of up to 1 MiB.');
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(data);
  if (!match) throw new Error('Choose a JPEG, PNG, GIF, or WebP profile picture.');
  const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
  if (avatarMime(bytes) !== match[1]) throw new Error('The image does not match its format.');
  return bytes;
}
