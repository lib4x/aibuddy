import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import type { ChatConversation } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { useChatList } from "@/hooks/queries/use-chat";
import { ModuleSidebar } from "@/layouts/module-sidebar";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ChatSidebarView = "all" | "agents" | "muted" | "archived";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const VIEW_TABS: Array<{ view: ChatSidebarView; icon: string; labelKey: string }> = [
  { view: "all", icon: "mdi:message-outline", labelKey: "sidebar.allChats" },
  { view: "agents", icon: "mdi:account-group-outline", labelKey: "sidebar.agents" },
  { view: "muted", icon: "mdi:bell-off-outline", labelKey: "sidebar.muted" },
  { view: "archived", icon: "mdi:archive-outline", labelKey: "sidebar.archived" },
];

const EMPTY_CONFIG: Record<ChatSidebarView, { icon: string; messageKey: string }> = {
  all: { icon: "mdi:message-outline", messageKey: "sidebar.noChats" },
  agents: { icon: "mdi:account-group-outline", messageKey: "sidebar.noAgents" },
  muted: { icon: "mdi:bell-off-outline", messageKey: "sidebar.noMuted" },
  archived: { icon: "mdi:archive-outline", messageKey: "sidebar.noArchived" },
};

const COLLAPSED_BUTTON_CLS =
  "group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(dateStr: string | null) {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: "short" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function matchesQuery(text: string | null, query: string) {
  if (!text) return false;
  return text.toLowerCase().replace(/\s+/g, "").includes(query.toLowerCase().replace(/\s+/g, ""));
}

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function EmptyState({ icon, messageKey }: { icon: string; messageKey: string }) {
  const { t } = useTranslation("chat");
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12">
      <Icon icon={icon} className="text-muted-foreground/40 size-8" />
      <p className="text-muted-foreground text-xs">{t(messageKey)}</p>
    </div>
  );
}

function ChatItem({ chat, isActive, onSelect }: { chat: ChatConversation; isActive: boolean; onSelect: () => void }) {
  const displayName = chat.name ?? "Agent";

  return (
    <SidebarMenuItem className="min-w-0">
      <SidebarMenuButton
        isActive={isActive}
        onClick={onSelect}
        className={cn("h-auto items-start py-2", COLLAPSED_BUTTON_CLS)}
        tooltip={displayName}
      >
        <div className="relative shrink-0">
          <AgentAvatar name={displayName} avatar={chat.avatar} emoji={chat.otherMember?.emoji} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
          <div className="flex min-w-0 items-baseline justify-between gap-1">
            <p className="min-w-0 flex-1 truncate text-xs font-medium">{displayName}</p>
            <span className="text-muted-foreground shrink-0 text-xs">{formatDate(chat.lastMessageAt)}</span>
          </div>
          <div className="flex min-w-0 gap-1">
            <p className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{chat.lastMessageContent ?? ""}</p>
            {chat.unreadCount > 0 && (
              <Badge
                variant={chat.isMuted ? "secondary" : "default"}
                className="h-4 min-w-4 shrink-0 rounded-full px-1 text-[10px]"
              >
                {chat.unreadCount}
              </Badge>
            )}
          </div>
        </div>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export function ChatSidebar() {
  const { t } = useTranslation("chat");
  const { pathname, navigate } = useRouter();
  const [query, setQuery] = useState("");
  const [activeView, setActiveView] = useState<ChatSidebarView>("all");

  const { data: chatList = [] } = useChatList();

  const filteredChats = useMemo(() => {
    let base: ChatConversation[];
    switch (activeView) {
      case "muted":
        base = chatList.filter((c) => c.isMuted);
        break;
      case "archived":
        base = chatList.filter((c) => c.isArchived);
        break;
      default:
        base = chatList.filter((c) => !c.isArchived);
        break;
    }
    if (query) base = base.filter((c) => matchesQuery(c.name, query));
    return base;
  }, [chatList, activeView, query]);

  const handleSelect = (chatId: string) => {
    navigate(`/chats/${chatId}`);
  };

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent className="gap-0">
        {/* Search */}
        <div className="flex gap-1.5 px-2 pt-1 pb-1 group-data-[collapsible=icon]:hidden">
          <InputGroup className="bg-background h-8 min-w-0 flex-1">
            <InputGroupAddon>
              <Icon icon="mdi:magnify" className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={activeView === "agents" ? t("sidebar.searchAgents") : t("sidebar.searchChats")}
              className="h-8 text-xs"
            />
          </InputGroup>
          <Button variant="ghost" size="icon-sm">
            <Icon icon="mdi:tune" className="size-4" />
          </Button>
        </div>

        {/* Content */}
        {activeView === "agents" ? (
          <EmptyState {...EMPTY_CONFIG.agents} />
        ) : filteredChats.length === 0 ? (
          <EmptyState {...EMPTY_CONFIG[activeView]} />
        ) : (
          <SidebarMenu className="gap-0 px-2 group-data-[collapsible=icon]:px-1">
            {filteredChats.map((chat) => (
              <ChatItem
                key={chat.id}
                chat={chat}
                isActive={pathname === `/chats/${chat.id}`}
                onSelect={() => handleSelect(chat.id)}
              />
            ))}
          </SidebarMenu>
        )}
      </SidebarContent>

      {/* Footer — view tabs */}
      <SidebarFooter className="p-0">
        <div className="px-2 py-2 group-data-[collapsible=icon]:px-1">
          <div className="bg-secondary flex rounded-lg p-1 group-data-[collapsible=icon]:flex-col">
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.view}
                onClick={() => setActiveView(tab.view)}
                className={cn(
                  "flex flex-1 items-center justify-center rounded-md py-1.5 transition-all",
                  "group-data-[collapsible=icon]:py-2",
                  activeView === tab.view
                    ? "bg-popover text-popover-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                title={t(tab.labelKey)}
              >
                <Icon icon={tab.icon} className="size-4" />
              </button>
            ))}
          </div>
        </div>
      </SidebarFooter>
    </ModuleSidebar>
  );
}
