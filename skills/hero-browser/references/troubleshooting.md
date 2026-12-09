# Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| `browser_list_profiles` does not exist | The MCP server is not registered in this client | Point the user to docs/INSTALL.md. Reload the client after they add it |
| `BRIDGE_UNAVAILABLE` | The Hero app is not running or froze | `browser_restart_app` (no taskId), wait 10 to 30 seconds, start a new task |
| `PROFILE_BUSY` | Another task holds the profile | `browser_list_tasks`, complete or cancel that task. `force: true` on `browser_start_task` only with the user's agreement |
| `BROWSER_BUSY` | Two operations ran at once on the same session | Wait for the first call to return, then retry once |
| `PAGE_UNRESPONSIVE` | Heavy or stuck page JavaScript, blocking JS dialog, or renderer crash (check `[cause: ...]` in the error message) | `browser_read_text` (it falls back to fetch), then `browser_reload({ force: true })` (automatically saves a pre-reload snapshot). If the page hangs again right after reload because of autosave, call `browser_reload({ force: true, clearStorage: true })` |
| `PROFILE_READ_ONLY` | Profile or task is in read-only protection mode | Do not click, type, draw, or evaluate scripts on this profile unless the user explicitly asks to disable read-only mode via `browser_set_profile_mode({ profileId, readOnly: false })` |
| Stale coordinates after smooth scroll | Clicking a button/anchor scrolled the page smoothly while drawing started | Pass `waitForStable: true` to `browser_click` / `browser_navigate` / `browser_mouse_move`, or call `browser_wait({ taskId, layoutStable: true })`, then `browser_observe` to get fresh CSS viewport bounds |
| `ELEMENT_AMBIGUOUS` | More than one element matches | Pick one candidate from the error and retry with its `elementId` |
| A click on "Delete" or "Clear" did nothing, result has `dialog.action: "dismissed"` | The page asked `confirm()` and Hero cancelled it, which is the default | If the user wants it done, start the task with `dialogPolicy: "accept"` |
| `browser_draw_path` returns `ELEMENT_NOT_FOUND` for `color`, `tool` or `lineWidth` | No visible control has that exact accessible name, or the page has no brush-size slider | `browser_observe` to read the real names, then use them, or click the control yourself |
| `canvasChanged: false` with a warning | The pixels in the stroke's area did not change, even after a second look 150 ms later | `browser_screenshot` the canvas to confirm. The brush colour may match the background, or a tool such as the eraser is active |
| `browser_observe` with `query` lists elements that do not contain the whole phrase | The phrase matched nothing, so it fell back to elements with all, then any, of its words | Read the note above the list; use fewer or different words |
| `certificate_warning` on navigate | TLS certificate of the host is not valid | Ask the user to approve it in the Hero window, or use another site |
| `human_required` status on a task | A challenge was detected | Wait for the user. Do not retry |
| Empty page from fetch mode | The site is rendered by JavaScript | `browser_navigate`, then `browser_read_text({ taskId, source: "live" })` |
| Page looks outdated | Cache | `browser_reload({ hard: true })` |
| The profile shows as logged out | Session expired or the site ended the login | Ask the user to sign in again in the Hero window. Do not attempt to log in for them on marketplaces, banks or TikTok |
| A site keeps failing because of an old session | Stale cookies or markers | The user can open Manage profiles, then "Clear site data", for that one site |
| Task was idle for more than 10 minutes | It was paused automatically | It resumes on the next command |

If two attempts at the same step fail, stop and report what you tried. Do not loop.
