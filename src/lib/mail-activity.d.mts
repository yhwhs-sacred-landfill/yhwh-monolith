export function watchMailActivity(
  sample: (activeMs: number, foreground: boolean) => void,
  isForeground: () => boolean,
): { use(): void; sync(): void; pause(): void; stop(): void };
