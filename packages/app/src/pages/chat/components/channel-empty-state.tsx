import { useState } from "react";
import { AtSign, Hash, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { useChatContext } from "../chat-context";
import { InviteChannelMemberDialog } from "./invite-channel-member-dialog";

/**
 * Inline onboarding for newly-created or empty channels.
 *  - 0 agent members: prompt to invite agents (the unique value of channels)
 *  - has agent members: hint how to call them with @
 */
export function ChannelEmptyState() {
  const { t } = useTranslation("chat");
  const { conversation, conversationId, agentMembers } = useChatContext();
  const [inviteOpen, setInviteOpen] = useState(false);

  if (!conversation) return null;

  const hasAgents = agentMembers.length > 0;
  const slug = conversation.slug ?? "channel";

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-16 text-center">
      <div className="bg-secondary text-foreground/70 flex size-12 items-center justify-center rounded-2xl">
        <Hash className="size-6" />
      </div>
      <div>
        <h3 className="text-foreground text-base font-semibold">{t("channel.emptyTitle", { slug })}</h3>
        <p className="text-muted-foreground mt-1 text-sm">
          {hasAgents ? t("channel.emptyHintWithAgents") : t("channel.emptyHintNoAgents")}
        </p>
      </div>

      {hasAgents ? (
        <div className="bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs">
          <AtSign className="size-3.5" />
          <span>
            {t("channel.emptyMentionExample", {
              slug: agentMembers[0]?.slug ?? agentMembers[0]?.name ?? "agent",
            })}
          </span>
        </div>
      ) : (
        <Button size="sm" onClick={() => setInviteOpen(true)} className="gap-1.5">
          <UserPlus className="size-3.5" />
          {t("channel.inviteAgentsCta")}
        </Button>
      )}

      <InviteChannelMemberDialog
        channelId={conversationId}
        existingMembers={[]}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
    </div>
  );
}
