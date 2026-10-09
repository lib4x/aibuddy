import { useState } from "react";
import { useTranslation } from "react-i18next";

import { TOOL_CONFIG_METAS, type ToolGroup } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
import { Label } from "@aibuddy/app/components/ui/label";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { cn } from "@aibuddy/app/lib/utils";

const GROUPS: ToolGroup[] = ["core", "system", "advanced"];

/**
 * Expand an `alternates` group into all its keys — when we toggle a tool on/off,
 * we toggle the canonical key AND all its alternates together so the agent never
 * ends up with half a planning system.
 */
function expandKeys(meta: (typeof TOOL_CONFIG_METAS)[number]): string[] {
  return [meta.key, ...(meta.alternates ?? [])];
}

/** Metas that should show a checkbox — filter out alternates (they're folded into their canonical). */
const VISIBLE_METAS = TOOL_CONFIG_METAS.filter((m) => !TOOL_CONFIG_METAS.some((o) => o.alternates?.includes(m.key)));

export function ToolsConfig({
  tools,
  onChange,
}: {
  tools: string[] | null;
  onChange: (tools: string[] | null) => void;
}) {
  const { t } = useTranslation("studio");
  const isAll = !tools || tools.includes("*");
  const [expandedGroups, setExpandedGroups] = useState<Set<ToolGroup>>(new Set(["core"]));

  function toggleGroup(group: ToolGroup) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    onChange(checked ? null : []);
  }

  function toggleTool(meta: (typeof TOOL_CONFIG_METAS)[number], checked: boolean) {
    const current = isAll ? TOOL_CONFIG_METAS.map((m) => m.key) : [...(tools ?? [])];
    const keys = expandKeys(meta);
    const next = checked ? [...new Set([...current, ...keys])] : current.filter((k) => !keys.includes(k));
    onChange(next.length > 0 ? next : []);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Switch id="tools-all" checked={isAll} onCheckedChange={toggleAll} />
        <Label htmlFor="tools-all" className="text-sm font-normal">
          {isAll ? t("editor.tools.allTools") : t("editor.tools.customTools")}
        </Label>
      </div>

      {!isAll && (
        <div className="flex flex-col gap-2">
          {GROUPS.map((group) => {
            const groupMetas = VISIBLE_METAS.filter((m) => m.group === group);
            const expanded = expandedGroups.has(group);
            return (
              <div key={group} className="border-border rounded-md border">
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-3 py-2 text-left"
                  onClick={() => toggleGroup(group)}
                >
                  <span className="text-xs font-medium">{t(`editor.tools.group.${group}`)}</span>
                  <span className="text-muted-foreground text-xs">
                    {groupMetas.filter((m) => {
                      const activeKeys = tools ?? [];
                      return expandKeys(m).some((k) => activeKeys.includes(k));
                    }).length}{" "}
                    / {groupMetas.length}
                  </span>
                </button>
                {expanded && (
                  <div className="border-border border-t px-3 pb-2 pt-1">
                    {groupMetas.map((meta) => {
                      const keys = expandKeys(meta);
                      const checked = keys.some((k) => (tools ?? []).includes(k));
                      return (
                        <div key={meta.key} className="flex items-start gap-2.5 py-1.5">
                          <Checkbox
                            id={`tool-${meta.key}`}
                            checked={checked}
                            onCheckedChange={(c) => toggleTool(meta, Boolean(c))}
                            className="mt-0.5"
                          />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <Label
                                htmlFor={`tool-${meta.key}`}
                                className={cn("cursor-pointer text-xs font-medium", !checked && "text-muted-foreground")}
                              >
                                {meta.label}
                              </Label>
                              {meta.riskLevel === "high" && (
                                <Badge variant="outline" className="text-2xs border-rose-500/40 text-rose-600 dark:text-rose-400">
                                  {t("editor.tools.risk.high")}
                                </Badge>
                              )}
                            </div>
                            <p className="text-muted-foreground text-[11px] leading-snug">{meta.description}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
