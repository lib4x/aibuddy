import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useChannelMembers, useRemoveChannelMember } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { BehaviorTab } from "./channel-detail/behavior-tab";
import { IntegrationsTab } from "./channel-detail/integrations-tab";
import { MembersTab } from "./channel-detail/members-tab";
import { OverviewTab } from "./channel-detail/overview-tab";
import { ChatDetailOverlay } from "./chat-detail-overlay";

type TabValue = "overview" | "behavior" | "members" | "integrations";

/**
 * Channel detail — a right-side overlay (`ChatDetailOverlay`) that floats over
 * the conversation / tool panel rather than consuming the resizable workspace
 * slot, so channels keep that slot free for collaborative tool streams. Tabs
 * are cut by concern: Overview (what this channel is — identity, details,
 * lifecycle), Behavior (how agents act here — replies, nudges, instructions),
 * Members, Integrations. Closes via the X, Escape, or an outside click. Open
 * state lives in chat context as `showProfile`.
 */
export function ChannelDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, conversation, conversationId, setShowProfile } = useChatContext();
  const { data: session } = useSession();
  const { data: members = [] } = useChannelMembers(conversationId);
  const removeMember = useRemoveChannelMember();

  const [tab, setTab] = useState<TabValue>("overview");

  // Reset tab when the panel reopens — opening a different channel shouldn't
  // land the user mid-edit of a previous one.
  useEffect(() => {
    if (showProfile) setTab("overview");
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

  return (
    <ChatDetailOverlay
      open={showProfile}
      onClose={() => setShowProfile(false)}
      className="w-[34rem] max-w-[calc(100%-1rem)]"
    >
      <div className="flex items-start justify-between px-6 pt-5 pb-3">
        <h2 className="text-foreground flex min-w-0 items-center gap-1.5 text-2xl leading-tight font-bold">
          <span className="text-muted-foreground">#</span>
          <span className="truncate">{conversation.name ?? conversation.slug ?? ""}</span>
        </h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setShowProfile(false)}
          className="hover:text-foreground -mr-1 h-7 w-7 shrink-0 hover:bg-transparent"
        >
          <X className="size-4" />
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabValue)} className="flex min-h-0 flex-1 flex-col gap-0">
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
            <TabsTrigger value="integrations" className="cursor-pointer">
              {t("channel.tabs.integrations")}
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
            <TabsContent value="integrations" className="m-0">
              <IntegrationsTab />
            </TabsContent>
          </div>
        </ScrollArea>
      </Tabs>
    </ChatDetailOverlay>
  );
}
