import type { Database } from "@/db";
import { createSkillRepository } from "@/repositories/skill-repository";

import { createAdminActivityService } from "./admin-activity-service";
import { createAdminCreditService } from "./admin-credit-service";
import { createAdminInvitationCodeService } from "./admin-invitation-code-service";
import { createAdminMcpServerService } from "./admin-mcp-server-service";
import { createAdminModelService } from "./admin-model-service";
import { createAdminScheduleService } from "./admin-schedule-service";
import { createAdminSessionService } from "./admin-session-service";
import { createAdminSkillService } from "./admin-skill-service";
import { createAdminSubscriptionService } from "./admin-subscription-service";
import { createAdminTaskService } from "./admin-task-service";
import { createAdminTierConfigService } from "./admin-tier-config-service";
import { createAdminUserService } from "./admin-user-service";

export function createAdminService(db: Database) {
  return {
    ...createAdminUserService(db),
    ...createAdminModelService(db),
    ...createAdminTierConfigService(db),
    ...createAdminInvitationCodeService(db),
    ...createAdminCreditService(db),
    ...createAdminSubscriptionService(db),
    ...createAdminMcpServerService(db),
    ...createAdminScheduleService(db),
    ...createAdminTaskService(db),
    ...createAdminSessionService(db),
    ...createAdminActivityService(db),
    // System skills — talks to skillRegistry (file IO) + SkillRepository
    // (system_skill_setting table for publish/unpublish state).
    ...createAdminSkillService(createSkillRepository(db)),
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
