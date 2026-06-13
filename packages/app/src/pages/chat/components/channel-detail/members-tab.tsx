import { useMemo } from "react";
import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@zapvol/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";

import { MemberPicker } from "./member-picker";

interface MembersTabProps {
  channelId: string;
  members: ChannelMember[];
  isAdmin: boolean;
  currentUserId?: string;
  onRemove: (member: ChannelMember) => void;
  isRemoving: boolean;
}

/**
 * Channel roster. Adding is a deliberate pick via the `MemberPicker` selection
 * component (admin only) at the top; the roster below just displays current
 * members, grouped into labeled Agents / People sections (avatar shape — square
 * = agent, circle = person — reinforces the distinction). No filter control,
 * no inline candidate surfacing.
 */
export function MembersTab({ channelId, members, isAdmin, currentUserId, onRemove, isRemoving }: MembersTabProps) {
  const { t } = useTranslation("chat");

  const agentMembers = useMemo(() => members.filter((m) => m.type === "agent"), [members]);
  const humanMembers = useMemo(() => members.filter((m) => m.type === "user"), [members]);

  return (
    <div className="flex flex-col gap-3">
      {isAdmin && <MemberPicker channelId={channelId} existingMembers={members} />}

      {members.length === 0 && (
        <p className="text-muted-foreground py-8 text-center text-xs">{t("channel.membersTab.empty")}</p>
      )}

      {agentMembers.length > 0 && (
        <Section label={t("channel.membersTab.sectionAgents")} count={agentMembers.length}>
          {agentMembers.map((m) => (
            <MemberRow
              key={`agent-${m.id}`}
              member={m}
              canRemove={isAdmin && m.id !== currentUserId}
              isRemoving={isRemoving}
              onRemove={() => onRemove(m)}
              removeTitle={t("channel.remove")}
              roleLabel={m.role !== "member" ? t(`channel.roles.${m.role}`) : undefined}
            />
          ))}
        </Section>
      )}

      {humanMembers.length > 0 && (
        <Section label={t("channel.membersTab.sectionPeople")} count={humanMembers.length}>
          {humanMembers.map((m) => (
            <MemberRow
              key={`user-${m.id}`}
              member={m}
              canRemove={isAdmin && m.id !== currentUserId}
              isRemoving={isRemoving}
              onRemove={() => onRemove(m)}
              removeTitle={t("channel.remove")}
              roleLabel={m.role !== "member" ? t(`channel.roles.${m.role}`) : undefined}
            />
          ))}
        </Section>
      )}
    </div>
  );
}

function Section({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <div>
      <p className="text-muted-foreground text-2xs mb-1 px-2 font-medium tracking-wide uppercase">
        {label}
        <span className="text-muted-foreground/70 ml-1 tabular-nums">{count}</span>
      </p>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </div>
  );
}

function MemberRow({
  member,
  canRemove,
  isRemoving,
  onRemove,
  removeTitle,
  roleLabel,
}: {
  member: ChannelMember;
  canRemove: boolean;
  isRemoving: boolean;
  onRemove: () => void;
  removeTitle: string;
  roleLabel?: string;
}) {
  // Single compact line: avatar · name · role · description. Name takes its
  // content width (priority), the muted description fills the rest and truncates
  // first, so names stay readable. Avatar shape distinguishes agent vs person.
  const description =
    member.type === "agent"
      ? member.description?.trim() || (member.slug ? `@${member.slug}` : "")
      : member.username
        ? `@${member.username}`
        : (member.email ?? "");

  return (
    <li className="hover:bg-muted/60 group flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors">
      <AgentAvatar
        size="sm"
        shape={member.type === "user" ? "circle" : "square"}
        name={member.name ?? "?"}
        avatar={member.avatar}
      />
      <span className="min-w-0 truncate text-sm font-medium">{member.name ?? member.username ?? "—"}</span>
      {roleLabel && (
        <Badge
          variant={member.role === "owner" ? "default" : "secondary"}
          className="text-2xs shrink-0 px-1.5 py-0 leading-tight"
        >
          {roleLabel}
        </Badge>
      )}
      {description && <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{description}</span>}
      {canRemove && (
        <button
          type="button"
          onClick={onRemove}
          disabled={isRemoving}
          className="text-muted-foreground hover:text-destructive ml-auto shrink-0 cursor-pointer opacity-0 transition-opacity group-hover:opacity-100"
          title={removeTitle}
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </li>
  );
}
