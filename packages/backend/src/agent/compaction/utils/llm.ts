/** LLM 调用策略：[primary, fallback] model retry */

import { type LanguageModelUsage, type ModelMessage } from "ai";
import type { ZodType } from "zod";

import type { FallbackTier } from "@zapvol/common";

import { aiGenerateStructured } from "../../ai";
import type { CompactionDeps } from "../types";

/**
 * Which model tier this helper can surface. Subset of `FallbackTier` in
 * `@zapvol/common` — no "heuristic" here; the heuristic tier is applied outside
 * this helper (the summarization's heuristic floor in `turn/summarize.ts`).
 */
export type LlmTier = Exclude<FallbackTier, "heuristic">;

/**
 * 用 `[primary, fallback]` 顺序的模型尝试结构化 LLM 调用。
 *
 * 流程（每个候选 model 依次）：
 *   1. 调 `aiGenerateStructured`
 *   2. `output == null` 静默跳过（视为该模型未产出）
 *   3. `validate?(output) === false` → log warn 失败事件（reason=validation_failed），跳过
 *   4. 异常 → log warn 失败事件（reason=exception），跳过
 *   5. 全部命中后返回 null
 *
 * 全部成功一次：log info 成功事件（如有），返回 `{ output, usage }`。
 *
 * 集中此 helper 后改 retry 行为（加超时 / 加第三模型 / 改日志结构）只动一处。
 *
 * @param deps             压缩依赖（提供 createModel + compactionModelId / fallback + logger）
 * @param args
 * @param args.logModule   `logger.child({ module })` 的标识
 * @param args.failureEvent 失败时的 log.warn 事件名（reason 字段区分 validation_failed / exception）
 * @param args.successEvent 成功时的 log.info 事件名；省略 → 不记 success（caller 自行汇总日志）
 * @param args.validate    可选 output 后置校验；返回 false 视同"模型输出不合规"
 */
export async function tryStructuredWithFallback<T>(
  deps: CompactionDeps,
  args: {
    system: string;
    prompt: string | ModelMessage[];
    schema: ZodType<T>;
    logModule: string;
    failureEvent: string;
    successEvent?: string;
    validate?: (output: T) => boolean;
  },
): Promise<{ output: T; usage: LanguageModelUsage; tier: LlmTier } | null> {
  const log = deps.logger.child({ module: args.logModule });
  const models: { modelId: string; tier: LlmTier }[] = [];
  models.push({ modelId: deps.compactionModel.id, tier: "primary" });
  if (deps.compactionFallbackModelId) models.push({ modelId: deps.compactionFallbackModelId, tier: "fallback" });

  for (const { modelId, tier } of models) {
    try {
      const { output, usage } = await aiGenerateStructured({
        model: deps.createModel(modelId),
        system: args.system,
        prompt: args.prompt,
        schema: args.schema,
      });
      if (!output) continue; // null output: 静默跳过（与历史 `if (!output) continue` 行为一致）
      if (args.validate && !args.validate(output)) {
        log.warn(args.failureEvent, { taskId: deps.taskId, modelId, tier, reason: "validation_failed" });
        continue;
      }
      if (args.successEvent) {
        log.info(args.successEvent, {
          taskId: deps.taskId,
          modelId,
          tier,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        });
      }
      return { output, usage, tier };
    } catch (error) {
      log.warn(args.failureEvent, { taskId: deps.taskId, modelId, tier, reason: "exception", error });
    }
  }
  return null;
}
