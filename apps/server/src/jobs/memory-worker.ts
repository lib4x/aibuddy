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
  createModel,
  createSandbox,
  createSandboxMemoryStore,
  createTaskService,
  extractMemories,
  getMemoryWorkspace,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:memory");
const taskService = createTaskService(createTaskRepository(db), log);

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type MemoryExtractPayload = JobPayloadMap["memory.extract"];

export async function processMemoryExtract(job: Job<MemoryExtractPayload>): Promise<void> {
  const { taskId, userId, compactionModelId } = job.data;

  // Reconstruct dependencies
  const memorySandbox = createSandbox({ workspace: getMemoryWorkspace(userId) });
  await memorySandbox.ensureReady();
  const memoryStore = createSandboxMemoryStore(memorySandbox);

  // Load messages from DB
  const { uiMessages } = await taskService.loadTaskData(taskId);

  await extractMemories({
    messages: uiMessages as ZapvolMessage[],
    memoryStore,
    createModel: (modelId: string) => createModel(modelId),
    compactionModelId,
    log,
  });

  log.info("memory.extracted", { taskId, userId, jobId: job.id });
}
