import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { NetworkRecord, NetworkRecipe, Json } from '../../shared/data-contracts';
import { redactText } from '../../shared/redaction';
import { RpcError } from '../../shared/rpc-error';

interface PendingNetworkEntry extends Partial<NetworkRecord> {
  contentsId?: number;
  frameId?: string;
  loaderId?: string;
}

const MAX_PENDING_AGE_MS = 60_000;
const MAX_RECORDS = 500;

export class NetworkIntelligence {
  private readonly records: NetworkRecord[] = [];
  private readonly pendingRequests = new Map<string, PendingNetworkEntry>();
  private readonly recipes = new Map<string, NetworkRecipe>();
  private readonly attachedIds = new Set<number>();
  private readonly contentsMap = new Map<number, WebContents>();
  private currentAction = '';

  setAction(action: string): void {
    this.currentAction = action;
  }

  clearPendingForContents(contentsId: number): void {
    for (const [key, pending] of this.pendingRequests.entries()) {
      if (pending.contentsId === contentsId) {
        this.pendingRequests.delete(key);
      }
    }
  }

  private pruneStalePending(now = Date.now()): void {
    for (const [key, pending] of this.pendingRequests.entries()) {
      const age = now - (pending.timestamp || now);
      if (age > MAX_PENDING_AGE_MS) {
        this.pendingRequests.delete(key);
      }
    }
  }

  attach(contents: WebContents, forceReenable = false): void {
    const id = contents.id;
    if (this.attachedIds.has(id)) {
      if (forceReenable && !contents.isDestroyed()) {
        try {
          if (!contents.debugger.isAttached()) {
            contents.debugger.attach('1.3');
          }
          contents.debugger.sendCommand('Network.enable', { maxPostDataSize: 65536 }).catch(() => {});
        } catch {}
      }
      return;
    }

    try {
      if (!contents.debugger.isAttached()) {
        contents.debugger.attach('1.3');
      }
      contents.debugger.sendCommand('Network.enable', { maxPostDataSize: 65536 }).catch(() => {});
      this.attachedIds.add(id);
      this.contentsMap.set(id, contents);

      contents.debugger.on('message', (_event, method, params: any) => {
        try {
          if (method === 'Network.requestWillBeSent') {
            const reqId = String(params.requestId);
            const url = String(params.request?.url || '');
            // When top-level document navigation starts, clear older pending requests for this tab
            if (params.type === 'Document' && (!params.frameId || params.Initiator?.type === 'other')) {
              for (const [k, existing] of this.pendingRequests.entries()) {
                if (existing.contentsId === id && existing.loaderId && params.loaderId && existing.loaderId !== String(params.loaderId)) {
                  this.pendingRequests.delete(k);
                }
              }
            }
            if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('devtools:')) {
              return;
            }
            this.pendingRequests.set(reqId, {
              id: randomUUID(),
              requestId: reqId,
              contentsId: id,
              frameId: params.frameId ? String(params.frameId) : undefined,
              loaderId: params.loaderId ? String(params.loaderId) : undefined,
              url,
              method: params.request.method,
              resourceType: typeof params.type === 'string' ? params.type : undefined,
              requestHeaders: params.request.headers || {},
              postData: params.request.postData,
              timestamp: Date.now(),
              lastAction: this.currentAction || undefined,
            });
          } else if (method === 'Network.responseReceived') {
            const reqId = String(params.requestId);
            const pending = this.pendingRequests.get(reqId);
            if (pending) {
              pending.status = params.response.status;
              pending.mimeType = params.response.mimeType || '';
              pending.responseHeaders = params.response.headers || {};
            }
          } else if (method === 'Network.loadingFinished') {
            const reqId = String(params.requestId);
            const pending = this.pendingRequests.get(reqId);
            if (!pending || !pending.url) return;

            const durationMs = Date.now() - (pending.timestamp || Date.now());
            if (typeof params.encodedDataLength === 'number' && Number.isFinite(params.encodedDataLength)) {
              pending.encodedDataLength = params.encodedDataLength;
            }
            const mime = (pending.mimeType || '').toLowerCase();
            const isStaticAsset = mime.includes('javascript') || mime.includes('ecmascript') || mime.includes('css') || mime.includes('html') || mime.includes('image/') || mime.includes('font/') || mime.includes('audio/') || mime.includes('video/') || mime.includes('wasm');
            const isJsonLike = mime.includes('json') || mime.includes('graphql');
            const isCapturableText = !isStaticAsset && (isJsonLike || mime.includes('text/plain') || mime.includes('xml') || mime.includes('csv'));

            // Only fetch response bodies over CDP for JSON/API/text payloads, avoiding multi-MB static JS/CSS/HTML transfers
            if (isCapturableText) {
              contents.debugger.sendCommand('Network.getResponseBody', { requestId: reqId })
                .then((bodyRes: any) => {
                  let bodyStr = bodyRes.body || '';
                  if (bodyRes.base64Encoded) {
                    try {
                      bodyStr = Buffer.from(bodyStr, 'base64').toString('utf8');
                    } catch {}
                  }

                  let jsonBody: Json | undefined = undefined;
                  const trimmed = bodyStr.trimStart();
                  if (isJsonLike || trimmed.startsWith('{') || trimmed.startsWith('[')) {
                    try {
                      jsonBody = JSON.parse(bodyStr);
                    } catch {}
                  }

                  const completeRecord: NetworkRecord = {
                    id: pending.id || randomUUID(),
                    requestId: reqId,
                    contentsId: pending.contentsId ?? id,
                    url: pending.url || '',
                    method: pending.method || 'GET',
                    status: pending.status || 200,
                    mimeType: pending.mimeType || mime,
                    ...(pending.resourceType ? { resourceType: pending.resourceType } : {}),
                    ...(pending.encodedDataLength !== undefined ? { encodedDataLength: pending.encodedDataLength } : {}),
                    requestHeaders: pending.requestHeaders || {},
                    responseHeaders: pending.responseHeaders || {},
                    postData: pending.postData,
                    body: bodyStr.slice(0, 50000),
                    jsonBody: jsonBody,
                    timestamp: pending.timestamp || Date.now(),
                    durationMs,
                    lastAction: pending.lastAction,
                  };

                  this.addRecord(completeRecord);
                  this.pendingRequests.delete(reqId);
                })
                .catch(() => {
                  this.finalizePending(pending, reqId, durationMs);
                });
            } else {
              this.finalizePending(pending, reqId, durationMs);
            }
          } else if (method === 'Network.loadingFailed') {
            const reqId = String(params.requestId);
            const pending = this.pendingRequests.get(reqId);
            if (pending) {
              const durationMs = Date.now() - (pending.timestamp || Date.now());
              this.finalizePending({
                ...pending,
                status: 0,
                mimeType: params.errorText || 'failed',
              }, reqId, durationMs);
            }
            this.pendingRequests.delete(reqId);
          }
        } catch {}
      });

      contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
          this.clearPendingForContents(id);
        }
      });

      contents.on('destroyed', () => {
        this.attachedIds.delete(id);
        this.contentsMap.delete(id);
        this.clearPendingForContents(id);
      });
    } catch {}
  }

  private finalizePending(pending: PendingNetworkEntry, reqId: string, durationMs: number): void {
    const rec: NetworkRecord = {
      id: pending.id || randomUUID(),
      requestId: reqId,
      ...(pending.contentsId !== undefined ? { contentsId: pending.contentsId } : {}),
      url: pending.url || '',
      method: pending.method || 'GET',
      status: pending.status || 200,
      mimeType: pending.mimeType || 'unknown',
      ...(pending.resourceType ? { resourceType: pending.resourceType } : {}),
      ...(pending.encodedDataLength !== undefined ? { encodedDataLength: pending.encodedDataLength } : {}),
      requestHeaders: pending.requestHeaders || {},
      responseHeaders: pending.responseHeaders || {},
      postData: pending.postData,
      timestamp: pending.timestamp || Date.now(),
      durationMs,
      lastAction: pending.lastAction,
    };
    this.addRecord(rec);
    this.pendingRequests.delete(reqId);
  }

  private addRecord(record: NetworkRecord): void {
    this.records.unshift(record);
    if (this.records.length > MAX_RECORDS) {
      this.records.length = MAX_RECORDS;
    }
  }

  clearRequests(contentsId?: number): number {
    if (contentsId === undefined) {
      const count = this.records.length;
      this.records.length = 0;
      return count;
    }
    let removed = 0;
    for (let i = this.records.length - 1; i >= 0; i--) {
      if (this.records[i]?.contentsId === contentsId) {
        this.records.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }

  readRequests(options: {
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
    contentsId?: number;
    clear?: boolean;
  } = {}) {
    const totalRecorded = this.records.length;
    const inflightCount = this.getInflightCount(options.contentsId);
    let filtered = this.records.slice();

    if (options.contentsId !== undefined) {
      filtered = filtered.filter(r => r.contentsId === undefined || r.contentsId === options.contentsId);
    }
    if (options.urlPattern && options.urlPattern.trim()) {
      const raw = options.urlPattern.trim();
      const lower = raw.toLowerCase();
      let regex: RegExp | null = null;
      const slashMatch = raw.match(/^\/(.+)\/([a-z]*)$/);
      try {
        regex = slashMatch ? new RegExp(slashMatch[1]!, slashMatch[2] || 'i') : new RegExp(raw, 'i');
      } catch {
        regex = null;
      }
      filtered = filtered.filter(r => {
        if (r.url.toLowerCase().includes(lower)) return true;
        return regex ? regex.test(r.url) : false;
      });
    }
    if (options.method && options.method.trim()) {
      const m = options.method.trim().toUpperCase();
      filtered = filtered.filter(r => r.method.toUpperCase() === m);
    }
    if (options.resourceType && options.resourceType.trim()) {
      const rt = options.resourceType.trim().toLowerCase();
      filtered = filtered.filter(r =>
        (r.resourceType || '').toLowerCase() === rt ||
        r.mimeType.toLowerCase().includes(rt)
      );
    }
    if (options.statusMin !== undefined) {
      filtered = filtered.filter(r => r.status >= options.statusMin!);
    }
    if (options.statusMax !== undefined) {
      filtered = filtered.filter(r => r.status <= options.statusMax!);
    }
    if (options.onlyFailed) {
      filtered = filtered.filter(r => r.status === 0 || r.status >= 400);
    }

    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const maxBodyLen = Math.min(Math.max(options.maxBodyLength ?? 20000, 100), 50000);
    const includeHeaders = Boolean(options.includeHeaders);
    const includeBody = Boolean(options.includeBody);
    const redactUrls = options.redactUrls === true;

    const requests = filtered.slice(0, limit).map(r => ({
      id: r.id,
      requestId: r.requestId,
      url: redactUrls ? redactText(r.url) : r.url,
      method: r.method,
      status: r.status,
      mimeType: r.mimeType,
      ...(r.resourceType ? { resourceType: r.resourceType } : {}),
      ...(r.encodedDataLength !== undefined ? { encodedDataLength: r.encodedDataLength } : {}),
      timestamp: r.timestamp,
      durationMs: r.durationMs,
      ...(includeHeaders ? {
        requestHeaders: r.requestHeaders || {},
        responseHeaders: r.responseHeaders || {},
      } : {}),
      ...(includeBody ? {
        ...(r.postData !== undefined ? { postData: r.postData.slice(0, maxBodyLen) } : {}),
        ...(r.body !== undefined ? { body: r.body.slice(0, maxBodyLen) } : {}),
        ...(r.jsonBody !== undefined ? { jsonBody: r.jsonBody } : {}),
      } : {}),
    }));

    if (options.clear) {
      this.clearRequests(options.contentsId);
    }

    return {
      requests,
      totalRecorded,
      returnedCount: requests.length,
      inflightCount,
      ...(options.clear ? { cleared: true } : {}),
    };
  }

  async getResponseBodyBuffer(requestIdOrRecordId: string): Promise<{ buffer: Buffer; mimeType: string; url: string }> {
    const rec = this.records.find(r => r.requestId === requestIdOrRecordId || r.id === requestIdOrRecordId);
    if (!rec) {
      throw new RpcError('REQUEST_NOT_FOUND', `Network request "${requestIdOrRecordId}" tidak ditemukan di buffer.`);
    }
    const contents = rec.contentsId !== undefined ? this.contentsMap.get(rec.contentsId) : undefined;
    if (contents && !contents.isDestroyed() && contents.debugger.isAttached()) {
      try {
        const bodyRes = (await contents.debugger.sendCommand('Network.getResponseBody', {
          requestId: rec.requestId,
        })) as { body?: string; base64Encoded?: boolean };
        if (bodyRes && typeof bodyRes.body === 'string') {
          const buffer = bodyRes.base64Encoded
            ? Buffer.from(bodyRes.body, 'base64')
            : Buffer.from(bodyRes.body, 'utf8');
          return { buffer, mimeType: rec.mimeType || 'application/octet-stream', url: rec.url };
        }
      } catch {
        // Fall through to cached text body if CDP evicted the response buffer.
      }
    }
    if (rec.body !== undefined) {
      return {
        buffer: Buffer.from(rec.body, 'utf8'),
        mimeType: rec.mimeType || 'text/plain',
        url: rec.url,
      };
    }
    throw new RpcError('BODY_UNAVAILABLE', 'Body respons tidak lagi tersedia di buffer Chromium. Gunakan browser_save_binary dengan url atau tangkap ulang request.');
  }

  getRequests(filter = '', limit = 50): NetworkRecord[] {
    const f = filter.toLowerCase().trim();
    let res = this.records;
    if (f) {
      res = res.filter(r => r.url.toLowerCase().includes(f) || r.method.toLowerCase().includes(f) || r.mimeType.toLowerCase().includes(f));
    }
    return res.slice(0, Math.min(limit, 200));
  }

  getRecipe(requestId?: string): NetworkRecipe {
    let target = requestId ? this.records.find(r => r.requestId === requestId || r.id === requestId) : undefined;
    if (!target) {
      // Prioritaskan endpoint API JSON terbaru
      target = this.records.find(r => (r.mimeType.includes('json') || r.url.includes('/api/')) && r.status >= 200 && r.status < 300);
    }
    if (!target) {
      target = this.records[0];
    }
    if (!target) {
      throw new Error('Belum ada data network request yang terekam.');
    }

    const recipe: NetworkRecipe = {
      id: randomUUID(),
      name: 'Recipe ' + new URL(target.url).pathname,
      urlPattern: target.url.split('?')[0] + '(?.*)?',
      method: target.method,
      headers: { ...target.requestHeaders },
      postPayloadTemplate: target.postData,
      responseExtractionPath: target.jsonBody ? '$' : undefined,
      createdAt: new Date().toISOString(),
    };

    this.recipes.set(recipe.id, recipe);
    return recipe;
  }

  async replayRecipe(recipeId: string, params: Record<string, Json> = {}): Promise<{ status: number; durationMs: number; data: Json }> {
    const recipe = this.recipes.get(recipeId);
    if (!recipe) throw new Error('Resep network tidak ditemukan: ' + recipeId);

    const start = Date.now();
    let targetUrl = recipe.urlPattern.replace(/\(\?\.\*\)\?/, '');
    if (Object.keys(params).length > 0 && !targetUrl.includes('?')) {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== null && v !== undefined) sp.set(k, String(v));
      }
      targetUrl += '?' + sp.toString();
    }

    const res = await fetch(targetUrl, {
      method: recipe.method,
      headers: recipe.headers,
      body: recipe.method !== 'GET' && recipe.postPayloadTemplate ? recipe.postPayloadTemplate : undefined,
    });

    const text = await res.text();
    let json: Json = text;
    try { json = JSON.parse(text); } catch {}

    return {
      status: res.status,
      durationMs: Date.now() - start,
      data: json,
    };
  }

  findJsonPayloads(keyword = ''): Array<{ url: string; matchCount: number; data: Json }> {
    const kw = keyword.toLowerCase().trim();
    const results: Array<{ url: string; matchCount: number; data: Json }> = [];

    for (const r of this.records) {
      if (r.jsonBody) {
        const str = JSON.stringify(r.jsonBody).toLowerCase();
        if (!kw || str.includes(kw)) {
          results.push({
            url: r.url,
            matchCount: kw ? (str.split(kw).length - 1) : 1,
            data: r.jsonBody,
          });
        }
      }
    }
    return results;
  }

  getInflightCount(contentsId?: number): number {
    this.pruneStalePending();
    let count = 0;
    for (const req of this.pendingRequests.values()) {
      if (contentsId !== undefined && req.contentsId !== undefined && req.contentsId !== contentsId) continue;
      const url = req.url || '';
      if (!url.startsWith('data:') && !url.startsWith('blob:') && !url.startsWith('devtools:')) {
        count++;
      }
    }
    return count;
  }

  getInflightRequests(contentsId?: number): Array<{ id: string; url: string; method: string; durationMs: number }> {
    const now = Date.now();
    this.pruneStalePending(now);
    const result: Array<{ id: string; url: string; method: string; durationMs: number }> = [];
    for (const req of this.pendingRequests.values()) {
      if (contentsId !== undefined && req.contentsId !== undefined && req.contentsId !== contentsId) continue;
      const url = req.url || '';
      if (!url.startsWith('data:') && !url.startsWith('blob:') && !url.startsWith('devtools:')) {
        result.push({
          id: req.id || req.requestId || '',
          url: redactText(url),
          method: req.method || 'GET',
          durationMs: now - (req.timestamp || now),
        });
      }
    }
    return result;
  }

  getFailedRequests(limit = 50): Array<{ id: string; url: string; method: string; status: number; mimeType: string; durationMs: number }> {
    const failed = this.records.filter(r => r.status === 0 || r.status >= 400);
    return failed.slice(0, Math.min(limit, 200)).map(r => ({
      id: r.id,
      url: redactText(r.url),
      method: r.method,
      status: r.status,
      mimeType: r.mimeType,
      durationMs: r.durationMs,
    }));
  }

  getActivity(options: { filter?: string; onlyFailed?: boolean; limit?: number } = {}) {
    const inflight = this.getInflightRequests();
    const failed = this.getFailedRequests(options.limit ?? 50);
    let recent = this.records;
    if (options.filter) {
      const f = options.filter.toLowerCase().trim();
      recent = recent.filter(r => r.url.toLowerCase().includes(f) || r.method.toLowerCase().includes(f));
    }
    if (options.onlyFailed) {
      recent = recent.filter(r => r.status === 0 || r.status >= 400);
    }
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const recentRequests = recent.slice(0, limit).map(r => ({
      id: r.id,
      url: redactText(r.url),
      method: r.method,
      status: r.status,
      mimeType: r.mimeType,
      durationMs: r.durationMs,
    }));

    return {
      inflightCount: inflight.length,
      inflightRequests: inflight,
      failedRequests: failed,
      recentRequests,
      summary: {
        totalRecorded: this.records.length,
        inflightCount: inflight.length,
        failedCount: this.records.filter(r => r.status === 0 || r.status >= 400).length,
      },
    };
  }

  async waitForIdle(options: { idleTimeMs?: number; timeoutMs?: number; maxInflight?: number } = {}, signal?: AbortSignal): Promise<boolean> {
    const idleTime = Math.min(Math.max(options.idleTimeMs ?? 500, 100), 10000);
    const timeout = Math.min(Math.max(options.timeoutMs ?? 10000, 500), 60000);
    const maxInflight = options.maxInflight ?? 0;
    const start = Date.now();
    let idleStart: number | null = null;

    while (Date.now() - start < timeout) {
      signal?.throwIfAborted();
      const currentInflight = this.getInflightCount();
      if (currentInflight <= maxInflight) {
        if (idleStart === null) {
          idleStart = Date.now();
        } else if (Date.now() - idleStart >= idleTime) {
          return true;
        }
      } else {
        idleStart = null;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    throw new RpcError('TIMEOUT', 'Batas waktu menunggu network idle terlampaui.');
  }
}
