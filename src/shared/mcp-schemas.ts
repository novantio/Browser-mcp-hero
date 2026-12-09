/** Shared zod schemas for the browser MCP tool contracts (see mcp-contracts.ts). */
import { z } from 'zod';

export const id = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
export const short = z.string().min(1).max(2000);
export const taskInput = { taskId: id };
export const task = z.object({
  id, profileId: id, status: z.enum(['RUNNING', 'PAUSED', 'WAITING_FOR_HUMAN', 'RESUMING', 'COMPLETED', 'FAILED', 'CANCELLED']),
  createdAt: z.number(), updatedAt: z.number(), ttlMs: z.number().optional(), retentionMs: z.number().optional(),
  readOnly: z.boolean().optional(),
  background: z.boolean().optional(),
  restoreProfileOnComplete: z.boolean().optional(),
  previousActiveProfileId: id.optional(),
  dialogPolicy: z.enum(['accept', 'dismiss']).optional(),
  recentActions: z.array(z.object({
    timestamp: z.number(),
    action: z.string(),
    summary: z.string(),
    status: z.string(),
  }).strict()).optional(),
  pausedReason: z.enum(['manual', 'inactivity', 'preempted']).optional(), error: z.string().optional(),
  intervention: z.object({ reason: z.string(), message: z.string(), requestedAt: z.number() }).strict().optional(),
  windowState: z.enum(['normal', 'minimized', 'hidden']).optional(),
  viewport: z.object({ width: z.number(), height: z.number() }).strict().optional(),
  warning: z.string().optional(),
}).strict();
export const socialAccount = z.object({
  platform: z.string(),
  name: z.string(),
  loggedIn: z.boolean(),
  username: z.string().optional(),
}).strict();

export const profile = z.object({
  id, name: z.string(), createdAt: z.number(), sharedWith: id.optional(), stealth: z.boolean().optional(), persistSessionCookies: z.boolean().optional(),
  readOnly: z.boolean().optional(), lockOwner: id.nullable(),
  sessionProfileId: id, sharedProfiles: z.array(id), isActive: z.boolean(), isLocked: z.boolean(),
  loggedInServices: z.array(z.string()).optional(),
  socialAccounts: z.array(socialAccount).optional(),
}).strict();

export const overlayInfo = z.object({
  tag: z.string(),
  name: z.string().optional(),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }).strict().optional(),
  closeButton: z.object({
    elementId: z.number().int().min(1).optional(),
    text: z.string().optional(),
    selector: z.string().optional(),
  }).strict().optional(),
}).strict();

export const dialogInfo = z.object({
  opened: z.boolean(),
  type: z.string().optional(),
  message: z.string().optional(),
  /** True when Hero answered the dialog itself (it always does, so scripts never hang). */
  autoDismissed: z.boolean().optional(),
  /** What Hero answered: 'accepted' pressed OK, 'dismissed' pressed Cancel. */
  action: z.enum(['accepted', 'dismissed']).optional(),
}).strict();

export const tab = z.object({
  id, title: z.string(), url: z.string(), loading: z.boolean(), canGoBack: z.boolean(), canGoForward: z.boolean(), error: z.string().nullable(),
  certificateWarning: z.object({ requestId: id, host: z.string(), url: z.string() }).strict().nullable().optional(),
}).strict();
export const ok = z.object({ ok: z.literal(true) }).strict();
export const expectCondition = z.object({
  selector: short.optional(),
  text: short.optional(),
  url: short.optional(),
  timeoutMs: z.number().int().min(100).max(30000).optional(),
}).strict();
export const actionResult = z.object({
  ok: z.literal(true),
  status: z.enum(['verified', 'unverified', 'not_executed']).optional(),
  detail: z.string().optional(),
  healed: z.boolean().optional(),
  clicked: z.number().int().min(1).optional(),
  url: z.string().optional(),
  urlChanged: z.object({ from: z.string(), to: z.string() }).strict().optional(),
  layoutStable: z.boolean().optional(),
  hitTarget: z.object({
    tag: z.string(),
    id: z.string().optional(),
    role: z.string().optional(),
    name: z.string().optional(),
    elementId: z.number().int().min(1).optional(),
    matchedTarget: z.boolean().optional(),
  }).strict().optional(),
  dialog: dialogInfo.optional(),
  domChanges: z.object({
    added: z.number().int(),
    removed: z.number().int(),
    textDelta: z.string().optional(),
  }).strict().optional(),
  overlays: z.array(overlayInfo).optional(),
}).strict();
export const observedElement = z.object({
  id: z.number().int().min(1),
  tag: z.string(),
  role: z.string(),
  name: z.string(),
  type: z.string().optional(),
  value: z.string().optional(),
  checked: z.boolean().optional(),
  disabled: z.boolean().optional(),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  selected: z.string().optional(),
  href: z.string().optional(),
  context: z.string().optional(),
  bounds: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }).strict().optional(),
}).strict();
export const observeResult = z.object({
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  viewport: z.object({ width: z.number(), height: z.number() }).strict().optional(),
  scroll: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  totalElements: z.number().int().optional(),
  overlays: z.array(overlayInfo).optional(),
  elements: z.array(observedElement).optional(),
  text: z.string(),
}).strict();
export const consoleEntry = z.object({
  level: z.enum(['info', 'warn', 'error', 'debug']),
  message: z.string(),
  source: z.string().optional(),
  line: z.number().int().optional(),
  timestamp: z.number(),
  tabId: z.string().optional(),
}).strict();
export const consoleLogsResult = z.object({
  entries: z.array(consoleEntry),
  summary: z.object({
    total: z.number().int(),
    errorCount: z.number().int(),
    warnCount: z.number().int(),
    infoCount: z.number().int(),
  }).strict(),
}).strict();
export const networkActivityEntry = z.object({
  id: z.string(),
  url: z.string(),
  method: z.string(),
  status: z.number().int().optional(),
  mimeType: z.string().optional(),
  durationMs: z.number(),
}).strict();
export const networkActivityResult = z.object({
  inflightCount: z.number().int(),
  inflightRequests: z.array(z.object({
    id: z.string(),
    url: z.string(),
    method: z.string(),
    durationMs: z.number(),
  }).strict()),
  failedRequests: z.array(networkActivityEntry),
  recentRequests: z.array(networkActivityEntry),
  summary: z.object({
    totalRecorded: z.number().int(),
    inflightCount: z.number().int(),
    failedCount: z.number().int(),
  }).strict(),
}).strict();
export const networkRequestDetailEntry = z.object({
  id: z.string(),
  requestId: z.string(),
  url: z.string(),
  method: z.string(),
  status: z.number().int(),
  mimeType: z.string(),
  resourceType: z.string().optional(),
  encodedDataLength: z.number().optional(),
  timestamp: z.number(),
  durationMs: z.number(),
  requestHeaders: z.record(z.string(), z.string()).optional(),
  responseHeaders: z.record(z.string(), z.string()).optional(),
  postData: z.string().optional(),
  body: z.string().optional(),
  jsonBody: z.unknown().optional(),
}).strict();
export const readNetworkRequestsResult = z.object({
  requests: z.array(networkRequestDetailEntry),
  totalRecorded: z.number().int(),
  returnedCount: z.number().int(),
  inflightCount: z.number().int(),
  cleared: z.boolean().optional(),
}).strict();
export const addInitScriptResult = z.object({
  ok: z.literal(true),
  scriptId: z.string(),
  name: z.string().optional(),
  urlPattern: z.string().optional(),
  activeCount: z.number().int(),
}).strict();
export const initScriptSummary = z.object({
  scriptId: z.string(),
  name: z.string().optional(),
  urlPattern: z.string().optional(),
  preview: z.string(),
  createdAt: z.number(),
}).strict();
export const listInitScriptsResult = z.object({
  scripts: z.array(initScriptSummary),
  count: z.number().int(),
}).strict();
export const removeInitScriptResult = z.object({
  ok: z.literal(true),
  removed: z.number().int(),
  activeCount: z.number().int(),
}).strict();
export const saveBinaryResult = z.object({
  ok: z.literal(true),
  source: z.enum(['url', 'expression', 'network']),
  filePath: z.string(),
  fileName: z.string(),
  sizeBytes: z.number().int().min(0),
  mimeType: z.string(),
  sha256: z.string(),
}).strict();
export const formField = z.object({
  name: z.string(),
  id: z.string(),
  elementId: z.number().int().min(1),
  tag: z.enum(['input', 'select', 'textarea']),
  type: z.string().optional(),
  label: z.string(),
  value: z.string().optional(),
  placeholder: z.string().optional(),
  required: z.boolean(),
  disabled: z.boolean(),
  readOnly: z.boolean(),
  checked: z.boolean().optional(),
  options: z.array(z.object({
    value: z.string(),
    text: z.string(),
    selected: z.boolean(),
  }).strict()).optional(),
}).strict();

export const formSubmitButton = z.object({
  elementId: z.number().int().min(1).optional(),
  text: z.string().optional(),
  tag: z.string(),
  selector: z.string().optional(),
}).strict();

export const inspectFormResult = z.object({
  forms: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    action: z.string().optional(),
    method: z.string().optional(),
    elementId: z.number().int().min(1).optional(),
    fields: z.array(formField),
    submitButton: formSubmitButton.optional(),
  }).strict()),
}).strict();

export const fillFormResult = z.object({
  ok: z.boolean(),
  filled: z.array(z.object({
    field: z.string(),
    elementId: z.number().int().min(1).optional(),
    matchedBy: z.string(),
    type: z.string(),
  }).strict()),
  skipped: z.array(z.object({
    field: z.string(),
    reason: z.string(),
  }).strict()),
  submitted: z.boolean(),
  valid: z.boolean(),
  summary: z.string(),
}).strict();

export const foundElement = z.object({
  elementId: z.number().int().min(1),
  score: z.number(),
  name: z.string(),
  role: z.string(),
  tag: z.string(),
  selector: z.string().optional(),
  boundingBox: z.object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
  }).strict(),
  attributes: z.record(z.string(), z.string()),
  context: z.string().optional(),
}).strict();

export const findElementResult = z.object({
  query: z.string(),
  elements: z.array(foundElement),
}).strict();

export const getStateResult = z.object({
  activeTab: tab.nullable(),
  tabs: z.array(tab),
  activeProfile: z.object({
    id: z.string(),
    name: z.string(),
    isLocked: z.boolean(),
  }).strict(),
  taskStatus: z.string(),
  focusedElement: z.object({
    elementId: z.number().int().min(1).optional(),
    tag: z.string(),
    role: z.string().optional(),
    name: z.string().optional(),
    id: z.string().optional(),
  }).strict().nullable(),
  network: z.object({
    inflightCount: z.number().int(),
  }).strict(),
  console: z.object({
    errorCount: z.number().int(),
    warnCount: z.number().int(),
  }).strict(),
}).strict();

export const healSelectorResult = z.object({
  targetSelector: z.string(),
  resolvedSelector: z.string(),
  confidence: z.number(),
  strategyUsed: z.string(),
  candidates: z.array(z.object({
    selector: z.string(),
    confidence: z.number(),
    tag: z.string(),
    sampleText: z.string(),
  }).strict()),
}).strict();

export const detectChallengeResult = z.object({
  detected: z.boolean(),
  provider: z.string().optional(),
  details: z.string().optional(),
  status: z.string().optional(),
  taskId: id.optional(),
  resumeToken: id.optional(),
}).strict();

export const uploadFileResult = z.object({
  ok: z.literal(true),
  fileCount: z.number().int(),
  files: z.array(z.string()),
}).strict();

export const waitForDownloadResult = z.object({
  ok: z.literal(true),
  fileName: z.string(),
  filePath: z.string(),
  sizeBytes: z.number(),
  mimeType: z.string(),
}).strict();

export const createCheckpointResult = z.object({
  ok: z.literal(true),
  name: z.string(),
  url: z.string(),
  fieldsCount: z.number().int(),
  timestamp: z.number(),
}).strict();

export const rollbackCheckpointResult = z.object({
  ok: z.literal(true),
  name: z.string(),
  url: z.string(),
  restoredCount: z.number().int(),
}).strict();

export const actResult = z.object({
  ok: z.boolean(),
  intent: z.string(),
  targetResolved: z.object({
    elementId: z.number().int().min(1).optional(),
    name: z.string(),
    role: z.string(),
    selector: z.string().optional(),
  }).strict().optional(),
  healed: z.boolean().optional(),
  verified: z.boolean().optional(),
  challengeDetected: z.boolean().optional(),
  message: z.string(),
  status: z.string().optional(),
  resumeToken: id.optional(),
  urlChanged: z.object({ from: z.string(), to: z.string() }).strict().optional(),
  domChanges: z.object({
    added: z.number().int(),
    removed: z.number().int(),
    textDelta: z.string().optional(),
  }).strict().optional(),
  overlays: z.array(overlayInfo).optional(),
  dialog: dialogInfo.optional(),
}).strict();

export const profileLoginSummary = z.object({
  profileId: id,
  profileName: z.string(),
  isActive: z.boolean(),
  loggedInServices: z.array(z.string()),
  socialAccounts: z.array(socialAccount),
}).strict();

export const getProfileLoginsResult = z.object({
  profiles: z.array(profileLoginSummary),
  recommendations: z.record(z.string(), id),
}).strict();

export const cookieEntry = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string().optional(),
  hostOnly: z.boolean().optional(),
  path: z.string().optional(),
  secure: z.boolean().optional(),
  httpOnly: z.boolean().optional(),
  session: z.boolean().optional(),
  sameSite: z.string().optional(),
  expirationDate: z.number().optional(),
}).strict();

export const getCookiesResult = z.object({
  cookies: z.array(cookieEntry),
  count: z.number().int(),
}).strict();

export const exportCookiesResult = z.object({
  ok: z.literal(true),
  format: z.enum(['netscape', 'json']),
  count: z.number().int(),
  filePath: z.string().optional(),
  content: z.string().optional(),
}).strict();

export const setCookieResult = z.object({
  ok: z.literal(true),
  name: z.string(),
  domain: z.string().optional(),
}).strict();

export const getStorageResult = z.object({
  type: z.enum(['local', 'session']),
  entries: z.record(z.string(), z.string()),
  count: z.number().int(),
}).strict();

export const setStorageResult = z.object({
  ok: z.literal(true),
  action: z.enum(['set', 'remove', 'clear']),
  type: z.enum(['local', 'session']),
}).strict();

export const screenshotObjectResult = z.object({
  base64: z.string().optional(),
  dataUrl: z.string().optional(),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  format: z.enum(['png', 'jpeg', 'webp']),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
  viewport: z.object({ width: z.number(), height: z.number() }).strict().optional(),
  scroll: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  scale: z.number().optional(),
  grid: z.boolean().optional(),
  gridSize: z.number().int().optional(),
  diff: z.object({
    changedPercent: z.number(),
    changedPixels: z.number().int(),
    boundingBox: z.object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    }).strict().optional(),
    summary: z.string(),
  }).strict().optional(),
}).strict();

export const screenshotResult = z.union([z.string(), screenshotObjectResult]);

export const dragAndDropResult = z.object({
  ok: z.literal(true),
  from: z.object({ x: z.number(), y: z.number() }).strict(),
  to: z.object({ x: z.number(), y: z.number() }).strict(),
}).strict();

export const crossedElementInfo = z.object({
  tag: z.string(),
  id: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  elementId: z.number().int().min(1).optional(),
  x: z.number(),
  y: z.number(),
}).strict();

export const mouseMoveResult = z.object({
  ok: z.literal(true),
  from: z.object({ x: z.number(), y: z.number() }).strict(),
  to: z.object({ x: z.number(), y: z.number() }).strict(),
  points: z.number().int(),
  steps: z.number().int(),
  strokes: z.number().int().min(1).optional(),
  drew: z.boolean(),
  button: z.enum(['none', 'left', 'middle', 'right']),
  virtual: z.literal(true),
  layoutStable: z.boolean().optional(),
  target: z.object({
    tag: z.string(),
    id: z.string().optional(),
    role: z.string().optional(),
    name: z.string().optional(),
    elementId: z.number().int().min(1).optional(),
    bounds: z.object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    }).strict().optional(),
  }).strict().optional(),
  onCanvas: z.boolean().optional(),
  canvasChanged: z.boolean().optional(),
  nonCanvasTargets: z.array(z.object({
    tag: z.string(),
    name: z.string().optional(),
    x: z.number(),
    y: z.number(),
  }).strict()).optional(),
  crossedElements: z.array(crossedElementInfo).optional(),
  overlays: z.array(overlayInfo).optional(),
  dialog: dialogInfo.optional(),
  warning: z.string().optional(),
}).strict();

export const drawPathResult = z.object({
  ok: z.literal(true),
  strokes: z.number().int().min(1),
  /** How many of `strokes` are fill hatch lines (only with fill: true). */
  fillStrokes: z.number().int().min(1).optional(),
  points: z.number().int().min(1),
  steps: z.number().int().min(1),
  /** from/to are viewport pixels, the same space click and screenshot use. */
  from: z.object({ x: z.number(), y: z.number() }).strict(),
  to: z.object({ x: z.number(), y: z.number() }).strict(),
  coordinateSpace: z.literal('viewport').optional(),
  /** from/to again, relative to the canvas top-left (the space the input was written in). */
  fromCanvas: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  toCanvas: z.object({ x: z.number(), y: z.number() }).strict().optional(),
  /** The tool, colour and brush width that were set before drawing. */
  applied: z.object({
    tool: z.string().optional(),
    color: z.string().optional(),
    lineWidth: z.number().optional(),
  }).strict().optional(),
  target: z.object({
    tag: z.string(),
    id: z.string().optional(),
    role: z.string().optional(),
    name: z.string().optional(),
    elementId: z.number().int().min(1).optional(),
    bounds: z.object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    }).strict().optional(),
  }).strict().optional(),
  onCanvas: z.boolean().optional(),
  canvasChanged: z.boolean().optional(),
  nonCanvasTargets: z.array(z.object({
    tag: z.string(),
    name: z.string().optional(),
    x: z.number(),
    y: z.number(),
  }).strict()).optional(),
  crossedElements: z.array(crossedElementInfo).optional(),
  overlays: z.array(overlayInfo).optional(),
  warning: z.string().optional(),
}).strict();

export const selected = z.object({ activeProfileId: id }).strict();

export const engineState = z.object({
  status:z.enum(['idle','checking','downloading','verifying','ready','up_to_date','error','unsupported']),
  enabled:z.boolean(),currentElectron:z.string(),currentChromium:z.string(),latestElectron:z.string().nullable(),readyElectron:z.string().nullable(),
  progress:z.number().nullable(),lastCheckedAt:z.number().nullable(),message:z.string(),
}).strict();
