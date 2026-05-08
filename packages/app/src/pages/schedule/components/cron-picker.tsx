import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cronToPreset, presetToCron, type CronPreset, type CronPresetData } from "@zapvol/common";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePreviewCron } from "@/hooks/queries/use-schedule";

export interface CronPickerValue {
  cronExpr: string;
  cronPreset: CronPreset;
  cronPresetData: CronPresetData;
}

interface Props {
  value: CronPickerValue;
  onChange: (next: CronPickerValue) => void;
  timezone: string;
}

const PRESETS: CronPreset[] = ["hourly", "daily", "weekly", "monthly", "interval", "custom"];
const INTERVAL_OPTIONS = [1, 5, 10, 15, 20, 30] as const;

/**
 * Tabs for hourly/daily/weekly/monthly/interval/custom.
 * Generates `cronExpr` from preset+data on every change; in custom mode the user
 * types the expression directly. Live preview hits POST /api/schedules/preview.
 */
export function CronPicker({ value, onChange, timezone }: Props) {
  const { t } = useTranslation("schedule");

  function setPreset(preset: CronPreset) {
    if (preset === "custom") {
      onChange({ ...value, cronPreset: "custom", cronPresetData: {} });
      return;
    }
    const cronExpr = presetToCron(preset, value.cronPresetData);
    onChange({ cronExpr, cronPreset: preset, cronPresetData: value.cronPresetData });
  }

  function setData(patch: Partial<CronPresetData>) {
    const data = { ...value.cronPresetData, ...patch };
    if (value.cronPreset === "custom") {
      onChange({ ...value, cronPresetData: data });
      return;
    }
    try {
      const cronExpr = presetToCron(value.cronPreset, data);
      onChange({ cronExpr, cronPreset: value.cronPreset, cronPresetData: data });
    } catch {
      // invalid combo, just hold the data
      onChange({ ...value, cronPresetData: data });
    }
  }

  function setCustomExpr(expr: string) {
    const detected = cronToPreset(expr);
    onChange({ cronExpr: expr, cronPreset: "custom", cronPresetData: detected.data });
  }

  return (
    <div className="space-y-3">
      <Tabs value={value.cronPreset} onValueChange={(v) => setPreset(v as CronPreset)}>
        <TabsList className="w-full">
          {PRESETS.map((p) => (
            <TabsTrigger key={p} value={p} className="flex-1">
              {t(`cron.preset.${p}`)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="hourly" className="pt-3">
          <Label>{t("cron.minute")}</Label>
          <Input
            type="number"
            min={0}
            max={59}
            value={value.cronPresetData.minute ?? 0}
            onChange={(e) => setData({ minute: clamp(Number(e.target.value), 0, 59) })}
          />
        </TabsContent>

        <TabsContent value="daily" className="space-y-2 pt-3">
          <Label>{t("cron.time")}</Label>
          <Input
            type="time"
            value={value.cronPresetData.time ?? "09:00"}
            onChange={(e) => setData({ time: e.target.value })}
          />
        </TabsContent>

        <TabsContent value="weekly" className="grid grid-cols-2 gap-3 pt-3">
          <div>
            <Label>{t("cron.dayOfWeek")}</Label>
            <Select
              value={String(value.cronPresetData.dayOfWeek ?? 1)}
              onValueChange={(v) => setData({ dayOfWeek: Number(v) })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {t(`weekday.${d}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>{t("cron.time")}</Label>
            <Input
              type="time"
              value={value.cronPresetData.time ?? "09:00"}
              onChange={(e) => setData({ time: e.target.value })}
            />
          </div>
        </TabsContent>

        <TabsContent value="monthly" className="grid grid-cols-2 gap-3 pt-3">
          <div>
            <Label>{t("cron.dayOfMonth")}</Label>
            <Input
              type="number"
              min={1}
              max={28}
              value={value.cronPresetData.dayOfMonth ?? 1}
              onChange={(e) => setData({ dayOfMonth: clamp(Number(e.target.value), 1, 28) })}
            />
          </div>
          <div>
            <Label>{t("cron.time")}</Label>
            <Input
              type="time"
              value={value.cronPresetData.time ?? "09:00"}
              onChange={(e) => setData({ time: e.target.value })}
            />
          </div>
        </TabsContent>

        <TabsContent value="interval" className="pt-3">
          <Label>{t("cron.intervalMinutes")}</Label>
          <Select
            value={String(value.cronPresetData.intervalMinutes ?? 30)}
            onValueChange={(v) => setData({ intervalMinutes: Number(v) })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTERVAL_OPTIONS.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </TabsContent>

        <TabsContent value="custom" className="space-y-1 pt-3">
          <Label>{t("cron.expression")}</Label>
          <Input
            type="text"
            placeholder="0 9 * * 1"
            value={value.cronExpr}
            onChange={(e) => setCustomExpr(e.target.value)}
            spellCheck={false}
            className="font-mono"
          />
          <p className="text-muted-foreground text-xs">{t("cron.expressionHint")}</p>
        </TabsContent>
      </Tabs>

      <CronPreview cronExpr={value.cronExpr} timezone={timezone} />
    </div>
  );
}

function CronPreview({ cronExpr, timezone }: { cronExpr: string; timezone: string }) {
  const { t, i18n } = useTranslation("schedule");
  const preview = usePreviewCron();
  const [runs, setRuns] = useState<number[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!cronExpr.trim()) {
      setRuns(null);
      setError(false);
      return;
    }
    // Debounce so typing a custom cron doesn't fire a request on every keystroke.
    let cancelled = false;
    setError(false);
    const timer = setTimeout(() => {
      preview.mutate(
        { cronExpr, timezone, count: 3 },
        {
          onSuccess: (data) => {
            if (!cancelled) setRuns(data.runs);
          },
          onError: () => {
            if (!cancelled) {
              setRuns(null);
              setError(true);
            }
          },
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cronExpr, timezone]);

  const formatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }),
    [i18n.language, timezone],
  );

  return (
    <div className="bg-muted/50 rounded-md p-3 text-sm">
      <div className="text-muted-foreground mb-1 text-xs font-medium">{t("cron.preview")}</div>
      {error ? (
        <div className="text-destructive">{t("cron.previewInvalid")}</div>
      ) : runs ? (
        <ul className="space-y-0.5">
          {runs.map((ts) => (
            <li key={ts} className="font-mono text-xs">
              {formatter.format(new Date(ts))}
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-muted-foreground text-xs">{t("cron.previewLoading")}</div>
      )}
    </div>
  );
}

function clamp(n: number, min: number, max: number): number {
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}
