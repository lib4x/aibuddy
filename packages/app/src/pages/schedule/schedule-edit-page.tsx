import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { presetToCron, type CronPreset, type CronPresetData } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateSchedule, useScheduleDetail, useUpdateSchedule } from "@/hooks/queries/use-schedule";

import { CronPicker, type CronPickerValue } from "./components/cron-picker";

const DEFAULT_TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";
const DEFAULT_PRESET: CronPreset = "daily";
const DEFAULT_PRESET_DATA: CronPresetData = { time: "09:00" };

export function ScheduleEditPage() {
  const { id } = useParams<{ id: string }>();
  const editMode = !!id;
  return editMode ? <EditMode id={id!} /> : <CreateMode />;
}

function CreateMode() {
  const { t } = useTranslation("schedule");
  const create = useCreateSchedule();
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TZ);
  const [failureThreshold, setFailureThreshold] = useState<string>("");
  const [cron, setCron] = useState<CronPickerValue>({
    cronExpr: presetToCron(DEFAULT_PRESET, DEFAULT_PRESET_DATA),
    cronPreset: DEFAULT_PRESET,
    cronPresetData: DEFAULT_PRESET_DATA,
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

  const canSubmit = name.trim() && agentId && prompt.trim() && cron.cronExpr.trim();

  return (
    <Form
      title={t("newSchedule")}
      submitLabel={t("form.create")}
      submitting={create.isPending}
      canSubmit={!!canSubmit}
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

/** Empty string → null (use system default). Otherwise integer or null on parse fail. */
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

  const canSubmit = name.trim() && agentId && prompt.trim() && cron.cronExpr.trim();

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
      canSubmit={!!canSubmit}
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

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader left={<h1 className="text-sm font-semibold">{p.title}</h1>} />
      <ScrollArea className="flex-1">
        <form
          className="mx-auto w-full max-w-2xl space-y-6 px-8 py-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (p.canSubmit && !p.submitting) p.onSubmit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="schedule-name">{t("form.name")}</Label>
            <Input
              id="schedule-name"
              value={p.name}
              onChange={(e) => p.onNameChange(e.target.value)}
              placeholder={t("form.namePlaceholder")}
              maxLength={100}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t("form.agent")}</Label>
            <Select value={p.agentId} onValueChange={p.onAgentIdChange}>
              <SelectTrigger>
                <SelectValue placeholder={t("form.agentPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {agents.data?.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="schedule-prompt">{t("form.prompt")}</Label>
            <Textarea
              id="schedule-prompt"
              value={p.prompt}
              onChange={(e) => p.onPromptChange(e.target.value)}
              placeholder={t("form.promptPlaceholder")}
              rows={5}
              maxLength={8000}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="schedule-tz">{t("form.timezone")}</Label>
            <Input
              id="schedule-tz"
              value={p.timezone}
              onChange={(e) => p.onTimezoneChange(e.target.value)}
              placeholder="Asia/Shanghai"
              className="font-mono"
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t("form.trigger")}</Label>
            <CronPicker value={p.cron} onChange={p.onCronChange} timezone={p.timezone} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="schedule-failure-threshold">{t("form.failureThreshold")}</Label>
            <Input
              id="schedule-failure-threshold"
              type="number"
              min={1}
              max={100}
              value={p.failureThreshold}
              onChange={(e) => p.onFailureThresholdChange(e.target.value)}
              placeholder="5"
            />
            <p className="text-muted-foreground text-xs">{t("form.failureThresholdHint")}</p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={p.onCancel}>
              {t("form.cancel")}
            </Button>
            <Button type="submit" disabled={!p.canSubmit || p.submitting}>
              {p.submitting ? (
                <>
                  <Loader2 className="animate-spin" />
                  {t("form.saving")}
                </>
              ) : (
                p.submitLabel
              )}
            </Button>
          </div>
        </form>
      </ScrollArea>
    </div>
  );
}
