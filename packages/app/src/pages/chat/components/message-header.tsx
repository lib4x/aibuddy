import { Icon } from "@iconify/react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useChatContext } from "../chat-context";

export function MessageHeader() {
  const { t } = useTranslation("chat");
  const { setShowProfile, wsStatus, agentMembers, conversationName } = useChatContext();

  const primaryAgent = agentMembers[0];
  const displayName = conversationName ?? primaryAgent?.name ?? "Agent";

  const left = (
    <button
      onClick={() => setShowProfile(true)}
      className="flex min-w-0 cursor-pointer items-center gap-3 text-start outline-none"
    >
      <AgentAvatar size="sm" name={displayName} avatar={primaryAgent?.avatar} emoji={primaryAgent?.emoji} />
      <div className="min-w-0">
        <p className="text-foreground truncate text-sm font-semibold">{displayName}</p>
        <div className="flex items-center gap-1.5">
          <span
            className={`size-1.5 rounded-full ${wsStatus === "connected" ? "bg-emerald-500" : "bg-muted-foreground/40"}`}
          />
          <p className="text-muted-foreground text-xs">
            {wsStatus === "connected" ? t("header.online") : t("header.offline")}
          </p>
        </div>
      </div>
    </button>
  );

  const right = (
    <>
      <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8">
        <Icon icon="mdi:magnify" className="size-4" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8">
            <Icon icon="mdi:dots-vertical" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[10rem]">
          <DropdownMenuItem>
            <Icon icon="mdi:cog-outline" className="size-4" />
            <span>{t("header.chatSettings")}</span>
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
