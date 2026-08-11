import { z } from "zod";

// v1 → v2: `extract` returns { text, markdown, elements } instead of { text, html };
//          `click` / `type` / `wait_for` accept a `uid` ("e0", "e1"…) from the last
//          extract's `elements` as an alternative to a brittle CSS `selector`.
//          Extensions ≥ v2 must still accept v1-shaped requests for one release so
//          servers can roll forward gradually.
// v2 → v3: `sessionEndReason` adds "system_idle" / "screen_locked" so audit logs
//          can distinguish user-presence revocations. A v2 server would Zod-reject
//          a v3 session_ended event carrying these new reasons — bump min so the
//          handshake fails fast instead of silently dropping audit records.
// v3 → v4: UX-first internal refactor. Consent layer removed: allowlist → blocklist,
//          TTL eliminated (sessions end on tab-close / idle / detach / stop).
//          Error codes `scope_violation` / `session_expired` removed in favor of
//          `domain_blocked`. Event `permission_denied` replaced by `domain_blocked`;
//          new `global_stop` event fires when the popup's Stop-all is invoked.
//          `session_started` drops `expiresAt` (no TTL). `sessionEndReason` drops
//          `"expired"`. Hard cut — internal-only deployment, coordinated server
//          upgrade, no v3 back-compat shim.
// v4 → v5: adds the `collect` action — paginated, structured list extraction (the
//          BUA information-retrieval flagship). Purely additive to the action union,
//          but the handshake is strict-equality both ways, so bump forces a
//          coordinated upgrade: a v4 extension can't receive a `collect` request it
//          can't parse. Same hard-cut posture as v3 → v4 (internal-only deployment).
export const BROWSER_BRIDGE_PROTOCOL_VERSION = 5;

const messageIdSchema = z.string().min(1).max(64);
const domainSchema = z.string().min(1).max(253);
const tabIdSchema = z.number().int().nonnegative();
const selectorSchema = z.string().min(1).max(2048);
// AX-tree uid handed back by `extract`. Short by design (`e{index}`) — it's a cache
// key into the extension's per-tab element map, not a globally unique id.
const uidSchema = z.string().regex(/^e\d{1,5}$/, "uid must look like e0, e1, … (from the last extract's elements)");

const elementTargetRefinement = (d: { selector?: string; uid?: string }) =>
  (d.selector === undefined) !== (d.uid === undefined);
const elementTargetMessage = "provide exactly one of `selector` or `uid`";

export const browserActionSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("navigate"),
      url: z.url(),
      tabId: tabIdSchema.optional(),
    })
    .describe(
      "Open URL in the target tab. Auto-creates a session on first action if none exists on the tab. Rejected with `domain_blocked` if the URL's domain is on the blocklist.",
    ),
  z
    .object({
      type: z.literal("click"),
      selector: selectorSchema.optional(),
      uid: uidSchema.optional(),
      tabId: tabIdSchema.optional(),
    })
    .refine(elementTargetRefinement, { message: elementTargetMessage, path: ["selector"] })
    .describe(
      "Real click via CDP Input.dispatchMouseEvent (event.isTrusted = true). Pass `uid` from the last extract's `elements` whenever possible — it's shorter, token-cheap, and survives class-name churn. Fall back to `selector` only when no uid is available.",
    ),
  z
    .object({
      type: z.literal("type"),
      selector: selectorSchema.optional(),
      uid: uidSchema.optional(),
      text: z.string().max(4096),
      tabId: tabIdSchema.optional(),
    })
    .refine(elementTargetRefinement, { message: elementTargetMessage, path: ["selector"] })
    .describe("Type text into the element identified by `uid` or `selector`. Real keystrokes via CDP."),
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
    .describe(
      "Read the page. Returns { text, markdown, elements }: `markdown` is the page converted to Markdown (nav/footer/overlays stripped) and is cheap enough to read in bulk; `elements` is the accessibility tree's interactive nodes with a short `uid` (e0, e1, …) to use in subsequent click/type calls; `text` is the raw innerText fallback. Omit selector for the full page.",
    ),
  z
    .object({
      type: z.literal("collect"),
      itemSelector: selectorSchema,
      fields: z
        .array(
          z.object({
            name: z.string().min(1).max(64),
            selector: selectorSchema.optional(),
            attr: z.string().min(1).max(64).optional(),
          }),
        )
        .min(1)
        .max(20),
      nextSelector: selectorSchema.optional(),
      maxPages: z.number().int().positive().max(20).default(5),
      maxItems: z.number().int().positive().max(500).default(200),
      tabId: tabIdSchema.optional(),
    })
    .describe(
      "Extract a repeated list into structured rows, across pages — the information-retrieval workhorse. For every element matching `itemSelector`, pull `fields` (each field is a `name`, an optional `selector` relative to the item, and an optional `attr` to read instead of the text content). Paginates by clicking `nextSelector` until it disappears / `maxPages` / `maxItems`. Returns compact rows plus a `stoppedReason` — prefer this over paging a list with repeated extract calls. If a login wall appears mid-collection (e.g. the session expired), it stops early with `stoppedReason: \"obstacle\"` and the partial rows gathered so far.",
    ),
  z
    .object({
      type: z.literal("wait_for"),
      selector: selectorSchema.optional(),
      uid: uidSchema.optional(),
      timeoutMs: z.number().int().positive().max(60_000).optional(),
      tabId: tabIdSchema.optional(),
    })
    .refine(elementTargetRefinement, { message: elementTargetMessage, path: ["selector"] })
    .describe("Poll until the element (by `uid` or `selector`) becomes visible, or timeout (default 10s)."),
  z
    .object({
      type: z.literal("hover"),
      selector: selectorSchema.optional(),
      uid: uidSchema.optional(),
      tabId: tabIdSchema.optional(),
    })
    .refine(elementTargetRefinement, { message: elementTargetMessage, path: ["selector"] })
    .describe(
      "Move the mouse over the element via CDP `Input.dispatchMouseEvent(mouseMoved)`. Triggers dropdowns, tooltips, and hover-only UI that aren't in the DOM until pointed at.",
    ),
  z
    .object({
      type: z.literal("evaluate"),
      expression: z.string().min(1).max(4096),
      tabId: tabIdSchema.optional(),
    })
    .describe(
      "Run a JavaScript expression in the page and get the result back. Expression is wrapped in an IIFE — use `return` to emit a value. Good for bulk queries (counting, scraping link lists, reading JS-only state) that would be tedious via click/extract. Returns { type, value? } with JSON-serialisable values; non-serialisable values surface as { type, description }. Result >8KB is returned as a truncated preview.",
    ),
  z
    .object({
      type: z.literal("get_tabs"),
    })
    .describe("List open tabs minus any whose domain is on the blocklist. Metadata only (id, url, title)."),
  z
    .object({
      type: z.literal("open_tab"),
      url: z.url(),
      focus: z.boolean().optional(),
    })
    .describe(
      "Open a new tab at URL. Rejected with `domain_blocked` if the URL's domain is on the blocklist. Tabs opened by the agent go into a dedicated minimized BUA window by default so the user's main browser isn't disturbed; set focus=true only if the user should see the tab immediately.",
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
  // Target domain is on the extension's blocklist — the agent must treat this
  // as a terminal error and not retry on a different tab or action. Replaces
  // v3's `scope_violation` (allowlist-miss) with inverted semantics: default
  // is allow, explicit deny-list rejects.
  "domain_blocked",
  "session_not_found",
  "tab_not_found",
  "element_not_found",
  // The supplied uid is not in the extension's per-tab cache — the page has
  // navigated, the cache was cleared, or extract was never called. Agent must
  // call extract again to get a fresh elements list.
  "element_stale",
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

// ─────────────────────────────────────────────────────────────────────
// Action result shapes (returned in `response.result` for `ok`).
// These aren't Zod-validated on the wire (response.result is `z.unknown()`),
// but exporting them keeps the extension + server tool in lockstep.
// ─────────────────────────────────────────────────────────────────────

export interface BrowserAxElement {
  /** Short cache key like "e0" / "e1"; pair with click/type/wait_for's `uid`. */
  uid: string;
  /** ARIA role ("button", "link", "textbox", "heading", …). */
  role: string;
  /** Accessible name (visible label / aria-label / placeholder). */
  name?: string;
  /** Current value for form controls (text inputs, checkboxes). */
  value?: string;
  /** True when the element is focusable and on-screen at extract time. */
  visible?: boolean;
}

export interface BrowserExtractResult {
  /** Raw innerText (truncated) of the selected scope — kept for backward compat + direct quotes. */
  text: string;
  /** DOM converted to Markdown with nav/footer/overlay noise stripped. Preferred for LLM consumption. */
  markdown: string;
  /** Interactive accessibility-tree nodes with short uids for subsequent click/type. */
  elements: BrowserAxElement[];
  /**
   * Detected page obstacle, if any — login wall, CAPTCHA, access denied. `high` confidence
   * is a terminal signal (the agent should stop pursuing this plan); `low` is advisory
   * (one weak signal; agent may try once more before giving up). Absent when nothing fires.
   */
  obstacle?: BrowserObstacle;
}

export interface BrowserObstacle {
  type: "auth_wall" | "captcha" | "access_denied";
  confidence: "low" | "high";
  /** Short human-readable reason string, for logging and agent-facing error surfacing. */
  message: string;
}

/** One field to pull from each `collect` item — a text/attr projection relative to the item element. */
export interface BrowserCollectField {
  /** Output key for this field in every row. */
  name: string;
  /** CSS selector relative to the item element; omit to read the item element itself. */
  selector?: string;
  /** Read this attribute (e.g. "href") instead of the element's text. */
  attr?: string;
}

export type BrowserCollectStoppedReason =
  /** No `nextSelector`, or the next control is gone / off-page — reached the natural end. */
  | "no_next"
  /** Hit the `maxPages` cap — more pages may exist (`truncated: true`). */
  | "max_pages"
  /** Hit the `maxItems` cap — more items may exist (`truncated: true`). */
  | "max_items"
  /** A page yielded zero items and a login wall / CAPTCHA was detected — see `obstacle`. */
  | "obstacle"
  /** A page yielded zero items with no obstacle — end of list, or `itemSelector` matched nothing. */
  | "no_items";

export interface BrowserCollectResult {
  /** Number of pages visited (≥ 1). */
  pages: number;
  /** Collected rows; each row maps every requested field `name` to its value (null when the field was absent). */
  items: Array<Record<string, string | null>>;
  /** True when collection stopped at a cap (`max_pages` / `max_items`) — the result set may be incomplete. */
  truncated: boolean;
  /** Why collection stopped — lets the agent tell "done" from "capped" from "blocked". */
  stoppedReason: BrowserCollectStoppedReason;
  /** Present only when `stoppedReason === "obstacle"` — the login wall / CAPTCHA that halted collection. */
  obstacle?: BrowserObstacle;
  /** Fraction (0–1, 2dp) of field reads that came back empty — high values hint the field selectors are wrong. */
  fieldMissRate?: number;
}

export interface BrowserEvaluateResult {
  /** CDP's Runtime.RemoteObject.type — "object", "string", "number", "boolean", "undefined", "function", "symbol", "bigint". */
  type: string;
  /** JSON-serialisable result (only present when the expression returned a plain value). */
  value?: unknown;
  /** Fallback description for non-serialisable results (DOM nodes, functions, Maps, …). */
  description?: string;
  /** True when `value` had to be truncated because the serialised payload exceeded the cap. */
  truncated?: boolean;
  /** Truncated string preview — present only when `truncated` is true. */
  preview?: string;
}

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

export const sessionEndReasonSchema = z.enum([
  "user_stopped",
  "tab_closed",
  "extension_reload",
  // User-presence revocations: split out so the audit log can show whether the
  // agent was stopped because the machine sat idle for the detection interval
  // (still unlocked, user just walked away) vs. because the user actively locked
  // the screen — different security postures, different remediation hints in UI.
  "system_idle",
  "screen_locked",
  // Blocklist addition while a session was active on the affected domain —
  // `endAllSessionsForDomain` fans out and each ended session records this reason.
  "domain_blocked",
  // Popup "Stop all" nuclear option — `endAllSessions` fans out with this reason.
  "global_stop",
]);
export type SessionEndReason = z.infer<typeof sessionEndReasonSchema>;

const taskIdSchema = z.string().min(1).max(128);
const actionTypeSchema = z.string().min(1).max(32);

export const browserBridgeEventSchema = z.discriminatedUnion("type", [
  // ─── Extension → Server ────────────────────────────────────────────
  z.object({
    type: z.literal("session_started"),
    domain: domainSchema,
    tabId: tabIdSchema,
    startedAt: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("session_ended"),
    domain: domainSchema,
    tabId: tabIdSchema,
    reason: sessionEndReasonSchema,
    actionCount: z.number().int().nonnegative(),
  }),
  // Replaces v3 `permission_denied`. Fires when an action targets a domain that
  // is on the user-maintained blocklist — server should treat this as the
  // agent-terminal equivalent of the old scope violation.
  z.object({
    type: z.literal("domain_blocked"),
    domain: domainSchema,
    attemptedAction: z.string().min(1).max(64),
    tabId: tabIdSchema.optional(),
  }),
  z.object({
    type: z.literal("tab_closed"),
    tabId: tabIdSchema,
  }),
  // Popup "Stop all" button — informs the server that every session was
  // forcibly ended. Server should treat any in-flight requests as cancelled
  // even if the per-session `session_ended` events arrive slightly later.
  z.object({
    type: z.literal("global_stop"),
    endedCount: z.number().int().nonnegative(),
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
