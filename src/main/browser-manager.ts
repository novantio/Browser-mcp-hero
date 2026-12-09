import { RpcError } from '../shared/rpc-error';
import { getElementBoundingBox } from './page-forms';
import { getRecentJsDialog } from './page-exec';
import { buildSampledStrokes, type DrawShapeInput } from './svg-path-sampler';
import { hatchFill } from './draw-fill';
import { markDrawControl } from './draw-controls';
import { filterCookiesByDomains, formatNetscapeCookies } from './cookies-export';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BrowserData } from './browser-data';

export type { ExpectCondition } from './browser-base';
import type { MediaMode } from './media-filter';

/** Public browser runtime used by the app, MCP bridge and data jobs. Each layer lives in its own file:
 * base -> navigation -> page -> automation -> data -> manager. */
export class BrowserManager extends BrowserData {
  /**
   * Lite mode for every profile: pages and their JavaScript still run (comments, threads,
   * search results load) but images, video and audio are not downloaded (fonts still load).
   * The active page is reloaded so the change is visible at once.
   */
  async setMediaMode(mode: MediaMode, options: { reload?: boolean } = {}, signal?: AbortSignal): Promise<{ mode: MediaMode; blockedRequests: number; reloaded: boolean }> {
    this.sessions.media.setMode(mode);
    const tab = this.active();
    const reloaded = options.reload !== false && Boolean(tab.state.url && tab.view);
    // Hard reload: images still in Chromium's memory cache never reach webRequest, so a
    // normal reload would keep showing them.
    if (reloaded) await this.reloadTab({ hard: true }, signal);
    this.emit();
    return { mode, blockedRequests: this.sessions.media.blockedCount(), reloaded };
  }

  async evaluateSafe(script: string, timeoutMs = 30000, signal?: AbortSignal): Promise<unknown> {
    const effectiveTimeoutMs = Math.min(Math.max(Math.round(timeoutMs || 30000), 500), 300000);
    const contents = this.getActiveWebContents();
    if (contents.isDestroyed() || contents.isCrashed()) {
      throw new RpcError('PAGE_CRASHED', 'Halaman tidak dapat mengeksekusi skrip karena telah ditutup atau crash.');
    }
    signal?.throwIfAborted();

    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const terminateExecution = () => {
      if (!contents.isDestroyed() && contents.debugger.isAttached()) {
        // A dialog still open at the deadline is cancelled, never confirmed.
        void contents.debugger.sendCommand('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
        void contents.debugger.sendCommand('Runtime.terminateExecution').catch(() => {});
      }
    };
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        terminateExecution();
        reject(new RpcError('TIMEOUT', `Batas waktu eksekusi skrip habis (${effectiveTimeoutMs}ms). Naikkan parameter timeoutMs hingga 300000ms jika skrip async butuh waktu lebih lama.`));
      }, effectiveTimeoutMs);
      if (signal) {
        onAbort = () => {
          terminateExecution();
          reject(signal.reason instanceof Error ? signal.reason : new RpcError('CANCELLED', 'Eksekusi skrip dibatalkan.'));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
    });

    const executeViaCdp = async (): Promise<unknown> => {
      this.ensureDebuggerAndGuards(contents);
      if (contents.debugger.isAttached()) {
        const evalExpr = async (expression: string) =>
          (await contents.debugger.sendCommand('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: false,
            userGesture: true,
            generatePreview: false,
            replMode: true,
          })) as {
            result?: { type?: string; value?: unknown; subtype?: string; description?: string; objectId?: string };
            exceptionDetails?: {
              text?: string;
              exception?: { type?: string; subtype?: string; className?: string; description?: string; value?: unknown };
              lineNumber?: number;
            };
          };

        let res = await evalExpr(script);
        if (res.exceptionDetails) {
          const descFirst = res.exceptionDetails.exception?.description || res.exceptionDetails.text || '';
          if (descFirst.includes('Illegal return statement')) {
            res = await evalExpr(`(async () => {\n${script}\n})()`);
          }
        }

        if (res.exceptionDetails) {
          const className = res.exceptionDetails.exception?.className || '';
          const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || '';
          if (className === 'SyntaxError' || desc.includes('SyntaxError') || desc.includes('Unexpected token')) {
            throw new RpcError('SCRIPT_SYNTAX_ERROR', 'Sintaks JavaScript tidak valid. Perbaiki skrip sebelum mencoba lagi.');
          }
          throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Eksekusi skrip halaman gagal. Periksa logika skrip dan keadaan halaman.');
        }

        if (res.result) {
          if (res.result.type === 'undefined') return null;
          if (res.result.objectId) {
            const objectId = res.result.objectId;
            try {
              const callRes = (await contents.debugger.sendCommand('Runtime.callFunctionOn', {
                objectId,
                functionDeclaration:
                  res.result.type === 'function'
                    ? 'async function() { const v = await this(); if (v === undefined) return null; if (typeof Element !== "undefined" && v instanceof Element) return { tag: v.tagName.toLowerCase(), id: v.id || undefined, className: typeof v.className === "string" ? v.className : undefined, text: (v.textContent || "").trim().slice(0, 200) }; return v; }'
                    : 'async function() { const v = await this; if (v === undefined) return null; if (typeof Element !== "undefined" && v instanceof Element) return { tag: v.tagName.toLowerCase(), id: v.id || undefined, className: typeof v.className === "string" ? v.className : undefined, text: (v.textContent || "").trim().slice(0, 200) }; return v; }',
                awaitPromise: true,
                returnByValue: true,
                userGesture: true,
              })) as {
                result?: { type?: string; value?: unknown };
                exceptionDetails?: {
                  text?: string;
                  exception?: { className?: string; description?: string };
                };
              };

              if (callRes.exceptionDetails) {
                throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Eksekusi skrip halaman gagal. Periksa logika skrip dan keadaan halaman.');
              }
              if (!callRes.result || callRes.result.type === 'undefined') return null;
              return callRes.result.value !== undefined ? callRes.result.value : null;
            } finally {
              await contents.debugger.sendCommand('Runtime.releaseObject', { objectId }).catch(() => {});
            }
          }
          return res.result.value !== undefined ? res.result.value : null;
        }
      }

      // Fallback: evaluate via contents.executeJavaScript
      return await contents.executeJavaScript(script, true);
    };

    try {
      const result = await Promise.race([executeViaCdp(), timeoutPromise]);
      return result === undefined ? null : result;
    } catch (err) {
      if (err instanceof RpcError) throw err;
      const message = String(err && (err as any).message ? (err as any).message : err);
      if (message.includes('SyntaxError') || message.includes('Unexpected token')) {
        throw new RpcError('SCRIPT_SYNTAX_ERROR', 'Sintaks JavaScript tidak valid. Perbaiki skrip sebelum mencoba lagi.');
      }
      if (message.includes('TIMEOUT') || message.includes('Batas waktu') || message.includes('timed out')) {
        throw new RpcError('TIMEOUT', 'Batas waktu eksekusi skrip habis.');
      }
      throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Eksekusi skrip halaman gagal. Periksa logika skrip dan keadaan halaman.');
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  async addInitScript(options: {
    script: string;
    name?: string;
    urlPattern?: string;
    runOnCurrentPage?: boolean;
    profileId?: string;
  }): Promise<{ ok: true; scriptId: string; name?: string; urlPattern?: string; activeCount: number }> {
    const profileId = options.profileId || this.currentProfileId();
    this.profiles.requireProfile(profileId);
    const scriptId = `init_${randomUUID().slice(0, 12)}`;
    const entry = {
      id: scriptId,
      profileId,
      ...(options.name ? { name: options.name } : {}),
      script: options.script,
      ...(options.urlPattern ? { urlPattern: options.urlPattern } : {}),
      createdAt: Date.now(),
      cdpIdentifiers: new Map<number, string>(),
    };
    this.initScripts.set(scriptId, entry);

    // Ensure at least the profile's active tab view exists so an immediate navigation runs the script.
    const profileTabs = [...this.tabs.values()].filter(t => t.profileId === profileId);
    if (profileTabs.length === 0) {
      const createdTab = this.ensureTabForProfile(profileId);
      profileTabs.push(createdTab);
    }
    const targetTab = this.ensureTabForProfile(profileId);
    if (!targetTab.view) {
      this.createView(targetTab);
    }

    for (const tab of profileTabs) {
      if (tab.view && !tab.view.webContents.isDestroyed()) {
        await this.applyInitScriptsToContents(profileId, tab.view.webContents);
      }
    }

    if (options.runOnCurrentPage && targetTab.view && !targetTab.view.webContents.isDestroyed()) {
      const source = this.buildInitScriptSource(options.script, options.urlPattern);
      await this.withTargetProfile(profileId, () => this.evaluateSafe(source, 15000));
    }

    const activeCount = [...this.initScripts.values()].filter(s => s.profileId === profileId).length;
    return {
      ok: true,
      scriptId,
      ...(entry.name ? { name: entry.name } : {}),
      ...(entry.urlPattern ? { urlPattern: entry.urlPattern } : {}),
      activeCount,
    };
  }

  listInitScripts(profileId?: string): {
    scripts: Array<{ scriptId: string; name?: string; urlPattern?: string; preview: string; createdAt: number }>;
    count: number;
  } {
    const pid = profileId || this.currentProfileId();
    const scripts = [...this.initScripts.values()]
      .filter(s => s.profileId === pid)
      .map(s => ({
        scriptId: s.id,
        ...(s.name ? { name: s.name } : {}),
        ...(s.urlPattern ? { urlPattern: s.urlPattern } : {}),
        preview: s.script.replace(/\s+/g, ' ').trim().slice(0, 160),
        createdAt: s.createdAt,
      }));
    return { scripts, count: scripts.length };
  }

  async removeInitScript(options: {
    scriptId?: string;
    clearAll?: boolean;
    profileId?: string;
  }): Promise<{ ok: true; removed: number; activeCount: number }> {
    const pid = options.profileId || this.currentProfileId();
    if (!options.clearAll && !options.scriptId) {
      throw new RpcError('INVALID_INPUT', 'Berikan scriptId atau clearAll: true untuk menghapus init script.');
    }

    const toRemove = [...this.initScripts.values()].filter(s =>
      s.profileId === pid && (options.clearAll || s.id === options.scriptId)
    );
    if (!options.clearAll && toRemove.length === 0) {
      throw new RpcError('SCRIPT_NOT_FOUND', `Init script "${options.scriptId}" tidak ditemukan pada profil ini.`);
    }

    const profileContents = new Map<number, Electron.WebContents>();
    for (const tab of this.tabs.values()) {
      if (tab.profileId === pid && tab.view && !tab.view.webContents.isDestroyed()) {
        profileContents.set(tab.view.webContents.id, tab.view.webContents);
      }
    }

    for (const entry of toRemove) {
      for (const [contentsId, identifier] of entry.cdpIdentifiers) {
        const wc = profileContents.get(contentsId);
        if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) {
          await wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {});
        }
      }
      this.initScripts.delete(entry.id);
    }

    const activeCount = [...this.initScripts.values()].filter(s => s.profileId === pid).length;
    return { ok: true, removed: toRemove.length, activeCount };
  }

  private resolveBinaryOutputPath(options: {
    filePath?: string;
    fileName?: string;
    fallbackName: string;
    overwrite?: boolean;
  }): { destPath: string; fileName: string } {
    const sanitize = (raw: string) => path.basename(raw).replace(/[^a-zA-Z0-9._-]/g, '_') || 'download.bin';
    if (options.filePath && options.filePath.trim()) {
      let resolved = path.resolve(options.filePath.trim());
      if (existsSync(resolved) && statSync(resolved).isDirectory()) {
        resolved = path.join(resolved, sanitize(options.fileName || options.fallbackName));
      }
      if (existsSync(resolved) && options.overwrite !== true) {
        throw new RpcError('FILE_EXISTS', `File tujuan sudah ada: ${path.basename(resolved)}. Berikan overwrite: true untuk menimpa.`);
      }
      mkdirSync(path.dirname(resolved), { recursive: true });
      return { destPath: resolved, fileName: path.basename(resolved) };
    }

    const dir = this.sessions.getDownloadManager().getDownloadDirectory();
    mkdirSync(dir, { recursive: true });
    const base = sanitize(options.fileName || options.fallbackName);
    let candidate = path.join(dir, base);
    if (existsSync(candidate) && options.overwrite !== true) {
      const ext = path.extname(base);
      const stem = ext ? base.slice(0, -ext.length) : base;
      candidate = path.join(dir, `${stem}-${Date.now()}${ext}`);
    }
    return { destPath: candidate, fileName: path.basename(candidate) };
  }

  private inferExtensionFromMime(mimeType: string): string {
    const m = mimeType.toLowerCase().split(';')[0]!.trim();
    const map: Record<string, string> = {
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'audio/mp4': '.m4a',
      'audio/webm': '.weba',
      'audio/mpeg': '.mp3',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'application/pdf': '.pdf',
      'application/json': '.json',
      'application/zip': '.zip',
      'text/plain': '.txt',
      'text/html': '.html',
      'text/csv': '.csv',
    };
    return map[m] || '.bin';
  }

  async saveBinary(options: {
    url?: string;
    expression?: string;
    requestId?: string;
    filePath?: string;
    fileName?: string;
    headers?: Record<string, string>;
    overwrite?: boolean;
    timeoutMs?: number;
    profileId?: string;
  }, signal?: AbortSignal): Promise<{
    ok: true;
    source: 'url' | 'expression' | 'network';
    filePath: string;
    fileName: string;
    sizeBytes: number;
    mimeType: string;
    sha256: string;
  }> {
    const sources = Number(Boolean(options.url)) + Number(Boolean(options.expression)) + Number(Boolean(options.requestId));
    if (sources !== 1) {
      throw new RpcError('INVALID_INPUT', 'Berikan tepat satu sumber data biner: url, expression, atau requestId.');
    }

    const timeoutMs = Math.min(Math.max(Math.round(options.timeoutMs ?? 60000), 1000), 300000);
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(new RpcError('TIMEOUT', `Batas waktu penyimpanan data biner habis (${timeoutMs}ms).`)), timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;

    try {
      // 1. Network request body source
      if (options.requestId) {
        combinedSignal.throwIfAborted();
        const body = await this.network.getResponseBodyBuffer(options.requestId);
        let urlName = '';
        try { urlName = path.basename(new URL(body.url).pathname); } catch {}
        const fallbackName = urlName && urlName !== '/' ? urlName : `network-${Date.now()}${this.inferExtensionFromMime(body.mimeType)}`;
        const { destPath, fileName } = this.resolveBinaryOutputPath({
          filePath: options.filePath,
          fileName: options.fileName,
          fallbackName,
          overwrite: options.overwrite,
        });
        writeFileSync(destPath, body.buffer);
        const sha256 = createHash('sha256').update(body.buffer).digest('hex');
        return {
          ok: true,
          source: 'network',
          filePath: destPath,
          fileName,
          sizeBytes: body.buffer.length,
          mimeType: body.mimeType,
          sha256,
        };
      }

      // 2. Direct URL source (http/https via profile session.fetch, data: decoded directly, blob: via page stream)
      if (options.url) {
        const rawUrl = options.url.trim();
        if (rawUrl.startsWith('data:')) {
          const commaIdx = rawUrl.indexOf(',');
          if (commaIdx < 0) throw new RpcError('INVALID_INPUT', 'Format data: URL tidak valid.');
          const meta = rawUrl.slice(5, commaIdx);
          const payload = rawUrl.slice(commaIdx + 1);
          const isBase64 = /;base64$/i.test(meta);
          const mimeType = meta.replace(/;base64$/i, '') || 'application/octet-stream';
          const buffer = isBase64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
          const { destPath, fileName } = this.resolveBinaryOutputPath({
            filePath: options.filePath,
            fileName: options.fileName,
            fallbackName: `data-${Date.now()}${this.inferExtensionFromMime(mimeType)}`,
            overwrite: options.overwrite,
          });
          writeFileSync(destPath, buffer);
          const sha256 = createHash('sha256').update(buffer).digest('hex');
          return { ok: true, source: 'url', filePath: destPath, fileName, sizeBytes: buffer.length, mimeType, sha256 };
        }

        if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
          const profileId = options.profileId || this.currentProfileId();
          const browserSession = this.sessions.getSession(profileId);
          const res = await browserSession.fetch(rawUrl, {
            method: 'GET',
            headers: options.headers,
            signal: combinedSignal,
          });
          if (!res.ok) {
            throw new RpcError('DOWNLOAD_FAILED', `Unduhan URL gagal dengan status HTTP ${res.status}.`);
          }
          const mimeType = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0]!.trim();
          const cd = res.headers.get('content-disposition') || '';
          const cdMatch = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i);
          let urlName = '';
          try { urlName = decodeURIComponent(path.basename(new URL(rawUrl).pathname)); } catch {}
          const fallbackName = (cdMatch?.[1] && decodeURIComponent(cdMatch[1].replace(/"/g, '').trim()))
            || (urlName && urlName !== '/' ? urlName : `download-${Date.now()}${this.inferExtensionFromMime(mimeType)}`);
          const { destPath, fileName } = this.resolveBinaryOutputPath({
            filePath: options.filePath,
            fileName: options.fileName,
            fallbackName,
            overwrite: options.overwrite,
          });

          const hash = createHash('sha256');
          let sizeBytes = 0;
          const out = createWriteStream(destPath);
          try {
            if (res.body) {
              const reader = res.body.getReader();
              while (true) {
                combinedSignal.throwIfAborted();
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
                  hash.update(buf);
                  sizeBytes += buf.length;
                  if (!out.write(buf)) {
                    await new Promise<void>((resolve, reject) => {
                      out.once('drain', resolve);
                      out.once('error', reject);
                    });
                  }
                }
              }
            } else {
              const buf = Buffer.from(await res.arrayBuffer());
              hash.update(buf);
              sizeBytes = buf.length;
              out.write(buf);
            }
            await new Promise<void>((resolve, reject) => {
              out.end();
              out.once('finish', resolve);
              out.once('error', reject);
            });
          } catch (err) {
            out.destroy();
            try { unlinkSync(destPath); } catch {}
            throw err;
          }

          return {
            ok: true,
            source: 'url',
            filePath: destPath,
            fileName,
            sizeBytes,
            mimeType,
            sha256: hash.digest('hex'),
          };
        }

        if (!rawUrl.startsWith('blob:')) {
          throw new RpcError('INVALID_INPUT', 'URL harus diawali http://, https://, blob:, atau data:.');
        }
        // Fall through to in-page blob streaming for blob: URLs
      }

      // 3. In-page JS expression (or blob: URL) streamed in 2MB chunks over CDP directly to disk
      const contents = this.getActiveWebContents();
      if (contents.isDestroyed() || contents.isCrashed()) {
        throw new RpcError('PAGE_CRASHED', 'Halaman tidak dapat membaca data biner karena ditutup atau crash.');
      }
      this.ensureDebuggerAndGuards(contents);
      if (!contents.debugger.isAttached()) {
        throw new RpcError('SERVICE_UNAVAILABLE', 'Debugger CDP tidak tersedia untuk membaca data biner.');
      }

      const exprToEval = options.expression
        ? options.expression
        : `fetch(${JSON.stringify(options.url!.trim())}).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })`;

      const evalOnce = async (expression: string) =>
        (await contents.debugger.sendCommand('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: false,
          userGesture: true,
          generatePreview: false,
          replMode: true,
        })) as {
          result?: { type?: string; value?: unknown; objectId?: string };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        };

      let evalRes = await evalOnce(exprToEval);
      if (evalRes.exceptionDetails) {
        const desc = evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || '';
        if (desc.includes('Illegal return statement')) {
          evalRes = await evalOnce(`(async () => {\n${exprToEval}\n})()`);
        }
      }
      if (evalRes.exceptionDetails) {
        throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Ekspresi data biner gagal dieksekusi di halaman.');
      }

      const transferId = `bin_${randomUUID().slice(0, 12)}`;
      let objectId = evalRes.result?.objectId;
      let prepMeta: { size: number; mimeType: string };

      try {
        if (objectId) {
          const prepRes = (await contents.debugger.sendCommand('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: `async function(tid) {
              let v = await this;
              if (typeof v === 'function') v = await v();
              let blob = null;
              if (typeof Blob !== 'undefined' && v instanceof Blob) {
                blob = v;
              } else if (v instanceof ArrayBuffer) {
                blob = new Blob([v], { type: 'application/octet-stream' });
              } else if (ArrayBuffer.isView(v)) {
                blob = new Blob([new Uint8Array(v.buffer, v.byteOffset, v.byteLength)], { type: 'application/octet-stream' });
              } else if (typeof Response !== 'undefined' && v instanceof Response) {
                blob = await v.blob();
              } else if (typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement) {
                blob = await new Promise(resolve => v.toBlob(b => resolve(b), 'image/png'));
              } else if (v && typeof v === 'object' && typeof v.base64 === 'string') {
                const raw = atob(v.base64);
                const arr = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
                blob = new Blob([arr], { type: typeof v.mimeType === 'string' ? v.mimeType : 'application/octet-stream' });
              } else if (typeof v === 'string' && (v.startsWith('blob:') || v.startsWith('data:'))) {
                const r = await fetch(v);
                blob = await r.blob();
              } else if (typeof v === 'string') {
                blob = new Blob([v], { type: 'text/plain;charset=utf-8' });
              }
              if (!blob) throw new Error('UNSUPPORTED_BINARY_TYPE');
              globalThis.__heroBinTransfers = globalThis.__heroBinTransfers || Object.create(null);
              globalThis.__heroBinTransfers[tid] = blob;
              return { size: blob.size, mimeType: blob.type || 'application/octet-stream' };
            }`,
            arguments: [{ value: transferId }],
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
          })) as { result?: { value?: { size: number; mimeType: string } }; exceptionDetails?: unknown };

          if (prepRes.exceptionDetails || !prepRes.result?.value) {
            throw new RpcError('INVALID_INPUT', 'Ekspresi harus mengembalikan Blob, ArrayBuffer, TypedArray, Response, HTMLCanvasElement, atau URL blob:/data:.');
          }
          prepMeta = prepRes.result.value;
        } else if (typeof evalRes.result?.value === 'string') {
          const valStr = evalRes.result.value;
          const prepRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
            expression: `(async () => {
              const s = ${JSON.stringify(valStr)};
              const blob = (s.startsWith('blob:') || s.startsWith('data:'))
                ? await (await fetch(s)).blob()
                : new Blob([s], { type: 'text/plain;charset=utf-8' });
              globalThis.__heroBinTransfers = globalThis.__heroBinTransfers || Object.create(null);
              globalThis.__heroBinTransfers[${JSON.stringify(transferId)}] = blob;
              return { size: blob.size, mimeType: blob.type || 'application/octet-stream' };
            })()`,
            awaitPromise: true,
            returnByValue: true,
          })) as { result?: { value?: { size: number; mimeType: string } }; exceptionDetails?: unknown };
          if (prepRes.exceptionDetails || !prepRes.result?.value) {
            throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Gagal membaca data biner dari nilai ekspresi.');
          }
          prepMeta = prepRes.result.value;
        } else {
          throw new RpcError('INVALID_INPUT', 'Ekspresi tidak menghasilkan data biner yang valid.');
        }

        const mimeType = prepMeta.mimeType || 'application/octet-stream';
        const { destPath, fileName } = this.resolveBinaryOutputPath({
          filePath: options.filePath,
          fileName: options.fileName,
          fallbackName: `binary-${Date.now()}${this.inferExtensionFromMime(mimeType)}`,
          overwrite: options.overwrite,
        });

        const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB native FileReader chunks
        const hash = createHash('sha256');
        let sizeBytes = 0;
        const out = createWriteStream(destPath);

        try {
          for (let offset = 0; offset < prepMeta.size; offset += CHUNK_SIZE) {
            combinedSignal.throwIfAborted();
            const end = Math.min(offset + CHUNK_SIZE, prepMeta.size);
            const chunkRes = (await contents.debugger.sendCommand('Runtime.evaluate', {
              expression: `new Promise((resolve, reject) => {
                const b = globalThis.__heroBinTransfers && globalThis.__heroBinTransfers[${JSON.stringify(transferId)}];
                if (!b) { reject(new Error('Transfer expired')); return; }
                const r = new FileReader();
                r.onload = () => {
                  const s = String(r.result || '');
                  const idx = s.indexOf(',');
                  resolve(idx >= 0 ? s.slice(idx + 1) : '');
                };
                r.onerror = () => reject(r.error || new Error('FileReader failed'));
                r.readAsDataURL(b.slice(${offset}, ${end}));
              })`,
              awaitPromise: true,
              returnByValue: true,
            })) as { result?: { value?: string }; exceptionDetails?: unknown };

            if (chunkRes.exceptionDetails || typeof chunkRes.result?.value !== 'string') {
              throw new RpcError('SCRIPT_EXECUTION_FAILED', 'Gagal membaca potongan data biner dari halaman.');
            }
            const buf = Buffer.from(chunkRes.result.value, 'base64');
            hash.update(buf);
            sizeBytes += buf.length;
            if (!out.write(buf)) {
              await new Promise<void>((resolve, reject) => {
                out.once('drain', resolve);
                out.once('error', reject);
              });
            }
          }
          await new Promise<void>((resolve, reject) => {
            out.end();
            out.once('finish', resolve);
            out.once('error', reject);
          });
        } catch (err) {
          out.destroy();
          try { unlinkSync(destPath); } catch {}
          throw err;
        }

        return {
          ok: true,
          source: options.expression ? 'expression' : 'url',
          filePath: destPath,
          fileName,
          sizeBytes,
          mimeType,
          sha256: hash.digest('hex'),
        };
      } finally {
        if (objectId && !contents.isDestroyed() && contents.debugger.isAttached()) {
          await contents.debugger.sendCommand('Runtime.releaseObject', { objectId }).catch(() => {});
        }
        if (!contents.isDestroyed() && contents.debugger.isAttached()) {
          await contents.debugger.sendCommand('Runtime.evaluate', {
            expression: `try { if (globalThis.__heroBinTransfers) delete globalThis.__heroBinTransfers[${JSON.stringify(transferId)}]; } catch {}`,
            returnByValue: true,
          }).catch(() => {});
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  setVisibility(visible: boolean): void {
    if (visible) {
      // Show unobtrusively without stealing foreground focus or pinning always-on-top;
      // only human-intervention (CAPTCHA/2FA) is allowed to pull the window to the front.
      this.window.setAlwaysOnTop(false);
      if (this.window.isMinimized()) this.window.restore();
      if (!this.window.isVisible()) this.window.showInactive();
      this.layout();
    } else {
      this.window.setAlwaysOnTop(false);
      this.window.hide();
      this.layout();
    }
    this.emit();
  }

  async getCookies(options: { url?: string; name?: string; domain?: string; all?: boolean; profileId?: string } = {}): Promise<{
    cookies: Array<{
      name: string;
      value: string;
      domain?: string;
      hostOnly?: boolean;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      session?: boolean;
      sameSite?: string;
      expirationDate?: number;
    }>;
    count: number;
  }> {
    const profileId = options.profileId || this.currentProfileId();
    const browserSession = this.sessions.getSession(profileId);
    const filter: Electron.CookiesGetFilter = {};
    if (options.url) {
      filter.url = options.url;
    } else if (!options.domain && !options.all) {
      const tab = this.activeTabs.get(profileId) ? this.tabs.get(this.activeTabs.get(profileId)!) : undefined;
      const tabUrl = tab?.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getURL() : tab?.state.url;
      if (tabUrl && tabUrl.startsWith('http')) {
        filter.url = tabUrl;
      }
    }
    if (options.name) filter.name = options.name;
    if (options.domain) filter.domain = options.domain;

    const rawCookies = await browserSession.cookies.get(filter);
    const cookies = rawCookies.map(c => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      ...(c.hostOnly !== undefined ? { hostOnly: c.hostOnly } : {}),
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      ...(c.session !== undefined ? { session: c.session } : {}),
      sameSite: c.sameSite,
      expirationDate: c.expirationDate,
    }));
    return { cookies, count: cookies.length };
  }

  async exportCookies(options: {
    format?: 'netscape' | 'json';
    url?: string;
    domain?: string;
    domains?: string[];
    filePath?: string;
    includeContent?: boolean;
    includeHttpOnlyPrefix?: boolean;
    overwrite?: boolean;
    profileId?: string;
  } = {}): Promise<{
    ok: true;
    format: 'netscape' | 'json';
    count: number;
    filePath?: string;
    content?: string;
  }> {
    const profileId = options.profileId || this.currentProfileId();
    const browserSession = this.sessions.getSession(profileId);
    await browserSession.cookies.flushStore();

    const filter: Electron.CookiesGetFilter = {};
    if (options.url) filter.url = options.url;
    const rawCookies = await browserSession.cookies.get(filter);

    const domainFilters: string[] = [];
    if (options.domain) domainFilters.push(options.domain);
    if (Array.isArray(options.domains)) domainFilters.push(...options.domains);
    const filtered = domainFilters.length > 0
      ? filterCookiesByDomains(rawCookies, domainFilters)
      : rawCookies;

    const mapped = filtered.map(c => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      hostOnly: c.hostOnly,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      session: c.session,
      sameSite: c.sameSite,
      expirationDate: c.expirationDate,
    }));

    const format: 'netscape' | 'json' = options.format === 'json' ? 'json' : 'netscape';
    const serialized = format === 'json'
      ? JSON.stringify(mapped, null, 2) + '\n'
      : formatNetscapeCookies(mapped, { includeHttpOnlyPrefix: options.includeHttpOnlyPrefix === true });

    const shouldWriteFile = Boolean(options.filePath) || options.includeContent !== true;
    let savedPath: string | undefined;
    if (shouldWriteFile) {
      const ext = format === 'json' ? '.json' : '.txt';
      const safeProfile = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const { destPath } = this.resolveBinaryOutputPath({
        filePath: options.filePath,
        fallbackName: `cookies-${safeProfile}-${Date.now()}${ext}`,
        overwrite: options.overwrite !== false,
      });
      writeFileSync(destPath, serialized, { encoding: 'utf8', mode: 0o600 });
      savedPath = destPath;
    }

    return {
      ok: true,
      format,
      count: mapped.length,
      ...(savedPath ? { filePath: savedPath } : {}),
      ...(options.includeContent ? { content: serialized } : {}),
    };
  }

  async setCookie(options: {
    url?: string;
    name: string;
    value: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict';
    expirationDate?: number;
  }): Promise<{ ok: true; name: string; domain?: string }> {
    const contents = this.getActiveWebContents();
    const targetUrl = options.url || contents.getURL();
    if (!targetUrl || !targetUrl.startsWith('http')) {
      throw new RpcError('INVALID_INPUT', 'URL valid (http/https) diperlukan untuk menyetel cookie.');
    }
    const details: Electron.CookiesSetDetails = {
      url: targetUrl,
      name: options.name,
      value: options.value,
      domain: options.domain,
      path: options.path || '/',
      secure: options.secure,
      httpOnly: options.httpOnly,
      sameSite: options.sameSite,
      expirationDate: options.expirationDate,
    };
    try {
      await contents.session.cookies.set(details);
      await contents.session.cookies.flushStore();
      return { ok: true, name: options.name, domain: options.domain };
    } catch (err) {
      throw new RpcError('ACTION_FAILED', `Gagal menyetel cookie "${options.name}": ${(err as any)?.message || String(err)}`);
    }
  }

  async getStorage(options: { type?: 'local' | 'session'; key?: string } = {}): Promise<{
    type: 'local' | 'session';
    entries: Record<string, string>;
    count: number;
  }> {
    const contents = this.getActiveWebContents();
    const storageType = options.type === 'session' ? 'sessionStorage' : 'localStorage';
    const result = (await this.run(contents, `
      (() => {
        try {
          const store = window[${JSON.stringify(storageType)}];
          if (!store) return { entries: {}, count: 0 };
          const keyFilter = ${JSON.stringify(options.key || '')};
          const entries = {};
          if (keyFilter) {
            const val = store.getItem(keyFilter);
            if (val !== null) entries[keyFilter] = val;
          } else {
            for (let i = 0; i < store.length; i++) {
              const k = store.key(i);
              if (k !== null) entries[k] = store.getItem(k) ?? '';
            }
          }
          return { entries, count: Object.keys(entries).length };
        } catch {
          return { entries: {}, count: 0 };
        }
      })()
    `)) as { entries: Record<string, string>; count: number };
    return { type: options.type === 'session' ? 'session' : 'local', entries: result.entries, count: result.count };
  }

  async setStorage(options: {
    type?: 'local' | 'session';
    action?: 'set' | 'remove' | 'clear';
    key?: string;
    value?: string;
  }): Promise<{ ok: true; action: 'set' | 'remove' | 'clear'; type: 'local' | 'session' }> {
    const contents = this.getActiveWebContents();
    const storageType = options.type === 'session' ? 'sessionStorage' : 'localStorage';
    const action = options.action || 'set';
    if (action === 'set' && !options.key) {
      throw new RpcError('INVALID_INPUT', 'Parameter "key" diperlukan untuk aksi set.');
    }
    if (action === 'remove' && !options.key) {
      throw new RpcError('INVALID_INPUT', 'Parameter "key" diperlukan untuk aksi remove.');
    }

    await this.run(contents, `
      (() => {
        const store = window[${JSON.stringify(storageType)}];
        if (!store) throw new Error("Storage tidak tersedia pada halaman ini.");
        const act = ${JSON.stringify(action)};
        const key = ${JSON.stringify(options.key || '')};
        const val = ${JSON.stringify(options.value !== undefined ? options.value : '')};
        if (act === 'set') store.setItem(key, val);
        else if (act === 'remove') store.removeItem(key);
        else if (act === 'clear') store.clear();
      })()
    `).catch(async err => {
      if (action === 'clear' && storageType === 'localStorage' && !contents.isDestroyed()) {
        try {
          const currentUrl = contents.getURL();
          const origin = currentUrl && currentUrl.startsWith('http') ? new URL(currentUrl).origin : undefined;
          await contents.session.clearStorageData({
            ...(origin ? { origin } : {}),
            storages: ['localstorage'],
          });
          return;
        } catch {}
      }
      throw new RpcError('ACTION_FAILED', `Gagal memodifikasi ${storageType}: ${(err as any)?.message || String(err)}`);
    });

    return { ok: true, action, type: options.type === 'session' ? 'session' : 'local' };
  }

  async dragAndDrop(options: {
    from: { elementId?: number; selector?: string; x?: number; y?: number };
    to: { elementId?: number; selector?: string; x?: number; y?: number };
    steps?: number;
  }, signal?: AbortSignal): Promise<{ ok: true; from: { x: number; y: number }; to: { x: number; y: number } }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();

    const resolveCoords = async (point: { elementId?: number; selector?: string; x?: number; y?: number }): Promise<{ x: number; y: number }> => {
      if (point.x !== undefined && point.y !== undefined) {
        return { x: point.x, y: point.y };
      }
      const box = (await this.run(contents, 
        '(' + getElementBoundingBox.toString() + ')(' + JSON.stringify({ elementId: point.elementId, selector: point.selector }) + ')'
      )) as { x: number; y: number; width: number; height: number } | null;
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new RpcError('ELEMENT_NOT_FOUND', `Elemen drag/drop tidak ditemukan atau tidak memiliki dimensi.`);
      }
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    };

    const start = await resolveCoords(options.from);
    const end = await resolveCoords(options.to);
    const steps = Math.min(Math.max(options.steps || 10, 2), 100);

    await this.mouseMove({
      from: start,
      x: end.x,
      y: end.y,
      draw: true,
      button: 'left',
      steps,
      stepDelayMs: 15,
      showCursor: true,
    }, signal);

    return { ok: true, from: start, to: end };
  }

  /**
   * Moves a purely virtual mouse cursor inside the active page (or draws along a path on a <canvas>)
   * without touching or depending on the user's physical OS mouse cursor.
   * Works even when the browser window is unfocused or minimized.
   */
  async mouseMove(options: {
    x?: number;
    y?: number;
    from?: { x: number; y: number };
    path?: Array<{ x: number; y: number }>;
    strokes?: Array<Array<{ x: number; y: number }>>;
    elementId?: number;
    selector?: string;
    relative?: boolean;
    draw?: boolean;
    waitForStable?: boolean;
    button?: 'none' | 'left' | 'middle' | 'right';
    steps?: number;
    stepDelayMs?: number;
    showCursor?: boolean;
  }, signal?: AbortSignal): Promise<{
    ok: true;
    from: { x: number; y: number };
    to: { x: number; y: number };
    points: number;
    steps: number;
    strokes?: number;
    drew: boolean;
    button: 'none' | 'left' | 'middle' | 'right';
    virtual: true;
    layoutStable?: boolean;
    target?: {
      tag: string;
      id?: string;
      role?: string;
      name?: string;
      elementId?: number;
      bounds?: { x: number; y: number; width: number; height: number };
    };
    onCanvas?: boolean;
    canvasChanged?: boolean;
    nonCanvasTargets?: Array<{ tag: string; name?: string; x: number; y: number }>;
    crossedElements?: Array<{
      tag: string;
      id?: string;
      role?: string;
      name?: string;
      elementId?: number;
      x: number;
      y: number;
    }>;
    overlays?: Array<{
      tag: string;
      name?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      closeButton?: { elementId?: number; text?: string; selector?: string };
    }>;
    dialog?: {
      opened: boolean;
      type?: string;
      message?: string;
      autoDismissed?: boolean;
      action?: 'accepted' | 'dismissed';
    };
    warning?: string;
  }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    const startedAt = Date.now();

    const hasXY = options.x !== undefined && options.y !== undefined;
    const hasPartialXY = (options.x !== undefined) !== (options.y !== undefined);
    const hasPath = Array.isArray(options.path) && options.path.length > 0;
    const hasStrokes = Array.isArray(options.strokes) && options.strokes.length > 0 && options.strokes.every(s => Array.isArray(s) && s.length > 0);
    const hasElement = options.elementId !== undefined || Boolean(options.selector);

    if (hasPartialXY || (!hasXY && !hasPath && !hasStrokes && !hasElement)) {
      throw new RpcError('INVALID_INPUT', 'Berikan koordinat (x, y), path, strokes, selector, atau elementId untuk pergerakan mouse virtual.');
    }

    const preSettled = await this.waitForScrollSettle(
      contents,
      { timeoutMs: options.waitForStable ? 2500 : 1200, requireIdleWhenStationary: Boolean(options.waitForStable) },
      signal
    );

    let box: { x: number; y: number; width: number; height: number } | null = null;
    if (hasElement) {
      box = (await this.run(contents,
        '(' + getElementBoundingBox.toString() + ')(' + JSON.stringify({ elementId: options.elementId, selector: options.selector }) + ')'
      )) as { x: number; y: number; width: number; height: number } | null;
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new RpcError('ELEMENT_NOT_FOUND', 'Elemen target untuk mouse virtual tidak ditemukan atau tidak memiliki dimensi.');
      }
    } else if (options.relative === true) {
      // When relative: true is requested without an explicit elementId/selector, automatically
      // anchor relative to the primary <canvas> on the page.
      box = (await this.run(contents,
        '(' + getElementBoundingBox.toString() + ')(' + JSON.stringify({ selector: 'canvas' }) + ')'
      ).catch(() => null)) as { x: number; y: number; width: number; height: number } | null;
    }

    const useRelative = Boolean(box && options.relative !== false);
    const offsetX = useRelative && box ? box.x : 0;
    const offsetY = useRelative && box ? box.y : 0;
    const toViewport = (pt: { x: number; y: number }) => ({
      x: Math.round(pt.x + offsetX),
      y: Math.round(pt.y + offsetY),
    });

    const isDrawing = options.draw !== undefined
      ? Boolean(options.draw)
      : Boolean(hasStrokes || (options.button && options.button !== 'none'));
    const activeButton: 'none' | 'left' | 'middle' | 'right' = isDrawing
      ? (options.button && options.button !== 'none' ? options.button : 'left')
      : 'none';

    const activeTabId = this.currentTabId();
    const prevPos = this.virtualMousePositions.get(activeTabId);
    let strokeWaypointsList: Array<Array<{ x: number; y: number }>> = [];

    if (hasStrokes) {
      strokeWaypointsList = options.strokes!.map(stroke => stroke.map(toViewport));
    } else if (hasPath) {
      const resolvedPath = options.path!.map(toViewport);
      if (options.from) {
        strokeWaypointsList = [[toViewport(options.from), ...resolvedPath]];
      } else if (resolvedPath.length === 1 && prevPos) {
        strokeWaypointsList = [[prevPos, resolvedPath[0]!]];
      } else {
        strokeWaypointsList = [resolvedPath];
      }
    } else if (hasXY) {
      const targetPt = toViewport({ x: options.x!, y: options.y! });
      if (options.from) {
        strokeWaypointsList = [[toViewport(options.from), targetPt]];
      } else if (prevPos && (isDrawing || (options.steps ?? 1) > 1)) {
        strokeWaypointsList = [[prevPos, targetPt]];
      } else {
        strokeWaypointsList = [[prevPos ?? targetPt, targetPt]];
      }
    } else if (box) {
      const centerPt = {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
      };
      if (options.from) {
        strokeWaypointsList = [[toViewport(options.from), centerPt]];
      } else if (prevPos && (isDrawing || (options.steps ?? 1) > 1)) {
        strokeWaypointsList = [[prevPos, centerPt]];
      } else {
        strokeWaypointsList = [[prevPos ?? centerPt, centerPt]];
      }
    }

    const interpolateWaypoints = (waypoints: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> => {
      const defaultSteps = isDrawing || waypoints.length > 2 || options.from ? Math.max(10, waypoints.length - 1) : 1;
      const requestedSteps = Math.min(Math.max(options.steps ?? defaultSteps, 1), 500);
      if (waypoints.length <= 1) {
        const pt = waypoints[0]!;
        return isDrawing ? [pt, { x: pt.x + 1, y: pt.y }] : [pt];
      }
      const numSegments = waypoints.length - 1;
      const segLengths: number[] = [];
      let totalLen = 0;
      for (let s = 0; s < numSegments; s++) {
        const a = waypoints[s]!;
        const b = waypoints[s + 1]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        segLengths.push(len);
        totalLen += len;
      }
      if (totalLen === 0) {
        return numSegments === 1 && requestedSteps === 1 && !isDrawing
          ? [waypoints[0]!]
          : [waypoints[0]!, { x: waypoints[0]!.x + 1, y: waypoints[0]!.y }];
      }
      const effectiveTotalSteps = Math.max(requestedSteps, numSegments);
      const extraSteps = effectiveTotalSteps - numSegments;
      const rawExtra = segLengths.map(len => (len / totalLen) * extraSteps);
      const baseExtra = rawExtra.map(v => Math.floor(v));
      const remainder = extraSteps - baseExtra.reduce((sum, v) => sum + v, 0);
      const indicesByFrac = rawExtra
        .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < remainder && k < indicesByFrac.length; k++) {
        baseExtra[indicesByFrac[k]!.idx]! += 1;
      }
      const segSteps = baseExtra.map(e => 1 + e);

      const result: Array<{ x: number; y: number }> = [waypoints[0]!];
      for (let s = 0; s < numSegments; s++) {
        const a = waypoints[s]!;
        const b = waypoints[s + 1]!;
        const stepsForSeg = segSteps[s]!;
        for (let i = 1; i <= stepsForSeg; i++) {
          result.push({
            x: Math.round(a.x + (b.x - a.x) * (i / stepsForSeg)),
            y: Math.round(a.y + (b.y - a.y) * (i / stepsForSeg)),
          });
        }
      }
      return result;
    };

    const interpolatedStrokes = strokeWaypointsList.map(interpolateWaypoints);
    const stepDelayMs = Math.min(Math.max(options.stepDelayMs ?? (isDrawing ? 8 : 5), 0), 500);
    const showCursor = options.showCursor !== false;

    const firstStroke = interpolatedStrokes[0]!;
    const lastStroke = interpolatedStrokes[interpolatedStrokes.length - 1]!;
    const startPoint = firstStroke[0]!;
    const endPoint = lastStroke[lastStroke.length - 1]!;
    const buttonCode = activeButton === 'right' ? 2 : activeButton === 'middle' ? 1 : 0;
    const buttonsMask = !isDrawing ? 0 : activeButton === 'right' ? 2 : activeButton === 'middle' ? 4 : 1;

    this.ensureDebuggerAndGuards(contents);
    const isBackgroundProfile = this.active().profileId !== this.profiles.activeProfileId;
    const canUseCdp = contents.debugger.isAttached() && !this.window.isMinimized() && this.window.isVisible() && !isBackgroundProfile;
    let cdpConfirmed: boolean | null = (canUseCdp ? null : false) as boolean | null;

    // Collect representative sample points across all strokes to verify whether strokes
    // land on <canvas> or accidentally hit surrounding buttons/popups.
    const samplePoints: Array<{ x: number; y: number }> = [];
    for (const stroke of interpolatedStrokes) {
      if (stroke.length === 0) continue;
      samplePoints.push(stroke[0]!);
      if (stroke.length > 2) samplePoints.push(stroke[Math.floor(stroke.length / 2)]!);
      if (stroke.length > 1) samplePoints.push(stroke[stroke.length - 1]!);
      if (samplePoints.length >= 24) break;
    }

    let strokeBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
    for (const stroke of interpolatedStrokes) {
      for (const pt of stroke) {
        if (!strokeBounds) strokeBounds = { minX: pt.x, minY: pt.y, maxX: pt.x, maxY: pt.y };
        else {
          strokeBounds.minX = Math.min(strokeBounds.minX, pt.x);
          strokeBounds.minY = Math.min(strokeBounds.minY, pt.y);
          strokeBounds.maxX = Math.max(strokeBounds.maxX, pt.x);
          strokeBounds.maxY = Math.max(strokeBounds.maxY, pt.y);
        }
      }
    }

    const preDrawInfo = (await this.run(contents, `
      (() => {
        window.__heroTrustedMouseSeq = window.__heroTrustedMouseSeq || 0;
        if (!window.__heroTrustedMouseHook) {
          window.__heroTrustedMouseHook = true;
          const inc = (e) => { if (e && e.isTrusted) window.__heroTrustedMouseSeq = (window.__heroTrustedMouseSeq || 0) + 1; };
          window.addEventListener('pointerdown', inc, true);
          window.addEventListener('pointermove', inc, true);
          window.addEventListener('pointerup', inc, true);
          window.addEventListener('mousedown', inc, true);
          window.addEventListener('mousemove', inc, true);
          window.addEventListener('mouseup', inc, true);
        }
        window.__heroLastCheckedMouseSeq = window.__heroTrustedMouseSeq;

        // A canvas up to 4 megapixels is compared whole at full resolution. A larger one is
        // compared inside the region (the stroke's bounding box in canvas pixels), also at full
        // resolution up to 4 megapixels. Only without a region is it shrunk to 32x32, which is
        // cheap but can skip a thin or short stroke.
        window.__heroCanvasChecksum = (canvas, region) => {
          if (!(canvas instanceof HTMLCanvasElement) || canvas.width <= 0 || canvas.height <= 0) return null;
          try {
            let sx = 0, sy = 0, sw = canvas.width, sh = canvas.height, tw = 32, th = 32;
            if (canvas.width * canvas.height <= 4000000) {
              // A canvas this size is compared whole at full resolution. It costs a few
              // milliseconds, and it does not depend on where the page maps the pointer.
              tw = canvas.width;
              th = canvas.height;
            } else if (region) {
              const rx = Math.max(0, Math.floor(region.x));
              const ry = Math.max(0, Math.floor(region.y));
              const rw = Math.min(canvas.width - rx, Math.ceil(region.width));
              const rh = Math.min(canvas.height - ry, Math.ceil(region.height));
              if (rw > 0 && rh > 0) {
                sx = rx; sy = ry; sw = rw; sh = rh;
                const k = Math.min(1, Math.sqrt(4000000 / (rw * rh)));
                tw = Math.max(1, Math.round(rw * k));
                th = Math.max(1, Math.round(rh * k));
              }
            }
            const probe = document.createElement('canvas');
            probe.width = tw;
            probe.height = th;
            const pctx = probe.getContext('2d', { willReadFrequently: true });
            if (!pctx) return null;
            pctx.imageSmoothingQuality = 'high';
            pctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, tw, th);
            const data = pctx.getImageData(0, 0, tw, th).data;
            let hash = 2166136261;
            let nonZero = 0;
            for (let i = 0; i < data.length; i++) {
              const v = data[i];
              if (v !== 0) nonZero++;
              hash ^= v;
              hash = Math.imul(hash, 16777619);
            }
            return (hash >>> 0) + ':' + nonZero;
          } catch {
            try { return 'len:' + canvas.toDataURL().length; } catch { return null; }
          }
        };

        window.__heroDescribeEl = (el) => {
          if (!el || !(el instanceof Element)) return null;
          const tag = el.tagName.toLowerCase();
          const id = el.id || undefined;
          const role = el.getAttribute('role') || (tag === 'canvas' ? 'canvas' : tag === 'button' ? 'button' : tag === 'a' ? 'link' : undefined);
          const rawName = el.getAttribute('aria-label') || el.getAttribute('title') || (tag !== 'canvas' ? (el.textContent || '') : '') || '';
          const name = rawName.replace(/\\s+/g, ' ').trim().slice(0, 80) || undefined;
          const hid = el.getAttribute('data-hero-id');
          const elementId = hid ? parseInt(hid, 10) : undefined;
          const r = el.getBoundingClientRect();
          const bounds = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
          return { tag, id, role, name, elementId, bounds };
        };

        window.__heroMouseStep = (x, y, dx, dy, phase, buttonCode, buttonsMask, stepButton, showCursor, targetSelector, targetElementId, forceSkipDom) => {
          const trustedNow = window.__heroTrustedMouseSeq || 0;
          const cdpDelivered = forceSkipDom || (trustedNow > (window.__heroLastCheckedMouseSeq || 0));
          window.__heroLastCheckedMouseSeq = trustedNow;

          let cursor = document.getElementById('__hero_virtual_cursor__');
          if (cursor) cursor.style.display = 'none';

          let targetEl = null;
          if (!cdpDelivered) {
            targetEl = document.elementFromPoint(x, y);
            if (!targetEl) {
              if (targetElementId !== null) {
                targetEl = document.querySelector('[data-hero-id="' + targetElementId + '"]');
              } else if (targetSelector) {
                try { targetEl = document.querySelector(targetSelector); } catch {}
              }
            }
            if (!targetEl && document.body) {
              const all = document.body.querySelectorAll('canvas, button, a, input, [role="button"], div, span');
              for (let i = all.length - 1; i >= 0; i--) {
                const candidate = all[i];
                if (candidate.id === '__hero_virtual_cursor__') continue;
                const st = getComputedStyle(candidate);
                if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') continue;
                const r = candidate.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
                  targetEl = candidate;
                  break;
                }
              }
            }
            if (!targetEl) targetEl = document.body || document.documentElement;
          }

          if (showCursor && document.body) {
            if (!cursor) {
              cursor = document.createElement('div');
              cursor.id = '__hero_virtual_cursor__';
              cursor.setAttribute('data-hero-virtual-cursor', 'true');
              cursor.setAttribute('aria-hidden', 'true');
              cursor.style.cssText = 'position:fixed;left:0;top:0;width:16px;height:16px;margin-left:-8px;margin-top:-8px;border-radius:50%;pointer-events:none !important;z-index:2147483647;transition:background 0.08s ease, opacity 0.25s ease;box-sizing:border-box;';
              document.body.appendChild(cursor);
            }
            cursor.style.display = 'block';
            cursor.style.opacity = '1';
            cursor.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
            cursor.style.border = buttonsMask > 0 ? '2px solid #ef4444' : '2px solid #0ea5e9';
            cursor.style.background = buttonsMask > 0 ? 'rgba(239, 68, 68, 0.35)' : 'rgba(14, 165, 233, 0.2)';
            if (window.__heroCursorFadeTimer) clearTimeout(window.__heroCursorFadeTimer);
            window.__heroCursorFadeTimer = setTimeout(() => {
              const c = document.getElementById('__hero_virtual_cursor__');
              if (c) c.style.opacity = '0';
            }, 1200);
          }

          window.__heroVirtualMouse = { x, y, button: stepButton, buttons: buttonsMask, phase };

          if (!cdpDelivered && targetEl) {
            const rect = targetEl.getBoundingClientRect();
            const offX = x - rect.left;
            const offY = y - rect.top;
            const prevEl = window.__heroLastHoverEl || null;
            const makeMouse = (type, btn, btns) => {
              const ev = new MouseEvent(type, {
                bubbles: true, cancelable: true, view: window,
                clientX: x, clientY: y, screenX: x, screenY: y,
                movementX: dx, movementY: dy, button: btn, buttons: btns,
              });
              try {
                Object.defineProperty(ev, 'offsetX', { value: offX });
                Object.defineProperty(ev, 'offsetY', { value: offY });
              } catch {}
              return ev;
            };
            const makePointer = (type, btn, btns) => {
              if (typeof PointerEvent !== 'function') return null;
              const ev = new PointerEvent(type, {
                bubbles: true, cancelable: true, view: window,
                clientX: x, clientY: y, screenX: x, screenY: y,
                movementX: dx, movementY: dy, button: btn, buttons: btns,
                pointerId: 1, pointerType: 'mouse', isPrimary: true,
                pressure: btns > 0 ? 0.5 : 0,
              });
              try {
                Object.defineProperty(ev, 'offsetX', { value: offX });
                Object.defineProperty(ev, 'offsetY', { value: offY });
              } catch {}
              return ev;
            };

            if (prevEl !== targetEl) {
              const po = makePointer('pointerover', -1, buttonsMask);
              if (po) targetEl.dispatchEvent(po);
              const pe = makePointer('pointerenter', -1, buttonsMask);
              if (pe) targetEl.dispatchEvent(pe);
              targetEl.dispatchEvent(makeMouse('mouseover', 0, buttonsMask));
              targetEl.dispatchEvent(makeMouse('mouseenter', 0, buttonsMask));
              window.__heroLastHoverEl = targetEl;
            }

            if (phase === 'down') {
              const pm = makePointer('pointermove', -1, 0);
              if (pm) targetEl.dispatchEvent(pm);
              targetEl.dispatchEvent(makeMouse('mousemove', 0, 0));
              const pd = makePointer('pointerdown', buttonCode, buttonsMask);
              if (pd) targetEl.dispatchEvent(pd);
              targetEl.dispatchEvent(makeMouse('mousedown', buttonCode, buttonsMask));
            } else if (phase === 'move' || phase === 'drag') {
              const pm = makePointer('pointermove', phase === 'drag' ? buttonCode : -1, buttonsMask);
              if (pm) targetEl.dispatchEvent(pm);
              targetEl.dispatchEvent(makeMouse('mousemove', buttonCode, buttonsMask));
            } else if (phase === 'up') {
              const pu = makePointer('pointerup', buttonCode, 0);
              if (pu) targetEl.dispatchEvent(pu);
              targetEl.dispatchEvent(makeMouse('mouseup', buttonCode, 0));
            }
          }
          return cdpDelivered;
        };

        const cursor = document.getElementById('__hero_virtual_cursor__');
        const prevDisp = cursor ? cursor.style.display : '';
        if (cursor) cursor.style.display = 'none';

        const samples = ${JSON.stringify(samplePoints)};
        let canvasEl = null;
        if (${options.elementId !== undefined ? options.elementId : 'null'} !== null) {
          const byId = document.querySelector('[data-hero-id="${options.elementId ?? ''}"]');
          if (byId instanceof HTMLCanvasElement) canvasEl = byId;
        } else if (${JSON.stringify(options.selector || '')}) {
          try {
            const bySel = document.querySelector(${JSON.stringify(options.selector || '')});
            if (bySel instanceof HTMLCanvasElement) canvasEl = bySel;
          } catch {}
        }

        const nonCanvasTargets = [];
        const seenNonCanvas = new Set();
        const crossedElements = [];
        const seenCrossed = new Set();
        let canvasHits = 0;
        let firstHitEl = null;

        for (const pt of samples) {
          const hit = document.elementFromPoint(pt.x, pt.y);
          if (!firstHitEl && hit) firstHitEl = hit;
          const hitCanvas = hit instanceof HTMLCanvasElement ? hit : (hit && hit.closest ? hit.closest('canvas') : null);
          if (hit) {
            const descTarget = hitCanvas || hit.closest('button, a, input, select, textarea, [role="button"], [onclick]') || hit;
            const d = window.__heroDescribeEl ? window.__heroDescribeEl(descTarget) : null;
            if (d) {
              const cKey = d.tag + ':' + (d.id || '') + ':' + (d.name || '') + ':' + (d.elementId || '');
              if (!seenCrossed.has(cKey) && crossedElements.length < 12) {
                seenCrossed.add(cKey);
                crossedElements.push({
                  tag: d.tag,
                  ...(d.id ? { id: d.id } : {}),
                  ...(d.role ? { role: d.role } : {}),
                  ...(d.name ? { name: d.name } : {}),
                  ...(d.elementId ? { elementId: d.elementId } : {}),
                  x: pt.x,
                  y: pt.y,
                });
              }
            }
          }
          if (hitCanvas instanceof HTMLCanvasElement) {
            canvasHits++;
            if (!canvasEl) canvasEl = hitCanvas;
          } else if (hit) {
            const interactive = hit.closest('button, a, input, select, textarea, [role="button"], [onclick]') || hit;
            const tag = interactive.tagName.toLowerCase();
            const rawName = interactive.getAttribute('aria-label') || interactive.getAttribute('title') || (interactive.textContent || '');
            const name = rawName.replace(/\\s+/g, ' ').trim().slice(0, 60) || undefined;
            const key = tag + ':' + (name || '') + ':' + pt.x + ',' + pt.y;
            if (!seenNonCanvas.has(key) && nonCanvasTargets.length < 5) {
              seenNonCanvas.add(key);
              nonCanvasTargets.push({ tag, ...(name ? { name } : {}), x: pt.x, y: pt.y });
            }
          }
        }

        if (!canvasEl) {
          canvasEl = document.querySelector('canvas');
        }
        window.__heroTrackedCanvas = canvasEl || null;
        // Map the stroke's bounding box (viewport px) to canvas pixels, with a margin for the
        // brush width, so the before/after comparison looks only where the stroke can land.
        const strokeBounds = ${JSON.stringify(strokeBounds)};
        let checksumRegion = null;
        if (canvasEl && strokeBounds) {
          const cr = canvasEl.getBoundingClientRect();
          if (cr.width > 0 && cr.height > 0) {
            const kx = canvasEl.width / cr.width;
            const ky = canvasEl.height / cr.height;
            const pad = 64;
            const x0 = Math.max(0, (strokeBounds.minX - pad - cr.left) * kx);
            const y0 = Math.max(0, (strokeBounds.minY - pad - cr.top) * ky);
            const x1 = Math.min(canvasEl.width, (strokeBounds.maxX + pad - cr.left) * kx);
            const y1 = Math.min(canvasEl.height, (strokeBounds.maxY + pad - cr.top) * ky);
            if (x1 > x0 && y1 > y0) checksumRegion = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
          }
        }
        window.__heroChecksumRegion = checksumRegion;
        const preChecksum = canvasEl ? window.__heroCanvasChecksum(canvasEl, checksumRegion) : null;
        const primaryEl = canvasEl && canvasHits > 0 ? canvasEl : (firstHitEl || canvasEl);
        const targetDesc = window.__heroDescribeEl(primaryEl);

        if (cursor) cursor.style.display = prevDisp;
        return {
          hasCanvasOnPage: Boolean(canvasEl),
          canvasHits,
          sampleCount: samples.length,
          preChecksum,
          targetDesc,
          nonCanvasTargets,
          crossedElements,
        };
      })()
    `).catch(() => null)) as {
      hasCanvasOnPage: boolean;
      canvasHits: number;
      sampleCount: number;
      preChecksum: string | null;
      targetDesc: {
        tag: string;
        id?: string;
        role?: string;
        name?: string;
        elementId?: number;
        bounds?: { x: number; y: number; width: number; height: number };
      } | null;
      nonCanvasTargets: Array<{ tag: string; name?: string; x: number; y: number }>;
      crossedElements: Array<{
        tag: string;
        id?: string;
        role?: string;
        name?: string;
        elementId?: number;
        x: number;
        y: number;
      }>;
    } | null;

    const targetSelectorStr = JSON.stringify(options.selector || '');
    const targetElementIdStr = options.elementId !== undefined ? String(options.elementId) : 'null';

    const syncDomStep = async (phase: 'move' | 'down' | 'drag' | 'up', pt: { x: number; y: number }, prev: { x: number; y: number }) => {
      // Once CDP mouse event delivery is confirmed, intermediate drag/move steps already
      // fire trusted pointermove/mousemove in Chromium directly without extra IPC roundtrips.
      if (cdpConfirmed === true && (phase === 'drag' || phase === 'move')) {
        return;
      }
      const stepButton = phase === 'move' ? 'none' : activeButton;
      const stepButtons = phase === 'move' || phase === 'up' ? 0 : buttonsMask;
      const delivered = await this.run(
        contents,
        `window.__heroMouseStep ? window.__heroMouseStep(${pt.x}, ${pt.y}, ${pt.x - prev.x}, ${pt.y - prev.y}, ${JSON.stringify(phase)}, ${buttonCode}, ${stepButtons}, ${JSON.stringify(stepButton)}, ${showCursor}, ${targetSelectorStr}, ${targetElementIdStr}, ${cdpConfirmed === true}) : false`
      ).catch(() => false);
      if (cdpConfirmed === null) {
        cdpConfirmed = Boolean(delivered);
      }
    };

    let totalPoints = 0;
    let totalSteps = 0;
    let lastCursorPt = prevPos ?? startPoint;

    for (let sIdx = 0; sIdx < interpolatedStrokes.length; sIdx++) {
      const stroke = interpolatedStrokes[sIdx]!;
      const strokeStart = stroke[0]!;
      const strokeEnd = stroke[stroke.length - 1]!;
      totalPoints += stroke.length;
      totalSteps += Math.max(1, stroke.length - 1);

      if (isDrawing) {
        if (canUseCdp) {
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved', x: strokeStart.x, y: strokeStart.y, button: 'none', buttons: 0, pointerType: 'mouse',
          }).catch(() => {});
        }
        if (sIdx > 0) {
          await syncDomStep('move', strokeStart, lastCursorPt);
          // stepDelayMs 0 means "as fast as the browser accepts events": no pause between strokes either.
          if (stepDelayMs > 0) await delay(Math.max(stepDelayMs, 16), undefined, { signal });
        }
        if (canUseCdp) {
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mousePressed', x: strokeStart.x, y: strokeStart.y, button: activeButton, buttons: buttonsMask, clickCount: 1, pointerType: 'mouse',
          }).catch(() => {});
        }
        await syncDomStep('down', strokeStart, sIdx > 0 ? strokeStart : lastCursorPt);

        let prev = strokeStart;
        for (let i = 1; i < stroke.length; i++) {
          signal?.throwIfAborted();
          const cur = stroke[i]!;
          if (cur.x === prev.x && cur.y === prev.y && stroke.length > 2) {
            continue;
          }
          if (canUseCdp) {
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
              type: 'mouseMoved', x: cur.x, y: cur.y, button: activeButton, buttons: buttonsMask, pointerType: 'mouse',
            }).catch(() => {});
          }
          await syncDomStep('drag', cur, prev);
          prev = cur;
          if (stepDelayMs > 0) {
            await delay(stepDelayMs, undefined, { signal });
          } else if (i % 6 === 0) {
            // Chromium merges the mouse moves that arrive within one frame into a single pointermove,
            // so a page that draws a segment per event would turn a curve into a coarse polygon.
            // One short pause every few points keeps the curve while staying far faster than 'fast'.
            await delay(1, undefined, { signal });
          }
        }

        signal?.throwIfAborted();
        if (canUseCdp) {
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseReleased', x: strokeEnd.x, y: strokeEnd.y, button: activeButton, buttons: 0, clickCount: 1, pointerType: 'mouse',
          }).catch(() => {});
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved', x: strokeEnd.x, y: strokeEnd.y, button: 'none', buttons: 0, pointerType: 'mouse',
          }).catch(() => {});
        }
        await syncDomStep('up', strokeEnd, prev);
        lastCursorPt = strokeEnd;

        if (sIdx < interpolatedStrokes.length - 1 && stepDelayMs > 0) {
          await delay(Math.min(Math.max(stepDelayMs * 2, 16), 40), undefined, { signal });
        }
      } else {
        let prev = lastCursorPt;
        for (let i = 0; i < stroke.length; i++) {
          signal?.throwIfAborted();
          const cur = stroke[i]!;
          if (canUseCdp) {
            await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
              type: 'mouseMoved', x: cur.x, y: cur.y, button: 'none', buttons: 0, pointerType: 'mouse',
            }).catch(() => {});
          }
          await syncDomStep('move', cur, prev);
          prev = cur;
          if (stepDelayMs > 0 && i < stroke.length - 1) {
            await delay(stepDelayMs, undefined, { signal });
          }
        }
        if (cdpConfirmed === true && stroke.length > 1) {
          await syncDomStep('up', strokeEnd, prev);
        }
        lastCursorPt = strokeEnd;
      }
    }

    this.virtualMousePositions.set(activeTabId, endPoint);

    let layoutStable: boolean | undefined = options.waitForStable ? preSettled : undefined;
    if (options.waitForStable) {
      layoutStable = await this.waitForScrollSettle(
        contents,
        { timeoutMs: 2000, requireIdleWhenStationary: true },
        signal
      );
    }

    let targetMeta = preDrawInfo?.targetDesc ?? undefined;
    let onCanvas: boolean | undefined;
    let canvasChanged: boolean | undefined;
    let nonCanvasTargets: Array<{ tag: string; name?: string; x: number; y: number }> | undefined;
    let crossedElements: Array<{ tag: string; id?: string; role?: string; name?: string; elementId?: number; x: number; y: number }> | undefined;
    let overlays: Array<{
      tag: string;
      name?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      closeButton?: { elementId?: number; text?: string; selector?: string };
    }> | undefined;
    let warning: string | undefined;

    if (preDrawInfo) {
      if (preDrawInfo.crossedElements && preDrawInfo.crossedElements.length > 0) {
        crossedElements = preDrawInfo.crossedElements;
      }
      const postCheck = (await this.run(contents, `
        (() => {
          const c = window.__heroTrackedCanvas;
          const postChecksum = c && window.__heroCanvasChecksum ? window.__heroCanvasChecksum(c, window.__heroChecksumRegion) : null;
          const cursor = document.getElementById('__hero_virtual_cursor__');
          const prevDisp = cursor ? cursor.style.display : '';
          if (cursor) cursor.style.display = 'none';
          const endEl = document.elementFromPoint(${endPoint.x}, ${endPoint.y});
          const endDesc = endEl && window.__heroDescribeEl ? window.__heroDescribeEl(endEl) : null;
          if (cursor) cursor.style.display = prevDisp;

          const overlays = [];
          try {
            if (document.body) {
              const cands = Array.from(document.body.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal, .popup, [class*="modal"], [class*="popup"]'));
              const seen = new Set();
              for (const ov of cands) {
                if (seen.has(ov)) continue;
                const st = getComputedStyle(ov);
                if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
                const r = ov.getBoundingClientRect();
                if (r.width < 40 || r.height < 30) continue;
                if (ov.querySelector('canvas') && ov.tagName.toLowerCase() !== 'dialog' && ov.getAttribute('role') !== 'dialog') continue;
                if (Array.from(seen).some(p => p.contains(ov) || ov.contains(p))) continue;
                seen.add(ov);
                const heading = ov.querySelector('h1, h2, h3, h4, [class*="title"], [class*="header"]');
                const ovName = (ov.getAttribute('aria-label') || (heading ? heading.textContent : '') || (ov.textContent || '')).replace(/\\s+/g, ' ').trim().slice(0, 80) || undefined;
                let closeBtn = undefined;
                for (const b of Array.from(ov.querySelectorAll('button, [role="button"], a, [onclick], [class*="close"], [aria-label]'))) {
                  const bst = getComputedStyle(b);
                  if (bst.display === 'none' || bst.visibility === 'hidden') continue;
                  const bt = (b.textContent || '').replace(/\\s+/g, ' ').trim();
                  const bl = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
                  const bc = typeof b.className === 'string' ? b.className : '';
                  if (/^(×|✕|✖|x|close|tutup|dismiss|cancel|batal|got it|ok)$/i.test(bt) || /\\b(close|tutup|dismiss|cancel)\\b/i.test(bl) || /\\b(close|dismiss|btn-close|modal-close)\\b/i.test(bc)) {
                    const bhid = b.getAttribute('data-hero-id');
                    const belId = bhid ? parseInt(bhid, 10) : undefined;
                    const bsel = b.id ? ('#' + CSS.escape(b.id)) : (belId ? ('[data-hero-id="' + belId + '"]') : undefined);
                    closeBtn = {
                      ...(belId ? { elementId: belId } : {}),
                      ...((bt || bl) ? { text: (bt || bl).slice(0, 40) } : {}),
                      ...(bsel ? { selector: bsel } : {}),
                    };
                    break;
                  }
                }
                overlays.push({
                  tag: ov.tagName.toLowerCase(),
                  ...(ovName ? { name: ovName } : {}),
                  bounds: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
                  ...(closeBtn ? { closeButton: closeBtn } : {}),
                });
                if (overlays.length >= 4) break;
              }
            }
          } catch {}

          return { postChecksum, endDesc, overlays };
        })()
      `, 1200).catch(() => null)) as {
        postChecksum: string | null;
        endDesc: typeof targetMeta | null;
        overlays: typeof overlays;
      } | null;

      if (!targetMeta && postCheck?.endDesc) {
        targetMeta = postCheck.endDesc;
      }
      if (postCheck?.overlays && postCheck.overlays.length > 0) {
        overlays = postCheck.overlays;
      }

      if (isDrawing) {
        const hitCanvasAny = preDrawInfo.canvasHits > 0;
        const hitAllCanvas = preDrawInfo.sampleCount > 0 && preDrawInfo.canvasHits === preDrawInfo.sampleCount;
        onCanvas = hitAllCanvas;

        if (preDrawInfo.nonCanvasTargets.length > 0) {
          nonCanvasTargets = preDrawInfo.nonCanvasTargets;
        }

        if (preDrawInfo.preChecksum && postCheck?.postChecksum) {
          let postChecksum: string | null = postCheck.postChecksum;
          if (postChecksum === preDrawInfo.preChecksum) {
            // The page may paint the last stroke a frame or two after the mouse is released.
            // Look once more before reporting "no change".
            await delay(150, undefined, { signal });
            const again = await this.run(contents, `
              (() => {
                const c = window.__heroTrackedCanvas;
                return c && window.__heroCanvasChecksum ? window.__heroCanvasChecksum(c, window.__heroChecksumRegion) : null;
              })()
            `, 1200).catch(() => null) as string | null;
            if (again) postChecksum = again;
          }
          canvasChanged = preDrawInfo.preChecksum !== postChecksum;
        } else if (hitCanvasAny) {
          canvasChanged = true;
        } else if (preDrawInfo.hasCanvasOnPage) {
          canvasChanged = false;
        }

        if (nonCanvasTargets && nonCanvasTargets.length > 0) {
          const hitLabels = nonCanvasTargets
            .map(t => `<${t.tag}>${t.name ? ` "${t.name}"` : ''} @ (${t.x},${t.y})`)
            .join(', ');
          warning = hitCanvasAny
            ? `Sebagian titik goresan keluar dari <canvas> dan mengenai elemen lain: ${hitLabels}. Periksa bounds canvas dari browser_observe agar tidak memicu tombol/popup di luar canvas.`
            : `Goresan tidak mengenai <canvas>, melainkan mengenai: ${hitLabels}. Tunggu scroll stabil atau cek ulang koordinat bounds <canvas> melalui browser_observe.`;
        } else if (hitCanvasAny && canvasChanged === false) {
          warning = 'Goresan berada di atas <canvas>, tetapi piksel canvas tidak berubah. Pastikan tool gambar/warna aktif atau tidak ada dialog/overlay yang menghalangi.';
        }
      }
    }

    const recentDialog = getRecentJsDialog(contents, startedAt);

    return {
      ok: true,
      from: startPoint,
      to: endPoint,
      points: totalPoints,
      steps: totalSteps,
      ...(hasStrokes ? { strokes: interpolatedStrokes.length } : {}),
      drew: isDrawing,
      button: activeButton,
      virtual: true,
      ...(layoutStable !== undefined ? { layoutStable } : {}),
      ...(targetMeta ? { target: targetMeta } : {}),
      ...(onCanvas !== undefined ? { onCanvas } : {}),
      ...(canvasChanged !== undefined ? { canvasChanged } : {}),
      ...(nonCanvasTargets ? { nonCanvasTargets } : {}),
      ...(crossedElements ? { crossedElements } : {}),
      ...(overlays ? { overlays } : {}),
      ...(recentDialog ? {
        dialog: {
          opened: true,
          type: recentDialog.type,
          message: recentDialog.message,
          autoDismissed: recentDialog.autoDismissed,
          action: recentDialog.action,
        },
      } : {}),
      ...(warning ? { warning } : {}),
    };
  }

  /**
   * High-level vector/shape drawing tool for <canvas>.
   * Parses SVG `d` path strings (`svgPath`, `svgPaths`) and geometric/Bezier shapes (`shapes`),
   * samples smooth curves adaptively, positions relative to `<canvas>` by default (`relative: true`),
   * and executes all strokes in a single call.
   */
  async drawPath(options: {
    svgPath?: string;
    svgPaths?: string[];
    shapes?: DrawShapeInput[];
    elementId?: number;
    selector?: string;
    relative?: boolean;
    offsetX?: number;
    offsetY?: number;
    scale?: number;
    sampleDistancePx?: number;
    speed?: 'slow' | 'normal' | 'fast' | 'instant';
    tool?: string;
    color?: string;
    lineWidth?: number;
    fill?: boolean;
    fillSpacingPx?: number;
    waitForStable?: boolean;
    showCursor?: boolean;
  }, signal?: AbortSignal) {
    const sampled = buildSampledStrokes(
      {
        svgPath: options.svgPath,
        svgPaths: options.svgPaths,
        shapes: options.shapes,
      },
      {
        sampleDistancePx: options.sampleDistancePx,
        scale: options.scale,
        offsetX: options.offsetX,
        offsetY: options.offsetY,
      }
    );

    if (sampled.length === 0) {
      throw new RpcError('INVALID_INPUT', 'Berikan svgPath, svgPaths, atau shapes yang menghasilkan setidaknya satu titik gambar.');
    }

    // Brush setup comes first so a control that cannot be found fails before anything is drawn.
    const applied: { tool?: string; color?: string; lineWidth?: number } = {};
    if (options.tool) { await this.pressDrawControl('tool', options.tool, signal); applied.tool = options.tool; }
    if (options.color) { await this.pressDrawControl('color', options.color, signal); applied.color = options.color; }
    if (options.lineWidth !== undefined) { await this.setDrawLineWidth(options.lineWidth, signal); applied.lineWidth = options.lineWidth; }

    // The fill goes down first so the outline stays on top of it.
    const fillStrokes = options.fill ? hatchFill(sampled, options.fillSpacingPx ?? 4) : [];
    const strokes = [...fillStrokes, ...sampled];

    const useRelative = options.relative !== false;
    const stepDelayMs = options.speed === 'instant' ? 0 : options.speed === 'slow' ? 16 : options.speed === 'fast' ? 2 : 6;
    const stepsFor = (list: Array<Array<{ x: number; y: number }>>) =>
      Math.min(Math.max(Math.ceil(list.reduce((sum, s) => sum + s.length, 0) / Math.max(list.length, 1)), 4), 250);
    const base = {
      elementId: options.elementId,
      selector: options.selector || (options.elementId === undefined && useRelative ? 'canvas' : undefined),
      relative: useRelative,
      draw: true,
      button: 'left' as const,
      waitForStable: options.waitForStable,
      showCursor: options.showCursor,
    };

    // Hatch lines are many and straight, so they go down without pauses whatever the speed
    // (a 'slow' fill of hundreds of lines would outlast the 70 s MCP request limit). The
    // outline keeps the speed that was asked for.
    const fillRes = fillStrokes.length > 0
      ? await this.mouseMove({ ...base, strokes: fillStrokes, steps: 4, stepDelayMs: 0 }, signal)
      : null;
    const outline = await this.mouseMove({ ...base, strokes: sampled, steps: stepsFor(sampled), stepDelayMs }, signal);
    const anyChecked = fillRes?.canvasChanged !== undefined || outline.canvasChanged !== undefined;
    const res = {
      ...outline,
      from: fillRes?.from ?? outline.from,
      points: (fillRes?.points ?? 0) + outline.points,
      steps: (fillRes?.steps ?? 0) + outline.steps,
      canvasChanged: anyChecked ? Boolean(fillRes?.canvasChanged) || Boolean(outline.canvasChanged) : undefined,
      warning: [...new Set([fillRes?.warning, outline.warning].filter((w): w is string => Boolean(w)))].join(' ') || undefined,
      nonCanvasTargets: outline.nonCanvasTargets ?? fillRes?.nonCanvasTargets,
      crossedElements: outline.crossedElements ?? fillRes?.crossedElements,
      overlays: outline.overlays ?? fillRes?.overlays,
    };

    // from/to are viewport pixels (what click and screenshot use). With the canvas bounds
    // known, also give them in the canvas space the input coordinates were written in.
    const bounds = useRelative ? res.target?.bounds : undefined;
    const warnings = [
      res.warning,
      options.fill && fillStrokes.length === 0
        ? 'fill: true tidak menemukan bentuk tertutup (lingkaran, elips, rect, polygon, atau path dengan Z) untuk diisi.'
        : undefined,
    ].filter((w): w is string => Boolean(w));

    return {
      ok: true as const,
      strokes: strokes.length,
      ...(fillStrokes.length > 0 ? { fillStrokes: fillStrokes.length } : {}),
      points: res.points,
      steps: res.steps,
      from: res.from,
      to: res.to,
      coordinateSpace: 'viewport' as const,
      ...(bounds ? {
        fromCanvas: { x: res.from.x - bounds.x, y: res.from.y - bounds.y },
        toCanvas: { x: res.to.x - bounds.x, y: res.to.y - bounds.y },
      } : {}),
      ...(Object.keys(applied).length > 0 ? { applied } : {}),
      ...(res.target ? { target: res.target } : {}),
      ...(res.onCanvas !== undefined ? { onCanvas: res.onCanvas } : {}),
      ...(res.canvasChanged !== undefined ? { canvasChanged: res.canvasChanged } : {}),
      ...(res.nonCanvasTargets ? { nonCanvasTargets: res.nonCanvasTargets } : {}),
      ...(res.crossedElements ? { crossedElements: res.crossedElements } : {}),
      ...(res.overlays ? { overlays: res.overlays } : {}),
      ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
    };
  }

  /** Presses the tool or colour control whose accessible name is exactly `name` (ignoring case). */
  private async pressDrawControl(kind: 'tool' | 'color', name: string, signal?: AbortSignal): Promise<void> {
    const contents = this.getActiveWebContents();
    const mark = await this.run(contents, '(' + markDrawControl.toString() + ')("name",' + JSON.stringify(name) + ')') as
      { status: 'ok' | 'not_found' | 'ambiguous'; count: number };
    if (mark.status === 'not_found') {
      throw new RpcError('ELEMENT_NOT_FOUND', `Kontrol ${kind} "${name}" tidak ditemukan di halaman. Cek nama tombolnya dengan browser_observe; nama harus sama persis (huruf besar/kecil diabaikan).`);
    }
    if (mark.status === 'ambiguous') {
      throw new RpcError('ELEMENT_AMBIGUOUS', `${mark.count} kontrol bernama "${name}" ditemukan, jadi ${kind} tidak dipilih. Klik elemennya langsung dengan browser_click { elementId }.`);
    }
    try {
      await this.click({ selector: '[data-hero-draw-control]', autoHeal: false }, signal);
    } finally {
      await this.run(contents, `document.querySelectorAll('[data-hero-draw-control]').forEach(n => n.removeAttribute('data-hero-draw-control'))`).catch(() => {});
    }
  }

  /** Sets the brush-size slider (an input[type=range]) to `width`. */
  private async setDrawLineWidth(width: number, signal?: AbortSignal): Promise<void> {
    const contents = this.getActiveWebContents();
    const mark = await this.run(contents, '(' + markDrawControl.toString() + ')("range","")') as
      { status: 'ok' | 'not_found' | 'ambiguous'; count: number };
    if (mark.status === 'not_found') {
      throw new RpcError('ELEMENT_NOT_FOUND', 'Slider ukuran kuas tidak ditemukan, jadi lineWidth tidak diterapkan. Hanya slider (input range) yang labelnya menyebut size, width, thickness, brush, stroke, ukuran, atau tebal yang dipakai. Atur slider-nya langsung dengan browser_type { elementId, text }.');
    }
    if (mark.status === 'ambiguous') {
      throw new RpcError('ELEMENT_AMBIGUOUS', `${mark.count} slider ditemukan dan tidak ada yang jelas sebagai ukuran kuas. Atur slider-nya langsung dengan browser_type { elementId, text }.`);
    }
    try {
      await this.type({ selector: '[data-hero-draw-control]', autoHeal: false }, String(width), { clear: true }, signal);
    } finally {
      await this.run(contents, `document.querySelectorAll('[data-hero-draw-control]').forEach(n => n.removeAttribute('data-hero-draw-control'))`).catch(() => {});
    }
  }
}
