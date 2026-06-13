/**
 * Job processor: credit.consume
 *
 * Deducts token credits after a successful agent round.
 * Idempotent at two levels:
 * - BullMQ jobId = "credit:{taskId}:{messageId}" prevents duplicate enqueue.
 * - Repository checks for existing ledger entry with same referenceId before deducting.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@zapvol/backend";
import { createCreditService } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createCreditRepository } from "@/repositories/credit-repository";

const log = createLogger("job:credit");
const creditService = createCreditService(createCreditRepository(db), log);

/** Derived from the single source of truth in `@zapvol/backend`'s `JobPayloadMap`. */
export type CreditConsumePayload = JobPayloadMap["credit.consume"];

export async function processCreditConsume(job: Job<CreditConsumePayload>): Promise<void> {
  const { userId, taskId, messageId, totalTokens } = job.data;
  await creditService.consume(userId, taskId, messageId, totalTokens);
  log.info("credit.consumed", { taskId, messageId, userId, totalTokens, jobId: job.id });
}
