import type { ComponentProps } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "./button";

interface SaveButtonProps extends Omit<ComponentProps<typeof Button>, "children"> {
  /** Mutation in flight — shows a spinner + saving label and disables the button. */
  pending: boolean;
  label: string;
  savingLabel: string;
}

/**
 * Save button with a legible in-flight state: while `pending`, it shows a
 * spinner + saving label (disabled) instead of flipping text for a few ms.
 * Pair with a success toast for confirmation. Shared across save flows.
 */
export function SaveButton({ pending, disabled, label, savingLabel, ...props }: SaveButtonProps) {
  return (
    <Button disabled={pending || disabled} aria-busy={pending} {...props}>
      {pending && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
      {pending ? savingLabel : label}
    </Button>
  );
}
