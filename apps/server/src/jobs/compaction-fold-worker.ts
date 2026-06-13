/**
 * Job processor: `compaction.fold` (BullMQ entry point).
 *
 * Thin shell: unpack the BullMQ Job payload, rebuild env-specific deps
 * (sandbox, repos, logger), call the shared `runCompactionJob`.
 *
 * See `.claude/design/compaction-log.md` §5.6.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@zapvol/backend";
import { createCompactionDeps, createModel, createSandbox, runCompactionJob } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
import { createTaskToolCompactionRepository } from "@/repositories/task-tool-compaction-repository";

const log = createLogger("job:compaction-fold");

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type CompactionFoldPayload = JobPayloadMap["compaction.fold"];

export async function processCompactionFold(job: Job<CompactionFoldPayload>): Promise<void> {
  const { taskId, assistantId, contextWindow, compactionModelId, compactionFallbackModelId } = job.data;

  const sandbox = createSandbox({ id: taskId });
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
    compactionJobRepo: createTaskCompactionLogRepository(db),
    toolCompactionRepo: createTaskToolCompactionRepository(db),
  });

  // DeferredFoldError escapes → BullMQ retries with backoff per
  // `compaction.fold` queue config (attempts: 5, exponential).
  await runCompactionJob({ taskId, assistantId, deps });
}
