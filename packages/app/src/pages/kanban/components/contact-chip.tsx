import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

/**
 * Compact person chip used by `contact` FieldType — avatar (initials) + name.
 * Shared between card display (`FieldDisplay`) and the contact picker
 * (`ContactControl` in `edit-card-dialog`) so person fields render the same
 * everywhere they appear.
 */
export function ContactChip({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <Avatar className="size-5 shrink-0 rounded-sm">
        <AvatarFallback className="bg-primary text-primary-foreground text-2xs rounded-sm font-medium">
          {getInitials(name)}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Up-to-2-character initials from a free-form name. Falls back to "?" for
 * empty / whitespace input so the avatar is never an empty circle.
 */
export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return (words[0]?.[0] ?? "?").toUpperCase();
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase();
}
