import { createAgentModule } from "./modules/agent";
import { createAgentPromptModule } from "./modules/agent-prompt";
import { createAgentTeamModule } from "./modules/agent-team";
import { createAITextModule } from "./modules/ai-text";
import { createApiKeyModule } from "./modules/api-key";
import { createCareerModule } from "./modules/career";
import { createChatModule } from "./modules/chat";
import { createCreditModule } from "./modules/credit";
import { createDeliverablesModule } from "./modules/deliverables";
import { createFeaturedScenarioModule } from "./modules/featured-scenario";
import { createKnowledgeModule } from "./modules/knowledge";
import { createMcpModule } from "./modules/mcp";
import { createMemoryModule } from "./modules/memory";
import { createModelModule } from "./modules/model";
import { createProjectModule } from "./modules/project";
import { createScheduleModule } from "./modules/schedule";
import { createSkillModule } from "./modules/skill";
import { createTaskModule } from "./modules/task";
import { createTeamModule } from "./modules/team";
import { createUploadModule } from "./modules/upload";
import { createUserModule } from "./modules/user";
import { createWorkbenchModule } from "./modules/workbench";
import { createRequest } from "./request";

export function createApiClient(baseURL = "") {
  const request = createRequest(baseURL);

  return {
    agent: createAgentModule(request),
    agentTeam: createAgentTeamModule(request),
    featuredScenario: createFeaturedScenarioModule(request),
    aiText: createAITextModule(request),
    agentPrompt: createAgentPromptModule(request),
    apiKey: createApiKeyModule(request),
    chat: createChatModule(request),
    credit: createCreditModule(request),
    deliverables: createDeliverablesModule(request, baseURL),
    knowledge: createKnowledgeModule(request, baseURL),
    mcp: createMcpModule(request),
    memory: createMemoryModule(request),
    model: createModelModule(request),
    project: createProjectModule(request),
    schedule: createScheduleModule(request),
    skill: createSkillModule(request),
    task: createTaskModule(request),
    team: createTeamModule(request),
    upload: createUploadModule(request),
    user: createUserModule(request),
    workbench: createWorkbenchModule(request),
    career: createCareerModule(request),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
