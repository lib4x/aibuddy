import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, ChevronsUpDown, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { AgentConfig, McpServer, Skill } from "@aibuddy/common";
import { AGENT_CATEGORIES, TOOL_NAME_VIEW_SKILL } from "@aibuddy/common";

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
import { PanelCard } from "@/components/layout/panel-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/context/router-context";
import { useAgent, useAgentList, useCreateAgent, useUpdateAgent } from "@/hooks/queries/use-agent";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useModelList } from "@/hooks/queries/use-model";
import { useSkillList } from "@/hooks/queries/use-skill";
import { modelPickerValue } from "@/hooks/use-selectable-models";
import { useToolMetas } from "@/hooks/use-tool-meta";

import { AvatarUploader } from "./components/avatar-uploader";
import { McpSelect, SkillSelect } from "./components/capability-selects";
import { FieldShell, FormSection, StepIntro } from "./components/editor-primitives";
import { InstructionPanel } from "./components/instruction-panel";
import { PreflightPanel } from "./components/preflight-panel";
import { RoutingProbePanel } from "./components/routing-probe-panel";
import { StepRail, type StepRailItem } from "./components/step-rail";
import { ToolPanel } from "./components/tool-panel";
import { computeInstructionStructure } from "./instruction-structure";
import { computeDescriptionQuality, DESCRIPTION_MAX, type RoutingCandidate } from "./routing-quality";

/**
 * Expert editor — create + edit one subagent, in the four steps a subagent
 * actually consists of:
 *
 *   01 identity      slug + description — the ONLY thing loaded into the lead
 *                    agent; it is a routing condition, not a bio. Display name
 *                    and avatar are for humans and never reach the model.
 *   02 instructions  the system prompt — one document, authored freely.
 *   03 capabilities  which platform tools it may reach for (selection only).
 *   04 pre-flight    what this configuration will do, and plain-language
 *                    corrections that land back in the instruction document.
 *
 * When the lead agent delegates is NOT configured here — the lead agent decides
 * that from the description at runtime.
 */

const STEP_IDS = ["identity", "instructions", "capabilities", "preflight"] as const;
type StepId = (typeof STEP_IDS)[number];

const SLUG_RE = /^[a-z0-9-]{2,50}$/;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function ExpertEditorPage({
  id,
  returnTo,
}: {
  id?: string;
  /** Breadcrumb root + where cancel / success navigate. Admin passes its own. */
  returnTo?: { href: string; label: string };
}) {
  const mode = id === undefined ? "create" : "edit";
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const back = returnTo ?? { href: "/teams/experts", label: t("experts.title") };

  const { data: agent, isLoading } = useAgent(id ?? "");
  const { data: agentList } = useAgentList();
  const { data: models = [] } = useModelList();
  const { data: mcpData } = useMcpServerList();
  const { data: skillData } = useSkillList();
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const toolMetas = useToolMetas();

  const mcpServers = useMemo<McpServer[]>(() => [...(mcpData?.system ?? []), ...(mcpData?.user ?? [])], [mcpData]);
  const skills = useMemo<Skill[]>(() => [...(skillData?.system ?? []), ...(skillData?.user ?? [])], [skillData]);

  const [stepIndex, setStepIndex] = useState(0);
  const [name, setName] = useState("");
  const [persona, setPersona] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [highlights, setHighlights] = useState<string[]>([]);
  const [category, setCategory] = useState("general");
  const [modelId, setModelId] = useState("");
  const [instructions, setInstructions] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [allTools, setAllTools] = useState(false);
  const [enabledSkills, setEnabledSkills] = useState<string[]>([]);
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([]);
  const [avatar, setAvatar] = useState<string | null>(null);
  /** Config this editor doesn't surface but must not drop on save. */
  const advanced = useRef<Pick<AgentConfig, "temperature" | "topP" | "maxSteps" | "conversationStarters">>({});

  useEffect(() => {
    if (mode !== "edit" || agent === undefined) return;
    setName(agent.name);
    setPersona(agent.persona ?? "");
    setSlug(agent.slug);
    setDescription(agent.description ?? "");
    setHighlights(agent.highlights ?? []);
    setCategory(agent.category ?? "general");
    setModelId(agent.modelId ?? "");
    setInstructions(agent.instructions ?? "");
    const assigned = Array.isArray(agent.tools) ? agent.tools : [];
    setAllTools(assigned.includes("*"));
    setTools(assigned.includes("*") ? [] : assigned);
    setEnabledSkills(agent.config?.skills ?? []);
    setMcpServerIds(agent.config?.mcpServerIds ?? []);
    setAvatar(agent.avatar ?? null);
    advanced.current = {
      temperature: agent.config?.temperature,
      topP: agent.config?.topP,
      maxSteps: agent.config?.maxSteps,
      conversationStarters: agent.config?.conversationStarters,
    };
  }, [mode, agent]);

  // The slug tracks the display name until the user edits it by hand.
  useEffect(() => {
    if (mode === "create" && !slugTouched) setSlug(slugify(name));
  }, [name, slugTouched, mode]);

  /** Every OTHER expert the lead agent can see — the field this one competes in. */
  const siblings = useMemo<RoutingCandidate[]>(
    () =>
      (agentList ?? [])
        .filter((candidate) => candidate.id !== id && candidate.isActive)
        .map((candidate) => ({ id: candidate.id, slug: candidate.slug, description: candidate.description ?? "" })),
    [agentList, id],
  );

  const quality = useMemo(() => computeDescriptionQuality(description, siblings), [description, siblings]);
  const structure = useMemo(() => computeInstructionStructure(instructions), [instructions]);
  const highRiskToolCount = useMemo(
    () => toolMetas.filter((meta) => meta.riskLevel === "high" && (allTools || tools.includes(meta.key))).length,
    [toolMetas, tools, allTools],
  );
  const toolCount = allTools ? toolMetas.length : tools.length;

  /** Skills only work when the expert can read them, so `view_skill` rides along. */
  const applySkills = (next: string[]) => {
    setEnabledSkills(next);
    if (next.length > 0 && !allTools && !tools.includes(TOOL_NAME_VIEW_SKILL)) {
      setTools((previous) => [...previous, TOOL_NAME_VIEW_SKILL]);
    }
  };
  const lockedToolKeys = enabledSkills.length > 0 ? [TOOL_NAME_VIEW_SKILL] : [];

  const validSlug = SLUG_RE.test(slug);
  const stepValid = (step: StepId): boolean => {
    if (step === "identity")
      return name.trim().length > 0 && description.trim().length > 0 && (mode === "edit" || validSlug);
    if (step === "instructions") return structure.present.role && structure.present.steps;
    return true;
  };
  const allValid = stepValid("identity") && stepValid("instructions");

  const railItems: StepRailItem[] = STEP_IDS.map((step, index) => ({
    id: step,
    title: t(`experts.editor.step.${step}.title`),
    sub: t(`experts.editor.step.${step}.sub`),
    done: step === "capabilities" ? toolCount > 0 : step === "preflight" ? allValid && toolCount > 0 : stepValid(step),
    reachable: mode === "edit" || STEP_IDS.slice(0, index).every(stepValid),
  }));

  const completionParts = [
    name.trim().length > 0,
    validSlug,
    description.trim().length > 0,
    quality.checks.every((check) => check.ok),
    structure.present.role,
    structure.present.steps,
    structure.present.guard,
    structure.present.output,
    structure.present.fallback,
    toolCount > 0,
  ];
  const completion = Math.round((completionParts.filter(Boolean).length / completionParts.length) * 100);
  const gapSummary = allValid
    ? t("experts.editor.rail.ready")
    : t("experts.editor.rail.missing", {
        parts: [
          ...(name.trim().length === 0 ? [t("experts.editor.field.name")] : []),
          ...(description.trim().length === 0 ? [t("experts.editor.field.description")] : []),
          ...structure.missing.map((part) => t(`experts.editor.blockHeading.${part}`)),
        ]
          .slice(0, 3)
          .join(t("experts.editor.rail.separator")),
      });

  const submit = () => {
    if (!allValid) return;
    const config: AgentConfig = { ...advanced.current };
    if (mcpServerIds.length > 0) config.mcpServerIds = mcpServerIds;
    if (enabledSkills.length > 0) config.skills = enabledSkills;
    const payloadTools = allTools ? ["*"] : tools;

    if (mode === "create") {
      createAgent.mutate(
        {
          slug,
          name: name.trim(),
          persona: persona.trim() || undefined,
          description: description.trim(),
          avatar: avatar ?? undefined,
          highlights: highlights.length > 0 ? highlights : undefined,
          category,
          modelId: modelId.length > 0 ? modelId : undefined,
          instructions: instructions.trim(),
          tools: payloadTools.length > 0 ? payloadTools : undefined,
          config,
        },
        {
          onSuccess: (created) => {
            toast.success(t("experts.editor.createdToast", { name: created.name }));
            navigate(back.href);
          },
        },
      );
      return;
    }
    if (agent === undefined) return;
    updateAgent.mutate(
      {
        idOrSlug: agent.id,
        data: {
          name: name.trim(),
          persona: persona.trim() || null,
          description: description.trim(),
          avatar: avatar,
          highlights: highlights.length > 0 ? highlights : null,
          category,
          modelId: modelId.length > 0 ? modelId : null,
          instructions: instructions.trim(),
          tools: payloadTools.length > 0 ? payloadTools : null,
          config,
        },
      },
      {
        onSuccess: () => {
          toast.success(t("experts.editor.savedToast"));
          navigate(back.href);
        },
      },
    );
  };

  const pending = createAgent.isPending || updateAgent.isPending;
  const step = STEP_IDS[stepIndex];
  const isLast = stepIndex === STEP_IDS.length - 1;

  if (mode === "edit" && isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <Loader2 aria-label={t("experts.editor.loading")} className="text-muted-foreground size-6 animate-spin" />
      </div>
    );
  }
  if (mode === "edit" && agent === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <p className="text-muted-foreground text-sm">{t("experts.editor.notFound")}</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: back.label, href: back.href },
              { label: mode === "create" ? t("experts.editor.newTitle") : name || t("experts.editor.editTitle") },
            ]}
          />
        }
      />

      <PanelCard>
        <StepRail
          items={railItems}
          currentIndex={stepIndex}
          completion={completion}
          gapSummary={gapSummary}
          onJump={setStepIndex}
        />

        <div className="bg-muted/30 flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
              <StepIntro title={t(`experts.editor.step.${step}.lead`)} />

              {/* Editor left, live check panel right — the checks read what you type. */}
              {step === "identity" && (
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
                  <IdentityStep
                    name={name}
                    persona={persona}
                    slug={slug}
                    slugLocked={mode === "edit"}
                    validSlug={validSlug}
                    description={description}
                    descriptionLength={quality.charCount}
                    highlights={highlights}
                    category={category}
                    modelId={modelId}
                    avatar={avatar}
                    models={models.map((model) => ({ slug: model.slug, name: model.name, provider: model.provider }))}
                    onAvatar={setAvatar}
                    onName={setName}
                    onPersona={setPersona}
                    onSlug={(next) => {
                      setSlugTouched(true);
                      setSlug(slugify(next));
                    }}
                    onDescription={setDescription}
                    onHighlights={setHighlights}
                    onCategory={setCategory}
                    onModel={setModelId}
                  />
                  <RoutingProbePanel
                    self={{
                      id: id ?? "draft",
                      slug: slug.length > 0 ? slug : t("experts.editor.slugFallback"),
                      description,
                    }}
                    siblings={siblings}
                    quality={quality}
                  />
                </div>
              )}

              {step === "instructions" && (
                <InstructionPanel value={instructions} onChange={setInstructions} structure={structure} />
              )}

              {step === "capabilities" && (
                <div className="flex flex-col gap-5">
                  <FormSection label={t("experts.editor.step.capabilities.title")}>
                    <ToolPanel
                      tools={tools}
                      allTools={allTools}
                      lockedKeys={lockedToolKeys}
                      onChange={(next) => {
                        setTools(next.tools);
                        setAllTools(next.allTools);
                      }}
                    />
                  </FormSection>
                  <FormSection label={t("experts.editor.field.skills")}>
                    <p className="text-muted-foreground mb-4 text-xs leading-relaxed">
                      {t("experts.editor.skills.hint")}
                    </p>
                    <SkillSelect
                      skills={skills.map((skill) => ({ name: skill.name, description: skill.description }))}
                      selected={enabledSkills}
                      onChange={applySkills}
                    />
                  </FormSection>
                  <FormSection label={t("experts.editor.field.mcp")}>
                    <p className="text-muted-foreground mb-4 text-xs leading-relaxed">{t("experts.editor.mcp.hint")}</p>
                    <McpSelect servers={mcpServers} selected={mcpServerIds} onChange={setMcpServerIds} />
                  </FormSection>
                </div>
              )}

              {step === "preflight" && (
                <PreflightPanel
                  structure={structure}
                  toolCount={toolCount}
                  highRiskToolCount={highRiskToolCount}
                  onJumpToStep={setStepIndex}
                />
              )}
            </div>
          </div>

          {/* Sticky action bar — stays with the content column so it never drifts
              on horizontal scroll and is always reachable without scrolling. */}
          <div className="bg-card sticky bottom-0 border-t px-6 py-2.5">
            <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={stepIndex === 0}
                onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              >
                {t("experts.editor.back")}
              </Button>
              <div className="flex items-center gap-3">
                {isLast ? (
                  <SaveButton
                    size="sm"
                    pending={pending}
                    disabled={!allValid}
                    onClick={submit}
                    label={mode === "create" ? t("experts.editor.create") : t("experts.editor.save")}
                    savingLabel={t("experts.editor.saving")}
                  />
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!stepValid(step)}
                    onClick={() => setStepIndex((prev) => Math.min(STEP_IDS.length - 1, prev + 1))}
                  >
                    {t("experts.editor.next")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </PanelCard>
    </div>
  );
}

/**
 * Identity step — split by READER, because that split is the whole point: the
 * top group is for humans (display name, category, model), the bottom group is
 * what the lead agent reads (slug + description).
 */
function IdentityStep({
  name,
  persona,
  slug,
  slugLocked,
  validSlug,
  description,
  descriptionLength,
  highlights,
  category,
  modelId,
  avatar,
  models,
  onAvatar,
  onName,
  onPersona,
  onSlug,
  onDescription,
  onHighlights,
  onCategory,
  onModel,
}: {
  name: string;
  persona: string;
  slug: string;
  slugLocked: boolean;
  validSlug: boolean;
  description: string;
  descriptionLength: number;
  highlights: string[];
  category: string;
  modelId: string;
  avatar: string | null;
  models: readonly { slug: string; name: string; provider: string }[];
  onAvatar: (next: string | null) => void;
  onName: (next: string) => void;
  onPersona: (next: string) => void;
  onSlug: (next: string) => void;
  onDescription: (next: string) => void;
  onHighlights: (next: string[]) => void;
  onCategory: (next: string) => void;
  onModel: (next: string) => void;
}) {
  const { t } = useTranslation("chat");
  const [modelOpen, setModelOpen] = useState(false);
  const selectedModel = models.find((model) => model.slug === modelId) ?? null;
  const modelGroups = useMemo(() => {
    const byProvider = new Map<string, { slug: string; name: string; provider: string }[]>();
    for (const model of models) {
      const list = byProvider.get(model.provider) ?? [];
      list.push(model);
      byProvider.set(model.provider, list);
    }
    return [...byProvider.entries()].map(([provider, items]) => ({ provider, items }));
  }, [models]);

  return (
    <div className="flex flex-col gap-5">
      <FormSection label={t("experts.editor.group.human")}>
        <div className="flex flex-col gap-5">
          <FieldShell
            id="expert-name"
            label={t("experts.editor.field.name")}
            hint={t("experts.editor.field.nameHint")}
            required
          >
            {/* Avatar sits on the input's row (not the whole field) so the two align. */}
            <div className="flex items-center gap-3">
              <AvatarUploader value={avatar} name={name} onChange={onAvatar} />
              <Input
                id="expert-name"
                value={name}
                onChange={(event) => onName(event.target.value)}
                aria-describedby="expert-name-hint"
                aria-invalid={name.trim().length === 0}
                placeholder={t("experts.editor.field.namePlaceholder")}
                className="flex-1"
              />
            </div>
          </FieldShell>
          <FieldShell
            id="expert-persona"
            label={t("experts.editor.field.persona")}
            hint={t("experts.editor.field.personaHint")}
          >
            <Input
              id="expert-persona"
              value={persona}
              onChange={(event) => onPersona(event.target.value)}
              aria-describedby="expert-persona-hint"
              maxLength={50}
              placeholder={t("experts.editor.field.personaPlaceholder")}
            />
          </FieldShell>
          <FieldShell
            id="expert-highlights"
            label={t("experts.editor.field.highlights")}
            hint={t("experts.editor.field.highlightsHint")}
          >
            <HighlightsField value={highlights} onChange={onHighlights} />
          </FieldShell>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldShell id="expert-category" label={t("experts.editor.field.category")}>
              <Select value={category} onValueChange={onCategory}>
                <SelectTrigger id="expert-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {AGENT_CATEGORIES.map((option) => (
                    <SelectItem key={option} value={option}>
                      {t(`agentCategory.${option}`, { ns: "common" })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldShell>
            <FieldShell id="expert-model" label={t("experts.editor.field.model")}>
              {/* Same model picker the task composer uses — reuse, don't reinvent. */}
              <ModelSelector open={modelOpen} onOpenChange={setModelOpen}>
                <ModelSelectorTrigger asChild>
                  <Button
                    id="expert-model"
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={modelOpen}
                    className="w-full justify-between px-3 font-normal"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {selectedModel && <ModelSelectorLogo className="size-3.5" provider={selectedModel.provider} />}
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
                        onModel("");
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
                          const isSelected = modelId === model.slug;
                          return (
                            <ModelSelectorItem
                              key={model.slug}
                              value={modelPickerValue(model)}
                              onSelect={() => {
                                onModel(model.slug);
                                setModelOpen(false);
                              }}
                              className={cn(isSelected && "bg-primary/5")}
                            >
                              <ModelSelectorName className={cn(isSelected && "text-primary font-medium")}>
                                {model.name}
                              </ModelSelectorName>
                              {isSelected && <CheckCheck className="text-primary size-4 shrink-0" />}
                            </ModelSelectorItem>
                          );
                        })}
                      </ModelSelectorGroup>
                    ))}
                  </ModelSelectorList>
                </ModelSelectorContent>
              </ModelSelector>
            </FieldShell>
          </div>
        </div>
      </FormSection>

      <FormSection label={t("experts.editor.group.agent")}>
        <div className="flex flex-col gap-5">
          <FieldShell
            id="expert-slug"
            label={t("experts.editor.field.handle")}
            hint={slugLocked ? t("experts.editor.field.handleLocked") : t("experts.editor.field.handleHint")}
            required
          >
            <Input
              id="expert-slug"
              value={slug}
              disabled={slugLocked}
              onChange={(event) => onSlug(event.target.value)}
              aria-describedby="expert-slug-hint"
              aria-invalid={!validSlug}
              className="font-mono text-xs"
              placeholder="tech-screening"
            />
            {!slugLocked && !validSlug && slug.length > 0 && (
              <p className="text-destructive text-xs">{t("experts.editor.err.slug")}</p>
            )}
          </FieldShell>
          <FieldShell
            id="expert-description"
            label={t("experts.editor.field.description")}
            hint={t("experts.editor.field.descriptionHint")}
            required
          >
            <Textarea
              id="expert-description"
              value={description}
              onChange={(event) => onDescription(event.target.value)}
              rows={4}
              maxLength={DESCRIPTION_MAX * 2}
              aria-describedby="expert-description-hint expert-description-count"
              aria-invalid={description.trim().length === 0}
              className="resize-y text-sm"
              placeholder={t("experts.editor.field.descriptionPlaceholder")}
            />
            <p id="expert-description-count" className="text-muted-foreground text-right text-xs" aria-live="polite">
              {t("experts.editor.field.descriptionCount", { count: descriptionLength, max: DESCRIPTION_MAX })}
            </p>
          </FieldShell>
        </div>
      </FormSection>
    </div>
  );
}

/**
 * Highlights editor — up to 3 curated value tags (职位搜索 / 简历定制 …). These are
 * what the catalogue card + detail show instead of the internal tool/skill makeup,
 * so they are human copy, not config. Enter (or comma) commits a tag; the × removes.
 */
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
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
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
