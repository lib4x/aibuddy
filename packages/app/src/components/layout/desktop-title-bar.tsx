import { useCallback, useEffect, useState } from "react";
import { Minus, Square, X } from "lucide-react";

declare global {
  interface Window {
    electron: {
      invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    };
  }
}

/**
 * Custom title bar for Desktop (frameless window).
 *
 * - Left: Logo + "Zapvol" text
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
      className="bg-sidebar-nav flex h-8 w-full shrink-0 items-center select-none"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      onDoubleClick={handleMaximize}
    >
      {/* Spacer (draggable) */}
      <div className="flex-1" />

      {/* Right: window controls */}
      <div className="flex h-full" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <button
          onClick={handleMinimize}
          className="text-sidebar-nav-muted hover:bg-sidebar-nav-active/10 hover:text-sidebar-nav-foreground flex h-full w-11 items-center justify-center transition-colors"
          aria-label="Minimize"
        >
          <Minus className="size-3.5" />
        </button>
        <button
          onClick={handleMaximize}
          className="text-sidebar-nav-muted hover:bg-sidebar-nav-active/10 hover:text-sidebar-nav-foreground flex h-full w-11 items-center justify-center transition-colors"
          aria-label={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? <RestoreIcon /> : <Square className="size-3" />}
        </button>
        <button
          onClick={handleClose}
          className="text-sidebar-nav-muted flex h-full w-11 items-center justify-center transition-colors hover:bg-red-500 hover:text-white"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}

/** Windows restore (unmaximize) icon */
function RestoreIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1">
      <rect x="2" y="3" width="5" height="5" />
      <polyline points="3,3 3,1 8,1 8,6 7,6" />
    </svg>
  );
}
