import type { BrowserWindow } from "electron";

import {
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createChatService,
  createCreditService,
  createMcpService,
  createModelService,
  createNoOpMcpToolProvider,
  createProjectService,
  createSkillService,
  createTaskService,
  createTitleService,
  createUserService,
  skillRegistry,
} from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { createSafeStorageKeyEncryption } from "../infra/safe-storage-key-encryption";
import { createDesktopLogger } from "../lib/logger";
import { createAgentRepository } from "../repositories/agent-repository";
import { createApiKeyRepository } from "../repositories/api-key-repository";
import { createChatRepository } from "../repositories/chat-repository";
import { createCreditRepository } from "../repositories/credit-repository";
import { createMcpRepository } from "../repositories/mcp-repository";
import { createModelRepository } from "../repositories/model-repository";
import { createProjectRepository } from "../repositories/project-repository";
import { createSkillRepository } from "../repositories/skill-repository";
import { createTaskRepository } from "../repositories/task-repository";
import { createUserRepository } from "../repositories/user-repository";
import { createDesktopApiKeyValidator } from "../validators/api-key-validator";
import { registerAgentCrudHandlers } from "./agent-crud-handler";
import { registerAgentHandlers } from "./agent-handler";
import { registerApiKeyHandlers } from "./api-key-handler";
import { registerChatHandlers } from "./chat-handler";
import { registerCreditHandlers } from "./credit-handler";
import { registerMcpHandlers } from "./mcp-handler";
import { registerModelHandlers } from "./model-handler";
import { registerProjectHandlers } from "./project-handler";
import { registerSkillHandlers } from "./skill-handler";
import { registerTaskHandlers } from "./task-handler";
import { registerUserHandlers } from "./user-handler";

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

  // Create shared services (from @zapvol/backend)
  const log = createDesktopLogger("desktop");
  skillRegistry.setLogger(log);
  const taskService = createTaskService(taskRepo, log);
  const titleService = createTitleService(taskRepo, log);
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
  const agentConfigService = createAgentConfigService(modelService, agentService, createNoOpMcpToolProvider(), log);

  // Register handlers (IPC glue → shared service)
  registerTaskHandlers(taskService);
  registerAgentCrudHandlers(agentService);
  registerAgentHandlers(taskService, titleService, apiKeyService, agentConfigService, log, getWindow);
  registerApiKeyHandlers(apiKeyService);
  registerChatHandlers(chatService);
  registerCreditHandlers(creditService);
  registerProjectHandlers(projectService);
  registerUserHandlers(userService);
  registerMcpHandlers(mcpService);
  registerModelHandlers(modelService, db);
  registerSkillHandlers(skillService, db);
}
