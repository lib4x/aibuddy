"use client";

import type { ComponentProps, ReactNode } from "react";
import { ChevronDown, ChevronRight, Paperclip } from "lucide-react";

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
      // 几何说明（配合 QueueSectionLabel 的 w-4 bg-card chip）：
      //
      // write_todos 不再叠 mb-2（见 message-part.tsx 的 isChainTool）——相邻两个
      // todo 的物理 gap 只剩父容器 flex-gap-1.5 的 6px，跟 ChainBridge 一致。
      //
      //   下个 chip top = A_bottom + 6 (flex-gap) + 8 (py-2) = 14
      //   tail 末端 = A_bottom + 16  → 伸进下个 chip 区域 2px，被 chip bg 遮住，无 gap。
      //
      // 所以 QueueSection 与 ChainBridge 现在都用 `bottom: -16`，对齐 6px gap。
      // （历史：曾叠 mb-2 → 14px gap → 这里要 -24；mb-2 去掉后回到 -16。）
      //
      // 横向：用 `left-2 -translate-x-1/2` 自居中——left-2 = 8px = chip 宽 (w-4) 的
      // 一半，再回退元素自身宽度的一半，把 1px line 的中心落在 x=8，与 chip / icon
      // 中心对齐。不再写死 7.5px（= 8 − 0.5 的预算结果），chip 宽变了也自动跟随。
      <div className="border-muted-foreground/20 absolute top-[22px] bottom-[-16px] left-2 z-0 w-px -translate-x-1/2 border-l border-dashed" />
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
     * Width MUST be w-4 (= icon's own size) so chip horizontal center stays
     * at x=8, matching the connector line at left:7.5px. A wider chip (w-5 =
     * 20px) pushes the icon to x=10 while the line stays at x=8 — icon appears
     * 2px right of the line.
     *
     * Height is h-5 (= text-sm line-height 20px), NOT h-4. The row uses
     * `items-start` (icon pinned to the FIRST line when the label wraps), so a
     * 16px-tall chip top-aligns and its center lands ~2px ABOVE the text's
     * line-box center → icon reads "too high / 靠上". h-5 gives the chip the
     * same line-box as the text and centers the icon within it — identical to
     * the chevron's `h-5 items-center` wrapper below.
     *
     * `rounded-sm` keeps a subtle tile feel without dominating; `relative
     * z-10` ensures the chip renders above the absolutely-positioned line.
     */}
    <span className="bg-card relative z-10 flex h-5 w-4 shrink-0 items-center justify-center rounded-sm">{icon}</span>
    <span className="min-w-0 flex-1">{label}</span>
    {!hideArrow && (
      // 展开 affordance 对齐 narration 行(ToolCompactRow / reasoning):size-3.5 + muted/40 +
      // 「右→下」交换式(非旋转)。状态走 trigger 上的 group-data-[state] —— 折叠 ChevronRight,
      // 展开 ChevronDown。full-width chip 行,箭头靠 flex-1 label 推到最右(与 T2 卡片头部一致)。
      <span className="text-muted-foreground/40 flex h-5 shrink-0 items-center">
        <ChevronRight className="size-3.5 group-data-[state=open]:hidden" />
        <ChevronDown className="hidden size-3.5 group-data-[state=open]:block" />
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
    <div className="border-muted-foreground/20 absolute top-[-8px] bottom-[-16px] left-2 z-0 w-px -translate-x-1/2 border-l border-dashed" />
    <div className="relative z-10 pl-6">{children}</div>
  </div>
);
