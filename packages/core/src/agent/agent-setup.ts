/**
 * Agent setup —— RuntimeContext baseline 的小颗粒 helper。
 *
 * task-orchestrator、agent-handler、chat-execution-service 三个 main-flow caller
 * 各自跑 setup,中间穿插 transport / phase 特定的 transient 事件,无法整段共享 wrapper。
 * 本文件抽出原子动作(context 构造 + reminder + workspace + tool-discovery),各 caller 自由组合。
 */

import type { ToolSet, UIMessageStreamWriter } from "ai";

import { TOOL_KEY_TO_NAMES, type AppMessage } from "@aibuddy/common";
import type { ProviderKey, UsageSource } from "@aibuddy/ai";
import type { ISandbox } from "@aibuddy/sandbox";
import type { Scenario } from "@aibuddy/tool";
import { createToolDiscovery, pickDeferredMcpTools } from "@aibuddy/tool";

import { runtimeContextSchema, type RuntimeContext, type StreamWriter } from "./context";
import { resolveDeferralStrategy } from "./tool-defer";

// const BASELINE_REMINDER = "Never use emojis or special symbols in the output.";
const BASELINE_REMINDER = "";

/** {@link createRuntimeContext} 入参 —— per-run 身份 + 构造时刻已就绪的能力。 */
export interface RuntimeContextParams {
  taskId: string;
  userId: string;
  sandbox: ISandbox;
  /**
   * Transport writer(SSE / WS / IPC);缺省时 context 的 write* 静默 no-op。
   *
   * backend 只认自己的 transport-agnostic `StreamWriter` 端口,不接受外部 AI SDK 类型。
   * SSE / WS / IPC 三个 caller 手里是 AI SDK 的 `UIMessageStreamWriter`(SSE/WS 还要用它
   * `.merge()` agent stream),传入前用 {@link toStreamWriter} 适配到 `StreamWriter`。
   */
  writer?: StreamWriter;
  timezone?: string;
  /** The run's scenario (e.g. an enrich run's companyId). Set by spawn paths; tools read its bindings as default. */
  scenario?: Scenario;
  /** Product surface for model-usage metering (task/chat/team/subagent). Set by the entry path. */
  usageSource?: UsageSource;
}

/**
 * 把 AI SDK 的 `UIMessageStreamWriter` 适配成 backend 的 transport-agnostic `StreamWriter` 端口。
 *
 * SSE / WS / IPC 三个 transport 的 caller 都持有一个 `UIMessageStreamWriter`(SSE/WS 还要用它
 * `.merge()` agent stream);交给 {@link createRuntimeContext} 前经此收窄到 `.write` 那一面。
 * 这样 backend 参数面只依赖自身端口,不泄漏 AI SDK 类型。
 */
export function toStreamWriter(writer: UIMessageStreamWriter): StreamWriter {
  return {
    write(event) {
      writer.write(event);
    },
  };
}

/**
 * 构造 `RuntimeContext` —— 三个 main-flow caller 唯一相同、又 fiddly 的一步,集中到此。
 *
 * 只封装 `runtimeContextSchema.parse` 的入参拼装;不做 reminder / workspace / tool-discovery
 * (那几步各 caller 时机不同,用同文件的独立 helper 各自接线)。
 */
export function createRuntimeContext(params: RuntimeContextParams): RuntimeContext {
  return runtimeContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: params.sandbox,
    writer: params.writer,
    ...(params.timezone !== undefined ? { timezone: params.timezone } : {}),
    ...(params.scenario !== undefined ? { scenario: params.scenario } : {}),
    ...(params.usageSource !== undefined ? { usageSource: params.usageSource } : {}),
  });
}

/**
 * 取 sandbox 的 workspace 目录:`SANDBOX_WORKDIR` env override → `sandbox.workspace` fallback。
 *
 * 必须在 `sandbox.ensureReady()` 之后调用 —— sandbox.workspace 在 ready 之前可能未定义。
 * env override 用于本地开发指向自定义目录,生产环境通常空。调用方自行赋给 `context.workspace`。
 */
export function getSandboxWorkspace(sandbox: ISandbox): string {
  return process.env.SANDBOX_WORKDIR?.trim() || sandbox.workspace;
}

/**
 * 构造新 agent run 的起手消息 —— 一条 user-role `AppMessage`,作为 fresh `RuntimeContext`
 * 的初始 `messages`。subagent(task 工具)与 team member 各自 spawn 时用它填第一条 prompt;
 * `id` 取 spawn 的 toolCallId,使消息可追溯到触发它的那次工具调用。
 */
export function buildKickoffMessage(params: { id: string; text: string }): AppMessage {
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
 * Assemble a delegation brief for a spawned agent (subagent via `task`, or team member
 * via `team_create` / `team_replan`).
 *
 * The spawn boundary severs conversation history, so the brief is the ONLY language signal
 * the child has — and team-execution further wraps the brief in English scaffolding
 * (`[Run Activation] …`, wake nudges), muddying the "sentence language of your brief" rule.
 * When the delegator pins `outputLanguage`, append an explicit delivery-language directive so
 * the child's "switch only if the brief asks" clause (base-instructions) fires. This decouples
 * the brief's own language (maybe precise English) from the deliverable language (the user's).
 * No pin → the brief is verbatim and the child falls back to the brief's sentence language.
 */
export function buildDelegationBrief(prompt: string, outputLanguage: string | undefined): string {
  if (!outputLanguage) return prompt;
  return `${prompt}\n\n---\nDeliverable language: write all user-facing deliverables (files) and your final \`complete\` summary in ${outputLanguage}. This overrides the brief's own language.`;
}

/**
 * 注入 baseline reminder + caller 提供的额外 reminders。
 *
 * Reminders 是轮内的(不持久化),会在每个 step 的 prepareStep 阶段以 `<task_reminder>` block 形式
 * 作为独立 user message 追加到末尾。baseline("no emojis")**刻意**每步重申:静态规则虽已在 system
 * prompt 声明,但长上下文里模型会淡化,末位重申显著提升遵循度。副作用是模型偶尔把该控制块原样复述
 * 到回复开头 —— 这一层在**输出侧**清理(见 stripTaskReminders),不牺牲遵循度。
 */
export function addSetupReminders(context: RuntimeContext, extras?: readonly string[]): void {
  context.setReminder("baseline", BASELINE_REMINDER);
  if (extras) {
    extras.forEach((r, i) => context.setReminder(`setup:${i}`, r));
  }
}

/**
 * 当连接的 MCP 工具数超过阈值时,按 provider 能力选择延迟加载策略并挂到 context。
 *
 * "要不要延迟"(阈值判定,`pickDeferredMcpTools`)provider-无关、单一来源;"怎么延迟"按模型分叉:
 *  - 有 native tool-search 的 provider(Anthropic 非 Haiku)→ 记 `context.nativeDeferral`,
 *    实际标记 + 注入搜索工具由 `buildAgentInputs` 完成(tools 数组恒定,不 churn 缓存);
 *  - 其余(OpenAI Chat / Gemini / DeepSeek / xAI …)→ 可移植兜底:挂 activeTools 的 discovery pool。
 *
 * mcpTools 缺省 / 为空、或不够延迟阈值时本函数 no-op。两条路径互斥(要么 nativeDeferral,要么 toolDiscovery)。
 */
export function tryAttachToolDiscovery(
  context: RuntimeContext,
  mcpTools: ToolSet | undefined,
  toolKeys: readonly string[],
  mcpServerNames: string[],
  modelId: string,
  providerKey?: ProviderKey,
): void {
  if (!mcpTools || Object.keys(mcpTools).length === 0) return;
  const deferredNames = pickDeferredMcpTools(mcpTools, mcpServerNames);
  if (deferredNames.size === 0) return;

  const strategy = resolveDeferralStrategy(modelId, providerKey);
  if (strategy !== "activeTools") {
    context.nativeDeferral = { strategy, deferredNames };
    return;
  }

  const coreToolNames = toolKeys.flatMap((key) => TOOL_KEY_TO_NAMES[key] ?? [key]);
  const pool = createToolDiscovery(mcpTools, coreToolNames, mcpServerNames);
  if (pool) context.toolDiscovery = pool;
}
