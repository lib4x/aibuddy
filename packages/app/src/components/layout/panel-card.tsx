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
  return (
    <div className="min-h-0 flex-1 px-4 pb-2">
      <div className={cn("bg-card flex h-full overflow-hidden rounded-xl border shadow-sm", className)}>{children}</div>
    </div>
  );
}
