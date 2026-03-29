import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChatStatus } from "ai";
import { CheckCheck, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractToolName } from "@zapvol/common";
import type { Model, ModelTier, UserMetadata } from "@zapvol/common";

import { cn } from "@/lib/utils";
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
} from "@/components/ai-elements/attachments";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorLogoGroup,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import {
  PromptInput,
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuTrigger,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputAttachments,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import AskUserQuestionComponent from "@/components/tools/ask-user-question";
import { ConfirmComponent } from "@/components/tools/confirm";
import { useModelList } from "@/hooks/queries/use-model";
import {
  useAgentStatus,
  useEnabledMcpServerIds,
  useInputText,
  useSelectedModelId,
  useTaskUIActions,
  useTaskUIStore,
} from "@/stores/task-ui-store";

import { McpSelector } from "./mcp-selector";

// ─────────────────────────────────────────────
// Upload constraints
// ─────────────────────────────────────────────

const UPLOAD_ALLOWED_EXTENSIONS = [
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".py",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".html",
  ".css",
  ".scss",
  ".sql",
  ".sh",
  ".bat",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
];
const UPLOAD_MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

// ─────────────────────────────────────────────
// Tier gating helpers
// ─────────────────────────────────────────────

const TIER_ORDER: Record<ModelTier, number> = { lite: 0, pro: 1, ultra: 2 };

function isTierAccessible(userTier: ModelTier, requiredTier: ModelTier): boolean {
  return TIER_ORDER[userTier] >= TIER_ORDER[requiredTier];
}

function isModelAccessible(model: Model, userTier: ModelTier): boolean {
  return isTierAccessible(userTier, model.minTier);
}

const TIER_BADGE_STYLES: Record<ModelTier, string> = {
  lite: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  pro: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  ultra: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
};

// ─────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────

export interface TaskInputProps {
  /** Task ID (optional — absent for new-task page) */
  taskId?: string;
  /** Send message callback (from useChat.sendMessage) */
  onSend: (message?: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    messageId?: string;
  }) => void | Promise<void>;
  /** Chat status (from useChat.status) */
  status: ChatStatus;
  /** Stop streaming callback */
  onStop?: () => void;
  /** Current HITL tool part awaiting user input */
  hitlToolPart?: unknown | null;
  /** Submit tool output (from useChat.addToolOutput) */
  addToolOutput?: (params: unknown) => Promise<void>;
  /** Add tool approval response (from useChat.addToolApprovalResponse) */
  addToolApprovalResponse?: (...args: unknown[]) => void;
}

// ─────────────────────────────────────────────
// Attachment display sub-component
// ─────────────────────────────────────────────

const PromptInputAttachmentsDisplay = () => {
  const attachments = usePromptInputAttachments();

  if (attachments.files.length === 0) {
    return null;
  }

  return (
    <Attachments variant="inline">
      {attachments.files.map((attachment) => (
        <Attachment data={attachment} key={attachment.id} onRemove={() => attachments.remove(attachment.id)}>
          <AttachmentPreview />
          <AttachmentInfo />
          <AttachmentRemove />
        </Attachment>
      ))}
    </Attachments>
  );
};

// ─────────────────────────────────────────────
// Agent running status bar
// ─────────────────────────────────────────────

function TaskInputAgentStatus({ taskId }: { taskId?: string }) {
  const agentStatus = useAgentStatus(taskId ?? "");
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 100) / 10);
    }, 100);
    return () => clearInterval(timer);
  }, [agentStatus?.text]);

  const { t } = useTranslation("task");
  const text = agentStatus?.text ?? t("input.thinking");

  return (
    <div className="text-primary/70 flex items-center gap-2 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span className="shrink-0 text-xs tabular-nums opacity-60">{elapsed.toFixed(1)}s</span>
    </div>
  );
}

// ─────────────────────────────────────────────
// Header slot (agent status / HITL panel)
// ─────────────────────────────────────────────

interface TaskInputHeaderSlotProps {
  taskId?: string;
  status: ChatStatus;
  hitlToolPart?: unknown | null;
  addToolOutput?: (params: unknown) => Promise<void>;
  addToolApprovalResponse?: (...args: unknown[]) => void;
}

/** HITL tool component registry */
const HITL_COMPONENTS: Record<string, React.ComponentType<{ part: unknown; addToolOutput?: unknown }>> = {
  ask_user_question: AskUserQuestionComponent as React.ComponentType<{ part: unknown; addToolOutput?: unknown }>,
  confirm: ConfirmComponent as React.ComponentType<{ part: unknown; addToolOutput?: unknown }>,
};

function TaskInputHeaderSlot({ taskId, status, hitlToolPart, addToolOutput }: TaskInputHeaderSlotProps) {
  if (hitlToolPart) {
    const part = hitlToolPart as { type?: string };
    const toolName = part.type ? extractToolName(part.type) : "";
    const Component = HITL_COMPONENTS[toolName];

    if (Component) {
      return (
        <ToolViewProvider displayMode="hitl">
          <Component part={hitlToolPart} addToolOutput={addToolOutput} />
        </ToolViewProvider>
      );
    }

    // Fallback: unknown HITL tool
    return (
      <ToolViewProvider displayMode="hitl">
        <div className="text-muted-foreground px-4 py-2 text-sm">Tool: {toolName || "unknown"} — awaiting input</div>
      </ToolViewProvider>
    );
  }

  const isActive = status === "streaming" || status === "submitted";
  if (isActive) {
    return <TaskInputAgentStatus taskId={taskId} />;
  }

  return null;
}

// ─────────────────────────────────────────────
// Capitalize provider name
// ─────────────────────────────────────────────

function capitalizeProvider(provider: string): string {
  if (!provider) return provider;
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

// ─────────────────────────────────────────────
// TaskInput main component
// ─────────────────────────────────────────────

export function TaskInput({
  taskId,
  onSend,
  status,
  onStop,
  hitlToolPart,
  addToolOutput,
  addToolApprovalResponse,
}: TaskInputProps) {
  const { t } = useTranslation("task");
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);
  const [hasUploading, setHasUploading] = useState(false);

  // State subscriptions
  const text = useInputText();
  const selectedModelId = useSelectedModelId();
  const { data: models = [] } = useModelList();

  // Hardcoded tier (skip useSubscription — not yet implemented)
  const userTier: ModelTier = "ultra";

  // Actions
  const { setInputText, resetInput, setSelectedModelId } = useTaskUIActions();

  // Currently selected model object
  const selectedModelData = useMemo(() => {
    return models.find((m) => m.id === selectedModelId) ?? null;
  }, [models, selectedModelId]);

  // Sync model list: ensure a valid selection on first load
  useEffect(() => {
    if (models.length === 0) return;

    const ids = new Set(models.map((m) => m.id));
    const current = useTaskUIStore.getState().selectedModelId;
    if (!current || !ids.has(current)) {
      const stored = localStorage.getItem("zapvol:selectedModelId");
      const fallback = (stored && ids.has(stored) ? stored : null) ?? models[0].id;
      setSelectedModelId(fallback);
    }
  }, [models, setSelectedModelId]);

  // Downgrade model when tier changes and current model is inaccessible
  useEffect(() => {
    if (!selectedModelData || models.length === 0) return;
    if (!isModelAccessible(selectedModelData, userTier)) {
      const fallback = models.find((m) => isModelAccessible(m, userTier));
      if (fallback) setSelectedModelId(fallback.id);
    }
  }, [userTier, selectedModelData, models, setSelectedModelId]);

  // Group models by provider
  const groupedModels = useMemo(() => {
    return models.reduce<Map<string, Model[]>>((acc, m) => {
      if (!acc.has(m.provider)) acc.set(m.provider, []);
      acc.get(m.provider)!.push(m);
      return acc;
    }, new Map());
  }, [models]);

  /**
   * Handle message submission
   */
  const handleSubmit = useCallback(
    (message: PromptInputMessage) => {
      const hasText = Boolean(message.text);
      const hasAttachments = Boolean(message.files?.length);

      if (!(hasText || hasAttachments)) {
        return;
      }

      if (message.files?.length) {
        toast.success(t("input.filesAttached"), {
          description: t("input.filesAttachedDesc", { count: message.files.length }),
        });
      }

      const state = useTaskUIStore.getState();
      const model = models.find((m) => m.id === state.selectedModelId);

      // Pre-submit validation: check tier access
      if (model && !isModelAccessible(model, userTier)) {
        toast.error(t("input.tierRequired"));
        return;
      }

      const mcpServerIds = [...state.enabledMcpServerIds];

      const metadata: UserMetadata = {
        createdAt: Date.now(),
        modelId: model?.slug ?? state.selectedModelId,
        useMicrophone: false,
        attachmentCount: message.files?.length || 0,
        ...(mcpServerIds.length > 0 && { mcpServerIds }),
      };

      onSend({
        text: message.text || "",
        files: message.files,
        metadata,
      });

      resetInput();
    },
    [onSend, resetInput, userTier, models],
  );

  return (
    <div className="w-full px-4 pb-2">
      <div className="bg-primary/5 flex flex-col overflow-hidden rounded-2xl">
        {/* Header slot */}
        {taskId && (
          <TaskInputHeaderSlot
            taskId={taskId}
            status={status}
            hitlToolPart={hitlToolPart}
            addToolApprovalResponse={addToolApprovalResponse}
            addToolOutput={addToolOutput}
          />
        )}

        {/* Input */}
        <PromptInput
          accept={UPLOAD_ALLOWED_EXTENSIONS.join(",")}
          globalDrop
          inputGroupClassName="bg-background dark:bg-input/30"
          maxFileSize={UPLOAD_MAX_FILE_SIZE}
          multiple
          onUploadingChange={setHasUploading}
          onSubmit={handleSubmit}
          uploadUrl="/api/upload"
        >
          <PromptInputHeader>
            <PromptInputAttachmentsDisplay />
          </PromptInputHeader>

          <PromptInputBody>
            <PromptInputTextarea
              className="min-h-0 py-2"
              onChange={(event) => setInputText(event.target.value)}
              value={text}
            />
          </PromptInputBody>

          <PromptInputFooter>
            <PromptInputTools>
              <PromptInputActionMenu>
                <PromptInputActionMenuTrigger />
                <PromptInputActionMenuContent>
                  <PromptInputActionAddAttachments />
                </PromptInputActionMenuContent>
              </PromptInputActionMenu>

              <McpSelector />

              <ModelSelector onOpenChange={setModelSelectorOpen} open={modelSelectorOpen}>
                <ModelSelectorTrigger asChild>
                  <PromptInputButton>
                    {selectedModelData?.provider && (
                      <ModelSelectorLogo
                        className="size-4"
                        height={16}
                        provider={selectedModelData.provider}
                        width={16}
                      />
                    )}
                  </PromptInputButton>
                </ModelSelectorTrigger>
                <ModelSelectorContent>
                  <ModelSelectorInput placeholder={t("model.search")} />
                  <ModelSelectorList>
                    <ModelSelectorEmpty>{t("model.empty")}</ModelSelectorEmpty>
                    {[...groupedModels.entries()].map(([provider, providerModels]) => (
                      <ModelSelectorGroup heading={capitalizeProvider(provider)} key={provider}>
                        {providerModels.map((m) => {
                          const accessible = isModelAccessible(m, userTier);
                          const showBadge = m.minTier !== "lite";

                          return (
                            <ModelSelectorItem
                              key={m.id}
                              disabled={!accessible}
                              onSelect={() => {
                                if (!accessible) return;
                                setSelectedModelId(m.id);
                                setModelSelectorOpen(false);
                              }}
                              value={m.id}
                              className={cn(!accessible && "opacity-50")}
                            >
                              <ModelSelectorLogo provider={m.provider} />
                              <ModelSelectorName>{m.name}</ModelSelectorName>

                              {/* Tier badge */}
                              {showBadge && (
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.5 text-[10px] leading-none font-medium uppercase",
                                    TIER_BADGE_STYLES[m.minTier],
                                  )}
                                >
                                  {m.minTier}
                                </span>
                              )}

                              {/* Lock icon */}
                              {!accessible && <Lock className="text-muted-foreground size-3.5" />}

                              <ModelSelectorLogoGroup>
                                {m.providers.map((p) => (
                                  <ModelSelectorLogo key={p} provider={p} />
                                ))}
                              </ModelSelectorLogoGroup>

                              {selectedModelId === m.id ? (
                                <CheckCheck className="ml-auto size-4" />
                              ) : (
                                <div className="ml-auto size-4" />
                              )}
                            </ModelSelectorItem>
                          );
                        })}
                      </ModelSelectorGroup>
                    ))}
                  </ModelSelectorList>
                </ModelSelectorContent>
              </ModelSelector>
            </PromptInputTools>

            <PromptInputSubmit
              disabled={status === "submitted" || hasUploading || (status !== "streaming" && !text.trim())}
              status={status}
              onStop={onStop}
            />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  );
}
