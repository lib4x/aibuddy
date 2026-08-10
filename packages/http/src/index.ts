// @aibuddy/http — shared HTTP layer (Hono routes + h() wrapper + createApp factory)
// consumed by apps/server (standalone HTTP) and apps/desktop (in-process via loopback).
//
// Populated incrementally per the migration plan:
//   Stage 2 — transport-neutral primitives (h, error-handler, request-context, types, middleware) ✅
//   Stage 3 — route factories (createXxxRoute(deps))
//   Stage 4 — createApp(deps)
export type { AuthUser, AppEnv, App, Authenticate, GetUserRoles } from "./types";
export { RequestContext, type RequestContextData } from "./request-context";
export { globalErrorHandler } from "./error-handler";
export { makeRequireAuth, type RequireAuth } from "./require-auth";
export { makeRequireRoles } from "./require-roles";
export { makeH, type HDeps, type H } from "./h";

// ── Route factories (Stage 3) ──
export { createProjectsRoute, type ProjectsRouteDeps } from "./routes/projects";
export { createUsersRoute, type UsersRouteDeps } from "./routes/users";
export { createApiKeysRoute, type ApiKeysRouteDeps } from "./routes/api-keys";
export { createCreditsRoute, type CreditsRouteDeps } from "./routes/credits";
export { createKanbanRoute, type KanbanRouteDeps } from "./routes/kanban";
export { createAgentPromptsRoute, type AgentPromptsRouteDeps } from "./routes/agent-prompts";
export { createAgentsRoute, type AgentsRouteDeps } from "./routes/agents";
export { createSkillsRoute, type SkillsRouteDeps } from "./routes/skills";
export { createMcpServersRoute, type McpServersRouteDeps, type McpClientBridge } from "./routes/mcp-servers";
export { createChatsRoute, type ChatsRouteDeps } from "./routes/chats";
export { createSchedulesRoute, type SchedulesRouteDeps } from "./routes/schedules";
export { createTeamsRoute, type TeamsRouteDeps } from "./routes/teams";

// ── App factory (Stage 4) ──
export { createApp, type AppDeps, type AppRouteDeps } from "./create-app";
