import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentDetail } from "@aibuddy/common";
import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES, TOOL_NAME_MEMORY } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { cn } from "@aibuddy/app/lib/utils";

// ── Linting ──────────────────────────────────────────────────────────────────

type LintWarning =
  | { type: "identity" }
  | { type: "tool-disabled"; configKey: string; label: string };

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** All configurable tool names (config keys + action names) mapped to their config key. */
const CONFIGURABLE_TOOL_NAME_PAIRS: Array<{ name: string; configKey: string }> = (() => {
  const pairs: Array<{ name: string; configKey: string }> = [];
  for (const meta of TOOL_CONFIG_METAS) {
    const names = TOOL_KEY_TO_NAMES[meta.key] ?? [meta.key];
    for (const name of names) {
      pairs.push({ name, configKey: meta.key });
    }
  }
  return pairs;
})();

function lintInstructions(
  instructions: string,
  tools: string[] | null | undefined,
  effectiveTools: string[],
): LintWarning[] {
  if (!instructions.trim()) return [];
  const warnings: LintWarning[] = [];

  // Identity re-declaration: "You are", "I am", "你是", "我是" at start of any line.
  if (/^(you are\b|i am\b|你是|我是)/im.test(instructions)) {
    warnings.push({ type: "identity" });
  }

  // Tool-not-enabled: only meaningful when tools are explicitly restricted (not null/all).
  const isAllTools = !tools || tools.includes("*");
  if (!isAllTools) {
    const enabledSet = new Set(effectiveTools);
    const flagged = new Set<string>();
    for (const { name, configKey } of CONFIGURABLE_TOOL_NAME_PAIRS) {
      if (enabledSet.has(configKey) || flagged.has(configKey)) continue;
      const pattern = new RegExp(`\\b${escapeRegex(name)}\\b`, "i");
      if (pattern.test(instructions)) {
        flagged.add(configKey);
        const meta = TOOL_CONFIG_METAS.find((m) => m.key === configKey);
        warnings.push({ type: "tool-disabled", configKey, label: meta?.label ?? configKey });
      }
    }
  }

  return warnings;
}

// ── Composition sections ─────────────────────────────────────────────────────

/** Tools that contribute non-trivial instructions to the prompt assembly. */
const TOOLS_WITH_INSTRUCTIONS = new Set([
  "ask_user_question",
  "write_todos",
  "planning",
  "filesystem",
  "execute",
  "knowledge",
  "memory",
  "view_skill",
  "task",
  "team",
  "wait_and_resume",
  "draft_schedule",
  "workbench",
  "matching",
  "career_coach",
]);

function sectionHasInstructions(key: string): boolean {
  return TOOLS_WITH_INSTRUCTIONS.has(key);
}

function Section({
  label,
  badge,
  locked,
  collapsed: defaultCollapsed,
  children,
}: {
  label: string;
  badge?: React.ReactNode;
  locked?: boolean;
  collapsed?: boolean;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed ?? false);

  return (
    <div className="border-border rounded-md border">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setCollapsed((c) => !c)}
      >
        {collapsed ? <ChevronRight className="text-muted-foreground size-3.5 shrink-0" /> : <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />}
        <span className="flex-1 text-xs font-medium">{label}</span>
        {locked && <Lock className="text-muted-foreground size-3 shrink-0" />}
        {badge}
      </button>
      {!collapsed && <div className="border-border border-t px-3 pb-3 pt-2">{children}</div>}
    </div>
  );
}

function CacheBoundary({ note }: { note: string }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <div className="border-border h-px flex-1 border-t border-dashed" />
      <span className="text-muted-foreground bg-background px-2 text-[10px] tabular-nums">{note}</span>
      <div className="border-border h-px flex-1 border-t border-dashed" />
    </div>
  );
}

export function CompositionInspector({
  agent,
  instructions,
  onEnableTool,
}: {
  agent: AgentDetail;
  instructions: string;
  onEnableTool?: (configKey: string) => void;
}) {
  const { t } = useTranslation("studio");

  const effectiveTools: string[] =
    !agent.tools || agent.tools.includes("*")
      ? TOOL_CONFIG_METAS.map((m) => m.key)
      : agent.tools;

  const toolsWithInstructions = effectiveTools.filter(sectionHasInstructions);
  const memoryActive = effectiveTools.includes(TOOL_NAME_MEMORY);

  const warnings = useMemo(
    () => lintInstructions(instructions, agent.tools, effectiveTools),
    [instructions, agent.tools, effectiveTools],
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="mb-1">
        <p className="text-sm font-medium">{t("composition.title")}</p>
        <p className="text-muted-foreground text-xs">{t("composition.subtitle")}</p>
      </div>

      {/* Lint warnings */}
      {warnings.length > 0 && (
        <div className="border-amber-500/30 bg-amber-500/5 rounded-md border px-3 py-2 flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="text-amber-500 size-3 shrink-0" />
            <span className="text-amber-600 dark:text-amber-400 text-xs font-medium">
              {t("lint.issues", { count: warnings.length })}
            </span>
          </div>
          {warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-1.5 pl-4">
              <span className="text-muted-foreground text-xs leading-snug flex-1">
                {w.type === "identity"
                  ? t("lint.identity")
                  : t("lint.toolDisabled", { label: w.label })}
              </span>
              {w.type === "tool-disabled" && onEnableTool && (
                <Button
                  variant="link"
                  size="sm"
                  className="text-amber-600 dark:text-amber-400 h-auto p-0 text-xs font-normal"
                  onClick={() => onEnableTool(w.configKey)}
                >
                  {t("lint.enable")}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Static prefix — cached */}
      <Section
        label={t("composition.section.base")}
        locked
        badge={<Badge variant="outline" className="text-2xs border-blue-500/40 text-blue-600 dark:text-blue-400">{t("composition.cached")}</Badge>}
      >
        <p className="text-muted-foreground text-xs">MAIN_INSTRUCTIONS — platform identity, safety, format rules (always present, not editable here)</p>
      </Section>

      <Section
        label={t("composition.section.agentInstructions")}
        badge={<Badge variant="outline" className="text-2xs border-blue-500/40 text-blue-600 dark:text-blue-400">{t("composition.cached")}</Badge>}
      >
        {instructions.trim() ? (
          <p className="text-muted-foreground line-clamp-4 whitespace-pre-wrap text-xs">
            {instructions.trim()}
          </p>
        ) : (
          <p className="text-muted-foreground/60 text-xs italic">{t("composition.empty")}</p>
        )}
      </Section>

      <Section
        label={t("composition.section.toolInstructions")}
        badge={<Badge variant="outline" className="text-2xs border-blue-500/40 text-blue-600 dark:text-blue-400">{t("composition.cached")}</Badge>}
        collapsed={toolsWithInstructions.length > 3}
      >
        {toolsWithInstructions.length > 0 ? (
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground mb-1 text-xs">{t("composition.toolCount", { count: toolsWithInstructions.length })}</p>
            {toolsWithInstructions.map((key) => {
              const meta = TOOL_CONFIG_METAS.find((m) => m.key === key);
              return (
                <div key={key} className="flex items-center gap-1.5">
                  <div className="bg-muted size-1.5 shrink-0 rounded-full" />
                  <span className="text-muted-foreground text-xs">{meta?.label ?? key}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-muted-foreground/60 text-xs italic">{t("composition.noToolInstructions")}</p>
        )}
      </Section>

      <Section
        label={t("composition.section.scenario")}
        badge={<Badge variant="outline" className="text-2xs border-blue-500/40 text-blue-600 dark:text-blue-400">{t("composition.cached")}</Badge>}
        collapsed
      >
        <p className="text-muted-foreground text-xs italic">{t("composition.scenarioNone")}</p>
      </Section>

      <CacheBoundary note={`① ${t("composition.cacheNote")}`} />

      {/* Dynamic tail — per-turn */}
      <Section
        label={t("composition.section.memory")}
        badge={
          <Badge
            variant="outline"
            className={cn(
              "text-2xs",
              memoryActive
                ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                : "text-muted-foreground",
            )}
          >
            {memoryActive ? t("composition.perTurn") : "off"}
          </Badge>
        }
        collapsed
      >
        <p className="text-muted-foreground text-xs">{t("composition.memoryNote")}</p>
      </Section>

      <Section
        label={t("composition.section.environment")}
        badge={<Badge variant="outline" className="text-2xs text-muted-foreground">{t("composition.perTurn")}</Badge>}
        collapsed
      >
        <p className="text-muted-foreground text-xs">{t("composition.environmentNote")}</p>
      </Section>
    </div>
  );
}
