import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { Puzzle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAgent, useUpdateAgent } from "@/hooks/queries/use-agent";
import { useToolGroupLabels, useToolMetaMap, type LocalizedToolMeta } from "@/hooks/use-tool-meta";

import { useChatContext } from "../chat-context";

// ---------------------------------------------------------------------------
// Tool metadata for display
// ---------------------------------------------------------------------------

type DetailTab = "prompt" | "tools";

interface ResolvedToolInfo {
  key: string;
  label: string;
  group: string;
  Icon: LucideIcon;
}

function resolveTools(toolKeys: string[] | null, infoMap: Record<string, LocalizedToolMeta>): ResolvedToolInfo[] {
  if (!toolKeys) return [];
  const keys = toolKeys.includes("*") ? Object.keys(infoMap) : toolKeys;
  return keys.map((key) => {
    const info = infoMap[key];
    return {
      key,
      label: info?.label ?? key,
      group: info?.group ?? "other",
      Icon: info?.Icon ?? Puzzle,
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

  // Tool metadata (hooks — must run before any early return)
  const toolInfoMap = useToolMetaMap();
  const groupLabels = useToolGroupLabels();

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
  const tools = resolveTools(agentDetail?.tools ?? null, toolInfoMap);
  const toolsByGroup = tools.reduce<Record<string, ResolvedToolInfo[]>>((acc, tool) => {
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
      <div className="bg-muted flex h-full flex-col overflow-hidden rounded-lg">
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
            <AgentAvatar name={displayName} avatar={primaryAgent?.avatar} className="size-16" />
            <h3 className="text-foreground mt-3 text-base font-semibold">{displayName}</h3>
            <p className="text-muted-foreground mt-0.5 text-xs">{agentDetail?.modelId ?? primaryAgent?.slug ?? ""}</p>
          </div>

          {/* Bubble tabs */}
          <div className="mt-4 px-4">
            <div className="bg-secondary flex rounded-lg p-1">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs transition-all",
                    activeTab === tab.key
                      ? "bg-popover text-popover-foreground shadow-sm"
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
                      className="bg-secondary/50 text-foreground/80 focus:ring-primary min-h-[160px] w-full resize-y rounded-lg border p-3 text-xs leading-relaxed outline-none focus:ring-1"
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
                      className="bg-secondary/50 hover:bg-secondary/70 cursor-pointer rounded-lg p-3 transition-colors"
                      onClick={() => setEditingPrompt(true)}
                    >
                      <p className="text-foreground/80 text-xs leading-relaxed whitespace-pre-wrap">
                        {agentDetail?.instructions || t("detail.noPrompt")}
                      </p>
                    </div>
                    <p className="text-muted-foreground text-2xs">{t("detail.promptHint")}</p>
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
                      <p className="text-muted-foreground text-2xs mb-2 font-medium tracking-wider uppercase">
                        {groupLabels[group as keyof typeof groupLabels] ?? group}
                      </p>
                      <div className="flex flex-col gap-1">
                        {groupTools.map((tool) => (
                          <div
                            key={tool.key}
                            className="hover:bg-muted/50 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors"
                          >
                            <div className="bg-muted flex size-7 shrink-0 items-center justify-center rounded-md">
                              <tool.Icon className="text-foreground/70 size-3.5" />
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
