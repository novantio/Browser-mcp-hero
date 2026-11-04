// Regenerates the README screenshots in docs/images/ from the real app, once per UI language:
//   hero-<name>.png (English), hero-<name>.id.png (Indonesian), hero-<name>.zh.png (Chinese).
//   npm run build && node scripts/capture-screenshots.cjs [en|id|zh ...]
// Uses a throw-away user-data dir and a local fixture page, so no real
// profile, login or personal data can end up in an image.
const { _electron: electron } = require('playwright');
const { createServer } = require('node:http');
const { mkdirSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const out = path.resolve(__dirname, '..', 'docs', 'images');
const RUNS = { en: '', id: '.id', zh: '.zh' };
const requested = process.argv.slice(2).filter(lang => lang in RUNS);
const languages = requested.length ? requested : Object.keys(RUNS);

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Weekly market digest</title>
<style>
  body{margin:0;font:16px/1.6 system-ui,sans-serif;background:#f6f7fb;color:#1b2333}
  header{background:#fff;border-bottom:1px solid #e3e6ef;padding:18px 48px;font-weight:700;display:flex;gap:28px;align-items:center}
  header span{color:#6b7488;font-weight:500}
  main{max-width:880px;margin:36px auto;padding:0 24px}
  h1{font-size:34px;margin:0 0 6px;letter-spacing:-.02em}
  .meta{color:#6b7488;margin-bottom:26px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:24px 0}
  .card{background:#fff;border:1px solid #e3e6ef;border-radius:14px;padding:18px}
  .card b{display:block;font-size:28px;color:#3b5bdb}
  .row{background:#fff;border:1px solid #e3e6ef;border-radius:12px;padding:14px 18px;margin:10px 0;display:flex;justify-content:space-between}
  .tag{background:#e7f5ee;color:#1c7c4d;border-radius:99px;padding:2px 12px;font-size:13px}
</style></head><body>
<header>Northwind Daily <span>Markets</span><span>Tech</span><span>Opinion</span></header>
<main><h1>Weekly market digest</h1><div class="meta">Updated today · 6 min read</div>
<div class="grid"><div class="card"><b>+2.4%</b>Index change</div><div class="card"><b>128</b>Stories tracked</div><div class="card"><b>14</b>Sources compared</div></div>
<div class="row"><span>Chip makers rally on supply outlook</span><span class="tag">Markets</span></div>
<div class="row"><span>Open-source agents reach production</span><span class="tag">Tech</span></div>
<div class="row"><span>Browser runtimes for AI: what changed</span><span class="tag">Tech</span></div>
<div class="row"><span>Why verification steps stay human</span><span class="tag">Opinion</span></div></main></body></html>`;

async function captureLanguage(lang, base) {
  const suffix = RUNS[lang];
  const profileDir = path.join(os.tmpdir(), `hero-shots-${lang}-${process.pid}`);
  const env = { ...process.env, HERO_LANG: lang };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await electron.launch({ args: ['.', '--user-data-dir=' + profileDir], env, timeout: 30000 });
    const win = await app.firstWindow();
    app.context().setDefaultTimeout(10000);
    await win.locator('#welcome h1').waitFor();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await win.waitForTimeout(600);
    // Playwright's page.screenshot() only sees the UI layer, not the native web view that
    // holds the page, so capture the whole OS window instead.
    const shot = async name => {
      await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); w.focus(); });
      await win.waitForTimeout(250);
      const b64 = await app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
        const w = BrowserWindow.getAllWindows()[0];
        const bounds = w.getBounds();
        const scale = screen.getDisplayMatching(bounds).scaleFactor;
        const sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }
        });
        const source = sources.find(s => s.id === w.getMediaSourceId());
        if (!source) throw new Error('window source not found');
        return source.thumbnail.toPNG().toString('base64');
      });
      writeFileSync(path.join(out, name.replace('.png', suffix + '.png')), Buffer.from(b64, 'base64'));
    };

    await shot('hero-home.png');

    await win.locator('#new-tab').click();
    await win.locator('#address').fill(base);
    await win.locator('#address').press('Enter');
    await win.locator('.tab-title', { hasText: 'Weekly market digest' }).waitFor();
    await win.waitForTimeout(700);
    await shot('hero-browsing.png');

    // Real intervention banner component, shown the way the app shows it on a CAPTCHA.
    await win.evaluate(() => { document.getElementById('intervention-banner').hidden = false; });
    await win.waitForTimeout(400);
    await shot('hero-intervention.png');
    await win.evaluate(() => { document.getElementById('intervention-banner').hidden = true; });

    await win.locator('#view-tab-data').click();
    await win.waitForTimeout(500);
    await shot('hero-data.png');
    await win.locator('#view-tab-profiles').click();

    await win.locator('#manage-profiles').click();
    await win.waitForTimeout(500);
    await shot('hero-profiles.png');
    await win.keyboard.press('Escape');
    await win.waitForTimeout(300);

    await win.locator('#btn-mcp-menu').click();
    await win.waitForTimeout(500);
    // Show a neutral install path instead of the machine's real one.
    await win.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        n.nodeValue = n.nodeValue.replace(/[A-Za-z]:[\\/][^"\s]*?dist[\\/]mcp[\\/]index\.js/g, '/path/to/hero-browser/dist/mcp/index.js');
      }
    });
    await shot('hero-mcp.png');
    console.log(`[${lang}] screenshots written`);
  } finally {
    if (app) await app.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
}

(async () => {
  mkdirSync(out, { recursive: true });
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(page); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const lang of languages) await captureLanguage(lang, base);
    console.log('Done:', out);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
