/**
 * Shared visual primitives for the service-monitor page.
 *
 * Pulled out because each one encodes a judgement the page depends on, and
 * inlining them would scatter that judgement across sections:
 *  - a queue's shape is capacity + spill-over, not two unrelated numbers
 *  - a heap number is meaningless without the ceiling it is approaching
 *  - "no data" is a third state, not a zero
 */
import { useTranslation } from "react-i18next";

/** Warn / crit thresholds as a fraction of the limit, shared by every gauge. */
const WARN_AT = 0.75;
const CRIT_AT = 0.85;

export type Severity = "ok" | "warn" | "crit";

export function severityFor(used: number, limit: number): Severity {
  if (limit <= 0) return "ok";
  const ratio = used / limit;
  if (ratio >= CRIT_AT) return "crit";
  if (ratio >= WARN_AT) return "warn";
  return "ok";
}

const SEVERITY_TEXT: Record<Severity, string> = {
  ok: "text-[var(--token-success)]",
  warn: "text-[var(--token-warning)]",
  crit: "text-[var(--token-error)]",
};

const SEVERITY_BAR: Record<Severity, string> = {
  ok: "bg-[var(--token-success)]",
  warn: "bg-[var(--token-warning)]",
  crit: "bg-[var(--token-error)]",
};

export function StatusPill({ severity, label }: { severity: Severity; label: string }) {
  const tone =
    severity === "crit"
      ? "bg-[var(--token-error-light)] text-[var(--token-error)]"
      : severity === "warn"
        ? "bg-[var(--token-warning-light)] text-[var(--token-warning)]"
        : "bg-[var(--token-success-light)] text-[var(--token-success)]";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-medium ${tone}`}>
      <span className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

/**
 * A used/limit gauge. The limit is always rendered, because "941 MB" only means
 * something next to the 1024 it is about to hit.
 */
export function Gauge({
  label,
  used,
  limit,
  unit = "MB",
}: {
  label: string;
  used: number | null;
  limit: number | null;
  unit?: string;
}) {
  const { t } = useTranslation("admin");
  const known = used != null && limit != null && limit > 0;
  const severity = known ? severityFor(used, limit) : "ok";
  const pct = known ? Math.min(100, (used / limit) * 100) : 0;

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground text-2xs">{label}</span>
        <span className="font-mono text-xs tabular-nums">
          {known ? (
            <>
              <span className={severity === "ok" ? "" : SEVERITY_TEXT[severity]}>{Math.round(used)}</span>
              <span className="text-muted-foreground">
                {" / "}
                {Math.round(limit)} {unit}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">{t("monitoring.noData", "—")}</span>
          )}
        </span>
      </div>
      <div className="bg-muted h-1.5 overflow-hidden rounded-full">
        <div className={`h-full rounded-full ${SEVERITY_BAR[severity]}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * A queue's capacity as discrete slots, with backlog drawn OUTSIDE them.
 *
 * The metaphor is the point: filled slots read as "how busy", and a queue that
 * has outgrown its capacity visibly spills past the end rather than being a
 * number you have to compare by hand. Slots are capped at MAX_SLOTS and scaled
 * proportionally — 150 real slots would render as invisible hairlines.
 */
const MAX_SLOTS = 48;

export function CapacityLanes({ active, capacity }: { active: number; capacity: number }) {
  if (capacity <= 0) return null;
  const slots = Math.min(capacity, MAX_SLOTS);
  const filled = Math.round((active / capacity) * slots);

  return (
    <div
      className="border-border bg-muted/40 flex h-[22px] flex-1 gap-[2px] rounded-md border p-[3px]"
      role="img"
      aria-label={`${active} / ${capacity}`}
    >
      {Array.from({ length: slots }, (_, i) => (
        <span
          key={i}
          className={`min-w-[2px] flex-1 rounded-[2px] ${i < filled ? "bg-primary" : "bg-muted"}`}
        />
      ))}
    </div>
  );
}

export function BacklogSpill({ waiting }: { waiting: number }) {
  const { t } = useTranslation("admin");
  if (waiting <= 0) {
    return (
      <span className="border-border text-muted-foreground flex h-[22px] shrink-0 items-center rounded-md border px-2 text-2xs">
        {t("monitoring.noBacklog", "No backlog")}
      </span>
    );
  }
  return (
    <span className="flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-[var(--token-warning)]/35 bg-[var(--token-warning-light)] px-2 text-2xs font-semibold text-[var(--token-warning)]">
      <span className="font-mono tabular-nums">{waiting}</span>
      {t("monitoring.queued", "queued")}
    </span>
  );
}
