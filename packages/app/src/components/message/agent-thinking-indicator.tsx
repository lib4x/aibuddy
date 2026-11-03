import { useTranslation } from "react-i18next";

import { AgentStateKey } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { useElapsedSince } from "@/hooks/use-elapsed-since";
import type { TaskActivityPhase } from "@/pages/task/hooks/use-task-activity-phase";
import { useAgentStatus } from "@/stores/task-ui-store";

export interface AgentThinkingIndicatorProps {
  /** 当前 task id —— 用来读取 agent 阶段状态。`null` 时退化为通用指示 */
  taskId: string | null;
  /** 自定义提示文案，优先级最高（如 /new 页「正在创建任务」） */
  text?: string;
  /**
   * 活动相位 —— 决定收敛后的展示档。已有可见内容（thinking-between / streaming-content）
   * 一律「执行中」；尚无内容（thinking-pre）时再由服务端 agentState 细分「准备 / 思考」。
   */
  phase?: TaskActivityPhase;
  /** 紧凑模式：更小的间距 + 字号，用于嵌在已有气泡末尾 */
  compact?: boolean;
  className?: string;
}

/**
 * 把服务端细粒度 agentState 键收敛成「准备 / 思考」两桶 —— 仅用于「还没有可见内容」的窗口。
 * 「执行」不由服务端键决定，而由相位（有可见内容即执行）决定，故此函数永不返回 executing。
 * - 准备：启动智能体 / 构建上下文 / 连接 MCP / 压缩上下文 —— 都在铺垫，模型还没开始产出
 * - 思考：模型已被调用、在等首个输出（agent_running / generating / executing 但尚无可见 part）
 */
function preContentBucket(stateKey: string | undefined): "preparing" | "thinking" {
  switch (stateKey) {
    case AgentStateKey.AGENT_RUNNING:
    case AgentStateKey.GENERATING:
    case AgentStateKey.EXECUTING:
      return "thinking";
    default:
      // agent_building / context_building / mcp_connecting / compacting / 初始未知 → 准备
      return "preparing";
  }
}

/**
 * Agent 活动指示 —— 单组件覆盖三个挂载场景：
 *  1. `thinking-pre`：对话末尾独立一行（准备中 / 思考中）
 *  2. `thinking-between`：已有 assistant 气泡内末尾追加（执行中，紧凑）
 *  3. /new 页 createTask 期间：居中遮罩（显式 `text`）
 *
 * 视觉：Shimmer 文案（流光）+ 计时。无旋转图标、无头像、无边框 —— 流光 + 跳动的秒数已足够
 * 传达「进行中」，前置 spinner 是冗余动效。是过渡信号，不是消息。
 *
 * 只展示三档 + 终态，**不再原样暴露** agent_building / mcp_connecting 等工程生命周期串——
 * 用户关心的只是「在铺垫 / 在想 / 在干」。文案优先级：`text` > 相位收敛档；计时按「档」归零，
 * 让用户读到的秒数是当前档已耗时（准备内部 building→连 MCP 不重置）。
 */
export function AgentThinkingIndicator({
  taskId,
  text: explicitText,
  phase,
  compact,
  className,
}: AgentThinkingIndicatorProps) {
  const { t } = useTranslation("task");
  const agentStatus = useAgentStatus(taskId);

  const contentStarted = phase === "thinking-between" || phase === "streaming-content";
  const bucket = contentStarted ? "executing" : preContentBucket(agentStatus?.text);
  const displayText = explicitText ?? t(`agentState.${bucket}`);

  // 计时 key：按「档」归零，反映「当前档已耗时」
  const elapsed = useElapsedSince(explicitText ?? bucket);

  return (
    <div
      className={cn(
        "text-muted-foreground flex items-center",
        compact ? "gap-2 text-xs" : "gap-2.5 text-sm",
        className,
      )}
    >
      <Shimmer as="span" className="min-w-0 truncate">
        {displayText}
      </Shimmer>
      <span className="shrink-0 tabular-nums opacity-60" style={{ fontSize: compact ? "0.7rem" : "0.75rem" }}>
        {elapsed.toFixed(1)}s
      </span>
    </div>
  );
}
