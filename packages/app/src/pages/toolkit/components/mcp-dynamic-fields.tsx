import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// ============================================================================
// Shared types
// ============================================================================

export interface ListItem {
  id: number;
  value: string;
}

export interface KvItem {
  id: number;
  key: string;
  value: string;
}

let _nextId = 1;
export const genId = () => _nextId++;

// ============================================================================
// Dynamic single-value list (arguments, env passthrough)
// ============================================================================

export function DynamicList({
  label,
  items,
  setItems,
  addLabel,
  disabled,
}: {
  label: string;
  items: ListItem[];
  setItems: React.Dispatch<React.SetStateAction<ListItem[]>>;
  addLabel: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <Label className="text-sm font-medium">{label}</Label>
      <div className="mt-1.5 space-y-2">
        {items.map((item, idx) => (
          <div key={item.id} className="flex items-center gap-2">
            <Input
              className="flex-1"
              aria-label={`${label} ${idx + 1}`}
              value={item.value}
              disabled={disabled}
              onChange={(e) => setItems((p) => p.map((x) => (x.id === item.id ? { ...x, value: e.target.value } : x)))}
            />
            {!disabled && (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-foreground size-8 shrink-0"
                onClick={() => setItems((p) => p.filter((x) => x.id !== item.id))}
                aria-label={`Remove ${label} ${idx + 1}`}
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        ))}
        {!disabled && (
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => setItems((p) => [...p, { id: genId(), value: "" }])}
          >
            <Plus className="size-4" />
            {addLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Dynamic key-value list (env vars, headers)
// ============================================================================

export function DynamicKvList({
  label,
  items,
  setItems,
  addLabel,
  disabled,
}: {
  label: string;
  items: KvItem[];
  setItems: React.Dispatch<React.SetStateAction<KvItem[]>>;
  addLabel: string;
  disabled?: boolean;
}) {
  const update = (id: number, field: "key" | "value", val: string) =>
    setItems((p) => p.map((x) => (x.id === id ? { ...x, [field]: val } : x)));

  return (
    <div>
      <Label className="text-sm font-medium">{label}</Label>
      <div className="mt-1.5 space-y-2">
        {items.map((item, idx) => (
          <div key={item.id} className="flex items-center gap-2">
            <Input
              className="flex-1"
              placeholder="Key"
              aria-label={`${label} key ${idx + 1}`}
              value={item.key}
              disabled={disabled}
              onChange={(e) => update(item.id, "key", e.target.value)}
            />
            <Input
              className="flex-1"
              placeholder="Value"
              aria-label={`${label} value ${idx + 1}`}
              value={item.value}
              disabled={disabled}
              onChange={(e) => update(item.id, "value", e.target.value)}
            />
            {!disabled && (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-foreground size-8 shrink-0"
                onClick={() => setItems((p) => p.filter((x) => x.id !== item.id))}
                aria-label={`Remove ${label} ${idx + 1}`}
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        ))}
        {!disabled && (
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => setItems((p) => [...p, { id: genId(), key: "", value: "" }])}
          >
            <Plus className="size-4" />
            {addLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
