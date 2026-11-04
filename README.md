<p align="center">
  <img src="docs/images/banner.svg" alt="Hero Browser: a browser that people and AI agents share" width="100%">
</p>

<p align="center">
  <b>English</b> · <a href="README.id.md">Bahasa Indonesia</a>
</p>

<p align="center">
  <a href="https://www.paypal.com/qrcodes/p2pqrc/UGWZ2YHA66678"><img src="docs/images/donate-paypal.svg" alt="Donate via PayPal" height="44"></a>
</p>

<p align="center"><sub>Hero Browser is free for personal and non-commercial use (see [License](#license)). If it saves you time, a donation helps keep it maintained.</sub></p>

Hero Browser is an Electron + TypeScript desktop browser that a person and an AI agent use together. The agent drives it through an MCP server (`@modelcontextprotocol/sdk`). The person keeps the logins, watches the work, and takes over when a site asks for a CAPTCHA or a code.

**Version 0.4.** Browser automation (navigate, click, type, screenshot, structured extraction), managed tabs, persistent profiles with isolated data, shared sessions, native Google/TikTok/Twitter OAuth popups, a task engine with ownership locks, and **human-in-the-loop challenge handling** (CAPTCHA, MFA, manual verification).

<p align="center">
  <img src="docs/images/hero-browsing.png" alt="Hero Browser window with a page open and the workspace panel on the right" width="900">
</p>

> **Languages.** The Hero window speaks Bahasa Indonesia, English and 中文. Pick one in the 🌐 menu at the top right. The first launch follows your system language; set `HERO_LANG=id`, `en` or `zh` to force one. A few core messages (some error texts, the engine-update status and the title of a new tab, "Tab baru") are still Indonesian only. The documentation is English by default, with an Indonesian copy next to it.

## Why Hero

- **Real logins, kept by the person.** Persistent profiles hold cookies, localStorage and cache. The agent picks a logged-in profile and never receives a password.
- **A person can step in.** Hero detects TikTok puzzles, Cloudflare Turnstile, reCAPTCHA, hCaptcha, Arkose, Geetest and DataDome. The task pauses, an amber banner appears, and the person solves it in the same window.
- **JavaScript-heavy sites work.** TikTok, Threads, X, Instagram and YouTube comments render in a real Chromium, so the agent does not see an empty shell.
- **Cheap to read.** `browser_read_text` returns compact markdown with numbered links, and a no-images mode cuts page weight (a Wikipedia article went from 642 KB to 90 KB).
- **Data tools included.** Scrape jobs, multi-strategy extraction, selector healing, monitors and dataset export are part of the same server.
- **Local and sandboxed.** The MCP bridge listens on `127.0.0.1` with a random token. Remote pages get no Node.js, no preload and no file access.

## Install for AI agents

Give your agent (Claude Code, Codex, Cursor, Cline, Gemini CLI, opencode, ...) this one sentence:

```text
Install Hero Browser by following https://github.com/novantio/Browser-mcp-hero/blob/main/docs/INSTALL.md
```

**[docs/INSTALL.md](docs/INSTALL.md)** covers cloning, building, registering the MCP server per client, verification, usage and an error-recovery table.

## Run it yourself

Requires Node.js 22 or newer.

```sh
npm ci
npm start
```

On Windows, after the dependencies are installed, double-click **start.cmd** or run:

```sh
node scripts/start.cjs
```

The launcher builds the TypeScript and opens Electron. `npm run restart` rebuilds and reopens the running app (an agent can call `browser_restart_app`). The app needs no API key and no dev server. If a persistent build is already open, a second launch focuses that window.

The global npm wrapper on the original development machine was broken, so the direct launcher above is the dependable path once dependencies are installed.

## How it works

<p align="center">
  <img src="docs/images/architecture.svg" alt="AI client talks to the Hero MCP server over stdio; the server talks to the Hero Browser app over an authenticated local RPC; a person works in the same window" width="100%">
</p>

1. The Hero app starts and writes a local bridge file, `%APPDATA%/Hero Browser Profiles/mcp-bridge.json`, holding a local port and a random per-session token.
2. The MCP stdio server (`dist/mcp/index.js`) reads that file and connects your AI client to the running app.
3. If the app is not running, the MCP server can start it.

### A typical task

<p align="center">
  <img src="docs/images/workflow.svg" alt="Flow: list profiles, start task, navigate, read or act, complete task; on a CAPTCHA the agent stops and requests human intervention" width="100%">
</p>

1. `browser_get_profile_logins` or `browser_list_profiles`: find a profile whose `loggedInServices` includes the target site (TikTok, YouTube, Instagram, X, GitHub, ...).
2. `browser_start_task({ profileId })`: returns a `taskId` and locks the session.
3. **Read:** `browser_read_text({ taskId, url? })` turns a page into compact lynx-style markdown with numbered links `[text][n]`. Fetch mode downloads the HTML with the profile's cookies and runs no JavaScript, so a heavy page cannot hang the agent.
4. **Interact:** `browser_observe` (numbered elements; twin buttons get a `(dekat: ...)` hint), then `browser_act`, `browser_click` with `elementId`, or `browser_fill_form`. `browser_act` refuses ambiguous targets with `ELEMENT_AMBIGUOUS` and lists the candidates instead of guessing.
5. **Recover:** `PAGE_UNRESPONSIVE` → `browser_read_text`, then `browser_reload({ force: true })`. Stale cache → `browser_reload({ hard: true })`. Total freeze → `browser_restart_app`.
6. `browser_set_visibility({ taskId, visible: false })` runs without showing the window.
7. **Human intervention:** when a challenge is detected the task switches to `human_required`, or the agent calls `browser_request_human_intervention`. The window shows a banner, the person solves the puzzle and clicks **Continue**.
8. **Data:** `data_extract_multistrategy` tries the network response, embedded JSON, JSON-LD, the DOM and ARIA in order. `scraper_heal_selector` repairs a selector after a site changes its markup.
9. `browser_complete_task({ taskId })` releases the session lock.

A paused task still locks the whole shared-session group. If the active profile is changed by hand, switch back to the task's profile before continuing. Concurrent operations get `BROWSER_BUSY`.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/hero-intervention.png" alt="Human intervention banner shown above a page"><br><sub><b>Human takes over.</b> The banner appears when a site asks for verification.</sub></td>
    <td width="50%"><img src="docs/images/hero-profiles.png" alt="Manage profiles dialog"><br><sub><b>Profiles.</b> Duplicate with login, rename, clear site data, delete.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/hero-mcp.png" alt="MCP integration dialog with a ready-to-copy configuration"><br><sub><b>One-click MCP config.</b> Copy the block for Claude Desktop, Cursor, Gemini or the CLI.</sub></td>
    <td width="50%"><img src="docs/images/hero-data.png" alt="Data and AI runtime panel with the Jobs tab"><br><sub><b>Data and AI runtime.</b> Jobs, copilot, network, review, recorder, datasets, search.</sub></td>
  </tr>
</table>


### One app, three languages

<table>
  <tr>
    <td width="33%"><img src="docs/images/hero-home.png" alt="Hero Browser in English"><br><sub><b>English</b></sub></td>
    <td width="33%"><img src="docs/images/hero-home.id.png" alt="Hero Browser dalam Bahasa Indonesia"><br><sub><b>Bahasa Indonesia</b></sub></td>
    <td width="33%"><img src="docs/images/hero-home.zh.png" alt="Hero Browser 中文界面"><br><sub><b>中文</b></sub></td>
  </tr>
</table>

## Agent skill

The folder [`skills/hero-browser`](skills/hero-browser/SKILL.md) is a `SKILL.md` playbook that tells an agent **when** to pick Hero and **how** to use it safely: the task loop, the stop-on-CAPTCHA rule, which tool to read with, and error recovery. It does not replace the MCP server; it makes the agent use it well.

- Install it for Claude Code: copy `skills/hero-browser` to `~/.claude/skills/hero-browser`.
- Build a zip for a marketplace: `npm run skill:pack` writes `dist-skill/hero-browser.zip`.
- Details are in [skills/README.md](skills/README.md).

## Getting started with profiles

1. Pick **Instagram** from the **Profile** menu at the top right.
2. Click the Instagram shortcut and log in by hand.
3. Pick the **YouTube** profile, open the YouTube shortcut and log in.
4. Click **Save data now** to write pending changes to disk right away. Chromium also saves automatically, and the app waits for the save when it closes normally.
5. Reopen the app and pick the same profile to use that site's data again.

Built-in profiles: Default, Instagram, YouTube, Research. A profile name is a label, not a site restriction: every profile can open any site. By default cookies, localStorage, IndexedDB and cache are kept apart per profile. The Share option links chosen profiles to one source session. Tabs stay alive while you switch profiles, as long as the app is open.

The **New profile** form creates extra profiles, up to 20. **Delete profile** asks for confirmation, closes the profile's tabs and clears that profile's site data only. Default cannot be deleted. Deletion uses the Chromium API, so an empty container directory may remain on disk.

### Manage profiles: duplicate a login, rename, delete

Click **⚙ Manage** at the top right (or press Ctrl+Shift+P). Each profile has **Use**, **Duplicate…**, **Rename** and **Delete**. When a button is disabled, hovering over it shows why.

- **Duplicate** makes a separate new profile. With **Copy login** ticked, the source profile's login cookies are copied too: profile A logged in as Google a1 gives profile B also logged in as Google a1. localStorage is not copied. Because it is the same account, logging out of one profile can end the login in the other.
- **Share login…** (formerly "Share session") makes several profiles use one live session.
- Hide the side panel with **◧ Hide panel**, the **»** button or Ctrl+Shift+B so the page uses the full width. The choice is remembered after a restart.

### Session cookies

Session cookies (no expiry date) are set per profile under **Manage profiles → "Session: kept / not kept"**:

- **Remembered:** session cookies are extended to 30 days so a login survives a restart. This is the default for older profiles. The downside is that a bad session state, such as a failed verification, is kept too.
- **Not remembered:** normal browser behavior; session cookies disappear when Hero closes. This is the default for new profiles.
- **Shopee session cookies are always excluded** and never extended, because Shopee keeps its anti-bot verification state there.

If a site keeps failing because of an old session or marker, use **Manage profiles → "Clear site data…"**. The app does not export tokens and does not guess authentication state.

### Sign-in from version 0.1

Version 0.1 used a temporary in-memory partition. A login in a still-open 0.1 window does **not** move to 0.2 or later, and there is no live migration path from the old version.

The persistent version uses a different data directory so it can run alongside the old window. Log in once more on the new profile. Do not rely on a 0.1 window to keep a login after it is closed.

## Storage and session limits

On Windows the persistent data lives in:

```text
%APPDATA%/Hero Browser Profiles/
  profiles.json                 Names, IDs, creation time and the selected profile
  Partitions/hero-<profileId>/  Site data managed by Chromium
```

The actual partition directory follows Electron. User-supplied profile names are never used as paths; extra profiles use a UUID. The metadata file is written atomically. Corrupt metadata is reported, not silently replaced.

**Persistent storage does not guarantee a login forever.** Cookies with an expiry date are kept by Chromium. sessionStorage is not guaranteed to survive a restart, and a site can end a login or ask for verification again.

The last selected profile is restored on launch. The list of open URLs and tabs is not restored after a restart. The app has no built-in password store and no import of other accounts' cookies.

## Browser basics

- Tabs, address bar, Google search, back/forward, reload and stop.
- HTTP/HTTPS popups become managed tabs.
- A page that fails to load shows a retry button.
- At most 30 tabs in total across all profiles.
- Ctrl/Cmd+L, Ctrl/Cmd+T, Ctrl/Cmd+W, Ctrl/Cmd+R; Alt+Left/Right.
- The session panel can be hidden.

Remote pages have no Node.js, no internal preload and no filesystem access. Camera, microphone, geolocation, notifications and downloads are denied until a permission UI exists. Local and external protocols are not opened.

`ProfileManager` locks by task owner and rejects a different owner, and it refuses to delete a locked profile. The lock is wired into the task engine and every MCP action. Task status and activity are shown in the UI.

## Low-data mode (no images or video)

Click **▣ Images & video: on** in the toolbar (or press Ctrl+Shift+L) to switch to **Low-data mode**. Pages and JavaScript keep running, so comments, threads and search results still appear. Images, video and audio are not loaded. Fonts and text still load, and image alt text is still shown.

Example: on a Wikipedia article the download dropped from 642 KB to 90 KB. The choice applies to all tabs and profiles and is remembered after a restart. CAPTCHA and verification puzzle images are always loaded so they can be solved.

Agents use the `browser_set_media_mode` tool, then `browser_read_text` with `source: "live"`.

TikTok, Threads and marketplaces have strict bot detection. Use a profile you logged in yourself, do not reload repeatedly, and hand over to a person as soon as a verification popup appears.

## Gmail / Google and shared sessions

1. Pick a profile that already has a Google login, for example YouTube.
2. The **Gmail / Google** button opens Gmail in a new tab in that profile's session. If you are not logged in, sign in through the Google page as usual.
3. Click **Share login…**, pick the target profiles or **Select all**, then **Share login**.
4. Read the confirmation of the affected profiles. The target tabs are closed to swap the session; save your work first.

Sharing uses one live Chromium session, with no cookie or password export and import. **Every site login** in the source session is shared, not only Google. Logging out of one profile also applies to the other members of the shared session. This does not make an Instagram account sign in with a Google account automatically.

The target's own private session is still kept. **Stop sharing login** on a recipient returns it to that private session. On the source profile, the same button returns all recipients to their own private sessions. Tabs of changed profiles are closed; reopen the sites you want.

If a target was previously the source of a group, the members of that group move too and are listed in the confirmation. A source profile cannot be deleted while other profiles use it. Deleting a recipient clears only its private session, not the source session.

**Select all** applies to the profiles that exist at that moment. New profiles stay private until chosen for sharing. The sharing choice survives a restart. Logins follow each site's rules and are not guaranteed to stay active forever.

`tests/sharing.cjs` verifies that a cancelled confirmation does nothing, sharing for a selection and for all, shared logout, restoring private sessions, restart, deleting a recipient and the Google shortcut. All of it uses synthetic localhost data.

## Model Context Protocol (MCP) and AI editor integration

Hero Browser provides **113 MCP tools**: 62 browser tools and 51 data tools. By default only the **core** preset (34 essential tools) is active to save tokens. An agent can open the `automation`, `data` or `all` preset with `browser_set_tool_preset`, or you can set the env var `HERO_TOOL_PROFILE=all`. The tools connect to Cursor, VS Code Cline/Roo, Windsurf, Claude Desktop, Zed, Antigravity and other editors and AI clients.

📖 **[Full multi-editor integration guide (docs/mcp-client-setup.md)](docs/mcp-client-setup.md)**

### Quick MCP config

Add this block to your editor's MCP configuration:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": ["/path/to/hero-browser/dist/mcp/index.js"]
    }
  }
}
```

Claude Code: `claude mcp add hero-browser --scope user -- node /path/to/hero-browser/dist/mcp/index.js`

| Editor / AI client | Config file location |
|---|---|
| **Cursor** | `.cursor/mcp.json` in the project root, or *Cursor Settings → Features → MCP* |
| **VS Code (Cline / Roo)** | `cline_mcp_settings.json`, or the MCP Servers tab in the Cline sidebar |
| **Windsurf** | `%USERPROFILE%\.codeium\windsurf\mcp_config.json` |
| **Claude Desktop** | `%APPDATA%\Claude\claude_desktop_config.json` |
| **Antigravity / Gemini** | `mcp_config.json` in the workspace folder |

### Tool catalog summary

| Domain | Count | Main tools |
|---|---|---|
| **Browser and control** | 62 | `browser_navigate`, `browser_click`, `browser_type`, `browser_scroll`, `browser_observe`, `browser_act`, `browser_read_text`, `browser_extract_list`, `browser_set_visibility`, `browser_evaluate`, `browser_request_human_intervention` |
| **Scraping, extraction and datasets** | 51 | `scrape_create_job`, `scrape_run_job`, `scrape_get_results`, `data_extract_multistrategy`, `browser_collect`, `scraper_heal_selector`, `schema_check_drift`, `dataset_build`, `dataset_export`, `data_search`, `monitor_create`, `monitor_compare_snapshots`, `recorder_start`, `network_get_recipe`, `network_replay_recipe`, `frontier_push_urls`, `data_get_lineage` |

The full list by job is in [skills/hero-browser/references/tool-catalog.md](skills/hero-browser/references/tool-catalog.md).

### Cancellation and sensitive data

A timeout stops the request; an MCP cancellation is forwarded to the browser wait and to the task. A click that already happened cannot be undone. The runner does not repeat an action automatically when a response fails to arrive.

DOM reads work on a filtered copy; passwords, hidden inputs, form values and scripts are not sent. The audit log does not store typed text. Screenshots still contain whatever is visible on screen.

See [architecture](docs/architecture.md) and the [audit completion checklist](docs/todo-status.md) for test evidence and implementation limits. These two pages are in Indonesian.

## Automatic engine updates

Hero checks for stable Electron releases on a schedule and prepares a new Chromium in the background. The **ENGINE BROWSER** panel shows the version, progress, an automatic option and a manual check button. A verified engine is used on the next launch through **start.cmd** or **npm start**, without a forced restart or deleting logins.

This supports Windows x64/arm64 when the app runs from the project. Storage, verification, MCP and installer distribution limits are in the [engine update guide](docs/engine-updates.md) (Indonesian).

### Updating without resetting logins

The data location and the profile partition identity do not change. When ready, click Save now, then close and reopen the app normally to use the new code. Do not delete profiles or the data folder to update. Login sessions remain subject to each site's policy.

## Support the project

Hero Browser is free for personal and non-commercial use (see [License](#license)). If it saves you time, you can donate through PayPal: click the button, or scan the code with your phone.

<p align="center">
  <a href="https://www.paypal.com/qrcodes/p2pqrc/UGWZ2YHA66678"><img src="docs/images/donate-qr.svg" alt="QR code card for donating to Hero Browser through PayPal" width="300"></a>
</p>

## Checks

```sh
npm run typecheck
npm test
npm run test:e2e
```

Without the npm wrapper:

```sh
node scripts/build.cjs
node --test tests/*.test.cjs
node tests/electron.cjs
node tests/persistence.cjs
```

Unit tests verify URLs, IPC, metadata, profile validation, deletion and ownership locks.

The Electron tests use a localhost server and synthetic data in a separate test directory. The persistence test closes and reopens Electron and verifies persistent cookies, localStorage, IndexedDB, profile separation, single-instance behavior, cancelling and deleting profiles, and renderer cleanliness. Your own Instagram and YouTube accounts are never touched by the tests.

### Regenerating the README images

```sh
npm run docs:screenshots
```

This builds the app, opens it once per language (English, Indonesian, Chinese) with a throw-away profile and a local fixture page, and rewrites the PNG files in `docs/images/`: `hero-<name>.png` is English, `.id.png` Indonesian and `.zh.png` Chinese. The SVG diagrams (`banner.svg`, `architecture.svg`, `workflow.svg`) are hand-written and live in the same folder.

## Layout

```text
src/main/
  index.ts               Lifecycle, single-instance, IPC and delete confirmation
  browser-manager.ts     Tabs and navigation per profile
  profile-manager.ts     Persistent metadata and ownership locks
  session-manager.ts     Chromium partitions, flush and data deletion
src/mcp/                 MCP stdio server and the instructions sent to clients
src/preload/index.ts     Restricted UI API
src/renderer/            Browser interface
src/shared/              Types and input validation
skills/hero-browser/     SKILL.md playbook for AI agents
tests/                   Unit and Electron integration tests
docs/architecture.md     Architecture and roadmap (Indonesian)
docs/images/             README banner, diagrams and screenshots
```

Electron 44.2.0, TypeScript 7.0.2, Playwright 1.63.0. Dependencies are pinned in `package-lock.json`.

## License

Hero Browser is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). This is a source-available license, not an OSI-approved open-source license.

- **Free** for personal use, research, hobby projects, and for charities, schools, public research bodies and government institutions.
- **A commercial license is required** to use it for business or to earn money with it: running it inside a company, selling services built on it, or shipping it as part of a paid product.

For a commercial license, open an issue titled "Commercial license" at https://github.com/novantio/Browser-mcp-hero/issues or message [novantio](https://github.com/novantio) on GitHub. The licensor can grant other licenses at any time; this license does not prevent that.

Required Notice: Copyright (c) 2026 novantio (https://github.com/novantio/Browser-mcp-hero)
