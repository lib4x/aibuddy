"use client";

import { useEffect, useRef, useState } from "react";
import { Brain, ChevronDown } from "lucide-react";
import { Streamdown } from "streamdown";

import type { ToolComponentProps } from "@zapvol/common";
import type { ReflectInput, ReflectOutput } from "@zapvol/common/tools/reflect.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const AUTO_CLOSE_DELAY = 1000;

export const ReflectComponent = ({ part }: ToolComponentProps<ReflectOutput>) => {
  const input = part.input as ReflectInput | undefined;
  const [isOpen, setIsOpen] = useState(false);
  const hasAutoClosedRef = useRef(false);
  const wasStreamingRef = useRef(false);

  const isStreaming = part.state === "input-streaming" || part.state === "input-available";

  // Auto-open when streaming starts, auto-close when streaming ends
  useEffect(() => {
    if (isStreaming) {
      wasStreamingRef.current = true;
      setIsOpen(true);
    } else if (wasStreamingRef.current && !hasAutoClosedRef.current) {
      const timer = setTimeout(() => {
        setIsOpen(false);
        hasAutoClosedRef.current = true;
      }, AUTO_CLOSE_DELAY);
      return () => clearTimeout(timer);
    }
  }, [isStreaming]);

  if (!input?.thoughts) return null;

  return (
    <Collapsible
      className={cn(
        "not-prose overflow-hidden rounded-md border transition-all",
        "bg-muted/40 !border-border",
        "hover:bg-muted/60",
      )}
      open={isOpen}
      onOpenChange={setIsOpen}
    >
      <CollapsibleTrigger className="flex w-full items-center justify-between px-2 py-1 text-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex size-5 shrink-0 items-center justify-center">
            <Brain className="text-muted-foreground size-4" />
          </div>
          <span className="text-foreground/90 min-w-0 truncate text-xs leading-normal font-medium">反思</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 pl-3">
          <span className="text-muted-foreground text-[11px] leading-none font-medium">
            {isStreaming ? <Shimmer duration={1}>反思中…</Shimmer> : "已完成"}
          </span>
          <ChevronDown
            className={cn("text-muted-foreground size-3 shrink-0 transition-transform", isOpen && "rotate-180")}
          />
        </div>
      </CollapsibleTrigger>
      <CollapsibleContent
        className={cn(
          "text-muted-foreground text-sm",
          "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 data-[state=closed]:animate-out data-[state=open]:animate-in outline-none",
        )}
      >
        <div className="border-t px-3 py-2">
          <Streamdown>{input.thoughts}</Streamdown>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
