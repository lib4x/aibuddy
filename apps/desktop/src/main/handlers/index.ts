import path from "node:path";
import { app } from "electron";

import {
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createChatService,
  createCreditService,
  createDeliveryService,
  createFsSkillStorage,
  createLocalFileStorage,
  createMcpClientManager,
  createMcpService,
  createMcpToolProvider,
  createModelService,
  createProjectService,
  createSkillService,
  createTaskService,
  createTitleService,
  createUserService,
} from "@aibuddy/core";
import { createKnowledgeService } from "@aibuddy/knowledge";
import { setLogger } from "@aibuddy/logger";
import { createInMemorySkillMetaCache, skillRegistry, type SkillMetadata } from "@aibuddy/skill";

import type { DesktopDatabase } from "../db";
import { createSafeStorageKeyEncryption } from "../infra/safe-storage-key-encryption";
import { createDesktopLogger } from "../lib/logger";
import { createAgentRepository } from "../repositories/agent-repository";
import { createApiKeyRepository } from "../repositories/api-key-repository";
import { createChatRepository } from "../repositories/chat-repository";
import { createCreditRepository } from "../repositories/credit-repository";
import { createDeliveryRepository } from "../repositories/delivery-repository";
import { createKnowledgeRepository } from "../repositories/knowledge-repository";
import { createMcpRepository } from "../repositories/mcp-repository";
import { createModelRepository } from "../repositories/model-repository";
import { createProjectRepository } from "../repositories/project-repository";
import { createSkillRepository } from "../repositories/skill-repository";
import { createTaskRepository } from "../repositories/task-repository";
import { createUserRepository } from "../repositories/user-repository";
import { installDesktopTeamWakeBridge } from "../services/team-wake-bridge";
import { createDesktopTeamSubsystem } from "../services/team-wiring";
import { createDesktopApiKeyValidator } from "../validators/api-key-validator";
import { createDesktopWsHub } from "../ws-hub";
import { registerAgentCrudHandlers } from "./agent-crud-handler";
import { createDesktopTaskStreamer } from "./agent-stream";
import { createDesktopChatOrchestrator } from "./chat-orchestrator";
import { registerDeliverablesHandlers } from "./deliverables-handler";
import { buildDesktopScheduleSubsystem } from "./schedule-wiring";
import { registerTaskHandlers } from "./task-handler";

export function registerAllHandlers(db: DesktopDatabase) {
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

  // Create shared services (from @aibuddy/core)
  const log = createDesktopLogger("desktop");

  // Install the ambient logger for @aibuddy/core before any backend service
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
  const creditService = createCreditService(creditRepo);
  const projectService = createProjectService(projectRepo);
  const userService = createUserService(userRepo);
  const mcpService = createMcpService(mcpRepo);
  // Real MCP connection manager (shared @aibuddy/core, @ai-sdk/mcp). On desktop
  // this is the STDIO path: user-installed servers like `npx chrome-devtools-mcp`
  // are spawned as child processes — a capability web fundamentally cannot have.
  const mcpClientManager = createMcpClientManager();
  const modelService = createModelService(modelRepo, apiKeyService);
  const skillService = createSkillService(skillRepo);
  // Knowledge base — SQLite-backed. No summarizer on desktop yet (summaries are
  // authored during review); a BYOK summarizer can be wired later.
  const knowledgeService = createKnowledgeService(createKnowledgeRepository(db));
  const deliveryService = createDeliveryService(
    createDeliveryRepository(db),
    createLocalFileStorage({ root: path.join(app.getPath("userData"), "files") }),
  );
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createMcpToolProvider(mcpService, mcpClientManager),
  );

  // Chat streaming over the loopback WebSocket (mounted in local-api-server). The
  // orchestrator hosts core's runChatTurn and broadcasts frames via the wsHub;
  // 1:1 conversations only (no teams/HITL/resume) — see chat-orchestrator.ts.
  const chatService = createChatService(chatRepo);
  const wsHub = createDesktopWsHub();
  // Agent Team subsystem — in-memory coordinator/execution/bus + the member-wake
  // runtime and member→chat sink over the desktop chat repo + loopback ws-hub.
  // Registered eagerly so the wake router can attach before the first team turn.
  const teamSubsystem = createDesktopTeamSubsystem({
    db,
    chatRepo,
    creditService,
    agentConfigService,
    wsHub,
    log,
  });
  teamSubsystem.ensureRegistered();
  const chatOrchestrator = createDesktopChatOrchestrator({
    db,
    chatService,
    agentService,
    agentConfigService,
    deliveryService,
    apiKeyService,
    wsHub,
    log,
    setupTeamContext: teamSubsystem.setupTeamContext,
  });
  // Team wake router — routes team events (member delivered, task failed) to the
  // coordinator's re-run + pushes team:state-update frames. Services are already
  // registered above, so the registry.get() inside is satisfied.
  installDesktopTeamWakeBridge({ db, chatOrchestrator, wsHub });

  // Agent execution host — exposes runTaskStream (mounted on the loopback as
  // POST /api/tasks/:id/messages), resumeStream / getStreamStatus (reconnect) +
  // runInBackground (schedule fires). Built before the task IPC handlers because
  // those surface its streamStatus (resume decision) + abort (explicit Stop).
  const taskStreamer = createDesktopTaskStreamer(
    taskService,
    titleService,
    agentConfigService,
    deliveryService,
    log,
    db,
  );
  // Register handlers (IPC glue → shared service)
  registerTaskHandlers(taskService, taskStreamer);
  registerAgentCrudHandlers(agentService);
  // NOTE: project / api-key / credit / skill IPC handlers removed —
  // those domains are served by the loopback HTTP layer (createApp) now.
  // NOTE: chat + user + mcp + model IPC handlers removed — those domains are
  // served by the loopback HTTP layer (createApp) now. mcp works on desktop
  // because a real @aibuddy/core mcpClientManager (stdio-capable) is injected,
  // so /api/mcp-servers mounts. Desktop clients keep only genuine gaps local:
  // user (password/search/avatar-upload/prefs) and chat (channels/prefs).
  registerDeliverablesHandlers(deliveryService);

  // Schedule subsystem — in-process polling. Each fire creates a task and runs it
  // in the main process via taskStreamer.runInBackground (no renderer round-trip).
  // CRUD is served by the loopback HTTP layer (createApp); the subsystem stays
  // for the poller + fireHandler (its service/fireHandler feed createApp too).
  const scheduleSubsystem = buildDesktopScheduleSubsystem(db, taskService, taskStreamer.runInBackground);
  void scheduleSubsystem.start();

  // Expose the services the in-process HTTP layer (createApp / loopback) reuses,
  // so the loopback API and the IPC handlers share one instance each. Additive:
  // the IPC handlers above keep working; the loopback runs alongside them.
  return {
    projectService,
    userService,
    apiKeyService,
    creditService,
    deliveryService,
    agentService,
    modelService,
    mcpService,
    mcpClient: mcpClientManager,
    skillService,
    chatRepo,
    wsHub,
    chatOrchestrator,
    scheduleService: scheduleSubsystem.service,
    scheduleFireHandler: scheduleSubsystem.fireHandler,
    taskStreamer,
    knowledgeService,
  };
}
