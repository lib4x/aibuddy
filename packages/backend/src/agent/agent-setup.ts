/**
 * Agent setup —— ZapvolContext baseline 的小颗粒 helper。
 *
 * streamAgentRound、task-orchestrator、agent-handler 三个 caller 各自跑 setup,
 * 中间穿插 transport / phase 特定的 transient 事件,无法整段共享 wrapper。
 * 本文件抽出 3 个原子动作,各 caller 自由组合。
 */

import type { ToolSet } from "ai";

import { TOOL_KEY_TO_NAMES } from "@zapvol/common";

import type { ISandbox } from "../infra/sandbox";
import type { ZapvolContext } from "./context";
import { createToolDiscovery } from "./tool-discovery";

const BASELINE_REMINDER = "Never use emojis or special symbols in the output.";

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
