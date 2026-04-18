import { z } from "zod";

export const BROWSER_BRIDGE_PROTOCOL_VERSION = 1;

const messageIdSchema = z.string().min(1).max(64);
const domainSchema = z.string().min(1).max(253);
const tabIdSchema = z.number().int().nonnegative();
const selectorSchema = z.string().min(1).max(2048);

export const browserActionSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("navigate"),
      url: z.url(),
      tabId: tabIdSchema.optional(),
    })
    .describe("Open URL in the active session tab. URL's domain must match the active session allowlist."),
  z
    .object({
      type: z.literal("click"),
      selector: selectorSchema,
      tabId: tabIdSchema.optional(),
    })
    .describe("Real click via CDP Input.dispatchMouseEvent (event.isTrusted = true)."),
  z
    .object({
      type: z.literal("type"),
      selector: selectorSchema,
      text: z.string().max(4096),
      tabId: tabIdSchema.optional(),
    })
    .describe("Type text via CDP Input.dispatchKeyEvent."),
  z
    .object({
      type: z.literal("press_key"),
      key: z.string().min(1).max(32),
      tabId: tabIdSchema.optional(),
    })
    .describe("Press a named key (Enter, Tab, Escape, ArrowDown, etc.)."),
  z
    .object({
      type: z.literal("scroll"),
      direction: z.enum(["up", "down"]),
      amount: z.number().int().positive().max(10_000).optional(),
      tabId: tabIdSchema.optional(),
    })
    .describe("Scroll the page by `amount` pixels (default: viewport height)."),
  z
    .object({
      type: z.literal("screenshot"),
      fullPage: z.boolean().optional(),
      tabId: tabIdSchema.optional(),
    })
    .describe("Capture PNG via CDP Page.captureScreenshot. Returns base64 image."),
  z
    .object({
      type: z.literal("extract"),
      selector: selectorSchema.optional(),
      tabId: tabIdSchema.optional(),
    })
    .describe("Return DOM text / accessibility tree. Omit selector to extract the full page."),
  z
    .object({
      type: z.literal("wait_for"),
      selector: selectorSchema,
      timeoutMs: z.number().int().positive().max(60_000).optional(),
      tabId: tabIdSchema.optional(),
    })
    .describe("Poll until the element matching selector becomes visible, or timeout (default 10s)."),
  z
    .object({
      type: z.literal("get_tabs"),
    })
    .describe("List tabs whose URL matches the active allowlist. Metadata only (id, url, title)."),
  z
    .object({
      type: z.literal("open_tab"),
      url: z.url(),
      focus: z.boolean().optional(),
    })
    .describe(
      "Open a new tab at URL. URL's domain must be in allowlist. Tabs opened by the agent go into a dedicated minimized BUA window by default so the user's main browser isn't disturbed; set focus=true only if the user should see the tab immediately.",
    ),
  z
    .object({
      type: z.literal("close_tab"),
      tabId: tabIdSchema,
    })
    .describe("Close the specified tab."),
]);

export type BrowserAction = z.infer<typeof browserActionSchema>;

export const browserBridgeErrorCodeSchema = z.enum([
  "scope_violation",
  "session_expired",
  "session_not_found",
  "tab_not_found",
  "element_not_found",
  "timeout",
  "debugger_attach_failed",
  "invalid_action",
  "internal_error",
]);

export type BrowserBridgeErrorCode = z.infer<typeof browserBridgeErrorCodeSchema>;

export const browserBridgeErrorSchema = z.object({
  code: browserBridgeErrorCodeSchema,
  message: z.string().max(2048),
});

export type BrowserBridgeError = z.infer<typeof browserBridgeErrorSchema>;

const helloSchema = z.object({
  type: z.literal("hello"),
  protocolVersion: z.number().int().positive(),
  clientVersion: z.string().min(1).max(32),
  pairingToken: z.string().min(1).max(256),
  capabilities: z.array(z.string().max(64)).max(64).default([]),
});

const ackSchema = z.object({
  type: z.literal("ack"),
  protocolVersion: z.number().int().positive(),
  serverVersion: z.string().min(1).max(32),
});

const rejectSchema = z.object({
  type: z.literal("reject"),
  requiredMinProtocolVersion: z.number().int().positive(),
  error: browserBridgeErrorSchema,
});

const requestSchema = z.object({
  type: z.literal("request"),
  id: messageIdSchema,
  action: browserActionSchema,
});

const responseSchema = z
  .object({
    type: z.literal("response"),
    id: messageIdSchema,
    result: z.unknown().optional(),
    error: browserBridgeErrorSchema.optional(),
  })
  .refine((d) => (d.result !== undefined) !== (d.error !== undefined), {
    message: "response must have exactly one of result or error",
  });

export const sessionEndReasonSchema = z.enum(["expired", "user_stopped", "tab_closed", "extension_reload"]);
export type SessionEndReason = z.infer<typeof sessionEndReasonSchema>;

const taskIdSchema = z.string().min(1).max(128);
const actionTypeSchema = z.string().min(1).max(32);

export const browserBridgeEventSchema = z.discriminatedUnion("type", [
  // ─── Extension → Server ────────────────────────────────────────────
  z.object({
    type: z.literal("session_started"),
    domain: domainSchema,
    tabId: tabIdSchema,
    expiresAt: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("session_ended"),
    domain: domainSchema,
    reason: sessionEndReasonSchema,
  }),
  z.object({
    type: z.literal("permission_denied"),
    domain: domainSchema,
    attemptedAction: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal("tab_closed"),
    tabId: tabIdSchema,
  }),
  z
    .object({
      type: z.literal("user_task_trigger"),
      prompt: z.string().min(1).max(4096),
      pageUrl: z.string().url().max(2048),
      pageTitle: z.string().max(512),
      pageDomain: domainSchema,
      selection: z.string().max(4096).optional(),
      tabId: tabIdSchema.optional(),
    })
    .describe("User pressed Cmd/Ctrl-K in a page and submitted a prompt — start a background task"),

  // ─── Server → Extension ────────────────────────────────────────────
  z.object({
    type: z.literal("task_started"),
    taskId: taskIdSchema,
  }),
  z.object({
    type: z.literal("task_milestone"),
    taskId: taskIdSchema,
    actionType: actionTypeSchema,
    domain: domainSchema.optional(),
    ok: z.boolean(),
    message: z.string().max(512).optional(),
  }),
  z.object({
    type: z.literal("task_completed"),
    taskId: taskIdSchema,
    summary: z.string().max(2048).optional(),
  }),
  z.object({
    type: z.literal("task_failed"),
    taskId: taskIdSchema,
    error: browserBridgeErrorSchema,
  }),
]);

export type BrowserBridgeEvent = z.infer<typeof browserBridgeEventSchema>;

const eventEnvelopeSchema = z.object({
  type: z.literal("event"),
  event: browserBridgeEventSchema,
});

export const browserBridgeMessageSchema = z.discriminatedUnion("type", [
  helloSchema,
  ackSchema,
  rejectSchema,
  requestSchema,
  responseSchema,
  eventEnvelopeSchema,
]);

export type BrowserBridgeMessage = z.infer<typeof browserBridgeMessageSchema>;
export type BrowserBridgeHello = z.infer<typeof helloSchema>;
export type BrowserBridgeAck = z.infer<typeof ackSchema>;
export type BrowserBridgeReject = z.infer<typeof rejectSchema>;
export type BrowserBridgeRequest = z.infer<typeof requestSchema>;
export type BrowserBridgeResponse = z.infer<typeof responseSchema>;

// ─────────────────────────────────────────────────────────────────────
// Extension pairing (Web App → Extension via `chrome.runtime.sendMessage`)
// ─────────────────────────────────────────────────────────────────────
// The Web App (running on an origin listed in manifest `externally_connectable.matches`)
// calls GET /api/browser-extension/pairing-token with the user's session cookies,
// then forwards the token + WS url to the extension. The extension writes both to
// `chrome.storage.local` and reconnects. This replaces manual Options-page entry.

export const extensionPairMessageSchema = z.object({
  kind: z.literal("pair"),
  token: z.string().min(1).max(256),
  serverUrl: z
    .string()
    .min(1)
    .max(512)
    .refine((v) => v.startsWith("ws://") || v.startsWith("wss://"), {
      message: "serverUrl must be a ws:// or wss:// URL",
    }),
});

export type ExtensionPairMessage = z.infer<typeof extensionPairMessageSchema>;

export const extensionPairResponseSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});

export type ExtensionPairResponse = z.infer<typeof extensionPairResponseSchema>;
