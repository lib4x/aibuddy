"use client";

import { useState } from "react";
import { Archive, Check, ChevronDown, ChevronUp, GitBranch, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type {
  ConclusionScope,
  ConclusionVerdict,
  InheritContextInput,
  InheritContextOutput,
  InheritedConclusion,
} from "@aibuddy/common/tools/inherit-context.tool";

import { cn } from "@/lib/utils";
import { ToolActivityCard, ToolActivityChip, ToolActivityFooter } from "@/components/ai-elements/tool-activity-card";

/**
 * 继承单（T2）——问题漂移时的一次显式裁定：上一轮每条结论
 *   carry  仍为真 且 适用新问题 → 新一轮继承（勾）
 *   retain 仍为真 但 不适用    → 暂存、不继承（归档标）
 *   drop   被漂移证伪          → 失效（叉 + 删除线）
 * 沉淀跟持久性（scope）走、不跟迁移：carry / retain 且 scope≠own 都写进记忆。
 *
 * T2 密度：卡片语法用 `ToolActivityCard`（header = 稳定身份「上下文继承」，footer = 计数）。
 * **默认紧凑**——只出前 3 条、单行（判定标记 + 结论 + 作用域 + 沉淀标，藏理由），保持事件卡的
 * 轻量节奏；点「展开」才逐条铺开两行含理由。刻意不放决策按钮——继续 / 开新频道 / 并入的路由由
 * 紧随其后的 `gate` 承担，避免同一张卡里出现两套决策语义。
 */

/** verdict → 判定标记图标。全中性（不给文字/图标上语义色），形状本身承担区分。 */
const VERDICT_ICON: Record<ConclusionVerdict, typeof Check> = {
  carry: Check,
  retain: Archive,
  drop: X,
};

/** 判定优先级：延续在上、暂存居中、失效在下。 */
const VERDICT_ORDER: Record<ConclusionVerdict, number> = { carry: 0, retain: 1, drop: 2 };

/** 默认折叠时直出的条数;超出折进「展开」。 */
const COLLAPSED_ROWS = 3;

/** 兼容改造前的 payload（旧数据带 `carries` 布尔、无 `verdict`）——反推裁定,让历史回执也正确显示。 */
function verdictOf(c: InheritedConclusion): ConclusionVerdict {
  const legacyCarries = (c as { carries?: boolean }).carries;
  return c.verdict ?? (legacyCarries === false ? "drop" : "carry");
}

/** 判定标记 —— 固定 16px 槽,中性色;失效更弱。 */
function VerdictMark({ verdict }: { verdict: ConclusionVerdict }) {
  const Icon = VERDICT_ICON[verdict] ?? Check;
  return (
    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
      <Icon
        className={cn("size-3.5", verdict === "drop" ? "text-muted-foreground/40" : "text-muted-foreground")}
        strokeWidth={2.2}
      />
    </span>
  );
}

/** 作用域 chip + 沉淀去向标 —— 两态共用的尾部标签。 */
function RowTags({
  c,
  scopeLabels,
  savedToLabels,
}: {
  c: InheritedConclusion;
  scopeLabels: Record<ConclusionScope, string>;
  savedToLabels: Record<"client" | "generic", string>;
}) {
  // 沉淀口径与后端一致：仍为真（carry|retain）且 走得出本任务（scope≠own）→ 写进记忆。
  const persisted = verdictOf(c) !== "drop" && c.scope !== "own";
  return (
    <>
      {c.scope && <ToolActivityChip label={scopeLabels[c.scope]} />}
      {persisted && (
        <span className="text-2xs text-muted-foreground/70 inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap">
          <span aria-hidden>→</span>
          {savedToLabels[c.scope as "client" | "generic"]}
        </span>
      )}
    </>
  );
}

/** 单行紧凑态 —— 标记 + 结论（截断）+ 作用域 + 沉淀标,不显理由。默认折叠用。 */
function CompactRow(props: {
  c: InheritedConclusion;
  scopeLabels: Record<ConclusionScope, string>;
  savedToLabels: Record<"client" | "generic", string>;
}) {
  const dropped = verdictOf(props.c) === "drop";
  return (
    <li className="flex items-center gap-2.5">
      <VerdictMark verdict={verdictOf(props.c)} />
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sm",
          dropped ? "text-muted-foreground line-through" : "text-foreground",
        )}
        title={props.c.text}
      >
        {props.c.text}
      </span>
      <RowTags {...props} />
    </li>
  );
}

/** 两行完整态 —— 结论 + 理由副行。展开后用。 */
function FullRow(props: {
  c: InheritedConclusion;
  scopeLabels: Record<ConclusionScope, string>;
  savedToLabels: Record<"client" | "generic", string>;
}) {
  const dropped = verdictOf(props.c) === "drop";
  return (
    <li className="flex gap-2.5">
      <VerdictMark verdict={verdictOf(props.c)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("min-w-0 text-sm", dropped ? "text-muted-foreground line-through" : "text-foreground")}>
            {props.c.text}
          </span>
          <RowTags {...props} />
        </div>
        {props.c.why && <p className="text-muted-foreground mt-0.5 text-xs">{props.c.why}</p>}
      </div>
    </li>
  );
}

export function InheritContextInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const [expanded, setExpanded] = useState(false);
  const input = part.input as InheritContextInput | undefined;
  const output = part.output as InheritContextOutput | undefined;
  const conclusions = input?.conclusions ?? [];

  const scopeLabels: Record<ConclusionScope, string> = {
    own: t("tools.inherit.scope.own"),
    client: t("tools.inherit.scope.client"),
    generic: t("tools.inherit.scope.generic"),
  };
  const savedToLabels: Record<"client" | "generic", string> = {
    client: t("tools.inherit.savedTo.project"),
    generic: t("tools.inherit.savedTo.reference"),
  };

  // 判定优先级排序;流式阶段某些条目可能还没 verdict —— 缺省排到末尾,避免 NaN 比较。
  const sorted = [...conclusions].sort(
    (a, b) => (VERDICT_ORDER[verdictOf(a)] ?? 9) - (VERDICT_ORDER[verdictOf(b)] ?? 9),
  );

  const expandable = sorted.length > COLLAPSED_ROWS;
  // 折叠 = 紧凑单行前 3 条(藏理由);展开 或 条数不多 = 全量两行(含理由)。
  const showFull = expanded || !expandable;
  const rows = showFull ? sorted : sorted.slice(0, COLLAPSED_ROWS);
  const labels = { scopeLabels, savedToLabels };

  const bodyExtra =
    input?.drift || sorted.length > 0 ? (
      <div className="flex flex-col gap-2">
        {input?.drift && (
          // 漂移框定 —— 整单的前提,一行呈现(截断,hover 看全),不再被标题截断。
          <div className="border-border/40 flex items-center gap-2 border-b pb-2 text-xs">
            <span className="text-2xs text-muted-foreground/60 shrink-0 font-medium tracking-wide uppercase">
              {t("tools.inherit.drift")}
            </span>
            <span className="text-foreground/90 min-w-0 flex-1 truncate" title={input.drift}>
              {input.drift}
            </span>
          </div>
        )}
        {sorted.length > 0 && (
          <ul className={cn("flex flex-col", showFull ? "gap-2.5" : "gap-1.5")}>
            {rows.map((c, i) =>
              showFull ? <FullRow key={i} c={c} {...labels} /> : <CompactRow key={i} c={c} {...labels} />,
            )}
          </ul>
        )}
        {expandable && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-muted-foreground hover:text-foreground inline-flex w-fit cursor-pointer items-center gap-1 text-xs transition-colors"
          >
            {expanded ? (
              <>
                {t("tools.inherit.collapse")}
                <ChevronUp className="size-3.5" />
              </>
            ) : (
              <>
                {t("tools.inherit.expand", { count: sorted.length - COLLAPSED_ROWS })}
                <ChevronDown className="size-3.5" />
              </>
            )}
          </button>
        )}
      </div>
    ) : undefined;

  // 计数字段兜底为 0 —— 改造前的 output 没有 `retained` / `superseded`,缺省不该渲染成空。
  const superseded = output?.superseded ?? 0;
  const footerMeta = output
    ? `${t("tools.inherit.summary", {
        carried: output.carried ?? 0,
        retained: output.retained ?? 0,
        dropped: output.dropped ?? 0,
        persisted: output.persisted ?? 0,
      })}${superseded > 0 ? ` · ${t("tools.inherit.supersededMeta", { count: superseded })}` : ""}`
    : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<GitBranch className="size-3.5" />}
      tone="neutral"
      actionLabel={t("tools.inherit.title")}
      bodyExtra={bodyExtra}
      footer={footerMeta ? <ToolActivityFooter meta={footerMeta} /> : undefined}
    />
  );
}
