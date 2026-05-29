/**
 * Job processor: compaction.summary
 *
 * Generates a round summary (compaction) for the latest assistant message.
 * Reconstructs CompactionDeps from payload IDs since closures can't be serialized.
 */

import type { Job } from "bullmq";

import type { ZapvolMessage } from "@zapvol/common";
import {
  createCompactionAuditService,
  createCompactionDeps,
  createModel,
  createTaskService,
  NodeSandbox,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createCompactionApplicationRepository } from "@/repositories/compaction-application-repository";
import { createCompactionProductionRepository } from "@/repositories/compaction-production-repository";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("job:compaction");
const taskRepo = createTaskRepository(db);
const taskService = createTaskService(taskRepo, log);
// Audit service for background round-summary production events.
// Module-level singleton — worker.ts shutdown handler must call closeCompactionWorkerAudit()
// to flush in-memory batch buffer before process exit.
const compactionAuditService = createCompactionAuditService({
  productionRepo: createCompactionProductionRepository(db),
  applicationRepo: createCompactionApplicationRepository(db),
  logger: log,
});

/** Flush worker-side audit buffer. Called by worker.ts SIGTERM handler. */
export async function closeCompactionWorkerAudit(): Promise<void> {
  await compactionAuditService.close();
}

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
    auditService: compactionAuditService,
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
