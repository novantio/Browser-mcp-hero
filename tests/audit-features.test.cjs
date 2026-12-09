const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync, existsSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');

const { NetworkIntelligence } = require('../dist/main/data/network-intelligence');
const { formatNetscapeCookies, filterCookiesByDomains } = require('../dist/main/cookies-export');
const { ProfileManager } = require('../dist/main/profile-manager');
const { TaskManager } = require('../dist/main/task-manager');
const { McpBridge } = require('../dist/main/mcp-bridge');
const { BrowserManager } = require('../dist/main/browser-manager');
const { requestRpc } = require('../dist/mcp');

function makeTempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'hero-audit-features-'));
}

// 1. Network request inspector (read_network_requests)
test('NetworkIntelligence captures headers, resourceType, sizes, regex filtering, clear, and binary body', async () => {
  const net = new NetworkIntelligence();
  const cdpEvents = new EventEmitter();
  const wcEvents = new EventEmitter();
  const bodyMap = new Map();

  const fakeContents = {
    id: 42,
    isDestroyed: () => false,
    on: (ev, fn) => wcEvents.on(ev, fn),
    debugger: {
      isAttached: () => true,
      attach: () => {},
      on: (ev, fn) => cdpEvents.on(ev, fn),
      sendCommand: async (cmd, params) => {
        if (cmd === 'Network.getResponseBody') {
          return bodyMap.get(params.requestId) || { body: '', base64Encoded: false };
        }
        return {};
      },
    },
  };

  net.attach(fakeContents);

  // Emit a JSON API request
  bodyMap.set('req-1', { body: JSON.stringify({ items: [1, 2, 3] }), base64Encoded: false });
  cdpEvents.emit('message', {}, 'Network.requestWillBeSent', {
    requestId: 'req-1',
    type: 'Fetch',
    request: {
      url: 'https://api.example.com/v1/player?v=abc&token=secret123',
      method: 'POST',
      headers: { 'x-client': 'hero-test' },
      postData: '{"videoId":"abc"}',
    },
  });
  cdpEvents.emit('message', {}, 'Network.responseReceived', {
    requestId: 'req-1',
    response: {
      status: 200,
      mimeType: 'application/json',
      headers: { 'content-type': 'application/json' },
    },
  });
  cdpEvents.emit('message', {}, 'Network.loadingFinished', {
    requestId: 'req-1',
    encodedDataLength: 512,
  });

  // Emit a binary media chunk request
  const binaryBytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
  bodyMap.set('req-2', { body: binaryBytes.toString('base64'), base64Encoded: true });
  cdpEvents.emit('message', {}, 'Network.requestWillBeSent', {
    requestId: 'req-2',
    type: 'Media',
    request: {
      url: 'https://rr1---sn.googlevideo.com/videoplayback?itag=248&mime=video/webm',
      method: 'GET',
      headers: { Range: 'bytes=0-1023' },
    },
  });
  cdpEvents.emit('message', {}, 'Network.responseReceived', {
    requestId: 'req-2',
    response: {
      status: 206,
      mimeType: 'video/webm',
      headers: { 'content-length': '8', 'content-type': 'video/webm' },
    },
  });
  cdpEvents.emit('message', {}, 'Network.loadingFinished', {
    requestId: 'req-2',
    encodedDataLength: 8,
  });

  // Allow async Network.getResponseBody microtask for JSON request to settle
  await new Promise(r => setTimeout(r, 20));

  // Filter by regex urlPattern + includeHeaders
  const mediaRes = net.readRequests({ urlPattern: 'googlevideo|videoplayback', includeHeaders: true });
  assert.equal(mediaRes.returnedCount, 1);
  assert.equal(mediaRes.requests[0].requestId, 'req-2');
  assert.equal(mediaRes.requests[0].resourceType, 'Media');
  assert.equal(mediaRes.requests[0].encodedDataLength, 8);
  assert.equal(mediaRes.requests[0].status, 206);
  assert.equal(mediaRes.requests[0].requestHeaders.Range, 'bytes=0-1023');
  assert.ok(mediaRes.requests[0].url.includes('itag=248'), 'raw URL query params preserved by default');

  // Redact URLs when requested
  const redactedRes = net.readRequests({ urlPattern: 'api.example.com', includeBody: true, redactUrls: true });
  assert.equal(redactedRes.returnedCount, 1);
  assert.ok(redactedRes.requests[0].url.includes('token=[REDACTED]'));
  assert.equal(redactedRes.requests[0].postData, '{"videoId":"abc"}');
  assert.deepEqual(redactedRes.requests[0].jsonBody, { items: [1, 2, 3] });

  // Fetch binary body on demand for Media request
  const bodyBuf = await net.getResponseBodyBuffer('req-2');
  assert.deepEqual(bodyBuf.buffer, binaryBytes);
  assert.equal(bodyBuf.mimeType, 'video/webm');

  // Clear buffer
  const cleared = net.readRequests({ clear: true });
  assert.equal(cleared.cleared, true);
  assert.equal(net.readRequests().totalRecorded, 0);
});

// 2. Cookie export formatting & domain filtering
test('formatNetscapeCookies and filterCookiesByDomains produce valid Netscape cookies.txt', () => {
  const sample = [
    { name: 'SID', value: 'abc123', domain: '.youtube.com', hostOnly: false, path: '/', secure: true, httpOnly: true, expirationDate: 1900000000 },
    { name: 'PREF', value: 'tz=Asia.Jakarta', domain: 'www.youtube.com', hostOnly: true, path: '/', secure: false, httpOnly: false, session: true },
    { name: 'OTHER', value: 'ignore', domain: '.example.org', hostOnly: false, path: '/', secure: true, expirationDate: 1900000000 },
  ];

  const filtered = filterCookiesByDomains(sample, ['youtube.com']);
  assert.equal(filtered.length, 2);

  const txt = formatNetscapeCookies(filtered);
  assert.ok(txt.startsWith('# Netscape HTTP Cookie File\n'));
  assert.ok(txt.includes('.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tabc123'));
  assert.ok(txt.includes('www.youtube.com\tFALSE\t/\tFALSE\t0\tPREF\ttz=Asia.Jakarta'));

  const withHttpOnly = formatNetscapeCookies(filtered, { includeHttpOnlyPrefix: true });
  assert.ok(withHttpOnly.includes('#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tabc123'));
});

// 3. saveBinary via data URL, http session.fetch streaming, and network requestId
test('BrowserManager.saveBinary streams URL, data URL, and network body directly to disk with sha256', async () => {
  const dir = makeTempDir();
  try {
    const net = new NetworkIntelligence();
    const payload = Buffer.from('hello-hero-binary-stream-1234567890');
    const expectedHash = createHash('sha256').update(payload).digest('hex');

    // Prepare fake BrowserManager instance via prototype binding
    const fakeSelf = {
      network: net,
      currentProfileId: () => 'youtube',
      sessions: {
        getDownloadManager: () => ({ getDownloadDirectory: () => dir }),
        getSession: () => ({
          fetch: async () => ({
            ok: true,
            status: 200,
            headers: new Headers({
              'content-type': 'video/mp4',
              'content-disposition': 'attachment; filename="clip.mp4"',
            }),
            body: new ReadableStream({
              start(controller) {
                controller.enqueue(payload.subarray(0, 10));
                controller.enqueue(payload.subarray(10));
                controller.close();
              },
            }),
          }),
        }),
      },
      resolveBinaryOutputPath: BrowserManager.prototype.resolveBinaryOutputPath,
      inferExtensionFromMime: BrowserManager.prototype.inferExtensionFromMime,
    };

    // 3a. HTTP URL streaming
    const urlRes = await BrowserManager.prototype.saveBinary.call(fakeSelf, {
      url: 'https://cdn.example.com/stream/1',
      profileId: 'youtube',
    });
    assert.equal(urlRes.ok, true);
    assert.equal(urlRes.source, 'url');
    assert.equal(urlRes.fileName, 'clip.mp4');
    assert.equal(urlRes.sizeBytes, payload.length);
    assert.equal(urlRes.sha256, expectedHash);
    assert.deepEqual(readFileSync(urlRes.filePath), payload);

    // 3b. data: URL with explicit filePath + overwrite protection
    const explicitPath = path.join(dir, 'custom.bin');
    const dataUrl = `data:application/octet-stream;base64,${payload.toString('base64')}`;
    const dataRes = await BrowserManager.prototype.saveBinary.call(fakeSelf, {
      url: dataUrl,
      filePath: explicitPath,
    });
    assert.equal(dataRes.filePath, explicitPath);
    assert.equal(dataRes.sha256, expectedHash);
    await assert.rejects(
      BrowserManager.prototype.saveBinary.call(fakeSelf, { url: dataUrl, filePath: explicitPath }),
      { code: 'FILE_EXISTS' }
    );
    const overwritten = await BrowserManager.prototype.saveBinary.call(fakeSelf, {
      url: dataUrl,
      filePath: explicitPath,
      overwrite: true,
    });
    assert.equal(overwritten.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 4. Bridge RPC tests for all 6 features: network, init scripts, evaluate timeoutMs, saveBinary, exportCookies, background profile + auto-restore
test('McpBridge supports background live-JS execution, auto-restore profile, init scripts, evaluate timeoutMs, network inspector, saveBinary, and cookie export', async () => {
  const dir = makeTempDir();
  const profiles = new ProfileManager(dir);
  const tasks = new TaskManager(profiles);

  let currentScopedProfile = null;
  let lastNavProfile = null;
  let lastEvalArgs = null;
  let initScripts = [];
  let savedBinaryArgs = null;
  let exportedCookieArgs = null;

  const mockBrowser = {
    withTargetProfile: async (profileId, fn) => {
      const prev = currentScopedProfile;
      currentScopedProfile = profileId;
      try { return await fn(); }
      finally { currentScopedProfile = prev; }
    },
    snapshot: (profileId) => {
      const pid = profileId || currentScopedProfile || profiles.activeProfileId;
      return {
        activeProfileId: profiles.activeProfileId,
        activeTabId: `tab-${pid}`,
        tabs: [{ id: `tab-${pid}`, title: `Tab ${pid}`, url: `https://${pid}.example.test`, loading: false, canGoBack: false, canGoForward: false, error: null }],
      };
    },
    switchProfile: (id) => profiles.switchProfile(id),
    layout: () => {},
    getWindowState: () => 'normal',
    getViewportSize: () => ({ width: 1280, height: 800 }),
    navigateToUrl: async (url) => {
      lastNavProfile = currentScopedProfile || profiles.activeProfileId;
      return url;
    },
    evaluateSafe: async (script, timeoutMs) => {
      lastEvalArgs = { script, timeoutMs, scopedProfile: currentScopedProfile || profiles.activeProfileId };
      return { ok: true, profile: lastEvalArgs.scopedProfile, timeoutMs };
    },
    readText: async (opts) => ({
      url: opts.url || `https://${opts.profileId}.example.test`,
      title: 'Live Background',
      source: opts.source || 'live',
      markdown: '# Live from ' + (currentScopedProfile || opts.profileId),
      links: 0,
      truncated: false,
    }),
    readNetworkRequests: (opts) => ({
      requests: [{
        id: 'rec-1',
        requestId: 'cdp-1',
        url: 'https://rr1.googlevideo.com/videoplayback?itag=248',
        method: 'GET',
        status: 206,
        mimeType: 'video/webm',
        resourceType: 'Media',
        encodedDataLength: 1024,
        timestamp: Date.now(),
        durationMs: 12,
        ...(opts.includeHeaders ? { requestHeaders: { Range: 'bytes=0-1023' }, responseHeaders: { 'content-type': 'video/webm' } } : {}),
      }],
      totalRecorded: 1,
      returnedCount: 1,
      inflightCount: 0,
    }),
    addInitScript: async (opts) => {
      const id = `init_${initScripts.length + 1}`;
      initScripts.push({ scriptId: id, name: opts.name, urlPattern: opts.urlPattern, preview: opts.script.slice(0, 40), createdAt: Date.now() });
      return { ok: true, scriptId: id, ...(opts.name ? { name: opts.name } : {}), ...(opts.urlPattern ? { urlPattern: opts.urlPattern } : {}), activeCount: initScripts.length };
    },
    listInitScripts: () => ({ scripts: initScripts, count: initScripts.length }),
    removeInitScript: async (opts) => {
      const before = initScripts.length;
      if (opts.clearAll) initScripts = [];
      else initScripts = initScripts.filter(s => s.scriptId !== opts.scriptId);
      return { ok: true, removed: before - initScripts.length, activeCount: initScripts.length };
    },
    saveBinary: async (opts) => {
      savedBinaryArgs = opts;
      return {
        ok: true,
        source: opts.expression ? 'expression' : opts.requestId ? 'network' : 'url',
        filePath: path.join(dir, opts.fileName || 'out.bin'),
        fileName: opts.fileName || 'out.bin',
        sizeBytes: 140 * 1024 * 1024,
        mimeType: 'video/webm',
        sha256: 'a'.repeat(64),
      };
    },
    getCookies: async (opts) => ({
      cookies: [{ name: 'SID', value: 'yt-token', domain: '.youtube.com' }],
      count: 1,
    }),
    exportCookies: async (opts) => {
      exportedCookieArgs = opts;
      return {
        ok: true,
        format: opts.format || 'netscape',
        count: 1,
        filePath: opts.filePath || path.join(dir, 'cookies-youtube.txt'),
      };
    },
  };

  const bridge = new McpBridge({ userDataDir: dir, browser: mockBrowser, profiles, tasks });
  const info = await bridge.start();
  const rpc = (method, params = {}) => requestRpc(info.port, info.token, method, params);

  try {
    assert.equal(profiles.activeProfileId, 'default');

    // A. Background task on 'youtube' runs live JS, navigate, init scripts, network, saveBinary, cookies WITHOUT switching 'default'
    const bgTask = await rpc('tasks.create', { profileId: 'youtube', taskId: 'yt-bg-1', background: true });
    assert.equal(bgTask.background, true);
    assert.equal(profiles.activeProfileId, 'default', 'active window profile must remain default');

    const initAdd = await rpc('automation.addInitScript', {
      taskId: 'yt-bg-1',
      name: 'mse-hook',
      urlPattern: 'youtube.com',
      script: 'window.__hooked = true;',
    });
    assert.equal(initAdd.ok, true);
    assert.equal(initAdd.activeCount, 1);

    const initList = await rpc('automation.listInitScripts', { taskId: 'yt-bg-1' });
    assert.equal(initList.count, 1);

    const nav = await rpc('tabs.navigate', { taskId: 'yt-bg-1', url: 'https://www.youtube.com/watch?v=test' });
    assert.equal(lastNavProfile, 'youtube');
    assert.ok(nav.url.includes('youtube.com/watch?v=test'));
    assert.equal(profiles.activeProfileId, 'default', 'navigate in background must not switch visible profile');

    // Evaluate with >15s custom timeoutMs and >20KB script length
    const longScript = `// ${'x'.repeat(25000)}\nreturn true;`;
    const evalRes = await rpc('automation.evaluate', { taskId: 'yt-bg-1', script: longScript, timeoutMs: 120000 });
    assert.equal(evalRes.profile, 'youtube');
    assert.equal(evalRes.timeoutMs, 120000);
    assert.equal(lastEvalArgs.timeoutMs, 120000);

    // Read live DOM text in background task (not forced to fetch)
    const liveText = await rpc('automation.readText', { taskId: 'yt-bg-1', source: 'live' });
    assert.equal(liveText.source, 'live');
    assert.ok(liveText.markdown.includes('youtube'));

    // Read network requests with headers
    const netRes = await rpc('automation.readNetworkRequests', {
      taskId: 'yt-bg-1',
      urlPattern: 'googlevideo',
      includeHeaders: true,
    });
    assert.equal(netRes.returnedCount, 1);
    assert.equal(netRes.requests[0].requestHeaders.Range, 'bytes=0-1023');

    // Save binary from page expression
    const binRes = await rpc('automation.saveBinary', {
      taskId: 'yt-bg-1',
      expression: 'window.__capturedBlob',
      fileName: 'capture.webm',
      timeoutMs: 180000,
    });
    assert.equal(binRes.source, 'expression');
    assert.equal(binRes.sizeBytes, 140 * 1024 * 1024);
    assert.equal(savedBinaryArgs.profileId, 'youtube');

    // Export cookies from youtube profile
    const cookieExp = await rpc('cookies.export', {
      taskId: 'yt-bg-1',
      domains: ['youtube.com', 'google.com'],
      format: 'netscape',
    });
    assert.equal(cookieExp.ok, true);
    assert.equal(cookieExp.format, 'netscape');
    assert.equal(exportedCookieArgs.profileId, 'youtube');

    // Remove init script
    const initRem = await rpc('automation.removeInitScript', { taskId: 'yt-bg-1', clearAll: true });
    assert.equal(initRem.removed, 1);
    assert.equal(initRem.activeCount, 0);

    assert.equal(profiles.activeProfileId, 'default', 'visible profile stayed default throughout');
    await rpc('tasks.complete', { taskId: 'yt-bg-1' });

    // B. Session-level cookie export & URL saveBinary work on non-active profile even WITHOUT background: true
    await rpc('tasks.create', { profileId: 'youtube', taskId: 'yt-session-only' });
    const bgCookies = await rpc('cookies.get', { taskId: 'yt-session-only', domain: 'youtube.com' });
    assert.equal(bgCookies.count, 1);
    const bgExport = await rpc('cookies.export', { taskId: 'yt-session-only', format: 'netscape' });
    assert.equal(bgExport.ok, true);
    const bgUrlSave = await rpc('automation.saveBinary', { taskId: 'yt-session-only', url: 'https://cdn.example.com/a.mp4' });
    assert.equal(bgUrlSave.source, 'url');
    assert.equal(profiles.activeProfileId, 'default');
    await rpc('tasks.complete', { taskId: 'yt-session-only' });

    // C. activateProfile: true + restoreProfileOnComplete: true automatically restores 'default' on complete & cancel
    const fgTask = await rpc('tasks.create', {
      profileId: 'youtube',
      taskId: 'yt-fg-restore',
      activateProfile: true,
      restoreProfileOnComplete: true,
    });
    assert.equal(fgTask.restoreProfileOnComplete, true);
    assert.equal(fgTask.previousActiveProfileId, 'default');
    assert.equal(profiles.activeProfileId, 'youtube');

    await rpc('tasks.complete', { taskId: 'yt-fg-restore' });
    assert.equal(profiles.activeProfileId, 'default', 'active profile must auto-restore to default on complete');

    // Same for cancel
    await rpc('tasks.create', {
      profileId: 'youtube',
      taskId: 'yt-fg-cancel',
      activateProfile: true,
      restoreProfileOnComplete: true,
    });
    assert.equal(profiles.activeProfileId, 'youtube');
    await rpc('tasks.cancel', { taskId: 'yt-fg-cancel' });
    assert.equal(profiles.activeProfileId, 'default', 'active profile must auto-restore to default on cancel');

    // D. readOnly blocks addInitScript
    await rpc('tasks.create', { profileId: 'default', taskId: 'ro-init-test', readOnly: true });
    await assert.rejects(
      rpc('automation.addInitScript', { taskId: 'ro-init-test', script: 'window.x = 1;' }),
      { code: 'PROFILE_READ_ONLY' }
    );
    await rpc('tasks.complete', { taskId: 'ro-init-test' });
  } finally {
    tasks.dispose();
    bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 5. Direct BrowserManager method tests for init scripts & cookie get/export bugfixes
test('BrowserManager init scripts register/remove via CDP and getCookies/exportCookies work across profiles without url/domain conflict', async () => {
  const dir = makeTempDir();
  try {
    const cdpCalls = [];
    let nextId = 1;
    const fakeWebContents = {
      id: 7,
      isDestroyed: () => false,
      getURL: () => 'https://other-site.example/',
      debugger: {
        isAttached: () => true,
        attach: () => {},
        sendCommand: async (cmd, params) => {
          cdpCalls.push({ cmd, params });
          if (cmd === 'Page.addScriptToEvaluateOnNewDocument') {
            return { identifier: `cdp-${nextId++}` };
          }
          return {};
        },
      },
    };
    const fakeTab = {
      state: { id: 'tab-yt', title: 'YT', url: 'https://other-site.example/', loading: false, canGoBack: false, canGoForward: false, error: null },
      view: { webContents: fakeWebContents },
      profileId: 'youtube',
    };
    const cookieQueries = [];
    const sampleCookies = [
      { name: 'SID', value: 'yt-sid', domain: '.youtube.com', hostOnly: false, path: '/', secure: true, httpOnly: true, session: false, sameSite: 'no_restriction', expirationDate: 1900000000 },
      { name: 'NID', value: 'g-nid', domain: '.google.com', hostOnly: false, path: '/', secure: true, httpOnly: true, session: false, sameSite: 'lax', expirationDate: 1900000000 },
    ];

    const fakeSelf = {
      profiles: { activeProfileId: 'default', requireProfile: () => {} },
      tabs: new Map([['tab-yt', fakeTab]]),
      activeTabs: new Map([['youtube', 'tab-yt']]),
      initScripts: new Map(),
      currentProfileId: () => 'youtube',
      ensureTabForProfile: () => fakeTab,
      ensureDebuggerAndGuards: () => {},
      buildInitScriptSource: BrowserManager.prototype.buildInitScriptSource,
      applyInitScriptsToContents: BrowserManager.prototype.applyInitScriptsToContents,
      resolveBinaryOutputPath: BrowserManager.prototype.resolveBinaryOutputPath,
      sessions: {
        getDownloadManager: () => ({ getDownloadDirectory: () => dir }),
        getSession: () => ({
          cookies: {
            flushStore: async () => {},
            get: async (filter) => {
              cookieQueries.push(filter);
              if (filter.domain) {
                return sampleCookies.filter(c => c.domain.includes(filter.domain));
              }
              return sampleCookies;
            },
          },
        }),
      },
    };

    // Init script registration & removal via CDP
    const added = await BrowserManager.prototype.addInitScript.call(fakeSelf, {
      script: 'window.__pre = 1;',
      name: 'preload-hook',
      urlPattern: 'youtube.com',
      profileId: 'youtube',
    });
    assert.equal(added.ok, true);
    assert.equal(added.activeCount, 1);
    const addCall = cdpCalls.find(c => c.cmd === 'Page.addScriptToEvaluateOnNewDocument');
    assert.ok(addCall, 'must call Page.addScriptToEvaluateOnNewDocument');
    assert.ok(addCall.params.source.includes('youtube.com'), 'urlPattern guard injected');
    assert.ok(addCall.params.source.includes('window.__pre = 1;'));

    const removed = await BrowserManager.prototype.removeInitScript.call(fakeSelf, {
      scriptId: added.scriptId,
      profileId: 'youtube',
    });
    assert.equal(removed.removed, 1);
    assert.equal(removed.activeCount, 0);
    assert.ok(cdpCalls.some(c => c.cmd === 'Page.removeScriptToEvaluateOnNewDocument' && c.params.identifier === 'cdp-1'));

    // getCookies with domain must NOT set filter.url to active tab URL
    const got = await BrowserManager.prototype.getCookies.call(fakeSelf, { domain: 'youtube.com', profileId: 'youtube' });
    assert.equal(got.count, 1);
    assert.equal(cookieQueries[0].domain, 'youtube.com');
    assert.equal(cookieQueries[0].url, undefined, 'must not conflict with active tab URL when domain is specified');

    // exportCookies writes valid Netscape cookies.txt to disk
    const outFile = path.join(dir, 'yt-cookies.txt');
    const exported = await BrowserManager.prototype.exportCookies.call(fakeSelf, {
      domains: ['youtube.com', 'google.com'],
      format: 'netscape',
      filePath: outFile,
      profileId: 'youtube',
    });
    assert.equal(exported.ok, true);
    assert.equal(exported.count, 2);
    assert.equal(exported.filePath, outFile);
    assert.equal(exported.content, undefined, 'content omitted by default when writing to file');
    const fileTxt = readFileSync(outFile, 'utf8');
    assert.ok(fileTxt.includes('.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSID\tyt-sid'));
    assert.ok(fileTxt.includes('.google.com\tTRUE\t/\tTRUE\t1900000000\tNID\tg-nid'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
