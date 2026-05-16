import { useState } from "react";
import { Icon } from "@iconify/react";
import { Bot, Calendar, Copy, Globe, Lock, LogOut, Trash2, User, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { useChannelMembers, useRemoveChannelMember } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";
import { formatRelativeTime } from "@/pages/schedule/components/relative-time";

import { useChatContext } from "../chat-context";
import { InviteChannelMemberDialog } from "./invite-channel-member-dialog";

/**
 * Channel detail — now rendered as a centered Dialog, not a right-side panel.
 *
 * Why split from team's panel:
 *   - team's panel is anchored to a chat tool call (team_create) and lives
 *     side-by-side with the chat stream so users can watch member streams
 *     while reading the conversation
 *   - channel info is metadata about the conversation itself (members,
 *     topic, description) — reference content, not collaborative; a focused
 *     dialog matches its usage pattern better and frees the right slot for
 *     the team panel exclusively
 *
 * Triggered by the chat header's info button which flips `showProfile`. Closes
 * via the dialog's overlay click / esc, which sets showProfile back to false.
 */
export function ChannelDetailPanel() {
  const { t, i18n } = useTranslation("chat");
  const { showProfile, conversation, conversationId, setShowProfile } = useChatContext();
  const { data: session } = useSession();
  const { data: members = [] } = useChannelMembers(conversationId);
  const removeMember = useRemoveChannelMember();

  const [inviteOpen, setInviteOpen] = useState(false);

  if (!conversationId || !conversation) return null;

  const myMembership = members.find((m) => m.type === "user" && m.id === session?.id);
  const isAdmin = myMembership?.role === "admin" || myMembership?.role === "owner";
  const isPrivate = conversation.visibility === "private";

  // Composition stats — split humans vs agents and tally roles so the dialog
  // gives a useful at-a-glance picture instead of just a flat member list.
  const humanCount = members.filter((m) => m.type === "user").length;
  const agentCount = members.filter((m) => m.type === "agent").length;
  const ownerCount = members.filter((m) => m.role === "owner").length;
  const adminCount = members.filter((m) => m.role === "admin").length;

  const createdAtMs = Date.parse(conversation.createdAt);
  const createdRelative = Number.isFinite(createdAtMs) ? formatRelativeTime(createdAtMs, i18n.language || "en") : null;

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

  const handleCopySlug = () => {
    if (conversation.slug) {
      void navigator.clipboard.writeText(conversation.slug);
    }
  };

  return (
    <>
      <Dialog open={showProfile} onOpenChange={(open) => !open && setShowProfile(false)}>
        <DialogContent className="max-h-[85vh] gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="border-b px-5 py-3">
            <DialogTitle className="text-sm font-medium">{t("channel.detailTitle")}</DialogTitle>
          </DialogHeader>

          <div className="flex min-h-0 flex-col overflow-y-auto">
            {/* ── Identity strip ──────────────────────────────────────── */}
            {/* Compact horizontal layout — drops the giant icon hero (no info
                value) and keeps name + slug + visibility inline. Most of the
                visual budget goes to the stats strip below where there's
                actual data to scan. */}
            <div className="flex items-start gap-3 px-5 pt-4 pb-3">
              <div className="bg-secondary text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
                <Icon icon="mdi:pound" className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-foreground truncate text-sm leading-tight font-semibold">
                  {conversation.name ?? `#${conversation.slug}`}
                </h3>
                <div className="mt-1 flex items-center gap-1.5">
                  {conversation.slug && (
                    <button
                      type="button"
                      onClick={handleCopySlug}
                      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11px] transition-colors"
                      title={t("channel.copySlug")}
                    >
                      #{conversation.slug}
                      <Copy className="size-2.5" />
                    </button>
                  )}
                  <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-[10px]">
                    {isPrivate ? <Lock className="size-2.5" /> : <Globe className="size-2.5" />}
                    {t(`channel.visibility.${conversation.visibility ?? "private"}`)}
                  </Badge>
                </div>
              </div>
            </div>

            {/* ── Stat strip — composition + creation time ────────────── */}
            <div className="bg-muted/30 border-y px-5 py-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-foreground text-lg leading-none font-semibold tabular-nums">
                    {members.length}
                  </span>
                  <span className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    {t("channel.stats.totalMembers")}
                  </span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-foreground inline-flex items-center gap-1 text-lg leading-none font-semibold tabular-nums">
                    <User className="text-muted-foreground size-3.5" />
                    {humanCount}
                  </span>
                  <span className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    {t("channel.stats.humans")}
                  </span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-foreground inline-flex items-center gap-1 text-lg leading-none font-semibold tabular-nums">
                    <Bot className="text-muted-foreground size-3.5" />
                    {agentCount}
                  </span>
                  <span className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    {t("channel.stats.agents")}
                  </span>
                </div>
              </div>
              {createdRelative && (
                <div className="text-muted-foreground mt-3 flex items-center justify-center gap-1.5 text-[11px]">
                  <Calendar className="size-3" />
                  {t("channel.stats.created", { time: createdRelative })}
                </div>
              )}
            </div>

            {/* ── Sectioned body ──────────────────────────────────────── */}
            <div className="flex flex-col px-5 pb-5">
              {/* Description */}
              {conversation.description && (
                <section className="mt-5">
                  <p className="text-muted-foreground mb-1.5 text-[10px] font-medium tracking-wider uppercase">
                    {t("channel.about")}
                  </p>
                  <p className="text-foreground/80 text-xs leading-relaxed whitespace-pre-wrap">
                    {conversation.description}
                  </p>
                </section>
              )}

              {/* Topic */}
              {conversation.topic && (
                <section className="mt-4">
                  <p className="text-muted-foreground mb-1.5 text-[10px] font-medium tracking-wider uppercase">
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
                    {(ownerCount > 0 || adminCount > 0) && (
                      <span className="text-muted-foreground/70 ml-2 tracking-normal normal-case">
                        ·{" "}
                        {t("channel.stats.rolesSummary", {
                          owners: ownerCount,
                          admins: adminCount,
                        })}
                      </span>
                    )}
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
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium">{member.name ?? member.username ?? "—"}</span>
                          {member.role !== "member" && (
                            <Badge
                              variant={member.role === "owner" ? "default" : "secondary"}
                              className="px-1 py-0 text-[9px] leading-tight"
                            >
                              {t(`channel.roles.${member.role}`)}
                            </Badge>
                          )}
                        </div>
                        <span className="text-muted-foreground truncate text-[11px]">
                          {member.type === "agent"
                            ? `@${member.slug}`
                            : member.username
                              ? `@${member.username}`
                              : member.email}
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

              {/* Danger zone — leave action separated visually so it isn't
                  one click away from the invite button. */}
              {myMembership && myMembership.role !== "owner" && (
                <>
                  <Separator className="my-5" />
                  <Button
                    variant="ghost"
                    className="text-destructive hover:text-destructive hover:bg-destructive/10 justify-start gap-2"
                    onClick={handleLeave}
                    disabled={removeMember.isPending}
                  >
                    <LogOut className="size-4" />
                    {t("channel.leave")}
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <InviteChannelMemberDialog
        channelId={conversationId}
        existingMembers={members}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
    </>
  );
}
