import { serve } from "@hono/node-server";
import { cors } from "hono/cors";

import {
  getLogger,
  type AgentService,
  type ApiKeyService,
  type ChatRepository,
  type CreditService,
  type KanbanService,
  type ProjectService,
  type ScheduleFireHandler,
  type ScheduleService,
  type SkillService,
  type UserService,
} from "@aibuddy/backend";
import { createApp, type AuthUser } from "@aibuddy/http";

/**
 * In-process HTTP layer for desktop — the SAME `createApp` the server uses,
 * assembled over SQLite-backed services and served on a loopback port.
 *
 * Additive: this runs alongside the existing IPC handlers. The renderer keeps
 * using IPC until the Stage 6 cutover switches it to `createApiClient(loopback)`.
 *
 * Desktop capability subset — omits the deps for preference / prompt-versioning
 * / MCP live-connection / schedules-vs-nothing / teams, so createApp simply does
 * not mount those routes (see AppRouteDeps optional fields).
 */
export interface LocalApiServices {
  projectService: ProjectService;
  userService: UserService;
  apiKeyService: ApiKeyService;
  creditService: CreditService;
  kanbanService: KanbanService;
  agentService: AgentService;
  skillService: SkillService;
  chatRepo: ChatRepository;
  scheduleService: ScheduleService;
  scheduleFireHandler: ScheduleFireHandler;
}

/** Fixed loopback port for the desktop API. Renderer will target this at cutover. */
export const LOCAL_API_PORT = 8003;

/** Renderer dev origin (Vite) — CORS allowance for the dev loopback path. */
const RENDERER_DEV_ORIGIN = "http://localhost:8002";

/**
 * Desktop is single-user; every request resolves to this fixed identity. Same
 * `AuthUser` shape the server produces from a JWT, so all downstream code is one
 * path. (id matches the IPC handlers' LOCAL_USER_ID.)
 */
const LOCAL_USER: AuthUser = {
  id: "local-user",
  email: "local@aibuddy.app",
  name: "Local User",
  image: null,
  emailVerified: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

export function startLocalApiServer(services: LocalApiServices) {
  const log = getLogger("local-api-server");

  const app = createApp({
    authenticate: () => LOCAL_USER,
    // No role-gated routes on desktop, so no getUserRoles.
    middleware: [cors({ origin: RENDERER_DEV_ORIGIN, credentials: true })],
    routes: {
      projectService: services.projectService,
      userService: services.userService,
      apiKeyService: services.apiKeyService,
      creditService: services.creditService,
      kanbanService: services.kanbanService,
      agentService: services.agentService,
      skillService: services.skillService,
      chatRepo: services.chatRepo,
      nudgeScheduler: null,
      scheduleService: services.scheduleService,
      scheduleFireHandler: services.scheduleFireHandler,
    },
  });

  const server = serve({ fetch: app.fetch, port: LOCAL_API_PORT }, (info) => {
    log.info("local-api.started", { port: info.port });
  });

  // serve()'s listen error is async (emitted on the server), so the caller's
  // sync try/catch can't see it. Handle it here so a stale-process port clash
  // (EADDRINUSE) degrades to a logged warning instead of crashing the app.
  server.on("error", (err: NodeJS.ErrnoException) => {
    log.error("local-api.listen_failed", { port: LOCAL_API_PORT, code: err.code, error: err.message });
  });

  return server;
}
