import { useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Hash, MessageSquare, MessagesSquare, Plus, Search, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChatConversation } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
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
import { useChatList } from "@/hooks/queries/use-chat";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { CreateChannelDialog } from "@/pages/chat/components/create-channel-dialog";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const COLLAPSED_BUTTON_CLS =
  "group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function matchesQuery(text: string | null, query: string) {
  if (!text) return false;
  return text.toLowerCase().replace(/\s+/g, "").includes(query.toLowerCase().replace(/\s+/g, ""));
}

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
function ChatListItem({ chat, isActive }: { chat: ChatConversation; isActive: boolean }) {
  const { Link } = useRouter();
  const isChannel = chat.type === "channel";
  const displayName = isChannel
    ? (chat.name ?? chat.slug ?? "channel")
    : (chat.name ?? chat.otherMember?.name ?? "Direct message");
  const tooltip = isChannel ? `#${chat.slug ?? displayName}` : displayName;
  const showUnread = chat.unreadCount > 0;

  return (
    <SidebarMenuItem className="min-w-0">
      <SidebarMenuButton asChild size="sm" isActive={isActive} className={cn(COLLAPSED_BUTTON_CLS)} tooltip={tooltip}>
        <Link to={`/chats/${chat.id}`}>
          {isChannel ? (
            <Hash className="text-muted-foreground size-4 shrink-0" />
          ) : (
            <AgentAvatar
              size="sm"
              shape="circle"
              name={displayName}
              avatar={chat.avatar ?? chat.otherMember?.avatar ?? null}
              flat
              className="shrink-0"
            />
          )}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-xs group-data-[collapsible=icon]:hidden",
              showUnread && !chat.isMuted ? "font-semibold" : "font-normal",
            )}
          >
            {displayName}
          </span>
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

export function ChatSidebar() {
  const { t } = useTranslation("chat");
  const { pathname } = useRouter();
  const platform = usePlatform();
  const channelsEnabled = platform === "web";
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  const { data: chatList = [] } = useChatList();

  const { channels, directs } = useMemo(() => {
    let base = chatList.filter((c) => !c.isArchived);
    if (query) {
      base = base.filter((c) => matchesQuery(c.name, query) || matchesQuery(c.slug, query));
    }
    return {
      channels: base.filter((c) => c.type === "channel"),
      directs: base.filter((c) => c.type !== "channel"),
    };
  }, [chatList, query]);

  const totalCount = channels.length + directs.length;

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent className="gap-0">
        {/* Search */}
        <div className="flex gap-1.5 px-2 pt-1 pb-1 group-data-[collapsible=icon]:hidden">
          <InputGroup className="bg-background h-8 min-w-0 flex-1">
            <InputGroupAddon>
              <Search className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("sidebar.searchChats")}
              className="h-8 text-xs"
            />
          </InputGroup>
          <Button variant="ghost" size="icon-sm">
            <SlidersHorizontal className="size-4" />
          </Button>
        </div>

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
                        <ChatListItem key={chat.id} chat={chat} isActive={pathname === `/chats/${chat.id}`} />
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
                      <ChatListItem key={chat.id} chat={chat} isActive={pathname === `/chats/${chat.id}`} />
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
