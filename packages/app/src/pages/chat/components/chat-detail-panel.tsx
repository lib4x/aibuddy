import { useState } from "react";
import { Icon } from "@iconify/react";
import { Puzzle, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { PreferencesControls } from "@/components/preferences/preferences-controls";
import { usePreferenceDraft } from "@/components/preferences/use-preference-draft";
import { Button } from "@/components/ui/button";
import { SaveButton } from "@/components/ui/save-button";
import { useAgent } from "@/hooks/queries/use-agent";
import { useConversationPreferences, useSaveConversationPreferences } from "@/hooks/queries/use-chat";
import { useToolGroupLabels, useToolMetaMap, type LocalizedToolMeta } from "@/hooks/use-tool-meta";

import { useChatContext } from "../chat-context";
import { ChatDetailOverlay } from "./chat-detail-overlay";

// ---------------------------------------------------------------------------
// Tool metadata for display
// ---------------------------------------------------------------------------

type DetailTab = "preferences" | "tools";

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
  const [activeTab, setActiveTab] = useState<DetailTab>("preferences");

  // Load full agent detail
  const { data: agentDetail } = useAgent(primaryAgent?.id ?? "");

  // Per-conversation preference override — persisted (append-only) on save.
  // Save = one deliberate revision (avoids a DB row per keystroke). Does NOT
  // edit the global agent. Shares the draft state machine with the settings page.
  const { data: savedPrefs } = useConversationPreferences(conversationId ?? "");
  const savePrefs = useSaveConversationPreferences(conversationId ?? "");
  const draft = usePreferenceDraft(savedPrefs);

  // Tool metadata (hooks — must run before any early return)
  const toolInfoMap = useToolMetaMap();
  const groupLabels = useToolGroupLabels();

  if (!conversationId) return null;

  const displayName = conversationName ?? primaryAgent?.name ?? "Agent";

  const tabs: Array<{ key: DetailTab; label: string; icon: string }> = [
    { key: "preferences", label: t("detail.preferences"), icon: "mdi:tune-variant" },
    { key: "tools", label: t("detail.tools"), icon: "lucide:pencil-ruler" },
  ];

  // Resolve tools for display
  const tools = resolveTools(agentDetail?.tools ?? null, toolInfoMap);
  const toolsByGroup = tools.reduce<Record<string, ResolvedToolInfo[]>>((acc, tool) => {
    (acc[tool.group] ??= []).push(tool);
    return acc;
  }, {});

  return (
    <ChatDetailOverlay open={showProfile} onClose={() => setShowProfile(false)} className="bg-muted">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <h3 className="text-foreground truncate text-sm leading-none font-medium">{t("detail.agentInfo")}</h3>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setShowProfile(false)}
          className="hover:text-foreground h-7 w-7 hover:bg-transparent"
        >
          <X className="size-4" />
        </Button>
      </div>

      {/* Scrollable content */}
      <div className="flex min-h-0 grow flex-col overflow-y-auto">
        {/* Agent identity */}
        <div className="flex flex-col items-center px-5 text-center">
          <div className="relative">
            <AgentAvatar name={displayName} avatar={primaryAgent?.avatar} agent={agentDetail} className="size-16" />
            <span
              className="border-muted absolute right-0.5 bottom-0.5 size-3.5 rounded-full border-2 bg-emerald-500"
              aria-hidden
            />
          </div>
          <h3 className="text-foreground mt-3 text-base font-semibold">{displayName}</h3>
          {agentDetail?.description && (
            <p className="text-muted-foreground mt-2 line-clamp-3 text-xs leading-relaxed">{agentDetail.description}</p>
          )}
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
          {/* Preferences tab — per-conversation override (not the global agent prompt) */}
          {activeTab === "preferences" && (
            <div className="flex flex-col gap-3">
              <PreferencesControls value={draft.value} onChange={draft.onChange} />
              <p className="text-muted-foreground text-2xs">{t("detail.preferencesHint")}</p>
              {draft.dirty && (
                <div className="flex justify-end gap-1.5">
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={draft.reset}>
                    {t("detail.cancel")}
                  </Button>
                  <SaveButton
                    size="sm"
                    className="h-7 text-xs"
                    pending={savePrefs.isPending}
                    label={t("detail.save")}
                    savingLabel={t("detail.saving")}
                    onClick={() =>
                      savePrefs.mutate(draft.value, {
                        onSuccess: () => {
                          draft.markSaved();
                          toast.success(t("detail.preferencesSavedToast"));
                        },
                      })
                    }
                  />
                </div>
              )}
            </div>
          )}

          {/* Tools tab */}
          {activeTab === "tools" && (
            <div className="flex flex-col gap-3">
              {tools.length === 0 ? (
                <p className="text-muted-foreground py-4 text-center text-xs">{t("detail.noTools")}</p>
              ) : (
                Object.entries(toolsByGroup).map(([group, groupTools]) => (
                  <div key={group}>
                    <p className="text-muted-foreground text-2xs mb-1.5 font-medium">
                      {groupLabels[group as keyof typeof groupLabels] ?? group}
                    </p>
                    {/* Two-column grid — aligned and tidy, twice as dense as
                          one-per-row without the ragged edge of wrapping chips. */}
                    <div className="grid grid-cols-2 gap-1.5">
                      {groupTools.map((tool) => (
                        <span
                          key={tool.key}
                          className="bg-secondary/50 text-foreground/80 flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-xs"
                        >
                          <tool.Icon className="text-muted-foreground size-3.5 shrink-0" />
                          <span className="truncate">{tool.label}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </ChatDetailOverlay>
  );
}
