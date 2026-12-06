export const videoRates: readonly number[];
export const videoActions: Readonly<Record<string, Readonly<{
  label: string;
  combos: readonly string[];
  repeat: boolean;
}>>>;
export function videoActionForKey(event: KeyboardEvent): string | undefined;
export function runVideoAction(video: HTMLVideoElement, id: string, options?: {
  togglePlayback?: (video: HTMLVideoElement) => void;
  toggleFullscreen?: (video: HTMLVideoElement) => void;
  exitFullscreen?: (video: HTMLVideoElement) => void | false;
  close?: (video: HTMLVideoElement) => void | false;
}): string | false;
