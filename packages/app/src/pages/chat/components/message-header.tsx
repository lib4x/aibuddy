import { Icon } from "@iconify/react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useChatContext } from "../chat-context";
import { getInitials } from "../data";

export function MessageHeader() {
  const { t } = useTranslation("chat");
  const { currentChat, showProfile, setShowProfile } = useChatContext();

  if (!currentChat) return null;

  const left = (
    <button
      onClick={() => setShowProfile(true)}
      className="flex min-w-0 cursor-pointer items-center gap-3 text-start outline-none"
    >
      <Avatar size="sm">
        <AvatarImage src={currentChat.profile.avatar} alt={currentChat.profile.name} />
        <AvatarFallback>{getInitials(currentChat.profile.name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <p className="text-foreground truncate text-sm font-semibold">{currentChat.profile.name}</p>
        <p className="text-muted-foreground text-xs">{t("header.lastSeenRecently")}</p>
      </div>
    </button>
  );

  const right = (
    <>
      <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8 max-sm:hidden">
        <Icon icon="mdi:phone-outline" className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8">
        <Icon icon="mdi:magnify" className="size-4" />
      </Button>
      <Button
        variant={showProfile ? "secondary" : "ghost"}
        size="icon"
        onClick={() => setShowProfile((val) => !val)}
        className="text-muted-foreground h-8 w-8 max-sm:hidden"
        title={t("header.toggleProfile")}
      >
        <Icon icon="mdi:account-circle-outline" className="size-4" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8">
            <Icon icon="mdi:dots-vertical" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[10rem]">
          <DropdownMenuItem>
            <Icon icon="mdi:volume-off" className="size-4" />
            <span>{t("header.unmute")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Icon icon="mdi:cog-outline" className="size-4" />
            <span>{t("header.chatSettings")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Icon icon="mdi:cancel" className="size-4" />
            <span>{t("header.blockUser")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive focus:text-destructive">
            <Trash2 className="size-4" />
            <span>{t("header.deleteChat")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  return <NavPanelHeader left={left} right={right} />;
}
