# Recipes

Every recipe assumes you already have a `taskId` from `browser_start_task` and will call `browser_complete_task` at the end.

## 1. Read an article or search results

1. `browser_read_text({ taskId, url })` fetches the page without JavaScript. This is the cheapest option and works on heavy pages.
2. If the result is empty or carries a `hint`, the page is built by JavaScript. Use `browser_navigate({ taskId, url, expect: { text: "<a word you expect>" } })`, then `browser_read_text({ taskId, source: "live" })`.
3. To follow a link, call `browser_read_text` again with a `url` from the numbered list at the end of the previous result.

## 2. Collect comments, replies or listings

1. `browser_set_media_mode({ taskId, mode: "lite" })` on text-heavy sites. Skip this on TikTok and other video platforms.
2. `browser_navigate` to the page.
3. `browser_read_text({ taskId, source: "live" })` and find a short piece of text that is visible inside the panel, for example `466 comments`.
4. `browser_scroll({ taskId, text: "466 comments" })`. Wait a few seconds between scrolls.
5. `browser_extract_list({ taskId, text: "466 comments" })`. Each item comes back with `lines` (name, body, date, like count) and `links`.
6. Stop when the count stops growing. Report how many items you collected and that the list may not be complete.

## 3. Fill in a form and check it worked

1. `browser_navigate` to the form page.
2. `browser_observe` returns numbered elements. Twin buttons show `(dekat: ...)` context to tell them apart.
3. `browser_fill_form` with the fields. Passwords and payment details are for the user to type. Hand over with `browser_request_human_intervention` if needed.
4. Before submitting, show the user what will be sent if the form changes real data.
5. `browser_click({ taskId, elementId, expect: { text: "Thank you" } })` so the outcome is verified in the same call.

## 4. Hand over to the user at a CAPTCHA or login

1. A result contains `challenge`, a verification popup or a login wall.
2. Stop. Do not reload and do not retry.
3. `browser_request_human_intervention({ taskId, ... })`. The Hero window shows an amber banner.
4. Tell the user what you need ("please solve the puzzle in the Hero window and click Continue").
5. When they continue, check the page with `browser_read_text({ taskId, source: "live" })` before going on.

## 5. Turn a site into a dataset

Needs the `data` preset (`browser_set_tool_preset({ preset: "data" })`).

1. `data_extract_multistrategy` on a sample page to see what can be extracted (network response, embedded JSON, DOM, ARIA, tried in that order).
2. `scrape_create_job` defines a persistent job. It does not start on its own.
3. `scrape_run_job`, then `scrape_get_status` until it finishes.
4. `scrape_get_results` returns the records with provenance.
5. `dataset_build`, check `dataset_get_quality`, then `dataset_export`. Exports go to a local file and never overwrite an existing one.
6. If the site changes its markup later, `scraper_heal_selector` and `schema_check_drift` help repair or detect it.

## 6. Watch a page for changes

1. `monitor_create` for the page.
2. `monitor_run` takes a snapshot.
3. `monitor_get_changes` or `monitor_compare_snapshots` shows what differs.
