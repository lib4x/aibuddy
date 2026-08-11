import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { ArrowLeft, Camera, ChevronDown, Loader2, Plus, Save, Search, Sparkles, TriangleAlert, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentConfig, McpServer, Skill } from "@aibuddy/common";
import { AGENT_CATEGORIES, TOOL_CONFIG_METAS, TOOL_GROUPS } from "@aibuddy/common";

import { cn } from "@aibuddy/app/lib/utils";
import { getAgentInitials } from "@aibuddy/app/components/agent-avatar";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useUploadClient } from "@aibuddy/app/context/service-context";
import { useAdminSystemMcpServers } from "@aibuddy/web-admin/hooks/use-admin";
import { useAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { useSkillList } from "@aibuddy/app/hooks/queries/use-skill";
import { capabilityKeys, foldedToolKeys, useToolGroupLabels, useToolMetas } from "@aibuddy/app/hooks/use-tool-meta";

import { AgentPromptPanel, type AgentPromptPanelHandle } from "./components/agent-prompt-panel";

// ---------------------------------------------------------------------------
// Shared layout constants
// ---------------------------------------------------------------------------

/** Shared panel horizontal padding */
const PANEL_PX = "px-2";

// ---------------------------------------------------------------------------
// Avatar uploader
// ---------------------------------------------------------------------------

const AVATAR_MAX_DIM = 512;
const AVATAR_QUALITY = 0.85;

async function resizeAvatar(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = url;
    });
    const ratio = Math.min(AVATAR_MAX_DIM / img.width, AVATAR_MAX_DIM / img.height, 1);
    const w = Math.round(img.width * ratio);
    const h = Math.round(img.height * ratio);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", AVATAR_QUALITY));
    if (!blob) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".webp";
    return new File([blob], name, { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function AvatarUploader({
  value,
  name,
  onChange,
}: {
  value: string | null;
  name: string;
  onChange: (v: string | null) => void;
}) {
  const upload = useUploadClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const compressed = await resizeAvatar(file);
      const { url } = await upload.uploadFile(compressed);
      onChange(url);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <div className="group relative size-7 shrink-0">
      <button
        type="button"
        onClick={() => !isUploading && fileInputRef.current?.click()}
        className="flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-md"
      >
        {value ? (
          <img src={value} alt={name || "Agent"} className="size-full object-cover" />
        ) : (
          <span className="text-primary text-2xs leading-none font-medium">{getAgentInitials(name)}</span>
        )}
      </button>
      <div className="pointer-events-none absolute inset-0 hidden items-center justify-center rounded-md bg-black/45 group-hover:flex">
        {isUploading ? (
          <Loader2 className="size-3 animate-spin text-white" />
        ) : (
          <Camera className="size-3 text-white" />
        )}
      </div>
      {value && !isUploading && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange(null);
          }}
          aria-label="Remove avatar"
          className="bg-background absolute -top-1 -right-1 hidden size-3.5 items-center justify-center rounded-full border shadow-sm group-hover:flex"
        >
          <X className="size-2.5" />
        </button>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={handleFile}
      />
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
          <Badge variant="secondary" className="text-2xs h-4 min-w-5 justify-center px-1">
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
  tool: { key: string; label: string; description: string; Icon: LucideIcon; riskLevel?: "high" };
  on: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  const isHighRisk = tool.riskLevel === "high";
  const ToolIcon = tool.Icon;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <label className={cn("flex min-w-0 items-center gap-1.5 text-xs", locked && "cursor-not-allowed opacity-70")}>
          <Checkbox checked={on} disabled={locked} onCheckedChange={locked ? undefined : () => onToggle()} />
          <ToolIcon className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{tool.label}</span>
          {isHighRisk && (
            <TriangleAlert
              className="ml-auto size-3 shrink-0 text-amber-500 dark:text-amber-400"
              aria-label="High-risk capability"
            />
          )}
        </label>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        <p className="text-xs">{tool.description}</p>
        {isHighRisk && <p className="text-2xs mt-1 text-amber-600 dark:text-amber-400">High-risk capability</p>}
      </TooltipContent>
    </Tooltip>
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
      <span className={cn("text-2xs", on && "font-medium")}>{server.displayName}</span>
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
    return <p className="text-muted-foreground py-2 text-center text-xs">{t("agents.noSkillsAvailable")}</p>;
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
            className="text-2xs h-7 pl-7"
          />
        </div>
        <Button variant="ghost" size="xs" onClick={toggleAll} className="text-muted-foreground text-2xs shrink-0">
          {allSelected ? t("agents.deselectAll") : t("agents.selectAll")}
        </Button>
      </div>
      <div className="space-y-0.5">
        {filtered.map((skill) => {
          const on = selected.includes(skill.name);
          return (
            <label
              key={skill.name}
              className="hover:bg-muted/50 flex min-w-0 cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 transition-colors"
            >
              <Checkbox checked={on} onCheckedChange={() => toggle(skill.name)} className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-xs", on ? "text-foreground font-medium" : "text-foreground/80")}>
                  {skill.name}
                </p>
                <p className="text-muted-foreground truncate text-xs">{skill.description}</p>
              </div>
            </label>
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
  const toolMetas = useToolMetas();
  const toolGroupLabels = useToolGroupLabels();
  // Alternate keys (e.g. `planning`) fold into their capability row — the owning row
  // toggles the whole set, so an agent never gets one planning system without the other.
  const foldedKeys = foldedToolKeys(toolMetas);
  const toolGroupEntries = TOOL_GROUPS.map((group) => ({
    label: toolGroupLabels[group],
    tools: toolMetas.filter((tm) => tm.group === group && !foldedKeys.has(tm.key)),
  }));

  const [dirty, setDirty] = useState(false);
  const promptRef = useRef<AgentPromptPanelHandle | null>(null);
  const [openSection, setOpenSection] = useState<string | null>("model");
  const toggleSection = (key: string) => setOpenSection((prev) => (prev === key ? null : key));

  // Form state
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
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
  const [category, setCategory] = useState<string | null>(null);

  useEffect(() => {
    if (!agent) return;
    setName(agent.name);
    setDescription(agent.description ?? "");
    setAvatar(agent.avatar ?? null);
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
    setCategory(agent.category ?? null);
    setDirty(false);
  }, [agent]);

  const d = () => setDirty(true);

  const handleSave = () => {
    if (!agent) return;
    const config: AgentConfig = {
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
          avatar,
          category: category || null,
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
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <Loader2 className="text-muted-foreground size-6 animate-spin" />
      </div>
    );
  }

  if (!agent) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <p className="text-muted-foreground text-sm">{t("agents.notFound")}</p>
      </div>
    );
  }

  const toolCount = allToolsEnabled ? TOOL_CONFIG_METAS.length : tools.length;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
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
              <Badge variant="secondary" className="text-2xs">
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
        <div className={cn("flex w-[24%] min-w-58 shrink-0 flex-col pt-2", PANEL_PX)}>
          {/* Header — identity */}
          <div className="flex h-10 shrink-0 items-center">
            <div className="border-input flex h-9 w-full items-center gap-1.5 rounded-md border pr-2 pl-1.5">
              <AvatarUploader
                value={avatar}
                name={name}
                onChange={(v) => {
                  setAvatar(v);
                  // Persist immediately — avatar lives on its own column and shouldn't
                  // wait for the form's Save button (matches user-avatar UX in settings).
                  updateAgent.mutate({ idOrSlug: agent.id, data: { avatar: v } });
                }}
              />
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  d();
                }}
                className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none"
                placeholder="Agent name"
              />
            </div>
          </div>

          {/* Category — the expert catalogue / member-picker browse axis */}
          <div className="border-border flex items-center gap-3 border-b px-4 py-2.5">
            <Label className="text-2xs text-muted-foreground shrink-0">{t("agents.fieldCategory")}</Label>
            <Select
              value={category ?? "general"}
              onValueChange={(v) => {
                setCategory(v);
                d();
              }}
            >
              <SelectTrigger className="h-7 w-40 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                {AGENT_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c} className="text-xs">
                    {t(`agentCategory.${c}`, { ns: "common" })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Content — scrollable sections */}
          <div className="min-h-0 flex-1 overflow-y-auto py-2">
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
                  <SelectContent matchTriggerWidth>
                    <SelectItem value="__default__" className="text-xs">
                      {t("agents.modelDefault")}
                    </SelectItem>
                    {models.map((m) => (
                      <SelectItem key={m.slug} value={m.slug} className="text-xs">
                        <span className="flex items-center gap-2">
                          <span>{m.name}</span>
                          <span className="text-muted-foreground text-2xs">{m.provider}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex items-center justify-between">
                  <Label className="text-2xs">{t("agents.fieldMaxSteps")}</Label>
                  <Input
                    type="number"
                    value={maxSteps}
                    min={1}
                    max={100}
                    onChange={(e) => {
                      setMaxSteps(Number(e.target.value));
                      d();
                    }}
                    className="h-9 w-20 font-mono text-xs"
                  />
                </div>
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
                  <span className="text-muted-foreground text-2xs">{t("agents.allTools")}</span>
                  <Switch
                    checked={allToolsEnabled}
                    onCheckedChange={(v) => {
                      setAllToolsEnabled(v);
                      d();
                    }}
                  />
                </div>

                {toolGroupEntries.map((group) => (
                  <div key={group.label}>
                    <p className="text-muted-foreground text-2xs mb-1.5 font-medium tracking-wide uppercase">
                      {group.label}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {group.tools.map((tool) => {
                        // A capability row owns its own key + any folded alternates; toggle as a unit.
                        const capKeys = capabilityKeys(tool);
                        const on = allToolsEnabled || capKeys.every((k) => tools.includes(k));
                        const locked = !allToolsEnabled && tool.key === "view_skill" && enabledSkills.length > 0;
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
                                setTools(allKeys.filter((k) => !capKeys.includes(k)));
                              } else {
                                const rest = tools.filter((k) => !capKeys.includes(k));
                                const next = on ? rest : [...rest, ...capKeys];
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
                <p className="text-muted-foreground text-2xs py-2 text-center">{t("agents.noMcpServers")}</p>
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
                  if (next.length > 0 && !allToolsEnabled && !tools.includes("view_skill")) {
                    setTools((p) => [...p, "view_skill"]);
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
                      className="text-2xs h-7"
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
                    className="text-muted-foreground hover:text-foreground text-2xs flex items-center gap-1"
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
            agentName={name}
            activePromptId={agent.activePromptId}
            handleRef={promptRef}
            description={description}
            onDescriptionChange={(v) => {
              setDescription(v);
              d();
            }}
          />
        </div>
      </div>
    </div>
  );
}
