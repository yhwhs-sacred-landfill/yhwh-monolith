import user from '../../../include/user.jpg';
import root from '../../../include/root.jpg';
import { avatarAccept, avatarLimit, avatarMime, avatarRoles } from '../../lib/avatar-format.mjs';

const defaults = {
  user: new URL(user, import.meta.url).href,
  root: new URL(root, import.meta.url).href,
};
const names = { user: 'User', root: 'Root' };
const avatarSide = 448;

async function readPicture(file) {
  const type = avatarMime(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  const blob = file.slice(0, file.size, type);
  const source = URL.createObjectURL(blob);
  const image = new Image();
  image.src = source;
  try {
    try { await image.decode(); }
    catch { throw new Error('The profile picture could not be opened.'); }
    if (file.size > avatarLimit) {
      const scale = Math.min(1, avatarSide / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', 0.9);
    }
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } finally {
    URL.revokeObjectURL(source);
  }
}

export function createProfiles({ button, call, currentRole, notice }) {
  const image = button.querySelector('img');
  let custom = {}, revision = 0;

  function showImage(element, role) {
    element.onerror = custom[role] ? () => {
      element.onerror = null;
      element.src = defaults[role];
    } : null;
    element.src = custom[role] || defaults[role];
  }

  function render() {
    const role = currentRole();
    showImage(image, role);
    button.dataset.profileRole = role;
    button.title = `${names[role]} profile picture`;
    button.setAttribute('aria-label', `Profiles · ${names[role]} profile picture`);
  }

  async function refresh() {
    const request = ++revision;
    const pictures = await call('avatar:get');
    if (request === revision) {
      custom = pictures;
      render();
    }
  }

  function mount(section) {
    section.innerHTML = '<h3>Profiles</h3>' + avatarRoles.map(role => `
      <div class="setting-row profile-setting" data-profile-role="${role}">
        <img class="profile-picture" alt="">
        <strong>${names[role]}</strong>
        <button type="button" data-pick-picture>Choose picture</button>
        <button type="button" data-reset-picture>Restore default</button>
        <input type="file" accept="${avatarAccept}" hidden>
      </div>`).join('');

    const rows = [...section.querySelectorAll('[data-profile-role]')];
    function updateRows(busy = null) {
      for (const row of rows) {
        const role = row.dataset.profileRole;
        showImage(row.querySelector('img'), role);
        row.querySelector('[data-pick-picture]').disabled = busy === role;
        row.querySelector('[data-reset-picture]').disabled = busy === role || !custom[role];
      }
    }

    async function change(role, operation) {
      updateRows(role);
      try {
        await operation();
        await refresh();
      } catch (error) { notice(error.message); }
      finally { updateRows(); }
    }

    for (const row of rows) {
      const role = row.dataset.profileRole;
      const input = row.querySelector('input');
      row.querySelector('[data-pick-picture]').onclick = () => input.click();
      row.querySelector('[data-reset-picture]').onclick = () => change(role, () => call('avatar:reset', role));
      input.onchange = () => {
        const file = input.files[0];
        input.value = '';
        if (file) void change(role, async () => call('avatar:set', role, await readPicture(file)));
      };
    }
    updateRows();
    refresh().then(() => updateRows()).catch(error => notice(error.message));
  }

  return { render, refresh, mount };
}
