import { useEffect, useState } from "react";
import { ArrowLeft, Settings, Shield, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@aibuddy/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useChannelMembers, useRemoveChannelMember } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { BehaviorTab } from "./channel-detail/behavior-tab";
import { MembersTab } from "./channel-detail/members-tab";
import { OverviewTab } from "./channel-detail/overview-tab";

type TabValue = "overview" | "behavior" | "members";

/**
 * Channel detail — a centered modal (`Dialog`). It opens on a clean team PROFILE
 * (big avatar + name + description + member roster with a 主理人/lead badge), and
 * admins step into a MANAGE mode (the 3-tab editor: Overview / Behavior / Members)
 * via the gear, returning with the back arrow. Non-owner members get a Leave
 * action on the profile. Closes via the built-in X, Escape, or an outside click.
 * Open state lives in chat context as `showProfile`.
 */
export function ChannelDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, conversation, conversationId, setShowProfile } = useChatContext();
  const { data: session } = useSession();
  const { data: members = [] } = useChannelMembers(conversationId);
  const removeMember = useRemoveChannelMember();

  const [tab, setTab] = useState<TabValue>("overview");
  // Default view is the figure-5 profile; admins toggle into the tabbed manager.
  const [mode, setMode] = useState<"profile" | "manage">("profile");

  // Reopening (or switching channel) lands on the clean profile, not mid-edit.
  useEffect(() => {
    if (showProfile) {
      setTab("overview");
      setMode("profile");
    }
  }, [showProfile, conversationId]);

  if (!conversationId || !conversation) return null;

  const myMembership = members.find((m) => m.type === "user" && m.id === session?.id);
  const isOwner = myMembership?.role === "owner";
  const isAdmin = isOwner || myMembership?.role === "admin";

  const displayName = conversation.name ?? conversation.slug ?? "";
  const agentMembers = members.filter((m) => m.type === "agent");
  const leadId = conversation.defaultAgentId;

  const handleRemove = (member: ChannelMember) => {
    removeMember.mutate({
      channelId: conversationId,
      target: member.type === "user" ? { userId: member.id } : { agentId: member.id },
    });
  };

  const handleLeave = () => {
    if (!session) return;
    removeMember.mutate(
      { channelId: conversationId, target: { userId: session.id } },
      { onSuccess: () => setShowProfile(false) },
    );
  };

  return (
    <Dialog open={showProfile} onOpenChange={setShowProfile}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {mode === "profile" ? (
          // ── Profile: figure-5 team showcase (default) ──────────────────────
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
            <div className="flex items-start gap-4 pr-8 sm:gap-5">
              <AgentAvatar size="xl" name={displayName || "#"} avatar={conversation.avatar} />
              <div className="flex min-w-0 flex-col gap-1 pt-1">
                <DialogTitle className="truncate text-2xl font-bold">{displayName}</DialogTitle>
                {conversation.topic && (
                  <span className="text-muted-foreground truncate text-sm">{conversation.topic}</span>
                )}
              </div>
            </div>

            {conversation.description && (
              <p className="text-foreground/80 text-sm leading-relaxed">{conversation.description}</p>
            )}

            {agentMembers.length > 0 && (
              <div className="flex flex-col gap-3">
                <div className="text-foreground flex items-center gap-1.5 text-sm font-semibold">
                  <Users className="text-muted-foreground size-4" />
                  {t("experts.teamMembersTitle")}
                  <span className="text-muted-foreground/70 font-normal">{agentMembers.length}</span>
                </div>
                <div className="grid grid-cols-1 gap-x-5 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {agentMembers.map((m) => (
                    <div key={m.id} className="flex items-center gap-2.5">
                      <AgentAvatar size="default" name={m.name ?? m.slug ?? "?"} avatar={m.avatar} />
                      <div className="flex min-w-0 flex-col">
                        <span className="text-foreground flex items-center gap-1.5 truncate text-xs font-medium">
                          <span className="truncate">{m.name ?? m.slug}</span>
                          {leadId && m.id === leadId && (
                            <span className="border-border bg-muted text-muted-foreground text-2xs inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-px">
                              <Shield className="size-2.5" />
                              {t("experts.lead")}
                            </span>
                          )}
                        </span>
                        {m.description && (
                          <span className="text-muted-foreground text-2xs truncate">{m.description}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(isAdmin || (myMembership && !isOwner)) && (
              <div className="border-border -mx-6 mt-1 -mb-6 flex items-center gap-2 border-t px-6 py-4">
                {isAdmin && (
                  <Button variant="outline" size="sm" onClick={() => setMode("manage")}>
                    <Settings className="size-4" />
                    {t("channel.manage")}
                  </Button>
                )}
                {myMembership && !isOwner && (
                  <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={handleLeave}>
                    {t("channel.leave")}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          // ── Manage: the tabbed editor (admin), reached via the gear ─────────
          <>
            <div className="flex items-center gap-2 px-4 pt-4 pr-12 pb-2">
              <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={() => setMode("profile")}>
                <ArrowLeft className="size-4" />
              </Button>
              <DialogTitle className="min-w-0 truncate text-base font-semibold">
                {t("channel.manageTitle", { name: displayName })}
              </DialogTitle>
            </div>

            <Tabs
              value={tab}
              onValueChange={(v) => setTab(v as TabValue)}
              className="flex min-h-0 flex-1 flex-col gap-0"
            >
              <div className="px-6 pb-3">
                <TabsList className="h-8 gap-1">
                  <TabsTrigger value="overview" className="cursor-pointer">
                    {t("channel.tabs.overview")}
                  </TabsTrigger>
                  <TabsTrigger value="behavior" className="cursor-pointer">
                    {t("channel.tabs.behavior")}
                  </TabsTrigger>
                  <TabsTrigger value="members" className="cursor-pointer">
                    {t("channel.tabs.members")}
                    <span className="text-muted-foreground ml-1 text-xs tabular-nums">{members.length}</span>
                  </TabsTrigger>
                </TabsList>
              </div>

              <ScrollArea className="min-h-0 flex-1 [&>[data-radix-scroll-area-viewport]>div]:!block">
                <div className="w-full min-w-0 px-6 py-4">
                  <TabsContent value="overview" className="m-0">
                    <OverviewTab
                      conversation={conversation}
                      members={members}
                      isAdmin={!!isAdmin}
                      isOwner={!!isOwner}
                      onClose={() => setShowProfile(false)}
                      onLeave={handleLeave}
                    />
                  </TabsContent>
                  <TabsContent value="behavior" className="m-0">
                    <BehaviorTab conversation={conversation} members={members} isAdmin={!!isAdmin} />
                  </TabsContent>
                  <TabsContent value="members" className="m-0">
                    <MembersTab
                      channelId={conversationId}
                      members={members}
                      isAdmin={!!isAdmin}
                      currentUserId={session?.id}
                      onRemove={handleRemove}
                      isRemoving={removeMember.isPending}
                    />
                  </TabsContent>
                </div>
              </ScrollArea>
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
