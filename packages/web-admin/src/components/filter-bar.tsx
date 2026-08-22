import type { ReactNode } from "react";
import { Search } from "lucide-react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";
import { cn } from "@aibuddy/app/lib/utils";

/**
 * Admin 列表页统一的过滤行 —— 紧贴 `NavPanelHeader` 下方，一条 `border-b` 分隔符，
 * 内含 `SegmentedControl` 过滤项（靠左）+ 搜索（靠右，用 `ml-auto` 推开）。
 * 参考 `admin/evaluations` 头部设计，供 agents / users / evaluations 共用。
 *
 * 水平内边距交给调用方：整屏页面（agents）用默认 `px-4` 全宽；页面已提供 `px-4`
 * 或有 `max-w` 容器时（users 的表格 toolbar、evaluations 的滚动区）用 `className="px-0"` 覆盖。
 */
export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2 border-b px-4 py-2", className)}>{children}</div>
  );
}

/** 过滤项前缀的灰字标签（如「范围」「状态」），或行内的统计文字。 */
export function FilterBarLabel({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground text-xs">{children}</span>;
}

interface FilterBarSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

/** 统一的搜索输入（`InputGroup` + 放大镜），过滤行右侧通用件。 */
export function FilterBarSearch({ value, onChange, placeholder, className }: FilterBarSearchProps) {
  return (
    <InputGroup className={cn("h-8 w-auto max-w-56", className)}>
      <InputGroupAddon>
        <Search className="size-4" />
      </InputGroupAddon>
      <InputGroupInput
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-8 text-xs"
      />
    </InputGroup>
  );
}
