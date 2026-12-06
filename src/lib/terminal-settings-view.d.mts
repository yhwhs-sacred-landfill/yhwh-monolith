export function mountTerminalSettings(parent: HTMLElement, options: {
  request: (action: string, value?: unknown) => Promise<unknown>;
  openFile: (filename: string) => unknown;
  livePath?: () => Promise<string>;
  unavailable?: string | false;
  openInitial?: () => unknown;
  places?: () => unknown;
  report: (error: Error) => unknown;
}): void;
