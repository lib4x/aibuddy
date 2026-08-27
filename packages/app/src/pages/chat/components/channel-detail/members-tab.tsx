import { useMemo, useState } from "react";
import { Check, Plus, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AGENT_CATEGORIES } from "@aibuddy/common";
import type { Agent, ChannelMember, UserSearchResult } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useAddChannelMember } from "@/hooks/queries/use-chat";
import { useUserSearch } from "@/hooks/queries/use-user";

interface MembersTabProps {
  channelId: string;
  members: ChannelMember[];
  isAdmin: boolean;
  currentUserId?: string;
  onRemove: (member: ChannelMember) => void;
  isRemoving: boolean;
}

// Default recommended agents shown before the user searches — the picker never
// renders the whole catalogue at once (it scales to 20-100 experts), so the
// default view is a curated shortlist and the long tail lives behind search.
const AGENT_GALLERY_CAP = 8;

/**
 * Channel roster + member selection (A+ scalable picker). Agents are the star and
 * an enumerable-but-growing set, so they render as a toggle GALLERY: in-team ones
 * show selected (tap to remove), a recommended shortlist fills the rest (tap to add),
 * and a search box filters the full expert catalogue — so it stays usable at 100
 * experts without ever painting them all. People aren't enumerable, so they keep a
 * dedicated search below. Non-admins see a read-only roster.
 *
 * (Category-chip browsing is the next layer — it needs an `agent.category` field
 * that doesn't exist yet; search + recommended cover discovery until then.)
 */
export function MembersTab({ channelId, members, isAdmin, currentUserId, onRemove, isRemoving }: MembersTabProps) {
  const { t } = useTranslation("chat");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null); // null = all
  const [peopleQuery, setPeopleQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const addMember = useAddChannelMember();
  const { data: allAgents = [] } = useAgentList();

  const q = query.trim().toLowerCase();
  const agentMembers = useMemo(() => members.filter((m) => m.type === "agent"), [members]);
  const humanMembers = useMemo(() => members.filter((m) => m.type === "user"), [members]);
  const inTeamAgentIds = useMemo(() => new Set(agentMembers.map((m) => m.id)), [agentMembers]);
  const activeAgents = useMemo(() => allAgents.filter((a) => a.isActive), [allAgents]);

  // Category chips reflect only the categories that actually exist among active
  // agents, in canonical order. Shown once there are ≥2 to browse by.
  const presentCategories = useMemo(() => {
    const set = new Set(activeAgents.map((a) => a.category ?? "general"));
    return AGENT_CATEGORIES.filter((c) => set.has(c));
  }, [activeAgents]);
  const showCategoryChips = !q && presentCategories.length >= 2;

  // Gallery contents: searching → the whole active catalogue filtered by query
  // (category ignored). A category is chosen → all of that category. Idle → in-team
  // first, then recommended fill up to the cap.
  const galleryAgents = useMemo(() => {
    if (q) return activeAgents.filter((a) => a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q));
    const pool = category ? activeAgents.filter((a) => (a.category ?? "general") === category) : activeAgents;
    const inTeam = pool.filter((a) => inTeamAgentIds.has(a.id));
    const rest = pool.filter((a) => !inTeamAgentIds.has(a.id));
    const merged = [...inTeam, ...rest];
    return category ? merged : merged.slice(0, Math.max(AGENT_GALLERY_CAP, inTeam.length));
  }, [activeAgents, inTeamAgentIds, q, category]);

  const showMoreHint = !q && !category && activeAgents.length > galleryAgents.length;

  const existingUserIds = useMemo(() => new Set(humanMembers.map((m) => m.id)), [humanMembers]);
  const { data: userResults = [] } = useUserSearch(peopleQuery);
  const peopleCandidates = useMemo(
    () => (peopleQuery.trim().length < 2 ? [] : userResults.filter((u) => !existingUserIds.has(u.id))),
    [userResults, existingUserIds, peopleQuery],
  );

  const add = async (target: { agentId: string } | { userId: string }, id: string) => {
    setPendingId(id);
    try {
      await addMember.mutateAsync({ channelId, data: target });
    } finally {
      setPendingId(null);
    }
  };

  const toggleAgent = (agent: Agent) => {
    if (inTeamAgentIds.has(agent.id)) {
      const m = agentMembers.find((mm) => mm.id === agent.id);
      if (m && m.id !== currentUserId) onRemove(m);
    } else {
      void add({ agentId: agent.id }, agent.id);
    }
  };

  // ── Non-admins: read-only roster, no add/remove ──────────────────────────
  if (!isAdmin) {
    return (
      <div className="flex flex-col gap-4">
        {members.length === 0 && (
          <p className="text-muted-foreground py-8 text-center text-xs">{t("channel.membersTab.empty")}</p>
        )}
        {agentMembers.length > 0 && (
          <RosterSection label={t("channel.membersTab.sectionAgents")} count={agentMembers.length}>
            {agentMembers.map((m) => (
              <PersonRow key={`a-${m.id}`} member={m} />
            ))}
          </RosterSection>
        )}
        {humanMembers.length > 0 && (
          <RosterSection label={t("channel.membersTab.sectionPeople")} count={humanMembers.length}>
            {humanMembers.map((m) => (
              <PersonRow
                key={`u-${m.id}`}
                member={m}
                roleLabel={m.role !== "member" ? t(`channel.roles.${m.role}`) : undefined}
              />
            ))}
          </RosterSection>
        )}
      </div>
    );
  }

  // ── Admins: the A+ scalable picker ───────────────────────────────────────
  return (
    <div className="flex flex-col gap-4">
      {/* Live team preview */}
      <div className="border-border flex items-center justify-between border-b pb-3">
        <span className="text-sm font-semibold">
          {t("channel.membersTab.teamLabel")}
          <span className="text-muted-foreground ml-1.5 text-xs tabular-nums">{members.length}</span>
        </span>
        <div className="flex -space-x-2">
          {members.slice(0, 6).map((m) => (
            <span key={`${m.type}-${m.id}`} className="ring-background rounded-md ring-2">
              <AgentAvatar size="sm" shape="square" name={m.name ?? "?"} avatar={m.avatar} />
            </span>
          ))}
          {members.length > 6 && (
            <span className="bg-muted text-muted-foreground ring-background text-2xs flex size-7 items-center justify-center rounded-md ring-2">
              +{members.length - 6}
            </span>
          )}
        </div>
      </div>

      {/* ── AI experts: search + toggle gallery ── */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <span className="text-2xs text-muted-foreground font-medium tracking-wide uppercase">
            {t("channel.membersTab.agentsLabel")}
          </span>
          <span className="text-muted-foreground/70 text-2xs">{t("channel.membersTab.toggleHint")}</span>
        </div>

        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={t("channel.membersTab.searchAgents", { count: activeAgents.length })}
        />

        {showCategoryChips && (
          <div className="flex flex-wrap gap-1.5">
            <CategoryChip active={category === null} onClick={() => setCategory(null)}>
              {t("agentCategory.all", { ns: "common" })}
            </CategoryChip>
            {presentCategories.map((c) => (
              <CategoryChip key={c} active={category === c} onClick={() => setCategory(c)}>
                {t(`agentCategory.${c}`, { ns: "common" })}
              </CategoryChip>
            ))}
          </div>
        )}

        {galleryAgents.length === 0 ? (
          <p className="text-muted-foreground py-4 text-center text-xs">
            {q ? t("channel.membersTab.pickerEmpty") : t("channel.membersTab.noAgents")}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {galleryAgents.map((a) => (
              <AgentGalleryCard
                key={a.id}
                agent={a}
                selected={inTeamAgentIds.has(a.id)}
                pending={pendingId === a.id}
                disabled={pendingId !== null || isRemoving}
                onToggle={() => toggleAgent(a)}
              />
            ))}
          </div>
        )}

        {showMoreHint && (
          <p className="text-muted-foreground/70 text-2xs text-center">
            {t("channel.membersTab.moreHint", { count: activeAgents.length })}
          </p>
        )}
      </div>

      {/* ── Collaborators (people): search + roster ── */}
      <div className="flex flex-col gap-2.5">
        <span className="text-2xs text-muted-foreground font-medium tracking-wide uppercase">
          {t("channel.membersTab.collaborators")}
        </span>

        {humanMembers.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {humanMembers.map((m) => (
              <PersonRow
                key={`u-${m.id}`}
                member={m}
                roleLabel={m.role !== "member" ? t(`channel.roles.${m.role}`) : undefined}
                canRemove={m.id !== currentUserId}
                isRemoving={isRemoving}
                onRemove={() => onRemove(m)}
                removeTitle={t("channel.remove")}
              />
            ))}
          </ul>
        )}

        <SearchInput value={peopleQuery} onChange={setPeopleQuery} placeholder={t("channel.membersTab.searchPeople")} />

        {peopleCandidates.length > 0 && (
          <ul className="flex flex-col gap-0.5">
            {peopleCandidates.map((u) => (
              <CandidateRow
                key={u.id}
                user={u}
                pending={pendingId === u.id}
                disabled={pendingId !== null}
                pendingLabel={t("channel.membersTab.inviting")}
                onAdd={() => void add({ userId: u.id }, u.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ── Search input ────────────────────────────────────────────────────────────
function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="border-border focus-within:border-foreground/30 flex items-center gap-2 rounded-lg border px-3 transition-colors">
      <Search className="text-muted-foreground size-4 shrink-0" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="placeholder:text-muted-foreground h-9 w-full bg-transparent text-sm outline-none"
      />
    </div>
  );
}

// ── Category filter chip ──────────────────────────────────────────────────────
function CategoryChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/30",
      )}
    >
      {children}
    </button>
  );
}

// ── Agent gallery card (toggle) ───────────────────────────────────────────────
function AgentGalleryCard({
  agent,
  selected,
  pending,
  disabled,
  onToggle,
}: {
  agent: Agent;
  selected: boolean;
  pending: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const sub = agent.description?.trim() || `@${agent.slug}`;
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        "group/g relative flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition",
        selected ? "border-primary ring-primary ring-1" : "border-border hover:border-foreground/30",
        disabled ? "cursor-default" : "cursor-pointer",
        pending && "opacity-60",
      )}
    >
      <AgentAvatar size="sm" shape="square" name={agent.name} avatar={agent.avatar} />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{agent.name}</span>
        <span className="text-muted-foreground text-2xs truncate">{sub}</span>
      </div>
      {selected ? (
        <span className="bg-primary text-primary-foreground ml-auto flex size-[1.125rem] shrink-0 items-center justify-center rounded-full">
          <Check className="size-3" />
        </span>
      ) : (
        <Plus className="text-muted-foreground/40 group-hover/g:text-muted-foreground ml-auto size-4 shrink-0 transition-colors" />
      )}
    </button>
  );
}

// ── People roster row + candidate row ─────────────────────────────────────────
function RosterSection({ label, count, children }: { label: string; count: number; children: React.ReactNode }) {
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

function PersonRow({
  member,
  roleLabel,
  canRemove = false,
  isRemoving = false,
  onRemove,
  removeTitle,
}: {
  member: ChannelMember;
  roleLabel?: string;
  canRemove?: boolean;
  isRemoving?: boolean;
  onRemove?: () => void;
  removeTitle?: string;
}) {
  const description =
    member.type === "agent"
      ? member.description?.trim() || (member.slug ? `@${member.slug}` : "")
      : member.username
        ? `@${member.username}`
        : (member.email ?? "");
  return (
    <li className="hover:bg-muted/60 group flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors">
      <AgentAvatar size="sm" shape="square" name={member.name ?? "?"} avatar={member.avatar} />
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
      {canRemove && onRemove && (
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

function CandidateRow({
  user,
  pending,
  disabled,
  pendingLabel,
  onAdd,
}: {
  user: UserSearchResult;
  pending: boolean;
  disabled: boolean;
  pendingLabel: string;
  onAdd: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onAdd}
        disabled={disabled}
        className="hover:bg-muted/60 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors disabled:cursor-default"
      >
        <AgentAvatar size="sm" shape="square" name={user.name || user.email} avatar={user.avatar} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{user.name || user.email}</span>
          <span className="text-muted-foreground truncate text-xs">
            {user.username ? `@${user.username}` : user.email}
          </span>
        </div>
        {pending ? (
          <span className="text-muted-foreground text-2xs shrink-0">{pendingLabel}</span>
        ) : (
          <Plus className="text-muted-foreground/50 size-4 shrink-0" />
        )}
      </button>
    </li>
  );
}
