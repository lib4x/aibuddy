/**
 * Job processor: resource.index
 *
 * Extracts search results (people/companies) from agent messages
 * and persists to resource tables.
 */

import type { Job } from "bullmq";

import type { ZapvolMessage } from "@zapvol/common";
import { createTaskService } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { indexSearchResources } from "@/services/resource-extractor";

const log = createLogger("job:resource");
const taskService = createTaskService(createTaskRepository(db), log);
const resourceRepo = createResourceRepository(db);

export interface ResourceIndexPayload {
  taskId: string;
  userId: string;
}

export async function processResourceIndex(job: Job<ResourceIndexPayload>): Promise<void> {
  const { taskId, userId } = job.data;

  // Load messages from DB
  const { uiMessages } = await taskService.loadTaskData(taskId);

  await indexSearchResources(uiMessages as ZapvolMessage[], userId, taskId, resourceRepo, log);
  log.info("resource.indexed", { taskId, userId, jobId: job.id });
}
