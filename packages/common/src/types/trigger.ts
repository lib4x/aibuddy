/** Serializable facts; payloads contain routing data, never executable instructions. */
export type TriggerValue = string | number | boolean | null;

export interface TriggerEvent {
  id: string;
  type: string;
  version: number;
  scopeId: string;
  subjectId: string;
  occurredAt: number;
  data: Record<string, TriggerValue>;
}

/** Code-defined subscriptions in v1. Identity is stable across deployments. */
export interface EventTrigger {
  id: string;
  eventType: string;
  eventVersion: number;
  handler: string;
  delayMs: number;
  /** Merge pending deliveries for the same scope + subject; active work is revalidated by its handler. */
  debounce?: boolean;
  equals?: Record<string, TriggerValue>;
}

export interface TriggerOccurrence {
  id: string;
  triggerId: string;
  handler: string;
  event: TriggerEvent;
  dueAt: number;
  attempts: number;
  /** Opaque to trigger; owned and validated by the business handler. */
  checkpoint: unknown;
}
