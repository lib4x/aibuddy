"use client";

import type { ComponentProps, ReactNode } from "react";
import { ChevronDown, Paperclip } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { ScrollArea } from "../ui/scroll-area";

export interface QueueMessagePart {
  type: string;
  text?: string;
  url?: string;
  filename?: string;
  mediaType?: string;
}

export interface QueueMessage {
  id: string;
  parts: QueueMessagePart[];
}

export interface QueueTodo {
  id: string;
  title: string;
  description?: string;
  status?: "pending" | "completed";
}

export type QueueItemProps = ComponentProps<"li">;

export const QueueItem = ({ className, ...props }: QueueItemProps) => (
  <li
    className={cn("group hover:bg-muted flex flex-col gap-1 rounded-md px-3 py-1 text-sm transition-colors", className)}
    {...props}
  />
);

export type QueueItemIndicatorProps = ComponentProps<"span"> & {
  completed?: boolean;
};

export const QueueItemIndicator = ({ completed = false, className, ...props }: QueueItemIndicatorProps) => (
  <span
    className={cn(
      "mt-0.5 inline-block size-2.5 shrink-0 rounded-full border",
      completed ? "border-muted-foreground/20 bg-muted-foreground/10" : "border-muted-foreground/50",
      className,
    )}
    {...props}
  />
);

export type QueueItemContentProps = ComponentProps<"span"> & {
  completed?: boolean;
};

export const QueueItemContent = ({ completed = false, className, ...props }: QueueItemContentProps) => (
  <span
    className={cn("grow break-words", completed ? "text-muted-foreground line-through" : "text-foreground", className)}
    {...props}
  />
);

export type QueueItemDescriptionProps = ComponentProps<"div"> & {
  completed?: boolean;
};

export const QueueItemDescription = ({ completed = false, className, ...props }: QueueItemDescriptionProps) => (
  <div
    className={cn(
      "ml-6 text-xs",
      completed ? "text-muted-foreground/40 line-through" : "text-muted-foreground",
      className,
    )}
    {...props}
  />
);

export type QueueItemActionsProps = ComponentProps<"div">;

export const QueueItemActions = ({ className, ...props }: QueueItemActionsProps) => (
  <div className={cn("flex gap-1", className)} {...props} />
);

export type QueueItemActionProps = Omit<ComponentProps<typeof Button>, "variant" | "size">;

export const QueueItemAction = ({ className, ...props }: QueueItemActionProps) => (
  <Button
    className={cn(
      "text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground size-auto rounded p-1 opacity-0 transition-opacity group-hover:opacity-100",
      className,
    )}
    size="icon"
    type="button"
    variant="ghost"
    {...props}
  />
);

export type QueueItemAttachmentProps = ComponentProps<"div">;

export const QueueItemAttachment = ({ className, ...props }: QueueItemAttachmentProps) => (
  <div className={cn("mt-1 flex flex-wrap gap-2", className)} {...props} />
);

export type QueueItemImageProps = ComponentProps<"img">;

export const QueueItemImage = ({ className, ...props }: QueueItemImageProps) => (
  <img alt="" className={cn("h-8 w-8 rounded border object-cover", className)} height={32} width={32} {...props} />
);

export type QueueItemFileProps = ComponentProps<"span">;

export const QueueItemFile = ({ children, className, ...props }: QueueItemFileProps) => (
  <span className={cn("bg-muted flex items-center gap-1 rounded border px-2 py-1 text-xs", className)} {...props}>
    <Paperclip className="size-3" />
    <span className="max-w-[100px] truncate">{children}</span>
  </span>
);

export type QueueListProps = ComponentProps<typeof ScrollArea>;

export const QueueList = ({ children, className, ...props }: QueueListProps) => (
  <ScrollArea className={cn("mt-2 -mb-1", className)} {...props}>
    <div className="pr-4">
      <ul>{children}</ul>
    </div>
  </ScrollArea>
);

export type QueueSectionProps = ComponentProps<typeof Collapsible> & {
  showLine?: boolean;
};

export const QueueSection = ({ className, showLine, children, defaultOpen = true, ...props }: QueueSectionProps) => (
  <Collapsible className={cn("relative", className)} defaultOpen={defaultOpen} {...props}>
    {showLine && (
      <div className="border-muted-foreground/20 absolute top-[24px] bottom-[-14px] left-[7.5px] z-0 w-px border-l border-dashed" />
    )}
    <div className="relative z-10">{children}</div>
  </Collapsible>
);

// QueueSectionTrigger - section header/trigger
export type QueueSectionTriggerProps = ComponentProps<"button">;

export const QueueSectionTrigger = ({ children, className, ...props }: QueueSectionTriggerProps) => (
  <CollapsibleTrigger asChild>
    <button
      className={cn(
        "group bg-muted/40 text-muted-foreground hover:bg-muted flex w-full items-start justify-between rounded-md px-3 py-2 text-left text-sm font-medium transition-colors",
        className,
      )}
      type="button"
      {...props}
    >
      {children}
    </button>
  </CollapsibleTrigger>
);

export type QueueSectionLabelProps = ComponentProps<"span"> & {
  label: ReactNode;
  icon?: React.ReactNode;
  hideArrow?: boolean;
};

export const QueueSectionLabel = ({ label, icon, hideArrow, className, ...props }: QueueSectionLabelProps) => (
  <span className={cn("flex items-start gap-2", className)} {...props}>
    <span className="flex h-5 shrink-0 items-center">{icon}</span>
    <span className="min-w-0 flex-1">{label}</span>
    {!hideArrow && (
      <span className="flex h-5 shrink-0 items-center">
        <ChevronDown className="size-4 rotate-180 transition-transform group-data-[state=closed]:rotate-0" />
      </span>
    )}
  </span>
);

// QueueSectionContent - collapsible content area
export type QueueSectionContentProps = ComponentProps<typeof CollapsibleContent> & {
  showLine?: boolean;
};

export const QueueSectionContent = ({ className, children, ...props }: QueueSectionContentProps) => (
  <CollapsibleContent className={cn(className)} {...props}>
    <div className="mt-1 pl-6">{children}</div>
  </CollapsibleContent>
);

export type QueueProps = ComponentProps<"div">;

export const Queue = ({ className, ...props }: QueueProps) => (
  <div
    className={cn(
      "border-border bg-background flex flex-col gap-2 rounded-xl border px-3 pt-2 pb-2 shadow-xs",
      className,
    )}
    {...props}
  />
);

/**
 * 在两个 QueueSection 之间穿插独立 part（如过渡叙述 text）时使用的桥接容器。
 * 在左侧 `7.5px` 处补一段虚线（与 QueueSection 的 connector line 同列同样式），
 * 上下各延伸到与相邻 section 的 line 重叠，让整个 chain 看起来连贯。
 * 内容用 `pl-6` 缩进，与 QueueSection 内的 subparts 缩进保持一致。
 */
export type ChainBridgeProps = ComponentProps<"div">;

export const ChainBridge = ({ className, children, ...props }: ChainBridgeProps) => (
  <div className={cn("relative", className)} {...props}>
    <div className="border-muted-foreground/20 absolute top-[-8px] bottom-[-14px] left-[7.5px] z-0 w-px border-l border-dashed" />
    <div className="relative z-10 pl-6">{children}</div>
  </div>
);
