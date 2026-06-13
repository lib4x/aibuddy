import { useEffect, type ReactNode } from "react";

import { cn } from "@/lib/utils";

interface ChatDetailOverlayProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /**
   * Width / background overrides for the panel. Channel detail is wider than
   * direct-chat detail; direct chat uses `bg-muted` instead of the default.
   */
  className?: string;
}

/**
 * Right-side detail overlay for the chat workspace. Positioned ABSOLUTELY
 * inside ChatView's content card — NOT a viewport-fixed shadcn `Sheet` — so it
 * aligns to the same inset, rounded frame as the conversation / tool panels.
 * A fixed Sheet can't do this: it anchors to the viewport, and on desktop a
 * title bar offsets the card from the viewport top, so any fixed inset would
 * mismatch. Living inside the card, the panel inherits the card's bounds on
 * both web and desktop. The card already supplies the frame gap (its parent's
 * `py-1 pr-1`), so the panel sits flush (`m-0`) to the card's top/right/bottom
 * edges — the card's own rounded border handles those — and only the inner
 * edge facing the chat gets a border + rounding (`border-l rounded-l-lg`).
 *
 * A transparent click-catcher closes it on any outside click; Escape closes
 * too. Entry slides in from the right (exit is not animated — parity with the
 * previous docked panel, which unmounted instantly).
 *
 * ChatView's root container must be `relative` for the absolute positioning to
 * resolve against the card rather than the page.
 */
export function ChatDetailOverlay({ open, onClose, children, className }: ChatDetailOverlayProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      {/* Transparent click-catcher: clicking anywhere outside the panel closes
          it. Covers chat + tool panel but does not dim them. */}
      <div className="absolute inset-0 z-20" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="false"
        className={cn(
          "bg-popover text-popover-foreground border-border/60 animate-in slide-in-from-right-4 fade-in absolute inset-y-0 right-0 z-30 flex w-96 flex-col overflow-hidden rounded-l-lg border-l shadow-lg duration-200",
          className,
        )}
      >
        {children}
      </div>
    </>
  );
}
