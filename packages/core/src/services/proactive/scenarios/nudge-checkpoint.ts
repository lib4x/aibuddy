import { z } from "zod";

import { nudgeDecisionSchema, type NudgeDecision } from "./nudge-policy";

export type NudgeCheckpoint =
  | {
      version: 2;
      kind: "native";
      nudgeAgentId: string;
      observedAt: number;
      consecutive: number;
      decision: NudgeDecision;
    }
  | { version: 2; kind: "assessment"; mode: "active"; outcome: "enqueued" | "superseded" }
  | { version: 2; kind: "skipped"; reason: string };
const checkpoint = z.discriminatedUnion("kind", [
  z.object({
    version: z.literal(2),
    kind: z.literal("native"),
    nudgeAgentId: z.string(),
    observedAt: z.number(),
    consecutive: z.number(),
    decision: nudgeDecisionSchema,
  }),
  z.object({
    version: z.literal(2),
    kind: z.literal("assessment"),
    mode: z.literal("active"),
    outcome: z.enum(["enqueued", "superseded"]),
  }),
  z.object({ version: z.literal(2), kind: z.literal("skipped"), reason: z.string() }),
]);
const legacyNative = z.object({
  version: z.literal(1),
  nudgeAgentId: z.string(),
  observedAt: z.number(),
  consecutive: z.number(),
  decision: nudgeDecisionSchema,
});
const legacyIgnored = z.object({
  version: z.literal(1),
  decision: z.object({
    kind: z.literal("ignore"),
    reason: z.enum(["active_assessment_owns_event", "activity_superseded_or_nudge_unbound"]),
  }),
});
/** Recovery follows persisted checkpoint kind, never the current deployment mode. Unknown formats fail closed. */
export function parseNudgeCheckpoint(value: unknown): NudgeCheckpoint {
  const current = checkpoint.safeParse(value);
  if (current.success) return current.data;
  const native = legacyNative.safeParse(value);
  if (native.success) return { ...native.data, version: 2, kind: "native" };
  const ignored = legacyIgnored.parse(value);
  return ignored.decision.reason === "active_assessment_owns_event"
    ? { version: 2, kind: "assessment", mode: "active", outcome: "enqueued" }
    : { version: 2, kind: "skipped", reason: ignored.decision.reason };
}
