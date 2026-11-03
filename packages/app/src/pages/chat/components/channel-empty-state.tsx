import { useState } from "react";
import { UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import meetingIllustration from "@/assets/illustrations/meeting-aibuddy.png";

import { useChatContext } from "../chat-context";
import { InviteChannelMemberDialog } from "./invite-channel-member-dialog";

/**
 * Inline onboarding for a newly-created or empty channel. Grounded in the
 * channel's own config so it doesn't read as boilerplate:
 *  - the channel topic (its stated purpose) is shown verbatim when set;
 *  - the reply-posture line (auto-reply vs. mention) tells the operator how to
 *    start, naming the real responder.
 *
 * 0 agents → invite prompt (a channel without agents has nothing to do). The
 * agent roster is intentionally NOT shown here — the chat header already lists
 * the channel's members.
 */
export function ChannelEmptyState() {
  const { t } = useTranslation("chat");
  const { conversation, conversationId, agentMembers } = useChatContext();
  const [inviteOpen, setInviteOpen] = useState(false);

  if (!conversation) return null;

  const hasAgents = agentMembers.length > 0;
  const slug = conversation.slug ?? "channel";
  const topic = conversation.topic?.trim();
  // Auto-reply on → just type; mention-only → tell them to @ an agent first.
  const autoReply = Boolean(conversation.defaultAgentId);

  return (
    <div className="mx-auto flex w-full flex-col items-center gap-5 px-4 py-16 text-center">
      {/* Fixed box (shared with the DM empty state) so switching conversations
          doesn't shift layout — object-contain fits the art without distortion. */}
      <img
        src={meetingIllustration}
        alt=""
        aria-hidden
        draggable={false}
        className="aspect-[8/5] w-full max-w-lg object-contain dark:invert"
      />

      <div className="max-w-md space-y-1.5">
        <h3 className="text-foreground text-lg font-semibold">{t("channel.emptyTitle", { slug })}</h3>
        {topic ? (
          <p className="text-muted-foreground text-sm leading-relaxed">{topic}</p>
        ) : (
          !hasAgents && (
            <p className="text-muted-foreground text-sm leading-relaxed">{t("channel.emptyHintNoAgents")}</p>
          )
        )}
      </div>

      {!hasAgents ? (
        <Button size="sm" onClick={() => setInviteOpen(true)} className="gap-1.5">
          <UserPlus className="size-4" />
          {t("channel.inviteAgentsCta")}
        </Button>
      ) : (
        // How to start — posture aware: just type vs. @-mention an agent first.
        <p className="text-muted-foreground max-w-md text-sm leading-relaxed">
          {autoReply ? t("channel.emptyAutoReply") : t("channel.emptyMentionHint")}
        </p>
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
