import { useEffect, useRef, useState } from "react";
import {
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  CircleDot,
  Eye,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  SquarePen,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentPrompt, AITextCapabilityRef } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import {
  useActivateAgentPrompt,
  useAgentPromptList,
  useCreateAgentPrompt,
  useDeleteAgentPrompt,
  usePublishAgentPrompt,
  useUpdateAgentPrompt,
} from "@/hooks/queries/use-agent-prompt";
import { useAIText } from "@/hooks/queries/use-ai-text";
import { useAIAssistant } from "@/hooks/use-ai-assistant";
import { usePromptEvaluator } from "@/hooks/use-prompt-evaluator";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";
import { usePromptEvaluatorStore } from "@/stores/prompt-evaluator-store";

import { PANEL_TEXTAREA_CLASS, PANEL_TEXTAREA_ROWS } from "./constants";

// ---------------------------------------------------------------------------
// Version dropdown
// ---------------------------------------------------------------------------

function VersionDropdown({
  prompts,
  selectedId,
  activePromptId,
  isNewMode,
  onSelect,
  onNew,
  t,
}: {
  prompts: AgentPrompt[];
  selectedId: string | null;
  activePromptId: string | null;
  isNewMode: boolean;
  onSelect: (prompt: AgentPrompt) => void;
  onNew: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const [open, setOpen] = useState(false);
  const selected = prompts.find((p) => p.id === selectedId);
  const existingDraft = prompts.find((p) => p.status === "draft");

  const label = isNewMode
    ? t("agents.promptDraft")
    : selected
      ? t("agents.promptVersion", { version: selected.version })
      : t("agents.promptVersions");

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-9 w-48 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
          "hover:bg-muted/50 border-border bg-background",
        )}
      >
        <span className="font-medium">{label}</span>
        {selected && selected.id === activePromptId && <CircleDot className="text-primary size-3" />}
        {isNewMode && (
          <Badge variant="secondary" className="h-4 px-1 text-[8px]">
            {t("agents.promptDraft")}
          </Badge>
        )}
        <ChevronDown className="text-muted-foreground ml-auto size-3" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="bg-popover text-popover-foreground absolute top-10 left-0 z-20 w-48 rounded-md border p-1 shadow-md">
            {/* New version */}
            <button
              type="button"
              disabled={!!existingDraft && !isNewMode}
              onClick={() => {
                onNew();
                setOpen(false);
              }}
              className="hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-xs outline-hidden disabled:pointer-events-none disabled:opacity-50"
            >
              <Plus className="size-3" />
              {t("agents.promptNewVersion")}
            </button>

            {prompts.length > 0 && <div className="bg-border -mx-1 my-1 h-px" />}

            {/* Version items */}
            <div className="max-h-48 overflow-y-auto">
              {prompts.map((p) => {
                const isActive = p.id === activePromptId;
                const isCurrent = p.id === selectedId && !isNewMode;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelect(p);
                      setOpen(false);
                    }}
                    className={cn(
                      "hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs outline-hidden",
                      isCurrent && "bg-accent text-accent-foreground",
                    )}
                  >
                    <span className="font-medium">{t("agents.promptVersion", { version: p.version })}</span>
                    <div className="flex items-center gap-1">
                      {isActive && (
                        <Badge variant="default" className="h-4 px-1 text-[8px]">
                          {t("agents.promptActive")}
                        </Badge>
                      )}
                      {p.status === "draft" && (
                        <Badge variant="secondary" className="h-4 px-1 text-[8px]">
                          {t("agents.promptDraft")}
                        </Badge>
                      )}
                    </div>
                    {p.score !== null && <span className="text-muted-foreground ml-auto text-[10px]">{p.score}</span>}
                    {isCurrent && <Check className="ml-auto size-3" />}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main panel
// ---------------------------------------------------------------------------

/** Handle exposed to parent for AI panel integration */
export interface AgentPromptPanelHandle {
  editorContent: string;
  applyAIContent: (content: string, note: string) => void;
}

export function AgentPromptPanel({
  agentId,
  agentName,
  activePromptId,
  handleRef,
  description,
  onDescriptionChange,
  agentTools,
  agentSkills,
  agentMcpServers,
}: {
  agentId: string;
  agentName: string;
  activePromptId: string | null;
  handleRef: React.MutableRefObject<AgentPromptPanelHandle | null>;
  description: string;
  onDescriptionChange: (value: string) => void;
  /** Resolved tool labels + descriptions for the agent — pre-resolved by the parent. */
  agentTools?: AITextCapabilityRef[];
  /** Resolved skill names + descriptions for the agent. */
  agentSkills?: AITextCapabilityRef[];
  /** Resolved MCP server names + descriptions for the agent. */
  agentMcpServers?: AITextCapabilityRef[];
}) {
  const { t } = useTranslation("admin");
  const { data: prompts = [], isLoading } = useAgentPromptList(agentId);

  const createPrompt = useCreateAgentPrompt();
  const updatePrompt = useUpdateAgentPrompt();
  const publishPrompt = usePublishAgentPrompt();
  const activatePrompt = useActivateAgentPrompt();
  const deletePrompt = useDeleteAgentPrompt();
  const aiText = useAIText();
  const descriptionAssistant = useAIAssistant({
    id: `agent-description-${agentId}`,
    title: t("agents.aiImproveDescription"),
    actions: ["improve"],
    onResult: (r) => onDescriptionChange(r.content),
  });
  const promptAssistant = useAIAssistant({
    id: `agent-prompt-${agentId}`,
    title: t("agents.aiPromptAssistant"),
    actions: ["generate", "optimize"],
    onResult: (r) => {
      if (editorLang === "en") setEditorContent(r.content);
      else setEditorContentZh(r.content);
      setEditorDirty(true);
    },
  });
  const promptEvaluator = usePromptEvaluator({ id: `agent-prompt-${agentId}` });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [editorContentZh, setEditorContentZh] = useState("");
  const [editorNote, setEditorNote] = useState("");
  const [isNewMode, setIsNewMode] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [editorLang, setEditorLang] = useState<"en" | "zh">("en");
  const [isTranslating, setTranslating] = useState(false);

  // Auto-select active prompt on first load
  useEffect(() => {
    if (prompts.length > 0 && !selectedId && !isNewMode) {
      const active = prompts.find((p) => p.id === activePromptId);
      if (active) selectVersion(active);
    }
  }, [prompts, activePromptId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Expose handle to parent for AI panel
  const handleAIApply = useRef<(content: string, note: string) => void>(() => {});
  handleAIApply.current = (content: string, note: string) => {
    if (editorLang === "en") setEditorContent(content);
    else setEditorContentZh(content);
    setEditorNote(note);
    setEditorDirty(true);
    setViewMode("edit");
    if (!isNewMode && !selected) {
      setIsNewMode(true);
    }
  };

  useEffect(() => {
    handleRef.current = {
      editorContent: editorLang === "en" ? editorContent : editorContentZh,
      applyAIContent: (c, n) => handleAIApply.current(c, n),
    };
  }, [editorContent, editorContentZh, editorLang, handleRef]);

  // Keep the side panels' agent context in sync with the latest tools / skills / mcp / locale.
  // Without this, the context captured at open() time goes stale when the user changes
  // capabilities AFTER opening the panel and BEFORE clicking generate / evaluate.
  const promptAssistantId = `agent-prompt-${agentId}`;
  useEffect(() => {
    const ctx = {
      type: "prompt" as const,
      entityName: agentName,
      entityDescription: description || undefined,
      agentLocale: editorLang,
      agentTools: agentTools && agentTools.length > 0 ? agentTools : undefined,
      agentSkills: agentSkills && agentSkills.length > 0 ? agentSkills : undefined,
      agentMcpServers: agentMcpServers && agentMcpServers.length > 0 ? agentMcpServers : undefined,
    };

    const aiStore = useAIAssistantStore.getState();
    if (aiStore.isOpen && aiStore.target?.id === promptAssistantId) {
      aiStore.updateExtraBody({ context: ctx });
    }

    const evalStore = usePromptEvaluatorStore.getState();
    if (evalStore.isOpen && evalStore.target?.id === promptAssistantId) {
      evalStore.updateAgentContext(ctx);
    }
  }, [
    promptAssistantId,
    agentName,
    description,
    editorLang,
    agentTools,
    agentSkills,
    agentMcpServers,
    promptAssistant.isActive,
    promptEvaluator.isActive,
  ]);

  function handleLangChange(lang: "en" | "zh") {
    setEditorLang(lang);
    // Auto-translate EN → ZH when switching to Chinese and contentZh is empty
    if (lang === "zh" && !editorContentZh.trim() && editorContent.trim()) {
      setTranslating(true);
      aiText.mutate(
        { action: "translate", content: editorContent },
        {
          onSuccess: (result) => {
            setEditorContentZh(result.content);
            setEditorDirty(true);
            setTranslating(false);
          },
          onError: () => setTranslating(false),
        },
      );
    }
  }

  const selected = prompts.find((p) => p.id === selectedId) ?? null;
  const existingDraft = prompts.find((p) => p.status === "draft");
  const isDraft = selected?.status === "draft";
  const isPublished = selected?.status === "published";
  const isSelectedActive = selected?.id === activePromptId;
  const showEditor = isNewMode || selected;
  const canEdit = isNewMode || isDraft;
  const isBusy =
    createPrompt.isPending ||
    updatePrompt.isPending ||
    publishPrompt.isPending ||
    activatePrompt.isPending ||
    deletePrompt.isPending;

  function buildAgentPromptContext() {
    return {
      type: "prompt" as const,
      entityName: agentName,
      entityDescription: description || undefined,
      agentLocale: editorLang,
      agentTools: agentTools && agentTools.length > 0 ? agentTools : undefined,
      agentSkills: agentSkills && agentSkills.length > 0 ? agentSkills : undefined,
      agentMcpServers: agentMcpServers && agentMcpServers.length > 0 ? agentMcpServers : undefined,
    };
  }

  function selectVersion(prompt: AgentPrompt) {
    setSelectedId(prompt.id);
    setEditorContent(prompt.content);
    setEditorContentZh(prompt.contentZh ?? "");
    setEditorNote(prompt.note ?? "");
    setIsNewMode(false);
    setEditorDirty(false);
    setViewMode(prompt.status === "published" ? "preview" : "edit");
  }

  function startNewVersion(fromContent = "", fromContentZh = "") {
    setSelectedId(null);
    setEditorContent(fromContent);
    setEditorContentZh(fromContentZh);
    setEditorNote("");
    setIsNewMode(true);
    setEditorDirty(false);
    setViewMode("edit");
  }

  function handleSaveDraft() {
    const zhData = editorContentZh.trim() ? editorContentZh : undefined;
    if (isNewMode) {
      createPrompt.mutate(
        { agentId, data: { content: editorContent, contentZh: zhData, note: editorNote || undefined } },
        { onSuccess: (created) => selectVersion(created) },
      );
    } else if (selected && isDraft) {
      updatePrompt.mutate({
        agentId,
        promptId: selected.id,
        data: { content: editorContent, contentZh: zhData ?? null, note: editorNote || null },
      });
      setEditorDirty(false);
    }
  }

  function handlePublish(activate: boolean) {
    const zhData = editorContentZh.trim() ? editorContentZh : undefined;
    if (isNewMode) {
      createPrompt.mutate(
        {
          agentId,
          data: { content: editorContent, contentZh: zhData, note: editorNote || undefined, publish: true, activate },
        },
        { onSuccess: (created) => selectVersion({ ...created, status: "published" }) },
      );
    } else if (selected && isDraft) {
      const doPublish = () => {
        publishPrompt.mutate(
          { agentId, promptId: selected.id, data: { activate } },
          { onSuccess: (published) => selectVersion(published) },
        );
      };
      if (editorDirty) {
        updatePrompt.mutate(
          {
            agentId,
            promptId: selected.id,
            data: { content: editorContent, contentZh: zhData ?? null, note: editorNote || null },
          },
          { onSuccess: doPublish },
        );
      } else {
        doPublish();
      }
    }
  }

  function handleActivate() {
    if (selected && isPublished) {
      activatePrompt.mutate({ agentId, promptId: selected.id });
    }
  }

  function handleDelete() {
    if (!selected) return;
    deletePrompt.mutate(
      { agentId, promptId: selected.id },
      {
        onSuccess: () => {
          setSelectedId(null);
          setIsNewMode(false);
          setEditorContent("");
          setEditorContentZh("");
          setEditorNote("");
        },
      },
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Header: version selector + status + actions ── */}
      <div className="flex h-10 shrink-0 items-center gap-2">
        <VersionDropdown
          prompts={prompts}
          selectedId={selectedId}
          activePromptId={activePromptId}
          isNewMode={isNewMode}
          onSelect={selectVersion}
          onNew={() => startNewVersion()}
          t={t}
        />

        {/* Status badges */}
        {isNewMode && (
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {t("agents.promptDraft")}
          </Badge>
        )}
        {selected && isSelectedActive && (
          <Badge variant="default" className="h-5 px-1.5 text-[10px]">
            <CircleDot className="mr-0.5 size-2.5" />
            {t("agents.promptActive")}
          </Badge>
        )}
        {selected && isDraft && (
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {t("agents.promptDraft")}
          </Badge>
        )}
        {selected && isPublished && !isSelectedActive && (
          <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
            {t("agents.promptPublished")}
          </Badge>
        )}
        {editorDirty && (
          <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
            {t("agents.unsaved")}
          </Badge>
        )}

        <div className="flex-1" />
      </div>

      {/* ── Description ── */}
      <div className="shrink-0 py-2">
        <div className="relative">
          <Textarea
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            placeholder={t("agents.descriptionPlaceholder")}
            className={cn(PANEL_TEXTAREA_CLASS, "pr-8")}
            rows={PANEL_TEXTAREA_ROWS}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground absolute top-1 right-1 hover:bg-transparent"
            onClick={() =>
              descriptionAssistant.open(description, {
                extraBody: {
                  context: { type: "description", entityName: agentName },
                },
              })
            }
          >
            <Sparkles className="size-3" />
          </Button>
        </div>
        <p className="text-muted-foreground mt-1 px-0.5 text-[10px]">{t("agents.descriptionHint")}</p>
      </div>

      {/* ── Editor toggles ── */}
      {showEditor && (
        <div className="flex shrink-0 items-center gap-2 pb-2">
          <SegmentedControl
            size="sm"
            value={editorLang}
            onChange={handleLangChange}
            options={[
              { value: "en", label: "EN" },
              { value: "zh", label: "中文" },
            ]}
          />
          {canEdit && (
            <SegmentedControl
              size="sm"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: "edit", label: t("agents.promptEdit"), icon: <SquarePen className="size-3" /> },
                { value: "preview", label: t("agents.preview"), icon: <Eye className="size-3" /> },
              ]}
            />
          )}
        </div>
      )}

      {/* ── Editor ── */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {showEditor ? (
          isTranslating ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
              <Loader2 className="text-muted-foreground size-5 animate-spin" />
              <p className="text-muted-foreground text-xs">{t("agents.translating")}</p>
            </div>
          ) : viewMode === "edit" && canEdit ? (
            <div className="relative flex min-h-0 flex-1 flex-col">
              <Textarea
                value={editorLang === "en" ? editorContent : editorContentZh}
                onChange={(e) => {
                  if (editorLang === "en") setEditorContent(e.target.value);
                  else setEditorContentZh(e.target.value);
                  setEditorDirty(true);
                }}
                placeholder={
                  editorLang === "en" ? t("agents.promptEditorPlaceholder") : t("agents.promptEditorPlaceholderZh")
                }
                className="min-h-0 flex-1 resize-none pr-8 font-mono text-xs leading-relaxed"
              />
              <div className="absolute top-1 right-1 flex gap-0.5">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-foreground hover:bg-transparent"
                  title={t("agents.aiEvaluate")}
                  onClick={() => {
                    const content = editorLang === "en" ? editorContent : editorContentZh;
                    promptEvaluator.open(content, {
                      contextSummary: agentName,
                      agentContext: buildAgentPromptContext(),
                    });
                  }}
                >
                  <ChartNoAxesColumn className="size-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-foreground hover:bg-transparent"
                  onClick={() => {
                    const content = editorLang === "en" ? editorContent : editorContentZh;
                    promptAssistant.open(content, {
                      extraBody: {
                        context: buildAgentPromptContext(),
                      },
                    });
                  }}
                >
                  <Sparkles className="size-3" />
                </Button>
              </div>
            </div>
          ) : (
            <ScrollAreaShadow className="min-h-0 flex-1" scrollBarSize={0}>
              <MessageResponse className="p-3 text-sm">
                {(editorLang === "en" ? editorContent : editorContentZh) || t("agents.promptEditorPlaceholder")}
              </MessageResponse>
            </ScrollAreaShadow>
          )
        ) : (
          /* Empty state */
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <FileText className="text-muted-foreground/40 size-10" />
            <div className="text-center">
              <p className="text-muted-foreground text-sm">{t("agents.promptNoVersions")}</p>
              <p className="text-muted-foreground/60 mt-1 text-xs">{t("agents.promptCreateFirst")}</p>
            </div>
            <Button size="sm" className="mt-2 h-8" onClick={() => startNewVersion()}>
              <Plus className="size-3.5" />
              {t("agents.promptNewVersion")}
            </Button>
          </div>
        )}

        {/* Footer: note + actions */}
        {showEditor && (
          <div className="flex h-10 shrink-0 items-center gap-2">
            {/* Note */}
            {canEdit ? (
              <Input
                value={editorNote}
                onChange={(e) => {
                  setEditorNote(e.target.value);
                  setEditorDirty(true);
                }}
                placeholder={t("agents.promptNotePlaceholder")}
                className="h-7 min-w-0 flex-1 text-xs"
              />
            ) : (
              selected?.note && (
                <p className="text-muted-foreground min-w-0 flex-1 truncate text-[10px]">
                  {t("agents.promptNote")}: {selected.note}
                </p>
              )
            )}

            <div className="bg-border h-5 w-px" />

            {/* Action buttons */}
            {canEdit ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={handleSaveDraft}
                  disabled={!editorContent.trim() || isBusy}
                >
                  {isBusy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                  {t("agents.promptSaveDraft")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => handlePublish(false)}
                  disabled={!editorContent.trim() || isBusy}
                >
                  <Upload className="size-3" />
                  {t("agents.promptPublish")}
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => handlePublish(true)}
                  disabled={!editorContent.trim() || isBusy}
                >
                  <Zap className="size-3" />
                  {t("agents.promptPublishActivate")}
                </Button>
                {!isNewMode && selected && !isSelectedActive && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive ml-auto h-7 text-xs"
                    onClick={handleDelete}
                    disabled={isBusy}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                )}
              </>
            ) : (
              <>
                {!isSelectedActive && (
                  <Button size="sm" className="h-7 text-xs" onClick={handleActivate} disabled={isBusy}>
                    <Zap className="size-3" />
                    {t("agents.promptActivate")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => startNewVersion(editorContent, editorContentZh)}
                  disabled={!!existingDraft}
                >
                  <Plus className="size-3" />
                  {t("agents.promptNewFromThis")}
                </Button>
                {!isSelectedActive && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive ml-auto h-7 text-xs"
                    onClick={handleDelete}
                    disabled={isBusy}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
