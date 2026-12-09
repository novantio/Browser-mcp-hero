import { RpcError, assertPageAction } from '../shared/rpc-error';
import { clickPageElement, fillPageInput, hoverPageElement, selectPageOption, setCheckboxState } from './page-actions';
import { observePage, type ObserveFilterOptions } from './page-observer';
import { inspectPageForms, fillPageForm, findPageElements, getElementBoundingBox } from './page-forms';
import { detectPageChallenge } from './challenge-detector';
import { getRecentJsDialog } from './page-exec';
import { setTimeout as delay } from 'node:timers/promises';
import { readSafePage } from './page-snapshot';
import { nativeImage } from 'electron';
import { BrowserNavigation } from './browser-navigation';
import type { ExpectCondition } from './browser-base';

export interface ScreenshotCaptureResult {
  base64: string;
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  format: 'png' | 'jpeg' | 'webp';
  width: number;
  height: number;
  viewport?: { width: number; height: number };
  scroll?: { x: number; y: number };
  scale?: number;
  grid?: boolean;
  gridSize?: number;
  diff?: {
    changedPercent: number;
    changedPixels: number;
    boundingBox?: { x: number; y: number; width: number; height: number };
    summary: string;
  };
}

/** Screenshots, expectations, semantic observe and element-level page actions. */
export abstract class BrowserPage extends BrowserNavigation {
  protected readonly lastScreenshotThumbnails = new Map<string, { data: Buffer; width: number; height: number }>();

  /**
   * Waits for smooth scrolling, finite CSS animations/transitions, or layout shifts
   * (e.g. anchor scroll to #studio) to settle.
   * When `requireIdleWhenStationary` is false (default), returns in ~35ms if the page is
   * already stationary, and only waits longer when active scroll/layout movement is detected.
   */
  async waitForScrollSettle(
    contents: Electron.WebContents,
    options: { timeoutMs?: number; requireIdleWhenStationary?: boolean } = {},
    signal?: AbortSignal
  ): Promise<boolean> {
    if (contents.isDestroyed() || contents.isCrashed()) return false;
    const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 1200, 100), 30000);
    const requireIdle = Boolean(options.requireIdleWhenStationary);

    const sampleScript = `
      (() => {
        const sx = Math.round(window.scrollX || window.pageXOffset || 0);
        const sy = Math.round(window.scrollY || window.pageYOffset || 0);
        const vw = Math.round(window.innerWidth || document.documentElement?.clientWidth || 0);
        const vh = Math.round(window.innerHeight || document.documentElement?.clientHeight || 0);
        const sh = Math.round(document.documentElement?.scrollHeight || document.body?.scrollHeight || 0);
        const target = document.querySelector('canvas') || document.body || document.documentElement;
        const r = target ? target.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        let activeAnims = 0;
        try {
          if (typeof document.getAnimations === 'function') {
            for (const a of document.getAnimations()) {
              if (a.playState !== 'running') continue;
              const timing = a.effect && typeof a.effect.getTiming === 'function' ? a.effect.getTiming() : null;
              if (timing && timing.iterations !== Infinity && Number(timing.duration) > 0 && Number(timing.duration) <= 3000) {
                activeAnims++;
              }
            }
          }
        } catch {}
        return {
          sx, sy, vw, vh, sh,
          bx: Math.round(r.left), by: Math.round(r.top),
          bw: Math.round(r.width), bh: Math.round(r.height),
          activeAnims,
          ready: document.readyState === 'complete' || document.readyState === 'interactive',
        };
      })()
    `;

    try {
      // Fast in-page check for automatic callers: only 1 IPC roundtrip when stationary.
      if (!requireIdle) {
        const quickSettled = await this.run(contents, `
          new Promise((resolve) => {
            const snap = () => {
              const t = document.querySelector('canvas') || document.body || document.documentElement;
              const r = t ? t.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
              return [
                Math.round(window.scrollX || window.pageXOffset || 0),
                Math.round(window.scrollY || window.pageYOffset || 0),
                Math.round(r.left),
                Math.round(r.top),
                Math.round(r.width),
                Math.round(r.height),
              ];
            };
            const a = snap();
            setTimeout(() => {
              const b = snap();
              const moved = a.some((v, i) => Math.abs(v - b[i]) > 1);
              resolve(!moved);
            }, 35);
          })
        `, 600).catch(() => true);
        if (quickSettled) return true;
      }

      type LayoutSample = {
        sx: number; sy: number; vw: number; vh: number; sh: number;
        bx: number; by: number; bw: number; bh: number; activeAnims: number; ready: boolean;
      };
      const start = Date.now();
      const firstSample = (await this.run(contents, sampleScript, 800).catch(() => null)) as LayoutSample | null;
      if (!firstSample) return true;
      let prev: LayoutSample = firstSample;

      let stableCount = 0;
      const neededStable = 2;
      while (Date.now() - start < timeoutMs) {
        signal?.throwIfAborted();
        await delay(60, undefined, { signal });
        const cur = (await this.run(contents, sampleScript, 800).catch(() => null)) as LayoutSample | null;
        if (!cur) return true;
        const same =
          Math.abs(cur.sx - prev.sx) <= 1 &&
          Math.abs(cur.sy - prev.sy) <= 1 &&
          Math.abs(cur.vw - prev.vw) <= 1 &&
          Math.abs(cur.vh - prev.vh) <= 1 &&
          Math.abs(cur.sh - prev.sh) <= 2 &&
          Math.abs(cur.bx - prev.bx) <= 1 &&
          Math.abs(cur.by - prev.by) <= 1 &&
          Math.abs(cur.bw - prev.bw) <= 1 &&
          Math.abs(cur.bh - prev.bh) <= 1 &&
          cur.activeAnims === 0 &&
          cur.ready;
        prev = cur;
        if (same) {
          stableCount++;
          if (stableCount >= neededStable) return true;
        } else {
          stableCount = 0;
        }
      }
      return !requireIdle;
    } catch (err) {
      if (signal?.aborted) throw err;
      return !requireIdle;
    }
  }
  async captureScreenshot(options?: {
    elementId?: number;
    selector?: string;
    region?: { x: number; y: number; width: number; height: number };
    returnFormat?: 'image' | 'base64' | 'dataUrl';
    imageFormat?: 'png' | 'jpeg' | 'webp';
    quality?: number;
    maxWidth?: number;
    scale?: number;
    includeCursor?: boolean;
    grid?: boolean;
    gridSize?: number;
    compareWithPrevious?: boolean;
  }): Promise<ScreenshotCaptureResult> {
    if (this.window.isDestroyed()) {
      throw new RpcError('SCREENSHOT_UNAVAILABLE', 'Screenshot tidak tersedia karena jendela telah ditutup.');
    }
    const tab = this.active();
    const isHeadless = Boolean((this.window as any)?.isHeadlessMode);
    const isMinimized = this.window.isMinimized();
    const isHidden = !this.window.isVisible();
    const isBackgroundProfile = tab.profileId !== this.profiles.activeProfileId;
    const isOffscreen = isHeadless || isMinimized || isHidden || isBackgroundProfile;
    if (isOffscreen) {
      this.layout();
    }
    if (tab.state.error) {
      throw new RpcError('SCREENSHOT_NOT_READY', 'Halaman mengalami kesalahan muat.');
    }
    const contents = this.getActiveWebContents();
    if (contents.isDestroyed() || contents.isCrashed()) {
      throw new RpcError('SCREENSHOT_UNAVAILABLE', 'Tampilan halaman tidak tersedia.');
    }

    await this.waitForScrollSettle(contents, { timeoutMs: 1000 });

    const pageMetrics = (await this.run(contents, `
      (() => ({
        vw: Math.round(window.innerWidth || document.documentElement?.clientWidth || 0),
        vh: Math.round(window.innerHeight || document.documentElement?.clientHeight || 0),
        sx: Math.round(window.scrollX || window.pageXOffset || 0),
        sy: Math.round(window.scrollY || window.pageYOffset || 0),
      }))()
    `, 800).catch(() => null)) as { vw: number; vh: number; sx: number; sy: number } | null;
    const fallbackVp = this.getViewportSize();
    const viewport = {
      width: pageMetrics && pageMetrics.vw > 0 ? pageMetrics.vw : fallbackVp.width,
      height: pageMetrics && pageMetrics.vh > 0 ? pageMetrics.vh : fallbackVp.height,
    };
    const scroll = {
      x: pageMetrics ? pageMetrics.sx : 0,
      y: pageMetrics ? pageMetrics.sy : 0,
    };

    const includeCursor = Boolean(options?.includeCursor);
    let cursorWasVisible = false;
    if (!includeCursor) {
      cursorWasVisible = Boolean(await this.run(contents, `
        (async () => {
          const c = document.getElementById('__hero_virtual_cursor__');
          if (c && c.style.display !== 'none' && c.style.visibility !== 'hidden') {
            c.setAttribute('data-hero-prev-vis', c.style.visibility || '');
            c.style.visibility = 'hidden';
            // Let the hide reach a painted frame, or capturePage can still return the old one
            // with the cursor in it. A hidden window may not run animation frames, so cap the wait.
            await Promise.race([
              new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
              new Promise(resolve => setTimeout(resolve, 120)),
            ]);
            return true;
          }
          return false;
        })()
      `, 800).catch(() => false));
    }

    let timer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new RpcError('SCREENSHOT_NOT_READY', 'Pengambilan screenshot melebihi batas waktu.')), 10000);
    });

    try {
      const capturePromise = (async () => {
        try {
          const surfaceTimeoutMs = isOffscreen ? 1200 : 2500;
          const img = await Promise.race([
            contents.capturePage(undefined, isOffscreen ? { stayHidden: true } : undefined),
            delay(surfaceTimeoutMs).then(() => { throw new Error('capturePage surface timeout'); }),
          ]);
          const sz = img.getSize();
          if (sz.width > 0 && sz.height > 0) return img;
        } catch {
          // Fall through to CDP or offscreen DOM fallback
        }
        try {
          return await this.captureWithCdp(contents);
        } catch (cdpErr) {
          if (isOffscreen) {
            return await this.captureMinimizedDomFallback(contents, includeCursor);
          }
          throw cdpErr;
        }
      })();
      let image = await Promise.race([capturePromise, timeoutPromise]);
      const size = image.getSize();
      if (!size.width || !size.height) {
        if (isOffscreen) {
          image = await this.captureMinimizedDomFallback(contents, includeCursor);
        } else {
          throw new RpcError('SCREENSHOT_NOT_READY', 'Hasil screenshot kosong.');
        }
      }
      let finalSize = image.getSize();
      if (!finalSize.width || !finalSize.height) {
        throw new RpcError('SCREENSHOT_NOT_READY', 'Hasil screenshot kosong.');
      }

      // Normalize physical HiDPI device pixels (e.g. 1784px at 125% Windows scaling) to
      // CSS viewport pixels (e.g. 1427px) so screenshot pixels match observe/click/mouse_move 1:1.
      if (
        viewport.width > 0 &&
        viewport.height > 0 &&
        Math.abs(finalSize.width - viewport.width) > 1 &&
        Math.abs(finalSize.width / viewport.width - finalSize.height / viewport.height) < 0.08
      ) {
        image = image.resize({ width: viewport.width, height: viewport.height, quality: 'good' });
        finalSize = image.getSize();
      }

      if (options?.region) {
        const reg = options.region;
        const x = Math.min(Math.max(0, Math.round(reg.x)), finalSize.width - 1);
        const y = Math.min(Math.max(0, Math.round(reg.y)), finalSize.height - 1);
        const w = Math.min(Math.max(1, Math.round(reg.width)), finalSize.width - x);
        const h = Math.min(Math.max(1, Math.round(reg.height)), finalSize.height - y);
        image = image.crop({ x, y, width: w, height: h });
      } else if (options?.elementId !== undefined || options?.selector) {
        const box = (await this.run(contents, 
          '(' + getElementBoundingBox.toString() + ')(' + JSON.stringify({ elementId: options.elementId, selector: options.selector }) + ')'
        )) as { x: number; y: number; width: number; height: number } | null;

        if (!box || box.width <= 0 || box.height <= 0) {
          throw new RpcError('ELEMENT_NOT_FOUND', 'Elemen untuk target screenshot tidak ditemukan atau tersembunyi.');
        }
        const x = Math.min(Math.max(0, box.x), finalSize.width - 1);
        const y = Math.min(Math.max(0, box.y), finalSize.height - 1);
        const w = Math.min(Math.max(1, box.width), finalSize.width - x);
        const h = Math.min(Math.max(1, box.height), finalSize.height - y);
        image = image.crop({ x, y, width: w, height: h });
      }

      let currentSize = image.getSize();
      const preScaleWidth = currentSize.width;
      let scale = 1;
      if (options?.scale && options.scale > 0 && options.scale !== 1) {
        const targetWidth = Math.max(1, Math.round(currentSize.width * options.scale));
        const targetHeight = Math.max(1, Math.round(currentSize.height * options.scale));
        image = image.resize({ width: targetWidth, height: targetHeight, quality: 'good' });
        currentSize = image.getSize();
        scale = preScaleWidth > 0 ? Number((currentSize.width / preScaleWidth).toFixed(4)) : 1;
      } else if (options?.maxWidth && currentSize.width > options.maxWidth) {
        const targetWidth = Math.max(1, Math.round(options.maxWidth));
        const targetHeight = Math.max(1, Math.round(currentSize.height * (targetWidth / currentSize.width)));
        image = image.resize({ width: targetWidth, height: targetHeight, quality: 'good' });
        currentSize = image.getSize();
        scale = preScaleWidth > 0 ? Number((currentSize.width / preScaleWidth).toFixed(4)) : 1;
      }

      // Compute before/after screenshot comparison (diff) using a 64x64 thumbnail cache per tab
      let diffResult: ScreenshotCaptureResult['diff'] | undefined;
      try {
        const thumbW = 64;
        const thumbH = 64;
        const thumbImg = image.resize({ width: thumbW, height: thumbH, quality: 'good' });
        const curBitmap = Buffer.from(thumbImg.toBitmap());
        const prevThumb = this.lastScreenshotThumbnails.get(tab.state.id);
        if (options?.compareWithPrevious) {
          if (prevThumb && prevThumb.data.length === curBitmap.length) {
            let changedCells = 0;
            let minX = thumbW;
            let minY = thumbH;
            let maxX = -1;
            let maxY = -1;
            for (let y = 0; y < thumbH; y++) {
              for (let x = 0; x < thumbW; x++) {
                const idx = (y * thumbW + x) * 4;
                const d0 = Math.abs(curBitmap[idx]! - prevThumb.data[idx]!);
                const d1 = Math.abs(curBitmap[idx + 1]! - prevThumb.data[idx + 1]!);
                const d2 = Math.abs(curBitmap[idx + 2]! - prevThumb.data[idx + 2]!);
                if (d0 + d1 + d2 > 24) {
                  changedCells++;
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }
            const totalCells = thumbW * thumbH;
            const changedPercent = Number(((changedCells / totalCells) * 100).toFixed(2));
            const estPixels = Math.round((changedCells / totalCells) * (currentSize.width * currentSize.height));
            const boundingBox = maxX >= minX && maxY >= minY
              ? {
                  x: Math.round((minX / thumbW) * currentSize.width),
                  y: Math.round((minY / thumbH) * currentSize.height),
                  width: Math.max(1, Math.round(((maxX - minX + 1) / thumbW) * currentSize.width)),
                  height: Math.max(1, Math.round(((maxY - minY + 1) / thumbH) * currentSize.height)),
                }
              : undefined;
            const summary = changedCells === 0
              ? 'No visual changes detected compared to the previous screenshot.'
              : `${changedPercent}% of the image changed (~${estPixels} px)${boundingBox ? ` within region (${boundingBox.x},${boundingBox.y} ${boundingBox.width}x${boundingBox.height})` : ''}.`;
            diffResult = {
              changedPercent,
              changedPixels: estPixels,
              ...(boundingBox ? { boundingBox } : {}),
              summary,
            };
          } else {
            diffResult = {
              changedPercent: 0,
              changedPixels: 0,
              summary: 'Baseline screenshot recorded for this tab; call browser_screenshot({ compareWithPrevious: true }) again after an action to compare.',
            };
          }
        }
        this.lastScreenshotThumbnails.set(tab.state.id, {
          data: curBitmap,
          width: currentSize.width,
          height: currentSize.height,
        });
      } catch {}

      // Optional viewport coordinate grid overlay so the AI can read exact (x, y) coordinates from the screenshot
      const useGrid = Boolean(options?.grid);
      const gridStep = Math.min(Math.max(Math.round(options?.gridSize ?? 100), 25), 500);
      if (useGrid && !contents.isDestroyed() && !contents.isCrashed()) {
        const rawPngUrl = 'data:image/png;base64,' + image.toPNG().toString('base64');
        const griddedDataUrl = (await this.run(contents, `
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              const c = document.createElement('canvas');
              c.width = ${currentSize.width};
              c.height = ${currentSize.height};
              const ctx = c.getContext('2d');
              if (!ctx) { resolve(''); return; }
              ctx.drawImage(img, 0, 0);
              const step = ${gridStep};
              const scale = ${scale};
              ctx.save();
              ctx.lineWidth = 1;
              ctx.font = 'bold 10px monospace';
              for (let vx = step; vx * scale < c.width; vx += step) {
                const px = Math.round(vx * scale) + 0.5;
                ctx.strokeStyle = (vx % (step * 2) === 0) ? 'rgba(14, 165, 233, 0.55)' : 'rgba(14, 165, 233, 0.28)';
                ctx.beginPath();
                ctx.moveTo(px, 0);
                ctx.lineTo(px, c.height);
                ctx.stroke();
                ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
                ctx.fillRect(px + 2, 2, 28, 13);
                ctx.fillStyle = '#38bdf8';
                ctx.fillText(String(vx), px + 4, 12);
              }
              for (let vy = step; vy * scale < c.height; vy += step) {
                const py = Math.round(vy * scale) + 0.5;
                ctx.strokeStyle = (vy % (step * 2) === 0) ? 'rgba(14, 165, 233, 0.55)' : 'rgba(14, 165, 233, 0.28)';
                ctx.beginPath();
                ctx.moveTo(0, py);
                ctx.lineTo(c.width, py);
                ctx.stroke();
                ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
                ctx.fillRect(2, py + 2, 28, 13);
                ctx.fillStyle = '#38bdf8';
                ctx.fillText(String(vy), 4, py + 12);
              }
              ctx.restore();
              resolve(c.toDataURL('image/png'));
            };
            img.onerror = () => resolve('');
            img.src = ${JSON.stringify(rawPngUrl)};
          })
        `, 2000).catch(() => '')) as string;
        if (griddedDataUrl && griddedDataUrl.startsWith('data:image/png;base64,')) {
          const buf = Buffer.from(griddedDataUrl.slice('data:image/png;base64,'.length), 'base64');
          const griddedImg = nativeImage.createFromBuffer(buf);
          if (griddedImg.getSize().width > 0) {
            image = griddedImg;
          }
        }
      }

      const requestedFormat: 'png' | 'jpeg' | 'webp' = options?.imageFormat ?? 'png';
      const quality = Math.min(Math.max(Math.round(options?.quality ?? 85), 1), 100);
      let base64 = '';
      let mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png';

      if (requestedFormat === 'jpeg') {
        mimeType = 'image/jpeg';
        base64 = image.toJPEG(quality).toString('base64');
      } else if (requestedFormat === 'webp') {
        mimeType = 'image/webp';
        const pngDataUrl = 'data:image/png;base64,' + image.toPNG().toString('base64');
        const webpDataUrl = (await this.run(contents, `
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              const c = document.createElement('canvas');
              c.width = ${currentSize.width};
              c.height = ${currentSize.height};
              const ctx = c.getContext('2d');
              if (!ctx) { resolve(''); return; }
              ctx.drawImage(img, 0, 0);
              resolve(c.toDataURL('image/webp', ${quality / 100}));
            };
            img.onerror = () => resolve('');
            img.src = ${JSON.stringify(pngDataUrl)};
          })
        `, 2000).catch(() => '')) as string;
        if (webpDataUrl && webpDataUrl.startsWith('data:image/webp;base64,')) {
          base64 = webpDataUrl.slice('data:image/webp;base64,'.length);
        } else {
          mimeType = 'image/jpeg';
          base64 = image.toJPEG(quality).toString('base64');
        }
      } else {
        mimeType = 'image/png';
        base64 = image.toPNG().toString('base64');
      }

      const actualFormat: 'png' | 'jpeg' | 'webp' = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/jpeg' ? 'jpeg' : 'png';
      const dataUrl = `data:${mimeType};base64,${base64}`;
      return {
        base64,
        dataUrl,
        mimeType,
        format: actualFormat,
        width: currentSize.width,
        height: currentSize.height,
        viewport,
        scroll,
        scale,
        ...(useGrid ? { grid: true, gridSize: gridStep } : {}),
        ...(diffResult ? { diff: diffResult } : {}),
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (cursorWasVisible && !contents.isDestroyed() && !contents.isCrashed()) {
        await this.run(contents, `
          (() => {
            const c = document.getElementById('__hero_virtual_cursor__');
            if (c) {
              c.style.visibility = c.getAttribute('data-hero-prev-vis') || '';
              c.removeAttribute('data-hero-prev-vis');
            }
          })()
        `, 800).catch(() => {});
      }
    }
  }

  protected async captureWithCdp(contents: Electron.WebContents): Promise<Electron.NativeImage> {
    this.ensureDebuggerAndGuards(contents);
    if (!contents.debugger.isAttached()) {
      throw new RpcError('SCREENSHOT_UNAVAILABLE', 'Screenshot tidak tersedia karena permukaan render dan debugger CDP tidak aktif.');
    }
    let lastErr: any;
    for (const fromSurface of [true, false]) {
      try {
        const result = (await Promise.race([
          contents.debugger.sendCommand('Page.captureScreenshot', {
            format: 'png',
            fromSurface,
            captureBeyondViewport: false,
          }),
          delay(3500).then(() => { throw new Error('CDP Page.captureScreenshot timeout'); }),
        ])) as { data?: string };

        if (result?.data) {
          const img = nativeImage.createFromBuffer(Buffer.from(result.data, 'base64'));
          const sz = img.getSize();
          if (sz.width > 0 && sz.height > 0) return img;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw new RpcError('SCREENSHOT_UNAVAILABLE', 'Screenshot tidak tersedia: ' + (lastErr?.message || 'CDP render gagal.'));
  }

  /**
   * Fallback rasterizer when the OS window is minimized and GPU/Viz surface capture
   * is suspended by Windows DWM. Renders the page background, visible DOM boxes/text,
   * and any live <canvas> drawings directly into an offscreen canvas.
   */
  protected async captureMinimizedDomFallback(contents: Electron.WebContents, includeCursor = false): Promise<Electron.NativeImage> {
    const fallbackWidth = Math.max(1, this.bounds.width || 900);
    const fallbackHeight = Math.max(1, this.bounds.height || 600);
    const dataUrl = (await this.run(contents, `
      (() => {
        const w = Math.max(1, window.innerWidth || ${fallbackWidth});
        const h = Math.max(1, window.innerHeight || ${fallbackHeight});
        const includeCursor = ${Boolean(includeCursor)};
        const out = document.createElement('canvas');
        out.width = w;
        out.height = h;
        const ctx = out.getContext('2d');
        if (!ctx) return '';
        const isTransparent = (c) => !c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)';
        const docBg = document.documentElement ? getComputedStyle(document.documentElement).backgroundColor : '';
        const bodyBg = document.body ? getComputedStyle(document.body).backgroundColor : '';
        ctx.fillStyle = !isTransparent(docBg) ? docBg : (!isTransparent(bodyBg) ? bodyBg : '#ffffff');
        ctx.fillRect(0, 0, w, h);
        if (!isTransparent(bodyBg) && !isTransparent(docBg) && bodyBg !== docBg) {
          ctx.fillStyle = bodyBg;
          ctx.fillRect(0, 0, w, h);
        }
        if (document.body) {
          const els = document.body.querySelectorAll('*');
          for (const el of els) {
            if (el === out) continue;
            if (!includeCursor && (el.id === '__hero_virtual_cursor__' || el.hasAttribute('data-hero-virtual-cursor'))) continue;
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0 || rect.bottom < 0 || rect.right < 0 || rect.top > h || rect.left > w) continue;
            if (el.id === '__hero_virtual_cursor__' && includeCursor) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(rect.left + rect.width / 2, rect.top + rect.height / 2, Math.max(4, rect.width / 2), 0, Math.PI * 2);
              ctx.fillStyle = !isTransparent(style.backgroundColor) ? style.backgroundColor : 'rgba(14, 165, 233, 0.4)';
              ctx.fill();
              ctx.lineWidth = 2;
              ctx.strokeStyle = style.borderColor || '#0ea5e9';
              ctx.stroke();
              ctx.restore();
              continue;
            }
            if (!isTransparent(style.backgroundColor)) {
              ctx.fillStyle = style.backgroundColor;
              ctx.fillRect(rect.left, rect.top, rect.width, rect.height);
            }
            if (el instanceof HTMLCanvasElement) {
              try {
                // Verify canvas is not cross-origin tainted before drawing onto output canvas.
                el.toDataURL('image/png');
                ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height);
              } catch {}
            } else if (el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0) {
              try {
                const src = el.currentSrc || el.src || '';
                const sameOrigin = src.startsWith('data:') || src.startsWith('blob:')
                  || new URL(src, location.href).origin === location.origin;
                if (sameOrigin || el.crossOrigin === 'anonymous') {
                  ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height);
                }
              } catch {}
            }
          }
        }
        return out.toDataURL('image/png');
      })()
    `, 2500).catch(() => '')) as string;

    if (!dataUrl || !dataUrl.startsWith('data:image/png;base64,')) {
      throw new RpcError('SCREENSHOT_UNAVAILABLE', 'Screenshot tidak tersedia saat jendela diminimalkan.');
    }
    const base64 = dataUrl.slice('data:image/png;base64,'.length);
    return nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
  }

  async verifyCondition(contents: Electron.WebContents, expect: ExpectCondition, signal?: AbortSignal): Promise<boolean> {
    const timeout = Math.min(Math.max(expect.timeoutMs ?? 5000, 100), 30000);
    const start = Date.now();
    while (Date.now() - start < timeout) {
      signal?.throwIfAborted();
      if (contents.isDestroyed() || contents.isCrashed()) return false;

      let urlMatched = true;
      if (expect.url) {
        const currentUrl = contents.getURL() || '';
        urlMatched = currentUrl.includes(expect.url);
      }

      if (urlMatched && !expect.selector && !expect.text) {
        return true;
      }

      if (urlMatched) {
        const domMatched = await this.run(contents, `
          (() => {
            if (${JSON.stringify(expect.selector || '')}) {
              if (!document.querySelector(${JSON.stringify(expect.selector || '')})) return false;
            }
            if (${JSON.stringify(expect.text || '')}) {
              const bodyText = (document.body ? (document.body.innerText || document.body.textContent || '') : '').trim().toLowerCase();
              const expected = ${JSON.stringify(expect.text || '')}.trim().toLowerCase();
              if (!bodyText.includes(expected)) return false;
            }
            return true;
          })()
        `).catch(() => false);

        if (domMatched) return true;
      }

      await delay(100, undefined, { signal });
    }
    return false;
  }

  async observe(options: ObserveFilterOptions & { format?: 'text' | 'json' | 'both' } = {}): Promise<Omit<ReturnType<typeof observePage>, 'elements'> & { elements?: ReturnType<typeof observePage>['elements'] }> {
    const contents = this.getActiveWebContents();
    await this.waitForScrollSettle(contents, { timeoutMs: 1200 });
    const challenge = await detectPageChallenge(contents);
    const { format: rawFormat, ...filterOpts } = options;
    const result = (await this.run(contents,
      '(' + observePage.toString() + ')(' + JSON.stringify(filterOpts) + ')'
    )) as Omit<ReturnType<typeof observePage>, 'elements'> & { elements?: ReturnType<typeof observePage>['elements'] };
    // The outline in `text` already carries every element; sending both doubles the tokens.
    const format = rawFormat ?? 'text';
    if (format === 'text') delete result.elements;
    if (format === 'json') result.text = result.text.split('\n').slice(0, 5).join('\n');

    if (challenge.detected && result && typeof result.text === 'string') {
      const banner = `[⚠️ SECURITY CHALLENGE / CAPTCHA TERDETEKSI: ${challenge.provider || 'bot challenge'} (${challenge.details || ''}). JANGAN mengklik elemen captcha secara acak! Panggil tool 'browser_request_human_intervention' sekarang agar pengguna manusia dapat menyelesaikan verifikasi ini di browser.]\n\n`;
      result.text = banner + result.text;
    }
    return result;
  }

  async click(
    target: {
      elementId?: number;
      selector?: string;
      text?: string;
      x?: number;
      y?: number;
      relative?: boolean;
      waitForStable?: boolean;
      times?: number;
      repeat?: number;
      delayMs?: number;
      expect?: ExpectCondition;
      autoHeal?: boolean;
    },
    signal?: AbortSignal
  ): Promise<{
    ok: true;
    status?: 'verified' | 'unverified';
    detail?: string;
    healed?: boolean;
    clicked?: number;
    url?: string;
    urlChanged?: { from: string; to: string };
    layoutStable?: boolean;
    hitTarget?: {
      tag: string;
      id?: string;
      role?: string;
      name?: string;
      elementId?: number;
      matchedTarget?: boolean;
    };
    dialog?: {
      opened: boolean;
      type?: string;
      message?: string;
      autoDismissed?: boolean;
      action?: 'accepted' | 'dismissed';
    };
    domChanges?: {
      added: number;
      removed: number;
      textDelta?: string;
    };
    overlays?: Array<{
      tag: string;
      name?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      closeButton?: { elementId?: number; text?: string; selector?: string };
    }>;
  }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    await this.waitForScrollSettle(contents, { timeoutMs: 1000 }, signal);

    const startedAt = Date.now();
    const preSnap = (await this.run(contents, `
      (() => ({
        url: window.location.href,
        nodeCount: document.body ? document.body.querySelectorAll('*').length : 0,
        textSnap: document.body ? (document.body.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 600) : '',
      }))()
    `, 800).catch(() => null)) as { url: string; nodeCount: number; textSnap: string } | null;

    const collectPostActionFeedback = async (
      intendedTarget: { elementId?: number; selector?: string; text?: string },
      waitStable: boolean
    ) => {
      const settled = await this.waitForScrollSettle(
        contents,
        { timeoutMs: waitStable ? 2500 : 1200, requireIdleWhenStationary: waitStable },
        signal
      );
      const post = (await this.run(contents, `
        (() => {
          const url = window.location.href;
          const nodeCount = document.body ? document.body.querySelectorAll('*').length : 0;
          const textSnap = document.body ? (document.body.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 600) : '';
          const hitEl = window.__heroLastClickedEl instanceof Element ? window.__heroLastClickedEl : null;
          let hitTarget = null;
          if (hitEl) {
            const tag = hitEl.tagName.toLowerCase();
            const id = hitEl.id || undefined;
            const role = hitEl.getAttribute('role') || (tag === 'button' ? 'button' : tag === 'a' ? 'link' : tag === 'canvas' ? 'canvas' : undefined);
            const rawName = hitEl.getAttribute('aria-label') || hitEl.getAttribute('title') || (tag !== 'canvas' ? (hitEl.textContent || '') : '') || '';
            const name = rawName.replace(/\\s+/g, ' ').trim().slice(0, 80) || undefined;
            const hid = hitEl.getAttribute('data-hero-id');
            const elementId = hid ? parseInt(hid, 10) : undefined;
            let matchedTarget = true;
            if (${intendedTarget.elementId !== undefined ? intendedTarget.elementId : 'null'} !== null) {
              const exp = document.querySelector('[data-hero-id="${intendedTarget.elementId ?? ''}"]');
              if (exp) matchedTarget = (exp === hitEl || exp.contains(hitEl) || hitEl.contains(exp));
            } else if (${JSON.stringify(intendedTarget.selector || '')}) {
              try {
                const exp = document.querySelector(${JSON.stringify(intendedTarget.selector || '')});
                if (exp) matchedTarget = (exp === hitEl || exp.contains(hitEl) || hitEl.contains(exp));
              } catch {}
            }
            hitTarget = {
              tag,
              ...(id ? { id } : {}),
              ...(role ? { role } : {}),
              ...(name ? { name } : {}),
              ...(elementId ? { elementId } : {}),
              matchedTarget,
            };
          }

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
          return { url, nodeCount, textSnap, hitTarget, overlays };
        })()
      `, 1000).catch(() => null)) as {
        url: string;
        nodeCount: number;
        textSnap: string;
        hitTarget: {
          tag: string;
          id?: string;
          role?: string;
          name?: string;
          elementId?: number;
          matchedTarget?: boolean;
        } | null;
        overlays: Array<{
          tag: string;
          name?: string;
          bounds?: { x: number; y: number; width: number; height: number };
          closeButton?: { elementId?: number; text?: string; selector?: string };
        }>;
      } | null;

      const recentDialog = getRecentJsDialog(contents, startedAt);
      const urlChanged = preSnap && post && preSnap.url !== post.url
        ? { from: preSnap.url, to: post.url }
        : undefined;
      let domChanges: { added: number; removed: number; textDelta?: string } | undefined;
      if (preSnap && post) {
        const diffCount = post.nodeCount - preSnap.nodeCount;
        const added = diffCount > 0 ? diffCount : 0;
        const removed = diffCount < 0 ? -diffCount : 0;
        let textDelta: string | undefined;
        if (post.textSnap !== preSnap.textSnap) {
          textDelta = post.textSnap.slice(0, 140);
        }
        if (added > 0 || removed > 0 || textDelta) {
          domChanges = { added, removed, ...(textDelta ? { textDelta } : {}) };
        }
      }

      return {
        ...(post?.url ? { url: post.url } : {}),
        ...(urlChanged ? { urlChanged } : {}),
        ...(waitStable ? { layoutStable: settled } : {}),
        ...(post?.hitTarget ? { hitTarget: post.hitTarget } : {}),
        ...(recentDialog ? {
          dialog: {
            opened: true,
            type: recentDialog.type,
            message: recentDialog.message,
            autoDismissed: recentDialog.autoDismissed,
            action: recentDialog.action,
          },
        } : {}),
        ...(domChanges ? { domChanges } : {}),
        ...(post?.overlays && post.overlays.length > 0 ? { overlays: post.overlays } : {}),
      };
    };

    const repeatCount = Math.min(Math.max(target.times ?? target.repeat ?? 1, 1), 50);
    const clickDelayMs = Math.min(Math.max(target.delayMs ?? 60, 0), 5000);
    const clickedExtra = repeatCount > 1 ? { clicked: repeatCount } : {};

    if (target.x !== undefined && target.y !== undefined) {
      let clickX = target.x;
      let clickY = target.y;
      const useRelative = target.relative !== false;
      if ((target.elementId !== undefined || target.selector) && useRelative) {
        const box = (await this.run(
          contents,
          '(' + getElementBoundingBox.toString() + ')(' + JSON.stringify({ elementId: target.elementId, selector: target.selector }) + ')'
        )) as { x: number; y: number; width: number; height: number } | null;
        if (!box || box.width <= 0 || box.height <= 0) {
          throw new RpcError('ELEMENT_NOT_FOUND', 'Elemen referensi untuk klik koordinat tidak ditemukan atau tidak memiliki dimensi.');
        }
        clickX += box.x;
        clickY += box.y;
      }
      clickX = Math.round(clickX);
      clickY = Math.round(clickY);

      this.ensureDebuggerAndGuards(contents);
      const canUseCdp = contents.debugger.isAttached() && !this.window.isMinimized() && this.window.isVisible();

      for (let i = 0; i < repeatCount; i++) {
        signal?.throwIfAborted();
        await this.run(contents, `
          (() => {
            window.__heroClickDelivered = false;
            if (!window.__heroTrustedClickHook) {
              window.__heroTrustedClickHook = true;
              window.addEventListener('mousedown', (e) => { if (e && e.isTrusted) window.__heroClickDelivered = true; }, true);
              window.addEventListener('pointerdown', (e) => { if (e && e.isTrusted) window.__heroClickDelivered = true; }, true);
            }
          })()
        `);
        if (canUseCdp) {
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved', x: clickX, y: clickY, button: 'none', buttons: 0, pointerType: 'mouse',
          }).catch(() => {});
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mousePressed', x: clickX, y: clickY, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse',
          }).catch(() => {});
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseReleased', x: clickX, y: clickY, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse',
          }).catch(() => {});
        }
        await this.run(contents, `
          (() => {
            const x = ${clickX};
            const y = ${clickY};
            const cursor = document.getElementById('__hero_virtual_cursor__');
            const prevDisplay = cursor ? cursor.style.display : '';
            if (cursor) cursor.style.display = 'none';
            const el = document.elementFromPoint(x, y) || document.body || document.documentElement;
            window.__heroLastClickedEl = el;
            if (cursor) cursor.style.display = prevDisplay;
            if (!window.__heroClickDelivered && el) {
              const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 1 };
              if (typeof PointerEvent === 'function') {
                el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
              }
              el.dispatchEvent(new MouseEvent('mousedown', opts));
              if (typeof PointerEvent === 'function') {
                el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
              }
              el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
              el.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
            }
            return true;
          })()
        `);
        if (i < repeatCount - 1 && clickDelayMs > 0) {
          await delay(clickDelayMs, undefined, { signal });
        }
      }
      this.virtualMousePositions.set(this.activeTabId, { x: clickX, y: clickY });

      const feedback = await collectPostActionFeedback(target, Boolean(target.waitForStable));
      if (target.expect) {
        const verified = await this.verifyCondition(contents, target.expect, signal);
        if (verified) return { ok: true, status: 'verified', ...clickedExtra, ...feedback };
        return { ok: true, status: 'unverified', detail: 'Kondisi verifikasi yang diharapkan belum terpenuhi dalam batas waktu.', ...clickedExtra, ...feedback };
      }
      return { ok: true, ...clickedExtra, ...feedback };
    }

    let result: string | null = null;
    const deadline = Date.now() + 2000;
    while (true) {
      signal?.throwIfAborted();
      result = await this.run(contents, 
        '(' + clickPageElement.toString() + ')(' + JSON.stringify(target) + ')'
      );
      if (!result) break;
      if (result === 'ELEMENT_NOT_FOUND' || result === 'ELEMENT_NOT_INTERACTABLE') {
        if (Date.now() >= deadline) break;
        await delay(100, undefined, { signal }).catch(() => {});
        continue;
      }
      break;
    }

    let wasHealed = false;
    let healedSelector: string | undefined;
    if (result === 'ELEMENT_NOT_FOUND' && target.selector && target.autoHeal !== false) {
      const healed = await this.healer.heal(contents, target.selector);
      if (healed && healed.confidence >= 0.6 && healed.resolvedSelector !== target.selector) {
        result = await this.run(contents, 
          '(' + clickPageElement.toString() + ')(' + JSON.stringify({ selector: healed.resolvedSelector }) + ')'
        );
        if (!result) {
          wasHealed = true;
          healedSelector = healed.resolvedSelector;
        }
      }
    }

    assertPageAction(result);

    if (repeatCount > 1) {
      const effectiveTarget = wasHealed && healedSelector ? { selector: healedSelector } : target;
      for (let i = 1; i < repeatCount; i++) {
        signal?.throwIfAborted();
        if (clickDelayMs > 0) {
          await delay(clickDelayMs, undefined, { signal });
        }
        await this.run(
          contents,
          '(' + clickPageElement.toString() + ')(' + JSON.stringify(effectiveTarget) + ')'
        );
      }
    }

    const effectiveIntended = wasHealed && healedSelector ? { selector: healedSelector } : target;
    const feedback = await collectPostActionFeedback(effectiveIntended, Boolean(target.waitForStable));

    if (target.expect) {
      const verified = await this.verifyCondition(contents, target.expect, signal);
      if (verified) return { ok: true, status: 'verified', healed: wasHealed || undefined, ...clickedExtra, ...feedback };
      return { ok: true, status: 'unverified', detail: 'Kondisi verifikasi yang diharapkan belum terpenuhi dalam batas waktu.', healed: wasHealed || undefined, ...clickedExtra, ...feedback };
    }
    return { ok: true, healed: wasHealed || undefined, ...clickedExtra, ...feedback };
  }

  async type(target: string | { elementId?: number; selector?: string; autoHeal?: boolean }, text: string, options: { clear?: boolean; pressEnter?: boolean; expect?: ExpectCondition } = {}, signal?: AbortSignal): Promise<{ ok: true; status?: 'verified' | 'unverified'; detail?: string; healed?: boolean }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();

    let result: string | null = null;
    const deadline = Date.now() + 2000;
    while (true) {
      signal?.throwIfAborted();
      result = await this.run(contents, 
        '(' + fillPageInput.toString() + ')(' + JSON.stringify(target) + ',' + JSON.stringify(text) + ',' + Boolean(options.clear) + ')');
      if (!result) break;
      if (result === 'ELEMENT_NOT_FOUND' || result === 'ELEMENT_NOT_INTERACTABLE') {
        if (Date.now() >= deadline) break;
        await delay(100, undefined, { signal }).catch(() => {});
        continue;
      }
      break;
    }

    let wasHealed = false;
    const targetSelector = typeof target === 'string' ? target : target.selector;
    const autoHeal = typeof target === 'object' ? target.autoHeal !== false : true;

    if (result === 'ELEMENT_NOT_FOUND' && targetSelector && autoHeal) {
      const healed = await this.healer.heal(contents, targetSelector);
      if (healed && healed.confidence >= 0.6 && healed.resolvedSelector !== targetSelector) {
        result = await this.run(contents, 
          '(' + fillPageInput.toString() + ')(' + JSON.stringify({ selector: healed.resolvedSelector }) + ',' + JSON.stringify(text) + ',' + Boolean(options.clear) + ')');
        if (!result) wasHealed = true;
      }
    }

    assertPageAction(result);
    if (options.pressEnter) {
      signal?.throwIfAborted();
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    }
    if (options.expect) {
      const verified = await this.verifyCondition(contents, options.expect, signal);
      if (verified) return { ok: true, status: 'verified', healed: wasHealed || undefined };
      return { ok: true, status: 'unverified', detail: 'Kondisi verifikasi yang diharapkan belum terpenuhi dalam batas waktu.', healed: wasHealed || undefined };
    }
    return { ok: true, healed: wasHealed || undefined };
  }

  async selectOption(target: { elementId?: number; selector?: string }, option: { value?: string; text?: string; index?: number; expect?: ExpectCondition }, signal?: AbortSignal): Promise<{ ok: true; status?: 'verified' | 'unverified'; detail?: string }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    const result = await this.run(contents, 
      '(' + selectPageOption.toString() + ')(' + JSON.stringify(target) + ',' + JSON.stringify(option) + ')'
    );
    assertPageAction(result);
    if (option.expect) {
      const verified = await this.verifyCondition(contents, option.expect, signal);
      if (verified) return { ok: true, status: 'verified' };
      return { ok: true, status: 'unverified', detail: 'Kondisi verifikasi yang diharapkan belum terpenuhi dalam batas waktu.' };
    }
    return { ok: true };
  }

  async setCheckbox(target: { elementId?: number; selector?: string }, checked = true, options: { expect?: ExpectCondition } = {}, signal?: AbortSignal): Promise<{ ok: true; status?: 'verified' | 'unverified'; detail?: string }> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    const result = await this.run(contents, 
      '(' + setCheckboxState.toString() + ')(' + JSON.stringify(target) + ',' + Boolean(checked) + ')'
    );
    assertPageAction(result);
    if (options.expect) {
      const verified = await this.verifyCondition(contents, options.expect, signal);
      if (verified) return { ok: true, status: 'verified' };
      return { ok: true, status: 'unverified', detail: 'Kondisi verifikasi yang diharapkan belum terpenuhi dalam batas waktu.' };
    }
    return { ok: true };
  }

  async hover(target: { elementId?: number; selector?: string; text?: string }, signal?: AbortSignal): Promise<void> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    const result = await this.run(contents, 
      '(' + hoverPageElement.toString() + ')(' + JSON.stringify(target) + ')'
    );
    assertPageAction(result);
  }

  async pressKey(key: string, signal?: AbortSignal): Promise<void> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    contents.sendInputEvent({ type: 'keyDown', keyCode: key });
    contents.sendInputEvent({ type: 'keyUp', keyCode: key });
  }

  async getDOM(options: { format?: 'text' | 'html' | 'outline'; maxLength?: number } = {}): Promise<string> {
    const result = await this.run(this.getActiveWebContents(), 
      '(' + readSafePage.toString() + ')(' + JSON.stringify({ ...options, maxLength: Math.min(Math.max(options.maxLength ?? 30000, 1), 100000) }) + ')');
    return String(result || '');
  }

  async extract(selector: string, maxItems = 50): Promise<Array<{ text: string; tag: string; attributes: Record<string, string> }>> {
    return this.run(this.getActiveWebContents(), 
      '(' + readSafePage.toString() + ')(' + JSON.stringify({ selector, maxItems: Math.min(Math.max(maxItems, 1), 200) }) + ')');
  }

  async inspectForm(options: { formSelector?: string; formElementId?: number } = {}): Promise<ReturnType<typeof inspectPageForms>> {
    const contents = this.getActiveWebContents();
    const result = await this.run(contents, 
      '(' + inspectPageForms.toString() + ')(' + JSON.stringify(options) + ')'
    );
    return result as ReturnType<typeof inspectPageForms>;
  }

  async fillForm(options: {
    formSelector?: string;
    formElementId?: number;
    fields: Record<string, string | number | boolean>;
    submit?: boolean;
    validate?: boolean;
  }, signal?: AbortSignal): Promise<ReturnType<typeof fillPageForm>> {
    const contents = this.getActiveWebContents();
    signal?.throwIfAborted();
    const result = await this.run(contents, 
      '(' + fillPageForm.toString() + ')(' + JSON.stringify(options) + ')'
    );
    return result as ReturnType<typeof fillPageForm>;
  }

  async findElement(options: {
    query: string;
    role?: string;
    tag?: string;
    maxResults?: number;
  }): Promise<ReturnType<typeof findPageElements>> {
    const contents = this.getActiveWebContents();
    const result = await this.run(contents, 
      '(' + findPageElements.toString() + ')(' + JSON.stringify(options) + ')'
    );
    return result as ReturnType<typeof findPageElements>;
  }
}
