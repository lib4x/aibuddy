/**
 * Company-intel coach orchestration (server-only) — owns the LIFECYCLE of the interactive
 * company-intelligence task: find-or-create the (company) intel task, seed its kickoff with a
 * hidden 360 snapshot, and link it back onto the company via `intelTaskId`.
 *
 * The per-turn streaming is NOT here — the client streams through the SHARED task endpoint
 * (POST /api/tasks/:id/messages); the `company_intel` scenario is persisted on the task at create
 * (`{ kind, bindings }`) and rehydrated per turn by `task-runner`'s `resolveScenario` →
 * `rehydrateScenario`. This service only does create/find. Parallel to `career-coach-service`, but
 * a DIFFERENT scenario (workbench tools + company-intel skill instead of matching + job-coach).
 */
import { randomUUID } from "node:crypto";

import type { AppMessage } from "@aibuddy/common";
import { hiddenTextPart } from "@aibuddy/common";
import type { SettingService, TaskService } from "@aibuddy/core";
import type { WorkbenchService } from "@aibuddy/workbench";

import { createLogger } from "@/lib/logger";
import { buildCompanyIntelSnapshot } from "@/services/company-snapshot";
import { companyIntelScenario, scenarioCreateFields } from "@/services/scenario-registry";

const log = createLogger("company-intel");

/** First user message that seeds the intel thread — the instructions turn it into the first enrichment pass. */
const INTEL_KICKOFF = "开始情报补全 —— 先读一遍已有情报,再决定补哪些,别重做已经做过的。";

export interface CompanyIntelDeps {
  workbench: WorkbenchService;
  taskService: TaskService;
  settings: SettingService;
}

export interface CompanyIntelService {
  /**
   * Find-or-create the interactive intel task for a company. Reuses the linked task when it still
   * EXISTS (reopen = resume the same conversation); if it was deleted, the dangling `intelTaskId` is
   * discarded and a fresh task is created — scenario-cleanup clears the link on delete, this self-heals
   * any miss. `seed` — the scoped「AI 补齐」prompt — becomes the kickoff of a freshly created task; for an
   * existing task the caller sends it as a new turn instead (hence `created`, so the client doesn't
   * double-send). Throws NotFound if the company doesn't exist.
   */
  openIntel(userId: string, companyId: string, seed?: string): Promise<{ taskId: string; created: boolean }>;
}

export function createCompanyIntelService(deps: CompanyIntelDeps): CompanyIntelService {
  const { workbench, taskService, settings } = deps;

  return {
    async openIntel(userId: string, companyId: string, seed?: string): Promise<{ taskId: string; created: boolean }> {
      // One read validates the company (throws NotFound) and carries the existing intel task + the
      // 360 data the snapshot needs.
      const detail = await workbench.getCompanyDetail(companyId);

      // Reuse the linked intel task ONLY if it still exists. A deleted task leaves a dangling
      // intelTaskId on the company; reopening it would 404. Dangling → fall through and create a fresh
      // conversation (scenario-cleanup clears the link on delete; this self-heals any miss).
      const existingId = detail.company.intelTaskId;
      if (existingId) {
        const live = await taskService.getTaskForExecution(userId, existingId);
        if (live) return { taskId: existingId, created: false };
        log.info("company.intel.dangling_task_recreated", { userId, companyId, staleTaskId: existingId });
      }

      // Kickoff = the scoped「AI 补齐」prompt (seed) if provided, else the generic opener. The 360
      // snapshot rides along as a HIDDEN text part: the model sees it (real context from turn one),
      // the user's bubble shows only the visible kickoff text.
      const message: AppMessage = {
        id: randomUUID(),
        role: "user",
        parts: [{ type: "text", text: seed ?? INTEL_KICKOFF }, hiddenTextPart(buildCompanyIntelSnapshot(detail))],
      };
      // Persist the scenario descriptor on the task so EVERY turn rehydrates the company_intel
      // scenario (shared task endpoint / reload / resume / worker), not just the opening turn. The
      // scenario also binds the model + planning stamped on the row (a server-created task has no
      // client to send them) — see scenarioCreateFields.
      const scenario = companyIntelScenario(companyId);
      const { task } = await taskService.create(
        userId,
        { message, ...(await scenarioCreateFields(scenario, settings)) },
        { scenario: { kind: scenario.kind, bindings: scenario.bindings } },
      );
      await workbench.setIntelTask(companyId, task.id);
      log.info("company.intel.opened", { userId, companyId, taskId: task.id });
      return { taskId: task.id, created: true };
    },
  };
}
