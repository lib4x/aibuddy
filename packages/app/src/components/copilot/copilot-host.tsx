"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { usePersistedLayout } from "@/hooks/use-persisted-layout";

import { CopilotDock } from "./copilot-dock";

/** What a business page hands to `open()` to dock a copilot session. */
export interface CopilotSession {
  taskId: string;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  placeholder?: string;
  /** Called when the dock is closed — e.g. refetch the page's data the agent just changed. */
  onClose?: () => void;
  /**
   * Called each time a streaming turn settles (goes idle). Use it to refetch the page's data the
   * agent just wrote LIVE — so tool-filled sections appear without waiting for the dock to close.
   */
  onTurnSettled?: () => void;
  /**
   * Whether the dock may auto-start a trailing user turn on mount. Pass the lifecycle `created` flag:
   * a freshly-created task auto-runs its kickoff; a REOPENED task passes false so a stopped/aborted
   * turn is never auto-continued (only an explicit send starts one). Default true.
   */
  autoStart?: boolean;
}

interface CopilotContextValue {
  open: (session: CopilotSession) => void;
  close: () => void;
  /** Push a user message into the currently docked task (a section「补齐这块」prompt). Queues until the
   * dock's chat has mounted, so `open()` immediately followed by `send()` works. No-op when closed. */
  send: (text: string) => void;
  current: CopilotSession | null;
  /** True while the docked task is streaming a turn — openers disable their launch buttons so a
   * re-click can't inject a duplicate prompt into the running conversation. */
  busy: boolean;
}

const CopilotContext = createContext<CopilotContextValue | null>(null);

/** Open / close the right-docked copilot from anywhere inside a `<CopilotHost>`. */
export function useCopilot(): CopilotContextValue {
  const ctx = useContext(CopilotContext);
  if (!ctx) throw new Error("useCopilot must be used within <CopilotHost>");
  return ctx;
}

/**
 * Page-level shell that lays out [business content | right copilot dock] as a resizable split,
 * and exposes `useCopilot()` so any child can dock a session. The dock is a **right side panel**
 * (not a full-page takeover, not a strip): ~400px, resizable 340–560px, width persisted.
 *
 * Closing hides the dock only — the task keeps running server-side and resumes on reopen
 * (see CopilotDock.onClose). The panel group stays mounted so toggling the dock never remounts
 * the business content.
 */
export function CopilotHost({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<CopilotSession | null>(null);
  const [busy, setBusy] = useState(false);
  const { defaultLayout, onLayoutChanged } = usePersistedLayout("copilot-dock-layout");

  // Imperative send bridge: the mounted CopilotChat registers its send handle here. A `send()` issued
  // before the chat is ready (open() then send() in one tick, or while history still loads) is stashed
  // and flushed on registration. Switching to a different task drops the stale handle so a queued send
  // targets the incoming chat, never the old one.
  const sendRef = useRef<((text: string) => void) | null>(null);
  const pendingSend = useRef<string | null>(null);
  const openTaskIdRef = useRef<string | null>(null);
  const registerSend = useCallback((fn: ((text: string) => void) | null) => {
    sendRef.current = fn;
    if (fn && pendingSend.current !== null) {
      const text = pendingSend.current;
      pendingSend.current = null;
      fn(text);
    }
  }, []);

  const open = useCallback((session: CopilotSession) => {
    if (openTaskIdRef.current !== session.taskId) sendRef.current = null; // new task → queue any immediate send
    openTaskIdRef.current = session.taskId;
    setCurrent(session);
  }, []);
  const close = useCallback(() => {
    setBusy(false);
    openTaskIdRef.current = null;
    setCurrent((s) => {
      s?.onClose?.();
      return null;
    });
  }, []);
  const send = useCallback((text: string) => {
    if (sendRef.current) sendRef.current(text);
    else pendingSend.current = text;
  }, []);

  const value = useMemo<CopilotContextValue>(
    () => ({ open, close, send, current, busy }),
    [open, close, send, current, busy],
  );

  return (
    <CopilotContext.Provider value={value}>
      {/* flex-1 + overflow-hidden gives the panel group a resolved height (mirrors task-detail-page),
          so the docked conversation's min-h-0 scroll area actually fills and renders its stream. */}
      <div className="flex min-w-0 flex-1 flex-row overflow-hidden">
        <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
          {/* v4 quirk: use "%" suffix for percentages. ~34% ≈ 400px on a typical detail width. */}
          {/* min-w-0 lets this flex item shrink to the panel width — without it the business content's
              intrinsic width overflows and gets clipped by the group's overflow-hidden. */}
          <ResizablePanel id="content" className="min-w-0" defaultSize={current ? "66%" : "100%"} minSize="40%">
            {children}
          </ResizablePanel>
          {current ? (
            <>
              <ResizableHandle withHandle />
              <ResizablePanel id="copilot" defaultSize="34%" minSize="28%" maxSize="46%">
                <CopilotDock
                  taskId={current.taskId}
                  title={current.title}
                  subtitle={current.subtitle}
                  icon={current.icon}
                  placeholder={current.placeholder}
                  onClose={close}
                  onTurnSettled={current.onTurnSettled}
                  onBusyChange={setBusy}
                  autoStart={current.autoStart}
                  registerSend={registerSend}
                />
              </ResizablePanel>
            </>
          ) : null}
        </ResizablePanelGroup>
      </div>
    </CopilotContext.Provider>
  );
}
