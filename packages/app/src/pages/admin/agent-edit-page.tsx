import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { ArrowLeft, Check, ChevronDown, Loader2, Plus, Save, Search, Sparkles, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentConfig, McpServer, Skill } from "@zapvol/common";
import { TOOL_CONFIG_METAS, TOOL_GROUPS } from "@zapvol/common";

import { cn } from "@/lib/utils";
import {
  AGENT_ICON_PRESETS,
  DEFAULT_AGENT_ICON,
  getAgentIconPreset,
  getIconColor,
} from "@/components/agent-icon-presets";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/context/router-context";
import { useAdminSystemMcpServers } from "@/hooks/queries/use-admin";
import { useAgent, useUpdateAgent } from "@/hooks/queries/use-agent";
import { useModelList } from "@/hooks/queries/use-model";
import { useSkillList } from "@/hooks/queries/use-skill";

import { AgentPromptPanel, type AgentPromptPanelHandle } from "./components/agent-prompt-panel";
import { PromptStudio } from "./components/prompt-studio";

// ---------------------------------------------------------------------------
// Tool metadata
// ---------------------------------------------------------------------------

/** Tool groups derived from @zapvol/common — single source of truth */
const TOOL_GROUP_ENTRIES = TOOL_GROUPS.map((group) => ({
  label: group[0].toUpperCase() + group.slice(1),
  tools: TOOL_CONFIG_METAS.filter((t) => t.group === group),
}));

/** Shared panel horizontal padding */
const PANEL_PX = "px-3";

// ---------------------------------------------------------------------------
// Icon picker
// ---------------------------------------------------------------------------

function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = value || DEFAULT_AGENT_ICON;
  const currentPreset = getAgentIconPreset(current);

  return (
    <div className="relative shrink-0">
      <Button
        type="button"
        variant="ghost"
        onClick={() => setOpen(!open)}
        className={cn(
          "size-12 overflow-hidden rounded-lg",
          currentPreset ? getIconColor(currentPreset.color).bg : "bg-muted/60 hover:bg-muted",
        )}
      >
        {currentPreset ? (
          <currentPreset.icon className={cn("size-6", getIconColor(currentPreset.color).fg)} />
        ) : (
          <div className="bg-primary/15 text-primary flex size-6 items-center justify-center rounded text-xs font-medium">
            ?
          </div>
        )}
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="bg-popover absolute top-14 left-0 z-20 w-56 rounded-lg border p-2 shadow-xl">
            <div className="grid grid-cols-6 gap-0.5">
              {AGENT_ICON_PRESETS.map((preset) => {
                const color = getIconColor(preset.color);
                return (
                  <Button
                    key={preset.id}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className={cn("rounded-md", current === preset.id && cn(color.bg, "ring-primary/30 ring-1"))}
                    title={preset.label}
                    onClick={() => {
                      onChange(preset.id);
                      setOpen(false);
                    }}
                  >
                    <preset.icon className={cn("size-4", color.fg)} />
                  </Button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Collapsible section (accordion)
// ---------------------------------------------------------------------------

function Section({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="hover:bg-muted/30 flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors"
      >
        <span className="text-foreground text-xs font-medium">{title}</span>
        {count !== undefined && count > 0 && (
          <Badge variant="secondary" className="h-4 min-w-5 justify-center px-1 text-[9px]">
            {count}
          </Badge>
        )}
        <ChevronDown
          className={cn("text-muted-foreground ml-auto size-3.5 transition-transform", !open && "-rotate-90")}
        />
      </button>
      {open && <div className="mt-1 px-2 pb-2">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool chip
// ---------------------------------------------------------------------------

function ToolChip({
  tool,
  on,
  locked,
  onToggle,
}: {
  tool: { key: string; label: string; description: string; icon: string };
  on: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      disabled={locked}
      onClick={onToggle}
      title={tool.description}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors",
        on ? "bg-primary/10 text-primary" : "bg-muted/40 text-foreground/70 hover:bg-muted/70",
        locked && "cursor-default",
      )}
    >
      <Icon icon={tool.icon} className="size-3.5 shrink-0" />
      <span className={cn("text-[11px]", on && "font-medium")}>{tool.label}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// MCP chip
// ---------------------------------------------------------------------------

function McpChip({ server, on, onToggle }: { server: McpServer; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors",
        on ? "bg-primary/10 text-primary" : "bg-muted/40 text-foreground/70 hover:bg-muted/70",
      )}
    >
      <Icon icon={server.icon || "mdi:puzzle-outline"} className="size-3.5 shrink-0" />
      <span className={cn("text-[11px]", on && "font-medium")}>{server.displayName}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Skill list
// ---------------------------------------------------------------------------

function SkillList({
  skills,
  selected,
  onChange,
  t,
}: {
  skills: { name: string; description: string; source?: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
  t: (key: string) => string;
}) {
  const [query, setQuery] = useState("");

  const filtered = query
    ? skills.filter(
        (s) =>
          s.name.toLowerCase().includes(query.toLowerCase()) ||
          s.description.toLowerCase().includes(query.toLowerCase()),
      )
    : skills;

  const toggle = (name: string) => {
    onChange(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]);
  };

  const allSelected = skills.length > 0 && skills.every((s) => selected.includes(s.name));
  const toggleAll = () => onChange(allSelected ? [] : skills.map((s) => s.name));

  if (skills.length === 0) {
    return <p className="text-muted-foreground py-2 text-center text-[10px]">{t("agents.noSkillsAvailable")}</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-2 size-3 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("agents.searchSkills")}
            className="h-7 pl-7 text-[11px]"
          />
        </div>
        <Button variant="ghost" size="xs" onClick={toggleAll} className="text-muted-foreground shrink-0 text-[10px]">
          {allSelected ? t("agents.deselectAll") : t("agents.selectAll")}
        </Button>
      </div>
      <div className="space-y-0.5">
        {filtered.map((skill) => {
          const on = selected.includes(skill.name);
          return (
            <button
              key={skill.name}
              type="button"
              onClick={() => toggle(skill.name)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                on ? "bg-primary/5" : "hover:bg-muted/50",
              )}
            >
              <div
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded transition-colors",
                  on ? "bg-primary text-primary-foreground" : "bg-muted",
                )}
              >
                {on && <Check className="size-2.5" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className={cn("text-[11px]", on ? "text-foreground font-medium" : "text-foreground/80")}>
                  {skill.name}
                </p>
                <p className="text-muted-foreground truncate text-[10px]">{skill.description}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AgentEditPage({ id }: { id: string }) {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const { data: agent, isLoading } = useAgent(id);
  const { data: models = [] } = useModelList();
  const { data: mcpServersRaw = [] } = useAdminSystemMcpServers();
  const { data: skillData } = useSkillList();
  const mcpServers = mcpServersRaw as McpServer[];
  const allSkills: Skill[] = [...(skillData?.system ?? []), ...(skillData?.user ?? [])];
  const updateAgent = useUpdateAgent();

  const [dirty, setDirty] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const promptRef = useRef<AgentPromptPanelHandle | null>(null);
  const [openSection, setOpenSection] = useState<string | null>("model");
  const toggleSection = (key: string) => setOpenSection((prev) => (prev === key ? null : key));

  // Form state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [agentIcon, setAgentIcon] = useState("");
  const [modelId, setModelId] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [topP, setTopP] = useState(1);
  const [maxSteps, setMaxSteps] = useState(30);
  const [tools, setTools] = useState<string[]>([]);
  const [allToolsEnabled, setAllToolsEnabled] = useState(false);
  const [starters, setStarters] = useState<string[]>([]);
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([]);
  const [enabledSkills, setEnabledSkills] = useState<string[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (!agent) return;
    setName(agent.name);
    setDescription(agent.description ?? "");
    setAgentIcon(agent.config?.emoji ?? "");
    setModelId(agent.modelId ?? "");
    setTemperature(agent.config?.temperature ?? 0.7);
    setTopP(agent.config?.topP ?? 1);
    setMaxSteps(agent.config?.maxSteps ?? 30);
    const agentTools = agent.tools ?? [];
    setAllToolsEnabled(agentTools.includes("*"));
    setTools(agentTools.includes("*") ? [] : agentTools);
    setStarters(agent.config?.conversationStarters ?? []);
    setMcpServerIds(agent.config?.mcpServerIds ?? []);
    setEnabledSkills(agent.config?.skills ?? []);
    setIsActive(agent.isActive);
    setDirty(false);
  }, [agent]);

  const d = () => setDirty(true);

  const handleSave = () => {
    if (!agent) return;
    const config: AgentConfig = {
      emoji: agentIcon || undefined,
      conversationStarters: starters.filter(Boolean).length > 0 ? starters.filter(Boolean) : undefined,
      temperature,
      topP,
      maxSteps,
      mcpServerIds: mcpServerIds.length > 0 ? mcpServerIds : undefined,
      skills: enabledSkills.length > 0 ? enabledSkills : undefined,
    };
    updateAgent.mutate(
      {
        idOrSlug: agent.id,
        data: {
          name,
          description: description || null,
          modelId: modelId || null,
          tools: allToolsEnabled ? ["*"] : tools.length > 0 ? tools : null,
          config,
          isActive,
        },
      },
      { onSuccess: () => setDirty(false) },
    );
  };

  if (isLoading) {
    return (
      <Island className="flex flex-1 items-center justify-center">
        <Loader2 className="text-muted-foreground size-6 animate-spin" />
      </Island>
    );
  }

  if (!agent) {
    return (
      <Island className="flex flex-1 items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("agents.notFound")}</p>
      </Island>
    );
  }

  const toolCount = allToolsEnabled ? TOOL_CONFIG_METAS.length : tools.length;

  return (
    <Island className="flex flex-1 flex-col overflow-hidden">
      {/* ── Header ── */}
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title"), href: "/admin/users" },
              { label: t("sidebar.agents"), href: "/admin/agents" },
              { label: agent.name },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            {dirty && (
              <Badge variant="secondary" className="text-[10px]">
                {t("agents.unsaved")}
              </Badge>
            )}
            <Button variant="ghost" size="sm" className="h-8" onClick={() => navigate("/admin/agents")}>
              <ArrowLeft className="size-4" />
              {t("agents.back")}
            </Button>
            <Button size="sm" className="h-8" onClick={handleSave} disabled={!dirty || updateAgent.isPending}>
              {updateAgent.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              {t("agents.save")}
            </Button>
          </div>
        }
      />

      {/* ── Body: three-column layout ── */}
      <div className="flex min-h-0 flex-1 gap-2 px-3 py-2">
        {/* ── Left: Configuration ── */}
        <div className="flex w-[24%] min-w-58 shrink-0 flex-col px-3">
          {/* Identity — pinned top */}
          <div className="shrink-0 space-y-3 pt-2">
            <div className="flex items-start gap-3">
              <IconPicker
                value={agentIcon}
                onChange={(v) => {
                  setAgentIcon(v);
                  d();
                }}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <Input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    d();
                  }}
                  className="h-9 text-sm font-semibold"
                  placeholder="Agent name"
                />
                <div className="flex items-center gap-2 px-0.5">
                  <span className="text-muted-foreground font-mono text-[10px]">{agent.slug}</span>
                  {agent.isBuiltin && (
                    <Badge variant="outline" className="h-4 text-[9px]">
                      {t("agents.builtin")}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <Input
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                d();
              }}
              placeholder={t("agents.descriptionPlaceholder")}
              className="text-muted-foreground h-8 text-xs"
            />
          </div>

          {/* Sections — scrollable */}
          <div className="my-2 min-h-0 flex-1 overflow-y-auto">
            {/* Model */}
            <Section
              title={t("agents.tabModel")}
              open={openSection === "model"}
              onToggle={() => toggleSection("model")}
            >
              <div className="space-y-3">
                <Select
                  value={modelId || "__default__"}
                  onValueChange={(v) => {
                    setModelId(v === "__default__" ? "" : v);
                    d();
                  }}
                >
                  <SelectTrigger className="!w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="__default__" className="text-xs">
                      {t("agents.modelDefault")}
                    </SelectItem>
                    {models.map((m) => (
                      <SelectItem key={m.slug} value={m.slug} className="text-xs">
                        <span className="flex items-center gap-2">
                          <span>{m.name}</span>
                          <span className="text-muted-foreground text-[10px]">{m.provider}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-[10px]">{t("agents.modelHint")}</p>

                <div className="flex items-center justify-between">
                  <Label className="text-[11px]">{t("agents.fieldMaxSteps")}</Label>
                  <Input
                    type="number"
                    value={maxSteps}
                    min={1}
                    max={100}
                    onChange={(e) => {
                      setMaxSteps(Number(e.target.value));
                      d();
                    }}
                    className="h-7 w-20 font-mono text-xs"
                  />
                </div>

                {/* Advanced toggle */}
                <button
                  type="button"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1 text-[10px] transition-colors"
                >
                  {t("agents.fieldTemperature")} / {t("agents.fieldTopP")}
                  <ChevronDown className={cn("ml-auto size-3 transition-transform", !showAdvanced && "-rotate-90")} />
                </button>

                {showAdvanced && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <Label className="shrink-0 text-[10px]">{t("agents.fieldTemperature")}</Label>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={temperature}
                        onChange={(e) => {
                          setTemperature(Number(e.target.value));
                          d();
                        }}
                        className="accent-primary bg-muted h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full"
                      />
                      <span className="text-muted-foreground w-7 shrink-0 text-right font-mono text-[10px]">
                        {temperature}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Label className="shrink-0 text-[10px]">{t("agents.fieldTopP")}</Label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={topP}
                        onChange={(e) => {
                          setTopP(Number(e.target.value));
                          d();
                        }}
                        className="accent-primary bg-muted h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full"
                      />
                      <span className="text-muted-foreground w-7 shrink-0 text-right font-mono text-[10px]">
                        {topP}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </Section>

            {/* Tools */}
            <Section
              title={t("agents.tabTools")}
              count={toolCount}
              open={openSection === "tools"}
              onToggle={() => toggleSection("tools")}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground text-[10px]">{t("agents.allTools")}</span>
                  <Switch
                    checked={allToolsEnabled}
                    onCheckedChange={(v) => {
                      setAllToolsEnabled(v);
                      d();
                    }}
                  />
                </div>

                {TOOL_GROUP_ENTRIES.map((group) => (
                  <div key={group.label}>
                    <p className="text-muted-foreground mb-1.5 text-[9px] font-medium tracking-wider uppercase">
                      {group.label}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {group.tools.map((tool) => {
                        const on = allToolsEnabled || tools.includes(tool.key);
                        const locked = !allToolsEnabled && tool.key === "read_skill" && enabledSkills.length > 0;
                        return (
                          <ToolChip
                            key={tool.key}
                            tool={tool}
                            on={on}
                            locked={locked}
                            onToggle={() => {
                              if (locked) return;
                              const allKeys = TOOL_CONFIG_METAS.map((t) => t.key);
                              if (allToolsEnabled) {
                                setAllToolsEnabled(false);
                                setTools(allKeys.filter((k) => k !== tool.key));
                              } else {
                                const next = on ? tools.filter((k) => k !== tool.key) : [...tools, tool.key];
                                if (allKeys.every((k) => next.includes(k))) {
                                  setAllToolsEnabled(true);
                                  setTools([]);
                                } else {
                                  setTools(next);
                                }
                              }
                              d();
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </Section>

            {/* MCP */}
            <Section
              title={t("agents.tabMcp")}
              count={mcpServerIds.length}
              open={openSection === "mcp"}
              onToggle={() => toggleSection("mcp")}
            >
              {mcpServers.length === 0 ? (
                <p className="text-muted-foreground py-2 text-center text-[10px]">{t("agents.noMcpServers")}</p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {mcpServers.map((server) => {
                    const on = mcpServerIds.includes(server.id);
                    return (
                      <McpChip
                        key={server.id}
                        server={server}
                        on={on}
                        onToggle={() => {
                          setMcpServerIds((p) => (on ? p.filter((sid) => sid !== server.id) : [...p, server.id]));
                          d();
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </Section>

            {/* Skills */}
            <Section
              title={t("agents.tabSkills")}
              count={enabledSkills.length}
              open={openSection === "skills"}
              onToggle={() => toggleSection("skills")}
            >
              <SkillList
                skills={allSkills}
                selected={enabledSkills}
                onChange={(next) => {
                  setEnabledSkills(next);
                  if (next.length > 0 && !allToolsEnabled && !tools.includes("read_skill")) {
                    setTools((p) => [...p, "read_skill"]);
                  }
                  d();
                }}
                t={t}
              />
            </Section>

            {/* Conversation Starters */}
            <Section
              title={t("agents.fieldStarters")}
              count={starters.filter(Boolean).length}
              open={openSection === "starters"}
              onToggle={() => toggleSection("starters")}
            >
              <div className="space-y-1.5">
                {starters.map((s, i) => (
                  <div key={i} className="flex items-center gap-1">
                    <Input
                      value={s}
                      onChange={(e) => {
                        setStarters((p) => p.map((v, j) => (j === i ? e.target.value : v)));
                        d();
                      }}
                      placeholder={t("agents.starterPlaceholder")}
                      className="h-7 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setStarters((p) => p.filter((_, j) => j !== i));
                        d();
                      }}
                      className="text-muted-foreground hover:text-foreground shrink-0 p-0.5"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
                {starters.length < 4 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStarters((p) => [...p, ""]);
                      d();
                    }}
                    className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-[11px]"
                  >
                    <Plus className="size-3" />
                    {t("agents.addStarter")}
                  </button>
                )}
              </div>
            </Section>
          </div>

          {/* Footer — active toggle */}
          <div className="flex h-10 shrink-0 items-center justify-between">
            <span className="text-muted-foreground text-xs">{t("agents.fieldActive")}</span>
            <Switch
              checked={isActive}
              onCheckedChange={(v) => {
                setIsActive(v);
                d();
              }}
            />
          </div>
        </div>

        {/* ── Center: Prompt editor ── */}
        <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col pt-2", PANEL_PX)}>
          <AgentPromptPanel
            agentId={agent.id}
            activePromptId={agent.activePromptId}
            showAI={showAI}
            onToggleAI={() => setShowAI((v) => !v)}
            handleRef={promptRef}
          />
        </div>

        {/* ── Right: AI panel ── */}
        {showAI && (
          <div className={cn("flex w-[24%] min-w-58 shrink-0 flex-col pt-2", PANEL_PX)}>
            <PromptStudio
              agentId={agent.id}
              currentContent={promptRef.current?.editorContent ?? ""}
              onApply={(content, note) => promptRef.current?.applyAIContent(content, note)}
            />
          </div>
        )}
      </div>
    </Island>
  );
}
