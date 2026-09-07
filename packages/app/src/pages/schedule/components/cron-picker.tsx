import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { cronToPreset, presetToCron, type CronPreset, type CronPresetData } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePreviewCron } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./cron-summary";
import { TimeField } from "./time-field";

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

// Ordered like cron fields — minute · hour · day · month · week · custom.
const PRESETS: CronPreset[] = ["interval", "hourly", "daily", "monthly", "weekly", "custom"];
const INTERVAL_OPTIONS = [1, 5, 10, 15, 20, 30] as const;
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
/** 1-28 only: avoids 29-31 month-edge skips (Feb especially). "Last day of month" support is tracked separately. */
const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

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
      onChange({ ...value, cronPresetData: data });
    }
  }

  function setCustomExpr(expr: string) {
    const detected = cronToPreset(expr);
    onChange({ cronExpr: expr, cronPreset: "custom", cronPresetData: detected.data });
  }

  return (
    <div className="space-y-4">
      <Tabs value={value.cronPreset} onValueChange={(v) => setPreset(v as CronPreset)}>
        <TabsList className="w-full">
          {PRESETS.map((p) => (
            <TabsTrigger key={p} value={p} className="flex-1">
              {t(`cron.preset.${p}`)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="hourly" className="pt-3">
          <Row label={t("cron.minute")}>
            <MinuteWheel minute={value.cronPresetData.minute ?? 0} onChange={(minute) => setData({ minute })} />
          </Row>
        </TabsContent>

        <TabsContent value="daily" className="pt-3">
          <Row label={t("cron.time")}>
            <TimeField value={value.cronPresetData.time ?? "09:00"} onChange={(time) => setData({ time })} />
          </Row>
        </TabsContent>

        <TabsContent value="weekly" className="space-y-3 pt-3">
          <Row label={t("cron.dayOfWeek")}>
            <DayOfWeekRow value={value.cronPresetData.dayOfWeek ?? 1} onChange={(d) => setData({ dayOfWeek: d })} />
          </Row>
          <Row label={t("cron.time")}>
            <TimeField value={value.cronPresetData.time ?? "09:00"} onChange={(time) => setData({ time })} />
          </Row>
        </TabsContent>

        <TabsContent value="monthly" className="space-y-3 pt-3">
          <Row label={t("cron.dayOfMonth")}>
            <DayOfMonthSelect
              value={value.cronPresetData.dayOfMonth ?? 1}
              onChange={(d) => setData({ dayOfMonth: d })}
            />
          </Row>
          <Row label={t("cron.time")}>
            <TimeField value={value.cronPresetData.time ?? "09:00"} onChange={(time) => setData({ time })} />
          </Row>
        </TabsContent>

        <TabsContent value="interval" className="pt-3">
          <Row label={t("cron.intervalMinutes")}>
            <IntervalChips
              value={value.cronPresetData.intervalMinutes ?? 30}
              onChange={(n) => setData({ intervalMinutes: n })}
            />
          </Row>
        </TabsContent>

        <TabsContent value="custom" className="pt-3">
          <Row label={t("cron.expression")}>
            <div className="flex-1">
              <Input
                id="cron-custom"
                type="text"
                placeholder="0 9 * * 1"
                value={value.cronExpr}
                onChange={(e) => setCustomExpr(e.target.value)}
                spellCheck={false}
                className="font-mono"
              />
              <p className="text-muted-foreground mt-1.5 text-xs">{t("cron.expressionHint")}</p>
            </div>
          </Row>
        </TabsContent>
      </Tabs>

      <CronPreview value={value} timezone={timezone} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-muted-foreground w-24 shrink-0 text-xs">{label}</span>
      {children}
    </div>
  );
}

function DayOfWeekRow({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  const { t } = useTranslation("schedule");
  return (
    <div className="flex items-center gap-1">
      {WEEKDAYS.map((d) => {
        const active = value === d;
        return (
          <button
            key={d}
            type="button"
            onClick={() => onChange(d)}
            title={t(`weekday.${d}`)}
            className={cn(
              "flex size-8 items-center justify-center rounded-full text-xs font-medium transition-colors",
              active
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {t(`weekday.short.${d}`)}
          </button>
        );
      })}
    </div>
  );
}

function DayOfMonthSelect({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-20 tabular-nums">
        <SelectValue />
      </SelectTrigger>
      <SelectContent matchTriggerWidth className="max-h-72">
        {MONTH_DAYS.map((d) => (
          <SelectItem key={d} value={String(d)} className="tabular-nums">
            {d}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Click-to-select minute (00-59) for the hourly preset. */
function MinuteWheel({ minute, onChange }: { minute: number; onChange: (v: number) => void }) {
  return (
    <div className="inline-flex items-center gap-1">
      <span className="text-muted-foreground/60 select-none">:</span>
      <Select value={String(minute)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger className="w-20 tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent matchTriggerWidth className="max-h-72">
          {Array.from({ length: 60 }, (_, i) => i).map((m) => (
            <SelectItem key={m} value={String(m)} className="tabular-nums">
              {String(m).padStart(2, "0")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function IntervalChips({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useTranslation("schedule");
  return (
    <div className="flex flex-wrap gap-1.5">
      {INTERVAL_OPTIONS.map((n) => {
        const active = value === n;
        return (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            className={cn(
              "h-8 rounded-full px-3 text-xs font-medium tabular-nums transition-colors",
              active
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {t("cron.everyNMinutes", { n })}
          </button>
        );
      })}
    </div>
  );
}

function CronPreview({ value, timezone }: { value: CronPickerValue; timezone: string }) {
  const { t, i18n } = useTranslation("schedule");
  const preview = usePreviewCron();
  const [runs, setRuns] = useState<number[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!value.cronExpr.trim()) {
      setRuns(null);
      setError(false);
      return;
    }
    let cancelled = false;
    setError(false);
    const timer = setTimeout(() => {
      preview.mutate(
        { cronExpr: value.cronExpr, timezone, count: 3 },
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
  }, [value.cronExpr, timezone]);

  const absoluteFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }),
    [i18n.language, timezone],
  );

  const summary = getCronSummary(value.cronPreset, value.cronPresetData, t);

  return (
    <div className="border-foreground/8 border-t pt-3">
      <p className="text-foreground text-sm">{summary}</p>

      {/* Always 3 fixed-height rows — skeletons while computing, times when ready,
          error in the first row — so opening the editor never flashes or resizes. */}
      <ul className="text-muted-foreground mt-1.5 space-y-0.5 text-xs">
        {error ? (
          <>
            <li className="text-destructive flex h-4 items-baseline">{t("cron.previewInvalid")}</li>
            <li className="h-4" aria-hidden />
            <li className="h-4" aria-hidden />
          </>
        ) : (
          (runs ?? [null, null, null]).map((ts, i) => (
            <li key={ts ?? i} className="flex h-4 items-baseline justify-between gap-3 tabular-nums">
              {ts != null ? (
                <>
                  <span>{formatRelativeTime(ts, i18n.language)}</span>
                  <span className="text-muted-foreground/60">{absoluteFormatter.format(new Date(ts))}</span>
                </>
              ) : (
                <>
                  <span className="bg-muted-foreground/15 h-2.5 w-24 animate-pulse rounded-sm" />
                  <span className="bg-muted-foreground/15 h-2.5 w-16 animate-pulse rounded-sm" />
                </>
              )}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
