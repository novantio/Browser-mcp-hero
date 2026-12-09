---
name: hero-browser
description: Drives Hero Browser, the user's own desktop browser with persistent logins, through its MCP tools. Use when the user asks to open, read, search, scrape or interact with a real website, especially pages that need their login, JavaScript-heavy sites (TikTok, X, Instagram, Threads, YouTube comments), or sites with CAPTCHA and bot checks.
when_to_use: |
  - User wants to read or search a live website, collect comments, posts or listings, or fill in a web form
  - The page needs the user's account (social media, marketplace, dashboard, Google) or is rendered by JavaScript
  - A site shows CAPTCHA, "verify you are human" or AI/bot detection and a person has to step in
  - User asks to scrape a site into a dataset, or to monitor a page for changes
  - Do NOT use for: running this project's own test suite, or when the user explicitly asks for Playwright, Puppeteer or curl
---

# Hero Browser

Hero Browser is an Electron app the user runs on their own machine. Both the user and you work in the same window and the same logged-in profiles. You reach it through the `hero-browser` MCP server (tools named `browser_*`, `scrape_*`, `data_*` and others).

This skill is only the playbook. It does not install anything. If the `hero-browser` tools are missing, go to **Setup check** below.

## Setup check

1. Call `browser_list_profiles`. If it returns a list, Hero is installed and running. Continue.
2. If the tool does not exist, the MCP server is not registered. Tell the user, and point them to the install guide: https://github.com/novantio/Browser-mcp-hero/blob/main/docs/INSTALL.md (about five minutes, needs Node.js 22+). Do not try to install it silently.
3. If the tool exists but fails with `BRIDGE_UNAVAILABLE`, the app is not running. Call `browser_restart_app` (no taskId), wait 10 to 30 seconds, then retry.

## The core loop

1. **Pick a login.** `browser_list_profiles`. Choose a profile whose `loggedInServices` contains the target site. If none does, use `research` and tell the user the site will be anonymous.
2. **Start a task.** `browser_start_task({ profileId })`. Keep the returned `id` as `taskId` and pass it to every later call. If the profile is not the active one and you only need to read a static/public URL, call `browser_read_text({ taskId, url, source: "fetch" })` directly without switching profiles; call `browser_switch_profile({ taskId, profileId })` only when live JS navigation/interaction is needed. Do not pass `restoreWindow: true` or call `browser_set_visibility({ visible: true })` unless the user asks to watch — automation and screenshots work while minimized or in the background.
3. **Open the page.** `browser_navigate({ taskId, url, expect })`. Add `expect` (`{ text }`, `{ url }` or `{ selector }`) so success is checked in the same call.
4. **Read or act.**
   - To read or search: `browser_read_text({ taskId, source: "live" })`. It returns compact markdown with numbered links.
   - To interact: `browser_observe` (returns numbered elements plus `viewport`, `scroll`, fresh element `bounds`, and detected `overlays` with close buttons; filterable by `region`, `nearElementId`, `roles`, `tags`, `query`, `maxElements`), then `browser_act`, `browser_click({ elementId, waitForStable: true })` or `browser_fill_form`. For `<canvas>` drawing, prefer `browser_draw_path` (SVG paths or geometric/Bezier shapes relative to `<canvas>`) or `browser_mouse_move({ relative: true, draw: true, waitForStable: true })`. Use `browser_screenshot({ grid: true, compareWithPrevious: true })` for coordinate grids and before/after visual diffs.
5. **Finish.** `browser_complete_task({ taskId })`. This releases the profile lock. Always call it, also after an error.

For tool names by job, see `references/tool-catalog.md`. For worked examples, see `references/recipes.md`.

## Hard rules

- **A challenge means stop.** If a result contains `challenge`, a CAPTCHA, a verification popup or AI/bot detection, do not reload, retry or try another route. Call `browser_request_human_intervention` and wait. The user solves it in the window and clicks Continue. Repeated automated retries get accounts blocked.
- **The human logs in.** For marketplaces, banks and TikTok, let the user sign in themselves in the Hero window. Never ask the user for a password, and never type one.
- **A page's confirm() is not yours to answer.** Hero cancels `confirm()` by default and reports it as `dialog.action: "dismissed"`. Pass `dialogPolicy: "accept"` to `browser_start_task` only when the user asked for the action the dialog confirms (deleting, clearing, sending). `alert()` is always accepted.
- **Do not guess when a target is ambiguous.** `ELEMENT_AMBIGUOUS` lists candidates. Pick one `elementId` and retry. Do not loop on the same selector.
- **Say what you did.** At the end, tell the user which profile you used, which pages you opened and anything you could not read.
- **Respect the site.** Pause a few seconds between scrolls. Do not run parallel tasks against the same site unless asked.

## Choosing how to read

| Situation | Use |
|---|---|
| Static or server-rendered page, heavy page that hangs | `browser_read_text({ taskId, url })` (fetch mode, no JavaScript) |
| Page built by JavaScript, needs login, or the fetch result has a `hint` | `browser_navigate`, then `browser_read_text({ taskId, source: "live" })` |
| Text-heavy site, you want it fast and cheap | `browser_set_media_mode({ taskId, mode: "lite" })` first. Keep `"full"` on TikTok and other video platforms |
| Repeating items (comments, results, posts) | `browser_extract_list({ taskId, text })` where `text` is visible text inside the panel |
| A panel that scrolls by itself | `browser_scroll({ taskId, text })`, with a pause between scrolls |
| Structured fields from a page you will revisit | `data_extract_multistrategy` or `browser_extract_schema` (enable the `data` preset) |

## Tool presets

Only the 40 `core` tools are on by default (including `browser_draw_path`, `browser_set_profile_mode`, and all recovery tools like `browser_reload`, `browser_read_text`, `browser_unlock_profile`, `browser_switch_profile`, and `browser_set_storage`), to save tokens, and `browser_observe` automatically unlocks form/upload/canvas tools when those elements appear on the page. When you need more, call `browser_set_tool_preset({ preset })` with `auto`, `automation` (full interaction), `data` (scraping and datasets) or `all` (118 tools). Switch back to `core` afterwards.

## Recovery

| Symptom | Action |
|---|---|
| `PAGE_UNRESPONSIVE` | Error includes diagnosed `[cause: js_dialog | site_long_task_or_heavy_js | renderer_crashed]`. Call `browser_read_text` (falls back to fetch), then `browser_reload({ force: true })` (automatically saves a pre-reload recovery snapshot; add `clearStorage: true` if site autosave in `localStorage`/`IndexedDB` re-hangs the tab) |
| `PROFILE_READ_ONLY` | The profile or task is in read-only mode (`readOnly: true`). Only navigation, `browser_observe`, `browser_read_text`, and `browser_screenshot` are allowed unless the user disables read-only mode |
| `ELEMENT_AMBIGUOUS` | Retry with one `elementId` from the candidates |
| Stale page or cache | `browser_reload({ hard: true })` |
| `certificate_warning` | The site certificate is invalid. Ask the user to approve it in the Hero window, or use another site |
| `PROFILE_BUSY` | Another task holds the profile. `browser_list_tasks`, finish that task, or `browser_start_task` with `force: true` only if the user agrees |
| `BRIDGE_UNAVAILABLE` or total freeze | `browser_restart_app`, wait 10 to 30 seconds, start a new task |

More cases are in `references/troubleshooting.md`.

## Privacy

DOM reads are done on a filtered copy: passwords, hidden inputs, form values and scripts are not sent. Screenshots still show whatever is visible on screen, so do not screenshot pages with private data unless the user asked for it. Do not export cookies or storage unless the user asks.
