import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ChannelMember, ChatConversation } from "@aibuddy/common";

import { PreferencesControls } from "@/components/preferences/preferences-controls";
import { usePreferenceDraft } from "@/components/preferences/use-preference-draft";
import { Button } from "@/components/ui/button";
import { SaveButton } from "@/components/ui/save-button";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useConversationPreferences, useSaveConversationPreferences } from "@/hooks/queries/use-chat";

import { ChannelCard, SectionHeading } from "./section";

interface BehaviorTabProps {
  conversation: ChatConversation;
  members: ChannelMember[];
  isAdmin: boolean;
}

/**
 * Channel Behavior — per-conversation instructions for the channel's lead.
 *
 * The lead (the responder for un-@-mentioned messages) and the nudge are BUILT-IN
 * platform agents, auto-attached at channel creation — they are no longer user-picked,
 * so there is no agent-slot config here (that was the lead-agent redesign, P2). The
 * lead answers directly and marshals the channel's specialist members into a team when
 * a request genuinely needs it; to add specialists, use the Members tab. Only
 * per-channel instructions (preferences) remain editable here.
 */
export function BehaviorTab({ conversation, members, isAdmin }: BehaviorTabProps) {
  const { t } = useTranslation("chat");
  const { data: agents } = useAgentList();

  // Per-conversation instructions (preferences) — independent save flow.
  const { data: savedPrefs } = useConversationPreferences(conversation.id);
  const savePrefs = useSaveConversationPreferences(conversation.id);
  const prefDraft = usePreferenceDraft(savedPrefs);

  const agentName = useMemo(() => {
    return (id: string | null): string => {
      if (!id) return "";
      const member = members.find((m) => m.type === "agent" && m.id === id);
      if (member?.name) return member.name;
      return agents?.find((a) => a.id === id)?.name ?? "";
    };
  }, [members, agents]);

  if (!isAdmin) {
    return (
      <div className="flex flex-col gap-3">
        <ChannelCard>
          <SectionHeading title={t("channel.overviewTab.repliesTitle")} />
          <p className="text-foreground/90 text-sm">
            {conversation.defaultAgentId
              ? t("channel.overviewTab.repliesSummaryAuto", { name: agentName(conversation.defaultAgentId) })
              : t("channel.overviewTab.repliesSummaryMention")}
          </p>
          <p className="text-muted-foreground mt-2 text-sm">
            {conversation.nudgeAgentId
              ? t("channel.overviewTab.nudgeSummaryOn", { name: agentName(conversation.nudgeAgentId) })
              : t("channel.overviewTab.nudgeSummaryOff")}
          </p>
        </ChannelCard>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Channel instructions — own card, own save (preferences). */}
      <ChannelCard>
        <SectionHeading
          title={t("channel.overviewTab.instructionsTitle")}
          description={t("channel.overviewTab.instructionsDescription")}
        />
        <PreferencesControls value={prefDraft.value} onChange={prefDraft.onChange} />
        {prefDraft.dirty && (
          <div className="mt-3 flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={prefDraft.reset}>
              {t("channel.settingsTab.cancel")}
            </Button>
            <SaveButton
              size="sm"
              className="h-7 text-xs"
              pending={savePrefs.isPending}
              label={t("channel.overviewTab.save")}
              savingLabel={t("channel.overviewTab.saving")}
              onClick={() =>
                savePrefs.mutate(prefDraft.value, {
                  onSuccess: () => {
                    prefDraft.markSaved();
                    toast.success(t("channel.overviewTab.instructionsSaved"));
                  },
                })
              }
            />
          </div>
        )}
      </ChannelCard>
    </div>
  );
}
