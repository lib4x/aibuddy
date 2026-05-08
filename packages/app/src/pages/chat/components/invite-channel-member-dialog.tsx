import { useMemo, useState } from "react";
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
import { useAgentList } from "@/hooks/queries/use-agent";
import { useAddChannelMember } from "@/hooks/queries/use-chat";

interface InviteChannelMemberDialogProps {
  channelId: string;
  existingMembers: ChannelMember[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function InviteChannelMemberDialog({
  channelId,
  existingMembers,
  open,
  onOpenChange,
}: InviteChannelMemberDialogProps) {
  const { t } = useTranslation("chat");
  const { data: agents = [] } = useAgentList();
  const addMember = useAddChannelMember();

  const [query, setQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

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
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("channel.inviteTitle")}</DialogTitle>
          <DialogDescription>{t("channel.inviteDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-2">
          <InputGroup className="bg-background h-9">
            <InputGroupAddon>
              <Search className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("channel.searchAgents")}
              className="h-9 text-sm"
            />
          </InputGroup>

          <div className="max-h-72 overflow-y-auto">
            {candidates.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-xs">{t("channel.noAvailableAgents")}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {candidates.map((agent) => (
                  <li key={agent.id}>
                    <button
                      type="button"
                      onClick={() => handleInvite(agent.id)}
                      disabled={pendingId !== null}
                      className={cn(
                        "hover:bg-muted flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                        pendingId === agent.id && "opacity-60",
                      )}
                    >
                      <AgentAvatar size="sm" name={agent.name} avatar={agent.avatar} />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-xs font-medium">{agent.name}</span>
                        <span className="text-muted-foreground truncate text-[11px]">@{agent.slug}</span>
                      </div>
                      {pendingId === agent.id && (
                        <span className="text-muted-foreground text-[11px]">{t("channel.inviting")}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("channel.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
