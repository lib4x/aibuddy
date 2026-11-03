/**
 * TurnCapabilities — the tool-capability services a turn forwards to the agent loop's
 * `toolServices`. Shared by both `runTaskTurn` and `runChatTurn` (neither owns it), so it
 * lives here rather than in either turn file. The turn body never calls these directly; it
 * only scopes / wraps them per turn (knowledge → attached docs, schedule → `wait_and_resume`)
 * before handing them down. Mirrors the downstream `AgentToolServices` bag.
 *
 * `deliveryService` is always present; the rest gate their tools "absent ⇒ omitted".
 * Chat leaves `scheduleService` unset — it has no `wait_and_resume`.
 */

import type { KnowledgeService } from "@aibuddy/knowledge";
import type { MatchingService, WorkbenchService } from "@aibuddy/workbench";

import type { DeliveryService } from "../delivery-service";
import type { ScheduleService } from "../schedule/schedule-service";

export interface TurnCapabilities {
  /** Aggregates `complete` deliverables (materialize bytes + index). */
  deliveryService: DeliveryService;
  /** Knowledge base — scoped to the task's attached docs. Absent ⇒ no knowledge subagent. */
  knowledgeService?: KnowledgeService;
  /** Workbench ingestion (find/upsert company, record signal). Absent ⇒ `workbench_*` tools omitted. */
  workbenchService?: WorkbenchService;
  /** Job matching (candidate × job analysis). Absent ⇒ `matching_*` tools omitted. */
  matchingService?: MatchingService;
  /** Powers `wait_and_resume` (continuation schedule). Absent ⇒ tool omitted (chat / desktop). */
  scheduleService?: ScheduleService;
}
