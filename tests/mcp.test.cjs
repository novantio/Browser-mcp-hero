const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { ProfileManager } = require('../dist/main/profile-manager');
const { TaskManager } = require('../dist/main/task-manager');
const { McpBridge } = require('../dist/main/mcp-bridge');
const { AuditLogger } = require('../dist/main/audit-logger');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { createHeroMcpServer } = require('../dist/mcp');

function makeTempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'hero-mcp-test-'));
}

test('TaskManager creates task, acquires lock and releases on completion', () => {
  const dir = makeTempDir();
  try {
    const profiles = new ProfileManager(dir);
    const tasks = new TaskManager(profiles);

    const task = tasks.createTask('instagram', 'task-101');
    assert.equal(task.id, 'task-101');
    assert.equal(task.profileId, 'instagram');
    assert.equal(task.status, 'RUNNING');
    assert.equal(profiles.isLocked('instagram'), true);
    assert.equal(profiles.getLockOwner('instagram'), 'task-101');

    // Second task trying to lock the same profile fails
    assert.throws(() => tasks.createTask('instagram', 'task-102'), { code: 'PROFILE_BUSY' });

    tasks.completeTask('task-101');
    assert.equal(tasks.getTask('task-101').status, 'COMPLETED');
    assert.equal(profiles.isLocked('instagram'), false);

    // Now another task can lock it
    const task2 = tasks.createTask('instagram', 'task-102');
    assert.equal(task2.status, 'RUNNING');
    assert.equal(profiles.isLocked('instagram'), true);

    tasks.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('TaskManager supports human-in-the-loop pause and resume', async () => {
  const dir = makeTempDir();
  try {
    const profiles = new ProfileManager(dir);
    const tasks = new TaskManager(profiles);

    let requestedIntervention = null;
    tasks.setInterventionListener(req => {
      requestedIntervention = req;
    });

    tasks.createTask('default', 'task-human-1');

    const response = tasks.requestHumanIntervention('task-human-1', {
      reason: 'CAPTCHA Challenge',
      message: 'Selesaikan puzzle di browser.',
      timeoutMs: 5000,
    });
    assert.equal(response.status, 'human_required');
    assert.ok(response.resumeToken);

    assert.ok(requestedIntervention);
    assert.equal(requestedIntervention.taskId, 'task-human-1');
    assert.equal(requestedIntervention.reason, 'CAPTCHA Challenge');
    assert.equal(tasks.getTask('task-human-1').status, 'WAITING_FOR_HUMAN');

    // Simulate human clicking "Continue" in browser UI
    const resumed = tasks.resumeHumanIntervention('task-human-1');
    assert.equal(resumed, true);


    assert.equal(tasks.getTask('task-human-1').status, 'RUNNING');
    assert.equal(requestedIntervention, null); // cleared listener

    tasks.completeTask('task-human-1');
    tasks.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('McpBridge provides secure local RPC and manages bridge file', async () => {
  const dir = makeTempDir();
  let bridge;
  try {
    const profiles = new ProfileManager(dir);
    const tasks = new TaskManager(profiles);

    const mockBrowser = {
      snapshot: () => ({ activeProfileId: 'default', tabs: [{ id: 'tab-1', title: 'Home', url: 'https://example.com' }] }),
      createProfile: (name) => profiles.createProfile(name),
      switchProfile: (id) => profiles.switchProfile(id),
      newTab: () => {},
      execute: () => {},
      reloadTab: async (opts) => ({
        ok: true,
        url: 'https://example.com',
        recovered: Boolean(opts?.force),
        ...(opts?.clearStorage ? { storageCleared: true } : {}),
        ...(opts?.force || opts?.clearStorage || opts?.saveSnapshot
          ? {
              snapshot: {
                saved: opts?.saveSnapshot !== false,
                screenshotPath: '/tmp/hero-recovery-snapshots/snapshot-123.png',
                url: 'https://example.com',
                timestamp: Date.now(),
              },
            }
          : {}),
      }),
      click: async (opts) => ({
        ok: true,
        url: 'https://example.com',
        layoutStable: Boolean(opts?.waitForStable),
        hitTarget: { tag: 'button', id: 'start-btn', role: 'button', name: 'Start drawing free', elementId: 3, matchedTarget: true },
        domChanges: { added: 2, removed: 0, textDelta: '+14 chars' },
        ...(opts && (opts.times || opts.repeat) > 1 ? { clicked: opts.times || opts.repeat } : {}),
      }),
      type: async () => {},
      pressKey: async () => {},
      getDOM: async () => '<h1>Hello</h1>',
      extract: async () => [{ tag: 'h1', text: 'Hello', attributes: {} }],
      captureScreenshot: async (opts) => ({
        base64: 'base64image',
        dataUrl: `data:image/${opts?.imageFormat || 'png'};base64,base64image`,
        mimeType: `image/${opts?.imageFormat || 'png'}`,
        format: opts?.imageFormat || 'png',
        width: opts?.maxWidth || 1427,
        height: 800,
        viewport: { width: 1427, height: 800 },
        scroll: { x: 0, y: 240 },
        scale: opts?.scale ?? (opts?.maxWidth ? Number((opts.maxWidth / 1427).toFixed(4)) : 1),
        ...(opts?.grid ? { grid: true, gridSize: opts.gridSize || 100 } : {}),
        ...(opts?.compareWithPrevious
          ? {
              diff: {
                changedPercent: 4.25,
                changedPixels: 174,
                boundingBox: { x: 100, y: 120, width: 220, height: 180 },
                summary: '4.25% of viewport changed inside (100, 120, 220x180).',
              },
            }
          : {}),
      }),
      waitFor: async () => true,
      scroll: async () => {},
      getCookies: async (opts) => ({ cookies: [{ name: 'sessionid', value: 'secret_tiktok_123', domain: 'tiktok.com' }], count: 1 }),
      setCookie: async (opts) => ({ ok: true, name: opts.name, domain: opts.domain }),
      getStorage: async (opts) => ({ type: opts.type || 'local', entries: { theme: 'dark', auth_state: 'logged_in' }, count: 2 }),
      setStorage: async (opts) => ({ ok: true, action: opts.action || 'set', type: opts.type || 'local' }),
      dragAndDrop: async (opts) => ({ ok: true, from: { x: 50, y: 100 }, to: { x: 250, y: 100 } }),
      mouseMove: async (opts) => ({
        ok: true,
        from: opts.from || (opts.strokes ? opts.strokes[0][0] : { x: 10, y: 20 }),
        to: opts.strokes ? opts.strokes[opts.strokes.length - 1].slice(-1)[0] : { x: opts.x ?? 120, y: opts.y ?? 80 },
        points: 9,
        steps: opts.steps || 8,
        ...(opts.strokes ? { strokes: opts.strokes.length } : {}),
        drew: opts.draw !== undefined ? Boolean(opts.draw) : Boolean(opts.strokes),
        button: (opts.draw || opts.strokes) ? 'left' : 'none',
        virtual: true,
        target: { tag: 'canvas', role: 'canvas', name: 'canvas', bounds: { x: 0, y: 0, width: 800, height: 600 } },
        onCanvas: true,
        canvasChanged: true,
        crossedElements: [{ tag: 'canvas', role: 'canvas', name: 'canvas', x: 50, y: 50 }],
      }),
      drawPath: async () => ({
        ok: true,
        strokes: 1,
        points: 32,
        steps: 31,
        from: { x: 100, y: 100 },
        to: { x: 200, y: 150 },
        target: { tag: 'canvas', role: 'canvas', name: 'canvas', bounds: { x: 0, y: 0, width: 800, height: 600 } },
        onCanvas: true,
        canvasChanged: true,
        crossedElements: [{ tag: 'canvas', role: 'canvas', name: 'canvas', x: 150, y: 120 }],
      }),
    };

    bridge = new McpBridge({
      userDataDir: dir,
      browser: mockBrowser,
      profiles,
      tasks,
    });

      const { port, token } = await bridge.start();
      const bridgeFile = path.join(dir, 'mcp-bridge.json');
      assert.equal(existsSync(bridgeFile), true);

      const fileContent = JSON.parse(readFileSync(bridgeFile, 'utf8'));
      assert.equal(fileContent.port, port);
      assert.equal(fileContent.token, token);

      // Test helper
      async function rpc(method, params = {}, authHeader = `Bearer ${token}`) {
        return new Promise((resolve, reject) => {
          const postData = JSON.stringify({ method, params });
          const headers = { 'Content-Type': 'application/json' };
          if (authHeader) headers['Authorization'] = authHeader;
          const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: '/rpc',
            method: 'POST',
            headers,
          }, res => {
            let raw = '';
            res.on('data', c => { raw += c; });
            res.on('end', () => {
              try {
                resolve({ statusCode: res.statusCode, body: JSON.parse(raw) });
              } catch {
                resolve({ statusCode: res.statusCode, body: raw });
              }
            });
          });
          req.on('error', reject);
          req.write(postData);
          req.end();
        });
      }

      // 1. Unauthorized request fails
      const unauth = await rpc('profiles.list', {}, null);
      assert.equal(unauth.statusCode, 401);

      // 2. Bad token fails
      const badToken = await rpc('profiles.list', {}, 'Bearer invalid-token');
      assert.equal(badToken.statusCode, 401);

      // 3. Profiles list
      const profList = await rpc('profiles.list');
      assert.equal(profList.statusCode, 200);
      assert.ok(Array.isArray(profList.body.result));
      assert.ok(profList.body.result.some(p => p.id === 'default' && p.isActive));

      // 4. Task creation and lifecycle over RPC
      const taskRes = await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-1' });
      assert.equal(taskRes.body.ok, true);
      assert.equal(taskRes.body.result.id, 'rpc-task-1');
      assert.equal(taskRes.body.result.status, 'RUNNING');

      const statusRes = await rpc('tasks.get', { taskId: 'rpc-task-1' });
      assert.equal(statusRes.body.result.status, 'RUNNING');

      // 5. Cookies RPC
      const getCookiesRes = await rpc('cookies.get', { taskId: 'rpc-task-1', domain: 'tiktok.com' });
      assert.equal(getCookiesRes.statusCode, 200);
      assert.equal(getCookiesRes.body.result.count, 1);
      assert.equal(getCookiesRes.body.result.cookies[0].name, 'sessionid');

      const setCookieRes = await rpc('cookies.set', { taskId: 'rpc-task-1', url: 'https://www.tiktok.com', name: 'sessionid', value: 'xyz123' });
      assert.equal(setCookieRes.statusCode, 200);
      assert.equal(setCookieRes.body.result.name, 'sessionid');

      // 6. Storage RPC
      const getStorageRes = await rpc('storage.get', { taskId: 'rpc-task-1', type: 'local' });
      assert.equal(getStorageRes.statusCode, 200);
      assert.equal(getStorageRes.body.result.entries.auth_state, 'logged_in');

      const setStorageRes = await rpc('storage.set', { taskId: 'rpc-task-1', type: 'local', action: 'set', key: 'auth_state', value: 'logged_in' });
      assert.equal(setStorageRes.statusCode, 200);
      assert.equal(setStorageRes.body.result.ok, true);

      // 7. Drag & Drop RPC
      const dragRes = await rpc('automation.dragAndDrop', { taskId: 'rpc-task-1', from: { x: 50, y: 100 }, to: { x: 250, y: 100 }, steps: 5 });
      assert.equal(dragRes.statusCode, 200);
      assert.equal(dragRes.body.result.ok, true);
      assert.deepEqual(dragRes.body.result.from, { x: 50, y: 100 });

      // 7b. Virtual Mouse Move & Drawing RPC (single stroke & multi-stroke)
      const mouseMoveRes = await rpc('automation.mouseMove', {
        taskId: 'rpc-task-1',
        from: { x: 10, y: 20 },
        x: 120,
        y: 80,
        draw: true,
        steps: 8,
      });
      assert.equal(mouseMoveRes.statusCode, 200);
      assert.equal(mouseMoveRes.body.result.ok, true);
      assert.equal(mouseMoveRes.body.result.virtual, true);
      assert.equal(mouseMoveRes.body.result.drew, true);
      assert.deepEqual(mouseMoveRes.body.result.to, { x: 120, y: 80 });

      const multiStrokeRes = await rpc('automation.mouseMove', {
        taskId: 'rpc-task-1',
        strokes: [
          [{ x: 10, y: 10 }, { x: 50, y: 10 }],
          [{ x: 20, y: 30 }, { x: 40, y: 60 }],
        ],
        steps: 6,
      });
      assert.equal(multiStrokeRes.statusCode, 200);
      assert.equal(multiStrokeRes.body.result.ok, true);
      assert.equal(multiStrokeRes.body.result.strokes, 2);
      assert.equal(multiStrokeRes.body.result.drew, true);
      assert.equal(multiStrokeRes.body.result.onCanvas, true);
      assert.equal(multiStrokeRes.body.result.canvasChanged, true);
      assert.equal(multiStrokeRes.body.result.crossedElements[0].tag, 'canvas');

      // 7b-1b. High-level SVG & Bézier drawPath RPC
      const drawPathRes = await rpc('automation.drawPath', {
        taskId: 'rpc-task-1',
        svgPath: 'M 100 100 C 120 80 180 80 200 150',
        speed: 'normal',
        sampleDistancePx: 6,
      });
      assert.equal(drawPathRes.statusCode, 200);
      assert.equal(drawPathRes.body.result.ok, true);
      assert.equal(drawPathRes.body.result.strokes, 1);
      assert.equal(drawPathRes.body.result.onCanvas, true);
      assert.equal(drawPathRes.body.result.canvasChanged, true);

      // 7b-2. Reload with force + clearStorage and waitFor with layoutStable/scrollStable
      const reloadClearRes = await rpc('tabs.reload', {
        taskId: 'rpc-task-1',
        force: true,
        clearStorage: true,
      });
      assert.equal(reloadClearRes.statusCode, 200);
      assert.equal(reloadClearRes.body.result.recovered, true);
      assert.equal(reloadClearRes.body.result.storageCleared, true);
      assert.equal(reloadClearRes.body.result.snapshot.saved, true);
      assert.ok(reloadClearRes.body.result.snapshot.screenshotPath.includes('snapshot'));

      const waitLayoutRes = await rpc('automation.waitFor', {
        taskId: 'rpc-task-1',
        layoutStable: true,
        timeoutMs: 1500,
      });
      assert.equal(waitLayoutRes.statusCode, 200);
      assert.equal(waitLayoutRes.body.result, true);

      const waitScrollRes = await rpc('automation.waitFor', {
        taskId: 'rpc-task-1',
        scrollStable: true,
        timeoutMs: 1500,
      });
      assert.equal(waitScrollRes.statusCode, 200);
      assert.equal(waitScrollRes.body.result, true);

      // 7c. Coordinate & repeat click RPC with rich feedback
      const coordClickRes = await rpc('automation.click', {
        taskId: 'rpc-task-1',
        x: 150,
        y: 220,
        times: 7,
        waitForStable: true,
      });
      assert.equal(coordClickRes.statusCode, 200);
      assert.equal(coordClickRes.body.result.ok, true);
      assert.equal(coordClickRes.body.result.clicked, 7);
      assert.equal(coordClickRes.body.result.layoutStable, true);
      assert.equal(coordClickRes.body.result.hitTarget.tag, 'button');
      assert.equal(coordClickRes.body.result.domChanges.added, 2);

      // 7d. Screenshot RPC with AI Vision options, grid, and compareWithPrevious diff
      const shotRes = await rpc('automation.screenshot', {
        taskId: 'rpc-task-1',
        returnFormat: 'dataUrl',
        imageFormat: 'jpeg',
        quality: 80,
        maxWidth: 640,
        grid: true,
        gridSize: 100,
        compareWithPrevious: true,
      });
      assert.equal(shotRes.statusCode, 200);
      assert.equal(shotRes.body.result.format, 'jpeg');
      assert.equal(shotRes.body.result.width, 640);
      assert.deepEqual(shotRes.body.result.viewport, { width: 1427, height: 800 });
      assert.deepEqual(shotRes.body.result.scroll, { x: 0, y: 240 });
      assert.equal(shotRes.body.result.grid, true);
      assert.equal(shotRes.body.result.gridSize, 100);
      assert.equal(shotRes.body.result.diff.changedPercent, 4.25);
      assert.ok(shotRes.body.result.dataUrl.startsWith('data:image/jpeg;base64,'));

      // 7e. Per-task action log in tasks.get
      const taskWithLog = await rpc('tasks.get', { taskId: 'rpc-task-1' });
      assert.ok(Array.isArray(taskWithLog.body.result.recentActions));
      assert.ok(taskWithLog.body.result.recentActions.length >= 5);
      assert.ok(taskWithLog.body.result.recentActions.some(a => a.action === 'automation.drawPath' && a.status === 'success'));

      await rpc('tasks.complete', { taskId: 'rpc-task-1' });
      const afterComplete = await rpc('tasks.get', { taskId: 'rpc-task-1' });
      assert.equal(afterComplete.body.result.status, 'COMPLETED');

      // 7f. Read-only profile & task protection
      const setReadOnlyRes = await rpc('profiles.setReadOnly', { profileId: 'default', readOnly: true });
      assert.equal(setReadOnlyRes.statusCode, 200);
      assert.equal(setReadOnlyRes.body.result.readOnly, true);

      await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-ro' });
      // Read actions are allowed on read-only profiles
      const roShotRes = await rpc('automation.screenshot', { taskId: 'rpc-task-ro', returnFormat: 'base64' });
      assert.equal(roShotRes.statusCode, 200);
      assert.equal(roShotRes.body.ok, true);
      // Mutating/interactive actions are blocked with PROFILE_READ_ONLY
      const roClickRes = await rpc('automation.click', { taskId: 'rpc-task-ro', x: 50, y: 50 });
      assert.equal(roClickRes.body.ok, false);
      assert.equal(roClickRes.body.code, 'PROFILE_READ_ONLY');

      await rpc('tasks.complete', { taskId: 'rpc-task-ro' });
      await rpc('profiles.setReadOnly', { profileId: 'default', readOnly: false });

      // 8. Stale lock recovery & force unlock
      await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-stale' });
      assert.equal(profiles.isLocked('default'), true);

      // Creating another task on default fails with PROFILE_BUSY
      const busyRes = await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-blocked' });
      assert.equal(busyRes.body.ok, false);
      assert.equal(busyRes.body.code, 'PROFILE_BUSY');

      // Force unlock via profiles.unlock
      const unlockRes = await rpc('profiles.unlock', { profileId: 'default' });
      assert.equal(unlockRes.statusCode, 200);
      assert.equal(profiles.isLocked('default'), false);

      // Or creating with force: true automatically unlocks previous stale task
      await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-stale-2' });
      const forceTaskRes = await rpc('tasks.create', { profileId: 'default', taskId: 'rpc-task-new', force: true });
      assert.equal(forceTaskRes.statusCode, 200);
      assert.equal(forceTaskRes.body.result.id, 'rpc-task-new');
      await rpc('tasks.complete', { taskId: 'rpc-task-new' });

      // Stop bridge
      bridge.stop();
      assert.equal(existsSync(bridgeFile), false);
    } finally {
      bridge?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
});

test('AuditLogger scrubs secrets, records to audit.log, and emits activity events', () => {
  const dir = makeTempDir();
  try {
    const logger = new AuditLogger(dir);
    const events = [];
    logger.setActivityListener(ev => events.push(ev));

    // 1. Log with sensitive selector and password text
    logger.log({
      source: 'mcp',
      action: 'automation.type',
      params: { selector: '#user_password', text: 'SuperSecret123!' },
      status: 'SUCCESS',
      durationMs: 15,
      taskId: 'task-sec-1',
    });

    // 2. Log with URL containing token query parameter
    logger.log({
      source: 'mcp',
      action: 'tabs.navigate',
      params: { url: 'https://example.com/oauth/callback?code=secret_code_xyz&state=123' },
      status: 'SUCCESS',
      durationMs: 42,
      taskId: 'task-sec-1',
    });

    // Verify events emitted
    assert.equal(events.length, 2);
    assert.equal(events[0].status, 'success');
    assert.equal(events[0].action, 'automation.type');
    assert.ok(events[0].summary.includes('#user_password'));
    assert.equal(events[1].action, 'tabs.navigate');
    assert.ok(events[1].summary.includes('code=[REDACTED]'));

    // Verify audit.log on disk
    const logPath = path.join(dir, 'audit.log');
    assert.equal(existsSync(logPath), true);
    const lines = readFileSync(logPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(lines.length, 2);

    // Assert sensitive parameters are masked on disk
    assert.equal(lines[0].params.text, '••••••••');
    assert.ok(!lines[1].params.url.includes('secret_code_xyz'));
    assert.ok(lines[1].params.url.includes('code=[REDACTED]'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('svg-path-sampler samples SVG d paths and Bézier/geometric shapes smoothly', () => {
  const { buildSampledStrokes } = require('../dist/main/svg-path-sampler');

  const strokes = buildSampledStrokes({
    svgPath: 'M 10 10 L 60 10 C 80 10 100 30 100 60 Q 100 90 60 90 Z',
    shapes: [
      { type: 'ellipse', cx: 150, cy: 120, rx: 40, ry: 25 },
      { type: 'cubic', p0: { x: 20, y: 20 }, p1: { x: 40, y: 0 }, p2: { x: 80, y: 40 }, p3: { x: 100, y: 20 } },
    ],
    sampleDistancePx: 5,
  });

  assert.equal(strokes.length, 3);
  // 1st stroke: closed SVG path (starts & ends at 10, 10)
  assert.ok(strokes[0].length >= 20);
  assert.deepEqual(strokes[0][0], { x: 10, y: 10 });
  assert.deepEqual(strokes[0][strokes[0].length - 1], { x: 10, y: 10 });
  // 2nd stroke: ellipse (closed loop around cx=150, cy=120)
  assert.ok(strokes[1].length >= 16);
  assert.deepEqual(strokes[1][0], { x: 190, y: 120 });
  // 3rd stroke: cubic Bézier from (20,20) to (100,20)
  assert.ok(strokes[2].length >= 10);
  assert.deepEqual(strokes[2][0], { x: 20, y: 20 });
  assert.deepEqual(strokes[2][strokes[2].length - 1], { x: 100, y: 20 });
});
