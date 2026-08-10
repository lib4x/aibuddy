import { createAdminModule } from "./modules/admin";
import { createAgentModule } from "./modules/agent";
import { createAgentPromptModule } from "./modules/agent-prompt";
import { createAITextModule } from "./modules/ai-text";
import { createApiKeyModule } from "./modules/api-key";
import { createBrowserExtensionModule } from "./modules/browser-extension";
import { createChatModule } from "./modules/chat";
import { createCreditModule } from "./modules/credit";
import { createDeliverablesModule } from "./modules/deliverables";
import { createKanbanModule } from "./modules/kanban";
import { createKnowledgeModule } from "./modules/knowledge";
import { createMcpModule } from "./modules/mcp";
import { createModelModule } from "./modules/model";
import { createProjectModule } from "./modules/project";
import { createRbacModule } from "./modules/rbac";
import { createScheduleModule } from "./modules/schedule";
import { createSkillModule } from "./modules/skill";
import { createTaskModule } from "./modules/task";
import { createTeamModule } from "./modules/team";
import { createUploadModule } from "./modules/upload";
import { createUserModule } from "./modules/user";
import { createRequest } from "./request";

export function createApiClient(baseURL = "") {
  const request = createRequest(baseURL);

  return {
    admin: createAdminModule(request),
    agent: createAgentModule(request),
    aiText: createAITextModule(request),
    agentPrompt: createAgentPromptModule(request),
    apiKey: createApiKeyModule(request),
    browserExtension: createBrowserExtensionModule(request),
    chat: createChatModule(request),
    credit: createCreditModule(request),
    deliverables: createDeliverablesModule(request),
    kanban: createKanbanModule(request),
    knowledge: createKnowledgeModule(request),
    mcp: createMcpModule(request),
    model: createModelModule(request),
    project: createProjectModule(request),
    rbac: createRbacModule(request),
    schedule: createScheduleModule(request),
    skill: createSkillModule(request),
    task: createTaskModule(request),
    team: createTeamModule(request),
    upload: createUploadModule(request),
    user: createUserModule(request),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
