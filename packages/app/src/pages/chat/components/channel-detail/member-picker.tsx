import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useAddChannelMember } from "@/hooks/queries/use-chat";
import { useUserSearch } from "@/hooks/queries/use-user";

interface MemberPickerProps {
  channelId: string;
  existingMembers: ChannelMember[];
}

/**
 * Member selection component — a popover combobox for adding agents/people to a
 * channel. Replaces the old inline "candidates bleed into the roster" approach:
 * the roster stays clean, and adding is a deliberate pick from a searchable,
 * grouped list. Stays open after a pick for multi-add; the just-added member
 * drops out of the list as `existingMembers` updates.
 *
 * cmdk filtering is disabled (`shouldFilter={false}`) — agents are matched
 * client-side from the full list, people come from the async user search
 * (≥2 chars, since they can't be enumerated).
 */
export function MemberPicker({ channelId, existingMembers }: MemberPickerProps) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const addMember = useAddChannelMember();

  const q = query.trim().toLowerCase();

  const existingAgentIds = useMemo(
    () => new Set(existingMembers.filter((m) => m.type === "agent").map((m) => m.id)),
    [existingMembers],
  );
  const existingUserIds = useMemo(
    () => new Set(existingMembers.filter((m) => m.type === "user").map((m) => m.id)),
    [existingMembers],
  );

  const { data: allAgents = [] } = useAgentList();
  const agentCandidates = useMemo(
    () =>
      allAgents
        .filter((a) => a.isActive && !existingAgentIds.has(a.id))
        .filter((a) => !q || a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q)),
    [allAgents, existingAgentIds, q],
  );

  const { data: userResults = [] } = useUserSearch(query);
  const humanCandidates = useMemo(
    () => (query.trim().length < 2 ? [] : userResults.filter((u) => !existingUserIds.has(u.id))),
    [userResults, existingUserIds, query],
  );

  const add = async (target: { agentId: string } | { userId: string }, id: string) => {
    setPendingId(id);
    try {
      await addMember.mutateAsync({ channelId, data: target });
    } finally {
      setPendingId(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="text-muted-foreground h-9 w-full justify-start gap-2 font-normal"
        >
          <Plus className="size-4" />
          {t("channel.membersTab.addMember")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={t("channel.membersTab.pickerPlaceholder")}
          />
          <CommandList>
            <CommandEmpty>
              {q.length > 0 ? t("channel.membersTab.pickerEmpty") : t("channel.membersTab.pickerHint")}
            </CommandEmpty>

            {agentCandidates.length > 0 && (
              <CommandGroup heading={t("channel.membersTab.sectionAgents")}>
                {agentCandidates.map((a) => (
                  <CommandItem
                    key={a.id}
                    value={`agent-${a.id}`}
                    disabled={pendingId !== null}
                    onSelect={() => void add({ agentId: a.id }, a.id)}
                  >
                    <CandidateContent
                      name={a.name}
                      sub={`@${a.slug}`}
                      avatar={a.avatar}
                      shape="square"
                      pending={pendingId === a.id}
                      pendingLabel={t("channel.inviting")}
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {humanCandidates.length > 0 && (
              <CommandGroup heading={t("channel.membersTab.sectionPeople")}>
                {humanCandidates.map((u) => (
                  <CommandItem
                    key={u.id}
                    value={`user-${u.id}`}
                    disabled={pendingId !== null}
                    onSelect={() => void add({ userId: u.id }, u.id)}
                  >
                    <CandidateContent
                      name={u.name || u.email}
                      sub={u.username ? `@${u.username}` : u.email}
                      avatar={u.avatar}
                      shape="circle"
                      pending={pendingId === u.id}
                      pendingLabel={t("channel.inviting")}
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function CandidateContent({
  name,
  sub,
  avatar,
  shape,
  pending,
  pendingLabel,
}: {
  name: string | null;
  sub: string;
  avatar: string | null;
  shape: "square" | "circle";
  pending: boolean;
  pendingLabel: string;
}) {
  return (
    <>
      <AgentAvatar size="sm" shape={shape} name={name ?? "?"} avatar={avatar} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{name ?? "—"}</span>
        <span className="text-muted-foreground truncate text-xs">{sub}</span>
      </div>
      {pending && <span className="text-muted-foreground text-2xs shrink-0">{pendingLabel}</span>}
    </>
  );
}
