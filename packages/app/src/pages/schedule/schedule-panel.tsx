/**
 * Right-hand panel of the schedules master-detail view. Two entry points:
 *
 *   - `SchedulePanel`      — an existing schedule. Detail IS edit: every field is
 *                            inline-editable and autosaves (selects commit on
 *                            change, text commits on blur, cron debounced). Below
 *                            the config sits the health strip + run history.
 *   - `ScheduleDraftPanel` — the create draft. Same field layout, no autosave;
 *                            a footer [Create] button persists once, then the
 *                            router lands on the fresh schedule's panel.
 *
 * The shared field body (`ScheduleFields`) is the seam both reuse.
 */

import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, EllipsisVertical, Eye, Loader2, Play, Settings2, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { presetToCron, type CronPreset, type CronPresetData, type PlanningMode } from "@aibuddy/common";
import type { DraftScheduleInput } from "@aibuddy/common/tools/draft-schedule.tool";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { PLANNING_MODE_METAS } from "@/components/message/agent-input/planning-mode-selector";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  useCreateSchedule,
  useRemoveSchedule,
  useRunScheduleNow,
  useScheduleDetail,
  useScheduleRuns,
  useToggleSchedule,
  useUpdateSchedule,
} from "@/hooks/queries/use-schedule";
import { useSelectedPlanningMode } from "@/stores/task-ui-store";

import { CronPicker, type CronPickerValue } from "./components/cron-picker";
import { getCronSummary } from "./components/cron-summary";
import { ScheduleModelSelect, type ScheduleModel } from "./components/model-select";
import { HealthSparkline, Last7Days, RunHistory, RUNS_CAP, SectionLabel } from "./components/schedule-history";
import { formatScheduleTime } from "./components/schedule-visuals";

const DEFAULT_TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";
const DEFAULT_PRESET: CronPreset = "daily";
const DEFAULT_PRESET_DATA: CronPresetData = { time: "09:00" };
const DEFAULT_PLANNING: PlanningMode = "classic";

// ===========================================================================
// Existing schedule — inline autosave
// ===========================================================================

export function SchedulePanel({ id }: { id: string }) {
  const { t, i18n } = useTranslation("schedule");
  const lang = i18n.language;
  const navigate = useNavigate();

  const detail = useScheduleDetail(id);
  const runs = useScheduleRuns(id, { limit: RUNS_CAP });
  const update = useUpdateSchedule();
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();
  const remove = useRemoveSchedule();

  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<ScheduleModel | null>(null);
  const [planningMode, setPlanningMode] = useState<PlanningMode>(DEFAULT_PLANNING);
  const [cron, setCron] = useState<CronPickerValue>({ cronExpr: "", cronPreset: DEFAULT_PRESET, cronPresetData: {} });
  const [timezone, setTimezone] = useState(DEFAULT_TZ);
  const [failureThreshold, setFailureThreshold] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Save feedback.
  const [savedTick, setSavedTick] = useState(0);
  const [showSaved, setShowSaved] = useState(false);

  // Hydrate the form once per schedule (this panel is keyed by id, so it
  // remounts on selection — `ready` gates the body until data lands, no flash).
  useEffect(() => {
    const d = detail.data;
    if (!d || ready) return;
    setName(d.name);
    setPrompt(d.prompt);
    setModel(d.modelSlug ? { slug: d.modelSlug, provider: d.modelProvider ?? "platform" } : null);
    setPlanningMode(d.planningMode ?? DEFAULT_PLANNING);
    setTimezone(d.timezone);
    setFailureThreshold(d.failureThreshold == null ? "" : String(d.failureThreshold));
    setCron({ cronExpr: d.cronExpr, cronPreset: d.cronPreset, cronPresetData: d.cronPresetData ?? {} });
    setReady(true);
  }, [detail.data, ready]);

  useEffect(() => {
    if (savedTick === 0) return;
    setShowSaved(true);
    const timer = setTimeout(() => setShowSaved(false), 1500);
    return () => clearTimeout(timer);
  }, [savedTick]);

  function commit(data: Parameters<typeof update.mutate>[0]["data"]) {
    update.mutate({ id, data }, { onSuccess: () => setSavedTick((n) => n + 1) });
  }

  const s = detail.data;

  if (detail.isLoading || !s || !ready) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  function handleRunNow() {
    toast.promise(runNow.mutateAsync(id), {
      loading: t("list.runNowPending"),
      success: t("list.runNowSuccess"),
      error: (err: Error) => err.message || t("list.runNowError"),
    });
  }

  const lastStatusLabel = s.lastStatus ? t(`list.status.${s.lastStatus}`) : t("list.lastNever");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Header */}
      <header className="flex h-[var(--layout-header-height)] shrink-0 items-center gap-2 px-4">
        <Button
          size="icon-sm"
          variant="ghost"
          className="lg:hidden"
          aria-label={t("title")}
          onClick={() => navigate("/schedules")}
        >
          <ChevronLeft />
        </Button>
        <StatusPill enabled={s.enabled} />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const next = name.trim();
            if (next && next !== s.name) commit({ name: next });
          }}
          maxLength={100}
          className="focus:bg-muted/50 min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-0.5 text-base font-semibold outline-none"
        />
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-muted-foreground mr-1 text-xs tabular-nums">
            {update.isPending ? t("detail.saving") : showSaved ? t("detail.saved") : null}
          </span>
          <Button size="sm" variant="ghost" disabled={runNow.isPending} onClick={handleRunNow}>
            {runNow.isPending ? <Loader2 className="animate-spin" /> : <Play />}
            {t("list.runNow")}
          </Button>
          <Switch
            checked={s.enabled}
            disabled={toggle.isPending}
            onCheckedChange={(enabled) => toggle.mutate({ id, enabled })}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost">
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {s.lastTaskId && (
                <DropdownMenuItem asChild>
                  <Link to={`/tasks/${s.lastTaskId}`}>
                    <Eye /> {t("list.openLastTask")}
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => setConfirmDelete(true)}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 /> {t("list.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-6">
            {/* Status strip — next fire · 7-day health · last run */}
            <div className="grid grid-cols-3 overflow-hidden rounded-xl border">
              <StripCell label={t("list.nextRun")}>
                {s.enabled ? (
                  <span className="tabular-nums">
                    {formatRelativeTime(s.nextRunAt, lang)}
                    <span className="text-muted-foreground font-normal">
                      {" · "}
                      {formatScheduleTime(s.nextRunAt, s.timezone, lang)}
                    </span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("detail.paused")}</span>
                )}
              </StripCell>
              <StripCell label={t("detail.successRate7d")}>
                <HealthSparkline runs={runs.data} />
              </StripCell>
              <StripCell label={t("list.lastRun")}>
                {s.lastRunAt ? (
                  <span className="tabular-nums">
                    {lastStatusLabel}
                    <span className="text-muted-foreground font-normal">
                      {" · "}
                      {formatScheduleTime(s.lastRunAt, s.timezone, lang)}
                    </span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("list.lastNever")}</span>
                )}
              </StripCell>
            </div>

            <ScheduleFields
              prompt={prompt}
              onPromptChange={setPrompt}
              onPromptCommit={() => {
                const next = prompt.trim();
                if (next && next !== s.prompt) commit({ prompt: next });
              }}
              model={model}
              onModelChange={(m) => {
                setModel(m);
                commit({ modelSlug: m.slug, modelProvider: m.provider });
              }}
              planningMode={planningMode}
              onPlanningModeChange={(v) => {
                setPlanningMode(v);
                commit({ planningMode: v });
              }}
              cron={cron}
              onCronChange={(c) => {
                setCron(c);
                if (c.cronExpr.trim()) {
                  commit({ cronExpr: c.cronExpr, cronPreset: c.cronPreset, cronPresetData: c.cronPresetData });
                }
              }}
              timezone={timezone}
              failureThreshold={failureThreshold}
              onFailureThresholdChange={setFailureThreshold}
              onFailureThresholdCommit={() => commit({ failureThreshold: parseFailureThreshold(failureThreshold) })}
            />

            {runs.data && <Last7Days runs={runs.data} />}
            <RunHistory runs={runs.data} timezone={s.timezone} lang={lang} loading={runs.isLoading} />
          </div>
        </div>
      </ScrollAreaShadow>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("list.delete")}</DialogTitle>
            <DialogDescription>{t("list.confirmDelete")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("form.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                remove.mutate(id, { onSuccess: () => navigate("/schedules") });
                setConfirmDelete(false);
              }}
            >
              {t("list.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ===========================================================================
// Create draft — one explicit save
// ===========================================================================

export function ScheduleDraftPanel({ draft }: { draft: DraftScheduleInput | null }) {
  const { t } = useTranslation("schedule");
  const navigate = useNavigate();
  const create = useCreateSchedule();
  const composerPlanning = useSelectedPlanningMode();

  const [name, setName] = useState(draft?.name ?? "");
  const [model, setModel] = useState<ScheduleModel | null>(null);
  const [planningMode, setPlanningMode] = useState<PlanningMode>(composerPlanning);
  const [prompt, setPrompt] = useState(draft?.prompt ?? "");
  const timezone = draft?.timezone ?? DEFAULT_TZ; // system tz by default; no picker
  const [failureThreshold, setFailureThreshold] = useState(
    draft?.failureThreshold != null ? String(draft.failureThreshold) : "",
  );
  const [cron, setCron] = useState<CronPickerValue>(() => initDraftCron(draft));

  const canSubmit = Boolean(name.trim() && model && prompt.trim() && cron.cronExpr.trim());

  function submit() {
    if (!canSubmit || !model) return;
    create.mutate(
      {
        name: name.trim(),
        modelSlug: model.slug,
        modelProvider: model.provider,
        planningMode,
        prompt: prompt.trim(),
        timezone,
        cronExpr: cron.cronExpr,
        cronPreset: cron.cronPreset,
        cronPresetData: cron.cronPresetData,
        enabled: true,
        failureThreshold: parseFailureThreshold(failureThreshold),
      },
      { onSuccess: (s) => navigate(`/schedules/${s.id}`) },
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <header className="flex h-[var(--layout-header-height)] shrink-0 items-center gap-2 px-4">
        <Button
          size="icon-sm"
          variant="ghost"
          className="lg:hidden"
          aria-label={t("form.cancel")}
          onClick={() => navigate("/schedules")}
        >
          <ChevronLeft />
        </Button>
        <span className="bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium">
          {t("newSchedule")}
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          autoFocus
          placeholder={t("form.namePlaceholder")}
          className="focus:bg-muted/50 min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-0.5 text-base font-semibold outline-none"
        />
        <Button size="icon-sm" variant="ghost" aria-label={t("form.cancel")} onClick={() => navigate("/schedules")}>
          <X />
        </Button>
      </header>

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto flex max-w-3xl flex-col gap-6">
            <ScheduleFields
              prompt={prompt}
              onPromptChange={setPrompt}
              model={model}
              onModelChange={setModel}
              planningMode={planningMode}
              onPlanningModeChange={setPlanningMode}
              cron={cron}
              onCronChange={setCron}
              timezone={timezone}
              failureThreshold={failureThreshold}
              onFailureThresholdChange={setFailureThreshold}
              frequencyDefaultOpen
            />
          </div>
        </div>
      </ScrollAreaShadow>

      <footer className="flex items-center justify-end gap-2 border-t px-5 py-3">
        <Button variant="ghost" onClick={() => navigate("/schedules")}>
          {t("form.cancel")}
        </Button>
        <Button disabled={!canSubmit || create.isPending} onClick={submit}>
          {create.isPending ? (
            <>
              <Loader2 className="animate-spin" />
              {t("form.saving")}
            </>
          ) : (
            t("form.create")
          )}
        </Button>
      </footer>
    </div>
  );
}

// ===========================================================================
// Shared field body
// ===========================================================================

interface ScheduleFieldsProps {
  prompt: string;
  onPromptChange: (v: string) => void;
  onPromptCommit?: () => void;
  model: ScheduleModel | null;
  onModelChange: (v: ScheduleModel) => void;
  planningMode: PlanningMode;
  onPlanningModeChange: (v: PlanningMode) => void;
  cron: CronPickerValue;
  onCronChange: (v: CronPickerValue) => void;
  timezone: string;
  failureThreshold: string;
  onFailureThresholdChange: (v: string) => void;
  onFailureThresholdCommit?: () => void;
  frequencyDefaultOpen?: boolean;
}

function ScheduleFields(p: ScheduleFieldsProps) {
  const { t } = useTranslation("schedule");

  return (
    <>
      {/* Instruction */}
      <section>
        <SectionLabel>{t("detail.prompt")}</SectionLabel>
        <div className="bg-card focus-within:border-ring focus-within:ring-ring/30 rounded-xl border transition-colors focus-within:ring-2">
          <Textarea
            value={p.prompt}
            onChange={(e) => p.onPromptChange(e.target.value)}
            onBlur={p.onPromptCommit}
            placeholder={t("form.promptPlaceholder")}
            rows={4}
            maxLength={8000}
            className="resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
        </div>
      </section>

      {/* Details */}
      <section>
        <SectionLabel>{t("detail.settings")}</SectionLabel>
        <div className="overflow-hidden rounded-xl border">
          <FieldRow label={t("form.model")}>
            <ScheduleModelSelect value={p.model} onChange={p.onModelChange} className="w-56" />
          </FieldRow>
          <FieldRow label={t("form.planning")}>
            <PlanningSelect value={p.planningMode} onChange={p.onPlanningModeChange} className="w-56" />
          </FieldRow>
        </div>
      </section>

      {/* Frequency */}
      <section>
        <SectionLabel>{t("cron.frequency")}</SectionLabel>
        <FrequencyEditor
          cron={p.cron}
          onCronChange={p.onCronChange}
          timezone={p.timezone}
          defaultOpen={p.frequencyDefaultOpen}
        />
      </section>

      {/* Advanced */}
      <AdvancedSection
        failureThreshold={p.failureThreshold}
        onFailureThresholdChange={p.onFailureThresholdChange}
        onFailureThresholdCommit={p.onFailureThresholdCommit}
      />
    </>
  );
}

/**
 * Collapsed = the committed cadence as one plain-language row. Expanded = the full
 * CronPicker editing a LOCAL draft; changes commit only on "Apply" (collapsing or
 * cancelling discards them). This keeps exploring presets from persisting mid-edit.
 */
function FrequencyEditor({
  cron,
  onCronChange,
  timezone,
  defaultOpen,
}: {
  cron: CronPickerValue;
  onCronChange: (v: CronPickerValue) => void;
  timezone: string;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation("schedule");
  const [open, setOpen] = useState(defaultOpen ?? false);
  const [local, setLocal] = useState(cron);

  // Re-sync the draft when the committed value changes (after apply / schedule switch).
  useEffect(() => setLocal(cron), [cron]);

  const summary = getCronSummary(cron.cronPreset, cron.cronPresetData, t);
  const dirty = local.cronExpr !== cron.cronExpr || local.cronPreset !== cron.cronPreset;

  function setExpanded(next: boolean) {
    if (!next) setLocal(cron); // discard unapplied edits on collapse
    setOpen(next);
  }

  return (
    <Collapsible open={open} onOpenChange={setExpanded} className="overflow-hidden rounded-xl border">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="hover:bg-muted/40 flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
        >
          <span className="text-muted-foreground text-sm">{t("detail.repeat")}</span>
          <span className="flex items-center gap-1.5 text-sm font-medium">
            {summary}
            <ChevronDown className={cn("text-muted-foreground size-4 transition-transform", open && "rotate-180")} />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="bg-muted/20 space-y-3 border-t p-3">
          <CronPicker value={local} onChange={setLocal} timezone={timezone} />
          <div className="flex items-center justify-end gap-2 border-t pt-3">
            <Button variant="ghost" size="xs" onClick={() => setExpanded(false)}>
              {t("form.cancel")}
            </Button>
            <Button
              size="xs"
              disabled={!dirty}
              onClick={() => {
                onCronChange(local);
                setOpen(false);
              }}
            >
              {t("cron.apply")}
            </Button>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function AdvancedSection({
  failureThreshold,
  onFailureThresholdChange,
  onFailureThresholdCommit,
}: {
  failureThreshold: string;
  onFailureThresholdChange: (v: string) => void;
  onFailureThresholdCommit?: () => void;
}) {
  const { t } = useTranslation("schedule");
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 text-sm font-medium transition-colors"
        >
          <Settings2 className="size-4" />
          <span>{t("form.advanced")}</span>
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-1.5 pt-4">
          <label htmlFor="schedule-failure-threshold" className="text-muted-foreground text-xs font-medium">
            {t("form.failureThreshold")}
          </label>
          <Input
            id="schedule-failure-threshold"
            type="number"
            min={1}
            max={100}
            value={failureThreshold}
            onChange={(e) => onFailureThresholdChange(e.target.value)}
            onBlur={onFailureThresholdCommit}
            placeholder="5"
          />
          <p className="text-muted-foreground text-xs">{t("form.failureThresholdHint")}</p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

// Planning-mode picker — sources the mode list + icons from the shared
// PLANNING_MODE_METAS (single source with the composer's PlanningModeSelector).
function PlanningSelect({
  value,
  onChange,
  className,
}: {
  value: PlanningMode;
  onChange: (v: PlanningMode) => void;
  className?: string;
}) {
  const { t: tTask } = useTranslation("task");
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PlanningMode)}>
      <SelectTrigger className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent matchTriggerWidth>
        {PLANNING_MODE_METAS.map(({ mode, icon: Icon }) => (
          <SelectItem key={mode} value={mode}>
            <Icon className="size-4 shrink-0" />
            <span>{tTask(`planning.${mode}.title`)}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ---------------------------------------------------------------------------

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-13 items-center justify-between gap-3 border-b px-4 py-2 last:border-b-0">
      <span className="text-muted-foreground text-sm">{label}</span>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function StatusPill({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation("schedule");
  return enabled ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600">
      <span className="size-1.5 rounded-full bg-emerald-500" />
      {t("list.groups.active")}
    </span>
  ) : (
    <span className="bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium">
      <span className="bg-muted-foreground/60 size-1.5 rounded-full" />
      {t("detail.paused")}
    </span>
  );
}

function StripCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-r px-4 py-3 last:border-r-0">
      <div className="text-muted-foreground mb-1 text-xs">{label}</div>
      <div className="text-sm font-medium">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function parseFailureThreshold(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 100) return null;
  return n;
}

function initDraftCron(draft: DraftScheduleInput | null): CronPickerValue {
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
}
