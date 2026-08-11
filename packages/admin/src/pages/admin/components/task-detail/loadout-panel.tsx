import { useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { LoadoutTool, TaskLoadout } from "@aibuddy/common";

import { cn } from "@aibuddy/app/lib/utils";
import { ViewModeToggle, type SkillViewMode } from "@aibuddy/app/components/skill-viewer";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { SkillContentViewer } from "@aibuddy/app/pages/toolkit/components/skill-content-viewer";

import { formatTokens } from "../task-format";

interface PanelProps {
  loadout: TaskLoadout | undefined;
  loading: boolean;
}

function LoadingBlock() {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="text-muted-foreground size-6 animate-spin" />
    </div>
  );
}

/**
 * System-prompt tab — the assembled instructions the model was given this run, served lazily from the
 * latest budget snapshot. A header strip carries the token count + a preview/source toggle (rendered
 * markdown vs raw), and the body fills the panel and scrolls. Legacy tasks (no snapshot) → empty state.
 */
export function InstructionsPanel({ loadout, loading }: PanelProps) {
  const { t } = useTranslation("admin");
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<SkillViewMode>("preview");

  if (loading && !loadout) return <LoadingBlock />;

  const instructions = loadout?.instructions ?? "";
  if (!instructions) {
    return <p className="text-muted-foreground text-xs">{t("tasks.detail.loadout.instructionsEmpty")}</p>;
  }

  function copy() {
    void navigator.clipboard.writeText(instructions).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
        <span className="text-muted-foreground flex-1 text-xs tabular-nums">
          {t("tasks.detail.loadout.tokens", { n: formatTokens(loadout?.instructionsTokens) })}
        </span>
        <ViewModeToggle value={view} onChange={setView} />
        <Button variant="ghost" size="sm" className="h-8" onClick={copy}>
          {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
          {t(copied ? "tasks.detail.loadout.copied" : "tasks.detail.loadout.copy")}
        </Button>
      </div>
      {/* preview = rendered markdown (serif, readable); source = raw monospace (faithful to the model). */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <SkillContentViewer content={instructions} viewMode={view} />
      </div>
    </div>
  );
}

/**
 * Tools tab — a small count caption over a master-detail panel: scrollable tool list on the left,
 * the selected tool's description / input-schema (switched via a segmented control) on the right.
 */
export function ToolsPanel({ loadout, loading }: PanelProps) {
  const { t } = useTranslation("admin");

  if (loading && !loadout) return <LoadingBlock />;

  const tools = loadout?.tools ?? [];
  if (tools.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("tasks.detail.loadout.toolsEmpty")}</p>;
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <span className="text-muted-foreground text-xs">
        {t("tasks.detail.loadout.toolsCount", { n: tools.length, tokens: formatTokens(loadout?.toolsTokens) })}
      </span>
      <ToolsExplorer tools={tools} />
    </div>
  );
}

function ToolsExplorer({ tools }: { tools: LoadoutTool[] }) {
  const { t } = useTranslation("admin");
  const [selected, setSelected] = useState(tools[0]?.name ?? null);
  const [detailView, setDetailView] = useState<"description" | "schema">("description");
  const active = tools.find((tool) => tool.name === selected) ?? tools[0];

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border">
      {/* Left — tool names. One cohesive panel: the divider (border-r) separates it from the detail,
          the wrapper's overflow-hidden keeps the scrollbar clear of the rounded corners. */}
      <div className="flex w-56 shrink-0 flex-col border-r">
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <div className="flex flex-col gap-0.5">
            {tools.map((tool) => (
              <button
                key={tool.name}
                type="button"
                title={tool.name}
                onClick={() => setSelected(tool.name)}
                className={cn(
                  "truncate rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                  tool.name === active?.name
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {tool.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right — detail. Header strip carries the tool name + the description/schema switch; the body
          fills the panel and scrolls, so switching jumps straight to each view without scrolling past. */}
      <div className="flex min-w-0 flex-1 flex-col">
        {active && (
          <>
            <div className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
              <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{active.name}</h3>
              <SegmentedControl
                size="sm"
                value={detailView}
                onChange={setDetailView}
                options={[
                  { value: "description", label: t("tasks.detail.loadout.description") },
                  { value: "schema", label: t("tasks.detail.loadout.schema") },
                ]}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {detailView === "description" ? (
                active.description ? (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{active.description}</p>
                ) : (
                  <p className="text-muted-foreground text-xs">{t("tasks.detail.loadout.noDescription")}</p>
                )
              ) : active.inputSchema != null ? (
                <pre className="text-xs leading-relaxed">{JSON.stringify(active.inputSchema, null, 2)}</pre>
              ) : (
                <p className="text-muted-foreground text-xs">{t("tasks.detail.loadout.noSchema")}</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
