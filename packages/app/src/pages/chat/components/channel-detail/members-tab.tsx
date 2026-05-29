import { useMemo, useState } from "react";
import { Search, Trash2, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { SegmentedControl } from "@/components/ui/segmented-control";

type FilterValue = "all" | "humans" | "agents";

interface MembersTabProps {
  members: ChannelMember[];
  isAdmin: boolean;
  currentUserId?: string;
  onAddPeople: () => void;
  onRemove: (member: ChannelMember) => void;
  isRemoving: boolean;
}

export function MembersTab({ members, isAdmin, currentUserId, onAddPeople, onRemove, isRemoving }: MembersTabProps) {
  const { t } = useTranslation("chat");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterValue>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (filter === "humans" && m.type !== "user") return false;
      if (filter === "agents" && m.type !== "agent") return false;
      if (!q) return true;
      const haystack = [m.name, m.username, m.slug, m.email].filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [members, query, filter]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <InputGroup className="bg-background h-9 flex-1">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("channel.membersTab.searchPlaceholder")}
            className="h-9 text-sm"
          />
        </InputGroup>
        <SegmentedControl
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t("channel.membersTab.filterAll") },
            { value: "humans", label: t("channel.membersTab.filterHumans") },
            { value: "agents", label: t("channel.membersTab.filterAgents") },
          ]}
        />
      </div>

      <ul className="flex flex-col gap-0.5">
        {isAdmin && (
          <li>
            <button
              type="button"
              onClick={onAddPeople}
              className="hover:bg-muted/60 flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-left transition-colors"
            >
              <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-md">
                <UserPlus className="size-5" />
              </div>
              <span className="text-foreground text-sm font-semibold">{t("channel.membersTab.addPeople")}</span>
            </button>
          </li>
        )}

        {filtered.length === 0 && (
          <li className="text-muted-foreground py-8 text-center text-xs">{t("channel.membersTab.empty")}</li>
        )}

        {filtered.map((member) => (
          <li
            key={`${member.type}-${member.id}`}
            className="hover:bg-muted/60 group flex min-w-0 items-center gap-3 rounded-md px-2 py-2 transition-colors"
          >
            <AgentAvatar size="lg" name={member.name ?? "?"} avatar={member.avatar} />
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-sm font-semibold">{member.name ?? member.username ?? "—"}</span>
                {member.role !== "member" && (
                  <Badge
                    variant={member.role === "owner" ? "default" : "secondary"}
                    className="text-2xs shrink-0 px-1.5 py-0 leading-tight"
                  >
                    {t(`channel.roles.${member.role}`)}
                  </Badge>
                )}
              </div>
              <span className="text-muted-foreground truncate text-xs">
                {member.type === "agent"
                  ? member.description?.trim() || (member.slug ? `@${member.slug}` : "—")
                  : member.username
                    ? `@${member.username}`
                    : member.email}
              </span>
            </div>
            {isAdmin && member.id !== currentUserId && (
              <button
                type="button"
                onClick={() => onRemove(member)}
                disabled={isRemoving}
                className="text-muted-foreground hover:text-destructive shrink-0 cursor-pointer opacity-0 transition-opacity group-hover:opacity-100"
                title={t("channel.remove")}
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
