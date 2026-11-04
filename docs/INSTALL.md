# Installing Hero Browser (for AI agents and people)

🌐 **English** · [Bahasa Indonesia](INSTALL.id.md)

This guide is written so an AI agent (Claude Code, Codex, Cursor, Cline, Gemini CLI, opencode, ...) can install Hero Browser by itself. Give the agent this link:

```text
Install Hero Browser by following https://github.com/novantio/Browser-mcp-hero/blob/main/docs/INSTALL.md
```

Follow the steps in order. Every step has a verification command; do not continue if it fails.

## 1. Prerequisites

| Need | Check | Notes |
|---|---|---|
| Node.js 22 or newer | `node -v` | Download from https://nodejs.org if missing |
| Git | `git --version` | |
| Desktop OS | Windows 10/11, macOS, or Linux with a desktop | Hero is an Electron app with a window; on a headless Linux box run it through `xvfb-run` |

## 2. Clone and build

Pick an install folder. The examples use `~/tools/hero-browser`; on Windows, for example, `C:/tools/hero-browser`. Always use forward slashes `/` in paths.

```sh
git clone https://github.com/novantio/Browser-mcp-hero.git ~/tools/hero-browser
cd ~/tools/hero-browser
npm ci
npm run build
```

Verify:

```sh
node -e "require('./dist/mcp/index.js'); console.log('build OK')"
```

Note the absolute path of the MCP server file. The next steps call it `HERO_MCP`:

```sh
node -p "require('path').resolve('dist/mcp/index.js').split(require('path').sep).join('/')"
```

## 3. Run the app once

```sh
npm start
```

The Hero Browser window opens and the lower-right panel shows **MCP ACTIVE**. After this the MCP server can also start the app by itself when it is not running, so this step is only needed once to confirm Electron works on this machine.

Log in to the sites you need (TikTok, YouTube, Instagram, X, Google, ...) directly in the Hero window, per profile. The agent never receives a password; login sessions are kept in the profile.

> The Hero window speaks Bahasa Indonesia, English and 中文. Pick one in the 🌐 menu at the top right; the first launch follows your system language (or set `HERO_LANG=id|en|zh`). Button names in these docs are the English ones.

## 4. Register the MCP server in your client

Replace `HERO_MCP` with the path from step 2.

### Claude Code

```sh
claude mcp add hero-browser --scope user -- node HERO_MCP
```

Check: `claude mcp list` shows `hero-browser` as connected.

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.hero-browser]
command = "node"
args = ["HERO_MCP"]
```

### JSON-based clients (Cursor, Claude Desktop, Cline/Roo, Windsurf, Gemini CLI, Antigravity)

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": ["HERO_MCP"]
    }
  }
}
```

The config file location for each editor is in [mcp-client-setup.md](mcp-client-setup.md).

### opencode (`opencode.json`)

```json
{
  "mcp": {
    "hero-browser": { "type": "local", "command": ["node", "HERO_MCP"], "enabled": true }
  }
}
```

Reload the client after changing its configuration.

### Make the agent choose Hero, not Playwright

**Automatic, from the server.** When it connects, Hero sends *server instructions* to the MCP client. They say: use Hero for real websites, sites that need a login, JavaScript-heavy pages and sites with bot detection; use Playwright only when asked. Claude Code, Cursor and other clients put these instructions into the agent's prompt. After installing or updating Hero, reload the MCP server (`/mcp` then reconnect in Claude Code, or restart the client).

If the agent still picks Playwright, add one or all of the following.

**1. Project or global instructions.** Add this to `CLAUDE.md` (Claude Code), `AGENTS.md` (Codex, opencode, Cursor) or `GEMINI.md`:

```markdown
## Browser
To open, read or interact with any website, always use the `hero-browser` MCP
(browser_start_task → browser_navigate → browser_read_text / browser_act).
Do not use Playwright, Puppeteer or curl for websites unless I ask,
or to run this project's own test suite.
```

**2. Turn off other browser tools in Claude Code** (optional), in the project's `.claude/settings.json` or `~/.claude/settings.json`:

```json
{
  "permissions": {
    "deny": ["mcp__playwright", "mcp__puppeteer"]
  }
}
```

`mcp__playwright` blocks every tool from the MCP server named `playwright`. Adjust it to the server name shown by `claude mcp list`. In Cursor and Cline, just disable the Playwright server in the MCP list.

**3. Install the Hero skill** (optional but recommended). The skill is a short playbook that teaches the agent the task loop, the stop-on-CAPTCHA rule and error recovery. See [Install the skill](#7-install-the-skill) below.

## 5. Verify from inside the agent

Run these in order:

1. `browser_list_profiles` returns the profile list.
2. `browser_start_task` with `{ "profileId": "research" }` returns an `id`. That is the `taskId`.
3. `browser_read_text` with `{ "taskId": "<id>", "url": "https://example.com" }` returns markdown containing "Example Domain".
4. `browser_complete_task` with `{ "taskId": "<id>" }`.

If all four succeed, the installation is done.

## 6. Recommended usage

By default only the **core** preset (34 tools) is active to save tokens. Add tools when needed with `browser_set_tool_preset` (`"automation"`, `"data"` or `"all"`), or set the env var `HERO_TOOL_PROFILE=all` in the MCP configuration.

Basic workflow:

1. `browser_list_profiles`: pick a profile whose `loggedInServices` contains the target site.
2. `browser_start_task({ profileId })`: keep the `taskId` for every following call. A task that sits idle for more than 10 minutes is paused and resumes automatically on the next command.
3. To **search or read information**, use `browser_read_text`. The result is compact lynx-style markdown with numbered links `[text][n]` and a URL list at the end. To open a link, call it again with a `url` from that list. Fetch mode runs no JavaScript, so it still works on heavy pages.
   Sites whose content is built by JavaScript (TikTok, Threads, X, Instagram) come back empty in fetch mode; the result carries a `hint`. For those sites:
   1. Turn on low-data mode with `browser_set_media_mode({ taskId, mode: "lite" })`. The page still runs but images and video are not loaded (text and fonts are), so it is faster and uses less data.
   2. Open the page with `browser_navigate`.
   3. Read it with `browser_read_text({ taskId, source: "live" })`.

   If the result contains `challenge` (a verification popup or AI detection, common on TikTok), **stop**. Do not reload or retry. Call `browser_request_human_intervention`.
4. To **interact**, use `browser_navigate`, then `browser_observe` (numbered elements `[n]`; twin buttons get a `(dekat: ...)` hint), then `browser_act`, `browser_click` with `elementId`, or `browser_fill_form` for forms.
5. Add `expect` (`{ "text": "..." }`, `{ "url": "..." }` or `{ "selector": "..." }`) to navigate, click and act so the result is verified in one step.
6. On a CAPTCHA or a manual login: `browser_request_human_intervention`. For sites with strict anti-fraud (marketplaces, banks), let the **person** log in directly in the Hero window; repeated login attempts by an agent can get an account blocked.
7. **Profiles:** `browser_duplicate_profile({ profileId, name })` makes a new profile that carries the source profile's login cookies (for example Google a1), `browser_rename_profile`, and `browser_delete_profile({ profileId, confirm: true })` to clean up a temporary profile. `browser_create_profile` does not change the person's active profile unless `switchTo: true`. If a task runs on a profile that is not active yet, call `browser_switch_profile` first.
8. When finished: `browser_complete_task`.

## 7. Install the skill

The repository ships a playbook in [`skills/hero-browser`](../skills/hero-browser/SKILL.md). It is plain `SKILL.md`, which Claude Code, Codex CLI, Cursor, OpenCode and other agents read. It does not install Hero; it assumes steps 1 to 5 are done.

Copy the folder into your agent's skills directory. Keep the folder name `hero-browser`, because it must match the `name:` in the file.

| Agent | Folder |
|---|---|
| Claude Code (all projects) | `~/.claude/skills/hero-browser/` |
| Claude Code (one project) | `<project>/.claude/skills/hero-browser/` |
| Other agents | Check the agent's documentation for its skills directory |

```sh
# Claude Code, all projects
mkdir -p ~/.claude/skills
cp -r skills/hero-browser ~/.claude/skills/
```

On Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
Copy-Item -Recurse skills\hero-browser "$HOME\.claude\skills\"
```

Restart the agent session. Ask it something like "open example.com and read it with Hero" and check that it starts with `browser_list_profiles`.

## 8. Recovery when something goes wrong

| Symptom / error code | Do this |
|---|---|
| `PAGE_UNRESPONSIVE` (heavy or stuck page JavaScript) | `browser_read_text` (reads without JavaScript automatically), then `browser_reload` with `{ "force": true }` to recover the tab |
| `ELEMENT_AMBIGUOUS` | Pick one candidate from the error message and retry with its `elementId` |
| Page looks stale / cached | `browser_reload` with `{ "hard": true }` |
| `certificate_warning` on navigation | The site certificate really is invalid. Ask the person to approve it in the Hero window, or open another site |
| `BRIDGE_UNAVAILABLE` / total freeze | `browser_restart_app` (no taskId), wait about 10 to 30 seconds, then start a new task |
| `PROFILE_BUSY` | The profile is used by another task: `browser_list_tasks`, then finish that task or use `browser_start_task` with `force: true` |

From a terminal:

```sh
npm run restart   # rebuild + reopen the running Hero (or start it)
```

## 9. Updating

```sh
cd ~/tools/hero-browser
git pull
npm ci
npm run restart
```

Profile data and logins are not deleted by an update (`%APPDATA%/Hero Browser Profiles/` on Windows, `~/Library/Application Support/Hero Browser Profiles/` on macOS, `~/.config/Hero Browser Profiles/` on Linux). After an update, reload the MCP server in your client (for example `/mcp` in Claude Code) so the new tool list is read. If `skills/hero-browser` changed, copy it again.
