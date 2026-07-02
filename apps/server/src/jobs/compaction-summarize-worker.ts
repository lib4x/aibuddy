/**
 * Job processor: `compaction.summarize` (BullMQ entry point).
 *
 * Thin shell: unpack the BullMQ Job payload, rebuild env-specific deps
 * (sandbox, repos, logger), then let `createCompactionEngine` dispatch the
 * matching summarize body via `summarize` — no engine branch here.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@zapvol/backend";
import {
  createApiKeyService,
  createCompactionDeps,
  createCompactionEngine,
  createCompactionModelFactory,
  createPlaintextKeyEncryption,
  createSandbox,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
import { createTaskToolCompactionRepository } from "@/repositories/task-tool-compaction-repository";
import { createTaskCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";

const log = createLogger("job:compaction-summarize");

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type CompactionSummarizePayload = JobPayloadMap["compaction.summarize"];

export async function processCompactionSummarize(job: Job<CompactionSummarizePayload>): Promise<void> {
  const { taskId, userId, assistantId, contextWindow, compactionModel, compactionFallbackModelId, engine } = job.data;

  const sandbox = createSandbox({ id: taskId });
  await sandbox.ensureReady();

  // Compaction credential: `userId` is present only for BYOK runs (the enqueue stamps it
  // only then) — re-resolve the user's keys here (the secret never crosses the payload) so
  // the BYOK compaction model routes through the user's key. Platform runs → gateway.
  const userKeys = userId
    ? await createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption()).loadProviderKeys(userId)
    : undefined;

  const deps = createCompactionDeps({
    taskId,
    userId,
    sandbox,
    createModel: createCompactionModelFactory({ userKeys }),
    contextWindow,
    compactionModel,
    compactionFallbackModelId,
    compactionEngine: engine,
    logger: log,
    compactionRepo: createTaskCompactionRepository(db),
    compactionJobRepo: createTaskCompactionLogRepository(db),
    toolCompactionRepo: createTaskToolCompactionRepository(db),
    snapshotRepo: createTaskCompactionSnapshotRepository(db),
  });

  // Run the summarization for the engine the turn was produced under. The engine→summarize-body
  // binding lives only in `createCompactionEngine` (deps.compactionEngine = engine,
  // set above) — no parallel `engine === "segmented"` branch here. rolling enforces an
  // ordering chain (DeferredSummarizeError → BullMQ retries with backoff per the
  // `compaction.summarize` queue config: attempts 5, exponential); segmented is independent.
  await createCompactionEngine(deps).summarize(assistantId);
}
