"use client";

import { AlertTriangle, CheckCircle, XCircle } from "lucide-react";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ToolInlineComponentProps, ToolName, ZapvolToolPart } from "@zapvol/common";
import type { ConfirmInput, ConfirmOutput } from "@zapvol/common/tools/confirm.tool";

import { Shimmer } from "@/components/ai-elements/shimmer";
import { Button } from "@/components/ui/button";

const CONFIRM_DEFAULT_MESSAGE = "危险操作确认";

// ---------------------------------------------------------------------------
// 共享逻辑
// ---------------------------------------------------------------------------

function createConfirmHandlers(
  part: ZapvolToolPart,
  addToolOutput?: ToolComponentProps<ConfirmOutput>["addToolOutput"],
) {
  const tool = extractToolName(part.type) as ToolName;
  const toolCallId = part.toolCallId;
  return {
    handleConfirm: () => addToolOutput?.({ tool, toolCallId, output: { confirmed: true } }),
    handleCancel: () => addToolOutput?.({ tool, toolCallId, output: { confirmed: false } }),
  };
}

// ---------------------------------------------------------------------------
// Confirm Input Control — overlays AgentInput area (Claude Code style)
// ---------------------------------------------------------------------------

/**
 * 渲染到 AgentInput 区域的紧凑控件：⚠️ + 操作描述 + 拒绝/同意。
 * 这是 confirm 的**唯一交互入口**——主视图(ConfirmInlineComponent)在等待态只显
 * 被动「正在等待确认」,不重复按钮/卡片(对齐问题澄清:表单只在输入框,主视图只显
 * 「正在等待用户回答」)。
 */
export function ConfirmInputControl({ part, addToolOutput }: ToolComponentProps<ConfirmOutput>) {
  const input = part.input as ConfirmInput | undefined;
  const message = input?.message ?? CONFIRM_DEFAULT_MESSAGE;
  const { handleConfirm, handleCancel } = createConfirmHandlers(part, addToolOutput);

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <AlertTriangle className="text-warning size-4 shrink-0" />
      <span className="text-foreground min-w-0 flex-1 truncate text-sm">{message}</span>
      <div className="flex shrink-0 items-center gap-2">
        {/* 拒绝 = 安全/中性(outline);同意 = 批准危险操作,本身是危险动作 → destructive 红。 */}
        <Button size="sm" variant="outline" onClick={handleCancel}>
          <XCircle className="size-3.5" />
          拒绝
        </Button>
        <Button size="sm" variant="destructive" onClick={handleConfirm}>
          <CheckCircle className="size-3.5" />
          同意并发送
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm 内联组件（消息流主视图）
// ---------------------------------------------------------------------------

/**
 * 主视图按 state 渲染——交互按钮在 `ConfirmInputControl`(输入框上方),这里不重复:
 *   input-streaming                          → 「确认请求生成中」shimmer
 *   input-available / approval-requested/responded → 「正在等待确认」shimmer(被动等待)
 *   output-*                                 → 一行只读摘要(操作描述 + 通过/拒绝徽章)
 * 与问题澄清(ask_user_question)主视图的轻量节奏一致。
 */
export function ConfirmInlineComponent({ part }: ToolInlineComponentProps) {
  const input = part.input as ConfirmInput | undefined;
  const message = input?.message ?? CONFIRM_DEFAULT_MESSAGE;

  switch (part.state) {
    case "input-streaming":
      return <Shimmer className="text-sm">确认请求生成中</Shimmer>;

    case "input-available":
    case "approval-requested":
    case "approval-responded":
      return <Shimmer className="text-sm">正在等待确认</Shimmer>;

    case "output-available":
    case "output-error":
    case "output-denied": {
      const confirmed = (part.output as ConfirmOutput | undefined)?.confirmed ?? false;
      // 已决议:同款 borderless 叙述行(muted icon + 操作描述 · 结果),右侧用纯 muted 文字
      // 而非彩色胶囊,跟 read/write/execute 等行视觉一致。
      return (
        <div className="text-muted-foreground inline-flex max-w-full items-center gap-2 py-0.5 text-sm">
          <AlertTriangle className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{message}</span>
          <span className="shrink-0 whitespace-nowrap">
            <span className="text-muted-foreground/50 mx-1">·</span>
            {confirmed ? "已通过" : "已拒绝"}
          </span>
        </div>
      );
    }

    default:
      return null;
  }
}
