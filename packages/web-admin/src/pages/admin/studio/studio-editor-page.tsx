import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, Check, ChevronsUpDown, Loader2, MessageSquare } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { AgentDetail, AgentPrompt } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Label } from "@aibuddy/app/components/ui/label";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useRouter } from "@aibuddy/app/context/router-context";
import {
  useActivateAgentPrompt,
  useAgentPromptList,
  useCreateAgentPrompt,
} from "@aibuddy/app/hooks/queries/use-agent-prompt";
import { useAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { cn } from "@aibuddy/app/lib/utils";

import { useCreateStudioPreview } from "@aibuddy/web-admin/hooks/use-admin";

import { CompositionInspector } from "./components/composition-inspector";
import { StudioPreviewChat } from "./components/studio-preview-chat";
import { ToolsConfig } from "./components/tools-config";

type Tab = "build" | "versions";

function ModelPill({
  modelId,
  allModels,
  onChange,
}: {
  modelId: string | null;
  allModels: { id: string; name: string; slug?: string | null }[];
  onChange: (id: string | null) => void;
}) {
  const { t } = useTranslation("studio");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function close(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const current = allModels.find((m) => m.id === modelId || m.slug === modelId);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant="outline"
        size="sm"
        className="h-8 justify-between gap-1.5 text-sm font-normal"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="max-w-[180px] truncate">{current?.name ?? t("editor.model.default")}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
      </Button>
      {open && (
        <div className="bg-popover border-border absolute left-0 top-full z-50 mt-1 min-w-[220px] max-w-xs rounded-md border shadow-md">
          <div className="max-h-64 overflow-y-auto p-1">
            <button
              type="button"
              className={cn(
                "hover:bg-accent flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                !modelId && "font-medium",
              )}
              onClick={() => { onChange(null); setOpen(false); }}
            >
              <Check className={cn("size-3.5", modelId ? "opacity-0" : "opacity-100")} />
              {t("editor.model.default")}
            </button>
            {allModels.map((m) => {
              const active = m.id === modelId || m.slug === modelId;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={cn(
                    "hover:bg-accent flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm",
                    active && "font-medium",
                  )}
                  onClick={() => { onChange(m.id); setOpen(false); }}
                >
                  <Check className={cn("size-3.5", active ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{m.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function VersionsTab({
  agent,
  allModels,
}: {
  agent: AgentDetail;
  allModels: { id: string; name: string; slug?: string | null }[];
}) {
  const { t, i18n } = useTranslation("studio");
  const list = useAgentPromptList(agent.id);
  const activateMutation = useActivateAgentPrompt();

  const prompts = list.data ?? [];

  if (list.isLoading) {
    return (
      <div className="flex flex-col gap-2 p-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    );
  }

  if (prompts.length === 0) {
    return <p className="text-muted-foreground py-16 text-center text-sm">{t("versions.empty")}</p>;
  }

  function handleActivate(promptId: string) {
    activateMutation.mutate(
      { agentId: agent.id, promptId },
      {
        onSuccess: () => toast.success(t("versions.activated")),
        onError: () => toast.error("Activation failed"),
      },
    );
  }

  return (
    <div className="flex flex-col divide-y">
      {prompts.map((prompt: AgentPrompt) => {
        const isActive = agent.activePromptId === prompt.id;
        const modelLabel = prompt.modelId
          ? allModels.find((m) => m.id === prompt.modelId || m.slug === prompt.modelId)?.name ?? prompt.modelId
          : t("versions.model.default");
        const toolsLabel = prompt.tools === null
          ? t("versions.tools.all")
          : t("versions.tools.count", { count: prompt.tools.length });
        return (
          <div key={prompt.id} className="flex items-start gap-3 px-4 py-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium">v{prompt.version}</span>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-2xs",
                    isActive
                      ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                      : prompt.status === "published"
                        ? "text-muted-foreground"
                        : "border-amber-500/40 text-amber-600 dark:text-amber-400",
                  )}
                >
                  {isActive ? t("versions.status.active") : t(`versions.status.${prompt.status}`)}
                </Badge>
                <span className="text-muted-foreground text-2xs truncate max-w-[120px]">{modelLabel}</span>
                <span className="text-muted-foreground text-2xs">{toolsLabel}</span>
              </div>
              {prompt.note && <p className="text-muted-foreground mt-0.5 text-xs">{prompt.note}</p>}
              <p className="text-muted-foreground text-xs tabular-nums">
                {new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(new Date(prompt.createdAt))}
              </p>
            </div>
            {!isActive && prompt.status === "published" && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 text-xs"
                disabled={activateMutation.isPending}
                onClick={() => handleActivate(prompt.id)}
              >
                {activateMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  t("versions.activate")
                )}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BuildTab({ agent }: { agent: AgentDetail }) {
  const { t } = useTranslation("studio");
  const updateAgent = useUpdateAgent();
  const createPreview = useCreateStudioPreview();
  const createVersion = useCreateAgentPrompt();
  const { data: modelData } = useModelList();
  const allModels = modelData ?? [];

  const [instructions, setInstructions] = useState(agent.instructions ?? "");
  const [tools, setTools] = useState<string[] | null>(agent.tools ?? null);
  const [modelId, setModelId] = useState<string | null>(agent.modelId ?? null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [versionState, setVersionState] = useState<"idle" | "saving" | "saved">("idle");
  const [rightPanel, setRightPanel] = useState<"composition" | "preview">("composition");
  const [previewConversationId, setPreviewConversationId] = useState<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Sync if a different agent is loaded (e.g. navigating between studio agents) */
  useEffect(() => {
    setInstructions(agent.instructions ?? "");
    setTools(agent.tools ?? null);
    setModelId(agent.modelId ?? null);
    setPreviewConversationId(null);
    setRightPanel("composition");
  }, [agent.id, agent.instructions, agent.tools, agent.modelId]);

  const save = useCallback(
    (partial: { instructions?: string; tools?: string[] | null; modelId?: string | null }) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveState("saving");
      updateAgent.mutate(
        {
          idOrSlug: agent.id,
          data: {
            ...(partial.instructions !== undefined ? { instructions: partial.instructions } : {}),
            ...(partial.tools !== undefined ? { tools: partial.tools } : {}),
            ...(partial.modelId !== undefined ? { modelId: partial.modelId } : {}),
          },
        },
        {
          onSuccess: () => {
            setSaveState("saved");
            saveTimerRef.current = setTimeout(() => setSaveState("idle"), 2000);
          },
          onError: () => {
            setSaveState("idle");
            toast.error("Save failed");
          },
        },
      );
    },
    [agent.id, updateAgent],
  );

  function handleSaveVersion() {
    if (versionTimerRef.current) clearTimeout(versionTimerRef.current);
    setVersionState("saving");
    createVersion.mutate(
      {
        agentId: agent.id,
        data: { content: instructions, modelId, tools, publish: true },
      },
      {
        onSuccess: () => {
          setVersionState("saved");
          versionTimerRef.current = setTimeout(() => setVersionState("idle"), 2000);
          toast.success(t("versions.saved"));
        },
        onError: () => {
          setVersionState("idle");
          toast.error("Save version failed");
        },
      },
    );
  }

  function handleStartPreview() {
    // Auto-save current changes before opening preview so the chat sees the
    // latest instructions via the DB-backed chat execution path.
    const needsSave = instructions !== (agent.instructions ?? "");
    const doCreate = () => {
      setRightPanel("preview");
      createPreview.mutate(agent.id, {
        onSuccess: ({ conversationId }) => setPreviewConversationId(conversationId),
        onError: () => toast.error("Failed to create preview"),
      });
    };
    if (needsSave) {
      save({ instructions, tools, modelId });
      doCreate();
    } else {
      doCreate();
    }
  }

  function handleInstructionsBlur() {
    if (instructions !== (agent.instructions ?? "")) {
      save({ instructions });
    }
  }

  function handleModelChange(id: string | null) {
    setModelId(id);
    save({ modelId: id });
  }

  function handleToolsChange(next: string[] | null) {
    setTools(next);
    save({ tools: next });
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        save({ instructions, tools, modelId });
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [instructions, tools, modelId, save]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_340px]">
      {/* Left: editor */}
      <div className="flex min-w-0 flex-col gap-4">
        {/* Instructions */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">{t("editor.instructions.label")}</Label>
            <span className="text-muted-foreground text-xs">
              {saveState === "saving" ? (
                <span className="flex items-center gap-1">
                  <Loader2 className="size-3 animate-spin" />
                  {t("editor.instructions.saving")}
                </span>
              ) : saveState === "saved" ? (
                <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <Check className="size-3" />
                  {t("editor.instructions.saved")}
                </span>
              ) : (
                t("editor.instructions.hint")
              )}
            </span>
          </div>
          <Textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            onBlur={handleInstructionsBlur}
            placeholder={t("editor.instructions.placeholder")}
            className="min-h-[360px] resize-y font-mono text-sm leading-relaxed"
          />
        </div>

        {/* Model */}
        <div className="flex flex-col gap-1.5">
          <Label className="text-sm font-medium">{t("editor.model.label")}</Label>
          <ModelPill modelId={modelId} allModels={allModels} onChange={handleModelChange} />
        </div>

        {/* Tools */}
        <div className="flex flex-col gap-1.5">
          <Label className="text-sm font-medium">{t("editor.tools.label")}</Label>
          <ToolsConfig tools={tools} onChange={handleToolsChange} />
        </div>
      </div>

      {/* Right: tabbed composition inspector / preview chat */}
      <div className="flex min-h-0 min-w-0 flex-col">
        {/* Tab strip */}
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setRightPanel("composition")}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                rightPanel === "composition"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("composition.title")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (rightPanel === "preview" && !previewConversationId) handleStartPreview();
                setRightPanel("preview");
              }}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                rightPanel === "preview"
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("preview.title")}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {rightPanel === "composition" && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={versionState === "saving"}
                onClick={handleSaveVersion}
              >
                {versionState === "saving" ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : versionState === "saved" ? (
                  <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Bookmark className="size-3" />
                )}
                {versionState === "saving"
                  ? t("versions.saving")
                  : versionState === "saved"
                    ? t("versions.saved")
                    : t("versions.saveVersion")}
              </Button>
            )}
            {rightPanel === "preview" && previewConversationId && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={createPreview.isPending}
                onClick={handleStartPreview}
              >
                {createPreview.isPending ? <Loader2 className="size-3 animate-spin" /> : <MessageSquare className="size-3" />}
                {createPreview.isPending ? t("preview.creating") : t("preview.newPreview")}
              </Button>
            )}
            {rightPanel === "preview" && !previewConversationId && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={createPreview.isPending}
                onClick={handleStartPreview}
              >
                {createPreview.isPending ? <Loader2 className="size-3 animate-spin" /> : <MessageSquare className="size-3" />}
                {createPreview.isPending ? t("preview.creating") : t("preview.tryIt")}
              </Button>
            )}
          </div>
        </div>

        {rightPanel === "composition" ? (
          <CompositionInspector
            agent={{ ...agent, tools, modelId }}
            instructions={instructions}
            onEnableTool={(key) => {
              if (tools === null) return;
              handleToolsChange([...tools, key]);
            }}
          />
        ) : previewConversationId ? (
          <StudioPreviewChat
            conversationId={previewConversationId}
            onClose={() => { setPreviewConversationId(null); setRightPanel("composition"); }}
          />
        ) : (
          <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 py-8 text-sm">
            <MessageSquare className="size-8 opacity-30" />
            <p>{t("preview.empty")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function StudioEditorPage({ id }: { id: string }) {
  const { t } = useTranslation("studio");
  const [tab, setTab] = useState<Tab>("build");
  const { data: agent, isLoading, isError } = useAgent(id);
  const { data: modelData } = useModelList();

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={
            <PageBreadcrumb
              items={[
                { label: "Admin", href: "/admin/users" },
                { label: "Studio", href: "/admin/studio" },
                { label: "…" },
              ]}
            />
          }
        />
        <div className="flex flex-col gap-3 p-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (isError || !agent) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={
            <PageBreadcrumb
              items={[
                { label: "Admin", href: "/admin/users" },
                { label: "Studio", href: "/admin/studio" },
              ]}
            />
          }
        />
        <p className="text-muted-foreground py-16 text-center text-sm">{t("editor.notFound")}</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: "Admin", href: "/admin/users" },
              { label: "Studio", href: "/admin/studio" },
              { label: agent.name },
            ]}
          />
        }
        right={
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList className="gap-1">
              <TabsTrigger value="build" className="px-2.5">
                {t("editor.tabs.build")}
              </TabsTrigger>
              <TabsTrigger value="versions" className="px-2.5">
                {t("editor.tabs.versions")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
      <ScrollAreaShadow className="flex-1">
        {tab === "build" ? (
          <BuildTab agent={agent} />
        ) : (
          <VersionsTab agent={agent} allModels={modelData ?? []} />
        )}
      </ScrollAreaShadow>
    </div>
  );
}
