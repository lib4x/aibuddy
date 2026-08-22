import type { ReactNode } from "react";
import { Check, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Editor primitives shared by the expert editor's four steps.
 *
 * Accessibility contract kept in ONE place so every step inherits it:
 * - `FieldShell` wires label → control (`htmlFor`/`id`) and hint → control
 *   (`aria-describedby`), so screen readers announce the hint with the field.
 * - `CheckList` states its result in TEXT (never colour alone) and marks its
 *   icons `aria-hidden`; the icon is redundant decoration.
 * - Any panel whose content changes as a result of typing is wrapped in a
 *   `role="status"` live region by its caller, not here.
 */

export function StepIntro({ title }: { title: string }) {
  return <h2 className="text-xl leading-snug font-semibold tracking-tight text-balance">{title}</h2>;
}

export function EditorCard({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("bg-card rounded-xl border", className)}>{children}</section>;
}

/**
 * A flat, labelled block on the working surface. Sections stack with a hairline
 * divider instead of nesting white cards inside the (already white) panel — one
 * surface, hierarchy from type + spacing, not from a box around every group.
 */
export function FormSection({
  label,
  children,
  className,
}: {
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("bg-card rounded-xl border p-5 shadow-xs", className)}>
      {label !== undefined && (
        <h3 className="text-muted-foreground mb-4 text-[11px] font-semibold tracking-[0.08em] uppercase">{label}</h3>
      )}
      {children}
    </section>
  );
}

/**
 * Subtle inset surface for SECONDARY, mostly read-only content — routing probe,
 * structure checks, assistive prompts. A muted fill makes it read as feedback
 * subordinate to the primary form, not a competing card.
 */
export function InsetPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("bg-muted/60 border-border/60 rounded-xl border p-4", className)}>{children}</div>;
}

export function CardHeading({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint !== undefined && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

/** Label + control + hint, correctly associated. `id` must match the control. */
export function FieldShell({
  id,
  label,
  hint,
  required = false,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <label htmlFor={id} className="text-foreground text-[13px] font-medium">
        {label}
        {required && <span className="text-destructive ml-1">*</span>}
      </label>
      {children}
      {hint !== undefined && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs leading-relaxed text-pretty">
          {hint}
        </p>
      )}
    </div>
  );
}

export interface CheckItem {
  id: string;
  ok: boolean;
  label: string;
  hint?: string;
}

/**
 * Pass/attention list. The label carries the verdict in words, so the list is
 * readable without colour perception and without the icon.
 */
export function CheckList({ items, label }: { items: readonly CheckItem[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {items.map((item) => {
        const Icon = item.ok ? Check : TriangleAlert;
        return (
          <li key={item.id} className="flex items-start gap-2">
            <Icon
              aria-hidden="true"
              className={cn("mt-0.5 size-3.5 shrink-0", item.ok ? "text-emerald-600" : "text-muted-foreground")}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[13px] leading-snug">{item.label}</span>
              {item.hint !== undefined && (
                <span className="text-muted-foreground text-[11px] leading-relaxed text-pretty">{item.hint}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
