import { cn } from "@/lib/utils";

// Live step meter — ONE cell per step (1:1, not capped until it can't fit). Errored steps
// (`errorIdx`) are red; the rest are theme-primary (ink in the mono theme, the accent hue in
// colored themes), the active member a touch stronger. Cells compress (thinner + tighter) as
// the step count grows so the meter stays inside a fixed footprint; past what even 1px cells
// can hold it caps and appends "+N". Render nothing above the caller when steps === 0.
//
// Shared by the team DAG card (bottom-right of each node) and the chat channel's per-member
// "view process" affordance — the same metric reads the same way in both surfaces.
const METER_MAX_W = 78; // px footprint the cells must fit within
const METER_GAP = 1; // px between cells

export function StepMeter({ steps, errorIdx, active }: { steps: number; errorIdx: number[]; active: boolean }) {
  // Fit `steps` cells into METER_MAX_W: prefer 3px cells, shrink toward 1px, then cap.
  const capacity = Math.floor((METER_MAX_W + METER_GAP) / (1 + METER_GAP));
  const overflow = steps > capacity;
  const count = overflow ? capacity : steps;
  const cellW = overflow
    ? 1
    : Math.max(1, Math.min(3, Math.floor((METER_MAX_W - (count - 1) * METER_GAP) / Math.max(count, 1))));
  const errSet = new Set(errorIdx);
  const title = `${steps} steps${errorIdx.length ? ` · ${errorIdx.length} failed` : ""}`;

  return (
    <span className="flex shrink-0 items-center gap-1" title={title}>
      <span className="flex items-center" style={{ gap: METER_GAP }}>
        {Array.from({ length: count }).map((_, i) => (
          <span
            key={i}
            style={{ width: cellW }}
            className={cn(
              "h-2.5 rounded-full",
              errSet.has(i) ? "bg-destructive" : active ? "bg-primary" : "bg-primary/45",
            )}
          />
        ))}
      </span>
      {overflow && <span className="text-muted-foreground text-2xs tabular-nums">+{steps - count}</span>}
    </span>
  );
}
