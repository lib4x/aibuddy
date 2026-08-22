import { cn } from "@/lib/utils";

/**
 * Left nav-rail primitives shared by the settings sub-pages that use the
 * "card + left rail + right detail" shell (provider keys, skills, knowledge,
 * MCP). Keeping the group heading + item styling here is what keeps those four
 * rails visually identical — width lives on the rail container (`w-52`), the
 * look lives here.
 */

/** Uppercase section heading grouping a set of {@link RailItem}s. */
export function RailGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="text-muted-foreground/60 mb-1.5 px-2.5 text-xs font-semibold tracking-wider uppercase">
        {label}
      </div>
      {children}
    </div>
  );
}

/**
 * Selectable rail row. `leading` hosts an icon, `trailing` a status dot / count.
 * Active rows read solid against the muted resting state.
 */
export function RailItem({
  active,
  onClick,
  leading,
  trailing,
  children,
}: {
  active: boolean;
  onClick?: () => void;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors",
        active
          ? "bg-accent text-accent-foreground font-medium"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      {leading}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </button>
  );
}
