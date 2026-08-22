import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

const AUTO_CLOSE_DELAY = 1000;

export interface ProcessCollapsibleProps {
  /** 折叠头摘要行，如「已处理 · 5 步 · 3 个工具 · 2m 27s」。 */
  label: ReactNode;
  /**
   * true 表示这条 turn 是刚刚在当前视图里跑完的（活跃流结束）——先展开、1s 后自动收起，
   * 让用户看见「过程收拢」的动作。false（历史加载）直接以收起态挂载，避免每条历史消息
   * 打开页面时都闪一下再收。
   */
  autoCollapse?: boolean;
  children: ReactNode;
}

/**
 * 过程折叠 —— 把一条已完成 assistant turn 的「过程 part」收进一行可展开的摘要头，
 * 结论（complete 卡 + 末尾 text）留在外面常展开。
 *
 * 与 stage chain（write_todos / plan 时间线）折叠彼此独立：本组件只是把已渲染好的过程
 * 节点整体包一层 Collapsible，不参与 chain 的归属判定；chain 的虚线时间线照常在折叠内部
 * 渲染。两套折叠互不影响。
 *
 * 自动收起范式沿用 `ai-elements/reasoning.tsx`：`autoCollapse` 只在「刚跑完」时为真，收起
 * 一次即停（`autoClosedRef` 守卫），之后完全交给用户点击控制。
 */
export function ProcessCollapsible({ label, autoCollapse = false, children }: ProcessCollapsibleProps) {
  const [open, setOpen] = useState(autoCollapse);
  const autoClosedRef = useRef(false);

  useEffect(() => {
    if (autoCollapse && open && !autoClosedRef.current) {
      const timer = setTimeout(() => {
        setOpen(false);
        autoClosedRef.current = true;
      }, AUTO_CLOSE_DELAY);
      return () => clearTimeout(timer);
    }
  }, [autoCollapse, open]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="not-prose">
      <CollapsibleTrigger
        className={cn(
          // 与 ReasoningTrigger 同一套旁白度量（py-1 + size-3.5 chevron + muted），
          // 让「已处理…」折叠行与思考 / 工具旁白行在流里读起来是同一种语言。
          "text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2 py-1 text-sm transition-colors",
        )}
      >
        <span>{label}</span>
        {open ? (
          <ChevronDown className="text-muted-foreground/40 size-3.5" />
        ) : (
          <ChevronRight className="text-muted-foreground/40 size-3.5" />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="data-[state=closed]:fade-out-0 data-[state=open]:slide-in-from-top-2 data-[state=closed]:animate-out data-[state=open]:animate-in outline-none">
        <div className="flex flex-col gap-1.5 pt-1.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
