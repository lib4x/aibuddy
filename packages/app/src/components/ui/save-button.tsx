import type { ComponentProps } from "react";
import { Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "./button";

interface SaveButtonProps extends Omit<ComponentProps<typeof Button>, "children"> {
  /** Mutation in flight — shows a spinner + saving label and disables the button. */
  pending: boolean;
  label: string;
  /**
   * Busy label. Omit (or set equal to `label`) to keep the text constant and let
   * only the leading icon morph into the spinner — the zero-width-change variant.
   */
  savingLabel?: string;
  /**
   * Optional leading icon. When set, idle shows the icon and busy swaps it for the
   * spinner in the same fixed-size slot. Pair with a constant label for a button
   * whose width never changes across states.
   */
  icon?: LucideIcon;
}

/**
 * Save button with a legible in-flight state. Two width-stable patterns, one
 * component — the button NEVER resizes when the async action toggles:
 *
 * 1. Label-swap (`label` ≠ `savingLabel`): both labels are stacked in one grid
 *    cell (only the active one visible), so the button sizes to the wider state
 *    + spinner. Use when the changed text is the point ("Save" → "Saving…").
 * 2. Icon-morph (pass `icon`, keep the label constant): the leading icon becomes
 *    the spinner while the text stays put. Width is trivially constant. Use when
 *    space is tight or the label carries the meaning on its own.
 *
 * Pair with a success toast for confirmation. Shared across save flows.
 */
export function SaveButton({
  pending,
  disabled,
  label,
  savingLabel,
  icon: Icon,
  className,
  ...props
}: SaveButtonProps) {
  const busyLabel = savingLabel ?? label;
  return (
    <Button
      disabled={pending || disabled}
      aria-busy={pending}
      // Neutral high-contrast primary action — near-black in light, near-white in
      // dark. Overrides the accent (`bg-primary`) so the save CTA blends with muted
      // cards while still outranking an outline Cancel. Callers can override via
      // className (twMerge keeps the later class).
      className={cn("bg-foreground text-background hover:bg-foreground/90", className)}
      {...props}
    >
      <span className="grid">
        <span
          aria-hidden={pending}
          className={cn(
            "col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5",
            pending && "invisible",
          )}
        >
          {Icon && <Icon className="size-3.5 shrink-0" />}
          {label}
        </span>
        <span
          aria-hidden={!pending}
          className={cn(
            "col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5",
            !pending && "invisible",
          )}
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          {busyLabel}
        </span>
      </span>
    </Button>
  );
}
