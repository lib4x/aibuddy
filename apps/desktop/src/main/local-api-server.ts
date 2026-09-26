import { randomBytes, timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";

import {
  DESKTOP_LOOPBACK_HOST,
  DESKTOP_LOOPBACK_PORT,
  err,
  receivedMessageSchema,
  type WsClientMessage,
} from "@aibuddy/common";
import {
  type AgentService,
  type ApiKeyService,
  type ChatRepository,
  type CreditService,
  type DeliveryService,
  type McpClientManager,
  type McpService,
  type ModelService,
  type ProjectService,
  type ScheduleFireHandler,
  type ScheduleService,
  type SkillService,
  type UserService,
} from "@aibuddy/core";
import { createApp, type AppEnv, type AuthUser } from "@aibuddy/http";
import type { KnowledgeService } from "@aibuddy/knowledge";
import { getLogger } from "@aibuddy/logger";

import type { DesktopTaskStreamer } from "./handlers/agent-stream";
import type { DesktopChatOrchestrator } from "./handlers/chat-orchestrator";
import type { DesktopWsHub } from "./ws-hub";

/**
 * In-process HTTP layer for desktop — the SAME `createApp` the server uses,
 * assembled over SQLite-backed services and served on a loopback port.
 *
 * Additive: this runs alongside the existing IPC handlers. The renderer keeps
 * using IPC until the Stage 6 cutover switches it to `createApiClient(loopback)`.
 *
 * Desktop capability subset — omits the deps for preference / prompt-versioning
 * / teams, so createApp doesn't mount those routes. MCP IS mounted: desktop
 * injects a real stdio-capable `mcpClientManager` (see handlers/index.ts), which
 * is exactly the capability web can't have (spawning local MCP child processes).
 */
export interface LocalApiServices {
  projectService: ProjectService;
  userService: UserService;
  apiKeyService: ApiKeyService;
  creditService: CreditService;
  deliveryService: DeliveryService;
  agentService: AgentService;
  modelService: ModelService;
  mcpService: McpService;
  mcpClient: McpClientManager;
  skillService: SkillService;
  chatRepo: ChatRepository;
  knowledgeService: KnowledgeService;
  scheduleService: ScheduleService;
  scheduleFireHandler: ScheduleFireHandler;
  taskStreamer: DesktopTaskStreamer;
  wsHub: DesktopWsHub;
  chatOrchestrator: DesktopChatOrchestrator;
}

/** Fixed loopback port for the desktop API (single source of truth in @aibuddy/common). */
export const LOCAL_API_PORT = DESKTOP_LOOPBACK_PORT;

/**
 * Per-launch secret every loopback request must carry. The port is reachable by any
 * local process and — through the browser — by any website (a multipart POST is a
 * CORS "simple" request that needs no preflight), while every request here acts as
 * the admin-granted local user. Only the renderer receives the token (preload →
 * `local-api:token`), so everything else gets a 401. Regenerated each launch; never
 * persisted by the main process.
 */
export const LOCAL_API_TOKEN = randomBytes(32).toString("base64url");

function isLaunchToken(provided: string | undefined): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(LOCAL_API_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Reject any request without the launch token: `Authorization: Bearer <token>`, or
 * `?token=` on the WebSocket upgrade (browsers can't set headers on one). CORS
 * preflights carry no credentials by design and pass through to the CORS middleware.
 */
const requireLaunchToken = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  const header = c.req.header("authorization");
  const provided = header?.startsWith("Bearer ")
    ? header.slice("Bearer ".length)
    : c.req.path === "/ws"
      ? c.req.query("token")
      : undefined;
  if (!isLaunchToken(provided)) return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
  await next();
});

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
    // Single-user desktop: the local user owns their own instance, so grant the
    // admin role. This lets the admin-gated agent create/delete routes work over
    // the loopback — there is no separate RBAC on desktop.
    getUserRoles: async () => ["admin"],
    middleware: [cors({ origin: RENDERER_DEV_ORIGIN, credentials: true }), requireLaunchToken],
    routes: {
      projectService: services.projectService,
      userService: services.userService,
      apiKeyService: services.apiKeyService,
      creditService: services.creditService,
      deliveryService: services.deliveryService,
      agentService: services.agentService,
      modelService: services.modelService,
      mcpService: services.mcpService,
      mcpClient: services.mcpClient,
      skillService: services.skillService,
      chatRepo: services.chatRepo,
      nudgeScheduler: null,
      scheduleService: services.scheduleService,
      scheduleFireHandler: services.scheduleFireHandler,
      knowledgeService: services.knowledgeService,
    },
  });

  // Desktop task streaming — the renderer's DefaultChatTransport POSTs here and
  // consumes the SSE response, exactly like web. The turn drains into an in-memory
  // buffer decoupled from this request, so a disconnect doesn't end it (stopping is
  // explicit via /abort); a reconnect replays via GET .../stream below.
  app.post("/api/tasks/:id/messages", async (c) => {
    const body = receivedMessageSchema.parse(await c.req.json());
    return services.taskStreamer.runTaskStream(c.req.param("id"), body);
  });
  // Resume an interrupted stream from the in-memory buffer; 204 when nothing to resume
  // (not found / already done), which the AI SDK resume protocol expects.
  app.get("/api/tasks/:id/stream", async (c) => {
    const response = await services.taskStreamer.resumeStream(c.req.param("id"));
    return response ?? c.body(null, 204);
  });

  // Chat streaming over WebSocket — the renderer's use-websocket connects to
  // ws://127.0.0.1:<LOCAL_API_PORT>/ws?token=<launch token>. Frames flow over the socket (no
  // IPC). Single-user, so the connection is the fixed LOCAL_USER. Mirrors the server's /ws
  // minus Redis / cross-process rooms. Tasks stream over SSE, not here.
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const { wsHub, chatOrchestrator } = services;

  function dispatchWs(connectionId: string, msg: WsClientMessage): void {
    switch (msg.type) {
      case "pong":
        break;
      case "join":
        wsHub.join(connectionId, msg.conversationId);
        break;
      case "leave":
        wsHub.leave(connectionId, msg.conversationId);
        break;
      case "typing":
        wsHub.broadcast(
          msg.conversationId,
          {
            type: "typing",
            conversationId: msg.conversationId,
            senderId: LOCAL_USER.id,
            senderType: "user",
            isTyping: msg.isTyping,
          },
          connectionId,
        );
        break;
      case "send_message":
        void chatOrchestrator
          .execute(LOCAL_USER.id, msg.conversationId, msg.content, msg.agentId, msg.files)
          .catch((err) =>
            wsHub.send(connectionId, {
              type: "error",
              code: "EXECUTION_ERROR",
              message: err instanceof Error ? err.message : "Failed to process message",
              conversationId: msg.conversationId,
            }),
          );
        break;
      case "abort":
        void chatOrchestrator.abort(LOCAL_USER.id, msg.conversationId).catch(() => {});
        break;
      case "chat:clear":
        void chatOrchestrator.clearConversation(LOCAL_USER.id, msg.conversationId).catch((err) =>
          wsHub.send(connectionId, {
            type: "error",
            code: "CLEAR_ERROR",
            message: err instanceof Error ? err.message : "Failed to clear conversation",
            conversationId: msg.conversationId,
          }),
        );
        break;
      default:
        // HITL (chat:tool:output), resume (chat:resume) and task WS (task:stream:*)
        // aren't supported on desktop — tasks stream over SSE; HITL/teams are web-only.
        wsHub.send(connectionId, { type: "error", code: "UNKNOWN_TYPE", message: "Unsupported message type" });
    }
  }

  app.get(
    "/ws",
    upgradeWebSocket(() => {
      let connectionId: string | undefined;
      return {
        onOpen(_evt, ws) {
          connectionId = crypto.randomUUID();
          wsHub.register(connectionId, ws, LOCAL_USER.id);
          log.info("ws.connected", { connectionId });
        },
        onMessage(evt) {
          if (!connectionId) return;
          let msg: WsClientMessage;
          try {
            const data = typeof evt.data === "string" ? evt.data : String(evt.data);
            msg = JSON.parse(data) as WsClientMessage;
          } catch {
            wsHub.send(connectionId, { type: "error", code: "INVALID_MESSAGE", message: "Malformed JSON" });
            return;
          }
          dispatchWs(connectionId, msg);
        },
        onClose() {
          if (connectionId) {
            wsHub.unregister(connectionId);
            log.info("ws.disconnected", { connectionId });
          }
        },
        onError() {
          if (connectionId) wsHub.unregister(connectionId);
        },
      };
    }),
  );

  const server = serve({ fetch: app.fetch, port: LOCAL_API_PORT, hostname: DESKTOP_LOOPBACK_HOST }, (info) => {
    log.info("local-api.started", { host: DESKTOP_LOOPBACK_HOST, port: info.port });
  });

  // serve()'s listen error is async (emitted on the server), so the caller's
  // sync try/catch can't see it. Handle it here so a stale-process port clash
  // (EADDRINUSE) degrades to a logged warning instead of crashing the app.
  server.on("error", (err: NodeJS.ErrnoException) => {
    log.error("local-api.listen_failed", { port: LOCAL_API_PORT, code: err.code, error: err.message });
  });

  // Attach the WS upgrade handler to the node server — must be after serve().
  injectWebSocket(server);

  return server;
}
