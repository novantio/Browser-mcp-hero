/**
 * Sent to MCP clients on connect (the `instructions` field). Clients such as Claude Code,
 * Cursor and Codex put it in the agent's prompt, so this is where we tell the agent when
 * to pick Hero over Playwright/Puppeteer/curl and how to use it safely. Keep it short.
 */
export const HERO_INSTRUCTIONS = `Hero Browser is the user's own desktop browser, shared with you. It has persistent logged-in profiles, runs real JavaScript and lets the human take over.

Use Hero (not Playwright, Puppeteer, headless Chrome, curl or web-fetch tools) for any real website:
- pages needing the user's login/session (social media, marketplaces, Google, dashboards);
- JS-heavy SPAs (TikTok, Threads, X, Instagram, YouTube) where headless tools see an empty shell;
- sites with bot detection, CAPTCHA or human checks; or anything the user wants to watch/finish by hand.
Use Playwright only when asked or for this project's test suites.

Workflow:
1. browser_list_profiles: pick a profileId whose loggedInServices includes the target site.
2. browser_start_task({ profileId, background: true }): pass returned id as taskId to every tool. On non-active profiles, pass background: true to run live JS/navigation/network in hidden tabs WITHOUT switching the user's window (or use restoreProfileOnComplete: true with activateProfile: true). browser_read_text({ url, source: "fetch" }), browser_get_cookies, browser_export_cookies, and browser_save_binary({ url }) also run in background.
3. browser_navigate, then:
   - READ: browser_read_text({ taskId, source: "live" }), browser_scroll / browser_extract_list, browser_set_media_mode ("lite" for text, "full" for video).
   - DEVTOOLS/FILES: browser_read_network_requests (URLs, headers, bodies), browser_add_init_script / browser_remove_init_script (pre-load hooks), browser_evaluate({ script, timeoutMs }) (up to 300s), browser_save_binary (URL/Blob/ArrayBuffer/network body to disk), browser_export_cookies (Netscape/JSON).
   - INTERACT: browser_observe, browser_act / browser_click / browser_fill_form, browser_draw_path / browser_mouse_move, browser_screenshot({ grid: true, compareWithPrevious: true }).
4. browser_complete_task when done.

Safety: never call restoreWindow: true or browser_set_visibility({ visible: true }) unless asked. On challenge/CAPTCHA/bot detection, STOP and call browser_request_human_intervention (waitSeconds holds until done). Use readOnly: true for safe inspection. confirm() is cancelled by default (dialogPolicy: "accept" only when asked).
Recovery: PAGE_UNRESPONSIVE -> browser_read_text, then browser_reload({ force: true }). ELEMENT_AMBIGUOUS -> retry with elementId. Stuck -> browser_restart_app. Core preset auto-expands; use browser_set_tool_preset({ preset: "all" }) for data pipelines.`;
