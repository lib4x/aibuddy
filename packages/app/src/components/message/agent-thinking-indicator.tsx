import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Loader } from "@/components/ai-elements/loader";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { useElapsedSince } from "@/hooks/use-elapsed-since";
import { useAgentStatus } from "@/stores/task-ui-store";

export interface AgentThinkingIndicatorProps {
  /** 当前 task id —— 用来读取 agent 阶段状态。`null` 时退化为通用"思考中"指示 */
  taskId: string | null;
  /** 自定义提示文案,优先级高于 agentStatus / fallback */
  text?: string;
  /** 紧凑模式:更小的间距 + 字号,用于嵌在已有气泡末尾 */
  compact?: boolean;
  className?: string;
}

/**
 * Agent 思考指示组件 —— 单一组件覆盖三个挂载场景:
 *  1. `thinking-pre`:对话末尾独立一行(消息列表底部)
 *  2. `thinking-between`:已有 assistant 气泡内末尾追加(紧凑)
 *  3. /new 页 createTask 期间:居中遮罩
 *
 * 视觉:Loader 旋转 + Shimmer 文案 + 计时。无头像、无边框 —— 是过渡信号,不是消息。
 *
 * 文案优先级:`text` 显式传入 > agentStatus.text(走 `agentState.*` i18n) > fallback `input.thinking`。
 * 计时基于"当前文案" —— 阶段切换时归零,让用户读到的秒数是当前阶段已耗时。
 */
export function AgentThinkingIndicator({
  taskId,
  text: explicitText,
  compact,
  className,
}: AgentThinkingIndicatorProps) {
  const { t } = useTranslation("task");
  const agentStatus = useAgentStatus(taskId);

  const rawText = explicitText ?? agentStatus?.text ?? null;
  const displayText = explicitText
    ? explicitText
    : rawText
      ? t(`agentState.${rawText}`, { defaultValue: rawText })
      : t("input.thinking");

  // 计时 key:文案变化时归零,反映「当前阶段已耗时」
  const elapsed = useElapsedSince(rawText ?? "_default");

  return (
    <div
      className={cn(
        "text-muted-foreground flex items-center",
        compact ? "gap-2 text-xs" : "gap-2.5 text-sm",
        className,
      )}
    >
      <Loader size={compact ? 12 : 14} />
      <Shimmer as="span" className="min-w-0 truncate">
        {displayText}
      </Shimmer>
      <span className="shrink-0 tabular-nums opacity-60" style={{ fontSize: compact ? "0.7rem" : "0.75rem" }}>
        {elapsed.toFixed(1)}s
      </span>
    </div>
  );
}
