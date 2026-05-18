/**
 * streamAgentRound —— startAgentRound 的 stream wrapper。
 *
 * 做的:构造 ZapvolContext → 注 reminders → 跑 onContextReady → 必要时建
 * tool-discovery pool → 发 setup-phase transient state → startAgentRound → 把 agent
 * stream merge 进 caller 的 writer。
 *
 * 不做的(caller 自理):agent config / subagent / MCP / memory / sandbox 的解析与连接、
 * placeholder / finalize / 持久化、配额校验。这些步骤之间常需穿插 transient 事件,
 * 留给 caller 控制更顺。
 */

import type { ToolSet, UIMessageStreamWriter } from "ai";

import { AgentStateKey, DataPartEvent, type ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import { addBaselineReminder, applyContextWorkspace, attachToolDiscoveryPool } from "./agent-setup";
import { toUIMessageStream } from "./agent-ui-stream";
import type { MessageCompaction } from "./compaction";
import { zapvolContextSchema, type ZapvolContext } from "./context";
import { startAgentRound } from "./start-agent-round";
import type { AgentExecutionConfig, AgentRuntimeDeps, CompactionCheckpoint, StepUsageData } from "./types";

export interface StreamAgentRoundParams {
  // ── Identity ──
  taskId: string;
  userId: string;
  assistantMessageId: string;

  // ── 解析后的 agent config(通常是 agentConfigService.buildAgentConfig 的返回值)──
  config: AgentExecutionConfig;

  // ── Host 注入的 runtime ──
  runtime: AgentRuntimeDeps;

  // ── Per-turn 输入 ──
  messages: ZapvolMessage[];
  mcpTools?: ToolSet;
  extraInstructions?: string;
  /** 轮内 reminders,用来把唤醒原因(team event、cron 等)带进 LLM context;不持久化。 */
  extraReminders?: string[];
  memory?: string;
  compactionMap?: Map<string, MessageCompaction>;
  checkpoint?: CompactionCheckpoint;

  // ── Stream 接线 ──
  /** 同一个 writer 会被复用为 ZapvolContext.writer,prepareStep / tools 的 transient 事件走同一通道。 */
  writer: UIMessageStreamWriter<ZapvolMessage>;
  abortSignal: AbortSignal;
  logger: Logger;
  createdAt: number;

  /**
   * 挂 caller 自己的接线:team-wiring(需 PG)、abort 引用存档、进度事件、title 调度等。
   * 在 baseline 注入完、tool-discovery 与 startAgentRound 之前触发。可同步可异步。
   */
  onContextReady?: (context: ZapvolContext) => void | Promise<void>;
}

export interface StreamAgentRoundResult {
  context: ZapvolContext;
  stepUsages: StepUsageData[];
  /** 在 stream 完全 drain 后调用 —— 见 AgentRoundResult.captureCheckpoint。 */
  captureCheckpoint: () => CompactionCheckpoint;
}

export async function streamAgentRound(params: StreamAgentRoundParams): Promise<StreamAgentRoundResult> {
  const { config, runtime } = params;

  const context = zapvolContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: runtime.sandbox,
    toolDeps: {
      memorySandbox: runtime.memorySandbox,
      browserBridge: runtime.browserBridge,
      kanbanService: runtime.kanbanService,
      waitAndResume: runtime.waitAndResume,
      subagentDefs: runtime.subagentDefs,
    },
    timezone: runtime.timezone,
    writer: params.writer,
  });

  addBaselineReminder(context, params.extraReminders);
  // sandbox.workspace 仅在 sandbox.ensureReady() 之后有意义 —— caller 必须先 await。
  applyContextWorkspace(context, runtime.sandbox);

  if (params.onContextReady) {
    await params.onContextReady(context);
  }

  attachToolDiscoveryPool(context, params.mcpTools, config.toolKeys, config.contextWindow);

  // setup-phase transient:覆盖 skill 注入 + compaction prepare + ToolLoopAgent 构造这段时间。
  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

  const runResult = await startAgentRound({
    context,
    config,
    messages: params.messages,
    mcpTools: params.mcpTools,
    extraInstructions: params.extraInstructions,
    memory: params.memory,
    compactionMap: params.compactionMap,
    checkpoint: params.checkpoint,
    logger: params.logger,
    abortSignal: params.abortSignal,
  });

  // ToolLoopAgent 构造完毕,agent.stream() 已被调用,正在等 LLM 首字节。
  context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

  params.writer.merge(
    toUIMessageStream(runResult.agentStream, {
      context,
      modelId: config.modelId,
      assistantMessageId: params.assistantMessageId,
      createdAt: params.createdAt,
      messages: params.messages,
    }),
  );

  return {
    context,
    stepUsages: runResult.stepUsages,
    captureCheckpoint: runResult.captureCheckpoint,
  };
}
