// Core
export { AppError } from "./app-error";
export { noopLogger, setLogger, getLogger, type Logger } from "./logger";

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
export type {
  SkillRepository,
  SkillEnabledRecord,
  SystemSkillRecord,
  SystemSkillRecordInput,
} from "./repositories/skill-repository";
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
export type { TaskBudgetRepository, TaskBudgetWrite } from "./repositories/task-budget-repository";
export type {
  ToolCompactionRepository,
  StoredToolCompaction,
  SnapshotRepository,
} from "./repositories/compaction-repository";
export type {
  SnapshotEntry,
  PartSnapshot,
  SummarySnapshot,
  CompactionMethod,
  StepAddress,
} from "./agent/compaction/snapshot/snapshot-store";
export { createToolCompactor } from "./agent/compaction/tool/tool-compactor";
export type { ToolCompactor } from "./agent/compaction/tool/tool-compactor";
// Compaction read-only inspection — powers the admin task-detail Context tab.
export { inspectCompaction } from "./agent/compaction/inspect";
export type {
  CompactionInspection,
  CompactionInspectPart,
  CompactionPartState,
  CompactionSummaryGen,
  CompactionToolReduction,
  InspectCompactionOptions,
} from "./agent/compaction/inspect";
// Compaction quality evaluation (LLM-as-judge, streamed) — the Context tab's per-part evaluate action.
export { streamCompactionEval } from "./agent/compaction/evaluate";
export type { CompactionEvalInput } from "./agent/compaction/evaluate";
export type { PreferenceRepository } from "./repositories/preference-repository";
export type { DeliveryRepository } from "./repositories/delivery-repository";
export type {
  KnowledgeRepository,
  KnowledgeDocumentInsert,
  KnowledgeDocumentPatch,
  KnowledgeListFilter,
} from "./repositories/knowledge-repository";
export type {
  RbacRepository,
  RbacRoleRow,
  RbacPermissionGroupRow,
  RbacPermissionRow,
} from "./repositories/rbac-repository";

// ── Infrastructure interfaces ──

export type { JobQueue, JobEnqueueOptions, JobPayloadMap, JobName } from "./infra/job-queue";
export { createInlineJobQueue } from "./infra/job-queue";
export type { Scheduler } from "./infra/scheduler";
export type { NudgeScheduler } from "./infra/nudge-scheduler";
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
export type { Locker, LockHandle, InMemoryLockerOptions } from "./infra/locker";
export { createInMemoryLocker } from "./infra/locker";
export type { StreamBuffer, StreamStatus } from "./infra/stream-buffer";
export { createNoOpStreamBuffer } from "./infra/stream-buffer";
export type { AbortRegistry } from "./infra/abort-registry";
export { createInMemoryAbortRegistry } from "./infra/abort-registry";
export { createInMemoryTeamRepository } from "./infra/in-memory-team-repository";
export {
  createSandbox,
  DEFAULT_BASE_CONFIG,
  getDefaultSandboxType,
  resolvePath,
  getNodeWorkspace,
  getNodeSkillsDir,
  getMemoryDir,
  getUploadStagingDir,
  getE2BWorkspace,
  getE2BSkillsDir,
  getDaytonaWorkspace,
  getDaytonaSkillsDir,
} from "./infra/sandbox";
export {
  createLocalUploadStaging,
  sandboxUploadPath,
  seedUploadsIntoSandbox,
  type UploadStaging,
  type StagingRef,
} from "./infra/upload-staging";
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
  CreateSandboxOptions,
} from "./infra/sandbox";

// ── Services ──

export { createTaskService, type TaskService } from "./services/task-service";
export {
  createDeliveryService,
  type DeliveryService,
  type RecordDeliveryInput,
  type RecordDeliveryArtifactInput,
} from "./services/delivery-service";
export { createKanbanService, type KanbanService } from "./services/kanban-service";
export {
  createBoardHooksRegistry,
  spawnAgentTask,
  type BoardHooks,
  type BoardHooksRegistry,
  type CardMoveContext,
  type HookDeps,
  type SpawnAgentTaskInput,
} from "./services/kanban-hooks";
export { registerSalesHooks } from "./services/kanban-hooks-sales";
export { registerHrHooks } from "./services/kanban-hooks-hr";
export {
  createScheduleService,
  type ScheduleService,
  type ContinuationGuardrails,
  DEFAULT_CONTINUATION_GUARDRAILS,
} from "./services/schedule/schedule-service";
export {
  createScheduleFireHandler,
  pickScheduleFireTarget,
  type ScheduleFireTarget,
  type ScheduleFireDeps,
  type ScheduleFireHandler,
  type ScheduleRunActionInput,
} from "./services/schedule/schedule-fire";

// ── Utils ──

export { mergeUsage, mergeAdjacentUserMessages } from "./utils/message-utils";
export { computeNextRun, previewNextRuns, validateCron } from "./utils/cron-next";
export { describeError, formatErrorLine, type ErrorDetail } from "./utils/error-utils";
export { createProjectService, type ProjectService } from "./services/project-service";
export { createPreferenceService, type PreferenceService } from "./services/preference-service";
export { createAgentService, type AgentService } from "./services/agent/agent-service";
export { createChatService, type ChatService } from "./services/chat-service";
export { createUserService, type UserService } from "./services/user-service";
export {
  createApiKeyService,
  type ApiKeyService,
  type ApiKeyValidator,
  type ApiKeyValidateInput,
} from "./services/api-key-service";
export { createModelService, type ModelService } from "./services/model-service";
export { createMcpService, type McpService } from "./services/mcp-service";
export { createCreditService, type CreditService } from "./services/credit-service";
export { createRbacService, type RbacService } from "./services/rbac-service";
export { createSkillService, type SkillService } from "./services/skill-service";
export { createAgentPromptService, type AgentPromptService } from "./services/agent/agent-prompt";
export { createUploadService, type UploadService, type UploadResult } from "./services/upload-service";
export {
  createKnowledgeService,
  createScopedKnowledgeService,
  type KnowledgeService,
  type KnowledgeServiceDeps,
  type KnowledgeSummarizer,
} from "./services/knowledge-service";
export { createGatewaySummarizer } from "./services/knowledge-summarizer";
export { extractText } from "./services/knowledge-extract";
export { createAttachmentService, type AttachmentService, type AttachmentResult } from "./services/attachment-service";
export { createTitleService, type TitleService } from "./services/title-service";
export { createTeamCoordinator, type TeamCoordinator } from "./services/team/team-coordinator";
export { computeWakePlan, findMemberByName, type TeamGraphSnapshot, type WakePlan } from "./services/team/team-graph";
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
  type TeamExecutionService,
  type TeamExecutionCallback,
  type TeamExecutionDeps,
  type MemberChatSink,
  type MemberRuntimeDeps,
  type MemberWakeRuntime,
  type MemberWakeRuntimeFactory,
} from "./services/team/team-execution";
export { teamServicesRegistry, type TeamServices } from "./services/team/team-registry";
// Note: createMemoryService lives in agent/memory/ (not services/) because it's
// an agent-internal module operating on a MemoryStore port, not a business service with a repo.
export { createAgentConfigService, type AgentConfigService } from "./services/agent/agent-config-service";
export {
  finalizeTaskTurn,
  type FinalizeTaskTurnParams,
  type FinalizeTaskTurnDeps,
  type FinalizeTaskTurnResult,
} from "./services/agent/finalize-task-turn";

// Infrastructure — MCP
export type { McpToolProvider } from "./infra/mcp-tool-provider";
export { createNoOpMcpToolProvider } from "./infra/mcp-tool-provider";

// AI
export { createAIService, type AIService, type AITextRequest, type AITextResult } from "./services/ai-service";

// ── Agent ──
export * from "./agent";
