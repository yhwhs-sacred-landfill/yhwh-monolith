import type { Song } from './levels.cjs';
export function mountSongPicker(host: HTMLElement, playlist: Song[], select: (track: Song) => void,
  options?: { external?: boolean; current?: string }): HTMLElement | undefined;
