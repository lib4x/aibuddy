import type { TriggerOccurrence } from "@aibuddy/common";
import { getLogger } from "@aibuddy/logger";

import type { EventTriggerRepository } from "./event-trigger-repository";

export interface TriggerDelivery {
  occurrence: TriggerOccurrence;
  token: string;
  signal: AbortSignal;
}

export interface TriggerDispatcher {
  /** Resolve only when the handler's durable work is complete; throw to retry. */
  dispatch(delivery: TriggerDelivery): Promise<void>;
}

export interface EventTriggerService {
  /** Drain a bounded batch; concurrent callers are coordinated by repository leases. */
  processDue(signal?: AbortSignal): Promise<void>;
}

export interface EventTriggerServiceDeps {
  repo: EventTriggerRepository;
  dispatcher: TriggerDispatcher;
}

export interface EventTriggerServiceOptions {
  batchSize?: number;
  leaseMs?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
}

export function createEventTriggerService(
  deps: EventTriggerServiceDeps,
  options: EventTriggerServiceOptions = {},
): EventTriggerService {
  const batchSize = options.batchSize ?? 20;
  const leaseMs = options.leaseMs ?? 90_000;
  const maxAttempts = options.maxAttempts ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 30_000;
  if (
    ![batchSize, leaseMs, maxAttempts, retryDelayMs].every(Number.isSafeInteger) ||
    batchSize < 1 ||
    leaseMs < 30 ||
    maxAttempts < 1 ||
    retryDelayMs < 0
  ) {
    throw new Error("Invalid event trigger service options");
  }
  const log = getLogger("event-trigger");

  return {
    async processDue(signal): Promise<void> {
      for (let i = 0; i < batchSize; i++) {
        if (signal?.aborted) return;
        const lease = await deps.repo.claimDue(Date.now(), leaseMs);
        if (!lease) return;
        const { occurrence, token } = lease;
        if (occurrence.attempts > maxAttempts) {
          await deps.repo.fail(occurrence.id, token, "Delivery attempt limit exceeded after lease expiry", null);
          continue;
        }
        const controller = new AbortController();
        const deliverySignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
        let renewing: Promise<void> | undefined;
        const heartbeat = setInterval(
          () => {
            if (renewing) return;
            renewing = deps.repo
              .renew(occurrence.id, token, Date.now(), leaseMs)
              .then((owned) => {
                if (!owned) controller.abort();
              })
              .catch(() => controller.abort())
              .finally(() => {
                renewing = undefined;
              });
          },
          Math.floor(leaseMs / 3),
        );
        try {
          deliverySignal.throwIfAborted();
          await deps.dispatcher.dispatch({ occurrence, token, signal: deliverySignal });
          deliverySignal.throwIfAborted();
          await deps.repo.complete(occurrence.id, token);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await deps.repo.fail(
            occurrence.id,
            token,
            message.slice(0, 500),
            occurrence.attempts < maxAttempts ? Date.now() + retryDelayMs : null,
          );
          log.error("trigger.delivery_failed", { occurrenceId: occurrence.id, error: message });
        } finally {
          clearInterval(heartbeat);
          await renewing;
        }
      }
    },
  };
}
