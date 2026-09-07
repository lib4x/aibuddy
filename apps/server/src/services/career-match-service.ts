/**
 * Career match orchestration (server-only) — drives the agent pass that turns a
 * (my resume, job) pair into a persisted JobMatch, from the job-seeker's lens.
 *
 * The matching DOMAIN (score / gaps / persistence / state machine) lives in
 * `@aibuddy/workbench`'s `MatchingService`; this service owns only the
 * server-coupled EXECUTION concern the domain leaf must stay free of: resolve the
 * viewer's own candidate, build the kickoff prompt + snapshot, and spawn the
 * scoped agent pass. Parallel to `talent-portrait-service` and `company-intel-service`.
 */
import type { Candidate, JobDetail, JobMatch } from "@aibuddy/common";
import { AppError, type SettingService, type TaskService } from "@aibuddy/core";
import type { MatchingService } from "@aibuddy/workbench";

import { createLogger } from "@/lib/logger";
import { spawnScenarioTask } from "@/lib/system-task";
import { buildCareerSnapshot } from "@/services/career-snapshot";
import { matchScenario } from "@/services/scenario-registry";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

const log = createLogger("career-match");

/** Match-analysis kickoff prompt — drives matching_save_match, scoped to the pair. */
function buildMatchPrompt(candidate: Candidate, detail: JobDetail): string {
  return [
    `分析候选人「${candidate.name}」与职位「${detail.job.title}」的匹配。本次运行已锁定该 候选人 + 职位,matching 工具无需再传 candidateId / jobId(省略即作用于本对)。`,
    "",
    buildCareerSnapshot(candidate, detail),
    "",
    "## 你的任务",
    "逐条判定 JD 要求(met / partial / unmet),每条 met/partial 必须引用候选人档案中的**原文**作为 evidence,unmet 给出具体缺口原因 —— 绝不编造经历。给出总分、优势、差距(每条附补齐动作与大致周期),以及一句结论。这是求职者视角:填写 interview(高频问题 + 话术种子 + 公司专属角度,公司角度优先取该公司 360 已有情报)与 careerPath(职业路径)。全部经 matching_save_match 落库(省略 candidateId / jobId)。",
  ].join("\n");
}

export interface CareerMatchDeps {
  matching: MatchingService;
  taskService: TaskService;
  taskOrchestrator: TaskOrchestrator;
  settings: SettingService;
}

export interface CareerMatchService {
  /** The viewer's match analyses across jobs — badges & fit-ranks the job list. Empty if no resume. */
  listMyMatches(userId: string): Promise<JobMatch[]>;
  /** The career job-detail payload anchored on the viewer's own candidate (match null before analysis). */
  getMyJobDetail(userId: string, jobId: string): Promise<JobDetail>;
  /**
   * Kick off (guarded) a background match analysis of the viewer's resume vs a
   * job, and return the fresh detail so the client shows "分析中" immediately.
   * Throws if the viewer has no resume yet — the career lens needs that anchor.
   */
  startMatch(userId: string, jobId: string): Promise<JobDetail>;
}

export function createCareerMatchService(deps: CareerMatchDeps): CareerMatchService {
  const { matching, taskService, taskOrchestrator, settings } = deps;

  return {
    async listMyMatches(userId: string): Promise<JobMatch[]> {
      const me = await matching.getMyCandidate(userId);
      return me ? matching.listMatchesForCandidate(me.id) : [];
    },

    async getMyJobDetail(userId: string, jobId: string): Promise<JobDetail> {
      const me = await matching.getMyCandidate(userId);
      return matching.getJobDetail(jobId, me?.id);
    },

    async startMatch(userId: string, jobId: string): Promise<JobDetail> {
      // Career match needs the user's own resume — the anchor. No profile ⇒ ask them to build one.
      const me = await matching.getMyCandidate(userId);
      if (!me) throw AppError.validation("先完善简历后再生成匹配分析");
      // beginMatch flips the record to `matching` (guarded against a double run) and
      // returns it so the client shows "分析中"; the analysis runs in the background.
      const { started } = await matching.beginMatch(me.id, jobId);
      const detail = await matching.getJobDetail(jobId, me.id);
      if (started) {
        spawnScenarioTask(
          { taskService, taskOrchestrator, settings },
          {
            userId,
            prompt: buildMatchPrompt(me, detail),
            scenario: matchScenario(me.id, jobId),
            onSettle: () =>
              void matching
                .finalizeMatch(me.id, jobId)
                .catch((err) => log.error("career.match.finalize_failed", { candidateId: me.id, jobId, err })),
          },
          log,
        );
      }
      return detail;
    },
  };
}
