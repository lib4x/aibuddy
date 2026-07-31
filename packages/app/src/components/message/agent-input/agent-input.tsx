import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import type { ChatStatus } from "ai";
import { CheckCheck, ChevronDown, KeyRound, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { Model, ModelTier, PlanningMode, TaskApprovalMode, UserMetadata } from "@zapvol/common";
import { providerMetaMap } from "@zapvol/common";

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
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTools,
  usePromptInputAttachments,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";
import { useApiKeyList } from "@/hooks/queries/use-api-key";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useModelList, useUserModelList } from "@/hooks/queries/use-model";
import { useInputText, useSelectedModelId, useTaskUIActions, useTaskUIStore } from "@/stores/task-ui-store";

import { ApprovalModeSelector } from "./approval-mode-selector";
import { CapabilityBar } from "./capability-bar";
import { EditorCore } from "./editor/editor-core";
import type { MentionItem } from "./editor/mention-suggestion-popup";
import { LockedChip } from "./locked-chip";
import { PlanningModeSelector } from "./planning-mode-selector";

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
  ".zip",
];
const UPLOAD_MAX_FILE_SIZE = 50 * 1024 * 1024;

// Plain-text pastes longer than this many characters are auto-converted to a
// `.txt` attachment (Claude/ChatGPT-style) rather than dumped inline into the
// editor. Tunable; the editor falls through to a normal inline insert below it.
const PASTE_TO_FILE_THRESHOLD_CHARS = 2000;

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

// Model names are stored as "Provider: Model" (e.g. "OpenAI: GPT-5.4"). The
// provider is already conveyed by the group heading / logo / locked-chip logo,
// so the visible label drops the redundant "Provider: " prefix.
function modelDisplayName(name: string): string {
  const idx = name.indexOf(": ");
  return idx >= 0 ? name.slice(idx + 2) : name;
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
    /** Selected model — used only by the new-task create path to seed the
     *  task's bound model. Ignored on existing tasks (model is fixed) and chat. */
    model?: { slug: string; provider: string };
    /** Selected approval mode — like `model`, only the new-task create path uses
     *  it to seed the task's bound mode. Ignored on existing tasks and chat. */
    approvalMode?: TaskApprovalMode;
    /** Selected planning mode — like `approvalMode`, only the new-task create path
     *  uses it to seed the task's bound mode. Ignored on existing tasks and chat. */
    planningMode?: PlanningMode;
    /** Selected knowledge-base document ids — task-bound like `model`/`approvalMode`
     *  (the KB map is part of the cached prompt prefix, so it's fixed at create and
     *  immutable across turns). Only the new-task create path consumes it. */
    knowledgeIds?: string[];
    messageId?: string;
  }) => void | Promise<void>;
  status: ChatStatus;
  onStop?: () => void;
  headerSlot?: ReactNode;
  replaceInputArea?: ReactNode;
  hitlActive?: boolean;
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
   * When set, the task is bound to this model (slug) and the selector renders
   * locked (static chip, no dropdown) — submissions reuse this model. Null/
   * undefined → selectable (new task, before the first send fixes the model).
   */
  lockedModelSlug?: string | null;
  /**
   * Render the approval-mode selector (left group, next to attachments). Default
   * `false` — only task surfaces expose it (chat has no per-task loadout). When
   * the task is bound, pass `lockedApprovalMode` to render it as a static chip.
   */
  showApprovalMode?: boolean;
  /**
   * When set, the task is bound to this approval mode and the selector renders
   * locked (static chip). Null/undefined → selectable (new task). Mirrors
   * `lockedModelSlug`.
   */
  lockedApprovalMode?: TaskApprovalMode | null;
  /**
   * Render the planning-mode selector (left group, next to the approval selector).
   * Default `false` — only task surfaces expose it. When the task is bound, pass
   * `lockedPlanningMode` to render it as a static chip.
   */
  showPlanningMode?: boolean;
  /**
   * When set, the task is bound to this planning mode and the selector renders
   * locked (static chip). Null/undefined → selectable (new task). Mirrors
   * `lockedApprovalMode`.
   */
  lockedPlanningMode?: PlanningMode | null;
  /**
   * Render the "MCP" submenu inside the `+` menu — quick enable/
   * disable of installed MCP servers. Default `false`. Task and chat pass
   * `true`; surfaces without MCP leave it off.
   */
  showMcp?: boolean;
  /**
   * Render the "知识库 (Knowledge)" capability button — attaches ready knowledge
   * documents to the task (scopes the knowledge subagent's visible set). Default
   * `false`. Task passes `true`.
   */
  showKnowledge?: boolean;
  /**
   * Existing task: its CURRENT knowledge set (an array, even empty). Knowledge is an
   * editable RESOURCE — `onKnowledgeToggle` persists a change (applies to the next
   * message, never rewrites history). Null/undefined → new task, uses the store draft.
   */
  taskKnowledgeIds?: string[] | null;
  onKnowledgeToggle?: (id: string) => void;
  /**
   * Render the "技能 (Skills)" capability button — picking a skill inserts its
   * `/skill` chip into the editor (same activation as typing `/`). Default
   * `false`. Task passes `true`.
   */
  showSkills?: boolean;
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
  /**
   * Allow sending WHILE an agent is streaming ("mid-flight injection"). Default
   * `false` — task surfaces keep the idle-gate (a mid-turn submit would race the
   * task lock). Channels pass `true`: the composer never locks, and a send made
   * during a run is delivered soft (next-step) — @-mentioned member → its mailbox,
   * un-@-mentioned → the coordinator's next arbitration turn. The submit control
   * shows Send when the draft is non-empty (soft-inject) and Stop when empty.
   */
  allowSendWhileStreaming?: boolean;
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
  placeholder,
  showModelSelector = true,
  lockedModelSlug,
  showApprovalMode = false,
  lockedApprovalMode,
  showPlanningMode = false,
  lockedPlanningMode,
  showMcp = false,
  showKnowledge = false,
  taskKnowledgeIds,
  onKnowledgeToggle,
  showSkills = false,
  mentionables,
  showAttachments = true,
  allowSendWhileStreaming = false,
}: AgentInputProps) {
  const { t } = useTranslation("task");
  const [hasUploading, setHasUploading] = useState(false);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);
  // Editor instance is lifted here so the `+` menu's Skills submenu can toggle
  // the inline skill chips. State (not ref) so children re-render once ready.
  const [editor, setEditor] = useState<Editor | null>(null);
  const [text, setText] = useState("");

  // Mid-flight (channels): while an agent streams, present the submit control as
  // Send when the user has typed something (soft-inject / next-step delivery),
  // and keep Stop only when the draft is empty (so the run stays cancelable).
  const midFlightSend =
    allowSendWhileStreaming && (status === "streaming" || status === "submitted") && Boolean(text.trim());
  const submitStatus: ChatStatus = midFlightSend ? "ready" : status;

  const selectedModelId = useSelectedModelId(taskId);
  const { data: systemModels = [], isPending: systemPending } = useModelList();
  const { data: userModels = [], isPending: userPending } = useUserModelList();
  const modelsLoaded = !systemPending && !userPending;
  const models = useMemo(() => {
    const systemSlugs = new Set(systemModels.map((m) => m.slug));
    const deduped = userModels.filter((m) => !systemSlugs.has(m.slug));
    return [...systemModels, ...deduped];
  }, [systemModels, userModels]);

  // Only offer models the operator can actually run given their configured
  // credentials — the selector stays consistent with API-key settings. A model
  // is available when: it's platform-provided (web, keyless), OR the user holds
  // a gateway key (routes to any model), OR a direct key for one of the model's
  // providers. On desktop (BYOK-only, no platform models): no key → nothing; a
  // direct provider key → that provider's models; a gateway key (e.g. AI
  // Gateway) → the whole catalog it can serve. Lookups for the selected / locked
  // model still use the full `models` so a bound model renders even if its key
  // was removed.
  const { data: apiKeys = [] } = useApiKeyList();
  const availableModels = useMemo(() => {
    const keyProviders = new Set(apiKeys.map((k) => k.provider));
    const hasGatewayKey = [...keyProviders].some((p) => providerMetaMap[p]?.compatMode === "gateway");
    return models.filter(
      (m) => m.source === "platform" || hasGatewayKey || m.providers.some((p) => keyProviders.has(p)),
    );
  }, [models, apiKeys]);

  const { data: subscription } = useSubscription();
  const userTier: ModelTier = subscription?.tier ?? "pro";

  const { setSelectedModelId, resetInput } = useTaskUIActions();

  // External seed → editor. The new-task landing's starter cards write their
  // prompt to the store's `inputText` (they have no editor handle of their
  // own); apply it into the TipTap instance once it arrives, focus the caret
  // at the end, then clear the store so a remount / re-render doesn't re-inject
  // a stale draft. Replaces current content — matches "drop this prompt into
  // the composer" semantics.
  const seedText = useInputText();
  useEffect(() => {
    if (!editor || !seedText) return;
    const paragraphs = seedText
      .split("\n")
      .map((line) =>
        line.length > 0 ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" },
      );
    editor.commands.setContent({ type: "doc", content: paragraphs });
    editor.commands.focus("end");
    setText(seedText);
    resetInput();
  }, [editor, seedText, resetInput]);

  const selectedModelData = useMemo(() => {
    return models.find((m) => m.id === selectedModelId) ?? null;
  }, [models, selectedModelId]);

  // When the task is bound to a model, resolve it by SLUG (metadata stores the
  // slug, not the row id). `lockedModel` may be null if the bound model isn't
  // in the user's list anymore — we still lock and show the slug as a fallback.
  const lockedModel = useMemo(
    () => (lockedModelSlug ? (models.find((m) => m.slug === lockedModelSlug) ?? null) : null),
    [models, lockedModelSlug],
  );
  const isLocked = !!lockedModelSlug;

  // Default-selection effects only matter while the model is still selectable.
  useEffect(() => {
    if (isLocked || !modelsLoaded || availableModels.length === 0) return;
    const ids = new Set(availableModels.map((m) => m.id));
    if (!selectedModelId || !ids.has(selectedModelId)) {
      setSelectedModelId(availableModels[0].id, taskId ?? null);
    }
  }, [isLocked, modelsLoaded, availableModels, selectedModelId, taskId, setSelectedModelId]);

  useEffect(() => {
    if (isLocked || !selectedModelData || availableModels.length === 0) return;
    if (!isModelAccessible(selectedModelData, userTier)) {
      const fallback = availableModels.find((m) => isModelAccessible(m, userTier));
      if (fallback) setSelectedModelId(fallback.id, taskId ?? null);
    }
  }, [isLocked, userTier, selectedModelData, availableModels, taskId, setSelectedModelId]);

  // Group by provider so the provider identity (logo) is shown once per group
  // heading instead of repeated on every row. Within a provider: BYOK last,
  // then tier, then name. Provider groups themselves are alpha-ordered.
  const modelGroups = useMemo(() => {
    const cmp = (a: Model, b: Model) => {
      const providerDiff = a.provider.localeCompare(b.provider);
      if (providerDiff !== 0) return providerDiff;
      const sourceDiff = (a.source === "byok" ? 1 : 0) - (b.source === "byok" ? 1 : 0);
      if (sourceDiff !== 0) return sourceDiff;
      const tierDiff = TIER_ORDER[a.minTier] - TIER_ORDER[b.minTier];
      if (tierDiff !== 0) return tierDiff;
      return a.name.localeCompare(b.name);
    };
    const groups: { provider: string; models: Model[] }[] = [];
    for (const m of [...availableModels].sort(cmp)) {
      const last = groups[groups.length - 1];
      if (last && last.provider === m.provider) last.models.push(m);
      else groups.push({ provider: m.provider, models: [m] });
    }
    return groups;
  }, [availableModels]);

  const handleSubmit = useCallback(
    (message: PromptInputMessage) => {
      // Compose-ahead is allowed (editor stays editable during a run). Sending is
      // gated to idle EXCEPT when the surface opts into mid-flight injection
      // (channels): a task-surface mid-turn submit would race the task lock (409)
      // and land as an orphan, so it stays gated; a channel send during a run is
      // soft-delivered downstream (mailbox / next arbitration).
      if (!allowSendWhileStreaming && (status === "submitted" || status === "streaming")) return;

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
      // Metadata no longer carries the model — the model is a task-level binding
      // passed via `model` below (seeds task.model_slug at create). Metadata only
      // carries per-send context (mcp toggles, attachment count, …).
      let metadata: UserMetadata | undefined;
      let model: { slug: string; provider: string } | undefined;
      if (showModelSelector) {
        const mcpServerIds = [...useTaskUIStore.getState().enabledMcpServerIds];
        // 思考档位不再由 composer 逐轮下发:它是模型行上的属性,后端 resolveModel 派生。
        metadata = {
          createdAt: Date.now(),
          useMicrophone: false,
          attachmentCount: message.files?.length || 0,
          ...(mcpServerIds.length > 0 && { mcpServerIds }),
        };
        if (isLocked && lockedModelSlug) {
          // Model is fixed for this task (no tier gate — validated at create).
          model = {
            slug: lockedModelSlug,
            provider: lockedModel?.source === "byok" ? lockedModel.provider : "platform",
          };
        } else {
          const selected = models.find((m) => m.id === selectedModelId);
          if (selected && !isModelAccessible(selected, userTier)) {
            toast.error(t("input.tierRequired"));
            return;
          }
          model = {
            slug: selected?.slug ?? selectedModelId,
            provider: selected?.source === "byok" ? selected.provider : "platform",
          };
        }
      }

      // Approval mode — task-bound like the model, so only the new-task create
      // path consumes it (existing tasks read their locked mode server-side).
      // Locked → reuse the bound mode; otherwise read the current store pick.
      let approvalMode: TaskApprovalMode | undefined;
      if (showApprovalMode) {
        approvalMode = lockedApprovalMode ?? useTaskUIStore.getState().selectedApprovalMode;
      }

      // Planning mode — task-bound like approval mode; same create-path-only consumption.
      let planningMode: PlanningMode | undefined;
      if (showPlanningMode) {
        planningMode = lockedPlanningMode ?? useTaskUIStore.getState().selectedPlanningMode;
      }

      // Knowledge bases — task-bound like model/approval; captured at create, then
      // fixed (the KB map is part of the cached prompt prefix). Only sent on the
      // knowledge-enabled surface; empty selection → omitted (subagent inactive).
      let knowledgeIds: string[] | undefined;
      if (showKnowledge) {
        const ids = [...useTaskUIStore.getState().enabledKnowledgeIds];
        knowledgeIds = ids.length > 0 ? ids : undefined;
      }

      onSend({
        text: message.text || "",
        files: message.files,
        metadata,
        model,
        approvalMode,
        planningMode,
        knowledgeIds,
      });

      // PromptInput's onSubmit handler calls form.reset() right after this
      // — that fires the `reset` event which EditorBridge listens for to
      // wipe the editor (skill chips included). We just clear our text mirror.
      setText("");
    },
    [
      status,
      allowSendWhileStreaming,
      onSend,
      userTier,
      models,
      selectedModelId,
      showModelSelector,
      isLocked,
      lockedModelSlug,
      lockedModel,
      showApprovalMode,
      lockedApprovalMode,
      showPlanningMode,
      lockedPlanningMode,
      showKnowledge,
      t,
    ],
  );

  // Surface pre-upload rejections (size / count / type) — otherwise the file is
  // dropped silently and the user sees nothing happen. Post-upload failures
  // already toast inside PromptInput.
  const handleUploadError = useCallback(
    (e: { code: "max_files" | "max_file_size" | "accept"; message: string }) => {
      const messages: Record<typeof e.code, string> = {
        max_file_size: t("input.uploadError.tooLarge", {
          max: Math.floor(UPLOAD_MAX_FILE_SIZE / (1024 * 1024)),
        }),
        max_files: t("input.uploadError.tooMany"),
        accept: t("input.uploadError.badType"),
      };
      toast.error(messages[e.code] ?? e.message);
    },
    [t],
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
          onError={handleUploadError}
          onUploadingChange={setHasUploading}
          onSubmit={handleSubmit}
          uploadUrl="/api/attachments"
        >
          <PromptInputHeader>
            {/* Only attachments get an always-on header preview: the attachment button
                just opens a file dialog, so this strip is its sole surface to see/remove
                selected files. Knowledge / MCP are NOT mirrored here — their capability
                buttons carry a count badge and their pickers show + manage the selection
                on click, so a persistent chip strip would be a redundant third surface. */}
            <AgentInputAttachmentsDisplay />
          </PromptInputHeader>

          <PromptInputBody>
            <EditorBridge
              text={text}
              setText={setText}
              placeholder={hitlActive ? t("input.hitlActive", "请先回复上方请求") : (placeholder ?? "")}
              disabled={!!hitlActive}
              mentionables={mentionables}
              skillsEnabled={showSkills}
              pasteToFileThreshold={PASTE_TO_FILE_THRESHOLD_CHARS}
              onEditorReady={setEditor}
            />
          </PromptInputBody>

          {/* @container/bar: the footer is a container-query context so the
              capability + mode labels collapse to icon-only under the breakpoint
              and the control row never wraps (see CapabilityBar / ModeSelector). */}
          <PromptInputFooter className="@container/bar !py-1">
            <PromptInputTools className="min-w-0">
              {(showAttachments || showMcp || showKnowledge || showSkills) && (
                <CapabilityBar
                  editor={editor}
                  showAttachments={showAttachments}
                  showSkills={showSkills}
                  showKnowledge={showKnowledge}
                  showMcp={showMcp}
                  taskKnowledgeIds={taskKnowledgeIds}
                  onKnowledgeToggle={onKnowledgeToggle}
                />
              )}

              {showApprovalMode && <ApprovalModeSelector lockedMode={lockedApprovalMode} />}
              {showPlanningMode && <PlanningModeSelector lockedMode={lockedPlanningMode} />}
            </PromptInputTools>

            {/* Right group — model selector sits next to Submit (industry
                convention: the model is a per-send parameter, grouped with the
                send action, not with the left-side attachment tools). */}
            <PromptInputTools>
              {showModelSelector && isLocked && (
                // Model bound to this task (immutable) — unified locked-chip: click
                // opens a read-only popover with the value + why it's fixed.
                <LockedChip
                  collapseAt="3xl"
                  icon={
                    lockedModel?.provider ? (
                      <ModelSelectorLogo className="size-4" height={16} provider={lockedModel.provider} width={16} />
                    ) : null
                  }
                  label={t("model.label", "模型")}
                  value={lockedModel ? modelDisplayName(lockedModel.name) : (lockedModelSlug ?? "")}
                />
              )}

              {showModelSelector && !isLocked && (
                <ModelSelector open={modelSelectorOpen} onOpenChange={setModelSelectorOpen}>
                  <ModelSelectorTrigger asChild>
                    <PromptInputButton className="text-muted-foreground gap-1.5">
                      {selectedModelData && (
                        <ModelSelectorLogo className="size-4" provider={selectedModelData.provider} />
                      )}
                      <span className="hidden max-w-40 truncate text-xs @3xl/bar:inline">
                        {selectedModelData ? modelDisplayName(selectedModelData.name) : t("model.select")}
                      </span>
                      <ChevronDown className="size-3 shrink-0 opacity-60" />
                    </PromptInputButton>
                  </ModelSelectorTrigger>
                  <ModelSelectorContent align="end">
                    <ModelSelectorInput placeholder={t("model.search")} />
                    <ModelSelectorList>
                      <ModelSelectorEmpty>{t("model.empty")}</ModelSelectorEmpty>
                      {modelGroups.map(({ provider, models: groupModels }) => (
                        <ModelSelectorGroup
                          key={provider}
                          heading={
                            <span className="flex items-center gap-1.5">
                              <ModelSelectorLogo provider={provider} className="size-3.5" />
                              <span className="capitalize">{provider}</span>
                            </span>
                          }
                        >
                          {groupModels.map((m) => {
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
                                className={cn(!accessible && "opacity-50", isSelected && "bg-primary/5")}
                              >
                                <ModelSelectorName className={cn(isSelected && "text-primary font-medium")}>
                                  {modelDisplayName(m.name)}
                                </ModelSelectorName>
                                {showTierBadge && (
                                  <span
                                    className={cn(
                                      "text-2xs inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 leading-none font-medium capitalize",
                                      TIER_BADGE_STYLES[m.minTier],
                                    )}
                                  >
                                    {!accessible && <Lock className="size-2.5 text-inherit" />}
                                    {m.minTier}
                                  </span>
                                )}
                                {isByok && (
                                  <KeyRound
                                    className="size-3 shrink-0 text-amber-600 dark:text-amber-400"
                                    aria-label="BYOK · your API key"
                                  />
                                )}
                                {isSelected && (
                                  <CheckCheck className="text-primary size-4 shrink-0" aria-label="Selected" />
                                )}
                              </ModelSelectorItem>
                            );
                          })}
                        </ModelSelectorGroup>
                      ))}
                    </ModelSelectorList>
                  </ModelSelectorContent>
                </ModelSelector>
              )}

              <PromptInputSubmit
                // Generating (submitted OR streaming) → button is Stop, keep it
                // enabled so the connecting phase is cancelable. Idle → it's
                // Send, disable on empty draft. Also blocked by HITL / uploads.
                // `submitStatus` flips to "ready" for channel mid-flight sends so
                // a non-empty draft shows Send (soft-inject) instead of Stop.
                disabled={
                  hitlActive ||
                  hasUploading ||
                  (submitStatus !== "streaming" && submitStatus !== "submitted" && !text.trim())
                }
                status={submitStatus}
                onStop={onStop}
              />
            </PromptInputTools>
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
  skillsEnabled,
  pasteToFileThreshold,
  onEditorReady,
}: {
  text: string;
  setText: (text: string) => void;
  placeholder: string;
  disabled: boolean;
  mentionables?: MentionItem[];
  /** Gates the `/skill` trigger — mirrors AgentInput's `showSkills`. */
  skillsEnabled: boolean;
  /** Char threshold above which a plain-text paste becomes a `.txt` attachment. */
  pasteToFileThreshold: number;
  /** Lifts the editor instance to the parent (for the Skills submenu). */
  onEditorReady?: (editor: Editor) => void;
}) {
  const editorRef = useRef<Editor | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmitRequest = useCallback(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const submitButton = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;
    // Enter mirrors the submit button's availability. During generation the
    // button morphs into Stop (`type="button"`), so there's NO submit button —
    // treat that (submitButton == null) as "don't submit", same as disabled.
    // Otherwise Enter would bypass the gate and fire a concurrent send.
    if (!submitButton || submitButton.disabled) return;
    form.requestSubmit();
  }, []);

  const handleReady = useCallback(
    (editor: Editor) => {
      editorRef.current = editor;
      onEditorReady?.(editor);
    },
    [onEditorReady],
  );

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
        skillsEnabled={skillsEnabled}
        pasteToFileThreshold={pasteToFileThreshold}
      />
    </>
  );
}
