import type { ReactNode } from "react";
import { FileText } from "lucide-react";

import { parseKnowledgeCitationHref } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { useKnowledgeClientOptional } from "@/context/service-context";
import { useCitationPanelStore } from "@/stores/citation-panel-store";

/**
 * Inline citation chip — "WI-ASM-012 Rev.D §4.2 p.7". Click opens the cited page in
 * the citation panel. Where the platform has no knowledge client (desktop), it stays
 * a quiet non-interactive label.
 */
export function KnowledgeCitationChip({ href, children }: { href?: string; children?: ReactNode }) {
  const knowledge = useKnowledgeClientOptional();
  const open = useCitationPanelStore((s) => s.open);
  const activeId = useCitationPanelStore((s) => s.target?.documentId);
  const target = parseKnowledgeCitationHref(href);
  const label = typeof children === "string" ? children : Array.isArray(children) ? children.join("") : "";
  const interactive = Boolean(target && knowledge);
  const active = interactive && activeId === target?.documentId;

  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={() => target && open({ ...target, label })}
      className={cn(
        "bg-muted/60 text-foreground/80 mx-0.5 inline-flex h-5 items-center gap-1 rounded-md border px-1.5 align-middle font-mono text-xs transition-colors",
        interactive && "hover:border-foreground/40 hover:text-foreground cursor-pointer",
        active && "border-foreground/60 bg-accent text-foreground",
      )}
    >
      <FileText className="size-3 shrink-0" />
      {children}
    </button>
  );
}
