"use client";

import type { ComponentProps, ReactNode } from "react";
import { Children, createContext, isValidElement, memo, useContext, useEffect, useState } from "react";
import { useControllableState } from "@radix-ui/react-use-controllable-state";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { Brain, ChevronDown, ChevronRight } from "lucide-react";
import { Streamdown } from "streamdown";

import { cn } from "@/lib/utils";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { Shimmer } from "./shimmer";

interface ReasoningContextValue {
  isStreaming: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  duration: number | undefined;
}

const ReasoningContext = createContext<ReasoningContextValue | null>(null);

export const useReasoning = () => {
  const context = useContext(ReasoningContext);
  if (!context) {
    throw new Error("Reasoning components must be used within Reasoning");
  }
  return context;
};

export type ReasoningProps = ComponentProps<typeof Collapsible> & {
  isStreaming?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  duration?: number;
};

const AUTO_CLOSE_DELAY = 1000;
const MS_IN_S = 1000;

/**
 * 从 compound children 里取出 ReasoningContent 的文本(其 `children` 声明即 string)。
 * 用于让 Reasoning 自持判空:没有真正的思考文本就整块不渲染,不冒"思考中…/思考已完成"空壳。
 * 引用了下方声明的 ReasoningContent —— 仅在运行时(render 时)调用,此时已初始化,安全。
 */
function reasoningTextOf(children: ReactNode): string {
  let text = "";
  Children.forEach(children, (child) => {
    if (isValidElement(child) && child.type === ReasoningContent) {
      const inner = (child.props as { children?: string }).children;
      if (typeof inner === "string") text += inner;
    }
  });
  return text;
}

export const Reasoning = memo(
  ({
    className,
    isStreaming = false,
    open,
    defaultOpen = false,
    onOpenChange,
    duration: durationProp,
    children,
    ...props
  }: ReasoningProps) => {
    const [isOpen, setIsOpen] = useControllableState({
      prop: open,
      defaultProp: defaultOpen,
      onChange: onOpenChange,
    });
    const [duration, setDuration] = useControllableState({
      prop: durationProp,
      defaultProp: undefined,
    });

    const [hasAutoClosed, setHasAutoClosed] = useState(false);
    const [startTime, setStartTime] = useState<number | null>(null);

    // Track duration when streaming starts and ends
    useEffect(() => {
      if (isStreaming) {
        if (startTime === null) {
          setStartTime(Date.now());
        }
      } else if (startTime !== null) {
        setDuration(Math.ceil((Date.now() - startTime) / MS_IN_S));
        setStartTime(null);
      }
    }, [isStreaming, startTime, setDuration]);

    // Auto-open when streaming starts, auto-close when streaming ends (once only)
    useEffect(() => {
      if (defaultOpen && !isStreaming && isOpen && !hasAutoClosed) {
        // Add a small delay before closing to allow user to see the content
        const timer = setTimeout(() => {
          setIsOpen(false);
          setHasAutoClosed(true);
        }, AUTO_CLOSE_DELAY);

        return () => clearTimeout(timer);
      }
    }, [isStreaming, isOpen, defaultOpen, setIsOpen, hasAutoClosed]);

    const handleOpenChange = (newOpen: boolean) => {
      setIsOpen(newOpen);
    };

    // 组件自持:无思考文本(Claude opus-4.7+ 的 display:"omitted"、或模型没产出可见思考)
    // 就整块不渲染 —— 连"思考中…"外壳都不出。任何调用方无需在外面判空。即使 isStreaming
    // 也照样隐藏:omitted 时文本永不到来,summarized 时首 token 一到即出现,不闪空壳。
    // 注:置于所有 hooks 之后,不违反 hooks 顺序规则。
    if (!reasoningTextOf(children).trim()) return null;

    return (
      <ReasoningContext.Provider value={{ isStreaming, isOpen, setIsOpen, duration }}>
        <Collapsible className={cn("not-prose", className)} onOpenChange={handleOpenChange} open={isOpen} {...props}>
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    );
  },
);

export type ReasoningTriggerProps = ComponentProps<typeof CollapsibleTrigger> & {
  getThinkingMessage?: (isStreaming: boolean, duration?: number) => ReactNode;
};

const defaultGetThinkingMessage = (isStreaming: boolean, duration?: number) => {
  if (isStreaming || duration === 0) {
    return <Shimmer duration={1}>思考中...</Shimmer>;
  }
  if (duration === undefined) {
    return <p>思考已完成</p>;
  }
  return <p>思考耗时 {duration} 秒</p>;
};

export const ReasoningTrigger = memo(
  ({ className, children, getThinkingMessage = defaultGetThinkingMessage, ...props }: ReasoningTriggerProps) => {
    const { isStreaming, isOpen, duration } = useReasoning();

    return (
      <CollapsibleTrigger
        className={cn(
          // py-1 + size-3.5 icon 与 narration 行(ToolCompactRow borderless)同一套度量——
          // reasoning 与 search / memory / skill 等旁白行在 chat 流里读起来是同一种语言。
          // cursor-pointer:该 trigger 可点(展开/收起),与其它可点工具行的小手保持一致。
          "text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2 py-1 text-sm transition-colors",
          className,
        )}
        {...props}
      >
        {children ?? (
          <>
            <Brain className="size-3.5" />
            {getThinkingMessage(isStreaming, duration)}
            {/* 展开 affordance 复用 narration 行的「右→下」交换式(非旋转),size-3.5 +
                muted/40,跟 ToolCompactRow 的 chevron 同字形同faintness。 */}
            {isOpen ? (
              <ChevronDown className="text-muted-foreground/40 size-3.5" />
            ) : (
              <ChevronRight className="text-muted-foreground/40 size-3.5" />
            )}
          </>
        )}
      </CollapsibleTrigger>
    );
  },
);

export type ReasoningContentProps = ComponentProps<typeof CollapsibleContent> & {
  children: string;
};

export const ReasoningContent = memo(({ className, children, ...props }: ReasoningContentProps) => (
  <CollapsibleContent
    className={cn(
      // 无上边距:trigger 已有 py-1 的 4px 下呼吸即足够。reasoning 是 borderless 旁白
      // 语域,detail 紧贴折叠行读起来才连贯;原 mt-4(16px)是 ai-element 默认值,从未按
      // 本项目的旁白度量校准,读起来文字离折叠行过远。
      "text-sm",
      "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 text-muted-foreground data-[state=closed]:animate-out data-[state=open]:animate-in outline-none",
      className,
    )}
    {...props}
  >
    <Streamdown {...(props as any)}>{children}</Streamdown>
  </CollapsibleContent>
));

Reasoning.displayName = "Reasoning";
ReasoningTrigger.displayName = "ReasoningTrigger";
ReasoningContent.displayName = "ReasoningContent";
