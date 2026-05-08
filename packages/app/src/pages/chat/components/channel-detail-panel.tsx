import { useState } from "react";
import { Icon } from "@iconify/react";
import { LogOut, Trash2, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import { useChannelMembers, useRemoveChannelMember } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { InviteChannelMemberDialog } from "./invite-channel-member-dialog";

export function ChannelDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, conversation, conversationId, setShowProfile } = useChatContext();
  const { data: session } = useSession();
  const { data: members = [] } = useChannelMembers(conversationId);
  const removeMember = useRemoveChannelMember();

  const [inviteOpen, setInviteOpen] = useState(false);

  if (!showProfile || !conversationId || !conversation) return null;

  const myMembership = members.find((m) => m.type === "user" && m.id === session?.id);
  const isAdmin = myMembership?.role === "admin" || myMembership?.role === "owner";

  const handleRemove = (member: (typeof members)[number]) => {
    removeMember.mutate({
      channelId: conversationId,
      target: member.type === "user" ? { userId: member.id } : { agentId: member.id },
    });
  };

  const handleLeave = () => {
    if (!session) return;
    removeMember.mutate({ channelId: conversationId, target: { userId: session.id } });
  };

  return (
    <div className="animate-in slide-in-from-right-10 flex w-96 shrink-0 flex-col py-2 pr-2 pl-1 duration-300">
      <div className="bg-muted flex h-full flex-col overflow-hidden rounded-lg">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <h3 className="text-foreground truncate text-sm leading-none font-medium">{t("channel.detailTitle")}</h3>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowProfile(false)}
            className="hover:text-foreground h-7 w-7 hover:bg-transparent"
          >
            <Icon icon="mdi:close-circle-outline" className="size-4" />
          </Button>
        </div>

        <div className="flex min-h-0 grow flex-col overflow-y-auto px-4 pb-4">
          {/* Identity */}
          <div className="flex flex-col items-center">
            <div className="bg-secondary flex size-16 items-center justify-center rounded-2xl">
              <Icon icon="mdi:pound" className="text-foreground/70 size-8" />
            </div>
            <h3 className="text-foreground mt-3 text-base font-semibold">
              {conversation.name ?? `#${conversation.slug}`}
            </h3>
            {conversation.slug && <p className="text-muted-foreground mt-0.5 text-xs">#{conversation.slug}</p>}
          </div>

          {/* Description */}
          {conversation.description && (
            <section className="mt-5">
              <p className="text-muted-foreground mb-1 text-[10px] font-medium tracking-wider uppercase">
                {t("channel.about")}
              </p>
              <p className="text-foreground/80 text-xs leading-relaxed">{conversation.description}</p>
            </section>
          )}

          {/* Topic */}
          {conversation.topic && (
            <section className="mt-4">
              <p className="text-muted-foreground mb-1 text-[10px] font-medium tracking-wider uppercase">
                {t("channel.topic")}
              </p>
              <p className="text-foreground/80 text-xs leading-relaxed">{conversation.topic}</p>
            </section>
          )}

          {/* Members */}
          <section className="mt-5">
            <div className="flex items-center justify-between">
              <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">
                {t("channel.members", { count: members.length })}
              </p>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-xs"
                  onClick={() => setInviteOpen(true)}
                >
                  <UserPlus className="size-3.5" />
                  {t("channel.invite")}
                </Button>
              )}
            </div>

            <ul className="mt-2 flex flex-col gap-0.5">
              {members.map((member) => (
                <li
                  key={`${member.type}-${member.id}`}
                  className="hover:bg-muted/60 group flex items-center gap-2 rounded-md px-2 py-1.5"
                >
                  <AgentAvatar size="sm" name={member.name ?? "?"} avatar={member.avatar} />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-xs font-medium">{member.name ?? member.username ?? "—"}</span>
                    <span className="text-muted-foreground truncate text-[11px]">
                      {member.type === "agent"
                        ? `@${member.slug}`
                        : member.username
                          ? `@${member.username}`
                          : member.email}
                      {member.role !== "member" && (
                        <span className="text-foreground/60 ml-1.5">· {t(`channel.roles.${member.role}`)}</span>
                      )}
                    </span>
                  </div>
                  {isAdmin && member.id !== session?.id && (
                    <button
                      type="button"
                      onClick={() => handleRemove(member)}
                      disabled={removeMember.isPending}
                      className="text-muted-foreground hover:text-destructive shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                      title={t("channel.remove")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* Leave */}
          {myMembership && myMembership.role !== "owner" && (
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive mt-5 justify-start gap-2"
              onClick={handleLeave}
              disabled={removeMember.isPending}
            >
              <LogOut className="size-4" />
              {t("channel.leave")}
            </Button>
          )}
        </div>
      </div>

      <InviteChannelMemberDialog
        channelId={conversationId}
        existingMembers={members}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
    </div>
  );
}
