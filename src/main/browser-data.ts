import { RpcError, assertPageAction } from '../shared/rpc-error';
import { scrollPageArea } from './page-scroll';
import { extractRepeatedItems } from './page-list';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ExtractionSpec, Json } from '../shared/data-contracts';
import { convert, setPath } from './data/processing';
import { NetworkIntelligence } from './data/network-intelligence';
import { BrowserAutomation } from './browser-automation';

/** Console/network diagnostics, waiting, scrolling and structured extraction. */
export abstract class BrowserData extends BrowserAutomation {
  getConsoleLogs(options: {
    tabId?: string;
    level?: 'info' | 'warn' | 'error' | 'debug' | 'all';
    limit?: number;
    clear?: boolean;
  } = {}) {
    const tabId = options.tabId || this.currentTabId();
    return this.consoleMonitor.getLogs({ ...options, tabId });
  }

  getNetworkActivity(options: {
    filter?: string;
    onlyFailed?: boolean;
    limit?: number;
  } = {}) {
    return this.network.getActivity(options);
  }

  readNetworkRequests(options: {
    urlPattern?: string;
    method?: string;
    resourceType?: string;
    statusMin?: number;
    statusMax?: number;
    onlyFailed?: boolean;
    limit?: number;
    includeHeaders?: boolean;
    includeBody?: boolean;
    maxBodyLength?: number;
    redactUrls?: boolean;
    activeTabOnly?: boolean;
    clear?: boolean;
  } = {}) {
    let contentsId: number | undefined;
    if (options.activeTabOnly) {
      const tab = this.active();
      if (tab.view && !tab.view.webContents.isDestroyed()) {
        contentsId = tab.view.webContents.id;
      }
    }
    return this.network.readRequests({
      urlPattern: options.urlPattern,
      method: options.method,
      resourceType: options.resourceType,
      statusMin: options.statusMin,
      statusMax: options.statusMax,
      onlyFailed: options.onlyFailed,
      limit: options.limit,
      includeHeaders: options.includeHeaders,
      includeBody: options.includeBody,
      maxBodyLength: options.maxBodyLength,
      redactUrls: options.redactUrls,
      contentsId,
      clear: options.clear,
    });
  }

  getNetwork(): NetworkIntelligence {
    return this.network;
  }

  async waitFor(options: {
    ms?: number;
    selector?: string;
    text?: string;
    state?: 'visible' | 'hidden' | 'attached' | 'detached';
    networkIdle?: boolean;
    layoutStable?: boolean;
    scrollStable?: boolean;
    expression?: string;
    timeoutMs?: number;
  }, signal?: AbortSignal): Promise<boolean> {
    if (options.ms && options.ms > 0) {
      await delay(Math.min(options.ms!, 60_000), undefined, { signal });
      if (!options.selector && !options.text && !options.expression && !options.networkIdle && !options.layoutStable && !options.scrollStable) {
        return true;
      }
    }
    const timeout = Math.min(Math.max(options.timeoutMs ?? 10_000, 500), 60_000);
    const start = Date.now();
    const contents = this.getActiveWebContents();
    const state = options.state || 'visible';
    const hasDomCondition = Boolean(options.selector || options.text || options.expression);

    if (hasDomCondition) {
      let domMet = false;
      while (Date.now() - start < timeout) {
        signal?.throwIfAborted();
        if (contents.isDestroyed() || contents.isCrashed()) {
          throw new RpcError('PAGE_CRASHED', 'Halaman browser mengalami crash.');
        }

        const conditionMet = await this.run(contents, `
          (() => {
            if (${JSON.stringify(options.expression || '')}) {
              try {
                if (!Boolean(eval(${JSON.stringify(options.expression)}))) return false;
              } catch {
                return false;
              }
            }

            if (${JSON.stringify(options.selector || '')}) {
              const el = document.querySelector(${JSON.stringify(options.selector || '')});
              const state = ${JSON.stringify(state)};
              if (state === 'attached') {
                if (!el) return false;
              } else if (state === 'detached') {
                if (el) return false;
              } else if (!el) {
                if (state !== 'hidden') return false;
              } else {
                const style = window.getComputedStyle(el);
                const isBodyOrHtml = el === document.body || el === document.documentElement;
                const hasSize = isBodyOrHtml || (el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
                const isVisible = style.display !== 'none' &&
                                  style.visibility !== 'hidden' &&
                                  style.visibility !== 'collapse' &&
                                  style.opacity !== '0' &&
                                  hasSize;
                if (state === 'visible' && !isVisible) return false;
                if (state === 'hidden' && isVisible) return false;
              }
            }

            if (${JSON.stringify(options.text || '')}) {
              const hasText = Boolean(document.body && (document.body.innerText || document.body.textContent || '').includes(${JSON.stringify(options.text || '')}));
              if (!hasText) return false;
            }

            return true;
          })()
        `).catch(() => false);

        if (conditionMet) {
          domMet = true;
          break;
        }
        await delay(100, undefined, { signal });
      }
      if (!domMet) {
        throw new RpcError('TIMEOUT', 'Kondisi yang ditunggu belum terpenuhi.');
      }
    }

    if (options.networkIdle) {
      const remaining = Math.max(500, timeout - (Date.now() - start));
      const idleOk = await this.network.waitForIdle({ idleTimeMs: 500, timeoutMs: remaining }, signal);
      if (!idleOk) return false;
    }

    if (options.layoutStable || options.scrollStable) {
      const remaining = Math.max(300, timeout - (Date.now() - start));
      const settled = await this.waitForScrollSettle(
        contents,
        { timeoutMs: remaining, requireIdleWhenStationary: true },
        signal
      );
      if (!settled) {
        throw new RpcError('TIMEOUT', 'Batas waktu menunggu posisi scroll/layout stabil terlampaui.');
      }
    }

    return true;
  }

  /**
   * Scrolls the page, or with elementId/selector/text the nearest scrollable container
   * around that element (e.g. a TikTok comment panel that scrolls separately).
   */
  async scroll(options: { direction?: 'up' | 'down' | 'top' | 'bottom'; amount?: number; elementId?: number; selector?: string; text?: string }):
    Promise<{ ok: true; url: string; target: 'page' | 'element'; before: number; after: number; max: number; atStart: boolean; atEnd: boolean }> {
    const result = await this.run(this.getActiveWebContents(), '(' + scrollPageArea.toString() + ')(' + JSON.stringify(options) + ')') as ReturnType<typeof scrollPageArea>;
    if ('error' in result) {
      if (result.error === 'ELEMENT_NOT_FOUND') throw new RpcError('ELEMENT_NOT_FOUND', 'Elemen target scroll tidak ditemukan. Pakai teks yang terlihat di dalam panel (mis. "466 comments") atau elementId dari browser_observe.');
      assertPageAction(result.error);
    }
    return { ok: true, url: this.getActiveWebContents().getURL(), ...(result as Exclude<typeof result, { error: string }>) };
  }

  /** Repeating items (comments, results, posts) near a target, as text lines per item. */
  async extractList(options: { elementId?: number; selector?: string; text?: string; maxItems?: number }) {
    const result = await this.run(this.getActiveWebContents(), '(' + extractRepeatedItems.toString() + ')(' + JSON.stringify(options) + ')') as ReturnType<typeof extractRepeatedItems>;
    if ('error' in result) {
      if (result.error === 'ELEMENT_NOT_FOUND') throw new RpcError('ELEMENT_NOT_FOUND', 'Penanda daftar tidak ditemukan. Pakai teks yang terlihat di dalam panel (mis. "466 comments").');
      assertPageAction(result.error);
    }
    return { url: this.getActiveWebContents().getURL(), ...(result as Exclude<typeof result, { error: string }>) };
  }

  async extractSchema(schema: ExtractionSpec): Promise<Record<string, Json>[]> {
    const contents = this.getActiveWebContents();
    const currentUrl = contents.getURL() || 'http://localhost';
    const rawRows = await this.run(contents, `
      (() => {
        const rowSelector = ${JSON.stringify(schema.rowSelector)};
        const fields = ${JSON.stringify(schema.fields)};
        const maxItems = ${Math.min(schema.maxItems, 200)};
        let rowElements = [];
        try {
          rowElements = Array.from(document.querySelectorAll(rowSelector)).slice(0, maxItems);
        } catch {
          rowElements = [];
        }
        return rowElements.map(row => {
          const item = {};
          for (const field of fields) {
            let el = null;
            if (field.selector && field.selector.trim()) {
              try { el = row.querySelector(field.selector); } catch {}
            } else {
              el = row;
            }
            if (!el) {
              item[field.path] = null;
              continue;
            }
            if (field.attribute) {
              item[field.path] = el.getAttribute(field.attribute);
            } else {
              item[field.path] = (el.innerText || el.textContent || '').trim();
            }
          }
          return item;
        });
      })()
    `) as Record<string, string | null>[];

    const results: Record<string, Json>[] = [];
    for (const raw of rawRows) {
      const rowObj: Record<string, Json> = {};
      for (const field of schema.fields) {
        const rawVal = raw[field.path] ?? null;
        const parsed = convert(rawVal, field, currentUrl);
        setPath(rowObj, field.path, parsed);
      }
      results.push(rowObj);
    }
    return results;
  }

  async discoverLinks(keyword = '', limit = 50): Promise<Array<{ url: string; text: string; title: string }>> {
    const contents = this.getActiveWebContents();
    const links = await this.run(contents, `
      (() => {
        const kw = ${JSON.stringify(keyword.toLowerCase().trim())};
        const lim = ${Math.min(Math.max(limit, 1), 200)};
        const anchors = Array.from(document.querySelectorAll('a[href]'));
        const results = [];
        const seen = new Set();
        for (const a of anchors) {
          const href = a.href;
          if (!href || (!href.startsWith('http://') && !href.startsWith('https://'))) continue;
          const text = (a.innerText || a.textContent || '').trim();
          const title = a.title || '';
          if (kw) {
            const match = href.toLowerCase().includes(kw) || text.toLowerCase().includes(kw) || title.toLowerCase().includes(kw);
            if (!match) continue;
          }
          if (seen.has(href)) continue;
          seen.add(href);
          results.push({ url: href, text: text.slice(0, 300), title: title.slice(0, 300) });
          if (results.length >= lim) break;
        }
        return results;
      })()
    `) as Array<{ url: string; text: string; title: string }>;
    return links;
  }
}
