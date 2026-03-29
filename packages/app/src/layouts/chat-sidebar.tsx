import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { fakeChats, getInitials, histories, type Chat, type ChatSidebarView, type User } from "@/pages/chat/data";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const VIEW_TABS: Array<{ view: ChatSidebarView; icon: string; labelKey: string }> = [
  { view: "all", icon: "mdi:message-outline", labelKey: "sidebar.allChats" },
  { view: "contacts", icon: "mdi:account-group-outline", labelKey: "sidebar.contacts" },
  { view: "muted", icon: "mdi:bell-off-outline", labelKey: "sidebar.muted" },
  { view: "archived", icon: "mdi:archive-outline", labelKey: "sidebar.archived" },
];

const EMPTY_CONFIG: Record<ChatSidebarView, { icon: string; messageKey: string }> = {
  all: { icon: "mdi:message-outline", messageKey: "sidebar.noChats" },
  contacts: { icon: "mdi:account-group-outline", messageKey: "sidebar.noContacts" },
  muted: { icon: "mdi:bell-off-outline", messageKey: "sidebar.noMuted" },
  archived: { icon: "mdi:archive-outline", messageKey: "sidebar.noArchived" },
};

const COLLAPSED_BUTTON_CLS =
  "group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(date: Date) {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: "short" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function matchesQuery(name: string, query: string) {
  return name.toLowerCase().replace(/\s+/g, "").includes(query.toLowerCase().replace(/\s+/g, ""));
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

function ContactItem({ contact }: { contact: User }) {
  return (
    <SidebarMenuItem className="min-w-0">
      <SidebarMenuButton className={cn("h-auto py-2", COLLAPSED_BUTTON_CLS)}>
        <Avatar>
          <AvatarImage src={contact.avatar} alt={contact.name} />
          <AvatarFallback className="text-xs">{getInitials(contact.name)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1 truncate text-xs font-medium group-data-[collapsible=icon]:hidden">
          {contact.name}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ChatItem({ chat, isActive, onSelect }: { chat: Chat; isActive: boolean; onSelect: () => void }) {
  return (
    <SidebarMenuItem className="min-w-0">
      <SidebarMenuButton
        isActive={isActive}
        onClick={onSelect}
        className={cn("h-auto items-start py-2", COLLAPSED_BUTTON_CLS)}
        tooltip={chat.profile.name}
      >
        <div className="relative shrink-0">
          <Avatar>
            <AvatarImage src={chat.profile.avatar} alt={chat.profile.name} />
            <AvatarFallback className="text-xs">{getInitials(chat.profile.name)}</AvatarFallback>
          </Avatar>
          {chat.isOnline && (
            <span
              className={cn(
                "ring-sidebar absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2",
                chat.isMuted ? "bg-muted-foreground" : "bg-primary",
              )}
            />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
          <div className="flex min-w-0 items-baseline justify-between gap-1">
            <p className="min-w-0 flex-1 truncate text-xs font-medium">{chat.profile.name}</p>
            <span className="text-muted-foreground shrink-0 text-xs">
              {formatDate(new Date(chat.lastMessage.createdAt))}
            </span>
          </div>
          <div className="flex min-w-0 gap-1">
            <p className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{chat.lastMessage.content}</p>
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

  const filteredChats = useMemo(() => {
    let base: Chat[];
    switch (activeView) {
      case "muted":
        base = fakeChats.filter((c) => c.isMuted);
        break;
      case "archived":
        base = fakeChats.filter((c) => c.isArchived);
        break;
      default:
        base = fakeChats.filter((c) => !c.isArchived);
        break;
    }
    if (query) base = base.filter((c) => matchesQuery(c.profile.name, query));
    return base;
  }, [activeView, query]);

  const filteredContacts = useMemo(() => {
    if (!query) return histories;
    return histories.filter((c) => matchesQuery(c.name, query));
  }, [query]);

  const handleSelect = (chatId: string) => {
    navigate(`/chats/${chatId}`);
  };

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent className="gap-0">
        {/* Search */}
        <div className="flex gap-1.5 px-3 pt-1 pb-1 group-data-[collapsible=icon]:hidden">
          <InputGroup className="bg-background h-8 min-w-0 flex-1">
            <InputGroupAddon>
              <Icon icon="mdi:magnify" className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={activeView === "contacts" ? t("sidebar.searchContacts") : t("sidebar.searchChats")}
              className="h-8 text-xs"
            />
          </InputGroup>
          <Button variant="ghost" size="icon-sm" className="-mr-1">
            <Icon icon="mdi:tune" className="size-4" />
          </Button>
        </div>

        {/* Content */}
        {activeView === "contacts" ? (
          filteredContacts.length === 0 ? (
            <EmptyState {...EMPTY_CONFIG.contacts} />
          ) : (
            <SidebarMenu className="gap-0">
              {filteredContacts.map((contact) => (
                <ContactItem key={contact.uid} contact={contact} />
              ))}
            </SidebarMenu>
          )
        ) : filteredChats.length === 0 ? (
          <EmptyState {...EMPTY_CONFIG[activeView]} />
        ) : (
          <SidebarMenu className="gap-0">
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
          <div className="bg-muted/50 flex rounded-lg p-1 group-data-[collapsible=icon]:flex-col">
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.view}
                onClick={() => setActiveView(tab.view)}
                className={cn(
                  "flex flex-1 items-center justify-center rounded-md py-1.5 transition-all",
                  "group-data-[collapsible=icon]:py-2",
                  activeView === tab.view
                    ? "bg-background text-foreground shadow-sm"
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
