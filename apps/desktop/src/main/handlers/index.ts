import path from "node:path";
import { app, type BrowserWindow } from "electron";

import type { AppMessage } from "@aibuddy/common";
import {
  createAgentRuntimeService,
  createAgentService,
  createApiKeyService,
  createBoardHooksRegistry,
  createBrowserBridgePool,
  createChatService,
  createCreditService,
  createDeliveryService,
  createFsSkillStorage,
  createInMemorySkillMetaCache,
  createKanbanService,
  createMcpService,
  createModelService,
  createNoOpMcpToolProvider,
  createProjectService,
  createSkillService,
  createTaskService,
  createTitleService,
  createUserService,
  registerHrHooks,
  registerSalesHooks,
  setLogger,
  skillRegistry,
  type SkillMetadata,
} from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { createBrowserBridgeServer } from "../infra/browser-bridge-server";
import { createDesktopPairingValidator, ensureDesktopPairingToken } from "../infra/browser-pairing";
import { createLocalFileStorage } from "../infra/local-file-storage";
import { createSafeStorageKeyEncryption } from "../infra/safe-storage-key-encryption";
import { createDesktopLogger } from "../lib/logger";
import { createAgentRepository } from "../repositories/agent-repository";
import { createApiKeyRepository } from "../repositories/api-key-repository";
import { createChatRepository } from "../repositories/chat-repository";
import { createCreditRepository } from "../repositories/credit-repository";
import { createDeliveryRepository } from "../repositories/delivery-repository";
import { createKanbanRepository } from "../repositories/kanban-repository";
import { createMcpRepository } from "../repositories/mcp-repository";
import { createModelRepository } from "../repositories/model-repository";
import { createProjectRepository } from "../repositories/project-repository";
import { createSkillRepository } from "../repositories/skill-repository";
import { createTaskRepository } from "../repositories/task-repository";
import { createUserRepository } from "../repositories/user-repository";
import { createDesktopApiKeyValidator } from "../validators/api-key-validator";
import { registerAgentCrudHandlers } from "./agent-crud-handler";
import { registerAgentHandlers } from "./agent-handler";
import { registerBrowserExtensionHandlers } from "./browser-extension-handler";
import { registerChatHandlers } from "./chat-handler";
import { registerDeliverablesHandlers } from "./deliverables-handler";
import { registerMcpHandlers } from "./mcp-handler";
import { registerModelHandlers } from "./model-handler";
import { buildDesktopScheduleSubsystem } from "./schedule-wiring";
import { registerTaskHandlers } from "./task-handler";
import { registerUserHandlers } from "./user-handler";

const LOCAL_USER_ID = "local-user";

export function registerAllHandlers(db: DesktopDatabase, getWindow: () => BrowserWindow | null) {
  // Create repositories
  const taskRepo = createTaskRepository(db);
  const agentRepo = createAgentRepository(db);
  const apiKeyRepo = createApiKeyRepository(db);
  const chatRepo = createChatRepository(db);
  const creditRepo = createCreditRepository();
  const projectRepo = createProjectRepository(db);
  const userRepo = createUserRepository(db);
  const mcpRepo = createMcpRepository(db);
  const modelRepo = createModelRepository(db);
  const skillRepo = createSkillRepository(db);
  const kanbanRepo = createKanbanRepository(db);

  // Create shared services (from @aibuddy/backend)
  const log = createDesktopLogger("desktop");

  // Install the ambient logger for @aibuddy/backend before any backend service
  // is created below. Migrated modules take their logger via getLogger("module")
  // instead of a threaded `log` param; this hands them the desktop console impl.
  setLogger(createDesktopLogger("backend"));

  // Wire the skill subsystem with FS-backed storage + in-memory cache.
  // System skills come from the app bundle (or SKILLS_DIR override during
  // development); user skills live under `{userData}/user-skills`. Desktop is
  // single-user, so we collapse the userId segment via `flatUserDir: true`.
  const systemSkillsDir = process.env.SKILLS_DIR
    ? process.env.SKILLS_DIR
    : app.isPackaged
      ? path.join(process.resourcesPath, "skills")
      : path.resolve(app.getAppPath(), "../../skills");
  const userSkillsDir = path.join(app.getPath("userData"), "user-skills");
  skillRegistry.configure({
    storage: createFsSkillStorage({
      systemDir: systemSkillsDir,
      userBaseDir: userSkillsDir,
      flatUserDir: true,
    }),
    cache: createInMemorySkillMetaCache<SkillMetadata>(),
    logger: log,
  });
  void skillRegistry.init({ kind: "system" });
  // Artifact read accepts a sandbox-host id that may be a chat conversation id
  // (chat deliverables) as well as a task id — authorize against either.
  const taskService = createTaskService(taskRepo, {
    verifyConversationAccess: async (userId, id) => Boolean(await chatRepo.get(userId, id)),
  });
  const titleService = createTitleService(taskRepo);
  const agentService = createAgentService(agentRepo);
  const apiKeyService = createApiKeyService(
    apiKeyRepo,
    createSafeStorageKeyEncryption(),
    createDesktopApiKeyValidator(),
  );
  const chatService = createChatService(chatRepo);
  const creditService = createCreditService(creditRepo);
  const projectService = createProjectService(projectRepo);
  const userService = createUserService(userRepo);
  const mcpService = createMcpService(mcpRepo);
  const modelService = createModelService(modelRepo, apiKeyService);
  const skillService = createSkillService(skillRepo);
  // Kanban — `onCardMoved` hooks. Composition root for per-template side
  // effects:
  // - Sales: closed_won spawns onboarding agent task; closed_lost logs only
  // - HR: placed spawns placement-closeout agent task; declined logs only
  // Mirror server-side: `apps/server/src/routes/kanban.ts`.
  const kanbanHooks = createBoardHooksRegistry();
  registerSalesHooks(kanbanHooks, { taskService });
  registerHrHooks(kanbanHooks, { taskService });
  const kanbanService = createKanbanService(kanbanRepo, kanbanHooks);
  const deliveryService = createDeliveryService(createDeliveryRepository(db), createLocalFileStorage());
  const agentRuntimeService = createAgentRuntimeService(modelService, agentService, createNoOpMcpToolProvider());

  // Browser Extension bridge — local WS server on loopback, pairing-token authenticated.
  // Pool creation is sync; ws-server listen + pairing token read are async and run in background.
  const browserBridgePool = createBrowserBridgePool({
    logger: createDesktopLogger("browser-bridge-pool"),
  });
  void (async () => {
    try {
      const token = await ensureDesktopPairingToken(app.getPath("userData"), log);
      const server = createBrowserBridgeServer({
        pool: browserBridgePool,
        validator: createDesktopPairingValidator({ token, localUserId: LOCAL_USER_ID }),
        logger: createDesktopLogger("browser-bridge-server"),
      });
      await server.start();
    } catch (err) {
      log.error("browser-bridge.startup_failed", { error: err });
    }
  })();

  // Page-triggered task entrypoint (Cmd+K from extension → backend task).
  //
  // Desktop MVP scope: persist the task with the composed initial message and push
  // `task_started` to the extension. Actual agent execution still happens via the
  // existing `agent:run` IPC flow when the user opens the task in the desktop app.
  // A later round will wire automatic in-process execution equivalent to the server
  // side's task-orchestrator handoff.
  browserBridgePool.setOnUserTaskTrigger((userId, event) => {
    void (async () => {
      try {
        const messageText = [
          `[Triggered from ${event.pageDomain} — ${event.pageUrl}]`,
          `[Page title: ${event.pageTitle || "(untitled)"}]`,
          event.selection ? `[Selected text: ${event.selection.slice(0, 400)}]` : null,
          "",
          event.prompt,
        ]
          .filter((line): line is string => line !== null)
          .join("\n");
        const message: AppMessage = {
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: messageText }],
        };
        const created = await taskService.create(userId, { message });
        browserBridgePool.push(userId, { type: "task_started", taskId: created.id });
        log.info("browser-task.desktop.created", { userId, taskId: created.id });
      } catch (err) {
        log.error("browser-task.desktop.trigger_failed", { userId, error: err });
        browserBridgePool.push(userId, {
          type: "task_failed",
          taskId: crypto.randomUUID(),
          error: { code: "internal_error", message: err instanceof Error ? err.message : String(err) },
        });
      }
    })();
  });

  // Register handlers (IPC glue → shared service)
  registerTaskHandlers(taskService);
  registerAgentCrudHandlers(agentService);
  registerAgentHandlers(
    taskService,
    titleService,
    apiKeyService,
    agentRuntimeService,
    browserBridgePool,
    kanbanService,
    deliveryService,
    log,
    getWindow,
    db,
  );
  // NOTE: project / api-key / credit / kanban / skill IPC handlers removed —
  // those domains are served by the loopback HTTP layer (createApp) now.
  registerChatHandlers(chatService);
  registerUserHandlers(userService);
  registerMcpHandlers(mcpService);
  registerModelHandlers(modelService, db);
  registerDeliverablesHandlers(deliveryService);
  registerBrowserExtensionHandlers(createDesktopLogger("browser-extension-handler"));

  // Schedule subsystem — in-process polling. Each fire creates a task and pushes
  // a `schedule:auto-run` event to the renderer, which dispatches `agent:run`.
  // CRUD is served by the loopback HTTP layer (createApp); the subsystem stays
  // for the poller + fireHandler (its service/fireHandler feed createApp too).
  const scheduleSubsystem = buildDesktopScheduleSubsystem(db, taskService, getWindow);
  void scheduleSubsystem.start();

  // Expose the services the in-process HTTP layer (createApp / loopback) reuses,
  // so the loopback API and the IPC handlers share one instance each. Additive:
  // the IPC handlers above keep working; the loopback runs alongside them.
  return {
    projectService,
    userService,
    apiKeyService,
    creditService,
    kanbanService,
    agentService,
    skillService,
    chatRepo,
    scheduleService: scheduleSubsystem.service,
    scheduleFireHandler: scheduleSubsystem.fireHandler,
  };
}
