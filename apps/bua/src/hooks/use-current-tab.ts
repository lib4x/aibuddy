import { useEffect, useState } from "react";

export interface CurrentTab {
  tabId: number;
  url: string;
  title: string;
  /** Lowercase hostname. `null` for internal pages (chrome://, about:, etc.) where BUA is unavailable. */
  domain: string | null;
  favIconUrl?: string;
}

export function useCurrentTab(): CurrentTab | null {
  const [tab, setTab] = useState<CurrentTab | null>(null);

  useEffect(() => {
    let cancelled = false;
    void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
      if (cancelled) return;
      const t = tabs[0];
      if (!t || typeof t.id !== "number" || !t.url) {
        setTab(null);
        return;
      }
      setTab({
        tabId: t.id,
        url: t.url,
        title: t.title ?? "",
        domain: parseDomain(t.url),
        favIconUrl: t.favIconUrl,
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return tab;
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
