"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

interface MaskScrollAreaProps {
  children: React.ReactNode;
  className?: string;
  /** 渐隐区域高度，接受任意 CSS 长度值，默认 40px */
  fadeSize?: string;
  /** 触发渐隐的滚动阈值（px），默认 5 */
  threshold?: number;
}

/**
 * 用 CSS mask-image 实现渐隐效果的轻量滚动容器。
 * 与背景色无关，适合非纯色背景或内嵌场景。
 */
export function MaskScrollArea({ children, className, fadeSize = "40px", threshold = 5 }: MaskScrollAreaProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [showTopFade, setShowTopFade] = useState(false);
  const [showBottomFade, setShowBottomFade] = useState(false);

  const checkFades = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setShowTopFade(el.scrollTop > threshold);
    setShowBottomFade(el.scrollHeight - el.scrollTop - el.clientHeight > threshold);
  }, [threshold]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    checkFades();
    el.addEventListener("scroll", checkFades);
    const ro = new ResizeObserver(checkFades);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", checkFades);
      ro.disconnect();
    };
  }, [checkFades]);

  const topStop = showTopFade ? `transparent 0%, black ${fadeSize}` : "black 0%";
  const bottomStop = showBottomFade ? `black calc(100% - ${fadeSize}), transparent 100%` : "black 100%";
  const gradient = `linear-gradient(to bottom, ${topStop}, ${bottomStop})`;

  return (
    <div
      ref={ref}
      className={cn("[scrollbar-width:none] overflow-y-auto [&::-webkit-scrollbar]:hidden", className)}
      style={
        {
          "--fade-top-stop": topStop,
          "--fade-bottom-stop": bottomStop,
          // 同时设置标准属性和 webkit 前缀，兼容 Safari
          WebkitMaskImage: gradient,
          maskImage: gradient,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}
