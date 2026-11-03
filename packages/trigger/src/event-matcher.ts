import type { EventTrigger, TriggerEvent } from "@aibuddy/common";

/** Exact, versioned matching. Scope/ownership is assigned by the trusted publisher. */
export function matchesEventTrigger(trigger: EventTrigger, event: TriggerEvent): boolean {
  return (
    trigger.eventType === event.type &&
    trigger.eventVersion === event.version &&
    Object.entries(trigger.equals ?? {}).every(([key, value]) => event.data[key] === value)
  );
}
