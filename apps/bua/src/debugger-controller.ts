const CDP_PROTOCOL_VERSION = "1.3";

export interface DebuggerController {
  attach(tabId: number): Promise<void>;
  detach(tabId: number): Promise<void>;
  isAttached(tabId: number): boolean;

  navigate(tabId: number, url: string): Promise<void>;
  click(tabId: number, selector: string): Promise<void>;
  type(tabId: number, selector: string, text: string): Promise<void>;
  pressKey(tabId: number, key: string): Promise<void>;
  scroll(tabId: number, direction: "up" | "down", amount: number): Promise<void>;
  screenshot(tabId: number, fullPage: boolean): Promise<{ dataUrl: string }>;
  extract(tabId: number, selector?: string): Promise<{ text: string; html: string }>;
  waitFor(tabId: number, selector: string, timeoutMs: number): Promise<void>;
}

const DEFAULT_SCROLL_AMOUNT = 600;
const DEFAULT_WAIT_TIMEOUT_MS = 10_000;
const WAIT_POLL_INTERVAL_MS = 200;
const EXTRACT_MAX_HTML_CHARS = 10_000;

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

  return {
    isAttached(tabId) {
      return attached.has(tabId);
    },

    async attach(tabId) {
      if (attached.has(tabId)) return;
      try {
        await chrome.debugger.attach({ tabId }, CDP_PROTOCOL_VERSION);
      } catch (err) {
        // SW restart may leave Chrome with a lingering attachment; reclaim it silently.
        const message = err instanceof Error ? err.message : String(err);
        if (!/already attached/i.test(message)) throw err;
      }
      attached.add(tabId);
      await sendCommand(tabId, "Page.enable");
      await sendCommand(tabId, "DOM.enable");
      await sendCommand(tabId, "Runtime.enable");
    },

    async detach(tabId) {
      if (!attached.has(tabId)) return;
      try {
        await chrome.debugger.detach({ tabId });
      } catch (err) {
        console.warn("[zapvol] debugger detach failed", tabId, err);
      }
      attached.delete(tabId);
    },

    async navigate(tabId, url) {
      await sendCommand(tabId, "Page.navigate", { url });
    },

    async click(tabId, selector) {
      const { x, y } = await resolveElementCenter(tabId, selector);
      await sendCommand(tabId, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        clickCount: 1,
      });
      await sendCommand(tabId, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        clickCount: 1,
      });
    },

    async type(tabId, selector, text) {
      const focused = await evaluateJson<boolean>(
        tabId,
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return false;
          if (typeof el.focus === "function") el.focus();
          return true;
        })()`,
      );
      if (!focused) throw new ElementNotFoundError(selector);
      await sendCommand(tabId, "Input.insertText", { text });
    },

    async pressKey(tabId, key) {
      const mapped = KEY_MAP[key];
      if (!mapped) throw new Error(`unsupported key: ${key}`);
      await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "keyDown", ...mapped });
      await sendCommand(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...mapped });
    },

    async scroll(tabId, direction, amount) {
      const delta = direction === "down" ? amount || DEFAULT_SCROLL_AMOUNT : -(amount || DEFAULT_SCROLL_AMOUNT);
      await sendCommand(tabId, "Runtime.evaluate", {
        expression: `window.scrollBy(0, ${delta})`,
      });
    },

    async screenshot(tabId, fullPage) {
      const res = await sendCommand<{ data: string }>(tabId, "Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: fullPage,
      });
      return { dataUrl: `data:image/png;base64,${res.data}` };
    },

    async extract(tabId, selector) {
      const sel = selector ?? "body";
      const value = await evaluateJson<{ text: string; html: string } | null>(
        tabId,
        `(() => {
          const el = document.querySelector(${JSON.stringify(sel)});
          if (!el) return null;
          const MAX_HTML = ${EXTRACT_MAX_HTML_CHARS};
          const rawHtml = el.outerHTML;
          const html = rawHtml.length > MAX_HTML
            ? rawHtml.slice(0, MAX_HTML) + "…[truncated " + (rawHtml.length - MAX_HTML) + " chars]"
            : rawHtml;
          return {
            text: ("innerText" in el ? el.innerText : null) ?? el.textContent ?? "",
            html,
          };
        })()`,
      );
      if (!value) throw new ElementNotFoundError(sel);
      return value;
    },

    async waitFor(tabId, selector, timeoutMs) {
      const deadline = Date.now() + (timeoutMs || DEFAULT_WAIT_TIMEOUT_MS);
      while (Date.now() < deadline) {
        const visible = await evaluateJson<boolean>(
          tabId,
          `(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          })()`,
        );
        if (visible) return;
        await sleep(WAIT_POLL_INTERVAL_MS);
      }
      throw new TimeoutError(`waiting for ${selector}`);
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

async function resolveElementCenter(tabId: number, selector: string): Promise<{ x: number; y: number }> {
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

async function sendCommand<T = unknown>(tabId: number, method: string, params?: Record<string, unknown>): Promise<T> {
  return (await chrome.debugger.sendCommand({ tabId }, method, params ?? {})) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
