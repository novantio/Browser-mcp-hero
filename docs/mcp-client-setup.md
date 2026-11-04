# Connecting Hero Browser MCP to Code Editors & AI Clients

> 🌐 English · [Bahasa Indonesia](mcp-client-setup.id.md)

> Installation from scratch (clone, build, verify) is covered in [INSTALL.md](INSTALL.md). The paths below use `/path/to/hero-browser` as a placeholder; replace it with the path to `dist/mcp/index.js` on your machine.

This document explains how to connect **Hero Browser (Web Data OS & AI Browser)** to code editors and AI environments that support the **Model Context Protocol (MCP)**.

---

## Table of Contents
- [Hero Browser MCP Architecture](#hero-browser-mcp-architecture)
- [Prerequisites](#prerequisites)
- [1. Configuring Cursor](#1-configuring-cursor)
- [2. Configuring VS Code (Cline & Roo Code)](#2-configuring-vs-code-cline--roo-code)
- [3. Configuring Windsurf (Codeium)](#3-configuring-windsurf-codeium)
- [4. Configuring Claude Desktop](#4-configuring-claude-desktop)
- [5. Configuring Zed Editor](#5-configuring-zed-editor)
- [6. Configuring Antigravity IDE](#6-configuring-antigravity-ide)
- [7. Scripts / Custom MCP Clients (Node.js / Python)](#7-scripts--custom-mcp-clients-nodejs--python)
- [Key Tools Available](#key-tools-available)
- [Troubleshooting Common Problems](#troubleshooting-common-problems)

---

## Hero Browser MCP Architecture

Hero Browser uses a **hybrid client-host** architecture:
```
┌────────────────────────────────────────────────────────┐
│     AI Editor (Cursor / VS Code / Claude / Windsurf)   │
└───────────────────────────┬────────────────────────────┘
                            │ Stdio (stdin/stdout JSON-RPC)
┌───────────────────────────▼────────────────────────────┐
│         Hero MCP Server (dist/mcp/index.js)            │
└───────────────────────────┬────────────────────────────┘
                            │ Local Authenticated RPC (mcp-bridge.json)
┌───────────────────────────▼────────────────────────────┐
│      Hero Browser App (Desktop / Headless Runtime)     │
│   • Multi-Strategy Extraction  • CDP Network Intercept │
│   • Human Intervention Pop-up  • Persistent Sessions   │
└────────────────────────────────────────────────────────┘
```

1. **Running browser window:** When Hero Browser is running (`npm start` or `start_hero.bat`), it writes a local bridge file to `%APPDATA%/Hero Browser Profiles/mcp-bridge.json`. The file holds the local RPC port and a random authentication token for that session.
2. **MCP stdio server:** `dist/mcp/index.js` reads the bridge file and connects your AI agent directly to the running browser instance with low latency.

---

## Prerequisites

1. **Node.js**: v22 or newer installed.
2. **Build the project**: Make sure the project has been built at least once:
   ```bash
   cd /path/to/hero-browser
   npm install
   npm run build
   ```
3. **Hero Browser running**: Start Hero Browser before calling tools from your editor:
   ```bash
   npm start
   # Or double-click start_hero.bat on Windows
   ```

---

## 1. Configuring Cursor

Cursor supports MCP natively, either through a workspace config file or the Settings GUI.

### Option A: `.cursor/mcp.json` (recommended)
Create or edit `.cursor/mcp.json` in the root of your workspace or project:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": [
        "/path/to/hero-browser/dist/mcp/index.js"
      ]
    }
  }
}
```

> **Windows note:** Use double backslashes (`\\`) or forward slashes (`/`) in file paths.

### Option B: Cursor Settings GUI
1. Open **Cursor Settings** (`Ctrl + ,` or the gear button in the top right corner).
2. Go to **Features** → **MCP Servers**.
3. Click **+ Add New MCP Server**.
4. Enter the following:
   - **Name**: `hero-browser`
   - **Type**: `command` (stdio)
   - **Command**: `node /path/to/hero-browser/dist/mcp/index.js`
5. Save and check that the green indicator shows *Active*.

---

## 2. Configuring VS Code (Cline & Roo Code)

For Visual Studio Code users with an autonomous AI agent extension such as **Cline** or **Roo Code**:

### A. Cline extension
1. Open the **Cline** extension in the VS Code sidebar.
2. Click the **MCP Servers** tab (terminal/server icon).
3. Click **Configure MCP Servers** (this opens `cline_mcp_settings.json`).
4. Add the following to the `mcpServers` object:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": [
        "/path/to/hero-browser/dist/mcp/index.js"
      ],
      "disabled": false,
      "autoApprove": [
        "browser_navigate",
        "browser_get_dom",
        "browser_read_page",
        "data_extract_multistrategy"
      ]
    }
  }
}
```

### B. Roo Code extension
The steps are the same as for Cline: open Roo Code Settings → MCP Servers → edit `mcp_settings.json`, then add the `"hero-browser"` block shown above.

---

## 3. Configuring Windsurf (Codeium)

Windsurf uses a global MCP config file located at:
- **Windows**: `%USERPROFILE%\.codeium\windsurf\mcp_config.json`
- **macOS / Linux**: `~/.codeium/windsurf/mcp_config.json`

Open the file and add:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": [
        "/path/to/hero-browser/dist/mcp/index.js"
      ]
    }
  }
}
```
Reload Windsurf (*Reload Window*) to load the Hero Browser tools (default core preset, 34 tools).

---

## 4. Configuring Claude Desktop

To use Hero Browser with **Claude 3.7 / 3.5 Sonnet** in the Claude Desktop app:

1. Open the Claude Desktop config file:
   - **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`
   - **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
2. Add the following:

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": [
        "/path/to/hero-browser/dist/mcp/index.js"
      ]
    }
  }
}
```
3. Restart Claude Desktop.
4. A hammer icon (*tool icon*) appears in the corner of the chat, showing *34 tools available* (core preset).

---

## 5. Configuring Zed Editor

Zed has experimental MCP support. Open the Zed `settings.json` (`Ctrl + ,`):

```json
{
  "experimental": {
    "model_context_protocol": {
      "servers": {
        "hero-browser": {
          "command": "node",
          "args": [
            "/path/to/hero-browser/dist/mcp/index.js"
          ]
        }
      }
    }
  }
}
```

---

## 6. Configuring Antigravity IDE

In Antigravity IDE / Gemini CLI, add the following to the workspace or global MCP config file (`mcp_config.json`):

```json
{
  "mcpServers": {
    "hero-browser": {
      "command": "node",
      "args": [
        "/path/to/hero-browser/dist/mcp/index.js"
      ]
    }
  }
}
```

---

## 7. Scripts / Custom MCP Clients (Node.js / Python)

If you are building your own agent or automation script with the official SDK:

### Node.js example (@modelcontextprotocol/sdk)
```javascript
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

async function main() {
  const transport = new StdioClientTransport({
    command: 'node',
    args: ['/path/to/hero-browser/dist/mcp/index.js'],
  });

  const client = new Client({ name: 'my-agent', version: '1.0' });
  await client.connect(transport);

  // Browse and run multi-strategy extraction
  const res = await client.callTool({
    name: 'browser_navigate',
    arguments: { url: 'https://news.ycombinator.com' },
  });
  console.log(res);
}
main();
```

### Python example (mcp package)
```python
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

server_params = StdioServerParameters(
    command="node",
    args=["/path/to/hero-browser/dist/mcp/index.js"]
)

async def run():
    async with stdio_client(server_params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            print(f"Total tools tersedia: {len(tools.tools)}")

if __name__ == "__main__":
    import asyncio
    asyncio.run(run())
```

---

## Key Tools Available

Once Hero Browser MCP is connected, your AI assistant gets access to **113 tools** in any editor (34 enabled by default in the core preset):

| Category | Main tools | Purpose |
|---|---|---|
| **Basic browsing** | `browser_navigate`, `browser_click`, `browser_type`, `browser_scroll` | Full control of web pages with natural interaction |
| **Visibility & human** | `browser_set_visibility`, `browser_request_human_intervention` | Headless mode with an automatic human-intervention pop-up when a CAPTCHA appears |
| **Multi-strategy acquisition** | `data_extract_multistrategy` | 6-layer extraction: CDP Network, State Hydration (`__NEXT_DATA__`), JSON-LD, DOM, ARIA |
| **Self-healing** | `data_heal_selector` | Detects and repairs selectors broken by website changes |
| **Network observability** | `data_get_network_exchanges`, `data_get_network_recipe`, `data_replay_network_recipe` | Records internal API requests/responses and replays them without rendering the DOM |
| **Streaming & frontier** | `data_collect_stream`, `data_frontier_push`, `data_frontier_next` | Infinite-scroll collector with in-flight deduplication |
| **Data lineage** | `data_get_lineage` | Traces where data came from, from record to network exchange and profile |

---

## Troubleshooting Common Problems

1. **Error `Hero Browser belum aktif` or `Bridge file tidak ditemukan`:**
   - **Cause**: Hero Browser was not started before the MCP call.
   - **Fix**: Run `npm start` or double-click `start_hero.bat`. Check that the status panel in the bottom right corner of the browser shows `AI BROWSER RUNTIME: MCP AKTIF`.
2. **Windows path escape errors:**
   - In JSON files, always use double backslashes (`\\`) or plain slashes (`/`), for example `"C:/path/to/hero-browser/dist/mcp/index.js"`.
3. **Switching from headless to headful for CAPTCHA verification:**
   - When your bot is stuck on a Cloudflare Turnstile, call `browser_request_human_intervention`. The browser window pops up on your physical screen (`setAlwaysOnTop`) so you can click through, then the task resumes automatically.
