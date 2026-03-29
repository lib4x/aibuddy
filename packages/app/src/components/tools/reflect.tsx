import { Brain } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { ReflectInput, ReflectOutput } from "@zapvol/common/tools/reflect.tool";

import { cn } from "@/lib/utils";

export const ReflectComponent = ({ part }: ToolComponentProps<ReflectOutput>) => {
  const input = part.input as ReflectInput | undefined;

  if (!input?.thoughts) return null;

  return (
    <div
      className={cn(
        "bg-muted/30 my-2 flex items-start gap-3 rounded-lg border px-4 py-3",
        "text-muted-foreground hover:bg-muted/50 text-sm transition-all",
      )}
    >
      <Brain className="text-primary/60 mt-0.5 size-4 shrink-0" />
      <div className="flex-1 space-y-1">
        <div className="leading-relaxed whitespace-pre-wrap">{input.thoughts}</div>
      </div>
    </div>
  );
};
