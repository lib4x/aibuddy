import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import { Box, Cable, Cpu, FileText, MessageSquareText, Plus, Search, SquarePen, Users, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { AGENT_CATEGORIES, type Agent, type ChatConversation } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useRouter } from "@/context/router-context";
import { useAgent, useAgentList } from "@/hooks/queries/use-agent";
import { useAddChannelMember, useChatList } from "@/hooks/queries/use-chat";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useModelList } from "@/hooks/queries/use-model";
import { useIsAdmin, useSession } from "@/hooks/use-auth";
import { useToolMetaMap } from "@/hooks/use-tool-meta";

/**
 * "Meet your AI colleagues" — a user-facing catalogue of the workspace's AI experts.
 * An agent is a composition of capabilities (instructions + tools + skills + MCP), so
 * the detail surfaces exactly those groups, aligned to how the admin editor renders
 * them (tool icons via useToolMetaMap, MCP via each server's own Iconify icon, skills
 * as name chips — the system has no per-skill icon). Category is neutral/mono; hue is
 * reserved for status elsewhere. From here you add an expert to one of your teams.
 */
export function ExpertsPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  // Any authenticated user may create an expert now (personal → owned by them;
  // admins create shared system experts). So the entry is unconditional.
  const { data: me } = useSession();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [joinAgent, setJoinAgent] = useState<Agent | null>(null);

  const { data: agents = [] } = useAgentList();
  const q = query.trim().toLowerCase();

  const presentCategories = useMemo(() => {
    const set = new Set(agents.map((a) => a.category ?? "general"));
    return AGENT_CATEGORIES.filter((c) => set.has(c));
  }, [agents]);

  const filtered = useMemo(
    () =>
      agents.filter((a) => {
        if (category && (a.category ?? "general") !== category) return false;
        if (!q) return true;
        return a.name.toLowerCase().includes(q) || (a.description ?? "").toLowerCase().includes(q);
      }),
    [agents, category, q],
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<span className="text-sm font-medium">{t("experts.title")}</span>}
        right={
          <Button size="sm" onClick={() => navigate("/teams/experts/new")}>
            <Plus className="size-4" />
            {t("experts.new")}
          </Button>
        }
      />

      <div className="flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
          {/* Hero — title/subtitle left, a live roster cluster right (a designed,
              meaningful visual instead of vanity number stats). */}
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="min-w-0">
              <p className="text-muted-foreground/70 mb-2 text-xs font-semibold tracking-wider uppercase">
                {t("experts.eyebrow")}
              </p>
              <h1 className="font-heading text-foreground text-3xl font-bold tracking-tight">{t("experts.title")}</h1>
              <p className="text-muted-foreground mt-2 max-w-xl text-sm leading-relaxed">{t("experts.subtitle")}</p>
            </div>
            {agents.length > 0 && (
              <div className="flex shrink-0 flex-col items-end gap-2">
                <div className="flex -space-x-2">
                  {agents.slice(0, 6).map((a) => (
                    <span key={a.id} className="ring-background rounded-lg ring-2">
                      <AgentAvatar size="default" shape="square" name={a.name} avatar={a.avatar} />
                    </span>
                  ))}
                  {agents.length > 6 && (
                    <span className="bg-muted text-muted-foreground ring-background flex size-8 items-center justify-center rounded-lg text-xs font-medium ring-2">
                      +{agents.length - 6}
                    </span>
                  )}
                </div>
                <span className="text-muted-foreground text-xs">{t("experts.roster", { count: agents.length })}</span>
              </div>
            )}
          </div>

          {/* Toolbar: neutral category chips + search */}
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

          {filtered.length === 0 ? (
            <p className="text-muted-foreground py-16 text-center text-sm">{t("experts.empty")}</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((a) => (
                <ExpertCard
                  key={a.id}
                  agent={a}
                  categoryLabel={t(`agentCategory.${a.category ?? "general"}`, { ns: "common" })}
                  isMine={Boolean(me?.id) && a.ownerId === me?.id}
                  onOpen={() => setDetailId(a.id)}
                  onJoin={() => setJoinAgent(a)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ExpertDetailSheet
        agentId={detailId}
        onOpenChange={(open) => !open && setDetailId(null)}
        onJoin={(a) => setJoinAgent(a)}
      />
      <JoinTeamDialog agent={joinAgent} onOpenChange={(open) => !open && setJoinAgent(null)} />
    </div>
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

// ── Catalogue card ────────────────────────────────────────────────────────────
function ExpertCard({
  agent,
  categoryLabel,
  isMine,
  onOpen,
  onJoin,
}: {
  agent: Agent;
  categoryLabel: string;
  isMine?: boolean;
  onOpen: () => void;
  onJoin: () => void;
}) {
  const { t } = useTranslation("chat");
  const toolMap = useToolMetaMap();
  const toolKeys = Array.isArray(agent.tools) ? agent.tools : [];
  const allTools = toolKeys.includes("*");
  const shownTools = toolKeys.filter((k) => k !== "*").slice(0, 3);
  const toolTotal = allTools ? t("agentCategory.all", { ns: "common" }) : String(toolKeys.length);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}
      className="group surface-elevated bg-card flex cursor-pointer flex-col rounded-xl p-4 transition-transform hover:-translate-y-0.5"
    >
      {/* Identity + adoption signal */}
      <div className="flex items-start gap-3">
        <AgentAvatar size="lg" shape="square" name={agent.name} avatar={agent.avatar} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-foreground truncate text-sm font-semibold">{agent.name}</span>
          <span className="text-muted-foreground flex items-center gap-1.5 truncate text-xs">
            {categoryLabel}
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

      <p className="text-muted-foreground mt-3 line-clamp-2 min-h-8 text-xs leading-snug">{agent.description}</p>

      {/* Capability makeup — an agent IS its tools / skills / MCP. */}
      <div className="border-border bg-muted/30 mt-3 flex items-stretch overflow-hidden rounded-lg border">
        <div className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2">
          <span className="text-2xs text-muted-foreground/70">{t("experts.cap.tools")}</span>
          <span className="text-foreground/80 flex items-center gap-1.5 text-xs font-medium">
            {allTools ? (
              <Wrench className="size-3.5" />
            ) : (
              shownTools.map((key) => {
                const m = toolMap[key];
                if (!m) return null;
                const ToolIcon = m.Icon;
                return <ToolIcon key={key} className="text-muted-foreground size-3.5" aria-label={m.label} />;
              })
            )}
            <span className="tabular-nums">{toolTotal}</span>
          </span>
        </div>
        <div className="border-border flex flex-col gap-1 border-l px-3 py-2">
          <span className="text-2xs text-muted-foreground/70">{t("experts.cap.skills")}</span>
          <span className="text-foreground/80 text-xs font-medium tabular-nums">{agent.skillCount}</span>
        </div>
        <div className="border-border flex flex-col gap-1 border-l px-3 py-2">
          <span className="text-2xs text-muted-foreground/70">{t("experts.cap.mcp")}</span>
          <span className="text-foreground/80 text-xs font-medium tabular-nums">{agent.mcpCount}</span>
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        className="mt-3 w-full"
        onClick={(e) => {
          e.stopPropagation();
          onJoin();
        }}
      >
        {t("experts.join")}
      </Button>
    </div>
  );
}

// ── Detail sheet — capability composition ─────────────────────────────────────
function ExpertDetailSheet({
  agentId,
  onOpenChange,
  onJoin,
}: {
  agentId: string | null;
  onOpenChange: (open: boolean) => void;
  onJoin: (a: Agent) => void;
}) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const isAdmin = useIsAdmin();
  const { data: me } = useSession();
  const { data: agent } = useAgent(agentId ?? "");
  // Editable when you're an admin (covers desktop, whose local user is admin) or
  // you own this personal expert.
  const canEdit = isAdmin || (Boolean(agent?.ownerId) && agent?.ownerId === me?.id);
  const toolMap = useToolMetaMap();
  const { data: mcpData } = useMcpServerList();
  const { data: models = [] } = useModelList();

  const mcpById = useMemo(() => {
    const all = [...(mcpData?.system ?? []), ...(mcpData?.user ?? [])];
    return new Map(all.map((s) => [s.id, s]));
  }, [mcpData]);
  const modelName = useMemo(() => {
    if (!agent?.modelId) return t("experts.cap.defaultModel");
    return models.find((m) => m.slug === agent.modelId)?.name ?? agent.modelId;
  }, [agent?.modelId, models, t]);

  const tools = agent?.tools ?? null;
  const allTools = Array.isArray(tools) && tools.includes("*");
  const skills = agent?.config?.skills ?? [];
  const mcpIds = agent?.config?.mcpServerIds ?? [];
  const starters = agent?.config?.conversationStarters ?? [];

  return (
    <Sheet open={!!agentId} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[26rem] max-w-[calc(100%-1rem)] gap-0 p-0">
        {agent && (
          <>
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-5 px-6 pt-6 pb-4">
                {/* Identity */}
                <div className="flex items-center gap-3.5">
                  <AgentAvatar size="lg" shape="square" name={agent.name} avatar={agent.avatar} />
                  <div className="flex min-w-0 flex-col">
                    <span className="text-foreground text-lg font-semibold">{agent.name}</span>
                    <span className="text-muted-foreground text-xs">
                      {t(`agentCategory.${agent.category ?? "general"}`, { ns: "common" })}
                    </span>
                  </div>
                </div>

                {agent.description && (
                  <p className="text-muted-foreground text-sm leading-relaxed">{agent.description}</p>
                )}

                {/* Model */}
                <CapSection icon={<Cpu className="size-3.5" />} label={t("experts.cap.model")}>
                  <Chip>{modelName}</Chip>
                </CapSection>

                {/* Tools */}
                <CapSection
                  icon={<Wrench className="size-3.5" />}
                  label={t("experts.cap.tools")}
                  count={allTools ? undefined : (tools?.length ?? 0)}
                >
                  {allTools ? (
                    <Chip>{t("experts.cap.allTools")}</Chip>
                  ) : tools && tools.length > 0 ? (
                    tools.map((key) => {
                      const meta = toolMap[key];
                      if (!meta) return null;
                      const ToolIcon = meta.Icon;
                      return (
                        <Chip key={key}>
                          <ToolIcon className="text-muted-foreground size-3.5" />
                          {meta.label}
                        </Chip>
                      );
                    })
                  ) : (
                    <Empty>{t("experts.cap.none")}</Empty>
                  )}
                </CapSection>

                {/* Skills — system has no per-skill icon; names only */}
                <CapSection icon={<Box className="size-3.5" />} label={t("experts.cap.skills")} count={skills.length}>
                  {skills.length > 0 ? (
                    skills.map((s) => <Chip key={s}>{s}</Chip>)
                  ) : (
                    <Empty>{t("experts.cap.none")}</Empty>
                  )}
                </CapSection>

                {/* MCP — each server's own Iconify icon */}
                <CapSection icon={<Cable className="size-3.5" />} label={t("experts.cap.mcp")} count={mcpIds.length}>
                  {mcpIds.length > 0 ? (
                    mcpIds.map((id) => {
                      const server = mcpById.get(id);
                      return (
                        <Chip key={id}>
                          <Icon icon={server?.icon || "mdi:puzzle-outline"} className="size-3.5" />
                          {server?.displayName ?? id}
                        </Chip>
                      );
                    })
                  ) : (
                    <Empty>{t("experts.cap.noMcp")}</Empty>
                  )}
                </CapSection>

                {/* Conversation starters */}
                {starters.length > 0 && (
                  <CapSection icon={<MessageSquareText className="size-3.5" />} label={t("experts.cap.starters")}>
                    <div className="flex w-full flex-col gap-1.5">
                      {starters.map((s, i) => (
                        <div
                          key={i}
                          className="border-border bg-muted/30 text-foreground/80 rounded-lg border px-3 py-2 text-xs"
                        >
                          {s}
                        </div>
                      ))}
                    </div>
                  </CapSection>
                )}

                {/* Instructions — IP, not exposed */}
                <div className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded-lg p-3 text-xs leading-relaxed">
                  <FileText className="mt-0.5 size-3.5 shrink-0" />
                  {t("experts.cap.instructions")}
                </div>
              </div>
            </ScrollArea>

            <div className="border-border flex gap-2 border-t p-4">
              {canEdit && (
                <Button variant="outline" onClick={() => navigate(`/teams/experts/${agent.id}/edit`)}>
                  <SquarePen className="size-4" />
                  {t("experts.edit")}
                </Button>
              )}
              <Button className="flex-1" onClick={() => onJoin(agent)}>
                {t("experts.join")}
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function CapSection({
  icon,
  label,
  count,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="text-foreground/70 flex items-center gap-1.5 text-xs font-semibold">
        <span className="text-muted-foreground">{icon}</span>
        {label}
        {count !== undefined && <span className="text-muted-foreground/70 font-normal">{count}</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="border-border bg-muted/40 text-foreground/80 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs">
      {children}
    </span>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground/70 text-xs">{children}</span>;
}

// ── Join dialog — pick which team to add the expert to ────────────────────────
function JoinTeamDialog({ agent, onOpenChange }: { agent: Agent | null; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const { data: chats = [] } = useChatList();
  const addMember = useAddChannelMember();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [joined, setJoined] = useState<Set<string>>(new Set());

  const teams = useMemo(() => chats.filter((c) => c.type === "channel" && !c.isArchived), [chats]);

  const add = async (team: ChatConversation) => {
    if (!agent || joined.has(team.id)) return;
    setPendingId(team.id);
    try {
      await addMember.mutateAsync({ channelId: team.id, data: { agentId: agent.id } });
      setJoined((prev) => new Set(prev).add(team.id));
      toast.success(t("experts.addToast", { name: agent.name, team: team.name ?? team.slug ?? "" }));
    } finally {
      setPendingId(null);
    }
  };

  return (
    <Dialog
      open={!!agent}
      onOpenChange={(open) => {
        if (!open) setJoined(new Set());
        onOpenChange(open);
      }}
    >
      <DialogContent className="max-w-md gap-0 p-0">
        <DialogHeader className="px-5 pt-5 pb-2">
          <DialogTitle className="text-base">{agent ? t("experts.joinTitle", { name: agent.name }) : ""}</DialogTitle>
        </DialogHeader>

        <div className="px-3 pb-2">
          {teams.length === 0 ? (
            <p className="text-muted-foreground px-2 py-6 text-center text-sm">{t("experts.joinEmptyTeams")}</p>
          ) : (
            <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
              {teams.map((team) => {
                const done = joined.has(team.id);
                return (
                  <li key={team.id}>
                    <button
                      type="button"
                      disabled={done || pendingId !== null}
                      onClick={() => void add(team)}
                      className="hover:bg-muted/60 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors disabled:cursor-default"
                    >
                      <AgentAvatar
                        size="default"
                        shape="square"
                        name={team.name ?? team.slug ?? "#"}
                        avatar={team.avatar}
                        flat
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="text-foreground truncate text-sm font-medium">
                          {team.name ?? (team.slug ? `#${team.slug}` : "")}
                        </span>
                      </div>
                      {done ? (
                        <span className="text-2xs shrink-0 font-medium text-emerald-600 dark:text-emerald-400">
                          {t("experts.joined")}
                        </span>
                      ) : (
                        <span className="text-primary text-2xs shrink-0 font-medium">{t("experts.join")}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-border border-t p-3">
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              onOpenChange(false);
              navigate("/teams");
            }}
          >
            <Plus className="size-4" />
            {t("experts.createTeam")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
