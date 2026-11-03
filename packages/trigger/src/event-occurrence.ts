import type { EventTrigger, TriggerEvent } from "@aibuddy/common";

import { matchesEventTrigger } from "./event-matcher";

export interface NewTriggerOccurrence {
  triggerId: string;
  eventId: string;
  handler: string;
  event: TriggerEvent;
  dueAt: number;
  debounceKey: string | null;
}

/** Prepare matches without I/O so a host can persist them in its business transaction. */
export function buildEventOccurrences(event: TriggerEvent, triggers: readonly EventTrigger[]): NewTriggerOccurrence[] {
  return triggers
    .filter((trigger) => matchesEventTrigger(trigger, event))
    .map((trigger) => {
      if (!Number.isSafeInteger(trigger.delayMs) || trigger.delayMs < 0 || !Number.isSafeInteger(event.occurredAt)) {
        throw new Error("Invalid event trigger timing");
      }
      return {
        triggerId: trigger.id,
        eventId: event.id,
        handler: trigger.handler,
        event,
        dueAt: event.occurredAt + trigger.delayMs,
        debounceKey: trigger.debounce ? JSON.stringify([trigger.id, event.scopeId, event.subjectId]) : null,
      };
    });
}
