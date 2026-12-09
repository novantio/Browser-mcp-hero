import type { HumanInterventionRequest } from '../shared/types';

export interface FocusableWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
  restore(): void;
  show(): void;
  showInactive(): void;
  focus(): void;
  moveTop(): void;
  setAlwaysOnTop(flag: boolean, level?: 'screen-saver' | 'normal'): void;
  flashFrame(flag: boolean): void;
  webContents: { send(channel: string, ...args: unknown[]): void };
}

export function isQuietFlag(args: readonly string[]): boolean {
  return args.some(arg => arg === '--headless' || arg === '--quiet');
}

export function isBackgroundFlag(args: readonly string[]): boolean {
  return args.some(arg => arg === '--background');
}

/**
 * Decides how Hero Browser should present its main window on startup.
 * - 'hidden': --headless or --quiet (never shown)
 * - 'background': --background (MCP auto-launch / agent restart; visible in taskbar for monitoring, never steals focus)
 * - 'foreground': manual user launch
 */
export function launchPresentation(args: readonly string[]): 'hidden' | 'background' | 'foreground' {
  if (isQuietFlag(args)) return 'hidden';
  if (isBackgroundFlag(args)) return 'background';
  return 'foreground';
}

/**
 * A second-instance launch from MCP/background must not yank an existing window to the front.
 * Only a manual launch by the user should restore and focus the window.
 */
export function shouldFocusOnSecondInstance(commandLine: readonly string[]): boolean {
  return !isQuietFlag(commandLine) && !isBackgroundFlag(commandLine);
}

/**
 * Brings the window to the foreground ONLY once per distinct human-intervention request
 * (e.g. CAPTCHA / 2FA), and releases alwaysOnTop right after raising so the user can still
 * Alt+Tab to a 2FA app or password manager without Hero staying pinned above everything.
 */
export function createInterventionHandler(win: FocusableWindow): (req: HumanInterventionRequest | null) => void {
  let activeKey: string | null = null;
  return (req: HumanInterventionRequest | null) => {
    if (win.isDestroyed()) return;
    const nextKey = req ? `${req.taskId}:${req.reason}:${req.message}` : null;
    if (req) {
      if (nextKey !== activeKey) {
        activeKey = nextKey;
        if (win.isMinimized()) win.restore();
        if (!win.isVisible()) win.show();
        win.setAlwaysOnTop(true, 'screen-saver');
        win.focus();
        win.moveTop();
        win.setAlwaysOnTop(false);
        win.flashFrame(true);
      }
    } else if (activeKey !== null) {
      activeKey = null;
      win.setAlwaysOnTop(false);
      win.flashFrame(false);
    }
    win.webContents.send('browser:human-intervention', req);
  };
}
