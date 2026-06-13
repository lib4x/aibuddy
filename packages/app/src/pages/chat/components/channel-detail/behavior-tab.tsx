import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ChannelMember, ChatConversation } from "@zapvol/common";

import { AgentSelectItem } from "@/components/agent-option-row";
import { PreferencesControls } from "@/components/preferences/preferences-controls";
import { usePreferenceDraft } from "@/components/preferences/use-preference-draft";
import { Button } from "@/components/ui/button";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useConversationPreferences, useSaveConversationPreferences, useUpdateChannel } from "@/hooks/queries/use-chat";

import { ChannelCard, Divider, Field, SectionHeading } from "./section";

interface BehaviorTabProps {
  conversation: ChatConversation;
  members: ChannelMember[];
  isAdmin: boolean;
}

/**
 * Channel Behavior — the agent operating contract, promoted to its own tab
 * because "when/how agents act" is what distinguishes an agent channel from a
 * chat room. Three concerns:
 *   - Replies: auto-reply on/off + the agent that handles it (`defaultAgentId`
 *     set/null). @-mentioning a specific agent always routes to it regardless,
 *     so "mention-only" is just the off state — not a separate mode.
 *   - Nudges: on/off + agent (`nudgeAgentId` set/null).
 *   - Channel instructions: per-conversation preferences (reused from the DM panel).
 * Replies + Nudges share one save (both write `updateChannel`, agent fields
 * only — name/topic/description stay owned by the Overview tab via partial
 * update). Instructions saves on its own flow (a preferences revision).
 */
export function BehaviorTab({ conversation, members, isAdmin }: BehaviorTabProps) {
  const { t } = useTranslation("chat");
  const updateChannel = useUpdateChannel();
  const { data: agents } = useAgentList();

  const responderId = useId();
  const nudgeAgentSelectId = useId();

  const [autoReplyEnabled, setAutoReplyEnabled] = useState(!!conversation.defaultAgentId);
  const [responderAgentId, setResponderAgentId] = useState<string | null>(conversation.defaultAgentId);
  const [nudgeEnabled, setNudgeEnabled] = useState(!!conversation.nudgeAgentId);
  const [nudgeAgentVal, setNudgeAgentVal] = useState<string | null>(conversation.nudgeAgentId);

  // Per-conversation instructions (preferences) — independent save flow.
  const { data: savedPrefs } = useConversationPreferences(conversation.id);
  const savePrefs = useSaveConversationPreferences(conversation.id);
  const prefDraft = usePreferenceDraft(savedPrefs);

  useEffect(() => {
    setAutoReplyEnabled(!!conversation.defaultAgentId);
    setResponderAgentId(conversation.defaultAgentId);
    setNudgeEnabled(!!conversation.nudgeAgentId);
    setNudgeAgentVal(conversation.nudgeAgentId);
  }, [conversation.id, conversation.defaultAgentId, conversation.nudgeAgentId]);

  const agentName = useMemo(() => {
    return (id: string | null): string => {
      if (!id) return "";
      const member = members.find((m) => m.type === "agent" && m.id === id);
      if (member?.name) return member.name;
      return agents?.find((a) => a.id === id)?.name ?? "";
    };
  }, [members, agents]);

  const resolvedDefaultAgentId = autoReplyEnabled ? responderAgentId : null;
  const resolvedNudgeAgentId = nudgeEnabled ? nudgeAgentVal : null;

  const dirty =
    resolvedDefaultAgentId !== conversation.defaultAgentId || resolvedNudgeAgentId !== conversation.nudgeAgentId;

  // Each enabled toggle needs its agent chosen before the save is valid.
  const valid = (!autoReplyEnabled || !!responderAgentId) && (!nudgeEnabled || !!nudgeAgentVal);

  const handleSave = async () => {
    try {
      await updateChannel.mutateAsync({
        channelId: conversation.id,
        data: { defaultAgentId: resolvedDefaultAgentId, nudgeAgentId: resolvedNudgeAgentId },
      });
      toast.success(t("channel.overviewTab.saved"));
    } catch {
      toast.error(t("channel.errors.createFailed"));
    }
  };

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
      {/* ── Replies + Nudges — one card, one save (updateChannel, agent fields) ── */}
      <ChannelCard>
        <SectionHeading
          title={t("channel.overviewTab.repliesTitle")}
          description={t("channel.overviewTab.repliesDescription")}
        />
        <div className="border-border/60 flex items-center justify-between rounded-lg border px-3 py-2.5">
          <span className="text-foreground text-xs font-medium">{t("channel.overviewTab.autoReplyLabel")}</span>
          <Switch checked={autoReplyEnabled} onCheckedChange={setAutoReplyEnabled} />
        </div>
        {autoReplyEnabled && (
          <div className="mt-3">
            <Field label={t("channel.overviewTab.responderLabel")} htmlFor={responderId}>
              <Select value={responderAgentId ?? ""} onValueChange={(v) => setResponderAgentId(v || null)}>
                <SelectTrigger id={responderId} className="w-full">
                  <SelectValue placeholder={t("channel.overviewTab.responderPlaceholder")} />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  {agents?.map((a) => (
                    <AgentSelectItem key={a.id} agent={a} />
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}

        <Divider />

        <SectionHeading
          title={t("channel.overviewTab.nudgeTitle")}
          description={t("channel.overviewTab.nudgeDescription")}
        />
        <div className="border-border/60 flex items-center justify-between rounded-lg border px-3 py-2.5">
          <span className="text-foreground text-xs font-medium">{t("channel.overviewTab.nudgeEnable")}</span>
          <Switch checked={nudgeEnabled} onCheckedChange={setNudgeEnabled} />
        </div>
        {nudgeEnabled && (
          <div className="mt-3">
            <Field label={t("channel.overviewTab.nudgeAgentLabel")} htmlFor={nudgeAgentSelectId}>
              <Select value={nudgeAgentVal ?? ""} onValueChange={(v) => setNudgeAgentVal(v || null)}>
                <SelectTrigger id={nudgeAgentSelectId} className="w-full">
                  <SelectValue placeholder={t("channel.overviewTab.responderPlaceholder")} />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  {agents?.map((a) => (
                    <AgentSelectItem key={a.id} agent={a} />
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs leading-snug">
                {t("channel.overviewTab.nudgeAgentHint")}
              </span>
            </Field>
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <Button type="button" size="sm" onClick={handleSave} disabled={!dirty || !valid || updateChannel.isPending}>
            {updateChannel.isPending ? t("channel.overviewTab.saving") : t("channel.overviewTab.save")}
          </Button>
        </div>
      </ChannelCard>

      {/* ── Channel instructions — own card, own save (preferences) ── */}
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
