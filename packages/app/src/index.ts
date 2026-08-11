// Contracts
export type { AdminClient } from "./contracts/admin.contract";
export type { AgentClient } from "./contracts/agent.contract";
export type { AuthClient } from "./contracts/auth.contract";
export type { ChatClient } from "./contracts/chat.contract";
export type { UserClient } from "./contracts/user.contract";
export type { AgentTransport } from "./contracts/transport.contract";
export type { ApiKeyClient } from "./contracts/api-key.contract";
export type { BrowserExtensionPairing, BrowserExtensionClient } from "./contracts/browser-extension.contract";
export type { CreditClient } from "./contracts/credit.contract";
export type { MessageClient } from "./contracts/message.contract";
export type { McpClient } from "./contracts/mcp.contract";
export type { ModelClient, ModelLookupResult } from "./contracts/model.contract";
export type { KanbanClient } from "./contracts/kanban.contract";
export type { DeliverablesClient } from "./contracts/deliverables.contract";
export type { ProjectClient } from "./contracts/project.contract";
export type {
  CreateScheduleData,
  PreviewCronData,
  ScheduleClient,
  ToggleScheduleData,
  UpdateScheduleData,
} from "./contracts/schedule.contract";
export type { SkillClient, SkillListData } from "./contracts/skill.contract";
export type { TaskClient } from "./contracts/task.contract";

// API Client
export { createApiClient, type ApiClient } from "./api/client";
export { ApiError } from "./api/request";
export { getAuthToken, setAuthToken, clearAuthToken } from "./api/auth-token";

// Context & Providers
export { AppProviders } from "./context/app-providers";
export { usePlatform } from "./context/platform-context";
export { useTransport } from "./context/transport-context";
export {
  useAuthClient,
  useChatClient,
  useUserClient,
  useApiKeyClient,
  useProjectClient,
  useTaskClient,
  useModelClient,
  useMcpClient,
  useSkillClient,
  useCreditClient,
  useAdminClient,
} from "./context/service-context";
export { RouterProvider, useRouter, type RouterAdapter } from "./context/router-context";
export { AppConfigProvider, useAppConfig, type AppConfig } from "./context/app-config";

// Theme
export { ThemeProvider, useTheme } from "./theme/theme-provider";

// Layouts
export { MainLayout } from "./layouts/main-layout";
export { NavPrimary } from "./layouts/nav-primary";
export { NavSecondary } from "./layouts/nav-secondary";
export { TaskSidebar } from "./layouts/task-sidebar";
export { SettingSidebar } from "./layouts/setting-sidebar";

// Route Config (nav + routes unified)
export { MODULE_CONFIG, registerModules, getModuleByPathname, type NavModule, type ModuleConfig } from "./route-config";

// Hooks — Auth
export { useSession, useLogin, useRegister, useLogout, useForgotPassword, useResetPassword } from "./hooks/use-auth";
export { useReactRouterAdapter } from "./hooks/use-react-router-adapter";

// Hooks — Queries
export { useUserProfile, useUpdateProfile, useUpdatePassword, useUpdateAvatar } from "./hooks/queries/use-user";
export {
  useChatList,
  useChat,
  useChatMessages,
  useCreateChat,
  useDeleteChat,
  useSendMessage,
} from "./hooks/queries/use-chat";
export {
  useApiKeyList,
  useAddApiKey,
  useUpdateApiKey,
  useRemoveApiKey,
  useValidateApiKey,
} from "./hooks/queries/use-api-key";
export {
  useProjectList,
  useProject,
  useCreateProject,
  useUpdateProject,
  useRemoveProject,
} from "./hooks/queries/use-project";
export {
  useTaskList,
  useTask,
  useTaskMessages,
  useCreateTask,
  useUpdateTask,
  useRemoveTask,
  useAbortTask,
  useStreamTask,
} from "./hooks/queries/use-task";
export { useModelList, useModel } from "./hooks/queries/use-model";
export {
  useMcpServerList,
  useMcpServer,
  useAddMcpServer,
  useUpdateMcpServer,
  useRemoveMcpServer,
} from "./hooks/queries/use-mcp";
export {
  useSkillList,
  useInstallSkill,
  useUpdateSkill,
  useRemoveSkill,
  useUploadSkill,
} from "./hooks/queries/use-skill";
export { useCreditBalance, useCreditHistory, useSubscription } from "./hooks/queries/use-credit";
export {
  useAdminUsers,
  useAdminUpdateUser,
  useAdminModels,
  useAdminCreateModel,
  useAdminUpdateModel,
  useAdminDeleteModel,
  useAdminLookupModel,
  useAdminTierConfigs,
  useAdminUpdateTierConfig,
  useAdminInvitationCodes,
  useAdminCreateInvitationCodes,
  useAdminUpdateInvitationCode,
  useAdminAdjustCredits,
  useAdminSetSubscription,
  useAdminSystemMcpServers,
  useAdminCreateSystemMcpServer,
  useAdminUpdateSystemMcpServer,
  useAdminSystemSkills,
  useAdminSystemSkillDetail,
  useAdminSystemSkillFile,
  useAdminUploadSystemSkill,
  useAdminDeleteSystemSkill,
  useAdminToggleSystemSkill,
  useAdminRefreshSystemSkillCache,
} from "./hooks/queries/use-admin";

// Routes
export { AppRoutes } from "./app-routes";

// Pages — Auth
export { LoginPage } from "./pages/auth/login-page";
export { SignupPage } from "./pages/auth/signup-page";
export { ForgotPasswordPage } from "./pages/auth/forgot-password-page";
export { ResetPasswordPage } from "./pages/auth/reset-password-page";

// Pages — Settings
export { GeneralPage, AppearancePage, NotificationsPage, BillingPage } from "./pages/settings";

// Pages — Task
export { TaskNewPage } from "./pages/task/task-new-page";
export { TaskDetailPage } from "./pages/task/task-detail-page";

// Stores
export {
  type AgentStatus,
  useTaskUIStore,
  useCurrentTaskId,
  useSearchQuery,
  useSelectedModelId,
  useInputText,
  useAgentStatus,
  useTaskUIActions,
} from "./stores/task-ui-store";
export { useToolStore, useActiveToolCallId, useToolStreamChunks, useToolActions } from "./stores/tool-store";

// Tool registry
export { assertClientToolConfigsConsistent } from "./tools/client-tool-configs";
export { TOOL_ICONS, type ToolIconName, getToolIcon, assertToolIconsConsistent } from "./tools/tool-icons";

// Components
export { AuthGuard } from "./components/auth-guard";
export { GhostGuard } from "./components/ghost-guard";
export { Button } from "./components/ui/button";
export { Input } from "./components/ui/input";
export { Textarea } from "./components/ui/textarea";
