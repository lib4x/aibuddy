"use client";

import type { ComponentProps, ElementType } from "react";
import { Wrench } from "lucide-react";

import { ZapvolToolPart } from "@zapvol/common";

import { cn } from "@/lib/utils";

import { TOOL_STATE_COLORS, TOOL_STATE_INLINE_INDICATORS, TOOL_STATE_LABELS_ZH } from "./tool-state-config";

export interface ToolInlineComponentProps extends Omit<ComponentProps<"div">, "part" | "title" | "content"> {
  part: ZapvolToolPart;
  icon: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  isSelected?: boolean;
  isPill?: boolean;
  isFullWidth?: boolean;
}

export const ToolInlineComponent = ({
  className,
  part,
  icon,
  title,
  description,
  isSelected,
  isPill = false,
  isFullWidth = true,
  ...props
}: ToolInlineComponentProps) => {
  const colors = TOOL_STATE_COLORS[part.state];
  const Indicator = TOOL_STATE_INLINE_INDICATORS[part.state];

  return (
    <div
      className={cn(
        "group cursor-pointer flex-col border px-2 py-1 transition-all",
        isFullWidth ? "flex w-full" : "inline-flex w-fit",
        isPill ? "rounded-full" : "rounded-md",
        colors.container,
        part.state === "input-streaming" && "border-dashed",
        isSelected
          ? "!border-primary/50 ring-primary/50 ring-1 ring-inset"
          : [colors.border, "hover:!border-primary/30"],
        className,
      )}
      {...props}
    >
      <div className="flex w-full items-center justify-between">
        {/* Left side: Icon, Title, Description */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-sm transition-colors",
              colors.iconFg,
            )}
          >
            {icon}
          </div>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="text-foreground/90 min-w-0 truncate text-xs leading-normal font-medium">{title}</span>
            {description && (
              <span className="text-muted-foreground truncate text-[11px] leading-normal">{description}</span>
            )}
          </div>
        </div>

        {/* Right side: State Label, Indicator */}
        <div className="flex shrink-0 items-center gap-1.5 pl-3">
          <span className={cn("text-[11px] leading-none font-medium transition-colors", colors.text)}>
            {TOOL_STATE_LABELS_ZH[part.state]}
          </span>
          {Indicator && <Indicator isSelected={isSelected} />}
        </div>
      </div>
    </div>
  );
};

export const UnknownToolComponent = ({ part, toolName }: { part: ZapvolToolPart; toolName: string }) => {
  return (
    <div className="flex flex-col gap-2">
      <ToolInlineComponent
        part={part}
        icon={<Wrench className="size-4" />}
        title={toolName}
        description="未注册组件的未知工具"
        isFullWidth
      />
      {(part.input || (part.state === "output-available" && (part as any).output)) && (
        <div className="bg-muted/30 text-muted-foreground rounded-md border p-2 text-xs">
          {part.input && (
            <div className="mb-2">
              <div className="mb-1 font-semibold">Input:</div>
              <pre className="bg-background/50 overflow-auto rounded p-2">
                {typeof part.input === "string" ? part.input : JSON.stringify(part.input, null, 2)}
              </pre>
            </div>
          )}
          {part.state === "output-available" && (part as any).output && (
            <div>
              <div className="mb-1 font-semibold">Output:</div>
              <pre className="bg-background/50 overflow-auto rounded p-2">
                {typeof (part as any).output === "string"
                  ? (part as any).output
                  : JSON.stringify((part as any).output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
