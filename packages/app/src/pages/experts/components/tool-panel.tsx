import { useMemo } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolGroup } from "@aibuddy/common";
import { TOOL_CONFIG_METAS, TOOL_GROUPS } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { capabilityKeys, foldedToolKeys, useToolGroupLabels, useToolMetas } from "@/hooks/use-tool-meta";

import { InsetPanel } from "./editor-primitives";

/**
 * Tool step — selection only.
 *
 * A tool's label, description and risk level are defined by the platform; the
 * user's single decision is which ones this expert may reach for. There is no
 * per-tool "when to use it" field — that instruction belongs in the instruction
 * document, where all behaviour lives.
 *
 * Keeps the existing capability-picker vocabulary: `allTools` switch, rows
 * grouped by tier with mono uppercase group labels, folded `alternates` moving as
 * one row, high-risk marked with an amber `TriangleAlert`.
 *
 * Accessibility: one `<fieldset>`/`<legend>` per group; every row is a real
 * checkbox with a bound label; the description is available to screen readers via
 * `aria-describedby` on a visually hidden span (the tooltip alone is not
 * announced reliably), and the high-risk state has a text equivalent.
 */

export interface ToolSelection {
  tools: string[];
  allTools: boolean;
}

export interface ToolPanelProps extends ToolSelection {
  onChange: (next: ToolSelection) => void;
  /** Keys that must stay on (e.g. `view_skill` while skills are attached). */
  lockedKeys?: readonly string[];
}

export function ToolPanel({ tools, allTools, lockedKeys = [], onChange }: ToolPanelProps) {
  const { t } = useTranslation("chat");
  const metas = useToolMetas();
  const groupLabels = useToolGroupLabels();
  const folded = useMemo(() => foldedToolKeys(metas), [metas]);
  const allKeys = useMemo(() => TOOL_CONFIG_METAS.map((meta) => meta.key), []);

  const selectedCount = allTools ? allKeys.length : tools.length;
  const highRiskCount = metas.filter(
    (meta) => meta.riskLevel === "high" && (allTools || tools.includes(meta.key)),
  ).length;

  const toggleRow = (keys: string[], on: boolean, locked: boolean) => {
    if (locked) return;
    if (allTools) {
      onChange({ tools: allKeys.filter((key) => !keys.includes(key)), allTools: false });
      return;
    }
    const rest = tools.filter((key) => !keys.includes(key));
    const next = on ? rest : [...rest, ...keys];
    if (allKeys.every((key) => next.includes(key))) onChange({ tools: [], allTools: true });
    else onChange({ tools: next, allTools: false });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium" aria-live="polite">
          {t("experts.editor.tools.summary", { count: selectedCount })}
        </p>
        <p className="text-muted-foreground text-xs">
          {highRiskCount > 0
            ? t("experts.editor.tools.riskOn", { count: highRiskCount })
            : t("experts.editor.tools.riskOff")}
        </p>
      </div>

      <label className="border-border bg-muted/30 flex cursor-pointer items-center justify-between gap-3 rounded-md border px-3 py-2.5">
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">{t("experts.editor.allTools")}</span>
          <span className="text-muted-foreground text-[11px]">{t("experts.editor.tools.allToolsHint")}</span>
        </span>
        <Checkbox
          checked={allTools}
          onCheckedChange={(checked) => onChange({ tools, allTools: checked === true })}
          aria-label={t("experts.editor.allTools")}
        />
      </label>

      {TOOL_GROUPS.map((group: ToolGroup) => {
        const rows = metas.filter((meta) => meta.group === group && !folded.has(meta.key));
        if (rows.length === 0) return null;

        return (
          <fieldset key={group} className="min-w-0">
            <legend className="text-muted-foreground mb-2 font-mono text-[10px] tracking-[0.09em] uppercase">
              {groupLabels[group]}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {rows.map((meta) => {
                const keys = capabilityKeys(meta);
                const on = allTools || keys.every((key) => tools.includes(key));
                const locked = !allTools && keys.some((key) => lockedKeys.includes(key));
                const inputId = `tool-${meta.key}`;
                const descId = `${inputId}-desc`;
                const { Icon } = meta;

                return (
                  <Tooltip key={meta.key}>
                    <TooltipTrigger asChild>
                      <label
                        htmlFor={inputId}
                        className={cn(
                          "border-border flex min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors",
                          on && "border-primary bg-primary/10",
                          locked && "cursor-not-allowed opacity-60",
                        )}
                      >
                        <Checkbox
                          id={inputId}
                          checked={on}
                          disabled={locked}
                          aria-describedby={descId}
                          onCheckedChange={() => toggleRow(keys, on, locked)}
                        />
                        <Icon aria-hidden="true" className="text-muted-foreground size-3.5 shrink-0" />
                        <span className="min-w-0 truncate">{meta.label}</span>
                        {meta.riskLevel === "high" && (
                          <TriangleAlert
                            aria-hidden="true"
                            className="ml-auto size-3 shrink-0 text-amber-500 dark:text-amber-400"
                          />
                        )}
                        <span id={descId} className="sr-only">
                          {meta.description}
                          {meta.riskLevel === "high" ? ` — ${t("experts.editor.tools.highRisk")}` : ""}
                          {locked ? ` — ${t("experts.editor.tools.required")}` : ""}
                        </span>
                      </label>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                      <p className="text-xs">{meta.description}</p>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      <InsetPanel className="flex flex-col gap-1.5">
        <p className="text-xs font-medium">{t("experts.editor.tools.noteTitle")}</p>
        <p className="text-muted-foreground text-xs leading-relaxed text-pretty">{t("experts.editor.tools.note")}</p>
      </InsetPanel>
    </div>
  );
}
