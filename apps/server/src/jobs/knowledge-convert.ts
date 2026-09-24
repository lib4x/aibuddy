/**
 * Job processor: knowledge.convert
 *
 * Converts an uploaded knowledge original (PDF / scan / Office) to page-anchored
 * Markdown via the configured conversion sidecar, then holds it `pending` for
 * review. `runConversion` never throws — a failure is recorded on the document
 * (`failed` + reason) and retried from the library, not by BullMQ.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@aibuddy/core";

import { buildKnowledgeService } from "@/services/knowledge-wiring";

const knowledgeService = buildKnowledgeService();

export type KnowledgeConvertPayload = JobPayloadMap["knowledge.convert"];

export async function convertKnowledgeDocument(job: Job<KnowledgeConvertPayload>): Promise<void> {
  await knowledgeService.runConversion(job.data.documentId);
}
