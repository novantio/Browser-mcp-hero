const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ProfileManager } = require('../dist/main/profile-manager');
const { TaskManager } = require('../dist/main/task-manager');
const { McpBridge } = require('../dist/main/mcp-bridge');
const { requestRpc } = require('../dist/mcp');
const {
  launchPresentation,
  shouldFocusOnSecondInstance,
  createInterventionHandler,
} = require('../dist/main/window-focus');
const { BrowserManager } = require('../dist/main/browser-manager');

function makeTempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'hero-focus-bg-test-'));
}

test('launchPresentation and second-instance policy keep MCP/background launches out of foreground', () => {
  assert.equal(launchPresentation(['electron', '.']), 'foreground');
  assert.equal(launchPresentation(['electron', '.', '--background']), 'background');
  assert.equal(launchPresentation(['electron', '.', '--headless']), 'hidden');
  assert.equal(launchPresentation(['electron', '.', '--quiet']), 'hidden');
  // Quiet/headless takes precedence over background
  assert.equal(launchPresentation(['electron', '.', '--background', '--headless']), 'hidden');

  assert.equal(shouldFocusOnSecondInstance(['electron', '.']), true);
  assert.equal(shouldFocusOnSecondInstance(['electron', '.', '--background']), false);
  assert.equal(shouldFocusOnSecondInstance(['electron', '.', '--headless']), false);
  assert.equal(shouldFocusOnSecondInstance(['electron', '.', '--quiet']), false);
});

test('createInterventionHandler pops window to front ONCE per CAPTCHA, releases alwaysOnTop, and ignores duplicate publishes', () => {
  const calls = [];
  let visible = false;
  let minimized = true;
  let alwaysOnTop = false;
  const fakeWin = {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    isVisible: () => visible,
    restore: () => { minimized = false; calls.push('restore'); },
    show: () => { visible = true; calls.push('show'); },
    showInactive: () => { visible = true; calls.push('showInactive'); },
    focus: () => { calls.push('focus'); },
    moveTop: () => { calls.push('moveTop'); },
    setAlwaysOnTop: (flag, level) => { alwaysOnTop = flag; calls.push(`alwaysOnTop:${flag}${level ? ':' + level : ''}`); },
    flashFrame: (flag) => { calls.push(`flash:${flag}`); },
    webContents: { send: (ch, payload) => { calls.push(`ipc:${ch}:${payload ? payload.taskId : 'null'}`); } },
  };

  const handler = createInterventionHandler(fakeWin);
  const req1 = { taskId: 't1', profileId: 'default', reason: 'CAPTCHA', message: 'Solve CAPTCHA' };

  // First arrival: must restore, show, pulse alwaysOnTop -> focus -> moveTop -> release alwaysOnTop, flash
  handler(req1);
  assert.deepEqual(calls, [
    'restore',
    'show',
    'alwaysOnTop:true:screen-saver',
    'focus',
    'moveTop',
    'alwaysOnTop:false',
    'flash:true',
    'ipc:browser:human-intervention:t1',
  ]);
  assert.equal(alwaysOnTop, false, 'alwaysOnTop must not remain permanently stuck after raising');

  // Repeated publish() for the exact same waiting task must NOT steal focus again
  calls.length = 0;
  handler({ ...req1 });
  assert.deepEqual(calls, ['ipc:browser:human-intervention:t1']);

  // Second distinct queued task DOES raise once
  calls.length = 0;
  handler({ taskId: 't2', profileId: 'research', reason: '2FA', message: 'Enter OTP' });
  assert.ok(calls.includes('focus'));
  assert.ok(calls.includes('moveTop'));
  assert.equal(alwaysOnTop, false);

  // Clearing intervention turns off flashFrame and alwaysOnTop
  calls.length = 0;
  handler(null);
  assert.deepEqual(calls, [
    'alwaysOnTop:false',
    'flash:false',
    'ipc:browser:human-intervention:null',
  ]);

  // Repeated null publishes do not keep touching window flags
  calls.length = 0;
  handler(null);
  assert.deepEqual(calls, ['ipc:browser:human-intervention:null']);
});

test('BrowserManager.setVisibility(true) shows window without stealing focus or setting alwaysOnTop', () => {
  const calls = [];
  let visible = false;
  let minimized = false;
  let alwaysOnTop = true;
  const fakeWindow = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    getContentSize: () => [1280, 800],
    restore: () => { minimized = false; calls.push('restore'); },
    show: () => { visible = true; calls.push('show'); },
    showInactive: () => { visible = true; calls.push('showInactive'); },
    hide: () => { visible = false; calls.push('hide'); },
    focus: () => { calls.push('focus'); },
    moveTop: () => { calls.push('moveTop'); },
    setAlwaysOnTop: (flag) => { alwaysOnTop = flag; calls.push(`alwaysOnTop:${flag}`); },
  };
  const fakeSelf = {
    window: fakeWindow,
    layout: () => calls.push('layout'),
    emit: () => calls.push('emit'),
  };

  BrowserManager.prototype.setVisibility.call(fakeSelf, true);
  assert.equal(visible, true);
  assert.equal(alwaysOnTop, false);
  assert.ok(calls.includes('showInactive'), 'should use showInactive instead of show');
  assert.ok(!calls.includes('show'), 'must not call show()');
  assert.ok(!calls.includes('focus'), 'must not steal focus');
  assert.ok(!calls.includes('moveTop'), 'must not force moveTop');

  calls.length = 0;
  BrowserManager.prototype.setVisibility.call(fakeSelf, false);
  assert.equal(visible, false);
  assert.ok(calls.includes('hide'));
  assert.ok(calls.includes('layout'));
});

test('McpBridge allows background browser_read_text fetch on non-active read-only profile without switching window', async () => {
  const dir = makeTempDir();
  const profiles = new ProfileManager(dir);
  const tasks = new TaskManager(profiles);
  const readCalls = [];

  const mockBrowser = {
    snapshot: () => ({
      activeProfileId: profiles.activeProfileId,
      tabs: [{ id: 'tab-default', title: 'Default Tab', url: 'https://user-active.test', loading: false, canGoBack: false, canGoForward: false, error: null }],
    }),
    switchProfile: (id) => profiles.switchProfile(id),
    navigateToUrl: async (url) => url,
    readText: async (opts) => {
      readCalls.push(opts);
      return {
        url: opts.url,
        title: 'Public Repo',
        status: 200,
        source: opts.source || 'fetch',
        markdown: '# Public Repo\n\nFetched with profile ' + opts.profileId,
        links: 0,
        truncated: false,
      };
    },
    layout: () => {},
    getWindowState: () => 'minimized',
    getViewportSize: () => ({ width: 1200, height: 800 }),
  };

  const bridge = new McpBridge({ userDataDir: dir, browser: mockBrowser, profiles, tasks });
  const info = await bridge.start();
  const rpc = (method, params = {}) => requestRpc(info.port, info.token, method, params);

  try {
    // Active window stays on "default", while agent opens a read-only task on "research" ("Riset")
    assert.equal(profiles.activeProfileId, 'default');
    const created = await rpc('tasks.create', { profileId: 'research', taskId: 'riset-ro-1', readOnly: true });
    assert.equal(created.profileId, 'research');
    assert.equal(created.readOnly, true);
    assert.equal(profiles.activeProfileId, 'default', 'window profile must stay untouched');
    assert.ok(created.warning && created.warning.includes('jangan panggil restoreWindow'), 'minimized warning should discourage unnecessary restore');

    // 1. Navigate on non-active profile still fails with TASK_PROFILE_MISMATCH + helpful fetch hint
    await assert.rejects(
      rpc('tabs.navigate', { taskId: 'riset-ro-1', url: 'https://github.com/example/public-repo' }),
      (err) => err.code === 'TASK_PROFILE_MISMATCH' && err.message.includes('browser_read_text')
    );

    // 2. read_text with source: "fetch" + url SUCCEEDS without switching active profile!
    const fetched = await rpc('automation.readText', {
      taskId: 'riset-ro-1',
      url: 'https://github.com/example/public-repo',
      source: 'fetch',
    });
    assert.equal(fetched.source, 'fetch');
    assert.ok(fetched.markdown.includes('Fetched with profile research'));
    assert.equal(profiles.activeProfileId, 'default', 'active window profile must remain default');
    assert.equal(readCalls[0].profileId, 'research');
    assert.equal(readCalls[0].source, 'fetch');

    // 3. read_text with default source ("auto"/omitted) + explicit url ALSO succeeds in background fetch mode
    const autoFetched = await rpc('automation.readText', {
      taskId: 'riset-ro-1',
      url: 'https://github.com/example/other-repo',
    });
    assert.equal(autoFetched.source, 'fetch');
    assert.equal(readCalls[1].profileId, 'research');
    assert.equal(readCalls[1].source, 'fetch');

    // 4. read_text with source: "live" on non-active profile STILL requires active profile
    await assert.rejects(
      rpc('automation.readText', {
        taskId: 'riset-ro-1',
        url: 'https://github.com/example/public-repo',
        source: 'live',
      }),
      { code: 'TASK_PROFILE_MISMATCH' }
    );

    // 5. read_text without url on non-active profile STILL requires active profile
    await assert.rejects(
      rpc('automation.readText', { taskId: 'riset-ro-1', source: 'fetch' }),
      { code: 'TASK_PROFILE_MISMATCH' }
    );

    await rpc('tasks.complete', { taskId: 'riset-ro-1' });
  } finally {
    tasks.dispose();
    bridge.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
