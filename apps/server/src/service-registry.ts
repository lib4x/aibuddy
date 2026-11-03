/**
 * Server service registry — the single composition root for repositories and
 * services whose dependencies are fixed at boot.
 *
 * WHY: `db` is a module-level singleton and every repository/service is a
 * stateless closure over it, so re-running `createXxxRepository(db)` +
 * `createXxxService(...)` in each route only produced redundant instances. This
 * registry builds each one at most once and hands the shared instance to any
 * caller — routes read `serverServices.task` instead of re-assembling it.
 *
 * ACCESS is a getter, not a plain field: construction is lazy + memoized, so
 * importing this module has no side effects and only the services a process
 * actually touches get built (env-sensitive ones like R2 stay dormant until
 * first use).
 *
 * WHAT DOES NOT BELONG HERE:
 *  - Services with a per-invocation dependency (e.g. a `nudgeScheduler`-bound
 *    `chatService`). The registry exposes the underlying repo (`serverRepos.chat`)
 *    and the caller layers the runtime dep on top.
 *  - Unit tests. Construct services directly with mock repos
 *    (`createTaskService(mockRepo)`); never route tests through this module.
 */

import {
  createAgentPromptService,
  createAgentService,
  createAgentTeamService,
  createAIService,
  createApiKeyService,
  createAttachmentService,
  createCreditService,
  createDeliveryService,
  createFeaturedScenarioService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createProjectService,
  createRbacService,
  createSettingService,
  createSkillService,
  createTaskService,
  createUploadService,
  createUserService,
} from "@aibuddy/core";

import { injectCredentials } from "@/lib/inject-credentials";
import { createR2Client } from "@/lib/r2";
import { db } from "@/db";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { stagedUploads } from "@/infra/upload-staging";
import { createAgentPromptRepository } from "@/repositories/agent-prompt-repository";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createAgentTeamRepository } from "@/repositories/agent-team-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createDeliveryRepository } from "@/repositories/delivery-repository";
import { createFeaturedScenarioRepository } from "@/repositories/featured-scenario-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createProjectRepository } from "@/repositories/project-repository";
import { createRbacRepository } from "@/repositories/rbac-repository";
import { createSettingRepository } from "@/repositories/setting-repository";
import { createSkillRepository } from "@/repositories/skill-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createUploadRepository } from "@/repositories/upload-repository";
import { createUserRepository } from "@/repositories/user-repository";
import { createAdminService } from "@/services/admin";

/** Build-once accessor: runs `build` on first call, returns the cached value after. */
function memo<T>(build: () => T): () => T {
  let value: T;
  let built = false;
  return () => {
    if (!built) {
      value = build();
      built = true;
    }
    return value;
  };
}

// ── Repositories (lazy singletons over the shared db) ──
const agentRepo = memo(() => createAgentRepository(db));
const agentTeamRepo = memo(() => createAgentTeamRepository(db));
const featuredScenarioRepo = memo(() => createFeaturedScenarioRepository(db));
const agentPromptRepo = memo(() => createAgentPromptRepository(db));
const apiKeyRepo = memo(() => createApiKeyRepository(db));
const chatRepo = memo(() => createChatRepository(db));
const creditRepo = memo(() => createCreditRepository(db));
const mcpRepo = memo(() => createMcpRepository(db));
const modelRepo = memo(() => createModelRepository(db));
const preferenceRepo = memo(() => createPreferenceRepository(db));
const projectRepo = memo(() => createProjectRepository(db));
const rbacRepo = memo(() => createRbacRepository(db));
const settingRepo = memo(() => createSettingRepository(db));
const skillRepo = memo(() => createSkillRepository(db));
const taskRepo = memo(() => createTaskRepository(db));
const uploadRepo = memo(() => createUploadRepository(db));
const userRepo = memo(() => createUserRepository(db));

// ── Services (fixed-dependency singletons) ──
const adminService = memo(() => createAdminService(db));
const agentService = memo(() => createAgentService(agentRepo()));
const agentTeamService = memo(() => createAgentTeamService(agentTeamRepo(), agentRepo()));
const featuredScenarioService = memo(() => createFeaturedScenarioService(featuredScenarioRepo()));
const agentPromptService = memo(() => createAgentPromptService(agentPromptRepo(), agentService()));
const aiService = memo(() => createAIService());
const apiKeyService = memo(() => createApiKeyService(apiKeyRepo(), createPlaintextKeyEncryption()));
const attachmentService = memo(() => createAttachmentService(uploadRepo(), stagedUploads));
const creditService = memo(() => createCreditService(creditRepo()));
// Read-only deliverables surface — serves bytes from R2 (materialized at `complete`).
const deliveryService = memo(() =>
  createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client())),
);
const mcpService = memo(() => createMcpService(mcpRepo(), createServerOAuthTokenRefresher(), injectCredentials));
const modelService = memo(() => createModelService(modelRepo(), apiKeyService()));
const preferenceService = memo(() => createPreferenceService(preferenceRepo()));
const projectService = memo(() => createProjectService(projectRepo()));
const rbacService = memo(() => createRbacService(rbacRepo()));
const settingService = memo(() => createSettingService(settingRepo()));
const skillService = memo(() => createSkillService(skillRepo()));
const uploadService = memo(() => createUploadService(uploadRepo(), createR2FileStorage(createR2Client())));
const userService = memo(() => createUserService(userRepo()));

// `verifyConversationAccess` lets task artifact endpoints authorize a sandbox
// host id that may be a chat conversation id as well as a task id. Folded in
// here so every caller shares one behavior instead of some routes opting out.
const taskService = memo(() =>
  createTaskService(taskRepo(), {
    verifyConversationAccess: async (userId, id) => Boolean(await chatRepo().get(userId, id)),
  }),
);

export const serverRepos = {
  get agent() {
    return agentRepo();
  },
  get agentPrompt() {
    return agentPromptRepo();
  },
  get apiKey() {
    return apiKeyRepo();
  },
  get chat() {
    return chatRepo();
  },
  get credit() {
    return creditRepo();
  },
  get mcp() {
    return mcpRepo();
  },
  get model() {
    return modelRepo();
  },
  get preference() {
    return preferenceRepo();
  },
  get project() {
    return projectRepo();
  },
  get skill() {
    return skillRepo();
  },
  get task() {
    return taskRepo();
  },
  get upload() {
    return uploadRepo();
  },
  get user() {
    return userRepo();
  },
};

export const serverServices = {
  get admin() {
    return adminService();
  },
  get agent() {
    return agentService();
  },
  get agentTeam() {
    return agentTeamService();
  },
  get featuredScenario() {
    return featuredScenarioService();
  },
  get agentPrompt() {
    return agentPromptService();
  },
  get ai() {
    return aiService();
  },
  get apiKey() {
    return apiKeyService();
  },
  get attachment() {
    return attachmentService();
  },
  get credit() {
    return creditService();
  },
  get delivery() {
    return deliveryService();
  },
  get mcp() {
    return mcpService();
  },
  get model() {
    return modelService();
  },
  get preference() {
    return preferenceService();
  },
  get project() {
    return projectService();
  },
  get rbac() {
    return rbacService();
  },
  get setting() {
    return settingService();
  },
  get skill() {
    return skillService();
  },
  get task() {
    return taskService();
  },
  get upload() {
    return uploadService();
  },
  get user() {
    return userService();
  },
};
