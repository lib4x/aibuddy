import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChatStatus } from "ai";
import { Check, KeyRound, Lock } from "lucide-react";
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
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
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
import { TextareaRefProvider } from "@/components/ai-elements/textarea-ref-context";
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
  /** Slot rendered above the input (status indicators, agent thinking, etc.) */
  headerSlot?: ReactNode;
  /**
   * When set, **completely replaces** the textarea + submit area (Claude Code
   * style HITL takeover). For lightweight HITL where the response is a small
   * set of buttons / picker — confirm, ask_user_question. The user cannot
   * compose new messages until this resolves.
   */
  replaceInputArea?: ReactNode;
  /**
   * When true (and `replaceInputArea` is NOT set), textarea + submit are
   * disabled with a "respond above first" placeholder. For rich HITL whose
   * form lives in chat (draft_schedule) — textarea stays visible but locked.
   */
  hitlActive?: boolean;
  /**
   * Slot rendered behind the textarea — for pixel-mirrored overlays such as
   * inline `/skill-name` chip rendering. Layout-neutral: must use absolute
   * positioning matching the textarea's font / padding / line-height. Sees
   * the same `text` value via the `useInputText` store hook.
   */
  textareaOverlay?: ReactNode;
  /** Extra tools rendered in the footer (e.g. MCP selector) */
  extraTools?: ReactNode;
  placeholder?: string;
}

// ─────────────────────────────────────────────
// AgentInput main component
// ─────────────────────────────────────────────

export function AgentInput({
  taskId,
  onSend,
  status,
  onStop,
  headerSlot,
  replaceInputArea,
  hitlActive,
  textareaOverlay,
  extraTools,
  placeholder,
}: AgentInputProps) {
  const { t } = useTranslation("task");
  const [hasUploading, setHasUploading] = useState(false);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);

  // The wrapper around overlay + PromptInputTextarea — only present when an
  // overlay is provided. We capture the textarea once it mounts and expose
  // it to overlay children via context, so they don't need DOM-walking
  // querySelectors keyed on textarea internals.
  const overlayWrapperRef = useRef<HTMLDivElement | null>(null);
  const [textareaEl, setTextareaEl] = useState<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    if (!textareaOverlay) return;
    const wrapper = overlayWrapperRef.current;
    if (!wrapper) return;
    setTextareaEl(wrapper.querySelector("textarea"));
  }, [textareaOverlay]);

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

  // Sort all models in a single flat list — provider grouping was visual
  // overhead (one heading row per provider, ~5 wasted rows for 5 brands)
  // when the actual differentiation users care about is platform vs BYOK,
  // already conveyed by an inline badge on the row itself.
  //
  // Sort key: source (platform first) → provider (alphabetical, so same-brand
  // models cluster) → tier (lite < pro < ultra) → name. The tier sort within
  // a provider preserves the "cheap → expensive" reading order.
  const sortedModels = useMemo(() => {
    const cmp = (a: Model, b: Model) => {
      const sourceDiff = (a.source === "byok" ? 1 : 0) - (b.source === "byok" ? 1 : 0);
      if (sourceDiff !== 0) return sourceDiff;
      const providerDiff = a.provider.localeCompare(b.provider);
      if (providerDiff !== 0) return providerDiff;
      const tierDiff = TIER_ORDER[a.minTier] - TIER_ORDER[b.minTier];
      if (tierDiff !== 0) return tierDiff;
      return a.name.localeCompare(b.name);
    };
    return [...models].sort(cmp);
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

  // HITL takeover — when `replaceInputArea` is set, render it instead of the
  // textarea + footer. Header slot still renders for status indicators.
  if (replaceInputArea) {
    return (
      <div className="w-full pb-2">
        <div className="bg-primary/5 flex flex-col overflow-hidden rounded-2xl">
          {headerSlot}
          {replaceInputArea}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full pb-2">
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
            {textareaOverlay ? (
              <TextareaRefProvider value={textareaEl}>
                <div ref={overlayWrapperRef} className="relative w-full">
                  {textareaOverlay}
                  {/* Textarea is the input carrier — it owns caret, selection,
                      IME, paste, and FormData. Its own glyphs are hidden
                      (`text-transparent`) so the overlay's mirror is the sole
                      visible text source; caret stays visible via
                      `caret-foreground`. Placeholder color is set explicitly
                      by the base Textarea component, so it survives the
                      transparent text-color override. */}
                  <PromptInputTextarea
                    className={cn(
                      "caret-foreground min-h-0 bg-transparent py-2 text-transparent",
                      hitlActive && "pointer-events-none opacity-50",
                    )}
                    onChange={(event) => setInputText(event.target.value)}
                    placeholder={hitlActive ? t("input.hitlActive", "请先回复上方请求") : placeholder}
                    value={text}
                    disabled={hitlActive}
                  />
                </div>
              </TextareaRefProvider>
            ) : (
              <PromptInputTextarea
                className={cn("min-h-0 py-2", hitlActive && "pointer-events-none opacity-50")}
                onChange={(event) => setInputText(event.target.value)}
                placeholder={hitlActive ? t("input.hitlActive", "请先回复上方请求") : placeholder}
                value={text}
                disabled={hitlActive}
              />
            )}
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

                    {/* Single flat list — kept the leading per-row provider
                        logo (identity cue when scanning), removed the
                        multi-provider LogoGroup (admin-level cross-provider
                        info, not a user-facing decision input). */}
                    {sortedModels.map((m) => {
                      const accessible = isModelAccessible(m, userTier);
                      const isByok = m.source === "byok";
                      const showTierBadge = !isByok && m.minTier !== "lite";
                      const isSelected = selectedModelId === m.id;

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
                          // No `bg-primary/10` on selected — it competes with
                          // cmdk's `data-[selected=true]:bg-accent` (hover /
                          // keyboard-focus). Persistent selection is shown
                          // via the trailing Check icon instead, which never
                          // collides with hover state.
                          className={cn(!accessible && "opacity-50")}
                        >
                          <ModelSelectorLogo provider={m.provider} />
                          {/* Two signals for the persistent-selected state,
                              both in primary color so they read as one cue:
                                1. Name in `text-primary font-medium` — the
                                   eye's main scan target carries the signal.
                                2. Trailing Check icon — confirmation cue.
                              No background applied; hover (`bg-accent`) stays
                              independent and never collides. */}
                          <ModelSelectorName className={cn(isSelected && "text-primary font-medium")}>
                            {m.name}
                          </ModelSelectorName>

                          {showTierBadge && (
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

                          {isByok && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-amber-600 dark:text-amber-400">
                              <KeyRound className="size-2.5" />
                              API
                            </span>
                          )}

                          {isSelected && (
                            <Check className="text-primary size-4 shrink-0" strokeWidth={2.5} aria-label="Selected" />
                          )}
                        </ModelSelectorItem>
                      );
                    })}
                  </ModelSelectorList>
                </ModelSelectorContent>
              </ModelSelector>
            </PromptInputTools>

            <PromptInputSubmit
              disabled={
                hitlActive || status === "submitted" || hasUploading || (status !== "streaming" && !text.trim())
              }
              status={status}
              onStop={onStop}
            />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  );
}
