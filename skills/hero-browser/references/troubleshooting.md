# Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| `browser_list_profiles` does not exist | The MCP server is not registered in this client | Point the user to docs/INSTALL.md. Reload the client after they add it |
| `BRIDGE_UNAVAILABLE` | The Hero app is not running or froze | `browser_restart_app` (no taskId), wait 10 to 30 seconds, start a new task |
| `PROFILE_BUSY` | Another task holds the profile | `browser_list_tasks`, complete or cancel that task. `force: true` on `browser_start_task` only with the user's agreement |
| `BROWSER_BUSY` | Two operations ran at once on the same session | Wait for the first call to return, then retry once |
| `PAGE_UNRESPONSIVE` | Heavy or stuck page JavaScript | `browser_read_text` (it falls back to fetch), then `browser_reload({ force: true })` |
| `ELEMENT_AMBIGUOUS` | More than one element matches | Pick one candidate from the error and retry with its `elementId` |
| `certificate_warning` on navigate | TLS certificate of the host is not valid | Ask the user to approve it in the Hero window, or use another site |
| `human_required` status on a task | A challenge was detected | Wait for the user. Do not retry |
| Empty page from fetch mode | The site is rendered by JavaScript | `browser_navigate`, then `browser_read_text({ taskId, source: "live" })` |
| Page looks outdated | Cache | `browser_reload({ hard: true })` |
| The profile shows as logged out | Session expired or the site ended the login | Ask the user to sign in again in the Hero window. Do not attempt to log in for them on marketplaces, banks or TikTok |
| A site keeps failing because of an old session | Stale cookies or markers | The user can open Manage profiles, then "Clear site data", for that one site |
| Task was idle for more than 10 minutes | It was paused automatically | It resumes on the next command |

If two attempts at the same step fail, stop and report what you tried. Do not loop.
