import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));

interface Props {
  value: string;
  onChange: (value: string) => void;
}

/** Two click-to-select dropdowns for HH and MM, separated by a muted colon. */
export function TimeField({ value, onChange }: Props) {
  const [hh, mm] = parse(value);

  return (
    <div className="inline-flex items-center gap-1">
      <Select value={hh} onValueChange={(h) => onChange(`${h}:${mm}`)}>
        <SelectTrigger className="w-20 tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent matchTriggerWidth className="max-h-72">
          {HOURS.map((h) => (
            <SelectItem key={h} value={h} className="tabular-nums">
              {h}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-muted-foreground/60 select-none">:</span>
      <Select value={mm} onValueChange={(m) => onChange(`${hh}:${m}`)}>
        <SelectTrigger className="w-20 tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent matchTriggerWidth className="max-h-72">
          {MINUTES.map((m) => (
            <SelectItem key={m} value={m} className="tabular-nums">
              {m}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function parse(s: string): [string, string] {
  const [h = "09", m = "00"] = s.split(":");
  return [pad(parseInt(h, 10) || 0), pad(parseInt(m, 10) || 0)];
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
