import { cn } from "@/lib/utils";

/**
 * Card-style section container used across all settings pages.
 * Replaces the flat `<Separator>` pattern with a bordered card per topic.
 */
export function SettingsSection({
  title,
  description,
  action,
  children,
  footer,
  className,
}: {
  title?: string;
  description?: string;
  /** Optional element placed at the right of the header (e.g. an action button). */
  action?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const hasHeader = title || description || action;
  return (
    // `card` follows the `data-card-skin` theme: bordered skin → 1px border,
    // shadow skin → drop shadow (border-width collapses to 0). See components.css.
    <div className={cn("card rounded-xl", className)}>
      {/* Chrome bars share one floor height (`min-h-12` + `items-center`) so a
          single-line header and a button footer read as the same 48px height.
          Header keeps `py-2.5` — safe, because text is shorter than the floor,
          and it lets a two-line title+desc grow with breathing room. Footer
          takes NO vertical padding — its buttons already sit near the floor, so
          any padding would push it past 48px and break the match. */}
      {hasHeader && (
        <div className="flex min-h-12 items-center justify-between gap-4 border-b px-5 py-2.5">
          <div className="min-w-0">
            {title && <p className="text-sm font-semibold">{title}</p>}
            {description && <p className="text-muted-foreground mt-0.5 text-xs">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="px-5 py-5">{children}</div>
      {footer && <div className="flex min-h-12 items-center border-t px-5 [&>*]:flex-1">{footer}</div>}
    </div>
  );
}

/**
 * Horizontal row with label+description on the left and a control on the right.
 * Use inside a `<div className="divide-y">` to get hairline separators between rows.
 */
export function SettingsRow({
  label,
  description,
  children,
  indent,
  disabled,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
  indent?: boolean;
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0",
        indent && "pl-5",
        disabled && "opacity-50",
      )}
    >
      <div className="min-w-0">
        <p className="text-sm leading-none font-medium">{label}</p>
        {description && <p className="text-muted-foreground mt-1 text-xs">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
