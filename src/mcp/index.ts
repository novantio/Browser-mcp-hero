import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { toolContracts, CORE_TOOL_NAMES, ALWAYS_ENABLED_TOOLS, type ToolContract } from '../shared/mcp-contracts';
import { HERO_INSTRUCTIONS } from './instructions';
import { dataContracts } from '../shared/data-contracts';
import { RpcError, publicError } from '../shared/rpc-error';

export type ToolPreset = 'all' | 'core' | 'automation' | 'data' | 'auto';
export { CORE_TOOL_NAMES, ALWAYS_ENABLED_TOOLS };

const BUILTIN_PRESET_TOOLS = new Set<string>([
  'browser_set_tool_preset',
  'browser_get_tool_preset',
]);

const toolContractNames = new Set(toolContracts.map(t => t.name));
const dataContractNames = new Set(dataContracts.map(t => t.name));

const bridgeInfo = z.object({ port: z.number().int().min(1).max(65535), token: z.string().regex(/^[a-f0-9]{48}$/), pid: z.number(), createdAt: z.number() }).strict();
type BridgeInfo = z.infer<typeof bridgeInfo>;

function getBridgeFilePath(): string {
  const appData = process.env.APPDATA || (process.platform === 'darwin'
    ? path.join(process.env.HOME || '', 'Library/Application Support') : path.join(process.env.HOME || '', '.config'));
  return path.join(process.env.HERO_USER_DATA_DIR || path.join(appData, 'Hero Browser Profiles'), 'mcp-bridge.json');
}

export function requestRpc(port: number, token: string, method: string, params: Record<string, unknown> = {},
  options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({ method, params });
    const req = http.request({
      hostname: '127.0.0.1', port, path: '/rpc', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData), Authorization: 'Bearer ' + token },
    });
    let settled = false;
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
    const fail = (error: unknown) => { if (settled) return; settled = true; cleanup(); reject(error); };
    const abort = () => {
      const error = new RpcError('CANCELLED', 'Permintaan dibatalkan.');
      fail(error); req.destroy(error);
    };
    const timer = setTimeout(() => {
      const error = new RpcError('TIMEOUT', 'Batas waktu permintaan habis.');
      fail(error); req.destroy(error);
    }, options.timeoutMs ?? 70000);
    req.on('error', () => fail(new RpcError('BRIDGE_DISCONNECTED', 'Koneksi browser terputus. Periksa hasil tindakan sebelum mencoba lagi.')));
    req.on('response', res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('aborted', () => fail(new RpcError('BRIDGE_DISCONNECTED', 'Respons terputus. Periksa hasil tindakan sebelum mencoba lagi.')));
      res.on('error', () => fail(new RpcError('BRIDGE_DISCONNECTED', 'Respons browser gagal diterima.')));
      res.on('data', chunk => {
        raw += String(chunk);
        if (Buffer.byteLength(raw) > 20000000) { fail(new RpcError('OUTPUT_LIMIT', 'Hasil terlalu besar.')); req.destroy(); }
      });
      res.on('end', () => {
        if (settled) return;
        if (res.statusCode !== 200) { fail(new RpcError('BRIDGE_REJECTED', 'Browser menolak permintaan.')); return; }
        try {
          const value: unknown = JSON.parse(raw);
          const parsed = z.discriminatedUnion('ok', [
            z.object({ ok: z.literal(true), result: z.unknown().optional() }).strict(),
            z.object({ ok: z.literal(false), error: z.string(), code: z.string() }).strict(),
          ]).parse(value);
          if (!parsed.ok) { fail(new RpcError(parsed.code, parsed.error)); return; }
          settled = true; cleanup(); resolve(parsed.result);
        } catch { fail(new RpcError('INVALID_RESPONSE', 'Respons browser tidak valid.')); }
      });
    });
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) { abort(); return; }
    req.end(postData);
  });
}

// After browser_restart_app the app relaunches itself; launching another copy meanwhile
// would race the rebuild, so only wait for the new bridge during this window.
let restartingUntil = 0;
let restartingFromPid = 0;
let restartingFromCreatedAt = 0;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

async function ensureBridge(signal?: AbortSignal): Promise<BridgeInfo> {
  const filePath = getBridgeFilePath();
  const restarting = Date.now() < restartingUntil;
  const deadline = Date.now() + (restarting ? 60000 : 15000);
  let launched = restarting;
  let livePidPingFailures = 0;
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    let existingLivePid = false;
    if (existsSync(filePath)) {
      try {
        const info = bridgeInfo.parse(JSON.parse(readFileSync(filePath, 'utf8')));
        const isOldRestartingInstance = Date.now() < restartingUntil
          && ((restartingFromPid > 0 && info.pid === restartingFromPid)
            || (restartingFromCreatedAt > 0 && info.createdAt <= restartingFromCreatedAt));
        if (!isOldRestartingInstance) {
          existingLivePid = isPidAlive(info.pid);
          await requestRpc(info.port, info.token, 'ping', {}, { signal, timeoutMs: Math.min(3000, deadline - Date.now()) });
          restartingUntil = 0;
          restartingFromPid = 0;
          restartingFromCreatedAt = 0;
          return info;
        }
      } catch {
        signal?.throwIfAborted();
        if (existingLivePid) livePidPingFailures++;
      }
    }
    // Avoid spawning a duplicate instance while an already-running Hero process is momentarily busy.
    if (!launched && (!existingLivePid || livePidPingFailures >= 3)) {
      launched = true;
      const devStarter = path.resolve(__dirname, '../../scripts/start.cjs');
      let child;
      if (existsSync(devStarter)) {
        child = spawn(process.execPath, [devStarter, '--background'], {
          detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
        });
      } else {
        // Packaged Electron app layout: <appRoot>/resources/app/dist/mcp/index.js
        const appRoot = path.resolve(__dirname, '../../../..');
        const candidates = process.platform === 'win32'
          ? [path.join(appRoot, 'Hero Browser.exe'), path.join(appRoot, 'hero-browser.exe')]
          : process.platform === 'darwin'
            ? [path.resolve(__dirname, '../../../../MacOS/Hero Browser')]
            : [path.join(appRoot, 'hero-browser'), path.join(appRoot, 'Hero Browser')];
        const exe = candidates.find(p => existsSync(p));
        if (exe) {
          child = spawn(exe, ['--background'], {
            detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
          });
        }
      }
      child?.on('error', () => {}); child?.unref();
    }
    await delay(250, undefined, { signal });
  }
  throw new RpcError('BRIDGE_UNAVAILABLE', 'Hero Browser belum dapat dihubungi. Buka aplikasi dan coba kembali.');
}

export function createHeroMcpServer(): McpServer {
  const server = new McpServer({ name: 'hero-browser', version: '0.4.0' }, { instructions: HERO_INSTRUCTIONS });
  const registeredTools = new Map<string, RegisteredTool>();

  const setPresetInput = z.object({
    preset: z.enum(['all', 'core', 'automation', 'data', 'auto']).describe(
      'Tool preset name: "core" (default, ~40 essential navigation, reading, drawing, and recovery tools), "auto" (starts with core and automatically enables form/upload/canvas tools based on observed page content), "automation" (all browser interaction tools), "data" (scraping & dataset pipeline), or "all" (all 105+ tools).'
    ),
    customInclude: z.array(z.string()).optional().describe(
      'Additional tool names to enable outside the selected preset.'
    ),
    customExclude: z.array(z.string()).optional().describe(
      'Tool names to disable from the selected preset.'
    ),
  }).strict();

  const setPresetOutput = z.object({
    result: z.object({
      success: z.boolean(),
      activePreset: z.string(),
      enabledToolsCount: z.number(),
      totalToolsCount: z.number(),
      message: z.string(),
    }).strict(),
  }).strict();

  const getPresetInput = z.object({}).strict();

  const getPresetOutput = z.object({
    result: z.object({
      activePreset: z.string(),
      enabledToolsCount: z.number(),
      totalToolsCount: z.number(),
      availablePresets: z.record(z.string(), z.string()),
      enabledTools: z.array(z.string()),
    }).strict(),
  }).strict();

  // Default to the lean preset: ~105 tool definitions cost tens of thousands of tokens
  // and make tool choice harder. Agents widen it with browser_set_tool_preset.
  let currentPreset: ToolPreset = (process.env.HERO_TOOL_PROFILE as ToolPreset) || 'core';
  if (!['all', 'core', 'automation', 'data', 'auto'].includes(currentPreset)) {
    currentPreset = 'core';
  }
  let lastCustomInclude: string[] | undefined;
  let lastCustomExclude: string[] | undefined;
  const autoDiscoveredTools = new Set<string>();
  let lastBridgeCreatedAt = 0;

  function applyPreset(
    preset: ToolPreset,
    customInclude?: string[],
    customExclude?: string[]
  ): { enabledCount: number; totalCount: number } {
    lastCustomInclude = customInclude;
    lastCustomExclude = customExclude;
    const includeSet = new Set(customInclude || []);
    const excludeSet = new Set(customExclude || []);
    let enabledCount = 0;

    for (const [name, tool] of registeredTools) {
      let shouldEnable = false;

      if (ALWAYS_ENABLED_TOOLS.has(name)) {
        shouldEnable = true;
      } else if (includeSet.has(name)) {
        shouldEnable = true;
      } else if (excludeSet.has(name)) {
        shouldEnable = false;
      } else if (preset === 'all') {
        shouldEnable = true;
      } else if (preset === 'core' || preset === 'auto') {
        shouldEnable = CORE_TOOL_NAMES.has(name) || autoDiscoveredTools.has(name);
      } else if (preset === 'automation') {
        shouldEnable = toolContractNames.has(name);
      } else if (preset === 'data') {
        shouldEnable = dataContractNames.has(name) || CORE_TOOL_NAMES.has(name);
      }

      if (shouldEnable) {
        tool.enabled = true;
        enabledCount++;
      } else {
        tool.enabled = false;
      }
    }

    currentPreset = preset;
    return { enabledCount, totalCount: registeredTools.size };
  }

  function registerContractTool(tool: ToolContract): void {
    const outputSchema = z.object({ result: tool.output }).strict();
    if (registeredTools.has(tool.name) && !BUILTIN_PRESET_TOOLS.has(tool.name)) {
      try {
        registeredTools.get(tool.name)?.remove();
      } catch {}
      registeredTools.delete(tool.name);
    }
    const registered = server.registerTool(tool.name, {
      description: tool.description, inputSchema: tool.input, outputSchema,
    }, async (args, extra) => {
      try {
        const requestedTimeout = typeof (args as Record<string, unknown>)?.timeoutMs === 'number'
          && Number.isFinite((args as Record<string, unknown>).timeoutMs as number)
          ? Number((args as Record<string, unknown>).timeoutMs)
          : 0;
        const rpcTimeoutMs = requestedTimeout > 50000
          ? Math.min(340000, Math.max(70000, requestedTimeout + 20000))
          : 70000;
        const signal = AbortSignal.any([extra.signal, AbortSignal.timeout(rpcTimeoutMs)]);
        const bridge = await ensureBridge(signal);
        if (lastBridgeCreatedAt !== 0 && bridge.createdAt !== lastBridgeCreatedAt) {
          lastBridgeCreatedAt = bridge.createdAt;
          reloadContractTools();
        } else {
          lastBridgeCreatedAt = bridge.createdAt;
        }
        // Never retry a dispatched action: its side effects may already exist.
        const result = await requestRpc(bridge.port, bridge.token, tool.method, args, { signal, timeoutMs: rpcTimeoutMs });
        if (tool.method === 'automation.observe' && (currentPreset === 'core' || currentPreset === 'auto') && result && typeof result === 'object') {
          const obsText = String((result as any).text || '');
          let addedAny = false;
          const maybeEnable = (names: string[]) => {
            for (const n of names) {
              if (!autoDiscoveredTools.has(n)) {
                autoDiscoveredTools.add(n);
                const t = registeredTools.get(n);
                if (t && !t.enabled) {
                  t.enabled = true;
                  addedAny = true;
                }
              }
            }
          };
          if (/\bcombobox\b|\bcheckbox\b|\bradio\b|\(value:/i.test(obsText)) {
            maybeEnable(['browser_inspect_form', 'browser_select_option', 'browser_check', 'browser_create_checkpoint', 'browser_rollback_checkpoint']);
          }
          if (/type="file"|\bupload\b|\bchoose file\b/i.test(obsText)) {
            maybeEnable(['browser_upload_file']);
          }
          if (/\bcanvas\b/i.test(obsText)) {
            maybeEnable(['browser_draw_path', 'browser_drag_and_drop']);
          }
          if (addedAny) {
            try { void Promise.resolve(server.sendToolListChanged()).catch(() => {}); } catch {}
          }
        }
        if (tool.method === 'app.restart') {
          restartingUntil = Date.now() + 60000;
          restartingFromPid = bridge.pid;
          restartingFromCreatedAt = bridge.createdAt;
          const waitForReady = (args as Record<string, unknown>)?.waitForReady !== false;
          if (waitForReady) {
            await delay(600, undefined, { signal }).catch(() => {});
            const newBridge = await ensureBridge(signal);
            lastBridgeCreatedAt = newBridge.createdAt;
            reloadContractTools();
            const readyOutput = outputSchema.parse({
              result: {
                ok: true as const,
                restarting: false,
                ready: true,
                pid: newBridge.pid,
                message: 'Hero Browser selesai di-restart dan sudah siap menerima perintah. Mulai task baru dengan browser_start_task.',
              },
            });
            return { structuredContent: readyOutput, content: [{ type: 'text' as const, text: JSON.stringify(readyOutput) }] };
          }
          reloadContractTools();
          setTimeout(() => {
            try { reloadContractTools(); } catch {}
          }, 3500).unref();
        }
        if (tool.method === 'automation.screenshot') {
          const normalized = typeof result === 'string'
            ? {
                base64: result,
                dataUrl: `data:image/png;base64,${result}`,
                mimeType: 'image/png' as const,
                format: 'png' as const,
                width: 1,
                height: 1,
              }
            : (result as {
                base64?: string;
                dataUrl?: string;
                mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
                format: 'png' | 'jpeg' | 'webp';
                width: number;
                height: number;
                viewport?: { width: number; height: number };
                scroll?: { x: number; y: number };
                scale?: number;
                grid?: boolean;
                gridSize?: number;
                diff?: {
                  changedPercent: number;
                  changedPixels: number;
                  boundingBox?: { x: number; y: number; width: number; height: number };
                  summary: string;
                };
              });
          const extraMeta = {
            ...(normalized.viewport ? { viewport: normalized.viewport } : {}),
            ...(normalized.scroll ? { scroll: normalized.scroll } : {}),
            ...(normalized.scale !== undefined ? { scale: normalized.scale } : {}),
            ...(normalized.grid !== undefined ? { grid: normalized.grid } : {}),
            ...(normalized.gridSize !== undefined ? { gridSize: normalized.gridSize } : {}),
            ...(normalized.diff ? { diff: normalized.diff } : {}),
          };
          const returnFormat = (args as Record<string, unknown>)?.returnFormat ?? 'image';
          if (returnFormat === 'base64') {
            const output = outputSchema.parse({
              result: {
                base64: normalized.base64 || '',
                mimeType: normalized.mimeType,
                format: normalized.format,
                width: normalized.width,
                height: normalized.height,
                ...extraMeta,
              },
            });
            return {
              structuredContent: output,
              content: [{ type: 'text' as const, text: JSON.stringify(output) }],
            };
          }
          if (returnFormat === 'dataUrl') {
            const output = outputSchema.parse({
              result: {
                dataUrl: normalized.dataUrl || `data:${normalized.mimeType};base64,${normalized.base64 || ''}`,
                mimeType: normalized.mimeType,
                format: normalized.format,
                width: normalized.width,
                height: normalized.height,
                ...extraMeta,
              },
            });
            return {
              structuredContent: output,
              content: [{ type: 'text' as const, text: JSON.stringify(output) }],
            };
          }
          // Default ('image'): only send image bytes once in the MCP image block;
          // structuredContent carries compact metadata without duplicating base64/dataUrl.
          const imageMetaOutput = outputSchema.parse({
            result: {
              mimeType: normalized.mimeType,
              format: normalized.format,
              width: normalized.width,
              height: normalized.height,
              ...extraMeta,
            },
          });
          return {
            structuredContent: imageMetaOutput,
            content: [{ type: 'image' as const, data: normalized.base64 || '', mimeType: normalized.mimeType }],
          };
        }
        const output = outputSchema.parse({ result });
        if (tool.method === 'automation.drawPath' && (args as Record<string, unknown>)?.returnPreview === true) {
          // Show the canvas the strokes landed on, so the agent need not take a second call to check.
          const input = args as Record<string, unknown>;
          const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [
            { type: 'text', text: JSON.stringify(output) },
          ];
          try {
            const shot = await requestRpc(bridge.port, bridge.token, 'automation.screenshot', {
              taskId: input.taskId,
              ...(input.elementId !== undefined ? { elementId: input.elementId } : { selector: typeof input.selector === 'string' ? input.selector : 'canvas' }),
              maxWidth: 640,
              includeCursor: false,
            }, { signal }) as { base64?: string; mimeType?: string } | string | null;
            const base64 = typeof shot === 'string' ? shot : shot?.base64;
            if (base64) content.push({ type: 'image', data: base64, mimeType: (typeof shot === 'object' && shot?.mimeType) || 'image/png' });
          } catch {
            // The drawing already happened; a failed preview must not turn it into an error.
          }
          return { structuredContent: output, content };
        }
        return { structuredContent: output, content: [{ type: 'text' as const, text: JSON.stringify(output) }] };
      } catch (error) {
        const safe = publicError(error);
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(safe) }] };
      }
    });
    registeredTools.set(tool.name, registered);
  }

  function reloadContractTools(extraContracts?: ToolContract[]): { enabledCount: number; totalCount: number } {
    let latestToolContracts: ToolContract[] = toolContracts;
    let latestDataContracts: ToolContract[] = dataContracts;
    try {
      for (const modPath of ['../shared/mcp-schemas', '../shared/mcp-contracts', '../shared/data-contracts']) {
        try {
          const resolved = require.resolve(modPath);
          delete require.cache[resolved];
        } catch {}
      }
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const freshMcp = require('../shared/mcp-contracts') as {
        toolContracts?: ToolContract[];
        CORE_TOOL_NAMES?: Set<string>;
        ALWAYS_ENABLED_TOOLS?: Set<string>;
      };
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const freshData = require('../shared/data-contracts') as { dataContracts?: ToolContract[] };
      if (Array.isArray(freshMcp?.toolContracts)) latestToolContracts = freshMcp.toolContracts;
      if (freshMcp?.CORE_TOOL_NAMES instanceof Set) {
        CORE_TOOL_NAMES.clear();
        for (const n of freshMcp.CORE_TOOL_NAMES) CORE_TOOL_NAMES.add(n);
      }
      if (freshMcp?.ALWAYS_ENABLED_TOOLS instanceof Set) {
        ALWAYS_ENABLED_TOOLS.clear();
        for (const n of freshMcp.ALWAYS_ENABLED_TOOLS) ALWAYS_ENABLED_TOOLS.add(n);
      }
      if (Array.isArray(freshData?.dataContracts)) latestDataContracts = freshData.dataContracts;
    } catch {}

    toolContractNames.clear();
    for (const t of latestToolContracts) toolContractNames.add(t.name);
    if (extraContracts) {
      for (const t of extraContracts) toolContractNames.add(t.name);
    }
    dataContractNames.clear();
    for (const t of latestDataContracts) dataContractNames.add(t.name);

    const combined = [...latestToolContracts, ...latestDataContracts, ...(extraContracts || [])];
    for (const tool of combined) {
      registerContractTool(tool);
    }
    const res = applyPreset(currentPreset, lastCustomInclude, lastCustomExclude);
    try {
      void Promise.resolve(server.sendToolListChanged()).catch(() => {});
    } catch {}
    return res;
  }

  // 1. Register dynamic preset management tools
  const setPresetTool = server.registerTool('browser_set_tool_preset', {
    description: 'Dynamically select or switch the Hero Browser tool preset to save tokens. Presets: "core" (default, ~40 essential navigation, reading, drawing & recovery tools), "auto" (automatically enables form/upload/canvas tools based on observed page content), "automation" (all browser interaction tools), "data" (scraping & dataset pipeline), or "all" (all tools).',
    inputSchema: setPresetInput,
    outputSchema: setPresetOutput,
  }, async (args) => {
    try {
      const res = applyPreset(args.preset, args.customInclude, args.customExclude);
      try {
        await server.sendToolListChanged();
      } catch {
        // Transport might not be connected yet
      }
      const output = setPresetOutput.parse({
        result: {
          success: true,
          activePreset: currentPreset,
          enabledToolsCount: res.enabledCount,
          totalToolsCount: res.totalCount,
          message: `Tool preset switched to '${currentPreset}'. ${res.enabledCount} of ${res.totalCount} tools are now enabled.`,
        },
      });
      return {
        structuredContent: output,
        content: [{ type: 'text' as const, text: JSON.stringify(output) }],
      };
    } catch (error) {
      const safe = publicError(error);
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(safe) }] };
    }
  });
  registeredTools.set('browser_set_tool_preset', setPresetTool);

  const getPresetTool = server.registerTool('browser_get_tool_preset', {
    description: 'Get the currently active tool preset, enabled vs total tool counts, available presets, and list of enabled tools.',
    inputSchema: getPresetInput,
    outputSchema: getPresetOutput,
  }, async () => {
    try {
      const enabledList: string[] = [];
      for (const [name, tool] of registeredTools) {
        if (tool.enabled) enabledList.push(name);
      }
      const output = getPresetOutput.parse({
        result: {
          activePreset: currentPreset,
          enabledToolsCount: enabledList.length,
          totalToolsCount: registeredTools.size,
          availablePresets: {
            all: 'All tools enabled (~107 tools)',
            core: 'Default. Essential navigation, text reading, drawing, and recovery tools (~40 tools)',
            auto: 'Starts with core and automatically enables form/upload/canvas tools from page observation',
            automation: 'Complete browser & UI interaction tools (~57 tools)',
            data: 'Data extraction, scraping, monitoring & analytics pipeline (~65 tools)',
          },
          enabledTools: enabledList,
        },
      });
      return {
        structuredContent: output,
        content: [{ type: 'text' as const, text: JSON.stringify(output) }],
      };
    } catch (error) {
      const safe = publicError(error);
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(safe) }] };
    }
  });
  registeredTools.set('browser_get_tool_preset', getPresetTool);

  // 2. Register all browser and data RPC contract tools
  const allContracts = [...toolContracts, ...dataContracts];
  for (const tool of allContracts) {
    registerContractTool(tool);
  }

  // 3. Apply initial preset (defaults to 'core'; HERO_TOOL_PROFILE=all exposes everything)
  applyPreset(currentPreset);

  (server as any).reloadContractTools = reloadContractTools;
  return server;
}
async function main(): Promise<void> {
  const server = createHeroMcpServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write('Hero Browser MCP siap.\n');
}
if (require.main === module) void main().catch(() => { process.stderr.write('MCP gagal dimulai.\n'); process.exitCode = 1; });
