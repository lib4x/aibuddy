/**
 * Job processor: memory.extraction
 *
 * Extracts memories from conversation and persists to memory sandbox.
 * Reconstructs sandbox + model from payload IDs.
 */

import type { Job } from "bullmq";

import type { AppMessage } from "@aibuddy/common";
import type { JobPayloadMap } from "@aibuddy/core";
import {
  createApiKeyService,
  createPlaintextKeyEncryption,
  createTaskService,
} from "@aibuddy/core";
import { createCompactionModelFactory } from "@aibuddy/ai";
import { createUserMemoryService, extractMemories } from "@aibuddy/memory";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:memory");
const taskService = createTaskService(createTaskRepository(db));

/** Derived from the single source of truth in `@aibuddy/core`'s `JobPayloadMap`. */
export type MemoryExtractionPayload = JobPayloadMap["memory.extraction"];

export async function extractMemory(job: Job<MemoryExtractionPayload>): Promise<void> {
  const { taskId, userId, compactionModelId, compactionUseUserKey } = job.data;

  // Reconstruct dependencies — background job has no task sandbox; the memory service
  // opens the user's persistent (fs-backed) store internally.
  const memoryService = createUserMemoryService({ userId, log });

  // Load messages from DB
  const { uiMessages } = await taskService.loadTaskData(taskId);

  // Memory model credential mirrors compaction. `compactionUseUserKey` (set by the enqueuer
  // only for BYOK runs) is the signal — `userId` is always present here (it's the memory
  // workspace owner), so it can't double as the BYOK flag. BYOK → re-resolve the user's key
  // (required: a user-custom model isn't on the gateway); platform → gateway.
  const providerKeys = compactionUseUserKey
    ? await createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption()).loadProviderKeys(userId)
    : undefined;

  await extractMemories({
    messages: uiMessages as AppMessage[],
    memoryService,
    createModel: createCompactionModelFactory({ providerKeys }),
    compactionModelId,
    log,
  });

  log.info("memory.extracted", { taskId, userId, jobId: job.id });
}
