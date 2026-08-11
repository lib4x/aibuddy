import type {
  BrowserAxElement,
  BrowserCollectField,
  BrowserCollectResult,
  BrowserCollectStoppedReason,
  BrowserEvaluateResult,
  BrowserExtractResult,
  BrowserObstacle,
} from "@aibuddy/common";

import { waitForStableDom } from "./lib/dom-stability";
import { detectObstacle } from "./lib/obstacle-detect";

const CDP_PROTOCOL_VERSION = "1.3";

/** Input-side element reference: either a CSS selector or a uid from the last extract. */
export type ElementTarget = { selector: string } | { uid: string };

export interface DebuggerController {
  attach(tabId: number): Promise<void>;
  detach(tabId: number): Promise<void>;
  isAttached(tabId: number): boolean;

  navigate(tabId: number, url: string): Promise<void>;
  click(tabId: number, target: ElementTarget): Promise<void>;
  type(tabId: number, target: ElementTarget, text: string): Promise<void>;
  hover(tabId: number, target: ElementTarget): Promise<void>;
  pressKey(tabId: number, key: string): Promise<void>;
  scroll(tabId: number, direction: "up" | "down", amount: number): Promise<void>;
  screenshot(tabId: number, fullPage: boolean): Promise<{ dataUrl: string }>;
  extract(tabId: number, selector?: string): Promise<BrowserExtractResult>;
  collect(tabId: number, params: CollectParams): Promise<BrowserCollectResult>;
  evaluate(tabId: number, expression: string): Promise<BrowserEvaluateResult>;
  waitFor(tabId: number, target: ElementTarget, timeoutMs: number): Promise<void>;
}

export interface CollectParams {
  itemSelector: string;
  fields: BrowserCollectField[];
  nextSelector?: string;
  maxPages: number;
  maxItems: number;
}

const DEFAULT_SCROLL_AMOUNT = 600;
const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
const WAIT_POLL_INTERVAL_MS = 200;
// innerText on long pages (huge GitHub issue threads, infinite-scroll feeds) can reach
// 5–10 MB. Without a cap, a single extract can blow up the WS message and exhaust agent
// context. 50K chars ≈ ~12K tokens — generous enough for normal pages, hard ceiling for pathological ones.
const EXTRACT_MAX_TEXT_CHARS = 50_000;
// Markdown is more information-dense than innerText (headings, lists, links retained)
// so we can afford a smaller budget. Keeps the common case under one model-turn chunk.
const EXTRACT_MAX_MARKDOWN_CHARS = 30_000;
// Cap on interactive elements surfaced with uids. Very dense pages (Twitter feed,
// spreadsheets) can have hundreds; the agent gets overwhelmed and tokens blow up.
// Agents that need more can extract a narrower selector.
const EXTRACT_MAX_ELEMENTS = 200;
// Per-field value cap for `collect`. Rows are meant to be compact structured data;
// a runaway cell (a whole article body captured as one field) would defeat the point.
const COLLECT_MAX_VALUE_CHARS = 500;
// evaluate result serialization cap. Exceeding returns a truncated preview so agents
// get *something* actionable without blowing context. 8KB ≈ 2K tokens — room for a
// small list/object but not a full-page scrape.
const EVALUATE_MAX_VALUE_CHARS = 8_000;
const EVALUATE_TIMEOUT_MS = 10_000;
// Default screenshot output is JPEG q=80: roughly 5–10× smaller than PNG for the same
// scene, and lossy compression at this quality is invisible to vision models that consume
// these images. PNG is reachable later by extending the action schema with a `format` field.
const SCREENSHOT_JPEG_QUALITY = 80;

// Interactive ARIA roles we care about for uid assignment. Non-interactive roles
// (heading, row, cell, text) are already conveyed via the markdown branch; exposing
// them as uid'd elements just inflates the list without helping the agent.
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "option",
  "treeitem",
  "gridcell",
]);

const ANTI_WEBDRIVER_SOURCE = `(() => {
  try { Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true }); } catch {}
})();`;

const KEY_MAP: Record<string, { key: string; code: string; windowsVirtualKeyCode: number }> = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  " ": { key: " ", code: "Space", windowsVirtualKeyCode: 32 },
};

export function createDebuggerController(): DebuggerController {
  const attached = new Set<number>();
  // tabId → uid → backendNodeId. Repopulated on every extract, cleared on navigate.
  // Keys = uids like "e0" that the agent passes back to click/type/wait_for.
  const uidCaches = new Map<number, Map<string, number>>();
  // Tabs currently inside an `evaluate` call. Used by the dialog listener to decide
  // whether to auto-dismiss a page-triggered `alert/confirm/prompt`. Outside of
  // evaluate we leave dialogs alone so the user can see them; inside evaluate we
  // MUST dismiss or the CDP call hangs indefinitely waiting for the promise to resolve.
  const evaluateInProgress = new Set<number>();

  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tabId = source.tabId;
    if (typeof tabId !== "number") return;

    // uid cache invalidates on main-frame navigation. Does NOT fire for SPA route
    // changes that don't reload the document, so cached uids survive React re-renders.
    if (method === "Page.frameNavigated") {
      uidCaches.delete(tabId);
      return;
    }

    if (method === "Page.javascriptDialogOpening") {
      if (!evaluateInProgress.has(tabId)) return;
      const dialog = (params ?? {}) as { type?: "alert" | "confirm" | "prompt" | "beforeunload" };
      // Default to "accept" for alert / beforeunload (non-interactive info),
      // "dismiss" for confirm / prompt (we have no way to ask the agent what to
      // answer mid-evaluate). Agents that need to answer a prompt should build the
      // flow across multiple actions.
      const accept = dialog.type === "alert" || dialog.type === "beforeunload";
      void chrome.debugger.sendCommand({ tabId }, "Page.handleJavaScriptDialog", { accept }).catch((err) => {
        console.warn("[aibuddy] handleJavaScriptDialog failed", tabId, err);
      });
    }
  });

  return {
    isAttached(tabId) {
      return attached.has(tabId);
    },

    async attach(tabId) {
      if (attached.has(tabId)) return;
      let didFreshAttach = false;
      try {
        await chrome.debugger.attach({ tabId }, CDP_PROTOCOL_VERSION);
        didFreshAttach = true;
      } catch (err) {
        // SW restart may leave Chrome with a lingering attachment; reclaim it silently.
        const message = err instanceof Error ? err.message : String(err);
        if (!/already attached/i.test(message)) throw err;
      }
      // Enable the CDP domains we need. If any of these fail we're in a broken
      // half-state — roll back the fresh attach so the next attach() starts clean,
      // and never add to the in-memory set (which gates isAttached / detach).
      try {
        await sendCommand(tabId, "Page.enable");
        await sendCommand(tabId, "DOM.enable");
        await sendCommand(tabId, "Runtime.enable");
        await sendCommand(tabId, "Accessibility.enable");
        // Hide `navigator.webdriver === true` before any page script runs. Some
        // bot-sensitive sites (Cloudflare-fronted, ticketing, banking) gate on this
        // flag and either refuse service or show a CAPTCHA. The override is
        // re-installed on every new document so it survives navigation.
        await sendCommand(tabId, "Page.addScriptToEvaluateOnNewDocument", {
          source: ANTI_WEBDRIVER_SOURCE,
        });
      } catch (err) {
        if (didFreshAttach) {
          try {
            await chrome.debugger.detach({ tabId });
          } catch (detachErr) {
            console.warn("[aibuddy] debugger detach during attach-rollback failed", tabId, detachErr);
          }
        }
        throw err;
      }
      attached.add(tabId);
    },

    async detach(tabId) {
      uidCaches.delete(tabId);
      if (!attached.has(tabId)) return;
      try {
        await chrome.debugger.detach({ tabId });
      } catch (err) {
        console.warn("[aibuddy] debugger detach failed", tabId, err);
      }
      attached.delete(tabId);
    },

    async navigate(tabId, url) {
      // Pre-clear the cache so in-flight clicks mid-navigate can't accidentally
      // resolve against stale backendNodeIds (Page.frameNavigated also fires, but
      // its delivery is async relative to this call).
      uidCaches.delete(tabId);
      await sendCommand(tabId, "Page.navigate", { url });
    },

    async click(tabId, target) {
      await performClick(tabId, target, uidCaches);
    },

    async type(tabId, target, text) {
      if ("uid" in target) {
        const backendNodeId = lookupUid(tabId, target.uid, uidCaches);
        // DOM.focus accepts backendNodeId directly — no selector round-trip needed.
        await sendCommand(tabId, "DOM.focus", { backendNodeId });
      } else {
        const focused = await evaluateJson<boolean>(
          tabId,
          `(() => {
            const el = document.querySelector(${JSON.stringify(target.selector)});
            if (!el) return false;
            if (typeof el.focus === "function") el.focus();
            return true;
          })()`,
        );
        if (!focused) throw new ElementNotFoundError(target.selector);
      }
      await sendCommand(tabId, "Input.insertText", { text });
      await settleAfterMutation(tabId, uidCaches);
    },

    async hover(tabId, target) {
      const { x, y } = await resolveTargetCenter(tabId, target, uidCaches);
      await sendCommand(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await settleAfterMutation(tabId, uidCaches);
    },

    async pressKey(tabId, key) {
      const mapped = KEY_MAP[key];
      if (!mapped) throw new Error(`unsupported key: ${key}`);
      await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "keyDown", ...mapped });
      await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...mapped });
      await settleAfterMutation(tabId, uidCaches);
    },

    async evaluate(tabId, expression) {
      // Wrap in an arrow-IIFE so the agent's `return …` body is valid. Bare
      // expressions (`document.title`) won't produce a value under this wrapper —
      // document the convention clearly in the tool prompt.
      const wrapped = `(() => { ${expression} })()`;
      evaluateInProgress.add(tabId);
      try {
        const res = await sendCommand<{
          result: { type: string; value?: unknown; description?: string };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        }>(tabId, "Runtime.evaluate", {
          expression: wrapped,
          returnByValue: true,
          awaitPromise: true,
          // userGesture=true unblocks APIs that need one (e.g. navigator.clipboard.writeText).
          userGesture: true,
          timeout: EVALUATE_TIMEOUT_MS,
        });
        if (res.exceptionDetails) {
          const message = res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "evaluate threw";
          throw new EvaluateError(message);
        }
        const { type, value, description } = res.result;
        if (value !== undefined) {
          let serialized: string;
          try {
            serialized = JSON.stringify(value);
          } catch {
            // Circular or otherwise non-round-trippable; fall through to description-only.
            return { type, description: description ?? "[unserializable value]" };
          }
          if (serialized.length > EVALUATE_MAX_VALUE_CHARS) {
            return {
              type,
              truncated: true,
              preview:
                serialized.slice(0, EVALUATE_MAX_VALUE_CHARS) +
                `…[truncated ${serialized.length - EVALUATE_MAX_VALUE_CHARS} chars]`,
            };
          }
          return { type, value };
        }
        return description !== undefined ? { type, description } : { type };
      } finally {
        evaluateInProgress.delete(tabId);
      }
    },

    async scroll(tabId, direction, amount) {
      const delta = direction === "down" ? amount || DEFAULT_SCROLL_AMOUNT : -(amount || DEFAULT_SCROLL_AMOUNT);
      await sendCommand(tabId, "Runtime.evaluate", {
        expression: `window.scrollBy(0, ${delta})`,
      });
      // Scroll-triggered lazy-load / IntersectionObserver mutations are common
      // (infinite feeds, image galleries). Settle before returning so the next
      // extract captures the newly-loaded content rather than a blank region.
      await settleAfterMutation(tabId, uidCaches);
    },

    async screenshot(tabId, fullPage) {
      const res = await sendCommand<{ data: string }>(tabId, "Page.captureScreenshot", {
        format: "jpeg",
        quality: SCREENSHOT_JPEG_QUALITY,
        captureBeyondViewport: fullPage,
      });
      return { dataUrl: `data:image/jpeg;base64,${res.data}` };
    },

    async extract(tabId, selector) {
      return runExtract(tabId, selector, uidCaches);
    },

    async collect(tabId, params) {
      return runCollect(tabId, params, uidCaches);
    },

    async waitFor(tabId, target, timeoutMs) {
      const deadline = Date.now() + (timeoutMs || DEFAULT_WAIT_TIMEOUT_MS);
      const label = "uid" in target ? target.uid : target.selector;
      while (Date.now() < deadline) {
        const visible = await isTargetVisible(tabId, target, uidCaches);
        if (visible) return;
        await sleep(WAIT_POLL_INTERVAL_MS);
      }
      throw new TimeoutError(`waiting for ${label}`);
    },
  };
}

export class ElementNotFoundError extends Error {
  constructor(selector: string) {
    super(`element not found: ${selector}`);
    this.name = "ElementNotFoundError";
  }
}

export class TimeoutError extends Error {
  constructor(reason: string) {
    super(`timeout: ${reason}`);
    this.name = "TimeoutError";
  }
}

export class StaleUidError extends Error {
  constructor(uid: string) {
    super(`uid ${uid} is not in the cache — call extract again to refresh element ids`);
    this.name = "StaleUidError";
  }
}

export class EvaluateError extends Error {
  constructor(message: string) {
    super(`evaluate failed: ${message}`);
    this.name = "EvaluateError";
  }
}

function lookupUid(tabId: number, uid: string, caches: Map<number, Map<string, number>>): number {
  const backendNodeId = caches.get(tabId)?.get(uid);
  if (typeof backendNodeId !== "number") throw new StaleUidError(uid);
  return backendNodeId;
}

async function resolveTargetCenter(
  tabId: number,
  target: ElementTarget,
  caches: Map<number, Map<string, number>>,
): Promise<{ x: number; y: number }> {
  if ("uid" in target) {
    const backendNodeId = lookupUid(tabId, target.uid, caches);
    try {
      await sendCommand(tabId, "DOM.scrollIntoViewIfNeeded", { backendNodeId });
    } catch {
      // Some elements (offscreen detached, display:none) can't scroll. Fall through
      // and let getBoxModel error out instead — cleaner error path.
    }
    try {
      const res = await sendCommand<{ model: { content: number[] } }>(tabId, "DOM.getBoxModel", { backendNodeId });
      // `content` is [x1,y1, x2,y2, x3,y3, x4,y4] (tl, tr, br, bl). Midpoint is the
      // average, which is equivalent to center.x/y for axis-aligned boxes.
      const content = res.model.content;
      if (!content || content.length < 8) throw new ElementNotFoundError(target.uid);
      const x = (content[0]! + content[2]! + content[4]! + content[6]!) / 4;
      const y = (content[1]! + content[3]! + content[5]! + content[7]!) / 4;
      return { x, y };
    } catch (err) {
      // getBoxModel throws when the backend node is gone (element was removed).
      // Treat as element_not_found rather than stale — the uid existed, the DOM moved.
      const message = err instanceof Error ? err.message : String(err);
      throw new ElementNotFoundError(`${target.uid} (${message})`);
    }
  }

  const selector = target.selector;
  const value = await evaluateJson<{ x: number; y: number } | null>(
    tabId,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`,
  );
  if (!value) throw new ElementNotFoundError(selector);
  return value;
}

/**
 * Real left-click at the target's center + settle. Shared by the `click` action and
 * `collect`'s pagination (clicking the next-page control). Keeping one implementation
 * means pagination clicks are indistinguishable from agent clicks (same isTrusted
 * events, same post-click DOM-stability wait).
 */
async function performClick(
  tabId: number,
  target: ElementTarget,
  caches: Map<number, Map<string, number>>,
): Promise<void> {
  const { x, y } = await resolveTargetCenter(tabId, target, caches);
  await sendCommand(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sendCommand(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await settleAfterMutation(tabId, caches);
}

async function isTargetVisible(
  tabId: number,
  target: ElementTarget,
  caches: Map<number, Map<string, number>>,
): Promise<boolean> {
  if ("uid" in target) {
    const backendNodeId = lookupUid(tabId, target.uid, caches);
    try {
      const res = await sendCommand<{ model: { width: number; height: number } }>(tabId, "DOM.getBoxModel", {
        backendNodeId,
      });
      return res.model.width > 0 && res.model.height > 0;
    } catch {
      return false;
    }
  }
  return await evaluateJson<boolean>(
    tabId,
    `(() => {
      const el = document.querySelector(${JSON.stringify(target.selector)});
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    })()`,
  );
}

interface AxNode {
  nodeId: string;
  backendDOMNodeId?: number;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: string };
  ignored?: boolean;
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

async function extractAxElements(tabId: number, caches: Map<number, Map<string, number>>): Promise<BrowserAxElement[]> {
  const res = await sendCommand<{ nodes: AxNode[] }>(tabId, "Accessibility.getFullAXTree", {});
  const cache = new Map<string, number>();
  const elements: BrowserAxElement[] = [];
  let counter = 0;

  for (const node of res.nodes) {
    if (node.ignored) continue;
    if (elements.length >= EXTRACT_MAX_ELEMENTS) break;
    const role = node.role?.value;
    if (!role || !INTERACTIVE_ROLES.has(role)) continue;
    // Focusable+named nodes without a backend DOM id exist (e.g. inline ARIA nodes
    // composed from multiple DOM bits). They can't be clicked via CDP — skip them
    // rather than handing the agent a uid that never resolves.
    if (typeof node.backendDOMNodeId !== "number") continue;

    const uid = `e${counter++}`;
    cache.set(uid, node.backendDOMNodeId);
    const el: BrowserAxElement = { uid, role };
    const name = node.name?.value?.trim();
    if (name) el.name = name.length > 200 ? `${name.slice(0, 200)}…` : name;
    const value = node.value?.value?.trim();
    if (value) el.value = value.length > 200 ? `${value.slice(0, 200)}…` : value;
    const focusable = node.properties?.find((p) => p.name === "focusable")?.value?.value;
    if (focusable === true) el.visible = true;
    elements.push(el);
  }

  caches.set(tabId, cache);
  return elements;
}

/**
 * Self-contained page-context script. Extracts both raw innerText (for direct quotes)
 * and a Markdown rendering of the subtree rooted at `selector`. The Markdown pass
 * aggressively skips nav/footer/aside/fixed overlays that dominate modern sites with
 * no information value for the agent.
 *
 * Kept as a function-returning-string so JSON.stringify in the injected code path
 * escapes the selector cleanly. The script body itself must not reference any
 * module-scope identifiers — it runs in the page world.
 */
function buildExtractScript(selector: string, maxText: number, maxMarkdown: number): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const MAX_TEXT = ${maxText};
    const MAX_MD = ${maxMarkdown};
    const SKIP_TAGS = new Set(["SCRIPT","STYLE","NOSCRIPT","TEMPLATE","IFRAME","NAV","FOOTER","ASIDE","HEADER","SVG","CANVAS"]);
    const isSkippedOverlay = (e) => {
      try {
        const s = getComputedStyle(e);
        if (s.display === "none" || s.visibility === "hidden") return true;
        if ((s.position === "fixed" || s.position === "sticky") && Number(s.zIndex || 0) > 100) {
          const r = e.getBoundingClientRect();
          // Full-viewport overlays (cookie banners, modals, chat widgets) — skip.
          if (r.width > window.innerWidth * 0.9 || r.height > window.innerHeight * 0.8) return true;
        }
      } catch {}
      return false;
    };
    const esc = (s) => s.replace(/([\\\\\`*_{}\\[\\]()#+\\-.!|])/g, "\\\\$1");

    const walk = (node) => {
      if (node.nodeType === 3) return node.textContent || "";
      if (node.nodeType !== 1) return "";
      const e = node;
      if (SKIP_TAGS.has(e.tagName)) return "";
      if (e.getAttribute && e.getAttribute("aria-hidden") === "true") return "";
      if (isSkippedOverlay(e)) return "";
      const tag = e.tagName;
      const inner = () => Array.from(e.childNodes).map(walk).join("");
      switch (tag) {
        case "H1": return "\\n\\n# " + inner().trim() + "\\n\\n";
        case "H2": return "\\n\\n## " + inner().trim() + "\\n\\n";
        case "H3": return "\\n\\n### " + inner().trim() + "\\n\\n";
        case "H4": return "\\n\\n#### " + inner().trim() + "\\n\\n";
        case "H5": return "\\n\\n##### " + inner().trim() + "\\n\\n";
        case "H6": return "\\n\\n###### " + inner().trim() + "\\n\\n";
        case "P": return "\\n\\n" + inner() + "\\n\\n";
        case "BR": return "\\n";
        case "HR": return "\\n\\n---\\n\\n";
        case "STRONG": case "B": return "**" + inner() + "**";
        case "EM": case "I": return "*" + inner() + "*";
        case "CODE": return "\`" + (e.textContent || "") + "\`";
        case "PRE": return "\\n\\n\\\`\\\`\\\`\\n" + (e.textContent || "") + "\\n\\\`\\\`\\\`\\n\\n";
        case "A": {
          const href = e.getAttribute("href") || "";
          const text = inner().trim();
          if (!text) return "";
          if (!href || href.startsWith("javascript:")) return text;
          return "[" + text + "](" + href + ")";
        }
        case "UL": case "OL": {
          const items = Array.from(e.children).filter((c) => c.tagName === "LI");
          if (!items.length) return inner();
          return "\\n" + items.map((li, i) => {
            const marker = tag === "OL" ? (i + 1) + "." : "-";
            const t = Array.from(li.childNodes).map(walk).join("").trim().replace(/\\n+/g, " ");
            return marker + " " + t;
          }).join("\\n") + "\\n";
        }
        case "LI": return "";
        case "TABLE": {
          const rows = Array.from(e.querySelectorAll("tr")).map((tr) =>
            Array.from(tr.children).map((c) => Array.from(c.childNodes).map(walk).join("").trim().replace(/\\|/g, "\\\\|")));
          if (!rows.length) return "";
          const header = rows[0];
          const sep = header.map(() => "---");
          return "\\n\\n| " + header.join(" | ") + " |\\n| " + sep.join(" | ") + " |\\n" +
                 rows.slice(1).map((r) => "| " + r.join(" | ") + " |").join("\\n") + "\\n\\n";
        }
        case "IMG": {
          const alt = e.getAttribute("alt") || "";
          return alt ? "![" + alt + "]" : "";
        }
        case "INPUT": case "TEXTAREA": case "SELECT":
        case "BUTTON": {
          // Surfaced via the elements[] list with a uid; skip in the markdown stream
          // so the agent isn't tempted to "click by label text".
          return "";
        }
        default:
          return inner();
      }
    };

    const rawText = (("innerText" in el ? el.innerText : null) ?? el.textContent ?? "");
    const text = rawText.length > MAX_TEXT
      ? rawText.slice(0, MAX_TEXT) + "…[truncated " + (rawText.length - MAX_TEXT) + " chars]"
      : rawText;
    let markdown = walk(el).replace(/\\n{3,}/g, "\\n\\n").trim();
    if (markdown.length > MAX_MD) {
      markdown = markdown.slice(0, MAX_MD) + "\\n…[truncated " + (markdown.length - MAX_MD) + " chars]";
    }

    // ─── Page-scoped signals for the obstacle classifier ────────────────
    // Only the things the page can see go here. URL/title text matching, AX-tree
    // role/name inspection, and aggregate scoring all run in TypeScript via
    // detectObstacle() so they're testable and easy to tune without re-injecting.
    const captchaFrame = !!document.querySelector(
      "iframe[src*='hcaptcha'], iframe[src*='recaptcha'], iframe[src*='captcha'], iframe[src*='challenges.cloudflare.com'], div.cf-turnstile, #cf-challenge-running",
    );
    const page = {
      url: String(location.href || ""),
      title: String(document.title || ""),
      captchaFrame,
    };

    return { text, markdown, page };
  })()`;
}

interface PageExtractOutput {
  text: string;
  markdown: string;
  page: {
    url: string;
    title: string;
    captchaFrame: boolean;
  };
}

/**
 * The `extract` action body, lifted to a module helper so `collect` can reuse it as
 * an obstacle probe (see runCollect). Reads text + markdown + AX-tree uids and runs
 * the obstacle classifier. AX failures are non-fatal — markdown alone is still useful.
 */
async function runExtract(
  tabId: number,
  selector: string | undefined,
  caches: Map<number, Map<string, number>>,
): Promise<BrowserExtractResult> {
  const sel = selector ?? "body";
  const pageView = await evaluateJson<PageExtractOutput | null>(
    tabId,
    buildExtractScript(sel, EXTRACT_MAX_TEXT_CHARS, EXTRACT_MAX_MARKDOWN_CHARS),
  );
  if (!pageView) throw new ElementNotFoundError(sel);

  let elements: BrowserAxElement[] = [];
  try {
    elements = await extractAxElements(tabId, caches);
  } catch (err) {
    console.warn("[aibuddy] AX tree extraction failed — returning empty elements", err);
    caches.delete(tabId);
  }

  const { text, markdown, page } = pageView;
  const obstacle = detectObstacle({
    url: page.url,
    title: page.title,
    markdown,
    elements,
    captchaFrame: page.captchaFrame,
  });
  const result: BrowserExtractResult = { text, markdown, elements };
  if (obstacle) result.obstacle = obstacle;
  return result;
}

interface CollectPageOutput {
  /** Set when `itemSelector` (or a field selector) was a syntactically invalid CSS selector. */
  invalidSelector?: boolean;
  rows?: Array<Record<string, string | null>>;
  /** Field reads on this page that came back empty (element absent or blank). */
  misses?: number;
  /** Total field reads attempted on this page (rows × fields). */
  total?: number;
}

/**
 * Paginated structured list extraction — BUA's information-retrieval flagship.
 *
 * Per page: run one page-context script that projects `itemSelector` × `fields` into
 * compact rows. Then decide whether to paginate:
 *  - a page with rows and a live `nextSelector` under the caps → click next, loop;
 *  - a cap hit (maxItems / maxPages) → stop, `truncated: true`;
 *  - a page with zero rows → probe once with a full extract to tell an auth wall
 *    (session expired mid-collect) apart from a genuine end-of-list.
 *
 * The zero-rows obstacle probe is the only place we pay for a full extract, so the
 * common (rows-found) path stays cheap and returns structured data, not markdown.
 */
async function runCollect(
  tabId: number,
  params: CollectParams,
  caches: Map<number, Map<string, number>>,
): Promise<BrowserCollectResult> {
  const { itemSelector, fields, nextSelector, maxPages, maxItems } = params;
  const items: Array<Record<string, string | null>> = [];
  let pages = 0;
  let misses = 0;
  let fieldTotal = 0;
  let stoppedReason: BrowserCollectStoppedReason = "no_next";
  let obstacle: BrowserObstacle | undefined;

  for (;;) {
    pages += 1;
    const remaining = maxItems - items.length;
    const page = await evaluateJson<CollectPageOutput>(
      tabId,
      buildCollectScript(itemSelector, fields, remaining, COLLECT_MAX_VALUE_CHARS),
    );
    if (page?.invalidSelector) throw new EvaluateError(`invalid collect selector: ${itemSelector}`);

    const rows = page?.rows ?? [];
    items.push(...rows);
    misses += page?.misses ?? 0;
    fieldTotal += page?.total ?? 0;

    if (rows.length === 0) {
      // Unexpected empty page: auth wall (session died), wrong selector, or list end.
      const probe = await runExtract(tabId, undefined, caches);
      if (probe.obstacle) {
        obstacle = probe.obstacle;
        stoppedReason = "obstacle";
      } else {
        stoppedReason = "no_items";
      }
      break;
    }
    if (items.length >= maxItems) {
      stoppedReason = "max_items";
      break;
    }
    if (!nextSelector) {
      stoppedReason = "no_next";
      break;
    }
    if (pages >= maxPages) {
      stoppedReason = "max_pages";
      break;
    }
    const hasNext = await isTargetVisible(tabId, { selector: nextSelector }, caches);
    if (!hasNext) {
      stoppedReason = "no_next";
      break;
    }
    await performClick(tabId, { selector: nextSelector }, caches);
  }

  const result: BrowserCollectResult = {
    pages,
    items,
    truncated: stoppedReason === "max_items" || stoppedReason === "max_pages",
    stoppedReason,
  };
  if (obstacle) result.obstacle = obstacle;
  if (fieldTotal > 0) result.fieldMissRate = Math.round((misses / fieldTotal) * 100) / 100;
  return result;
}

/**
 * Self-contained page-context script: project each `itemSelector` match into a row of
 * `fields`. A field reads a child (`selector`) or the item itself, and either its text
 * or an attribute (`attr`). Invalid selectors are caught in-page and reported via
 * `invalidSelector` rather than throwing across the CDP boundary. Values are trimmed
 * and capped so a row stays compact. Must not reference module-scope identifiers.
 */
function buildCollectScript(
  itemSelector: string,
  fields: BrowserCollectField[],
  maxItems: number,
  maxValue: number,
): string {
  return `(() => {
    let list;
    try { list = document.querySelectorAll(${JSON.stringify(itemSelector)}); }
    catch (e) { return { invalidSelector: true }; }
    const FIELDS = ${JSON.stringify(fields)};
    const MAX_ITEMS = ${maxItems};
    const MAX_VAL = ${maxValue};
    const rows = [];
    let misses = 0, total = 0;
    for (let i = 0; i < list.length && rows.length < MAX_ITEMS; i++) {
      const item = list[i];
      const row = {};
      for (let j = 0; j < FIELDS.length; j++) {
        const f = FIELDS[j];
        total++;
        let el = item;
        if (f.selector) { try { el = item.querySelector(f.selector); } catch (e) { el = null; } }
        let val = null;
        if (el) {
          if (f.attr) { val = el.getAttribute(f.attr); }
          else { const t = ("innerText" in el ? el.innerText : el.textContent) || ""; val = t.trim(); }
        }
        if (val === null || val === "") { misses++; val = null; }
        else if (val.length > MAX_VAL) { val = val.slice(0, MAX_VAL) + "…[truncated]"; }
        row[f.name] = val;
      }
      rows.push(row);
    }
    return { rows: rows, misses: misses, total: total };
  })()`;
}

async function evaluateJson<T>(tabId: number, expression: string): Promise<T> {
  const res = await sendCommand<{
    result: { value?: T };
    exceptionDetails?: { text: string };
  }>(tabId, "Runtime.evaluate", { expression, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`evaluate failed: ${res.exceptionDetails.text}`);
  }
  return res.result.value as T;
}

/**
 * Runtime.evaluate with `awaitPromise: true`. Used by the DOM-stability script
 * (which returns a Promise that resolves once the page settles). Kept separate
 * from evaluateJson so synchronous helpers don't pay the round-trip wait.
 */
async function evaluateAwait<T>(tabId: number, expression: string): Promise<T> {
  const res = await sendCommand<{
    result: { value?: T };
    exceptionDetails?: { text: string };
  }>(tabId, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error(`evaluate (awaitPromise) failed: ${res.exceptionDetails.text}`);
  }
  return res.result.value as T;
}

/**
 * Await DOM settling after a mutating input. Also covers the SPA-route-change
 * gap: if `location.href` changed during the wait, Page.frameNavigated almost
 * certainly didn't fire (React Router / history.pushState), so the uid cache
 * would otherwise survive an effectively-new page. Invalidate proactively.
 *
 * Best-effort: a thrown script (tab closed mid-wait, debugger detached) is
 * logged, not rethrown — the mutating action itself already succeeded from
 * CDP's POV, and failing the settle would give a misleading error.
 */
async function settleAfterMutation(tabId: number, caches: Map<number, Map<string, number>>): Promise<void> {
  try {
    const result = await waitForStableDom((expression) => evaluateAwait(tabId, expression));
    if (result.urlChanged) caches.delete(tabId);
  } catch (err) {
    console.warn("[aibuddy] DOM stability wait failed", tabId, err);
  }
}

async function sendCommand<T = unknown>(tabId: number, method: string, params?: Record<string, unknown>): Promise<T> {
  return (await chrome.debugger.sendCommand({ tabId }, method, params ?? {})) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
