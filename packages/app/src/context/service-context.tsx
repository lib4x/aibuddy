import { createContext, useContext } from "react";

import type { AdminService } from "@/contracts/admin.contract";
import type { AgentPromptService } from "@/contracts/agent-prompt.contract";
import type { AgentService } from "@/contracts/agent.contract";
import type { AITextService } from "@/contracts/ai-text.contract";
import type { ApiKeyService } from "@/contracts/api-key.contract";
import type { AuthService } from "@/contracts/auth.contract";
import type { BrowserExtensionService } from "@/contracts/browser-extension.contract";
import type { ChatService } from "@/contracts/chat.contract";
import type { CreditService } from "@/contracts/credit.contract";
import type { KanbanService } from "@/contracts/kanban.contract";
import type { McpService } from "@/contracts/mcp.contract";
import type { ModelService } from "@/contracts/model.contract";
import type { ProjectService } from "@/contracts/project.contract";
import type { ScheduleService } from "@/contracts/schedule.contract";
import type { SkillService } from "@/contracts/skill.contract";
import type { TaskService } from "@/contracts/task.contract";
import type { TeamService } from "@/contracts/team.contract";
import type { UploadService } from "@/contracts/upload.contract";
import type { UserService } from "@/contracts/user.contract";

interface Services {
  auth: AuthService;
  agent: AgentService;
  agentPrompt?: AgentPromptService;
  aiText?: AITextService;
  chat: ChatService;
  user: UserService;
  apiKey: ApiKeyService;
  browserExtension?: BrowserExtensionService;
  project: ProjectService;
  schedule?: ScheduleService; // web-only initially; desktop wiring lands in Phase 4
  task: TaskService;
  team?: TeamService; // web-only initially; desktop wires only if chat team feature lands
  model: ModelService;
  mcp: McpService;
  skill: SkillService;
  credit: CreditService;
  kanban: KanbanService;
  upload?: UploadService; // web-only (admin pages); not wired on desktop
  admin?: AdminService; // web-only, optional for desktop
}

const ServiceContext = createContext<Services | null>(null);

export function ServiceProvider({ services, children }: { services: Services; children: React.ReactNode }) {
  return <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>;
}

function useServices() {
  const ctx = useContext(ServiceContext);
  if (!ctx) throw new Error("ServiceProvider not found");
  return ctx;
}

export const useAuthService = () => useServices().auth;
export const useAgentService = () => useServices().agent;
export function useAITextService() {
  const services = useServices();
  if (!services.aiText) throw new Error("AITextService is not available on this platform");
  return services.aiText;
}
export function useAgentPromptService() {
  const services = useServices();
  if (!services.agentPrompt) throw new Error("AgentPromptService is not available on this platform");
  return services.agentPrompt;
}
export const useChatService = () => useServices().chat;
export const useUserService = () => useServices().user;
export const useApiKeyService = () => useServices().apiKey;
export function useBrowserExtensionService() {
  const services = useServices();
  if (!services.browserExtension) throw new Error("BrowserExtensionService is not available on this platform");
  return services.browserExtension;
}
export const useProjectService = () => useServices().project;
export function useScheduleService() {
  const services = useServices();
  if (!services.schedule) throw new Error("ScheduleService is not available on this platform");
  return services.schedule;
}
export const useTaskService = () => useServices().task;
export function useTeamService() {
  const services = useServices();
  if (!services.team) throw new Error("TeamService is not available on this platform");
  return services.team;
}
export const useModelService = () => useServices().model;
export const useMcpService = () => useServices().mcp;
export const useSkillService = () => useServices().skill;
export const useCreditService = () => useServices().credit;
export const useKanbanService = () => useServices().kanban;
export function useUploadService() {
  const services = useServices();
  if (!services.upload) throw new Error("UploadService is only available on web platform");
  return services.upload;
}
export function useAdminService() {
  const services = useServices();
  if (!services.admin) throw new Error("AdminService is only available on web platform");
  return services.admin;
}
