/**
 * Job processor: memory.extract
 *
 * Extracts memories from conversation and persists to memory sandbox.
 * Reconstructs sandbox + model from payload IDs.
 */

import type { Job } from "bullmq";

import type { ZapvolMessage } from "@zapvol/common";
import { createModel, createTaskService, extractMemories, getMemoryWorkspace, NodeSandbox } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:memory");
const taskService = createTaskService(createTaskRepository(db), log);

export interface MemoryExtractPayload {
  taskId: string;
  userId: string;
  assistantMessageId: string;
  compactionModelId: string;
}

export async function processMemoryExtract(job: Job<MemoryExtractPayload>): Promise<void> {
  const { taskId, userId, compactionModelId } = job.data;

  // Reconstruct dependencies
  const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
  await memorySandbox.ensureReady();

  // Load messages from DB
  const { uiMessages } = await taskService.loadTaskData(taskId);

  await extractMemories({
    messages: uiMessages as ZapvolMessage[],
    memorySandbox,
    createModel: (modelId: string) => createModel(modelId),
    compactionModelId,
    log,
  });

  log.info("memory.extracted", { taskId, userId, jobId: job.id });
}
