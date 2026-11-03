import type { ProactiveControlSnapshot, ProactiveCoverageReviewInput, ProactiveHold } from "@aibuddy/common";
import { proactiveControlIdSchema } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import type {
  ProactiveControlRepository,
  ProactiveHoldInput,
} from "../../../repositories/proactive-control-repository";

export interface ProactiveControlService {
  reviewCoverage(userId: string, input: ProactiveCoverageReviewInput): Promise<void>;
  addHold(userId: string, input: ProactiveHoldInput): Promise<ProactiveHold>;
  releaseHold(userId: string, id: string, reason: string): Promise<void>;
  registerOwnership(userId: string, conversationId: string, taskId: string): Promise<void>;
  removeOwnership(userId: string, conversationId: string, taskId: string): Promise<void>;
  loadSnapshot(userId: string, conversationId: string): Promise<ProactiveControlSnapshot>;
}

export function createProactiveControlService(repo: ProactiveControlRepository): ProactiveControlService {
  return {
    async reviewCoverage(userId, input) {
      if (!(await repo.reviewCoverage(userId, input)))
        throw AppError.conflict(
          "Review requires the current conversation owner, an unchanged untruncated snapshot and explicit reconciliation confirmation",
        );
    },
    async addHold(userId, input) {
      const hold = await repo.addHold(userId, input);
      if (!hold)
        throw AppError.forbidden(
          "Current conversation membership is required; request IDs cannot be reused for different instructions",
        );
      return hold;
    },
    async releaseHold(userId, id, reason) {
      if (!proactiveControlIdSchema.safeParse(id).success) throw AppError.validation("Invalid hold ID");
      if (!(await repo.releaseHold(userId, id, reason)))
        throw AppError.forbidden("Only the issuing member can release this hold");
    },
    async registerOwnership(userId, conversationId, taskId) {
      if (!(await repo.registerOwnership(userId, conversationId, taskId)))
        throw AppError.forbidden("Conversation membership and task ownership are required");
    },
    async removeOwnership(userId, conversationId, taskId) {
      if (!(await repo.removeOwnership(userId, conversationId, taskId)))
        throw AppError.forbidden("Conversation membership and task ownership are required");
    },
    async loadSnapshot(userId, conversationId) {
      if (!(await repo.canRead(userId, conversationId)))
        throw AppError.forbidden("Conversation membership is required");
      return repo.loadSnapshot(conversationId);
    },
  };
}
