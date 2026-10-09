import { createContext, useContext } from "react";

import type { AgentPromptClient } from "@/contracts/agent-prompt.contract";
import type { AgentTeamClient } from "@/contracts/agent-team.contract";
import type { AgentClient } from "@/contracts/agent.contract";
import type { FeaturedScenarioClient } from "@/contracts/featured-scenario.contract";
import type { AITextClient } from "@/contracts/ai-text.contract";
import type { ApiKeyClient } from "@/contracts/api-key.contract";
import type { AuthClient } from "@/contracts/auth.contract";
import type { CareerClient } from "@/contracts/career.contract";
import type { ChatClient } from "@/contracts/chat.contract";
import type { CreditClient } from "@/contracts/credit.contract";
import type { DeliverablesClient } from "@/contracts/deliverables.contract";
import type { KnowledgeClient } from "@/contracts/knowledge.contract";
import type { McpClient } from "@/contracts/mcp.contract";
import type { MemoryClient } from "@/contracts/memory.contract";
import type { ModelClient } from "@/contracts/model.contract";
import type { ProjectClient } from "@/contracts/project.contract";
import type { ScheduleClient } from "@/contracts/schedule.contract";
import type { SkillClient } from "@/contracts/skill.contract";
import type { TaskClient } from "@/contracts/task.contract";
import type { TeamClient } from "@/contracts/team.contract";
import type { UploadClient } from "@/contracts/upload.contract";
import type { UserClient } from "@/contracts/user.contract";
import type { WorkbenchClient } from "@/contracts/workbench.contract";

interface Clients {
  auth: AuthClient;
  agent: AgentClient;
  agentTeam?: AgentTeamClient; // web-only initially; desktop degrades to "coming soon"
  featuredScenario?: FeaturedScenarioClient; // web-only initially; section hidden on desktop
  agentPrompt?: AgentPromptClient;
  aiText?: AITextClient;
  chat: ChatClient;
  user: UserClient;
  apiKey: ApiKeyClient;
  project: ProjectClient;
  schedule?: ScheduleClient; // web-only initially; desktop wiring lands in Phase 4
  task: TaskClient;
  team?: TeamClient; // web-only initially; desktop wires only if chat team feature lands
  model: ModelClient;
  mcp: McpClient;
  skill: SkillClient;
  credit: CreditClient;
  knowledge?: KnowledgeClient; // web-only initially; desktop wiring deferred
  memory?: MemoryClient; // web-only initially; desktop wiring deferred (fs store already runs on desktop)
  deliverables: DeliverablesClient;
  workbench?: WorkbenchClient; // web-only initially; desktop wiring deferred (see north-star)
  career?: CareerClient; // web-only initially; shares the recruiting domain with workbench
  upload?: UploadClient; // web-only (admin pages); not wired on desktop
  // Host-provided EXTENSION clients (web-only): the admin surface lives in
  // @aibuddy/web-admin, which owns their concrete types (AdminClient / RbacClient) and
  // supplies typed useAdminClient / useRbacClient accessors. app keeps these slots
  // untyped so it stays admin-agnostic and the app ↛ admin dependency wall holds.
  admin?: unknown;
  rbac?: unknown;
}

const ClientContext = createContext<Clients | null>(null);

export function ClientProvider({ clients, children }: { clients: Clients; children: React.ReactNode }) {
  return <ClientContext.Provider value={clients}>{children}</ClientContext.Provider>;
}

/**
 * Raw service bag accessor. Exported so packages that own host-provided extension
 * clients (e.g. @aibuddy/web-admin, web-only) can read their untyped slot and cast it
 * to the concrete contract type they own — without app depending on those packages.
 */
export function useClients() {
  const ctx = useContext(ClientContext);
  if (!ctx) throw new Error("ClientProvider not found");
  return ctx;
}

export const useAuthClient = () => useClients().auth;
export const useAgentClient = () => useClients().agent;
/** Agent-team ("专家团") client if the platform provides it (web), else `undefined`
 *  (desktop). The 专家团 catalogue is web-only for now; callers degrade gracefully. */
export const useAgentTeamClientOptional = () => useClients().agentTeam;
/** Featured-scenario client if the platform provides it (web), else `undefined`. */
export const useFeaturedScenarioClientOptional = () => useClients().featuredScenario;
export function useAITextClient() {
  const clients = useClients();
  if (!clients.aiText) throw new Error("AITextClient is not available on this platform");
  return clients.aiText;
}
export function useAgentPromptClient() {
  const clients = useClients();
  if (!clients.agentPrompt) throw new Error("AgentPromptClient is not available on this platform");
  return clients.agentPrompt;
}
export const useChatClient = () => useClients().chat;
export const useUserClient = () => useClients().user;
export const useApiKeyClient = () => useClients().apiKey;
export const useProjectClient = () => useClients().project;
export function useScheduleClient() {
  const clients = useClients();
  if (!clients.schedule) throw new Error("ScheduleClient is not available on this platform");
  return clients.schedule;
}
export const useTaskClient = () => useClients().task;
export function useTeamClient() {
  const clients = useClients();
  if (!clients.team) throw new Error("TeamClient is not available on this platform");
  return clients.team;
}
export const useModelClient = () => useClients().model;
export const useMcpClient = () => useClients().mcp;
export const useSkillClient = () => useClients().skill;
export const useCreditClient = () => useClients().credit;
export function useKnowledgeClient() {
  const clients = useClients();
  if (!clients.knowledge) throw new Error("KnowledgeClient is not available on this platform");
  return clients.knowledge;
}
/**
 * Knowledge client if the platform provides it (web), else `undefined` (desktop).
 * For SHARED components that render on BOTH platforms (e.g. the composer's
 * CapabilityBar). The throwing `useKnowledgeClient` above stays for the web-only
 * knowledge surfaces; a shared component must use this and degrade when absent.
 */
export function useKnowledgeClientOptional() {
  return useClients().knowledge;
}
export function useMemoryClient() {
  const clients = useClients();
  if (!clients.memory) throw new Error("MemoryClient is not available on this platform");
  return clients.memory;
}
export const useDeliverablesClient = () => useClients().deliverables;
export function useWorkbenchClient() {
  const clients = useClients();
  if (!clients.workbench) throw new Error("WorkbenchClient is not available on this platform");
  return clients.workbench;
}
export function useCareerClient() {
  const clients = useClients();
  if (!clients.career) throw new Error("CareerClient is not available on this platform");
  return clients.career;
}
export function useUploadClient() {
  const clients = useClients();
  if (!clients.upload) throw new Error("UploadClient is only available on web platform");
  return clients.upload;
}
/**
 * Upload client if the platform provides it (web), else `undefined` (desktop).
 * For SHARED components rendered on BOTH platforms (e.g. the expert editor's
 * avatar uploader). Degrade to initials/gradient when absent; the throwing
 * `useUploadClient` above stays for web-only surfaces.
 */
export function useUploadClientOptional() {
  return useClients().upload;
}

