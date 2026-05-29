import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useChannelMembers, useRemoveChannelMember } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { AboutTab } from "./channel-detail/about-tab";
import { IntegrationsTab } from "./channel-detail/integrations-tab";
import { MembersTab } from "./channel-detail/members-tab";
import { SettingsTab } from "./channel-detail/settings-tab";
import { InviteChannelMemberDialog } from "./invite-channel-member-dialog";

type TabValue = "about" | "members" | "integrations" | "settings";

/**
 * Channel detail dialog — Slack-style 4-tab modal.
 * Open state lives in chat context as `showProfile`; right-side panel slot
 * stays free for tool panels (team_create etc.).
 */
export function ChannelDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, conversation, conversationId, setShowProfile } = useChatContext();
  const { data: session } = useSession();
  const { data: members = [] } = useChannelMembers(conversationId);
  const removeMember = useRemoveChannelMember();

  const [tab, setTab] = useState<TabValue>("about");
  const [inviteOpen, setInviteOpen] = useState(false);

  // Reset tab when dialog reopens — opening a different channel shouldn't
  // land the user mid-settings of a previous one.
  useEffect(() => {
    if (showProfile) setTab("about");
  }, [showProfile, conversationId]);

  if (!conversationId || !conversation) return null;

  const myMembership = members.find((m) => m.type === "user" && m.id === session?.id);
  const isOwner = myMembership?.role === "owner";
  const isAdmin = isOwner || myMembership?.role === "admin";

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

  const handleEditField = () => {
    setTab("settings");
  };

  return (
    <>
      <Dialog open={showProfile} onOpenChange={(open) => !open && setShowProfile(false)}>
        <DialogContent className="flex h-[640px] max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <div className="px-6 pt-5 pb-3">
            <DialogTitle className="text-foreground flex items-center gap-1.5 text-2xl leading-tight font-bold">
              <span className="text-muted-foreground">#</span>
              <span className="truncate">{conversation.name ?? conversation.slug ?? ""}</span>
            </DialogTitle>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as TabValue)} className="flex min-h-0 flex-1 flex-col gap-0">
            <div className="px-6 pb-3">
              <TabsList className="h-8 gap-1">
                <TabsTrigger value="about" className="cursor-pointer">
                  {t("channel.tabs.about")}
                </TabsTrigger>
                <TabsTrigger value="members" className="cursor-pointer">
                  {t("channel.tabs.members")}
                  <span className="text-muted-foreground ml-1 text-xs tabular-nums">{members.length}</span>
                </TabsTrigger>
                <TabsTrigger value="integrations" className="cursor-pointer">
                  {t("channel.tabs.integrations")}
                </TabsTrigger>
                <TabsTrigger value="settings" className="cursor-pointer">
                  {t("channel.tabs.settings")}
                </TabsTrigger>
              </TabsList>
            </div>

            <ScrollArea className="min-h-0 flex-1 [&>[data-radix-scroll-area-viewport]>div]:!block">
              <div className="w-full min-w-0 px-6 py-4">
                <TabsContent value="about" className="m-0">
                  <AboutTab
                    conversation={conversation}
                    members={members}
                    isAdmin={!!isAdmin}
                    isOwner={!!isOwner}
                    onEditField={handleEditField}
                    onLeave={handleLeave}
                  />
                </TabsContent>
                <TabsContent value="members" className="m-0">
                  <MembersTab
                    members={members}
                    isAdmin={!!isAdmin}
                    currentUserId={session?.id}
                    onAddPeople={() => setInviteOpen(true)}
                    onRemove={handleRemove}
                    isRemoving={removeMember.isPending}
                  />
                </TabsContent>
                <TabsContent value="integrations" className="m-0">
                  <IntegrationsTab />
                </TabsContent>
                <TabsContent value="settings" className="m-0">
                  <SettingsTab
                    conversation={conversation}
                    isAdmin={!!isAdmin}
                    isOwner={!!isOwner}
                    onClose={() => setShowProfile(false)}
                  />
                </TabsContent>
              </div>
            </ScrollArea>
          </Tabs>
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
