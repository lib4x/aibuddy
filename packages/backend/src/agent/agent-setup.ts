/**
 * Agent setup —— ZapvolContext baseline 的小颗粒 helper。
 *
 * task-orchestrator、agent-handler、chat-execution-service 三个 main-flow caller
 * 各自跑 setup,中间穿插 transport / phase 特定的 transient 事件,无法整段共享 wrapper。
 * 本文件抽出原子动作(context 构造 + reminder + workspace + tool-discovery),各 caller 自由组合。
 */

import type { ToolSet } from "ai";

import { TOOL_KEY_TO_NAMES, type ZapvolMessage, type ZapvolMessageStreamWriter } from "@zapvol/common";

import type { ISandbox } from "../infra/sandbox";
import { zapvolContextSchema, type StreamWriter, type ZapvolContext } from "./context";
import { createToolDiscovery } from "./tool-discovery";

const BASELINE_REMINDER = "Never use emojis or special symbols in the output.";

/** {@link createAgentContext} 入参 —— per-run 身份 + 构造时刻已就绪的能力。 */
export interface CreateAgentContextParams {
  taskId: string;
  userId: string;
  sandbox: ISandbox;
  /**
   * Transport writer(SSE / WS / IPC);缺省时 context 的 write* 静默 no-op。
   *
   * 接受两种形态:已适配的 `StreamWriter`(desktop IPC),或 AI SDK 的
   * `ZapvolMessageStreamWriter`(SSE / WS —— caller 同时用它 `.merge()` agent stream)。
   * 后者结构上是 `StreamWriter` 的超集,schema 只取 `.write` 那一面。
   */
  writer?: StreamWriter | ZapvolMessageStreamWriter;
  /**
   * 构造时刻已就绪的 per-tool 能力。caller 可在构造后继续 backfill(如 subagentDefs /
   * memoryService / compactionRepo 在 setup 解析完才有),所以这里是 Partial。
   */
  toolDeps?: Partial<ZapvolContext["toolDeps"]>;
  timezone?: string;
}

/**
 * 构造 `ZapvolContext` —— 三个 main-flow caller 唯一相同、又 fiddly 的一步,集中到此。
 *
 * 只封装 `zapvolContextSchema.parse` 的入参拼装;不做 reminder / workspace / tool-discovery
 * (那几步各 caller 时机不同,用同文件的独立 helper 各自接线)。
 */
export function createAgentContext(params: CreateAgentContextParams): ZapvolContext {
  return zapvolContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: params.sandbox,
    writer: params.writer,
    toolDeps: params.toolDeps ?? {},
    ...(params.timezone !== undefined ? { timezone: params.timezone } : {}),
  });
}

/**
 * 构造新 agent run 的起手消息 —— 一条 user-role `ZapvolMessage`,作为 fresh `ZapvolContext`
 * 的初始 `messages`。subagent(task 工具)与 team member 各自 spawn 时用它填第一条 prompt;
 * `id` 取 spawn 的 toolCallId,使消息可追溯到触发它的那次工具调用。
 */
export function buildKickoffMessage(params: { id: string; text: string }): ZapvolMessage {
  return {
    id: params.id,
    role: "user",
    parts: [{ type: "text", text: params.text }],
    metadata: {
      createdAt: Date.now(),
      useMicrophone: false,
    },
  };
}

/**
 * 注入 baseline reminder + caller 提供的额外 reminders。
 *
 * Reminders 是轮内的(不持久化),会在每个 step 的 prepareStep 阶段以
 * `<task_reminder>` block 形式追加到 user message 末尾。
 */
export function addBaselineReminder(context: ZapvolContext, extras?: readonly string[]): void {
  context.addReminder(BASELINE_REMINDER);
  if (extras) {
    for (const r of extras) context.addReminder(r);
  }
}

/**
 * 解析 workspace:`SANDBOX_WORKDIR` env override → `sandbox.workspace` fallback。
 *
 * 必须在 `sandbox.ensureReady()` 之后调用 —— sandbox.workspace 在 ready 之前可能未定义。
 * env override 用于本地开发指向自定义目录,生产环境通常空。
 */
export function applyContextWorkspace(context: ZapvolContext, sandbox: ISandbox): void {
  context.workspace = process.env.SANDBOX_WORKDIR?.trim() || sandbox.workspace;
}

/**
 * 在 MCP tools 可能撑爆 context window 时,构建 tool-discovery pool 并挂到 context。
 *
 * mcpTools 缺省 / 为空时本函数 no-op。判定阈值在 createToolDiscovery 内部,
 * 不够阈值时返回 null,本函数也跳过。
 */
export function attachToolDiscoveryPool(
  context: ZapvolContext,
  mcpTools: ToolSet | undefined,
  toolKeys: readonly string[],
  contextWindow: number,
): void {
  if (!mcpTools || Object.keys(mcpTools).length === 0) return;
  const coreToolNames = toolKeys.flatMap((key) => TOOL_KEY_TO_NAMES[key] ?? [key]);
  const pool = createToolDiscovery(mcpTools, coreToolNames, contextWindow);
  if (pool) context.toolDiscovery = pool;
}
