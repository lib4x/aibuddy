/**
 * Career job-coach orchestration (server-only) — owns the LIFECYCLE of the interactive
 * coaching task: find-or-create the (my candidate, job) coach task, seed its kickoff, and
 * link it back onto the JobMatch via `coachTaskId`.
 *
 * Per-turn streaming is NOT here — the client streams the coach over the shared task endpoint
 * (`POST /api/tasks/:id/messages`); the job_coach scenario is persisted on the task and rehydrated
 * per turn. This service only does open (find-live-or-recreate). Parallel to `career-match-service`,
 * but interactive (the user watches the stream) rather than fire-and-forget.
 */
import { randomUUID } from "node:crypto";

import type { AppMessage } from "@aibuddy/common";
import { hiddenTextPart } from "@aibuddy/common";
import { AppError, type SettingService, type TaskService } from "@aibuddy/core";
import type { MatchingService } from "@aibuddy/workbench";

import { createLogger } from "@/lib/logger";
import { buildCareerSnapshot } from "@/services/career-snapshot";
import { jobCoachScenario, scenarioCreateFields } from "@/services/scenario-registry";

const log = createLogger("career-coach");

/** First user message that seeds the coach thread — the agent's instructions turn this into the analysis phase. */
const COACH_KICKOFF = "开始求职辅导 —— 先分析我和这个岗位的匹配,再一步步帮我优化、准备面试。";

export interface CareerCoachDeps {
  matching: MatchingService;
  taskService: TaskService;
  settings: SettingService;
}

export interface CareerCoachService {
  /**
   * Open the coaching task for the viewer's candidate × this job. Returns its id and `created` —
   * true when a fresh task was made, false when an existing conversation is being reused. Reuses the
   * linked task when it still EXISTS (reopen = resume that conversation); if it was deleted, the
   * dangling `coachTaskId` is discarded and a fresh coaching task is created — the match keeps its
   * analysis, only the dialogue restarts. `created` lets the client auto-start only a fresh task's
   * kickoff, never auto-continue a reopened/stopped one. Throws if the viewer has no resume.
   */
  openCoach(userId: string, jobId: string): Promise<{ taskId: string; created: boolean }>;
}

export function createCareerCoachService(deps: CareerCoachDeps): CareerCoachService {
  const { matching, taskService, settings } = deps;

  return {
    async openCoach(userId: string, jobId: string): Promise<{ taskId: string; created: boolean }> {
      const me = await matching.getMyCandidate(userId);
      if (!me) throw AppError.validation("先完善简历后再开始求职辅导");

      // One read gives us all three anchors: it validates the job (throws NotFound),
      // carries the company for the 360 snapshot, and returns this viewer's existing match.
      const detail = await matching.getJobDetail(jobId, me.id);

      // Reuse the linked coach task ONLY if it still exists. A deleted task leaves a dangling
      // coachTaskId on the match; reopening it would 404 (the "继续求职辅导 no response" bug). When
      // dangling, fall through and create a fresh conversation — the match's analysis is untouched.
      const existingId = detail.match?.coachTaskId;
      if (existingId) {
        const live = await taskService.getTaskForExecution(userId, existingId);
        if (live) return { taskId: existingId, created: false };
        log.info("career.coach.dangling_task_recreated", { userId, jobId, staleTaskId: existingId });
      }

      // Kickoff carries the candidate + job + company snapshot so the coach reasons over real
      // context from turn one (otherwise it falls back to clarifying questions). The snapshot is
      // a HIDDEN text part: the model sees it, but the user's bubble shows only COACH_KICKOFF.
      const message: AppMessage = {
        id: randomUUID(),
        role: "user",
        parts: [{ type: "text", text: COACH_KICKOFF }, hiddenTextPart(buildCareerSnapshot(me, detail))],
      };
      // Persist the scenario descriptor on the task so EVERY turn rehydrates the job_coach
      // scenario — not just turns that arrive through the coach streaming route. The scenario also
      // binds the model + planning stamped on the row (server-created task has no client to send them).
      const scenario = jobCoachScenario(me.id, jobId);
      const { task } = await taskService.create(
        userId,
        { message, ...(await scenarioCreateFields(scenario, settings)) },
        { scenario: { kind: scenario.kind, bindings: scenario.bindings } },
      );
      await matching.patchCoach(me.id, jobId, { coachTaskId: task.id, coachPhase: "analysis" });
      log.info("career.coach.opened", { userId, jobId, taskId: task.id });
      return { taskId: task.id, created: true };
    },
  };
}
