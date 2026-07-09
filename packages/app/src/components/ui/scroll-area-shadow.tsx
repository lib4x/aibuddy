"use client";

import * as React from "react";
import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";

import { cn } from "@/lib/utils";

import { ScrollBar } from "./scroll-area";

type Orientation = "vertical" | "horizontal" | "both";

interface ScrollAreaShadowProps extends React.ComponentProps<typeof ScrollAreaPrimitive.Root> {
  orientation?: Orientation;
  enableStartShadow?: boolean;
  enableEndShadow?: boolean;
  shadowSize?: number;
  scrollBarSize?: number;
  onScrollStateChange?: (state: {
    isAtStart: boolean;
    isAtEnd: boolean;
    direction: "up" | "down" | "left" | "right" | "none";
  }) => void;
  scrollBarClassName?: string;
  showNavButtons?: boolean;
  navButtonClassName?: string;
  scrollStep?: number;
  /**
   * Vertical only: keep the viewport pinned to the bottom while its content
   * grows (streaming tool output — file writes, diffs, shell logs). Set to the
   * tool's streaming/pending flag. While pinned, each content-size increase
   * snaps `scrollTop` to the end so the latest lines stay in view; the user
   * scrolling up releases the pin, and scrolling back to the bottom re-arms it.
   * Defaults to false — completed content opens at the top (read from the start).
   */
  followTail?: boolean;
  /**
   * Classes applied to the inner Radix Viewport. Use this when the Root
   * is content-sized (e.g. only has `max-height`, no explicit `height`) —
   * Radix's default `size-full` on the Viewport collapses to 0 in that
   * scenario; passing `max-h-56` here bounds the Viewport directly so its
   * overflow engages even with an auto-height Root.
   */
  viewportClassName?: string;
  /**
   * Override the gradient origin color of the start/end fade shadows.
   * Defaults to `bg-background`. Use this when the scroll area sits on a
   * non-default surface — e.g. `bg-sidebar` for T2 inline-expand bodies —
   * so the fade blends with the surrounding container instead of showing
   * a foreign color band at the edges.
   */
  shadowFromClass?: string;
}

const ScrollAreaShadow = React.forwardRef<React.ComponentRef<typeof ScrollAreaPrimitive.Root>, ScrollAreaShadowProps>(
  (
    {
      className,
      children,
      orientation = "vertical",
      enableStartShadow = true,
      enableEndShadow = true,
      shadowSize = 40,
      scrollBarSize = 4,
      onScrollStateChange,
      scrollBarClassName,
      showNavButtons = false,
      navButtonClassName,
      scrollStep = 300,
      viewportClassName,
      shadowFromClass = "from-background",
      followTail = false,
      ...props
    },
    ref,
  ) => {
    const [showStartShadow, setShowStartShadow] = React.useState(false);
    const [showEndShadow, setShowEndShadow] = React.useState(false);
    const viewportRef = React.useRef<HTMLDivElement>(null);
    const lastScrollTopRef = React.useRef<number>(0);
    const lastScrollLeftRef = React.useRef<number>(0);
    const onScrollStateChangeRef = React.useRef(onScrollStateChange);
    React.useEffect(() => {
      onScrollStateChangeRef.current = onScrollStateChange;
    }, [onScrollStateChange]);

    // followTail 贴底跟随:pinnedRef=是否仍跟随尾部(用户上翻置 false,回到底部置回 true)。
    // 用 ref 读 followTail,避免它随流式 start/stop 翻转导致 handleScroll 重建、observer 反复重订。
    const pinnedRef = React.useRef(true);
    const followTailRef = React.useRef(followTail);
    React.useEffect(() => {
      followTailRef.current = followTail;
    }, [followTail]);

    const isVertical = orientation === "vertical" || orientation === "both";
    const isHorizontal = orientation === "horizontal" || orientation === "both";

    const handleScroll = React.useCallback(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      let isAtStart = true;
      let isAtEnd = true;
      let direction: "up" | "down" | "left" | "right" | "none" = "none";

      if (isVertical) {
        const { scrollTop, scrollHeight, clientHeight } = viewport;
        const atTop = scrollTop <= 5;
        const atBottom = scrollHeight - scrollTop - clientHeight <= 5;

        if (scrollTop > lastScrollTopRef.current) direction = "down";
        else if (scrollTop < lastScrollTopRef.current) direction = "up";
        lastScrollTopRef.current = scrollTop;

        isAtStart = isAtStart && atTop;
        isAtEnd = isAtEnd && atBottom;
      }

      if (isHorizontal) {
        const { scrollLeft, scrollWidth, clientWidth } = viewport;
        const atLeft = scrollLeft <= 5;
        const atRight = scrollWidth - scrollLeft - clientWidth <= 5;

        if (direction === "none") {
          if (scrollLeft > lastScrollLeftRef.current) direction = "right";
          else if (scrollLeft < lastScrollLeftRef.current) direction = "left";
        }
        lastScrollLeftRef.current = scrollLeft;

        isAtStart = isAtStart && atLeft;
        isAtEnd = isAtEnd && atRight;
      }

      if (enableStartShadow) setShowStartShadow(!isAtStart);
      if (enableEndShadow) setShowEndShadow(!isAtEnd);

      // 更新贴底跟随意图:回到底部 → 重新跟随;用户上翻 → 松开。程序 snap 只向下(direction
      // 恒为 "down"/"none"),不会误触松开,因此无需区分程序滚动与用户滚动。
      if (followTailRef.current && isVertical) {
        if (isAtEnd) pinnedRef.current = true;
        else if (direction === "up") pinnedRef.current = false;
      }

      onScrollStateChangeRef.current?.({ isAtStart, isAtEnd, direction });
    }, [enableStartShadow, enableEndShadow, isVertical, isHorizontal]);

    const scrollBy = React.useCallback(
      (direction: "start" | "end") => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        const delta = direction === "end" ? scrollStep : -scrollStep;
        if (isHorizontal) {
          viewport.scrollBy({ left: delta, behavior: "smooth" });
        } else {
          viewport.scrollBy({ top: delta, behavior: "smooth" });
        }
      },
      [scrollStep, isHorizontal],
    );

    React.useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      handleScroll();
      viewport.addEventListener("scroll", handleScroll);

      // 内容增长时:若仍贴底(用户没上翻)则 snap 到底,跟随流式追加的行(instant——
      // 逐 chunk smooth 会抖)。viewport 被 max-h 封顶后自身盒子尺寸不再变,只有内容
      // wrapper(首子元素)还会长高,故必须观测它才能在封顶后继续收到增长通知;同时观测
      // viewport 保留原阴影刷新语义。
      const ro = new ResizeObserver(() => {
        if (followTailRef.current && pinnedRef.current) viewport.scrollTop = viewport.scrollHeight;
        handleScroll();
      });
      ro.observe(viewport);
      const content = viewport.firstElementChild;
      if (content) ro.observe(content);

      return () => {
        viewport.removeEventListener("scroll", handleScroll);
        ro.disconnect();
      };
    }, [handleScroll]);

    return (
      <ScrollAreaPrimitive.Root
        ref={ref}
        data-slot="scroll-area-shadow"
        className={cn("relative overflow-hidden", className)}
        {...props}
        style={
          {
            "--shadow-size": `${shadowSize}px`,
            "--scrollbar-size": `${scrollBarSize}px`,
            ...props.style,
          } as React.CSSProperties
        }
      >
        <ScrollAreaPrimitive.Viewport
          ref={viewportRef}
          data-slot="scroll-area-viewport"
          className={cn(
            "size-full rounded-[inherit] outline-none",
            !isHorizontal && "[&>div]:!block",
            viewportClassName,
          )}
        >
          {children}
        </ScrollAreaPrimitive.Viewport>

        {/* Vertical shadows (top / bottom) */}
        {isVertical && enableStartShadow && (
          <div
            className={cn(
              shadowFromClass,
              "pointer-events-none absolute inset-x-0 top-0 h-[var(--shadow-size)] bg-gradient-to-b to-transparent transition-opacity duration-300",
              showStartShadow ? "opacity-100" : "opacity-0",
            )}
          />
        )}
        {isVertical && enableEndShadow && (
          <div
            className={cn(
              shadowFromClass,
              "pointer-events-none absolute inset-x-0 bottom-0 h-[var(--shadow-size)] bg-gradient-to-t to-transparent transition-opacity duration-300",
              showEndShadow ? "opacity-100" : "opacity-0",
            )}
          />
        )}

        {/* Horizontal shadows (left / right) */}
        {isHorizontal && enableStartShadow && (
          <div
            className={cn(
              shadowFromClass,
              "pointer-events-none absolute inset-y-0 left-0 w-[var(--shadow-size)] bg-gradient-to-r to-transparent transition-opacity duration-300",
              showStartShadow ? "opacity-100" : "opacity-0",
            )}
          />
        )}
        {isHorizontal && enableEndShadow && (
          <div
            className={cn(
              shadowFromClass,
              "pointer-events-none absolute inset-y-0 right-0 w-[var(--shadow-size)] bg-gradient-to-l to-transparent transition-opacity duration-300",
              showEndShadow ? "opacity-100" : "opacity-0",
            )}
          />
        )}

        {/* Navigation buttons */}
        {showNavButtons && isHorizontal && (
          <>
            <button
              type="button"
              onClick={() => scrollBy("start")}
              className={cn(
                "bg-background/80 hover:bg-background border-border absolute top-1/2 left-1 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border shadow-sm backdrop-blur-sm transition-opacity duration-200",
                showStartShadow ? "opacity-100" : "pointer-events-none opacity-0",
                navButtonClassName,
              )}
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollBy("end")}
              className={cn(
                "bg-background/80 hover:bg-background border-border absolute top-1/2 right-1 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border shadow-sm backdrop-blur-sm transition-opacity duration-200",
                showEndShadow ? "opacity-100" : "pointer-events-none opacity-0",
                navButtonClassName,
              )}
            >
              <ChevronRight className="size-4" />
            </button>
          </>
        )}
        {showNavButtons && isVertical && !isHorizontal && (
          <>
            <button
              type="button"
              onClick={() => scrollBy("start")}
              className={cn(
                "bg-background/80 hover:bg-background border-border absolute top-1 left-1/2 z-10 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border shadow-sm backdrop-blur-sm transition-opacity duration-200",
                showStartShadow ? "opacity-100" : "pointer-events-none opacity-0",
                navButtonClassName,
              )}
            >
              <ChevronUp className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollBy("end")}
              className={cn(
                "bg-background/80 hover:bg-background border-border absolute bottom-1 left-1/2 z-10 flex size-7 -translate-x-1/2 items-center justify-center rounded-full border shadow-sm backdrop-blur-sm transition-opacity duration-200",
                showEndShadow ? "opacity-100" : "pointer-events-none opacity-0",
                navButtonClassName,
              )}
            >
              <ChevronDown className="size-4" />
            </button>
          </>
        )}

        {isVertical && (
          <ScrollBar orientation="vertical" className={cn("w-[var(--scrollbar-size)]", scrollBarClassName)} />
        )}
        {isHorizontal && (
          <ScrollBar orientation="horizontal" className={cn("h-[var(--scrollbar-size)]", scrollBarClassName)} />
        )}
        <ScrollAreaPrimitive.Corner />
      </ScrollAreaPrimitive.Root>
    );
  },
);
ScrollAreaShadow.displayName = "ScrollAreaShadow";

export { ScrollAreaShadow };
export type { ScrollAreaShadowProps };
