import type { TriggerOccurrence } from "@aibuddy/common";

export interface TriggerLease {
  occurrence: TriggerOccurrence;
  token: string;
}

/** Durable inbox/outbox: producers insert occurrences in their business transaction. */
export interface EventTriggerRepository {
  /** Atomically claim one due occurrence, including expired leases; increment attempts. */
  claimDue(now: number, leaseMs: number): Promise<TriggerLease | null>;
  renew(id: string, token: string, now: number, leaseMs: number): Promise<boolean>;
  /** Fenced transitions: stale owners must never change an occurrence. */
  complete(id: string, token: string): Promise<void>;
  fail(id: string, token: string, error: string, retryAt: number | null): Promise<void>;
}
