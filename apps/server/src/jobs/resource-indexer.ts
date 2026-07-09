/**
 * Job processor: resource.index
 *
 * Extracts search results (people/companies) from agent messages
 * and persists to resource tables.
 */

import type { Job } from "bullmq";

import type { AppMessage } from "@zapvol/common";
import type { JobPayloadMap } from "@zapvol/backend";
import { createTaskService } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { indexSearchResources } from "@/services/resource-extractor";

const log = createLogger("job:resource");
const taskService = createTaskService(createTaskRepository(db));
const resourceRepo = createResourceRepository(db);

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type ResourceIndexPayload = JobPayloadMap["resource.index"];

export async function processResourceIndex(job: Job<ResourceIndexPayload>): Promise<void> {
  const { taskId, userId, assistantMessageId } = job.data;

  // Load messages from DB and index only the turn's assistant message —
  // earlier turns were indexed at their own turn-end.
  const { uiMessages } = await taskService.loadTaskData(taskId);
  const message = (uiMessages as AppMessage[]).find((m) => m.id === assistantMessageId);
  if (!message) {
    log.warn("resource.message_not_found", { taskId, userId, assistantMessageId, jobId: job.id });
    return;
  }

  await indexSearchResources(message, userId, taskId, resourceRepo, log);
  log.info("resource.indexed", { taskId, userId, jobId: job.id });
}
