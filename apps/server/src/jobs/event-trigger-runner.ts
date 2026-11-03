import type { EventTriggerService } from "@aibuddy/trigger";

import { createLogger } from "@/lib/logger";

export interface EventTriggerRunner {
  start(): void;
  stop(): Promise<void>;
}

/** Poll durable due rows; replicas coordinate through repository claims. */
export function createEventTriggerRunner(service: EventTriggerService): EventTriggerRunner {
  const log = createLogger("event-trigger-runner");
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> | undefined;
  let controller = new AbortController();
  function tick(): void {
    if (inFlight) return;
    inFlight = service
      .processDue(controller.signal)
      .catch((error) => log.error("trigger.poll_failed", { error }))
      .finally(() => {
        inFlight = undefined;
      });
  }
  return {
    start() {
      if (timer) return;
      controller = new AbortController();
      timer = setInterval(tick, 5_000);
      tick();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      controller.abort();
      await inFlight;
    },
  };
}
