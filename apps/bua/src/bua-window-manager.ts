/**
 * Dedicated Chrome window for agent-initiated browsing. Keeping agent traffic
 * in its own minimized/unfocused window means the user's main browser isn't
 * disrupted — no stolen focus, no navigation flicker on the page they're
 * actively using. The window ID is persisted to `chrome.storage.local` so it
 * survives service worker restarts.
 */

const BUA_WINDOW_STORAGE_KEY = "buaWindowId";

/**
 * Serializes window-creation paths so two concurrent `openTab` calls (e.g. an agent firing
 * `open_tab` twice in parallel) don't both observe a missing window id, both run
 * `chrome.windows.create`, and end up with two orphan BUA windows. The lock is held only
 * across the create branch — once the window exists, `chrome.tabs.create` can safely run
 * concurrently against it.
 */
let openTabChain: Promise<unknown> = Promise.resolve();
function withOpenTabLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = openTabChain.then(fn, fn);
  openTabChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export interface OpenedBuaTab {
  tabId: number;
  windowId: number;
}

export interface BuaWindowManager {
  /** Open a new tab inside the BUA window, creating the window if needed. Never steals focus. */
  openTab(url: string): Promise<OpenedBuaTab>;
  /** Return the current BUA window ID, or null if none exists (or the stored one is stale). */
  getWindowId(): Promise<number | null>;
  /** Bring the BUA window to the foreground so the user can see what the agent is doing. */
  show(): Promise<void>;
  /** Minimize the BUA window back to the background. */
  hide(): Promise<void>;
  /** True if the tab lives in the BUA window (or the stored window matches). */
  isBuaTab(tabId: number): Promise<boolean>;
  /** Close the BUA window if it has no remaining tabs. Safe to call opportunistically. */
  closeIfEmpty(): Promise<void>;
  /** Forget the stored window id — called when Chrome tells us the window is gone. */
  forget(): Promise<void>;
}

export function createBuaWindowManager(): BuaWindowManager {
  return {
    openTab,
    getWindowId,
    show,
    hide,
    isBuaTab,
    closeIfEmpty,
    forget,
  };
}

async function getWindowId(): Promise<number | null> {
  const stored = await readKey<number>(BUA_WINDOW_STORAGE_KEY);
  if (stored === null) return null;
  try {
    await chrome.windows.get(stored);
    return stored;
  } catch {
    // Stored window no longer exists (user closed it, browser restart, etc.).
    await writeKey(BUA_WINDOW_STORAGE_KEY, null);
    return null;
  }
}

async function openTab(url: string): Promise<OpenedBuaTab> {
  return withOpenTabLock(async () => {
    const existingId = await getWindowId();
    if (existingId !== null) {
      const tab = await chrome.tabs.create({ url, windowId: existingId, active: false });
      const tabId = tab.id;
      if (typeof tabId !== "number") throw new Error("chrome.tabs.create returned no tab id");
      return { tabId, windowId: existingId };
    }

    const win = await chrome.windows.create({
      url,
      focused: false,
      state: "minimized",
      type: "normal",
    });
    if (!win) throw new Error("chrome.windows.create returned no window");
    const windowId = win.id;
    const firstTab = win.tabs?.[0];
    if (typeof windowId !== "number" || !firstTab || typeof firstTab.id !== "number") {
      throw new Error("chrome.windows.create returned no window or tab id");
    }
    // Some platforms ignore state:"minimized" at creation when combined with focused:false;
    // re-assert afterwards so the window reliably starts out of the user's way.
    try {
      await chrome.windows.update(windowId, { state: "minimized" });
    } catch {
      // Non-fatal — worst case the window briefly appears normal.
    }
    await writeKey(BUA_WINDOW_STORAGE_KEY, windowId);
    return { tabId: firstTab.id, windowId };
  });
}

async function show(): Promise<void> {
  const id = await getWindowId();
  if (id === null) return;
  await chrome.windows.update(id, { state: "normal", focused: true });
}

async function hide(): Promise<void> {
  const id = await getWindowId();
  if (id === null) return;
  await chrome.windows.update(id, { state: "minimized" });
}

async function isBuaTab(tabId: number): Promise<boolean> {
  const id = await getWindowId();
  if (id === null) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.windowId === id;
  } catch {
    return false;
  }
}

async function closeIfEmpty(): Promise<void> {
  const id = await getWindowId();
  if (id === null) return;
  try {
    const win = await chrome.windows.get(id, { populate: true });
    if (!win.tabs || win.tabs.length === 0) {
      await chrome.windows.remove(id);
      await writeKey(BUA_WINDOW_STORAGE_KEY, null);
    }
  } catch {
    await writeKey(BUA_WINDOW_STORAGE_KEY, null);
  }
}

async function forget(): Promise<void> {
  await writeKey(BUA_WINDOW_STORAGE_KEY, null);
}

async function readKey<T>(key: string): Promise<T | null> {
  const result = await browser.storage.local.get(key);
  const value = result[key];
  return (value as T | undefined) ?? null;
}

async function writeKey<T>(key: string, value: T | null): Promise<void> {
  if (value === null) {
    await browser.storage.local.remove(key);
    return;
  }
  await browser.storage.local.set({ [key]: value });
}
