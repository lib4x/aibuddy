import type { PipelineEvent } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";

const log = createLogger("proactive-pipeline");
/** Metadata only: no message bodies, model inputs, outputs or lease tokens. */
export function observeProactivePipeline(event: PipelineEvent): void {
  if (event.status === "failed") log.warn("proactive.stage", { ...event });
  else if (event.status === "stopped") log.info("proactive.stage", { ...event });
  else log.debug("proactive.stage", { ...event });
}
