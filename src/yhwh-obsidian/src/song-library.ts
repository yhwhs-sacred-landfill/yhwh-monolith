import { ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import { modeSongPlaylist, songs, type Song } from '../../lib/levels.cjs';
import { mountSongPicker } from '../../lib/song-picker.mjs';
import { button } from './views';

export const SONGS = 'yhwh-songs';

export class SongLibrary extends ItemView {
  private disposeVideo?: () => void;

  constructor(leaf: WorkspaceLeaf, private level: () => string) { super(leaf); }
  getViewType() { return SONGS; }
  getDisplayText() { return 'YHWH songs'; }
  getIcon() { return 'list-music'; }
  async onOpen() {
    this.registerDomEvent(this.contentEl, 'keydown', event => {
      if (event.key !== 'Escape' || this.contentEl.ownerDocument.fullscreenElement) return;
      event.preventDefault();
      if (this.disposeVideo) this.list()?.focus();
      else this.leaf.detach();
    });
    this.list();
  }
  async onClose() { this.disposeVideo?.(); }

  list() {
    this.disposeVideo?.();
    this.contentEl.empty();
    this.contentEl.createEl('h2', { text: 'YHWH songs' });
    const playlist = modeSongPlaylist(this.level());
    return mountSongPicker(this.contentEl, playlist.length ? playlist : songs, track => this.watch(track), { external: true });
  }

  watch(track: Song) {
    if (track.asset !== 'spread-sheet-music.mp4') return new Notice(`Could not play ${track.label}.`);
    this.disposeVideo?.();
    this.contentEl.empty();
    button(this.contentEl, '← YHWH songs', 'Back to YHWH songs', () => this.list()?.focus()).focus();
    this.contentEl.createEl('h2', { text: track.label });
    // Obsidian installs a single script. Decode the bundled MP4 only when opened.
    const bytes = require('../../../share/yhwh/assets/songs/spread-sheet-music.mp4') as Uint8Array<ArrayBuffer>;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    const video = this.contentEl.createEl('video', { cls: 'yhwh-song-video', attr: { 'aria-label': track.label } });
    video.controls = true;
    video.playsInline = true;
    video.src = url;
    video.onerror = () => new Notice(`Could not play ${track.label}.`);
    video.play().catch(() => {});
    const observer = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) video.pause(); });
    observer.observe(video);
    this.disposeVideo = () => {
      observer.disconnect();
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      this.disposeVideo = undefined;
    };
  }
}
