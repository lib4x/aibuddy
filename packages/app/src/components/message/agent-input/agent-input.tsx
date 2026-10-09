import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVolcengineAsr } from "@/hooks/use-volcengine-asr";
import type { Editor } from "@tiptap/react";
import type { ChatStatus } from "ai";
import { AudioLines, CheckCheck, ChevronDown, KeyRound, Mic, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { PlanningMode, UserMetadata } from "@aibuddy/common";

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
  type PromptInputSubmitProps,
} from "@/components/ai-elements/prompt-input";
import { modelDisplayName, modelPickerValue, useSelectableModels } from "@/hooks/use-selectable-models";
import { useInputText, useSelectedModelId, useTaskUIActions, useTaskUIStore } from "@/stores/task-ui-store";

import { CapabilityBar, CapButton } from "./capability-bar";
import { EditorCore } from "./editor/editor-core";
import type { MentionItem } from "./editor/mention-suggestion-popup";
import { PLANNING_MODE_METAS, PlanningModeSelector } from "./planning-mode-selector";
import { SealedCluster, type SealedSegment } from "./sealed-cluster";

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
// Model-name display + catalog derivation live in the shared `useSelectableModels`
// hook. Models are no longer tier-gated (capability is universal, tier only meters
// quota), so the selector shows every available model equally — no tier badge, no
// lock. The row's right column carries the context window instead.
// ─────────────────────────────────────────────

/** Compact context-window label for a model row (200000 → "200K", 1_000_000 → "1M"). */
function formatContextWindow(n: number): string {
  if (n >= 1_000_000) return `${Number.isInteger(n / 1_000_000) ? n / 1_000_000 : (n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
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
// AgentInput — shared agent compose surface (task & chat).
//
// NOTE (Phase 1 of input dedup): model selector + MCP server ids still come
// from task-ui-store. Chat will pass its own selectedModelId or hide model
// selector via a `showModelSelector` prop (Phase 2). For now task is the sole
// consumer; the store dep is the smell to clean before chat integrates.
// ─────────────────────────────────────────────

export interface AgentInputProps {
  taskId?: string;
  /**
   * One-shot text to seed the editor with on mount (e.g. a summoned team's
   * starter prompt). Applied ONCE via a ref guard — unlike the store-based
   * `inputText` seed, it's passed explicitly so it can't race navigation/mount.
   */
  initialText?: string;
  /**
   * One-shot leading @mention chip to seed alongside `initialText` (summoned
   * expert). `id` = slug (routing), `label` = display name, `avatar` = face.
   */
  initialMention?: { id: string; label: string; avatar?: string | null };
  onSend: (message: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    /** Selected model — used only by the new-task create path to seed the
     *  task's bound model. Ignored on existing tasks (model is fixed) and chat. */
    model?: { slug: string; provider: string };
    /** Selected planning mode — like `model`, only the new-task create path
     *  uses it to seed the task's bound mode. Ignored on existing tasks and chat. */
    planningMode?: PlanningMode;
    /** Selected knowledge-base document ids — task-bound like `model`/`planningMode`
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
   * When set, the task is bound to this model (slug) — instead of the selector,
   * the model shows as a segment in the right group's sealed capsule (alongside
   * planning), submissions reuse it. Null/undefined → selectable (new task,
   * before the first send fixes the model).
   */
  lockedModelSlug?: string | null;
  /**
   * Render the planning-mode selector in the right group, before the model
   * selector (axis: left = editable 资源, right = 契约 bindings + send). Default
   * `false` — only task surfaces expose it. When the task is bound, pass
   * `lockedPlanningMode` and it moves into the sealed capsule.
   */
  showPlanningMode?: boolean;
  /**
   * When set, the task is bound to this planning mode — shown as a segment in the
   * right group's sealed capsule. Null/undefined → selectable (new task). Locks
   * together with `lockedModelSlug`.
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
  /**
   * Compact composer — tighter editor floor (min-h-9) for narrow surfaces like the docked copilot.
   * Purely dimensional; capability toggles are controlled separately by the `show*` flags.
   */
  compact?: boolean;
  /**
   * Show the microphone (voice input) button. Connects to Volcengine real-time ASR.
   * Interim results render as ghost text in the editor; finalized sentences are inserted
   * as real content. Default `false`. Requires `VOLCENGINE_ASR_API_KEY` on the server.
   */
  showVoice?: boolean;
}

// State model:
//   - `text` lives here (controlled). Editor → `text` via onTextChange.
//   - `<input name="message" value={text}>` participates in FormData so the
//     PromptInput's existing form submission read works unchanged.
//   - On submit: handleSubmit clears `text`; PromptInput also calls
//     `form.reset()` which we listen for to clear the editor instance.

export function AgentInput({
  taskId,
  initialText,
  initialMention,
  onSend,
  status,
  onStop,
  headerSlot,
  replaceInputArea,
  hitlActive,
  placeholder,
  showModelSelector = true,
  lockedModelSlug,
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
  compact = false,
  showVoice = false,
}: AgentInputProps) {
  const { t } = useTranslation("task");
  const [hasUploading, setHasUploading] = useState(false);
  const [modelSelectorOpen, setModelSelectorOpen] = useState(false);
  // Editor instance is lifted here so the `+` menu's Skills submenu can toggle
  // the inline skill chips. State (not ref) so children re-render once ready.
  const [editor, setEditor] = useState<Editor | null>(null);
  const [text, setText] = useState("");

  // Voice input — Volcengine real-time ASR.
  // Final utterances are inserted into the editor as real content;
  // interim results show as ghost text (non-destructive decoration).
  const asr = useVolcengineAsr({
    onFinalText: (finalText) => {
      if (!editor) return;
      // insertContent fires onUpdate → onTextChange → setText automatically.
      editor.commands.insertContent(finalText + " ");
    },
  });

  const handleVoiceToggle = useCallback(() => {
    if (asr.state === "listening") {
      asr.stop();
    } else {
      void asr.start();
    }
  }, [asr]);

  // Mid-flight (channels): while an agent streams, present the submit control as
  // Send when the user has typed something (soft-inject / next-step delivery),
  // and keep Stop only when the draft is empty (so the run stays cancelable).
  const midFlightSend =
    allowSendWhileStreaming && (status === "streaming" || status === "submitted") && Boolean(text.trim());
  const submitStatus: ChatStatus = midFlightSend ? "ready" : status;

  const selectedModelId = useSelectedModelId(taskId);
  // Catalog derivation (models / availability / grouping / tier) shared with the
  // schedule model picker — see useSelectableModels.
  const { models, availableModels, modelGroups, loaded: modelsLoaded } = useSelectableModels();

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

  // Explicit `initialMention` / `initialText` seed (summon flow) — applied ONCE
  // when the editor is ready. A ref guard (not the store) makes it deterministic
  // regardless of when the composer mounts relative to navigation / load.
  const initialSeeded = useRef(false);
  useEffect(() => {
    if (initialSeeded.current || !editor || (!initialText && !initialMention)) return;
    initialSeeded.current = true;

    if (initialMention) {
      // [@expert chip][ prompt] — a real mention node so it renders as a chip
      // and serializes to `@slug` on send.
      const trailing = initialText ? ` ${initialText}` : "";
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "agent-mention",
                attrs: { id: initialMention.id, label: initialMention.label, avatar: initialMention.avatar ?? null },
              },
              { type: "text", text: `${trailing} ` },
            ],
          },
        ],
      });
      // Mirror the serialized form so the send button + hidden input reflect it.
      setText(`@${initialMention.id}${trailing} `);
    } else if (initialText) {
      const paragraphs = initialText
        .split("\n")
        .map((line) =>
          line.length > 0 ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" },
        );
      editor.commands.setContent({ type: "doc", content: paragraphs });
      setText(initialText);
    }
    editor.commands.focus("end");
  }, [editor, initialText, initialMention]);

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

  // Locked bindings (planning + model) collapse into ONE sealed capsule in the
  // right group, rendered in place of their selectors — order planning → model.
  // On a bound task both lock together; on a new task neither does.
  const planningLocked = showPlanningMode && Boolean(lockedPlanningMode);
  const modelLocked = showModelSelector && isLocked;
  const sealedSegments = useMemo<SealedSegment[]>(() => {
    const segs: SealedSegment[] = [];
    if (planningLocked && lockedPlanningMode) {
      const Icon = (PLANNING_MODE_METAS.find((m) => m.mode === lockedPlanningMode) ?? PLANNING_MODE_METAS[0]).icon;
      segs.push({
        icon: <Icon className="size-3.5" />,
        label: t("planning.label"),
        value: t(`planning.${lockedPlanningMode}.title`),
      });
    }
    if (modelLocked && lockedModelSlug) {
      segs.push({
        icon: lockedModel?.provider ? (
          <ModelSelectorLogo className="size-3.5" height={14} provider={lockedModel.provider} width={14} />
        ) : null,
        label: t("model.label"),
        value: lockedModel ? modelDisplayName(lockedModel.name) : lockedModelSlug,
      });
    }
    return segs;
  }, [planningLocked, lockedPlanningMode, modelLocked, lockedModelSlug, lockedModel, t]);
  const anyLocked = sealedSegments.length > 0;

  // Default-selection effects only matter while the model is still selectable.
  useEffect(() => {
    if (isLocked || !modelsLoaded || availableModels.length === 0) return;
    const ids = new Set(availableModels.map((m) => m.id));
    if (!selectedModelId || !ids.has(selectedModelId)) {
      setSelectedModelId(availableModels[0].id, taskId ?? null);
    }
  }, [isLocked, modelsLoaded, availableModels, selectedModelId, taskId, setSelectedModelId]);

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
          useMicrophone: asr.state === "listening" || asr.state === "stopping",
          inputMethod: asr.state === "listening" || asr.state === "stopping" ? "voice" : "keyboard",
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
          model = {
            slug: selected?.slug ?? selectedModelId,
            provider: selected?.source === "byok" ? selected.provider : "platform",
          };
        }
      }

      // Planning mode — task-bound like the model; same create-path-only consumption
      // (existing tasks read their locked mode server-side).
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
      models,
      selectedModelId,
      showModelSelector,
      isLocked,
      lockedModelSlug,
      lockedModel,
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
          {/* The header exists ONLY to preview/remove selected attachments — its wrapper still
              carries padding when empty, so skip it entirely when attachments are off (compact
              copilot), reclaiming that vertical space. */}
          {showAttachments && (
            <PromptInputHeader>
              {/* Only attachments get an always-on header preview: the attachment button
                  just opens a file dialog, so this strip is its sole surface to see/remove
                  selected files. Knowledge / MCP are NOT mirrored here — their capability
                  buttons carry a count badge and their pickers show + manage the selection
                  on click, so a persistent chip strip would be a redundant third surface. */}
              <AgentInputAttachmentsDisplay />
            </PromptInputHeader>
          )}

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
              compact={compact}
              ghostText={asr.interimText}
            />
          </PromptInputBody>

          {/* @container/bar: the footer is a container-query context so the
              capability + mode labels collapse to icon-only under the breakpoint
              and the control row never wraps (see CapabilityBar / ModeSelector). */}
          <PromptInputFooter className="@container/bar !py-1">
            <PromptInputTools className="min-w-0">
              {showAttachments && <AttachButton />}
              {(showMcp || showKnowledge || showSkills) && (
                <CapabilityBar
                  editor={editor}
                  showSkills={showSkills}
                  showKnowledge={showKnowledge}
                  showMcp={showMcp}
                  taskKnowledgeIds={taskKnowledgeIds}
                  onKnowledgeToggle={onKnowledgeToggle}
                />
              )}
            </PromptInputTools>

            {/* Right group — bindings (planning → model) + action buttons (attach → voice → send).
                Axis: left = 资源/配置 (editable), right = 契约 + immediate actions + send. */}
            <PromptInputTools>
              {/* Bound task → planning + model collapse into one sealed capsule
                  (planning → model). Otherwise the two selectors render in the same
                  slot + order. Both bind at create and lock together, so it's all
                  -or-nothing — no capsule-beside-selector mixed state in practice. */}
              {anyLocked ? (
                <SealedCluster segments={sealedSegments} />
              ) : (
                <>
                  {showPlanningMode && <PlanningModeSelector />}
                  {showModelSelector && (
                    <ModelSelector open={modelSelectorOpen} onOpenChange={setModelSelectorOpen}>
                      <ModelSelectorTrigger asChild>
                        <PromptInputButton className="text-muted-foreground gap-1.5">
                          {selectedModelData && (
                            <ModelSelectorLogo className="size-3.5" provider={selectedModelData.provider} />
                          )}
                          {/* 选完要能看到选了哪个模型：名称在 @xl/bar 就显示（与能力按钮/规划同断点），
                          不再等到很宽的 @3xl 才露出。 */}
                          <span className="hidden max-w-40 truncate text-xs @xl/bar:inline">
                            {selectedModelData ? modelDisplayName(selectedModelData.name) : t("model.select")}
                          </span>
                          <ChevronDown className="size-3 shrink-0 opacity-60" />
                        </PromptInputButton>
                      </ModelSelectorTrigger>
                      <ModelSelectorContent
                        align="end"
                        activeValue={selectedModelData ? modelPickerValue(selectedModelData) : undefined}
                      >
                        <ModelSelectorInput placeholder={t("model.search")} />
                        <ModelSelectorList>
                          <ModelSelectorEmpty>{t("model.empty")}</ModelSelectorEmpty>
                          {modelGroups.map(({ provider, models: groupModels }) => (
                            <ModelSelectorGroup
                              key={provider}
                              heading={
                                <span className="flex w-full items-center gap-1.5">
                                  <ModelSelectorLogo provider={provider} className="size-3.5" />
                                  <span className="capitalize">{provider}</span>
                                  {/* 右侧计数：一眼看清每家几个模型，并把分组头与普通行区分开 */}
                                  <span className="text-muted-foreground/60 text-2xs ml-auto tabular-nums">
                                    {groupModels.length}
                                  </span>
                                </span>
                              }
                            >
                              {groupModels.map((m) => {
                                const isByok = m.source === "byok";
                                const isSelected = selectedModelId === m.id;
                                return (
                                  <ModelSelectorItem
                                    key={m.id}
                                    onSelect={() => {
                                      setSelectedModelId(m.id, taskId ?? null);
                                      setModelSelectorOpen(false);
                                    }}
                                    value={modelPickerValue(m)}
                                    className={cn(isSelected && "bg-muted")}
                                  >
                                    <ModelSelectorName className={cn(isSelected && "font-medium")}>
                                      {modelDisplayName(m.name)}
                                    </ModelSelectorName>
                                    {/* 右侧信息列：上下文长度（等宽右对齐）填充原本的空白 */}
                                    {m.contextWindow > 0 && (
                                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                        {formatContextWindow(m.contextWindow)}
                                      </span>
                                    )}
                                    {/* BYOK：静音钥匙（muted、size-3）作元信息，取代扎眼的琥珀色 */}
                                    {isByok && (
                                      <KeyRound
                                        className="text-muted-foreground/70 size-3 shrink-0"
                                        aria-label="BYOK · 自带密钥"
                                      />
                                    )}
                                    {isSelected && (
                                      <CheckCheck className="text-foreground size-4 shrink-0" aria-label="Selected" />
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
                </>
              )}

              <VoiceOrSendButton
                showVoice={showVoice}
                asr={asr}
                hasText={Boolean(text.trim())}
                hitlActive={hitlActive}
                hasUploading={hasUploading}
                submitStatus={submitStatus}
                onStop={onStop}
                onVoiceToggle={handleVoiceToggle}
                voiceLabel={t("capability.voice")}
                voiceStopLabel={t("capability.voiceStop")}
              />
            </PromptInputTools>
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// AttachButton — `+` icon button that opens the file dialog. Rendered inside
// PromptInput context (needs usePromptInputAttachments). Placed at the start of
// the left tools group so it sits beside the capability buttons.
// ─────────────────────────────────────────────

function AttachButton() {
  const { t } = useTranslation("task");
  const attachments = usePromptInputAttachments();
  return (
    <CapButton
      icon={<Plus />}
      label={t("capability.attachments")}
      count={attachments.files.length}
      active={attachments.files.length > 0}
      iconOnly
      onClick={() => attachments.openFileDialog()}
    />
  );
}

// ─────────────────────────────────────────────
// VoiceOrSendButton — right-corner action button that morphs between three states:
//   recording → stop button  |  voice+empty → mic button  |  otherwise → send button
// This merges the old standalone mic CapButton + PromptInputSubmit into one slot.
// ─────────────────────────────────────────────

interface VoiceOrSendButtonProps extends Pick<PromptInputSubmitProps, "status" | "onStop"> {
  showVoice: boolean;
  asr: ReturnType<typeof useVolcengineAsr>;
  hasText: boolean;
  hitlActive?: boolean;
  hasUploading: boolean;
  submitStatus: PromptInputSubmitProps["status"];
  onVoiceToggle: () => void;
  voiceLabel: string;
  voiceStopLabel: string;
}

function VoiceOrSendButton({
  showVoice,
  asr,
  hasText,
  hitlActive,
  hasUploading,
  submitStatus,
  onStop,
  onVoiceToggle,
  voiceLabel,
  voiceStopLabel,
}: VoiceOrSendButtonProps) {
  const isRecording = asr.state === "listening" || asr.state === "starting";

  if (showVoice && isRecording) {
    // Recording → primary circle (same as send button) with pulsing mic icon.
    // Primary = "active/hot", not red = "danger". Tap to stop.
    return (
      <PromptInputButton
        className="size-7 rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
        type="button"
        aria-label={voiceStopLabel}
        onClick={onVoiceToggle}
      >
        <AudioLines className="size-3.5 animate-pulse" />
      </PromptInputButton>
    );
  }

  if (showVoice && !hasText && asr.state === "idle") {
    // Empty input + voice enabled → ghost mic (matches CapButton row, no bg fill)
    return (
      <PromptInputButton
        className="size-7 rounded-full"
        type="button"
        aria-label={voiceLabel}
        onClick={onVoiceToggle}
        disabled={Boolean(hitlActive)}
      >
        <Mic className="size-3.5" />
      </PromptInputButton>
    );
  }

  // Has text, or voice disabled, or error state → send button
  return (
    <PromptInputSubmit
      disabled={
        hitlActive ||
        hasUploading ||
        (submitStatus !== "streaming" && submitStatus !== "submitted" && !hasText)
      }
      status={submitStatus}
      onStop={onStop}
    />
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
  compact,
  ghostText,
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
  /** Tighter single-line floor for narrow surfaces (docked copilot). */
  compact?: boolean;
  /** ASR interim text — rendered as a ghost decoration, does not enter the doc. */
  ghostText?: string;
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
        compact={compact}
        ghostText={ghostText}
      />
    </>
  );
}
