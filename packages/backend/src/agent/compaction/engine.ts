/**
 * 压缩引擎接口 —— agent loop 与编排器只认这个接口。默认 rolling(`./v1/engine`);
 * 实验性 segmented(`./v2/engine`)经 `deps.compactionEngine` 切换。两者都:turn 起手
 * read `task_compaction`、每 step 管理 working-set、turn 末 enqueue 后台 summarize job,
 * **绝不向消息流写入压缩产物**(铁律 1)。
 *
 * 生命周期点:
 *   - **in-loop**:turn 起手 prefix(`buildTurnInput`)+ 每 step 压缩(`createStepCompactor`)。
 *   - **turn-end**:`finalizeTurn` —— enqueue summarize job(写 task_compaction)。
 *   - **summarize**:`summarize` —— 后台 job 本体(见下方接口注释)。
 */

import type { ModelMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { JobQueue } from "../../infra/job-queue";
import type { ToolCompactor } from "./tool-compactor";
import type { CompactionDeps, CompactResult, TurnInput } from "./types";
import { createEngine as createRollingEngine } from "./v1/engine";
import { createEngine as createSegmentedEngine } from "./v2/engine";
import { createEngine as createV3Engine } from "./v3/engine";

/**
 * 每轮的 step 压缩器 —— 只做 prepareStep 的压缩。per-tool 预压钩子(`createOnToolExecutionEnd`)
 * 是引擎无关的通用件,由 agent-loop 直接构造,不经过此接口。
 */
export interface StepCompactor {
  /** prepareStep:压缩本步 messages。 */
  apply(messages: ModelMessage[]): Promise<CompactResult>;
  /**
   * 可选:喂本步响应的真实 prompt tokens(`usage.inputTokens`,含缓存的全量),让下一步的压缩决策
   * 用"真实锚点 + 增量预估"而非全量预估(见 v3 `compactor-state`)。onStepEnd 调用;v1/v2 不实现
   * (它们按全量估算门控)。
   */
  observeUsage?(realInputTokens: number): void;
  /**
   * 可选:把本轮最终的校准 offset 持久化,供**下一轮 preflight**载入(跨轮"真实锚点 + user input 预估")。
   * 在 turn 收尾(terminal step)调用一次;v1/v2 不实现。失败不致命(下轮回落到较旧 offset)。
   */
  persistCalibration?(): Promise<void>;
}

/**
 * turn 末所需的编排器原语 —— 由调用方(server / desktop 编排器)注入。
 *
 * 只有 `jobQueue`(enqueue rolling summarization job)+ 折叠所需的标识。**没有 `persist`** ——
 * 压缩从结构上不可能写入 task_message(铁律 1 由类型保证,而非纪律)。
 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(summarize job 的 key + ordering 基准)。 */
  assistantId: string;
  /** 父 run 解析后的 model id(喂给 summarize job 的 payload)。 */
  modelId: string;
  /** 后台任务派发(server BullMQ / desktop inline)。用它 enqueue rolling summarization job。 */
  jobQueue: JobQueue;
}

/** 压缩引擎 —— in-loop 两点 + turn 末一点。 */
export interface CompactionEngine {
  /** turn 起手:存储的对话历史 → 本轮喂给模型的 modelMessages。 */
  buildTurnInput(messages: ZapvolMessage[]): Promise<TurnInput>;
  /**
   * 创建本轮的 step 压缩器。`toolCompactor` 是 agent-loop 构造的通用件,runner 用它
   * `findCompactedPart` 读回预压结果(与 precompact hook 共享同一实例)。
   */
  createStepCompactor(toolCompactor: ToolCompactor): StepCompactor;
  /**
   * turn 末持久化。在 `finalizeTurn`(taskService)落库之后调用。
   * 失败永不致命 —— 调用方包 `.catch`。
   */
  finalizeTurn(ctx: TurnEndContext): Promise<void>;
  /**
   * 跑 turn 末 summarize job 的本体(rolling: `runCompactionJob` / segmented:
   * `runSegmentedCompactionJob`)。BullMQ worker 从 payload 重建 deps 后调用,
   * 使 engine→summarize-body 的绑定只活在工厂里(见 `createCompactionEngine`),
   * 而不是 worker 里再写一遍 `engine === "segmented"` 分支。inline 队列的
   * `finalizeTurn` 闭包也复用它,两端共用同一派发点。
   */
  summarize(assistantId: string): Promise<void>;
}

/**
 * 构造压缩引擎。默认 rolling;`deps.compactionEngine === "segmented"` 切到 segmented 逐轮压缩引擎
 * —— 用于在 benchmark / online-gate 上对照 long-horizon 效果(两引擎共用 step runner +
 * 工具压缩 + view_turn + task_compaction 表,只差 turn 末 summarize 与 turn 起手 read)。
 *
 * 引擎种类经 composition root → config → deps 注入,**不读全局 env**(见`CompactionEngineKind` 注释:全局 env 会跨任务串引擎且不可测)。
 */
export function createCompactionEngine(deps: CompactionDeps): CompactionEngine {
  switch (deps.compactionEngine) {
    case "segmented":
      return createSegmentedEngine(deps);
    case "v3":
      return createV3Engine(deps);
    default:
      return createRollingEngine(deps);
  }
}
