import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import type { AgentToolInfo } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAgent, useUpdateAgent } from "@/hooks/queries/use-agent";

import { useChatContext } from "../chat-context";

// ---------------------------------------------------------------------------
// Tool metadata for display
// ---------------------------------------------------------------------------

type DetailTab = "prompt" | "tools";

const TOOL_INFO: Record<string, { label: string; group: string; icon: string }> = {
  filesystem: { label: "Filesystem", group: "system", icon: "mdi:folder-outline" },
  execute: { label: "Shell Execute", group: "system", icon: "mdi:console" },
  run_code: { label: "Run Code", group: "system", icon: "mdi:code-braces" },
  tavily_search: { label: "Web Search", group: "core", icon: "mdi:web" },
  ask_user_question: { label: "Ask User", group: "core", icon: "mdi:chat-question-outline" },
  write_todos: { label: "Write Todos", group: "core", icon: "mdi:format-list-checks" },
  complete: { label: "Complete", group: "core", icon: "mdi:check-circle-outline" },
  confirm: { label: "Confirm", group: "core", icon: "mdi:help-circle-outline" },
  reflect: { label: "Reflect", group: "core", icon: "mdi:brain" },
  task: { label: "Sub-Agent", group: "advanced", icon: "mdi:account-network-outline" },
  read_skill: { label: "Read Skill", group: "advanced", icon: "mdi:book-open-variant" },
};

const GROUP_LABELS: Record<string, string> = {
  core: "Core",
  system: "System",
  advanced: "Advanced",
};

function resolveTools(toolKeys: string[] | null): AgentToolInfo[] {
  if (!toolKeys) return [];
  // "*" means all tools
  const keys = toolKeys.includes("*") ? Object.keys(TOOL_INFO) : toolKeys;
  return keys.map((key) => {
    const info = TOOL_INFO[key];
    return {
      key,
      label: info?.label ?? key,
      group: info?.group ?? "other",
      icon: info?.icon ?? "mdi:puzzle-outline",
    };
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ChatDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, conversationId, setShowProfile, agentMembers, conversationName } = useChatContext();
  const primaryAgent = agentMembers[0];
  const [activeTab, setActiveTab] = useState<DetailTab>("prompt");

  // Load full agent detail
  const { data: agentDetail } = useAgent(primaryAgent?.id ?? "");
  const updateAgent = useUpdateAgent();

  // Editable prompt state
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");

  // Sync prompt draft when agent data loads
  useEffect(() => {
    if (agentDetail?.instructions) {
      setPromptDraft(agentDetail.instructions);
    }
  }, [agentDetail?.instructions]);

  if (!showProfile || !conversationId) return null;

  const displayName = conversationName ?? primaryAgent?.name ?? "Agent";

  const tabs: Array<{ key: DetailTab; label: string; icon: string }> = [
    { key: "prompt", label: t("detail.prompt"), icon: "mdi:text-box-outline" },
    { key: "tools", label: t("detail.tools"), icon: "mdi:wrench-outline" },
  ];

  // Resolve tools for display
  const tools = resolveTools(agentDetail?.tools ?? null);
  const toolsByGroup = tools.reduce<Record<string, AgentToolInfo[]>>((acc, tool) => {
    (acc[tool.group] ??= []).push(tool);
    return acc;
  }, {});

  const handleSavePrompt = () => {
    if (!agentDetail) return;
    updateAgent.mutate(
      { idOrSlug: agentDetail.id, data: { instructions: promptDraft || null } },
      { onSuccess: () => setEditingPrompt(false) },
    );
  };

  return (
    <div className="animate-in slide-in-from-right-10 flex w-96 shrink-0 flex-col py-2 pr-2 pl-1 duration-300">
      <div className="bg-background flex h-full flex-col overflow-hidden rounded-lg shadow-sm">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <h3 className="text-foreground truncate text-sm leading-none font-medium">{t("detail.agentInfo")}</h3>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowProfile(false)}
            className="hover:text-foreground h-7 w-7 hover:bg-transparent"
          >
            <Icon icon="mdi:close-circle-outline" className="size-4" />
          </Button>
        </div>

        {/* Scrollable content */}
        <div className="flex min-h-0 grow flex-col overflow-y-auto">
          {/* Agent identity */}
          <div className="flex flex-col items-center px-4">
            <AgentAvatar
              name={displayName}
              avatar={primaryAgent?.avatar}
              emoji={agentDetail?.config?.emoji ?? primaryAgent?.emoji}
              className="size-16"
            />
            <h3 className="text-foreground mt-3 text-base font-semibold">{displayName}</h3>
            <p className="text-muted-foreground mt-0.5 text-xs">{agentDetail?.modelId ?? primaryAgent?.slug ?? ""}</p>
          </div>

          {/* Bubble tabs */}
          <div className="mt-4 px-4">
            <div className="bg-muted/50 flex rounded-lg p-1">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs transition-all",
                    activeTab === tab.key
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon icon={tab.icon} className="size-3.5" />
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Tab content */}
          <div className="mt-3 flex-1 px-4 pb-4">
            {/* Prompt tab */}
            {activeTab === "prompt" && (
              <div className="flex flex-col gap-3">
                {editingPrompt ? (
                  <>
                    <textarea
                      value={promptDraft}
                      onChange={(e) => setPromptDraft(e.target.value)}
                      className="bg-muted/30 text-foreground/80 focus:ring-primary min-h-[160px] w-full resize-y rounded-lg border p-3 text-xs leading-relaxed outline-none focus:ring-1"
                      autoFocus
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          setPromptDraft(agentDetail?.instructions ?? "");
                          setEditingPrompt(false);
                        }}
                      >
                        {t("detail.cancel")}
                      </Button>
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={handleSavePrompt}
                        disabled={updateAgent.isPending}
                      >
                        {updateAgent.isPending ? t("detail.saving") : t("detail.save")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="bg-muted/30 hover:bg-muted/50 cursor-pointer rounded-lg p-3 transition-colors"
                      onClick={() => setEditingPrompt(true)}
                    >
                      <p className="text-foreground/80 text-xs leading-relaxed whitespace-pre-wrap">
                        {agentDetail?.instructions || t("detail.noPrompt")}
                      </p>
                    </div>
                    <p className="text-muted-foreground text-[10px]">{t("detail.promptHint")}</p>
                  </>
                )}
              </div>
            )}

            {/* Tools tab */}
            {activeTab === "tools" && (
              <div className="flex flex-col gap-4">
                {tools.length === 0 ? (
                  <p className="text-muted-foreground py-4 text-center text-xs">{t("detail.noTools")}</p>
                ) : (
                  Object.entries(toolsByGroup).map(([group, groupTools]) => (
                    <div key={group}>
                      <p className="text-muted-foreground mb-2 text-[10px] font-medium tracking-wider uppercase">
                        {GROUP_LABELS[group] ?? group}
                      </p>
                      <div className="flex flex-col gap-1">
                        {groupTools.map((tool) => (
                          <div
                            key={tool.key}
                            className="hover:bg-muted/50 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors"
                          >
                            <div className="bg-muted flex size-7 shrink-0 items-center justify-center rounded-md">
                              <Icon icon={tool.icon} className="text-foreground/70 size-3.5" />
                            </div>
                            <span className="text-foreground text-xs font-medium">{tool.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
