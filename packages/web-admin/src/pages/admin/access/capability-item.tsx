import { Link2, ShieldAlert } from "lucide-react";

import { ADMIN_SENSITIVE_PERMISSIONS } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";

import { useAccessText } from "./access-ui";

export const capabilityGridClass =
  "grid grid-cols-1 gap-2 @min-[560px]:grid-cols-2 @min-[840px]:grid-cols-3 @min-[1160px]:grid-cols-4";
export const capabilityGroupHeadingClass =
  "bg-card/95 sticky top-0 z-10 mb-2 flex h-9 items-center justify-between gap-3 text-xs font-medium";

interface CapabilityItemProps {
  permissionKey: string;
  name: string;
  description: string;
  onDetail: () => void;
  selection?: {
    id: string;
    checked: boolean;
    disabled: boolean;
    pending?: boolean;
    onChange: (checked: boolean) => void;
  };
  change?: "add" | "remove";
  dependency?: { label: string; description: string; onOpen?: () => void };
  relatedRoles?: { label: string; onOpen: () => void };
  testId?: string;
}

/** Shared permission presentation; selection and authorization writes remain owned by the role editor. */
export function CapabilityItem({
  permissionKey,
  name,
  description,
  onDetail,
  selection,
  change,
  dependency,
  relatedRoles,
  testId,
}: CapabilityItemProps) {
  const text = useAccessText();
  const textClass = `min-w-0 text-left text-xs font-medium ${selection?.disabled ? "" : "cursor-pointer"}`;
  const descriptionClass = `text-muted-foreground mt-1 block line-clamp-2 text-[11px] leading-relaxed ${selection && !selection.disabled ? "cursor-pointer" : ""}`;
  return (
    <div
      data-testid={testId}
      data-capability-key={permissionKey}
      className={`card bg-muted/30 hover:bg-muted/40 flex min-h-16 items-start gap-2.5 rounded-md px-3 py-2.5 transition-colors ${change === "remove" ? "outline-destructive/30 outline-1 -outline-offset-1" : selection?.checked ? "outline-primary/20 outline-1 -outline-offset-1" : ""}`}
    >
      {selection && (
        <Checkbox
          id={selection.id}
          aria-label={name}
          className="mt-0.5 shrink-0"
          checked={selection.checked}
          disabled={selection.disabled}
          aria-disabled={selection.disabled || selection.pending}
          onCheckedChange={(checked) => {
            if (!selection.pending) selection.onChange(checked === true);
          }}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex h-5 min-w-0 items-center gap-1.5">
          {selection ? (
            <label htmlFor={selection.id} className={`${textClass} truncate`} title={`${name} · ${permissionKey}`}>
              {name}
            </label>
          ) : (
            <button
              className={`${textClass} truncate hover:underline`}
              title={`${name} · ${permissionKey}`}
              onClick={onDetail}
            >
              {name}
            </button>
          )}
          {ADMIN_SENSITIVE_PERMISSIONS.includes(permissionKey) && (
            <span title={text("catalogView.sensitive")}>
              <ShieldAlert
                className="size-3.5 text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"
                aria-label={text("catalogView.sensitive")}
              />
            </span>
          )}
          {dependency &&
            (dependency.onOpen ? (
              <button
                title={dependency.description}
                aria-label={dependency.label}
                className="text-muted-foreground hover:text-foreground"
                onClick={dependency.onOpen}
              >
                <Link2 className="size-3.5" />
              </button>
            ) : (
              <span title={dependency.description}>
                <Link2 className="text-muted-foreground size-3.5" aria-label={dependency.label} />
              </span>
            ))}
          {change && (
            <Badge
              variant="secondary"
              className={`shrink-0 text-[10px] ${change === "add" ? "bg-[var(--token-success)]/10 text-[var(--token-success-dark)] dark:text-[var(--token-success)]" : "bg-destructive/10 text-destructive"}`}
            >
              {text(change === "add" ? "draftAdd" : "draftRemove")}
            </Badge>
          )}
        </div>
        {selection ? (
          <label htmlFor={selection.id} className={descriptionClass} title={description}>
            {description}
          </label>
        ) : (
          <p className={descriptionClass} title={description}>
            {description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Button size="sm" variant="link" className="h-6 px-0 text-[11px]" onClick={onDetail}>
          {text("details")}
        </Button>
        {relatedRoles && (
          <button
            className="text-muted-foreground hover:text-foreground text-[10px] hover:underline"
            onClick={relatedRoles.onOpen}
          >
            {relatedRoles.label}
          </button>
        )}
      </div>
    </div>
  );
}
