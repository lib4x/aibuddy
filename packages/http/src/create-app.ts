import { Hono, type MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import { ADMIN_RESOURCE_BINDINGS } from "@aibuddy/common";
import type {
  AgentPromptService,
  AgentService,
  AgentTeamService,
  ApiKeyService,
  ChatRepository,
  CreditService,
  DeliveryService,
  FeaturedScenarioService,
  McpService,
  ModelService,
  NudgeScheduler,
  PreferenceService,
  ProjectService,
  ScheduleFireHandler,
  ScheduleService,
  SkillService,
  UserService,
} from "@aibuddy/core";
import type { KnowledgeService } from "@aibuddy/knowledge";

import { globalErrorHandler } from "./error-handler";
import { makeH } from "./h";
import { RequestContext } from "./request-context";
import { makeRequireAuth } from "./require-auth";
import { createAgentTeamsRoute } from "./routes/agent-teams";
import { createAgentsRoute } from "./routes/agents";
import { createApiKeysRoute } from "./routes/api-keys";
import { createChatsRoute } from "./routes/chats";
import { createCreditsRoute } from "./routes/credits";
import { createDeliverablesRoute } from "./routes/deliverables";
import { createFeaturedScenariosRoute } from "./routes/featured-scenarios";
import { createKnowledgeRoute } from "./routes/knowledge";
import { createMcpServersRoute, type McpClientBridge } from "./routes/mcp-servers";
import { createModelsRoute } from "./routes/models";
import { createProjectsRoute } from "./routes/projects";
import { createSchedulesRoute } from "./routes/schedules";
import { createSkillsRoute } from "./routes/skills";
import { createTeamsRoute } from "./routes/teams";
import { createUsersRoute } from "./routes/users";
import type { AppEnv, Authenticate, GetUserRoles } from "./types";

/**
 * Dependencies for the shared route factories — the services / repos / infra
 * each app builds over its own storage + platform bits and injects here.
 */
export interface AppRouteDeps {
  // Core — every platform provides these.
  projectService: ProjectService;
  userService: UserService;
  apiKeyService: ApiKeyService;
  creditService: CreditService;
  agentService: AgentService;
  modelService: ModelService;
  skillService: SkillService;
  chatRepo: ChatRepository;
  nudgeScheduler: NudgeScheduler | null;

  // Optional capabilities — a platform that lacks one omits its dep, and the
  // corresponding route (or sub-feature) is simply not mounted. This is how
  // platform capability subsets are expressed (e.g. current desktop has no
  // preference store / prompt versioning / MCP client / schedules / teams).
  preferenceService?: PreferenceService;
  agentPromptService?: AgentPromptService;
  agentTeamService?: AgentTeamService;
  featuredScenarioService?: FeaturedScenarioService;
  deliveryService?: DeliveryService;
  mcpService?: McpService;
  mcpClient?: McpClientBridge;
  scheduleService?: ScheduleService;
  scheduleFireHandler?: ScheduleFireHandler;
  getTeamSnapshot?: (teamId: string) => Promise<unknown>;
  knowledgeService?: KnowledgeService;
}

export interface AppDeps {
  /** server: verifyJwt · desktop: fixed local user. The one request-path difference. */
  authenticate: Authenticate;
  /** Role lookup for role-gated routes. Omit on platforms that never hit them. */
  getUserRoles?: GetUserRoles;
  getUserPermissions?: GetUserRoles;
  /**
   * Extra global middleware applied (in order) after the built-in request context —
   * e.g. the app's logger middleware and CORS.
   */
  middleware?: MiddlewareHandler<AppEnv>[];
  routes: AppRouteDeps;
}

// Request context (ALS) — wraps every request so downstream code + logger can
// read the traceId. Built-in and first, so injected middleware (logger) sees it.
const requestContext = createMiddleware<AppEnv>(async (c, next) => {
  const traceId = c.req.header("x-trace-id") || RequestContext.newTraceId();
  return RequestContext.run({ traceId }, async () => {
    c.header("x-trace-id", traceId);
    await next();
  });
});

/**
 * Build the shared Hono app: global middleware, error handler, and every
 * transport-neutral route factory. Both platforms call this; the caller then
 * mounts its platform-specific routes (auth, tasks, uploads, /ws, …) on the
 * returned instance before serving.
 */
export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const h = makeH({
    authenticate: deps.authenticate,
    getUserRoles: deps.getUserRoles,
    getUserPermissions: deps.getUserPermissions,
  });
  const requireAuth = makeRequireAuth(deps.authenticate);

  // Global middleware — request context first, then injected (logger, cors).
  app.use("*", requestContext);
  for (const mw of deps.middleware ?? []) app.use("*", mw);

  // Global error handler — AppError → err() response.
  app.onError(globalErrorHandler);

  const r = deps.routes;

  // Core routes — always mounted.
  app.route("/api/projects", createProjectsRoute({ h, service: r.projectService }));
  app.route("/api/users", createUsersRoute({ h, userService: r.userService, preferenceService: r.preferenceService }));
  app.route("/api/api-keys", createApiKeysRoute({ h, service: r.apiKeyService }));
  app.route("/api/credits", createCreditsRoute({ h, service: r.creditService }));
  app.route(
    ADMIN_RESOURCE_BINDINGS.agents.path,
    createAgentsRoute({
      h,
      service: r.agentService,
      promptService: r.agentPromptService,
      getUserRoles: deps.getUserRoles,
      getUserPermissions: deps.getUserPermissions,
    }),
  );
  // Agent-team ("专家团") catalogue — optional (mounted only where a team
  // service is injected; current desktop omits it).
  if (r.agentTeamService) {
    app.route(
      ADMIN_RESOURCE_BINDINGS.agentTeams.path,
      createAgentTeamsRoute({
        h,
        service: r.agentTeamService,
        getUserRoles: deps.getUserRoles,
        getUserPermissions: deps.getUserPermissions,
      }),
    );
  }
  if (r.featuredScenarioService) {
    app.route("/api/featured-scenarios", createFeaturedScenariosRoute({ h, service: r.featuredScenarioService }));
  }
  app.route("/api/models", createModelsRoute({ h, service: r.modelService }));
  app.route("/api/skills", createSkillsRoute({ h, requireAuth, service: r.skillService }));
  app.route(
    "/api/chats",
    createChatsRoute({
      h,
      chatRepo: r.chatRepo,
      preferenceService: r.preferenceService,
      nudgeScheduler: r.nudgeScheduler,
    }),
  );

  // Optional-capability routes — mounted only when the platform provides the dep.
  if (r.deliveryService) {
    app.route("/api/deliverables", createDeliverablesRoute({ h, requireAuth, service: r.deliveryService }));
  }
  if (r.mcpService && r.mcpClient) {
    app.route("/api/mcp-servers", createMcpServersRoute({ h, service: r.mcpService, mcpClient: r.mcpClient }));
  }
  if (r.scheduleService && r.scheduleFireHandler) {
    app.route(
      "/api/schedules",
      createSchedulesRoute({ h, scheduleService: r.scheduleService, fireHandler: r.scheduleFireHandler }),
    );
  }
  if (r.getTeamSnapshot) {
    app.route("/api/teams", createTeamsRoute({ h, getTeamSnapshot: r.getTeamSnapshot }));
  }
  // Knowledge auth needs role lookup (system scope = admin) — only mount when the
  // platform provides both the service and a role source.
  if (r.knowledgeService && deps.getUserRoles) {
    app.route(
      ADMIN_RESOURCE_BINDINGS.knowledge.path,
      createKnowledgeRoute({
        h,
        requireAuth,
        service: r.knowledgeService,
        getUserRoles: deps.getUserRoles,
        getUserPermissions: deps.getUserPermissions,
      }),
    );
  }

  return app;
}
