/**
 * Job processor: `compaction.summarize` (BullMQ entry point).
 *
 * Thin shell: unpack the BullMQ Job payload, rebuild env-specific deps
 * (sandbox, repos), then run the rolling summarize body (`runCompactionJob`).
 * Only the turn engine enqueues `compaction.summarize` (v3 has no background
 * job — it compacts inline at the next preflight), so this always runs the
 * turn body directly; no engine branch is needed.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@zapvol/backend";
import {
  createApiKeyService,
  createCompactionDeps,
  createCompactionModelFactory,
  createPlaintextKeyEncryption,
  createSandbox,
  runCompactionJob,
} from "@zapvol/backend";

import { db } from "@/db";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
import { createTaskToolCompactionRepository } from "@/repositories/task-tool-compaction-repository";

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type CompactionSummarizePayload = JobPayloadMap["compaction.summarize"];

export async function processCompactionSummarize(job: Job<CompactionSummarizePayload>): Promise<void> {
  const { taskId, userId, useUserKey, assistantId, contextWindow, compactionModel, compactionFallbackModelId, engine } =
    job.data;

  const sandbox = createSandbox({ id: taskId });
  await sandbox.ensureReady();

  // 压缩凭证:`useUserKey` 是 BYOK 信号(与 userId 解耦)。为真时从金库重解析用户 key
  //(秘密从不进 payload),让 BYOK 压缩模型走用户 key;否则平台运行走 gateway。
  const providerKeys =
    useUserKey && userId
      ? await createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption()).loadProviderKeys(userId)
      : undefined;

  const deps = createCompactionDeps({
    taskId,
    userId,
    sandbox,
    createModel: createCompactionModelFactory({ providerKeys }),
    contextWindow,
    compactionModel,
    compactionFallbackModelId,
    compactionEngine: engine,
  });
  // Rolling repos passed straight to the job (not into createCompactionDeps).
  // The turn engine enforces an ordering chain (DeferredSummarizeError → BullMQ
  // retries with backoff per the `compaction.summarize` queue config: attempts 5,
  // exponential).
  await runCompactionJob({
    taskId,
    assistantId,
    deps,
    compactionRepo: createTaskCompactionRepository(db),
    compactionJobRepo: createTaskCompactionLogRepository(db),
    toolCompactionRepo: createTaskToolCompactionRepository(db),
  });
}
