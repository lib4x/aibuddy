// Core
// AppError now lives in @aibuddy/errors (shared error primitive); re-exported here
// for back-compat — existing `import { AppError } from "@aibuddy/core"` keeps working.
export { AppError } from "@aibuddy/errors";

// ── Repository interfaces ──

export type { TaskRepository, TaskCreateExtras } from "./repositories/task-repository";
export type { ProjectRepository } from "./repositories/project-repository";
export type { AgentRepository } from "./repositories/agent-repository";
export type { AgentTeamRepository } from "./repositories/agent-team-repository";
export type { FeaturedScenarioRepository } from "./repositories/featured-scenario-repository";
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
// Workbench subsystem (service, repo port, tool) moved to @aibuddy/workbench — import directly from there.
export type { TaskBudgetRepository, TaskBudgetWrite } from "./repositories/task-budget-repository";
// Compaction subsystem (engine, snapshot model, repo ports, tool-hooks, inspect/eval,
// token estimation) moved to @aibuddy/compaction — import directly from there.
export type { PreferenceRepository } from "./repositories/preference-repository";
export type { SettingRepository } from "./repositories/setting-repository";
export type { DeliveryRepository } from "./repositories/delivery-repository";
export type {
  RbacRepository,
  RbacOrgRow,
  RbacAuditEntryRow,
  RbacDraftRow,
  RbacChangeRequestRow,
  RbacChangeItemRow,
  RbacRoleRow,
  RbacPermissionRow,
  RbacRolePermissionRow,
  RbacUserRoleRow,
  RbacRuleRow,
  RbacUserSummaryRow,
} from "./repositories/rbac-repository";

// ── Infrastructure interfaces ──

export type { JobQueue, JobEnqueueOptions, JobPayloadMap, JobName } from "./infra/job-queue";
export { createInlineJobQueue } from "./infra/job-queue";
export type { Scheduler } from "@aibuddy/trigger";
export type { NudgeScheduler } from "./infra/nudge-scheduler";
export {
  createLocalFileStorage,
  type FileStorage,
  type FileStorageResult,
  type LocalFileStorageOptions,
} from "./infra/file-storage";
export { createFsSkillStorage, type FsSkillStorageOptions } from "./infra/fs-skill-storage";
export type { KeyEncryption } from "./infra/key-encryption";
export { createPlaintextKeyEncryption } from "./infra/key-encryption";
export type { OAuthTokenRefresher, OAuthTokens, OAuthRefreshResult } from "./infra/oauth-token-refresher";
export { createNoOpOAuthTokenRefresher } from "./infra/oauth-token-refresher";
export type { CredentialInjector } from "./services/mcp-service";
export type { TaskLock } from "./infra/task-lock";
export { createInMemoryTaskLock } from "./infra/task-lock";
export type { Locker, LockHandle, InMemoryLockerOptions } from "./infra/locker";
export { createInMemoryLocker } from "./infra/locker";
export type { StreamBuffer, StreamStatus, InMemoryStreamBufferOptions } from "./infra/stream-buffer";
export { createNoOpStreamBuffer, createInMemoryStreamBuffer } from "./infra/stream-buffer";
export { chunksToJson, jsonToChunks } from "./infra/ui-chunk-codec";
export type { AbortRegistry } from "./infra/abort-registry";
export { createInMemoryAbortRegistry } from "./infra/abort-registry";
export { createInMemoryTeamRepository } from "./infra/in-memory-team-repository";
export {
  createLocalStagedUploadStore,
  sandboxUploadPath,
  seedUploadsIntoSandbox,
  type StagedUploadStore,
  type StagedUploadRef,
} from "./infra/upload-staging";

// ── Services ──

export { createTaskService, type TaskService } from "./services/task-service";
export { createDeliveryService, type DeliveryService } from "./services/delivery-service";
// Delivery input contracts are owned by the tool-port layer (DIP).
export type { RecordDeliveryInput, RecordDeliveryArtifactInput } from "@aibuddy/tool";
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
export { createProjectService, type ProjectService } from "./services/project-service";
export { createPreferenceService, type PreferenceService } from "./services/preference-service";
export { createSettingService, type SettingService, type DefaultModelRef } from "./services/setting-service";
export { createAgentService, type AgentService } from "./services/agent/agent-service";
export { createAgentTeamService, type AgentTeamService } from "./services/agent/agent-team-service";
export {
  createFeaturedScenarioService,
  type FeaturedScenarioService,
} from "./services/agent/featured-scenario-service";
export { createChatService, type ChatService } from "./services/chat-service";
export { createUserService, type UserService } from "./services/user-service";
export {
  createApiKeyService,
  type ApiKeyService,
  type ApiKeyValidator,
  type ApiKeyValidateInput,
} from "./services/api-key-service";
export { createModelService, type ModelService } from "./services/model-service";
export { lookupOpenRouterModel, type OpenRouterLookupResult } from "./services/openrouter";
export { attributeMemberDelivery, buildChannelInstructions } from "./services/agent/chat-turn-helpers";
export { aggregateUsageByModel, type ModelUsageSlice } from "./services/agent/billing-usage";
export {
  runChatTurn,
  type RunChatTurnParams,
  type RunChatTurnDeps,
  type ChatTurnHandle,
  type ChatTurnFinal,
  type ChatTurnStatus,
} from "./services/agent/run-chat-turn";
export { createMcpService, type McpService } from "./services/mcp-service";
export { createCreditService, type CreditService } from "./services/credit-service";
export { createRbacService, type RbacService, type RbacRoleView } from "./services/rbac-service";
export { createSkillService, type SkillService } from "./services/skill-service";
export { createAgentPromptService, type AgentPromptService } from "./services/agent/agent-prompt";
export { createUploadService, type UploadService, type UploadResult } from "./services/upload-service";
// Knowledge subsystem moved to @aibuddy/knowledge — import directly from there.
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
export { installTeamWakeRouter, type TeamWakeRouterDeps, type TeamHostContext } from "./services/team/team-wake-router";
// Note: memory (createMemoryService etc.) lives in @aibuddy/memory — an agent-internal
// leaf module over a MemoryStore port, not a business service with a repo. Import it directly.
export { createAgentConfigService, type AgentConfigService } from "./services/agent/agent-config-service";
export {
  finalizeTaskTurn,
  type FinalizeTaskTurnParams,
  type FinalizeTaskTurnDeps,
  type FinalizeTaskTurnResult,
} from "./services/agent/finalize-task-turn";
export {
  runTaskTurn,
  type RunTaskTurnParams,
  type RunTaskTurnDeps,
  type RunTaskTurnOptions,
  type TaskTurnControl,
  type TaskTurnPolicy,
  type TaskTurnContextDeps,
  type TaskTurnLifecycle,
  type TurnAbortRegistry,
  type RemoteAbortPort,
  type TaskTurnEventKind,
  type TaskTurnFinalizedInfo,
} from "./services/agent/run-task-turn";
export type { TurnCapabilities } from "./services/agent/turn-capabilities";

// Infrastructure — MCP
export type { McpToolProvider } from "./infra/mcp-tool-provider";
export { createNoOpMcpToolProvider, createMcpToolProvider } from "./infra/mcp-tool-provider";
export type { McpClientManager } from "./infra/mcp-client-manager";
export { createMcpClientManager } from "./infra/mcp-client-manager";

// AI
export { createAIService, type AIService, type AITextRequest, type AITextResult } from "./services/ai-service";

// ── Agent ──
export * from "./agent";

export { getRbacPermissionCatalog } from "./services/rbac-permission-catalog";

export {
  createNudgePolicy,
  nudgeDecisionSchema,
  type NudgeAction,
  type NudgeContext,
  type NudgeDecision,
} from "./services/proactive/scenarios/nudge-policy";
export type { ProactiveDecision, ProactiveService } from "./services/proactive/scenarios/policy-contract";

export type {
  ChatWakeAction,
  ChatWakeActionLease,
  ChatWakeActionRepository,
  ChatWakeActionStatus,
} from "./repositories/chat-wake-action-repository";
export {
  createChatWakeActionService,
  type ChatWakeActionService,
  type ChatWakeExecutor,
  type ChatWakeResult,
} from "./services/proactive/execution/chat-wake-action-service";

export {
  createProactiveAssessmentService,
  type ProactiveAssessmentService,
  type ProactiveAssessmentServiceDeps,
} from "./services/proactive/assessment/assessment-service";
export { validateProactiveAssessment } from "./services/proactive/assessment/assessment-validator";
export { PROACTIVE_ASSESSMENT_PROMPT_VERSION } from "./services/proactive/assessment/assessment-prompt";
export { buildNudgeAssessmentInput, type NudgeOwnershipRecord } from "./services/proactive/scenarios/nudge-context";

export * from "./repositories/proactive-control-repository";
export * from "./services/proactive/control/proactive-control-service";

export * from "./services/proactive/execution/action-readiness-service";

export * from "./repositories/proactive-dispatch-repository";
export * from "./services/proactive/execution/action-dispatch-service";
export * from "./services/proactive/execution/chat-reminder-contract";

export * from "./services/proactive/pipelines/pipeline";

export * from "./services/proactive/pipelines/assessment-pipeline";

export * from "./services/proactive/pipelines/authorization-pipeline";

export * from "./services/proactive/pipelines/action-pipeline";
export { validateProactiveReadiness } from "./services/proactive/execution/readiness-validator";
export * from "./services/proactive/pipelines/context-pipeline";
export * from "./services/proactive/scenarios/nudge-checkpoint";
export * from "./services/proactive/pipelines/evaluation-pipeline";
