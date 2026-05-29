import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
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
  PromptInputTools,
  usePromptInputAttachments,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useModelList, useUserModelList } from "@/hooks/queries/use-model";
import { useSelectedModelId, useTaskUIActions, useTaskUIStore } from "@/stores/task-ui-store";

import { EditorCore } from "./editor/editor-core";
import type { MentionItem } from "./editor/mention-suggestion-popup";

export type { MentionItem };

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
const UPLOAD_MAX_FILE_SIZE = 10 * 1024 * 1024;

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
// AgentInput — shared agent compose surface (task & chat).
//
// NOTE (Phase 1 of input dedup): model selector + MCP server ids still come
// from task-ui-store. Chat will pass its own selectedModelId or hide model
// selector via a `showModelSelector` prop (Phase 2). For now task is the sole
// consumer; the store dep is the smell to clean before chat integrates.
// ─────────────────────────────────────────────

export interface AgentInputProps {
  taskId?: string;
  onSend: (message: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    messageId?: string;
  }) => void | Promise<void>;
  status: ChatStatus;
  onStop?: () => void;
  headerSlot?: ReactNode;
  replaceInputArea?: ReactNode;
  hitlActive?: boolean;
  extraTools?: ReactNode;
  placeholder?: string;
  /**
   * Render the model selector + read selected-model / MCP metadata from
   * task-ui-store. Default `true` (task). Pass `false` for chat where the
   * user doesn't pick model/MCP per-message — submission becomes metadata-
   * minimal (createdAt + useMicrophone + attachmentCount only) and tier
   * gating is skipped.
   */
  showModelSelector?: boolean;
  /**
   * When provided, enables `@mention` typeahead with these items. Pass
   * undefined (default) to disable mention support — used by task. Chat
   * passes the channel's agent members.
   */
  mentionables?: MentionItem[];
  /**
   * Render the attachment menu (paperclip → add files / paste-to-attach).
   * Default `true`. Pass `false` when the consumer's send-path can't carry
   * files yet (chat WS `send_message` only takes `{content, agentId}` — wire
   * the protocol first before exposing the menu).
   */
  showAttachments?: boolean;
}

// State model:
//   - `text` lives here (controlled). Editor → `text` via onTextChange.
//   - `<input name="message" value={text}>` participates in FormData so the
//     PromptInput's existing form submission read works unchanged.
//   - On submit: handleSubmit clears `text`; PromptInput also calls
//     `form.reset()` which we listen for to clear the editor instance.

export function AgentInput({
  taskId,
  onSend,
  status,
  onStop,
  headerSlot,
  replaceInputArea,
  hitlActive,
  extraTools,
  placeholder,
  showModelSelector = true,
  mentionables,
  showAttachments = true,
}: AgentInputProps) {
  const { t } = useTranslation("task");
  const [hasUploading, setHasUploading] = useState(false);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);
  const [text, setText] = useState("");

  const selectedModelId = useSelectedModelId(taskId);
  const { data: systemModels = [], isPending: systemPending } = useModelList();
  const { data: userModels = [], isPending: userPending } = useUserModelList();
  const modelsLoaded = !systemPending && !userPending;
  const models = useMemo(() => {
    const systemSlugs = new Set(systemModels.map((m) => m.slug));
    const deduped = userModels.filter((m) => !systemSlugs.has(m.slug));
    return [...systemModels, ...deduped];
  }, [systemModels, userModels]);

  const { data: subscription } = useSubscription();
  const userTier: ModelTier = subscription?.tier ?? "pro";

  const { setSelectedModelId } = useTaskUIActions();

  const selectedModelData = useMemo(() => {
    return models.find((m) => m.id === selectedModelId) ?? null;
  }, [models, selectedModelId]);

  useEffect(() => {
    if (!modelsLoaded || models.length === 0) return;
    const ids = new Set(models.map((m) => m.id));
    if (!selectedModelId || !ids.has(selectedModelId)) {
      setSelectedModelId(models[0].id, taskId ?? null);
    }
  }, [modelsLoaded, models, selectedModelId, taskId, setSelectedModelId]);

  useEffect(() => {
    if (!selectedModelData || models.length === 0) return;
    if (!isModelAccessible(selectedModelData, userTier)) {
      const fallback = models.find((m) => isModelAccessible(m, userTier));
      if (fallback) setSelectedModelId(fallback.id, taskId ?? null);
    }
  }, [userTier, selectedModelData, models, taskId, setSelectedModelId]);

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

      // Task path: validate tier + build full UserMetadata (modelId / provider
      // / MCP server ids) from task-ui-store.
      // Chat path (showModelSelector=false): skip — chat doesn't pick model
      // per-message and doesn't surface MCP toggles, so we send no metadata
      // at all. The chat layer builds its own (agent routing, etc.) downstream.
      let metadata: UserMetadata | undefined;
      if (showModelSelector) {
        const model = models.find((m) => m.id === selectedModelId);
        if (model && !isModelAccessible(model, userTier)) {
          toast.error(t("input.tierRequired"));
          return;
        }
        const mcpServerIds = [...useTaskUIStore.getState().enabledMcpServerIds];
        metadata = {
          createdAt: Date.now(),
          modelId: model?.slug ?? selectedModelId,
          modelProvider: model?.source === "byok" ? model.provider : "platform",
          useMicrophone: false,
          attachmentCount: message.files?.length || 0,
          ...(mcpServerIds.length > 0 && { mcpServerIds }),
        };
      }

      onSend({
        text: message.text || "",
        files: message.files,
        metadata,
      });

      // PromptInput's onSubmit handler calls form.reset() right after this
      // — that fires the `reset` event which EditorBridge listens for to
      // wipe the editor. We just clear our local text mirror here.
      setText("");
    },
    [onSend, userTier, models, selectedModelId, showModelSelector, t],
  );

  // HITL takeover — when `replaceInputArea` is set, render it instead of
  // the editor + footer. Header slot still renders for status indicators.
  // 用中性 surface（bg-card + border）而非主题 tint：HITL 已经在结构上接管输入区，
  // 不需要再用主题色喊一遍；中性面板跨品牌色主题更稳定。
  if (replaceInputArea) {
    return (
      <div className="w-full pb-2">
        <div className="bg-card border-border flex flex-col overflow-hidden rounded-2xl border">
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
            <EditorBridge
              text={text}
              setText={setText}
              placeholder={hitlActive ? t("input.hitlActive", "请先回复上方请求") : (placeholder ?? "")}
              disabled={!!hitlActive}
              mentionables={mentionables}
            />
          </PromptInputBody>

          <PromptInputFooter className="!py-1">
            <PromptInputTools>
              {showAttachments && (
                <PromptInputActionMenu>
                  <PromptInputActionMenuTrigger />
                  <PromptInputActionMenuContent>
                    <PromptInputActionAddAttachments
                      label={t("input.addAttachment", { defaultValue: "Add photos or files" })}
                    />
                  </PromptInputActionMenuContent>
                </PromptInputActionMenu>
              )}

              {extraTools}

              {showModelSelector && (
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
                            className={cn(!accessible && "opacity-50")}
                          >
                            <ModelSelectorLogo provider={m.provider} />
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
              )}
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

// ─────────────────────────────────────────────
// EditorBridge — wires EditorCore's serialized text into a controlled
// hidden input that participates in FormData; clears the TipTap instance
// when the surrounding form fires `reset` (PromptInput auto-resets on
// successful submit).
// ─────────────────────────────────────────────

function EditorBridge({
  text,
  setText,
  placeholder,
  disabled,
  mentionables,
}: {
  text: string;
  setText: (text: string) => void;
  placeholder: string;
  disabled: boolean;
  mentionables?: MentionItem[];
}) {
  const editorRef = useRef<Editor | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmitRequest = useCallback(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const submitButton = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    if (submitButton?.disabled) return;
    form.requestSubmit();
  }, []);

  const handleReady = useCallback((editor: Editor) => {
    editorRef.current = editor;
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    const form = input?.form;
    if (!form) return;
    const onReset = () => {
      editorRef.current?.commands.clearContent();
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  return (
    <>
      {/* Controlled hidden input → FormData sees it natively. */}
      <input ref={inputRef} type="hidden" name="message" value={text} readOnly />
      <EditorCore
        placeholder={placeholder}
        disabled={disabled}
        onTextChange={setText}
        onSubmitRequest={handleSubmitRequest}
        onReady={handleReady}
        mentionables={mentionables}
      />
    </>
  );
}
