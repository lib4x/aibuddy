/**
 * Task-deletion side-effects, dispatched by the deleted task's SOURCE (its persisted
 * `scenario` descriptor) — an application-level cascade, deliberately NOT a DB foreign key.
 *
 * A scenario task carries `{ kind, bindings }` in its metadata (see career-coach-service). When
 * such a task is deleted, the owning domain often has a back-reference to clean up (a job_coach
 * task is linked from `job_match.coachTaskId`). Handling it here keeps the generic tasks route
 * free of domain knowledge, keeps each scenario's cleanup next to a `kind` switch (extensible —
 * add a case per kind), and avoids a cross-domain FK constraint + migration.
 *
 * The dispatcher owns its domain deps (a `MatchingService`) lazily, so the caller only passes the
 * descriptor.
 */
import type { ScenarioDescriptor } from "@aibuddy/core";
import {
  createMatchingService,
  createWorkbenchService,
  type MatchingService,
  type WorkbenchService,
} from "@aibuddy/workbench";

import { createLogger } from "@/lib/logger";
import { db } from "@/db";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";

const log = createLogger("scenario-cleanup");

let matchingSingleton: MatchingService | undefined;
function matching(): MatchingService {
  return (matchingSingleton ??= createMatchingService({
    candidates: createCandidateRepository(db),
    jobs: createJobRepository(db),
    matches: createJobMatchRepository(db),
    companies: createWorkbenchRepository(db),
  }));
}

let workbenchSingleton: WorkbenchService | undefined;
function workbench(): WorkbenchService {
  return (workbenchSingleton ??= createWorkbenchService(createWorkbenchRepository(db)));
}

/**
 * Run the cleanup a just-deleted task's scenario implies. No-op for ordinary tasks (no descriptor)
 * and for kinds with nothing to clean. Best-effort: a cleanup failure is logged, not thrown — the
 * task is already gone and the delete must still succeed. (openCoach also self-heals a dangling
 * link, so a missed cleanup is recoverable.)
 */
export async function cleanupDeletedScenarioTask(descriptor: ScenarioDescriptor | undefined): Promise<void> {
  if (!descriptor || typeof descriptor !== "object") return;
  const bindings = descriptor.bindings ?? {};
  try {
    switch (descriptor.kind) {
      case "job_coach": {
        const { candidateId, jobId } = bindings;
        if (!candidateId || !jobId) return;
        // The coaching CONVERSATION was deleted → drop the dangling link so the job page reverts to
        // "开始求职辅导" and a fresh coach can be created. The match's analysis / artifacts are kept.
        await matching().patchCoach(candidateId, jobId, { coachTaskId: undefined });
        log.info("scenario.cleanup.coach_link_cleared", { candidateId, jobId });
        break;
      }
      case "company_intel": {
        const { companyId } = bindings;
        if (!companyId) return;
        // The intel CONVERSATION was deleted → drop the dangling link so the 360 reverts to
        // "情报补全" and a fresh coach can be created. The company's dossier / research is kept.
        await workbench().setIntelTask(companyId, null);
        log.info("scenario.cleanup.intel_link_cleared", { companyId });
        break;
      }
      default:
        break; // other scenario kinds have no back-reference to clean up (yet)
    }
  } catch (err) {
    log.error("scenario.cleanup.failed", { kind: descriptor.kind, err }, "Scenario-task cleanup failed");
  }
}
