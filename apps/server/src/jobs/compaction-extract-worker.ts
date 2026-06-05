/**
 * Job processor: `compaction.extract` (BullMQ entry point).
 *
 * Thin shell: unpack the BullMQ Job payload, rebuild env-specific deps
 * (sandbox, repos, logger), call the shared `runCompactionExtraction`.
 *
 * See `.claude/design/compaction-decision-log.md` §5.6.
 */

import type { Job } from "bullmq";

import {
  createCompactionDeps,
  createModel,
  NodeSandbox,
  runCompactionExtraction,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
import { createTaskToolCompactionRepository } from "@/repositories/task-tool-compaction-repository";

const log = createLogger("job:compaction-extract");

export interface CompactionExtractPayload {
  taskId: string;
  assistantId: string;
  /** Model id used for the parent run — passed through so extraction uses the same `createModel` setup. */
  modelId: string;
  contextWindow: number;
  compactionModelId: string;
  compactionFallbackModelId?: string;
}

export async function processCompactionExtract(job: Job<CompactionExtractPayload>): Promise<void> {
  const { taskId, assistantId, contextWindow, compactionModelId, compactionFallbackModelId } = job.data;

  const sandbox = new NodeSandbox(taskId);
  await sandbox.ensureReady();

  const deps = createCompactionDeps({
    taskId,
    sandbox,
    createModel: (modelId) => createModel(modelId),
    contextWindow,
    compactionModelId,
    compactionFallbackModelId,
    logger: log,
    compactionRepo: createTaskCompactionRepository(db),
    extractionJobRepo: createTaskCompactionLogRepository(db),
    compactionAuditRepo: createTaskToolCompactionRepository(db),
  });

  // DeferredExtractionError escapes → BullMQ retries with backoff per
  // `compaction.extract` queue config (attempts: 5, exponential).
  await runCompactionExtraction({ taskId, assistantId, deps });
}
