import { useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Hash, MessageSquare, MessagesSquare, Plus, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChatConversation } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useChatList } from "@/hooks/queries/use-chat";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { CreateChannelDialog } from "@/pages/chat/components/create-channel-dialog";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const COLLAPSED_BUTTON_CLS =
  "group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full";

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function EmptyState({ icon: IconComponent, messageKey }: { icon: LucideIcon; messageKey: string }) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12">
      <IconComponent className="text-muted-foreground/40 size-8" />
      <p className="text-muted-foreground text-xs">{t(messageKey)}</p>
    </div>
  );
}

// Channel "#topic" vs. DM "Alice" diverge only on leading glyph + tooltip
// prefix + name fallback chain — the rest (unread badge, font-weight, mute
// styling, sidebar collapse behavior) is identical.
function ChatListItem({
  chat,
  isActive,
  agentDesc,
}: {
  chat: ChatConversation;
  isActive: boolean;
  /** agentId/slug → description, for the DM second line (agent DMs only). */
  agentDesc: Map<string, string>;
}) {
  const { Link } = useRouter();
  const isChannel = chat.type === "channel";
  const displayName = isChannel
    ? (chat.name ?? chat.slug ?? "channel")
    : (chat.name ?? chat.otherMember?.name ?? "Direct message");
  const tooltip = isChannel ? `#${chat.slug ?? displayName}` : displayName;
  const showUnread = chat.unreadCount > 0;
  // DM second line = the agent's own description. Only for agent DMs; user DMs and channels
  // have no such description, so they stay single-line.
  const description =
    !isChannel && chat.otherMember?.type === "agent"
      ? (agentDesc.get(chat.otherMember.id) ??
        (chat.otherMember.slug ? agentDesc.get(chat.otherMember.slug) : undefined))
      : undefined;

  return (
    <SidebarMenuItem className="min-w-0">
      {/* DMs carry a 32px avatar → the taller `lg` (h-12) row gives it breathing room; channels
          have a small hash icon and stay compact on `sm`. */}
      <SidebarMenuButton
        asChild
        size={isChannel ? "sm" : "lg"}
        isActive={isActive}
        className={cn(COLLAPSED_BUTTON_CLS, !isChannel && "gap-2.5")}
        tooltip={tooltip}
      >
        <Link to={`/teams/${chat.id}`}>
          {isChannel ? (
            <Hash className="text-muted-foreground size-4 shrink-0" />
          ) : (
            <AgentAvatar
              size="default"
              shape="square"
              name={displayName}
              avatar={chat.avatar ?? chat.otherMember?.avatar ?? null}
              flat
              className="shrink-0"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 group-data-[collapsible=icon]:hidden">
            <span
              className={cn(
                "truncate leading-tight",
                isChannel ? "text-xs" : "text-sm",
                showUnread && !chat.isMuted ? "font-semibold" : "font-normal",
              )}
            >
              {displayName}
            </span>
            {/* DM second line — the agent's description. */}
            {description && <span className="text-muted-foreground truncate text-xs leading-tight">{description}</span>}
          </div>
          {showUnread && (
            <Badge
              variant={chat.isMuted ? "secondary" : "default"}
              className="text-2xs h-4 min-w-4 shrink-0 rounded-full px-1 group-data-[collapsible=icon]:hidden"
            >
              {chat.unreadCount}
            </Badge>
          )}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

// Section header — Slack-style: 12px semibold uppercase with modest tracking.
// Bigger than the 10px shadcn default so users actually anchor on "Channels" /
// "Direct messages" as nav landmarks instead of scanning past them.
function SectionHeader({
  icon: IconComponent,
  label,
  action,
}: {
  icon: LucideIcon;
  label: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="text-muted-foreground flex items-center justify-between px-2 pb-1 text-xs font-semibold tracking-wide uppercase group-data-[collapsible=icon]:hidden">
      <span className="flex items-center gap-1.5">
        <IconComponent className="size-3.5" />
        {label}
      </span>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function ChatSidebar({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation("chat");
  const { pathname, Link } = useRouter();
  const platform = usePlatform();
  const channelsEnabled = platform === "web";
  const [createOpen, setCreateOpen] = useState(false);

  const { data: chatList = [] } = useChatList();

  // agentId/slug → description, resolved from the agents list (ChatSender carries no description).
  const { data: agents } = useAgentList();
  const agentDesc = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of agents ?? []) {
      if (!a.description) continue;
      m.set(a.id, a.description);
      if (a.slug) m.set(a.slug, a.description);
    }
    return m;
  }, [agents]);

  const { channels, directs } = useMemo(() => {
    const base = chatList.filter((c) => !c.isArchived);
    return {
      channels: base.filter((c) => c.type === "channel"),
      directs: base.filter((c) => c.type !== "channel"),
    };
  }, [chatList]);

  const totalCount = channels.length + directs.length;

  return (
    <ModuleSidebar title={t("sidebar.title")} onBack={onBack}>
      {/* Pinned entry into the AI-expert catalogue — reachable from any team view. */}
      <SidebarGroup className="py-1">
        <SidebarMenu className="gap-0.5">
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              isActive={pathname === "/teams/experts"}
              tooltip={t("experts.navLabel")}
            >
              <Link to="/teams/experts">
                <Sparkles className="size-4 shrink-0" />
                <span>{t("experts.navLabel")}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>

      <SidebarContent className="gap-0">
        {totalCount === 0 ? (
          <EmptyState icon={MessageSquare} messageKey="sidebar.noChats" />
        ) : (
          <>
            {/* Channels — SidebarGroup wrapper gives the same vertical rhythm
                task-sidebar's TaskGroup uses (py-1 outer + SidebarMenu gap-0
                inner), so chat / task sidebars look consistent. Web only. */}
            {channelsEnabled && (
              <SidebarGroup className="py-1">
                <SectionHeader
                  icon={Hash}
                  label={t("sidebar.channels")}
                  action={
                    <button
                      type="button"
                      onClick={() => setCreateOpen(true)}
                      className="text-muted-foreground hover:text-foreground flex size-5 items-center justify-center rounded transition-colors"
                      title={t("channel.createTitle")}
                    >
                      <Plus className="size-3.5" />
                    </button>
                  }
                />
                <SidebarGroupContent>
                  {channels.length > 0 ? (
                    <SidebarMenu className="gap-0.5">
                      {channels.map((chat) => (
                        <ChatListItem
                          key={chat.id}
                          chat={chat}
                          isActive={pathname === `/teams/${chat.id}`}
                          agentDesc={agentDesc}
                        />
                      ))}
                    </SidebarMenu>
                  ) : (
                    <p className="text-muted-foreground px-4 py-1 text-xs group-data-[collapsible=icon]:hidden">
                      {t("sidebar.noChannels")}
                    </p>
                  )}
                </SidebarGroupContent>
              </SidebarGroup>
            )}

            {/* Direct messages */}
            {directs.length > 0 && (
              <SidebarGroup className="py-1">
                <SectionHeader icon={MessagesSquare} label={t("sidebar.directMessages")} />
                <SidebarGroupContent>
                  <SidebarMenu className="gap-0.5">
                    {directs.map((chat) => (
                      <ChatListItem
                        key={chat.id}
                        chat={chat}
                        isActive={pathname === `/teams/${chat.id}`}
                        agentDesc={agentDesc}
                      />
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            )}
          </>
        )}
      </SidebarContent>

      {channelsEnabled && <CreateChannelDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </ModuleSidebar>
  );
}
