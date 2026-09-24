"use client";

import type { ComponentProps, HTMLAttributes, ReactElement, ReactNode } from "react";
import { createContext, memo, useContext, useEffect, useRef, useState } from "react";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { useThrottle } from "ahooks";
import type { UIMessage } from "ai";
import { CheckCheck, ChevronLeft, ChevronRight, Copy } from "lucide-react";
import remarkBreaks from "remark-breaks";
import { defaultRemarkPlugins, Streamdown } from "streamdown";

import { cn } from "@/lib/utils";
import { KnowledgeCitationChip } from "@/components/knowledge/citation-chip";
import { buildRehypePluginsWithCitations, KNOWLEDGE_CITATION_TAG } from "@/components/knowledge/citation-rehype";

import { Button } from "../ui/button";
import { ButtonGroup, ButtonGroupText } from "../ui/button-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import {
  CodeBlockActions,
  CodeBlockContainer,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockFilename,
  CodeBlockHeader,
  CodeBlockTitle,
} from "./code-block";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      // gap-1: 隐藏的 footer(assistant 反馈 / user 复制)贴近气泡的紧凑落位;
      // 只影响「气泡 ↔ footer」这一对(team-panel 里 Message 只有单子元素,不受影响)。
      "group flex w-full flex-col gap-1",
      from === "user" ? "is-user ml-auto max-w-[95%] justify-end" : "is-assistant",
      className,
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({ children, className, ...props }: MessageContentProps) => (
  <div
    className={cn(
      // overflow-hidden is user-only: it exists to clip the bubble's children to its rounded-lg
      // corners. Assistant content has no bubble, so clipping there only slices tool cards'
      // surface-elevated shadows at the column edges (reads as "cut", not floating). Wide children
      // (code blocks / tables) manage their own overflow-x; min-w-0 + max-w-full bound the width.
      "is-user:dark flex max-w-full min-w-0 flex-col gap-2 text-sm",
      "group-[.is-user]:bg-secondary group-[.is-user]:text-foreground group-[.is-user]:ml-auto group-[.is-user]:w-fit group-[.is-user]:overflow-hidden group-[.is-user]:rounded-lg group-[.is-user]:px-4 group-[.is-user]:py-3",
      "group-[.is-assistant]:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({ className, children, ...props }: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = "ghost",
  size = "icon-sm",
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltip) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            <p>{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return button;
};

export type MessageCopyButtonProps = Omit<MessageActionProps, "children" | "onClick"> & {
  /** 待复制文本 */
  text: string;
  /** 复制成功后 tooltip / 图标回落到 idle 的毫秒数 */
  timeout?: number;
  /** 复制成功后的 tooltip;不传则沿用 idle 的 tooltip */
  copiedTooltip?: string;
};

/**
 * 复制按钮 —— 复用 MessageAction(tooltip icon button),内嵌剪贴板逻辑与 Copy→CheckCheck
 * 的成功态切换(与 CodeBlockCopyButton 同款反馈,但接受任意 `text`,不绑 code-block 上下文)。
 * 供任意消息(user / assistant)的工具栏复用。
 */
export const MessageCopyButton = ({
  text,
  timeout = 2000,
  tooltip,
  copiedTooltip,
  ...props
}: MessageCopyButtonProps) => {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timeoutRef.current), []);

  const handleCopy = async () => {
    if (typeof window === "undefined" || !navigator?.clipboard?.writeText || copied) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timeoutRef.current = window.setTimeout(() => setCopied(false), timeout);
    } catch {
      // 剪贴板不可用(权限 / 非安全上下文)—— 静默降级,不打断阅读
    }
  };

  const Icon = copied ? CheckCheck : Copy;

  return (
    <MessageAction tooltip={copied ? (copiedTooltip ?? tooltip) : tooltip} onClick={handleCopy} {...props}>
      <Icon className="size-3.5" />
    </MessageAction>
  );
};

interface MessageBranchContextType {
  currentBranch: number;
  totalBranches: number;
  goToPrevious: () => void;
  goToNext: () => void;
  branches: ReactElement[];
  setBranches: (branches: ReactElement[]) => void;
}

const MessageBranchContext = createContext<MessageBranchContextType | null>(null);

const useMessageBranch = () => {
  const context = useContext(MessageBranchContext);

  if (!context) {
    throw new Error("MessageBranch components must be used within MessageBranch");
  }

  return context;
};

export type MessageBranchProps = HTMLAttributes<HTMLDivElement> & {
  defaultBranch?: number;
  onBranchChange?: (branchIndex: number) => void;
};

export const MessageBranch = ({ defaultBranch = 0, onBranchChange, className, ...props }: MessageBranchProps) => {
  const [currentBranch, setCurrentBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<ReactElement[]>([]);

  const handleBranchChange = (newBranch: number) => {
    setCurrentBranch(newBranch);
    onBranchChange?.(newBranch);
  };

  const goToPrevious = () => {
    const newBranch = currentBranch > 0 ? currentBranch - 1 : branches.length - 1;
    handleBranchChange(newBranch);
  };

  const goToNext = () => {
    const newBranch = currentBranch < branches.length - 1 ? currentBranch + 1 : 0;
    handleBranchChange(newBranch);
  };

  const contextValue: MessageBranchContextType = {
    currentBranch,
    totalBranches: branches.length,
    goToPrevious,
    goToNext,
    branches,
    setBranches,
  };

  return (
    <MessageBranchContext.Provider value={contextValue}>
      <div className={cn("grid w-full gap-2 [&>div]:pb-0", className)} {...props} />
    </MessageBranchContext.Provider>
  );
};

export type MessageBranchContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageBranchContent = ({ children, ...props }: MessageBranchContentProps) => {
  const { currentBranch, setBranches, branches } = useMessageBranch();
  const childrenArray = Array.isArray(children) ? children : [children];

  // Use useEffect to update branches when they change
  useEffect(() => {
    if (branches.length !== childrenArray.length) {
      setBranches(childrenArray);
    }
  }, [childrenArray, branches, setBranches]);

  return childrenArray.map((branch, index) => (
    <div
      className={cn("grid gap-2 overflow-hidden [&>div]:pb-0", index === currentBranch ? "block" : "hidden")}
      key={branch.key}
      {...props}
    >
      {branch}
    </div>
  ));
};

export type MessageBranchSelectorProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

export const MessageBranchSelector = ({ className, from, ...props }: MessageBranchSelectorProps) => {
  const { totalBranches } = useMessageBranch();

  // Don't render if there's only one branch
  if (totalBranches <= 1) {
    return null;
  }

  return (
    <ButtonGroup
      className="[&>*:not(:first-child)]:rounded-l-md [&>*:not(:last-child)]:rounded-r-md"
      orientation="horizontal"
      {...props}
    />
  );
};

export type MessageBranchPreviousProps = ComponentProps<typeof Button>;

export const MessageBranchPrevious = ({ children, ...props }: MessageBranchPreviousProps) => {
  const { goToPrevious, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Previous branch"
      disabled={totalBranches <= 1}
      onClick={goToPrevious}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronLeft className="size-3.5" />}
    </Button>
  );
};

export type MessageBranchNextProps = ComponentProps<typeof Button>;

export const MessageBranchNext = ({ children, ...props }: MessageBranchNextProps) => {
  const { goToNext, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Next branch"
      disabled={totalBranches <= 1}
      onClick={goToNext}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronRight className="size-3.5" />}
    </Button>
  );
};

export type MessageBranchPageProps = HTMLAttributes<HTMLSpanElement>;

export const MessageBranchPage = ({ className, ...props }: MessageBranchPageProps) => {
  const { currentBranch, totalBranches } = useMessageBranch();

  return (
    <ButtonGroupText
      className={cn("text-muted-foreground border-none bg-transparent shadow-none", className)}
      {...props}
    >
      {currentBranch + 1} of {totalBranches}
    </ButtonGroupText>
  );
};

export type MessageResponseProps = ComponentProps<typeof Streamdown> & {
  isStreaming?: boolean;
};

const REHYPE_PLUGINS = buildRehypePluginsWithCitations();

export const MessageResponse = memo(
  ({ className, children, isStreaming, ...props }: MessageResponseProps) => {
    return (
      <Streamdown
        className={cn("size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0", className)}
        remarkPlugins={[...Object.values(defaultRemarkPlugins), remarkBreaks]}
        // Default raw → sanitize → harden, with `kb://` knowledge citations turned into chips.
        rehypePlugins={REHYPE_PLUGINS}
        isAnimating={isStreaming}
        plugins={{ code, cjk }}
        controls={{ table: false }}
        animated
        components={{
          // Custom elements get untyped props — narrow the two we use.
          [KNOWLEDGE_CITATION_TAG]: (props: Record<string, unknown>) => (
            <KnowledgeCitationChip href={typeof props.href === "string" ? props.href : undefined}>
              {props.children as ReactNode}
            </KnowledgeCitationChip>
          ),
          table: ({ node: _node, className: tableClassName, ...tableProps }) => (
            <div className="border-border my-4 overflow-x-auto rounded-md border">
              <table className={cn("divide-border w-full divide-y", tableClassName)} {...tableProps} />
            </div>
          ),
          pre: ({ children }) => {
            const childElement = children as ReactElement;
            const childProps = childElement?.props as { children?: string; className?: string } | undefined;
            const codeContent = childProps?.children || "";
            const languageClass = childProps?.className?.replace("language-", "") || "text";
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const language = languageClass as any;

            return (
              <CodeBlockContainer language={languageClass}>
                <CodeBlockHeader className="text-sm">
                  <CodeBlockTitle>
                    <CodeBlockFilename>{languageClass}</CodeBlockFilename>
                  </CodeBlockTitle>
                  <CodeBlockActions>
                    {/* size-auto + p-0: copy 图标不撑高头部,行高由 text-sm + py-2 决定,
                        与工具展开头部(bg-sidebar … px-3 py-2)对齐 —— 见 notebook-code.tsx 的 CopyButton */}
                    <CodeBlockCopyButton className="text-muted-foreground/60 hover:text-foreground size-auto p-0 hover:bg-transparent" />
                  </CodeBlockActions>
                </CodeBlockHeader>
                <CodeBlockContent code={codeContent} language={language} showLineNumbers={false} />
              </CodeBlockContainer>
            );
          },
        }}
        {...props}
      >
        {children}
      </Streamdown>
    );
  },
  (prevProps, nextProps) => {
    if (prevProps.isStreaming !== nextProps.isStreaming) {
      return false;
    }

    if (typeof prevProps.children === "string" && typeof nextProps.children === "string") {
      return prevProps.children === nextProps.children;
    }

    return prevProps.children === nextProps.children;
  },
);

MessageResponse.displayName = "MessageResponse";

export type ThrottledMessageResponseProps = MessageResponseProps & {
  throttle?: Parameters<typeof useThrottle>[1];
};

export const ThrottledMessageResponse = memo(
  ({ children, throttle = { wait: 50 }, ...props }: ThrottledMessageResponseProps) => {
    const throttledChildren = useThrottle(children, throttle);

    return <MessageResponse {...props}>{throttledChildren}</MessageResponse>;
  },
);

ThrottledMessageResponse.displayName = "ThrottledMessageResponse";

export type MessageToolbarProps = ComponentProps<"div">;

export const MessageToolbar = ({ className, children, ...props }: MessageToolbarProps) => (
  <div className={cn("mt-4 flex w-full items-center justify-between gap-4", className)} {...props}>
    {children}
  </div>
);
