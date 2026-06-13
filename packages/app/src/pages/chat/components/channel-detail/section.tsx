import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";

// Shared presentational primitives for the channel-detail tabs (Overview,
// Behavior). Kept in one place so the two tabs render identical card / heading
// / field chrome instead of each re-declaring it.

export function ChannelCard({ children }: { children: ReactNode }) {
  return <div className="bg-card border-border/60 rounded-lg border p-4">{children}</div>;
}

export function Divider() {
  return <hr className="border-border/60 my-4" />;
}

export function SectionHeading({ title, description }: { title: string; description?: string }) {
  return (
    <div className={cn("flex flex-col gap-0.5", description ? "mb-3" : "mb-2")}>
      <span className="text-foreground text-sm font-semibold">{title}</span>
      {description && <span className="text-muted-foreground text-xs leading-snug">{description}</span>}
    </div>
  );
}

export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
    </div>
  );
}
