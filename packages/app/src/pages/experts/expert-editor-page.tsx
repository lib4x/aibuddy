import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, ChevronsUpDown, Loader2, MessageSquare, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { AgentConfig, AgentDetail, McpServer, Skill } from "@aibuddy/common";
import { AGENT_CATEGORIES, CHANNEL_SLUG_MAX_LENGTH, TOOL_NAME_VIEW_SKILL } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAgent, useUpdateAgent } from "@/hooks/queries/use-agent";
import { useAddChannelMember, useCreateChannel } from "@/hooks/queries/use-chat";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useModelList } from "@/hooks/queries/use-model";
import { useSkillList } from "@/hooks/queries/use-skill";
import { modelPickerValue } from "@/hooks/use-selectable-models";

import { AgentPreviewChat } from "./components/agent-preview-chat";
import { AvatarUploader } from "./components/avatar-uploader";
import { McpSelect, SkillSelect } from "./components/capability-selects";
import { CompositionInspector } from "./components/composition-inspector";
import { ToolPanel } from "./components/tool-panel";
import { DESCRIPTION_MAX } from "./routing-quality";

function SectionLabel({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground border-b pb-2.5 text-xs font-semibold tracking-widest uppercase">{label}</div>
  );
}

const MAX_HIGHLIGHTS = 3;

function HighlightsField({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation("chat");
  const [draft, setDraft] = useState("");
  const full = value.length >= MAX_HIGHLIGHTS;

  const commit = () => {
    const tag = draft.trim();
    if (tag.length === 0 || full || value.includes(tag)) {
      setDraft("");
      return;
    }
    onChange([...value, tag.slice(0, 24)]);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((tag) => (
            <span
              key={tag}
              className="border-border bg-muted/40 text-foreground/80 inline-flex items-center gap-1 rounded-full border py-1 pr-1.5 pl-2.5 text-xs"
            >
              {tag}
              <button
                type="button"
                onClick={() => onChange(value.filter((h) => h !== tag))}
                className="hover:bg-muted text-muted-foreground hover:text-foreground rounded-full p-0.5 transition-colors"
                aria-label={t("experts.editor.field.highlightsRemove", { tag })}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {!full && (
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit();
            }
          }}
          onBlur={commit}
          maxLength={24}
          placeholder={t("experts.editor.field.highlightsPlaceholder")}
        />
      )}
    </div>
  );
}

// ── Edit ──────────────────────────────────────────────────────────────────────

function ExpertEditContent({ agent }: { agent: AgentDetail }) {
  const { t } = useTranslation("chat");
  const { t: ts } = useTranslation("studio");
  const updateAgent = useUpdateAgent();
  const createChannel = useCreateChannel();
  const addMember = useAddChannelMember();
  const { data: models = [] } = useModelList();
  const { data: mcpData } = useMcpServerList();
  const { data: skillData } = useSkillList();

  const mcpServers = useMemo<McpServer[]>(() => [...(mcpData?.system ?? []), ...(mcpData?.user ?? [])], [mcpData]);
  const skills = useMemo<Skill[]>(() => [...(skillData?.system ?? []), ...(skillData?.user ?? [])], [skillData]);

  const [name, setName] = useState(agent.name);
  const [persona, setPersona] = useState(agent.persona ?? "");
  const [description, setDescription] = useState(agent.description ?? "");
  const [highlights, setHighlights] = useState<string[]>(agent.highlights ?? []);
  const [category, setCategory] = useState(agent.category ?? "general");
  const [modelId, setModelId] = useState(agent.modelId ?? "");
  const [avatar, setAvatar] = useState<string | null>(agent.avatar ?? null);
  const [isActive, setIsActive] = useState(agent.isActive);
  const [instructions, setInstructions] = useState(agent.instructions ?? "");
  const [tools, setTools] = useState<string[]>(() => {
    const assigned = Array.isArray(agent.tools) ? agent.tools : [];
    return assigned.includes("*") ? [] : assigned;
  });
  const [allTools, setAllTools] = useState(Array.isArray(agent.tools) && agent.tools.includes("*"));
  const [enabledSkills, setEnabledSkills] = useState<string[]>(agent.config?.skills ?? []);
  const [mcpServerIds, setMcpServerIds] = useState<string[]>(agent.config?.mcpServerIds ?? []);
  const advanced = useRef<Pick<AgentConfig, "temperature" | "topP" | "maxSteps" | "conversationStarters">>({
    temperature: agent.config?.temperature,
    topP: agent.config?.topP,
    maxSteps: agent.config?.maxSteps,
    conversationStarters: agent.config?.conversationStarters,
  });
  const [saveState, setSaveState] = useState<"idle" | "saving">("idle");
  const [modelOpen, setModelOpen] = useState(false);
  const [rightPanel, setRightPanel] = useState<"composition" | "preview">("composition");
  const [previewConversationId, setPreviewConversationId] = useState<string | null>(null);
  const [previewPending, setPreviewPending] = useState(false);

  useEffect(() => {
    setName(agent.name);
    setPersona(agent.persona ?? "");
    setDescription(agent.description ?? "");
    setHighlights(agent.highlights ?? []);
    setCategory(agent.category ?? "general");
    setModelId(agent.modelId ?? "");
    setAvatar(agent.avatar ?? null);
    setIsActive(agent.isActive);
    setInstructions(agent.instructions ?? "");
    const assigned = Array.isArray(agent.tools) ? agent.tools : [];
    setAllTools(assigned.includes("*"));
    setTools(assigned.includes("*") ? [] : assigned);
    setEnabledSkills(agent.config?.skills ?? []);
    setMcpServerIds(agent.config?.mcpServerIds ?? []);
    advanced.current = {
      temperature: agent.config?.temperature,
      topP: agent.config?.topP,
      maxSteps: agent.config?.maxSteps,
      conversationStarters: agent.config?.conversationStarters,
    };
  }, [agent.id]);

  const selectedModel = models.find((m) => m.slug === modelId) ?? null;
  const modelGroups = useMemo(() => {
    const byProvider = new Map<string, { slug: string; name: string; provider: string }[]>();
    for (const m of models) {
      const list = byProvider.get(m.provider) ?? [];
      list.push(m);
      byProvider.set(m.provider, list);
    }
    return [...byProvider.entries()].map(([provider, items]) => ({ provider, items }));
  }, [models]);

  const applySkills = (next: string[]) => {
    setEnabledSkills(next);
    if (next.length > 0 && !allTools && !tools.includes(TOOL_NAME_VIEW_SKILL)) {
      setTools((prev) => [...prev, TOOL_NAME_VIEW_SKILL]);
    }
  };
  const lockedToolKeys = enabledSkills.length > 0 ? [TOOL_NAME_VIEW_SKILL] : [];

  function save() {
    setSaveState("saving");
    const config: AgentConfig = { ...advanced.current };
    if (mcpServerIds.length > 0) config.mcpServerIds = mcpServerIds;
    if (enabledSkills.length > 0) config.skills = enabledSkills;
    const payloadTools = allTools ? ["*"] : tools;
    updateAgent.mutate(
      {
        idOrSlug: agent.id,
        data: {
          name: name.trim(),
          persona: persona.trim() || null,
          description: description.trim(),
          avatar,
          highlights: highlights.length > 0 ? highlights : null,
          category,
          modelId: modelId.length > 0 ? modelId : null,
          isActive,
          instructions: instructions.trim(),
          tools: payloadTools.length > 0 ? payloadTools : null,
          config,
        },
      },
      {
        onSuccess: () => {
          setSaveState("idle");
          toast.success(t("experts.editor.savedToast"));
        },
        onError: () => {
          setSaveState("idle");
          toast.error(t("experts.editor.saveError"));
        },
      },
    );
  }

  async function handleStartPreview() {
    setPreviewPending(true);
    try {
      const suffix = Math.random().toString(36).slice(2, 6);
      const slug = `${agent.slug}-${suffix}`.slice(0, CHANNEL_SLUG_MAX_LENGTH);
      const channelId = await createChannel.mutateAsync({ slug, name: agent.name });
      await addMember.mutateAsync({ channelId, data: { agentId: agent.id } });
      setPreviewConversationId(channelId);
      setRightPanel("preview");
    } catch {
      toast.error(ts("preview.createFailed"));
    } finally {
      setPreviewPending(false);
    }
  }

  const PANEL_LABELS = {
    composition: ts("editor.panels.composition"),
    preview: ts("editor.panels.preview"),
  } as const;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("experts.title"), href: "/teams/experts" },
              { label: name || t("experts.editor.editTitle") },
            ]}
          />
        }
        right={
          <SaveButton
            size="sm"
            pending={saveState === "saving"}
            onClick={save}
            label={t("experts.editor.save")}
            savingLabel={t("experts.editor.saving")}
          />
        }
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ScrollAreaShadow className="min-w-0 flex-1">
          <div className="mx-auto flex max-w-2xl flex-col gap-10 px-6 py-8">
            {/* For humans */}
            <section className="flex flex-col gap-5">
              <SectionLabel label={t("experts.editor.group.human")} />

              <div className="flex flex-col gap-1.5">
                <Label>{t("experts.editor.field.name")}</Label>
                <div className="flex items-center gap-3">
                  <AvatarUploader value={avatar} name={name} onChange={setAvatar} />
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("experts.editor.field.namePlaceholder")}
                    className="flex-1"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>{t("experts.editor.field.persona")}</Label>
                <p className="text-muted-foreground text-xs">{t("experts.editor.field.personaHint")}</p>
                <Input
                  value={persona}
                  onChange={(e) => setPersona(e.target.value)}
                  maxLength={50}
                  placeholder={t("experts.editor.field.personaPlaceholder")}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label>
                  {t("experts.editor.field.highlights")}
                  <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                    — {t("experts.editor.field.highlightsHint")}
                  </span>
                </Label>
                <HighlightsField value={highlights} onChange={setHighlights} />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label>{t("experts.editor.field.category")}</Label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {AGENT_CATEGORIES.map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {t(`agentCategory.${opt}`, { ns: "common" })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{t("experts.editor.field.model")}</Label>
                  <ModelSelector open={modelOpen} onOpenChange={setModelOpen}>
                    <ModelSelectorTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={modelOpen}
                        className="w-full justify-between px-3 font-normal"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {selectedModel && (
                            <ModelSelectorLogo className="size-3.5" provider={selectedModel.provider} />
                          )}
                          <span className="truncate">
                            {selectedModel ? selectedModel.name : t("experts.editor.field.modelDefault")}
                          </span>
                        </span>
                        <ChevronsUpDown className="text-muted-foreground size-3.5 shrink-0" />
                      </Button>
                    </ModelSelectorTrigger>
                    <ModelSelectorContent
                      side="bottom"
                      activeValue={
                        selectedModel ? modelPickerValue(selectedModel) : t("experts.editor.field.modelDefault")
                      }
                    >
                      <ModelSelectorInput placeholder={t("experts.editor.field.modelSearch")} />
                      <ModelSelectorList>
                        <ModelSelectorEmpty>{t("experts.editor.field.modelEmpty")}</ModelSelectorEmpty>
                        <ModelSelectorItem
                          value={t("experts.editor.field.modelDefault")}
                          onSelect={() => {
                            setModelId("");
                            setModelOpen(false);
                          }}
                          className={cn(modelId.length === 0 && "bg-primary/5")}
                        >
                          <ModelSelectorName className={cn(modelId.length === 0 && "text-primary font-medium")}>
                            {t("experts.editor.field.modelDefault")}
                          </ModelSelectorName>
                          {modelId.length === 0 && <CheckCheck className="text-primary size-4 shrink-0" />}
                        </ModelSelectorItem>
                        {modelGroups.map(({ provider, items }) => (
                          <ModelSelectorGroup
                            key={provider}
                            heading={
                              <span className="flex items-center gap-1.5">
                                <ModelSelectorLogo provider={provider} className="size-3.5" />
                                <span className="capitalize">{provider}</span>
                              </span>
                            }
                          >
                            {items.map((model) => {
                              const sel = modelId === model.slug;
                              return (
                                <ModelSelectorItem
                                  key={model.slug}
                                  value={modelPickerValue(model)}
                                  onSelect={() => {
                                    setModelId(model.slug);
                                    setModelOpen(false);
                                  }}
                                  className={cn(sel && "bg-primary/5")}
                                >
                                  <ModelSelectorName className={cn(sel && "text-primary font-medium")}>
                                    {model.name}
                                  </ModelSelectorName>
                                  {sel && <CheckCheck className="text-primary size-4 shrink-0" />}
                                </ModelSelectorItem>
                              );
                            })}
                          </ModelSelectorGroup>
                        ))}
                      </ModelSelectorList>
                    </ModelSelectorContent>
                  </ModelSelector>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3">
                <div>
                  <p className="text-sm font-medium">{t("experts.editor.field.active")}</p>
                  <p className="text-muted-foreground text-xs">{t("experts.editor.field.activeHint")}</p>
                </div>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </div>
            </section>

            {/* Lead-agent identity */}
            <section className="flex flex-col gap-5">
              <SectionLabel label={t("experts.editor.group.agent")} />

              <div className="flex flex-col gap-1.5">
                <Label>{t("experts.editor.field.handle")}</Label>
                <p className="text-muted-foreground text-xs">{t("experts.editor.field.handleLocked")}</p>
                <Input value={agent.slug} readOnly className="text-muted-foreground font-mono text-sm" />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <Label>{t("experts.editor.field.description")}</Label>
                  <span
                    className={cn(
                      "text-xs tabular-nums",
                      description.length > DESCRIPTION_MAX ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {description.length}/{DESCRIPTION_MAX}
                  </span>
                </div>
                <p className="text-muted-foreground text-xs">{t("experts.editor.field.descriptionHint")}</p>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  className="resize-y text-sm"
                  placeholder={t("experts.editor.field.descriptionPlaceholder")}
                />
              </div>
            </section>

            {/* Instructions */}
            <section className="flex flex-col gap-4">
              <SectionLabel label={t("experts.editor.step.instructions.title")} />
              <Textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder={t("experts.editor.instructions.placeholder")}
                className="min-h-[320px] resize-y font-mono text-sm leading-relaxed"
              />
            </section>

            {/* Capabilities */}
            <section className="flex flex-col gap-5 pb-16">
              <SectionLabel label={t("experts.editor.step.capabilities.title")} />
              <ToolPanel
                tools={tools}
                allTools={allTools}
                lockedKeys={lockedToolKeys}
                onChange={(next) => {
                  setTools(next.tools);
                  setAllTools(next.allTools);
                }}
              />
              <div className="flex flex-col gap-1.5">
                <Label>{t("experts.editor.field.skills")}</Label>
                <p className="text-muted-foreground text-xs">{t("experts.editor.skills.hint")}</p>
                <SkillSelect
                  skills={skills.map((s) => ({ name: s.name, description: s.description }))}
                  selected={enabledSkills}
                  onChange={applySkills}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{t("experts.editor.field.mcp")}</Label>
                <p className="text-muted-foreground text-xs">{t("experts.editor.mcp.hint")}</p>
                <McpSelect servers={mcpServers} selected={mcpServerIds} onChange={setMcpServerIds} />
              </div>
            </section>
          </div>
        </ScrollAreaShadow>

        {/* Right: 2-tab panel */}
        <div className="flex w-[340px] shrink-0 flex-col overflow-hidden border-l">
          <div className="flex shrink-0 items-center border-b">
            {(["composition", "preview"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  if (p === "preview" && !previewConversationId) {
                    void handleStartPreview();
                  } else {
                    setRightPanel(p);
                  }
                }}
                className={cn(
                  "border-b-2 px-3 py-2 text-xs font-medium transition-colors",
                  rightPanel === p
                    ? "border-primary text-foreground"
                    : "text-muted-foreground hover:text-foreground border-transparent",
                )}
              >
                {PANEL_LABELS[p]}
              </button>
            ))}
          </div>

          {rightPanel === "composition" && (
            <ScrollAreaShadow className="min-h-0 flex-1">
              <div className="p-4">
                <CompositionInspector
                  agent={{ ...agent, tools: allTools ? ["*"] : tools }}
                  instructions={instructions}
                  onEnableTool={(key) => {
                    if (!allTools) setTools((prev) => (prev.includes(key) ? prev : [...prev, key]));
                  }}
                />
              </div>
            </ScrollAreaShadow>
          )}
          {rightPanel === "preview" && previewConversationId && (
            <AgentPreviewChat conversationId={previewConversationId} />
          )}
          {rightPanel === "preview" && !previewConversationId && (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8">
              <MessageSquare className="text-muted-foreground size-8 opacity-30" />
              <p className="text-muted-foreground text-sm">{ts("preview.empty")}</p>
              <Button size="sm" variant="outline" disabled={previewPending} onClick={() => void handleStartPreview()}>
                {previewPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                {previewPending ? ts("preview.creating") : ts("preview.tryIt")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Loader ────────────────────────────────────────────────────────────────────

function ExpertEditLoader({ id }: { id: string }) {
  const { t } = useTranslation("chat");
  const { data: agent, isLoading, isError } = useAgent(id);

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <Loader2 aria-label={t("experts.editor.loading")} className="text-muted-foreground size-6 animate-spin" />
      </div>
    );
  }
  if (isError || !agent) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <p className="text-muted-foreground text-sm">{t("experts.editor.notFound")}</p>
      </div>
    );
  }
  return <ExpertEditContent agent={agent} />;
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function ExpertEditorPage({ id }: { id: string }) {
  return <ExpertEditLoader id={id} />;
}
