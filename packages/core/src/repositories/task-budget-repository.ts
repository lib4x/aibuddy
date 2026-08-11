/**
 * TaskBudgetRepository —— 任务压缩预算快照的写入口(平台无关接口)。
 *
 * agentLoop 每轮起手调用 `saveIfChanged`;实现负责"变了才写"(对比最新一条的预算输入),
 * 所以 loop 侧无需自己读后再比。只在服务端(PG)注入 —— 桌面端 / 隔离路径该字段为
 * undefined,快照写入被跳过(见 AgentLoopParams.compactionRepos.taskBudgetRepo)。
 *
 * 读路径不走本接口:admin-task-service 直接查 `task_budget` 表取最新一条(server-only)。
 */

import type { LoadoutTool } from "@aibuddy/common";

/** 写入入参 —— `measuredAt` 由存储层 `defaultNow` 落地,不在此传。 */
export interface TaskBudgetWrite {
  taskId: string;
  contextWindow: number;
  instructionsTokens: number;
  toolsTokens: number;
  wEff: number;
  trigger: number;
  stop: number;
  /** 快照时绑定的模型 id(`provider:slug` / gateway id)。null ⇒ 未知。 */
  modelId: string | null;
  /** 本轮组装后 flatten 的 system prompt 原文(instructionsTokens 背后的内容)。 */
  instructions: string;
  /** 本轮模型可见的工具最终定义(名字 + 描述 + JSON Schema;toolsTokens 背后的内容;含 MCP)。 */
  tools: LoadoutTool[];
}

export interface TaskBudgetRepository {
  /**
   * 仅当预算输入(contextWindow / instructionsTokens / toolsTokens / modelId)与最新一条不同时
   * 追加新快照;相同则 no-op。每轮 agentLoop 起手调用,故必须自带"变了才写"语义,避免
   * 稳定任务每轮堆一行噪声。
   */
  saveIfChanged(snapshot: TaskBudgetWrite): Promise<void>;
}
