"use client";

import { GitBranch } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type {
  ConclusionScope,
  InheritContextInput,
  InheritContextOutput,
} from "@aibuddy/common/tools/inherit-context.tool";

import { cn } from "@/lib/utils";
import { ToolActivityCard, ToolActivityFooter } from "@/components/ai-elements/tool-activity-card";

/**
 * 继承单（T2）——问题漂移时的一次显式判定：上一轮每条结论「延续 / 失效 + 为什么」，
 * 以及它走得多远（作用域）。
 *
 * 卡片语法沿用 kanban 读类工具：header = 主语（这次漂移是什么），body = 逐条判定，
 * footer = 计数小结。刻意不放按钮——继续 / 开新频道 / 并入 的决定由紧随其后的
 * `gate` 承担，避免同一张卡里出现两套决策语义。
 */
export function InheritContextInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const input = part.input as InheritContextInput | undefined;
  const output = part.output as InheritContextOutput | undefined;
  const conclusions = input?.conclusions ?? [];

  const scopeLabels: Record<ConclusionScope, string> = {
    own: t("tools.inherit.scope.own"),
    client: t("tools.inherit.scope.client"),
    generic: t("tools.inherit.scope.generic"),
  };

  const bodyExtra =
    conclusions.length > 0 ? (
      <ul className="flex flex-col gap-2">
        {conclusions.map((c, i) => (
          <li key={i} className="flex gap-2.5">
            {/* 实心点 = 延续，空心点 = 失效。颜色不参与语义（对齐 tool 行"不给文字上色"）。 */}
            <span
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                c.carries ? "bg-muted-foreground" : "border-muted-foreground/50 border bg-transparent",
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className={cn("min-w-0 text-sm", c.carries ? "text-foreground" : "text-muted-foreground")}>
                  {c.text}
                </span>
                <span className="text-muted-foreground border-border/60 shrink-0 rounded border px-1.5 py-px text-xs">
                  {scopeLabels[c.scope]}
                </span>
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs">{c.why}</p>
            </div>
          </li>
        ))}
      </ul>
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<GitBranch className="size-3.5" />}
      tone="neutral"
      actionLabel={input?.drift ?? t("tools.inherit.title")}
      bodyExtra={bodyExtra}
      footer={
        output ? (
          <ToolActivityFooter
            meta={t("tools.inherit.summary", {
              carried: output.carried,
              dropped: output.dropped,
              persisted: output.persisted,
            })}
          />
        ) : undefined
      }
    />
  );
}
