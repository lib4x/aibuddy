import { useCallback, useEffect, useRef, useState } from "react";

import { BRIDGE_REQUEST_KIND } from "../../runtime-protocol";

export default function App() {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const context = usePageContext(open);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const isToggle = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      if (isToggle) {
        e.preventDefault();
        e.stopPropagation();
        setOpen((v) => !v);
        setStatus(null);
        return;
      }
      if (open && e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [open]);

  useEffect(() => {
    if (open) {
      const id = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
  }, [open]);

  const submit = useCallback(async () => {
    if (!prompt.trim() || !context || busy) return;
    setBusy(true);
    setStatus("Sending…");
    try {
      await chrome.runtime.sendMessage({
        kind: BRIDGE_REQUEST_KIND,
        type: "trigger_task",
        input: {
          prompt: prompt.trim(),
          pageUrl: context.url,
          pageTitle: context.title,
          pageDomain: context.domain,
          selection: context.selection,
        },
      });
      setStatus("Task started — opening side panel");
      setPrompt("");
      setTimeout(() => setOpen(false), 600);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [prompt, context, busy]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[2147483647] flex items-start justify-center bg-black/30 p-0 pt-[18vh] font-sans"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-[560px] max-w-[92vw] rounded-lg border border-gray-200 bg-white shadow-2xl">
        <header className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
          <span className="inline-block size-2 rounded-full bg-amber-500" aria-hidden />
          <span className="text-sm font-semibold text-gray-900">Aibuddy — trigger agent task</span>
          <span className="ml-auto font-mono text-[10px] text-gray-400">Esc to close</span>
        </header>

        {context ? (
          <div className="px-4 pt-3 text-[11px] text-gray-500">
            <div className="truncate">
              <span className="text-gray-400">on</span>{" "}
              <span className="font-mono text-gray-700">{context.domain}</span>
              {" — "}
              <span className="text-gray-700">{context.title || "(untitled)"}</span>
            </div>
            {context.selection ? (
              <div className="mt-1 rounded bg-gray-50 p-2 font-mono text-[10px] text-gray-600">
                Selection: {context.selection.slice(0, 180)}
                {context.selection.length > 180 ? "…" : ""}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="px-4 py-3">
          <textarea
            ref={inputRef}
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder="What should the agent do on this page?"
            className="w-full resize-none rounded border border-gray-200 px-3 py-2 text-sm outline-none focus:border-gray-400"
          />
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-gray-100 px-4 py-2">
          <span className="text-[11px] text-gray-500">{status ?? "⌘/Ctrl + Enter to submit"}</span>
          <button
            type="button"
            disabled={!prompt.trim() || busy}
            onClick={() => {
              void submit();
            }}
            className="rounded bg-[#1c252e] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2b3947] disabled:opacity-50"
          >
            {busy ? "Sending…" : "Run task"}
          </button>
        </footer>
      </div>
    </div>
  );
}

interface PageContext {
  url: string;
  title: string;
  domain: string;
  selection?: string;
}

function usePageContext(active: boolean): PageContext | null {
  const [ctx, setCtx] = useState<PageContext | null>(null);
  useEffect(() => {
    if (!active) return;
    // Capture async on next tick — keeps setState out of the effect body
    // (react-hooks/set-state-in-effect).
    const id = setTimeout(() => {
      const url = window.location.href;
      const title = document.title;
      const domain = window.location.hostname.toLowerCase();
      const selection = window.getSelection()?.toString().trim() || undefined;
      setCtx({ url, title, domain, selection });
    }, 0);
    return () => clearTimeout(id);
  }, [active]);
  return ctx;
}
