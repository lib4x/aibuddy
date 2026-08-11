import type { BrowserAction, BrowserBridgeError, BrowserBridgeErrorCode } from "@aibuddy/common";

import type { BuaWindowManager } from "./bua-window-manager";
import { ElementNotFoundError, EvaluateError, StaleUidError, TimeoutError } from "./debugger-controller";
import type { DebuggerController, ElementTarget } from "./debugger-controller";
import { withTabLock } from "./lib/tab-lock";
import type { ActiveSession, SessionManager } from "./session-manager";

export type DispatchResult = { result: unknown } | { error: BrowserBridgeError };

export interface DispatcherDeps {
  sessionManager: SessionManager;
  debuggerController: DebuggerController;
  buaWindow: BuaWindowManager;
  /**
   * Fire a WS event announcing a domain_blocked rejection so the server can log
   * it. Session-lifecycle events (session_started / session_ended) are NOT
   * passed through here — background subscribes to `onSessionEvent` and forwards
   * those directly, so every path that calls sessionManager's end/start methods
   * gets WS notifications for free.
   */
  notifyDomainBlocked(domain: string, attemptedAction: string, tabId?: number): void;
}

export async function dispatchAction(action: BrowserAction, deps: DispatcherDeps): Promise<DispatchResult> {
  try {
    return await dispatchInner(action, deps);
  } catch (err) {
    return { error: mapError(err) };
  }
}

async function dispatchInner(action: BrowserAction, deps: DispatcherDeps): Promise<DispatchResult> {
  const { sessionManager, buaWindow } = deps;

  // Tab-less actions bypass the per-tab queue — get_tabs is a chrome.tabs.query()
  // read and open_tab creates a *new* tab that no lock could exist for yet.
  if (action.type === "get_tabs") {
    return { result: await listUnblockedTabs(sessionManager) };
  }
  if (action.type === "open_tab") {
    return await handleOpenTab(action, deps);
  }

  const resolved = await resolveTabAndDomain(action, sessionManager, buaWindow);
  if ("error" in resolved) return { error: resolved.error };
  const { tabId, domain } = resolved;

  // Serialise against the same tab. CDP input events and DOM mutations from
  // concurrent actions on one tab interleave non-deterministically; the lock
  // closes that race without impacting cross-tab parallelism.
  return await withTabLock(tabId, () => runOnTab(action, tabId, domain, deps));
}

async function runOnTab(
  action: Exclude<BrowserAction, { type: "get_tabs" | "open_tab" }>,
  tabId: number,
  domain: string,
  deps: DispatcherDeps,
): Promise<DispatchResult> {
  const { sessionManager, debuggerController, notifyDomainBlocked } = deps;

  if (await sessionManager.isDomainBlocked(domain)) {
    notifyDomainBlocked(domain, action.type, tabId);
    return { error: { code: "domain_blocked", message: `${domain} is on the blocklist` } };
  }

  // Implicit-on-first-action: if no session exists on this tab yet, create one.
  // If one exists but the tab navigated to a different domain, silently update.
  // ensureSession fires a SessionEvent on creation which background forwards to WS.
  await sessionManager.ensureSession(tabId, domain);

  await ensureAttached(debuggerController, tabId);
  const result = await executeAction(action, tabId, debuggerController);
  await sessionManager.recordAction(tabId);
  return { result };
}

/**
 * open_tab opens a new tab and auto-creates a session bound to it. By default the
 * tab lands in a dedicated, minimized BUA window so the user's main browser isn't
 * disturbed. Callers may pass `focus=true` to open the tab in the user's currently
 * focused window (e.g. when the user explicitly asked the agent to "show me this").
 *
 * If another session for the same domain already exists (e.g. on a user-owned tab),
 * we leave it alone and create a NEW independent session on the new BUA tab.
 * Sessions are keyed by tabId, so they coexist without interference.
 */
async function handleOpenTab(
  action: Extract<BrowserAction, { type: "open_tab" }>,
  deps: DispatcherDeps,
): Promise<DispatchResult> {
  const { sessionManager, buaWindow, notifyDomainBlocked } = deps;

  const domain = parseDomain(action.url);
  if (!domain) {
    return { error: { code: "invalid_action", message: `invalid URL: ${action.url}` } };
  }

  if (await sessionManager.isDomainBlocked(domain)) {
    notifyDomainBlocked(domain, "open_tab");
    return { error: { code: "domain_blocked", message: `${domain} is on the blocklist` } };
  }

  const opened = action.focus ? await openTabFocused(action.url) : await buaWindow.openTab(action.url);
  // startSession fires a SessionEvent which background forwards to WS as session_started.
  await sessionManager.startSession(domain, opened.tabId);

  return { result: { tabId: opened.tabId, windowId: opened.windowId, domain } };
}

async function openTabFocused(url: string): Promise<{ tabId: number; windowId: number }> {
  const tab = await chrome.tabs.create({ url, active: true });
  if (typeof tab.id !== "number" || typeof tab.windowId !== "number") {
    throw new Error("chrome.tabs.create returned no tab/window id");
  }
  return { tabId: tab.id, windowId: tab.windowId };
}

type Resolved = { tabId: number; domain: string } | { error: BrowserBridgeError };

async function resolveTabAndDomain(
  action: Exclude<BrowserAction, { type: "get_tabs" | "open_tab" }>,
  sessionManager: SessionManager,
  buaWindow: BuaWindowManager,
): Promise<Resolved> {
  if (action.type === "navigate") {
    const domain = parseDomain(action.url);
    if (!domain) return { error: { code: "invalid_action", message: `invalid URL: ${action.url}` } };
    // navigate may target a tab that doesn't have a session yet — that's fine in
    // the auto-create model. Only reject if the agent failed to supply a tabId AND
    // no heuristic can pick one.
    const tabId = action.tabId ?? (await findTabForDomain(sessionManager, buaWindow, domain));
    if (tabId === null) {
      return { error: { code: "session_not_found", message: `no tab available for navigate to ${domain}` } };
    }
    return { tabId, domain };
  }

  if (action.type === "close_tab") {
    return resolveExistingTab(action.tabId);
  }

  const requestedTabId = "tabId" in action ? action.tabId : undefined;
  if (requestedTabId !== undefined) {
    return resolveExistingTab(requestedTabId);
  }

  // Fallback for actions without an explicit tabId. With multi-session per domain,
  // "first active session" would be arbitrary and could route to the user's tab
  // by accident. Prefer a BUA-owned session (agent's own territory); only fall back
  // to a user-owned session if there's exactly one, to avoid ambiguity.
  const sessions = await sessionManager.listActiveSessions();
  if (sessions.length === 0) {
    return { error: { code: "session_not_found", message: "no active session — pass tabId explicitly" } };
  }
  const preferred = await pickPreferredSession(sessions, buaWindow);
  if (!preferred) {
    return {
      error: {
        code: "session_not_found",
        message: `ambiguous session — pass tabId explicitly (candidates: ${sessions.map((s) => `${s.domain}#${s.tabId}`).join(", ")})`,
      },
    };
  }
  return { tabId: preferred.tabId, domain: preferred.domain };
}

async function pickPreferredSession(
  sessions: readonly ActiveSession[],
  buaWindow: BuaWindowManager,
): Promise<ActiveSession | null> {
  // 1) Any BUA-owned session wins. Agent's own tabs are always safe targets.
  for (const s of sessions) {
    if (await buaWindow.isBuaTab(s.tabId)) return s;
  }
  // 2) Exactly one user-owned session: unambiguous, use it.
  if (sessions.length === 1) return sessions[0] ?? null;
  // 3) Multiple user-owned sessions: refuse to guess.
  return null;
}

async function resolveExistingTab(tabId: number): Promise<Resolved> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) return { error: { code: "tab_not_found", message: `tab ${tabId} has no URL` } };
    const domain = parseDomain(tab.url);
    if (!domain) return { error: { code: "tab_not_found", message: `tab ${tabId} URL is not HTTP(S)` } };
    return { tabId, domain };
  } catch {
    return { error: { code: "tab_not_found", message: `tab ${tabId} not found` } };
  }
}

/**
 * For `navigate` when the agent doesn't provide an explicit tabId: find a tab
 * to drive. With multiple sessions per domain possible (user tab + BUA tab), we
 * prefer the BUA-owned session — the agent's own tabs are safe to navigate,
 * while user-owned tabs should not receive implicit navigation.
 */
async function findTabForDomain(
  sessionManager: SessionManager,
  buaWindow: BuaWindowManager,
  domain: string,
): Promise<number | null> {
  const sessions = await sessionManager.listSessionsForDomain(domain);
  if (sessions.length === 0) return null;
  for (const s of sessions) {
    if (await buaWindow.isBuaTab(s.tabId)) return s.tabId;
  }
  return sessions[0]?.tabId ?? null;
}

async function listUnblockedTabs(
  sessionManager: SessionManager,
): Promise<Array<{ tabId: number; url: string; title: string; domain: string }>> {
  const blocklist = await sessionManager.listBlocklist();
  const blockedDomains = new Set(blocklist.map((e) => e.domain));
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number; url: string } => typeof t.id === "number" && !!t.url)
    .map((t) => {
      const domain = parseDomain(t.url);
      if (!domain || blockedDomains.has(domain)) return null;
      return { tabId: t.id, url: t.url, title: t.title ?? "", domain };
    })
    .filter((x): x is { tabId: number; url: string; title: string; domain: string } => x !== null);
}

async function ensureAttached(debuggerController: DebuggerController, tabId: number): Promise<void> {
  if (debuggerController.isAttached(tabId)) return;
  try {
    await debuggerController.attach(tabId);
  } catch (err) {
    throw new DebuggerAttachError(err instanceof Error ? err.message : String(err));
  }
}

async function executeAction(
  action: Exclude<BrowserAction, { type: "get_tabs" | "open_tab" }>,
  tabId: number,
  ctl: DebuggerController,
): Promise<unknown> {
  switch (action.type) {
    case "navigate":
      await ctl.navigate(tabId, action.url);
      return { ok: true };
    case "click":
      await ctl.click(tabId, buildTarget(action));
      return { ok: true };
    case "type":
      await ctl.type(tabId, buildTarget(action), action.text);
      return { ok: true };
    case "hover":
      await ctl.hover(tabId, buildTarget(action));
      return { ok: true };
    case "evaluate":
      return await ctl.evaluate(tabId, action.expression);
    case "press_key":
      await ctl.pressKey(tabId, action.key);
      return { ok: true };
    case "scroll":
      await ctl.scroll(tabId, action.direction, action.amount ?? 0);
      return { ok: true };
    case "screenshot":
      return await ctl.screenshot(tabId, action.fullPage ?? false);
    case "extract":
      return await ctl.extract(tabId, action.selector);
    case "collect":
      return await ctl.collect(tabId, {
        itemSelector: action.itemSelector,
        fields: action.fields,
        nextSelector: action.nextSelector,
        maxPages: action.maxPages,
        maxItems: action.maxItems,
      });
    case "wait_for":
      await ctl.waitFor(tabId, buildTarget(action), action.timeoutMs ?? 0);
      return { ok: true };
    case "close_tab":
      await chrome.tabs.remove(tabId);
      return { ok: true };
  }
}

/**
 * Convert the schema's `{ selector?, uid? }` pair into the controller's discriminated
 * `ElementTarget`. The schema's `refine` guarantees exactly one is present, but we
 * assert defensively: a malformed action slipping past validation should fail loud
 * rather than silently picking a branch.
 */
function buildTarget(action: { selector?: string; uid?: string }): ElementTarget {
  if (action.uid !== undefined) return { uid: action.uid };
  if (action.selector !== undefined) return { selector: action.selector };
  throw new Error("action missing both `selector` and `uid` — schema refinement should have rejected this");
}

function parseDomain(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function mapError(err: unknown): BrowserBridgeError {
  if (err instanceof ElementNotFoundError) {
    return { code: "element_not_found", message: err.message };
  }
  if (err instanceof StaleUidError) {
    return { code: "element_stale", message: err.message };
  }
  if (err instanceof EvaluateError) {
    // Agent-written JS threw in the page — invalid_action is the closest fit:
    // it's a caller-side bug, not a platform / session issue, and the agent should
    // inspect the error message and fix its expression rather than retry blindly.
    return { code: "invalid_action", message: err.message };
  }
  if (err instanceof TimeoutError) {
    return { code: "timeout", message: err.message };
  }
  if (err instanceof DebuggerAttachError) {
    return { code: "debugger_attach_failed", message: err.message };
  }
  const message = err instanceof Error ? err.message : String(err);
  const code: BrowserBridgeErrorCode = "internal_error";
  return { code, message };
}

class DebuggerAttachError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DebuggerAttachError";
  }
}
