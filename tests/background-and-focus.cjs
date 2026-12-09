const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

(async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url === '/repo') {
      res.end('<!doctype html><html><head><title>Public Repo Fixture</title></head><body><main><h1>Hero Public Repo</h1><p>Read-only background fetch works cleanly.</p></main></body></html>');
      return;
    }
    res.end('<!doctype html><html><head><title>Visual Background Test</title></head><body style="background:#0f172a;color:#f8fafc;font-family:sans-serif;padding:32px;"><h1>Background Screenshot Works</h1><div id="box" style="width:200px;height:120px;background:#38bdf8;"></div></body></html>');
  });
  let app, client, userDataDir;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;
    userDataDir = mkdtempSync(path.join(os.tmpdir(), 'hero-bg-focus-'));
    const env = { ...process.env, HERO_USER_DATA_DIR: userDataDir, HERO_TOOL_PROFILE: 'all', HERO_LANG: 'id' };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({
      args: ['.', '--background', '--user-data-dir=' + userDataDir],
      env,
      timeout: 30000,
    });
    const win = await app.firstWindow();
    app.context().setDefaultTimeout(10000);
    await win.getByRole('heading', { name: /Ke mana kita/ }).waitFor();
    await win.waitForFunction(() => document.querySelector('#mcp-status-badge').textContent === 'MCP AKTIF');

    const initialWinState = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { visible: w.isVisible(), alwaysOnTop: w.isAlwaysOnTop(), minimized: w.isMinimized() };
    });
    assert.equal(initialWinState.visible, true, '--background keeps window available in taskbar for user monitoring');
    assert.equal(initialWinState.alwaysOnTop, false, '--background must not pin alwaysOnTop');
    console.log('PASS --background launch stays unobtrusive without alwaysOnTop');

    client = new Client({ name: 'bg-focus-e2e', version: '1.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve('dist/mcp/index.js')],
      cwd: process.cwd(),
      env,
      stderr: 'pipe',
    });
    transport.stderr.on('data', () => {});
    await client.connect(transport);

    const raw = (name, args = {}) => client.callTool({ name, arguments: args });
    const call = async (name, args = {}) => {
      const result = await raw(name, args);
      assert.ok(!result.isError, name + ': ' + JSON.stringify(result.content));
      assert.ok(result.structuredContent, 'Structured output required for ' + name);
      return result.structuredContent.result;
    };

    // 1. Non-active read-only profile ("research") reads URL via fetch WITHOUT switching active profile ("default")
    const risetTask = await call('browser_start_task', { profileId: 'research', readOnly: true });
    assert.equal(risetTask.profileId, 'research');
    assert.equal(risetTask.readOnly, true);

    const navBlocked = await raw('browser_navigate', { taskId: risetTask.id, url: baseUrl + '/repo' });
    assert.equal(navBlocked.isError, true, 'navigate on non-active profile must still require switch');

    const fetched = await call('browser_read_text', {
      taskId: risetTask.id,
      url: baseUrl + '/repo',
      source: 'fetch',
    });
    assert.equal(fetched.source, 'fetch');
    assert.ok(fetched.markdown.includes('Hero Public Repo'), 'background fetch must read target page');

    const profilesAfterFetch = await call('browser_list_profiles');
    assert.ok(profilesAfterFetch.some(p => p.id === 'default' && p.isActive), 'active window profile must remain default');
    await call('browser_complete_task', { taskId: risetTask.id });
    console.log('PASS non-active read-only profile reads URL via fetch without switching window profile');

    // 2. Navigate and take screenshots while unfocused, minimized, AND hidden
    const task = await call('browser_start_task', { profileId: 'default' });
    await call('browser_navigate', { taskId: task.id, url: baseUrl + '/visual' });

    // 2a. Minimized screenshot
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.minimize();
    });
    await new Promise(r => setTimeout(r, 300));
    const minShot = await raw('browser_screenshot', { taskId: task.id });
    assert.ok(!minShot.isError, 'minimized screenshot failed: ' + JSON.stringify(minShot.content));
    assert.ok(minShot.content.some(c => c.type === 'image' && c.data.length > 200), 'minimized screenshot must return valid image');
    const afterMinState = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { minimized: w.isMinimized(), alwaysOnTop: w.isAlwaysOnTop() };
    });
    assert.equal(afterMinState.minimized, true, 'taking a screenshot must not un-minimize/pop up the window');
    assert.equal(afterMinState.alwaysOnTop, false);
    console.log('PASS screenshot works while minimized without popping window up');

    // 2b. Hidden screenshot (browser_set_visibility false)
    await call('browser_set_visibility', { taskId: task.id, visible: false });
    await new Promise(r => setTimeout(r, 200));
    const hiddenShot = await raw('browser_screenshot', { taskId: task.id });
    assert.ok(!hiddenShot.isError, 'hidden screenshot failed: ' + JSON.stringify(hiddenShot.content));
    assert.ok(hiddenShot.content.some(c => c.type === 'image' && c.data.length > 200), 'hidden screenshot must return valid image');
    const afterHiddenState = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { visible: w.isVisible(), alwaysOnTop: w.isAlwaysOnTop() };
    });
    assert.equal(afterHiddenState.visible, false, 'hidden screenshot must keep window hidden');
    assert.equal(afterHiddenState.alwaysOnTop, false);
    console.log('PASS screenshot works while hidden without popping window up');

    // 2c. setVisibility(true) shows without pinning alwaysOnTop
    await call('browser_set_visibility', { taskId: task.id, visible: true });
    const afterShowState = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { visible: w.isVisible(), alwaysOnTop: w.isAlwaysOnTop() };
    });
    assert.equal(afterShowState.visible, true);
    assert.equal(afterShowState.alwaysOnTop, false, 'setVisibility(true) must not pin alwaysOnTop');
    console.log('PASS setVisibility(true) shows unobtrusively without alwaysOnTop');

    // 3. CAPTCHA / human intervention MUST restore & show window (and release alwaysOnTop after raising)
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.minimize();
    });
    await new Promise(r => setTimeout(r, 250));
    const intervention = await call('browser_request_human_intervention', {
      taskId: task.id,
      reason: 'CAPTCHA Required',
      message: 'Selesaikan verifikasi CAPTCHA untuk uji fokus.',
      timeoutMs: 15000,
    });
    assert.equal(intervention.status, 'human_required');
    await win.locator('#intervention-banner').waitFor({ state: 'visible' });
    const duringCaptcha = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { visible: w.isVisible(), minimized: w.isMinimized(), alwaysOnTop: w.isAlwaysOnTop() };
    });
    assert.equal(duringCaptcha.visible, true, 'CAPTCHA intervention must make window visible');
    assert.equal(duringCaptcha.minimized, false, 'CAPTCHA intervention must restore minimized window');
    assert.equal(duringCaptcha.alwaysOnTop, false, 'alwaysOnTop must be released after raising so user can switch to 2FA/notes');

    await win.locator('#intervention-resume').click();
    await win.locator('#intervention-banner').waitFor({ state: 'hidden' });
    await call('browser_complete_task', { taskId: task.id });
    console.log('PASS CAPTCHA intervention restores & surfaces window cleanly');
  } finally {
    if (client) await client.close().catch(() => {});
    if (app) await app.close().catch(() => {});
    if (server.listening) await new Promise(r => server.close(r));
    if (userDataDir) { try { rmSync(userDataDir, { recursive: true, force: true }); } catch {} }
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
