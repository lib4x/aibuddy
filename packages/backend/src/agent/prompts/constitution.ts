import type { AgentKind } from "../types";
import { MAIN_INSTRUCTIONS } from "./main-instructions";
import { TASK_INSTRUCTIONS } from "./task-instructions";
import { TEAM_WORKER_INSTRUCTIONS } from "./team-instructions";

/**
 * 核心系统段按 agent 类型选择。三种 kind 对应不同 ReAct 节奏:
 *   main      — 主 agent / 频道 lead,完整 HITL 流程(澄清 + 确认 + 交付)。频道 lead 就是
 *               main + 由调用方追加 TEAM_LEAD_OVERLAY(有团队时),不再有独立的 "coordinator" 身份。
 *   subagent  — task 工具调起的子 agent,无澄清/确认,仅靠 `complete` 交付
 *   worker    — 团队成员,通过 team_send_message 协作,无 HITL 直接交付
 */
const CORE_INSTRUCTIONS_BY_KIND: Record<AgentKind, string> = {
  main: MAIN_INSTRUCTIONS,
  subagent: TASK_INSTRUCTIONS,
  worker: TEAM_WORKER_INSTRUCTIONS,
} as const;

export interface BuildAgentInstructionsParams {
  /**
   * 选核心系统段。默认 "main"。
   * (迁移中:后续阶段核心段将降级为"内置 agent 的默认 instructions",`kind` 退役,
   * agent.instructions 成为唯一来源。)
   */
  kind?: AgentKind;
  /**
   * agent 自身配置的 instructions —— 承载因调用路径而异:
   *   - chat / task-runner → channel + preference instructions (+ 可选 DB `agents.instructions`)
   *   - task tool / team-execution → subagent / member definition 的 `instructions`
   */
  agentInstructions?: string;
}

/**
 * 组装 agent 的完整 instructions = [核心系统段] + [agent 自身 instructions]。
 *
 * 这是从 instructions-builder 抽出的纯函数:builder 不再按 kind 选 core、也不再包裹
 * `## Agent Instructions`,改由调用方(chat-orchestrator / task.tool / team-execution / …)
 * 用本函数拼好完整 instructions,作为单个 `instructions` 段传入 builder。builder 只负责后续
 * 动态拼装(tools / memory / environment)。
 *
 * 名字与工具侧的 `toolRegistry.buildInstructions` / preference 的 `buildInstructions` 区分:
 * 这里带 `Agent` 前缀,产出的是 agent 的核心 instructions(帧 + agent 自身那段)。
 *
 * 输出与旧实现的 [core] + [## Agent Instructions] 两段字节等价(段分隔符 `\n\n---\n\n`)。
 */
export function buildAgentInstructions({ kind, agentInstructions }: BuildAgentInstructionsParams): string {
  const core = CORE_INSTRUCTIONS_BY_KIND[kind ?? "main"];
  const trimmed = agentInstructions?.trim();
  return trimmed ? `${core}\n\n---\n\n## Agent Instructions\n\n${trimmed}` : core;
}
