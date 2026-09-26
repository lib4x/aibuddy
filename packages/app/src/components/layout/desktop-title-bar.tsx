import { useCallback, useEffect, useState } from "react";
import { Minus, Square, X } from "lucide-react";

declare global {
  interface Window {
    // The preload contextBridge surface. Single authoritative declaration for
    // both web (this component) and desktop (its ipc wrappers). `invoke` is an
    // untyped channel boundary — callers assert the payload shape via their
    // contract signatures — so its result is `any` by design.
    electron: {
      /** Desktop only: this launch's loopback API token. */
      localApiToken: string;
      invoke(channel: string, ...args: unknown[]): Promise<any>;
      on(channel: string, callback: (...args: any[]) => void): void;
      off(channel: string, callback: (...args: any[]) => void): void;
    };
  }
}

/**
 * Custom title bar for Desktop (frameless window).
 *
 * - Left: Logo + "Aibuddy" text
 * - Center: draggable area for window movement
 * - Right: minimize / maximize / close buttons
 *
 * Only rendered on desktop platform. Does not affect existing layout.
 */
export function DesktopTitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void window.electron.invoke("window:isMaximized").then((v: unknown) => setIsMaximized(v as boolean));
  }, []);

  const handleMinimize = useCallback(() => void window.electron.invoke("window:minimize"), []);
  const handleMaximize = useCallback(() => {
    void window.electron.invoke("window:maximize").then(() => {
      void window.electron.invoke("window:isMaximized").then((v: unknown) => setIsMaximized(v as boolean));
    });
  }, []);
  const handleClose = useCallback(() => void window.electron.invoke("window:close"), []);

  return (
    <div
      className="bg-sidebar flex h-8 w-full shrink-0 items-center select-none"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      onDoubleClick={handleMaximize}
    >
      {/* Spacer (draggable) */}
      <div className="flex-1" />

      {/* Right: window controls */}
      <div className="flex h-full" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <button
          onClick={handleMinimize}
          className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground flex h-full w-11 items-center justify-center transition-colors"
          aria-label="Minimize"
        >
          <Minus className="size-3.5" />
        </button>
        <button
          onClick={handleMaximize}
          className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground flex h-full w-11 items-center justify-center transition-colors"
          aria-label={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? (
            <svg className="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2">
              <rect x="2" y="4" width="7" height="7" />
              <path d="M4 4 V2 H11 V9 H9" />
            </svg>
          ) : (
            <Square className="size-3" />
          )}
        </button>
        <button
          onClick={handleClose}
          className="text-muted-foreground flex h-full w-11 items-center justify-center transition-colors hover:bg-red-500 hover:text-white"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
