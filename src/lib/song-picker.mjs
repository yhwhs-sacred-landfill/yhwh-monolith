export function mountSongPicker(host, playlist, select, { external = false, current } = {}) {
  const document = host.ownerDocument;
  const list = document.createElement('ul');
  list.className = 'song-picker';
  list.setAttribute('aria-label', 'Playlist');
  const rows = playlist.map(track => {
    const item = document.createElement('li');
    const link = external && track.song;
    const row = document.createElement(link ? 'a' : 'button');
    row.textContent = track.label;
    if (link) {
      row.href = link;
      row.target = '_blank';
      row.rel = 'noopener noreferrer';
    } else {
      row.type = 'button';
      row.onclick = () => select(track);
    }
    item.append(row);
    list.append(item);
    return row;
  });
  list.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const index = rows.indexOf(event.target);
    const next = { ArrowUp: index - 1, k: index - 1, ArrowDown: index + 1, j: index + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    rows[Math.max(0, Math.min(next, rows.length - 1))]?.focus();
  });
  host.append(list);
  return rows[Math.max(0, playlist.findIndex(track => track.id === current))];
}
