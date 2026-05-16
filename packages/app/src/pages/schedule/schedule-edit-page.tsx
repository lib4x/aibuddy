import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  Bot,
  CalendarClock,
  ChevronDown,
  Globe,
  Loader2,
  MessageSquare,
  Settings2,
  ShieldAlert,
  Tag,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useParams } from "react-router-dom";

import { presetToCron, type CronPreset, type CronPresetData } from "@zapvol/common";
import type { DraftScheduleInput } from "@zapvol/common/tools/draft-schedule.tool";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateSchedule, useScheduleDetail, useUpdateSchedule } from "@/hooks/queries/use-schedule";

import { CronPicker, type CronPickerValue } from "./components/cron-picker";
import { TimezoneCombobox } from "./components/timezone-combobox";

const DEFAULT_TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";
const DEFAULT_PRESET: CronPreset = "daily";
const DEFAULT_PRESET_DATA: CronPresetData = { time: "09:00" };

export function ScheduleEditPage() {
  const { id } = useParams<{ id: string }>();
  const editMode = !!id;
  return editMode ? <EditMode id={id!} /> : <CreateMode />;
}

/**
 * Reads `location.state.draft` if the user landed here from a `draft_schedule`
 * HITL card's [完整编辑] button — the form is pre-filled with the agent's
 * proposal so the user can tweak before saving.
 */
function readDraftFromState(state: unknown): DraftScheduleInput | null {
  if (!state || typeof state !== "object") return null;
  const d = (state as { draft?: unknown }).draft;
  if (!d || typeof d !== "object") return null;
  return d as DraftScheduleInput;
}

function CreateMode() {
  const { t } = useTranslation("schedule");
  const create = useCreateSchedule();
  const navigate = useNavigate();
  const location = useLocation();

  // Captured once on mount — router state is one-shot prefill, not reactive.
  const [draft] = useState(() => readDraftFromState(location.state));

  const [name, setName] = useState(draft?.name ?? "");
  const [agentId, setAgentId] = useState(draft?.agentId ?? "");
  const [prompt, setPrompt] = useState(draft?.prompt ?? "");
  const [timezone, setTimezone] = useState(draft?.timezone ?? DEFAULT_TZ);
  const [failureThreshold, setFailureThreshold] = useState<string>(
    draft?.failureThreshold != null ? String(draft.failureThreshold) : "",
  );
  const [cron, setCron] = useState<CronPickerValue>(() => {
    if (!draft) {
      return {
        cronExpr: presetToCron(DEFAULT_PRESET, DEFAULT_PRESET_DATA),
        cronPreset: DEFAULT_PRESET,
        cronPresetData: DEFAULT_PRESET_DATA,
      };
    }
    if (draft.cronPreset === "custom") {
      return { cronExpr: draft.cronExpr ?? "", cronPreset: "custom", cronPresetData: {} };
    }
    return {
      cronExpr: presetToCron(draft.cronPreset, draft.cronPresetData ?? {}),
      cronPreset: draft.cronPreset,
      cronPresetData: draft.cronPresetData ?? {},
    };
  });

  function submit() {
    create.mutate(
      {
        name,
        agentId,
        prompt,
        timezone,
        cronExpr: cron.cronExpr,
        cronPreset: cron.cronPreset,
        cronPresetData: cron.cronPresetData,
        enabled: true,
        failureThreshold: parseFailureThreshold(failureThreshold),
      },
      { onSuccess: () => navigate("/schedules") },
    );
  }

  const canSubmit = !!(name.trim() && agentId && prompt.trim() && cron.cronExpr.trim());

  return (
    <Form
      title={t("newSchedule")}
      submitLabel={t("form.create")}
      submitting={create.isPending}
      canSubmit={canSubmit}
      onSubmit={submit}
      onCancel={() => navigate("/schedules")}
      name={name}
      onNameChange={setName}
      agentId={agentId}
      onAgentIdChange={setAgentId}
      prompt={prompt}
      onPromptChange={setPrompt}
      timezone={timezone}
      onTimezoneChange={setTimezone}
      failureThreshold={failureThreshold}
      onFailureThresholdChange={setFailureThreshold}
      cron={cron}
      onCronChange={setCron}
    />
  );
}

function parseFailureThreshold(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 100) return null;
  return n;
}

function EditMode({ id }: { id: string }) {
  const { t } = useTranslation("schedule");
  const detail = useScheduleDetail(id);
  const update = useUpdateSchedule();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TZ);
  const [failureThreshold, setFailureThreshold] = useState<string>("");
  const [cron, setCron] = useState<CronPickerValue>({
    cronExpr: "",
    cronPreset: "daily",
    cronPresetData: {},
  });

  useEffect(() => {
    if (!detail.data) return;
    setName(detail.data.name);
    setAgentId(detail.data.agentId);
    setPrompt(detail.data.prompt);
    setTimezone(detail.data.timezone);
    setFailureThreshold(detail.data.failureThreshold == null ? "" : String(detail.data.failureThreshold));
    setCron({
      cronExpr: detail.data.cronExpr,
      cronPreset: detail.data.cronPreset,
      cronPresetData: detail.data.cronPresetData ?? {},
    });
  }, [detail.data]);

  function submit() {
    update.mutate(
      {
        id,
        data: {
          name,
          agentId,
          prompt,
          timezone,
          cronExpr: cron.cronExpr,
          cronPreset: cron.cronPreset,
          cronPresetData: cron.cronPresetData,
          failureThreshold: parseFailureThreshold(failureThreshold),
        },
      },
      { onSuccess: () => navigate("/schedules") },
    );
  }

  const canSubmit = !!(name.trim() && agentId && prompt.trim() && cron.cronExpr.trim());

  if (detail.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  return (
    <Form
      title={detail.data?.name ?? t("title")}
      submitLabel={t("form.save")}
      submitting={update.isPending}
      canSubmit={canSubmit}
      onSubmit={submit}
      onCancel={() => navigate("/schedules")}
      name={name}
      onNameChange={setName}
      agentId={agentId}
      onAgentIdChange={setAgentId}
      prompt={prompt}
      onPromptChange={setPrompt}
      timezone={timezone}
      onTimezoneChange={setTimezone}
      failureThreshold={failureThreshold}
      onFailureThresholdChange={setFailureThreshold}
      cron={cron}
      onCronChange={setCron}
    />
  );
}

interface FormProps {
  title: string;
  submitLabel: string;
  submitting: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  name: string;
  onNameChange: (v: string) => void;
  agentId: string;
  onAgentIdChange: (v: string) => void;
  prompt: string;
  onPromptChange: (v: string) => void;
  timezone: string;
  onTimezoneChange: (v: string) => void;
  failureThreshold: string;
  onFailureThresholdChange: (v: string) => void;
  cron: CronPickerValue;
  onCronChange: (v: CronPickerValue) => void;
}

function Form(p: FormProps) {
  const { t } = useTranslation("schedule");
  const agents = useAgentList();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<h1 className="truncate text-sm font-semibold">{p.title}</h1>}
        right={
          <>
            <Button size="sm" variant="ghost" onClick={p.onCancel}>
              {t("form.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={!p.canSubmit || p.submitting}
              onClick={() => {
                if (p.canSubmit && !p.submitting) p.onSubmit();
              }}
            >
              {p.submitting ? (
                <>
                  <Loader2 className="animate-spin" />
                  {t("form.saving")}
                </>
              ) : (
                p.submitLabel
              )}
            </Button>
          </>
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <form
            className="mx-auto max-w-3xl space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (p.canSubmit && !p.submitting) p.onSubmit();
            }}
          >
            <Section icon={Tag} title={t("form.name")} htmlFor="schedule-name">
              <Input
                id="schedule-name"
                value={p.name}
                onChange={(e) => p.onNameChange(e.target.value)}
                placeholder={t("form.namePlaceholder")}
                maxLength={100}
              />
            </Section>

            <Section icon={Bot} title={t("form.agent")}>
              <AgentSelect agents={agents.data ?? []} value={p.agentId} onChange={p.onAgentIdChange} />
            </Section>

            <Section icon={MessageSquare} title={t("form.prompt")} htmlFor="schedule-prompt">
              <Textarea
                id="schedule-prompt"
                value={p.prompt}
                onChange={(e) => p.onPromptChange(e.target.value)}
                placeholder={t("form.promptPlaceholder")}
                rows={5}
                maxLength={8000}
              />
            </Section>

            <Section icon={CalendarClock} title={t("form.trigger")}>
              <CronPicker value={p.cron} onChange={p.onCronChange} timezone={p.timezone} />
            </Section>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 text-sm font-medium transition-colors"
                >
                  <Settings2 className="size-4" />
                  <span>{t("form.advanced")}</span>
                  <ChevronDown className={cn("size-4 transition-transform", advancedOpen && "rotate-180")} />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="space-y-4 pt-4">
                  <Section icon={Globe} title={t("form.timezone")} htmlFor="schedule-tz">
                    <TimezoneCombobox id="schedule-tz" value={p.timezone} onChange={p.onTimezoneChange} />
                  </Section>

                  <Section
                    icon={ShieldAlert}
                    title={t("form.failureThreshold")}
                    htmlFor="schedule-failure-threshold"
                    hint={t("form.failureThresholdHint")}
                  >
                    <Input
                      id="schedule-failure-threshold"
                      type="number"
                      min={1}
                      max={100}
                      value={p.failureThreshold}
                      onChange={(e) => p.onFailureThresholdChange(e.target.value)}
                      placeholder="5"
                    />
                  </Section>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </form>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

interface SectionProps {
  icon: ComponentType<{ className?: string }>;
  title: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}

function Section({ icon: Icon, title, htmlFor, hint, children }: SectionProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        <Icon className="size-3.5" />
        {title}
      </Label>
      {children}
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

interface AgentSelectAgent {
  id: string;
  name: string;
  avatar: string | null;
}

/**
 * Renders the selected agent in the trigger explicitly: Radix Select's
 * auto-mirror of SelectItem children only handles plain text reliably,
 * so Avatar + name in the trigger flickers post-save without this.
 */
function AgentSelect({
  agents,
  value,
  onChange,
}: {
  agents: AgentSelectAgent[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation("schedule");
  const selected = agents.find((a) => a.id === value);

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full">
        {selected ? (
          <span className="flex min-w-0 items-center gap-2">
            <AgentAvatar name={selected.name} avatar={selected.avatar} size="sm" />
            <span className="truncate">{selected.name}</span>
          </span>
        ) : (
          <SelectValue placeholder={t("form.agentPlaceholder")} />
        )}
      </SelectTrigger>
      <SelectContent matchTriggerWidth>
        {agents.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            <AgentAvatar name={a.name} avatar={a.avatar} size="sm" />
            <span>{a.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
