/**
 * Job processor: memory.extract
 *
 * Extracts memories from conversation and persists to memory sandbox.
 * Reconstructs sandbox + model from payload IDs.
 */

import type { Job } from "bullmq";

import type { ZapvolMessage } from "@zapvol/common";
import type { JobPayloadMap } from "@zapvol/backend";
import {
  createApiKeyService,
  createCompactionModelFactory,
  createPlaintextKeyEncryption,
  createSandbox,
  createSandboxMemoryStore,
  createTaskService,
  extractMemories,
  getMemoryWorkspace,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:memory");
const taskService = createTaskService(createTaskRepository(db), log);

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type MemoryExtractPayload = JobPayloadMap["memory.extract"];

export async function processMemoryExtract(job: Job<MemoryExtractPayload>): Promise<void> {
  const { taskId, userId, compactionModelId, compactionUseUserKey } = job.data;

  // Reconstruct dependencies
  const memorySandbox = createSandbox({ workspace: getMemoryWorkspace(userId) });
  await memorySandbox.ensureReady();
  const memoryStore = createSandboxMemoryStore(memorySandbox);

  // Load messages from DB
  const { uiMessages } = await taskService.loadTaskData(taskId);

  // Memory model credential mirrors compaction. `compactionUseUserKey` (set by the enqueuer
  // only for BYOK runs) is the signal — `userId` is always present here (it's the memory
  // workspace owner), so it can't double as the BYOK flag. BYOK → re-resolve the user's key
  // (required: a user-custom model isn't on the gateway); platform → gateway.
  const userKeys = compactionUseUserKey
    ? await createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption()).loadProviderKeys(userId)
    : undefined;

  await extractMemories({
    messages: uiMessages as ZapvolMessage[],
    memoryStore,
    createModel: createCompactionModelFactory({ userKeys }),
    compactionModelId,
    log,
  });

  log.info("memory.extracted", { taskId, userId, jobId: job.id });
}
