/**
 * 压缩引擎接口 —— agent loop 与编排器只认这个接口。唯一引擎是 rolling
 * (`./v1/engine`):turn 起手 read `task_compaction`、每 step working-set 管理、
 * turn 末 enqueue 后台 fold job。**绝不向消息流写入压缩产物**(那是已移除的 v2 的死法)。
 *
 * 三个生命周期点:
 *   - **in-loop**:turn 起手 prefix(`buildTurnInput`)+ 每 step 压缩(`createStepCompactor`)。
 *   - **turn-end**:`finalizeTurn` —— enqueue rolling fold job(写 task_compaction)。
 *
 * 详见 `.claude/design/compaction-v6-rolling.md`。
 */

import type { ModelMessage } from "ai";

import type { ZapvolMessage } from "@zapvol/common";

import type { JobQueue } from "../../infra/job-queue";
import type { ToolCompactor } from "./tool-compactor";
import type { CompactionDeps, CompactResult, TurnInput } from "./types";
import { createEngine as createRollingEngine } from "./v1/engine";

/**
 * 每轮的 step 压缩器 —— 只做 prepareStep 的压缩。per-tool 预压钩子(`createOnToolCallFinish`)
 * 是引擎无关的通用件,由 agent-loop 直接构造,不经过此接口。
 */
export interface StepCompactor {
  /** prepareStep:压缩本步 messages。 */
  apply(messages: ModelMessage[]): Promise<CompactResult>;
}

/**
 * turn 末所需的编排器原语 —— 由调用方(server / desktop 编排器)注入。
 *
 * 只有 `jobQueue`(enqueue rolling fold job)+ 折叠所需的标识。**没有 `persist`** ——
 * 压缩从结构上不可能写入 task_message(铁律 1 由类型保证,而非纪律)。
 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(fold job 的 key + ordering 基准)。 */
  assistantId: string;
  /** 父 run 解析后的 model id(喂给 fold job 的 payload)。 */
  modelId: string;
  /** 后台任务派发(server BullMQ / desktop inline)。用它 enqueue rolling fold job。 */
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
}

/** 构造 rolling 压缩引擎(唯一引擎;v2 已移除)。 */
export function createCompactionEngine(deps: CompactionDeps): CompactionEngine {
  return createRollingEngine(deps);
}
