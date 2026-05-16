"use client";

import { AlertTriangle, CheckCircle, RefreshCcw, XCircle } from "lucide-react";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ToolInlineComponentProps, ToolName, ZapvolToolPart } from "@zapvol/common";
import type { ConfirmInput, ConfirmOutput } from "@zapvol/common/tools/confirm.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const CONFIRM_TITLE = "操作审批";
const CONFIRM_DEFAULT_MESSAGE = "危险操作确认";
const CONFIRM_STREAMING_PLACEHOLDER = "等待输入...";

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
// 内联卡片 - 展示层抽象
// ---------------------------------------------------------------------------

interface ConfirmInlineCardProps {
  title?: string;
  icon?: React.ReactNode;
  message: React.ReactNode;
  messageClassName?: string;
  headerTrailing?: React.ReactNode;
  actions?: React.ReactNode;
}

function ConfirmInlineCard({
  title = CONFIRM_TITLE,
  icon = <AlertTriangle className="text-warning size-4 shrink-0" />,
  message,
  messageClassName,
  headerTrailing,
  actions,
}: ConfirmInlineCardProps) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="bg-muted/30 flex flex-row items-center justify-between gap-1.5 border-b px-3 py-2 !pb-2">
        <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
          {icon}
          {title}
        </CardTitle>
        {headerTrailing}
      </CardHeader>
      <CardContent className="px-3 py-2.5">
        <p className={cn("text-sm leading-snug", messageClassName)}>{message}</p>
        {actions && <div className="mt-3 flex items-center justify-end gap-2">{actions}</div>}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 结果徽章
// ---------------------------------------------------------------------------

function ConfirmResultBadge({ confirmed }: { confirmed: boolean }) {
  return (
    <Badge
      variant="outline"
      className={
        confirmed
          ? "border-primary/50 bg-primary/15 text-primary shrink-0"
          : "border-border bg-muted/80 text-muted-foreground shrink-0"
      }
    >
      {confirmed ? (
        <>
          <CheckCircle className="mr-1 size-3.5" />
          已通过
        </>
      ) : (
        <>
          <XCircle className="mr-1 size-3.5" />
          已拒绝
        </>
      )}
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Confirm Input Control — overlays AgentInput area (Claude Code style)
// ---------------------------------------------------------------------------

/**
 * 渲染到 AgentInput.replaceInputArea 的紧凑控件：⚠️ + 操作描述 + Cancel/Approve。
 * 替换整个 textarea + submit 区域，让用户的下一步动作只能是回应。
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
        <Button size="sm" variant="outline" onClick={handleCancel}>
          <XCircle className="size-3.5" />
          拒绝
        </Button>
        <Button size="sm" onClick={handleConfirm}>
          <CheckCircle className="size-3.5" />
          同意并发送
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm 内联组件
// ---------------------------------------------------------------------------

/**
 * Confirm 消息流内联组件
 * 简洁卡片展示：要执行的操作 + 通过/拒绝 审核结果
 */
export function ConfirmInlineComponent({ part }: ToolInlineComponentProps) {
  const state = part.state;
  const input = part.input as ConfirmInput | undefined;

  const message = input?.message ?? CONFIRM_DEFAULT_MESSAGE;

  switch (state) {
    case "input-streaming":
      return (
        <ConfirmInlineCard
          message={
            message ? (
              message
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <RefreshCcw className="text-muted-foreground size-3.5 shrink-0 animate-spin" />
                <Shimmer className="text-sm">{CONFIRM_STREAMING_PLACEHOLDER}</Shimmer>
              </span>
            )
          }
          messageClassName="text-muted-foreground"
        />
      );

    case "input-available":
    case "approval-requested":
    case "approval-responded":
      // Buttons live in `ConfirmInputControl` (overlay AgentInput area).
      // Chat card shows context only.
      return <ConfirmInlineCard message={message} messageClassName="text-foreground" />;

    case "output-available":
    case "output-error":
    case "output-denied": {
      const confirmed = (part.output as ConfirmOutput | undefined)?.confirmed ?? false;
      return (
        <ConfirmInlineCard
          icon={<AlertTriangle className="size-4 shrink-0" />}
          message={message}
          messageClassName="text-muted-foreground"
          headerTrailing={<ConfirmResultBadge confirmed={confirmed} />}
        />
      );
    }

    default:
      return null;
  }
}
