"use client";

import { useState } from "react";
import { Flag, GitFork, Milestone, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { extractToolName } from "@aibuddy/common";
import type { ToolComponentProps, ToolInlineComponentProps, ToolName } from "@aibuddy/common";
import type { GateInput, GateKind, GateOutput } from "@aibuddy/common/tools/gate.tool";

import { Shimmer } from "@/components/ai-elements/shimmer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const KIND_ICONS: Record<GateKind, typeof Flag> = {
  plan: Milestone,
  action: ShieldAlert,
  conflict: GitFork,
};

function kindIcon(kind: GateKind | undefined) {
  return KIND_ICONS[kind ?? "action"] ?? Flag;
}

// ---------------------------------------------------------------------------
// Gate Input Control — 唯一交互入口（渲染进 AgentInput.headerSlot）
// ---------------------------------------------------------------------------

/**
 * 闸门的唯一交互入口：图标 + 决策问句 + 批注框 + 选项按钮（推荐项排首位，实心；
 * 其余 outline）。与 confirm 同构——主视图只做被动等待，不重复按钮。
 *
 * 批注（note）不是必填：它承接「同意，但先做 B」这类修正，让闸门不退化成二值确认。
 */
export function GateInputControl({ part, addToolOutput }: ToolComponentProps<GateOutput>) {
  const { t } = useTranslation("common");
  const [note, setNote] = useState("");
  const input = part.input as GateInput | undefined;
  const Icon = kindIcon(input?.kind);
  const options = input?.options ?? [];

  const decide = (decision: string) => {
    addToolOutput?.({
      tool: extractToolName(part.type) as ToolName,
      toolCallId: part.toolCallId,
      output: { decision, note: note.trim() || undefined },
    });
  };

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3">
      <div className="flex items-center gap-3">
        <Icon className="text-warning size-4 shrink-0" />
        <span className="text-foreground min-w-0 flex-1 text-sm">{input?.title ?? t("tools.gate.fallbackTitle")}</span>
      </div>
      <div className="flex items-center gap-2">
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("tools.gate.notePlaceholder")}
          className="h-8 flex-1 text-sm"
        />
        <div className="flex shrink-0 items-center gap-2">
          {/* 首项 = agent 的推荐路线（实心）；其余为并列备选（outline）。 */}
          {options.map((o, i) => (
            <Button key={o.id} size="sm" variant={i === 0 ? "default" : "outline"} onClick={() => decide(o.id)}>
              {o.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gate 内联组件（消息流主视图）
// ---------------------------------------------------------------------------

/**
 * 主视图按 state 渲染，交互在 `GateInputControl`，这里不重复：
 *   input-streaming                                 → 「闸门生成中」shimmer
 *   input-available / approval-requested/responded  → 「等待决策」shimmer
 *   output-*                                        → 一行只读回执（问句 · 决定 · 批注）
 * 决策内容（计划 / 冲突结论）本身已在上方消息里，闸门只负责「停在这里」这件事。
 */
export function GateInlineComponent({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const input = part.input as GateInput | undefined;
  const title = input?.title ?? t("tools.gate.fallbackTitle");
  const Icon = kindIcon(input?.kind);

  switch (part.state) {
    case "input-streaming":
      return <Shimmer className="text-sm">{t("tools.gate.drafting")}</Shimmer>;

    case "input-available":
    case "approval-requested":
    case "approval-responded":
      return <Shimmer className="text-sm">{t("tools.gate.waiting")}</Shimmer>;

    case "output-available":
    case "output-error":
    case "output-denied": {
      const output = part.output as GateOutput | undefined;
      const chosen = input?.options.find((o) => o.id === output?.decision);
      return (
        <div className="text-muted-foreground inline-flex max-w-full items-center gap-2 py-0.5 text-sm">
          <Icon className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{title}</span>
          <span className="shrink-0 whitespace-nowrap">
            <span className="text-muted-foreground/50 mx-1">·</span>
            {chosen?.label ?? output?.decision ?? t("tools.gate.undecided")}
          </span>
          {output?.note && <span className="min-w-0 truncate italic">「{output.note}」</span>}
        </div>
      );
    }

    default:
      return null;
  }
}
