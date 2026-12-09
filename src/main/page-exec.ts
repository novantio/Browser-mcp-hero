import { RpcError } from '../shared/rpc-error';

export interface JsDialogRecord {
  type: string;
  message: string;
  timestamp: number;
  /** Hero answered the dialog itself so the page never hangs. */
  autoDismissed: boolean;
  /** What Hero answered: OK ('accepted') or Cancel ('dismissed'). */
  action: 'accepted' | 'dismissed';
}

export type DialogPolicy = 'accept' | 'dismiss';

/**
 * Whether to press OK. alert() only has OK, and beforeunload must be accepted or a
 * navigation the agent asked for would stay stuck. confirm()/prompt() ask the user a
 * question, so they only get OK when the task opted in; anything unknown is cancelled.
 */
export function shouldAcceptDialog(type: string, policy: DialogPolicy): boolean {
  if (type === 'alert' || type === 'beforeunload') return true;
  if (type === 'confirm' || type === 'prompt') return policy === 'accept';
  return false;
}

const recentDialogs = new WeakMap<Electron.WebContents, JsDialogRecord>();

export function recordJsDialog(
  contents: Electron.WebContents,
  info: { type?: string; message?: string; autoDismissed?: boolean; accepted?: boolean }
): void {
  recentDialogs.set(contents, {
    type: String(info.type || 'dialog'),
    message: String(info.message || '').slice(0, 300),
    timestamp: Date.now(),
    autoDismissed: info.autoDismissed !== false,
    action: info.accepted === true ? 'accepted' : 'dismissed',
  });
}

export function getRecentJsDialog(
  contents: Electron.WebContents,
  sinceTimestamp: number
): JsDialogRecord | null {
  const rec = recentDialogs.get(contents);
  if (!rec || rec.timestamp < sinceTimestamp) return null;
  return rec;
}

/**
 * executeJavaScript with a deadline. A page whose main thread is busy (heavy JS,
 * infinite loop, or blocking alert/confirm dialog) would otherwise never settle
 * and keep the MCP bridge busy forever.
 * When a timeout occurs, diagnoses the cause (js_dialog, renderer_crashed, or
 * site_long_task_or_heavy_js) so the AI knows whether the issue is in the site or browser.
 */
export function execWithTimeout(contents: Electron.WebContents, code: string, timeoutMs = 10000): Promise<any> {
  if (contents.isDestroyed() || contents.isCrashed()) {
    return Promise.reject(new RpcError('PAGE_CRASHED', 'Halaman sudah ditutup atau crash [cause: renderer_crashed]. Gunakan browser_reload { force: true }.'));
  }
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const crashed = contents.isDestroyed() || contents.isCrashed();
      const recentDialog = !crashed ? getRecentJsDialog(contents, startedAt - 1000) : null;
      if (!crashed && contents.debugger.isAttached()) {
        // Last resort for a dialog the normal handler missed: cancel it, never confirm it.
        void contents.debugger.sendCommand('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
        void contents.debugger.sendCommand('Runtime.terminateExecution').catch(() => {});
      }
      let cause: 'renderer_crashed' | 'js_dialog' | 'site_long_task_or_heavy_js' = 'site_long_task_or_heavy_js';
      let detail = 'Main thread situs terblokir oleh JavaScript berat, loop panjang, atau operasi canvas/autosave besar (bukan crash aplikasi Hero).';
      if (crashed) {
        cause = 'renderer_crashed';
        detail = 'Proses renderer tab crash (kehabisan memori/GPU).';
      } else if (recentDialog) {
        cause = 'js_dialog';
        detail = `Dialog JavaScript pemblokir (${recentDialog.type}: "${recentDialog.message}") menahan eksekusi halaman dan telah ditutup otomatis.`;
      }
      reject(new RpcError('PAGE_UNRESPONSIVE',
        `Halaman tidak merespons [cause: ${cause}] — ${detail} Baca konten tanpa JavaScript dengan browser_read_text, atau pulihkan tab dengan browser_reload { force: true } (tambahkan clearStorage: true bila autosave membuat halaman macet berulang).`));
    }, timeoutMs);
  });
  return Promise.race([contents.executeJavaScript(code), timeout]).finally(() => clearTimeout(timer));
}
