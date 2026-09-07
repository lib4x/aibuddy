import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The framed content card that sits under a {@link NavPanelHeader} — one bordered
 * `bg-card` surface filling the panel, holding a page's rail + detail layout.
 *
 * Every full-page surface (api-keys, skills, knowledge, mcp, the expert editor)
 * shares this exact shell, so the frame padding / radius / border live here once:
 * tune the look in a single place instead of touching each page. The inner card
 * is `flex` for the common left-rail + right-pane composition; pass its children
 * directly (e.g. `<aside/>` + `<ScrollArea/>`).
 */
export function PanelCard({ children, className }: { children: ReactNode; className?: string }) {
  // Mirror `<Card>`'s shadow-split so the skin (`data-card-skin`) drives the
  // frame: outer div carries `--card-shadow` un-clipped, inner `.card` carries
  // the skin-aware border/bg with its own shadow suppressed. Never hardcode
  // `border`/`shadow-*` here — that bypasses the Appearance → Card Style setting.
  return (
    <div className="min-h-0 flex-1 px-4 py-2">
      <div className="h-full rounded-xl [box-shadow:var(--card-shadow)]">
        <div className={cn("card flex h-full overflow-hidden rounded-xl [box-shadow:none]", className)}>{children}</div>
      </div>
    </div>
  );
}
