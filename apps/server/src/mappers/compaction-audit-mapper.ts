import type {
  CompactionApplication,
  CompactionApplicationPhase,
  CompactionApplicationTrigger,
  CompactionApplicationType,
  CompactionProduction,
  CompactionProductionTrigger,
  CompactionProductionType,
  RawDataRef,
} from "@zapvol/common";

import type { compactionApplication, compactionProduction } from "@/db/schemas";

type CompactionProductionRow = typeof compactionProduction.$inferSelect;
type CompactionApplicationRow = typeof compactionApplication.$inferSelect;

// ============================================================================
// Production: DB row ↔ API
// ============================================================================

export function toCompactionProduction(row: CompactionProductionRow): CompactionProduction {
  const rawSize = row.rawSizeBytes;
  const compactedSize = row.compactedSizeBytes;
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    productionType: row.productionType as CompactionProductionType,
    triggeredBy: row.triggeredBy as CompactionProductionTrigger,
    rawDataRef: (row.rawDataRef as RawDataRef | null) ?? null,
    rawSizeBytes: rawSize,
    compactedData: row.compactedData ?? null,
    compactedSizeBytes: compactedSize,
    reduction: rawSize != null && compactedSize != null ? rawSize - compactedSize : null,
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    createdAt: row.createdAt.getTime(),
  };
}

// ============================================================================
// Application: DB row ↔ API
// ============================================================================

export function toCompactionApplication(row: CompactionApplicationRow): CompactionApplication {
  const tokensBefore = row.tokensBefore;
  const tokensAfter = row.tokensAfter;
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    applicationType: row.applicationType as CompactionApplicationType,
    triggeredBy: row.triggeredBy as CompactionApplicationTrigger,
    stepIndex: row.stepIndex,
    phase: (row.phase as CompactionApplicationPhase | null) ?? null,
    seqInStep: row.seqInStep,
    productionId: row.productionId,
    tokensBefore,
    tokensAfter,
    reduction: tokensBefore != null && tokensAfter != null ? tokensBefore - tokensAfter : null,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    appliedAt: row.appliedAt.getTime(),
  };
}
