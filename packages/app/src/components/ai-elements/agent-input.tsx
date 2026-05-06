import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ChatStatus } from "ai";
import { KeyRound, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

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
import { useSubscription } from "@/hooks/queries/use-credit";
import { useModelList, useUserModelList } from "@/hooks/queries/use-model";
import { useInputText, useSelectedModelId, useTaskUIActions, useTaskUIStore } from "@/stores/task-ui-store";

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

function capitalizeProvider(provider: string): string {
  if (!provider) return provider;
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

// ─────────────────────────────────────────────
// Attachment display sub-component
// ─────────────────────────────────────────────

function AgentInputAttachmentsDisplay() {
  const attachments = usePromptInputAttachments();

  if (attachments.files.length === 0) return null;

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
}

// ─────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────

export interface AgentInputProps {
  /** When provided, model selection is scoped to this task (per-task pin). */
  taskId?: string;
  onSend: (message: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    messageId?: string;
  }) => void | Promise<void>;
  status: ChatStatus;
  onStop?: () => void;
  /** Slot rendered above the input (e.g. HITL panel, agent status) */
  headerSlot?: ReactNode;
  /** Extra tools rendered in the footer (e.g. MCP selector) */
  extraTools?: ReactNode;
  placeholder?: string;
}

// ─────────────────────────────────────────────
// AgentInput main component
// ─────────────────────────────────────────────

export function AgentInput({ taskId, onSend, status, onStop, headerSlot, extraTools, placeholder }: AgentInputProps) {
  const { t } = useTranslation("task");
  const [hasUploading, setHasUploading] = useState(false);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);

  // State subscriptions
  const text = useInputText();
  const selectedModelId = useSelectedModelId(taskId);
  const { data: systemModels = [], isPending: systemPending } = useModelList();
  const { data: userModels = [], isPending: userPending } = useUserModelList();
  const modelsLoaded = !systemPending && !userPending;
  const models = useMemo(() => {
    const systemSlugs = new Set(systemModels.map((m) => m.slug));
    const deduped = userModels.filter((m) => !systemSlugs.has(m.slug));
    return [...systemModels, ...deduped];
  }, [systemModels, userModels]);

  // User tier from subscription
  const { data: subscription } = useSubscription();
  const userTier: ModelTier = subscription?.tier ?? "pro";

  // Actions
  const { setInputText, resetInput, setSelectedModelId } = useTaskUIActions();

  // Currently selected model object
  const selectedModelData = useMemo(() => {
    return models.find((m) => m.id === selectedModelId) ?? null;
  }, [models, selectedModelId]);

  // Sync model list: ensure a valid selection on first load.
  // Wait until BOTH system + user-model queries have settled — otherwise a
  // BYOK selection (only present in userModels) would be flagged invalid
  // while userModels is still pending and get overwritten with models[0].
  useEffect(() => {
    if (!modelsLoaded || models.length === 0) return;

    const ids = new Set(models.map((m) => m.id));
    if (!selectedModelId || !ids.has(selectedModelId)) {
      setSelectedModelId(models[0].id, taskId ?? null);
    }
  }, [modelsLoaded, models, selectedModelId, taskId, setSelectedModelId]);

  // Downgrade model when tier changes and current model is inaccessible
  useEffect(() => {
    if (!selectedModelData || models.length === 0) return;
    if (!isModelAccessible(selectedModelData, userTier)) {
      const fallback = models.find((m) => isModelAccessible(m, userTier));
      if (fallback) setSelectedModelId(fallback.id, taskId ?? null);
    }
  }, [userTier, selectedModelData, models, taskId, setSelectedModelId]);

  // Group models by source, then by provider — sorted for cohesive display
  const { platformGroups, byokGroups } = useMemo(() => {
    const platform = new Map<string, Model[]>();
    const byok = new Map<string, Model[]>();
    for (const m of models) {
      const target = m.source === "byok" ? byok : platform;
      if (!target.has(m.provider)) target.set(m.provider, []);
      target.get(m.provider)!.push(m);
    }

    // Sort models within each group: by tier (lite→pro→ultra), then by name
    const sortModels = (a: Model, b: Model) => {
      const tierDiff = TIER_ORDER[a.minTier] - TIER_ORDER[b.minTier];
      if (tierDiff !== 0) return tierDiff;
      return a.name.localeCompare(b.name);
    };
    for (const group of platform.values()) group.sort(sortModels);
    for (const group of byok.values()) group.sort(sortModels);

    // Sort provider groups alphabetically
    const sortedPlatform = new Map([...platform.entries()].sort(([a], [b]) => a.localeCompare(b)));
    const sortedByok = new Map([...byok.entries()].sort(([a], [b]) => a.localeCompare(b)));

    return { platformGroups: sortedPlatform, byokGroups: sortedByok };
  }, [models]);

  const handleSubmit = useCallback(
    (message: PromptInputMessage) => {
      const hasText = Boolean(message.text);
      const hasAttachments = Boolean(message.files?.length);

      if (!(hasText || hasAttachments)) return;

      if (message.files?.length) {
        toast.success(t("input.filesAttached"), {
          description: t("input.filesAttachedDesc", { count: message.files.length }),
        });
      }

      const model = models.find((m) => m.id === selectedModelId);

      if (model && !isModelAccessible(model, userTier)) {
        toast.error(t("input.tierRequired"));
        return;
      }

      const mcpServerIds = [...useTaskUIStore.getState().enabledMcpServerIds];

      const metadata: UserMetadata = {
        createdAt: Date.now(),
        modelId: model?.slug ?? selectedModelId,
        modelProvider: model?.source === "byok" ? model.provider : "platform",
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
    [onSend, resetInput, userTier, models, selectedModelId, t],
  );

  return (
    <div className="w-full px-4 pb-2">
      <div className="bg-primary/5 flex flex-col overflow-hidden rounded-2xl">
        {headerSlot}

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
            <AgentInputAttachmentsDisplay />
          </PromptInputHeader>

          <PromptInputBody>
            <PromptInputTextarea
              className="min-h-0 py-2"
              onChange={(event) => setInputText(event.target.value)}
              placeholder={placeholder}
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

              {extraTools}

              <ModelSelector open={modelSelectorOpen} onOpenChange={setModelSelectorOpen}>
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

                    {/* ── Platform models ── */}
                    {platformGroups.size > 0 &&
                      [...platformGroups.entries()].map(([provider, providerModels]) => (
                        <ModelSelectorGroup heading={capitalizeProvider(provider)} key={`platform-${provider}`}>
                          {providerModels.map((m) => {
                            const accessible = isModelAccessible(m, userTier);
                            const showBadge = m.minTier !== "lite";

                            return (
                              <ModelSelectorItem
                                key={m.id}
                                disabled={!accessible}
                                onSelect={() => {
                                  if (!accessible) return;
                                  setSelectedModelId(m.id, taskId ?? null);
                                  setModelSelectorOpen(false);
                                }}
                                value={`${m.name} ${m.provider} ${m.slug}`}
                                className={cn(!accessible && "opacity-50", selectedModelId === m.id && "bg-primary/10")}
                              >
                                <ModelSelectorLogo provider={m.provider} />
                                <ModelSelectorName>{m.name}</ModelSelectorName>

                                {m.providers.length > 0 && (
                                  <ModelSelectorLogoGroup>
                                    {m.providers.map((p) => (
                                      <ModelSelectorLogo key={p} provider={p} />
                                    ))}
                                  </ModelSelectorLogoGroup>
                                )}

                                {showBadge && (
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium uppercase",
                                      TIER_BADGE_STYLES[m.minTier],
                                    )}
                                  >
                                    {!accessible && <Lock className="size-2.5 text-inherit" />}
                                    {m.minTier}
                                  </span>
                                )}
                              </ModelSelectorItem>
                            );
                          })}
                        </ModelSelectorGroup>
                      ))}

                    {/* ── BYOK models ── */}
                    {byokGroups.size > 0 &&
                      [...byokGroups.entries()].map(([provider, providerModels], idx) => (
                        <ModelSelectorGroup
                          heading={`${capitalizeProvider(provider)} · ${t("model.byok")}`}
                          key={`byok-${provider}`}
                          className={cn(idx === 0 && platformGroups.size > 0 && "border-t pt-1")}
                        >
                          {providerModels.map((m) => (
                            <ModelSelectorItem
                              key={m.id}
                              onSelect={() => {
                                setSelectedModelId(m.id, taskId ?? null);
                                setModelSelectorOpen(false);
                              }}
                              value={`${m.name} ${m.provider} ${m.slug}`}
                              className={cn(selectedModelId === m.id && "bg-primary/10")}
                            >
                              <ModelSelectorLogo provider={m.provider} />
                              <ModelSelectorName>{m.name}</ModelSelectorName>

                              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-amber-600 dark:text-amber-400">
                                <KeyRound className="size-2.5" />
                                API
                              </span>
                            </ModelSelectorItem>
                          ))}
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
