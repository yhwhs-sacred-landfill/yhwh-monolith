export function mountUnixBasics(parent: HTMLElement, options: {
  practice?: (example: string) => unknown;
  canPractice?: (topic: { vault?: boolean }) => boolean;
  runTerminal?: (example: string) => unknown;
  terminalSettings?: () => unknown;
  report: (error: Error) => unknown;
}): void;
