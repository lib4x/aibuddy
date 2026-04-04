import { useEffect, useRef, useState } from "react";
import {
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

import type { AgentPrompt } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
          "flex h-7 w-48 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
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
          <div className="bg-popover absolute top-8 left-0 z-20 w-48 rounded-lg border py-1 shadow-xl">
            {/* New version */}
            <button
              type="button"
              disabled={!!existingDraft && !isNewMode}
              onClick={() => {
                onNew();
                setOpen(false);
              }}
              className="hover:bg-muted/50 flex w-full items-center gap-2 px-3 py-1.5 text-xs disabled:opacity-40"
            >
              <Plus className="size-3" />
              {t("agents.promptNewVersion")}
            </button>

            {prompts.length > 0 && <div className="bg-border mx-2 my-1 h-px" />}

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
                      "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors",
                      isCurrent ? "bg-primary/8 text-primary" : "hover:bg-muted/50",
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
                    {isCurrent && <Check className="text-primary ml-auto size-3" />}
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
  activePromptId,
  showAI,
  onToggleAI,
  handleRef,
}: {
  agentId: string;
  activePromptId: string | null;
  showAI: boolean;
  onToggleAI: () => void;
  handleRef: React.MutableRefObject<AgentPromptPanelHandle | null>;
}) {
  const { t } = useTranslation("admin");
  const { data: prompts = [], isLoading } = useAgentPromptList(agentId);

  const createPrompt = useCreateAgentPrompt();
  const updatePrompt = useUpdateAgentPrompt();
  const publishPrompt = usePublishAgentPrompt();
  const activatePrompt = useActivateAgentPrompt();
  const deletePrompt = useDeleteAgentPrompt();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [editorNote, setEditorNote] = useState("");
  const [isNewMode, setIsNewMode] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");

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
    setEditorContent(content);
    setEditorNote(note);
    setEditorDirty(true);
    setViewMode("edit");
    if (!isNewMode && !selected) {
      setIsNewMode(true);
    }
  };

  useEffect(() => {
    handleRef.current = {
      editorContent,
      applyAIContent: (c, n) => handleAIApply.current(c, n),
    };
  }, [editorContent, handleRef]);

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

  function selectVersion(prompt: AgentPrompt) {
    setSelectedId(prompt.id);
    setEditorContent(prompt.content);
    setEditorNote(prompt.note ?? "");
    setIsNewMode(false);
    setEditorDirty(false);
    setViewMode(prompt.status === "published" ? "preview" : "edit");
  }

  function startNewVersion(fromContent = "") {
    setSelectedId(null);
    setEditorContent(fromContent);
    setEditorNote("");
    setIsNewMode(true);
    setEditorDirty(false);
    setViewMode("edit");
  }

  function handleSaveDraft() {
    if (isNewMode) {
      createPrompt.mutate(
        { agentId, data: { content: editorContent, note: editorNote || undefined } },
        { onSuccess: (created) => selectVersion(created) },
      );
    } else if (selected && isDraft) {
      updatePrompt.mutate({
        agentId,
        promptId: selected.id,
        data: { content: editorContent, note: editorNote || null },
      });
      setEditorDirty(false);
    }
  }

  function handlePublish(activate: boolean) {
    if (isNewMode) {
      createPrompt.mutate(
        { agentId, data: { content: editorContent, note: editorNote || undefined, publish: true, activate } },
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
          { agentId, promptId: selected.id, data: { content: editorContent, note: editorNote || null } },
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
      {/* ── Toolbar: version selector + status + actions ── */}
      <div className="flex shrink-0 items-center gap-2 pb-2">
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

        {/* Edit / Preview toggle */}
        {showEditor && (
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

        {/* AI panel toggle */}
        {showEditor && (
          <Button size="sm" variant={showAI ? "default" : "outline"} className="h-6 px-2 text-xs" onClick={onToggleAI}>
            <Sparkles className="size-3" />
            {t("agents.aiAssistant")}
          </Button>
        )}
      </div>

      {/* ── Editor ── */}
      <div className="my-2 flex min-h-0 min-w-0 flex-1 flex-col">
        {showEditor ? (
          <Textarea
            value={editorContent}
            onChange={(e) => {
              setEditorContent(e.target.value);
              setEditorDirty(true);
            }}
            readOnly={viewMode === "preview" || !canEdit}
            placeholder={t("agents.promptEditorPlaceholder")}
            className={cn(
              "min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed",
              (viewMode === "preview" || !canEdit) && "cursor-default opacity-70 select-text focus-visible:ring-0",
            )}
          />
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
                  onClick={() => startNewVersion(editorContent)}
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
