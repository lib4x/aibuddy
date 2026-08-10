/**
 * Job processor: credit.consume
 *
 * Deducts token credits after a successful agent round.
 * Idempotent at two levels:
 * - BullMQ jobId = "credit:{taskId}:{messageId}" prevents duplicate enqueue.
 * - Repository checks for existing ledger entry with same referenceId before deducting.
 */

import type { Job } from "bullmq";

import type { JobPayloadMap } from "@aibuddy/backend";
import { createCreditService } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import { createCreditRepository } from "@/repositories/credit-repository";

const log = createLogger("job:credit");
const creditService = createCreditService(createCreditRepository(db));

/** Derived from the single source of truth in `@aibuddy/backend`'s `JobPayloadMap`. */
export type CreditConsumePayload = JobPayloadMap["credit.consume"];

export async function consumeCredit(job: Job<CreditConsumePayload>): Promise<void> {
  const { userId, taskId, messageId, totalTokens } = job.data;
  await creditService.consume(userId, taskId, messageId, totalTokens);
  log.info("credit.consumed", { taskId, messageId, userId, totalTokens, jobId: job.id });
}
