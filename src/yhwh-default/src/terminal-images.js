import { ImageAddon } from '@xterm/addon-image';

export function loadTerminalImages(terminal) {
  const images = new ImageAddon({
    enableSizeReports: false, sixelSupport: false, iipSupport: false,
    showPlaceholder: false, storageLimit: 16,
  });
  terminal.loadAddon(images);

  // Work around @xterm/addon-image 0.10.0-beta.335 freeing image data on d=i.
  // Codex uses it to remove a placement before displaying the same image at a new position.
  const kitty = images._handlers.get('kitty');
  const storage = kitty._kittyStorage;
  const handleDelete = kitty._handleDelete.bind(kitty);
  kitty._handleDelete = command => {
    const image = command.deleteSelector === 'i' ? storage.getImage(command.id) : undefined;
    const handled = handleDelete(command);
    if (image) storage.storeImage(image.id, image);
    terminal.refresh(0, terminal.rows - 1);
    return handled;
  };
}
