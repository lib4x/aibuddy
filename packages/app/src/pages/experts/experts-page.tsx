import { useMemo, useState } from "react";
import { Lightbulb, MessageSquareText, Plus, Search, Send, Shield, SquarePen, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  AGENT_CATEGORIES,
  CHANNEL_SLUG_MAX_LENGTH,
  type Agent,
  type AgentTeam,
  type AgentTeamDetail,
  type FeaturedScenario,
} from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useRouter } from "@/context/router-context";
import { useAgent, useAgentList } from "@/hooks/queries/use-agent";
import { useAgentTeam, useAgentTeamList } from "@/hooks/queries/use-agent-team";
import { useAddChannelMember, useCreateChannel } from "@/hooks/queries/use-chat";
import { useFeaturedScenarioList } from "@/hooks/queries/use-featured-scenario";
import { useIsAdmin, useSession } from "@/hooks/use-auth";
import { usePendingComposeStore } from "@/stores/pending-compose-store";

/**
 * "Meet your AI experts" — a user-facing catalogue of the workspace's AI experts.
 *
 * The catalogue speaks the user's language, not the system's: an expert is presented
 * by WHAT it solves and HOW to use it (value description + highlight tags + example
 * prompts), never by its internal makeup (tools / skills / MCP / model — those stay in
 * the admin editor). A `专家 / 专家团` tab pair sits above the grid; 专家团 (curated
 * teams) is a follow-up milestone and shows a coming-soon state for now.
 */

type SortKey = "overall" | "hot" | "new";
type Tab = "experts" | "teams";

export function ExpertsPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  // Any authenticated user may create an expert now (personal → owned by them;
  // admins create shared system experts). So the entry is unconditional.
  const { data: me } = useSession();
  const [tab, setTab] = useState<Tab>("experts");
  const [sort, setSort] = useState<SortKey>("overall");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [teamDetailId, setTeamDetailId] = useState<string | null>(null);
  const summon = useSummonExpert();
  const summonTeam = useSummonTeam();

  const { data: agents = [] } = useAgentList();
  const { data: teams = [] } = useAgentTeamList();
  const { data: scenarios = [] } = useFeaturedScenarioList();
  const q = query.trim().toLowerCase();

  // Featured-scenario items reference agents / teams by slug; resolve them
  // client-side against the catalogues already loaded above.
  const agentBySlug = useMemo(() => new Map(agents.map((a) => [a.slug, a])), [agents]);
  const teamBySlug = useMemo(() => new Map(teams.map((tm) => [tm.slug, tm])), [teams]);

  const presentCategories = useMemo(() => {
    const set = new Set(agents.map((a) => a.category ?? "general"));
    return AGENT_CATEGORIES.filter((c) => set.has(c));
  }, [agents]);

  const filtered = useMemo(() => {
    const matched = agents.filter((a) => {
      if (category && (a.category ?? "general") !== category) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        (a.persona ?? "").toLowerCase().includes(q) ||
        (a.description ?? "").toLowerCase().includes(q)
      );
    });
    // `overall` keeps the server order (name asc). The other axes re-sort a copy.
    if (sort === "hot") return [...matched].sort((a, b) => b.teamCount - a.teamCount);
    if (sort === "new") return [...matched].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return matched;
  }, [agents, category, q, sort]);

  const filteredTeams = useMemo(
    () =>
      teams.filter((tm) => {
        if (category && (tm.category ?? "general") !== category) return false;
        if (!q) return true;
        return tm.name.toLowerCase().includes(q) || (tm.description ?? "").toLowerCase().includes(q);
      }),
    [teams, category, q],
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<span className="text-sm font-medium">{t("experts.title")}</span>}
        right={
          <Button
            size="sm"
            onClick={() => navigate(tab === "teams" ? "/teams/experts/team/new" : "/teams/experts/new")}
          >
            <Plus className="size-4" />
            {tab === "teams" ? t("experts.newTeam") : t("experts.new")}
          </Button>
        }
      />

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="flex w-full flex-col gap-5">
          {scenarios.length > 0 && (
            <FeaturedRow
              scenarios={scenarios}
              agentBySlug={agentBySlug}
              teamBySlug={teamBySlug}
              onOpenAgent={(id) => setDetailId(id)}
              onOpenTeam={(id) => setTeamDetailId(id)}
            />
          )}

          {/* Tab pair (专家 / 专家团) left, sort right — the catalogue's primary axis. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-4">
              <TabButton active={tab === "experts"} onClick={() => setTab("experts")}>
                {t("experts.tabExperts")}
              </TabButton>
              <TabButton active={tab === "teams"} onClick={() => setTab("teams")}>
                {t("experts.tabTeams")}
              </TabButton>
            </div>
            {tab === "experts" && (
              <div className="bg-muted/60 flex items-center gap-0.5 rounded-lg p-0.5">
                {(["overall", "hot", "new"] as const).map((key) => (
                  <SortButton key={key} active={sort === key} onClick={() => setSort(key)}>
                    {t(`experts.sort.${key}`)}
                  </SortButton>
                ))}
              </div>
            )}
          </div>

          {/* Toolbar: neutral category chips + search — shared by both tabs. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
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
            <div className="border-border focus-within:border-foreground/30 flex min-w-56 items-center gap-2 rounded-lg border px-3 transition-colors">
              <Search className="text-muted-foreground size-4 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("experts.search")}
                className="placeholder:text-muted-foreground h-9 w-full bg-transparent text-sm outline-none"
              />
            </div>
          </div>

          {tab === "experts" ? (
            filtered.length === 0 ? (
              <p className="text-muted-foreground py-16 text-center text-sm">{t("experts.empty")}</p>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filtered.map((a) => (
                  <ExpertCard
                    key={a.id}
                    agent={a}
                    categoryLabel={t(`agentCategory.${a.category ?? "general"}`, { ns: "common" })}
                    isMine={Boolean(me?.id) && a.ownerId === me?.id}
                    onOpen={() => setDetailId(a.id)}
                  />
                ))}
              </div>
            )
          ) : teams.length === 0 ? (
            <div className="border-border/70 text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-20 text-center">
              <Users className="size-6 opacity-60" />
              <p className="text-sm">{t("experts.teamsComingSoon")}</p>
            </div>
          ) : filteredTeams.length === 0 ? (
            <p className="text-muted-foreground py-16 text-center text-sm">{t("experts.empty")}</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredTeams.map((tm) => (
                <TeamCard key={tm.id} team={tm} onOpen={() => setTeamDetailId(tm.id)} />
              ))}
            </div>
          )}
        </div>
      </div>

      <ExpertDetailDialog agentId={detailId} onOpenChange={(open) => !open && setDetailId(null)} onSummon={summon} />
      <TeamDetailDialog
        teamId={teamDetailId}
        onOpenChange={(open) => !open && setTeamDetailId(null)}
        onSummon={summonTeam}
      />
    </div>
  );
}

/**
 * Summon = spin up a one-expert team and land in it with the composer primed.
 *
 * Eager-create (v1): create a channel whose sole specialist is this expert, then
 * navigate into it with the composer pre-seeded as `@expertSlug <prompt>` — NOT
 * sent, so the user reviews/edits then presses send. The seed reuses AgentInput's
 * existing `inputText` channel (task-ui-store), so nothing in the chat composer
 * needs to change. A single-expert team is extensible later via "add member".
 */
function useSummonExpert() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const createChannel = useCreateChannel();
  const addMember = useAddChannelMember();
  const setPendingCompose = usePendingComposeStore((s) => s.setPendingCompose);

  return async (agent: Agent, prompt?: string) => {
    if (createChannel.isPending || addMember.isPending) return;
    try {
      const suffix = Math.random().toString(36).slice(2, 6);
      const slug = `${agent.slug}-${suffix}`.slice(0, CHANNEL_SLUG_MAX_LENGTH);
      const channelId = await createChannel.mutateAsync({ slug, name: agent.name });
      await addMember.mutateAsync({ channelId, data: { agentId: agent.id } });
      // Prime THIS channel's composer with a real @mention chip + optional
      // starter. Keyed by channelId → consumed once the new channel's
      // MessageInput mounts, immune to navigation/load timing. Not sent.
      setPendingCompose({
        conversationId: channelId,
        text: prompt ?? "",
        mention: { id: agent.slug, label: agent.name, avatar: agent.avatar },
      });
      navigate(`/teams/${channelId}`);
    } catch {
      toast.error(t("experts.summonFailed"));
    }
  };
}

/**
 * Summon a team = spin up a MULTI-expert channel from the template and land in it.
 * Eager-create: new channel named after the team, each resolved member agent added
 * (unresolved slots skipped). An optional starter seeds the composer (no @mention —
 * the team's lead coordinates un-addressed messages).
 */
function useSummonTeam() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const createChannel = useCreateChannel();
  const addMember = useAddChannelMember();
  const setPendingCompose = usePendingComposeStore((s) => s.setPendingCompose);

  return async (team: AgentTeamDetail, prompt?: string) => {
    if (createChannel.isPending || addMember.isPending) return;
    try {
      const suffix = Math.random().toString(36).slice(2, 6);
      const slug = `${team.slug}-${suffix}`.slice(0, CHANNEL_SLUG_MAX_LENGTH);
      const channelId = await createChannel.mutateAsync({ slug, name: team.name });
      const memberIds = team.members.map((m) => m.agent?.id).filter((id): id is string => Boolean(id));
      await Promise.all(memberIds.map((id) => addMember.mutateAsync({ channelId, data: { agentId: id } })));
      if (prompt) setPendingCompose({ conversationId: channelId, text: `${prompt} ` });
      navigate(`/teams/${channelId}`);
    } catch {
      toast.error(t("experts.summonFailed"));
    }
  };
}

// ── Team catalogue card ───────────────────────────────────────────────────────
function TeamCard({ team, onOpen }: { team: AgentTeam; onOpen: () => void }) {
  const { t } = useTranslation("chat");
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}
      className="group surface-elevated bg-card flex h-full cursor-pointer flex-col rounded-xl p-4 transition-transform hover:-translate-y-0.5"
    >
      <div className="flex items-start gap-3">
        <AgentAvatar size="lg" name={team.name} avatar={team.avatar} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-foreground truncate text-sm font-semibold">{team.name}</span>
          <span className="text-muted-foreground text-xs">{t("experts.teamMembers", { count: team.memberCount })}</span>
        </div>
      </div>

      <p className="text-muted-foreground mt-3 line-clamp-2 min-h-8 text-xs leading-snug">{team.description ?? ""}</p>

      <div className="mt-auto flex min-h-6 flex-wrap items-end gap-1.5 pt-3">
        {team.highlights.map((h) => (
          <HighlightTag key={h}>{h}</HighlightTag>
        ))}
      </div>
    </div>
  );
}

// ── Team detail dialog — value-first showcase (图5) ────────────────────────────
function TeamDetailDialog({
  teamId,
  onOpenChange,
  onSummon,
}: {
  teamId: string | null;
  onOpenChange: (open: boolean) => void;
  onSummon: (t: AgentTeamDetail, prompt?: string) => void;
}) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const isAdmin = useIsAdmin();
  const { data: me } = useSession();
  const { data: team } = useAgentTeam(teamId ?? "");
  const canEdit = isAdmin || (Boolean(team?.ownerId) && team?.ownerId === me?.id);

  return (
    <Dialog open={!!teamId} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        {team && (
          <div className="flex flex-col gap-5 p-6">
            {/* Identity — big avatar left; team name then the summon CTA stacked right */}
            <div className="flex items-center gap-4 sm:gap-5">
              <AgentAvatar size="xl" name={team.name} avatar={team.avatar} />
              <div className="flex min-w-0 flex-col items-start gap-3">
                <DialogTitle className="min-w-0 truncate pr-8 text-2xl font-bold">{team.name}</DialogTitle>
                <Button onClick={() => onSummon(team)}>
                  <Send className="size-4" />
                  {t("experts.summonTeam")}
                </Button>
              </div>
            </div>

            {team.description && <p className="text-foreground/80 text-sm leading-relaxed">{team.description}</p>}

            {team.highlights.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {team.highlights.map((h) => (
                  <HighlightTag key={h} lg>
                    {h}
                  </HighlightTag>
                ))}
              </div>
            )}

            {/* 团队帮你做 */}
            {team.examplePrompts.length > 0 && (
              <div className="flex flex-col gap-2.5">
                <div className="text-foreground flex items-center gap-1.5 text-sm font-semibold">
                  <Lightbulb className="text-muted-foreground size-4" />
                  {t("experts.teamHelpDo")}
                </div>
                <div className="flex flex-col gap-2">
                  {team.examplePrompts.map((s, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onSummon(team, s)}
                      className="bg-muted/60 hover:bg-muted text-foreground/80 flex items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left text-sm transition-colors"
                    >
                      <span className="min-w-0">{`“${s}”`}</span>
                      <MessageSquareText className="text-muted-foreground/60 size-4 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 团队成员 */}
            {team.members.length > 0 && (
              <div className="flex flex-col gap-3">
                <div className="text-foreground flex items-center gap-1.5 text-sm font-semibold">
                  <Users className="text-muted-foreground size-4" />
                  {t("experts.teamMembersTitle")}
                </div>
                <div className="grid grid-cols-1 gap-x-5 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {team.members.map((m) => {
                    // Top line = the in-team role (分发策略师…); bottom = the underlying
                    // expert's persona nickname (安拓…), the person behind the role.
                    const role = m.roleLabel ?? m.agent?.name ?? m.agentSlug;
                    const person = m.agent?.persona ?? m.agent?.name ?? m.agentSlug;
                    return (
                      <div key={m.agentSlug} className="flex items-center gap-2.5">
                        <AgentAvatar size="default" name={role} avatar={m.agent?.avatar} />
                        <div className="flex min-w-0 flex-col">
                          <span className="text-foreground flex items-center gap-1.5 truncate text-sm font-medium">
                            <span className="truncate">{role}</span>
                            {m.isLead && (
                              <span className="border-border bg-muted text-muted-foreground text-2xs inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-px">
                                <Shield className="size-2.5" />
                                {t("experts.lead")}
                              </span>
                            )}
                          </span>
                          {person !== role && <span className="text-muted-foreground truncate text-xs">{person}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {canEdit && (
              <div className="border-border -mx-6 mt-1 -mb-6 flex border-t px-6 py-4">
                <Button variant="outline" size="sm" onClick={() => navigate(`/teams/experts/team/${team.id}/edit`)}>
                  <SquarePen className="size-4" />
                  {t("experts.edit")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Featured scenarios (图1 top row) — themed entry cards ──────────────────────
function FeaturedRow({
  scenarios,
  agentBySlug,
  teamBySlug,
  onOpenAgent,
  onOpenTeam,
}: {
  scenarios: FeaturedScenario[];
  agentBySlug: Map<string, Agent>;
  teamBySlug: Map<string, AgentTeam>;
  onOpenAgent: (id: string) => void;
  onOpenTeam: (id: string) => void;
}) {
  const { t } = useTranslation("chat");
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-foreground text-sm font-semibold">{t("experts.featured")}</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
        {scenarios.map((s) => (
          <div key={s.id} className="border-border bg-card flex h-full flex-col overflow-hidden rounded-xl border">
            <div
              className="from-primary/20 to-primary/5 relative flex h-20 items-end bg-gradient-to-br bg-cover bg-center"
              style={s.coverImage ? { backgroundImage: `url(${s.coverImage})` } : undefined}
            >
              <span className="text-foreground bg-card/70 m-2 rounded-md px-2 py-0.5 text-sm font-semibold backdrop-blur-sm">
                {s.title}
              </span>
            </div>
            <div className="flex flex-1 flex-col gap-0.5 p-2">
              {s.items.map((it, i) => {
                const resolved = it.kind === "agent" ? agentBySlug.get(it.slug) : teamBySlug.get(it.slug);
                if (!resolved) return null;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => (it.kind === "agent" ? onOpenAgent(resolved.id) : onOpenTeam(resolved.id))}
                    className="hover:bg-muted/60 flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors"
                  >
                    <AgentAvatar size="sm" name={resolved.name} avatar={resolved.avatar} />
                    <span className="text-foreground truncate text-xs font-medium">{resolved.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ── Tab button (专家 / 专家团) ─────────────────────────────────────────────────
function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "cursor-pointer text-lg font-semibold tracking-tight transition-colors",
        active ? "text-foreground" : "text-muted-foreground/60 hover:text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}

// ── Sort button (综合 / 最热 / 最新) ───────────────────────────────────────────
function SortButton({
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
        "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

// ── Category chip (neutral / mono) ────────────────────────────────────────────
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
        "cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border text-muted-foreground hover:text-foreground hover:border-foreground/30",
      )}
    >
      {children}
    </button>
  );
}

// ── Highlight tag — a curated value chip (职位搜索 / 简历定制 …) ─────────────────
// `lg` = the roomier detail-dialog pill; default = the compact card chip.
function HighlightTag({ children, lg }: { children: React.ReactNode; lg?: boolean }) {
  return (
    <span
      className={cn(
        "text-muted-foreground rounded-full",
        lg ? "bg-muted px-3 py-1.5 text-sm" : "bg-muted/50 px-2.5 py-0.5 text-xs",
      )}
    >
      {children}
    </span>
  );
}

// ── Catalogue card — value-first (name + persona + value + highlights) ─────────
function ExpertCard({
  agent,
  categoryLabel,
  isMine,
  onOpen,
}: {
  agent: Agent;
  categoryLabel: string;
  isMine?: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation("chat");
  // Line two is the persona nickname; when absent, the category keeps the rhythm.
  const subtitle = agent.persona ?? categoryLabel;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}
      className="group surface-elevated bg-card flex h-full cursor-pointer flex-col rounded-xl p-4 transition-transform hover:-translate-y-0.5"
    >
      {/* Identity + adoption signal */}
      <div className="flex items-start gap-3">
        <AgentAvatar size="lg" name={agent.name} avatar={agent.avatar} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-foreground truncate text-sm font-semibold">{agent.name}</span>
          <span className="text-muted-foreground flex items-center gap-1.5 truncate text-xs">
            {subtitle}
            {isMine && (
              <span className="border-primary/30 bg-primary/5 text-primary text-2xs shrink-0 rounded-full border px-1.5 py-px">
                {t("experts.personal")}
              </span>
            )}
          </span>
        </div>
        {agent.teamCount > 0 && (
          <span className="border-border bg-muted/50 text-muted-foreground text-2xs inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5">
            <Users className="size-3" />
            {t("experts.teamsInUse", { count: agent.teamCount })}
          </span>
        )}
      </div>

      {/* Description — always reserves 2 lines so every card is the same height,
          even when short or absent. */}
      <p className="text-muted-foreground mt-3 line-clamp-2 min-h-8 text-xs leading-snug">{agent.description ?? ""}</p>

      {/* Highlights — the row is always rendered (min-height reserved) so cards
          with no tags keep the same footprint and everything lines up. */}
      <div className="mt-auto flex min-h-6 flex-wrap items-end gap-1.5 pt-3">
        {agent.highlights.map((h) => (
          <HighlightTag key={h}>{h}</HighlightTag>
        ))}
      </div>
    </div>
  );
}

// ── Detail dialog — value-first (WHAT it solves + HOW to use it), centered modal ─
function ExpertDetailDialog({
  agentId,
  onOpenChange,
  onSummon,
}: {
  agentId: string | null;
  onOpenChange: (open: boolean) => void;
  onSummon: (a: Agent, prompt?: string) => void;
}) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const isAdmin = useIsAdmin();
  const { data: me } = useSession();
  const { data: agent } = useAgent(agentId ?? "");
  // Editable when you're an admin (covers desktop, whose local user is admin) or
  // you own this personal expert.
  const canEdit = isAdmin || (Boolean(agent?.ownerId) && agent?.ownerId === me?.id);
  const starters = agent?.config?.conversationStarters ?? [];

  return (
    <Dialog open={!!agentId} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] gap-0 overflow-y-auto p-0 sm:max-w-2xl">
        {agent && (
          <div className="flex flex-col gap-5 p-6">
            {/* Identity — big avatar left; name ｜ persona then the summon CTA stacked right */}
            <div className="flex items-center gap-4 sm:gap-5">
              <AgentAvatar size="xl" name={agent.name} avatar={agent.avatar} />
              <div className="flex min-w-0 flex-col items-start gap-3">
                <DialogTitle className="flex min-w-0 items-center gap-2.5 pr-8 text-2xl font-bold">
                  <span className="truncate">{agent.name}</span>
                  {agent.persona && (
                    <>
                      <span aria-hidden className="bg-border h-6 w-px shrink-0" />
                      <span className="text-muted-foreground truncate font-semibold">{agent.persona}</span>
                    </>
                  )}
                </DialogTitle>
                <Button onClick={() => onSummon(agent)}>
                  <Send className="size-4" />
                  {t("experts.summon")}
                </Button>
              </div>
            </div>

            {/* Value lede — what it solves */}
            {agent.description && <p className="text-foreground/80 text-sm leading-relaxed">{agent.description}</p>}

            {/* Highlights — curated value tags */}
            {agent.highlights.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {agent.highlights.map((h) => (
                  <HighlightTag key={h} lg>
                    {h}
                  </HighlightTag>
                ))}
              </div>
            )}

            {/* How to use it — example prompts */}
            {starters.length > 0 && (
              <div className="flex flex-col gap-2.5">
                <div className="text-foreground flex items-center gap-1.5 text-sm font-semibold">
                  <Lightbulb className="text-muted-foreground size-4" />
                  {t("experts.helpDo")}
                </div>
                <div className="flex flex-col gap-2">
                  {starters.map((s, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onSummon(agent, s)}
                      className="bg-muted/60 hover:bg-muted text-foreground/80 flex items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left text-sm transition-colors"
                    >
                      <span className="min-w-0">{`“${s}”`}</span>
                      <MessageSquareText className="text-muted-foreground/60 size-4 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {canEdit && (
              <div className="border-border -mx-6 mt-1 -mb-6 flex border-t px-6 py-4">
                <Button variant="outline" size="sm" onClick={() => navigate(`/teams/experts/${agent.id}/edit`)}>
                  <SquarePen className="size-4" />
                  {t("experts.edit")}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
