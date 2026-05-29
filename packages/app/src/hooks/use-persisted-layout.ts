import { useCallback, useState } from "react";
import type { Layout } from "react-resizable-panels";

/**
 * Persist a `<ResizablePanelGroup>` layout to localStorage so the user's
 * chosen split survives reloads.
 *
 * v4 of react-resizable-panels removed the built-in `autoSaveId` prop — the
 * library now exposes `defaultLayout` + `onLayoutChanged` and leaves storage
 * to the consumer. This hook is the project's standard adapter.
 *
 * Read happens once at mount (lazy initializer); writes flush on every
 * resize-settled event, never on the per-pixel drag stream.
 */
export function usePersistedLayout(storageKey: string): {
  defaultLayout: Layout | undefined;
  onLayoutChanged: (layout: Layout) => void;
} {
  const [defaultLayout] = useState<Layout | undefined>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) return undefined;
      const parsed = JSON.parse(saved);
      // Sanity check — corrupt values would crash the panel group on mount.
      // Tolerate the bad value, fall back to library defaults, and move on.
      return parsed && typeof parsed === "object" ? (parsed as Layout) : undefined;
    } catch {
      return undefined;
    }
  });

  const onLayoutChanged = useCallback(
    (layout: Layout) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(layout));
      } catch {
        // Storage full / disabled (Safari private, embedded webview) — silent
        // because failed persistence still leaves resize working in-session.
      }
    },
    [storageKey],
  );

  return { defaultLayout, onLayoutChanged };
}
