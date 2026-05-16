// Core
export { AppError } from "./app-error";
export { noopLogger, type Logger } from "./logger";

// ── Repository interfaces ──

export type { TaskRepository, TaskCreateExtras } from "./repositories/task-repository";
export type { ProjectRepository } from "./repositories/project-repository";
export type { AgentRepository } from "./repositories/agent-repository";
export type {
  AddMemberInput,
  AgentMemberInfo,
  ChannelMember,
  ChatMemberInfo,
  ChatRepository,
  CreateChannelInput,
  MembershipInfo,
  RemoveMemberInput,
  UpdateChannelInput,
} from "./repositories/chat-repository";
export type { UserRepository } from "./repositories/user-repository";
export type { ApiKeyRepository, ApiKeyRow } from "./repositories/api-key-repository";
export type { ModelRepository, TierConfigData } from "./repositories/model-repository";
export type {
  McpRepository,
  McpServerListData,
  McpServerToolsData,
  RawResolvedServer,
} from "./repositories/mcp-repository";
export type { CreditRepository, CreditBalance, LedgerEntry, Subscription } from "./repositories/credit-repository";
export type { SkillRepository, SkillEnabledRecord } from "./repositories/skill-repository";
export type { AgentPromptRepository } from "./repositories/agent-prompt-repository";
export type { UploadRepository, UploadInsert, UploadRecord } from "./repositories/upload-repository";
export type { ResourceRepository } from "./repositories/resource-repository";
export type { ActiveTaskSnapshot, TaskExecutionData } from "./repositories/task-repository";
export type {
  TeamRepository,
  StartMemberMessageInput,
  FinalizeMemberMessageInput,
} from "./repositories/team-repository";
export type {
  ScheduleRepository,
  NewScheduleData,
  UpdateScheduleData,
  MarkRunData,
  UpdateRunData,
} from "./repositories/schedule-repository";
export type {
  KanbanRepository,
  NewBoardData,
  NewCardData,
  UpdateCardPatch,
  CardPositionUpdate,
} from "./repositories/kanban-repository";

// ── Infrastructure interfaces ──

export type { JobQueue, JobEnqueueOptions } from "./infra/job-queue";
export { createInlineJobQueue } from "./infra/job-queue";
export type { Scheduler } from "./infra/scheduler";
export type { FileStorage, FileStorageResult } from "./infra/file-storage";
export type { SkillStorage, SkillRawEntry } from "./infra/skill-storage";
export type { SkillMetaCache } from "./infra/skill-meta-cache";
export { createInMemorySkillMetaCache } from "./infra/skill-meta-cache";
export { createFsSkillStorage, type FsSkillStorageOptions } from "./infra/fs-skill-storage";
export type { KeyEncryption } from "./infra/key-encryption";
export { createPlaintextKeyEncryption } from "./infra/key-encryption";
export type { OAuthTokenRefresher, OAuthTokens, OAuthRefreshResult } from "./infra/oauth-token-refresher";
export { createNoOpOAuthTokenRefresher } from "./infra/oauth-token-refresher";
export type { BrowserBridge, BrowserBridgeActionResult } from "./infra/browser-bridge";
export { createBrowserBridgeFromPool, createNoOpBrowserBridge } from "./infra/browser-bridge";
export type {
  BrowserBridgePool,
  BrowserBridgePoolOptions,
  BrowserBridgeSocket,
  UserTaskTriggerHandler,
} from "./infra/browser-bridge-pool";
export { createBrowserBridgePool } from "./infra/browser-bridge-pool";
export type { CredentialInjector } from "./services/mcp-service";
export type { TaskLock } from "./infra/task-lock";
export { createInMemoryTaskLock } from "./infra/task-lock";
export type { StreamBuffer, StreamStatus } from "./infra/stream-buffer";
export { createNoOpStreamBuffer } from "./infra/stream-buffer";
export type { AbortRegistry } from "./infra/abort-registry";
export { createInMemoryAbortRegistry } from "./infra/abort-registry";
export { createInMemoryTeamRepository } from "./infra/in-memory-team-repository";
export {
  NodeSandbox,
  DEFAULT_BASE_CONFIG,
  getDefaultSandboxType,
  resolvePath,
  getNodeWorkspace,
  getNodeSkillsDir,
  getMemoryWorkspace,
  getE2BWorkspace,
  getE2BSkillsDir,
  getDaytonaWorkspace,
  getDaytonaSkillsDir,
  createScopedSandbox,
} from "./infra/sandbox";
export type {
  ISandbox,
  SandboxType,
  SandboxSummary,
  SandboxResources,
  SandboxConfig,
  BaseSandboxConfig,
  DaytonaSandboxConfig,
  E2BSandboxConfig,
  NodeSandboxConfig,
} from "./infra/sandbox";

// ── Services ──

export { createTaskService, type TaskServiceInstance } from "./services/task-service";
export { createKanbanService, type KanbanServiceInstance } from "./services/kanban-service";
export {
  createScheduleService,
  type ScheduleServiceInstance,
  type ContinuationGuardrails,
  DEFAULT_CONTINUATION_GUARDRAILS,
} from "./services/schedule/schedule-service";
export {
  createScheduleFireHandler,
  resolveScheduleFireTarget,
  type ResolvedFireTarget,
  type ScheduleFireDeps,
  type ScheduleFireHandler,
  type ScheduleRunActionInput,
} from "./services/schedule/schedule-fire";

// ── Utils ──

export { mergeUsage, mergeAdjacentUserMessages } from "./utils/message-utils";
export { computeNextRun, previewNextRuns, validateCron } from "./utils/cron-next";
export { createProjectService, type ProjectServiceInstance } from "./services/project-service";
export { createAgentService, type AgentServiceInstance } from "./services/agent/agent-service";
export { createChatService, type ChatServiceInstance } from "./services/chat-service";
export { createUserService, type UserServiceInstance } from "./services/user-service";
export {
  createApiKeyService,
  type ApiKeyServiceInstance,
  type ApiKeyValidator,
  type ApiKeyValidateInput,
} from "./services/api-key-service";
export { createModelService, type ModelServiceInstance } from "./services/model-service";
export { createMcpService, type McpServiceInstance } from "./services/mcp-service";
export { createCreditService, type CreditServiceInstance } from "./services/credit-service";
export { createSkillService, type SkillServiceInstance } from "./services/skill-service";
export { createAgentPromptService, type AgentPromptServiceInstance } from "./services/agent/agent-prompt";
export { createUploadService, type UploadServiceInstance, type UploadResult } from "./services/upload-service";
export { createTitleService, type TitleServiceInstance } from "./services/title-service";
export { createTeamCoordinator, type TeamCoordinatorInstance } from "./services/team/team-coordinator";
export {
  createInMemoryTeamEventBus,
  type TeamChangeEvent,
  type TeamChangeType,
  type TeamEventBus,
  type TeamEventListener,
  type TeamEventUnsubscribe,
} from "./services/team/team-event-bus";
export {
  buildMemberContext,
  createTeamExecutionService,
  type TeamExecutionServiceInstance,
  type TeamExecutionCallback,
  type TeamExecutionDeps,
  type MemberRuntimeDeps,
  type MemberWakeRuntime,
  type MemberWakeRuntimeFactory,
} from "./services/team/team-execution";
export { teamServicesRegistry, type TeamServices } from "./services/team/team-registry";
// Note: createMemoryService lives in agent/memory/ (not services/) because it's
// an agent-internal module operating on ISandbox, not a business service with a repo.
export {
  createAgentConfigService,
  type AgentConfigServiceInstance,
  type AgentRuntimeConfig,
} from "./services/agent/agent-config";

// Infrastructure — MCP
export type { McpToolProvider } from "./infra/mcp-tool-provider";
export { createNoOpMcpToolProvider } from "./infra/mcp-tool-provider";

// AI
export { createAIService, type AIServiceInstance, type AITextRequest, type AITextResult } from "./services/ai-service";

// ── Agent ──
export * from "./agent";
