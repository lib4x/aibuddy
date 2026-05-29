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
      // 几何说明（配合 QueueSectionLabel 的 size-4 bg-card chip）：
      //
      // **bottom: -24 关键**：相邻两个 write_todos 之间的物理 gap = 14px，
      // 不是 flex-gap-1.5 的 6px。每个 tool 在 message-part.tsx 里被外层
      // `<div className="mb-2">` 包了一层 margin-bottom: 8px（intentional —
      // tool-to-tool 呼吸感），叠加父容器的 gap-1.5 (6px) 共 14px。
      //
      //   tail 末端 = A_bottom + 24
      //   下个 chip top = A_bottom + 14 (mb-2 + flex-gap) + 8 (py-2) = 22
      //   → tail 末端伸进下个 chip 区域 2px，被 chip bg 遮住，无 gap。
      //
      // 之前 -16 是按 6px gap 算的，所以 tail 末端 = A_bottom + 16 <
      // A_bottom + 22 → 6px 可见空隙，line "很短就断了"。这就是不对称感的
      // 根源 —— 上下两侧其实都有 6px 空隙，但眼睛追上方长 line 的方向时不
      // 注意末端，盯下方 line 末端时空隙就明显。
      //
      // ChainBridge 不需要改：它没 mb-2，到下个 write_todos 只有 6px gap，
      // `bottom: -16` 刚好。
      //
      // 横向：line 在 x=7.5~8.5，chip 在 x=0~16，两者中心都在 x=8（icon 也
      // 在 x=8）—— chip / icon / line 三者完全水平居中对齐。
      <div className="border-muted-foreground/20 absolute top-[22px] bottom-[-24px] left-[7.5px] z-0 w-px border-l border-dashed" />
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
    {/*
     * Icon "chip" — opaque tile that masks the dashed connector line passing
     * behind it. Without this, the line at left:7.5 inside the icon's bbox
     * shows through the icon's transparent SVG canvas, causing the line-to-
     * icon junction to look misaligned even at pixel-perfect geometry.
     *
     * Size MUST be size-4 (= icon's own size) so chip horizontal center
     * stays at x=8, matching the connector line at left:7.5px. Using a
     * larger chip (size-5 = 20px) pushes the icon to chip center x=10 but
     * line stays at x=8 — icon appears 2px right of the line.
     *
     * `rounded-sm` keeps a subtle tile feel without dominating; `relative
     * z-10` ensures the chip renders above the absolutely-positioned line.
     */}
    <span className="bg-card relative z-10 flex size-4 shrink-0 items-center justify-center rounded-sm">{icon}</span>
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
 *
 * ChainBridge **没有 mb-2**（只有 write_todos 这种 tool 才有），所以到下个
 * write_todos 的 gap 只有 6px（flex-gap-1.5），`bottom: -16` 刚好伸进对方
 * chip 区 2px。不要照搬 QueueSection 的 -24。
 */
export type ChainBridgeProps = ComponentProps<"div">;

export const ChainBridge = ({ className, children, ...props }: ChainBridgeProps) => (
  <div className={cn("relative", className)} {...props}>
    <div className="border-muted-foreground/20 absolute top-[-8px] bottom-[-16px] left-[7.5px] z-0 w-px border-l border-dashed" />
    <div className="relative z-10 pl-6">{children}</div>
  </div>
);
