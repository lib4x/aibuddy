/**
 * Job processor: compaction.summary
 *
 * Generates a round summary (compaction) for the latest assistant message.
 * Reconstructs CompactionDeps from payload IDs since closures can't be serialized.
 */

import type { Job } from "bullmq";

import type { ZapvolMessage } from "@zapvol/common";
import { createCompactionDeps, createModel, createTaskService, NodeSandbox } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:compaction");
const taskRepo = createTaskRepository(db);
const taskService = createTaskService(taskRepo, log);

export interface CompactionSummaryPayload {
  taskId: string;
  userId: string;
  assistantMessageId: string;
  modelId: string;
  contextWindow: number;
  compactionModelId: string;
}

export async function processCompactionSummary(job: Job<CompactionSummaryPayload>): Promise<void> {
  const { taskId, contextWindow, compactionModelId } = job.data;

  // Reconstruct dependencies from IDs
  const sandbox = new NodeSandbox(taskId);
  await sandbox.ensureReady();

  const compactionDeps = createCompactionDeps({
    taskId,
    sandbox,
    createModel: (modelId: string) => createModel(modelId),
    contextWindow,
    compactionModelId,
    logger: log,
  });

  // Load messages from DB — find the specific assistant message by ID
  // (a new round may have started between enqueue and processing)
  const { uiMessages } = await taskService.loadTaskData(taskId);
  const messages = uiMessages as ZapvolMessage[];
  const assistantMessage = messages.find((m) => m.id === job.data.assistantMessageId);

  if (!assistantMessage || assistantMessage.role !== "assistant") {
    log.warn("compaction.no_assistant_message", { taskId, assistantMessageId: job.data.assistantMessageId });
    return;
  }

  await taskService.generateCompactionSummary(taskId, messages, assistantMessage, compactionDeps);
  log.info("compaction.completed", { taskId, jobId: job.id });
}
