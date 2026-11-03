import { useState } from "react";
import { Icon } from "@iconify/react";
import { Eraser, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { AvatarGroup } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useChannelMembers, useDeleteChat } from "@/hooks/queries/use-chat";

import { useChatContext } from "../chat-context";

const MAX_MEMBER_PREVIEW = 3;

export function MessageHeader() {
  const { t } = useTranslation("chat");
  const { setShowProfile, wsStatus, agentMembers, conversation, conversationName, isStreaming, clearConversation } =
    useChatContext();
  const { navigate } = useRouter();
  const { data: experts = [] } = useAgentList();
  const deleteChat = useDeleteChat();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const handleDelete = () => {
    if (!conversation?.id) return;
    deleteChat.mutate(conversation.id, {
      onSuccess: () => {
        setConfirmDeleteOpen(false);
        navigate("/teams");
      },
      onError: () => toast.error(t("header.deleteFailed")),
    });
  };

  // Clearing is fire-and-forget over WS — the (empty) transcript + reset arrive
  // via the `chat:cleared` broadcast handled in use-chat-stream. Just close the
  // dialog; we stay in the conversation.
  const handleClear = () => {
    clearConversation();
    setConfirmClearOpen(false);
  };

  const isChannel = conversation?.type === "channel";
  const primaryAgent = agentMembers[0];
  const displayName = conversationName ?? primaryAgent?.name ?? "Agent";

  // Only fetch members when viewing a channel — hook is gated by enabled flag.
  const { data: channelMembers = [] } = useChannelMembers(isChannel ? (conversation?.id ?? "") : "");
  const previewMembers = channelMembers.slice(0, MAX_MEMBER_PREVIEW);
  const memberCount = channelMembers.length;

  const channelLeft = isChannel ? (
    <button
      onClick={() => setShowProfile(true)}
      className="flex min-w-0 cursor-pointer items-center gap-3 text-start outline-none"
    >
      <div className="bg-secondary flex size-8 shrink-0 items-center justify-center rounded-md">
        <Icon icon="mdi:pound" className="text-foreground/70 size-4" />
      </div>
      <div className="min-w-0">
        <p className="text-foreground truncate text-sm font-semibold">
          {conversation?.name ?? `#${conversation?.slug}`}
        </p>
        <p className="text-muted-foreground truncate text-xs">
          {conversation?.topic || (conversation?.slug ? `#${conversation.slug}` : "")}
        </p>
      </div>
    </button>
  ) : null;

  const directLeft = (
    <button
      onClick={() => setShowProfile(true)}
      className="flex min-w-0 cursor-pointer items-center gap-3 text-start outline-none"
    >
      <AgentAvatar
        size="sm"
        name={displayName}
        avatar={primaryAgent?.avatar}
        agent={experts.find((a) => a.id === primaryAgent?.id)}
      />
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

  const left = channelLeft ?? directLeft;

  const channelMembersSummary =
    isChannel && memberCount > 0 ? (
      <button
        type="button"
        onClick={() => setShowProfile(true)}
        className="hover:bg-muted/60 flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors"
        title={t("channel.tabs.members")}
      >
        <AvatarGroup className="-space-x-1.5">
          {previewMembers.map((m) => (
            <AgentAvatar key={`${m.type}-${m.id}`} size="sm" name={m.name} avatar={m.avatar} />
          ))}
        </AvatarGroup>
        <span className="text-foreground/80 text-xs font-medium tabular-nums">{memberCount}</span>
      </button>
    ) : null;

  const right = (
    <>
      {channelMembersSummary}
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
          <DropdownMenuItem
            disabled={isStreaming}
            onSelect={() => setConfirmClearOpen(true)}
            title={isStreaming ? t("header.clearWhileStreaming") : undefined}
          >
            <Eraser className="size-4" />
            <span>{t("header.clearChat")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 className="size-4" />
            <span>{t("header.deleteChat")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("header.clearConfirmTitle")}</DialogTitle>
            <DialogDescription>{t("header.clearConfirmDesc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmClearOpen(false)}>
              {t("header.cancel")}
            </Button>
            <Button variant="destructive" size="sm" onClick={handleClear}>
              {t("header.clearChat")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("header.deleteConfirmTitle")}</DialogTitle>
            <DialogDescription>{t("header.deleteConfirmDesc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setConfirmDeleteOpen(false)}>
              {t("header.cancel")}
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDelete} disabled={deleteChat.isPending}>
              {deleteChat.isPending ? t("header.deleting") : t("header.deleteChat")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return <NavPanelHeader left={left} right={right} />;
}
