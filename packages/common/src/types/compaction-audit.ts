/**
 * Compaction audit 类型 —— compaction_production + compaction_application 两表对应。
 *
 * 设计哲学(详见 marketing doc § 整体执行模型 + walkthrough doc §11):
 *
 *   生产 (Production): 创建压缩物的事件
 *     - C2 Ct LLM 单 tool 压缩 (onToolCallFinish)
 *     - C1 资源去重生成 SUPERSEDED 占位 (onToolCallFinish)
 *     - D1 占位生成 (stepCompactor Phase 5)
 *     - Cr RoundSummary 后台生成 (generateRoundSummary)
 *
 *   应用 (Application): 把压缩物套用到 prefix / messages 的事件
 *     - prepareRoundMessages Phase 1/2 + Path A 套用 lastRoundToolMap
 *     - stepCompactor Phase 4 激活 RoundReplacement
 *     - stepCompactor Phase 5 应用 D1 占位(同时也是生产)
 *
 *   一个 production 可被 N 次 application(C2 压缩物在后续每个 step 的 Phase R replay 中被应用)。
 *   Phase R replay 不单独记 application —— 它是"延续上次决策",非新动作。
 */

import { z } from "zod";

// ============================================================================
// Production (压缩物生产事件)
// ============================================================================

export const COMPACTION_PRODUCTION_TYPES = [
  /** onToolCallFinish 调 LLM 压缩单 tool (C2 阶梯) */
  "ct_llm_precompact",
  /** onToolCallFinish 资源去重生成 SUPERSEDED 占位 (C1 阶梯) */
  "cd_dedup_supersede",
  /** stepCompactor Phase 5 生成 [TOOL OUTPUT DROPPED] 占位 (D1 阶梯) */
  "d1_drop_placeholder",
  /** generateRoundSummary 后台 LLM 生成 RoundSummary (Cr 阶梯) */
  "cr_round_summary",
] as const;
export type CompactionProductionType = (typeof COMPACTION_PRODUCTION_TYPES)[number];

export const COMPACTION_PRODUCTION_TRIGGERS = ["onToolCallFinish", "stepCompactor", "generateRoundSummary"] as const;
export type CompactionProductionTrigger = (typeof COMPACTION_PRODUCTION_TRIGGERS)[number];

/**
 * Raw 数据引用 —— audit 表不复制 raw(可能 50K+),只记引用。
 * Admin diff 接口按 ref 实时读取沙箱 / DB 消息。
 */
export const rawDataRefSchema = z.discriminatedUnion("type", [
  /** 沙箱文件 {toolCallId}.json 或 {taskId}.md */
  z.object({ type: z.literal("sandbox"), path: z.string() }),
  /** DB task_message 内的 part(整 round Cr 场景) */
  z.object({ type: z.literal("message"), messageId: z.string(), partIdx: z.number().optional() }),
  /** Raw 不可用(沙箱已清 / 没存),仅留 preview(可选) */
  z.object({ type: z.literal("inline"), preview: z.string().optional() }),
]);
export type RawDataRef = z.infer<typeof rawDataRefSchema>;

export const compactionProductionInputSchema = z.object({
  taskId: z.string(),
  /** 该压缩物源于哪轮(round-scoped 才有,如 Cr) */
  assistantId: z.string().nullable().optional(),

  productionType: z.enum(COMPACTION_PRODUCTION_TYPES),
  triggeredBy: z.enum(COMPACTION_PRODUCTION_TRIGGERS),

  /** Raw 数据引用(可空 —— 某些产物没有原始数据,如 cr_round_summary 的 raw 是整 round) */
  rawDataRef: rawDataRefSchema.nullable().optional(),
  rawSizeBytes: z.number().nullable().optional(),
  /** 内联压缩后内容(通常 < 5K,大对象走 sandbox offload 而非 inline) */
  compactedData: z.unknown().nullable().optional(),
  compactedSizeBytes: z.number().nullable().optional(),

  toolCallId: z.string().nullable().optional(),
  toolName: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type CompactionProductionInput = z.infer<typeof compactionProductionInputSchema>;

export interface CompactionProduction extends Omit<CompactionProductionInput, "metadata"> {
  id: string;
  /** raw - compacted,SQL 时算,不存 generated column */
  reduction: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: number;
}

// ============================================================================
// Application (压缩物应用事件)
// ============================================================================

export const COMPACTION_APPLICATION_TYPES = [
  /** prepareRoundMessages Phase 1: 转 summary(Cr 应用,setup phase) */
  "setup_cr",
  /** prepareRoundMessages Phase 2: 转 dropped(D 应用,setup phase) */
  "setup_dropped",
  /** prepareRoundMessages 套用 lastRoundToolMap 到 prefix(Path A) */
  "setup_path_a_ct",
  /** stepCompactor Phase 4 新激活 RoundReplacement(Cr 应用,step-time) */
  "step_cr_activate",
  /** stepCompactor Phase 5 应用 D1 占位(D1 应用,同时关联 d1_drop_placeholder production) */
  "step_d1_apply",
] as const;
export type CompactionApplicationType = (typeof COMPACTION_APPLICATION_TYPES)[number];

export const COMPACTION_APPLICATION_TRIGGERS = ["prepareRoundMessages", "stepCompactor"] as const;
export type CompactionApplicationTrigger = (typeof COMPACTION_APPLICATION_TRIGGERS)[number];

/** 哪个 phase 触发(setup phase / stepCompactor Phase 4/4.5/5) */
export const COMPACTION_APPLICATION_PHASES = [
  /** prepareRoundMessages setup phase */
  "setup",
  /** stepCompactor Phase 4 Cr (C3 主释放) */
  "phase_4_cr",
  /** stepCompactor Phase 4.5 Cr (C4 K_RECENT 降级) */
  "phase_4_5_k_recent",
  /** stepCompactor Phase 5 D1 drop */
  "phase_5_d1",
] as const;
export type CompactionApplicationPhase = (typeof COMPACTION_APPLICATION_PHASES)[number];

export const compactionApplicationInputSchema = z.object({
  taskId: z.string(),
  assistantId: z.string().nullable().optional(),

  applicationType: z.enum(COMPACTION_APPLICATION_TYPES),
  triggeredBy: z.enum(COMPACTION_APPLICATION_TRIGGERS),

  /** 哪个 step(stepCompactor 内部 stepIndex);setup phase 为 null */
  stepIndex: z.number().nullable().optional(),
  phase: z.enum(COMPACTION_APPLICATION_PHASES).nullable().optional(),
  /** 同一 step 内顺序(0-based);setup phase 为 null */
  seqInStep: z.number().nullable().optional(),

  /** 指向所应用的压缩物(production_id FK,可空 —— setup_dropped 不指向单个 production) */
  productionId: z.string().nullable().optional(),

  tokensBefore: z.number().nullable().optional(),
  tokensAfter: z.number().nullable().optional(),

  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type CompactionApplicationInput = z.infer<typeof compactionApplicationInputSchema>;

export interface CompactionApplication extends Omit<CompactionApplicationInput, "metadata"> {
  id: string;
  reduction: number | null;
  metadata: Record<string, unknown> | null;
  appliedAt: number;
}
