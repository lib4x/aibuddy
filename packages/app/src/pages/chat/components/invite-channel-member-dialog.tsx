import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useAddChannelMember } from "@/hooks/queries/use-chat";
import { useUserSearch } from "@/hooks/queries/use-user";

interface InviteChannelMemberDialogProps {
  channelId: string;
  existingMembers: ChannelMember[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type InviteTab = "humans" | "agents";

export function InviteChannelMemberDialog({
  channelId,
  existingMembers,
  open,
  onOpenChange,
}: InviteChannelMemberDialogProps) {
  const { t } = useTranslation("chat");
  const addMember = useAddChannelMember();

  const [tab, setTab] = useState<InviteTab>("humans");
  const [query, setQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  // Reset transient state when dialog reopens.
  useEffect(() => {
    if (open) {
      setQuery("");
      setTab("humans");
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 pb-2 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("channel.inviteTitle")}</DialogTitle>
          <DialogDescription>{t("channel.inviteDescription")}</DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as InviteTab);
            setQuery("");
          }}
          className="flex flex-col gap-3"
        >
          <TabsList className="h-8 gap-1 self-start">
            <TabsTrigger value="humans" className="cursor-pointer">
              {t("channel.inviteHumansTab")}
            </TabsTrigger>
            <TabsTrigger value="agents" className="cursor-pointer">
              {t("channel.inviteAgentsTab")}
            </TabsTrigger>
          </TabsList>

          <InputGroup className="bg-background h-9">
            <InputGroupAddon>
              <Search className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === "humans" ? t("channel.searchUsers") : t("channel.searchAgents")}
              className="h-9 text-sm"
            />
          </InputGroup>

          <TabsContent value="humans" className="m-0">
            <HumansList
              channelId={channelId}
              existingMembers={existingMembers}
              query={query}
              pendingId={pendingId}
              setPendingId={setPendingId}
              addMember={addMember}
            />
          </TabsContent>
          <TabsContent value="agents" className="m-0">
            <AgentsList
              channelId={channelId}
              existingMembers={existingMembers}
              query={query}
              pendingId={pendingId}
              setPendingId={setPendingId}
              addMember={addMember}
            />
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("channel.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ListProps {
  channelId: string;
  existingMembers: ChannelMember[];
  query: string;
  pendingId: string | null;
  setPendingId: (id: string | null) => void;
  addMember: ReturnType<typeof useAddChannelMember>;
}

function HumansList({ channelId, existingMembers, query, pendingId, setPendingId, addMember }: ListProps) {
  const { t } = useTranslation("chat");
  const { data: results = [], isLoading } = useUserSearch(query);

  const existingUserIds = useMemo(
    () => new Set(existingMembers.filter((m) => m.type === "user").map((m) => m.id)),
    [existingMembers],
  );

  const candidates = useMemo(() => results.filter((u) => !existingUserIds.has(u.id)), [results, existingUserIds]);

  const trimmedQuery = query.trim();
  const tooShort = trimmedQuery.length > 0 && trimmedQuery.length < 2;

  const handleInvite = async (userId: string) => {
    setPendingId(userId);
    try {
      await addMember.mutateAsync({ channelId, data: { userId } });
    } finally {
      setPendingId(null);
    }
  };

  const emptyMessage =
    trimmedQuery.length === 0 || tooShort || isLoading
      ? t("channel.searchUsersHint")
      : candidates.length === 0
        ? results.length > 0
          ? t("channel.noAvailableUsers")
          : t("channel.noMatchingUsers")
        : null;

  return (
    <div className="h-72 overflow-y-auto">
      {emptyMessage ? (
        <EmptyState message={emptyMessage} />
      ) : (
        <ul className="flex flex-col gap-1">
          {candidates.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => handleInvite(u.id)}
                disabled={pendingId !== null}
                className={cn(
                  "hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                  pendingId === u.id && "opacity-60",
                )}
              >
                <AgentAvatar size="sm" name={u.name || u.email} avatar={u.avatar} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-xs font-medium">{u.name || u.email}</span>
                  <span className="text-muted-foreground text-2xs truncate">
                    {u.username ? `@${u.username}` : u.email}
                  </span>
                </div>
                {pendingId === u.id && (
                  <span className="text-muted-foreground text-2xs shrink-0">{t("channel.inviting")}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-muted-foreground text-center text-xs">{message}</p>
    </div>
  );
}

function AgentsList({ channelId, existingMembers, query, pendingId, setPendingId, addMember }: ListProps) {
  const { t } = useTranslation("chat");
  const { data: agents = [] } = useAgentList();

  const existingAgentIds = useMemo(
    () => new Set(existingMembers.filter((m) => m.type === "agent").map((m) => m.id)),
    [existingMembers],
  );

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return agents
      .filter((a) => a.isActive && !existingAgentIds.has(a.id))
      .filter((a) => {
        if (!q) return true;
        return a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q);
      });
  }, [agents, existingAgentIds, query]);

  const handleInvite = async (agentId: string) => {
    setPendingId(agentId);
    try {
      await addMember.mutateAsync({ channelId, data: { agentId } });
    } finally {
      setPendingId(null);
    }
  };

  return (
    <div className="h-72 overflow-y-auto">
      {candidates.length === 0 ? (
        <EmptyState message={t("channel.noAvailableAgents")} />
      ) : (
        <ul className="flex flex-col gap-1">
          {candidates.map((agent) => (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => handleInvite(agent.id)}
                disabled={pendingId !== null}
                className={cn(
                  "hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                  pendingId === agent.id && "opacity-60",
                )}
              >
                <AgentAvatar size="sm" name={agent.name} avatar={agent.avatar} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-xs font-medium">{agent.name}</span>
                  <span className="text-muted-foreground text-2xs truncate">@{agent.slug}</span>
                </div>
                {pendingId === agent.id && (
                  <span className="text-muted-foreground text-2xs shrink-0">{t("channel.inviting")}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
